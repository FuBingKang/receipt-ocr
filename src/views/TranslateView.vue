<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { cacheCount, clearCache } from '../translate/cache';
import { parseGlossary } from '../translate/glossary';
import { estimateCost } from '../translate/pricing';
import {
  isSaved,
  loadSaved,
  persistSaved,
  removeSaved,
  toggleSaved,
  type SavedEntry,
} from '../translate/saved';
import {
  detectLanguage,
  getLanguage,
  languageLabel,
  SOURCE_LANGUAGES,
  TARGET_LANGUAGES,
  type LanguageDetection,
} from '../translate/languages';
import {
  DEFAULT_SETTINGS,
  PROVIDERS,
  STYLES,
  loadHistory,
  loadSettings,
  saveHistory,
  saveSettings,
} from '../translate/settings';
import { estimateTokens, speechPieces } from '../translate/text';
import { translateText } from '../translate/providers';
import {
  TranslateError,
  type HistoryEntry,
  type LanguageCode,
  type TranslateRequest,
  type TranslateResult,
} from '../translate/types';

const STORAGE_KEY = 'utiny:translate-text:v1';

const EXAMPLE = `The new release brings a faster search experience, clearer error messages, and better support for large workspaces.

Please review the changelog before upgrading, and let us know if anything looks off. We read every piece of feedback.`;

const QUICK_PAIRS: Array<{ source: LanguageCode; target: LanguageCode; label: string }> = [
  { source: 'en', target: 'zh-CN', label: '英 → 中' },
  { source: 'zh-CN', target: 'en', label: '中 → 英' },
  { source: 'ja', target: 'zh-CN', label: '日 → 中' },
  { source: 'zh-CN', target: 'ja', label: '中 → 日' },
];

const settings = reactive({ ...DEFAULT_SETTINGS, ...loadSettings() });
const input = ref('');
const output = ref('');
const running = ref(false);
const error = ref('');
const result = ref<TranslateResult | null>(null);
const detection = ref<LanguageDetection | null>(null);
const settingsOpen = ref(false);
const tab = ref<'lines' | 'saved' | 'history' | 'help'>('lines');
const history = ref<HistoryEntry[]>(loadHistory());
const saved = ref<SavedEntry[]>(loadSaved());
const savedQuery = ref('');
const toast = ref('');
const showKey = ref(false);
const testing = ref(false);
const testResult = ref('');
const speaking = ref(false);
const cacheSize = ref(cacheCount());

const sourceTextarea = ref<HTMLTextAreaElement | null>(null);
const fileInput = ref<HTMLInputElement | null>(null);

let controller: AbortController | null = null;
let autoTimer: ReturnType<typeof setTimeout> | null = null;
let toastTimer: ReturnType<typeof setTimeout> | null = null;

const providerInfo = computed(() => PROVIDERS.find((item) => item.id === settings.provider) ?? PROVIDERS[0]);
const isLlm = computed(() => settings.provider !== 'auto');
const engineLabel = computed(() => providerInfo.value.label);
const styleInfo = computed(() => STYLES.find((item) => item.id === settings.style) ?? STYLES[0]);
const hasKey = computed(() => Boolean(settings.apiKey.trim()));
const glossaryCount = computed(() => parseGlossary(settings.glossaryText).length);

const canTranslate = computed(
  () => Boolean(input.value.trim()) && !running.value && (!isLlm.value || hasKey.value),
);

const inputStats = computed(() => ({
  chars: input.value.length,
  lines: input.value ? input.value.split('\n').length : 0,
  tokens: estimateTokens(input.value),
}));
const outputStats = computed(() => ({
  chars: output.value.length,
  lines: output.value ? output.value.split('\n').length : 0,
}));

const linePairs = computed(() => {
  const sources = input.value.split('\n');
  const targets = output.value.split('\n');
  const rows = Math.max(sources.length, targets.length);
  return Array.from({ length: rows }, (_, index) => ({
    index,
    source: sources[index] ?? '',
    target: targets[index] ?? '',
  })).filter((row) => row.source.trim() || row.target.trim());
});

const quotaHint = computed(() =>
  isLlm.value ? '单次最多 20,000 字符，自动按句分段' : '单次最多 6,000 字符，自动按句分段',
);

const starred = computed(() =>
  Boolean(output.value) && isSaved(saved.value, input.value, output.value),
);

const filteredSaved = computed(() => {
  const query = savedQuery.value.trim().toLowerCase();
  if (!query) return saved.value;
  return saved.value.filter(
    (entry) =>
      entry.sourceText.toLowerCase().includes(query) ||
      entry.targetText.toLowerCase().includes(query),
  );
});

const costHint = computed(() => {
  if (!isLlm.value || !settings.model) return '';
  return (
    estimateCost(
      settings.model,
      inputStats.value.tokens,
      Math.max(estimateTokens(output.value), Math.ceil(inputStats.value.tokens * 1.2)),
    ) ?? ''
  );
});

function showToast(message: string): void {
  toast.value = message;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toast.value = ''), 2000);
}

function errorText(error: unknown): string {
  if (error instanceof TranslateError) return error.message;
  if (error instanceof Error) return error.message;
  return String(error);
}

