import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createOcrClient,
  getConfiguredProvider,
  resolveEngine,
  type OcrClient,
  type OcrLine,
  type ProgressDetail,
} from '../src/ocr/client';
import { createRemoteOcrClient, DEFAULT_OCR_ENDPOINT } from '../src/ocr/remoteClient';

const blob = () => new Blob(['fake-image'], { type: 'image/jpeg' });

const okResponse = (body: unknown): Response =>
  ({ ok: true, status: 200, json: async () => body }) as Response;

const fakeClient = (recognize: OcrClient['recognize']): OcrClient => ({
  recognize,
  terminate: vi.fn(),
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('remoteClient', () => {
  it('把 OcrLine[] 原样透传，并用中文阶段上报进度', async () => {
    const lines = [
      { text: '示例商户', confidence: 0.98, box: [[1, 2], [30, 2], [30, 20], [1, 20]] },
      { text: '合计 12.00', confidence: 0.91, box: [[4, 40], [90, 40], [90, 56], [4, 56]] },
    ];
    const fetchMock = vi.fn(async () => okResponse({ lines, engine: 'server-medium', elapsed_ms: 12 }));
    vi.stubGlobal('fetch', fetchMock);

    const stages: string[] = [];
    const result = await createRemoteOcrClient().recognize(blob(), (_done, _total, stage) => {
      stages.push(stage);
    });

    expect(result).toEqual(lines);
    expect(stages).toEqual(['上传图片', '服务端识别中', '解析结果', '识别完成']);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${DEFAULT_OCR_ENDPOINT}/ocr`);
    expect(init.method).toBe('POST');
    expect(init.body).toBeInstanceOf(FormData);
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('只解包 lines，丢弃服务端夹带的语义字段', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        okResponse({
          lines: [{ text: 'x', confidence: 0.8, box: [[0, 0], [1, 0], [1, 1]] }],
          engine: 'server-medium',
          needs_review: false,
          total: 999,
          merchant: '注入商户',
        }),
      ),
    );

    const result = await createRemoteOcrClient().recognize(blob());

    expect(result).toHaveLength(1);
    expect(Object.keys(result[0]).sort()).toEqual(['box', 'confidence', 'text']);
    expect(JSON.stringify(result)).not.toContain('999');
    expect(JSON.stringify(result)).not.toContain('注入商户');
  });

  it('支持显式端点，去掉结尾斜杠', async () => {
    const fetchMock = vi.fn(async () => okResponse({ lines: [] }));
    vi.stubGlobal('fetch', fetchMock);

    await createRemoteOcrClient({ endpoint: 'http://127.0.0.1:8001///' }).recognize(blob());

    expect(fetchMock.mock.calls[0][0]).toBe('http://127.0.0.1:8001/ocr');
  });

  it.each([
    ['响应不是对象', []],
    ['缺少 lines', { engine: 'server-medium' }],
    ['confidence 非法', { lines: [{ text: 'x', confidence: '0.9', box: [[0, 0], [1, 0], [1, 1]] }] }],
    ['box 点位非法', { lines: [{ text: 'x', confidence: 0.9, box: [[0, 0, 0], [1, 0], [1, 1]] }] }],
    ['text 非法', { lines: [{ text: 42, confidence: 0.9, box: [[0, 0], [1, 0], [1, 1]] }] }],
  ])('非法响应抛中文错误：%s', async (_label, payload) => {
    vi.stubGlobal('fetch', vi.fn(async () => okResponse(payload)));
    await expect(createRemoteOcrClient().recognize(blob())).rejects.toThrow(
      /本机 OCR 服务返回的结果格式不合法/,
    );
  });

  it('HTTP 非 2xx 抛错并带状态码与响应文本', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, status: 503, text: async () => '模型加载失败' })),
    );
    await expect(createRemoteOcrClient().recognize(blob())).rejects.toThrow(
      /HTTP 503.*模型加载失败/,
    );
  });

  it('连接失败抛可读中文错误并提示启动 server/', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('fetch failed'))));
    await expect(createRemoteOcrClient().recognize(blob())).rejects.toThrow(
      /无法连接本机 OCR 服务.*请先启动 server\/ 服务/,
    );
  });

  it('terminate() 中断在途请求，且保留 AbortError', async () => {
    const fetchMock = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('The operation was aborted', 'AbortError'));
          });
        }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const client = createRemoteOcrClient();
    const pending = client.recognize(blob());
    await Promise.resolve();
    client.terminate();

    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.signal?.aborted).toBe(true);
  });
});

describe('provider 工厂', () => {
  it('缺省 provider 是 local，不配置也能用现有本地链路', () => {
    expect(getConfiguredProvider()).toBe('local');
    const client = createOcrClient();
    expect(typeof client.recognize).toBe('function');
    expect(typeof client.terminate).toBe('function');
    client.terminate();
  });

  it('显式 remote 走本机服务端；显式 local 不读远端端点', async () => {
    const fetchMock = vi.fn(async () => okResponse({ lines: [] }));
    vi.stubGlobal('fetch', fetchMock);

    const remote = createOcrClient('remote');
    await remote.recognize(blob());
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const local = createOcrClient('local');
    expect(typeof local.recognize).toBe('function');
    local.terminate();
  });
});

describe('服务端不可用的自动回退（组合层）', () => {
  const localLines: OcrLine[] = [
    { text: '本地识别', confidence: 0.9, box: [[0, 0], [10, 0], [10, 10], [0, 10]] },
  ];

  it('remote 抛中文错误时回退本地，显式上报回退阶段，engine 标回 local', async () => {
    const local = fakeClient(async (_file, onProgress) => {
      onProgress?.(1, 1, 'recognizing');
      return localLines;
    });
    const remote = fakeClient(async () => {
      throw new Error('无法连接本机 OCR 服务（http://127.0.0.1:8000）。请先启动 server/ 服务');
    });
    const stages: string[] = [];
    const details: ProgressDetail[] = [];
    const client = createOcrClient('remote', {
      createRemote: () => remote,
      createLocal: () => local,
    });

    const result = await client.recognize(blob(), (done, total, stage, detail) => {
      stages.push(stage);
      if (detail) details.push(detail);
    });

    expect(result).toEqual(localLines);
    expect(stages).toContain('回退到本地识别');
    expect(details.some((d) => d.fallback === true)).toBe(true);
    // UI 用同一个纯函数标注：已回退必须回到 local，绝不残留 server-medium。
    expect(resolveEngine('remote', true)).toBe('local');
  });

  it('remote 成功 / local provider 的 engine 标注是确定性的', () => {
    expect(resolveEngine('remote', false)).toBe('server-medium');
    expect(resolveEngine('local', false)).toBe('local');
    expect(resolveEngine('local', true)).toBe('local');
  });

  it('用户主动 abort 不触发回退，避免复活已取消的请求', async () => {
    const remote = fakeClient(async () => {
      throw new DOMException('aborted', 'AbortError');
    });
    const local = fakeClient(async () => {
      throw new Error('Abort 时不应调用本地客户端');
    });
    const client = createOcrClient('remote', {
      createRemote: () => remote,
      createLocal: () => local,
    });

    await expect(client.recognize(blob())).rejects.toMatchObject({ name: 'AbortError' });
  });
});
