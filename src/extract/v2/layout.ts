/**
 * 布局重建（v2）
 *
 * 与 v1 最大的区别：不再把同一行的文本框 join 成一个字符串。
 * v1 的 groupRows 丢掉了列坐标，只能靠「金额在行尾」这类版式假设写正则，
 * 换一家商户表头一变就失效。这里保留 Cell 级的 bbox，并按表头词推断列语义。
 *
 * 三层产物：
 *   Cell  —— 单个 OCR 文本框（含归一化文本、bbox、是否数值、所属列）
 *   Row   —— 若干 Cell 组成的视觉行（含 section 分段）
 *   Layout—— 行序列 + 列定义 + 倾斜角
 */
import type { OcrLine } from '../../ocr/client';
import { normalizeLine } from '../normalize';
import { HEADER_ALIASES, type ColumnKind } from './slots';

export interface Cell {
  text: string;
  raw: string;
  top: number;
  bottom: number;
  left: number;
  right: number;
  xc: number;
  yc: number;
  confidence: number;
  box: [number, number][];
  /** 纯数字 / 金额 / xN 数量 */
  numeric: boolean;
  /** 解析出的数值，非数值为 null */
  value: number | null;
  column?: number;
}

export type Section = 'head' | 'items' | 'summary' | 'payment' | 'tail';

export interface Row {
  cells: Cell[];
  /** 拼接文本，供「识别原文」展示与文本类锚点匹配 */
  text: string;
  top: number;
  bottom: number;
  left: number;
  right: number;
  confidence: number;
  /** 倾斜补偿后的排序键 */
  yKey: number;
  section: Section;
}

export interface ColumnInfo {
  index: number;
  kind: ColumnKind;
  left: number;
  right: number;
  center: number;
  /** 是否来自票面表头（false 表示靠数值聚类推断） */
  fromHeader: boolean;
}

export interface Layout {
  rows: Row[];
  columns: ColumnInfo[];
  headerRowIndex: number;
  summaryStart: number;
  paymentStart: number;
  skew: number;
}

const NUMERIC_RE = /^[¥￥]?\s*(-?\d+(?:\.\d{1,2})?)\s*$/;
const QTY_X_RE = /^[xX×*]\s*(\d{1,3})$/;
const EPS = 0.001;

function parseNumeric(text: string): number | null {
  const q = QTY_X_RE.exec(text);
  if (q) return Number(q[1]);
  const m = NUMERIC_RE.exec(text.replace(/,/g, ''));
  if (!m) return null;
  const v = Number(m[1]);
  return Number.isFinite(v) ? v : null;
}

/** 区间在较小区间上的重叠比例 */
function overlapRatio(a1: number, a2: number, b1: number, b2: number): number {
  const overlap = Math.min(a2, b2) - Math.max(a1, b1);
  if (overlap <= 0) return 0;
  return overlap / Math.max(1, Math.min(a2 - a1, b2 - b1));
}

/** 最长公共子序列相似度：切块重叠区产生的近似重复行靠它识别 */
function textSimilarity(a: string, b: string): number {
  if (a === b) return 1;
  if (!a || !b) return 0;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  let prev = new Uint16Array(short.length + 1);
  let cur = new Uint16Array(short.length + 1);
  for (let i = 1; i <= long.length; i++) {
    for (let j = 1; j <= short.length; j++) {
      cur[j] = long[i - 1] === short[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]);
    }
    [prev, cur] = [cur, prev];
    cur.fill(0);
  }
  return prev[short.length] / long.length;
}

function toCells(lines: OcrLine[]): Cell[] {
  return lines
    .filter((l) => l.text.trim().length > 0)
    .map((l) => {
      const ys = l.box.map((p) => p[1]);
      const xs = l.box.map((p) => p[0]);
      const text = normalizeLine(l.text);
      const top = Math.min(...ys);
      const bottom = Math.max(...ys);
      const left = Math.min(...xs);
      const right = Math.max(...xs);
      return {
        text,
        raw: l.text,
        top,
        bottom,
        left,
        right,
        xc: (left + right) / 2,
        yc: (top + bottom) / 2,
        confidence: l.confidence,
        box: l.box,
        numeric: parseNumeric(text) !== null,
        value: parseNumeric(text),
      };
    })
    .sort((a, b) => a.top - b.top || a.left - b.left);
}

