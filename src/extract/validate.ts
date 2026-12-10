/**
 * 校对校验
 *
 * OCR 抽出来的结果不能直接信，导出前要挡一道。
 * 这里只做"能算出来"的校验，不做语义猜测。
 */
import type { ItemLine } from './types';

export interface Issue {
  field: 'merchant' | 'date' | 'total' | 'time' | 'tax' | 'items' | 'charges';
  level: 'error' | 'warn';
  message: string;
}

export interface RecordLike {
  merchant: string;
  date: string;
  /** 以下两个字段来自校对界面的手动修正，为空时不校验 */
  time?: string;
  tax?: number | null;
  total: number | null;
  items: ItemLine[];
  charges: ItemLine[];
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * 真实日期校验：格式正则挡不住 2026-13-45、2026-02-30 这类不存在的日期。
 * 用 UTC 构造再回读年月日，避免本地时区把月末算到前一天。
 */
export function isValidDate(input: string): boolean {
  const m = DATE_RE.exec(input.trim());
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (y < 1900 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

export function validateRecord(r: RecordLike): Issue[] {
  const issues: Issue[] = [];

  if (!r.merchant.trim()) {
    issues.push({ field: 'merchant', level: 'warn', message: '商户名为空' });
  }

  const date = r.date.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    issues.push({ field: 'date', level: 'error', message: '日期格式应为 YYYY-MM-DD' });
  } else if (!isValidDate(date)) {
    issues.push({ field: 'date', level: 'error', message: '日期不存在，请检查月份和日' });
  }

  if (r.time && !/^([01]?\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(r.time.trim())) {
    issues.push({ field: 'time', level: 'warn', message: '时间格式应为 HH:MM:SS' });
  }
  if (r.tax != null && (!Number.isFinite(r.tax) || r.tax < 0)) {
    issues.push({ field: 'tax', level: 'warn', message: '税额不合法' });
  }
  const badItem = r.items.find((i) => !Number.isFinite(i.amount) || i.amount < 0);
  if (badItem) {
    issues.push({ field: 'items', level: 'error', message: `明细「${badItem.name || '未命名'}」金额不合法` });
  }
  // v2 起 charges 承载全部调整项，折扣 / 优惠券是有符号负数，
  // 不能再把负金额判为非法；下方勾稽求和也依赖这个符号语义。
  const badCharge = r.charges.find((c) => !Number.isFinite(c.amount));
  if (badCharge) {
    issues.push({ field: 'charges', level: 'error', message: `调整项「${badCharge.name || '未命名'}」金额不合法` });
  }

  if (r.total === null || !Number.isFinite(r.total) || r.total <= 0) {
    issues.push({ field: 'total', level: 'error', message: '合计金额缺失或不合法' });
    return issues;
  }

  const sum = round2(
    r.items.reduce((s, i) => s + i.amount, 0) + r.charges.reduce((s, c) => s + c.amount, 0),
  );

  // 明细为空时无从校验，不报警
  if (sum > 0 && Math.abs(sum - r.total) > 0.02) {
    issues.push({
      field: 'total',
      level: 'warn',
      message: `明细+附加费合计 ${sum.toFixed(2)} 与票面合计 ${r.total.toFixed(2)} 不一致`,
    });
  }

  return issues;
}
