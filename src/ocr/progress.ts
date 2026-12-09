/**
 * 模型下载进度聚合
 *
 * @ocr-web/core 的 onProgress 是「按文件」回调：detection / recognition 两个模型
 * 并行下载，每次给的是该文件已累计的 loaded 与 HTTP content-length，字典不走回调。
 * 这里把两个文件合并成一条总进度，并在下载完成后切到 engine-init 阶段——
 * ORT 那 29MB WASM 的加载与 session 初始化没有进度回调，UI 必须明确告知在等什么，
 * 否则进度条会长时间卡在末尾，看起来像假死。
 *
 * 结构化的形状与包内 LoadProgress 保持一致，但不直接依赖包类型，方便单测。
 */
export interface LoadProgressLike {
  loaded: number;
  total: number;
  file: string;
}

/** 与 scripts/fetch-models.mjs 的字节数校验一致，用作 content-length 缺失时的兜底 */
export const MODEL_SIZES = {
  detection: 4_819_576,
  recognition: 16_557_276,
  dictionary: 74_012,
} as const;

export const TOTAL_MODEL_BYTES =
  MODEL_SIZES.detection + MODEL_SIZES.recognition + MODEL_SIZES.dictionary;

export type LoadStage = 'loading-model' | 'engine-init';

export interface ModelProgress {
  loaded: number;
  total: number;
  /** 0-100 整数；下载阶段最多到 99，把 100 留给「引擎就绪」 */
  percent: number;
  stage: LoadStage;
  file: string;
}

export interface TrackerOptions {
  /** 两次上报的最小间隔（ms），默认 80；百分比每前进 1 点或阶段切换也会触发 */
  minInterval?: number;
  now?: () => number;
}

export class ModelProgressTracker {
  private readonly loaded: Record<'detection' | 'recognition', number> = {
    detection: 0,
    recognition: 0,
  };
  private readonly totals: Record<'detection' | 'recognition', number> = {
    detection: MODEL_SIZES.detection,
    recognition: MODEL_SIZES.recognition,
  };
  private readonly minInterval: number;
  private readonly now: () => number;
  private last: ModelProgress | null = null;
  private lastAt = Number.NEGATIVE_INFINITY;

  constructor(opts: TrackerOptions = {}) {
    this.minInterval = opts.minInterval ?? 80;
    this.now = opts.now ?? (() => Date.now());
  }

  /** 返回需要发往主线程的快照；被节流或文件不参与统计时返回 null */
  update(p: LoadProgressLike): ModelProgress | null {
    if (p.file !== 'detection' && p.file !== 'recognition') return null;
    // content-length 存在时以服务端为准（模型换了版本也能自适应），否则用内置尺寸兜底
    if (p.total > 0) this.totals[p.file] = p.total;
    // 回调给的是该文件累计值，不是增量；取 max 抵御乱序，clamp 防止越界
    this.loaded[p.file] = Math.max(this.loaded[p.file], Math.min(p.loaded, this.totals[p.file]));
    return this.emit(this.snapshot(p.file));
  }

  private snapshot(file: string): ModelProgress {
    const loaded = this.loaded.detection + this.loaded.recognition;
    const total = this.totals.detection + this.totals.recognition + MODEL_SIZES.dictionary;
    const downloaded =
      this.loaded.detection >= this.totals.detection &&
      this.loaded.recognition >= this.totals.recognition;
    return {
      loaded,
      total,
      percent: Math.min(99, Math.floor((loaded / total) * 100)),
      stage: downloaded ? 'engine-init' : 'loading-model',
      file,
    };
  }

  private emit(snap: ModelProgress): ModelProgress | null {
    const now = this.now();
    const prev = this.last;
    const stageChanged = prev !== null && prev.stage !== snap.stage;
    const advanced = prev === null || snap.percent - prev.percent >= 1 || stageChanged;
    if (!advanced) return null;
    // 阶段切换必须立刻上报，其余按最小间隔节流，避免每个 chunk 都 postMessage
    if (!stageChanged && now - this.lastAt < this.minInterval) return null;
    this.last = snap;
    this.lastAt = now;
    return snap;
  }
}
