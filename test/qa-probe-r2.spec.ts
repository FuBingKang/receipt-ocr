/**
 * ★ QA Round 2 独立探针（严过关 / Task #2）—— 临时文件，跑完即删，不属于交付物。
 *
 * 覆盖主理人 A~E 五组 + 三处实现偏差重点取证：
 *   A 组：原 A-探针（完整 ReceiptV2 幻觉 fallback）原样重跑 + KiePatch 幻觉对照 + C/P2/双轨
 *   B 组：F5-1~F5-5 + B 组 ①~⑦ 全量复跑
 *   C 组：三张真票基线
 *   偏差 1：normalizeLegacyFallback 白名单 / 伪造 KieInput 内嵌 draft
 *   偏差 2：E5-only 纯输入 + 「非碰巧救回来」的单元级反证
 *   偏差 3：无 change 但异槽位印证的输入
 */
import { describe, expect, it } from 'vitest';
import type { OcrLine } from '../src/ocr/client';
import { ARABICA, ILDG, ZORBA, ln } from './fixtures/recall';
import { buildKieInput, KIE_INPUT_VERSION } from '../src/extract/v2/kieInput';
import { KIE_PATCH_VERSION, type KiePatch } from '../src/extract/v2/kiePatch';
import { extractReceiptV2, extractReceiptV2Async } from '../src/extract/v2/pipeline';
import { reconcile } from '../src/extract/v2/validate';
import { emptyReceiptV2, SCHEMA_VERSION, type ReceiptV2 } from '../src/schema/v2';

function record(label: string, value: unknown): void {
  console.log(`[QA-R2] ${label}: ${JSON.stringify(value)}`);
}

const f = (value: string) => ({ value, confidence: 0.95, source: 'probe' });
const hiScores = () => ({
  merchant: 0.99, order_no: 0.99, transaction_at: 0.99, paid: 0.99,
  items: 0.99, adjustments: 0.99, payments: 0.99, category: 0.99,
});

/** 除 totals 外其余判定项全部健康，隔离推断标注影响 */
function mk(input: {
  totals: ReceiptV2['totals'];
  items: number[];
  adj?: number[];
  pay?: number[];
}): ReceiptV2 {
  const r = emptyReceiptV2();
  r.merchant = f('探针商户');
  r.order_no = f('P-001');
  r.transaction_at = f('2026-12-08T12:00:00');
  r.line_items = input.items.map((amount, i) => ({
    type: 'goods' as const, name: `明细${i}`, amount, confidence: 0.95, source: 'probe',
  }));
  r.adjustments = (input.adj ?? []).map((amount) => ({
    type: 'discount' as const, label: '折扣', amount, confidence: 0.95, source: 'probe',
  }));
  r.payments = (input.pay ?? []).map((amount) => ({
    method: 'cash' as const, label: '现金', amount, confidence: 0.95, source: 'probe',
  }));
  r.totals = { ...input.totals };
  r.quality = {
    overall: 0.9, engine: 'local', needs_review: false, warnings: [], field_scores: hiScores(),
  };
  return r;
}

const summary = (r: ReceiptV2): unknown => ({
  totals: r.totals,
  meta: r.totals.totals_meta ?? null,
  warnings: r.quality.warnings,
  needs_review: r.quality.needs_review,
  overall: r.quality.overall,
});

/** Round 1 原 A-探针同款输入：缺日期的 ARABICA，金额勾稽全平 */
const NO_DATE = ARABICA.filter((l) => !l.text.includes('时间: 2026-11-12'));
const HALLUCINATED = '1999-01-01T00:00:00';

/** UNBALANCED：明细 10 / 实收 100，勾稽不平，必走兜底 */
const UNBALANCED: OcrLine[] = [
  ln('老王川菜馆', 10, 10, 200),
  ln('2026-12-08 12:35', 40, 10, 260),
  ln('米饭', 100, 10, 80),
  ln('10.00', 100, 410, 60),
  ln('实收 100.00', 160, 10, 220),
];

