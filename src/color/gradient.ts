import { round } from './convert';
import type { GradientConfig, GradientPreset, GradientStop, GradientType } from './types';

export const GRADIENT_PRESETS: GradientPreset[] = [
  { id: 'aurora', label: '极光', colors: ['#6366F1', '#22D3EE', '#A78BFA'] },
  { id: 'sunset', label: '落日', colors: ['#F97316', '#EF4444', '#EC4899'] },
  { id: 'mint', label: '薄荷', colors: ['#10B981', '#A7F3D0', '#0EA5E9'] },
  { id: 'grape', label: '葡萄', colors: ['#4C1D95', '#8B5CF6', '#F0ABFC'] },
  { id: 'sand', label: '沙丘', colors: ['#FDE68A', '#F59E0B', '#B45309'] },
  { id: 'midnight', label: '午夜', colors: ['#0F172A', '#1E3A8A', '#334155'] },
  { id: 'peach', label: '蜜桃', colors: ['#FEA4B4', '#FFD3A5', '#FD6585'] },
  { id: 'ocean', label: '深海', colors: ['#0C4A6E', '#0284C7', '#67E8F9'] },
];

/** 生成 CSS 渐变值；色标按位置排序，少于 2 个时退化为纯色 */
export function buildGradientCss(config: GradientConfig): string {
  const stops: GradientStop[] = [...config.stops]
    .sort((a, b) => a.position - b.position)
    .map((stop) => ({ ...stop, position: round(clampPosition(stop.position), 0) }));
  if (!stops.length) return 'linear-gradient(135deg, #000000, #FFFFFF)';
  const body = stops.map((stop) => `${stop.hex} ${stop.position}%`).join(', ');

  if (config.type === 'radial') return `radial-gradient(circle at 50% 50%, ${body})`;
  if (config.type === 'conic') return `conic-gradient(from ${round(config.angle, 0)}deg at 50% 50%, ${body})`;
  return `linear-gradient(${round(config.angle, 0)}deg, ${body})`;
}

const clampPosition = (value: number): number => Math.min(100, Math.max(0, value));

/** 由颜色数组等距生成色标 */
export function gradientFromColors(
  colors: string[],
  type: GradientType = 'linear',
  angle = 135,
): GradientConfig {
  const usable = colors.length ? colors : ['#000000', '#FFFFFF'];
  const divisor = Math.max(1, usable.length - 1);
  return {
    type,
    angle,
    stops: usable.map((hex, index) => ({
      id: `stop-${index}-${hex.replace('#', '')}`,
      hex,
      position: round((index / divisor) * 100, 0),
    })),
  };
}

/** 供一键复制的完整 CSS 声明 */
export function gradientToCss(config: GradientConfig, selector = '.gradient'): string {
  return `${selector} {\n  background: ${buildGradientCss(config)};\n}`;
}
