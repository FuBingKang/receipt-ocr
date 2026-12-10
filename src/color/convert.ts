import type { CMYK, ColorValue, HSL, HSV, RGB, RGBA } from './types';

export const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

export const round = (value: number, digits = 0): number => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

/* ---------------- HEX ---------------- */

export function rgbToHex({ r, g, b }: RGB): string {
  const part = (value: number): string =>
    clamp(Math.round(value), 0, 255).toString(16).padStart(2, '0');
  return `#${part(r)}${part(g)}${part(b)}`.toUpperCase();
}

/** 支持 #RGB / #RGBA / #RRGGBB / #RRGGBBAA，可省略 #；非法输入返回 null */
export function hexToRgb(input: string): RGBA | null {
  let text = input.trim().replace(/^#/, '');
  if (/^[0-9a-f]{3,4}$/i.test(text)) {
    text = text
      .split('')
      .map((char) => char + char)
      .join('');
  }
  if (!/^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(text)) return null;
  return {
    r: parseInt(text.slice(0, 2), 16),
    g: parseInt(text.slice(2, 4), 16),
    b: parseInt(text.slice(4, 6), 16),
    a: text.length === 8 ? round(parseInt(text.slice(6, 8), 16) / 255, 3) : 1,
  };
}

/** 规范化用户输入：合法则返回 #RRGGBB 大写，否则 null */
export function normalizeHex(input: string): string | null {
  const rgba = hexToRgb(input);
  return rgba ? rgbToHex(rgba) : null;
}

/* ---------------- RGB ↔ HSL ---------------- */

export function rgbToHsl({ r, g, b }: RGB): HSL {
  const rn = clamp(r, 0, 255) / 255;
  const gn = clamp(g, 0, 255) / 255;
  const bn = clamp(b, 0, 255) / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;
  const l = (max + min) / 2;

  let h = 0;
  if (delta !== 0) {
    if (max === rn) h = ((gn - bn) / delta) % 6;
    else if (max === gn) h = (bn - rn) / delta + 2;
    else h = (rn - gn) / delta + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  const s = delta === 0 ? 0 : delta / (1 - Math.abs(2 * l - 1));
  return { h: round(h, 1), s: round(s * 100, 1), l: round(l * 100, 1) };
}

export function hslToRgb({ h, s, l }: HSL): RGB {
  const hue = (((h % 360) + 360) % 360) / 60;
  const sat = clamp(s, 0, 100) / 100;
  const light = clamp(l, 0, 100) / 100;
  const c = (1 - Math.abs(2 * light - 1)) * sat;
  const x = c * (1 - Math.abs((hue % 2) - 1));
  const m = light - c / 2;

  let rp = 0;
  let gp = 0;
  let bp = 0;
  if (hue < 1) [rp, gp, bp] = [c, x, 0];
  else if (hue < 2) [rp, gp, bp] = [x, c, 0];
  else if (hue < 3) [rp, gp, bp] = [0, c, x];
  else if (hue < 4) [rp, gp, bp] = [0, x, c];
  else if (hue < 5) [rp, gp, bp] = [x, 0, c];
  else [rp, gp, bp] = [c, 0, x];

  return {
    r: Math.round((rp + m) * 255),
    g: Math.round((gp + m) * 255),
    b: Math.round((bp + m) * 255),
  };
}

/* ---------------- RGB ↔ HSV ---------------- */

export function rgbToHsv({ r, g, b }: RGB): HSV {
  const rn = clamp(r, 0, 255) / 255;
  const gn = clamp(g, 0, 255) / 255;
  const bn = clamp(b, 0, 255) / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;

  let h = 0;
  if (delta !== 0) {
    if (max === rn) h = ((gn - bn) / delta) % 6;
    else if (max === gn) h = (bn - rn) / delta + 2;
    else h = (rn - gn) / delta + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return {
    h: round(h, 1),
    s: round((max === 0 ? 0 : delta / max) * 100, 1),
    v: round(max * 100, 1),
  };
}

export function hsvToRgb({ h, s, v }: HSV): RGB {
  const hue = (((h % 360) + 360) % 360) / 60;
  const sat = clamp(s, 0, 100) / 100;
  const val = clamp(v, 0, 100) / 100;
  const c = val * sat;
  const x = c * (1 - Math.abs((hue % 2) - 1));
  const m = val - c;

  let rp = 0;
  let gp = 0;
  let bp = 0;
  if (hue < 1) [rp, gp, bp] = [c, x, 0];
  else if (hue < 2) [rp, gp, bp] = [x, c, 0];
  else if (hue < 3) [rp, gp, bp] = [0, c, x];
  else if (hue < 4) [rp, gp, bp] = [0, x, c];
  else if (hue < 5) [rp, gp, bp] = [x, 0, c];
  else [rp, gp, bp] = [c, 0, x];

  return {
    r: Math.round((rp + m) * 255),
    g: Math.round((gp + m) * 255),
    b: Math.round((bp + m) * 255),
  };
}

/* ---------------- RGB ↔ CMYK ---------------- */

export function rgbToCmyk({ r, g, b }: RGB): CMYK {
  const rn = clamp(r, 0, 255) / 255;
  const gn = clamp(g, 0, 255) / 255;
  const bn = clamp(b, 0, 255) / 255;
  const k = 1 - Math.max(rn, gn, bn);
  if (k >= 1) return { c: 0, m: 0, y: 0, k: 100 };
  const rest = 1 - k;
  return {
    c: round(((1 - rn - k) / rest) * 100, 1),
    m: round(((1 - gn - k) / rest) * 100, 1),
    y: round(((1 - bn - k) / rest) * 100, 1),
    k: round(k * 100, 1),
  };
}

export function cmykToRgb({ c, m, y, k }: CMYK): RGB {
  const cc = clamp(c, 0, 100) / 100;
  const mm = clamp(m, 0, 100) / 100;
  const yy = clamp(y, 0, 100) / 100;
  const kk = clamp(k, 0, 100) / 100;
  return {
    r: Math.round((1 - cc) * (1 - kk) * 255),
    g: Math.round((1 - mm) * (1 - kk) * 255),
    b: Math.round((1 - yy) * (1 - kk) * 255),
  };
}

/* ---------------- ColorValue ---------------- */

export function makeColor(rgba: RGB | RGBA): ColorValue {
  const rgb: RGB = { r: rgba.r, g: rgba.g, b: rgba.b };
  // 未提供 alpha 的调用（如 hslToRgb 的结果）按不透明处理，避免 NaN alpha。
  const alpha = 'a' in rgba && Number.isFinite(rgba.a) ? rgba.a : 1;
  return {
    hex: rgbToHex(rgb),
    rgba: { ...rgb, a: round(clamp(alpha, 0, 1), 3) },
    hsl: rgbToHsl(rgb),
    hsv: rgbToHsv(rgb),
    cmyk: rgbToCmyk(rgb),
  };
}

export function colorFromHex(hex: string): ColorValue | null {
  const rgba = hexToRgb(hex);
  return rgba ? makeColor(rgba) : null;
}

/** 调整 HSL 任意通道，保持其它通道不变 */
export function adjustHsl(color: ColorValue, over: Partial<HSL>): ColorValue {
  return makeColor({ ...hslToRgb({ ...color.hsl, ...over }), a: color.rgba.a });
}

/** 按权重混合两个 RGB，weight 为 b 的比例（0–1） */
export function mixRgb(a: RGB, b: RGB, weight: number): RGB {
  const w = clamp(weight, 0, 1);
  return {
    r: Math.round(a.r + (b.r - a.r) * w),
    g: Math.round(a.g + (b.g - a.g) * w),
    b: Math.round(a.b + (b.b - a.b) * w),
  };
}

/* ---------------- 格式化输出 ---------------- */

export function hexWithAlpha(color: ColorValue): string {
  const byte = Math.round(clamp(color.rgba.a, 0, 1) * 255)
    .toString(16)
    .padStart(2, '0');
  return `${color.hex}${byte.toUpperCase()}`;
}

export function rgbString(color: ColorValue): string {
  const { r, g, b } = color.rgba;
  return `rgb(${r}, ${g}, ${b})`;
}

export function rgbaString(color: ColorValue): string {
  const { r, g, b, a } = color.rgba;
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

export function hslString(color: ColorValue): string {
  const { h, s, l } = color.hsl;
  return `hsl(${h}, ${s}%, ${l}%)`;
}

export function hslaString(color: ColorValue): string {
  const { h, s, l } = color.hsl;
  return `hsla(${h}, ${s}%, ${l}%, ${color.rgba.a})`;
}

export function cmykString(color: ColorValue): string {
  const { c, m, y, k } = color.cmyk;
  return `cmyk(${c}%, ${m}%, ${y}%, ${k}%)`;
}
