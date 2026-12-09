/** Worker 调用封装：超时终止 + 无 Worker 环境（如测试）自动退化为同步执行 */
import { findMatches, replaceText } from './engine';
import type { RegexError, RunRequest, RunResponse } from './types';

export interface RunResult {
  response?: RunResponse;
  error?: RegexError;
  timeout?: boolean;
}

export function runSync(request: RunRequest): RunResponse {
  return {
    match: findMatches(
      request.text,
      request.pattern,
      request.flags,
      request.matchOptions,
    ),
    replace: replaceText(
      request.text,
      request.pattern,
      request.flags,
      request.replacement,
      request.replaceOptions,
    ),
  };
}

const TIMEOUT_ERROR: RegexError = {
  message: '执行超时，已停止本次匹配',
  raw: 'Worker timeout',
  hint: '表达式可能存在灾难性回溯。请减少嵌套量词、缩短测试文本，或改用更具体的模式。',
};

export function runRegex(request: RunRequest, timeoutMs = 1500): Promise<RunResult> {
  if (typeof Worker === 'undefined') {
    return Promise.resolve({ response: runSync(request) });
  }

  return new Promise((resolve) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL('./regex.worker.ts', import.meta.url), { type: 'module' });
    } catch {
      resolve({ response: runSync(request) });
      return;
    }

    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (value: RunResult): void => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      worker.terminate();
      resolve(value);
    };

    timer = setTimeout(() => finish({ timeout: true, error: TIMEOUT_ERROR }), timeoutMs);
    worker.onmessage = (event: MessageEvent<RunResponse>) => finish({ response: event.data });
    worker.onerror = () => finish({ response: runSync(request) });
    worker.postMessage(request);
  });
}
