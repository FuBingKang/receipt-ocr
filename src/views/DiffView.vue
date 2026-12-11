<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { computeDiff, splitLines } from '../diff/compute';
import { buildPatch } from '../diff/patch';
import {
  DEFAULT_DIFF_OPTIONS,
  type DiffCell,
  type DiffOptions,
  type DiffRow,
  type UnifiedLine,
} from '../diff/types';

const STORAGE_KEY = 'utiny:diff-tool:v1';

const LEFT_SAMPLE = `// 购物车结算
function checkout(cart, user) {
  const subtotal = cart.reduce((sum, item) => sum + item.price, 0);
  const tax = subtotal * 0.06;
  return { subtotal, tax, total: subtotal + tax };
}`;

const RIGHT_SAMPLE = `// 购物车结算（含会员折扣）
function checkout(cart, user) {
  const subtotal = cart.reduce((sum, item) => sum + item.price * item.qty, 0);
  const discount = user.isVip ? subtotal * 0.1 : 0;
  const tax = (subtotal - discount) * 0.06;
  return { subtotal, discount, tax, total: subtotal - discount + tax };
}`;

type Side = 'left' | 'right';
type ViewMode = 'side' | 'unified';

interface RowItem {
  type: 'row';
  row: DiffRow;
  index: number;
}
interface GapItem {
  type: 'gap';
  count: number;
}
interface LineItem {
  type: 'line';
  line: UnifiedLine;
}

const left = ref('');
const right = ref('');
const leftName = ref('left.txt');
const rightName = ref('right.txt');
const view = ref<ViewMode>('side');
const showOnlyChanges = ref(false);
const wrap = ref(false);
const activeHunk = ref(0);
const toast = ref('');
const dropSide = ref<Side | null>(null);
const scrollEl = ref<HTMLDivElement | null>(null);
const leftFile = ref<HTMLInputElement | null>(null);
const rightFile = ref<HTMLInputElement | null>(null);
const options = reactive<DiffOptions>({ ...DEFAULT_DIFF_OPTIONS });

const result = computed(() => computeDiff(left.value, right.value, options));
const stats = computed(() => result.value.stats);
const totalChanges = computed(() => result.value.hunks.length);
const activeIndex = computed(() =>
  totalChanges.value ? Math.min(activeHunk.value, totalChanges.value - 1) : 0,
);

const leftMeta = computed(() => {
  const lines = left.value ? splitLines(left.value).length : 0;
  return `${lines} 行 · ${left.value.length} 字符`;
});
const rightMeta = computed(() => {
  const lines = right.value ? splitLines(right.value).length : 0;
  return `${lines} 行 · ${right.value.length} 字符`;
});

const sideItems = computed<Array<RowItem | GapItem>>(() => {
  const rows = result.value.rows;
  if (!showOnlyChanges.value || !result.value.hunks.length) {
    return rows.map((row, index) => ({ type: 'row' as const, row, index }));
  }
  const items: Array<RowItem | GapItem> = [];
  let cursor = 0;
  for (const hunk of result.value.hunks) {
    if (hunk.start > cursor) items.push({ type: 'gap', count: hunk.start - cursor });
    for (let i = hunk.start; i < hunk.end; i++) items.push({ type: 'row', row: rows[i], index: i });
    cursor = hunk.end;
  }
  if (cursor < rows.length) items.push({ type: 'gap', count: rows.length - cursor });
  return items;
});

const unifiedItems = computed<Array<LineItem | GapItem>>(() => {
  const lines = result.value.unified;
  if (!showOnlyChanges.value || !result.value.hunks.length) {
    return lines.map((line) => ({ type: 'line' as const, line }));
  }
  const items: Array<LineItem | GapItem> = [];
  let i = 0;
  while (i < lines.length) {
    if (lines[i].hunkIndex === null) {
      let j = i;
      while (j < lines.length && lines[j].hunkIndex === null) j++;
      items.push({ type: 'gap', count: j - i });
      i = j;
    } else {
      const index = lines[i].hunkIndex;
      while (i < lines.length && lines[i].hunkIndex === index) {
        items.push({ type: 'line', line: lines[i] });
        i++;
      }
    }
  }
  return items;
});

let toastTimer: ReturnType<typeof setTimeout> | undefined;
function showToast(message: string): void {
  toast.value = message;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.value = '';
  }, 1800);
}

