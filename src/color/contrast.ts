import { clamp, colorFromHex, hslToRgb, makeColor, round } from './convert';
import type { ColorValue, ContrastResult, WcagLevels } from './types';

const toColor = (value: ColorValue | string): ColorValue => {
  if (typeof value !== 'string') return value;
  const color = colorFromHex(value);
  if (!color) throw new Error(`无法解析颜色：${value}`);
  return color;
};

const channelLuminance = (value: number): number => {
  const c = clamp(value, 0, 255) / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

/** WCAG 2.1 相对亮度，范围 0（纯黑）–1（纯白） */
export function relativeLuminance(value: ColorValue | string): number {
  const { r, g, b } = toColor(value).rgba;
  return (
    0.2126 * channelLuminance(r) +
    0.7152 * channelLuminance(g) +
    0.0722 * channelLuminance(b)
  );
}

/** WCAG 对比度，范围 1–21 */
export function contrastRatio(a: ColorValue | string, b: ColorValue | string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const high = Math.max(la, lb);
  const low = Math.min(la, lb);
  return round((high + 0.05) / (low + 0.05), 2);
}

/** AA 正文 ≥4.5、AA 大字 ≥3；AAA 正文 ≥7、AAA 大字 ≥4.5 */
export function wcagLevels(ratio: number): WcagLevels {
  return {
    aa: ratio >= 4.5,
    aaLarge: ratio >= 3,
    aaa: ratio >= 7,
    aaaLarge: ratio >= 4.5,
  };
}

const WHITE = colorFromHex('#FFFFFF')!;
const BLACK = colorFromHex('#000000')!;

/** 在纯白与纯黑中选对比度更高的文字色 */
export function bestTextColor(background: ColorValue | string): ColorValue {
  const bg = toColor(background);
  return contrastRatio(bg, WHITE) >= contrastRatio(bg, BLACK) ? WHITE : BLACK;
}

/**
 * 保持色相的可访问前景色：优先返回满足目标对比度的同色系颜色；
 * 同色系达不到时退回黑/白中对比度更高的那一端。
 */
export function suggestAccessible(background: ColorValue, target = 4.5): ColorValue {
  const bg = toColor(background);
  const preferred = bestTextColor(bg);
  const towardDark = relativeLuminance(bg) > 0.18;
  const start = towardDark ? 84 : 14;
  const step = towardDark ? -4 : 4;
  const limit = towardDark ? 6 : 96;

  for (let l = start; towardDark ? l >= limit : l <= limit; l += step) {
    const candidate = makeColor({ ...hslToRgb({ h: bg.hsl.h, s: 62, l }), a: 1 });
    if (contrastRatio(bg, candidate) >= target) return candidate;
  }
  return preferred;
}

export function checkContrast(foreground: ColorValue, background: ColorValue): ContrastResult {
  const ratio = contrastRatio(foreground, background);
  return { ratio, levels: wcagLevels(ratio), foreground, background };
}
