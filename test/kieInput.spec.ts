/**
 * P0-4 · KieInput 结构化入参契约 + §4.8 不变量 I1~I8 回归
 *
 * 全程纯本地：没有任何网络 / 云端 / Provider 调用，fallback 都是本地 mock。
 */
import { describe, expect, it } from 'vitest';
import type { OcrLine } from '../src/ocr/client';
import {
  buildKieInput,
  evidenceBBox,
  indexSpans,
  KIE_INPUT_VERSION,
  type KieInput,
} from '../src/extract/v2/kieInput';
import { extractReceiptV2, extractReceiptV2Async } from '../src/extract/v2/pipeline';
import {
  adaptLegacyFallback,
  shouldFallback,
  type FallbackExtractor,
} from '../src/extract/v2/validate';
import { buildLayout } from '../src/extract/v2/layout';
import { extractReceipt } from '../src/extract/extract';
import { parseReceiptV2, SCHEMA_VERSION, type ReceiptV2 } from '../src/schema/v2';
import { ARABICA, ILDG, ZORBA } from './fixtures/receipts';
import { ln } from './fixtures/recall';

/** 与 v2.spec.ts 同构的勾稽不平票：用于触发 shouldFallback */
const UNBALANCED: OcrLine[] = [
  ln('老王川菜馆', 10, 10, 200),
  ln('2026-12-08 12:35', 40, 10, 260),
  ln('米饭', 100, 10, 80),
  ln('10.00', 100, 410, 60),
  ln('实收 100.00', 160, 10, 220),
];

describe('KieInput · 序列化完整性', () => {
  it('rows 含 index / section / bbox / confidence / y_key / spans 全量结构', () => {
    const local = extractReceiptV2(ARABICA);
    const input = buildKieInput(ARABICA, local);
    expect(input.schema_version).toBe(KIE_INPUT_VERSION);
    expect(input.rows.length).toBeGreaterThan(5);
    expect(input.columns.length).toBeGreaterThan(0);
    expect(input.rows.every((r, i) => r.index === i)).toBe(true);

    for (const row of input.rows) {
      expect(['head', 'items', 'summary', 'payment', 'tail']).toContain(row.section);
      expect(row.bbox.length).toBe(4);
      expect(typeof row.y_key).toBe('number');
      expect(typeof row.confidence).toBe('number');
      expect(row.spans.length).toBeGreaterThan(0);
      row.spans.forEach((span, i) => {
        expect(span.id).toBe(`r${row.index}s${i}`);
        expect(typeof span.raw).toBe('string');
        expect(span.raw.length).toBeGreaterThan(0);
        expect(span.bbox.length).toBeGreaterThanOrEqual(3);
        expect(typeof span.confidence).toBe('number');
        expect(typeof span.numeric).toBe('boolean');
        expect(span.column_index === null || typeof span.column_index === 'number').toBe(true);
        expect(span.column_kind === null || typeof span.column_kind === 'string').toBe(true);
      });
    }
  });

  it('★ image 只有元数据，结构上无任何像素 / image / data 字段', () => {
    const input = buildKieInput(ILDG, extractReceiptV2(ILDG));
    expect(Object.keys(input.image).sort()).toEqual([
      'coordinate_system',
      'height',
      'rectified',
      'skew',
      'width',
    ]);
    expect('data' in input.image).toBe(false);
    expect('pixels' in input.image).toBe(false);
    expect('bitmap' in input.image).toBe(false);
    expect(input.image.coordinate_system).toBe('rectified');
    expect(input.image.rectified).toBe(true);
    expect(input.image.width).toBeGreaterThan(0);
    expect(input.image.height).toBeGreaterThan(0);
    expect(JSON.stringify(input.image)).not.toMatch(/pixel|bitmap|imagedata/i);
  });

  it('section + boundaries 直接来自同一个 buildLayout，列语义含 from_header', () => {
    const layout = buildLayout(ZORBA);
    const input = buildKieInput(ZORBA, extractReceiptV2(ZORBA));
    expect(input.boundaries).toEqual({
      header_row_index: layout.headerRowIndex,
      summary_start: layout.summaryStart,
      payment_start: layout.paymentStart,
    });
    expect(input.columns).toEqual(
      layout.columns.map((c) => ({
        index: c.index,
        kind: c.kind,
        left: c.left,
        right: c.right,
        center: c.center,
        from_header: c.fromHeader,
      })),
    );
    expect(input.image.skew).toBe(layout.skew);
  });

  it('ocr 元数据取主扫档位；raw_rows 保留且与本地草稿一致', () => {
    const local = extractReceiptV2(ARABICA);
    const input = buildKieInput(ARABICA, local);
    expect(input.ocr).toEqual({
      engine: 'ppocrv5-local',
      det_threshold: 0.2,
      unclip_ratio: 1.8,
      max_side_len: 1280,
    });
    expect(input.raw_rows).toEqual(local.raw_rows);
    expect(input.raw_rows.length).toBeGreaterThan(5);
    expect(input.draft).toBe(local);
  });

  it('同一份 lines 调用两次结果确定一致；span_id 索引与外接 bbox 可用', () => {
    const local = extractReceiptV2(ARABICA);
    expect(buildKieInput(ARABICA, local)).toEqual(buildKieInput(ARABICA, local));
    const input = buildKieInput(ARABICA, local);
    const idx = indexSpans(input);
    const first = input.rows[0].spans[0];
    expect(idx.get(first.id)).toBe(first);
    expect(idx.size).toBe(input.rows.reduce((s, r) => s + r.spans.length, 0));
    expect(evidenceBBox([first]).length).toBe(4);
  });
});

