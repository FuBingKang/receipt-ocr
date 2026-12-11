<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, type Ref } from 'vue';
import {
  createOcrClient,
  getConfiguredProvider,
  resolveEngine,
  type OcrClient,
  type OcrLine,
  type OcrProvider,
} from '../ocr/client';
import { configuredEndpoint } from '../ocr/remoteClient';
import { extractReceiptV2 } from '../extract/v2/pipeline';
import { toLegacy } from '../extract/v2/legacy';
import { applyEdits } from '../schema/applyEdits';
import type { ReceiptV2 } from '../schema/v2';
import { projectReceipt } from '../schema/projection';
import type { ItemLine, ReceiptResult } from '../extract/types';
import { downloadCsv, downloadText, toCsv, type ReceiptRecord } from '../export/csv';
import { bumpHits, getTemplate } from '../store/templates';
import OcrLayoutCanvas from '../components/OcrLayoutCanvas.vue';
import {
  buildFieldMatches,
  FIELD_KEYS,
  FIELD_LABELS,
  fieldLabelsByLine,
  type FieldKey,
  type FieldMatch,
  type MatchBasis,
} from '../visual/ocrLayout';

/** 识别引擎：默认 local（纯浏览器），remote 为本机 127.0.0.1 服务 */
const provider = ref<OcrProvider>(getConfiguredProvider());
let client: OcrClient = createOcrClient(provider.value);
/** 本次识别是否发生过「服务端 → 本地」回退；决定提示文案与 engine 标注 */
const fallbackUsed = ref(false);

/**
 * remote 引擎的隐私提示：端点指向本机回环时才承诺「不发公网」；
 * 一旦 VITE_OCR_ENDPOINT 指向远端（如 Railway 公网域名），如实告知图片会经公网上传。
 */
const remotePrivacyHint = computed(() => {
  const endpoint = configuredEndpoint();
  const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(endpoint);
  return isLocal
    ? '图片将上传至本机 OCR 服务（127.0.0.1），不会发往公网。请先启动 server/ 服务。'
    : `图片将上传至远端 OCR 服务（${endpoint}），会经公网传输。`;
});

/** 切换 provider 时销毁旧客户端（含在途请求），再按新选择重建 */
function setProvider(next: OcrProvider): void {
  if (busy.value || next === provider.value) return;
  client.terminate();
  client = createOcrClient(next);
  provider.value = next;
  fallbackUsed.value = false;
  error.value = '';
  // 原 OCR 行属于上一次引擎的产物：切换引擎后不再展示版面还原与溯源映射
  ocrLines.value = [];
  clearFocus();
}

const busy = ref(false);
const progress = ref({
  done: 0,
  total: 0,
  stage: '',
  bytesLoaded: 0,
  bytesTotal: 0,
  percent: 0,
  file: '',
});
const mb = (n: number): string => (n / 1048576).toFixed(1);
const modelFileLabel = computed(() =>
  progress.value.file === 'detection'
    ? '检测模型'
    : progress.value.file === 'recognition'
      ? '识别模型'
      : '模型',
);
const previewUrl = ref('');
const rawRows = ref<string[]>([]);
/** 本次识别的原始 OCR 行（含 bbox），版面还原与字段溯源的共同数据源 */
const ocrLines = shallowRef<OcrLine[]>([]);
/** 识别产出的 v2 契约（对外输出的数据源） */
const result = shallowRef<ReceiptV2 | null>(null);
/** v2 → 旧编辑态的适配结果，供已有校对 UI 复用 */
const legacy = shallowRef<ReceiptResult | null>(null);
const error = ref('');
const templateMsg = ref('');

// 结果区只展示 6 个字段，且都可直接编辑
const mallInput = ref('');
const merchantInput = ref('');
const dateInput = ref('');
const timeInput = ref('');
const totalInput = ref('');
const ticketNoInput = ref('');

/** 字段卡片共用 6 个输入框 ref，编辑行为与原有能力完全一致 */
const fieldValues: Record<FieldKey, Ref<string>> = {
  mall: mallInput,
  shop: merchantInput,
  date: dateInput,
  time: timeInput,
  serialNo: ticketNoInput,
  amount: totalInput,
};