/** 去掉分块重叠区重复识别的文本框：位置重合 + 文本近似才算重复 */
function dedupe(cells: Cell[]): Cell[] {
  const out: Cell[] = [];
  for (const c of cells) {
    const dup = out.find(
      (d) =>
        overlapRatio(d.top, d.bottom, c.top, c.bottom) > 0.5 &&
        overlapRatio(d.left, d.right, c.left, c.right) > 0.6 &&
        textSimilarity(d.text, c.text) >= 0.85,
    );
    if (dup) {
      dup.confidence = Math.max(dup.confidence, c.confidence);
      continue;
    }
    out.push(c);
  }
  return out;
}

/**
 * 稳健的倾斜估计。
 *
 * v1 曾直接对所有文本框做最小二乘，结果「每行只有一个框、宽度不同」的
 * 正常票据被误判成倾斜，把不同行合并了。这里加了三道护栏：
 *   1. 只用「同一粗分行里有 ≥2 个文本框」的行估计斜率；单框行不参与
 *   2. 至少 3 行给出一致斜率才采信，取中位数抗离群
 *   3. 斜率过小（<0.015，正对镜头）或过大（>0.35，多半是误检）一律归零
 * 因此 skew=0 时分组逻辑与 v1 完全等价，不会引入回归。
 */
function estimateSkew(cells: Cell[]): number {
  if (cells.length < 6) return 0;
  const avgH = cells.reduce((s, c) => s + (c.bottom - c.top), 0) / cells.length;
  const band = Math.max(8, avgH * 0.8);

  const bands: Cell[][] = [];
  for (const c of cells) {
    const last = bands[bands.length - 1];
    if (last && Math.abs(c.yc - last[0].yc) <= band) last.push(c);
    else bands.push([c]);
  }

  const slopes: number[] = [];
  for (const g of bands) {
    if (g.length < 2) continue;
    const xs = g.map((c) => c.xc);
    const spread = Math.max(...xs) - Math.min(...xs);
    if (spread < 60) continue;
    let n = 0;
    let sx = 0;
    let sy = 0;
    let sxx = 0;
    let sxy = 0;
    for (const c of g) {
      n++;
      sx += c.xc;
      sy += c.yc;
      sxx += c.xc * c.xc;
      sxy += c.xc * c.yc;
    }
    const den = n * sxx - sx * sx;
    if (Math.abs(den) < EPS) continue;
    const k = (n * sxy - sx * sy) / den;
    if (Math.abs(k) <= 0.5) slopes.push(k);
  }

  if (slopes.length < 3) return 0;
  slopes.sort((a, b) => a - b);
  const median = slopes[Math.floor(slopes.length / 2)];
  if (Math.abs(median) < 0.015 || Math.abs(median) > 0.35) return 0;
  return median;
}

