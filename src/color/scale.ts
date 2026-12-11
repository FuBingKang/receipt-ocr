import { clamp, hslToRgb, makeColor } from './convert';
import type { ColorValue, ScaleStop } from './types';

export const SCALE_KEYS = ['50', '100', '200', '300', '400', '500', '600', '700', '800', '900', '950'];

/** 相对基色的明度偏移（百分点）；500 保持原始明度 */
const LIGHT_OFFSETS = [39, 32, 23, 14, 7, 0, -9, -17, -25, -32, -39];

/** 两端降低饱和度，避免浅色过艳、深色发灰 */
const SAT_FACTORS = [0.55, 0.65, 0.75, 0.86, 0.95, 1, 1, 0.96, 0.9, 0.85, 0.8];

/** 以基色为 500 生成 50–950 共 11 级色阶 */
export function buildScale(base: ColorValue): ScaleStop[] {
  const { h, s, l } = base.hsl;
  return SCALE_KEYS.map((key, index) => ({
    key,
    color: makeColor({
      ...hslToRgb({
        h,
        s: clamp(s * SAT_FACTORS[index], 0, 100),
        l: clamp(l + LIGHT_OFFSETS[index], 4, 98),
      }),
      a: 1,
    }),
  }));
}

export function scaleToCssVars(stops: ScaleStop[], prefix = 'brand'): string {
  const lines = stops.map((stop) => `  --${prefix}-${stop.key}: ${stop.color.hex};`);
  return `:root {\n${lines.join('\n')}\n}`;
}

export function scaleToScss(stops: ScaleStop[], prefix = 'brand'): string {
  return stops.map((stop) => `$${prefix}-${stop.key}: ${stop.color.hex};`).join('\n');
}

export function scaleToTailwind(stops: ScaleStop[], prefix = 'brand'): string {
  const body = stops.map((stop) => `        '${stop.key}': '${stop.color.hex}',`).join('\n');
  return `// tailwind.config.js\ntheme: {\n  extend: {\n    colors: {\n      ${prefix}: {\n${body}\n      },\n    },\n  },\n}`;
}
