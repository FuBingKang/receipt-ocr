import { getLanguage } from '../languages';
import { TranslateError, type EngineAttempt, type LanguageCode } from '../types';

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  externalSignal?: AbortSignal,
): Promise<Response> {
  if (externalSignal?.aborted) throw new TranslateError('CANCELLED', '已取消翻译');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', onAbort);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (error) {
    if (externalSignal?.aborted) throw new TranslateError('CANCELLED', '已取消翻译');
    if (controller.signal.aborted) throw new TranslateError('NETWORK', '翻译接口响应超时');
    throw error;
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onAbort);
  }
}

function errorDetail(error: unknown): string {
  if (error instanceof TranslateError) return error.message;
  if (error instanceof Error) return error.message;
  return String(error);
}

async function viaGoogle(text: string, sl: string, tl: string, signal?: AbortSignal): Promise<string> {
  const url = new URL('https://translate.googleapis.com/translate_a/single');
  url.searchParams.set('client', 'gtx');
  url.searchParams.set('sl', sl);
  url.searchParams.set('tl', tl);
  url.searchParams.set('dt', 't');
  url.searchParams.set('q', text);
  const response = await fetchWithTimeout(url.toString(), { mode: 'cors' }, 6000, signal);
  if (!response.ok) throw new TranslateError('HTTP', `Google 接口返回 ${response.status}`, { status: response.status });
  const data = (await response.json()) as unknown;
  if (!Array.isArray(data) || !Array.isArray(data[0])) throw new TranslateError('PARSE', 'Google 返回格式异常');
  const translated = (data[0] as unknown[])
    .map((part) => (Array.isArray(part) && typeof part[0] === 'string' ? part[0] : ''))
    .join('')
    .trim();
  if (!translated) throw new TranslateError('PARSE', 'Google 未返回译文');
  return translated;
}

async function viaMyMemory(text: string, sl: string, tl: string, signal?: AbortSignal): Promise<string> {
  const url = new URL('https://api.mymemory.translated.net/get');
  url.searchParams.set('q', text);
  url.searchParams.set('langpair', `${sl}|${tl}`);
  const response = await fetchWithTimeout(url.toString(), { mode: 'cors' }, 6000, signal);
  if (!response.ok) throw new TranslateError('HTTP', `MyMemory 接口返回 ${response.status}`, { status: response.status });
  const data = (await response.json()) as {
    responseStatus?: number;
    responseDetails?: string;
    responseData?: { translatedText?: string };
  };
  const translated = data.responseData?.translatedText?.trim();
  if (data.responseStatus !== 200 || !translated) {
    throw new TranslateError('HTTP', data.responseDetails || 'MyMemory 未返回译文');
  }
  return translated;
}

async function viaLibreTranslate(
  base: string,
  text: string,
  sl: string,
  tl: string,
  signal?: AbortSignal,
): Promise<string> {
  const response = await fetchWithTimeout(
    `${base}/translate`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ q: text, source: sl, target: tl, format: 'text' }),
      mode: 'cors',
    },
    6000,
    signal,
  );
  if (!response.ok) throw new TranslateError('HTTP', `LibreTranslate 返回 ${response.status}`, { status: response.status });
  const data = (await response.json()) as { translatedText?: string };
  if (!data.translatedText?.trim()) throw new TranslateError('PARSE', 'LibreTranslate 未返回译文');
  return data.translatedText.trim();
}

interface RaceTask {
  name: string;
  run: (signal: AbortSignal) => Promise<string>;
}

/** 竞速：任一接口成功立即返回并取消较慢请求，避免被最慢接口的超时拖累 */
async function raceEndpoints(
  tasks: RaceTask[],
  attempts: EngineAttempt[],
  externalSignal?: AbortSignal,
): Promise<string> {
  if (externalSignal?.aborted) throw new TranslateError('CANCELLED', '已取消翻译');
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', onAbort);

  const settled: Array<{ name: string; ok: boolean; error?: unknown }> = [];
  const runners = tasks.map(async (task) => {
    try {
      const text = await task.run(controller.signal);
      settled.push({ name: task.name, ok: true });
      return { name: task.name, text };
    } catch (error) {
      settled.push({ name: task.name, ok: false, error });
      throw error;
    }
  });

  try {
    const winner = await Promise.any(runners);
    controller.abort();
    attempts.push({ engine: `免费 · ${winner.name}`, ok: true });
    for (const item of settled) {
      if (item.ok || item.name === winner.name) continue;
      attempts.push({
        engine: `免费 · ${item.name}`,
        ok: false,
        message: errorDetail(item.error),
      });
    }
    return winner.text;
  } catch {
    if (externalSignal?.aborted) throw new TranslateError('CANCELLED', '已取消翻译');
    for (const item of settled) {
      attempts.push({ engine: `免费 · ${item.name}`, ok: false, message: errorDetail(item.error) });
    }
    throw new TranslateError('NETWORK', '本组公共接口均不可用');
  } finally {
    externalSignal?.removeEventListener('abort', onAbort);
  }
}

/** 免费引擎单段翻译：两组接口竞速，第一组失败再试两个 LibreTranslate 公共实例 */
export async function translateFree(
  text: string,
  source: LanguageCode,
  target: LanguageCode,
  attempts: EngineAttempt[],
  signal?: AbortSignal,
): Promise<string> {
  if (source === 'auto') throw new TranslateError('PARSE', '无法确定源语言，请手动选择');
  const from = getLanguage(source);
  const to = getLanguage(target);
  if (!from || !to || from.code === to.code) throw new TranslateError('SAME_LANGUAGE', '源语言与目标语言不能相同');

  try {
    return await raceEndpoints(
      [
        { name: 'Google', run: (sig) => viaGoogle(text, from.google, to.google, sig) },
        { name: 'MyMemory', run: (sig) => viaMyMemory(text, from.mymemory, to.mymemory, sig) },
      ],
      attempts,
      signal,
    );
  } catch (error) {
    if (error instanceof TranslateError && error.code === 'CANCELLED') throw error;
  }

  try {
    return await raceEndpoints(
      [
        { name: 'LibreTranslate', run: (sig) => viaLibreTranslate('https://libretranslate.com', text, from.libre, to.libre, sig) },
        { name: 'LibreTranslate (镜像)', run: (sig) => viaLibreTranslate('https://lt.vern.cc', text, from.libre, to.libre, sig) },
      ],
      attempts,
      signal,
    );
  } catch (error) {
    if (error instanceof TranslateError && error.code === 'CANCELLED') throw error;
  }

  throw new TranslateError(
    'ALL_FAILED',
    '公共翻译接口暂时都不可用（可能是网络或配额限制）。可切换「引擎设置」配置自己的大模型密钥。',
  );
}
