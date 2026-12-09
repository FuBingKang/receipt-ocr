/**
 * 金额锚点扫描器（v2）
 *
 * 票面标签千变万化，但「标签 + 金额」这个结构是不变的。
 * 这里把一行文本按命中的锚点切成若干段，每段各取各的金额，
 * 因此一行里印了多个费用项也能逐个拆开，不依赖版式。
 *
 * 文本取不到数字时，回退到 layout 的列坐标（倾斜拍摄时标签和数值常被拆开）。
 */
import { findMoney, stripDates } from '../normalize';
import { cellOfKind, rowBBox, type Cell, type ColumnInfo, type Row } from './layout';
import {
  AMOUNT_STOP,
  orderedAmountAnchors,
  type AmountAnchor,
} from './slots';

export interface AmountHit {
  def: AmountAnchor;
  row: Row;
  /** 票面原值（始终为正） */
  rawValue: number;
  /** 按 def.sign 处理后的有符号值 */
  value: number;
  confidence: number;
  source: string;
  bbox: [number, number][];
  /** 在行文本中的起始位置 */
  index: number;
}

interface RawMatch {
  def: AmountAnchor;
  index: number;
  end: number;
}

/** 收集一行里所有锚点命中，同起点时保留更长的匹配（「合计金额」压过「合计」） */
function collectMatches(text: string): RawMatch[] {
  const all: RawMatch[] = [];
  for (const def of orderedAmountAnchors()) {
    const re = new RegExp(def.re.source, 'g');
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      if (m[0].length === 0) {
        re.lastIndex++;
        continue;
      }
      all.push({ def, index: m.index, end: m.index + m[0].length });
    }
  }
  all.sort(
    (a, b) =>
      a.index - b.index ||
      b.end - b.index - (a.end - a.index) ||
      b.def.weight - a.def.weight,
  );

  const selected: RawMatch[] = [];
  for (const h of all) {
    const overlaps = selected.some((s) => h.index < s.end && s.index < h.end);
    if (!overlaps) selected.push(h);
  }
  return selected.sort((a, b) => a.index - b.index);
}

/** 取锚点之后、下一个锚点之前这一段里的第一个金额 */
function firstAmount(scope: string): number | null {
  const cut = scope.search(AMOUNT_STOP);
  const clean = stripDates(cut >= 0 ? scope.slice(0, cut) : scope);
  const hits = findMoney(clean);
  return hits.length ? hits[0].value : null;
}

/**
 * 文本没取到时，用同一行的金额列 / 锚点右侧数值兜底。
 * 刻意不取锚点左侧的数值：「157 x1 原价」里的 157 是明细价，不是原价字段，
 * 无脑取最右数值会把数量 1 当金额。真被拆到下一行的情形交给 P2 检测层解决。
 */
function fallbackAmount(row: Row, columns: ColumnInfo[], fromX: number): number | null {
  const colAmount = cellOfKind(row, columns, 'amount');
  if (colAmount?.value !== null && colAmount?.value !== undefined) return colAmount.value;

  const toRight = row.cells
    .filter((c): c is Cell & { value: number } => c.numeric && c.value !== null && c.xc >= fromX)
    .sort((a, b) => b.xc - a.xc);
  return toRight.length ? toRight[0].value : null;
}

/** 锚点在行内大致的 x 位置，用于 fallback 时只往右找 */
function anchorX(row: Row, index: number): number {
  if (!row.cells.length) return row.left;
  let consumed = 0;
  for (const cell of row.cells) {
    const next = consumed + cell.text.length + 1;
    if (index < next) return cell.xc;
    consumed = next;
  }
  return row.right;
}

/**
 * @param headerRowIndex 票面表头行要跳过：「商品 单价 数量 总价」里的「总价」
 *   是列名不是金额，不跳过的话会被当成合计锚点。
 */
export function scanAmountAnchors(
  rows: Row[],
  columns: ColumnInfo[],
  headerRowIndex = -1,
): AmountHit[] {
  const hits: AmountHit[] = [];
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
    const row = rows[rowIndex];
    if (row.section === 'tail' || rowIndex === headerRowIndex) continue;
    const text = row.text;
    const matches = collectMatches(text);
    for (let i = 0; i < matches.length; i++) {
      const m = matches[i];
      const next = matches[i + 1];
      const scope = text.slice(m.end, next ? next.index : text.length);
      let raw = firstAmount(scope);
      if (raw === null) raw = fallbackAmount(row, columns, anchorX(row, m.index));
      if (raw === null || !Number.isFinite(raw) || raw <= 0) continue;

      hits.push({
        def: m.def,
        row,
        rawValue: raw,
        value: raw * m.def.sign,
        confidence: Math.min(0.99, m.def.weight * (0.8 + 0.2 * row.confidence)),
        source: text.slice(m.index, next ? next.index : text.length).trim() || text,
        bbox: rowBBox(row),
        index: m.index,
      });
    }
  }
  return hits;
}
