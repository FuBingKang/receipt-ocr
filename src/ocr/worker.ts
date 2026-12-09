/// <reference lib="webworker" />
/**
 * OCR Worker
 *
 * 全部识别都在这里跑，主线程只负责 UI。
 * 模型首次加载约 21MB，ORT WASM 另需约 29MB，之后走 HTTP 缓存 / Cache API。
 */
import { OcrEngine } from '@ocr-web/core';
import { prepare, type PrepareOptions } from './preprocess';
import { DEFAULT_MODEL_BASE, MODEL_EXPECTED_BYTES, MODEL_FILES, modelUrl } from './models';
import {
  ModelProgressTracker,
  TOTAL_MODEL_BYTES,
  type LoadProgressLike,
  type ModelProgress,
} from './progress';

export interface WorkerLine {
  text: string;
  confidence: number;
  /** 四点多边形，坐标已拼回整图 */
  box: [number, number][];
}

/** 构建时由 vite.config.ts 的 define 注入；本地开发缺省 /models/ppocrv5 */
const MODEL_BASE = (__MODEL_BASE_URL__ || DEFAULT_MODEL_BASE).replace(/\/+$/, '');

/** 模型没就位时给一句能照着做的提示，而不是让 ORT 抛一个不知所云的 404 */
async function assertModels(): Promise<void> {
  for (const file of [MODEL_FILES.detection, MODEL_FILES.recognition]) {
    const url = modelUrl(MODEL_BASE, file);
    let res: Response;
    try {
      res = await fetch(url, { method: 'HEAD' });
    } catch (err) {
      throw new Error(
        `无法访问模型文件 ${url}：${(err as Error).message}。请先运行 pnpm setup:models，或用 VITE_MODEL_BASE_URL 指向可访问的模型目录`,
      );
    }
    if (!res.ok) {
      throw new Error(
        `模型文件 ${url} 返回 HTTP ${res.status}。请先运行 pnpm setup:models，或用 VITE_MODEL_BASE_URL 指向可访问的模型目录`,
      );
    }

    // 截断的 .onnx 状态码仍是 200，但 ORT 会报 protobuf parsing failed，提前给出可执行的提示
    const length = Number(res.headers.get('content-length'));
    const expected = MODEL_EXPECTED_BYTES[file];
    if (Number.isFinite(length) && length > 0 && length !== expected) {
      throw new Error(
        `模型文件 ${url} 大小异常：期望 ${expected} B，实际 ${length} B。文件可能被截断，请重新运行 pnpm setup:models，或检查外部 CDN 上的同名文件`,
      );
    }
  }
}

let enginePromise: Promise<OcrEngine> | null = null;

function getEngine(onDownload?: (p: LoadProgressLike) => void): Promise<OcrEngine> {
  if (!enginePromise) {
    // 多线程依赖 SharedArrayBuffer，必须 crossOriginIsolated
    const threads = self.crossOriginIsolated
      ? Math.min(4, navigator.hardwareConcurrency || 2)
      : 1;

    enginePromise = OcrEngine.create({
      models: {
        detection: modelUrl(MODEL_BASE, MODEL_FILES.detection),
        recognition: modelUrl(MODEL_BASE, MODEL_FILES.recognition),
      },
      dictionary: modelUrl(MODEL_BASE, MODEL_FILES.dictionary),
      runtime: 'wasm',
      wasmPaths: '/ort/',
      numThreads: threads,
      // 每个模型文件的累计下载字节数；字典不走回调，由 progress.ts 兜底
      onProgress: onDownload,
    }).catch((err) => {
      enginePromise = null; // 失败允许重试
      throw err;
    });
  }
  return enginePromise;
}

const post = (msg: unknown) => (self as unknown as Worker).postMessage(msg);

/** 下载进度单独放在 detail 里，识别阶段的 done/total 仍表示分块数 */
function postModelProgress(snap: ModelProgress): void {
  post({
    type: 'progress',
    done: 0,
    total: 0,
    stage: snap.stage,
    detail: {
      bytesLoaded: snap.loaded,
      bytesTotal: snap.total,
      percent: snap.percent,
      file: snap.file,
    },
  });
}

self.onmessage = async (e: MessageEvent) => {
  const msg = e.data;
  if (msg?.type !== 'recognize') return;

  try {
    const tracker = new ModelProgressTracker();
    if (enginePromise) {
      // 引擎已缓存，本次没有下载过程，别让进度条停在 0%
      postModelProgress({
        loaded: TOTAL_MODEL_BYTES,
        total: TOTAL_MODEL_BYTES,
        percent: 100,
        stage: 'engine-init',
        file: '',
      });
    } else {
      postModelProgress({
        loaded: 0,
        total: TOTAL_MODEL_BYTES,
        percent: 0,
        stage: 'loading-model',
        file: '',
      });
    }

    await assertModels();
    const engine = await getEngine((p) => {
      const snap = tracker.update(p);
      if (snap) postModelProgress(snap);
    });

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