async function runTranslate(silent = false): Promise<void> {
  if (!input.value.trim()) {
    error.value = '请先输入要翻译的文本';
    return;
  }
  if (isLlm.value && !hasKey.value) {
    error.value = '当前引擎需要 API Key，请先在「引擎设置」中填写。';
    settingsOpen.value = true;
    return;
  }
  if (autoTimer) clearTimeout(autoTimer);
  controller?.abort();
  controller = new AbortController();
  running.value = true;
  error.value = '';
  output.value = '';

  const request: TranslateRequest = {
    text: input.value,
    source: settings.source,
    target: settings.target,
    provider: settings.provider,
    apiKey: settings.apiKey,
    baseUrl: settings.baseUrl,
    model: settings.model,
    style: settings.style,
    glossary: parseGlossary(settings.glossaryText),
    signal: controller.signal,
    onChunk: (_delta, full) => {
      output.value = full;
    },
  };

  try {
    const translated = await translateText(request);
    output.value = translated.text;
    result.value = translated;
    pushHistory(translated);
    if (!silent) {
      showToast(
        translated.cached
          ? '缓存命中 · 未消耗请求'
          : translated.detectedSource
            ? `已从${getLanguage(translated.detectedSource)?.label ?? '自动检测'}译出`
            : '翻译完成',
      );
    }
  } catch (caught) {
    if (caught instanceof TranslateError && caught.code === 'CANCELLED') {
      showToast('已停止翻译');
    } else {
      error.value = errorText(caught);
    }
  } finally {
    running.value = false;
    controller = null;
  }
}

function stop(): void {
  controller?.abort();
}

function toggleStar(): void {
  if (!output.value) {
    showToast('还没有可收藏的译文');
    return;
  }
  saved.value = toggleSaved(saved.value, {
    sourceText: input.value,
    targetText: output.value,
    source: settings.source,
    target: settings.target,
  });
  persistSaved(saved.value);
  showToast(starred.value ? '已加入收藏句库' : '已取消收藏');
}

function restoreSaved(entry: SavedEntry): void {
  input.value = entry.sourceText;
  output.value = entry.targetText;
  settings.source = entry.source;
  settings.target = entry.target;
  result.value = null;
  error.value = '';
  showToast('已回填到编辑器');
}

function exportSaved(): void {
  if (!saved.value.length) {
    showToast('收藏句库为空');
    return;
  }
  const lines = saved.value.map((entry) => [
    `[${languageLabel(entry.source)} → ${languageLabel(entry.target)}]`,
    entry.sourceText,
    entry.targetText,
    '',
  ].join('\n'));
  const blob = new Blob([`\ufeff${lines.join('\n')}`], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'utiny-translate-saved.txt';
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast('收藏句库已导出');
}

function clearSaved(): void {
  saved.value = [];
  persistSaved(saved.value);
  showToast('收藏句库已清空');
}

function removeSavedEntry(id: string): void {
  saved.value = removeSaved(saved.value, id);
  persistSaved(saved.value);
}

async function importFile(event: Event): Promise<void> {
  const target = event.target as HTMLInputElement;
  const file = target.files?.[0];
  if (!file) return;
  if (file.size > 1024 * 1024) {
    showToast('文件超过 1MB，请先拆分后再导入');
    target.value = '';
    return;
  }
  try {
    const content = await file.text();
    input.value = content;
    detection.value = detectLanguage(content);
    showToast(`已导入 ${file.name}${/\.(srt|vtt)$/i.test(file.name) ? ' · 时间轴会自动保护' : ''}`);
  } catch {
    showToast('文件读取失败');
  } finally {
    target.value = '';
  }
}

function quickPair(source: LanguageCode, target: LanguageCode): void {
  settings.source = source;
  settings.target = target;
  showToast(`已切换为 ${languageLabel(source)} → ${languageLabel(target)}`);
}

function resetCache(): void {
  clearCache();
  cacheSize.value = 0;
  showToast('翻译缓存已清除');
}

function scheduleAuto(): void {
  if (!settings.autoTranslate || !input.value.trim() || running.value) return;
  if (autoTimer) clearTimeout(autoTimer);
  autoTimer = setTimeout(() => void runTranslate(true), 900);
}

function applyDetection(): void {
  if (detection.value) settings.source = detection.value.code;
}

function swap(): void {
  const nextSource = settings.source === 'auto' ? detection.value?.code ?? 'en' : settings.target;
  settings.target = settings.source === 'auto' ? detection.value?.code ?? 'en' : settings.source;
  settings.source = nextSource;
  if (output.value) {
    const previous = input.value;
    input.value = output.value;
    output.value = previous;
    result.value = null;
  }
  showToast('已交换语言与文本');
}

function fillExample(): void {
  input.value = EXAMPLE;
  settings.source = 'en';
  settings.target = 'zh-CN';
  output.value = '';
  result.value = null;
  void nextTick(() => sourceTextarea.value?.focus());
  showToast('已填入示例，点「开始翻译」试试');
}

function clearAll(): void {
  stop();
  input.value = '';
  output.value = '';
  error.value = '';
  result.value = null;
}

function chooseProvider(id: typeof settings.provider): void {
  settings.provider = id;
  const preset = PROVIDERS.find((item) => item.id === id);
  settings.baseUrl = id === 'custom' ? '' : preset?.baseUrl ?? '';
  settings.model = id === 'custom' ? '' : preset?.defaultModel ?? '';
  testResult.value = '';
}

async function testConnection(): Promise<void> {
  if (!hasKey.value) {
    testResult.value = '请先填写 API Key';
    return;
  }
  testing.value = true;
  testResult.value = '';
  try {
    const probe = await translateText({
      text: 'Hello',
      source: 'en',
      target: settings.target,
      provider: settings.provider,
      apiKey: settings.apiKey,
      baseUrl: settings.baseUrl,
      model: settings.model,
      style: 'general',
      glossary: [],
    });
    testResult.value = `连接成功 · ${probe.engineLabel} · 译文：${probe.text}`;
  } catch (caught) {
    testResult.value = `连接失败：${errorText(caught)}`;
  } finally {
    testing.value = false;
  }
}

async function copyText(value: string, label: string): Promise<void> {
  if (!value) {
    showToast('没有可复制的内容');
    return;
  }
  try {
    await navigator.clipboard.writeText(value);
    showToast(`已复制${label}`);
  } catch {
    const helper = document.createElement('textarea');
    helper.value = value;
    helper.style.position = 'fixed';
    helper.style.opacity = '0';
    document.body.appendChild(helper);
    helper.select();
    document.execCommand('copy');
    helper.remove();
    showToast(`已复制${label}`);
  }
}

function download(): void {
  if (!output.value) {
    showToast('译文为空，无法下载');
    return;
  }
  const blob = new Blob([`\ufeff${output.value}`], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `utiny-translation-${new Date().toISOString().slice(0, 10)}.txt`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast('译文已下载');
}

function stopSpeak(): void {
  if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
  speaking.value = false;
}

function speak(text: string, code: LanguageCode): void {
  if (!text.trim()) {
    showToast('没有可朗读的内容');
    return;
  }
  if (typeof speechSynthesis === 'undefined') {
    showToast('当前浏览器不支持语音朗读');
    return;
  }
  stopSpeak();
  const lang = getLanguage(code)?.tts || getLanguage(settings.target)?.tts || 'en-US';
  const pieces = speechPieces(text);
  pieces.forEach((piece, index) => {
    const utterance = new SpeechSynthesisUtterance(piece);
    utterance.lang = lang;
    utterance.rate = 0.95;
    if (index === pieces.length - 1) utterance.onend = () => (speaking.value = false);
    speechSynthesis.speak(utterance);
  });
  speaking.value = true;
}

function pushHistory(translated: TranslateResult): void {
  const entry: HistoryEntry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    sourceText: input.value,
    targetText: translated.text,
    source: settings.source,
    target: settings.target,
    engineLabel: translated.engineLabel,
    createdAt: Date.now(),
  };
  history.value = [
    entry,
    ...history.value.filter((item) => item.sourceText !== entry.sourceText || item.targetText !== entry.targetText),
  ].slice(0, 60);
  saveHistory(history.value);
}

function restoreHistory(entry: HistoryEntry): void {
  input.value = entry.sourceText;
  output.value = entry.targetText;
  settings.source = entry.source;
  settings.target = entry.target;
  result.value = null;
  error.value = '';
  showToast('已恢复到编辑器');
}

function removeHistory(id: string): void {
  history.value = history.value.filter((item) => item.id !== id);
  saveHistory(history.value);
}

function clearHistory(): void {
  history.value = [];
  saveHistory(history.value);
  showToast('历史记录已清空');
}

function formatTime(timestamp: number): string {
  return new Date(timestamp).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function snippet(text: string, max = 72): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

function onShortcut(event: KeyboardEvent): void {
  if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
    event.preventDefault();
    if (running.value) stop();
    else void runTranslate();
  } else if (event.key === 'Escape' && running.value) {
    event.preventDefault();
    stop();
  }
}

function onGlobalKey(event: KeyboardEvent): void {
  if (event.defaultPrevented) return;
  if (event.key === 'Escape' && running.value) {
    event.preventDefault();
    stop();
    return;
  }
  if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !settingsOpen.value) {
    event.preventDefault();
    if (running.value) stop();
    else void runTranslate();
  }
}

