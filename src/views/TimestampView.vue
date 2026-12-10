<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import type {
  BatchOptions,
  Duration,
  OutputItem,
  Unit,
} from '../time/types';
import { UNITS, UNIT_MAP, parseTimestamp, precisionStrings } from '../time/units';
import {
  TZ_PRESETS,
  allTimeZoneIds,
  getOffsetMinutes,
  getWallParts,
  isValidTimeZone,
  localTimeZone,
  millisToInputValue,
  offsetLabel,
  timezoneLabel,
  wallTimeToUtc,
  wallToInputValue,
} from '../time/timezone';
import {
  FORMAT_TOKENS,
  PRESET_FORMATS,
  formatInZone,
  utcDateMillis,
} from '../time/format';
import { classifyInput, parseDateText, parseDateTimeLocal } from '../time/parse';
import {
  DEFAULT_ZONE_IDS,
  addDuration,
  batchConvert,
  buildConversion,
  dateToTimestamps,
  diffTimes,
  durationText,
} from '../time/convert';
import {
  CODE_SNIPPETS,
  FACTS,
  PRECISION_ROWS,
  keyMoments,
  type KeyMoment,
} from '../time/snippets';

const STORAGE_KEY = 'utiny:timestamp-tool:v1';
const ALL_ZONES = allTimeZoneIds();
const KEY_MOMENTS = keyMoments();

type TabId = 'convert' | 'date' | 'batch' | 'calc' | 'reference';
const TABS: { id: TabId; label: string }[] = [
  { id: 'convert', label: '时间戳互转' },
  { id: 'date', label: '日期 → 时间戳' },
  { id: 'batch', label: '批量转换' },
  { id: 'calc', label: '计算与格式化' },
  { id: 'reference', label: '速查手册' },
];

const tab = ref<TabId>('convert');
const toast = ref('');
let toastTimer: ReturnType<typeof setTimeout> | undefined;
function showToast(message: string): void {
  toast.value = message;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toast.value = ''), 1800);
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

/* ---------------- 实时时钟 ---------------- */
const clockMillis = ref(Date.now());
/** 秒级时钟：结果区只在跨秒时重算，避免每 100ms 重复执行几十次 Intl 格式化 */
const clockSecond = ref(Math.floor(Date.now() / 1000) * 1000);
const paused = ref(false);
let tickTimer: ReturnType<typeof setInterval> | undefined;
onMounted(() => {
  tickTimer = setInterval(() => {
    if (paused.value) return;
    const now = Date.now();
    clockMillis.value = now;
    const second = Math.floor(now / 1000) * 1000;
    if (second !== clockSecond.value) clockSecond.value = second;
  }, 100);
});
onBeforeUnmount(() => {
  if (tickTimer) clearInterval(tickTimer);
  if (toastTimer) clearTimeout(toastTimer);
});

/* ---------------- 全局设置 ---------------- */
const displayZone = ref(localTimeZone());
const assumedZone = ref(localTimeZone());
const unit = ref<Unit>('auto');
const zoneIds = ref<string[]>([...DEFAULT_ZONE_IDS]);
const zoneToAdd = ref('Asia/Tokyo');

const zoneOptions = computed(() => [
  { label: '常用时区', items: TZ_PRESETS.map((item) => ({ id: item.id, label: item.label })) },
  {
    label: `全部 IANA 时区（${ALL_ZONES.length}）`,
    items: ALL_ZONES.map((id) => ({ id, label: timezoneLabel(id) })),
  },
]);

const groupUnitOptions: { id: Unit; label: string }[] = [
  { id: 'auto', label: '自动识别' },
  ...UNITS.map((item) => ({ id: item.key as Unit, label: `${item.label}（${item.digits}）` })),
];

/* ---------------- 互转 ---------------- */
const rawInput = ref('');

interface SmartInput {
  type: 'timestamp' | 'date' | 'error' | 'empty';
  raw: string;
  note: string;
}
const smart = computed<SmartInput>(() => {
  const text = rawInput.value.trim();
  if (!text) return { type: 'empty', raw: '', note: '' };
  const classified = classifyInput(text, displayZone.value);
  if (classified.kind === 'timestamp') {
    if (!classified.parsed.ok) {
      return { type: 'error', raw: text, note: classified.parsed.error ?? '无法解析' };
    }
    return {
      type: 'timestamp',
      raw: text,
      note: `按${UNIT_MAP[classified.parsed.unit].label}解析${classified.parsed.adjusted ? '（已按年份自动修正单位）' : ''}`,
    };
  }
  if (classified.kind === 'date') {
    const result = classified.parsed;
    if (!result.ok) return { type: 'error', raw: text, note: result.error ?? '无法解析' };
    return {
      type: 'date',
      raw: result.utcMillis.toString(),
      note: `识别为日期并按 ${result.zoneLabel} 换算成毫秒时间戳${result.warning ? ` · ${result.warning}` : ''}`,
    };
  }
  return { type: 'empty', raw: '', note: '' };
});
const effectiveRaw = computed(() => smart.value.raw);
const effectiveUnit = computed<Unit>(() => (smart.value.type === 'date' ? 'ms' : unit.value));

const conversion = computed(() =>
  buildConversion(effectiveRaw.value, effectiveUnit.value, displayZone.value, zoneIds.value, clockSecond.value),
);
const outputsBy = (group: OutputItem['group']): OutputItem[] =>
  conversion.value.outputs.filter((item) => item.group === group);

const clockItems = computed(() => {
  const precision = precisionStrings(BigInt(clockMillis.value) * 1_000_000n);
  return [
    { label: '秒 · 10 位', value: precision.s },
    { label: '毫秒 · 13 位', value: precision.ms },
    { label: '微秒 · 16 位', value: precision.us },
    { label: '纳秒 · 19 位', value: precision.ns },
  ];
});
const clockWallTime = computed(() =>
  formatInZone('YYYY-MM-DD HH:mm:ss.SSS', clockMillis.value, displayZone.value),
);
const clockZoneLabel = computed(
  () =>
    `${timezoneLabel(displayZone.value)} · ${offsetLabel(getOffsetMinutes(displayZone.value, clockMillis.value))}`,
);