describe('FallbackExtractor 新签名 + adaptLegacyFallback 兼容', () => {
  it('旧两参 (draft, rawRows) 经 adapter 后仍拿到 draft 与 raw_rows', async () => {
    let seenDraft: ReceiptV2 | null = null;
    let seenRows: string[] = [];
    const legacy = async (draft: ReceiptV2, rawRows: string[]): Promise<ReceiptV2 | null> => {
      seenDraft = draft;
      seenRows = rawRows;
      return null;
    };
    const adapted: FallbackExtractor = adaptLegacyFallback(legacy);
    const input = buildKieInput(ILDG, extractReceiptV2(ILDG));
    await adapted(input);
    expect(seenDraft).toBe(input.draft);
    expect(seenRows).toEqual(input.raw_rows);
  });

  it('新单参 fallback 直接消费 KieInput（不再是拼接纯文本）', async () => {
    let received: KieInput | null = null;
    const fallback: FallbackExtractor = async (input) => {
      received = input;
      return null;
    };
    await extractReceiptV2Async(UNBALANCED, fallback);
    expect(received).not.toBeNull();
    expect((received as KieInput | null)!.rows.length).toBeGreaterThan(0);
    expect((received as KieInput | null)!.rows[0].spans.length).toBeGreaterThan(0);
    expect((received as KieInput | null)!.schema_version).toBe(KIE_INPUT_VERSION);
  });

  it('I4：shouldFallback 严格等于 quality.needs_review', () => {
    for (const lines of [ARABICA, UNBALANCED]) {
      const r = extractReceiptV2(lines);
      expect(shouldFallback(r)).toBe(r.quality.needs_review);
    }
  });
});

describe('§4.8 不变量 I1~I8', () => {
  it('I7：三张真票同步/异步结果字节级一致，engine=local，无推断标注回归', async () => {
    for (const lines of [ARABICA, ILDG, ZORBA]) {
      const sync = extractReceiptV2(lines);
      const asyncResult = await extractReceiptV2Async(lines);
      expect(asyncResult).toEqual(sync);
      expect(sync.schema_version).toBe(SCHEMA_VERSION);
      expect(sync.quality.engine).toBe('local');
      expect(sync.quality.needs_review).toBe(false);
      expect(sync.totals.totals_meta).toBeUndefined();
      expect(sync.quality.warnings.some((w) => w.includes('勾稽推导值'))).toBe(false);
      expect(() => parseReceiptV2(sync)).not.toThrow();
    }
    // ARABICA 原有断言 warnings.length === 0 仍成立
    expect(extractReceiptV2(ARABICA).quality.warnings).toHaveLength(0);
  });

  it('I3：仅兜底成功才标 vlm；健康票据不会调用 fallback', async () => {
    let called = false;
    await extractReceiptV2Async(ARABICA, async (input) => {
      called = true;
      return input.draft;
    });
    expect(called).toBe(false);

    const patched = await extractReceiptV2Async(UNBALANCED, async (input) => ({
      ...input.draft,
      merchant: {
        value: '老王川菜馆（已复核）',
        confidence: 0.99,
        source: 'observed-span',
      },
    }));
    expect(patched.quality.engine).toBe('vlm');
    expect(patched.merchant?.value).toBe('老王川菜馆（已复核）');
    expect(() => parseReceiptV2(patched)).not.toThrow();
  });

  it('I5：兜底抛错静默保留本地结果', async () => {
    const r = await extractReceiptV2Async(UNBALANCED, async () => {
      throw new Error('provider down');
    });
    expect(r.quality.engine).toBe('local');
    expect(r.totals.paid).toBe(100);
  });

  it('I8：v1 绞杀者回退路径原样保留（extractReceipt 仍可用）', () => {
    const v1 = extractReceipt(ARABICA);
    expect(Array.isArray(v1.rawRows)).toBe(true);
    expect(v1.rawRows.length).toBeGreaterThan(0);
  });
});
