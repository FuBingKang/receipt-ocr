/**
 * P0-2 召回度量基线 + 回归夹具 C1~C5（架构评审 §5.5 / §5.6）
 *
 * 度量口径（分母一律是「人工标注真值行数」，不是 OCR 输出行数）：
 *   - 行级 Recall：真值行被至少一个 OCR 行命中（文本 LCS≥0.8 且 bbox 纵向重叠>0.5）
 *   - 关键锚点命中率：date / paid / total 三类分别统计
 *   - 误检率：补强后「新增且不在真值中」的行数 / 补强后总行数
 *   - 去重后行数比：dedupeCells(ocr).length / 真值行数（趋近 1，防重复行）
 *
 * 本文件只读复用 test/fixtures/receipts.ts，不修改三张真票夹具。
 */
import type { OcrLine } from '../../src/ocr/client';
import {
  boxBounds,
  dedupeCells,
  overlapRatio,
  textSimilarity,
} from '../../src/ocr/dedupe';
import { normalizeLine } from '../../src/extract/normalize';
import { ARABICA, ILDG, ZORBA } from './receipts';

export { ARABICA, ILDG, ZORBA };

export type TruthKind = 'date' | 'paid' | 'total' | 'other';
export type AnchorKind = 'date' | 'paid' | 'total';

export interface TruthLine {
  text: string;
  box: [number, number][];
  kind: TruthKind;
}

export interface RecallMetrics {
  truthCount: number;
  ocrCount: number;
  matchedTruth: number;
  /** 分母 = 人工标注真值行数 */
  lineRecall: number;
  /** 三类分别统计；分母为 0 时记 1（无该类真值，视为无缺失） */
  anchorHits: Record<AnchorKind, number>;
  anchorDenominators: Record<AnchorKind, number>;
  /** 分母 = 补强后总行数 */
  falseDetectionRate: number;
  /** 分母 = 真值行数 */
  dedupedRowRatio: number;
  dedupedCount: number;
}

const H = 22;

