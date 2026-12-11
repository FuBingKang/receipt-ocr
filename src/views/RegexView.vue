<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { CHEAT_SHEETS } from '../regex/cheatsheet';
import {
  DEFAULT_FLAGS,
  FLAG_INFO,
  FLAG_KEYS,
  flagsToString,
  stringToFlags,
  toggleFlag,
} from '../regex/flags';
import { buildSegments, detectRisk, toRegexLiteral } from '../regex/engine';
import { explainPattern } from '../regex/explain';
import { REGEX_PRESETS } from '../regex/presets';
import { runRegex } from '../regex/runner';
import type {
  FlagKey,
  MatchOutcome,
  RegexError,
  RegexFlags,
  ReplaceOutcome,
  RunRequest,
} from '../regex/types';

const STORAGE_KEY = 'utiny:regex:v1';

const INITIAL_PATTERN = String.raw`(?<user>[\w.+-]+)@(?<domain>[\w-]+(?:\.[\w-]+)+)`;
const INITIAL_TEXT = `团队邮箱：dev@utiny.dev、support.team@example.com.cn
无效写法：name@@site、@nohost.com
再来一个 hello_world+tag@mail.example.org`;
const INITIAL_REPLACEMENT = '[$<user> → $<domain>]';

const pattern = ref(INITIAL_PATTERN);
const flags = reactive<RegexFlags>({ ...DEFAULT_FLAGS });
const text = ref(INITIAL_TEXT);
const replacement = ref(INITIAL_REPLACEMENT);
const forceGlobalReplace = ref(false);
const literalDollar = ref(false);
const tab = ref<'matches' | 'replace' | 'explain' | 'cheats'>('matches');
const presetIndex = ref(-1);

const matchOutcome = ref<MatchOutcome | null>(null);
const replaceOutcome = ref<ReplaceOutcome | null>(null);
const running = ref(false);
const timedOut = ref(false);
const selectedMatch = ref(-1);
const shownFlag = ref<FlagKey>('g');

const patternEl = ref<HTMLInputElement | null>(null);
const textEl = ref<HTMLTextAreaElement | null>(null);
const mirrorEl = ref<HTMLPreElement | null>(null);
const toast = ref('');

const flagString = computed(() => flagsToString(flags));
const literal = computed(() => toRegexLiteral(pattern.value, flagString.value));
const result = computed(() => (matchOutcome.value?.ok ? matchOutcome.value.result : null));
const matches = computed(() => result.value?.matches ?? []);
const replaceResult = computed(() =>
  replaceOutcome.value?.ok ? replaceOutcome.value.result : null,
);
const segments = computed(() => buildSegments(text.value, matches.value));
const explanation = computed(() => explainPattern(pattern.value));
const risks = computed(() => detectRisk(pattern.value));

const compileError = computed<RegexError | null>(() => {
  if (timedOut.value) {
    return {
      message: '执行超时，已停止本次匹配',
      raw: 'Worker timeout',
      hint: '表达式可能存在灾难性回溯。请减少嵌套量词、缩短测试文本，或改用更具体的模式。',
    };
  }
  if (matchOutcome.value && !matchOutcome.value.ok) return matchOutcome.value.error;
  return null;
});
const replaceError = computed(() =>
  replaceOutcome.value && !replaceOutcome.value.ok ? replaceOutcome.value.error : null,
);

const textStats = computed(() => ({
  lines: text.value ? text.value.split('\n').length : 0,
  chars: text.value.length,
}));
const totalGroups = computed(() => matches.value.reduce((sum, match) => sum + match.groups.length, 0));

const warnings = computed(() => {
  const list: string[] = [];
  if (!pattern.value) list.push('模式为空时会匹配每个位置，通常应先写下要查找的内容。');
  if (result.value?.autoGlobal) {
    list.push('未开启 g 标志：为了让结果更完整，匹配列表已自动按全局模式查找；替换仍按原标志执行。');
  }
  if (result.value?.truncated) {
    list.push(`匹配超过 2000 条，仅展示前 2000 条。建议缩小模式范围或分段测试。`);
  }
  if (result.value?.zeroLengthCount) {
    list.push(`包含 ${result.value.zeroLengthCount} 处零宽匹配（例如 ^、$、\\b），它们在文本中不占用字符。`);
  }
  if (flags.y) {
    list.push('y 是粘连标志：每次匹配必须紧接上一次结束位置，一旦断开就停止。');
  }
  if (!flags.d) list.push('未开启 d 标志：捕获组位置不可用，文本中只高亮整体匹配。');
  if (!flagString.value.includes('g') && tab.value === 'replace') {
    list.push('当前未开启 g：原生替换只会处理第一处；可开启 g 或勾选「强制全局替换」。');
  }
  return list;
});

