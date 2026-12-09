/**
 * P0-5 · 推断值标注 + 防编造证据校验（E1~E6）
 *
 * 全程纯本地：applyKiePatch 只消费 KieInput 与本地 mock 补丁，无任何网络调用。
 */
import { describe, expect, it } from 'vitest';
import type { OcrLine } from '../src/ocr/client';
import { buildKieInput, type KieInput, type KieSpan } from '../src/extract/v2/kieInput';
import {
  applyKiePatch,
  KIE_PATCH_VERSION,
  type KiePatch,
} from '../src/extract/v2/kiePatch';
import { extractReceiptV2 } from '../src/extract/v2/pipeline';
import { applyEdits } from '../src/schema/applyEdits';
import { SCHEMA_VERSION } from '../src/schema/v2';
import { ARABICA } from './fixtures/receipts';
import { ln } from './fixtures/recall';

const UNBALANCED: OcrLine[] = [
  ln('老王川菜馆', 10, 10, 200),
  ln('2026-12-08 12:35', 40, 10, 260),
  ln('米饭', 100, 10, 80),
  ln('10.00', 100, 410, 60),
  ln('实收 100.00', 160, 10, 220),
];

const draft = extractReceiptV2(ARABICA);
const input: KieInput = buildKieInput(ARABICA, draft);

function spanIdByRaw(needle: string, source: KieInput = input): string {
  for (const row of source.rows) {
    for (const span of row.spans) {
      if (span.raw.includes(needle) || span.text.includes(needle)) return span.id;
    }
  }
  throw new Error(`找不到 span: ${needle}`);
}

function numericSpanByValue(value: number, source: KieInput = input): KieSpan {
  for (const row of source.rows) {
    for (const span of row.spans) {
      if (span.numeric && span.value === value) return span;
    }
  }
  throw new Error(`找不到 numeric span: ${value}`);
}

function basePatch(overrides: Partial<KiePatch> = {}): KiePatch {
  return { schema_version: KIE_PATCH_VERSION, evidence: [], ...overrides };
}

describe('P0-5 · reconcile 推断值标注（只增不改）', () => {
  it('三张真票勾稽自洽的补全不标 inferred、不产生新 warning', () => {
    expect(draft.totals.totals_meta).toBeUndefined();
    expect(draft.quality.warnings.some((w) => w.includes('勾稽推导值'))).toBe(false);
    expect(draft.quality.needs_review).toBe(false);
  });

  it('票面从未出现的反推金额标 inferred + 写 warning + 强制 needs_review', () => {
    const r = extractReceiptV2(UNBALANCED);
    expect(r.totals.totals_meta?.original).toBe('inferred');
    expect(r.totals.totals_meta?.payable).toBe('inferred');
    expect(r.quality.warnings.some((w) => w.includes('为勾稽推导值，非票面观测'))).toBe(true);
    expect(r.quality.needs_review).toBe(true);
  });

  it('applyEdits 人工修正同步标 origin=manual，且不破坏旧夹具断言', () => {
    const edited = applyEdits(draft, {
      merchant: '阿拉比卡（前滩店）',
      date: '2026-11-12',
      time: '12:16',
      ticketNo: 'MANUAL-001',
      total: 120,
      items: [{ name: '咖啡拿铁', qty: 3, unitPrice: 40, amount: 120 }],
      charges: [{ name: '折扣', amount: -15 }],
    });
    expect(edited.merchant?.origin).toBe('manual');
    expect(edited.transaction_at?.origin).toBe('manual');
    expect(edited.order_no?.origin).toBe('manual');
    expect(edited.line_items[0].origin).toBe('manual');
    expect(edited.adjustments[0].origin).toBe('manual');
    expect(edited.totals.totals_meta?.paid).toBe('manual');
    expect(edited.totals.paid).toBe(120);
    expect(edited.merchant?.source).toBe('manual');
    expect(edited.quality.needs_review).toBe(false);
    expect(edited.schema_version).toBe(SCHEMA_VERSION);
  });
});

describe('applyKiePatch · E3 证据重建 source（禁止模型自报）', () => {
  it('文本字段的 source / source_bbox / confidence / origin 全部由引用 span 重建', () => {
    const dateSpanId = spanIdByRaw('时间: 2026-11-12');
    const out = applyKiePatch(
      input,
      basePatch({
        fields: {
          transaction_at: {
            value: '2026-11-12T12:16:42',
            confidence: 0.01,
            source: 'HALLUCINATED_SOURCE',
          },
        },
        evidence: [{ field_path: 'transaction_at', span_ids: [dateSpanId] }],
      }),
    );
    expect(out).not.toBeNull();
    expect(out!.transaction_at?.value).toBe('2026-11-12T12:16:42');
    expect(out!.transaction_at?.source).toContain('时间: 2026-11-12');
    expect(out!.transaction_at?.source).not.toContain('HALLUCINATED_SOURCE');
    expect(out!.transaction_at?.origin).toBe('observed');
    expect(out!.transaction_at?.confidence).toBeGreaterThan(0.5);
    expect(out!.transaction_at?.source_bbox?.length).toBe(4);
    expect(out!.quality.needs_review).toBe(false);
  });

  it('数值字段 E4 通过后 source 仍由 span.raw 重建、source_bbox 由 span bbox 生成', () => {
    const span141 = numericSpanByValue(141);
    const out = applyKiePatch(
      input,
      basePatch({
        line_items: [
          {
            type: 'goods',
            name: '咖啡拿铁',
            amount: 141,
            confidence: 0.01,
            source: 'HALLUCINATED',
          },
        ],
        evidence: [{ field_path: 'line_items[0].amount', span_ids: [span141.id] }],
      }),
    );
    expect(out!.line_items).toHaveLength(1);
    expect(out!.line_items[0].source).toBe('141');
    expect(out!.line_items[0].origin).toBe('observed');
    expect(out!.line_items[0].source_bbox?.length).toBe(4);
    expect(out!.quality.needs_review).toBe(false);
  });
});