watch(input, (value) => {
  detection.value = detectLanguage(value);
  try {
    localStorage.setItem(STORAGE_KEY, value);
  } catch {
    // 隐私模式下忽略
  }
  scheduleAuto();
});

watch(
  settings,
  (value) => saveSettings({ ...value }),
  { deep: true },
);

watch(() => settings.autoTranslate, () => scheduleAuto());

onMounted(() => {
  try {
    input.value = localStorage.getItem(STORAGE_KEY) ?? EXAMPLE;
  } catch {
    input.value = EXAMPLE;
  }
  detection.value = detectLanguage(input.value);
  window.addEventListener('keydown', onGlobalKey);
});

onBeforeUnmount(() => {
  if (autoTimer) clearTimeout(autoTimer);
  if (toastTimer) clearTimeout(toastTimer);
  controller?.abort();
  stopSpeak();
  window.removeEventListener('keydown', onGlobalKey);
});
</script>

<template>
  <main class="page">
    <header class="head">
      <div>
        <h1>文本翻译</h1>
        <p class="sub">
          英中互译与 23 种语言 · 自动识别 · 术语与风格控制 · 文件导入 · 收藏句库 · 流式输出
        </p>
      </div>
      <div class="head-actions">
        <span class="engine-tag" :class="{ pro: isLlm }"><i></i>{{ engineLabel }}</span>
        <button class="btn" type="button" @click="settingsOpen = !settingsOpen">
          {{ settingsOpen ? '收起设置' : '引擎设置' }}
        </button>
      </div>
    </header>

    <section v-if="settingsOpen" class="settings glass">
      <div class="settings-head">
        <div>
          <h2>引擎设置</h2>
          <p>免费引擎开箱即用；配置自己的大模型密钥可获得接近专业翻译软件的质量。</p>
        </div>
        <button class="icon-btn" type="button" title="关闭" @click="settingsOpen = false">×</button>
      </div>

      <div class="provider-grid">
        <button
          v-for="item in PROVIDERS"
          :key="item.id"
          type="button"
          class="provider-card"
          :class="{ on: settings.provider === item.id }"
          @click="chooseProvider(item.id)"
        >
          <span class="provider-name">{{ item.label }}</span>
          <span class="provider-note">{{ item.id === 'auto' ? '免密钥 · 多接口竞速' : item.defaultModel }}</span>
        </button>
      </div>
      <p class="provider-detail">{{ providerInfo.note }}</p>

      <div v-if="isLlm" class="form-grid">
        <label class="field">
          <span>API Key</span>
          <div class="key-row">
            <input
              v-model="settings.apiKey"
              :type="showKey ? 'text' : 'password'"
              autocomplete="off"
              spellcheck="false"
              :placeholder="providerInfo.keyHint"
            />
            <button class="mini" type="button" @click="showKey = !showKey">{{ showKey ? '隐藏' : '显示' }}</button>
          </div>
        </label>
        <label class="field">
          <span>模型</span>
          <input v-model="settings.model" type="text" spellcheck="false" placeholder="模型名称" />
        </label>
        <label class="field wide">
          <span>Base URL</span>
          <input
            v-model="settings.baseUrl"
            type="text"
            spellcheck="false"
            placeholder="https://…/v1（OpenAI 兼容接口）"
          />
        </label>
        <label class="field wide">
          <span>翻译风格</span>
          <select v-model="settings.style">
            <option v-for="style in STYLES" :key="style.id" :value="style.id">
              {{ style.label }} — {{ style.description }}
            </option>
          </select>
        </label>
      </div>
      <div v-if="isLlm && providerInfo.docs" class="docs-row">
        <a :href="providerInfo.docs" target="_blank" rel="noreferrer">去服务商获取 API Key ↗</a>
        <button class="mini" type="button" :disabled="testing || !hasKey" @click="testConnection">
          {{ testing ? '测试中…' : '测试连接' }}
        </button>
        <span v-if="testResult" class="test-result" :class="{ bad: testResult.startsWith('连接失败') }">
          {{ testResult }}
        </span>
      </div>

      <label class="field glossary-field">
        <span>术语表 <em>{{ glossaryCount }} 条</em></span>
        <textarea
          v-model="settings.glossaryText"
          rows="3"
          spellcheck="false"
          placeholder="每行一条，例如：&#10;API = 接口&#10;Utiny = Utiny&#10;workflow = 工作流"
        ></textarea>
        <small>支持「原文 = 译文」「原文:译文」「原文 =&gt; 译文」；以 # 开头的是注释。术语会在翻译前后自动保护与还原。</small>
      </label>

      <div class="toggle-row">
        <label class="check">
          <input v-model="settings.autoTranslate" type="checkbox" />
          <span>停止输入 0.9 秒后自动翻译</span>
        </label>
        <label class="check">
          <input v-model="settings.rememberKey" type="checkbox" />
          <span>在本机记住 API Key</span>
        </label>
        <span class="privacy">密钥仅存于本机浏览器，只发往所选服务商，不经过本站服务器。</span>
      </div>
      <div class="cache-row">
        <span>翻译缓存 {{ cacheSize }} 条 · 相同文本与设置直接返回，不消耗请求</span>
        <button class="mini danger" type="button" @click="resetCache">清除缓存</button>
      </div>
    </section>

    <section class="trans-card glass">
      <div class="langbar">
        <div class="lang-group">
          <label for="source-lang">源语言</label>
          <select id="source-lang" v-model="settings.source">
            <option v-for="lang in SOURCE_LANGUAGES" :key="lang.code" :value="lang.code">
              {{ lang.label }} · {{ lang.native }}
            </option>
          </select>
          <button
            v-if="detection && settings.source === 'auto'"
            class="detect-chip"
            type="button"
            @click="applyDetection"
          >
            识别为 {{ detection.label }} · 采用
          </button>
          <span v-else-if="detection" class="detect-static">本地识别：{{ detection.label }}</span>
        </div>

        <button class="swap" type="button" title="交换语言与文本" @click="swap">⇄</button>

        <div class="lang-group right">
          <label for="target-lang">目标语言</label>
          <select id="target-lang" v-model="settings.target">
            <option v-for="lang in TARGET_LANGUAGES" :key="lang.code" :value="lang.code">
              {{ lang.label }} · {{ lang.native }}
            </option>
          </select>
        </div>
      </div>

      <div class="quick-row">
        <span>常用方向</span>
        <button
          v-for="pair in QUICK_PAIRS"
          :key="pair.label"
          class="quick"
          :class="{ on: settings.source === pair.source && settings.target === pair.target }"
          type="button"
          @click="quickPair(pair.source, pair.target)"
        >
          {{ pair.label }}
        </button>
      </div>

      <div class="panes">
        <div class="pane">
          <div class="pane-head">
            <span class="pane-label">原文</span>
            <div class="pane-tools">
              <input
                ref="fileInput"
                class="visually-hidden"
                type="file"
                accept=".txt,.md,.srt,.vtt,.csv,.jsonl"
                @change="importFile"
              />
              <button class="mini" type="button" @click="fileInput?.click()">导入文件</button>
              <button class="mini" type="button" @click="fillExample">示例</button>
              <button class="mini" type="button" @click="copyText(input, '原文')">复制</button>
              <button class="mini" type="button" @click="input = ''">清空</button>
            </div>
          </div>
          <textarea
            ref="sourceTextarea"
            v-model="input"
            spellcheck="false"
            placeholder="在这里粘贴或输入要翻译的文本…"
            @keydown="onShortcut"
          ></textarea>
          <div class="pane-foot">
            <span>{{ inputStats.chars }} 字符 · {{ inputStats.lines }} 行 · ≈ {{ inputStats.tokens }} tokens</span>
            <span>{{ quotaHint }}</span>
          </div>
        </div>

        <div class="pane">
          <div class="pane-head">
            <span class="pane-label">译文</span>
            <div class="pane-tools">
              <span v-if="running" class="streaming"><i></i>生成中</span>
              <button class="mini star" :class="{ on: starred }" type="button" :title="starred ? '取消收藏' : '收藏这句'" @click="toggleStar">
                {{ starred ? '★' : '☆' }}
              </button>
              <button class="mini" type="button" @click="copyText(output, '译文')">复制</button>
              <button class="mini" type="button" @click="download">下载</button>
              <button class="mini" type="button" @click="speaking ? stopSpeak() : speak(output, settings.target)">
                {{ speaking ? '停止' : '朗读' }}
              </button>
            </div>
          </div>
          <textarea
            v-model="output"
            spellcheck="false"
            placeholder="译文会显示在这里，可直接修改后复制导出…"
            @keydown="onShortcut"
          ></textarea>
          <div class="pane-foot">
            <span>
              {{ outputStats.chars }} 字符 · {{ outputStats.lines }} 行
              <b v-if="result?.cached" class="cached-tag">缓存命中</b>
            </span>
            <span v-if="result">
              {{ result.engineLabel }} · {{ (result.elapsedMs / 1000).toFixed(1) }}s
              <template v-if="result.chunks > 1"> · {{ result.chunks }} 段</template>
              <template v-if="result.glossaryHits"> · 术语 {{ result.glossaryHits }} 条</template>
              <template v-if="result.structuredHits"> · 结构行 {{ result.structuredHits }} 处</template>
            </span>
            <span v-else>等待翻译</span>
          </div>
        </div>
      </div>

      <div class="actionbar">
        <button class="btn primary" type="button" :disabled="!canTranslate && !running" @click="running ? stop() : runTranslate()">
          {{ running ? '停止翻译' : '开始翻译' }}
          <kbd>{{ running ? 'ESC' : 'Ctrl + ↵' }}</kbd>
        </button>
        <label class="check compact">
          <input v-model="settings.autoTranslate" type="checkbox" />
          <span>自动翻译</span>
        </label>
        <span class="grow"></span>
        <span v-if="costHint" class="cost-text" title="按参考单价估算，以服务商账单为准">{{ costHint }}</span>
        <span v-if="result?.warning" class="warn-text">{{ result.warning }}</span>
        <span v-if="isLlm && !hasKey" class="warn-text">当前引擎需要 API Key</span>
        <template v-else-if="error">
          <span class="error-text">{{ error }}</span>
          <button class="mini" type="button" @click="runTranslate()">重试</button>
        </template>
      </div>
    </section>

    <section class="extras glass">
      <div class="tabs">
        <button type="button" :class="{ on: tab === 'lines' }" @click="tab = 'lines'">逐行对照</button>
        <button type="button" :class="{ on: tab === 'saved' }" @click="tab = 'saved'">
          收藏句库 <em v-if="saved.length">{{ saved.length }}</em>
        </button>
        <button type="button" :class="{ on: tab === 'history' }" @click="tab = 'history'">
          历史记录 <em v-if="history.length">{{ history.length }}</em>
        </button>
        <button type="button" :class="{ on: tab === 'help' }" @click="tab = 'help'">使用说明</button>
      </div>

      <div v-if="tab === 'lines'" class="lines">
        <div v-if="!linePairs.length" class="empty">翻译后，这里会按行对齐显示原文与译文。</div>
        <template v-else>
          <div class="line-head"><span>原文</span><span>译文</span></div>
          <div v-for="row in linePairs" :key="row.index" class="line-row">
            <span>{{ row.source || '—' }}</span>
            <span>{{ row.target || '—' }}</span>
          </div>
        </template>
      </div>

      <div v-else-if="tab === 'saved'" class="saved">
        <div class="history-head">
          <input
            v-model="savedQuery"
            class="saved-search"
            type="search"
            placeholder="搜索收藏的原文或译文…"
          />
          <span class="saved-actions">
            <button class="mini" type="button" @click="exportSaved">导出</button>
            <button class="mini danger" type="button" @click="clearSaved">清空</button>
          </span>
        </div>
        <div v-if="!filteredSaved.length" class="empty">
          {{ saved.length ? '没有匹配的收藏。' : '点译文面板的 ☆，把常用句子收藏到这里。' }}
        </div>
        <div v-for="entry in filteredSaved" :key="entry.id" class="history-row">
          <button class="history-main" type="button" @click="restoreSaved(entry)">
            <span class="history-time">
              {{ formatTime(entry.createdAt) }} · {{ languageLabel(entry.source) }} → {{ languageLabel(entry.target) }}
            </span>
            <span class="history-text">{{ snippet(entry.sourceText) }}</span>
            <span class="history-text target">{{ snippet(entry.targetText) }}</span>
          </button>
          <button class="icon-btn" type="button" title="删除" @click="removeSavedEntry(entry.id)">×</button>
        </div>
      </div>

      <div v-else-if="tab === 'history'" class="history">
        <div class="history-head">
          <span>最近 {{ history.length }} 条，只保存在本机</span>
          <button v-if="history.length" class="mini danger" type="button" @click="clearHistory">清空全部</button>
        </div>
        <div v-if="!history.length" class="empty">还没有翻译记录。</div>
        <div v-for="entry in history" :key="entry.id" class="history-row">
          <button class="history-main" type="button" @click="restoreHistory(entry)">
            <span class="history-time">{{ formatTime(entry.createdAt) }} · {{ entry.engineLabel }}</span>
            <span class="history-text">{{ snippet(entry.sourceText) }}</span>
            <span class="history-text target">{{ snippet(entry.targetText) }}</span>
          </button>
          <button class="icon-btn" type="button" title="删除" @click="removeHistory(entry.id)">×</button>
        </div>
      </div>

      <div v-else class="help">
        <div class="help-col">
          <h3>怎么用</h3>
          <p>选好源语言和目标语言（默认自动识别 → 简体中文），输入文本后点「开始翻译」。按 <kbd>Ctrl / ⌘ + Enter</kbd> 可直接翻译；开启自动翻译后会边打字边出结果。</p>
          <h3>长文本与格式</h3>
          <p>空行、换行、项目符号、Markdown 与代码块会尽量保留。超长文本自动按句切段，免费引擎单次上限 6,000 字符，大模型 20,000 字符。</p>
          <h3>导入文件与字幕</h3>
          <p>点「导入文件」可读入 txt / md / csv / jsonl / srt / vtt（单文件不超过 1MB）。SRT 与 VTT 的时间轴、序号行会被自动保护，翻译后原样还原。</p>
        </div>
        <div class="help-col">
          <h3>两种引擎</h3>
          <p><b>免费公共引擎</b>：Google / MyMemory / LibreTranslate 多接口竞速，无需密钥，适合日常短文本；可用性受网络与配额影响。</p>
          <p><b>自带密钥引擎</b>：DeepSeek / 通义 / 智谱 / OpenAI 及任意兼容接口，支持 9 种翻译风格与术语表，流式出字，质量接近专业翻译软件。密钥只存在本机。</p>
          <h3>术语表</h3>
          <p>在「引擎设置」里写 <code>原文 = 译文</code>，翻译时原文会被占位符保护，译文再还原成你指定的说法，适合品牌名与行业词。</p>
          <h3>收藏与缓存</h3>
          <p>点译文旁的 ☆ 把常用句子存进「收藏句库」，支持搜索、回填与导出。相同文本与设置的翻译会命中本机缓存，不重复消耗请求；费用估算按参考单价计算，以服务商账单为准。</p>
        </div>
      </div>
    </section>

    <div v-if="toast" class="toast">{{ toast }}</div>
  </main>
