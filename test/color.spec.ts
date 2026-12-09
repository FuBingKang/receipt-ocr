import { describe, expect, it } from 'vitest';
import {
  adjustHsl,
  cmykToRgb,
  colorFromHex,
  hexToRgb,
  hexWithAlpha,
  hslToRgb,
  hsvToRgb,
  makeColor,
  normalizeHex,
  rgbToCmyk,
  rgbToHex,
  rgbToHsl,
  rgbToHsv,
} from '../src/color/convert';
import { normalizeOrFallback, parseColor, parseColorValue, withAlpha } from '../src/color/parse';
import { HARMONIES, buildHarmony, randomPalette } from '../src/color/harmony';
import { SCALE_KEYS, buildScale, scaleToCssVars, scaleToTailwind } from '../src/color/scale';
import {
  bestTextColor,
  contrastRatio,
  relativeLuminance,
  suggestAccessible,
  wcagLevels,
} from '../src/color/contrast';
import { buildGradientCss, gradientFromColors, gradientToCss } from '../src/color/gradient';

const ROUNDTRIP_HEXES = [
  '#FF0000', '#00FF00', '#0000FF', '#FFFFFF', '#000000',
  '#6366F1', '#10B981', '#F59E0B', '#334155', '#EC4899',
];

describe('convert · HEX 与通道解析', () => {
  it('支持 3 / 4 / 6 / 8 位与省略 # 的写法', () => {
    expect(hexToRgb('#fff')).toEqual({ r: 255, g: 255, b: 255, a: 1 });
    expect(hexToRgb('FF0000')).toEqual({ r: 255, g: 0, b: 0, a: 1 });
    expect(hexToRgb('#0f08')).toEqual({ r: 0, g: 255, b: 0, a: round3(136 / 255) });
    expect(hexToRgb('#ff000080')!.a).toBeCloseTo(0.502, 2);
  });

  it('非法输入返回 null，输出统一大写', () => {
    expect(hexToRgb('xyz')).toBeNull();
    expect(hexToRgb('#12345')).toBeNull();
    expect(normalizeHex('#abcdef')).toBe('#ABCDEF');
    expect(normalizeHex('nope')).toBeNull();
  });

  it('rgbToHex 对越界和小数做裁剪取整', () => {
    expect(rgbToHex({ r: 300, g: -2, b: 15.6 })).toBe('#FF0010');
  });
});

const round3 = (value: number): number => Math.round(value * 1000) / 1000;

describe('convert · 色彩空间往返', () => {
  it.each(ROUNDTRIP_HEXES)('HSL 往返不改变颜色：%s', (hex) => {
    const rgb = hexToRgb(hex)!;
    expect(rgbToHex(hslToRgb(rgbToHsl(rgb)))).toBe(hex);
  });

  it.each(ROUNDTRIP_HEXES)('HSV 往返不改变颜色：%s', (hex) => {
    const rgb = hexToRgb(hex)!;
    expect(rgbToHex(hsvToRgb(rgbToHsv(rgb)))).toBe(hex);
  });

  it('基本色的 HSL 值符合预期', () => {
    expect(rgbToHsl({ r: 255, g: 0, b: 0 })).toEqual({ h: 0, s: 100, l: 50 });
    expect(rgbToHsl({ r: 0, g: 255, b: 0 })).toEqual({ h: 120, s: 100, l: 50 });
    expect(rgbToHsl({ r: 0, g: 0, b: 255 })).toEqual({ h: 240, s: 100, l: 50 });
    expect(rgbToHsl({ r: 128, g: 128, b: 128 }).s).toBe(0);
  });

  it('CMYK 往返误差不超过 1 个通道值', () => {
    expect(rgbToCmyk({ r: 255, g: 0, b: 0 })).toEqual({ c: 0, m: 100, y: 100, k: 0 });
    for (const hex of ROUNDTRIP_HEXES) {
      const rgb = hexToRgb(hex)!;
      const back = cmykToRgb(rgbToCmyk(rgb));
      expect(Math.abs(back.r - rgb.r)).toBeLessThanOrEqual(1);
      expect(Math.abs(back.g - rgb.g)).toBeLessThanOrEqual(1);
      expect(Math.abs(back.b - rgb.b)).toBeLessThanOrEqual(1);
    }
  });

  it('adjustHsl 只改色相并保留透明度', () => {
    const red = withAlpha(colorFromHex('#FF0000')!, 0.5);
    const green = adjustHsl(red, { h: 120 });
    expect(green.hex).toBe('#00FF00');
    expect(green.rgba.a).toBe(0.5);
  });

  it('带 alpha 的 HEX 输出为两位十六进制', () => {
    expect(hexWithAlpha(withAlpha(colorFromHex('#6366F1')!, 1))).toBe('#6366F1FF');
    expect(hexWithAlpha(withAlpha(colorFromHex('#6366F1')!, 0))).toBe('#6366F100');
  });
});

