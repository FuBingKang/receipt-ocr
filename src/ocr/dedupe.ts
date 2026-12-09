/**
 * OCR 层文本框去重（P0-3）
 *
 * 等价复刻 src/extract/v2/layout.ts 私有 dedupe() 的判定逻辑：
 *   纵向 overlapRatio > 0.5 && 横向 overlapRatio > 0.6 && textSimilarity(LCS) >= 0.85
 *   重复时保留先出现的文本框、置信度取 max。
 *
 * 为什么要独立成模块而不是直接导出 layout 的私有函数：
 *   buildLayout 是 61 项回归的红线，改动它风险最高。补扫结果合并只发生在 OCR 层
 *   （prepare 之后、buildLayout 之前），因此这里做一份纯函数等价实现，layout.ts 一行不动。
 *
 * 与 layout.dedupe 的唯一差异：保持输入顺序（主扫行在前、补扫行在后），
 * 这样重复时优先保留主扫行；buildLayout 内部 toCells 会重新按 top/left 排序，
 * 因此顺序差异对列聚类 / section 边界零影响。
 */
import type { OcrLine } from './client';
import { normalizeLine } from '../extract/normalize';

/** 区间在较小区间上的重叠比例（与 layout.ts:84-88 完全一致） */
export function overlapRatio(a1: number, a2: number, b1: number, b2: number): number {
  const overlap = Math.min(a2, b2) - Math.max(a1, b1);
  if (overlap <= 0) return 0;
  return overlap / Math.max(1, Math.min(a2 - a1, b2 - b1));
}

/**
 * 最长公共子序列相似度（与 layout.ts:91-105 完全一致）。
 * 切块重叠区产生的近似重复行靠它识别；同时供召回度量基线复用。
 */
export function textSimilarity(a: string, b: string): number {
  if (a === b) return 1;
  if (!a || !b) return 0;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  let prev = new Uint16Array(short.length + 1);
  let cur = new Uint16Array(short.length + 1);
  for (let i = 1; i <= long.length; i++) {
    for (let j = 1; j <= short.length; j++) {
      cur[j] = long[i - 1] === short[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]);
    }
    [prev, cur] = [cur, prev];
    cur.fill(0);
  }
  return prev[short.length] / long.length;
}

/** bbox 的外接矩形（四点多边形 → top/bottom/left/right） */
export interface BoxBounds {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export function boxBounds(box: [number, number][]): BoxBounds {
  if (!box || box.length === 0) return { top: 0, bottom: 0, left: 0, right: 0 };
  const ys = box.map((p) => p[1]);
  const xs = box.map((p) => p[0]);
  return {
    top: Math.min(...ys),
    bottom: Math.max(...ys),
    left: Math.min(...xs),
    right: Math.max(...xs),
  };
}

interface CellLike {
  /** normalizeLine 后的文本，仅用于相似度比较 */
  text: string;
  top: number;
  bottom: number;
  left: number;
  right: number;
  confidence: number;
}

function toCellLike(line: OcrLine): CellLike {
  const { top, bottom, left, right } = boxBounds(line.box);
  return {
    text: normalizeLine(line.text),
    top,
    bottom,
    left,
    right,
    confidence: line.confidence,
  };
}

/**
 * 合并主扫 + 补扫的 OcrLine[]，输出仍是 OcrLine[]（契约不变）。
 * 空文本行按 layout.toCells 的 filter 规则丢弃；重复只提升 confidence，
 * 不替换 box / text，保证 bbox 仍是「矫正后坐标系」里的主扫观测值。
 */
export function dedupeCells(lines: OcrLine[]): OcrLine[] {
  const out: OcrLine[] = [];
  const meta: CellLike[] = [];
  for (const line of lines) {
    if (!line.text || line.text.trim().length === 0) continue;
    const c = toCellLike(line);
    let dupIdx = -1;
    for (let i = 0; i < meta.length; i++) {
      const d = meta[i];
      if (
        overlapRatio(d.top, d.bottom, c.top, c.bottom) > 0.5 &&
        overlapRatio(d.left, d.right, c.left, c.right) > 0.6 &&
        textSimilarity(d.text, c.text) >= 0.85
      ) {
        dupIdx = i;
        break;
      }
    }
    if (dupIdx >= 0) {
      const maxConf = Math.max(meta[dupIdx].confidence, c.confidence);
      meta[dupIdx].confidence = maxConf;
      out[dupIdx] = { ...out[dupIdx], confidence: maxConf };
      continue;
    }
    meta.push(c);
    out.push(line);
  }
  return out;
}