</template>

<style scoped>
.page {
  max-width: 1240px;
  margin: 0 auto;
  padding: 26px 28px 72px;
  color: var(--text);
  font-family: var(--font-body);
}

.head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 18px;
  margin-bottom: 20px;
}

h1 {
  font-size: 23px;
  margin: 0 0 6px;
  letter-spacing: -0.02em;
}

.sub {
  margin: 0;
  font-size: 13px;
  color: var(--text-dim);
}

.head-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  flex: none;
}

.engine-tag {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 6px 11px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  color: var(--success);
  background: var(--success-tint);
  white-space: nowrap;
}

.engine-tag i {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}

.engine-tag.pro {
  color: var(--signal);
  background: var(--signal-tint);
}

.glass {
  background: var(--glass);
  border: 1px solid var(--glass-border);
  border-radius: 16px;
  box-shadow: var(--raised);
  backdrop-filter: blur(18px) saturate(1.3);
  -webkit-backdrop-filter: blur(18px) saturate(1.3);
}

button,
select,
input,
textarea {
  font-family: var(--font-body);
  color: var(--text);
}

button,
select {
  cursor: pointer;
}

.btn {
  padding: 8px 14px;
  border: 1px solid var(--border);
  border-radius: 9px;
  background: var(--glass-strong);
  box-shadow: var(--raised-sm);
  font-size: 12px;
  font-weight: 600;
  transition: transform 0.15s ease, box-shadow 0.15s ease;
}

