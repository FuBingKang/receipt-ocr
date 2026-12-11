import { describe, expect, it } from 'vitest';
import type { OcrLine } from '../src/ocr/client';
import { extractReceiptV2, extractReceiptV2Async } from '../src/extract/v2/pipeline';
import { toLegacy } from '../src/extract/v2/legacy';
import { shouldFallback } from '../src/extract/v2/validate';
import { applyEdits } from '../src/schema/applyEdits';
import { parseReceiptV2, safeParseReceiptV2, SCHEMA_VERSION } from '../src/schema/v2';
import { ARABICA, ILDG, ZORBA } from './fixtures/receipts';

const H = 22;
function c(text: string, y: number, x: number, w: number): OcrLine {
  return {
    text,
    confidence: 0.93,
    box: [
      [x, y],
      [x + w, y],
      [x + w, y + H],
      [x, y + H],
    ],
  };
}

describe('extractReceiptV2 · 三家模板差异巨大的小票', () => {
  it('% Arabica：四列版式 + 规格行 + 折扣 + 微信支付', () => {
    const r = extractReceiptV2(ARABICA);
    expect(r.category).toBe('fnb');
    expect(r.merchant?.value).toBe('Arabica上海线下活动店');
    expect(r.order_no?.value).toBe('42411261112164296850060003');
    expect(r.transaction_at?.value).toBe('2026-11-12T12:16:42');
    expect(r.line_items).toHaveLength(1);
    expect(r.line_items[0]).toMatchObject({
      type: 'goods', name: '咖啡拿铁', spec: '大/热/燕麦奶',
      unit_price: 47, qty: 3, amount: 141,
    });
    expect(r.adjustments).toEqual([
      expect.objectContaining({ type: 'discount', amount: -15 }),
    ]);
    expect(r.totals).toMatchObject({ original: 141, payable: 126, paid: 126 });
    expect(r.payments[0]).toMatchObject({ method: 'wechat', amount: 126 });
    expect(r.extras.member_no).toBe('10075794612');
    expect(r.extras.people).toBe('1');
    expect(r.quality.needs_review).toBe(false);
    expect(r.quality.warnings).toHaveLength(0);
  });

  it('ILDG：应收→优惠券→实收→余额支付→实付，实付压过应收', () => {
    const r = extractReceiptV2(ILDG);
    expect(r.category).toBe('fnb');
    expect(r.merchant?.value).toBe('ILDG前滩太古里店');
    expect(r.order_no?.value).toBe('D00317021509908468480');
    expect(r.extras.pickup_no).toBe('T0122');
    expect(r.line_items).toHaveLength(1);
    expect(r.line_items[0]).toMatchObject({ name: '三球杯装', unit_price: 65, qty: 1, amount: 65 });
    expect(r.adjustments).toEqual([expect.objectContaining({ type: 'coupon', amount: -5 })]);
    expect(r.totals).toMatchObject({ original: 65, payable: 65, paid: 60 });
    expect(r.payments[0]).toMatchObject({ method: 'balance', amount: 60 });
    expect(r.totals.paid).not.toBe(r.totals.payable);
    expect(r.quality.needs_review).toBe(false);
  });

  it('ZORBA：服务业小票 + 两行式明细 + 团购支付（v1 完全不覆盖的品类）', () => {
    const r = extractReceiptV2(ZORBA);
    expect(r.category).toBe('service');
    expect(r.merchant?.value).toBe('ZORBA男士形象设计');
    expect(r.order_no?.value).toBe('0062611210008');
    expect(r.transaction_at?.value).toBe('2026-11-21T21:20:00');
    expect(r.line_items).toHaveLength(1);
    expect(r.line_items[0]).toMatchObject({
      type: 'service', unit_price: 157, qty: 1, amount: 157,
    });
    expect(r.line_items[0].name).toContain('洗吹');
    expect(r.adjustments).toHaveLength(0);
    expect(r.totals).toMatchObject({ original: 157, payable: 157, paid: 157 });
    expect(r.payments[0]).toMatchObject({ method: 'groupbuy', amount: 157 });
    expect(r.quality.needs_review).toBe(false);
  });

  it('三张票输出同一份契约：版本、字段级溯源、运行时校验全部成立', () => {
    for (const lines of [ARABICA, ILDG, ZORBA]) {
      const r = extractReceiptV2(lines);
      expect(r.schema_version).toBe(SCHEMA_VERSION);
      // 二次解析幂等：内部产出必须是合法 v2，而不是碰巧形状对
      expect(() => parseReceiptV2(r)).not.toThrow();
      expect(r.merchant?.confidence).toBeGreaterThan(0);
      expect(r.merchant?.source).toBeTruthy();
      expect(r.merchant?.source_bbox?.length).toBeGreaterThanOrEqual(3);
      for (const item of r.line_items) {
        expect(item.confidence).toBeGreaterThan(0);
        expect(item.source_bbox?.length).toBeGreaterThanOrEqual(3);
      }
      expect(r.quality.overall).toBeGreaterThan(0.8);
      expect(r.quality.engine).toBe('local');
      expect(r.raw_rows.length).toBeGreaterThan(5);
    }
  });
});

