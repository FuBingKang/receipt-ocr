import { describe, expect, it } from 'vitest';
import { extractReceipt } from '../src/extract/extract';
import { stripDates } from '../src/extract/normalize';
import type { OcrLine } from '../src/ocr/client';

const H = 22;

/** 构造一个模拟的 OCR 文本框（bbox 为四点多边形） */
function ln(text: string, y: number, x = 10, w = 200, conf = 0.93): OcrLine {
  return {
    text,
    confidence: conf,
    box: [
      [x, y],
      [x + w, y],
      [x + w, y + H],
      [x, y + H],
    ],
  };
}

describe('extractReceipt', () => {
  it('餐饮小票：三列版式 + 餐位费应计入附加费而不是明细', () => {
    const lines: OcrLine[] = [
      ln('欢迎光临 老王川菜馆', 10, 10, 320),
      ln('2026-12-08 12:35', 40, 10, 260),
      ln('桌号:A05 人数:2', 70, 10, 260),
      ln('单号: 2026120812345', 100, 10, 300),
      ln('品名 数量 金额', 130, 10, 260),
      ln('水煮牛肉', 160, 10, 130),
      ln('1', 160, 300, 30),
      ln('48.00', 160, 420, 80),
      ln('干煸四季豆', 190, 10, 150),
      ln('1', 190, 300, 30),
      ln('22.00', 190, 420, 80),
      ln('米饭', 220, 10, 80),
      ln('2', 220, 300, 30),
      ln('4.00', 220, 420, 80),
      ln('小计 74.00', 250, 10, 220),
      ln('餐位费 4.00', 280, 10, 220),
      ln('合计 78.00', 310, 10, 220),
      ln('实收 78.00', 340, 10, 220),
      ln('微信支付 78.00', 370, 10, 260),
    ];

    const r = extractReceipt(lines);

    expect(r.merchant?.value).toBe('老王川菜馆');
    expect(r.date?.value).toBe('2026-12-08');
    expect(r.time).toBe('12:35');
    expect(r.total?.value).toBe(78);
    expect(r.items).toHaveLength(3);
    expect(r.itemSum).toBe(74);
    expect(r.charges).toHaveLength(1);
    expect(r.chargeSum).toBe(4);
    // 74 + 4 = 78，交叉校验应通过，不给 warning
    expect(r.warnings).toHaveLength(0);
    // 强锚点 + 交叉校验通过，置信度应被抬高
    expect(r.total!.confidence).toBeGreaterThan(0.9);
  });

  it('超市小票：四列版式（单价在数量前）应正确区分数量与单价', () => {
    const lines: OcrLine[] = [
      ln('永辉超市 中关村店', 10, 10, 300),
      ln('2026-12-08 18:02', 40, 10, 260),
      ln('收银员:003 流水号:20261208002', 70, 10, 340),
      ln('农夫山泉550ml 1.50 2 3.00', 100, 10, 420),
      ln('金龙鱼调和油5L 59.90 1 59.90', 130, 10, 460),
      ln('心相印抽纸 9.90 2 19.80', 160, 10, 400),
      ln('合计 82.70', 190, 10, 220),
      ln('实付 82.70', 220, 10, 220),
      ln('找零 0.00', 250, 10, 200),
      ln('谢谢惠顾', 280, 10, 160),
    ];

    const r = extractReceipt(lines);

    expect(r.merchant?.value).toBe('永辉超市中关村店');
    expect(r.total?.value).toBe(82.7);
    expect(r.items).toHaveLength(3);
    // 商品名里的 550ml 不能被数字纠错改烂
    expect(r.items[0].name).toBe('农夫山泉550ml');
    expect(r.items[0].qty).toBe(2);
    expect(r.items[0].unitPrice).toBe(1.5);
    expect(r.itemSum).toBe(82.7);
    expect(r.warnings).toHaveLength(0);
  });

  it('脏数据：OCR 把 0/1 认成 O/l 时应能纠正', () => {
    const lines: OcrLine[] = [
      ln('好又多超市', 10, 10, 200),
      ln('2O26-12-O8 19:1O', 40, 10, 280),
      ln('合计 ￥l2.5O', 70, 10, 240),
    ];

    const r = extractReceipt(lines);

    expect(r.merchant?.value).toBe('好又多超市');
    expect(r.date?.value).toBe('2026-12-08');
    expect(r.time).toBe('19:10');
    expect(r.total?.value).toBe(12.5);
  });

  it('长图重叠区：同一行被两个 chunk 各识别一次时只保留一份', () => {
    const lines: OcrLine[] = [
      ln('欢迎光临 老王川菜馆', 10, 10, 320),
      ln('2026-12-08 12:35', 40, 10, 260),
      ln('水煮牛肉', 160, 10, 130),
      ln('1', 160, 300, 30),
      ln('48.00', 160, 420, 80),
      // 下一块的重叠区把同一行又识别了一遍，置信度还更低
      ln('水煮牛肉', 160, 10, 130, 0.8),
      ln('1', 160, 300, 30, 0.8),
      ln('48.00', 160, 420, 80, 0.8),
      ln('米饭', 220, 10, 80),
      ln('2', 220, 300, 30),
      ln('4.00', 220, 420, 80),
      ln('合计 52.00', 310, 10, 220),
    ];

    const r = extractReceipt(lines);

    expect(r.items).toHaveLength(2);
    expect(r.itemSum).toBe(52);
    expect(r.rawRows.filter((t) => t.includes('水煮牛肉'))).toHaveLength(1);
    expect(r.rawRows.some((t) => t === '水煮牛肉 水煮牛肉 1 1 48.00 48.00')).toBe(false);
    expect(r.warnings).toHaveLength(0);
  });

  it('长图重叠区：文本略有差异且纵坐标错开时仍只算一行', () => {
    const lines: OcrLine[] = [
      ln('好又多超市', 10, 10, 200),
      ln('2026-12-08 19:10', 40, 10, 260),
      ln('金龙鱼调和油5L 59.90 1 59.90', 100, 10, 460),
      ln('金龙鱼调和油5L 59.90 1 59.80', 106, 10, 460, 0.7),
      ln('合计 59.90', 190, 10, 220),
    ];

    const r = extractReceipt(lines);

    expect(r.items).toHaveLength(1);
    expect(r.items[0].amount).toBe(59.9);
    expect(r.rawRows.filter((t) => t.includes('金龙鱼'))).toHaveLength(1);
  });

  it('不同行的同名商品不会被去重误删', () => {
    const lines: OcrLine[] = [
      ln('好又多超市', 10, 10, 200),
      ln('2026-12-08 19:10', 40, 10, 260),
      ln('米饭 2.00', 100, 10, 200),
      ln('米饭 2.00', 140, 10, 200),
      ln('合计 4.00', 190, 10, 220),
    ];

    const r = extractReceipt(lines);

    expect(r.items).toHaveLength(2);
    expect(r.itemSum).toBe(4);
  });

  it('裸「实收」也是最高权重锚点，且只取找零之前的金额', () => {
    const lines: OcrLine[] = [
      ln('老王川菜馆', 10, 10, 200),
      ln('2026-12-08 12:35', 40, 10, 260),
      ln('米饭 40.00', 100, 10, 200),
      ln('牛肉 60.00', 130, 10, 200),
      ln('小计 70.00', 160, 10, 220),
      ln('实收 100.00 找零 30.00', 190, 10, 320),
    ];

    const r = extractReceipt(lines);

    expect(r.total?.value).toBe(100);
    expect(r.total?.source).toContain('实收');
    expect(r.itemSum).toBe(100);
    expect(r.warnings).toHaveLength(0);
  });

  it('长单号在前时，日期仍取后面的紧凑日期而不被单号前缀污染', () => {
    const lines: OcrLine[] = [
      ln('好又多超市', 10, 10, 200),
      ln('单号: 2026113012345', 40, 10, 300),
      ln('20261208 19:10', 70, 10, 260),
      ln('合计 10.00', 100, 10, 220),
    ];

    const r = extractReceipt(lines);

    expect(r.date?.value).toBe('2026-12-08');
    expect(r.ticketNo?.value).toBe('2026113012345');
    expect(r.time).toBe('19:10');
  });

  it('只有长单号、没有日期时不伪造日期', () => {
    const lines: OcrLine[] = [
      ln('好又多超市', 10, 10, 200),
      ln('单号 2026120812345', 40, 10, 300),
      ln('合计 10.00', 100, 10, 220),
    ];

    const r = extractReceipt(lines);

    expect(r.date).toBeNull();
    expect(r.ticketNo?.value).toBe('2026120812345');
    expect(r.total?.value).toBe(10);
  });

  it('附加费与合计被 OCR 拼到同一行时，只取附加费自己的金额', () => {
    const lines: OcrLine[] = [
      ln('老王川菜馆', 10, 10, 200),
      ln('2026-12-08 12:35', 40, 10, 260),
      ln('米饭 74.00', 100, 10, 200),
      ln('餐位费 4.00 合计 78.00', 160, 10, 320),
      ln('实收 78.00', 190, 10, 220),
    ];

    const r = extractReceipt(lines);

    expect(r.charges).toHaveLength(1);
    expect(r.charges[0].name).toBe('餐位费');
    expect(r.charges[0].amount).toBe(4);
    expect(r.chargeSum).toBe(4);
    expect(r.total?.value).toBe(78);
    expect(r.warnings).toHaveLength(0);
  });

  it('同一行多个附加费能分别取到各自金额', () => {
    const lines: OcrLine[] = [
      ln('老王川菜馆', 10, 10, 200),
      ln('2026-12-08 12:35', 40, 10, 260),
      ln('米饭 74.00', 100, 10, 200),
      ln('服务费 5.00 餐位费 4.00 合计 83.00', 160, 10, 380),
      ln('实收 83.00', 190, 10, 220),
    ];

    const r = extractReceipt(lines);

    expect(r.charges.map((c) => c.amount)).toEqual([5, 4]);
    expect(r.itemSum).toBe(74);
    expect(r.total?.value).toBe(83);
    expect(r.warnings).toHaveLength(0);
  });

  it('手拍餐饮小票：背景英文词与重复店名不应混进商户名，取餐号可当单号', () => {
    const lines: OcrLine[] = [
      ln('DWN BUTTER ILDG前滩太古里店 ILDG', 10, 10, 420),
      ln('堂食-已支付', 40, 10, 160),
      ln('POS点单-#T0122', 70, 10, 220),
      ln('取餐号:T0122', 100, 10, 180),
      ln('应收 65.00', 130, 10, 180),
      ln('实付 60.00', 160, 10, 180),
    ];

    const r = extractReceipt(lines);

    expect(r.merchant?.value).toBe('ILDG前滩太古里店');
    expect(r.ticketNo?.value).toBe('T0122');
    // 强锚点优先：实付 60 应压过应收 65
    expect(r.total?.value).toBe(60);
  });

  it('票面带秒时抽取结果保留时分秒', () => {
    const lines: OcrLine[] = [
      ln('欢迎光临 老王川菜馆', 10, 10, 320),
      ln('2026-12-08 12:35:47', 40, 10, 260),
      ln('单号: 2026120812345', 100, 10, 300),
      ln('品名 数量 金额', 130, 10, 260),
      ln('美式咖啡', 160, 10, 130),
      ln('1', 160, 300, 30),
      ln('25.00', 160, 420, 80),
      ln('合计 25.00', 310, 10, 220),
      ln('实收 25.00', 340, 10, 220),
    ];
    const r = extractReceipt(lines);
    expect(r.date?.value).toBe('2026-12-08');
    expect(r.time).toBe('12:35:47');
  });
});

describe('stripDates', () => {
  it('8 位以上的单号/紧凑日期从金额候选中剔除，普通金额保留', () => {
    expect(stripDates('单号 2026120812345 合计 10.00')).not.toContain('2026120812345');
    expect(stripDates('合计 10.00')).toContain('10.00');
    expect(stripDates('20261208 19:10 合计 10.00')).toContain('10.00');
  });
});