.btn:hover {
  transform: translateY(-1px);
}

.btn:active {
  transform: translateY(0);
  box-shadow: var(--pressed);
}

.btn.primary {
  display: inline-flex;
  align-items: center;
  gap: 12px;
  color: var(--on-signal);
  background: var(--signal);
  border-color: var(--signal);
  padding: 10px 18px;
  font-size: 13px;
}

.btn.primary:disabled {
  opacity: 0.5;
  cursor: not-allowed;
  transform: none;
}

kbd {
  font-family: var(--font-mono);
  font-size: 10px;
  opacity: 0.75;
  padding: 2px 5px;
  border-radius: 5px;
  border: 1px solid currentColor;
}

.mini {
  padding: 4px 9px;
  border: 1px solid transparent;
  border-radius: 7px;
  background: transparent;
  color: var(--text-dim);
  font-size: 11px;
}

.mini:hover {
  background: var(--signal-tint);
  color: var(--signal);
}

.mini:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.mini.danger:hover {
  background: var(--danger-tint);
  color: var(--danger);
}

.icon-btn {
  width: 26px;
  height: 26px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--text-muted);
  font-size: 18px;
  line-height: 1;
}

.icon-btn:hover {
  background: var(--danger-tint);
  color: var(--danger);
}

/* ── 设置区 ───────────────────────────────────────── */
.settings {
  padding: 18px 20px 20px;
  margin-bottom: 16px;
}

