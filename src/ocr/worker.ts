/// <reference lib="webworker" />
/**
 * OCR Worker
 *
 * 全部识别都在这里跑，主线程只负责 UI。
 * 模型首次加载约 21MB，ORT WASM 另需约 29MB，之后走 HTTP 缓存 / Cache API。
 */
import { OcrEngine } from '@ocr-web/core';
import { MAIN_SCAN_PARAMS, prepare, type PrepareOptions } from './preprocess';
import {
  augmentRecall,
  resolveRecallOptions,
  type RecallProfile,
  type RecallRegion,
  type RecallScanFn,
} from './recall';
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

/**
 * 从 prepare() 产出的 chunk 里裁出若干行，供「局部区域重扫」使用。
 * 只在矫正后的干净像素块上裁剪，绝不放大整图（历史实测反证）。
 * 返回的行 y 坐标仍是 chunk 局部坐标，由 recall.ts 统一 +offsetY。
 */
function cropChunkRows(src: ImageData, top: number, bottom: number): ImageData {
  const y0 = Math.max(0, Math.min(src.height, Math.floor(top)));
  const y1 = Math.max(y0, Math.min(src.height, Math.ceil(bottom)));
  const h = y1 - y0;
  if (h <= 0) return src;
  const start = y0 * src.width * 4;
  const end = y1 * src.width * 4;
  return new ImageData(
    new Uint8ClampedArray(src.data.subarray(start, end)),
    src.width,
    h,
  );
}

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

      // 主扫档位保持不动（0.2 / 1.8 / 1280，历史实测已回退过放大/降阈值方案）
      const result = await engine.recognize(chunks[i].data, {
        detThreshold: MAIN_SCAN_PARAMS.detThreshold,
        unclipRatio: MAIN_SCAN_PARAMS.unclipRatio,
        maxSideLen: MAIN_SCAN_PARAMS.maxSideLen,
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

    // ★ P0-3 召回补强：严格位于 prepare() 之后、buildLayout() 之前。
    // 默认关闭 / 门控触发；任何异常由 augmentRecall 内部兜底返回主扫结果。
    const recallOptions = resolveRecallOptions(
      (msg.options as { recall?: unknown } | undefined)?.recall,
    );
    const recallChunks = chunks.map((ch) => ({
      offsetY: ch.offsetY,
      height: ch.data.height,
    }));
    const scan: RecallScanFn = async (
      chunkIndex: number,
      profile: RecallProfile,
      region: RecallRegion | null,
    ): Promise<WorkerLine[]> => {
      const chunk = chunks[chunkIndex];
      if (!chunk) return [];
      const localTop = region ? Math.max(0, region.top - chunk.offsetY) : 0;
      const localBottom = region
        ? Math.min(chunk.data.height, region.bottom - chunk.offsetY)
        : chunk.data.height;
      const source = region
        ? cropChunkRows(chunk.data, localTop, localBottom)
        : chunk.data;
      const res = await engine.recognize(source, {
        detThreshold: profile.detThreshold,
        unclipRatio: profile.unclipRatio,
        maxSideLen: profile.maxSideLen,
      });
      return res.lines.map((line) => ({
        text: line.text,
        confidence: line.confidence,
        box: line.box.map((p) => [p[0], p[1] + localTop] as [number, number]),
      }));
    };
    const augmented = await augmentRecall(lines, recallChunks, scan, recallOptions);

    post({ type: 'progress', done: total, total, stage: 'done' });
    // 契约不变：输出仍是 OcrLine[]（text / confidence / box，矫正后坐标系）
    post({ type: 'result', lines: augmented.lines });
  } catch (err) {
    post({ type: 'error', message: (err as Error)?.message ?? String(err) });
  }
};
