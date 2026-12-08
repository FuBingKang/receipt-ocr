/// <reference lib="webworker" />
/**
 * OCR Worker
 *
 * 全部识别都在这里跑，主线程只负责 UI。
 * 模型首次加载约 13-20MB，之后走 HTTP 缓存 / Cache API。
 */
import { OcrEngine } from '@ocr-web/core';
import { prepare, type PrepareOptions } from './preprocess';

export interface WorkerLine {
  text: string;
  confidence: number;
  /** 四点多边形，坐标已拼回整图 */
  box: [number, number][];
}

const MODEL_DIR = '/models/ppocrv5';

let enginePromise: Promise<OcrEngine> | null = null;

function getEngine(): Promise<OcrEngine> {
  if (!enginePromise) {
    // 多线程依赖 SharedArrayBuffer，必须 crossOriginIsolated
    const threads = self.crossOriginIsolated
      ? Math.min(4, navigator.hardwareConcurrency || 2)
      : 1;

    enginePromise = OcrEngine.create({
      models: {
        detection: `${MODEL_DIR}/det.onnx`,
        recognition: `${MODEL_DIR}/rec.onnx`,
      },
      dictionary: `${MODEL_DIR}/dict.txt`,
      runtime: 'wasm',
      wasmPaths: '/ort/',
      numThreads: threads,
    }).catch((err) => {
      enginePromise = null; // 失败允许重试
      throw err;
    });
  }
  return enginePromise;
}

const post = (msg: unknown) => (self as unknown as Worker).postMessage(msg);

self.onmessage = async (e: MessageEvent) => {
  const msg = e.data;
  if (msg?.type !== 'recognize') return;

  try {
    post({ type: 'progress', done: 0, total: 0, stage: 'loading-model' });
    const engine = await getEngine();

    const chunks = prepare(msg.bitmap as ImageBitmap, (msg.options ?? {}) as PrepareOptions);
    const total = chunks.length;
    const lines: WorkerLine[] = [];

    for (let i = 0; i < total; i++) {
      post({ type: 'progress', done: i, total, stage: 'recognizing' });

      const result = await engine.recognize(chunks[i].data, {
        // 小票字小：阈值放低、框扩张放大，否则整行漏检
        detThreshold: 0.2,
        unclipRatio: 1.8,
        maxSideLen: 1280,
      });

      for (const line of result.lines) {
        if (!line.text.trim()) continue;
        lines.push({
          text: line.text,
          confidence: line.confidence,
          box: line.box.map((p) => [p[0], p[1] + chunks[i].offsetY] as [number, number]),
        });
      }
    }

    post({ type: 'progress', done: total, total, stage: 'done' });
    post({ type: 'result', lines });
  } catch (err) {
    post({ type: 'error', message: (err as Error)?.message ?? String(err) });
  }
};
