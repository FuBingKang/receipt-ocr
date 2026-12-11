import { cacheKey, getCached, setCached } from '../cache';
import { protectGlossary } from '../glossary';
import { detectLanguage } from '../languages';
import { PROVIDERS } from '../settings';
import { chunkText, guardStructuredLines } from '../text';
import { TranslateError, type EngineAttempt, type LanguageCode, type TranslateRequest, type TranslateResult } from '../types';
import { translateFree } from './free';
import { buildSystemPrompt, resolveLlmConfig, translateLlm } from './llm';

const MAX_FREE_CHARS = 6000;
const MAX_LLM_CHARS = 20000;

function sameContentWarning(
  source: string,
  translated: string,
  sourceLang: LanguageCode,
  target: LanguageCode,
  isLlm: boolean,
): string | undefined {
  if (!isLlm || sourceLang === 'auto' || sourceLang === target) return undefined;
  const normalize = (value: string) => value.replace(/\s+/g, '').toLowerCase();
  return normalize(source) === normalize(translated)
    ? '模型似乎原样返回了原文，未执行翻译。可以换个模型或调整风格后重试。'
    : undefined;
}

/** 对外唯一入口：校验 → 检测 → 缓存 → 结构/术语保护 → 分段 → 引擎 → 组装结果 */
export async function translateText(request: TranslateRequest): Promise<TranslateResult> {
  const startedAt = Date.now();
  const text = request.text.trim();
  if (!text) throw new TranslateError('EMPTY', '请输入要翻译的文本');

  const llm = resolveLlmConfig(request);
  const maxChars = llm ? MAX_LLM_CHARS : MAX_FREE_CHARS;
  if (text.length > maxChars) {
    throw new TranslateError('LIMIT', `文本超过 ${maxChars.toLocaleString()} 字符，请分批翻译后再合并`);
  }

  let source: LanguageCode = request.source;
  let detectedSource: LanguageCode | null = null;
  if (source === 'auto') {
    if (llm) {
      // 大模型可以直接在提示词里自行识别源语言
      source = 'auto';
    } else {
      const detection = detectLanguage(text);
      if (!detection) throw new TranslateError('PARSE', '无法自动识别源语言，请手动选择');
      source = detection.code;
      detectedSource = detection.code;
    }
  }
  if (source !== 'auto' && source === request.target) {
    throw new TranslateError('SAME_LANGUAGE', '源语言与目标语言不能相同，请先调整语言');
  }

  const key = cacheKey(request, source);
  const cached = getCached(key);
  if (cached) return cached;

  const guarded = guardStructuredLines(text);
  const protectedText = protectGlossary(guarded.text, request.glossary);
  const chunks = chunkText(protectedText.text, llm ? 6000 : 450);
  const attempts: EngineAttempt[] = [];
  const outputs: string[] = [];

  const preset = PROVIDERS.find((item) => item.id === request.provider);
  const engineLabel = llm ? preset?.label ?? '大模型引擎' : '免费公共引擎';

  const systemPrompt = llm
    ? buildSystemPrompt(source, request.target, request.style, protectedText.instructions)
    : '';

  for (const chunk of chunks) {
    if (request.signal?.aborted) throw new TranslateError('CANCELLED', '已取消翻译');

    if (llm) {
      const translated = await translateLlm(
        chunk.body,
        systemPrompt,
        llm,
        request.signal,
        request.onChunk
          ? (delta, accumulated) => {
              const preview = [...outputs, accumulated, chunk.suffix].join('');
              request.onChunk?.(delta, guarded.restore(protectedText.restore(preview)));
            }
          : undefined,
      );
      outputs.push(translated + chunk.suffix);
      attempts.push({ engine: `${engineLabel} · ${llm.model}`, ok: true });
    } else {
      const translated = await translateFree(chunk.body, source, request.target, attempts, request.signal);
      outputs.push(translated + chunk.suffix);
    }
  }

  if (!outputs.length) throw new TranslateError('EMPTY', '没有可翻译的内容');

  const finalText = guarded.restore(protectedText.restore(outputs.join('')));
  const result: TranslateResult = {
    text: finalText,
    engine: llm ? llm.provider : 'free',
    engineLabel,
    detectedSource,
    elapsedMs: Date.now() - startedAt,
    attempts,
    glossaryHits: protectedText.hits,
    structuredHits: guarded.hits,
    chunks: chunks.length,
    warning: sameContentWarning(text, finalText, source, request.target, Boolean(llm)),
  };
  setCached(key, result);
  return result;
}
