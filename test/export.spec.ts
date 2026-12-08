import { describe, expect, it } from 'vitest';
import { toCsv, type ReceiptRecord } from '../src/export/csv';
import { validateRecord } from '../src/extract/validate';
import { templateKey } from '../src/store/templates';

// 明细 48 + 4 = 52，附加费 4，合计 56
const base: ReceiptRecord = {
  merchant: '老王川菜馆',
  date: '2026-12-08',
  time: '12:35',
  ticketNo: '2026120812345',
  total: 56,
  items: [
    { name: '水煮牛肉', qty: 1, unitPrice: 48, amount: 48 },
    { name: '米饭', qty: 2, unitPrice: 2, amount: 4 },
  ],
  charges: [{ name: '餐位费', amount: 4 }],
};

describe('toCsv', () => {
  it('带 UTF-8 BOM，否则 Excel 打开中文乱码', () => {
    expect(toCsv([base]).startsWith('\ufeff')).toBe(true);
  });

  it('一行一个商品，附加费单独一行，票据字段每行重复', () => {
    const lines = toCsv([base]).replace('\ufeff', '').trim().split('\r\n');
    expect(lines).toHaveLength(4); // 表头 + 2 商品 + 1 附加费
    expect(lines[1]).toContain('商品');
    expect(lines[1]).toContain('水煮牛肉');
    expect(lines[3]).toContain('附加费');
    expect(lines[3]).toContain('餐位费');
    // 票据字段在每行重复，方便直接做透视
    expect(lines[2].startsWith('老王川菜馆,2026-12-08,12:35,2026120812345,56.00')).toBe(true);
  });

  it('含逗号、引号、换行的字段要加引号并转义', () => {
    const tricky: ReceiptRecord = {
      ...base,
      merchant: '老王,川菜"馆"',
      items: [{ name: '宫保\n鸡丁', amount: 30 }],
      charges: [],
    };
    const csv = toCsv([tricky]);
    expect(csv).toContain('"老王,川菜""馆"""');
    expect(csv).toContain('"宫保\n鸡丁"');
  });

  it('没有明细时仍输出一行票据', () => {
    const lines = toCsv([{ ...base, items: [], charges: [] }]).trim().split('\r\n');
    expect(lines).toHaveLength(2);
  });
});

describe('validateRecord', () => {
  it('明细 + 附加费与合计一致时不报警', () => {
    expect(
      validateRecord({ merchant: '老王川菜馆', date: '2026-12-08', total: 56, items: base.items, charges: base.charges }),
    ).toHaveLength(0);
  });

  it('金额不一致给出 warn', () => {
    const issues = validateRecord({ merchant: '老王川菜馆', date: '2026-12-08', total: 99, items: base.items, charges: base.charges });
    expect(issues).toHaveLength(1);
    expect(issues[0].level).toBe('warn');
    expect(issues[0].field).toBe('total');
  });

  it('日期格式不对给出 error', () => {
    const issues = validateRecord({ merchant: '老王', date: '2026/12/08', total: 56, items: base.items, charges: base.charges });
    expect(issues.some((i) => i.field === 'date' && i.level === 'error')).toBe(true);
  });

  it('合计缺失给出 error 并短路', () => {
    const issues = validateRecord({ merchant: '老王', date: '2026-12-08', total: null, items: base.items, charges: base.charges });
    expect(issues.some((i) => i.field === 'total' && i.level === 'error')).toBe(true);
  });
});

describe('templateKey', () => {
  it('全角括号、空格、分隔符归一化后应命中同一条模板', () => {
    expect(templateKey('永辉超市（中关村店）')).toBe(templateKey('永辉超市 中关村店'));
    expect(templateKey('永辉超市-中关村店')).toBe(templateKey('永辉超市中关村店'));
  });

  it('不同门店不应混淆', () => {
    expect(templateKey('永辉超市中关村店')).not.toBe(templateKey('永辉超市五道口店'));
  });
});