watch(
  [left, right, options, view, showOnlyChanges, wrap],
  () => {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          left: left.value,
          right: right.value,
          view: view.value,
          showOnlyChanges: showOnlyChanges.value,
          wrap: wrap.value,
          options: { ...options },
        }),
      );
    } catch {
      // 隐私模式下存储不可用，忽略
    }
  },
  { deep: true },
);

function fillSample(): void {
  left.value = LEFT_SAMPLE;
  right.value = RIGHT_SAMPLE;
  leftName.value = 'cart.v1.js';
  rightName.value = 'cart.v2.js';
  activeHunk.value = 0;
  showToast('已填入示例，看看差异效果');
}

async function readFileInto(file: File, side: Side): Promise<void> {
  if (file.size > 5 * 1024 * 1024) {
    showToast('文件超过 5MB，请先精简后再导入');
    return;
  }
  const text = await file.text();
  if (side === 'left') {
    left.value = text;
    leftName.value = file.name;
  } else {
    right.value = text;
    rightName.value = file.name;
  }
  activeHunk.value = 0;
  showToast(`已导入 ${file.name}`);
}

async function onFileChange(event: Event, side: Side): Promise<void> {
  const el = event.target as HTMLInputElement;
  const file = el.files?.[0];
  if (!file) return;
  await readFileInto(file, side);
  el.value = '';
}

function onDrop(event: DragEvent, side: Side): void {
  event.preventDefault();
  dropSide.value = null;
  const file = event.dataTransfer?.files?.[0];
  if (file) void readFileInto(file, side);
}

function swap(): void {
  const l = left.value;
  left.value = right.value;
  right.value = l;
  const name = leftName.value;
  leftName.value = rightName.value;
  rightName.value = name;
  showToast('已交换两侧');
}

function clearAll(): void {
  left.value = '';
  right.value = '';
  leftName.value = 'left.txt';
  rightName.value = 'right.txt';
  activeHunk.value = 0;
}

async function copySide(side: Side): Promise<void> {
  const text = side === 'left' ? left.value : right.value;
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    showToast('已复制到剪贴板');
  } catch {
    showToast('复制失败，请检查剪贴板权限');
  }
}

function downloadPatch(): void {
  if (result.value.identical) {
    showToast('两段内容一致，无需补丁');
    return;
  }
  const patch = buildPatch(result.value, leftName.value, rightName.value);
  const blob = new Blob([patch], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `diff-${new Date().toISOString().slice(0, 10)}.patch`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast('补丁已下载');
}

function goToChange(delta: number): void {
  const total = totalChanges.value;
  if (!total) return;
  const next = (activeIndex.value + delta + total) % total;
  activeHunk.value = next;
  void nextTick(() => {
    scrollEl.value?.querySelector(`[data-hunk="${next}"]`)?.scrollIntoView({
      block: 'center',
      behavior: 'smooth',
    });
  });
}

function onKeydown(event: KeyboardEvent): void {
  const mod = event.ctrlKey || event.metaKey;
  if (mod && event.key === 'Enter') {
    event.preventDefault();
    showToast(`差异实时计算 · ${stats.value.changeCount} 处变更`);
    return;
  }
  if (mod && event.shiftKey && event.key.toLowerCase() === 's') {
    event.preventDefault();
    swap();
    return;
  }
  if (event.altKey && event.key === 'ArrowDown') {
    event.preventDefault();
    goToChange(1);
    return;
  }
  if (event.altKey && event.key === 'ArrowUp') {
    event.preventDefault();
    goToChange(-1);
  }
}

function signFor(row: DiffRow, side: Side): string {
  if (!row[side]) return '';
  if (row.kind === 'modified') return side === 'left' ? '−' : '+';
  if (row.kind === 'removed') return '−';
  if (row.kind === 'added') return '+';
  return '';
}

function cellClass(cell: DiffCell | null): string {
  return cell ? `c-${cell.kind}` : 'c-empty';
}

onMounted(() => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      fillSample();
    } else {
      const saved = JSON.parse(raw) as {
        left?: string;
        right?: string;
        view?: ViewMode;
        showOnlyChanges?: boolean;
        wrap?: boolean;
        options?: Record<string, unknown>;
      };
      if (typeof saved.left === 'string') left.value = saved.left;
      if (typeof saved.right === 'string') right.value = saved.right;
      if (saved.view === 'side' || saved.view === 'unified') view.value = saved.view;
      if (typeof saved.showOnlyChanges === 'boolean') showOnlyChanges.value = saved.showOnlyChanges;
      if (typeof saved.wrap === 'boolean') wrap.value = saved.wrap;
      if (saved.options) {
        const allowed = new Set(Object.keys(options));
        for (const [key, value] of Object.entries(saved.options)) {
          if (allowed.has(key)) (options as unknown as Record<string, unknown>)[key] = value;
        }
      }
    }
  } catch {
    fillSample();
  }
  window.addEventListener('keydown', onKeydown);
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown);
  if (toastTimer) clearTimeout(toastTimer);
});
</script>