function buildRows(cells: Cell[], skew: number): Row[] {
  const meanX = cells.reduce((s, c) => s + c.xc, 0) / (cells.length || 1);
  const items = cells.map((c) => ({
    c,
    yKey: c.yc - skew * (c.xc - meanX),
  }));
  items.sort((a, b) => a.yKey - b.yKey || a.c.left - b.c.left);

  const avgH = cells.reduce((s, c) => s + (c.bottom - c.top), 0) / (cells.length || 1);
  // skew=0 时 tol 为 0，完全走原始重叠判断；只有确认倾斜才放宽
  const tol = skew !== 0 ? Math.min(14, avgH * 0.5) : 0;

  const groups: (typeof items)[] = [];
  for (const it of items) {
    const last = groups[groups.length - 1];
    if (last) {
      const ref = last[0];
      const overlap = Math.min(ref.c.bottom, it.c.bottom) - Math.max(ref.c.top, it.c.top);
      const minH = Math.min(ref.c.bottom - ref.c.top, it.c.bottom - it.c.top) || 1;
      if (overlap / minH > 0.5 || (tol > 0 && Math.abs(it.yKey - ref.yKey) <= tol)) {
        last.push(it);
        continue;
      }
    }
    groups.push([it]);
  }

  const rows: Row[] = [];
  for (const group of groups) {
    const sorted = [...group].sort((a, b) => a.c.left - b.c.left);
    const cs = sorted.map((x) => x.c);
    const row: Row = {
      cells: cs,
      text: cs.map((c) => c.text).join(' ').replace(/\s+/g, ' ').trim(),
      top: Math.min(...cs.map((c) => c.top)),
      bottom: Math.max(...cs.map((c) => c.bottom)),
      left: Math.min(...cs.map((c) => c.left)),
      right: Math.max(...cs.map((c) => c.right)),
      confidence: cs.reduce((s, c) => s + c.confidence, 0) / cs.length,
      yKey: sorted[0].yKey,
      section: 'head',
    };
    // 两次识别的纵坐标偶尔错开几像素，进不了同一组，这里再兜一道
    const dup = rows.find(
      (r) =>
        textSimilarity(r.text, row.text) >= 0.9 &&
        overlapRatio(r.top, r.bottom, row.top, row.bottom) > 0.3,
    );
    if (dup) {
      dup.confidence = Math.max(dup.confidence, row.confidence);
      continue;
    }
    rows.push(row);
  }
  return rows;
}

/** 一行中命中了哪些表头语义 */
function headerKinds(row: Row): { kind: ColumnKind; cell: Cell }[] {
  const hits: { kind: ColumnKind; cell: Cell }[] = [];
  for (const cell of row.cells) {
    if (cell.numeric) continue;
    for (const h of HEADER_ALIASES) {
      if (h.re.test(cell.text)) {
        hits.push({ kind: h.kind, cell });
        break;
      }
    }
  }
  return hits;
}

/**
 * 列定义。优先用票面表头（最准，且直接给出语义），
 * 没有表头时退化为对数值文本框做 x 聚类 + 启发式定名。
 */
function detectColumns(rows: Row[]): { columns: ColumnInfo[]; headerRowIndex: number } {
  let headerRowIndex = -1;
  let best: { kind: ColumnKind; cell: Cell }[] = [];
  rows.forEach((row, i) => {
    const hits = headerKinds(row);
    const distinct = new Set(hits.map((h) => h.kind)).size;
    if (distinct >= 2 && hits.length > best.length && i < rows.length * 0.6) {
      best = hits;
      headerRowIndex = i;
    }
  });

  if (best.length >= 2) {
    const sorted = [...best].sort((a, b) => a.cell.xc - b.cell.xc);
    const columns: ColumnInfo[] = sorted.map((h, i) => {
      const prev = sorted[i - 1];
      const next = sorted[i + 1];
      const left = prev ? (prev.cell.xc + h.cell.xc) / 2 : h.cell.left - 60;
      const right = next ? (h.cell.xc + next.cell.xc) / 2 : h.cell.right + 60;
      return {
        index: i,
        kind: h.kind,
        left,
        right,
        center: h.cell.xc,
        fromHeader: true,
      };
    });
    return { columns, headerRowIndex };
  }

  // 无表头：按数值 cell 的 x 中心聚类
  const numeric = rows.flatMap((r) => r.cells).filter((c) => c.numeric);
  if (!numeric.length) return { columns: [], headerRowIndex: -1 };
  const maxRight = Math.max(...numeric.map((c) => c.right));
  const gap = Math.max(28, maxRight * 0.07);
  const sorted = [...numeric].sort((a, b) => a.xc - b.xc);
  const clusters: Cell[][] = [];
  for (const c of sorted) {
    const last = clusters[clusters.length - 1];
    if (last && c.xc - last[last.length - 1].xc <= gap) last.push(c);
    else clusters.push([c]);
  }
  const columns: ColumnInfo[] = clusters.map((cs, i) => {
    const left = Math.min(...cs.map((c) => c.left));
    const right = Math.max(...cs.map((c) => c.right));
    const allInt = cs.every((c) => c.value !== null && Number.isInteger(c.value));
    const kind: ColumnKind =
      i === clusters.length - 1 ? 'amount' : allInt ? 'qty' : 'unit_price';
    return { index: i, kind, left, right, center: (left + right) / 2, fromHeader: false };
  });
  return { columns, headerRowIndex };
}

