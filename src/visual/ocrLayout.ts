/**
 * OCR 版面还原 / 结构化字段溯源（纯函数层）
 *
 * 职责边界：
 *   1. 只消费既有契约 OcrLine[] 与 ReceiptV2，不修改 extract / schema / ocr 任何代码。
 *   2. 把四点多边形 bbox 归一化为矩形，供画布按比例绝对定位。
 *   3. 为 6 个展示字段建立「字段 → OCR 文本行」映射：bbox 重叠优先，原文包含兜底。
 *   4. 匹配不到时如实返回 none，由 UI 显示「未定位到票面原文」，绝不编造对应关系。
 */
import type { OcrLine } from '../ocr/client';
import { projectReceipt } from '../schema/projection';
import type { BBox, ReceiptV2 } from '../schema/v2';

/** 结果区 6 个展示字段 */
export type FieldKey = 'mall' | 'shop' | 'date' | 'time' | 'serialNo' | 'amount';

export const FIELD_KEYS: readonly FieldKey[] = [
  'mall',
  'shop',
  'date',
  'time',
  'serialNo',
  'amount',
];

export const FIELD_LABELS: Record<FieldKey, string> = {
  mall: '商场',
  shop: '店铺',
  date: '日期',
  time: '时间',
  serialNo: '流水号',
  amount: '金额',
};

/** 行索引 → 稳定配色；同一张票每次打开颜色一致，字段卡片复用行色实现双向对应 */
const PALETTE: readonly string[] = [
  '#e8590c',
  '#1971c2',
  '#2b8a3e',
  '#9c36b5',
  '#c92a2a',
  '#087f5b',
  '#e67700',
  '#5f3dc4',
  '#0b7285',
  '#d6336c',
];

export function colorForLine(index: number): string {
  const safe = Number.isInteger(index) && index >= 0 ? index : 0;
  return PALETTE[safe % PALETTE.length];
}

/** 轴对齐矩形，坐标与 OcrLine.box 同一坐标系（预处理后的整图） */
export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
  area: number;
  cx: number;
  cy: number;
}

/** 画布逻辑包围盒：所有 bbox 的并集，决定还原画布的宽高比 */
export interface LayoutBounds {
  minX: number;
  minY: number;
  width: number;
  height: number;
}

export function bboxToRect(bbox: BBox | undefined | null): Rect | null {
  if (!bbox || bbox.length < 3) return null;
  const xs: number[] = [];
  const ys: number[] = [];
  for (const point of bbox) {
    if (!point || !Number.isFinite(point[0]) || !Number.isFinite(point[1])) return null;
    xs.push(point[0]);
    ys.push(point[1]);
  }
  const left = Math.min(...xs);
  const right = Math.max(...xs);
  const top = Math.min(...ys);
  const bottom = Math.max(...ys);
  const width = Math.max(0, right - left);
  const height = Math.max(0, bottom - top);
  return {
    left,
    top,
    right,
    bottom,
    width,
    height,
    area: width * height,
    cx: (left + right) / 2,
    cy: (top + bottom) / 2,
  };
}

export function layoutBounds(lines: OcrLine[]): LayoutBounds | null {
  const rects = lines.map((line) => bboxToRect(line.box)).filter((r): r is Rect => r !== null);
  if (!rects.length) return null;
  const minX = Math.min(...rects.map((r) => r.left));
  const minY = Math.min(...rects.map((r) => r.top));
  const maxX = Math.max(...rects.map((r) => r.right));
  const maxY = Math.max(...rects.map((r) => r.bottom));
  const width = Math.max(1, maxX - minX);
  const height = Math.max(1, maxY - minY);
  return { minX, minY, width, height };
}

/** 字段溯源方式：bbox 重叠 / 原文包含 / 未定位 */
export type MatchBasis = 'bbox' | 'text' | 'none';

export interface FieldMatch {
  field: FieldKey;
  /** 命中的 OCR 行下标（来自 client.recognize 的原始顺序），按匹配得分降序 */
  lineIndices: number[];
  source: string;
  basis: MatchBasis;
  /** 未定位时给出明确说明，避免 UI 自行编造 */
  note: string;
  /** 主命中行的颜色；字段卡片用它标注，确保与画布同色 */
  color: string | null;
}

interface PreparedLine {
  index: number;
  text: string;
  clean: string;
  numbers: number[];
  rect: Rect | null;
  cy: number;
}

interface ScoredLine {
  index: number;
  score: number;
}

/**
 * 原文清洗：去掉锚点前缀（head#0 | …）、空白与标点，让「同一行」在不同来源下可比。
 * 保留数字本身，金额字段靠 numbers 单独做数值匹配。
 */