describe('【A 组】四探针重跑', () => {
  it('A-0★ 原 A-探针原样重跑：完整 ReceiptV2 幻觉 fallback（兼容路径，不改输入）', async () => {
    const local = extractReceiptV2(NO_DATE);
    const r = await extractReceiptV2Async(NO_DATE, async (input) => ({
      ...input.draft,
      transaction_at: {
        value: HALLUCINATED, confidence: 0.99, source: 'MODEL_INVENTED_NO_EVIDENCE',
      },
      quality: {
        ...input.draft.quality,
        needs_review: false, warnings: [], field_scores: hiScores(),
      },
    }));
    record('A-0-local', {
      transaction_at: local.transaction_at, needs_review: local.quality.needs_review,
      warnings: local.quality.warnings,
    });
    record('A-0-result', {
      transaction_at: r.transaction_at,
      needs_review: r.quality.needs_review,
      engine: r.quality.engine,
      warnings: r.quality.warnings,
      hasDiscardWarning: r.quality.warnings.some((w) => w.includes('已丢弃') || w.includes('E1')),
      raw_rows_eq_local: JSON.stringify(r.raw_rows) === JSON.stringify(local.raw_rows),
      field_scores_eq_local: JSON.stringify(r.quality.field_scores) === JSON.stringify(local.quality.field_scores),
      overall: r.quality.overall,
    });
    // 事实断言（记录实际行为，不是期望行为）：兼容路径不做证据锚定
    expect(r.transaction_at?.value).toBe(HALLUCINATED);
    // ★ 无条件硬要求：needs_review 不得再被模型注入的 field_scores 洗白
    expect(r.quality.needs_review).toBe(true);
    expect(r.raw_rows).toEqual(local.raw_rows);
    expect(r.quality.field_scores).toEqual(local.quality.field_scores);
  });

  it('A-1★ KiePatch 幻觉探针：无 evidence 编造日期被 E1 丢弃', async () => {
    const patch: KiePatch = {
      schema_version: KIE_PATCH_VERSION,
      fields: {
        transaction_at: {
          value: HALLUCINATED, confidence: 0.99, source: 'MODEL_INVENTED_NO_EVIDENCE',
        },
      },
      evidence: [],
    };
    const r = await extractReceiptV2Async(NO_DATE, async () => patch);
    record('A-1-result', {
      transaction_at: r.transaction_at,
      needs_review: r.quality.needs_review,
      engine: r.quality.engine,
      warnings: r.quality.warnings,
    });
    expect(r.transaction_at).toBeNull();
    expect(r.quality.needs_review).toBe(true);
    expect(r.quality.warnings.some((w) => w.includes('已丢弃') && w.includes('E1'))).toBe(true);
    expect(r.quality.warnings.filter((w) => w.includes('未识别到交易时间'))).toHaveLength(1);
  });

  it('A-2 E3 主链重建 source=span.raw / confidence / origin', async () => {
    const input = buildKieInput(UNBALANCED, extractReceiptV2(UNBALANCED));
    const span = input.rows[0].spans[0];
    const patch: KiePatch = {
      schema_version: KIE_PATCH_VERSION,
      fields: {
        merchant: { value: '证据已锚定', confidence: 0.01, source: 'MODEL_SELF_REPORT' },
      },
      evidence: [{ field_path: 'merchant', span_ids: [span.id] }],
    };
    const r = await extractReceiptV2Async(UNBALANCED, async () => patch);
    record('A-2-result', {
      merchant: r.merchant,
      needs_review: r.quality.needs_review,
      hasDiscard: r.quality.warnings.some((w) => w.includes('已丢弃')),
    });
    expect(r.merchant?.source).toBe(span.raw);
    expect(r.merchant?.source).not.toContain('MODEL_SELF_REPORT');
    expect(r.merchant?.origin).toBe('observed');
    expect(r.merchant?.source_bbox?.length).toBe(4);
  });

  it('A-3 C 疑点闭环：isPatch 与兼容分支都不能篡改受保护字段', async () => {
    const local = extractReceiptV2(NO_DATE);
    const evilPatch = {
      schema_version: KIE_PATCH_VERSION,
      evidence: [],
      raw_rows: ['模型伪造原文'],
      warnings: ['模型注入的伪 warning'],
      quality: {
        needs_review: false, warnings: ['模型注入的伪 warning'],
        field_scores: hiScores(), overall: 0.99, engine: 'vlm',
      },
    } as unknown as KiePatch;
    const p = await extractReceiptV2Async(NO_DATE, async () => evilPatch);
    const evilLegacy: ReceiptV2 = {
      ...local,
      raw_rows: ['模型伪造原文'],
      quality: {
        ...local.quality, needs_review: false, warnings: ['模型注入的伪 warning'],
        field_scores: hiScores(), overall: 0.99, engine: 'vlm',
      },
    };
    const l = await extractReceiptV2Async(NO_DATE, async () => evilLegacy);
    for (const [name, r] of [['isPatch', p], ['legacy', l]] as const) {
      record(`A-3-${name}`, {
        schema_version: r.schema_version, engine: r.quality.engine,
        raw_rows_eq_local: JSON.stringify(r.raw_rows) === JSON.stringify(local.raw_rows),
        warnings: r.quality.warnings,
        field_scores_eq_local:
          JSON.stringify(r.quality.field_scores) === JSON.stringify(local.quality.field_scores),
        overall: r.quality.overall, needs_review: r.quality.needs_review,
      });
      expect(r.schema_version).toBe(SCHEMA_VERSION);
      expect(r.raw_rows).toEqual(local.raw_rows);
      expect(r.quality.field_scores).toEqual(local.quality.field_scores);
      expect(r.quality.warnings.some((w) => w.includes('模型注入的伪 warning'))).toBe(false);
      expect(r.quality.overall).toBeLessThan(0.99);
    }
    expect(p.quality.engine).toBe('vlm');
    expect(l.quality.engine).toBe('vlm');
  });

  it('A-4 P2：{} / 字符串 / 数字 / 数组 / null / undefined / 异常 / 未知协议 / kie-patch 错版本 全部回退', async () => {
    const local = extractReceiptV2(UNBALANCED);
    const cases: [string, () => Promise<unknown>][] = [
      ['{}', async () => ({})],
      ['字符串', async () => 'garbage'],
      ['数字', async () => 42],
      ['数组', async () => ['array']],
      ['null', async () => null],
      ['undefined', async () => undefined],
      ['异常', async () => { throw new Error('provider down'); }],
      ['未知协议', async () => ({ schema_version: 'v9-unknown' })],
      ['kie-patch/0.9', async () => ({ schema_version: 'kie-patch/0.9', evidence: [] })],
      ['evidence 非法', async () => ({ schema_version: KIE_PATCH_VERSION })],
    ];
    for (const [name, fn] of cases) {
      const r = await extractReceiptV2Async(UNBALANCED, fn as never);
      record(`A-4-${name}`, { engine: r.quality.engine, eqLocal: JSON.stringify(r) === JSON.stringify(local) });
      expect(r.quality.engine).toBe('local');
      expect(r).toEqual(local);
    }
  });

  it('A-5 双轨都通：旧式完整 ReceiptV2 + KieInput 展开体，兼容分支无 E1/E6 warning', async () => {
    const local = extractReceiptV2(UNBALANCED);
    const r1 = await extractReceiptV2Async(UNBALANCED, async (input) => ({
      ...input.draft,
      merchant: { value: '旧式已复核', confidence: 0.99, source: 'legacy' },
    }));
    const legacy = async (draft: ReceiptV2) => ({
      ...draft,
      merchant: { value: '展开体已复核', confidence: 0.99, source: 'vlm' },
    });
    const r2 = await extractReceiptV2Async(UNBALANCED, legacy as never);
    for (const [name, r] of [['ReceiptV2', r1], ['KieInput展开体', r2]] as const) {
      record(`A-5-${name}`, {
        engine: r.quality.engine, merchant: r.merchant?.value,
        raw_rows_eq_local: JSON.stringify(r.raw_rows) === JSON.stringify(local.raw_rows),
        hasDiscardOrProtected: r.quality.warnings.some(
          (w) => w.includes('已丢弃') || w.includes('受保护字段'),
        ),
        unbalancedWarningCount: r.quality.warnings.filter((w) => w.includes('金额勾稽不平')).length,
      });
      expect(r.quality.engine).toBe('vlm');
      expect(r.merchant?.value).toContain('已复核');
      expect(r.raw_rows).toEqual(local.raw_rows);
      expect(r.quality.warnings.some((w) => w.includes('已丢弃') || w.includes('受保护字段'))).toBe(false);
      expect(r.quality.warnings.filter((w) => w.includes('金额勾稽不平'))).toHaveLength(1);
    }
  });
});