.settings-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12px;
}

.settings-head h2 {
  margin: 0 0 4px;
  font-size: 15px;
}

.settings-head p {
  margin: 0 0 14px;
  font-size: 12px;
  color: var(--text-muted);
}

.provider-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(158px, 1fr));
  gap: 8px;
}

.provider-card {
  display: flex;
  flex-direction: column;
  gap: 3px;
  text-align: left;
  padding: 9px 11px;
  border-radius: 10px;
  border: 1px solid var(--border);
  background: var(--glass-soft);
  box-shadow: var(--raised-sm);
}

.provider-card.on {
  border-color: var(--signal-border);
  background: var(--signal-tint);
}

.provider-name {
  font-size: 12px;
  font-weight: 600;
}

.provider-note {
  font-family: var(--font-mono);
  font-size: 10px;
  color: var(--text-muted);
}

.provider-detail {
  margin: 10px 0 14px;
  font-size: 11px;
  color: var(--text-muted);
}

.form-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 11px;
  font-weight: 600;
  color: var(--text-dim);
}

.field.wide {
  grid-column: 1 / -1;
}

.field em {
  font-style: normal;
  color: var(--signal);
}

.field small {
  font-weight: 400;
  color: var(--text-muted);
  line-height: 1.6;
}

.field input,
.field select,
.field textarea {
  width: 100%;
  padding: 8px 11px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.58);
  font-size: 12px;
  outline: none;
}

