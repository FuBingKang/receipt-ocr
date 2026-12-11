import { getLanguage } from '../languages';
import { PROVIDERS, STYLES } from '../settings';
import { cleanTranslation } from '../text';
import { TranslateError, type LanguageCode, type StyleId, type TranslateRequest } from '../types';

export interface LlmConfig {
  provider: Exclude<TranslateRequest['provider'], 'auto'>;
  apiKey: string;
  baseUrl: string;
  model: string;
  style: StyleId;
}

export function resolveLlmConfig(request: TranslateRequest): LlmConfig | null {
  if (request.provider === 'auto' || !request.provider) return null;
  const preset = PROVIDERS.find((item) => item.id === request.provider);
  if (!preset) return null;
  return {
    provider: request.provider,
    apiKey: request.apiKey.trim(),
    baseUrl: (request.baseUrl.trim() || preset.baseUrl).replace(/\/+$/, ''),
    model: request.model.trim() || preset.defaultModel,
    style: request.style,
  };
}

export function buildSystemPrompt(
  source: LanguageCode,
  target: LanguageCode,
  style: StyleId,
  glossaryInstructions: string,
): string {
  const sourceName = getLanguage(source)?.llm ?? 'the source language';
  const targetName = getLanguage(target)?.llm ?? 'the target language';
  const stylePreset = STYLES.find((item) => item.id === style) ?? STYLES[0];

  return [
    `You are a professional translator translating from ${sourceName} into ${targetName}.`,
    `Use a ${stylePreset.instruction} register.`,
    'Rules:',
    '- Output ONLY the translated text. No explanations, no notes, no quotes around the whole result.',
    '- Preserve paragraph breaks, line breaks, bullet points, Markdown syntax, code blocks, URLs, emails and numbers exactly.',
    '- Keep proper nouns, brand names, function names, variable names and code identifiers unchanged unless a glossary rule applies.',
    '- Do not translate or modify any UTG<number>END or UTS<number>END placeholder tokens; they carry user-defined terminology or structural markers such as subtitle timings.',
    '- Do not add or omit content. Match the structure of the source.',
    glossaryInstructions,
  ]
    .filter(Boolean)
    .join('\n');
}

function stripThinking(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
}

/** OpenAI 兼容 /chat/completions，流式读取 SSE 并逐块回调 */
export async function translateLlm(
  text: string,
  system: string,
  config: LlmConfig,
  signal?: AbortSignal,
  onChunk?: (delta: string, accumulated: string) => void,
): Promise<string> {
  if (!config.apiKey) throw new TranslateError('NO_KEY', '还没有填写 API Key，请在「引擎设置」中填写。');
  if (!config.baseUrl) throw new TranslateError('NO_KEY', '请填写接口 Base URL。');
  if (!config.model) throw new TranslateError('NO_KEY', '请填写模型名称。');

  const url = `${config.baseUrl}/chat/completions`;
  const body = {
    model: config.model,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: text },
    ],
    temperature: config.model.includes('reasoner') ? undefined : 0.2,
    stream: true,
  };

  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify(body),
      mode: 'cors',
      signal,
    });
  } catch (error) {
    if (signal?.aborted) throw new TranslateError('CANCELLED', '已取消翻译');
    throw new TranslateError('NETWORK', `无法连接 ${config.provider}：网络不可达或被浏览器拦截`, {
      detail: error instanceof Error ? error.message : String(error),
    });
  }

  if (!response.ok) {
    const raw = await response.text().catch(() => '');
    let detail = raw.slice(0, 300);
    try {
      const parsed = JSON.parse(raw) as { error?: { message?: string } };
      detail = parsed.error?.message ?? detail;
    } catch {
      // 非 JSON 错误体按原文展示
    }
    const code = response.status === 401 || response.status === 403 ? 'NO_KEY' : response.status === 429 ? 'LIMIT' : 'HTTP';
    throw new TranslateError(code, `${config.provider} 接口错误（${response.status}）：${detail}`, { status: response.status });
  }

  if (!response.body) {
    const data = (await response.json().catch(() => null)) as {
      choices?: Array<{ message?: { content?: string } }>;
    } | null;
    const content = data?.choices?.[0]?.message?.content;
    if (!content) throw new TranslateError('PARSE', '接口未返回译文');
    return cleanTranslation(stripThinking(content));
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let accumulated = '';

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const payload = trimmed.slice(5).trim();
        if (payload === '[DONE]') continue;
        try {
          const chunk = JSON.parse(payload) as {
            choices?: Array<{ delta?: { content?: string } }>;
            error?: { message?: string };
          };
          if (chunk.error?.message) throw new TranslateError('HTTP', chunk.error.message);
          const delta = chunk.choices?.[0]?.delta?.content;
          if (typeof delta === 'string' && delta) {
            accumulated += delta;
            onChunk?.(delta, stripThinking(accumulated));
          }
        } catch (error) {
          if (error instanceof TranslateError) throw error;
          // 忽略半包 SSE 的解析错误，等待下一行
        }
      }
    }
  } catch (error) {
    if (signal?.aborted) throw new TranslateError('CANCELLED', '已取消翻译');
    throw error;
  } finally {
    reader.releaseLock();
  }

  const result = cleanTranslation(stripThinking(accumulated));
  if (!result) throw new TranslateError('PARSE', '模型没有返回译文，请换一个模型或重试');
  return result;
}
