import { describe, expect, it } from 'vitest';
import { extractReceipt } from '../src/extract/extract';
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
});