<template>
  <main class="page">
    <header class="head">
      <div>
        <h1>代码对比</h1>
        <p class="sub">逐行逐词比对，差异高亮、一键跳转、补丁导出 —— 全部在本机浏览器完成，不上传。</p>
      </div>
      <span class="local-tag">本地运行</span>
    </header>

    <section class="editors">
      <section
        class="editor"
        :class="{ dropping: dropSide === 'left' }"
        @dragover.prevent="dropSide = 'left'"
        @dragleave="dropSide = null"
        @drop="onDrop($event, 'left')"
      >
        <div class="editor-head">
          <div class="editor-title">
            <span class="dot left"></span>
            <strong>原始</strong>
            <span class="file-name" :title="leftName">{{ leftName }}</span>
          </div>
          <div class="editor-actions">
            <button class="mini" type="button" title="导入文件" @click="leftFile?.click()">导入</button>
            <button class="mini" type="button" title="复制原文" @click="copySide('left')">复制</button>
          </div>
        </div>
        <textarea
          v-model="left"
          spellcheck="false"
          placeholder="粘贴原始文本，或把文件拖到这里…"
        ></textarea>
        <div class="editor-foot">{{ leftMeta }}</div>
        <input
          ref="leftFile"
          class="hidden-file"
          type="file"
          @change="onFileChange($event, 'left')"
        />
      </section>

      <section
        class="editor"
        :class="{ dropping: dropSide === 'right' }"
        @dragover.prevent="dropSide = 'right'"
        @dragleave="dropSide = null"
        @drop="onDrop($event, 'right')"
      >
        <div class="editor-head">
          <div class="editor-title">
            <span class="dot right"></span>
            <strong>对比</strong>
            <span class="file-name" :title="rightName">{{ rightName }}</span>
          </div>
          <div class="editor-actions">
            <button class="mini" type="button" title="导入文件" @click="rightFile?.click()">导入</button>
            <button class="mini" type="button" title="复制原文" @click="copySide('right')">复制</button>
          </div>
        </div>
        <textarea
          v-model="right"
          spellcheck="false"
          placeholder="粘贴对比文本，或把文件拖到这里…"
        ></textarea>
        <div class="editor-foot">{{ rightMeta }}</div>
        <input
          ref="rightFile"
          class="hidden-file"
          type="file"
          @change="onFileChange($event, 'right')"
        />
      </section>
    </section>

    <section class="toolbar">
      <div class="row">
        <div class="segmented">
          <button type="button" :class="{ on: view === 'side' }" @click="view = 'side'">并排</button>
          <button type="button" :class="{ on: view === 'unified' }" @click="view = 'unified'">统一</button>
        </div>
        <span class="divider"></span>
        <button class="mini" type="button" :disabled="!totalChanges" @click="goToChange(-1)">↑ 上一处</button>
        <span class="nav-count">{{ totalChanges ? activeIndex + 1 : 0 }} / {{ totalChanges }}</span>
        <button class="mini" type="button" :disabled="!totalChanges" @click="goToChange(1)">↓ 下一处</button>
        <span class="divider"></span>
        <button
          class="mini"
          type="button"
          :class="{ on: showOnlyChanges }"
          @click="showOnlyChanges = !showOnlyChanges"
        >
          {{ showOnlyChanges ? '显示全部' : '仅看差异' }}
        </button>
        <label class="select-label">
          上下文
          <select v-model.number="options.contextLines">
            <option :value="0">0</option>
            <option :value="1">1 行</option>
            <option :value="3">3 行</option>
            <option :value="5">5 行</option>
            <option :value="10">10 行</option>
          </select>
        </label>
      </div>

      <div class="row options">
        <label><input v-model="options.ignoreWhitespace" type="checkbox" /> 忽略空白</label>
        <label><input v-model="options.ignoreCase" type="checkbox" /> 忽略大小写</label>
        <label><input v-model="options.ignoreEol" type="checkbox" /> 忽略行尾空格</label>
        <label><input v-model="options.wordLevel" type="checkbox" /> 逐词高亮</label>
        <label><input v-model="wrap" type="checkbox" /> 自动换行</label>
        <span class="divider"></span>
        <button class="mini" type="button" @click="swap">⇄ 交换两侧</button>
        <button class="mini" type="button" @click="downloadPatch">下载补丁</button>
        <button class="mini" type="button" @click="fillSample">填充示例</button>
        <button class="mini" type="button" @click="clearAll">清空</button>
      </div>
    </section>

    <section class="summary">
      <template v-if="left || right">
        <span class="pill add">+{{ stats.added }} 新增</span>
        <span class="pill del">−{{ stats.removed }} 删除</span>
        <span class="pill mod">~{{ stats.modified }} 修改</span>
        <span class="muted">{{ stats.equal }} 行未变 · {{ stats.changeCount }} 处变更</span>
        <span v-if="result.identical" class="pill same">两段内容一致</span>
        <span v-if="result.truncated" class="muted">输入较大，已按整段替换比对</span>
      </template>
      <span v-else class="muted">等待输入</span>
    </section>

    <section class="diff-panel">
      <div v-if="view === 'side'" class="diff-head two">
        <span data-side="原始">原始 · {{ leftName }}</span>
        <span data-side="对比">对比 · {{ rightName }}</span>
      </div>
      <div v-else class="diff-head one">
        <span>统一视图 · - 原始 / + 对比</span>
      </div>

      <div ref="scrollEl" class="diff-scroll">
        <div v-if="!left && !right" class="diff-empty">
          在上方粘贴或导入两段文本，差异会实时出现在这里。
        </div>

        <template v-else-if="view === 'side'">
          <template
            v-for="(item, itemIndex) in sideItems"
            :key="item.type === 'row' ? item.row.key : `gap-${itemIndex}`"
          >
            <div v-if="item.type === 'gap'" class="gap-row" @click="showOnlyChanges = false">
              ⋯ 省略 {{ item.count }} 行未更改内容 · 点击展开 ⋯
            </div>
            <div
              v-else
              class="diff-row two"
              :class="{ active: item.row.hunkIndex === activeIndex }"
              :data-hunk="item.row.hunkIndex ?? undefined"
            >
              <div class="side" :class="cellClass(item.row.left)" data-side="原始">
                <template v-if="item.row.left">
                  <span class="gutter no">{{ item.row.left.number }}</span>
                  <span class="gutter sign">{{ signFor(item.row, 'left') }}</span>
                  <code class="content" :class="{ wrap }"><span
                    v-for="(token, ti) in item.row.left.render"
                    :key="ti"
                    :class="[`d-${token.diff}`, token.syntax]"
                  >{{ token.text }}</span></code>
                </template>
                <span v-else class="blank-side"></span>
              </div>
              <div class="side" :class="cellClass(item.row.right)" data-side="对比">
                <template v-if="item.row.right">
                  <span class="gutter no">{{ item.row.right.number }}</span>
                  <span class="gutter sign">{{ signFor(item.row, 'right') }}</span>
                  <code class="content" :class="{ wrap }"><span
                    v-for="(token, ti) in item.row.right.render"
                    :key="ti"
                    :class="[`d-${token.diff}`, token.syntax]"
                  >{{ token.text }}</span></code>
                </template>
                <span v-else class="blank-side"></span>
              </div>
            </div>
          </template>
        </template>

        <template v-else>
          <template
            v-for="(item, itemIndex) in unifiedItems"
            :key="item.type === 'line' ? item.line.key : `gap-${itemIndex}`"
          >
            <div v-if="item.type === 'gap'" class="gap-row" @click="showOnlyChanges = false">
              ⋯ 省略 {{ item.count }} 行未更改内容 · 点击展开 ⋯
            </div>
            <div
              v-else
              class="diff-row one"
              :class="[`u-${item.line.kind}`, { active: item.line.hunkIndex === activeIndex }]"
              :data-hunk="item.line.hunkIndex ?? undefined"
            >
              <span class="gutter no">{{ item.line.numberLeft ?? '' }}</span>
              <span class="gutter no">{{ item.line.numberRight ?? '' }}</span>
              <span class="gutter sign">{{ item.line.prefix }}</span>
              <code class="content" :class="{ wrap }"><span
                v-for="(token, ti) in item.line.render"
                :key="ti"
                :class="[`d-${token.diff}`, token.syntax]"
              >{{ token.text }}</span></code>
            </div>
          </template>
        </template>
      </div>
    </section>

    <footer class="statusbar">
      <span>Alt + ↑ / ↓ 切换差异</span>
      <span>Ctrl/⌘ + Shift + S 交换两侧</span>
      <span>Ctrl/⌘ + Enter 查看统计</span>
      <span class="privacy">内容仅存于本机浏览器</span>
    </footer>

    <div v-if="toast" class="toast">{{ toast }}</div>
  </main>
