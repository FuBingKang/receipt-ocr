/** 文本翻译模块：对外契约。核心逻辑零依赖，视图只消费这里的类型。 */

export type LanguageCode =
  | 'auto'
  | 'zh-CN'
  | 'zh-TW'
  | 'en'
  | 'ja'
  | 'ko'
  | 'fr'
  | 'de'
  | 'es'
  | 'pt'
  | 'it'
  | 'ru'
  | 'nl'
  | 'sv'
  | 'pl'
  | 'tr'
  | 'ar'
  | 'th'
  | 'vi'
  | 'hi'
  | 'id'
  | 'el'
  | 'he'
  | 'uk';

export interface LanguageMeta {
  code: LanguageCode;
  /** 界面展示名（中文） */
  label: string;
  /** 语言母语名 */
  native: string;
  /** speechSynthesis 用的 BCP 47 标签 */
  tts: string;
  /** Google 翻译接口代码 */
  google: string;
  /** MyMemory 接口代码 */
  mymemory: string;
  /** LibreTranslate 接口代码 */
  libre: string;
  /** 写进大模型提示词的名字 */
  llm: string;
}

/** auto = 免费接口优先，失败后可回退；其余为用户自带密钥的大模型供应商 */
export type ProviderId = 'auto' | 'deepseek' | 'openai' | 'qwen' | 'glm' | 'custom';
export type EngineId = ProviderId | 'free' | 'cache';

export interface ProviderPreset {
  id: Exclude<ProviderId, 'auto' | 'custom'>;
  label: string;
  baseUrl: string;
  defaultModel: string;
  models: string[];
  keyHint: string;
  docs: string;
}

export type StyleId =
  | 'general'
  | 'fluent'
  | 'formal'
  | 'concise'
  | 'literal'
  | 'literary'
  | 'technical'
  | 'academic'
  | 'marketing';

export interface StylePreset {
  id: StyleId;
  label: string;
  description: string;
  /** 英文指令片段，直接进大模型提示词 */
  instruction: string;
}

export interface GlossaryEntry {
  source: string;
  target: string;
}

export interface TranslateRequest {
  text: string;
  source: LanguageCode;
  target: LanguageCode;
  provider: ProviderId;
  apiKey: string;
  baseUrl: string;
  model: string;
  style: StyleId;
  glossary: GlossaryEntry[];
  signal?: AbortSignal;
  onChunk?: (partial: string, full: string) => void;
}

export interface EngineAttempt {
  engine: string;
  ok: boolean;
  message?: string;
}

export interface TranslateResult {
  text: string;
  engine: EngineId;
  engineLabel: string;
  detectedSource: LanguageCode | null;
  elapsedMs: number;
  attempts: EngineAttempt[];
  /** 被术语表替换的条目数，便于 UI 提示 */
  glossaryHits: number;
  /** SRT 时间轴 / 纯编号行被保护的行数 */
  structuredHits: number;
  /** 长文本被切成几段翻译 */
  chunks: number;
  /** 命中本机缓存 */
  cached?: boolean;
  /** 非阻断性提醒，例如模型疑似原样返回 */
  warning?: string;
}

export type TranslateErrorCode =
  | 'EMPTY'
  | 'SAME_LANGUAGE'
  | 'NO_KEY'
  | 'NETWORK'
  | 'HTTP'
  | 'PARSE'
  | 'LIMIT'
  | 'CANCELLED'
  | 'ALL_FAILED';

export class TranslateError extends Error {
  readonly code: TranslateErrorCode;
  readonly status?: number;
  readonly detail?: string;

  constructor(code: TranslateErrorCode, message: string, options?: { status?: number; detail?: string }) {
    super(message);
    this.name = 'TranslateError';
    this.code = code;
    this.status = options?.status;
    this.detail = options?.detail;
  }
}

export interface HistoryEntry {
  id: string;
  sourceText: string;
  targetText: string;
  source: LanguageCode;
  target: LanguageCode;
  engineLabel: string;
  createdAt: number;
}

export interface TranslateSettings {
  provider: ProviderId;
  apiKey: string;
  baseUrl: string;
  model: string;
  style: StyleId;
  source: LanguageCode;
  target: LanguageCode;
  glossaryText: string;
  autoTranslate: boolean;
  rememberKey: boolean;
}
