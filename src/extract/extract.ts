/**
 * 抽取主流程
 *
 * OCR 给的是散乱的 text + bbox，这里先重组成"行"，再跑规则。
 * 顺序很重要：行重组错了，后面所有正则都会失效。
 */
import type { OcrLine } from '../ocr/client';
import {
  normalizeLine,
  pickMoney,
  round2,
  stripDates,
} from './normalize';
import {
  CHARGE_PATTERN,
  DATE_COMPACT,
  DATE_PATTERN,
  ITEM_3COL,
  ITEM_4COL,
  ITEM_EXCLUDE,
  ITEM_NAME_AMOUNT,
  ITEM_X_QTY,
  MERCHANT_BLACKLIST,
  MERCHANT_NOISE,
  NEGATIVE_ANCHOR,
  TAX_PATTERNS,
  TICKET_NO_PATTERNS,
  TIME_PATTERN,
  TOTAL_ANCHORS,
} from './rules';
import type { FieldResult, ItemLine, ReceiptResult } from './types';

interface Row {
  text: string;
  top: number;
  bottom: number;
  left: number;
  confidence: number;
}

const EPS = 0.02;

/** 按 bbox 的纵向重叠把散乱文本行聚成视觉行，行内按 x 排序 */
export function groupRows(lines: OcrLine[]): Row[] {
  const items = lines
    .filter((l) => l.text.trim().length > 0)
    .map((l) => {
      const ys = l.box.map((p) => p[1]);
      const xs = l.box.map((p) => p[0]);
      return {
        text: normalizeLine(l.text),
        top: Math.min(...ys),
        bottom: Math.max(...ys),
        left: Math.min(...xs),
        confidence: l.confidence,
      };
    })
    .sort((a, b) => a.top - b.top || a.left - b.left);

  const groups: (typeof items)[] = [];
  for (const it of items) {
    const last = groups[groups.length - 1];
    if (last) {
      const ref = last[0];
      const overlap = Math.min(ref.bottom, it.bottom) - Math.max(ref.top, it.top);
      const minH = Math.min(ref.bottom - ref.top, it.bottom - it.top) || 1;
      if (overlap / minH > 0.5) {
        last.push(it);
        continue;
      }
    }
    groups.push([it]);
  }

  return groups.map((group) => {
    const sorted = [...group].sort((a, b) => a.left - b.left);
    return {
      text: sorted
        .map((x) => x.text)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim(),
      top: Math.min(...sorted.map((x) => x.top)),
      bottom: Math.max(...sorted.map((x) => x.bottom)),
      left: Math.min(...sorted.map((x) => x.left)),
      confidence: sorted.reduce((s, x) => s + x.confidence, 0) / sorted.length,
    };
  });
}

function matchTotal(rows: Row[]): FieldResult<number> | null {
  const anchors = [...TOTAL_ANCHORS].sort((a, b) => b.weight - a.weight);
  let best: FieldResult<number> | null = null;

  for (const anchor of anchors) {
    for (const row of rows) {
      const m = row.text.match(anchor.re);
      if (!m || m.index === undefined) continue;

      const tail = row.text.slice(m.index + m[0].length);
      const negAt = tail.search(NEGATIVE_ANCHOR);
      // 同一行可能有"实收 100 找零 30"，只取锚点到负向词之间
      const scope = stripDates(negAt >= 0 ? tail.slice(0, negAt) : tail);
      let value = pickMoney(scope);
      if (value === null && negAt < 0) value = pickMoney(stripDates(row.text));
      if (value === null) continue;

      const confidence = Math.min(0.99, anchor.weight * (0.8 + 0.2 * row.confidence));
      if (!best || confidence > best.confidence) {
        best = { value, confidence, source: `${anchor.label} | ${row.text}` };
      }
    }
    // 强锚点（实收/实付）命中且置信度够高，不再往弱锚点降级
    if (best && best.confidence >= 0.93) break;
  }
  return best;
}

function matchMerchant(rows: Row[]): FieldResult<string> | null {
  const head = rows.slice(0, 6);
  const candidates = head
    .map((row, i) => ({
      row,
      i,
      // 先剔掉"欢迎光临"这类噪声词，否则整行会被黑名单误杀
      text: row.text.replace(MERCHANT_NOISE, '').replace(/\s+/g, ''),
    }))
    .filter(({ text }) => {
      if (!text) return false;
      const cn = (text.match(/[\u4e00-\u9fa5]/g) || []).length;
      if (cn < 2) return false;
      if (MERCHANT_BLACKLIST.test(text)) return false;
      if (/\d{3,}/.test(text)) return false; // 地址、电话、编号
      return text.length >= 3 && text.length <= 30;
    });

  if (!candidates.length) return null;

  const scored = candidates
    .map((c) => {
      const cn = (c.text.match(/[\u4e00-\u9fa5]/g) || []).length;
      const cnRatio = cn / c.text.length;
      // 位置越靠前越可能是店名
      const positionScore = 1 - c.i / 6;
      return { ...c, score: cnRatio * 0.6 + positionScore * 0.4 };
    })
    .sort((a, b) => b.score - a.score);

  const best = scored[0];
  return {
    value: best.text,
    confidence: Math.min(0.9, 0.5 + best.score * 0.4),
    source: `head#${best.i} | ${best.row.text}`,
  };
}