/** 构造一个模拟 OCR 文本框（与 receipts.ts 的 c() 语义一致） */
export function ln(text: string, y: number, x = 10, w = 200, conf = 0.93): OcrLine {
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

function classify(text: string): TruthKind {
  if (/20\d{2}\s*[-/年.]\s*\d{1,2}\s*[-/月.]\s*\d{1,2}/.test(text)) return 'date';
  if (/实付|实收|实际金额|余额支付|微信|支付宝|团购|买单金额|本次开票金额/.test(text)) return 'paid';
  if (/合计|总计|应收|应付|原价金额|折扣金额|小计|标准价|优惠券/.test(text)) return 'total';
  return 'other';
}

/** 把一张完整票的每一行标成人工标注真值 */
export function truthOf(lines: OcrLine[]): TruthLine[] {
  return lines.map((l) => ({ text: l.text, box: l.box, kind: classify(l.text) }));
}

function isMatch(truth: TruthLine, line: OcrLine): boolean {
  const a = normalizeLine(truth.text);
  const b = normalizeLine(line.text);
  if (textSimilarity(a, b) < 0.8) return false;
  const t = boxBounds(truth.box);
  const o = boxBounds(line.box);
  return overlapRatio(t.top, t.bottom, o.top, o.bottom) > 0.5;
}

/** 判断某行是否本来就在主扫结果里（用于区分「补强新增」与既有行） */
function inBaseline(line: OcrLine, baseline?: OcrLine[]): boolean {
  if (!baseline) return false;
  const o = boxBounds(line.box);
  return baseline.some((b) => {
    const bb = boxBounds(b.box);
    return (
      textSimilarity(normalizeLine(b.text), normalizeLine(line.text)) >= 0.9 &&
      overlapRatio(bb.top, bb.bottom, o.top, o.bottom) > 0.5
    );
  });
}

export function computeRecallMetrics(
  truth: TruthLine[],
  ocr: OcrLine[],
  baseline?: OcrLine[],
): RecallMetrics {
  const truthCount = truth.length;
  const matched = new Set<number>();
  const usedOcr = new Set<number>();
  truth.forEach((t, ti) => {
    for (let oi = 0; oi < ocr.length; oi++) {
      if (usedOcr.has(oi)) continue;
      if (isMatch(t, ocr[oi])) {
        matched.add(ti);
        usedOcr.add(oi);
        break;
      }
    }
  });

  const anchorDenominators: Record<AnchorKind, number> = { date: 0, paid: 0, total: 0 };
  const anchorMatched: Record<AnchorKind, number> = { date: 0, paid: 0, total: 0 };
  truth.forEach((t, ti) => {
    if (t.kind === 'other') return;
    anchorDenominators[t.kind] += 1;
    if (matched.has(ti)) anchorMatched[t.kind] += 1;
  });
  const ratio = (kind: AnchorKind): number => {
    const d = anchorDenominators[kind];
    return d === 0 ? 1 : anchorMatched[kind] / d;
  };

  let falsePositives = 0;
  ocr.forEach((line, oi) => {
    if (usedOcr.has(oi)) return;
    if (inBaseline(line, baseline)) return;
    falsePositives += 1;
  });

  const dedupedCount = dedupeCells(ocr).length;
  return {
    truthCount,
    ocrCount: ocr.length,
    matchedTruth: matched.size,
    lineRecall: truthCount ? matched.size / truthCount : 1,
    anchorHits: { date: ratio('date'), paid: ratio('paid'), total: ratio('total') },
    anchorDenominators,
    falseDetectionRate: ocr.length ? falsePositives / ocr.length : 0,
    dedupedRowRatio: truthCount ? dedupedCount / truthCount : 0,
    dedupedCount,
  };
}

/* ------------------------------------------------------------------ *
 * C1 三张真实票（只读复用 receipts.ts）
 * ------------------------------------------------------------------ */
export interface RealCase {
  id: string;
  name: string;
  lines: OcrLine[];
  truth: TruthLine[];
}
export const C1_REAL: RealCase[] = [
  { id: 'C1-ARABICA', name: '% Arabica', lines: ARABICA, truth: truthOf(ARABICA) },
  { id: 'C1-ILDG', name: 'ILDG', lines: ILDG, truth: truthOf(ILDG) },
  { id: 'C1-ZORBA', name: 'ZORBA', lines: ZORBA, truth: truthOf(ZORBA) },
];

/* ------------------------------------------------------------------ *
 * C2 漏检版 N1/N2/N3：人为删掉日期 / 实收 / 实付行
 * ------------------------------------------------------------------ */
export interface MissingCase {
  id: string;
  name: string;
  /** 漏检后的主扫结果 */
  lines: OcrLine[];
  /** 完整真值（分母） */
  truth: TruthLine[];
  /** 被删掉、供 mock 二次检测恢复的行 */
  missing: OcrLine[];
  /** 恢复后应重新命中的断言标记 */
  expect: 'date' | 'paid';
}

const dateLine = ARABICA.find((l) => l.text.includes('时间: 2026-11-12')) as OcrLine;
const shishouLines = ILDG.filter((l) => l.box[0][1] === 425);
const shifuLines = ILDG.filter((l) => l.box[0][1] === 480);

export const C2_MISSING: MissingCase[] = [
  {
    id: 'N1',
    name: 'ARABICA 删日期行',
    lines: ARABICA.filter((l) => l !== dateLine),
    truth: truthOf(ARABICA),
    missing: [dateLine],
    expect: 'date',
  },
  {
    id: 'N2',
    name: 'ILDG 删实收行',
    lines: ILDG.filter((l) => !shishouLines.includes(l)),
    truth: truthOf(ILDG),
    missing: shishouLines,
    expect: 'paid',
  },
  {
    id: 'N3',
    name: 'ILDG 删实付行',
    lines: ILDG.filter((l) => !shifuLines.includes(l)),
    truth: truthOf(ILDG),
    missing: shifuLines,
    expect: 'paid',
  },
];

/* ------------------------------------------------------------------ *
 * C3 正常票注入位置重合的重复行
 * ------------------------------------------------------------------ */
export interface DuplicateCase {
  id: string;
  original: OcrLine[];
  /** 注入重复行后的主扫结果 */
  lines: OcrLine[];
  duplicates: OcrLine[];
  truth: TruthLine[];
}
const duplicatedSource = ARABICA.slice(10, 13);
const duplicates: OcrLine[] = duplicatedSource.map((l) => ({
  text: l.text,
  confidence: 0.8,
  box: l.box.map((p) => [p[0], p[1]] as [number, number]),
}));
export const C3_DUPLICATE: DuplicateCase = {
  id: 'C3',
  original: ARABICA,
  lines: [...ARABICA, ...duplicates],
  duplicates,
  truth: truthOf(ARABICA),
};

/* ------------------------------------------------------------------ *
 * C4 护栏用例：无四边形 / 过曝 <2% / 无空白带（低对比不拉伸）
 * ------------------------------------------------------------------ */
export interface GuardCase {
  id: string;
  width: number;
  height: number;
  paint: (x: number, y: number) => number;
  kind: 'no_quad' | 'no_glare' | 'no_stretch';
}
export const C4_GUARDS: GuardCase[] = [
  { id: 'no_quad_white', width: 80, height: 100, paint: () => 250, kind: 'no_quad' },
  { id: 'no_quad_gray', width: 80, height: 100, paint: () => 150, kind: 'no_quad' },
  { id: 'glare_under_2pct', width: 60, height: 60, paint: () => 200, kind: 'no_glare' },
  { id: 'low_contrast', width: 40, height: 40, paint: () => 128, kind: 'no_stretch' },
];

/* ------------------------------------------------------------------ *
 * C5 多 chunk 带 offsetY 的 bbox 坐标系用例
 * ------------------------------------------------------------------ */
export interface ChunkOffsetCase {
  id: string;
  chunks: { offsetY: number; height: number }[];
  main: OcrLine[];
  /** mock 补扫返回的「chunk 局部坐标」行 */
  rescanned: OcrLine[];
  targetChunkIndex: number;
  /** 拼回后 box.y 应落在该整图坐标区间 */
  expectedYRange: [number, number];
}
export const C5_CHUNK_OFFSET: ChunkOffsetCase = {
  id: 'C5',
  chunks: [
    { offsetY: 0, height: 800 },
    { offsetY: 800, height: 800 },
  ],
  main: [
    ln('票头', 100, 10, 200),
    ln('明细 20.00', 200, 10, 200),
    ln('合计 20.00', 900, 10, 200),
    // 低置信行：产生落在 chunk1 的局部重扫区域
    ln('实收 20.00', 1000, 10, 200, 0.4),
  ],
  rescanned: [ln('补扫找回行', 50, 10, 200)],
  targetChunkIndex: 1,
  expectedYRange: [800, 1600],
};
