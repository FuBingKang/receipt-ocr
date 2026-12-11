/**
 * v2 → v1 适配层
 *
 * 校对界面、CSV 导出、商户模板记忆都是围绕 ReceiptResult 建的，
 * 且已有 40 个测试覆盖。重写它们收益低、风险高，所以用适配层桥接：
 * UI 拿 v2 作为「复制 JSON / 导出结构化」的数据源，编辑态仍用 legacy 结构。
 * 等 v2 稳定、校对 UI 升级完成后可整体移除。
 */
import type { ReceiptV2 } from '../../schema/v2';
import type { FieldResult, ItemLine, ReceiptResult } from '../types';

const round2 = (n: number): number => Math.round(n * 100) / 100;

function asField<T>(f: { value: T; confidence: number; source: string } | null): FieldResult<T> | null {
  return f ? { value: f.value, confidence: f.confidence, source: f.source } : null;
}

/** ISO 8601 票面本地时间 → 旧结构的 date / time 两个字段 */
function splitDateTime(iso: string | null | undefined): { date: string; time: string | null } {
  if (!iso) return { date: '', time: null };
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/.exec(iso);
  if (!m) return { date: iso.slice(0, 10), time: null };
  return { date: m[1], time: `${m[2]}:${m[3]}:${m[4] ?? '00'}` };
}

export function toLegacy(r: ReceiptV2): ReceiptResult {
  const { date, time } = splitDateTime(r.transaction_at?.value);

  const items: ItemLine[] = r.line_items.map((i) => ({
    name: i.name,
    ...(i.qty !== undefined ? { qty: i.qty } : {}),
    ...(i.unit_price !== undefined ? { unitPrice: i.unit_price } : {}),
    amount: i.amount,
  }));

  // 调整项统一进 charges：折扣 / 优惠券为负数，附加费为正数。
  // v1 的 validateRecord 原本把负金额判为 error，已同步修正。
  const charges: ItemLine[] = r.adjustments.map((a) => ({
    name: a.label,
    amount: a.amount,
  }));

  const taxAdj = r.adjustments.find((a) => a.type === 'tax');
  const totalValue = r.totals.paid ?? r.totals.payable ?? r.totals.original ?? null;

  return {
    merchant: asField(r.merchant),
    date: r.transaction_at
      ? { value: date, confidence: r.transaction_at.confidence, source: r.transaction_at.source }
      : null,
    time,
    ticketNo: asField(r.order_no),
    total:
      totalValue !== null
        ? {
            value: totalValue,
            confidence: (r.quality.field_scores?.paid as number | undefined) ?? 0.6,
            source: 'totals.paid',
          }
        : null,
    tax: taxAdj
      ? { value: taxAdj.amount, confidence: taxAdj.confidence, source: taxAdj.source }
      : null,
    items,
    charges,
    itemSum: round2(items.reduce((s, i) => s + i.amount, 0)),
    chargeSum: round2(charges.reduce((s, c) => s + c.amount, 0)),
    rawRows: r.raw_rows,
    warnings: r.quality.warnings,
  };
}
