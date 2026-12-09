/**
 * 模型路径配置
 *
 * 文件名固定为 det.onnx / rec.onnx / dict.txt：
 * 本地托管时由 pnpm setup:models 落到 public/models/ppocrv5/，
 * 外部托管时把同名三个文件传到自己的 CDN / 对象存储，构建时设 VITE_MODEL_BASE_URL 即可。
 */
export const MODEL_FILES = {
  detection: 'det.onnx',
  recognition: 'rec.onnx',
  dictionary: 'dict.txt',
} as const;

export const DEFAULT_MODEL_BASE = '/models/ppocrv5';

/** 去掉 base 尾部斜杠再拼文件名，避免 // 导致 CDN 路径异常 */
export function modelUrl(base: string, file: string): string {
  return `${base.replace(/\/+$/, '')}/${file}`;
}