describe('模板无关：换一套票面标签仍落到同一语义槽位', () => {
  it('买单金额 / 流水号 / 消费日期 / 支付宝 与 实付 / 单号 / 时间 / 微信 等价', () => {
    const lines: OcrLine[] = [
      c('好又多超市 中关村店', 10, 10, 300),
      c('消费日期: 2026-12-08 18:02', 40, 10, 260),
      c('流水号: 20261208002', 70, 10, 300),
      c('品名', 100, 10, 50),
      c('单价', 100, 230, 50),
      c('数量', 100, 320, 50),
      c('金额', 100, 410, 50),
      c('农夫山泉', 130, 10, 120),
      c('1.50', 130, 230, 50),
      c('2', 130, 320, 30),
      c('3.00', 130, 410, 60),
      c('买单金额: 3.00', 170, 10, 180),
      c('支付宝: 3.00', 200, 10, 160),
    ];
    const r = extractReceiptV2(lines);
    expect(r.totals.paid).toBe(3);
    expect(r.order_no?.value).toBe('20261208002');
    expect(r.transaction_at?.value).toBe('2026-12-08T18:02:00');
    expect(r.payments[0]).toMatchObject({ method: 'alipay', amount: 3 });
    expect(r.line_items).toHaveLength(1);
    expect(r.quality.needs_review).toBe(false);
  });
});

/** 明细 10 但实收 100：勾稽必须报不平并触发兜底路由 */
const UNBALANCED: OcrLine[] = [
  c('老王川菜馆', 10, 10, 200),
  c('2026-12-08 12:35', 40, 10, 260),
  c('米饭', 100, 10, 80),
  c('10.00', 100, 410, 60),
  c('实收 100.00', 160, 10, 220),
];

describe('质量路由与 LLM 兜底插拔点', () => {
  it('勾稽不平时明确标记 needs_review 与 warning，不假装识别正确', () => {
    const r = extractReceiptV2(UNBALANCED);
    expect(r.quality.needs_review).toBe(true);
    expect(r.quality.warnings.some((w) => w.includes('勾稽不平'))).toBe(true);
    expect(shouldFallback(r)).toBe(true);
  });

  it('异步入口在低置信时调用兜底，并把 engine 标为 vlm', async () => {
    const fallback = async (draft: ReturnType<typeof extractReceiptV2>) => ({
      ...draft,
      merchant: { value: '老王川菜馆（已复核）', confidence: 0.99, source: 'vlm' },
    });
    const r = await extractReceiptV2Async(UNBALANCED, fallback);
    expect(r.quality.engine).toBe('vlm');
    expect(r.merchant?.value).toBe('老王川菜馆（已复核）');
  });

  it('兜底抛错时静默保留本地结果，主流程不中断', async () => {
    const r = await extractReceiptV2Async(UNBALANCED, async () => {
      throw new Error('network down');
    });
    expect(r.quality.engine).toBe('local');
    expect(r.totals.paid).toBe(100);
  });

  it('健康票据不会触发兜底调用', async () => {
    let called = false;
    await extractReceiptV2Async(ARABICA, async (draft) => {
      called = true;
      return draft;
    });
    expect(called).toBe(false);
  });
});

describe('Schema 运行时校验', () => {
  it('非法数据被挡住并给出字段路径', () => {
    const bad = safeParseReceiptV2({ schema_version: '2.0' });
    expect(bad.success).toBe(false);
    if (!bad.success) expect(bad.issues.length).toBeGreaterThan(0);
  });
});

describe('toLegacy 适配层', () => {
  it('折扣 / 优惠券以负金额进入编辑态，勾稽求和自洽', () => {
    const legacy = toLegacy(extractReceiptV2(ARABICA));
    expect(legacy.merchant?.value).toBe('Arabica上海线下活动店');
    expect(legacy.date?.value).toBe('2026-11-12');
    expect(legacy.time).toBe('12:16:42');
    expect(legacy.total?.value).toBe(126);
    expect(legacy.items).toHaveLength(1);
    expect(legacy.charges).toEqual([{ name: '折扣', amount: -15 }]);
    expect(legacy.itemSum + legacy.chargeSum).toBe(126);
  });
});

describe('applyEdits · 人工校对后仍输出同一份契约', () => {
  it('修正值覆盖原值、保留来源坐标、置信度提升且 Schema 仍合法', () => {
    const base = extractReceiptV2(ARABICA);
    const edited = applyEdits(base, {
      merchant: '阿拉比卡（前滩店）',
      date: '2026-11-12',
      time: '12:16:42',
      ticketNo: 'MANUAL-001',
      total: 120,
      items: [{ name: '咖啡拿铁', qty: 3, unitPrice: 40, amount: 120 }],
      charges: [{ name: '折扣', amount: -15 }],
    });
    expect(edited.schema_version).toBe(SCHEMA_VERSION);
    expect(edited.merchant?.value).toBe('阿拉比卡（前滩店）');
    expect(edited.merchant?.confidence).toBe(0.99);
    expect(edited.merchant?.source).toBe('manual');
    // 校对不能丢掉溯源坐标，否则 UI 的点图定位会失效
    expect(edited.merchant?.source_bbox?.length).toBeGreaterThanOrEqual(3);
    expect(edited.transaction_at?.value).toBe('2026-11-12T12:16:42');
    expect(edited.totals.paid).toBe(120);
    expect(edited.line_items[0].amount).toBe(120);
    expect(edited.adjustments[0].amount).toBe(-15);
    expect(edited.quality.needs_review).toBe(false);
    expect(() => parseReceiptV2(edited)).not.toThrow();
  });
});
