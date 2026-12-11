/**
 * 主线程侧的 OCR 客户端
 * 负责：懒加载 Worker、解码图片、进度回调、错误传递
 * 注意：Worker 只在用户真正点"识别"时才创建，首屏不加载模型
 */
import { decodeImage } from './preprocess';
import { createRemoteOcrClient } from './remoteClient';

export interface OcrLine {
  text: string;
  confidence: number;
  box: [number, number][];
}

/** 模型下载阶段的附加信息；识别阶段只有 done/total/stage 有意义 */
export interface ProgressDetail {
  bytesLoaded?: number;
  bytesTotal?: number;
  percent?: number;
  file?: string;
  /** 组合层标记：本次识别已从服务端回退到本地，UI 据此提示并标注 engine='local' */
  fallback?: boolean;
}

export type ProgressHandler = (
  done: number,
  total: number,
  stage: string,
  detail?: ProgressDetail,
) => void;

export interface OcrClient {
  recognize(file: Blob, onProgress?: ProgressHandler): Promise<OcrLine[]>;
  terminate(): void;
}

/** local = 浏览器 Worker（默认）；remote = 本机 127.0.0.1 服务端 medium */
export type OcrProvider = 'local' | 'remote';

/** 读取 VITE_OCR_PROVIDER；缺省或非法值一律回落到 local，保证不开服务也能用。 */
export function getConfiguredProvider(): OcrProvider {
  const raw: unknown = import.meta.env.VITE_OCR_PROVIDER;
  return raw === 'remote' ? 'remote' : 'local';
}

/** 本地 Worker 版（原有实现，行为保持不变）。 */
export function createLocalOcrClient(): OcrClient {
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
            onProgress?.(msg.done ?? 0, msg.total ?? 0, msg.stage ?? '', msg.detail);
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

/**
 * 测试可注入的客户端工厂。生产调用不传参，行为完全不变。
 */
export interface OcrClientFactoryDeps {
  createLocal?: () => OcrClient;
  createRemote?: () => OcrClient;
}

function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError';
}

/**
 * remote provider 的组合层：服务端识别失败时，用同一张图重跑本地 Worker。
 *
 * 关键约束：
 *   1. remoteClient 本身只抛中文错误，不在内部吞错做回退（保持 Provider 契约纯粹）。
 *   2. 用户主动 terminate() / 切换 provider 导致的 AbortError 不回退，否则会"复活"已取消的请求。
 *   3. 回退必须通过 onProgress 显式上报（stage 含「回退」「本地」，detail.fallback=true），
 *      UI 据此显示提示，并把最终 quality.engine 标回 'local'，绝不静默冒充 medium。
 */
function createRemoteWithFallback(deps: OcrClientFactoryDeps): OcrClient {
  const remote = (deps.createRemote ?? createRemoteOcrClient)();
  let local: OcrClient | null = null;
  const ensureLocal = (): OcrClient => {
    if (!local) local = (deps.createLocal ?? createLocalOcrClient)();
    return local;
  };

  return {
    async recognize(file, onProgress) {
      try {
        return await remote.recognize(file, onProgress);
      } catch (err) {
        if (isAbortError(err)) throw err;
        onProgress?.(0, 3, '回退到本地识别', { fallback: true, percent: 0 });
        return await ensureLocal().recognize(file, onProgress);
      }
    },
    terminate() {
      remote.terminate();
      local?.terminate();
      local = null;
    },
  };
}

/**
 * OCR 客户端工厂：UI 可用返回值切换 provider，下游只认 OcrLine[]，不感知差异。
 * @param provider 显式选择；缺省读 VITE_OCR_PROVIDER，再缺省 'local'
 * @param deps 仅测试注入用；生产不需要
 */
export function createOcrClient(
  provider: OcrProvider = getConfiguredProvider(),
  deps: OcrClientFactoryDeps = {},
): OcrClient {
  return provider === 'remote'
    ? createRemoteWithFallback(deps)
    : (deps.createLocal ?? createLocalOcrClient)();
}

/**
 * engine 标注的唯一落点：前端基于「用户选的 provider + 本次是否回退」做确定性标注。
 * extractReceiptV2() 恒产出 local，这里不碰 pipeline；回退后必须回到 local。
 */
export function resolveEngine(
  provider: OcrProvider,
  fallbackUsed = false,
): 'local' | 'server-medium' {
  return provider === 'remote' && !fallbackUsed ? 'server-medium' : 'local';
}
