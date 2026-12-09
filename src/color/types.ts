/** 颜色工具数据类型：通道取值范围在字段注释中标明，所有函数保持单位一致 */

export interface RGB {
  /** 0–255 */
  r: number;
  /** 0–255 */
  g: number;
  /** 0–255 */
  b: number;
}

export interface RGBA extends RGB {
  /** 0–1 */
  a: number;
}

export interface HSL {
  /** 0–360（度） */
  h: number;
  /** 0–100（百分比） */
  s: number;
  /** 0–100（百分比） */
  l: number;
}

export interface HSV {
  /** 0–360（度） */
  h: number;
  /** 0–100（百分比） */
  s: number;
  /** 0–100（百分比） */
  v: number;
}

export interface CMYK {
  /** 0–100（百分比） */
  c: number;
  /** 0–100（百分比） */
  m: number;
  /** 0–100（百分比） */
  y: number;
  /** 0–100（百分比） */
  k: number;
}

/** 一个颜色的所有表示，hex 恒为 #RRGGBB 大写，alpha 单独保存在 rgba.a */
export interface ColorValue {
  hex: string;
  rgba: RGBA;
  hsl: HSL;
  hsv: HSV;
  cmyk: CMYK;
}

export type HarmonyKind =
  | 'complementary'
  | 'analogous'
  | 'split'
  | 'triadic'
  | 'tetradic'
  | 'square'
  | 'monochromatic';

export interface HarmonyMeta {
  kind: HarmonyKind;
  label: string;
  hint: string;
}

export interface ScaleStop {
  /** 50 / 100 / … / 950 */
  key: string;
  color: ColorValue;
}

export interface WcagLevels {
  aa: boolean;
  aaLarge: boolean;
  aaa: boolean;
  aaaLarge: boolean;
}

export interface ContrastResult {
  ratio: number;
  levels: WcagLevels;
  foreground: ColorValue;
  background: ColorValue;
}

export type GradientType = 'linear' | 'radial' | 'conic';

export interface GradientStop {
  id: string;
  /** #RRGGBB */
  hex: string;
  /** 0–100 */
  position: number;
}

export interface GradientConfig {
  type: GradientType;
  /** 0–360（度） */
  angle: number;
  /** 至少两个色标，渲染时按 position 排序 */
  stops: GradientStop[];
}

export interface GradientPreset {
  id: string;
  label: string;
  colors: string[];
}
