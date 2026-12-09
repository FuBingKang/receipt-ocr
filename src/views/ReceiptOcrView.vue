<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef } from 'vue';
import { createOcrClient, type OcrLine } from '../ocr/client';
import { extractReceiptV2 } from '../extract/v2/pipeline';
import { toLegacy } from '../extract/v2/legacy';
import { applyEdits } from '../schema/applyEdits';
import type { ReceiptV2 } from '../schema/v2';
import { validateRecord, type Issue } from '../extract/validate';
import type { ItemLine, ReceiptResult } from '../extract/types';
import { downloadCsv, downloadText, toCsv, type ReceiptRecord } from '../export/csv';
import { bumpHits, getTemplate, saveTemplate } from '../store/templates';

const client = createOcrClient();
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
/** 识别产出的 v2 契约（对外输出的数据源） */
const result = shallowRef<ReceiptV2 | null>(null);
/** v2 → 旧编辑态的适配结果，供已有校对 UI 复用 */
const legacy = shallowRef<ReceiptResult | null>(null);
const error = ref('');
const templateMsg = ref('');
const savedMsg = ref('');

// 可编辑字段单独用 ref，避免模板里对 nullable 对象做 v-model。
// 数字输入用 string 存储，输入框清空时不会把正常数字变成 NaN。
interface EditableItem {
  name: string;
  qty: string;
  unitPrice: string;
  amount: string;
}
interface EditableCharge {
  name: string;
  amount: string;
}
const emptyItem = (): EditableItem => ({ name: '', qty: '', unitPrice: '', amount: '' });
const emptyCharge = (): EditableCharge => ({ name: '', amount: '' });

const merchantInput = ref('');
const dateInput = ref('');
const timeInput = ref('');
const totalInput = ref('');
const ticketNoInput = ref('');
const taxInput = ref('');
const itemsInput = ref<EditableItem[]>([]);
const chargesInput = ref<EditableCharge[]>([]);

const numOrNull = (v: string): number | null => {
  const s = v.trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};

type Level = 'high' | 'mid' | 'low' | 'none';
const confLevel = (c: number | undefined): Level => {
  if (typeof c !== 'number') return 'none';
  if (c >= 0.85) return 'high';
  if (c >= 0.7) return 'mid';
  return 'low';
};
const levelText: Record<Level, string> = { high: '高', mid: '中', low: '低', none: '—' };

const currentTotal = computed(() => {
  const n = Number(totalInput.value);
  return totalInput.value.trim() && Number.isFinite(n) ? n : null;
});

// 明细 / 附加费总是从编辑态构建，未填完整行的空值直接忽略
const editedItems = computed<ItemLine[]>(() =>
  itemsInput.value
    .map((it) => ({
      name: it.name.trim(),
      qty: numOrNull(it.qty) ?? undefined,
      unitPrice: numOrNull(it.unitPrice) ?? undefined,
      amount: numOrNull(it.amount) ?? 0,
    }))
    .filter((it) => it.name || it.amount > 0),
);
const editedCharges = computed<ItemLine[]>(() =>
  chargesInput.value
    .map((c) => ({ name: c.name.trim(), amount: numOrNull(c.amount) ?? 0 }))
    .filter((c) => c.name || c.amount > 0),
);
const itemSum = computed(() =>
  Math.round(editedItems.value.reduce((s, i) => s + i.amount, 0) * 100) / 100,
);
const chargeSum = computed(() =>
  Math.round(editedCharges.value.reduce((s, c) => s + c.amount, 0) * 100) / 100,
);

const numberIssues = computed(() => {
  const out: string[] = [];
  const check = (label: string, v: string) => {
    if (v.trim() && numOrNull(v) === null) out.push(`${label} 不是有效数字`);
  };
  itemsInput.value.forEach((it, i) => {
    check(`明细第 ${i + 1} 行数量`, it.qty);
    check(`明细第 ${i + 1} 行单价`, it.unitPrice);
    check(`明细第 ${i + 1} 行金额`, it.amount);
  });
  chargesInput.value.forEach((c, i) => check(`附加费第 ${i + 1} 行金额`, c.amount));
  check('税额', taxInput.value);
  return out;
});
const canExport = computed(() => numberIssues.value.length === 0);

const issues = computed(() =>
  legacy.value
    ? validateRecord({
        merchant: merchantInput.value,
        date: dateInput.value,
        time: timeInput.value,
        total: currentTotal.value,
        tax: numOrNull(taxInput.value),
        items: editedItems.value,
        charges: editedCharges.value,
      })
    : [],
);

const issueOf = (field: Issue['field']) => issues.value.filter((i) => i.field === field);