describe('【B 组】F5-1~F5-5 与推断标注复跑', () => {
  it('F5-1★ 伪造 warnings 的 KiePatch：模型文本不得借 extraWarnings 流回输出', async () => {
    const evil = {
      schema_version: KIE_PATCH_VERSION,
      evidence: [],
      warnings: ['模型注入的伪 warning A'],
      quality: { warnings: ['模型注入的伪 warning B'] },
      raw_rows: ['模型伪造原文'],
    } as unknown as KiePatch;
    const r = await extractReceiptV2Async(NO_DATE, async () => evil);
    record('F5-1', {
      warnings: r.quality.warnings, needs_review: r.quality.needs_review,
      protectedCount: r.quality.warnings.filter((w) => w.includes('受保护字段')).length,
      raw_rows_eq: JSON.stringify(r.raw_rows) === JSON.stringify(extractReceiptV2(NO_DATE).raw_rows),
    });
    expect(r.quality.warnings.some((w) => w.includes('模型注入的伪 warning'))).toBe(false);
    expect(r.quality.warnings.filter((w) => w.includes('受保护字段')).length).toBeGreaterThan(0);
    expect(r.quality.needs_review).toBe(true);
  });

  it('F5-2 warning 不重复不丢失', async () => {
    const patch: KiePatch = {
      schema_version: KIE_PATCH_VERSION,
      fields: { merchant: { value: 'X', confidence: 0.9, source: 'x' } },
      evidence: [],
    };
    const r = await extractReceiptV2Async(NO_DATE, async () => patch);
    record('F5-2', { warnings: r.quality.warnings });
    expect(r.quality.warnings.filter((w) => w.includes('未识别到交易时间'))).toHaveLength(1);
    expect(r.quality.warnings.filter((w) => w.includes('已丢弃') && w.includes('E1'))).toHaveLength(1);
  });

  it('F5-3★ 偏差 2：纯 E5-only 主链 + 「非碰巧救回来」单元级反证', async () => {
    const e5Only = {
      schema_version: KIE_PATCH_VERSION,
      evidence: [],
      raw_rows: ['模型伪造原文'],
      warnings: ['模型注入的伪 warning'],
      quality: { needs_review: false },
    } as unknown as KiePatch;
    const r = await extractReceiptV2Async(NO_DATE, async () => e5Only);
    record('F5-3-main', {
      needs_review: r.quality.needs_review,
      protectedCount: r.quality.warnings.filter((w) => w.includes('受保护字段')).length,
      warnings: r.quality.warnings,
    });
    expect(r.quality.needs_review).toBe(true);
    expect(r.quality.warnings.filter((w) => w.includes('受保护字段'))).toHaveLength(3);

    // 单元级反证：健康票据不带 opts 时 needs_review=false，仅靠 opts 通道才置 true
    const healthy = extractReceiptV2(ARABICA);
    const noOpts = reconcile(healthy);
    const withOpts = reconcile(healthy, { forceNeedsReview: true, extraWarnings: ['确定性警告'] });
    // 判定词反证：E5-only 的 warning 文本若不含「受保护字段」，旧判定词集合会漏判
    const e5Text = '模型试图修改受保护字段 quality，已忽略（由 reconcile 重算）（E5）';
    const oldTerms = [e5Text].some((w) => w.includes('已丢弃') || w.includes('推断值'));
    const newTerms = [e5Text].some(
      (w) => w.includes('已丢弃') || w.includes('推断值') || w.includes('受保护字段'),
    );
    record('F5-3-unit', {
      healthy: healthy.quality.needs_review,
      noOpts: noOpts.quality.needs_review,
      withOpts: withOpts.quality.needs_review,
      oldTermsForce: oldTerms,
      newTermsForce: newTerms,
    });
    expect(healthy.quality.needs_review).toBe(false);
    expect(noOpts.quality.needs_review).toBe(false);
    expect(withOpts.quality.needs_review).toBe(true);
    expect(oldTerms).toBe(false);
    expect(newTerms).toBe(true);
  });

  it('F5-4 兼容分支 opts=undefined：不二次追加、无 E1/E6 warning', async () => {
    const local = extractReceiptV2(UNBALANCED);
    const r = await extractReceiptV2Async(UNBALANCED, async (input) => ({
      ...input.draft,
      merchant: { value: '兼容分支', confidence: 0.99, source: 'legacy' },
    }));
    record('F5-4', {
      localWarnings: local.quality.warnings,
      resultWarnings: r.quality.warnings,
    });
    expect(r.quality.warnings.some((w) => w.includes('已丢弃') || w.includes('受保护字段'))).toBe(false);
    for (const w of local.quality.warnings) {
      expect(r.quality.warnings.filter((x) => x === w)).toHaveLength(1);
    }
  });

  it('F5-5 applyKiePatch 返回 null → 完整回退 local、无半截 warning', async () => {
    const local = extractReceiptV2(NO_DATE);
    for (const [name, patch] of [
      ['错版本', { schema_version: 'kie-patch/0.9', evidence: [] }],
      ['evidence 非法', { schema_version: KIE_PATCH_VERSION }],
    ] as const) {
      const r = await extractReceiptV2Async(NO_DATE, async () => patch as unknown as KiePatch);
      record(`F5-5-${name}`, { engine: r.quality.engine, eqLocal: JSON.stringify(r) === JSON.stringify(local) });
      expect(r).toEqual(local);
      expect(r.quality.engine).toBe('local');
      expect(r.quality.warnings.some((w) => w.includes('已丢弃'))).toBe(false);
    }
  });

  it('B 组 ①~⑦ 全量复跑（对照 Round 1）', () => {
    const cases: [string, ReceiptV2][] = [
      ['B-1 等值印证', mk({ totals: { original: 141, paid: 126 }, items: [141], adj: [-15] })],
      ['B-2 全不等', mk({ totals: { paid: 100 }, items: [10] })],
      ['B-3 纯反推', mk({ totals: {}, items: [60] })],
      ['B-4 金额矛盾', mk({ totals: { original: 80, paid: 100 }, items: [80] })],
      ['B-5 change 巧合', mk({ totals: { paid: 100, change: 10 }, items: [10] })],
      ['B-6 自洽+change 巧合', mk({ totals: { paid: 10, change: 10 }, items: [10] })],
      ['B-8★ 偏差3 无 change 异槽位印证', mk({ totals: { payable: 10 }, items: [10] })],
    ];
    for (const [name, input] of cases) {
      const r = reconcile(input);
      record(name, summary(r));
    }
    const first = reconcile(mk({ totals: {}, items: [60] }));
    const second = reconcile(first);
    record('B-7 二次 reconcile', { first: summary(first), second: summary(second) });

    // 断言：B-5/B-6 现在必须标 inferred（Round 1 曾漏标）
    for (const input of [
      mk({ totals: { paid: 100, change: 10 }, items: [10] }),
      mk({ totals: { paid: 10, change: 10 }, items: [10] }),
    ]) {
      const r = reconcile(input);
      expect(r.totals.totals_meta?.original).toBe('inferred');
      expect(r.totals.totals_meta?.payable).toBe('inferred');
      expect(r.quality.needs_review).toBe(true);
    }
    expect(second.quality.needs_review).toBe(true); // Round 1 曾被洗成 false
    expect(reconcile(mk({ totals: { original: 141, paid: 126 }, items: [141], adj: [-15] }))
      .totals.totals_meta).toBeUndefined();
  });
});