function matchDate(rows: Row[]): { date: FieldResult<string> | null; time: string | null } {
  for (const row of rows) {
    const m = row.text.match(DATE_PATTERN) ?? row.text.match(DATE_COMPACT);
    if (!m) continue;
    const [, y, mo, d] = m;
    const t = row.text.match(TIME_PATTERN);
    return {
      date: {
        value: `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`,
        confidence: 0.95,
        source: row.text,
      },
      time: t ? `${t[1].padStart(2, '0')}:${t[2]}` : null,
    };
  }
  return { date: null, time: null };
}

function matchTicketNo(rows: Row[]): FieldResult<string> | null {
  for (const row of rows) {
    for (const re of TICKET_NO_PATTERNS) {
      const m = row.text.match(re);
      if (m?.[1]) {
        return { value: m[1], confidence: 0.9, source: row.text };
      }
    }
  }
  return null;
}

function matchTax(rows: Row[]): FieldResult<number> | null {
  for (const row of rows) {
    for (const re of TAX_PATTERNS) {
      const m = row.text.match(re);
      if (m?.[1]) {
        const v = Number(m[1]);
        if (Number.isFinite(v) && v > 0) {
          return { value: round2(v), confidence: 0.85, source: row.text };
        }
      }
    }
  }
  return null;
}

function matchItems(rows: Row[]): ItemLine[] {
  const items: ItemLine[] = [];

  for (const row of rows) {
    const t = row.text;
    if (ITEM_EXCLUDE.test(t)) continue;

    let m = t.match(ITEM_4COL);
    if (m) {
      const a = Number(m[2]);
      const b = Number(m[3]);
      const amount = Number(m[4]);
      // 数量 × 单价 必须对得上，否则是别的版式，交给后续规则
      if (Math.abs(a * b - amount) <= EPS) {
        // 四列版式有两种列序：品名 数量 单价 金额 / 品名 单价 数量 金额
        // 乘法可交换，用"哪一列更像整数件数"来区分
        const aIsQty = Number.isInteger(a) && a <= 999;
        const bIsQty = Number.isInteger(b) && b <= 999;
        const qty = aIsQty && !bIsQty ? a : bIsQty && !aIsQty ? b : Math.min(a, b);
        items.push({
          name: m[1].trim(),
          qty,
          unitPrice: qty === a ? b : a,
          amount,
        });
        continue;
      }
    }

    m = t.match(ITEM_X_QTY);
    if (m) {
      items.push({ name: m[1].trim(), qty: Number(m[2]), amount: Number(m[3]) });
      continue;
    }

    m = t.match(ITEM_3COL);
    if (m) {
      const qty = Number(m[2]);
      const amount = Number(m[3]);
      items.push({
        name: m[1].trim(),
        qty,
        amount,
        unitPrice: qty > 0 ? round2(amount / qty) : undefined,
      });
      continue;
    }

    m = t.match(ITEM_NAME_AMOUNT);
    if (m) {
      items.push({ name: m[1].trim(), amount: Number(m[2]) });
    }
  }

  return items;
}

function matchCharges(rows: Row[]): ItemLine[] {
  const charges: ItemLine[] = [];
  for (const row of rows) {
    if (!CHARGE_PATTERN.test(row.text)) continue;
    const value = pickMoney(stripDates(row.text));
    if (value === null || value <= 0) continue;
    const name = (row.text.match(CHARGE_PATTERN) ?? ['其他费用'])[0];
    charges.push({ name, amount: value });
  }
  return charges;
}

export function extractReceipt(lines: OcrLine[]): ReceiptResult {
  const rows = groupRows(lines);
  const warnings: string[] = [];

  const total = matchTotal(rows);
  const merchant = matchMerchant(rows);
  const { date, time } = matchDate(rows);
  const ticketNo = matchTicketNo(rows);
  const tax = matchTax(rows);
  const items = matchItems(rows);
  const charges = matchCharges(rows);
  const itemSum = round2(items.reduce((s, it) => s + it.amount, 0));
  const chargeSum = round2(charges.reduce((s, it) => s + it.amount, 0));
  const expected = round2(itemSum + chargeSum);

  // ---- 交叉校验：明细 + 附加费 vs 合计 ----
  if (total && (items.length > 0 || charges.length > 0)) {
    const diff = Math.abs(total.value - expected);
    if (diff <= EPS) {
      total.confidence = Math.min(0.99, total.confidence + 0.08);
    } else if (diff / Math.max(total.value, 0.01) > 0.05) {
      total.confidence = Math.max(0.3, total.confidence - 0.2);
      warnings.push(
        `明细${chargeSum > 0 ? '+附加费' : ''}求和 ${expected.toFixed(2)} 与合计 ${total.value.toFixed(2)} 相差 ${diff.toFixed(2)}，请人工确认`,
      );
    }
  } else if (total && items.length === 0 && charges.length === 0) {
    warnings.push('未识别到明细行，合计金额无法交叉校验');
  } else if (!total && expected > 0) {
    // 没有合计锚点，用明细求和兜底，置信度给低
    warnings.push('未找到合计关键词，金额取自明细求和');
  }

  if (!merchant) warnings.push('未识别到商户名，请手动填写');
  if (!date) warnings.push('未识别到日期');

  return {
    merchant,
    date,
    time,
    ticketNo,
    total:
      total ??
      (expected > 0
        ? { value: expected, confidence: 0.45, source: 'sum(items)+sum(charges)' }
        : null),
    tax,
    items,
    charges,
    itemSum,
    chargeSum,
    rawRows: rows.map((r) => r.text),
    warnings,
  };
}
