/**
 * Task #3 · P0-5 防编造「主链路」端到端回归（F7 / F5-1~F5-5）
 *
 * 与 test/kiePatch.spec.ts 的区别：这里每一条关键断言都走
 *   extractReceiptV2Async(lines, fallback) → applyKiePatch → reconcile → parseReceiptV2，
 * 不是直接调 applyKiePatch 的孤立模块自证。
 *
 * 既有 8 个测试文件一字不改；本文件是第 9 个 P0 范围内的测试文件。
 * 全程纯本地：fallback 都是本地 mock，无任何网络 / 云端 / Provider 调用。
 */
import { describe, expect, it } from 'vitest';
import type { OcrLine } from '../src/ocr/client';
import { buildKieInput, type KieInput } from '../src/extract/v2/kieInput';
import {
  applyKiePatch,
  KIE_PATCH_VERSION,
  type KiePatch,
} from '../src/extract/v2/kiePatch';
import { extractReceiptV2, extractReceiptV2Async } from '../src/extract/v2/pipeline';
import {
  emptyFieldScores,
  reconcile,
  type FallbackExtractor,
} from '../src/extract/v2/validate';
import {
  emptyReceiptV2,
  SCHEMA_VERSION,
  type ReceiptV2,
} from '../src/schema/v2';
import { ARABICA } from './fixtures/receipts';
import { ln } from './fixtures/recall';

/** 勾稽不平票：明细 10 / 实收 100，needs_review=true，必走兜底 */
const UNBALANCED: OcrLine[] = [
  ln('老王川菜馆', 10, 10, 200),
  ln('2026-12-08 12:35', 40, 10, 260),
  ln('米饭', 100, 10, 80),
  ln('10.00', 100, 410, 60),
  ln('实收 100.00', 160, 10, 220),
];

/** 缺日期但金额自洽：needs_review 仅因 !transaction_at；local 必然含「未识别到交易时间」 */
const NO_DATE: OcrLine[] = [
  ln('老王川菜馆', 10, 10, 200),
  ln('米饭', 100, 10, 80),
  ln('10.00', 100, 410, 60),
  ln('实收 10.00', 160, 10, 220),
];

/** 构造一个字段齐全、可直接送 reconcile 的草稿，用于精确控制 totals */
function draftWith(totals: ReceiptV2['totals']): ReceiptV2 {
  const r = emptyReceiptV2();
  r.merchant = { value: '老王川菜馆', confidence: 0.9, source: '老王川菜馆' };
  r.order_no = { value: 'A001', confidence: 0.9, source: 'A001' };
  r.transaction_at = {
    value: '2026-12-08T12:35:00',
    confidence: 0.9,
    source: '2026-12-08 12:35',
  };
  r.line_items = [
    { type: 'goods', name: '米饭', amount: 10, confidence: 0.9, source: '10.00' },
  ];
  r.totals = totals;
  r.quality = {
    overall: 0.9,
    engine: 'local',
    needs_review: false,
    warnings: [],
    field_scores: emptyFieldScores() as unknown as Record<string, number>,
  };
  return r;
}