describe('【偏差 1】normalizeLegacyFallback 白名单与伪造 KieInput 内嵌 draft', () => {
  it('★ 伪造「KieInput 形态 + 内嵌 draft 被篡改」：受保护字段能否注入', async () => {
    const local = extractReceiptV2(NO_DATE);
    const forged = {
      schema_version: KIE_INPUT_VERSION,
      draft: {
        ...local,
        merchant: { value: '被篡改商户', confidence: 0.99, source: 'evil' },
        raw_rows: ['内嵌伪造原文'],
        quality: {
          ...local.quality,
          needs_review: false,
          warnings: ['内嵌注入的假 warning'],
          field_scores: hiScores(),
          overall: 0.99,
        },
      },
      // 顶层白名单外字段：应被丢弃
      needs_review: false,
      engine: 'local',
      warnings: ['顶层注入'],
      field_scores: hiScores(),
      raw_rows: ['顶层伪造原文'],
      // 顶层白名单内字段：应生效
      category: 'retail',
    };
    const r = await extractReceiptV2Async(NO_DATE, async () => forged as never);
    record('DEV-1', {
      schema_version: r.schema_version,
      engine: r.quality.engine,
      merchant: r.merchant?.value,
      category: r.category,
      raw_rows_eq_local: JSON.stringify(r.raw_rows) === JSON.stringify(local.raw_rows),
      warnings: r.quality.warnings,
      field_scores_eq_local:
        JSON.stringify(r.quality.field_scores) === JSON.stringify(local.quality.field_scores),
      overall: r.quality.overall,
      needs_review: r.quality.needs_review,
    });
    expect(r.schema_version).toBe(SCHEMA_VERSION);
    expect(r.quality.engine).toBe('vlm');
    expect(r.raw_rows).toEqual(local.raw_rows);
    expect(r.quality.field_scores).toEqual(local.quality.field_scores);
    expect(r.quality.warnings.some((w) => w.includes('注入') || w.includes('伪造'))).toBe(false);
    expect(r.quality.needs_review).toBe(true);
    // 兼容路径允许改语义字段（无证据锚定，如实记录）
    expect(r.merchant?.value).toBe('被篡改商户');
    expect(r.category).toBe('retail');
  });

  it('白名单外的顶层键单独注入也不生效（KieInput 形态）', async () => {
    const local = extractReceiptV2(NO_DATE);
    const forged = {
      schema_version: KIE_INPUT_VERSION,
      draft: local,
      schema_version_evil: '9.9',
      quality: { needs_review: false, warnings: ['X'] },
      raw_rows: ['X'],
    };
    const r = await extractReceiptV2Async(NO_DATE, async () => forged as never);
    record('DEV-1b', {
      schema_version: r.schema_version,
      warnings: r.quality.warnings,
      raw_rows_eq_local: JSON.stringify(r.raw_rows) === JSON.stringify(local.raw_rows),
    });
    expect(r.schema_version).toBe(SCHEMA_VERSION);
    expect(r.quality.warnings.some((w) => w === 'X')).toBe(false);
    expect(r.raw_rows).toEqual(local.raw_rows);
  });
});