</template>

<style scoped>
.page {
  max-width: 1280px;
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

.editors {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 14px;
  margin-bottom: 14px;
}

.editor {
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 12px;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  transition: border-color 0.15s, box-shadow 0.15s;
}

.editor.dropping {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px rgba(79, 70, 229, 0.12);
}

.editor-head,
.editor-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 9px 13px;
  font-size: 11px;
  color: var(--text-muted);
}

.editor-head {
  border-bottom: 1px solid var(--line);
}

.editor-foot {
  border-top: 1px solid var(--line);
}

.editor-title {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.editor-title strong {
  font-size: 12px;
  color: var(--text);
}

.dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex: none;
}

.dot.left {
  background: #c53030;
}

.dot.right {
  background: #2f855a;
}

.file-name {
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}

.editor-actions {
  display: flex;
  gap: 6px;
  flex: none;
}

textarea {
  width: 100%;
  min-height: 176px;
  resize: vertical;
  border: 0;
  outline: 0;
  padding: 13px 14px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  line-height: 1.7;
  color: var(--text);
  tab-size: 2;
}

textarea::placeholder {
  color: var(--text-muted);
}

.hidden-file {
  display: none;
}

.toolbar {
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 12px;
  padding: 11px 14px;
  margin-bottom: 12px;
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
  padding: 7px 12px;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: var(--surface);
  color: var(--text);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition: background 0.15s, border-color 0.15s, color 0.15s;
}

