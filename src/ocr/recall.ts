/**
 * 检测召回补强编排（P0-3）
 *
 * 硬约束（架构评审 §5.4 S1~S6）：
 *   S1 严格位于 prepare() 之后、buildLayout() 之前（本模块只被 worker 在分块识别完成后调用）
 *   S2 禁止在透视矫正前重扫（输入已是 prepare() 产出的矫正后像素块 + offsetY）
 *   S3 禁止塞进 layout.ts（本模块与 layout 无耦合，只复用等价 dedupe）
 *   S4 所有 bbox 保持「矫正后坐标系」，补扫结果统一 +chunk.offsetY 拼回整图
 *   S5 二次结果必须过同一 dedupe（dedupeCells）
 *   S6 任何补扫异常立即返回主扫 OcrLine[]
 *
 * ★ 历史实测反证（上一轮真实小票照片实验，结论已回退，禁止重蹈）：
 *   1. maxSideLen 1280 → 2000（整图放大）：检测框合并更多、行数 30 → 17、小字漏更多
 *   2. detThreshold 0.2 → 0.1：没找回漏掉的金额
 *   3. clipPercent 0.02 → 0.005：无效
 *   因此补扫的默认落点是「局部区域重扫」（低置信行 / 无文本空带），
 *   绝不默认把整图放大求召回。全部档位可配置、默认关闭、整图放大默认禁止。
 *
 * 本模块不含任何网络请求 / 云端调用 / 新运行时依赖；纯 TypeScript 编排。
 */
import type { OcrLine } from './client';
import { dedupeCells, boxBounds } from './dedupe';
import { MAIN_SCAN_PARAMS } from './preprocess';

/** 单档补扫参数。默认只配一档，且与主扫同参数（不放大整图） */
export interface RecallProfile {
  name: string;
  detThreshold: number;
  unclipRatio: number;
  maxSideLen: number;
}

export interface RecallOptions {
  /** 总开关：默认 false，纯本地主路径零变化 */
  enabled: boolean;
  /** 可配置的多档补扫参数 */
  profiles: RecallProfile[];
  /** 行置信度低于该值视为「低置信区域」 */
  lowConfidence: number;
  /** 低置信行占比达到该值触发补扫 */
  lowConfidenceRatio: number;
  /** 无文本空带 = 平均行高 × 该系数 */
  blankBandFactor: number;
  /** 一次最多补扫多少个局部区域 */
  maxRegions: number;
  /** 是否允许 maxSideLen > 主扫档（整图放大）。历史反证：默认且强烈建议 false */
  allowFullUpscale: boolean;
  /** 回归夹具 / 调试专用：跳过门控强制补扫，生产默认 false */
  force: boolean;
}

export const DEFAULT_RECALL_OPTIONS: RecallOptions = {
  enabled: false,
  profiles: [
    {
      name: 'local-region',
      detThreshold: MAIN_SCAN_PARAMS.detThreshold,
      unclipRatio: MAIN_SCAN_PARAMS.unclipRatio,
      maxSideLen: MAIN_SCAN_PARAMS.maxSideLen,
    },
  ],
  lowConfidence: 0.6,
  lowConfidenceRatio: 0.3,
  blankBandFactor: 3,
  maxRegions: 3,
  allowFullUpscale: false,
  force: false,
};

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function resolveProfile(raw: unknown): RecallProfile | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Record<string, unknown>;
  const name = typeof p.name === 'string' && p.name.trim() ? p.name : 'custom';
  return {
    name,
    detThreshold: clamp01(finiteNumber(p.detThreshold, MAIN_SCAN_PARAMS.detThreshold)),
    unclipRatio: Math.max(0, finiteNumber(p.unclipRatio, MAIN_SCAN_PARAMS.unclipRatio)),
    maxSideLen: Math.max(1, finiteNumber(p.maxSideLen, MAIN_SCAN_PARAMS.maxSideLen)),
  };
}

/**
 * 安全合并调用方配置：任何畸形字段都退回默认值，绝不因配置错误让主路径变差。
 * 未显式开启 allowFullUpscale 时，所有档位的 maxSideLen 一律封顶在主扫值 1280，
 * 从结构上杜绝「整图放大」这一已证伪的路径。
 */
