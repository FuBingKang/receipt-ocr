import { adjustHsl, hslToRgb, makeColor } from './convert';
import type { ColorValue, HarmonyKind, HarmonyMeta } from './types';

export const HARMONIES: HarmonyMeta[] = [
  { kind: 'complementary', label: '互补色', hint: '色轮相对 180°，对比强烈，适合主按钮与强调' },
  { kind: 'analogous', label: '类似色', hint: '相邻 ±30°，过渡柔和，适合背景与渐变' },
  { kind: 'split', label: '分裂互补', hint: '互补色两侧各偏 30°，对比柔和又稳定' },
  { kind: 'triadic', label: '三角色', hint: '等距 120°，均衡鲜明，适合插画与图标' },
  { kind: 'tetradic', label: '四角色', hint: '矩形分布，层次丰富，注意控制主次' },
  { kind: 'square', label: '正方形', hint: '等距 90°，张力十足，适合活泼的视觉' },
  { kind: 'monochromatic', label: '单色系', hint: '同一色相、明度递进，最稳妥的层级方案' },
];

const OFFSETS: Record<Exclude<HarmonyKind, 'monochromatic'>, number[]> = {
  complementary: [0, 180],
  analogous: [-30, 0, 30],
  split: [0, 150, 210],
  triadic: [0, 120, 240],
  tetradic: [0, 60, 180, 240],
  square: [0, 90, 180, 270],
};

const MONO_LIGHTNESS = [-24, -12, 0, 14, 26];

/** 按色轮规则生成配色；结果中包含传入的基色（明度递进方案按序排列，基色居中） */
export function buildHarmony(base: ColorValue, kind: HarmonyKind): ColorValue[] {
  if (kind === 'monochromatic') {
    return MONO_LIGHTNESS.map((delta) =>
      adjustHsl(base, { l: Math.min(94, Math.max(8, base.hsl.l + delta)) }),
    );
  }
  return OFFSETS[kind].map((offset) => adjustHsl(base, { h: base.hsl.h + offset }));
}

/** 黄金角：随机配色时让色相分布均匀且不重复 */
export const GOLDEN_ANGLE = 137.507764;

export function randomHue(): number {
  return Math.random() * 360;
}

export function randomColor(): ColorValue {
  return makeColor({
    ...hslToRgb({ h: randomHue(), s: 56 + Math.random() * 26, l: 44 + Math.random() * 20 }),
    a: 1,
  });
}

/** 生成一组饱和度/明度处于美观区间的随机配色 */
export function randomPalette(count = 5): ColorValue[] {
  const start = randomHue();
  return Array.from({ length: Math.max(2, count) }, (_, index) =>
    makeColor({
      ...hslToRgb({
        h: (start + index * GOLDEN_ANGLE) % 360,
        s: 56 + Math.random() * 26,
        l: 44 + Math.random() * 20,
      }),
      a: 1,
    }),
  );
}