let debounceTimer: ReturnType<typeof setTimeout> | undefined;
let toastTimer: ReturnType<typeof setTimeout> | undefined;
let runSeq = 0;

function showToast(message: string): void {
  toast.value = message;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toast.value = ''), 1800);
}

function scheduleRun(delay = 120): void {
  if (debounceTimer) clearTimeout(debounceTimer);
  matchOutcome.value = null;
  replaceOutcome.value = null;
  timedOut.value = false;
  debounceTimer = setTimeout(() => void run(), delay);
}

async function run(): Promise<void> {
  const seq = ++runSeq;
  running.value = true;
  const request: RunRequest = {
    pattern: pattern.value,
    flags: flagString.value,
    text: text.value,
    replacement: replacement.value,
    matchOptions: { maxMatches: 2000 },
    replaceOptions: {
      forceGlobal: forceGlobalReplace.value,
      literalDollar: literalDollar.value,
    },
  };
  const { response, error, timeout } = await runRegex(request, 1500);
  if (seq !== runSeq) return;
  running.value = false;
  timedOut.value = Boolean(timeout);
  if (response) {
    matchOutcome.value = response.match;
    replaceOutcome.value = response.replace;
  } else if (error) {
    matchOutcome.value = { ok: false, error };
    replaceOutcome.value = null;
  }
  selectedMatch.value = -1;
}

watch(
  [pattern, flags, text, replacement, forceGlobalReplace, literalDollar],
  () => scheduleRun(),
  { deep: true, flush: 'sync' },
);

watch(
  [pattern, flags, text, replacement, forceGlobalReplace, literalDollar],
  () => {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          pattern: pattern.value,
          flags: { ...flags },
          text: text.value,
          replacement: replacement.value,
          forceGlobal: forceGlobalReplace.value,
          literalDollar: literalDollar.value,
        }),
      );
    } catch {
      // 隐私模式下存储不可用，忽略
    }
  },
  { deep: true },
);

onMounted(() => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw) as Record<string, unknown>;
    if (typeof saved.pattern === 'string') pattern.value = saved.pattern;
    if (typeof saved.text === 'string') text.value = saved.text;
    if (typeof saved.replacement === 'string') replacement.value = saved.replacement;
    if (typeof saved.forceGlobal === 'boolean') forceGlobalReplace.value = saved.forceGlobal;
    if (typeof saved.literalDollar === 'boolean') literalDollar.value = saved.literalDollar;
    if (saved.flags && typeof saved.flags === 'object') {
      const stored = saved.flags as Record<string, unknown>;
      const next = stringToFlags('');
      for (const key of FLAG_KEYS) {
        if (typeof stored[key] === 'boolean') next[key] = stored[key] as boolean;
      }
      Object.assign(flags, next);
    }
  } catch {
    // 存储内容损坏时按默认状态启动
  }
  void run();
});

onBeforeUnmount(() => {
  if (debounceTimer) clearTimeout(debounceTimer);
  if (toastTimer) clearTimeout(toastTimer);
});

function applyPreset(): void {
  const preset = REGEX_PRESETS[presetIndex.value];
  if (!preset) return;
  pattern.value = preset.pattern;
  Object.assign(flags, stringToFlags(preset.flags));
  text.value = preset.text;
  replacement.value = '';
  tab.value = 'matches';
  scheduleRun(0);
  showToast(`已载入「${preset.name}」：${preset.note}`);
}

function fillSample(): void {
  pattern.value = INITIAL_PATTERN;
  Object.assign(flags, { ...DEFAULT_FLAGS });
  text.value = INITIAL_TEXT;
  replacement.value = INITIAL_REPLACEMENT;
  tab.value = 'matches';
  presetIndex.value = -1;
  scheduleRun(0);
  showToast('已填充示例');
}