button:hover:not(:disabled) {
  border-color: var(--signal-border);
  background: var(--surface);
}

button:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

button.mini {
  padding: 5px 10px;
  font-size: 11px;
}

button.on {
  color: var(--accent);
  background: var(--signal-tint);
  border-color: var(--signal-border);
}

.segmented {
  display: inline-flex;
  padding: 2px;
  background: var(--surface);
  border-radius: 8px;
}

.segmented button {
  border: 0;
  background: transparent;
  padding: 5px 14px;
  border-radius: 6px;
}

.segmented button.on {
  background: var(--surface);
  color: var(--accent);
  box-shadow: 0 1px 3px rgba(17, 24, 39, 0.1);
}

.nav-count {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  color: var(--text-dim);
  min-width: 44px;
  text-align: center;
}

.divider {
  width: 1px;
  height: 18px;
  background: var(--line);
  margin: 0 2px;
}

.options label,
.select-label {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  color: var(--text);
}

.options input[type='checkbox'] {
  accent-color: var(--accent);
}

select {
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 3px 6px;
  font-size: 11px;
  background: var(--surface);
  color: var(--text);
}

.summary {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  padding: 2px 2px 12px;
  font-size: 12px;
}

.pill {
  border-radius: 999px;
  padding: 3px 10px;
  font-weight: 600;
  font-size: 11px;
}

.pill.add {
  color: var(--success);
  background: var(--success-tint);
}
.pill.del {
  color: var(--danger);
  background: var(--danger-tint);
}
.pill.mod {
  color: var(--warn);
  background: var(--warn-tint);
}
.pill.same {
  color: var(--success);
  background: var(--success-tint);
}

.muted {
  color: var(--text-muted);
}

.diff-panel {
  background: var(--surface-3);
  border: 1px solid var(--border);
  border-radius: 12px;
  overflow: hidden;
  box-shadow: 0 10px 30px rgba(15, 23, 42, 0.12);
}