// ---- 文本版面 ↔ 结构化字段的双向对应 ----

type FocusTarget =
  | { kind: 'line'; index: number }
  | { kind: 'field'; field: FieldKey };

const hoverTarget = ref<FocusTarget | null>(null);
const pinnedTarget = ref<FocusTarget | null>(null);
const activeTarget = computed<FocusTarget | null>(
  () => hoverTarget.value ?? pinnedTarget.value,
);

const fieldMatches = computed<FieldMatch[]>(() =>
  buildFieldMatches(ocrLines.value, result.value),
);
const matchByField = computed<Record<FieldKey, FieldMatch>>(() => {
  const out = {} as Record<FieldKey, FieldMatch>;
  for (const match of fieldMatches.value) out[match.field] = match;
  return out;
});
const lineLabels = computed(() => fieldLabelsByLine(fieldMatches.value));

const BASIS_LABEL: Record<MatchBasis, string> = {
  bbox: 'bbox 定位',
  text: '原文匹配',
  none: '未定位',
};

function sameTarget(a: FocusTarget | null, b: FocusTarget): boolean {
  if (!a || a.kind !== b.kind) return false;
  return a.kind === 'line' && b.kind === 'line'
    ? a.index === b.index
    : a.kind === 'field' && b.kind === 'field'
      ? a.field === b.field
      : false;
}

function clearFocus(): void {
  hoverTarget.value = null;
  pinnedTarget.value = null;
}

function togglePin(target: FocusTarget): void {
  pinnedTarget.value = sameTarget(pinnedTarget.value, target) ? null : target;
}

function onLineHover(index: number | null): void {
  hoverTarget.value = index === null ? null : { kind: 'line', index };
}

function onLineClick(index: number): void {
  togglePin({ kind: 'line', index });
}

const highlightedIndices = computed<number[]>(() => {
  const target = activeTarget.value;
  if (!target) return [];
  if (target.kind === 'line') return [target.index];
  return matchByField.value[target.field]?.lineIndices ?? [];
});

const highlightedFields = computed<FieldKey[]>(() => {
  const target = activeTarget.value;
  if (!target) return [];
  if (target.kind === 'field') return [target.field];
  return FIELD_KEYS.filter((key) =>
    (matchByField.value[key]?.lineIndices ?? []).includes(target.index),
  );
});

const detailIndex = computed<number | null>(() => {
  const target = activeTarget.value;
  if (target?.kind === 'line') return target.index;
  return highlightedIndices.value[0] ?? null;
});

function matchedText(match: FieldMatch): string {
  return match.lineIndices
    .map((index) => ocrLines.value[index]?.text?.trim() ?? '')
    .filter(Boolean)
    .join(' / ');
}

function matchedConfidence(match: FieldMatch): string {
  const line = ocrLines.value[match.lineIndices[0] ?? -1];
  return line ? `${Math.round(line.confidence * 100)}%` : '';
}

const numOrNull = (v: string): number | null => {
  const s = v.trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};

const currentTotal = computed(() => numOrNull(totalInput.value));

// 导出门槛只看用户能改的金额字段是否合法；不再被隐藏的明细输入挡住
const canExport = computed(
  () => totalInput.value.trim() === '' || currentTotal.value !== null,
);

