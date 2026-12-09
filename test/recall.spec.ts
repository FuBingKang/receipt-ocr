/**
 * P0-2 / P0-3：召回度量基线 + 检测召回补强回归（C1~C5）
 *
 * 全程 Node 环境：ImageData 用最小替身，OCR 引擎用 mock 二次检测回调，
 * 不引入任何网络 / 云端 / 新运行时依赖。
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { OcrLine } from '../src/ocr/client';
import { dedupeCells, overlapRatio, textSimilarity } from '../src/ocr/dedupe';
import {
  augmentRecall,
  DEFAULT_RECALL_OPTIONS,
  evaluateRecallGate,
  findRecallRegions,
  resolveRecallOptions,
  type RecallChunkMeta,
  type RecallOptions,
  type RecallScanFn,
} from '../src/ocr/recall';
import {
  contrastStretch,
  detectPaperQuad,
  DEFAULT_PREPARE_OPTIONS,
  MAIN_SCAN_PARAMS,
  reduceGlare,
} from '../src/ocr/preprocess';
import { buildLayout } from '../src/extract/v2/layout';
import { extractReceiptV2 } from '../src/extract/v2/pipeline';
import {
  C1_REAL,
  C2_MISSING,
  C3_DUPLICATE,
  C4_GUARDS,
  C5_CHUNK_OFFSET,
  computeRecallMetrics,
  ln,
} from './fixtures/recall';

/** Node 环境没有 ImageData，用最小实现替身（与 preprocess.spec.ts 同构） */
beforeAll(() => {
  class FakeImageData {
    data: Uint8ClampedArray;
    width: number;
    height: number;
    constructor(a: number | Uint8ClampedArray, b: number, c?: number) {
      if (typeof a === 'number') {
        this.width = a;
        this.height = b;
        this.data = new Uint8ClampedArray(a * b * 4);
      } else {
        this.data = a;
        this.width = b;
        this.height = c ?? 0;
      }
    }
  }
  vi.stubGlobal('ImageData', FakeImageData);
});

function img(w: number, h: number, paint: (x: number, y: number) => number): ImageData {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const g = paint(x, y);
      const i = (y * w + x) * 4;
      data[i] = g;
      data[i + 1] = g;
      data[i + 2] = g;
      data[i + 3] = 255;
    }
  }
  return new ImageData(data, w, h);
}

const ONE_CHUNK: RecallChunkMeta[] = [{ offsetY: 0, height: 2000 }];
const FORCED: RecallOptions = { ...DEFAULT_RECALL_OPTIONS, enabled: true, force: true };

describe('P0-2 · 度量函数（分母一律是真值行数）', () => {
  it('四个指标都可跑：真值全命中时 recall=1、误检=0、去重后行数比≈1', () => {
    const c = C1_REAL[0];
    const m = computeRecallMetrics(c.truth, c.lines, c.lines);
    expect(m.truthCount).toBe(c.truth.length);
    expect(m.lineRecall).toBe(1);
    expect(m.falseDetectionRate).toBe(0);
    expect(m.dedupedRowRatio).toBeGreaterThan(0.9);
    expect(m.anchorDenominators.date).toBeGreaterThan(0);
    expect(m.anchorHits.date).toBe(1);
  });

  it('删掉关键行后 recall 下降，且分母仍是真值行数（不是 OCR 输出行数）', () => {
    const c = C2_MISSING[0];
    const m = computeRecallMetrics(c.truth, c.lines, c.lines);
    expect(m.truthCount).toBe(c.truth.length);
    expect(m.lineRecall).toBeLessThan(1);
    expect(m.anchorHits.date).toBe(0);
  });

  it('注入重复行时 ocrCount 上升但去重后行数比仍≈1（重复行不算「新增误检」）', () => {
    const c = C3_DUPLICATE;
    const m = computeRecallMetrics(c.truth, c.lines, c.original);
    expect(m.ocrCount).toBeGreaterThan(m.truthCount);
    // 重复行本来就在 baseline 里，按「补强后新增」口径不计入误检
    expect(m.falseDetectionRate).toBe(0);
    expect(m.dedupedCount).toBe(c.truth.length);
    expect(m.dedupedRowRatio).toBeGreaterThan(0.9);
    expect(m.dedupedRowRatio).toBeLessThan(1.01);
  });

  it('误检率能检出「补强后新增但不在真值中」的噪声行', () => {
    const c = C3_DUPLICATE;
    const noisy = [...c.original, ln('模型编造的噪声行', 700, 10, 200)];
    const m = computeRecallMetrics(c.truth, noisy, c.original);
    expect(m.falseDetectionRate).toBeGreaterThan(0);
    expect(m.falseDetectionRate).toBeCloseTo(1 / noisy.length, 3);
  });
});

