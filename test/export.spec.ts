import { describe, expect, it } from 'vitest';
import { toCsv, type ReceiptRecord } from '../src/export/csv';
import { isValidDate, validateRecord } from '../src/extract/validate';
import { mergeTemplate, templateKey, type MerchantTemplate } from '../src/store/templates';
import { DEFAULT_MODEL_BASE, modelUrl } from '../src/ocr/models';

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

  it('手动修正的时间、税额不合法时给出提示', () => {
    const issues = validateRecord({ ...base, time: '25:99', tax: -1 });
    expect(issues.some((i) => i.field === 'time' && i.level === 'warn')).toBe(true);
    expect(issues.some((i) => i.field === 'tax' && i.level === 'warn')).toBe(true);
  });

  it('带秒的时间合法，只有时分也兼容', () => {
    expect(validateRecord({ ...base, time: '12:35:47' }).some((i) => i.field === 'time')).toBe(false);
    expect(validateRecord({ ...base, time: '12:35' }).some((i) => i.field === 'time')).toBe(false);
  });

  it('手动修正的明细、调整项金额不是有限数时给出 error', () => {
    const issues = validateRecord({
      ...base,
      items: [{ name: '异常明细', amount: Number.NaN }],
      charges: [{ name: '异常费用', amount: Number.POSITIVE_INFINITY }],
    });
    expect(issues.some((i) => i.field === 'items' && i.level === 'error')).toBe(true);
    expect(issues.some((i) => i.field === 'charges' && i.level === 'error')).toBe(true);
  });

  // v2 起 adjustments 承载折扣 / 优惠券，负数是有符号的合法值，
  // 勾稽求和必须把它算进去，而不是判为非法。
  it('负的调整项合法，并参与明细 + 附加费 = 合计的勾稽', () => {
    const issues = validateRecord({
      ...base,
      total: 51,
      items: [{ name: '米饭', amount: 56 }],
      charges: [{ name: '折扣', amount: -5 }],
    });
    expect(issues).toHaveLength(0);
  });
});

describe('modelUrl', () => {
  it('去掉 base 尾部斜杠后再拼文件名', () => {
    expect(modelUrl('/models/ppocrv5/', 'det.onnx')).toBe('/models/ppocrv5/det.onnx');
    expect(modelUrl('https://cdn.example.com/models', 'rec.onnx')).toBe('https://cdn.example.com/models/rec.onnx');
  });

  it('未配置外部地址时默认走本地目录', () => {
    expect(DEFAULT_MODEL_BASE).toBe('/models/ppocrv5');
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

describe('isValidDate', () => {
  it('格式合法但日期不存在时拒绝', () => {
    expect(isValidDate('2026-13-45')).toBe(false);
    expect(isValidDate('2026-02-30')).toBe(false);
    expect(isValidDate('2026-00-10')).toBe(false);
    expect(isValidDate('2026-12-00')).toBe(false);
  });

  it('闰年 2 月 29 日按年份判断', () => {
    expect(isValidDate('2024-02-29')).toBe(true);
    expect(isValidDate('2026-02-29')).toBe(false);
  });

  it('正常日期通过，格式不对直接拒绝', () => {
    expect(isValidDate('2026-12-08')).toBe(true);
    expect(isValidDate('2026/12/08')).toBe(false);
  });

  it('validateRecord 会把伪日期报成 error', () => {
    const issues = validateRecord({ ...base, date: '2026-13-45' });
    expect(issues.some((i) => i.field === 'date' && i.level === 'error')).toBe(true);
  });
});

describe('mergeTemplate', () => {
  const existing: MerchantTemplate = {
    key: '老王川菜馆',
    merchant: '老王川菜馆',
    chargeNames: ['餐位费'],
    totalAnchor: '实收 | 实收 78.00',
    updatedAt: 1000,
    hits: 5,
  };

  it('重新「记住这个商户」时保留已有 hits，不清零', () => {
    const r = mergeTemplate(existing, { merchant: '老王川菜馆', chargeNames: ['餐位费', '打包费'] }, 2000);
    expect(r.hits).toBe(5);
    expect(r.chargeNames).toEqual(['餐位费', '打包费']);
    expect(r.totalAnchor).toBe('实收 | 实收 78.00');
    expect(r.updatedAt).toBe(2000);
  });

  it('bumpHits 显式传入 hits 时递增', () => {
    const r = mergeTemplate(existing, { ...existing, hits: existing.hits + 1 }, 2000);
    expect(r.hits).toBe(6);
  });

  it('首次保存从 0 开始', () => {
    expect(mergeTemplate(null, { merchant: '老王川菜馆' }).hits).toBe(0);
  });
});
