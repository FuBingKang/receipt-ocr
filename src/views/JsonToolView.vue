<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import JsonTreeNode from '../components/JsonTreeNode.vue';
import { parseJson, relaxJson } from '../json/parse';
import {
  escapeJsonString,
  serializeJson,
  unescapeJsonString,
  type IndentSize,
} from '../json/format';
import { analyzeJson } from '../json/stats';
import { toTypeScript } from '../json/typescript';
import { buildTree } from '../json/tree';
import { tokenizeJson } from '../json/highlight';

const STORAGE_KEY = 'utiny:json-tool:v1';

const SAMPLE = `{
  "name": "Utiny 工具箱",
  "version": 2,
  "online": true,
  "tags": ["json", "本地运行", "免注册"],
  "owner": null,
  "tools": [
    { "id": "format", "name": "格式化", "indent": 2 },
    { "id": "minify", "name": "压缩", "indent": 0 }
  ]
}`;

const BAD_SAMPLE = `{
  "name": "示例"
  "count": 3,
  "tags": ["a", "b",],
}`;

const input = ref('');
const snapshot = ref('');
const inputEl = ref<HTMLTextAreaElement | null>(null);
const fileInput = ref<HTMLInputElement | null>(null);
const toast = ref('');
const tab = ref<'text' | 'tree' | 'ts'>('text');
const filter = ref('');
const expandToken = ref(0);
const collapseToken = ref(0);
const caret = ref({ line: 1, column: 1 });

const options = reactive({
  mode: 'format' as 'format' | 'minify',
  indent: 2 as IndentSize,
  sortKeys: false,
  escapeUnicode: false,
  trailingNewline: false,
  lineEnding: 'lf' as 'lf' | 'crlf',
  allowComments: false,
  allowTrailingCommas: false,
});

/** 输入防抖：大文本粘贴时先保证输入流畅 */
let debounceTimer: ReturnType<typeof setTimeout> | undefined;
watch(input, (value) => {
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    snapshot.value = value;
  }, 120);
});

watch(
  [input, options],
  () => {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ input: input.value, options: { ...options } }),
      );
    } catch {
      // 隐私模式下本地存储不可用，忽略即可
    }
  },
  { deep: true },
);

onMounted(() => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw) as { input?: string; options?: Record<string, unknown> };
    if (typeof saved.input === 'string') {
      input.value = saved.input;
      snapshot.value = saved.input;
    }
    if (saved.options) {
      const allowed = new Set(Object.keys(options));
      for (const [key, value] of Object.entries(saved.options)) {
        if (allowed.has(key)) (options as unknown as Record<string, unknown>)[key] = value;
      }
    }
  } catch {
    // 存储内容损坏时按空状态启动
  }
});

const parsed = computed(() =>
  parseJson(snapshot.value, {
    allowComments: options.allowComments,
    allowTrailingCommas: options.allowTrailingCommas,
  }),
);
const error = computed(() => (parsed.value.ok ? null : parsed.value.error));
const value = computed(() => (parsed.value.ok ? parsed.value.value : undefined));

const output = computed(() => {
  if (!parsed.value.ok) return '';
  try {
    return serializeJson(value.value, { ...options });
  } catch {
    return '';
  }
});

const stats = computed(() => {
  if (!parsed.value.ok) return null;
  const scanText =
    options.allowComments || options.allowTrailingCommas
      ? relaxJson(snapshot.value, options)
      : snapshot.value;
  return analyzeJson(snapshot.value, value.value, scanText);
});

const tree = computed(() => (parsed.value.ok ? buildTree(value.value) : null));
const tsCode = computed(() => (parsed.value.ok ? toTypeScript(value.value) : ''));
const tokens = computed(() => (output.value.length > 200_000 ? null : tokenizeJson(output.value)));

const warnings = computed(() => {
  if (!stats.value) return [] as string[];
  const list = stats.value.duplicateKeys.slice(0, 5).map((item) => {
    const path = item.path === '$' ? '$' : `${item.path}.${item.key}`;
    return `键 ${path} 出现 ${item.count} 次，只有最后一个会生效`;
  });
  if (stats.value.largeNumbers > 0) {
    list.push(
      `${stats.value.largeNumbers} 个数字超出安全整数范围（${Number.MAX_SAFE_INTEGER}），精度可能丢失`,
    );
  }
  return list;
});

const typeSummary = computed(() => {
  if (!stats.value) return '';
  const labels: Record<string, string> = {
    object: '对象',
    array: '数组',
    string: '字符串',
    number: '数字',
    boolean: '布尔',
    null: '空值',
  };
  return Object.entries(stats.value.types)
    .filter(([, count]) => count > 0)
    .map(([kind, count]) => `${labels[kind]} ${count}`)
    .join(' · ');
});