.diff-head {
  display: grid;
  color: var(--text-dim);
  font-size: 11px;
  background: var(--surface-3);
  border-bottom: 1px solid var(--border);
  letter-spacing: 0.02em;
}

.diff-head.two {
  grid-template-columns: 1fr 1fr;
}

.diff-head span {
  padding: 9px 14px;
}

.diff-head.two span + span {
  border-left: 1px solid var(--border);
}

.diff-scroll {
  overflow: auto;
  max-height: 62vh;
  min-height: 220px;
}

.diff-empty {
  min-height: 220px;
  display: grid;
  place-items: center;
  padding: 24px;
  text-align: center;
  font-size: 13px;
  color: var(--text-dim);
}

.diff-row {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  line-height: 1.65;
}

.diff-row.two {
  display: grid;
  grid-template-columns: 1fr 1fr;
}

.diff-row.one {
  display: flex;
}

.diff-row.active {
  box-shadow: inset 3px 0 0 var(--signal);
}

.side {
  display: flex;
  min-width: 0;
  border-right: 1px solid var(--border);
}

.diff-row.two .side:last-child {
  border-right: 0;
}

.blank-side {
  flex: 1;
  background: repeating-linear-gradient(
    135deg,
    rgba(148, 163, 184, 0.04) 0 6px,
    transparent 6px 12px
  );
}

.gutter {
  flex: none;
  width: 44px;
  text-align: right;
  padding: 0 9px;
  color: var(--text);
  background: rgba(0, 0, 0, 0.16);
  user-select: none;
  border-right: 1px solid rgba(148, 163, 184, 0.08);
}

.gutter.sign {
  width: 22px;
  text-align: center;
  font-weight: 700;
}

.diff-row.one .gutter.sign {
  color: var(--text-dim);
}

.u-removed .gutter.sign {
  color: var(--danger);
}

.u-added .gutter.sign {
  color: #2f855a;
}

.content {
  flex: 1;
  min-width: 0;
  margin: 0;
  padding: 0 11px;
  color: #4a5b70;
  white-space: pre;
  tab-size: 2;
}

.content.wrap {
  white-space: pre-wrap;
  word-break: break-word;
}

.c-added {
  background: rgba(34, 197, 94, 0.1);
}
.c-removed {
  background: rgba(239, 68, 68, 0.1);
}
.c-modified {
  background: rgba(245, 158, 11, 0.09);
}
.u-added {
  background: rgba(34, 197, 94, 0.1);
}
.u-removed {
  background: rgba(239, 68, 68, 0.1);
}

.d-added {
  background: rgba(34, 197, 94, 0.3);
  border-radius: 2px;
}
.d-removed {
  background: rgba(239, 68, 68, 0.3);
  border-radius: 2px;
}

.tok-kw {
  color: #6d28d9;
}
.tok-str {
  color: #276749;
}
.tok-num {
  color: #b7791f;
}
.tok-com {
  color: var(--text-dim);
  font-style: italic;
}
.tok-type {
  color: #2b6cb0;
}

.gap-row {
  padding: 7px 14px;
  text-align: center;
  font-size: 11px;
  color: var(--text-dim);
  background: rgba(148, 163, 184, 0.06);
  border-top: 1px solid var(--border);
  border-bottom: 1px solid var(--border);
  cursor: pointer;
}

.gap-row:hover {
  color: #4a5b70;
  background: rgba(129, 140, 248, 0.08);
}

.statusbar {
  display: flex;
  gap: 16px;
  flex-wrap: wrap;
  padding: 12px 2px 0;
  font-size: 11px;
  color: var(--text-muted);
}

.statusbar .privacy {
  margin-left: auto;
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

@media (max-width: 900px) {
  .editors {
    grid-template-columns: 1fr;
  }
  .diff-row.two {
    grid-template-columns: 1fr;
  }
  .diff-row.two .side {
    border-right: 0;
    border-bottom: 1px solid var(--border);
  }
  .side[data-side]::before {
    content: attr(data-side);
    flex: none;
    width: 30px;
    padding: 0 4px;
    color: var(--text);
    font-size: 10px;
    text-align: center;
    align-self: center;
  }
  .statusbar .privacy {
    margin-left: 0;
  }
}
</style>