describe('applyKiePatch · E1 / E2 / E4 证据校验与丢弃', () => {
  it('E1：无证据字段被丢弃，回到 draft 原值', () => {
    const out = applyKiePatch(
      input,
      basePatch({
        fields: {
          merchant: { value: '编造的商户', confidence: 0.99, source: 'hallucinated' },
        },
      }),
    );
    expect(out).not.toBeNull();
    expect(out!.merchant?.value).toBe(draft.merchant?.value);
    expect(out!.quality.warnings.some((w) => w.includes('已丢弃') && w.includes('E1'))).toBe(true);
    expect(out!.quality.needs_review).toBe(true);
  });

  it('E2：span_ids 不存在时丢弃该字段并写 warning', () => {
    const out = applyKiePatch(
      input,
      basePatch({
        fields: {
          order_no: { value: 'FAKE-001', confidence: 0.9, source: 'x' },
        },
        evidence: [{ field_path: 'order_no', span_ids: ['r999s999'] }],
      }),
    );
    expect(out!.order_no?.value).toBe(draft.order_no?.value);
    expect(out!.quality.warnings.some((w) => w.includes('E2'))).toBe(true);
    expect(out!.quality.needs_review).toBe(true);
  });

  it('E4：数值定位不到 numeric span 时丢弃；定位得到则写入并标 observed', () => {
    const dateSpanId = spanIdByRaw('时间: 2026-11-12');
    const bad = applyKiePatch(
      input,
      basePatch({
        totals: { paid: 999 },
        evidence: [{ field_path: 'totals.paid', span_ids: [dateSpanId] }],
      }),
    );
    expect(bad!.totals.paid).toBe(draft.totals.paid);
    expect(bad!.quality.warnings.some((w) => w.includes('E4'))).toBe(true);
    expect(bad!.quality.needs_review).toBe(true);

    const span141 = numericSpanByValue(141);
    const good = applyKiePatch(
      input,
      basePatch({
        totals: { paid: 141 },
        evidence: [{ field_path: 'totals.paid', span_ids: [span141.id] }],
      }),
    );
    expect(good!.totals.paid).toBe(141);
    expect(good!.totals.totals_meta?.paid).toBe('observed');
    expect(good!.quality.needs_review).toBe(false);
  });
});

describe('applyKiePatch · E5 / E6 与异常回退', () => {
  it('E5：模型不得改 schema_version / quality / raw_rows，忽略并记 warning', () => {
    const evil = {
      schema_version: KIE_PATCH_VERSION,
      evidence: [],
      quality: { needs_review: false, engine: 'vlm' },
      raw_rows: ['模型伪造的原文'],
    } as unknown as KiePatch;
    const out = applyKiePatch(input, evil);
    expect(out).not.toBeNull();
    expect(out!.schema_version).toBe(SCHEMA_VERSION);
    expect(out!.raw_rows).toEqual(draft.raw_rows);
    expect(out!.quality.engine).toBe(draft.quality.engine);
    expect(out!.quality.warnings.some((w) => w.includes('受保护字段'))).toBe(true);
    expect(out!.quality.needs_review).toBe(true);
  });

  it('E6：任一字段被丢弃即追加 warning 并强制 needs_review=true', () => {
    const out = applyKiePatch(
      input,
      basePatch({
        fields: { merchant: { value: 'X', confidence: 0.9, source: 'x' } },
      }),
    );
    expect(out!.quality.needs_review).toBe(true);
    expect(out!.quality.warnings.length).toBeGreaterThan(draft.quality.warnings.length);
    expect(out!.quality.warnings.at(-1)).toContain('已丢弃');
  });

  it('草稿含勾稽推断值时强制 needs_review=true（推断值不得当观测交付）', () => {
    const unbalancedDraft = extractReceiptV2(UNBALANCED);
    const unbalancedInput = buildKieInput(UNBALANCED, unbalancedDraft);
    const out = applyKiePatch(unbalancedInput, basePatch());
    expect(out).not.toBeNull();
    expect(out!.quality.needs_review).toBe(true);
    expect(out!.quality.warnings.some((w) => w.includes('推断值'))).toBe(true);
  });

  it('协议版本错误 / evidence 形状非法 → 返回 null，调用方可静默回退', () => {
    expect(
      applyKiePatch(input, { ...basePatch(), schema_version: 'wrong' } as unknown as KiePatch),
    ).toBeNull();
    expect(
      applyKiePatch(input, { schema_version: KIE_PATCH_VERSION } as unknown as KiePatch),
    ).toBeNull();
  });

  it('模型只输出补丁：未给补丁的字段仍是 draft 原值，parseReceiptV2 是唯一出口', () => {
    const out = applyKiePatch(input, basePatch());
    expect(out).not.toBeNull();
    expect(out!.schema_version).toBe(SCHEMA_VERSION);
    expect(out!.merchant?.value).toBe(draft.merchant?.value);
    expect(out!.line_items).toEqual(draft.line_items);
    expect(out!.raw_rows).toEqual(draft.raw_rows);
    expect(() => JSON.stringify(out)).not.toThrow();
  });
});