function useNow(): void {
  rawInput.value = Math.floor(Date.now() / 1000).toString();
  unit.value = 'auto';
  showToast('已填入当前秒级时间戳');
}
function clearInput(): void {
  rawInput.value = '';
}
function setMoment(moment: KeyMoment): void {
  rawInput.value = moment.value;
  unit.value = moment.unit ?? 'auto';
  showToast(`已填入${moment.label}`);
}
const NUDGES = [
  { label: '-1 天', seconds: -86_400 },
  { label: '-1 小时', seconds: -3_600 },
  { label: '-1 分', seconds: -60 },
  { label: '-1 秒', seconds: -1 },
  { label: '+1 秒', seconds: 1 },
  { label: '+1 分', seconds: 60 },
  { label: '+1 小时', seconds: 3_600 },
  { label: '+1 天', seconds: 86_400 },
];
function nudge(seconds: number): void {
  if (smart.value.type !== 'timestamp') {
    showToast('请先输入一个时间戳');
    return;
  }
  const parsed = parseTimestamp(smart.value.raw, effectiveUnit.value);
  if (!parsed.ok) return;
  const next = parsed.nanos + BigInt(seconds) * 1_000_000_000n;
  const divisor = 10n ** BigInt(UNIT_MAP[parsed.unit].scale);
  rawInput.value = (next / divisor).toString();
}

function addZone(): void {
  if (!zoneIds.value.includes(zoneToAdd.value) && isValidTimeZone(zoneToAdd.value)) {
    zoneIds.value = [...zoneIds.value, zoneToAdd.value];
  } else {
    showToast('该时区已在对照表中');
  }
}
function removeZone(id: string): void {
  zoneIds.value = zoneIds.value.filter((item) => item !== id);
}
function resetZones(): void {
  zoneIds.value = [...DEFAULT_ZONE_IDS];
  showToast('已恢复默认时区');
}
function copyGroup(group: OutputItem['group']): void {
  const lines = outputsBy(group).map((item) => `${item.label}: ${item.value}`);
  void copyText(lines.join('\n'), '该分组');
}

/* ---------------- 日期 → 时间戳 ---------------- */
const dateInput = ref(millisToInputValue(Date.now(), localTimeZone()));
const millisPart = ref(0);
const dateText = ref('');
const dateComposite = computed(() => {
  const value = dateInput.value.trim();
  if (!value) return '';
  const withSeconds = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(value) ? value : `${value}:00`;
  return `${withSeconds}.${Math.max(0, Math.min(999, millisPart.value || 0)).toString().padStart(3, '0')}`;
});
const dateResult = computed(() => dateToTimestamps(dateComposite.value, assumedZone.value));

function parseTextIntoDate(): void {
  const result = parseDateText(dateText.value, assumedZone.value);
  if (!result.ok) {
    showToast(result.error ?? '解析失败');
    return;
  }
  dateInput.value = millisToInputValue(result.utcMillis, assumedZone.value);
  millisPart.value = ((result.utcMillis % 1000) + 1000) % 1000;
  showToast('已解析并回填');
}

type QuickDate = 'today' | 'yesterday' | 'tomorrow' | 'monday' | 'monthStart' | 'yearStart' | 'yearEnd';
const QUICK_DATES: { id: QuickDate; label: string }[] = [
  { id: 'today', label: '今天 00:00' },
  { id: 'yesterday', label: '昨天 00:00' },
  { id: 'tomorrow', label: '明天 00:00' },
  { id: 'monday', label: '本周一' },
  { id: 'monthStart', label: '月初' },
  { id: 'yearStart', label: '年初' },
  { id: 'yearEnd', label: '年末' },
];
function setQuickDate(kind: QuickDate): void {
  const current = getWallParts(assumedZone.value, clockMillis.value);
  let parts = { ...current };
  const shiftDays = (days: number): void => {
    const next = new Date(utcDateMillis(parts.year, parts.month, parts.day) + days * 86_400_000);
    parts = {
      ...parts,
      year: next.getUTCFullYear(),
      month: next.getUTCMonth() + 1,
      day: next.getUTCDate(),
    };
  };
  switch (kind) {
    case 'yesterday': shiftDays(-1); break;
    case 'tomorrow': shiftDays(1); break;
    case 'monday': {
      const weekday = new Date(utcDateMillis(parts.year, parts.month, parts.day)).getUTCDay();
      shiftDays(-((weekday + 6) % 7));
      break;
    }
    case 'monthStart': parts.day = 1; break;
    case 'yearStart': parts.month = 1; parts.day = 1; break;
    case 'yearEnd': parts.month = 12; parts.day = 31; break;
    default: break;
  }
  dateInput.value = wallToInputValue({ ...parts, hour: 0, minute: 0, second: 0, millisecond: 0 });
  millisPart.value = 0;
}