export function resolveRecallOptions(input?: unknown): RecallOptions {
  const d = DEFAULT_RECALL_OPTIONS;
  if (!input || typeof input !== 'object') {
    return { ...d, profiles: d.profiles.map((p) => ({ ...p })) };
  }
  const o = input as Record<string, unknown>;
  const allowFullUpscale = o.allowFullUpscale === true;
  const rawProfiles = Array.isArray(o.profiles) ? o.profiles : [];
  const resolved = rawProfiles
    .map(resolveProfile)
    .filter((p): p is RecallProfile => p !== null);
  const profiles = resolved.length ? resolved : d.profiles.map((p) => ({ ...p }));
  const finalProfiles = allowFullUpscale
    ? profiles
    : profiles.map((p) => ({
        ...p,
        maxSideLen: Math.min(p.maxSideLen, MAIN_SCAN_PARAMS.maxSideLen),
      }));
  return {
    enabled: o.enabled === true,
    profiles: finalProfiles,
    lowConfidence: clamp01(finiteNumber(o.lowConfidence, d.lowConfidence)),
    lowConfidenceRatio: clamp01(finiteNumber(o.lowConfidenceRatio, d.lowConfidenceRatio)),
    blankBandFactor: Math.max(1, finiteNumber(o.blankBandFactor, d.blankBandFactor)),
    maxRegions: Math.max(0, Math.floor(finiteNumber(o.maxRegions, d.maxRegions))),
    allowFullUpscale,
    force: o.force === true,
  };
}

/* ------------------------------------------------------------------ *
 * 门控：关键锚点行缺失 或 低置信区域占比超阈值
 * ------------------------------------------------------------------ */

export type RecallAnchorKind = 'date' | 'paid' | 'total';

/** 关键锚点词。实拍诊断中「日期 / 实收实付 / 合计」三处整行漏检，故单独统计 */
const ANCHOR_PATTERNS: Record<RecallAnchorKind, RegExp> = {
  date: /20\d{2}\s*[-/年.]\s*\d{1,2}\s*[-/月.]\s*\d{1,2}|(?<!\d)20\d{6}(?!\d)/,
  paid: /实付|实收|实际金额|支付金额|买单金额|本次消费|消费合计|买单/,
  total: /合计|总计|总额|总价|小计|应收|应付|原价金额|商品原价|标准价/,
};

export type RecallGateReason =
  | 'disabled'
  | 'anchors_missing'
  | 'low_confidence'
  | 'forced'
  | 'none';

export interface RecallGateResult {
  triggered: boolean;
  reason: RecallGateReason;
  missingAnchors: RecallAnchorKind[];
  lowConfidenceRatio: number;
}

export function evaluateRecallGate(
  mainLines: OcrLine[],
  options: RecallOptions = DEFAULT_RECALL_OPTIONS,
): RecallGateResult {
  const joined = mainLines.map((l) => l.text).join('\n');
  const missingAnchors = (Object.keys(ANCHOR_PATTERNS) as RecallAnchorKind[]).filter(
    (kind) => !ANCHOR_PATTERNS[kind].test(joined),
  );
  const lowCount = mainLines.filter((l) => l.confidence < options.lowConfidence).length;
  const lowConfidenceRatio = mainLines.length ? lowCount / mainLines.length : 0;

  if (!options.enabled) {
    return { triggered: false, reason: 'disabled', missingAnchors, lowConfidenceRatio };
  }
  if (options.force) {
    return { triggered: true, reason: 'forced', missingAnchors, lowConfidenceRatio };
  }
  if (missingAnchors.length > 0) {
    return { triggered: true, reason: 'anchors_missing', missingAnchors, lowConfidenceRatio };
  }
  if (lowConfidenceRatio >= options.lowConfidenceRatio) {
    return { triggered: true, reason: 'low_confidence', missingAnchors, lowConfidenceRatio };
  }
  return { triggered: false, reason: 'none', missingAnchors, lowConfidenceRatio };
}

/* ------------------------------------------------------------------ *
 * 局部区域定位：低置信行 / 无文本空带（全部是「矫正后坐标系」整图 y）
 * ------------------------------------------------------------------ */

export interface RecallRegion {
  top: number;
  bottom: number;
  reason: 'low_confidence' | 'blank_band';
}

interface LineBand {
  top: number;
  bottom: number;
  confidence: number;
}

function bandsOf(lines: OcrLine[]): LineBand[] {
  const bands: LineBand[] = [];
  for (const line of lines) {
    const { top, bottom } = boxBounds(line.box);
    if (!Number.isFinite(top) || !Number.isFinite(bottom) || bottom <= top) continue;
    bands.push({ top, bottom, confidence: line.confidence });
  }
  return bands.sort((a, b) => a.top - b.top);
}

