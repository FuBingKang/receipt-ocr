/** 正则执行放在独立线程：一旦发生灾难性回溯，主线程仍可终止 Worker 保持界面可用 */
import { findMatches, replaceText } from './engine';
import type { RunRequest, RunResponse } from './types';

const ctx = self as unknown as {
  onmessage: ((event: MessageEvent<RunRequest>) => void) | null;
  postMessage: (message: RunResponse) => void;
};

ctx.onmessage = (event) => {
  const { pattern, flags, text, replacement, matchOptions, replaceOptions } = event.data;
  const response: RunResponse = {
    match: findMatches(text, pattern, flags, matchOptions),
    replace: replaceText(text, pattern, flags, replacement, replaceOptions),
  };
  ctx.postMessage(response);
};