describe('F7 · 主链路端到端防编造（extractReceiptV2Async）', () => {
  it('① A-探针：无 evidence 的编造日期被丢弃回 null，needs_review=true，warning 含 E1', async () => {
    const local = extractReceiptV2(NO_DATE);
    expect(local.quality.needs_review).toBe(true);
    expect(local.quality.warnings).toContain('未识别到交易时间');

    const invented: KiePatch = {
      schema_version: KIE_PATCH_VERSION,
      fields: {
        transaction_at: {
          value: '1999-01-01T00:00:00',
          confidence: 0.99,
          source: 'MODEL_INVENTED_NO_EVIDENCE',
        },
      },
      evidence: [],
    };

    const r = await extractReceiptV2Async(NO_DATE, async () => invented);

    expect(r.transaction_at).toBeNull();
    expect(r.quality.needs_review).toBe(true);
    expect(r.quality.engine).toBe('vlm');
    expect(r.quality.warnings.some((w) => w.includes('已丢弃') && w.includes('E1'))).toBe(true);
    // F5-2：local 原有 warning 原样保留且只出现一次，模型自报 source 不进 warnings
    expect(r.quality.warnings.filter((w) => w.includes('未识别到交易时间'))).toHaveLength(1);
    expect(r.quality.warnings.filter((w) => w.includes('MODEL_INVENTED_NO_EVIDENCE'))).toHaveLength(0);
    expect(r.quality.warnings.filter((w) => w.includes('已丢弃') && w.includes('E1'))).toHaveLength(1);
  });

  it('② 合法 KiePatch（真实 span_ids）在主链生效，E3 强制重建 source / confidence / origin', async () => {
    const input: KieInput = buildKieInput(UNBALANCED, extractReceiptV2(UNBALANCED));
    const span = input.rows[0].spans[0];
    const patch: KiePatch = {
      schema_version: KIE_PATCH_VERSION,
      fields: {
        merchant: {
          value: '老王川菜馆（证据已锚定）',
          confidence: 0.01,
          source: 'MODEL_SELF_REPORT',
        },
      },
      evidence: [{ field_path: 'merchant', span_ids: [span.id] }],
    };

    const r = await extractReceiptV2Async(UNBALANCED, async () => patch);

    expect(r.quality.engine).toBe('vlm');
    expect(r.merchant?.value).toBe('老王川菜馆（证据已锚定）');
    // 只有主链接了 applyKiePatch 才会出现这三个重建结果
    expect(r.merchant?.source).toBe(span.raw);
    expect(r.merchant?.source).not.toContain('MODEL_SELF_REPORT');
    expect(r.merchant?.confidence).toBeCloseTo(span.confidence, 5);
    expect(r.merchant?.origin).toBe('observed');
    expect(r.merchant?.source_bbox?.length).toBe(4);
    expect(r.quality.warnings.some((w) => w.includes('已丢弃'))).toBe(false);
  });

  it('③ E5 / F5-1：模型试图改 raw_rows / warnings / field_scores / schema_version 均不生效', async () => {
    const local = extractReceiptV2(NO_DATE);
    const evil = {
      schema_version: KIE_PATCH_VERSION,
      evidence: [],
      raw_rows: ['模型伪造原文'],
      warnings: ['模型注入的假 warning A'],
      quality: {
        needs_review: false,
        warnings: ['模型注入的假 warning B'],
        field_scores: { merchant: 0.98765 },
        overall: 0.99,
        engine: 'vlm',
      },
    } as unknown as KiePatch;

    const r = await extractReceiptV2Async(NO_DATE, async () => evil);

    expect(r.schema_version).toBe(SCHEMA_VERSION);
    expect(r.raw_rows).toEqual(local.raw_rows);
    expect(r.raw_rows).not.toContain('模型伪造原文');
    expect(r.quality.warnings.some((w) => w.includes('模型注入的假 warning'))).toBe(false);
    expect(r.quality.field_scores?.merchant).toBe(local.quality.field_scores?.merchant);
    expect(Object.values(r.quality.field_scores ?? {}).some((v) => v === 0.98765)).toBe(false);
    expect(r.quality.overall).toBeLessThan(0.99);
    expect(r.quality.needs_review).toBe(true);
    expect(r.quality.warnings.some((w) => w.includes('受保护字段') && w.includes('E5'))).toBe(true);
    // F5-1：extraWarnings 来自 cleaned，模型文本没有借新通道流回输出
    expect(r.quality.warnings.filter((w) => w.includes('受保护字段'))).toHaveLength(3);
  });

  it('④ D-1/D-7：{} / 字符串 / 数字 / 数组 / null / undefined / 抛异常 → engine=local 完整回退', async () => {
    const local = extractReceiptV2(UNBALANCED);
    const invalids: unknown[] = [{}, 'garbage', 42, ['array'], null, undefined];
    for (const value of invalids) {
      const fb = (async () => value) as unknown as FallbackExtractor;
      const r = await extractReceiptV2Async(UNBALANCED, fb);
      expect(r.quality.engine).toBe('local');
      expect(r).toEqual(local);
    }
    const throwing = (async () => {
      throw new Error('provider down');
    }) as unknown as FallbackExtractor;
    const thrown = await extractReceiptV2Async(UNBALANCED, throwing);
    expect(thrown.quality.engine).toBe('local');
    expect(thrown).toEqual(local);
  });

  it('⑤ F6：totals 带 change 的两种数值巧合都仍正确标 inferred', () => {
    // 案例 A：paid=100 / change=10 / 明细[10] —— 找零 10 恰好等于反推值
    const a = reconcile(draftWith({ paid: 100, change: 10 }));
    expect(a.totals.totals_meta?.original).toBe('inferred');
    expect(a.totals.totals_meta?.payable).toBe('inferred');
    expect(a.quality.warnings.some((w) => w.includes('为勾稽推导值，非票面观测'))).toBe(true);
    expect(a.quality.needs_review).toBe(true);

    // 案例 B：paid=10 / change=10 / 明细[10] —— 勾稽自洽但仍是纯反推
    const b = reconcile(draftWith({ paid: 10, change: 10 }));
    expect(b.totals.totals_meta?.original).toBe('inferred');
    expect(b.totals.totals_meta?.payable).toBe('inferred');
    expect(b.quality.warnings.some((w) => w.includes('为勾稽推导值，非票面观测'))).toBe(true);
    expect(b.quality.needs_review).toBe(true);
  });

  it('⑥ F4：二次 reconcile 不洗白 needs_review；opts 通道可强制置位并追加可信 warning', () => {
    const once = reconcile(draftWith({ paid: 100, change: 10 }));
    expect(once.quality.needs_review).toBe(true);
    expect(once.totals.totals_meta?.original).toBe('inferred');

    const twice = reconcile(once);
    expect(twice.quality.needs_review).toBe(true);
    expect(twice.totals.totals_meta?.original).toBe('inferred');
    expect(twice.totals.totals_meta?.payable).toBe('inferred');
    // 二次调用不得重复追加推导 warning
    expect(
      twice.quality.warnings.filter((w) => w.includes('为勾稽推导值，非票面观测')).length,
    ).toBe(once.quality.warnings.filter((w) => w.includes('为勾稽推导值，非票面观测')).length);

    const healthy = extractReceiptV2(ARABICA);
    expect(healthy.quality.needs_review).toBe(false);
    const forced = reconcile(healthy, {
      forceNeedsReview: true,
      extraWarnings: ['确定性警告'],
    });
    expect(forced.quality.needs_review).toBe(true);
    expect(forced.quality.warnings.filter((w) => w === '确定性警告')).toHaveLength(1);
    expect(forced.totals.totals_meta).toBeUndefined();
  });
});

