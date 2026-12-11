import type { HistoryEntry, ProviderId, StylePreset, StyleId, TranslateSettings } from './types';

export interface ProviderPreset {
  id: ProviderId;
  label: string;
  baseUrl: string;
  defaultModel: string;
  models: string[];
  keyHint: string;
  docs: string;
  note: string;
}

export const PROVIDERS: ProviderPreset[] = [
  {
    id: 'auto',
    label: '免费公共引擎（免密钥）',
    baseUrl: '',
    defaultModel: '',
    models: [],
    keyHint: '',
    docs: '',
    note: '多个公共翻译接口自动竞速，适合日常短文本；长文与专业场景建议配置大模型密钥。',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    models: ['deepseek-chat', 'deepseek-reasoner'],
    keyHint: 'sk-…（DeepSeek 开放平台）',
    docs: 'https://platform.deepseek.com/api_keys',
    note: '中文语境质量高、价格低，推荐国内用户使用。密钥只保存在本机浏览器。',
  },
  {
    id: 'qwen',
    label: '通义千问',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen-plus',
    models: ['qwen-plus', 'qwen-turbo', 'qwen-max'],
    keyHint: 'sk-…（阿里云百炼）',
    docs: 'https://help.aliyun.com/zh/model-studio/get-api-key',
    note: '阿里云百炼 OpenAI 兼容模式，国内网络稳定。',
  },
  {
    id: 'glm',
    label: '智谱 GLM',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    defaultModel: 'glm-4-flash',
    models: ['glm-4-flash', 'glm-4-plus', 'glm-4-air'],
    keyHint: 'API Key（智谱开放平台）',
    docs: 'https://open.bigmodel.cn/usercenter/apikeys',
    note: '智谱开放平台，兼容 OpenAI 请求格式。',
  },
  {
    id: 'openai',
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    models: ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini'],
    keyHint: 'sk-…（OpenAI API）',
    docs: 'https://platform.openai.com/api-keys',
    note: '海外网络环境可用，支持自定义兼容端点。',
  },
  {
    id: 'custom',
    label: '自定义 OpenAI 兼容接口',
    baseUrl: '',
    defaultModel: '',
    models: [],
    keyHint: '任意 API Key',
    docs: '',
    note: '填写完整 Base URL（以 /v1 结尾）与模型名，可接自建网关或本地模型服务。',
  },
];

export const STYLES: StylePreset[] = [
  { id: 'general', label: '通用', description: '准确自然，适合大多数文本', instruction: 'natural and accurate' },
  { id: 'fluent', label: '流畅地道', description: '符合目标语言母语者的表达习惯', instruction: 'idiomatic and reader-friendly, as if written by a native speaker' },
  { id: 'formal', label: '正式严谨', description: '商务、公文、合同等正式场景', instruction: 'formal, precise and professional' },
  { id: 'concise', label: '简洁精炼', description: '去掉冗余，保留核心信息', instruction: 'concise while preserving all key information' },
  { id: 'literal', label: '忠实直译', description: '贴近原文结构与措辞', instruction: 'faithful and close to the original wording and structure' },
  { id: 'literary', label: '文学风格', description: '保留文采与节奏', instruction: 'literary and expressive, preserving the tone and rhythm' },
  { id: 'technical', label: '技术文档', description: '术语准确，逻辑清晰', instruction: 'technically precise, keeping terminology consistent' },
  { id: 'academic', label: '学术论文', description: '客观、规范、学术化', instruction: 'academic, objective and scholarly' },
  { id: 'marketing', label: '营销文案', description: '有感染力，适合广告与产品描述', instruction: 'persuasive and engaging marketing copy' },
];

export const DEFAULT_SETTINGS: TranslateSettings = {
  provider: 'auto',
  apiKey: '',
  baseUrl: '',
  model: '',
  style: 'general',
  source: 'auto',
  target: 'zh-CN',
  glossaryText: '',
  autoTranslate: false,
  rememberKey: true,
};

const SETTINGS_KEY = 'utiny:translate:v1';
const HISTORY_KEY = 'utiny:translate-history:v1';
const HISTORY_LIMIT = 60;

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function loadSettings(): TranslateSettings {
  const store = storage();
  if (!store) return { ...DEFAULT_SETTINGS };
  try {
    const raw = store.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const saved = JSON.parse(raw) as Partial<TranslateSettings>;
    const merged: TranslateSettings = { ...DEFAULT_SETTINGS, ...saved };
    if (!PROVIDERS.some((item) => item.id === merged.provider)) merged.provider = 'auto';
    if (!STYLES.some((item) => item.id === merged.style)) merged.style = 'general';
    if (!merged.rememberKey) merged.apiKey = '';
    return merged;
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: TranslateSettings): void {
  const store = storage();
  if (!store) return;
  try {
    const persisted = settings.rememberKey ? settings : { ...settings, apiKey: '' };
    store.setItem(SETTINGS_KEY, JSON.stringify(persisted));
  } catch {
    // 隐私模式下写入失败，忽略
  }
}

export function loadHistory(): HistoryEntry[] {
  const store = storage();
  if (!store) return [];
  try {
    const raw = store.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as HistoryEntry[]).slice(0, HISTORY_LIMIT) : [];
  } catch {
    return [];
  }
}

export function saveHistory(entries: HistoryEntry[]): void {
  const store = storage();
  if (!store) return;
  try {
    store.setItem(HISTORY_KEY, JSON.stringify(entries.slice(0, HISTORY_LIMIT)));
  } catch {
    // 容量满或隐私模式，忽略
  }
}
