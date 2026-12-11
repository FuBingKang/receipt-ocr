/**
 * 可选的本机服务端 OCR 客户端。
 *
 * 只负责三件事：上传图片、校验返回的 OcrLine[] 形状、上报中文阶段进度。
 * 不做语义抽取，也不让下游知道 provider 差异 —— 下游只吃 OcrLine[]。
 * 端点缺省指向 127.0.0.1:8000；默认不会启用，见 client.ts 的 getConfiguredProvider()。
 */
import type { OcrClient, OcrLine, ProgressDetail, ProgressHandler } from './client';

export const DEFAULT_OCR_ENDPOINT = 'http://127.0.0.1:8000';

function normalizeEndpoint(endpoint: string): string {
  const trimmed = endpoint.trim();
  return (trimmed || DEFAULT_OCR_ENDPOINT).replace(/\/+$/, '');
}

/** 当前生效的 OCR 端点：VITE_OCR_ENDPOINT 优先，缺省 127.0.0.1:8000。供 UI 展示隐私提示用。 */
export function configuredEndpoint(): string {
  const raw: unknown = import.meta.env.VITE_OCR_ENDPOINT;
  return normalizeEndpoint(typeof raw === 'string' ? raw : DEFAULT_OCR_ENDPOINT);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** 严格校验服务端响应，避免脏数据穿过 OcrClient 契约污染 v2 抽取管线。 */
function validateLines(payload: unknown): OcrLine[] {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('本机 OCR 服务返回的结果格式不合法：响应不是 JSON 对象');
  }
  const lines = (payload as Record<string, unknown>).lines;
  if (!Array.isArray(lines)) {
    throw new Error('本机 OCR 服务返回的结果格式不合法：缺少 lines 数组');
  }
  return lines.map((raw, index) => {
    const at = `lines[${index}]`;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Error(`本机 OCR 服务返回的结果格式不合法：${at} 不是对象`);
    }
    const item = raw as Record<string, unknown>;
    if (typeof item.text !== 'string') {
      throw new Error(`本机 OCR 服务返回的结果格式不合法：${at}.text 必须是字符串`);
    }
    if (!isFiniteNumber(item.confidence) || item.confidence < 0 || item.confidence > 1) {
      throw new Error(`本机 OCR 服务返回的结果格式不合法：${at}.confidence 必须是 0~1 的数字`);
    }
    if (!Array.isArray(item.box) || item.box.length < 3) {
      throw new Error(`本机 OCR 服务返回的结果格式不合法：${at}.box 至少需要 3 个点`);
    }
    const box = item.box.map((point, pointIndex) => {
      if (
        !Array.isArray(point) ||
        point.length !== 2 ||
        !point.every(isFiniteNumber)
      ) {
        throw new Error(
          `本机 OCR 服务返回的结果格式不合法：${at}.box[${pointIndex}] 必须是 [x, y] 数字对`,
        );
      }
      return [point[0] as number, point[1] as number] as [number, number];
    });
    return { text: item.text, confidence: item.confidence, box };
  });
}

export interface RemoteOcrClientOptions {
  /** 覆盖 VITE_OCR_ENDPOINT，主要用于测试与嵌入式调用 */
  endpoint?: string;
}

/**
 * 创建本机服务端 OCR 客户端。
 * @param options.endpoint 可选，缺省读 VITE_OCR_ENDPOINT，再缺省 127.0.0.1:8000
 */
export function createRemoteOcrClient(options: RemoteOcrClientOptions = {}): OcrClient {
  const endpoint = normalizeEndpoint(options.endpoint ?? configuredEndpoint());
  let activeController: AbortController | null = null;

  return {
    async recognize(file, onProgress) {
      const report: ProgressHandler = (done, total, stage, detail) =>
        onProgress?.(done, total, stage, detail);
      const controller = new AbortController();
      activeController = controller;

      const uploadDetail: ProgressDetail = {
        bytesLoaded: 0,
        bytesTotal: file.size,
        percent: 0,
      };
      report(0, 3, '上传图片', uploadDetail);

      try {
        const form = new FormData();
        form.append('file', file, 'receipt.jpg');

        let response: Response;
        try {
          response = await globalThis.fetch(`${endpoint}/ocr`, {
            method: 'POST',
            body: form,
            signal: controller.signal,
          });
        } catch (err) {
          // terminate() 触发的中断是正常控制流，保留 AbortError 语义交给调用方。
          if (controller.signal.aborted) throw err;
          const reason = err instanceof Error ? err.message : String(err);
          throw new Error(
            `无法连接本机 OCR 服务（${endpoint}）。请先启动 server/ 服务：` +
              'python -m uvicorn app:app --app-dir server --host 127.0.0.1 --port 8000。' +
              `原错误：${reason}`,
          );
        }

        if (!response.ok) {
          let detail = '';
          try {
            detail = (await response.text()).slice(0, 300);
          } catch {
            detail = '';
          }
          throw new Error(
            `本机 OCR 服务返回错误（HTTP ${response.status}）` +
              (detail ? `：${detail}` : '。请检查 server/ 服务日志'),
          );
        }

        report(1, 3, '服务端识别中', { percent: 33 });
        let payload: unknown;
        try {
          payload = await response.json();
        } catch {
          throw new Error('本机 OCR 服务返回的结果不是合法 JSON');
        }
        report(2, 3, '解析结果', { percent: 66 });

        const lines = validateLines(payload);
        report(3, 3, '识别完成', { percent: 100 });
        return lines;
      } finally {
        if (activeController === controller) activeController = null;
      }
    },

    terminate() {
      activeController?.abort();
      activeController = null;
    },
  };
}