export function findRecallRegions(
  mainLines: OcrLine[],
  options: RecallOptions = DEFAULT_RECALL_OPTIONS,
): RecallRegion[] {
  const bands = bandsOf(mainLines);
  if (!bands.length) return [];
  const avgH = Math.max(
    1,
    bands.reduce((s, b) => s + (b.bottom - b.top), 0) / bands.length,
  );
  const pad = avgH * 0.5;
  const raw: RecallRegion[] = [];

  for (const b of bands) {
    if (b.confidence < options.lowConfidence) {
      raw.push({ top: b.top - pad, bottom: b.bottom + pad, reason: 'low_confidence' });
    }
  }
  for (let i = 1; i < bands.length; i++) {
    const gap = bands[i].top - bands[i - 1].bottom;
    if (gap > avgH * options.blankBandFactor) {
      raw.push({ top: bands[i - 1].bottom, bottom: bands[i].top, reason: 'blank_band' });
    }
  }

  raw.sort((a, b) => a.top - b.top);
  const merged: RecallRegion[] = [];
  for (const r of raw) {
    const last = merged[merged.length - 1];
    if (last && r.top <= last.bottom) {
      last.bottom = Math.max(last.bottom, r.bottom);
    } else if (merged.length < options.maxRegions) {
      merged.push({ ...r });
    }
  }
  return merged.slice(0, options.maxRegions);
}

/* ------------------------------------------------------------------ *
 * 编排：门控 → 局部重扫 → +offsetY → dedupe → 返回
 * ------------------------------------------------------------------ */

/** chunk 元信息（不携带 ImageData，便于 Node 环境纯函数测试） */
export interface RecallChunkMeta {
  offsetY: number;
  height: number;
}

/**
 * 补扫回调。返回的 OcrLine[].box 是 **chunk 局部坐标**（y 相对 chunk 顶部，
 * 已含 region 内偏移），由 augmentRecall 统一 +offsetY 拼回整图。
 * region 为 null 表示「整块重扫」（无局部区域时的兜底档，仍不放大整图）。
 */
export type RecallScanFn = (
  chunkIndex: number,
  profile: RecallProfile,
  region: RecallRegion | null,
) => Promise<OcrLine[]>;

export interface AugmentResult {
  /** 合并去重后的最终 OcrLine[]；异常时 === mainLines */
  lines: OcrLine[];
  triggered: boolean;
  reason: RecallGateReason;
  /** 相对主扫新增的行数（去重后） */
  added: number;
  /** 实际执行的补扫次数 */
  scanned: number;
}

function chunkFor(chunks: RecallChunkMeta[], top: number): number {
  for (let i = 0; i < chunks.length; i++) {
    if (top >= chunks[i].offsetY && top < chunks[i].offsetY + chunks[i].height) return i;
  }
  // 票尾落在最后一块之后仍归最后一块，避免丢掉补扫
  return chunks.length ? chunks.length - 1 : -1;
}

/**
 * 召回补强入口。默认关闭；任何异常（scan 抛错 / 配置畸形 / 结果非法）都返回主扫结果。
 * 主扫 OcrLine[] 在门控未触发时按引用原样返回，保证三张真票字节级一致。
 */
export async function augmentRecall(
  mainLines: OcrLine[],
  chunks: RecallChunkMeta[],
  scan: RecallScanFn,
  options: RecallOptions = DEFAULT_RECALL_OPTIONS,
): Promise<AugmentResult> {
  const gate = evaluateRecallGate(mainLines, options);
  if (!gate.triggered) {
    return { lines: mainLines, triggered: false, reason: gate.reason, added: 0, scanned: 0 };
  }

  try {
    const regions = findRecallRegions(mainLines, options);
    const targets: { chunkIndex: number; region: RecallRegion | null }[] = [];
    if (regions.length === 0) {
      // 无局部区域时退化为「整块同档重扫」：仍用主扫 maxSideLen，不放大整图。
      if (chunks.length > 0) targets.push({ chunkIndex: 0, region: null });
    } else {
      for (const r of regions) {
        const ci = chunkFor(chunks, r.top);
        if (ci >= 0) targets.push({ chunkIndex: ci, region: r });
      }
    }

    const extra: OcrLine[] = [];
    let scanned = 0;
    for (const profile of options.profiles) {
      for (const target of targets) {
        const partial = await scan(target.chunkIndex, profile, target.region);
        scanned += 1;
        const offsetY = chunks[target.chunkIndex]?.offsetY ?? 0;
        for (const line of partial) {
          if (!line.text || line.text.trim().length === 0) continue;
          extra.push({
            text: line.text,
            confidence: line.confidence,
            // S4：统一加 chunk.offsetY，bbox 保持「矫正后坐标系」
            box: line.box.map((p) => [p[0], p[1] + offsetY] as [number, number]),
          });
        }
      }
    }

    if (!extra.length) {
      return { lines: mainLines, triggered: true, reason: gate.reason, added: 0, scanned };
    }
    // S5：主扫 + 补扫统一过等价 dedupe
    const merged = dedupeCells([...mainLines, ...extra]);
    return {
      lines: merged,
      triggered: true,
      reason: gate.reason,
      added: merged.length - mainLines.length,
      scanned,
    };
  } catch {
    // S6：与 catch → local 同构，绝不因增强让主路径变差
    return { lines: mainLines, triggered: true, reason: gate.reason, added: 0, scanned: 0 };
  }
}