function cleanText(raw: string): string {
  return String(raw ?? '')
    .replace(/^\s*head#\d+\s*\|/, '')
    .toLowerCase()
    .replace(/[\s\u3000|｜:：,，.。!！?？;；'"“”‘’()（）\[\]【】{}¥￥x×*#\-—_/\\]/g, '');
}

function numbersOf(raw: string): number[] {
  const matches = String(raw ?? '').match(/-?\d+(?:\.\d+)?/g) ?? [];
  return matches.map((s) => Number(s)).filter((n) => Number.isFinite(n));
}

function prepareLines(lines: OcrLine[]): PreparedLine[] {
  return lines.map((line, index) => {
    const rect = bboxToRect(line.box);
    return {
      index,
      text: line.text ?? '',
      clean: cleanText(line.text ?? ''),
      numbers: numbersOf(line.text ?? ''),
      rect,
      cy: rect?.cy ?? 0,
    };
  });
}

/**
 * bbox 匹配得分：行被字段框覆盖的比例为主，IoU 与中心距离为辅。
 * source_bbox 常常是一整行的外接框（含多个 cell），单 cell 的 IoU 会偏低，
 * 所以 containment 权重最高，避免把正确命中判成未定位。
 */
function matchByBBox(bbox: BBox | undefined, prepared: PreparedLine[], limit = 3): ScoredLine[] {
  const rect = bboxToRect(bbox);
  if (!rect || rect.area <= 0) return [];
  const diagonal = Math.hypot(rect.width, rect.height) || 1;
  const scored: ScoredLine[] = [];

  for (const line of prepared) {
    if (!line.rect || line.rect.area <= 0) continue;
    const ix = Math.max(0, Math.min(rect.right, line.rect.right) - Math.max(rect.left, line.rect.left));
    const iy = Math.max(0, Math.min(rect.bottom, line.rect.bottom) - Math.max(rect.top, line.rect.top));
    if (ix <= 0 || iy <= 0) continue;

    const intersection = ix * iy;
    const containment = intersection / line.rect.area;
    const union = rect.area + line.rect.area - intersection;
    const iou = union > 0 ? intersection / union : 0;
    const distance = Math.hypot(line.rect.cx - rect.cx, line.rect.cy - rect.cy);
    const proximity = Math.max(0, 1 - distance / (diagonal * 0.75));
    const score = containment * 0.55 + iou * 0.25 + proximity * 0.2;
    if (score >= 0.32) scored.push({ index: line.index, score });
  }

  return scored.sort((a, b) => b.score - a.score || a.index - b.index).slice(0, limit);
}

/** source 字符串与行 text 的包含关系兜底；不参与数值型字段（金额走数值匹配） */
function matchByText(source: string, prepared: PreparedLine[], limit = 3): ScoredLine[] {
  const clean = cleanText(source);
  if (clean.length < 2) return [];
  const scored: ScoredLine[] = [];

  for (const line of prepared) {
    if (!line.clean || line.clean.length < 2) continue;
    let score = 0;
    if (line.clean === clean) score = 1;
    else if (clean.length >= 4 && line.clean.includes(clean)) score = 0.9;
    else if (line.clean.length >= 4 && clean.includes(line.clean)) score = 0.7;
    if (score > 0) scored.push({ index: line.index, score });
  }

  return scored.sort((a, b) => b.score - a.score || a.index - b.index).slice(0, limit);
}

function makeMatch(
  field: FieldKey,
  hits: ScoredLine[],
  source: string,
  basis: MatchBasis,
): FieldMatch {
  const lineIndices = hits.map((h) => h.index);
  const note =
    basis === 'bbox'
      ? `按 bbox 定位到 ${lineIndices.length} 行`
      : basis === 'text'
        ? `无 bbox，按票面原文匹配到 ${lineIndices.length} 行`
        : '未定位到票面原文';
  return {
    field,
    lineIndices,
    source,
    basis,
    note,
    color: lineIndices.length ? colorForLine(lineIndices[0]) : null,
  };
}

function emptyMatch(field: FieldKey): FieldMatch {
  return makeMatch(field, [], '', 'none');
}

/**
 * 建立 6 个展示字段到 OCR 行的映射。
 *
 * 映射来源：
 *   shop      → merchant
 *   date/time → transaction_at（同一行可能同时承载日期与时间）
 *   serialNo  → order_no
 *   mall      → 先按派生值找原文，再由 merchant / extras.address 复用
 *   amount    → totals 本身无 bbox；从带 bbox 的明细 / 调整项或数值行中取最接近的
 */
export function buildFieldMatches(lines: OcrLine[], receipt: ReceiptV2 | null): FieldMatch[] {
  if (!receipt) return FIELD_KEYS.map(emptyMatch);

  const prepared = prepareLines(lines);
  const summary = projectReceipt(receipt);

  const merchantBBoxHits = matchByBBox(receipt.merchant?.source_bbox, prepared);
  const merchantTextHits = matchByText(receipt.merchant?.source ?? '', prepared);
  const merchantHits = merchantBBoxHits.length ? merchantBBoxHits : merchantTextHits;

  const dateBBoxHits = matchByBBox(receipt.transaction_at?.source_bbox, prepared);
  const dateTextHits = matchByText(receipt.transaction_at?.source ?? '', prepared);
  const dateHits = dateBBoxHits.length ? dateBBoxHits : dateTextHits;

  const orderBBoxHits = matchByBBox(receipt.order_no?.source_bbox, prepared);
  const orderTextHits = matchByText(receipt.order_no?.source ?? '', prepared);
  const orderHits = orderBBoxHits.length ? orderBBoxHits : orderTextHits;

  // 商场是投影派生字段：先按派生值找票面行，再复用店名映射，最后试地址原文。
  let mallHits: ScoredLine[] = [];
  let mallBasis: MatchBasis = 'none';
  if (summary.mall) {
    mallHits = matchByText(summary.mall, prepared);
    if (mallHits.length) {
      mallBasis = 'text';
    } else if (receipt.merchant?.value?.includes(summary.mall)) {
      mallHits = merchantHits;
      mallBasis = merchantBBoxHits.length ? 'bbox' : merchantTextHits.length ? 'text' : 'none';
    } else if (typeof receipt.extras.address === 'string') {
      mallHits = matchByText(receipt.extras.address, prepared);
      if (mallHits.length) mallBasis = 'text';
    }
  }

  // totals 只有数值与 totals_meta.origin，没有 bbox：取金额最接近的带框字段 / 数值行。
  let amountHits: ScoredLine[] = [];
  let amountBasis: MatchBasis = 'none';
  const amountValue = Number(summary.amount);
  if (summary.amount && Number.isFinite(amountValue)) {
    const bboxFields = [...receipt.line_items, ...receipt.adjustments].filter(
      (item) => item.source_bbox !== undefined && Math.abs(item.amount - amountValue) <= 0.005,
    );
    for (const item of bboxFields) {
      const hits = matchByBBox(item.source_bbox, prepared, 2);
      if (hits.length > amountHits.length) {
        amountHits = hits;
        amountBasis = 'bbox';
      }
    }
    if (!amountHits.length) {
      amountHits = prepared
        .filter((line) => line.numbers.some((n) => Math.abs(n - amountValue) <= 0.005))
        .map((line) => ({ index: line.index, score: 0.9 }))
        .sort((a, b) => b.index - a.index)
        .slice(0, 2);
      if (amountHits.length) amountBasis = 'text';
    }
  }
  const amountSlot =
    receipt.totals.paid !== undefined
      ? 'totals.paid'
      : receipt.totals.payable !== undefined
        ? 'totals.payable'
        : 'totals.original';

  return [
    makeMatch('mall', mallHits, summary.mall, mallBasis),
    makeMatch(
      'shop',
      merchantHits,
      receipt.merchant?.source ?? '',
      merchantBBoxHits.length ? 'bbox' : merchantTextHits.length ? 'text' : 'none',
    ),
    makeMatch(
      'date',
      dateHits,
      receipt.transaction_at?.source ?? '',
      dateBBoxHits.length ? 'bbox' : dateTextHits.length ? 'text' : 'none',
    ),
    makeMatch(
      'time',
      dateHits,
      receipt.transaction_at?.source ?? '',
      dateBBoxHits.length ? 'bbox' : dateTextHits.length ? 'text' : 'none',
    ),
    makeMatch(
      'serialNo',
      orderHits,
      receipt.order_no?.source ?? '',
      orderBBoxHits.length ? 'bbox' : orderTextHits.length ? 'text' : 'none',
    ),
    makeMatch('amount', amountHits, summary.amount ? `${amountSlot} = ${summary.amount}` : '', amountBasis),
  ];
}

/** 行下标 → 命中它的字段列表，供画布在文本行上显示字段标签 */
export function fieldLabelsByLine(matches: FieldMatch[]): Record<number, FieldKey[]> {
  const out: Record<number, FieldKey[]> = {};
  for (const field of FIELD_KEYS) {
    const match = matches.find((m) => m.field === field);
    if (!match) continue;
    for (const index of match.lineIndices) {
      const list = out[index] ?? [];
      if (!list.includes(field)) list.push(field);
      out[index] = list;
    }
  }
  return out;
}
