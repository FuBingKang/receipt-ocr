/**
 * CSV 导出
 *
 * 两个坑必须处理：
 * 1. 开头加 UTF-8 BOM，否则 Excel 打开中文是乱码（Windows 版 Excel 默认按 GBK 解）
 * 2. 字段里含逗号/引号/换行要加引号并转义，否则列会错位
 */
import type { ItemLine } from '../extract/types';

/** 校对后可导出的单据记录（字段名和界面上的输入框一一对应） */
export interface ReceiptRecord {
  merchant: string;
  date: string;
  time: string;
  ticketNo: string;
  total: number | null;
  items: ItemLine[];
  charges: ItemLine[];
}

const HEADER = ['商户', '日期', '时间', '单号', '合计', '类型', '品名', '数量', '单价', '金额'];

function esc(value: unknown): string {
  const s = value === null || value === undefined ? '' : String(value);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const money = (n: number | null | undefined) =>
  typeof n === 'number' && Number.isFinite(n) ? n.toFixed(2) : '';

/**
 * 一行一个商品/附加费，票据级字段（商户、日期、合计）在每行重复，
 * 这样可以直接丢进 Excel 做透视表，不用再拆表
 */
export function toCsv(records: ReceiptRecord[]): string {
  const rows: string[] = [HEADER.map(esc).join(',')];

  for (const r of records) {
    const base = [r.merchant, r.date, r.time, r.ticketNo, money(r.total)];

    if (!r.items.length && !r.charges.length) {
      rows.push([...base, '', '', '', '', ''].map(esc).join(','));
      continue;
    }

    for (const it of r.items) {
      rows.push(
        [...base, '商品', it.name, it.qty ?? '', money(it.unitPrice), money(it.amount)].map(esc).join(','),
      );
    }
    for (const c of r.charges) {
      rows.push([...base, '附加费', c.name, '', '', money(c.amount)].map(esc).join(','));
    }
  }

  // \ufeff 是 BOM；行尾用 \r\n 兼容 Excel
  return '\ufeff' + rows.join('\r\n') + '\r\n';
}

/** 通用文本下载，CSV 与结构化 JSON 共用 */
export function downloadText(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // 立刻 revoke 在部分浏览器会让下载中断，延后释放
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadCsv(filename: string, content: string): void {
  downloadText(filename, content, 'text/csv;charset=utf-8');
}