let toastTimer: ReturnType<typeof setTimeout> | undefined;
function showToast(message: string): void {
  toast.value = message;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.value = '';
  }, 1800);
}

function updateCaret(): void {
  const el = inputEl.value;
  if (!el) return;
  const before = el.value.slice(0, el.selectionStart);
  const lines = before.split('\n');
  caret.value = { line: lines.length, column: lines[lines.length - 1].length + 1 };
}

function setMode(mode: 'format' | 'minify'): void {
  options.mode = mode;
  snapshot.value = input.value;
  showToast(mode === 'minify' ? '已压缩为一行' : '已格式化');
}

function validateNow(): void {
  snapshot.value = input.value;
  if (error.value) {
    showToast('发现语法错误，已帮你定位');
    void nextTick(jumpToError);
  } else {
    showToast(`校验通过 · ${stats.value?.nodes ?? 0} 个节点`);
  }
}

function clearAll(): void {
  input.value = '';
  snapshot.value = '';
  tab.value = 'text';
  filter.value = '';
}

function fillSample(bad = false): void {
  input.value = bad ? BAD_SAMPLE : SAMPLE;
  snapshot.value = input.value;
  tab.value = 'text';
  showToast(bad ? '已填入错误示例，试试定位功能' : '已填入示例');
}

function jumpToError(): void {
  const issue = error.value;
  const el = inputEl.value;
  if (!issue || !el) return;
  el.focus();
  const start = Math.min(issue.position, el.value.length);
  const end = Math.min(start + issue.length, el.value.length);
  el.setSelectionRange(start, Math.max(end, start + 1));
  updateCaret();
  el.scrollIntoView({ block: 'center', behavior: 'smooth' });
}

function enableRelaxed(): void {
  options.allowComments = true;
  options.allowTrailingCommas = true;
  snapshot.value = input.value;
  showToast('已启用宽松模式');
}

async function copyText(text: string, label = '内容'): Promise<void> {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    showToast(`已复制${label}`);
  } catch {
    showToast('复制失败，请检查浏览器剪贴板权限');
  }
}

function copyOutput(): void {
  void copyText(output.value, '结果');
}