async function onFileChange(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;

  error.value = '';
  fallbackUsed.value = false;
  result.value = null;
  legacy.value = null;
  rawRows.value = [];
  ocrLines.value = [];
  clearFocus();
  templateMsg.value = '';
  mallInput.value = '';
  merchantInput.value = '';
  dateInput.value = '';
  timeInput.value = '';
  totalInput.value = '';
  ticketNoInput.value = '';
  if (previewUrl.value) URL.revokeObjectURL(previewUrl.value);
  previewUrl.value = URL.createObjectURL(file);

  busy.value = true;
  try {
    const lines: OcrLine[] = await client.recognize(file, (done, total, stage, detail) => {
      if (detail?.fallback) fallbackUsed.value = true;
      progress.value = {
        done,
        total,
        stage,
        bytesLoaded: detail?.bytesLoaded ?? 0,
        bytesTotal: detail?.bytesTotal ?? 0,
        percent: detail?.percent ?? 0,
        file: detail?.file ?? '',
      };
    });
    // provider 只影响 OCR 文本来源；抽取管线完全不感知，仅在 UI 层按「provider + 是否回退」标注引擎。
    const extracted = extractReceiptV2(lines);
    const engine = resolveEngine(provider.value, fallbackUsed.value);
    const r: ReceiptV2 = { ...extracted, quality: { ...extracted.quality, engine } };
    const l = toLegacy(r);
    result.value = r;
    legacy.value = l;
    rawRows.value = l.rawRows;
    // 保留原始行与 bbox，供版面还原画布及字段溯源使用
    ocrLines.value = lines;
    // 展示层 6 字段由投影统一提供；底层 v2 契约不变，导出仍走完整结构化数据
    const summary = projectReceipt(r);
    mallInput.value = summary.mall;
    merchantInput.value = summary.shop;
    dateInput.value = summary.date;
    timeInput.value = summary.time;
    ticketNoInput.value = summary.serialNo;
    totalInput.value = summary.amount;

    // 商户识别不准时，用上次人工确认过的名字兜底
    if (merchantInput.value && (l.merchant?.confidence ?? 0) < 0.7) {
      const tpl = await getTemplate(merchantInput.value);
      if (tpl) {
        merchantInput.value = tpl.merchant;
        await bumpHits(tpl);
        templateMsg.value = `已套用模板：${tpl.merchant}（第 ${tpl.hits + 1} 次）`;
      }
    }
  } catch (err) {
    error.value = (err as Error).message || '识别失败';
  } finally {
    busy.value = false;
  }
}

/** 从底层 v2 契约取明细 / 调整项，导出保持完整结构化，不因展示收窄而丢数据 */
const exportedItems = computed<ItemLine[]>(() =>
  (result.value?.line_items ?? []).map((i) => ({
    name: i.name,
    ...(i.qty !== undefined ? { qty: i.qty } : {}),
    ...(i.unit_price !== undefined ? { unit_price: i.unit_price } : {}),
    amount: i.amount,
  })),
);
const exportedCharges = computed<ItemLine[]>(() =>
  (result.value?.adjustments ?? []).map((a) => ({ name: a.label, amount: a.amount })),
);

function buildRecord(): ReceiptRecord | null {
  if (!legacy.value || !canExport.value) return null;
  return {
    merchant: merchantInput.value.trim(),
    date: dateInput.value.trim(),
    time: timeInput.value.trim(),
    ticketNo: ticketNoInput.value.trim(),
    total: currentTotal.value,
    items: exportedItems.value,
    charges: exportedCharges.value,
  };
}

/** 校对态合并回 v2 契约：复制 / 导出的永远是同一份 Schema，不是扁平文本 */
function buildV2(): ReceiptV2 | null {
  const record = buildRecord();
  if (!record || !result.value) return null;
  const payload = applyEdits(result.value, record);
  // 商场是展示层投影字段，不属于 KIE 识别结果；手填后写入 extras.mall 随导出带走，
  // 不新增 Schema 顶层字段、不动识别链路。
  const mall = mallInput.value.trim();
  if (!mall) return payload;
  return { ...payload, extras: { ...payload.extras, mall } };
}

async function copyJson() {
  const payload = buildV2();
  if (!payload) return;
  await navigator.clipboard.writeText(JSON.stringify(payload, null, 2));
}

