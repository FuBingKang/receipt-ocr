import { clamp, colorFromHex, hexToRgb, hslToRgb, makeColor, normalizeHex, round } from './convert';
import type { ColorValue, RGBA } from './types';

/** 常用 CSS 命名色，覆盖日常取色场景（非全量 148 个） */
export const NAMED_COLORS: Record<string, string> = {
  black: '#000000',
  silver: '#C0C0C0',
  gray: '#808080',
  grey: '#808080',
  white: '#FFFFFF',
  maroon: '#800000',
  red: '#FF0000',
  purple: '#800080',
  fuchsia: '#FF00FF',
  green: '#008000',
  lime: '#00FF00',
  olive: '#808000',
  yellow: '#FFFF00',
  navy: '#000080',
  blue: '#0000FF',
  teal: '#008080',
  aqua: '#00FFFF',
  orange: '#FFA500',
  pink: '#FFC0CB',
  cyan: '#00FFFF',
  magenta: '#FF00FF',
  indigo: '#4B0082',
  violet: '#EE82EE',
  gold: '#FFD700',
  crimson: '#DC143C',
  tomato: '#FF6347',
  coral: '#FF7F50',
  salmon: '#FA8072',
  khaki: '#F0E68C',
  beige: '#F5F5DC',
  ivory: '#FFFFF0',
  linen: '#FAF0E6',
  lavender: '#E6E6FA',
  turquoise: '#40E0D0',
  skyblue: '#87CEEB',
  slate: '#708090',
  charcoal: '#36454F',
  transparent: '#00000000',
};

export const NAMED_COLOR_LIST = Object.entries(NAMED_COLORS).filter(([name]) => name !== 'transparent');

/** 解析百分比通道：`50%` → 127.5（按 255 缩放），`0.5` → 0.5 */
function channel(text: string, max: number): number | null {
  if (!text) return null;
  const isPercent = text.endsWith('%');
  const value = Number.parseFloat(text);
  if (!Number.isFinite(value)) return null;
  return clamp(isPercent ? (value / 100) * max : value, 0, max);
}

function alphaChannel(text: string | undefined): number {
  if (text === undefined) return 1;
  const isPercent = text.trim().endsWith('%');
  const value = Number.parseFloat(text);
  if (!Number.isFinite(value)) return 1;
  return round(clamp(isPercent ? value / 100 : value, 0, 1), 3);
}

/** 宽松解析用户输入：命名色 / HEX（3/4/6/8 位）/ rgb() / rgba() / hsl() / hsla() */
export function parseColor(input: string): RGBA | null {
  const text = input.trim().toLowerCase();
  if (!text) return null;

  const named = NAMED_COLORS[text];
  if (named) return hexToRgb(named);

  if (/^#?[0-9a-f]{3,8}$/.test(text)) {
    const digits = text.replace(/^#/, '').length;
    if ([3, 4, 6, 8].includes(digits)) return hexToRgb(text);
  }

  const fn = text.match(/^(rgba?|hsla?)\((.*)\)$/);
  if (!fn) return null;
  const isHsl = fn[1].startsWith('hsl');
  const body = fn[2].replace(/\//g, ' ').replace(/deg\b/g, '').trim();
  const parts = body.split(/[\s,]+/).filter(Boolean);
  if (parts.length < 3 || parts.length > 4) return null;

  if (isHsl) {
    const h = channel(parts[0], 360);
    const s = channel(parts[1], 100);
    const l = channel(parts[2], 100);
    if (h === null || s === null || l === null) return null;
    return { ...hslToRgb({ h, s, l }), a: alphaChannel(parts[3]) };
  }

  const r = channel(parts[0], 255);
  const g = channel(parts[1], 255);
  const b = channel(parts[2], 255);
  if (r === null || g === null || b === null) return null;
  return { r: Math.round(r), g: Math.round(g), b: Math.round(b), a: alphaChannel(parts[3]) };
}

/** 解析成完整 ColorValue；宽松解析失败时返回 null */
export function parseColorValue(input: string): ColorValue | null {
  const rgba = parseColor(input);
  return rgba ? makeColor(rgba) : null;
}

/** 输入框失焦时的规范化：优先保留合法色值，否则回退到 fallback */
export function normalizeOrFallback(input: string, fallback: string): string {
  const value = normalizeHex(input);
  if (value) return value;
  const parsed = parseColorValue(input);
  return parsed ? parsed.hex : normalizeHex(fallback) ?? '#000000';
}

/** 把调色台的 hex 与 alpha 合成带透明度的值 */
export function withAlpha(color: ColorValue, alpha: number): ColorValue {
  return makeColor({ ...color.rgba, a: clamp(alpha, 0, 1) });
}

/** 供 UI 展示的常用 CSS 命名色（带色块） */
export const SWATCH_PRESETS: { label: string; hex: string }[] = [
  { label: '靛蓝', hex: '#6366F1' },
  { label: '天青', hex: '#0EA5E9' },
  { label: '青绿', hex: '#10B981' },
  { label: '琥珀', hex: '#F59E0B' },
  { label: '珊瑚', hex: '#EF4444' },
  { label: '玫红', hex: '#EC4899' },
  { label: '紫罗兰', hex: '#8B5CF6' },
  { label: '石墨', hex: '#334155' },
  { label: '纯白', hex: '#FFFFFF' },
  { label: '纯黑', hex: '#000000' },
];

/** 供 UI 展示的色轮基色：解析失败时回退到靛蓝 */
export const fallbackColor = (): ColorValue => colorFromHex('#6366F1')!;