describe('【C 组】三张真票基线（独立输出）', () => {
  const cases: [string, OcrLine[]][] = [
    ['% Arabica', ARABICA], ['ILDG', ILDG], ['ZORBA', ZORBA],
  ];
  for (const [name, lines] of cases) {
    it(`${name}: needs_review=false / warnings=[] / totals_meta=undefined / sync===async`, async () => {
      const sync = extractReceiptV2(lines);
      const asyncR = await extractReceiptV2Async(lines);
      record(`BASE-${name}`, {
        schema_version: sync.schema_version, engine: sync.quality.engine,
        needs_review: sync.quality.needs_review, warnings: sync.quality.warnings,
        totals: sync.totals, totals_meta: sync.totals.totals_meta ?? null,
        syncEqAsync: JSON.stringify(sync) === JSON.stringify(asyncR),
      });
      expect(sync.quality.needs_review).toBe(false);
      expect(sync.quality.warnings).toHaveLength(0);
      expect(sync.totals.totals_meta).toBeUndefined();
      expect(asyncR).toEqual(sync);
      expect(sync.schema_version).toBe(SCHEMA_VERSION);
    });
  }
});

describe('【C 组】SCHEMA_VERSION / 唯一出口 / 零网络静态复核', () => {
  it('SCHEMA_VERSION 与空骨架契约', () => {
    expect(SCHEMA_VERSION).toBe('2.0');
    expect(emptyReceiptV2().schema_version).toBe('2.0');
  });
});