function exportCsv() {
  const record = buildRecord();
  if (!record) return;
  const name = `receipt-${record.date || 'unknown'}-${record.merchant || 'shop'}.csv`;
  downloadCsv(name.replace(/[\\/:*?"<>|]/g, '_'), toCsv([record]));
}

function exportJson() {
  const payload = buildV2();
  if (!payload) return;
  const day = payload.transaction_at?.value.slice(0, 10) ?? 'unknown';
  const name = `receipt-${day}-${payload.merchant?.value || 'shop'}.json`;
  downloadText(
    name.replace(/[\\/:*?"<>|]/g, '_'),
    JSON.stringify(payload, null, 2),
    'application/json;charset=utf-8',
  );
}

onBeforeUnmount(() => {
  client.terminate();
  if (previewUrl.value) URL.revokeObjectURL(previewUrl.value);
});
</script>

<template>
  <main class="page">
    <header>
      <h1>小票识别</h1>
      <p class="sub">识别小票，只显示商场 / 店铺 / 日期 / 时间 / 流水号 / 金额 · 本地优先，可选本机服务 OCR</p>
    </header>

    <section class="uploader">
      <div class="provider">
        <span class="provider-label">识别引擎</span>
        <button
          type="button"
          class="provider-option"
          :class="{ active: provider === 'local' }"
          :disabled="busy"
          :aria-pressed="provider === 'local'"
          @click="setProvider('local')"
        >
          本地 v5
        </button>
        <button
          type="button"
          class="provider-option"
          :class="{ active: provider === 'remote' }"
          :disabled="busy"
          :aria-pressed="provider === 'remote'"
          @click="setProvider('remote')"
        >
          服务端 medium
        </button>
      </div>
      <p v-if="provider === 'remote'" class="privacy">
        {{ remotePrivacyHint }}
      </p>
      <input type="file" accept="image/*" :disabled="busy" @change="onFileChange" />
      <p v-if="busy" class="status">
        <template v-if="progress.stage === 'loading-model'">
          正在下载{{ modelFileLabel }} {{ progress.percent }}%（{{ mb(progress.bytesLoaded) }} / {{ mb(progress.bytesTotal) }} MB）
        </template>
        <template v-else-if="progress.stage === 'engine-init'">
          模型已就位，正在初始化推理引擎（约 29MB WASM）…
        </template>
        <template v-else-if="progress.stage === 'recognizing'">
          正在识别 {{ progress.done }} / {{ progress.total || '…' }}
        </template>
        <template v-else>正在准备识别…{{ progress.stage }}</template>
      </p>
      <div v-if="busy && progress.stage === 'loading-model'" class="progress-track">
        <i :style="{ width: progress.percent + '%' }" />
      </div>
      <p v-if="error" class="error">{{ error }}</p>
      <p v-if="fallbackUsed" class="fallback-notice">
        服务端不可用，已回退到本地识别；本次结果按 local 引擎标注。
      </p>
    </section>

    <div v-if="previewUrl" class="layout">
      <img :src="previewUrl" alt="小票预览" class="preview" />

      <div v-if="result && legacy" class="panel">
        <p v-if="templateMsg" class="hint">{{ templateMsg }}</p>

        <label class="field">
          <span>商场</span>
          <input v-model="mallInput" placeholder="未识别" />
        </label>

        <label class="field">
          <span>店铺</span>
          <input v-model="merchantInput" placeholder="未识别" />
        </label>

        <label class="field">
          <span>日期</span>
          <input v-model="dateInput" placeholder="YYYY-MM-DD" />
        </label>

        <label class="field">
          <span>时间</span>
          <input v-model="timeInput" placeholder="HH:MM:SS" />
        </label>

        <label class="field">
          <span>流水号</span>
          <input v-model="ticketNoInput" placeholder="未识别" />
        </label>

        <label class="field">
          <span>金额</span>
          <input v-model="totalInput" inputmode="decimal" placeholder="0.00" />
        </label>

        <div class="actions">
          <button :disabled="!canExport" @click="exportCsv">导出 CSV</button>
          <button class="ghost" :disabled="!canExport" @click="exportJson">导出 JSON</button>
          <button class="ghost" :disabled="!canExport" @click="copyJson">复制 JSON</button>
        </div>
      </div>
    </div>

    <section v-if="result && legacy" class="visual-section">
      <div class="section-head">
        <h2>文本版面还原与结构对应</h2>
        <span class="section-note">彩色框 = 一条 OCR 文本行；点击字段或文本行可双向定位</span>
        <span v-if="result.quality.needs_review" class="review-badge">待人工复核</span>
      </div>
      <p v-if="result.quality.needs_review && result.quality.warnings.length" class="warning-list">
        {{ result.quality.warnings.join('；') }}
      </p>

      <div v-if="ocrLines.length" class="visual-grid">
        <div class="visual-col">
          <h3>还原画布</h3>
          <OcrLayoutCanvas
            :lines="ocrLines"
            :highlighted-indices="highlightedIndices"
            :line-labels="lineLabels"
            :detail-index="detailIndex"
            @line-hover="onLineHover"
            @line-click="onLineClick"
          />
        </div>

        <div class="visual-col">
          <h3>结构化结果（可编辑）</h3>
          <p class="col-note">字段色点与画布文本行同色；未定位的字段不会编造对应关系。</p>
          <div class="field-cards">
            <div
              v-for="key in FIELD_KEYS"
              :key="key"
              class="field-card"
              :class="{
                active: highlightedFields.includes(key),
                located: matchByField[key].basis !== 'none',
              }"
              :style="{ borderLeftColor: matchByField[key].color ?? '#d8dae2' }"
              @mouseenter="hoverTarget = { kind: 'field', field: key }"
              @mouseleave="hoverTarget = null"
            >
              <button
                type="button"
                class="field-head"
                :aria-pressed="!!(pinnedTarget && pinnedTarget.kind === 'field' && pinnedTarget.field === key)"
                @click="togglePin({ kind: 'field', field: key })"
              >
                <span
                  class="color-dot"
                  :style="{ background: matchByField[key].color ?? '#b6bac4' }"
                />
                <strong>{{ FIELD_LABELS[key] }}</strong>
                <span class="basis" :class="matchByField[key].basis">
                  {{ BASIS_LABEL[matchByField[key].basis] }}
                </span>
              </button>
              <input
                v-model="fieldValues[key].value"
                class="field-input"
                :placeholder="key === 'amount' ? '0.00' : '未识别'"
                :inputmode="key === 'amount' ? 'decimal' : 'text'"
              />
              <p v-if="matchByField[key].lineIndices.length" class="source-line">
                票面原文：{{ matchedText(matchByField[key]) }}
                <span class="confidence"> · {{ matchedConfidence(matchByField[key]) }}</span>
                · {{ matchByField[key].note }}
              </p>
              <p v-else class="source-line missing">
                {{ matchByField[key].note }}
                <span v-if="matchByField[key].source"> · 来源：{{ matchByField[key].source }}</span>
              </p>
            </div>
          </div>
        </div>
      </div>
      <p v-else class="empty-note">
        已切换识别引擎，原始 OCR 行已清空；重新选择图片即可再次查看版面还原。
      </p>
    </section>
  </main>
</template>

<style scoped>
.page { max-width: 1120px; font-family: var(--font-body); color: var(--text); }
h1 { font-size: 22px; margin: 0 0 6px; }
h2 { font-size: 16px; margin: 0; }
h3 { font-size: 13px; margin: 0 0 8px; color: var(--text); }
.sub { color: var(--text-dim); font-size: 13px; margin: 0 0 24px; }
.uploader { margin-bottom: 20px; }
.provider { display: flex; align-items: center; gap: 8px; margin-bottom: 10px; }
.provider-label { font-size: 13px; color: var(--text-dim); }
.provider-option { padding: 6px 12px; background: var(--surface); color: var(--text); border: 1px solid var(--border); font-size: 12px; }
.provider-option.active { background: var(--surface-3); color: var(--text); border-color: var(--border); }
.privacy { margin: 0 0 10px; padding: 7px 10px; border: 1px solid var(--success); border-radius: 6px; background: var(--success-tint); color: var(--success); font-size: 12px; }
.status { font-size: 13px; color: var(--text-dim); }
.progress-track { height: 6px; background: var(--surface); border-radius: 999px; overflow: hidden; max-width: 420px; }
.progress-track i { display: block; height: 100%; background: var(--surface-3); border-radius: 999px; transition: width .2s ease; }
.error { color: var(--danger); font-size: 13px; }
.fallback-notice { margin: 6px 0 0; padding: 7px 10px; border: 1px solid var(--border); border-radius: 6px; background: var(--warn-tint); color: var(--warn); font-size: 12px; }
.layout { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; }
.preview { width: 100%; border: 1px solid var(--border); border-radius: 8px; object-fit: contain; max-height: 70vh; }
.panel { display: flex; flex-direction: column; gap: 10px; }
.field { display: grid; grid-template-columns: 56px 1fr; align-items: center; gap: 8px; font-size: 14px; }
.field span { color: var(--text-dim); }
.field input { padding: 7px 9px; border: 1px solid var(--border); border-radius: 6px; font-size: 14px; }
.hint { font-size: 12px; color: var(--success); margin: 0; }
.actions { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 12px; }
input[type='file'] {
  font-family: var(--font-body);
  font-size: 13px;
  color: var(--text);
  padding: 7px 12px;
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: 4px;
  cursor: pointer;
}
input[type='file']::file-selector-button {
  padding: 7px 14px;
  margin-right: 12px;
  border: none;
  border-radius: 3px;
  background: var(--signal);
  color: var(--on-signal);
  font-family: var(--font-body);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}
input[type='file']::file-selector-button:hover {
  background: var(--signal-soft);
}
button { padding: 8px 16px; border: none; border-radius: 6px; background: var(--surface-3); color: var(--text); font-size: 13px; cursor: pointer; }
button.ghost { background: var(--surface); color: var(--text); border: 1px solid var(--border); }
button:hover { opacity: .88; }
button:disabled { opacity: .45; cursor: not-allowed; }

.visual-section { margin-top: 24px; padding-top: 20px; border-top: 1px solid var(--line, var(--border)); }
.section-head { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; margin-bottom: 14px; }
.section-note { font-size: 12px; color: var(--text-dim); }
.review-badge { margin-left: auto; padding: 3px 8px; border: 1px solid var(--border); border-radius: 999px; background: var(--warn-tint); color: var(--warn); font-size: 11px; }
.warning-list { margin: -4px 0 14px; font-size: 12px; color: var(--warn); line-height: 1.5; }
.visual-grid { display: grid; grid-template-columns: minmax(0, 1.05fr) minmax(0, 0.95fr); gap: 24px; align-items: start; }
.visual-col { min-width: 0; }
.col-note { margin: -2px 0 10px; font-size: 12px; color: var(--text-dim); line-height: 1.5; }
.field-cards { display: grid; gap: 8px; }
.field-card { padding: 9px 10px 9px 12px; border: 1px solid var(--border); border-left: 3px solid var(--border); border-radius: 8px; background: var(--surface); transition: border-color .15s ease, box-shadow .15s ease, background .15s ease; }
.field-card.active { background: var(--signal-tint); box-shadow: 0 0 0 2px var(--signal-border); }
.field-head { display: flex; align-items: center; gap: 7px; width: 100%; padding: 0; background: transparent; color: inherit; font-size: 12px; text-align: left; }
.color-dot { width: 9px; height: 9px; flex: none; border-radius: 50%; }
.basis { margin-left: auto; padding: 1px 6px; border-radius: 999px; background: var(--surface); color: var(--text-dim); font-size: 10px; }
.basis.bbox { background: var(--success-tint); color: var(--success); }
.basis.text { background: var(--surface); color: var(--success); }
.field-input { width: 100%; margin-top: 7px; padding: 6px 8px; border: 1px solid var(--border); border-radius: 6px; font-size: 13px; }
.source-line { margin: 6px 0 0; font-size: 11px; color: var(--text-dim); line-height: 1.5; word-break: break-all; }
.source-line.missing { color: var(--warn); }
.confidence { color: var(--text-muted); }
.empty-note { margin: 0; padding: 20px 12px; border: 1px dashed var(--border); border-radius: 8px; color: var(--text-dim); font-size: 12px; text-align: center; }

@media (max-width: 960px) {
  .visual-grid { grid-template-columns: 1fr; }
  .review-badge { margin-left: 0; }
}
@media (max-width: 760px) {
  .layout { grid-template-columns: 1fr; }
}
</style>