function clearAll(): void {
  pattern.value = '';
  text.value = '';
  replacement.value = '';
  presetIndex.value = -1;
  selectedMatch.value = -1;
  tab.value = 'matches';
  scheduleRun(0);
}

function onFlagClick(key: FlagKey): void {
  Object.assign(flags, toggleFlag(flags, key));
}

async function copy(value: string, label: string): Promise<void> {
  if (!value) {
    showToast('没有可复制的内容');
    return;
  }
  try {
    await navigator.clipboard.writeText(value);
    showToast(`已复制${label}`);
  } catch {
    showToast('复制失败，请检查剪贴板权限');
  }
}

function display(value: string | undefined): string {
  if (value === undefined) return 'undefined';
  if (value === '') return '（空）';
  const shown = value.replace(/\n/g, '⏎').replace(/\t/g, '⇥');
  return shown.length > 140 ? `${shown.slice(0, 140)}…` : shown;
}

function focusMatch(index: number): void {
  selectedMatch.value = index;
  const match = matches.value[index];
  const el = textEl.value;
  if (!match || !el) return;
  el.focus();
  el.setSelectionRange(match.index, match.end);
  const before = el.value.slice(0, match.index);
  const line = before.split('\n').length;
  el.scrollTop = Math.max(0, (line - 4) * 20);
  void nextTick(syncScroll);
}

function syncScroll(): void {
  if (!textEl.value || !mirrorEl.value) return;
  mirrorEl.value.scrollTop = textEl.value.scrollTop;
  mirrorEl.value.scrollLeft = textEl.value.scrollLeft;
}

function onShortcut(event: KeyboardEvent): void {
  if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
    event.preventDefault();
    if (debounceTimer) clearTimeout(debounceTimer);
    void run();
  }
}

function copyMatchesJson(): void {
  void copy(
    JSON.stringify(
      matches.value.map((match) => ({
        index: match.index,
        end: match.end,
        line: match.line,
        column: match.column,
        value: match.value,
        groups: match.groups,
      })),
      null,
      2,
    ),
    '匹配结果 JSON',
  );
}

function copyMatchesCsv(): void {
  const cell = (value: string) => `"${value.replace(/"/g, '""')}"`;
  const rows = [
    '序号,起点,终点,行,列,完整匹配,捕获组',
    ...matches.value.map((match, index) =>
      [
        index + 1,
        match.index,
        match.end,
        match.line,
        match.column,
        cell(match.value),
        cell(JSON.stringify(match.groups)),
      ].join(','),
    ),
  ];
  void copy(rows.join('\n'), '匹配结果 CSV');
}

