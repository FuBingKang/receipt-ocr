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

/** 与 scripts/fetch-models.mjs 中的 size 保持一致，用来发现下载中断造成的截断文件 */
export const MODEL_EXPECTED_BYTES = {
  [MODEL_FILES.detection]: 4_819_576,
  [MODEL_FILES.recognition]: 16_557_276,
  [MODEL_FILES.dictionary]: 74_012,
} as const;

export const DEFAULT_MODEL_BASE = '/models/ppocrv5';

/** 去掉 base 尾部斜杠再拼文件名，避免 // 导致 CDN 路径异常 */
export function modelUrl(base: string, file: string): string {
  return `${base.replace(/\/+$/, '')}/${file}`;
}