// 识别时的"明细求和与合计不符"警告在人工修正后可能已失效，实时过滤掉
const displayWarnings = computed(() => {
  const list = legacy.value?.warnings ?? [];
  const sum = Math.round((itemSum.value + chargeSum.value) * 100) / 100;
  if (currentTotal.value !== null && Math.abs(currentTotal.value - sum) <= 0.02) {
    return list.filter((w) => !(w.startsWith('明细') && w.includes('求和')));
  }
  return list;
});

function addItem() {
  itemsInput.value.push(emptyItem());
}
function removeItem(i: number) {
  itemsInput.value.splice(i, 1);
}
function addCharge() {
  chargesInput.value.push(emptyCharge());
}
function removeCharge(i: number) {
  chargesInput.value.splice(i, 1);
}

async function onFileChange(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;

  error.value = '';
  result.value = null;
  legacy.value = null;
  rawRows.value = [];
  templateMsg.value = '';
  savedMsg.value = '';
  merchantInput.value = '';
  dateInput.value = '';
  timeInput.value = '';
  totalInput.value = '';
  ticketNoInput.value = '';
  taxInput.value = '';
  itemsInput.value = [];
  chargesInput.value = [];
  if (previewUrl.value) URL.revokeObjectURL(previewUrl.value);
  previewUrl.value = URL.createObjectURL(file);

  busy.value = true;
  try {
    const lines: OcrLine[] = await client.recognize(file, (done, total, stage, detail) => {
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
    const r = extractReceiptV2(lines);
    const l = toLegacy(r);
    result.value = r;
    legacy.value = l;
    rawRows.value = l.rawRows;
    merchantInput.value = l.merchant?.value ?? '';
    dateInput.value = l.date?.value ?? '';
    ticketNoInput.value = l.ticketNo?.value ?? '';
    totalInput.value = l.total ? l.total.value.toFixed(2) : '';
    timeInput.value = l.time ?? '';
    taxInput.value = l.tax ? l.tax.value.toFixed(2) : '';
    itemsInput.value = l.items.map((it) => ({
      name: it.name,
      qty: it.qty != null ? String(it.qty) : '',
      unitPrice: it.unitPrice != null ? it.unitPrice.toFixed(2) : '',
      amount: it.amount.toFixed(2),
    }));
    chargesInput.value = l.charges.map((c) => ({ name: c.name, amount: c.amount.toFixed(2) }));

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

function buildRecord(): ReceiptRecord | null {
  if (!legacy.value || !canExport.value) return null;
  return {
    merchant: merchantInput.value.trim(),
    date: dateInput.value.trim(),
    time: timeInput.value.trim(),
    ticketNo: ticketNoInput.value.trim(),
    total: currentTotal.value,
    items: editedItems.value,
    charges: editedCharges.value,
  };
}

/** 校对态合并回 v2 契约：复制 / 导出的永远是同一份 Schema，不是扁平文本 */
function buildV2(): ReceiptV2 | null {
  const record = buildRecord();
  if (!record || !result.value) return null;
  return applyEdits(result.value, record);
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

const structuredPreview = computed(() =>
  result.value ? JSON.stringify(result.value, null, 2) : '',
);

const categoryText = (c: ReceiptV2['category']): string =>
  ({ fnb: '餐饮', service: '生活服务', retail: '零售', unknown: '未判定' })[c];

async function rememberMerchant() {
  if (!legacy.value || !merchantInput.value.trim()) return;
  const saved = await saveTemplate({
    merchant: merchantInput.value,
    chargeNames: chargesInput.value.map((c) => c.name.trim()).filter(Boolean),
    totalAnchor: legacy.value.total?.source,
  });
  savedMsg.value = saved ? '已记住这个商户，下次自动套用' : '当前浏览器禁用了本地存储，无法记住';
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
      <p class="sub">多商户模板 · 统一结构化 JSON 输出 · 图片不上传，全部在浏览器本地运算</p>
    </header>

    <section class="uploader">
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
        <template v-else>正在准备识别…</template>
      </p>
      <div v-if="busy && progress.stage === 'loading-model'" class="progress-track">
        <i :style="{ width: progress.percent + '%' }" />
      </div>
      <p v-if="error" class="error">{{ error }}</p>
    </section>

    <div v-if="previewUrl" class="layout">
      <img :src="previewUrl" alt="小票预览" class="preview" />

      <div v-if="result && legacy" class="panel">
        <p v-if="templateMsg" class="hint">{{ templateMsg }}</p>

        <div class="quality" :class="{ review: result.quality.needs_review }">
          <b>结构化输出 v{{ result.schema_version }}</b>
          <span>业态 {{ categoryText(result.category) }}</span>
          <span>置信度 {{ (result.quality.overall * 100).toFixed(0) }}%</span>
          <span>引擎 {{ result.quality.engine }}</span>
          <span>{{ result.quality.needs_review ? '需人工复核' : '勾稽已通过' }}</span>
        </div>

        <label class="field">
          <span>商户</span>
          <input v-model="merchantInput" placeholder="未识别" />
          <b class="badge" :class="confLevel(legacy.merchant?.confidence)">
            {{ levelText[confLevel(legacy.merchant?.confidence)] }}
          </b>
        </label>
        <p v-for="i in issueOf('merchant')" :key="i.message" class="issue warn">{{ i.message }}</p>

        <label class="field">
          <span>日期</span>
          <input v-model="dateInput" placeholder="YYYY-MM-DD" />
          <b class="badge" :class="confLevel(legacy.date?.confidence)">
            {{ levelText[confLevel(legacy.date?.confidence)] }}
          </b>
        </label>
        <p v-for="i in issueOf('date')" :key="i.message" class="issue error">{{ i.message }}</p>

        <label class="field">
          <span>合计</span>
          <input v-model="totalInput" inputmode="decimal" />
          <b class="badge" :class="confLevel(legacy.total?.confidence)">
            {{ levelText[confLevel(legacy.total?.confidence)] }}
          </b>
        </label>
        <p v-for="i in issueOf('total')" :key="i.message" class="issue" :class="i.level">{{ i.message }}</p>

        <label class="field">
          <span>单号</span>
          <input v-model="ticketNoInput" placeholder="未识别" />
          <b class="badge" :class="confLevel(legacy.ticketNo?.confidence)">
            {{ levelText[confLevel(legacy.ticketNo?.confidence)] }}
          </b>
        </label>

        <label class="field">
          <span>时间</span>
          <input v-model="timeInput" placeholder="HH:MM" />
          <span />
        </label>
        <p v-for="i in issueOf('time')" :key="i.message" class="issue error">{{ i.message }}</p>

        <label class="field">
          <span>税额</span>
          <input v-model="taxInput" inputmode="decimal" placeholder="未识别" />
          <b class="badge" :class="confLevel(legacy.tax?.confidence)">
            {{ levelText[confLevel(legacy.tax?.confidence)] }}
          </b>
        </label>
        <p v-for="i in issueOf('tax')" :key="i.message" class="issue error">{{ i.message }}</p>

        <ul v-if="displayWarnings.length" class="warnings">
          <li v-for="w in displayWarnings" :key="w">{{ w }}</li>
        </ul>

        <details open>
          <summary>明细 {{ itemsInput.length }} 项（求和 {{ itemSum.toFixed(2) }}）</summary>
          <table class="edit-table">
            <thead>
              <tr><th>品名</th><th>数量</th><th>单价</th><th>金额</th><th></th></tr>
            </thead>
            <tbody>
              <tr v-for="(it, i) in itemsInput" :key="i">
                <td><input v-model="it.name" placeholder="品名" /></td>
                <td><input v-model="it.qty" inputmode="decimal" placeholder="-" /></td>
                <td><input v-model="it.unitPrice" inputmode="decimal" placeholder="-" /></td>
                <td><input v-model="it.amount" inputmode="decimal" placeholder="0.00" /></td>
                <td><button type="button" class="danger" title="删除这一行" @click="removeItem(i)">×</button></td>
              </tr>
            </tbody>
          </table>
          <button type="button" class="ghost small" @click="addItem">+ 添加明细</button>
        </details>

        <details open>
          <summary>调整项 {{ chargesInput.length }} 项（合计 {{ chargeSum.toFixed(2) }}，折扣填负数）</summary>
          <table class="edit-table">
            <thead>
              <tr><th>名称</th><th>金额</th><th></th></tr>
            </thead>
            <tbody>
              <tr v-for="(c, i) in chargesInput" :key="i">
                <td><input v-model="c.name" placeholder="如：折扣 / 餐位费" /></td>
                <td><input v-model="c.amount" inputmode="decimal" placeholder="0.00" /></td>
                <td><button type="button" class="danger" title="删除这一行" @click="removeCharge(i)">×</button></td>
              </tr>
            </tbody>
          </table>
          <button type="button" class="ghost small" @click="addCharge">+ 添加附加费</button>
        </details>

        <p v-for="i in issueOf('items')" :key="i.message" class="issue error">{{ i.message }}</p>
        <p v-for="i in issueOf('charges')" :key="i.message" class="issue error">{{ i.message }}</p>
        <ul v-if="numberIssues.length" class="warnings">
          <li v-for="msg in numberIssues" :key="msg">{{ msg }}</li>
        </ul>

        <details>
          <summary>结构化输出预览（v2 契约，含字段级置信度与来源坐标）</summary>
          <pre>{{ structuredPreview }}</pre>
        </details>

        <details>
          <summary>识别原文</summary>
          <pre>{{ rawRows.join('\n') }}</pre>
        </details>

        <div class="actions">
          <button :disabled="!canExport" @click="exportCsv">导出 CSV</button>
          <button class="ghost" :disabled="!canExport" @click="exportJson">导出 JSON</button>
          <button class="ghost" :disabled="!canExport" @click="copyJson">复制 JSON</button>
          <button class="ghost" @click="rememberMerchant">记住这个商户</button>
        </div>
        <p v-if="savedMsg" class="hint">{{ savedMsg }}</p>
      </div>
    </div>
  </main>
</template>

<style scoped>
.page { max-width: 1120px; font-family: system-ui, -apple-system, 'PingFang SC', sans-serif; color: #1a1a1a; }
h1 { font-size: 22px; margin: 0 0 6px; }
.sub { color: #777; font-size: 13px; margin: 0 0 24px; }
.uploader { margin-bottom: 20px; }
.status { font-size: 13px; color: #555; }
.progress-track { height: 6px; background: #ececec; border-radius: 999px; overflow: hidden; max-width: 420px; }
.progress-track i { display: block; height: 100%; background: #1a1a1a; border-radius: 999px; transition: width .2s ease; }
.error { color: #c0392b; font-size: 13px; }
.layout { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; }
.preview { width: 100%; border: 1px solid #e6e6e6; border-radius: 8px; object-fit: contain; max-height: 70vh; }
.panel { display: flex; flex-direction: column; gap: 10px; }
.field { display: grid; grid-template-columns: 56px 1fr 34px; align-items: center; gap: 8px; font-size: 14px; }
.field span { color: #666; }
.field input { padding: 7px 9px; border: 1px solid #dcdcdc; border-radius: 6px; font-size: 14px; }
.badge { font-size: 11px; font-weight: 600; text-align: center; padding: 2px 0; border-radius: 4px; background: #f0f0f0; color: #888; }
.badge.high { background: #e8f5e9; color: #2e7d32; }
.badge.mid { background: #fff8e1; color: #b26a00; }
.badge.low { background: #fdecea; color: #c0392b; }
.issue { margin: -4px 0 0 64px; font-size: 12px; }
.issue.warn { color: #b26a00; }
.issue.error { color: #c0392b; }
.hint { font-size: 12px; color: #2e7d32; margin: 0; }
.quality { display: flex; flex-wrap: wrap; gap: 8px 14px; align-items: center; padding: 9px 11px; border: 1px solid #cfe8d3; background: #f2faf3; border-radius: 8px; font-size: 12px; color: #2e7d32; }
.quality.review { border-color: #f0d9a8; background: #fffaf0; color: #a86800; }
.quality b { font-weight: 600; }
.quality span { opacity: .9; }
.warnings { margin: 0; padding-left: 18px; color: #d35400; font-size: 13px; }
details { font-size: 13px; }
pre { background: #fafafa; padding: 10px; border-radius: 6px; overflow: auto; max-height: 240px; font-size: 12px; }
table { width: 100%; border-collapse: collapse; font-size: 13px; margin-top: 8px; }
th, td { text-align: left; padding: 4px 6px; border-bottom: 1px solid #eee; }
.actions { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 4px; }
button { padding: 8px 16px; border: none; border-radius: 6px; background: #1a1a1a; color: #fff; font-size: 13px; cursor: pointer; }
button.ghost { background: #fff; color: #333; border: 1px solid #dcdcdc; }
button:hover { opacity: .88; }
button:disabled { opacity: .45; cursor: not-allowed; }
button.small { padding: 5px 10px; margin-top: 6px; font-size: 12px; }
button.danger { background: #fff; color: #c0392b; border: 1px solid #f0c9c4; padding: 4px 8px; }
.edit-table input { width: 100%; min-width: 52px; box-sizing: border-box; padding: 5px 6px; border: 1px solid #dcdcdc; border-radius: 4px; font-size: 13px; }
.edit-table th:nth-child(2), .edit-table th:nth-child(3), .edit-table th:nth-child(4) { width: 72px; }
.edit-table td:last-child { width: 32px; }
@media (max-width: 760px) { .layout { grid-template-columns: 1fr; } }
</style>