describe('P0-3 · dedupeCells 等价复刻 layout 私有 dedupe', () => {
  it('位置重合 + LCS≥0.85 才去重，重复取 max confidence', () => {
    const a = ln('水煮牛肉', 100, 10, 130, 0.93);
    const b = ln('水煮牛肉', 102, 10, 130, 0.99);
    const out = dedupeCells([a, b]);
    expect(out).toHaveLength(1);
    expect(out[0].confidence).toBe(0.99);
    expect(out[0].box).toEqual(a.box);
  });

  it('不同行的同名文本不被误删；overlapRatio / textSimilarity 与 layout 一致', () => {
    const a = ln('米饭 2.00', 100, 10, 200);
    const b = ln('米饭 2.00', 140, 10, 200);
    expect(dedupeCells([a, b])).toHaveLength(2);
    expect(textSimilarity('abc', 'abc')).toBe(1);
    expect(textSimilarity('', 'abc')).toBe(0);
    expect(overlapRatio(0, 10, 5, 15)).toBeCloseTo(0.5);
  });
});

describe('C1 · 三张真实票基线（只读复用 receipts.ts）', () => {
  for (const c of C1_REAL) {
    it(`${c.name}：needs_review=false、勾稽全平、行级 recall=1`, () => {
      const r = extractReceiptV2(c.lines);
      expect(r.quality.needs_review).toBe(false);
      expect(r.totals.paid).toBeGreaterThan(0);
      expect(r.quality.warnings.some((w) => w.includes('勾稽不平'))).toBe(false);
      const m = computeRecallMetrics(c.truth, c.lines, c.lines);
      expect(m.lineRecall).toBe(1);
      expect(m.falseDetectionRate).toBe(0);
    });
  }

  it('默认配置下门控关闭，augmentRecall 返回主扫原数组（零回归）', async () => {
    const main: OcrLine[] = C1_REAL[0].lines;
    const scan: RecallScanFn = async () => {
      throw new Error('默认关闭时不应被调用');
    };
    const res = await augmentRecall(main, ONE_CHUNK, scan, DEFAULT_RECALL_OPTIONS);
    expect(res.triggered).toBe(false);
    expect(res.reason).toBe('disabled');
    expect(res.lines).toBe(main);
    expect(res.added).toBe(0);
  });

  it('真票锚点齐全时低置信占比为 0，门控不会误触发', () => {
    const gate = evaluateRecallGate(C1_REAL[0].lines, {
      ...DEFAULT_RECALL_OPTIONS,
      enabled: true,
    });
    expect(gate.lowConfidenceRatio).toBe(0);
    expect(gate.missingAnchors).not.toContain('date');
  });
});

describe('C2 · 漏检版 N1/N2/N3 能恢复对应行', () => {
  for (const c of C2_MISSING) {
    it(`${c.id} ${c.name}：补扫恢复被删行、recall 回升、下游重新命中`, async () => {
      const before = computeRecallMetrics(c.truth, c.lines, c.lines);
      const scan: RecallScanFn = async () => c.missing;
      const res = await augmentRecall(c.lines, ONE_CHUNK, scan, FORCED);
      expect(res.triggered).toBe(true);
      expect(res.added).toBeGreaterThanOrEqual(1);
      for (const missing of c.missing) {
        expect(res.lines.some((l) => l.text === missing.text)).toBe(true);
      }
      const after = computeRecallMetrics(c.truth, res.lines, c.lines);
      expect(after.lineRecall).toBeGreaterThan(before.lineRecall);
      expect(after.falseDetectionRate).toBe(0);

      const r = extractReceiptV2(res.lines);
      if (c.expect === 'date') {
        expect(r.transaction_at?.value).toBe('2026-11-12T12:16:42');
      } else {
        expect(r.totals.paid).toBe(60);
        expect(r.payments.length).toBeGreaterThan(0);
      }
      expect(r.quality.needs_review).toBe(false);
    });
  }

  it('日期整行漏检时门控因 anchors_missing 触发', () => {
    const gate = evaluateRecallGate(C2_MISSING[0].lines, {
      ...DEFAULT_RECALL_OPTIONS,
      enabled: true,
    });
    expect(gate.triggered).toBe(true);
    expect(gate.reason).toBe('anchors_missing');
    expect(gate.missingAnchors).toContain('date');
  });
});

describe('C3 · 不引入重复行且 section 边界不变', () => {
  it('二次检测返回位置重合的重复行时 added=0、布局边界逐项一致', async () => {
    const before = buildLayout(C3_DUPLICATE.original);
    const scan: RecallScanFn = async () => C3_DUPLICATE.duplicates;
    const res = await augmentRecall(C3_DUPLICATE.original, ONE_CHUNK, scan, FORCED);
    expect(res.added).toBe(0);
    expect(res.lines.length).toBe(C3_DUPLICATE.original.length);
    const after = buildLayout(res.lines);
    expect(after.headerRowIndex).toBe(before.headerRowIndex);
    expect(after.summaryStart).toBe(before.summaryStart);
    expect(after.paymentStart).toBe(before.paymentStart);
  });

  it('主扫已注入重复行时 dedupeCells 去干净，section 边界同样不变', () => {
    const before = buildLayout(C3_DUPLICATE.original);
    const cleaned = dedupeCells(C3_DUPLICATE.lines);
    expect(cleaned.length).toBe(C3_DUPLICATE.original.length);
    const after = buildLayout(cleaned);
    expect(after.summaryStart).toBe(before.summaryStart);
    expect(after.paymentStart).toBe(before.paymentStart);
    expect(after.headerRowIndex).toBe(before.headerRowIndex);
  });
});