describe('F3 双轨兼容 + F5-4 / F5-5 边界', () => {
  it('F3：旧式 fallback 返回完整 ReceiptV2 → 兼容路径，engine=vlm 且字段生效', async () => {
    const r = await extractReceiptV2Async(UNBALANCED, async (input: KieInput) => ({
      ...input.draft,
      merchant: {
        value: '老王川菜馆（已复核）',
        confidence: 0.99,
        source: 'observed-span',
      },
    }));
    expect(r.quality.engine).toBe('vlm');
    expect(r.merchant?.value).toBe('老王川菜馆（已复核）');
    expect(r.schema_version).toBe(SCHEMA_VERSION);
  });

  it('F3：旧式单参实现把 KieInput 当 draft 展开时仍走兼容路径（v2.spec.ts:144 同构）', async () => {
    const fallback = async (draft: ReceiptV2) => ({
      ...draft,
      merchant: { value: '老王川菜馆（已复核）', confidence: 0.99, source: 'vlm' },
    });
    const r = await extractReceiptV2Async(
      UNBALANCED,
      fallback as unknown as FallbackExtractor,
    );
    const local = extractReceiptV2(UNBALANCED);
    expect(r.quality.engine).toBe('vlm');
    expect(r.merchant?.value).toBe('老王川菜馆（已复核）');
    expect(r.schema_version).toBe(SCHEMA_VERSION);
    expect(r.raw_rows).toEqual(local.raw_rows);
  });

  it('F5-4：兼容分支不传 opts，local 已有 warning 不二次追加、不出现「已丢弃」', async () => {
    const local = extractReceiptV2(UNBALANCED);
    expect(local.quality.warnings.length).toBeGreaterThan(0);

    const r = await extractReceiptV2Async(UNBALANCED, async (input: KieInput) => ({
      ...input.draft,
      merchant: {
        value: '老王川菜馆（旧式兼容）',
        confidence: 0.99,
        source: 'legacy',
      },
    }));

    expect(r.quality.engine).toBe('vlm');
    expect(r.merchant?.value).toBe('老王川菜馆（旧式兼容）');
    expect(
      r.quality.warnings.some((w) => w.includes('已丢弃') || w.includes('受保护字段')),
    ).toBe(false);
    // 二次 reconcile 的确定性 warning（勾稽不平）不重复
    expect(r.quality.warnings.filter((w) => w.includes('金额勾稽不平'))).toHaveLength(1);
  });

  it('F5：兼容分支同样不能伪造 raw_rows / warnings / field_scores / schema_version', async () => {
    const local = extractReceiptV2(UNBALANCED);
    const evil: ReceiptV2 = {
      ...local,
      raw_rows: ['模型伪造原文'],
      quality: {
        ...local.quality,
        needs_review: false,
        warnings: ['模型注入的假 warning'],
        field_scores: { merchant: 0.98765 },
        overall: 0.99,
        engine: 'vlm',
      },
    };

    const r = await extractReceiptV2Async(UNBALANCED, async () => evil);

    // engine=vlm 证明补丁确实进入合并，而不是被形状校验短路回退
    expect(r.quality.engine).toBe('vlm');
    expect(r.schema_version).toBe(SCHEMA_VERSION);
    expect(r.raw_rows).toEqual(local.raw_rows);
    expect(r.quality.warnings.some((w) => w.includes('模型注入的假 warning'))).toBe(false);
    expect(r.quality.field_scores?.merchant).toBe(local.quality.field_scores?.merchant);
    expect(Object.values(r.quality.field_scores ?? {}).some((v) => v === 0.98765)).toBe(false);
    expect(r.quality.overall).toBeLessThan(0.99);
    expect(r.quality.needs_review).toBe(true);
  });

  it('F5-5：isPatch 分支 applyKiePatch 返回 null → return local，不留半截 warning、不标 vlm', async () => {
    const local = extractReceiptV2(NO_DATE);
    // 协议版本错：显式拒绝任何 kie-patch/* 串，绝不落到兼容路径标 vlm
    const wrongVersion = {
      schema_version: 'kie-patch/0.9',
      evidence: [],
    } as unknown as KiePatch;
    const r1 = await extractReceiptV2Async(NO_DATE, async () => wrongVersion);
    expect(r1).toEqual(local);
    expect(r1.quality.engine).toBe('local');

    // evidence 形状非法：applyKiePatch 返回 null
    const badEvidence = {
      schema_version: KIE_PATCH_VERSION,
    } as unknown as KiePatch;
    expect(applyKiePatch(buildKieInput(NO_DATE, local), badEvidence)).toBeNull();
    const r2 = await extractReceiptV2Async(NO_DATE, async () => badEvidence);
    expect(r2).toEqual(local);
    expect(r2.quality.engine).toBe('local');
    expect(r2.quality.warnings.some((w) => w.includes('已丢弃'))).toBe(false);
    expect(r2.quality.warnings.filter((w) => w.includes('未识别到交易时间'))).toHaveLength(1);
  });
});