.field input:focus,
.field select:focus,
.field textarea:focus {
  border-color: var(--signal-border);
  box-shadow: 0 0 0 3px var(--signal-tint);
}

.key-row {
  display: flex;
  gap: 6px;
}

.key-row input {
  flex: 1;
  font-family: var(--font-mono);
}

.key-row .mini {
  flex: none;
  border-color: var(--border);
}

.docs-row {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 10px 0 14px;
  flex-wrap: wrap;
  font-size: 11px;
}

.docs-row a {
  color: var(--signal);
  text-decoration: none;
}

.docs-row a:hover {
  text-decoration: underline;
}

.docs-row .mini {
  border: 1px solid var(--border);
  border-radius: 7px;
}

.test-result {
  color: var(--success);
  overflow-wrap: anywhere;
}

.test-result.bad {
  color: var(--danger);
}

.glossary-field textarea {
  resize: vertical;
  min-height: 66px;
  line-height: 1.6;
}

.toggle-row {
  display: flex;
  align-items: center;
  gap: 18px;
  margin-top: 14px;
  flex-wrap: wrap;
}

.check {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: 11px;
  color: var(--text-dim);
  cursor: pointer;
}

.check input {
  accent-color: var(--signal);
}

.privacy {
  margin-left: auto;
  font-size: 10px;
  color: var(--text-faint);
}

/* ── 翻译主区 ─────────────────────────────────────── */
.trans-card {
  padding: 16px 18px 14px;
}

.langbar {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 14px;
}

.lang-group {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1;
  min-width: 0;
}

.lang-group.right {
  justify-content: flex-end;
}

.lang-group label {
  font-size: 11px;
  color: var(--text-muted);
  flex: none;
}

.lang-group select {
  min-width: 168px;
  max-width: 260px;
  padding: 7px 10px;
  border: 1px solid var(--border);
  border-radius: 9px;
  background: var(--glass-strong);
  box-shadow: var(--raised-sm);
  font-size: 12px;
  outline: none;
}

.detect-chip {
  padding: 5px 9px;
  border: 1px solid var(--signal-border);
  border-radius: 999px;
  background: var(--signal-tint);
  color: var(--signal);
  font-size: 10px;
  white-space: nowrap;
}

.detect-static {
  font-size: 10px;
  color: var(--text-faint);
  white-space: nowrap;
}

.swap {
  flex: none;
  width: 34px;
  height: 34px;
  border: 1px solid var(--border);
  border-radius: 50%;
  background: var(--glass-strong);
  box-shadow: var(--raised-sm);
  color: var(--signal);
  font-size: 17px;
  line-height: 1;
}

.swap:hover {
  background: var(--signal-tint);
}

.swap:active {
  box-shadow: var(--pressed);
}

.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

.quick-row {
  display: flex;
  align-items: center;
  gap: 7px;
  margin: -4px 0 12px;
  flex-wrap: wrap;
}

.quick-row > span {
  font-size: 10px;
  color: var(--text-faint);
}

.quick {
  padding: 4px 10px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--glass-soft);
  color: var(--text-dim);
  font-size: 10px;
  box-shadow: var(--raised-sm);
}

.quick:hover {
  color: var(--signal);
  border-color: var(--signal-border);
}

.quick.on {
  background: var(--signal-tint);
  color: var(--signal);
  border-color: var(--signal-border);
}

.mini.star {
  font-size: 15px;
  line-height: 1;
  color: var(--warn);
}

.mini.star.on {
  color: var(--signal);
}

.cached-tag {
  margin-left: 6px;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--signal-tint);
  color: var(--signal);
  font-size: 9px;
  font-weight: 600;
}

.cost-text {
  font-family: var(--font-mono);
  font-size: 10px;
  color: var(--text-muted);
}

.saved-search {
  flex: 1;
  min-width: 180px;
  padding: 7px 11px;
  border: 1px solid var(--border);
  border-radius: 9px;
  background: var(--glass-strong);
  font-size: 12px;
  outline: none;
}

.saved-actions {
  display: flex;
  gap: 4px;
}

.cache-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px dashed var(--border);
  font-size: 11px;
  color: var(--text-muted);
}

.panes {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 14px;
}

.pane {
  display: flex;
  flex-direction: column;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.34);
  padding: 10px 10px 8px;
  min-width: 0;
}

.pane-head,
.pane-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.pane-head {
  min-height: 26px;
  margin-bottom: 6px;
}