describe('C4 · 三护栏不回归 + 失败静默回退', () => {
  it('无四边形 / 过曝<2% / 低对比 均返回原图或不处理', () => {
    for (const g of C4_GUARDS) {
      const src = img(g.width, g.height, g.paint);
      if (g.kind === 'no_quad') expect(detectPaperQuad(src)).toBeNull();
      if (g.kind === 'no_glare') expect(reduceGlare(src)).toBe(src);
      if (g.kind === 'no_stretch') {
        expect(contrastStretch(src, DEFAULT_PREPARE_OPTIONS.clipPercent)).toBe(src);
      }
    }
  });

  it('主扫参数与护栏默认选项保持不动（0.2 / 1.8 / 1280 / 0.02）', () => {
    expect(MAIN_SCAN_PARAMS).toEqual({
      detThreshold: 0.2,
      unclipRatio: 1.8,
      maxSideLen: 1280,
    });
    expect(DEFAULT_PREPARE_OPTIONS.clipPercent).toBe(0.02);
    expect(DEFAULT_PREPARE_OPTIONS.minWidth).toBe(1000);
    expect(DEFAULT_PREPARE_OPTIONS.maxScale).toBe(2);
  });

  it('配置畸形时全部回落默认值，且默认禁止放大整图', () => {
    const o = resolveRecallOptions({ enabled: true, profiles: [{ maxSideLen: 2000 }] });
    expect(o.profiles[0].maxSideLen).toBe(1280);
    expect(o.profiles[0].detThreshold).toBe(0.2);
    expect(o.allowFullUpscale).toBe(false);
    expect(resolveRecallOptions(undefined).enabled).toBe(false);
  });

  it('S6：任一补扫异常立即返回主扫 OcrLine[]', async () => {
    const main: OcrLine[] = C1_REAL[1].lines;
    const scan: RecallScanFn = async () => {
      throw new Error('engine crashed');
    };
    const res = await augmentRecall(main, ONE_CHUNK, scan, FORCED);
    expect(res.lines).toBe(main);
    expect(res.added).toBe(0);
  });

  it('findRecallRegions 只产出局部区域（低置信行 / 空带），不放大整图', () => {
    const lines = [
      ln('A', 100, 10, 100, 0.93),
      ln('B', 130, 10, 100, 0.4),
      ln('C', 400, 10, 100, 0.93),
    ];
    const regions = findRecallRegions(lines, FORCED);
    expect(regions.length).toBeGreaterThan(0);
    expect(regions.every((r) => r.bottom - r.top < 1000)).toBe(true);
  });
});

describe('C5 · 多 chunk offsetY 的 bbox 坐标系', () => {
  it('补扫结果统一 +chunk.offsetY，box.y 全部落在矫正后坐标系', async () => {
    const c = C5_CHUNK_OFFSET;
    const scan: RecallScanFn = async (chunkIndex) =>
      chunkIndex === c.targetChunkIndex ? c.rescanned : [];
    const res = await augmentRecall(c.main, c.chunks, scan, FORCED);
    const found = res.lines.filter((l) => l.text.includes('补扫找回行'));
    expect(found.length).toBeGreaterThanOrEqual(1);
    for (const line of found) {
      for (const p of line.box) {
        expect(p[1]).toBeGreaterThanOrEqual(c.expectedYRange[0]);
        expect(p[1]).toBeLessThan(c.expectedYRange[1]);
      }
    }
    // 主扫行坐标未被改写
    for (const line of c.main) {
      expect(res.lines.some((l) => l.text === line.text && l.box === line.box)).toBe(true);
    }
  });

  it('输出仍是 OcrLine[]：每条都有 text / confidence / box 三字段', async () => {
    const c = C5_CHUNK_OFFSET;
    const scan: RecallScanFn = async (chunkIndex) =>
      chunkIndex === c.targetChunkIndex ? c.rescanned : [];
    const res = await augmentRecall(c.main, c.chunks, scan, FORCED);
    for (const line of res.lines) {
      expect(typeof line.text).toBe('string');
      expect(typeof line.confidence).toBe('number');
      expect(line.box.length).toBeGreaterThanOrEqual(3);
      expect(line.box.every((p) => p.length === 2)).toBe(true);
    }
  });
});