/* ---------------- 批量转换 ---------------- */
const batchInput = ref('1700000000\n1700000000000\n2026-12-09 21:09:52\n2026-12-09T13:09:52Z\n不是日期');
const batchOpts = reactive<BatchOptions>({
  inputKind: 'auto',
  outputZone: 'UTC',
  assumedZone: localTimeZone(),
  output: 'pattern',
  pattern: 'YYYY-MM-DD HH:mm:ss',
});
const batchRows = computed(() => batchConvert(batchInput.value.split(/\r?\n/), batchOpts));
const batchOkCount = computed(() => batchRows.value.filter((row) => row.ok).length);
function copyBatch(): void {
  const text = batchRows.value
    .filter((row) => row.kind !== '空')
    .map((row) => (row.ok ? row.value : `# ${row.input} → ${row.note}`))
    .join('\n');
  void copyText(text, '批量结果');
}
function downloadCsv(): void {
  const cell = (value: string): string => `"${value.replace(/"/g, '""')}"`;
  const lines = [
    ['输入', '类型', '结果', '备注'].map(cell).join(','),
    ...batchRows.value.map((row) => [row.input, row.kind, row.value, row.note].map(cell).join(',')),
  ];
  const blob = new Blob([`\uFEFF${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `timestamp-batch-${new Date().toISOString().slice(0, 10)}.csv`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast('已导出 CSV');
}

/* ---------------- 计算与格式化 ---------------- */
function parseToMillis(text: string): number | null {
  const classified = classifyInput(text, assumedZone.value);
  if (classified.kind === 'timestamp' && classified.parsed.ok) return classified.parsed.millis;
  if (classified.kind === 'date' && classified.parsed.ok) return classified.parsed.utcMillis;
  return null;
}
const diffA = ref('');
const diffB = ref('');
const diffResult = computed(() => {
  const a = parseToMillis(diffA.value);
  const b = parseToMillis(diffB.value);
  return a !== null && b !== null ? diffTimes(a, b) : null;
});
function setDiffNow(which: 'a' | 'b'): void {
  const value = Math.floor(Date.now() / 1000).toString();
  if (which === 'a') diffA.value = value;
  else diffB.value = value;
}

const calcBase = ref(millisToInputValue(Date.now(), localTimeZone()));
const calcZone = ref(localTimeZone());
const duration = reactive<Duration>({
  years: 0, months: 0, days: 0, hours: 0, minutes: 0, seconds: 0, milliseconds: 0,
});
const DURATION_FIELDS: { key: keyof Duration; label: string }[] = [
  { key: 'years', label: '年' },
  { key: 'months', label: '月' },
  { key: 'days', label: '日' },
  { key: 'hours', label: '时' },
  { key: 'minutes', label: '分' },
  { key: 'seconds', label: '秒' },
  { key: 'milliseconds', label: '毫秒' },
];
const addResult = computed(() => {
  const wall = parseDateTimeLocal(calcBase.value);
  if (!wall) return null;
  const base = wallTimeToUtc(wall, calcZone.value);
  return { base, result: addDuration(base, duration, calcZone.value) };
});
function resetDuration(): void {
  for (const field of DURATION_FIELDS) duration[field.key] = 0;
}

const customPattern = ref('YYYY-MM-DD HH:mm:ss.SSS Z');
const customZone = ref(localTimeZone());
const customSourceMillis = computed(() =>
  conversion.value.parsed.ok ? conversion.value.parsed.millis : clockMillis.value,
);
const customPreview = computed(() =>
  formatInZone(customPattern.value, customSourceMillis.value, customZone.value),
);
function insertToken(token: string): void {
  customPattern.value += token.split(' ')[0];
}
function useClockForCustom(): void {
  rawInput.value = '';
  showToast('格式化预览已切换到当前时间');
}

/* ---------------- 速查手册 ---------------- */
const snippetId = ref('javascript');
const currentSnippet = computed(
  () => CODE_SNIPPETS.find((item) => item.id === snippetId.value) ?? CODE_SNIPPETS[0],
);
const tzSearch = ref('');
const tzRows = computed(() => {
  const query = tzSearch.value.trim().toLowerCase();
  const matched = query
    ? ALL_ZONES.filter((id) => id.toLowerCase().includes(query) || timezoneLabel(id).includes(query))
    : ALL_ZONES.slice(0, 24);
  return matched.slice(0, 120).map((id) => ({
    id,
    label: timezoneLabel(id),
    offset: offsetLabel(getOffsetMinutes(id, clockSecond.value)),
    local: formatInZone('YYYY-MM-DD HH:mm:ss', clockSecond.value, id),
  }));
});

/* ---------------- 持久化 ---------------- */
onMounted(() => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw) as Record<string, unknown>;
    const restoreZone = (value: unknown, fallback: string): string =>
      typeof value === 'string' && isValidTimeZone(value) ? value : fallback;
    displayZone.value = restoreZone(saved.displayZone, displayZone.value);
    assumedZone.value = restoreZone(saved.assumedZone, assumedZone.value);
    customZone.value = restoreZone(saved.customZone, customZone.value);
    calcZone.value = restoreZone(saved.calcZone, calcZone.value);
    if (Array.isArray(saved.zoneIds)) {
      const valid = saved.zoneIds.filter(
        (id): id is string => typeof id === 'string' && isValidTimeZone(id),
      );
      if (valid.length) zoneIds.value = valid;
    }
    if (typeof saved.unit === 'string' && ['auto', 's', 'ms', 'us', 'ns'].includes(saved.unit)) {
      unit.value = saved.unit as Unit;
    }
    if (typeof saved.tab === 'string' && TABS.some((item) => item.id === saved.tab)) {
      tab.value = saved.tab as TabId;
    }
    if (typeof saved.customPattern === 'string') customPattern.value = saved.customPattern;
    if (saved.batchOpts && typeof saved.batchOpts === 'object') {
      Object.assign(batchOpts, saved.batchOpts);
      if (!isValidTimeZone(batchOpts.outputZone)) batchOpts.outputZone = 'UTC';
    }
  } catch {
    // 存储损坏时按默认设置启动
  }
});
watch(
  [displayZone, assumedZone, customZone, calcZone, zoneIds, unit, tab, customPattern, batchOpts],
  () => {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          displayZone: displayZone.value,
          assumedZone: assumedZone.value,
          customZone: customZone.value,
          calcZone: calcZone.value,
          zoneIds: zoneIds.value,
          unit: unit.value,
          tab: tab.value,
          customPattern: customPattern.value,
          batchOpts: { ...batchOpts },
        }),
      );
    } catch {
      // 隐私模式下忽略
    }
  },
  { deep: true },
);
</script>

<template>
  <main class="page">
    <header class="head">
      <div>
        <h1>时间戳转换</h1>
        <p class="sub">秒 / 毫秒 / 微秒 / 纳秒互转，日期解析、多时区对照、批量处理与日历计算 —— 全部在本地完成。</p>
      </div>
      <span class="local-tag">本地运行</span>
    </header>

    <!-- 实时时钟 -->
    <section class="clock-card">
      <div class="clock-side">
        <span class="clock-caption">此刻 · 实时</span>
        <strong class="clock-time">{{ clockWallTime }}</strong>
        <span class="clock-zone">{{ clockZoneLabel }}</span>
        <button class="clock-toggle" type="button" @click="paused = !paused">
          {{ paused ? '继续' : '暂停' }}
        </button>
      </div>
      <div class="clock-grid">
        <button
          v-for="item in clockItems"
          :key="item.label"
          class="clock-item"
          type="button"
          :title="'点击复制 ' + item.label"
          @click="copyText(item.value, item.label)"
        >
          <span class="clock-unit">{{ item.label }}</span>
          <span class="clock-value">{{ item.value }}</span>
          <span class="clock-hint">点击复制</span>
        </button>
      </div>
    </section>

    <nav class="tabs">
      <button
        v-for="item in TABS"
        :key="item.id"
        type="button"
        :class="{ active: tab === item.id }"
        @click="tab = item.id"
      >
        {{ item.label }}
      </button>
    </nav>

    <!-- ① 时间戳互转 -->
    <div v-if="tab === 'convert'" class="tab-body">
      <section class="card input-card">
        <div class="card-head">
          <strong>输入</strong>
          <span class="muted">支持时间戳或日期文本，自动识别单位</span>
        </div>
        <div class="input-row">
          <input
            v-model="rawInput"
            class="big-input"
            spellcheck="false"
            placeholder="例如 1700000000000 / 2026-12-09 21:09:52 / 2026-12-09T13:09:52Z"
          />
          <button class="primary" type="button" @click="useNow">现在</button>
          <button type="button" @click="clearInput">清空</button>
        </div>
        <div class="control-row">
          <label>单位
            <select v-model="unit">
              <option v-for="option in groupUnitOptions" :key="option.id" :value="option.id">
                {{ option.label }}
              </option>
            </select>
          </label>
          <label>展示时区
            <select v-model="displayZone">
              <optgroup v-for="group in zoneOptions" :key="group.label" :label="group.label">
                <option v-for="item in group.items" :key="item.id" :value="item.id">
                  {{ item.id === item.label ? item.id : `${item.label} · ${item.id}` }}
                </option>
              </optgroup>
            </select>
          </label>
        </div>
        <div class="control-row compact-row">
          <span class="row-label">关键时刻</span>
          <button
            v-for="moment in KEY_MOMENTS"
            :key="moment.label"
            class="mini"
            type="button"
            :title="moment.note"
            @click="setMoment(moment)"
          >
            {{ moment.label }}
          </button>
        </div>
        <div class="control-row compact-row">
          <span class="row-label">时间微调</span>
          <button
            v-for="step in NUDGES"
            :key="step.label"
            class="mini"
            type="button"
            @click="nudge(step.seconds)"
          >
            {{ step.label }}
          </button>
        </div>
      </section>

      <div v-if="!conversion.parsed.ok" class="empty-state">
        <strong>{{ smart.type === 'error' ? '无法解析输入' : '等待输入' }}</strong>
        <p>{{ smart.type === 'error' ? smart.note : '粘贴一个时间戳或日期，结果会实时出现在这里。' }}</p>
      </div>

      <template v-else>
        <section class="statusbar">
          <span class="pill ok">{{ UNIT_MAP[conversion.parsed.unit].label }}时间戳</span>
          <span>{{ smart.note }}</span>
          <span>展示时区 {{ displayZone }}</span>
          <span>{{ conversion.calendar.weekday }} · {{ conversion.relative }}</span>
        </section>

        <section v-if="conversion.warnings.length" class="notice">
          <strong>需要注意</strong>
          <ul>
            <li v-for="warning in conversion.warnings" :key="warning">{{ warning }}</li>
          </ul>
        </section>

        <div class="result-grid">
          <section class="card">
            <div class="card-head">
              <strong>标准格式输出</strong>
              <button class="mini" type="button" @click="copyGroup('标准格式')">复制全部</button>
            </div>
            <div v-for="item in outputsBy('标准格式')" :key="item.label" class="kv">
              <span class="kv-label">{{ item.label }}<small v-if="item.hint">{{ item.hint }}</small></span>
              <code class="kv-value">{{ item.value }}</code>
              <button class="copy-btn" type="button" @click="copyText(item.value, item.label)">复制</button>
            </div>
          </section>

          <div class="side-col">
            <section class="card">
              <div class="card-head">
                <strong>精度换算</strong>
                <button class="mini" type="button" @click="copyGroup('精度换算')">复制全部</button>
              </div>
              <div v-for="item in outputsBy('精度换算')" :key="item.label" class="kv tight">
                <span class="kv-label">{{ item.label }}<small v-if="item.hint">{{ item.hint }}</small></span>
                <code class="kv-value">{{ item.value }}</code>
                <button class="copy-btn" type="button" @click="copyText(item.value, item.label)">复制</button>
              </div>
            </section>
            <section class="card">
              <div class="card-head"><strong>时间细节</strong></div>
              <div v-for="item in outputsBy('时间细节')" :key="item.label" class="kv tight">
                <span class="kv-label">{{ item.label }}</span>
                <code class="kv-value">{{ item.value }}</code>
                <button class="copy-btn" type="button" @click="copyText(item.value, item.label)">复制</button>
              </div>
            </section>
          </div>
        </div>

        <section class="card zone-card">
          <div class="card-head">
            <strong>多时区对照</strong>
            <div class="zone-tools">
              <select v-model="zoneToAdd">
                <optgroup v-for="group in zoneOptions" :key="group.label" :label="group.label">
                  <option v-for="item in group.items" :key="item.id" :value="item.id">{{ item.id }}</option>
                </optgroup>
              </select>
              <button class="mini" type="button" @click="addZone">添加时区</button>
              <button class="mini" type="button" @click="resetZones">恢复默认</button>
            </div>
          </div>
          <div class="zt">
            <div class="zt-row zt-head">
              <span>地区 / 时区</span><span>当地时间</span><span>UTC 偏移</span><span>相对基准</span><span></span>
            </div>
            <div v-for="row in conversion.zones" :key="row.id" class="zt-row" :class="{ base: row.isBase }">
              <span class="zt-name">
                {{ row.label }}
                <small>{{ row.id }}</small>
                <i v-if="row.isBase" class="base-tag">基准</i>
                <i v-if="row.isDst" class="dst-tag">夏令时</i>
              </span>
              <code>{{ row.local }} <small>{{ row.weekday }}</small></code>
              <code>{{ row.offset }}</code>
              <span :class="row.isBase ? 'muted' : 'diff'">{{ row.diff }}</span>
              <button class="remove" type="button" title="移除" @click="removeZone(row.id)">×</button>
            </div>
          </div>
        </section>
      </template>
    </div>

    <!-- ② 日期 → 时间戳 -->
    <div v-else-if="tab === 'date'" class="tab-body">
      <div class="two-col">
        <section class="card">
          <div class="card-head"><strong>选择日期时间</strong><span class="muted">按指定时区解释</span></div>
          <label class="field">
            <span>日期与时间</span>
            <input v-model="dateInput" type="datetime-local" step="1" />
          </label>
          <div class="field-row">
            <label class="field">
              <span>毫秒（0–999）</span>
              <input v-model.number="millisPart" type="number" min="0" max="999" />
            </label>
            <label class="field grow">
              <span>按哪个时区解释</span>
              <select v-model="assumedZone">
                <optgroup v-for="group in zoneOptions" :key="group.label" :label="group.label">
                  <option v-for="item in group.items" :key="item.id" :value="item.id">{{ item.id }}</option>
                </optgroup>
              </select>
            </label>
          </div>
          <div class="control-row compact-row">
            <span class="row-label">快捷</span>
            <button
              v-for="item in QUICK_DATES"
              :key="item.id"
              class="mini"
              type="button"
              @click="setQuickDate(item.id)"
            >{{ item.label }}</button>
          </div>
          <div class="text-parse">
            <input v-model="dateText" spellcheck="false" placeholder="或直接粘贴：2026-12-09T21:09:52+08:00" />
            <button type="button" @click="parseTextIntoDate">解析并回填</button>
          </div>
          <p class="note">支持 ISO 8601、中文日期、斜杠分隔、12 小时制、紧凑格式；未写时区时按上方所选时区解释。</p>
        </section>

        <section class="card">
          <div class="card-head"><strong>转换结果</strong><span class="muted">UTC 绝对时刻</span></div>
          <template v-if="dateResult.ok">
            <div class="hero-number">
              <span>毫秒时间戳</span>
              <strong>{{ dateResult.values[1].value }}</strong>
              <button class="mini" type="button" @click="copyText(dateResult.values[1].value, '毫秒时间戳')">复制</button>
            </div>
            <div v-for="item in dateResult.values" :key="item.label" class="kv">
              <span class="kv-label">{{ item.label }}</span>
              <code class="kv-value">{{ item.value }}</code>
              <button class="copy-btn" type="button" @click="copyText(item.value, item.label)">复制</button>
            </div>
            <p class="note ok-note">{{ dateResult.note }}</p>
          </template>
          <div v-else class="inline-empty">{{ dateResult.error }}</div>
        </section>
      </div>
    </div>

    <!-- ③ 批量转换 -->
    <div v-else-if="tab === 'batch'" class="tab-body">
      <div class="two-col">
        <section class="card">
          <div class="card-head"><strong>批量输入</strong><span class="muted">每行一条</span></div>
          <textarea v-model="batchInput" spellcheck="false" placeholder="每行一个时间戳或日期…"></textarea>
          <div class="control-row">
            <label>输入类型
              <select v-model="batchOpts.inputKind">
                <option value="auto">自动判断</option>
                <option value="timestamp">全部按时间戳</option>
                <option value="date">全部按日期</option>
              </select>
            </label>
            <label>输出时区
              <select v-model="batchOpts.outputZone">
                <optgroup v-for="group in zoneOptions" :key="group.label" :label="group.label">
                  <option v-for="item in group.items" :key="item.id" :value="item.id">{{ item.id }}</option>
                </optgroup>
              </select>
            </label>
          </div>
          <div class="control-row">
            <label>输出内容
              <select v-model="batchOpts.output">
                <option value="pattern">按模板格式化</option>
                <option value="timestamp">毫秒时间戳</option>
                <option value="seconds">秒时间戳</option>
              </select>
            </label>
            <label v-if="batchOpts.output === 'pattern'" class="grow">模板
              <input v-model="batchOpts.pattern" spellcheck="false" placeholder="YYYY-MM-DD HH:mm:ss" />
            </label>
          </div>
          <div class="control-row compact-row" v-if="batchOpts.output === 'pattern'">
            <span class="row-label">常用模板</span>
            <button
              v-for="preset in PRESET_FORMATS"
              :key="preset.label"
              class="mini"
              type="button"
              @click="batchOpts.pattern = preset.pattern"
            >{{ preset.label }}</button>
          </div>
        </section>

        <section class="card">
          <div class="card-head">
            <strong>转换结果</strong>
            <div class="row-actions">
              <span class="muted">成功 {{ batchOkCount }} / {{ batchRows.length }} 行</span>
              <button class="mini" type="button" @click="copyBatch">复制结果</button>
              <button class="mini" type="button" @click="downloadCsv">导出 CSV</button>
            </div>
          </div>
          <div class="bt">
            <div class="bt-row bt-head"><span>输入</span><span>类型</span><span>结果</span><span>备注</span></div>
            <div v-for="(row, index) in batchRows" :key="index" class="bt-row" :class="{ bad: !row.ok }">
              <code>{{ row.input || '（空行）' }}</code>
              <span>{{ row.kind }}</span>
              <code :class="{ err: !row.ok }">{{ row.ok ? row.value : row.note }}</code>
              <span class="muted">{{ row.ok ? row.note : '' }}</span>
            </div>
          </div>
        </section>
      </div>
    </div>

    <!-- ④ 计算与格式化 -->
    <div v-else-if="tab === 'calc'" class="tab-body">
      <div class="two-col">
        <section class="card">
          <div class="card-head"><strong>时间差计算</strong><span class="muted">A → B</span></div>
          <label class="field">
            <span>时间点 A</span>
            <div class="with-btn">
              <input v-model="diffA" spellcheck="false" placeholder="时间戳或日期文本" />
              <button class="mini" type="button" @click="setDiffNow('a')">现在</button>
            </div>
          </label>
          <label class="field">
            <span>时间点 B</span>
            <div class="with-btn">
              <input v-model="diffB" spellcheck="false" placeholder="时间戳或日期文本" />
              <button class="mini" type="button" @click="setDiffNow('b')">现在</button>
            </div>
          </label>
          <template v-if="diffResult">
            <div class="hero-number">
              <span>{{ diffResult.millis >= 0 ? 'B 晚于 A' : 'B 早于 A' }}</span>
              <strong>{{ durationText(Math.abs(diffResult.millis), true) }}</strong>
            </div>
            <div class="diff-grid">
              <div><strong>{{ diffResult.days }}</strong><span>天</span></div>
              <div><strong>{{ diffResult.hours }}</strong><span>时</span></div>
              <div><strong>{{ diffResult.minutes }}</strong><span>分</span></div>
              <div><strong>{{ diffResult.seconds }}</strong><span>秒</span></div>
              <div><strong>{{ diffResult.milliseconds }}</strong><span>毫秒</span></div>
            </div>
            <p class="note">合计 {{ Math.abs(diffResult.totalSeconds).toFixed(3) }} 秒 · {{ Math.abs(diffResult.millis) }} 毫秒</p>
          </template>
          <div v-else class="inline-empty">填入两个有效时间点即可查看差值。</div>
        </section>

        <section class="card">
          <div class="card-head"><strong>日期加减</strong><span class="muted">按日历语义，不受夏令时影响</span></div>
          <label class="field">
            <span>基准时间</span>
            <input v-model="calcBase" type="datetime-local" step="1" />
          </label>
          <label class="field">
            <span>基准时区</span>
            <select v-model="calcZone">
              <optgroup v-for="group in zoneOptions" :key="group.label" :label="group.label">
                <option v-for="item in group.items" :key="item.id" :value="item.id">{{ item.id }}</option>
              </optgroup>
            </select>
          </label>
          <div class="duration-grid">
            <label v-for="field in DURATION_FIELDS" :key="field.key">
              <span>{{ field.label }}</span>
              <input v-model.number="duration[field.key]" type="number" />
            </label>
          </div>
          <button class="mini" type="button" @click="resetDuration">清零</button>
          <template v-if="addResult">
            <div class="kv">
              <span class="kv-label">结果（墙钟）</span>
              <code class="kv-value">{{ formatInZone('YYYY-MM-DD HH:mm:ss.SSS Z', addResult.result, calcZone) }}</code>
              <button class="copy-btn" type="button" @click="copyText(formatInZone('YYYY-MM-DD HH:mm:ss.SSS Z', addResult.result, calcZone), '结果')">复制</button>
            </div>
            <div class="kv">
              <span class="kv-label">结果（毫秒）</span>
              <code class="kv-value">{{ addResult.result }}</code>
              <button class="copy-btn" type="button" @click="copyText(String(addResult.result), '毫秒时间戳')">复制</button>
            </div>
            <div class="kv">
              <span class="kv-label">结果（UTC）</span>
              <code class="kv-value">{{ new Date(addResult.result).toISOString() }}</code>
              <button class="copy-btn" type="button" @click="copyText(new Date(addResult.result).toISOString(), 'ISO')">复制</button>
            </div>
          </template>
        </section>
      </div>

      <section class="card format-card">
        <div class="card-head"><strong>自定义格式化</strong><span class="muted">语法对齐 dayjs / moment，方括号内原样输出</span></div>
        <div class="format-row">
          <input v-model="customPattern" class="pattern-input" spellcheck="false" placeholder="YYYY-MM-DD HH:mm:ss.SSS Z" />
          <select v-model="customZone">
            <optgroup v-for="group in zoneOptions" :key="group.label" :label="group.label">
              <option v-for="item in group.items" :key="item.id" :value="item.id">{{ item.id }}</option>
            </optgroup>
          </select>
          <button class="mini" type="button" @click="useClockForCustom">用当前时间</button>
          <button class="mini" type="button" @click="copyText(customPreview, '格式化结果')">复制结果</button>
        </div>
        <div class="format-preview">
          <span>实时预览</span>
          <code>{{ customPreview }}</code>
        </div>
        <div class="control-row compact-row">
          <span class="row-label">预设</span>
          <button
            v-for="preset in PRESET_FORMATS"
            :key="preset.label"
            class="mini"
            type="button"
            @click="customPattern = preset.pattern"
          >{{ preset.label }}</button>
        </div>
        <div class="token-grid">
          <button
            v-for="token in FORMAT_TOKENS"
            :key="token.token"
            type="button"
            :title="`${token.label} · 例：${token.sample}`"
            @click="insertToken(token.token)"
          >
            <code>{{ token.token }}</code><span>{{ token.label }}</span>
          </button>
        </div>
      </section>
    </div>

    <!-- ⑤ 速查手册 -->
    <div v-else class="tab-body">
      <section class="card">
        <div class="card-head"><strong>各语言时间戳用法</strong></div>
        <div class="snippet-tabs">
          <button
            v-for="snippet in CODE_SNIPPETS"
            :key="snippet.id"
            type="button"
            :class="{ active: snippetId === snippet.id }"
            @click="snippetId = snippet.id"
          >{{ snippet.label }}</button>
        </div>
        <div class="code-head">
          <span>{{ currentSnippet.label }}</span>
          <button class="mini" type="button" @click="copyText(currentSnippet.code, '代码')">复制代码</button>
        </div>
        <pre class="code"><code>{{ currentSnippet.code }}</code></pre>
      </section>

      <div class="two-col">
        <section class="card">
          <div class="card-head"><strong>精度与取值范围</strong></div>
          <div class="mini-table">
            <div class="mini-row mini-head"><span>单位</span><span>位数</span><span>典型使用</span><span>范围</span></div>
            <div v-for="row in PRECISION_ROWS" :key="row.unit" class="mini-row">
              <strong>{{ row.unit }}</strong><span>{{ row.digits }}</span><span>{{ row.typical }}</span><span>{{ row.range }}</span>
            </div>
          </div>
        </section>
        <section class="card facts-card">
          <div class="card-head"><strong>容易踩的坑</strong></div>
          <details v-for="fact in FACTS" :key="fact.title">
            <summary>{{ fact.title }}</summary>
            <p>{{ fact.body }}</p>
          </details>
        </section>
      </div>

      <section class="card">
        <div class="card-head">
          <strong>完整时区偏移表</strong>
          <div class="row-actions">
            <span class="muted">当前时刻 · 共 {{ ALL_ZONES.length }} 个 IANA 时区</span>
            <input v-model="tzSearch" class="search" type="search" placeholder="搜索 Asia/Shanghai、东京…" />
          </div>
        </div>
        <div class="tz-table">
          <div class="tz-row tz-head"><span>时区 ID</span><span>名称</span><span>偏移</span><span>当前当地时间</span></div>
          <div v-for="row in tzRows" :key="row.id" class="tz-row">
            <code>{{ row.id }}</code><span>{{ row.label }}</span><code>{{ row.offset }}</code><code>{{ row.local }}</code>
          </div>
        </div>
        <p class="note">输入关键词可搜索全部时区；未搜索时显示前 24 个。偏移随夏令时自动变化。</p>
      </section>
    </div>

    <div v-if="toast" class="toast">{{ toast }}</div>
  </main>
</template>

<style scoped>
.page {
  max-width: 1180px;
  margin: 0 auto;
  color: var(--text);
  font-family: var(--font-body);
}
.head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 18px;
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
  line-height: 1.6;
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
.muted { color: var(--text-muted); font-size: 11px; }

/* 实时时钟 */
.clock-card {
  display: grid;
  grid-template-columns: 210px 1fr;
  gap: 20px;
  padding: 18px 20px;
  border-radius: 14px;
  background: linear-gradient(120deg, #1e1b4b 0%, #312e81 55%, var(--signal) 100%);
  color: var(--text);
  box-shadow: 0 8px 24px rgba(49, 46, 129, 0.18);
  margin-bottom: 16px;
}
.clock-side { display: flex; flex-direction: column; gap: 5px; }
.clock-caption { font-size: 11px; letter-spacing: 0.12em; color: #c7d2fe; }
.clock-time {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 19px;
  letter-spacing: -0.02em;
  font-variant-numeric: tabular-nums;
}
.clock-zone { font-size: 11px; color: #c7d2fe; }
.clock-toggle {
  align-self: flex-start;
  margin-top: 8px;
  padding: 5px 12px;
  font-size: 11px;
  font-weight: 600;
  color: #e0e7ff;
  background: rgba(255, 255, 255, 0.12);
  border: 1px solid rgba(255, 255, 255, 0.22);
  border-radius: 6px;
  cursor: pointer;
}
.clock-toggle:hover { background: rgba(255, 255, 255, 0.2); }
.clock-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; }
.clock-item {
  display: flex;
  flex-direction: column;
  gap: 5px;
  align-items: flex-start;
  padding: 11px 12px;
  border-radius: 9px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(255, 255, 255, 0.07);
  color: var(--text);
  text-align: left;
  cursor: pointer;
  min-width: 0;
  transition: background 0.15s;
}
.clock-item:hover { background: rgba(255, 255, 255, 0.16); }
.clock-unit { font-size: 10px; color: #c7d2fe; }
.clock-value {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 15px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  letter-spacing: -0.01em;
  word-break: break-all;
}
.clock-hint { font-size: 10px; color: #a5b4fc; }

/* 通用控件 */
.tabs {
  display: flex;
  gap: 4px;
  flex-wrap: wrap;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 10px;
  padding: 5px;
  margin-bottom: 16px;
}
.tabs button {
  border: 0;
  background: transparent;
  color: var(--text-dim);
  padding: 8px 14px;
  border-radius: 7px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.tabs button.active { color: var(--accent); background: var(--signal-tint); }
.tab-body { display: grid; gap: 16px; }
.card {
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 12px;
  padding: 14px 16px;
  min-width: 0;
}
.card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 11px;
  margin-bottom: 12px;
  border-bottom: 1px solid var(--border);
  flex-wrap: wrap;
}
.card-head strong { font-size: 13px; }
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
button:hover:not(:disabled) { border-color: var(--signal-border); }
button.primary { background: var(--accent); color: var(--on-signal); border-color: var(--accent); }
button.primary:hover { background: var(--signal); }
button.mini { padding: 4px 9px; font-size: 11px; }
input, select, textarea {
  border: 1px solid var(--border);
  border-radius: 7px;
  padding: 7px 9px;
  font-size: 12px;
  background: var(--surface);
  color: var(--text);
  outline: 0;
  font-family: inherit;
}
input:focus, select:focus, textarea:focus { border-color: var(--signal-border); }
select { max-width: 100%; }
.control-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-top: 10px; }
.control-row label { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--text); }
.control-row select { min-width: 150px; }
.compact-row { gap: 6px; margin-top: 9px; }
.row-label { font-size: 11px; color: var(--text-muted); min-width: 58px; }
.input-row { display: flex; gap: 8px; flex-wrap: wrap; }
.big-input {
  flex: 1;
  min-width: 240px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 14px;
  padding: 10px 12px;
}
.statusbar {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  font-size: 12px;
  color: var(--text-dim);
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 10px;
  padding: 10px 14px;
}
.pill {
  font-size: 11px;
  font-weight: 600;
  padding: 3px 9px;
  border-radius: 999px;
}
.pill.ok { color: var(--success); background: var(--success-tint); }
.notice {
  background: var(--warn-tint);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 11px 14px;
  font-size: 12px;
  color: var(--warn);
}
.notice strong { display: block; margin-bottom: 5px; }
.notice ul { margin: 0; padding-left: 18px; display: grid; gap: 3px; }
.empty-state, .inline-empty {
  background: var(--surface);
  border: 1px dashed var(--border);
  border-radius: 12px;
  padding: 30px 20px;
  text-align: center;
  color: var(--text-muted);
  font-size: 13px;
}
.empty-state strong { display: block; color: var(--text-dim); margin-bottom: 6px; }
.empty-state p { margin: 0; font-size: 12px; }
.inline-empty { padding: 22px 14px; margin-top: 12px; }

/* 结果 */
.result-grid { display: grid; grid-template-columns: 1.15fr 1fr; gap: 16px; align-items: start; }
.side-col { display: grid; gap: 16px; }
.kv {
  display: grid;
  grid-template-columns: 150px minmax(0, 1fr) auto;
  align-items: center;
  gap: 10px;
  padding: 7px 0;
  border-bottom: 1px solid var(--border);
  font-size: 12px;
}
.kv:last-child { border-bottom: 0; }
.kv.tight { grid-template-columns: 118px minmax(0, 1fr) auto; }
.kv-label { color: var(--text-dim); display: flex; flex-direction: column; gap: 2px; }
.kv-label small { color: var(--text-muted); font-size: 10px; }
.kv-value {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  color: var(--text);
  background: var(--surface);
  border-radius: 5px;
  padding: 4px 7px;
  word-break: break-all;
  line-height: 1.5;
}
.copy-btn {
  padding: 3px 8px;
  font-size: 10px;
  color: var(--text-dim);
  border-color: transparent;
  background: transparent;
}
.copy-btn:hover { color: var(--accent); background: var(--signal-tint); border-color: transparent; }
.zone-tools, .row-actions { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }
.zone-tools select { min-width: 190px; }
.zt { display: grid; gap: 0; }
.zt-row {
  display: grid;
  grid-template-columns: 1.5fr 1.2fr 0.7fr 0.7fr 26px;
  gap: 10px;
  align-items: center;
  padding: 8px 4px;
  border-bottom: 1px solid var(--border);
  font-size: 12px;
}
.zt-row:last-child { border-bottom: 0; }
.zt-row.base { background: var(--surface-2); }
.zt-head { font-size: 11px; color: var(--text-muted); font-weight: 600; border-bottom: 1px solid var(--line); }
.zt-name { display: flex; flex-direction: column; gap: 2px; font-weight: 600; }
.zt-name small { font-weight: 400; color: var(--text-muted); font-size: 10px; font-family: ui-monospace, monospace; }
.zt-row code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; color: var(--text); }
.zt-row code small { color: var(--text-muted); }
.base-tag, .dst-tag {
  font-style: normal;
  font-size: 10px;
  font-weight: 600;
  color: var(--accent);
  background: var(--signal-tint);
  border-radius: 4px;
  padding: 1px 5px;
  width: fit-content;
}
.dst-tag { color: var(--warn); background: var(--warn-tint); }
.diff { color: var(--signal); font-weight: 600; }
.remove {
  border: 0;
  background: transparent;
  color: var(--text-muted);
  font-size: 16px;
  padding: 2px;
  line-height: 1;
}
.remove:hover { color: var(--danger); background: transparent; border-color: transparent; }

/* 双列 */
.two-col { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; align-items: start; }
.field { display: grid; gap: 5px; margin-bottom: 12px; font-size: 12px; color: var(--text-dim); }
.field > span { font-size: 11px; }
.field input, .field select { width: 100%; }
.field.grow { flex: 1; }
.field-row { display: flex; gap: 12px; }
.field-row .field:first-child { width: 150px; }
.with-btn { display: flex; gap: 6px; }
.with-btn input { flex: 1; min-width: 0; }
.text-parse { display: flex; gap: 6px; margin-top: 12px; }
.text-parse input { flex: 1; min-width: 0; font-family: ui-monospace, monospace; }
.note { font-size: 11px; color: var(--text-muted); line-height: 1.7; margin: 12px 0 0; }
.ok-note { color: var(--success); background: var(--success-tint); padding: 8px 10px; border-radius: 6px; }
.hero-number {
  display: flex;
  flex-direction: column;
  gap: 5px;
  background: var(--signal-tint);
  border: 1px solid var(--signal-border);
  border-radius: 9px;
  padding: 12px 14px;
  margin-bottom: 12px;
}
.hero-number span { font-size: 11px; color: var(--text-dim); }
.hero-number strong {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 21px;
  color: var(--accent);
  word-break: break-all;
  letter-spacing: -0.02em;
}
.hero-number button { align-self: flex-start; }
textarea {
  width: 100%;
  min-height: 230px;
  resize: vertical;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  line-height: 1.8;
  padding: 10px 12px;
}
.bt { display: grid; max-height: 420px; overflow: auto; }
.bt-row {
  display: grid;
  grid-template-columns: 1fr 62px 1.2fr 1fr;
  gap: 9px;
  align-items: center;
  padding: 7px 4px;
  border-bottom: 1px solid var(--border);
  font-size: 11px;
}
.bt-row.bad { background: var(--danger-tint); }
.bt-head { color: var(--text-muted); font-weight: 600; border-bottom: 1px solid var(--line); }
.bt-row code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; word-break: break-all; color: var(--text); }
.bt-row code.err { color: var(--danger); }
.diff-grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 8px; margin: 12px 0; }
.diff-grid div {
  display: grid;
  gap: 3px;
  text-align: center;
  background: var(--surface);
  border-radius: 8px;
  padding: 9px 4px;
}
.diff-grid strong { font-size: 17px; color: var(--accent); font-variant-numeric: tabular-nums; }
.diff-grid span { font-size: 10px; color: var(--text-muted); }
.duration-grid { display: grid; grid-template-columns: repeat(7, 1fr); gap: 7px; margin: 4px 0 12px; }
.duration-grid label { display: grid; gap: 4px; font-size: 10px; color: var(--text-muted); text-align: center; }
.duration-grid input { width: 100%; padding: 6px 3px; text-align: center; }
.format-row { display: flex; gap: 8px; flex-wrap: wrap; }
.pattern-input { flex: 1; min-width: 220px; font-family: ui-monospace, monospace; font-size: 13px; }
.format-preview {
  display: flex;
  align-items: center;
  gap: 14px;
  background: var(--signal-tint);
  border: 1px solid var(--signal-border);
  border-radius: 9px;
  padding: 12px 14px;
  margin: 12px 0 4px;
}
.format-preview span { font-size: 11px; color: var(--text-dim); flex: none; }
.format-preview code {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 16px;
  font-weight: 600;
  color: var(--accent);
  word-break: break-all;
}
.token-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(148px, 1fr)); gap: 6px; margin-top: 12px; }
.token-grid button {
  display: flex;
  align-items: baseline;
  gap: 7px;
  padding: 5px 8px;
  text-align: left;
  border-color: var(--border);
  font-weight: 400;
}
.token-grid code { font-family: ui-monospace, monospace; font-size: 11px; color: var(--accent); font-weight: 700; }
.token-grid span { font-size: 10px; color: var(--text-muted); }

/* 速查 */
.snippet-tabs { display: flex; gap: 5px; flex-wrap: wrap; margin-bottom: 12px; }
.snippet-tabs button { padding: 5px 11px; font-size: 11px; }
.snippet-tabs button.active { color: var(--accent); background: var(--signal-tint); border-color: var(--signal-border); }
.code-head { display: flex; justify-content: space-between; align-items: center; font-size: 11px; color: var(--text-muted); margin-bottom: 6px; }
.code {
  margin: 0;
  padding: 14px 16px;
  background: var(--surface-3);
  color: var(--text-dim);
  border-radius: 9px;
  overflow: auto;
  max-height: 380px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11.5px;
  line-height: 1.75;
  white-space: pre;
}
.mini-table { display: grid; }
.mini-row {
  display: grid;
  grid-template-columns: 80px 58px 1fr 1fr;
  gap: 9px;
  padding: 8px 2px;
  border-bottom: 1px solid var(--border);
  font-size: 11px;
  color: var(--text-dim);
  align-items: center;
}
.mini-row:last-child { border-bottom: 0; }
.mini-row strong { color: var(--text); }
.mini-head { font-weight: 600; color: var(--text-muted); border-bottom: 1px solid var(--line); }
.facts-card details { border-bottom: 1px solid var(--border); padding: 9px 2px; }
.facts-card details:last-child { border-bottom: 0; }
.facts-card summary { font-size: 12px; font-weight: 600; cursor: pointer; }
.facts-card p { font-size: 11.5px; color: var(--text-dim); line-height: 1.75; margin: 7px 0 2px; }
.search { width: 200px; }
.tz-table { display: grid; max-height: 380px; overflow: auto; }
.tz-row {
  display: grid;
  grid-template-columns: 1.4fr 1fr 0.7fr 1fr;
  gap: 10px;
  padding: 7px 4px;
  border-bottom: 1px solid var(--border);
  font-size: 11px;
  align-items: center;
}
.tz-row code { font-family: ui-monospace, monospace; color: var(--text); }
.tz-head { color: var(--text-muted); font-weight: 600; border-bottom: 1px solid var(--line); }
.toast {
  position: fixed;
  bottom: 28px;
  left: 50%;
  transform: translateX(-50%);
  background: var(--surface-3);
  color: var(--text);
  font-size: 12px;
  padding: 9px 16px;
  border-radius: 8px;
  z-index: 50;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.16);
}

@media (max-width: 980px) {
  .clock-card { grid-template-columns: 1fr; }
  .clock-grid { grid-template-columns: repeat(2, 1fr); }
  .result-grid, .two-col { grid-template-columns: 1fr; }
  .zt-row { grid-template-columns: 1.3fr 1.1fr 0.7fr 24px; }
  .zt-row > :nth-child(4) { display: none; }
  .zt-head > :nth-child(4) { display: none; }
  .duration-grid { grid-template-columns: repeat(4, 1fr); }
}
@media (max-width: 620px) {
  .clock-grid { grid-template-columns: 1fr 1fr; }
  .kv, .kv.tight { grid-template-columns: 1fr auto; }
  .kv-label { grid-column: 1 / -1; }
  .zt-row { grid-template-columns: 1fr 1fr 24px; }
  .zt-row > :nth-child(3) { display: none; }
  .zt-head > :nth-child(3) { display: none; }
  .bt-row { grid-template-columns: 1fr 1fr; }
  .mini-row { grid-template-columns: 70px 50px 1fr; }
  .mini-row > :last-child { display: none; }
  .tz-row { grid-template-columns: 1fr 1fr; }
}
</style>