/** 把每个 cell 归到最近的列（超出列区间太多则不归，避免把商户名当数值列） */
function assignColumns(rows: Row[], columns: ColumnInfo[]): void {
  if (!columns.length) return;
  for (const row of rows) {
    for (const cell of row.cells) {
      let bestIdx = -1;
      let bestDist = Infinity;
      for (const col of columns) {
        const d = Math.abs(cell.xc - col.center);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = col.index;
        }
      }
      const col = columns[bestIdx];
      const width = Math.max(40, col.right - col.left);
      if (bestDist <= Math.max(width, 90)) cell.column = bestIdx;
    }
  }
}

/**
 * 汇总区 / 支付区的起点。
 * 只认「带数字」的行：表头「商品 单价 数量 小计」里的小计是列名，
 * 若把它当汇总起点，明细区会被整段截断。
 */
function findBoundaries(
  rows: Row[],
  headerRowIndex: number,
): { summaryStart: number; paymentStart: number } {
  // 不放裸「原价 / 标准价」：服务业小票的数值行常印「157 x1 原价」，
  // 那只是折扣列的残留文字，不是汇总区起点，放进来会把明细区整段截断。
  const SUMMARY_RE =
    /原价金额|折扣金额|折扣|优惠|优惠券|实收|实付|实际金额|应收|应付|合计|总计|小计|找零|本次开票|消费(?=\s*\d)|余额支付/;
  const PAYMENT_RE = /支付明细|支付方式|团购|微信|支付宝|余额支付|现金|银行卡|银联|刷卡|付款方式/;

  let summaryStart = rows.length;
  let paymentStart = rows.length;
  rows.forEach((r, i) => {
    if (i === headerRowIndex || !/\d/.test(r.text)) return;
    if (i < summaryStart && SUMMARY_RE.test(r.text)) summaryStart = i;
    if (i < paymentStart && PAYMENT_RE.test(r.text)) paymentStart = i;
  });
  return { summaryStart, paymentStart };
}

function tagSections(
  rows: Row[],
  headerRowIndex: number,
  summaryStart: number,
  paymentStart: number,
): void {
  const TAIL_RE = /地址|电话|谢谢|欢迎|感谢|扫码|开票|技术支持|备注|打印时间|打印人员|门店/;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (i >= paymentStart) r.section = 'payment';
    else if (i >= summaryStart) r.section = 'summary';
    else if (headerRowIndex >= 0 && i >= headerRowIndex) r.section = 'items';
    else r.section = 'head';
    // 票尾的地址/感谢语不参与任何抽取，单独标出来
    if (TAIL_RE.test(r.text) && i > Math.max(headerRowIndex, summaryStart - 1)) {
      r.section = 'tail';
    }
  }
}

export function buildLayout(lines: OcrLine[]): Layout {
  const cells = dedupe(toCells(lines));
  if (!cells.length) {
    return { rows: [], columns: [], headerRowIndex: -1, summaryStart: 0, paymentStart: 0, skew: 0 };
  }
  const skew = estimateSkew(cells);
  const rows = buildRows(cells, skew);
  const { columns, headerRowIndex } = detectColumns(rows);
  assignColumns(rows, columns);
  const { summaryStart, paymentStart } = findBoundaries(rows, headerRowIndex);
  tagSections(rows, headerRowIndex, summaryStart, paymentStart);
  return { rows, columns, headerRowIndex, summaryStart, paymentStart, skew };
}

/** 取一行里指定语义列的数值 */
export function cellOfKind(row: Row, columns: ColumnInfo[], kind: ColumnKind): Cell | undefined {
  const col = columns.find((c) => c.kind === kind);
  if (!col) return undefined;
  return row.cells.find((c) => c.column === col.index && c.numeric);
}

export function rowBBox(row: Row): [number, number][] {
  return [
    [row.left, row.top],
    [row.right, row.top],
    [row.right, row.bottom],
    [row.left, row.bottom],
  ];
}
