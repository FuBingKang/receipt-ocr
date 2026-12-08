/**
 * 校对校验
 *
 * OCR 抽出来的结果不能直接信，导出前要挡一道。
 * 这里只做"能算出来"的校验，不做语义猜测。
 */
import type { ItemLine } from './types';

export interface Issue {
  field: 'merchant' | 'date' | 'total';
  level: 'error' | 'warn';
  message: string;
}

export interface RecordLike {
  merchant: string;
  date: string;
  total: number | null;
  items: ItemLine[];
  charges: ItemLine[];
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function validateRecord(r: RecordLike): Issue[] {
  const issues: Issue[] = [];

  if (!r.merchant.trim()) {
    issues.push({ field: 'merchant', level: 'warn', message: '商户名为空' });
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date.trim())) {
    issues.push({ field: 'date', level: 'error', message: '日期格式应为 YYYY-MM-DD' });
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