.pane-label {
  font-size: 11px;
  font-weight: 700;
  color: var(--text-dim);
  letter-spacing: 0.04em;
}

.pane-tools {
  display: flex;
  align-items: center;
  gap: 2px;
}

.streaming {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 10px;
  color: var(--signal);
}

.streaming i {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: currentColor;
  animation: blink 1s ease-in-out infinite;
}

@keyframes blink {
  50% { opacity: 0.25; }
}

.pane textarea {
  width: 100%;
  min-height: 330px;
  resize: vertical;
  padding: 14px;
  border: 1px solid var(--border);
  border-radius: 9px;
  background: rgba(255, 255, 255, 0.52);
  font-size: 14px;
  line-height: 1.8;
  outline: none;
  transition: box-shadow 0.18s ease, border-color 0.18s ease;
}

.pane textarea:focus {
  border-color: var(--signal-border);
  box-shadow: 0 0 0 3px var(--signal-tint);
}

.pane textarea::placeholder {
  color: var(--text-faint);
}

.pane-foot {
  padding: 8px 2px 0;
  font-family: var(--font-mono);
  font-size: 10px;
  color: var(--text-muted);
  flex-wrap: wrap;
}

.actionbar {
  display: flex;
  align-items: center;
  gap: 14px;
  margin-top: 14px;
  flex-wrap: wrap;
}

.grow {
  flex: 1;
}

.check.compact {
  font-size: 11px;
}

.warn-text {
  font-size: 11px;
  color: var(--warn);
}

.error-text {
  font-size: 11px;
  color: var(--danger);
  max-width: 72%;
  text-align: right;
}

/* ── 下方标签页 ───────────────────────────────────── */
.extras {
  margin-top: 16px;
  padding: 0 18px 16px;
}

.tabs {
  display: flex;
  gap: 4px;
  border-bottom: 1px solid var(--border);
  margin-bottom: 12px;
}

.tabs button {
  padding: 11px 14px;
  border: none;
  border-bottom: 2px solid transparent;
  background: transparent;
  font-size: 12px;
  color: var(--text-muted);
}

.tabs button.on {
  color: var(--signal);
  border-bottom-color: var(--signal);
  font-weight: 700;
}

.tabs em {
  font-style: normal;
  font-family: var(--font-mono);
  font-size: 10px;
  padding: 1px 5px;
  border-radius: 999px;
  background: var(--signal-tint);
}

.empty {
  padding: 28px 12px;
  text-align: center;
  font-size: 12px;
  color: var(--text-faint);
}

.line-head,
.line-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;
}

.line-head {
  font-size: 10px;
  font-weight: 700;
  color: var(--text-muted);
  padding: 0 10px 8px;
}

.line-row {
  padding: 9px 10px;
  border-top: 1px dashed var(--border);
  font-size: 12px;
  line-height: 1.7;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.line-row span:last-child {
  color: var(--signal);
}

.history-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 11px;
  color: var(--text-muted);
  margin-bottom: 6px;
}

.history-row {
  display: flex;
  align-items: stretch;
  gap: 8px;
  border-top: 1px dashed var(--border);
}

.history-main {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 3px;
  text-align: left;
  padding: 9px 4px;
  border: none;
  background: transparent;
  box-shadow: none;
  font-family: inherit;
  cursor: pointer;
  min-width: 0;
}

.history-main:hover {
  background: rgba(255, 255, 255, 0.28);
}

.history-time {
  font-family: var(--font-mono);
  font-size: 10px;
  color: var(--text-faint);
}

.history-text {
  font-size: 12px;
  color: var(--text-dim);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.history-text.target {
  color: var(--signal);
}

.icon-btn {
  flex: none;
  width: 26px;
  align-self: center;
  border: none;
  background: transparent;
  box-shadow: none;
  color: var(--text-faint);
  font-size: 18px;
  cursor: pointer;
}

.icon-btn:hover {
  color: var(--danger);
}

.help {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 28px;
  font-size: 12px;
  line-height: 1.8;
  color: var(--text-dim);
}

.help h3 {
  margin: 4px 0 6px;
  font-size: 12px;
  color: var(--text);
}

.help p {
  margin: 0 0 12px;
}

.help code,
.help kbd {
  font-family: var(--font-mono);
  font-size: 11px;
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.6);
  border: 1px solid var(--border);
}

.toast {
  position: fixed;
  right: 28px;
  bottom: 26px;
  z-index: 40;
  padding: 10px 16px;
  border-radius: 10px;
  background: var(--signal);
  color: var(--on-signal);
  font-size: 12px;
  box-shadow: 0 10px 30px rgba(44, 122, 123, 0.28);
}

@media (max-width: 980px) {
  .panes,
  .help,
  .form-grid {
    grid-template-columns: 1fr;
  }
  .field.wide {
    grid-column: auto;
  }
  .pane textarea {
    min-height: 260px;
  }
  .privacy {
    margin-left: 0;
  }
}

@media (max-width: 680px) {
  .page {
    padding: 20px 14px 60px;
  }
  .head {
    flex-direction: column;
  }
  .langbar {
    flex-wrap: wrap;
  }
  .lang-group {
    flex: 1 1 100%;
  }
  .lang-group select {
    min-width: 0;
    flex: 1;
  }
  .swap {
    margin-left: auto;
  }
  .line-head,
  .line-row {
    grid-template-columns: 1fr;
    gap: 4px;
  }
  .line-head span:last-child {
    display: none;
  }
  .error-text {
    max-width: 100%;
    text-align: left;
  }
}
</style>