describe('parse · 宽松输入', () => {
  it('解析命名色、HEX 与函数式写法', () => {
    expect(rgbToHex(parseColor('red')!)).toBe('#FF0000');
    expect(rgbToHex(parseColor('#0f0')!)).toBe('#00FF00');
    expect(rgbToHex(parseColor('rgb(255, 0, 0)')!)).toBe('#FF0000');
    expect(rgbToHex(parseColor('rgb(100% 0% 0%)')!)).toBe('#FF0000');
    expect(rgbToHex(parseColor('hsl(240 100% 50% / 0.5)')!)).toBe('#0000FF');
    expect(parseColor('hsla(120, 100%, 50%, 50%)')!.a).toBe(0.5);
    expect(parseColor('rgba(255, 0, 0, .5)')!.a).toBe(0.5);
  });

  it('非法输入返回 null，规范化失败时回退', () => {
    expect(parseColor('not a color')).toBeNull();
    expect(parseColorValue('rgb(300, -10, 999)')).not.toBeNull();
    expect(parseColor('hsl(abc)')).toBeNull();
    expect(normalizeOrFallback('rgb(0, 0, 255)', '#FFFFFF')).toBe('#0000FF');
    expect(normalizeOrFallback('???', '#FFFFFF')).toBe('#FFFFFF');
  });
});

describe('harmony · 色轮配色', () => {
  it('七种方案均可生成且都包含基色', () => {
    const base = colorFromHex('#6366F1')!;
    expect(HARMONIES).toHaveLength(7);
    const sizes: Record<string, number> = {
      complementary: 2, analogous: 3, split: 3, triadic: 3,
      tetradic: 4, square: 4, monochromatic: 5,
    };
    for (const meta of HARMONIES) {
      const colors = buildHarmony(base, meta.kind);
      expect(colors).toHaveLength(sizes[meta.kind]);
      expect(colors.some((color) => color.hex === base.hex)).toBe(true);
    }
  });

  it('互补色相距 180°，单色系明度递进', () => {
    const base = colorFromHex('#6366F1')!;
    const [a, b] = buildHarmony(base, 'complementary');
    expect((b.hsl.h - a.hsl.h + 360) % 360).toBeCloseTo(180, 0);
    const mono = buildHarmony(base, 'monochromatic');
    for (let i = 1; i < mono.length; i += 1) {
      expect(mono[i].hsl.l).toBeGreaterThan(mono[i - 1].hsl.l);
    }
  });

  it('随机配色数量可控且色相分散', () => {
    const palette = randomPalette(6);
    expect(palette).toHaveLength(6);
    expect(new Set(palette.map((color) => color.hsl.h)).size).toBeGreaterThan(3);
  });
});

