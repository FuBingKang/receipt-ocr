import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseGlossary, protectGlossary } from '../src/translate/glossary';
import { detectLanguage } from '../src/translate/languages';
import { buildSystemPrompt, resolveLlmConfig } from '../src/translate/providers/llm';
import { translateText } from '../src/translate/providers';
import { DEFAULT_SETTINGS } from '../src/translate/settings';
import { chunkText, cleanTranslation, estimateTokens } from '../src/translate/text';
import { TranslateError, type TranslateRequest } from '../src/translate/types';

afterEach(() => {
  vi.unstubAllGlobals();
});

function request(overrides: Partial<TranslateRequest> = {}): TranslateRequest {
  return {
    text: 'Hello world',
    source: 'en',
    target: 'zh-CN',
    provider: 'auto',
    apiKey: '',
    baseUrl: '',
    model: '',
    style: 'general',
    glossary: [],
    ...overrides,
  };
}

describe('术语表', () => {
  it('解析多种分隔写法并忽略注释', () => {
    const entries = parseGlossary([
      '# 这是注释',
      'API = 接口',
      'workflow:工作流',
      'Utiny => Utiny',
      'alpha\t阿尔法',
      '空值 =',
      '',
    ].join('\n'));
    expect(entries).toEqual([
      { source: 'workflow', target: '工作流' },
      { source: 'Utiny', target: 'Utiny' },
      { source: 'alpha', target: '阿尔法' },
      { source: 'API', target: '接口' },
    ]);
  });

  it('用占位符保护术语并能原样还原', () => {
    const protectedText = protectGlossary('Use API and workflow here.', [
      { source: 'API', target: '接口' },
      { source: 'workflow', target: '工作流' },
    ]);
    expect(protectedText.hits).toBe(2);
    expect(protectedText.text).not.toContain('API');
    expect(protectedText.text).not.toContain('workflow');
    expect(protectedText.instructions).toContain('UTG0END');
    expect(protectedText.restore('使用 UTG0END 和 UTG1END')).toBe('使用 接口 和 工作流');
  });
});

describe('文本分段', () => {
  it('切段后能完整还原原文，包括空行与行尾空格', () => {
    const original = '第一行\n第二行  \n\n第三段内容\n';
    const chunks = chunkText(original, 30);
    expect(chunks.length).toBeGreaterThan(0);
    expect(chunks.map((chunk) => chunk.body + chunk.suffix).join('')).toBe(original);
  });

  it('超长单行按句子切开', () => {
    const sentence = 'This is a sentence. '.repeat(20);
    const chunks = chunkText(sentence, 80);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.map((chunk) => chunk.body + chunk.suffix).join('')).toBe(sentence);
  });

  it('token 估算与输出清洗', () => {
    expect(estimateTokens('你好世界')).toBe(4);
    expect(estimateTokens('hello')).toBe(2);
    expect(cleanTranslation('```text\n译文内容\n```')).toBe('译文内容');
    expect(cleanTranslation('译文：你好')).toBe('你好');
  });
});

describe('语种检测', () => {
  it('识别常见语言', () => {
    expect(detectLanguage('Hello world, how are you today?')?.code).toBe('en');
    expect(detectLanguage('这是一个用于测试的中文句子。')?.code).toBe('zh-CN');
    expect(detectLanguage('這是一個用於測試的繁體句子。')?.code).toBe('zh-TW');
    expect(detectLanguage('こんにちは世界、今日はいい天気です。')?.code).toBe('ja');
    expect(detectLanguage('안녕하세요 세계입니다.')?.code).toBe('ko');
    expect(detectLanguage('Привет мир, как дела?')?.code).toBe('ru');
    expect(detectLanguage('Bonjour le monde, comment ça va?')?.code).toBe('fr');
  });

  it('空文本返回 null', () => {
    expect(detectLanguage('   ')).toBeNull();
  });
});

describe('大模型配置与提示词', () => {
  it('补全默认 Base URL 和模型', () => {
    const config = resolveLlmConfig(request({ provider: 'deepseek', apiKey: 'sk-test' }));
    expect(config?.baseUrl).toBe('https://api.deepseek.com/v1');
    expect(config?.model).toBe('deepseek-chat');
  });

  it('提示词带上语言、风格与术语规则', () => {
    const prompt = buildSystemPrompt('en', 'zh-CN', 'technical', 'Keep UTG0END verbatim');
    expect(prompt).toContain('English');
    expect(prompt).toContain('Simplified Chinese');
    expect(prompt).toContain('technically precise');
    expect(prompt).toContain('UTG0END');
  });
});

describe('翻译入口', () => {
  it('拒绝空文本与相同语言', async () => {
    await expect(translateText(request({ text: '  ' }))).rejects.toMatchObject({ code: 'EMPTY' });
    await expect(translateText(request({ source: 'en', target: 'en' }))).rejects.toMatchObject({
      code: 'SAME_LANGUAGE',
    });
  });

  it('免费引擎解析 Google 结果并还原术语占位符', async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        calls.push(url);
        if (url.includes('translate.googleapis.com')) {
          return new Response(JSON.stringify([[[ 'UTG0END 世界' ]]]), { status: 200 });
        }
        return new Response('no', { status: 503 });
      }),
    );

    const result = await translateText(
      request({
        text: 'Hello world',
        glossary: [{ source: 'Hello', target: '你好' }],
      }),
    );
    expect(result.text).toBe('你好 世界');
    expect(result.engine).toBe('free');
    expect(result.glossaryHits).toBe(1);
    const sent = new URL(calls.find((url) => url.includes('googleapis')) ?? 'https://x').searchParams.get('q');
    expect(sent).toBe('UTG0END world');
  });

  it('免费引擎全部失败时给出明确提示', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('blocked', { status: 403 })));
    await expect(translateText(request())).rejects.toBeInstanceOf(TranslateError);
  });

  it('大模型引擎按 SSE 流式回调并组装结果', async () => {
    const chunks: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        expect(init?.headers).toMatchObject({ Authorization: 'Bearer sk-test' });
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"你好"}}]}\n\n'));
            controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"世界"}}]}\n\n'));
            controller.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));
            controller.close();
          },
        });
        return new Response(stream, { status: 200 });
      }),
    );

    const result = await translateText(
      request({
        provider: 'deepseek',
        apiKey: 'sk-test',
        onChunk: (_delta, full) => chunks.push(full),
      }),
    );
    expect(result.text).toBe('你好世界');
    expect(result.engine).toBe('deepseek');
    expect(chunks.at(-1)).toBe('你好世界');
  });

  it('无密钥时提示去引擎设置', async () => {
    await expect(translateText(request({ provider: 'deepseek' }))).rejects.toMatchObject({ code: 'NO_KEY' });
  });

  it('默认设置里免费引擎不需要密钥', () => {
    expect(DEFAULT_SETTINGS.provider).toBe('auto');
    expect(DEFAULT_SETTINGS.target).toBe('zh-CN');
  });
});