function downloadMatches(): void {
  if (!matches.value.length) {
    showToast('没有可导出的匹配');
    return;
  }
  const body = JSON.stringify(
    { pattern: pattern.value, flags: flagString.value, matches: matches.value },
    null,
    2,
  );
  const url = URL.createObjectURL(new Blob([body], { type: 'application/json;charset=utf-8' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'regex-matches.json';
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast('已下载匹配结果');
}
</script>

<template>
  <main class="page">
    <header class="head">
      <div>
        <h1>正则测试</h1>
        <p class="sub">实时匹配、分组捕获、替换预览、结构解析与语法速查 —— 全部在本地浏览器完成。</p>
      </div>
      <span class="local-tag">本地运行 · 超时自动终止</span>
    </header>

    <section class="pattern-card">
      <div class="pattern-bar">
        <span class="slash">/</span>
        <input
          ref="patternEl"
          v-model="pattern"
          class="pattern-input"
          type="text"
          spellcheck="false"
          autocomplete="off"
          placeholder="输入正则表达式，例如 (?<name>\w+)"
          @keydown="onShortcut"
        />
        <span class="slash">/{{ flagString }}</span>
        <button class="primary" type="button" @click="run">立即运行</button>
      </div>
      <div class="flag-row">
        <button
          v-for="key in FLAG_KEYS"
          :key="key"
          type="button"
          class="flag-chip"
          :class="{ on: flags[key] }"
          :title="FLAG_INFO[key].detail"
          @mouseenter="shownFlag = key"
          @click="onFlagClick(key)"
        >
          {{ FLAG_INFO[key].label }}
        </button>
        <span class="flag-detail">{{ FLAG_INFO[shownFlag].detail }}</span>
      </div>
      <div class="pattern-tools">
        <select v-model.number="presetIndex" @change="applyPreset">
          <option :value="-1">常用表达式…</option>
          <option v-for="(preset, index) in REGEX_PRESETS" :key="preset.name" :value="index">
            {{ preset.name }}
          </option>
        </select>
        <button type="button" @click="fillSample">填充示例</button>
        <button type="button" @click="clearAll">清空</button>
        <span class="divider"></span>
        <button type="button" @click="copy(literal, '正则字面量')">复制 /pattern/flags</button>
        <button type="button" @click="copyMatchesJson">复制 JSON</button>
        <button type="button" @click="copyMatchesCsv">复制 CSV</button>
        <button type="button" @click="downloadMatches">下载 JSON</button>
        <span class="pattern-literal">{{ literal }}</span>
      </div>
    </section>

    <section class="editor-card">
      <div class="pane-head">
        <strong>测试文本</strong>
        <span>{{ textStats.chars }} 字符 · {{ textStats.lines }} 行 · 黄色为整体匹配，青色为捕获组</span>
      </div>
      <div class="editor">
        <pre ref="mirrorEl" class="mirror" aria-hidden="true"><span
          v-for="(segment, index) in segments"
          :key="index"
          :class="segment.kind === 'plain' ? '' : segment.kind === 'group' ? 'hl-group' : 'hl-match'"
        >{{ segment.text }}</span></pre>
        <textarea
          ref="textEl"
          v-model="text"
          class="text-input"
          spellcheck="false"
          placeholder="在这里粘贴测试文本，或点「填充示例」…"
          @scroll="syncScroll"
          @keydown="onShortcut"
        ></textarea>
      </div>
      <div class="pane-foot">Ctrl/⌘ + Enter 立即运行 · 点击右侧匹配项可定位到文本中的位置</div>
    </section>

    <div class="statusbar">
      <span class="pill" :class="compileError ? 'bad' : running ? 'busy' : 'ok'">
        {{ compileError ? '表达式错误' : running ? '匹配中…' : result ? '匹配成功' : '等待输入' }}
      </span>
      <span v-if="result">{{ result.count }} 处匹配</span>
      <span v-if="result">{{ totalGroups }} 个捕获组</span>
      <span v-if="result">{{ result.elapsedMs.toFixed(2) }} ms</span>
      <span>{{ flagString ? `标志 ${flagString}` : '未启用标志' }}</span>
    </div>

    <section v-if="compileError" class="notice error-card">
      <div class="notice-head">
        <strong>{{ compileError.message }}</strong>
        <span v-if="compileError.position !== undefined">位置 {{ compileError.position }}</span>
      </div>
      <pre v-if="compileError.raw && !timedOut" class="snippet">{{ compileError.raw }}</pre>
      <div class="notice-foot">
        <span v-if="compileError.hint">{{ compileError.hint }}</span>
        <button type="button" @click="tab = 'cheats'">查看语法速查</button>
      </div>
    </section>

    <section v-if="risks.length || warnings.length" class="notice warn-card">
      <strong>提示</strong>
      <ul>
        <li v-for="risk in risks" :key="risk">{{ risk }}</li>
        <li v-for="warning in warnings" :key="warning">{{ warning }}</li>
      </ul>
    </section>

    <section class="result-card">
      <div class="result-head">
        <div class="tabs">
          <button type="button" :class="{ active: tab === 'matches' }" @click="tab = 'matches'">
            匹配结果 <em v-if="result">{{ result.count }}</em>
          </button>
          <button type="button" :class="{ active: tab === 'replace' }" @click="tab = 'replace'">
            替换预览
          </button>
          <button type="button" :class="{ active: tab === 'explain' }" @click="tab = 'explain'">
            结构解析
          </button>
          <button type="button" :class="{ active: tab === 'cheats' }" @click="tab = 'cheats'">
            语法速查
          </button>
        </div>
        <span v-if="tab === 'matches' && result" class="head-meta">
          索引按 UTF-16 代码单元计算，与 JS 的 match.index 一致
        </span>
      </div>

      <div v-if="tab === 'matches'" class="matches-body">
        <div v-if="!matches.length" class="empty">
          {{ compileError ? '修正表达式后即可看到匹配结果。' : '暂无匹配，试试调整模式或测试文本。' }}
        </div>
        <div v-else class="match-list">
          <div
            v-for="(match, index) in matches"
            :key="index"
            class="match-card"
            :class="{ selected: selectedMatch === index }"
            @click="focusMatch(index)"
          >
            <div class="match-head">
              <span class="match-no">#{{ index + 1 }}</span>
              <code class="match-value">{{ display(match.value) }}</code>
              <span v-if="match.value === ''" class="zero-tag">零宽</span>
              <span class="match-pos">{{ match.index }}–{{ match.end }} · {{ match.line }}:{{ match.column }}</span>
            </div>
            <div v-if="match.groups.length" class="groups">
              <div v-for="group in match.groups" :key="group.index" class="group-row">
                <span class="group-key">
                  {{ group.name ? `<${group.name}>` : `$${group.index}` }}
                </span>
                <code>{{ display(group.value) }}</code>
                <span v-if="group.start !== undefined" class="group-pos">
                  {{ group.start }}–{{ group.end }}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div v-else-if="tab === 'replace'" class="replace-body">
        <div class="replace-bar">
          <label class="grow">
            替换为
            <input v-model="replacement" type="text" spellcheck="false" placeholder="支持 $1、$<name>、$&" />
          </label>
          <label><input v-model="forceGlobalReplace" type="checkbox" /> 强制全局替换</label>
          <label><input v-model="literalDollar" type="checkbox" /> $ 按字面处理</label>
          <button type="button" :disabled="!replaceResult" @click="copy(replaceResult?.output ?? '', '替换结果')">
            复制结果
          </button>
        </div>
        <div v-if="replaceError" class="replace-error">{{ replaceError.message }}</div>
        <template v-else>
          <div class="pane-head subhead">
            <strong>替换结果</strong>
            <span>{{ replaceResult?.count ?? 0 }} 处被替换</span>
          </div>
          <pre class="replace-preview">{{ replaceResult?.output ?? text }}</pre>
        </template>
      </div>

      <div v-else-if="tab === 'explain'" class="explain-body">
        <div v-if="!pattern" class="empty">输入表达式后，这里会逐段解释它的含义。</div>
        <div v-else class="explain-list">
          <div v-for="(item, index) in explanation" :key="index" class="explain-row" :style="{ paddingLeft: `${item.depth * 18}px` }">
            <code>{{ item.token }}</code>
            <span>{{ item.meaning }}</span>
            <em v-if="item.note">{{ item.note }}</em>
          </div>
        </div>
      </div>

      <div v-else class="cheats-body">
        <div v-for="section in CHEAT_SHEETS" :key="section.title" class="cheat-section">
          <h3>{{ section.title }}</h3>
          <div class="cheat-grid">
            <div v-for="item in section.items" :key="item.code" class="cheat-item">
              <code>{{ item.code }}</code>
              <span>{{ item.desc }}</span>
            </div>
          </div>
        </div>
      </div>
    </section>

    <div v-if="toast" class="toast">{{ toast }}</div>
  </main>
</template>

<style scoped>
.page {
  max-width: 1180px;
  color: var(--text);
  font-family: var(--font-body);
}

.head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 20px;
}

h1 {
  font-size: 22px;
  margin: 0 0 6px;
  letter-spacing: -0.02em;
}

.sub {
  margin: 0;
  font-size: 13px;
  color: var(--text-dim);
}

.local-tag {
  flex: none;
  font-size: 11px;
  font-weight: 600;
  color: var(--success);
  background: var(--success-tint);
  border-radius: 999px;
  padding: 5px 11px;
}

button,
select {
  padding: 7px 12px;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: var(--surface);
  color: var(--text);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

button:hover:not(:disabled),
select:hover {
  border-color: var(--signal-border);
}

button:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

button.primary {
  background: var(--accent);
  color: var(--on-signal);
  border-color: var(--accent);
}

.button-clear {
  background: transparent;
}

.divider {
  width: 1px;
  height: 20px;
  background: var(--line);
  margin: 0 3px;
}

.pattern-card,
.editor-card,
.result-card {
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 12px;
  margin-bottom: 16px;
}

.pattern-card {
  padding: 14px;
}

.pattern-bar {
  display: flex;
  align-items: center;
  gap: 8px;
}

.slash {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 16px;
  color: var(--text-muted);
  flex: none;
}

.pattern-input {
  flex: 1;
  min-width: 0;
  border: 1px solid var(--border);
  border-radius: 7px;
  padding: 9px 11px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 13px;
  color: var(--accent);
  outline: 0;
}

.pattern-input:focus {
  border-color: var(--signal-border);
  box-shadow: 0 0 0 3px var(--signal-tint);
}

.flag-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 11px;
}

.flag-chip {
  width: 30px;
  padding: 4px 0;
  text-align: center;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  background: var(--surface);
  color: var(--text-muted);
}

.flag-chip.on {
  background: var(--signal-tint);
  border-color: var(--signal-border);
  color: var(--accent);
}

.flag-detail {
  font-size: 11px;
  color: var(--text-muted);
  margin-left: 6px;
}

.pattern-tools {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid var(--line);
}

.pattern-literal {
  margin-left: auto;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  color: var(--text-muted);
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pane-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 14px;
  border-bottom: 1px solid var(--line);
  font-size: 12px;
  color: var(--text-muted);
}

.pane-head strong {
  font-size: 13px;
  color: var(--text);
}

.editor {
  position: relative;
  height: 240px;
  overflow: hidden;
}

.mirror,
.text-input {
  position: absolute;
  inset: 0;
  margin: 0;
  padding: 14px;
  border: 0;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  line-height: 1.7;
  letter-spacing: 0;
  white-space: pre-wrap;
  overflow-wrap: break-word;
  word-break: break-word;
  tab-size: 2;
}

.mirror {
  z-index: 1;
  overflow: hidden;
  pointer-events: none;
  color: var(--text);
}

.text-input {
  z-index: 2;
  width: 100%;
  height: 100%;
  resize: none;
  outline: 0;
  background: transparent;
  color: transparent;
  -webkit-text-fill-color: transparent;
  caret-color: var(--accent);
  overflow: auto;
}

.text-input::placeholder {
  -webkit-text-fill-color: var(--text-muted);
}

.text-input::selection {
  background: rgba(79, 70, 229, 0.25);
}

.hl-match {
  background: var(--warn-tint);
  border-bottom: 2px solid var(--border);
  border-radius: 2px;
}

.hl-group {
  background: var(--success-tint);
  border-bottom: 2px solid var(--border);
  border-radius: 2px;
}

.pane-foot {
  border-top: 1px solid var(--line);
  padding: 8px 14px;
  font-size: 11px;
  color: var(--text-muted);
}

.statusbar {
  display: flex;
  align-items: center;
  gap: 14px;
  flex-wrap: wrap;
  padding: 2px 2px 14px;
  font-size: 12px;
  color: var(--text-dim);
}

.pill {
  border-radius: 999px;
  padding: 3px 10px;
  font-weight: 600;
}

.pill.ok {
  background: var(--success-tint);
  color: var(--success);
}

.pill.bad {
  background: var(--danger-tint);
  color: var(--danger);
}

.pill.busy {
  background: var(--signal-tint);
  color: var(--accent);
}

.notice {
  border-radius: 10px;
  padding: 14px 16px;
  font-size: 12px;
  margin-bottom: 16px;
}

.notice-head {
  display: flex;
  align-items: baseline;
  gap: 10px;
  flex-wrap: wrap;
}

.error-card {
  border: 1px solid var(--border);
  background: var(--danger-tint);
  color: var(--danger);
}

.warn-card {
  border: 1px solid var(--border);
  background: var(--warn-tint);
  color: var(--warn);
}

.notice ul {
  margin: 7px 0 0;
  padding-left: 18px;
  line-height: 1.8;
}

.snippet {
  margin: 10px 0;
  padding: 9px 11px;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 6px;
  overflow-x: auto;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  white-space: pre-wrap;
}

.notice-foot {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.result-card {
  overflow: hidden;
}

.result-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 0 14px;
  border-bottom: 1px solid var(--line);
}

.tabs {
  display: flex;
  gap: 4px;
}

.tabs button {
  border: 0;
  background: transparent;
  color: var(--text-dim);
  padding: 11px 12px;
  border-bottom: 2px solid transparent;
  border-radius: 0;
}

.tabs button.active {
  color: var(--accent);
  border-bottom-color: var(--accent);
}

.tabs em {
  font-style: normal;
  font-size: 10px;
  background: var(--signal-tint);
  border-radius: 999px;
  padding: 1px 6px;
  margin-left: 3px;
}

.head-meta {
  font-size: 11px;
  color: var(--text-muted);
}

.matches-body {
  max-height: 520px;
  overflow: auto;
  padding: 12px 14px;
}

.empty {
  min-height: 180px;
  display: grid;
  place-items: center;
  text-align: center;
  color: var(--text-muted);
  font-size: 13px;
}

.match-list {
  display: grid;
  gap: 9px;
}

.match-card {
  border: 1px solid var(--line);
  border-radius: 9px;
  padding: 10px 12px;
  cursor: pointer;
  transition: border-color 0.15s, background 0.15s;
}

.match-card:hover,
.match-card.selected {
  border-color: var(--signal-border);
  background: var(--surface);
}

.match-head {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.match-no {
  flex: none;
  font-size: 11px;
  font-weight: 700;
  color: var(--accent);
  background: var(--signal-tint);
  border-radius: 5px;
  padding: 2px 7px;
}

.match-value {
  font-size: 12px;
  color: var(--text);
  word-break: break-all;
}

.match-pos,
.group-pos {
  margin-left: auto;
  font-size: 11px;
  color: var(--text-muted);
  white-space: nowrap;
}

.zero-tag {
  font-size: 10px;
  color: var(--warn);
  background: var(--warn-tint);
  border-radius: 4px;
  padding: 1px 6px;
}

.groups {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px dashed var(--line);
  display: grid;
  gap: 5px;
}

.group-row {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 12px;
}

.group-row code {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  color: var(--signal);
  word-break: break-all;
}

.group-key {
  flex: none;
  min-width: 66px;
  color: var(--text-dim);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
}

.replace-body,
.explain-body,
.cheats-body {
  max-height: 540px;
  overflow: auto;
}

.replace-bar {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  padding: 12px 14px;
  border-bottom: 1px solid var(--line);
}

.replace-bar label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--text);
}

.replace-bar label.grow {
  flex: 1;
  min-width: 220px;
}

.replace-bar input[type='text'] {
  flex: 1;
  min-width: 0;
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 7px 10px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  outline: 0;
}

.replace-bar input[type='checkbox'] {
  accent-color: var(--accent);
}

.subhead {
  border-bottom: 0;
  padding-bottom: 4px;
}

.replace-preview {
  margin: 0;
  padding: 10px 14px 18px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  line-height: 1.7;
  white-space: pre-wrap;
  overflow-wrap: break-word;
}

.replace-error {
  padding: 18px 14px;
  font-size: 12px;
  color: var(--danger);
}

.explain-list {
  padding: 12px 14px;
  display: grid;
  gap: 5px;
}

.explain-row {
  display: flex;
  align-items: baseline;
  gap: 12px;
  font-size: 12px;
  padding-top: 4px;
  padding-bottom: 4px;
  border-bottom: 1px dashed var(--border);
}

.explain-row code {
  flex: none;
  min-width: 84px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  color: var(--accent);
  font-size: 11px;
  word-break: break-all;
}

.explain-row span {
  color: var(--text);
}

.explain-row em {
  font-style: normal;
  font-size: 10px;
  color: var(--warn);
  background: var(--warn-tint);
  border-radius: 4px;
  padding: 1px 5px;
}

.cheats-body {
  padding: 14px;
}

.cheat-section + .cheat-section {
  margin-top: 18px;
}

.cheat-section h3 {
  font-size: 12px;
  margin: 0 0 8px;
  color: var(--text);
}

.cheat-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));
  gap: 6px 14px;
}

.cheat-item {
  display: flex;
  gap: 10px;
  align-items: baseline;
  font-size: 11px;
  color: var(--text-dim);
}

.cheat-item code {
  flex: none;
  min-width: 106px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  color: var(--signal);
}

.toast {
  position: fixed;
  right: 24px;
  bottom: 24px;
  z-index: 30;
  background: var(--surface-3);
  color: var(--text);
  font-size: 12px;
  padding: 9px 15px;
  border-radius: 8px;
  box-shadow: 0 8px 24px rgba(17, 24, 39, 0.2);
  max-width: 60vw;
}

@media (max-width: 860px) {
  .head {
    flex-direction: column;
  }
  .pattern-literal,
  .head-meta,
  .flag-detail {
    display: none;
  }
  .editor {
    height: 300px;
  }
}
</style>
