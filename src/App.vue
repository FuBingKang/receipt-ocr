<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef } from 'vue';
import { createOcrClient, type OcrLine } from './ocr/client';
import { extractReceipt } from './extract/extract';
import { validateRecord } from './extract/validate';
import type { ReceiptResult } from './extract/types';
import { downloadCsv, toCsv, type ReceiptRecord } from './export/csv';
import { getTemplate, saveTemplate } from './store/templates';

const client = createOcrClient();
const busy = ref(false);
const progress = ref({ done: 0, total: 0, stage: '' });
const previewUrl = ref('');
const rawRows = ref<string[]>([]);
const result = shallowRef<ReceiptResult | null>(null);
const error = ref('');
const templateMsg = ref('');
const savedMsg = ref('');

// 可编辑字段单独用 ref，避免模板里对 nullable 对象做 v-model
const merchantInput = ref('');
const dateInput = ref('');
const totalInput = ref('');
const ticketNoInput = ref('');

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

const issues = computed(() =>
  result.value
    ? validateRecord({
        merchant: merchantInput.value,
        date: dateInput.value,
        total: currentTotal.value,
        items: result.value.items,
        charges: result.value.charges,
      })
    : [],
);

const issueOf = (field: 'merchant' | 'date' | 'total') => issues.value.filter((i) => i.field === field);

