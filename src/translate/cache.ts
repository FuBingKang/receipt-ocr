import type { TranslateRequest, TranslateResult } from './types';

/** 翻译结果缓存：命中时零网络请求，内存 LRU + localStorage 持久化 */

export interface CacheEntry {
  result: TranslateResult;
  at: number;
}

const STORAGE_KEY = 'utiny:translate-cache:v1';
const LIMIT = 120;
const memory = new Map<string, CacheEntry>();

/** 非加密指纹：只用于区分不同密钥，避免把明文密钥写进缓存键 */
function fingerprint(value: string): string {
  let hash = 5381;
  for (let index = 0; index < value.length; index += 1) {
    hash = ((hash << 5) + hash + value.charCodeAt(index)) | 0;
  }
  return (hash >>> 0).toString(36);
}

export function cacheKey(request: TranslateRequest, resolvedSource: string): string {
  return JSON.stringify([
    request.text,
    resolvedSource,
    request.target,
    request.provider,
    request.style,
    request.glossary,
    request.provider === 'auto'
      ? ''
      : [fingerprint(request.apiKey.trim()), request.baseUrl.trim(), request.model.trim()],
  ]);
}

export function getCached(key: string): TranslateResult | null {
  const hit = memory.get(key);
  if (hit) return { ...hit.result, cached: true, warning: undefined };

  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as Record<string, CacheEntry>;
    const entry = data[key];
    if (!entry?.result?.text) return null;
    memory.set(key, entry);
    return { ...entry.result, cached: true, warning: undefined };
  } catch {
    return null;
  }
}

export function setCached(key: string, result: TranslateResult): void {
  memory.set(key, { result, at: Date.now() });

  while (memory.size > LIMIT) {
    let oldestKey: string | null = null;
    let oldestAt = Infinity;
    for (const [mapKey, entry] of memory) {
      if (entry.at < oldestAt) {
        oldestAt = entry.at;
        oldestKey = mapKey;
      }
    }
    if (!oldestKey) break;
    memory.delete(oldestKey);
  }

  try {
    if (typeof localStorage === 'undefined') return;
    const data: Record<string, CacheEntry> = {};
    for (const [mapKey, entry] of memory) data[mapKey] = entry;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // 容量满时只保留内存缓存
  }
}

export function clearCache(): void {
  memory.clear();
  try {
    localStorage?.removeItem(STORAGE_KEY);
  } catch {
    // 忽略
  }
}

export function cacheCount(): number {
  return memory.size;
}
