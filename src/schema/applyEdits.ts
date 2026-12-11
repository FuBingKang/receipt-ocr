/**
 * 把人工校对结果合并回 v2 契约
 *
 * 生产环境里「校对后」和「识别时」必须输出同一份 Schema，
 * 否则下游要写两套解析。这里保留原始的 confidence / source_bbox / quality，
 * 只覆盖被用户改动的值，并把置信度提到 0.99、标 needs_review=false。
 *
 * P0-5：人工修正过的字段同步标 origin='manual'，与 observed / inferred 区分，
 * 便于 UI 显示「人工」徽标、下游过滤推断值。全部是 optional 字段，不破坏旧夹具。
 */
import type { ReceiptRecord } from '../export/csv';
import { parseReceiptV2, type ReceiptV2 } from './v2';

const MANUAL = 'manual';

export function applyEdits(base: ReceiptV2, record: ReceiptRecord): ReceiptV2 {
  const out: ReceiptV2 = JSON.parse(JSON.stringify(base)) as ReceiptV2;

  const merchant = record.merchant.trim();
  if (merchant) {
    out.merchant = {
      value: merchant,
      confidence: 0.99,
      source: MANUAL,
      origin: 'manual',
      ...(base.merchant?.source_bbox ? { source_bbox: base.merchant.source_bbox } : {}),
    };
  }

  const date = record.date.trim();
  if (date) {
    const t = record.time.trim();
    const hhmmss = /^\d{2}:\d{2}(?::\d{2})?$/.test(t)
      ? (t.length === 5 ? `${t}:00` : t)
      : '00:00:00';
    out.transaction_at = {
      value: `${date}T${hhmmss}`,
      confidence: 0.99,
      source: MANUAL,
      origin: 'manual',
      ...(base.transaction_at?.source_bbox ? { source_bbox: base.transaction_at.source_bbox } : {}),
    };
  }

  const ticketNo = record.ticketNo.trim();
  if (ticketNo) {
    out.order_no = {
      value: ticketNo,
      confidence: 0.99,
      source: MANUAL,
      origin: 'manual',
      ...(base.order_no?.source_bbox ? { source_bbox: base.order_no.source_bbox } : {}),
    };
  }

  if (record.total !== null) {
    out.totals.paid = record.total;
    out.totals.totals_meta = {
      ...(out.totals.totals_meta ?? {}),
      paid: 'manual',
    };
  }

  out.line_items = record.items.map((it, i) => {
    const prev = base.line_items[i];
    return {
      type: prev?.type ?? 'goods',
      name: it.name,
      ...(prev?.spec ? { spec: prev.spec } : {}),
      ...(it.qty !== undefined ? { qty: it.qty } : {}),
      ...(it.unitPrice !== undefined ? { unit_price: it.unitPrice } : {}),
      amount: it.amount,
      confidence: 0.99,
      source: MANUAL,
      origin: 'manual' as const,
      ...(prev?.source_bbox ? { source_bbox: prev.source_bbox } : {}),
    };
  });

  out.adjustments = record.charges.map((c, i) => {
    const prev = base.adjustments[i];
    return {
      type: prev?.type ?? (c.amount < 0 ? 'discount' : 'charge'),
      label: c.name,
      amount: c.amount,
      confidence: 0.99,
      source: MANUAL,
      origin: 'manual' as const,
      ...(prev?.source_bbox ? { source_bbox: prev.source_bbox } : {}),
    };
  });

  out.quality.needs_review = false;
  out.quality.warnings = [...base.quality.warnings, '已人工校对'];
  return parseReceiptV2(out);
}
