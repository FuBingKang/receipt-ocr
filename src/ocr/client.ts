/**
 * 主线程侧的 OCR 客户端
 * 负责：懒加载 Worker、解码图片、进度回调、错误传递
 * 注意：Worker 只在用户真正点"识别"时才创建，首屏不加载模型
 */
import { decodeImage } from './preprocess';

export interface OcrLine {
  text: string;
  confidence: number;
  box: [number, number][];
}

export type ProgressHandler = (done: number, total: number, stage: string) => void;

export interface OcrClient {
  recognize(file: Blob, onProgress?: ProgressHandler): Promise<OcrLine[]>;
  terminate(): void;
}

export function createOcrClient(): OcrClient {
  let worker: Worker | null = null;

  const ensureWorker = (): Worker => {
    if (!worker) {
      worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    }
    return worker;
  };

  return {
    async recognize(file, onProgress) {
      const w = ensureWorker();
      const bitmap = await decodeImage(file);

      return await new Promise<OcrLine[]>((resolve, reject) => {
        const handler = (e: MessageEvent) => {
          const msg = e.data;
          if (msg?.type === 'progress') {
            onProgress?.(msg.done, msg.total, msg.stage);
          } else if (msg?.type === 'result') {
            cleanup();
            resolve(msg.lines as OcrLine[]);
          } else if (msg?.type === 'error') {
            cleanup();
            reject(new Error(msg.message));
          }
        };
        const cleanup = () => w.removeEventListener('message', handler);

        w.addEventListener('message', handler);
        // 位图是 transferable，直接转移所有权，避免结构化克隆的拷贝开销
        w.postMessage({ type: 'recognize', bitmap }, [bitmap]);
      });
    },

    terminate() {
      worker?.terminate();
      worker = null;
    },
  };
}