function download(): void {
  if (!output.value) return;
  const blob = new Blob([output.value], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `json-${new Date().toISOString().slice(0, 10)}${
    options.mode === 'minify' ? '.min' : ''
  }.json`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast('已下载');
}

async function onFileChange(event: Event): Promise<void> {
  const el = event.target as HTMLInputElement;
  const file = el.files?.[0];
  if (!file) return;
  if (file.size > 5 * 1024 * 1024) {
    showToast('文件超过 5MB，请先精简后再导入');
    return;
  }
  const text = await file.text();
  input.value = text;
  snapshot.value = text;
  el.value = '';
  showToast(`已导入 ${file.name}`);
}

function escapeInput(): void {
  if (!input.value) return;
  input.value = escapeJsonString(input.value);
  snapshot.value = input.value;
  showToast('已转义为 JSON 字符串');
}

function unescapeInput(): void {
  if (!input.value) return;
  input.value = unescapeJsonString(input.value);
  snapshot.value = input.value;
  showToast('已反转义');
}

function onKeydown(event: KeyboardEvent): void {
  const mod = event.ctrlKey || event.metaKey;
  if (mod && event.key === 'Enter') {
    event.preventDefault();
    setMode('format');
    return;
  }
  if (mod && event.shiftKey && event.key.toLowerCase() === 'm') {
    event.preventDefault();
    setMode('minify');
    return;
  }
  if (event.key === 'Tab') {
    event.preventDefault();
    const el = inputEl.value;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const insert = options.indent === 'tab' ? '\t' : ' '.repeat(options.indent);
    input.value = el.value.slice(0, start) + insert + el.value.slice(end);
    void nextTick(() => {
      el.setSelectionRange(start + insert.length, start + insert.length);
      updateCaret();
    });
  }
}

onBeforeUnmount(() => {
  if (debounceTimer) clearTimeout(debounceTimer);
  if (toastTimer) clearTimeout(toastTimer);
});
</script>

<template>
  <main class="page">
    <header class="head">
      <div>
        <h1>JSON 工具</h1>
        <p class="sub">格式化、压缩、校验、查错、看结构、转类型 —— 全部在你的浏览器里完成，不上传。</p>
      </div>
      <span class="local-tag">本地运行</span>
    </header>

    <section class="toolbar">
      <div class="row">
        <button class="primary" type="button" @click="setMode('format')">格式化</button>
        <button type="button" @click="setMode('minify')">压缩</button>
        <button type="button" @click="validateNow">校验</button>
        <span class="divider"></span>
        <button type="button" :disabled="!output" @click="copyOutput">复制结果</button>
        <button type="button" :disabled="!output" @click="download">下载 .json</button>
        <button type="button" @click="fileInput?.click()">导入文件</button>
        <button type="button" @click="fillSample()">填充示例</button>
        <button type="button" @click="fillSample(true)">错误示例</button>
        <button type="button" @click="clearAll">清空</button>
        <input
          ref="fileInput"
          class="hidden-file"
          type="file"
          accept=".json,.jsonc,.txt,application/json"
          @change="onFileChange"
        />
      </div>
      <div class="row options">
        <label>
          缩进
          <select v-model="options.indent">
            <option :value="2">2 空格</option>
            <option :value="4">4 空格</option>
            <option value="tab">Tab</option>
          </select>
        </label>
        <label>
          换行
          <select v-model="options.lineEnding">
            <option value="lf">LF</option>
            <option value="crlf">CRLF</option>
          </select>
        </label>
        <label><input v-model="options.sortKeys" type="checkbox" /> 键排序</label>
        <label><input v-model="options.escapeUnicode" type="checkbox" /> Unicode 转义</label>
        <label><input v-model="options.trailingNewline" type="checkbox" /> 末尾换行</label>
        <label><input v-model="options.allowComments" type="checkbox" /> 允许注释</label>
        <label><input v-model="options.allowTrailingCommas" type="checkbox" /> 允许尾逗号</label>
        <span class="divider"></span>
        <button class="mini" type="button" :disabled="!input" @click="escapeInput">字符串转义</button>
        <button class="mini" type="button" :disabled="!input" @click="unescapeInput">字符串反转义</button>
      </div>
    </section>

    <div class="workspace">
      <section class="pane">
        <div class="pane-head">
          <strong>输入</strong>
          <span>{{ snapshot.length }} 字符 · {{ caret.line }} 行 {{ caret.column }} 列</span>
        </div>
        <textarea
          ref="inputEl"
          v-model="input"
          spellcheck="false"
          placeholder='在这里粘贴 JSON，或点上面的「填充示例」…'
          @input="updateCaret"
          @click="updateCaret"
          @keyup="updateCaret"
          @keydown="onKeydown"
        ></textarea>
        <div class="pane-foot">Ctrl/⌘ + Enter 格式化 · Ctrl/⌘ + Shift + M 压缩 · Tab 缩进</div>
      </section>

      <section class="pane">
        <div class="pane-head output-head">
          <div class="tabs">
            <button
              type="button"
              :class="{ active: tab === 'text' }"
              @click="tab = 'text'"
            >
              结果
            </button>
            <button type="button" :class="{ active: tab === 'tree' }" @click="tab = 'tree'">
              树视图
            </button>
            <button type="button" :class="{ active: tab === 'ts' }" @click="tab = 'ts'">
              TS 类型
            </button>
          </div>
          <button v-if="tab === 'text'" class="mini" type="button" @click="copyOutput">复制</button>
        </div>

        <div v-if="error" class="no-output">
          输入有语法错误，修正后这里会自动显示结果。
        </div>
        <div v-else-if="tab === 'text'" class="output-body">
          <pre v-if="tokens" class="code"><code><span
            v-for="(token, index) in tokens"
            :key="index"
            :class="`tok-${token.cls}`"
          >{{ token.text }}</span></code></pre>
          <pre v-else class="code">{{ output }}</pre>
        </div>
        <div v-else-if="tab === 'tree'" class="tree-body">
          <div class="tree-tools">
            <input v-model="filter" type="search" placeholder="过滤键名 / 值 / 路径" />
            <button class="mini" type="button" @click="expandToken++">全部展开</button>
            <button class="mini" type="button" @click="collapseToken++">全部折叠</button>
          </div>
          <div class="tree-scroll">
            <JsonTreeNode
              v-if="tree"
              :node="tree"
              :depth="0"
              :filter="filter"
              :expand-token="expandToken"
              :collapse-token="collapseToken"
              @copy="copyText"
            />
          </div>
        </div>
        <pre v-else class="code">{{ tsCode }}</pre>
        <div class="pane-foot">
          {{ options.mode === 'minify' ? '压缩输出' : '格式化输出' }} · {{ output.length }} 字符
        </div>
      </section>
    </div>

    <section class="statusbar">
      <span class="pill" :class="error ? 'bad' : 'ok'">
        {{ error ? '语法错误' : snapshot ? 'JSON 合法' : '等待输入' }}
      </span>
      <template v-if="stats">
        <span>{{ stats.bytes }} 字节</span>
        <span>{{ stats.lines }} 行</span>
        <span>{{ stats.nodes }} 个节点</span>
        <span>最大深度 {{ stats.depth }}</span>
        <span>{{ typeSummary }}</span>
      </template>
    </section>

    <section v-if="error" class="notice error-card">
      <div class="notice-head">
        <strong>第 {{ error.line }} 行 · 第 {{ error.column }} 列</strong>
        <span>{{ error.message }}</span>
      </div>
      <pre class="snippet">{{ error.near + '\n' + error.caret }}</pre>
      <div class="notice-foot">
        <span v-if="error.hint">{{ error.hint }}</span>
        <button type="button" @click="jumpToError">跳转到错误位置</button>
        <button v-if="!options.allowComments || !options.allowTrailingCommas" type="button" @click="enableRelaxed">
          含注释或尾逗号？启用宽松模式
        </button>
      </div>
    </section>

    <section v-if="warnings.length" class="notice warn-card">
      <strong>数据提醒</strong>
      <ul>
        <li v-for="warning in warnings" :key="warning">{{ warning }}</li>
      </ul>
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

.toolbar {
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 12px;
  padding: 12px 14px;
  margin-bottom: 16px;
  display: grid;
  gap: 10px;
}

.row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

button {
  padding: 7px 13px;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: var(--surface);
  color: var(--text);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

button.primary {
  background: var(--accent);
  color: var(--on-signal);
  border-color: var(--accent);
}

button:hover:not(:disabled) {
  border-color: var(--signal-border);
}

button:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

button.mini {
  padding: 4px 9px;
  font-size: 11px;
}

.divider {
  width: 1px;
  height: 20px;
  background: var(--line);
  margin: 0 3px;
}

.options label {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  color: var(--text);
}

.options select {
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 4px 6px;
  font-size: 12px;
  background: var(--surface);
  color: var(--text);
}

.options input[type='checkbox'] {
  accent-color: var(--accent);
}

.hidden-file {
  display: none;
}

.workspace {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;
  align-items: stretch;
}

.pane {
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 12px;
  display: flex;
  flex-direction: column;
  min-width: 0;
  overflow: hidden;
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

.tabs {
  display: flex;
  gap: 4px;
}

.tabs button {
  border: 0;
  background: transparent;
  color: var(--text-dim);
  padding: 5px 10px;
}

.tabs button.active {
  color: var(--accent);
  background: var(--signal-tint);
}

textarea {
  flex: 1;
  min-height: 420px;
  resize: vertical;
  border: 0;
  outline: 0;
  padding: 14px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  line-height: 1.7;
  color: var(--text);
  background: var(--surface);
  tab-size: 2;
}

textarea::placeholder {
  color: var(--text-muted);
}

.pane-foot {
  border-top: 1px solid var(--line);
  padding: 8px 14px;
  font-size: 11px;
  color: var(--text-muted);
}

.output-body,
.tree-body {
  flex: 1;
  min-height: 420px;
  display: flex;
  flex-direction: column;
}

.code {
  flex: 1;
  margin: 0;
  padding: 14px;
  overflow: auto;
  max-height: 560px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  line-height: 1.7;
  white-space: pre;
  tab-size: 2;
}

.code code {
  font: inherit;
}

.tok-key {
  color: var(--signal);
}
.tok-string {
  color: var(--success);
}
.tok-number {
  color: var(--warn);
}
.tok-boolean,
.tok-null {
  color: var(--signal);
}
.tok-punct {
  color: var(--text-dim);
}

.no-output {
  flex: 1;
  min-height: 420px;
  display: grid;
  place-items: center;
  padding: 20px;
  text-align: center;
  font-size: 13px;
  color: var(--text-muted);
}

.tree-tools {
  display: flex;
  gap: 8px;
  padding: 10px 14px;
  border-bottom: 1px solid var(--line);
}

.tree-tools input {
  flex: 1;
  min-width: 0;
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 4px 8px;
  font-size: 12px;
  outline: 0;
}

.tree-scroll {
  flex: 1;
  overflow: auto;
  max-height: 510px;
  padding: 10px 14px;
}

.statusbar {
  display: flex;
  align-items: center;
  gap: 14px;
  flex-wrap: wrap;
  padding: 12px 2px 0;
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

.notice {
  margin-top: 14px;
  border-radius: 10px;
  padding: 14px 16px;
  font-size: 12px;
}

.error-card {
  border: 1px solid var(--border);
  background: var(--danger-tint);
  color: var(--danger);
}

.notice-head {
  display: flex;
  align-items: baseline;
  gap: 10px;
  flex-wrap: wrap;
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
  line-height: 1.5;
  white-space: pre;
}

.notice-foot {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.warn-card {
  border: 1px solid var(--border);
  background: var(--warn-tint);
  color: var(--warn);
}

.warn-card ul {
  margin: 8px 0 0;
  padding-left: 18px;
  line-height: 1.8;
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
}

@media (max-width: 860px) {
  .workspace {
    grid-template-columns: 1fr;
  }
  textarea,
  .output-body,
  .tree-body,
  .no-output {
    min-height: 320px;
  }
}
</style>