describe('scale · 色阶', () => {
  it('生成 11 级且 500 为基色', () => {
    const base = colorFromHex('#6366F1')!;
    const stops = buildScale(base);
    expect(stops.map((stop) => stop.key)).toEqual(SCALE_KEYS);
    expect(stops[5].color.hex).toBe(base.hex);
  });

  it('明度从 50 到 950 单调递减', () => {
    const stops = buildScale(colorFromHex('#10B981')!);
    for (let i = 1; i < stops.length; i += 1) {
      expect(stops[i].color.hsl.l).toBeLessThan(stops[i - 1].color.hsl.l);
    }
  });

  it('导出 CSS 变量与 Tailwind 配置', () => {
    const stops = buildScale(colorFromHex('#6366F1')!);
    const css = scaleToCssVars(stops);
    expect(css).toContain('--brand-50:');
    expect(css).toContain('--brand-950:');
    expect(scaleToTailwind(stops, 'primary')).toContain("'500': '#6366F1'");
  });
});

describe('contrast · WCAG 2.1', () => {
  it('黑白对比度为 21，相对亮度为 0 / 1', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBe(21);
    expect(relativeLuminance('#000000')).toBe(0);
    expect(relativeLuminance('#FFFFFF')).toBe(1);
  });

  it('对比度与顺序无关', () => {
    expect(contrastRatio('#6366F1', '#FFFFFF')).toBe(contrastRatio('#FFFFFF', '#6366F1'));
  });

  it('等级判定符合阈值', () => {
    expect(wcagLevels(3)).toEqual({ aa: false, aaLarge: true, aaa: false, aaaLarge: false });
    expect(wcagLevels(4.5)).toEqual({ aa: true, aaLarge: true, aaa: false, aaaLarge: true });
    expect(wcagLevels(7)).toEqual({ aa: true, aaLarge: true, aaa: true, aaaLarge: true });
  });

  it('自动选择黑或白文字色', () => {
    expect(bestTextColor('#FFFFFF').hex).toBe('#000000');
    expect(bestTextColor('#000000').hex).toBe('#FFFFFF');
    expect(bestTextColor('#F59E0B').hex).toBe('#000000');
  });

  it('建议色优先保持色相，达不到目标时退回最优黑白', () => {
    const light = colorFromHex('#E0E7FF')!;
    const onLight = suggestAccessible(light, 4.5);
    expect(contrastRatio(light, onLight)).toBeGreaterThanOrEqual(4.5);
    expect(onLight.hsl.h).toBeCloseTo(light.hsl.h, -1);

    // 中等亮度背景的可达上限就是纯黑/纯白，不应给出更差的结果
    const mid = colorFromHex('#6366F1')!;
    expect(contrastRatio(mid, suggestAccessible(mid, 7))).toBeGreaterThanOrEqual(
      contrastRatio(mid, bestTextColor(mid)),
    );
  });
});

describe('gradient · CSS 渐变', () => {
  it('生成三种渐变并按位置排序', () => {
    const config = gradientFromColors(['#FF0000', '#0000FF']);
    expect(buildGradientCss(config)).toBe('linear-gradient(135deg, #FF0000 0%, #0000FF 100%)');
    expect(buildGradientCss({ ...config, type: 'radial' })).toContain('radial-gradient(circle');
    expect(buildGradientCss({ ...config, type: 'conic', angle: 45 })).toContain('conic-gradient(from 45deg');
    const shuffled = {
      ...config,
      stops: [...config.stops].reverse(),
    };
    expect(buildGradientCss(shuffled)).toContain('#FF0000 0%, #0000FF 100%');
  });

  it('导出完整 CSS 声明', () => {
    const css = gradientToCss(gradientFromColors(['#000000', '#FFFFFF']), '.hero');
    expect(css).toContain('.hero {');
    expect(css).toContain('background: linear-gradient(');
  });
});

describe('makeColor · 派生表示一致', () => {
  it('一次生成所有色彩空间且互为同源', () => {
    const color = makeColor({ r: 255, g: 128, b: 0, a: 0.8 });
    expect(color.hex).toBe('#FF8000');
    expect(color.hsl.h).toBeCloseTo(30.1, 0);
    expect(rgbToHex(hslToRgb(color.hsl))).toBe(color.hex);
    expect(rgbToHex(hsvToRgb(color.hsv))).toBe(color.hex);
  });
});