async function onFileChange(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;

  error.value = '';
  result.value = null;
  rawRows.value = [];
  templateMsg.value = '';
  savedMsg.value = '';
  merchantInput.value = '';
  dateInput.value = '';
  totalInput.value = '';
  ticketNoInput.value = '';
  if (previewUrl.value) URL.revokeObjectURL(previewUrl.value);
  previewUrl.value = URL.createObjectURL(file);

  busy.value = true;
  try {
    const lines: OcrLine[] = await client.recognize(file, (done, total, stage) => {
      progress.value = { done, total, stage };
    });
    const r = extractReceipt(lines);
    result.value = r;
    rawRows.value = r.rawRows;
    merchantInput.value = r.merchant?.value ?? '';
    dateInput.value = r.date?.value ?? '';
    ticketNoInput.value = r.ticketNo?.value ?? '';
    totalInput.value = r.total ? r.total.value.toFixed(2) : '';

    // 商户识别不准时，用上次人工确认过的名字兜底
    if (merchantInput.value && (r.merchant?.confidence ?? 0) < 0.7) {
      const tpl = await getTemplate(merchantInput.value);
      if (tpl) {
        merchantInput.value = tpl.merchant;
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
  if (!result.value) return null;
  return {
    merchant: merchantInput.value.trim(),
    date: dateInput.value.trim(),
    time: result.value.time ?? '',
    ticketNo: ticketNoInput.value.trim(),
    total: currentTotal.value,
    items: result.value.items,
    charges: result.value.charges,
  };
}

async function copyJson() {
  const record = buildRecord();
  if (!record) return;
  const payload = { ...record, tax: result.value?.tax?.value ?? null, warnings: result.value?.warnings ?? [] };
  await navigator.clipboard.writeText(JSON.stringify(payload, null, 2));
}

function exportCsv() {
  const record = buildRecord();
  if (!record) return;
  const name = `receipt-${record.date || 'unknown'}-${record.merchant || 'shop'}.csv`;
  downloadCsv(name.replace(/[\\/:*?"<>|]/g, '_'), toCsv([record]));
}

async function rememberMerchant() {
  if (!result.value || !merchantInput.value.trim()) return;
  const saved = await saveTemplate({
    merchant: merchantInput.value,
    chargeNames: result.value.charges.map((c) => c.name),
    totalAnchor: result.value.total?.source,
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
      <p class="sub">餐饮 / 超市 · 图片不上传，全部在浏览器本地运算</p>
    </header>

    <section class="uploader">
      <input type="file" accept="image/*" :disabled="busy" @change="onFileChange" />
      <p v-if="busy" class="status">
        正在识别 {{ progress.done }} / {{ progress.total || '…' }}
        <span v-if="progress.stage === 'loading-model'">（首次加载模型，约 20MB）</span>
      </p>
      <p v-if="error" class="error">{{ error }}</p>
    </section>

    <div v-if="previewUrl" class="layout">
      <img :src="previewUrl" alt="小票预览" class="preview" />

      <div v-if="result" class="panel">
        <p v-if="templateMsg" class="hint">{{ templateMsg }}</p>

        <label class="field">
          <span>商户</span>
          <input v-model="merchantInput" placeholder="未识别" />
          <b class="badge" :class="confLevel(result.merchant?.confidence)">
            {{ levelText[confLevel(result.merchant?.confidence)] }}
          </b>
        </label>
        <p v-for="i in issueOf('merchant')" :key="i.message" class="issue warn">{{ i.message }}</p>

        <label class="field">
          <span>日期</span>
          <input v-model="dateInput" placeholder="YYYY-MM-DD" />
          <b class="badge" :class="confLevel(result.date?.confidence)">
            {{ levelText[confLevel(result.date?.confidence)] }}
          </b>
        </label>
        <p v-for="i in issueOf('date')" :key="i.message" class="issue error">{{ i.message }}</p>

        <label class="field">
          <span>合计</span>
          <input v-model="totalInput" inputmode="decimal" />
          <b class="badge" :class="confLevel(result.total?.confidence)">
            {{ levelText[confLevel(result.total?.confidence)] }}
          </b>
        </label>
        <p v-for="i in issueOf('total')" :key="i.message" class="issue" :class="i.level">{{ i.message }}</p>

        <label class="field">
          <span>单号</span>
          <input v-model="ticketNoInput" placeholder="未识别" />
          <b class="badge" :class="confLevel(result.ticketNo?.confidence)">
            {{ levelText[confLevel(result.ticketNo?.confidence)] }}
          </b>
        </label>

        <ul v-if="result.warnings.length" class="warnings">
          <li v-for="w in result.warnings" :key="w">{{ w }}</li>
        </ul>

        <details v-if="result.items.length" open>
          <summary>明细 {{ result.items.length }} 项（求和 {{ result.itemSum.toFixed(2) }}）</summary>
          <table>
            <thead>
              <tr><th>品名</th><th>数量</th><th>单价</th><th>金额</th></tr>
            </thead>
            <tbody>
              <tr v-for="(it, i) in result.items" :key="i">
                <td>{{ it.name }}</td>
                <td>{{ it.qty ?? '-' }}</td>
                <td>{{ it.unitPrice != null ? it.unitPrice.toFixed(2) : '-' }}</td>
                <td>{{ it.amount.toFixed(2) }}</td>
              </tr>
            </tbody>
          </table>
        </details>

        <details v-if="result.charges.length" open>
          <summary>附加费 {{ result.charges.length }} 项（合计 {{ result.chargeSum.toFixed(2) }}）</summary>
          <table>
            <tbody>
              <tr v-for="(c, i) in result.charges" :key="i">
                <td>{{ c.name }}</td>
                <td>{{ c.amount.toFixed(2) }}</td>
              </tr>
            </tbody>
          </table>
        </details>

        <details>
          <summary>识别原文</summary>
          <pre>{{ rawRows.join('\n') }}</pre>
        </details>

        <div class="actions">
          <button @click="exportCsv">导出 CSV</button>
          <button class="ghost" @click="copyJson">复制 JSON</button>
          <button class="ghost" @click="rememberMerchant">记住这个商户</button>
        </div>
        <p v-if="savedMsg" class="hint">{{ savedMsg }}</p>
      </div>
    </div>
  </main>
</template>

<style scoped>
.page { max-width: 1080px; margin: 0 auto; padding: 32px 20px; font-family: system-ui, -apple-system, 'PingFang SC', sans-serif; color: #1a1a1a; }
h1 { font-size: 22px; margin: 0 0 6px; }
.sub { color: #777; font-size: 13px; margin: 0 0 24px; }
.uploader { margin-bottom: 20px; }
.status { font-size: 13px; color: #555; }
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
.warnings { margin: 0; padding-left: 18px; color: #d35400; font-size: 13px; }
details { font-size: 13px; }
pre { background: #fafafa; padding: 10px; border-radius: 6px; overflow: auto; max-height: 240px; font-size: 12px; }
table { width: 100%; border-collapse: collapse; font-size: 13px; margin-top: 8px; }
th, td { text-align: left; padding: 4px 6px; border-bottom: 1px solid #eee; }
.actions { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 4px; }
button { padding: 8px 16px; border: none; border-radius: 6px; background: #1a1a1a; color: #fff; font-size: 13px; cursor: pointer; }
button.ghost { background: #fff; color: #333; border: 1px solid #dcdcdc; }
button:hover { opacity: .88; }
@media (max-width: 760px) { .layout { grid-template-columns: 1fr; } }
</style>
