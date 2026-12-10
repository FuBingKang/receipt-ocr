<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import type { ColorValue, GradientConfig, GradientType, HarmonyKind } from '../color/types';
import {
  clamp,
  cmykString,
  hexWithAlpha,
  hslString,
  hslaString,
  hslToRgb,
  hsvToRgb,
  mixRgb,
  rgbString,
  rgbaString,
  rgbToHex,
  round,
} from '../color/convert';
import {
  NAMED_COLOR_LIST,
  SWATCH_PRESETS,
  fallbackColor,
  normalizeOrFallback,
  parseColorValue,
} from '../color/parse';
import { HARMONIES, buildHarmony, randomPalette } from '../color/harmony';
import { buildScale, scaleToCssVars, scaleToScss, scaleToTailwind } from '../color/scale';
import { bestTextColor, checkContrast, contrastRatio, suggestAccessible } from '../color/contrast';
import {
  GRADIENT_PRESETS,
  buildGradientCss,
  gradientFromColors,
  gradientToCss,
} from '../color/gradient';

const STORAGE_KEY = 'utiny:color-tool:v1';

type TabId = 'picker' | 'harmony' | 'scale' | 'gradient' | 'contrast' | 'saved';
const TABS: { id: TabId; label: string }[] = [
  { id: 'picker', label: '调色台' },
  { id: 'harmony', label: '配色方案' },
  { id: 'scale', label: '色阶生成' },
  { id: 'gradient', label: '渐变生成' },
  { id: 'contrast', label: '对比度检查' },
  { id: 'saved', label: '我的收藏' },
];
const tab = ref<TabId>('picker');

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

/* ---------------- 主色与拾色器 ---------------- */
const hexInput = ref('#6366F1');
const alpha = ref(1);
const current = computed<ColorValue>(() => parseColorValue(hexInput.value) ?? fallbackColor());
const currentWithAlpha = computed<ColorValue>(() => ({
  ...current.value,
  rgba: { ...current.value.rgba, a: alpha.value },
}));
const previewTextColor = computed(() => bestTextColor(current.value).hex);

function setHex(hex: string): void {
  const normalized = parseColorValue(hex)?.hex;
  if (normalized) hexInput.value = normalized;
}
function commitHex(): void {
  hexInput.value = normalizeOrFallback(hexInput.value, '#6366F1');
}
const nativeColor = computed({
  get: () => current.value.hex.toLowerCase(),
  set: (value: string) => setHex(value),
});

type DragKind = 'sv' | 'hue' | 'alpha';
let dragging: DragKind | null = null;

function applyPointer(event: PointerEvent, kind: DragKind): void {
  const element = event.currentTarget as HTMLElement;
  const rect = element.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const x = clamp((event.clientX - rect.left) / rect.width, 0, 1);
  const y = clamp((event.clientY - rect.top) / rect.height, 0, 1);
  if (kind === 'sv') {
    setHex(
      rgbToHex(
        hsvToRgb({ h: current.value.hsl.h, s: x * 100, v: (1 - y) * 100 }),
      ),
    );
  } else if (kind === 'hue') {
    setHex(rgbToHex(hslToRgb({ ...current.value.hsl, h: x * 360 })));
  } else {
    alpha.value = round(x, 2);
  }
}
function onPointerDown(event: PointerEvent, kind: DragKind): void {
  dragging = kind;
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  applyPointer(event, kind);
}
function onPointerMove(event: PointerEvent): void {
  if (dragging) applyPointer(event, dragging);
}
function onPointerUp(): void {
  dragging = null;
}

const svBackground = computed(() => ({
  backgroundImage:
    'linear-gradient(to top, #000, rgba(0,0,0,0)), linear-gradient(to right, #fff, rgba(255,255,255,0))',
  backgroundColor: `hsl(${current.value.hsl.h}, 100%, 50%)`,
}));
const svCursor = computed(() => ({
  left: `${current.value.hsv.s}%`,
  top: `${100 - current.value.hsv.v}%`,
}));
const hueCursor = computed(() => ({ left: `${(current.value.hsl.h / 360) * 100}%` }));
const alphaCursor = computed(() => ({ left: `${alpha.value * 100}%` }));
const alphaBarStyle = computed(() => ({
  backgroundImage: `linear-gradient(to right, rgba(0,0,0,0), ${current.value.hex}), repeating-conic-gradient(#e2e5ec 0% 25%, #ffffff 0% 50%)`,
  backgroundSize: '100% 100%, 12px 12px',
}));

const formats = computed(() => {
  const color = currentWithAlpha.value;
  return [
    { label: 'HEX', value: color.hex, hint: '最常用' },
    { label: 'HEX + Alpha', value: hexWithAlpha(color), hint: '带透明度' },
    { label: 'RGB', value: rgbString(color), hint: '屏幕显示' },
    { label: 'RGBA', value: rgbaString(color), hint: '带透明度' },
    { label: 'HSL', value: hslString(color), hint: '直观调色' },
    { label: 'HSLA', value: hslaString(color), hint: '带透明度' },
    { label: 'HSV', value: `${color.hsv.h}°, ${color.hsv.s}%, ${color.hsv.v}%`, hint: '拾色器' },
    { label: 'CMYK', value: cmykString(color), hint: '印刷用' },
  ];
});
const cssVarName = ref('--brand');
const cssVarSnippet = computed(
  () => `${cssVarName.value}: ${hexWithAlpha(currentWithAlpha.value)};`,
);

/* ---------------- 图片取色 ---------------- */
const imageColors = ref<string[]>([]);
const imageName = ref('');
async function handleImage(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  if (!file.type.startsWith('image/')) {
    showToast('请选择图片文件');
    return;
  }
  imageName.value = file.name;
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error('图片加载失败'));
      image.src = url;
    });
    const canvas = document.createElement('canvas');
    const size = 96;
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('无法创建画布');
    context.drawImage(image, 0, 0, size, size);
    const pixels = context.getImageData(0, 0, size, size).data;
    const buckets = new Map<string, { count: number; r: number; g: number; b: number }>();
    for (let index = 0; index < pixels.length; index += 4) {
      if (pixels[index + 3] < 160) continue;
      const r = Math.min(255, Math.round(pixels[index] / 20) * 20);
      const g = Math.min(255, Math.round(pixels[index + 1] / 20) * 20);
      const b = Math.min(255, Math.round(pixels[index + 2] / 20) * 20);
      if (Math.max(r, g, b) > 248 || Math.min(r, g, b) < 8) continue;
      const key = `${r}-${g}-${b}`;
      const bucket = buckets.get(key) ?? { count: 0, r, g, b };
      bucket.count += 1;
      buckets.set(key, bucket);
    }
    imageColors.value = [...buckets.values()]
      .sort((a, b) => b.count - a.count)
      .slice(0, 10)
      .map((item) => rgbToHex({ r: item.r, g: item.g, b: item.b }));
    showToast(imageColors.value.length ? `提取到 ${imageColors.value.length} 个主色` : '未提取到有效颜色');
  } catch {
    showToast('图片处理失败');
  } finally {
    URL.revokeObjectURL(url);
    input.value = '';
  }
}

/* ---------------- 配色方案 ---------------- */
const harmonyKind = ref<HarmonyKind>('analogous');
const currentHarmony = computed(() => HARMONIES.find((item) => item.kind === harmonyKind.value)!);
const harmonyColors = computed(() => buildHarmony(current.value, harmonyKind.value));
const randomColors = ref<string[]>(randomPalette(5).map((color) => color.hex));
const randomLocks = ref<boolean[]>([false, false, false, false, false]);

function setRandomCount(count: number): void {
  randomColors.value = randomPalette(count).map((color) => color.hex);
  randomLocks.value = Array.from({ length: count }, () => false);
}
function regenerate(): void {
  const fresh = randomPalette(randomColors.value.length);
  randomColors.value = randomColors.value.map((hex, index) =>
    randomLocks.value[index] ? hex : fresh[index].hex,
  );
  showToast('已重新生成');
}
function toggleLock(index: number): void {
  randomLocks.value[index] = !randomLocks.value[index];
}

/* ---------------- 色阶 ---------------- */
const scale = computed(() => buildScale(current.value));
const scalePrefix = ref('brand');
const scaleFormat = ref<'css' | 'scss' | 'tailwind'>('css');
const scaleCode = computed(() => {
  if (scaleFormat.value === 'scss') return scaleToScss(scale.value, scalePrefix.value);
  if (scaleFormat.value === 'tailwind') return scaleToTailwind(scale.value, scalePrefix.value);
  return scaleToCssVars(scale.value, scalePrefix.value);
});

/* ---------------- 渐变 ---------------- */
const gradient = reactive<GradientConfig>(
  gradientFromColors(['#6366F1', '#22D3EE', '#A78BFA']),
);
const gradientCss = computed(() => buildGradientCss(gradient));
const gradientCode = computed(() => gradientToCss(gradient));
const sortedStops = computed(() => [...gradient.stops].sort((a, b) => a.position - b.position));

function applyGradientPreset(colors: string[]): void {
  gradient.stops = gradientFromColors(colors, gradient.type, gradient.angle).stops;
  showToast('已应用预设');
}
function addGradientStop(): void {
  if (gradient.stops.length >= 8) {
    showToast('最多添加 8 个色标');
    return;
  }
  const stops = sortedStops.value;
  if (stops.length < 2 || stops[stops.length - 1].position - stops[stops.length - 2].position < 2) {
    showToast('相邻色标之间需要留出空间');
    return;
  }
  const last = stops[stops.length - 1];
  const previous = stops[stops.length - 2];
  gradient.stops.push({
    id: `stop-${Date.now()}`,
    hex: rgbToHex(
      mixRgb(
        { r: parseInt(previous.hex.slice(1, 3), 16), g: parseInt(previous.hex.slice(3, 5), 16), b: parseInt(previous.hex.slice(5, 7), 16) },
        { r: parseInt(last.hex.slice(1, 3), 16), g: parseInt(last.hex.slice(3, 5), 16), b: parseInt(last.hex.slice(5, 7), 16) },
        0.5,
      ),
    ),
    position: Math.round((last.position + previous.position) / 2),
  });
  showToast('已添加色标');
}
function removeGradientStop(id: string): void {
  if (gradient.stops.length <= 2) {
    showToast('至少保留两个色标');
    return;
  }
  gradient.stops = gradient.stops.filter((stop) => stop.id !== id);
}
function resetGradientStops(): void {
  gradient.stops = gradientFromColors(
    ['#6366F1', '#22D3EE', '#A78BFA'],
    gradient.type,
    gradient.angle,
  ).stops;
}

/* ---------------- 对比度 ---------------- */
const fgHex = ref('#FFFFFF');
const bgHex = ref('#6366F1');
const contrastResult = computed(() => {
  const foreground = parseColorValue(fgHex.value);
  const background = parseColorValue(bgHex.value);
  return foreground && background ? checkContrast(foreground, background) : null;
});
const suggestedFg = computed(() => {
  const background = parseColorValue(bgHex.value);
  return background ? suggestAccessible(background, 4.5) : null;
});
const ratioGrade = computed(() => {
  const ratio = contrastResult.value?.ratio ?? 0;
  if (ratio >= 7) return 'AAA 优秀';
  if (ratio >= 4.5) return 'AA 合格';
  if (ratio >= 3) return '仅适合大字';
  return '不达标';
});
const levelRows = computed(() => {
  const levels = contrastResult.value?.levels;
  if (!levels) return [];
  return [
    { label: 'AA 正文', need: '4.5:1', pass: levels.aa },
    { label: 'AA 大字', need: '3:1', pass: levels.aaLarge },
    { label: 'AAA 正文', need: '7:1', pass: levels.aaa },
    { label: 'AAA 大字', need: '4.5:1', pass: levels.aaaLarge },
  ];
});
function swapContrast(): void {
  [fgHex.value, bgHex.value] = [bgHex.value, fgHex.value];
}
function applySuggested(): void {
  if (suggestedFg.value) {
    fgHex.value = suggestedFg.value.hex;
    showToast('已应用到前景色');
  }
}

/* ---------------- 收藏 ---------------- */
const saved = ref<string[]>([]);
function saveCurrent(): void {
  const hex = current.value.hex;
  if (saved.value.includes(hex)) {
    showToast('该颜色已收藏');
    return;
  }
  saved.value = [hex, ...saved.value];
  showToast('已收藏');
}
function removeSaved(hex: string): void {
  saved.value = saved.value.filter((item) => item !== hex);
}
function exportSaved(): void {
  if (!saved.value.length) {
    showToast('还没有收藏');
    return;
  }
  const body = saved.value.map((hex, index) => `  --color-${index + 1}: ${hex};`).join('\n');
  void copyText(`:root {\n${body}\n}`, '收藏色板');
}

/* ---------------- 持久化 ---------------- */
onMounted(() => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const data = JSON.parse(raw) as Record<string, unknown>;
    const restoreHex = (value: unknown, fallback: string): string =>
      typeof value === 'string' && parseColorValue(value)
        ? normalizeOrFallback(value, fallback)
        : fallback;

    hexInput.value = restoreHex(data.hex, '#6366F1');
    fgHex.value = restoreHex(data.fgHex, '#FFFFFF');
    bgHex.value = restoreHex(data.bgHex, '#6366F1');
    if (typeof data.alpha === 'number') alpha.value = clamp(data.alpha, 0, 1);
    if (typeof data.tab === 'string' && TABS.some((item) => item.id === data.tab)) {
      tab.value = data.tab as TabId;
    }
    if (typeof data.harmonyKind === 'string' && HARMONIES.some((item) => item.kind === data.harmonyKind)) {
      harmonyKind.value = data.harmonyKind as HarmonyKind;
    }
    if (typeof data.cssVarName === 'string') cssVarName.value = data.cssVarName;
    if (typeof data.scalePrefix === 'string') scalePrefix.value = data.scalePrefix;
    if (data.scaleFormat === 'css' || data.scaleFormat === 'scss' || data.scaleFormat === 'tailwind') {
      scaleFormat.value = data.scaleFormat;
    }
    if (Array.isArray(data.saved)) {
      saved.value = data.saved
        .filter((item): item is string => typeof item === 'string' && !!parseColorValue(item))
        .slice(0, 60);
    }
    if (Array.isArray(data.randomColors)) {
      const valid = data.randomColors.filter(
        (item): item is string => typeof item === 'string' && !!parseColorValue(item),
      );
      if (valid.length >= 2) randomColors.value = valid;
    }
    if (
      Array.isArray(data.randomLocks) &&
      data.randomLocks.length === randomColors.value.length
    ) {
      randomLocks.value = data.randomLocks.map((item) => Boolean(item));
    }
    if (data.gradient && typeof data.gradient === 'object') {
      const stored = data.gradient as Partial<GradientConfig>;
      if (stored.type === 'linear' || stored.type === 'radial' || stored.type === 'conic') {
        gradient.type = stored.type;
      }
      if (typeof stored.angle === 'number') gradient.angle = clamp(stored.angle, 0, 360);
      if (Array.isArray(stored.stops) && stored.stops.length >= 2) {
        const valid = stored.stops.filter(
          (stop): stop is NonNullable<typeof stop> =>
            !!stop &&
            typeof stop.hex === 'string' &&
            !!parseColorValue(stop.hex) &&
            typeof stop.position === 'number',
        );
        if (valid.length >= 2) {
          gradient.stops = valid.map((stop) => ({
            id: typeof stop.id === 'string' ? stop.id : `stop-${Math.random()}`,
            hex: normalizeOrFallback(stop.hex, '#000000'),
            position: clamp(stop.position, 0, 100),
          }));
        }
      }
    }
  } catch {
    // 本地存储损坏时按默认设置启动
  }
});
watch(
  [hexInput, alpha, tab, harmonyKind, cssVarName, scalePrefix, scaleFormat, fgHex, bgHex, saved, randomColors, randomLocks, gradient],
  () => {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          hex: hexInput.value,
          alpha: alpha.value,
          tab: tab.value,
          harmonyKind: harmonyKind.value,
          cssVarName: cssVarName.value,
          scalePrefix: scalePrefix.value,
          scaleFormat: scaleFormat.value,
          fgHex: fgHex.value,
          bgHex: bgHex.value,
          saved: saved.value,
          randomColors: randomColors.value,
          randomLocks: randomLocks.value,
          gradient: { type: gradient.type, angle: gradient.angle, stops: gradient.stops },
        }),
      );
    } catch {
      // 隐私模式下忽略
    }
  },
  { deep: true },
);
onBeforeUnmount(() => {
  if (toastTimer) clearTimeout(toastTimer);
});
</script>

<template>
  <main class="page">
    <header class="head">
      <div>
        <h1>配色工具</h1>
        <p class="sub">拾色、转换、配色方案、色阶、渐变与无障碍对比度检查 —— 全部在本地完成。</p>
      </div>
      <span class="local-tag">本地运行</span>
    </header>

    <!-- 主色工作台 -->
    <section class="workbench">
      <div class="preview" :style="{ background: current.hex, color: previewTextColor }">
        <div class="preview-top">
          <span class="preview-label">当前主色</span>
          <button class="star" type="button" :title="saved.includes(current.hex) ? '取消收藏' : '收藏'" @click="saveCurrent">
            {{ saved.includes(current.hex) ? '★' : '☆' }}
          </button>
        </div>
        <strong class="preview-hex">{{ current.hex }}</strong>
        <span class="preview-sub">H {{ current.hsl.h }}° · S {{ current.hsl.s }}% · L {{ current.hsl.l }}%</span>
        <div class="preview-foot">
          <span>{{ previewTextColor === '#FFFFFF' ? '白字' : '黑字' }}易读</span>
          <span>透明度 {{ Math.round(alpha * 100) }}%</span>
        </div>
      </div>

      <div class="picker">
        <div class="picker-row">
          <div
            class="sv-pad"
            :style="svBackground"
            title="拖动选择饱和度与明度"
            @pointerdown="onPointerDown($event, 'sv')"
            @pointermove="onPointerMove"
            @pointerup="onPointerUp"
            @pointercancel="onPointerUp"
          >
            <i class="sv-cursor" :style="svCursor"></i>
          </div>
          <div class="picker-sliders">
            <div
              class="hue-bar"
              title="拖动选择色相"
              @pointerdown="onPointerDown($event, 'hue')"
              @pointermove="onPointerMove"
              @pointerup="onPointerUp"
              @pointercancel="onPointerUp"
            >
              <i class="slider-cursor" :style="hueCursor"></i>
            </div>
            <div
              class="alpha-bar"
              :style="alphaBarStyle"
              title="拖动选择透明度"
              @pointerdown="onPointerDown($event, 'alpha')"
              @pointermove="onPointerMove"
              @pointerup="onPointerUp"
              @pointercancel="onPointerUp"
            >
              <i class="slider-cursor" :style="alphaCursor"></i>
            </div>
            <div class="picker-inputs">
              <label>HEX
                <input v-model="hexInput" spellcheck="false" @blur="commitHex" @keydown.enter="commitHex" />
              </label>
              <label class="alpha-input">Alpha
                <input v-model.number="alpha" type="number" min="0" max="1" step="0.01" />
              </label>
              <label class="native-input">系统拾色
                <input v-model="nativeColor" type="color" />
              </label>
            </div>
          </div>
        </div>
        <div class="swatches">
          <button
            v-for="item in SWATCH_PRESETS"
            :key="item.label"
            type="button"
            :style="{ background: item.hex }"
            :title="`${item.label} · ${item.hex}`"
            @click="setHex(item.hex)"
          ></button>
        </div>
      </div>
    </section>

    <nav class="tabs">
      <button
        v-for="item in TABS"
        :key="item.id"
        type="button"
        :class="{ active: tab === item.id }"
        @click="tab = item.id"
      >{{ item.label }}</button>
    </nav>

    <!-- ① 调色台 -->
    <div v-if="tab === 'picker'" class="tab-body">
      <section class="card">
        <div class="card-head"><strong>色值转换</strong><span class="muted">点击任意一项复制</span></div>
        <div class="format-grid">
          <button
            v-for="row in formats"
            :key="row.label"
            class="format-item"
            type="button"
            @click="copyText(row.value, row.label)"
          >
            <span class="format-label">{{ row.label }} <small>{{ row.hint }}</small></span>
            <code>{{ row.value }}</code>
            <span class="copy-mark">点击复制</span>
          </button>
        </div>
      </section>

      <div class="two-col">
        <section class="card">
          <div class="card-head"><strong>CSS 变量</strong><span class="muted">可直接贴进项目</span></div>
          <div class="var-row">
            <input v-model="cssVarName" spellcheck="false" />
            <code>{{ cssVarSnippet }}</code>
            <button class="mini" type="button" @click="copyText(cssVarSnippet, 'CSS 变量')">复制</button>
          </div>
          <p class="note">变量名可自定义，透明度为 1 时输出 6 位 HEX，否则输出 8 位。</p>
        </section>

        <section class="card">
          <div class="card-head"><strong>从图片取色</strong><span class="muted">本地分析 · 不上传</span></div>
          <label class="file-btn">
            选择图片
            <input type="file" accept="image/*" hidden @change="handleImage" />
          </label>
          <p v-if="imageName" class="muted file-name">已分析：{{ imageName }}</p>
          <div v-if="imageColors.length" class="image-colors">
            <button
              v-for="hex in imageColors"
              :key="hex"
              type="button"
              :style="{ background: hex }"
              :title="hex"
              @click="setHex(hex)"
            ></button>
          </div>
          <p v-else class="note">上传图片，自动提取出现频率最高的 10 个主色，点击即可设为主色。</p>
        </section>
      </div>

      <section class="card">
        <div class="card-head"><strong>CSS 命名色速查</strong><span class="muted">点击设为主色</span></div>
        <div class="named-grid">
          <button
            v-for="[name, hex] in NAMED_COLOR_LIST"
            :key="name"
            type="button"
            @click="setHex(hex)"
          >
            <i :style="{ background: hex }"></i>
            <span>{{ name }}</span>
            <code>{{ hex }}</code>
          </button>
        </div>
      </section>
    </div>

    <!-- ② 配色方案 -->
    <div v-else-if="tab === 'harmony'" class="tab-body">
      <section class="card">
        <div class="card-head"><strong>基于主色的色轮方案</strong><span class="muted">点击色块设为主色</span></div>
        <div class="harmony-tabs">
          <button
            v-for="item in HARMONIES"
            :key="item.kind"
            type="button"
            :class="{ active: harmonyKind === item.kind }"
            @click="harmonyKind = item.kind"
          >{{ item.label }}</button>
        </div>
        <p class="note">{{ currentHarmony.hint }}</p>
        <div class="harmony-strip">
          <button
            v-for="(color, index) in harmonyColors"
            :key="index"
            class="harmony-chip"
            type="button"
            :style="{ background: color.hex, color: bestTextColor(color).hex }"
            @click="setHex(color.hex)"
          >
            <strong>{{ color.hex }}</strong>
            <small>{{ color.hsl.h }}° · {{ color.hsl.s }}% · {{ color.hsl.l }}%</small>
          </button>
        </div>
        <div class="row-actions">
          <button class="mini" type="button" @click="copyText(harmonyColors.map((color) => color.hex).join(', '), '配色方案')">
            复制全部色值
          </button>
        </div>
      </section>

      <section class="card">
        <div class="card-head">
          <strong>随机配色生成器</strong>
          <div class="row-actions">
            <button
              v-for="count in [3, 4, 5, 6]"
              :key="count"
              class="mini"
              type="button"
              :class="{ active: randomColors.length === count }"
              @click="setRandomCount(count)"
            >{{ count }} 色</button>
            <button class="primary mini" type="button" @click="regenerate">重新生成</button>
          </div>
        </div>
        <div class="random-strip">
          <div v-for="(hex, index) in randomColors" :key="index" class="random-chip">
            <button class="random-swatch" type="button" :style="{ background: hex }" :title="hex" @click="setHex(hex)"></button>
            <div class="random-meta">
              <code>{{ hex }}</code>
              <button
                class="mini"
                type="button"
                :class="{ locked: randomLocks[index] }"
                @click="toggleLock(index)"
              >{{ randomLocks[index] ? '已锁定' : '锁定' }}</button>
            </div>
          </div>
        </div>
        <p class="note">锁定的颜色在重新生成时保持不变，适合围绕品牌色扩展方案。</p>
      </section>
    </div>

    <!-- ③ 色阶 -->
    <div v-else-if="tab === 'scale'" class="tab-body">
      <section class="card">
        <div class="card-head"><strong>以主色为 500 的色阶</strong><span class="muted">50 → 950，明度递减</span></div>
        <div class="scale-strip">
          <button
            v-for="stop in scale"
            :key="stop.key"
            class="scale-chip"
            type="button"
            :style="{ background: stop.color.hex, color: bestTextColor(stop.color).hex }"
            @click="setHex(stop.color.hex)"
          >
            <span>{{ stop.key }}</span>
            <strong>{{ stop.color.hex }}</strong>
            <small>{{ stop.color.hsl.l }}%</small>
          </button>
        </div>
        <p class="note">点击任意色块设为主色。两端自动降低饱和度，避免浅色过艳、深色发灰。</p>
      </section>

      <section class="card">
        <div class="card-head">
          <strong>导出代码</strong>
          <div class="row-actions">
            <select v-model="scaleFormat">
              <option value="css">CSS 变量</option>
              <option value="scss">SCSS</option>
              <option value="tailwind">Tailwind</option>
            </select>
            <input v-if="scaleFormat !== 'tailwind'" v-model="scalePrefix" class="prefix-input" spellcheck="false" />
            <button class="mini" type="button" @click="copyText(scaleCode, '色阶代码')">复制</button>
          </div>
        </div>
        <pre class="code"><code>{{ scaleCode }}</code></pre>
      </section>
    </div>

    <!-- ④ 渐变 -->
    <div v-else-if="tab === 'gradient'" class="tab-body">
      <section class="card">
        <div class="card-head"><strong>实时预览</strong><span class="muted mono">{{ gradientCss }}</span></div>
        <div class="gradient-preview" :style="{ background: gradientCss }">
          <span>LIVE PREVIEW</span>
          <strong>Gradient</strong>
        </div>
        <div class="control-row">
          <label>类型
            <select v-model="gradient.type">
              <option value="linear">线性</option>
              <option value="radial">径向</option>
              <option value="conic">锥形</option>
            </select>
          </label>
          <label v-if="gradient.type !== 'radial'" class="angle-label">角度 {{ gradient.angle }}°
            <input v-model.number="gradient.angle" type="range" min="0" max="360" />
          </label>
          <button class="mini" type="button" @click="addGradientStop">添加色标</button>
          <button class="mini" type="button" @click="resetGradientStops">恢复默认</button>
        </div>
        <div class="stops">
          <div v-for="stop in sortedStops" :key="stop.id" class="stop-row">
            <input v-model="stop.hex" type="color" />
            <code>{{ stop.hex }}</code>
            <input v-model.number="stop.position" type="range" min="0" max="100" />
            <span class="muted">{{ stop.position }}%</span>
            <button class="remove" type="button" title="移除色标" @click="removeGradientStop(stop.id)">×</button>
          </div>
        </div>
      </section>

      <section class="card">
        <div class="card-head"><strong>预设渐变</strong><span class="muted">点击应用</span></div>
        <div class="preset-grid">
          <button
            v-for="preset in GRADIENT_PRESETS"
            :key="preset.id"
            class="preset-item"
            type="button"
            @click="applyGradientPreset(preset.colors)"
          >
            <i :style="{ backgroundImage: 'linear-gradient(135deg, ' + preset.colors.join(', ') + ')' }"></i>
            <span>{{ preset.label }}</span>
          </button>
        </div>
      </section>

      <section class="card">
        <div class="card-head">
          <strong>CSS 代码</strong>
          <button class="mini" type="button" @click="copyText(gradientCode, '渐变 CSS')">复制</button>
        </div>
        <pre class="code"><code>{{ gradientCode }}</code></pre>
      </section>
    </div>

    <!-- ⑤ 对比度 -->
    <div v-else-if="tab === 'contrast'" class="tab-body">
      <section class="card">
        <div class="card-head">
          <strong>前景 / 背景对比度</strong>
          <button class="mini" type="button" @click="swapContrast">交换颜色</button>
        </div>
        <div class="contrast-grid">
          <label class="color-field">
            <span>前景文字</span>
            <div class="color-input-row">
              <input v-model="fgHex" type="color" />
              <input v-model="fgHex" spellcheck="false" />
            </div>
          </label>
          <label class="color-field">
            <span>背景颜色</span>
            <div class="color-input-row">
              <input v-model="bgHex" type="color" />
              <input v-model="bgHex" spellcheck="false" />
            </div>
          </label>
        </div>
        <div class="contrast-demo" :style="{ background: bgHex, color: fgHex }">
          <strong>示例文字 Aa 中文</strong>
          <span>18px · 常规粗细 · WCAG 正文标准</span>
        </div>
        <template v-if="contrastResult">
          <div class="ratio-box">
            <div>
              <span>对比度</span>
              <strong>{{ contrastResult.ratio }}:1</strong>
            </div>
            <span class="ratio-badge">{{ ratioGrade }}</span>
          </div>
          <div class="level-grid">
            <div v-for="row in levelRows" :key="row.label" :class="row.pass ? 'pass' : 'fail'">
              <span class="level-icon">{{ row.pass ? '✓' : '✕' }}</span>
              <strong>{{ row.label }}</strong>
              <small>要求 {{ row.need }}</small>
            </div>
          </div>
        </template>
      </section>

      <section class="card">
        <div class="card-head"><strong>自动建议</strong><span class="muted">保持色相的可读文字色</span></div>
        <p class="note">优先寻找满足 AA 正文标准（4.5:1）的同色系文字色；同色系达不到时使用黑/白中最优解。</p>
        <div v-if="suggestedFg" class="suggest-row">
          <div class="suggest-swatch" :style="{ background: suggestedFg.hex }"></div>
          <div class="suggest-meta">
            <code>{{ suggestedFg.hex }}</code>
            <small>对比度 {{ contrastRatio(bgHex, suggestedFg) }}:1</small>
          </div>
          <button class="primary mini" type="button" @click="applySuggested">应用到前景</button>
        </div>
        <p class="note">提示：中等亮度的背景（如 #6366F1）纯黑文字对比度上限约 4.7:1，数学上无法达到 AAA 的 7:1。</p>
      </section>
    </div>

    <!-- ⑥ 收藏 -->
    <div v-else class="tab-body">
      <section class="card">
        <div class="card-head">
          <strong>我的收藏（{{ saved.length }}）</strong>
          <div class="row-actions">
            <button class="mini" type="button" @click="saveCurrent">收藏当前主色</button>
            <button class="mini" type="button" @click="exportSaved">导出为 CSS 变量</button>
          </div>
        </div>
        <div v-if="saved.length" class="saved-grid">
          <div v-for="hex in saved" :key="hex" class="saved-item">
            <button class="saved-swatch" type="button" :style="{ background: hex }" :title="`设为主色 ${hex}`" @click="setHex(hex)"></button>
            <code>{{ hex }}</code>
            <button class="remove" type="button" title="移除" @click="removeSaved(hex)">×</button>
          </div>
        </div>
        <div v-else class="inline-empty">还没有收藏。在上方主色预览的星标处，或点击「收藏当前主色」即可保存。</div>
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
h1 { font-size: 22px; margin: 0 0 6px; letter-spacing: -0.02em; }
.sub { margin: 0; font-size: 13px; color: var(--text-dim); line-height: 1.6; }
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
.mono, code {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}

/* 主色工作台 */
.workbench {
  display: grid;
  grid-template-columns: 288px 1fr;
  gap: 18px;
  padding: 16px;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 14px;
  margin-bottom: 16px;
}
.preview {
  display: flex;
  flex-direction: column;
  min-height: 260px;
  padding: 16px;
  border-radius: 10px;
  box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.06);
}
.preview-top { display: flex; align-items: center; justify-content: space-between; }
.preview-label { font-size: 11px; letter-spacing: 0.1em; opacity: 0.8; }
.star {
  border: 0;
  background: rgba(255, 255, 255, 0.18);
  color: inherit;
  border-radius: 6px;
  font-size: 18px;
  line-height: 1;
  padding: 3px 8px;
  cursor: pointer;
}
.star:hover { background: rgba(255, 255, 255, 0.3); }
.preview-hex {
  margin-top: auto;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 30px;
  letter-spacing: -0.03em;
}
.preview-sub { font-size: 11px; opacity: 0.8; margin-top: 4px; }
.preview-foot {
  display: flex;
  justify-content: space-between;
  margin-top: 20px;
  padding-top: 10px;
  border-top: 1px solid currentColor;
  font-size: 10px;
  opacity: 0.75;
}
.picker-row { display: grid; grid-template-columns: 1fr 190px; gap: 14px; }
.sv-pad {
  position: relative;
  height: 224px;
  border-radius: 9px;
  cursor: crosshair;
  touch-action: none;
  box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.08);
}
.sv-cursor {
  position: absolute;
  width: 15px;
  height: 15px;
  border: 2px solid var(--border);
  border-radius: 50%;
  box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.4), 0 1px 4px rgba(0, 0, 0, 0.3);
  transform: translate(-50%, -50%);
  pointer-events: none;
}
.picker-sliders { display: flex; flex-direction: column; gap: 13px; }
.hue-bar, .alpha-bar {
  position: relative;
  height: 18px;
  border-radius: 9px;
  cursor: ew-resize;
  touch-action: none;
  box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.08);
}
.hue-bar {
  background: linear-gradient(to right, #f00 0%, #ff0 16.66%, #0f0 33.33%, #0ff 50%, #00f 66.66%, #f0f 83.33%, #f00 100%);
}
.alpha-bar { background-color: var(--surface); }
.slider-cursor {
  position: absolute;
  top: -3px;
  width: 7px;
  height: 24px;
  border: 2px solid var(--border);
  border-radius: 4px;
  box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.4);
  transform: translateX(-50%);
  pointer-events: none;
}
.picker-inputs { display: grid; gap: 8px; margin-top: 2px; }
.picker-inputs label {
  display: grid;
  gap: 4px;
  font-size: 10px;
  color: var(--text-muted);
}
.picker-inputs input {
  width: 100%;
  padding: 6px 8px;
  border: 1px solid var(--border);
  border-radius: 6px;
  font-size: 12px;
  color: var(--text);
  background: var(--surface);
  outline: 0;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}
.picker-inputs input:focus { border-color: var(--signal-border); }
.alpha-input { display: grid; grid-template-columns: auto 1fr !important; align-items: center; gap: 8px !important; }
.native-input input { height: 30px; padding: 2px; cursor: pointer; }
.swatches { display: flex; gap: 7px; flex-wrap: wrap; margin-top: 14px; }
.swatches button {
  width: 24px;
  height: 24px;
  padding: 0;
  border-radius: 50%;
  border: 2px solid var(--border);
  box-shadow: 0 0 0 1px rgba(140,160,185,.4);
  cursor: pointer;
}
.swatches button:hover { transform: scale(1.15); box-shadow: 0 0 0 2px var(--accent); }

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
button.mini.active { color: var(--accent); background: var(--signal-tint); border-color: var(--signal-border); }
input, select {
  border: 1px solid var(--border);
  border-radius: 7px;
  padding: 7px 9px;
  font-size: 12px;
  background: var(--surface);
  color: var(--text);
  outline: 0;
  font-family: inherit;
}
input:focus, select:focus { border-color: var(--signal-border); }
input[type='range'] { padding: 0; border: 0; accent-color: var(--accent); cursor: pointer; }
input[type='color'] { width: 34px; height: 30px; padding: 2px; cursor: pointer; }
select { max-width: 100%; }
.control-row { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; margin-top: 12px; }
.control-row label { display: inline-flex; align-items: center; gap: 8px; font-size: 12px; color: var(--text); }
.angle-label input { width: 150px; }
.row-actions { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }
.note { font-size: 11px; color: var(--text-muted); line-height: 1.7; margin: 10px 0 0; }
.two-col { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; align-items: start; }
.inline-empty {
  background: var(--surface);
  border: 1px dashed var(--border);
  border-radius: 10px;
  padding: 28px 14px;
  text-align: center;
  color: var(--text-muted);
  font-size: 12px;
}
.remove {
  border: 0;
  background: transparent;
  color: var(--text-muted);
  font-size: 16px;
  padding: 2px 6px;
  line-height: 1;
}
.remove:hover { color: var(--danger); background: transparent; border-color: transparent; }
.code {
  margin: 0;
  padding: 14px 16px;
  background: var(--surface-3);
  color: var(--text-dim);
  border-radius: 9px;
  overflow: auto;
  max-height: 340px;
  font-size: 11.5px;
  line-height: 1.75;
  white-space: pre;
}

/* 调色台 */
.format-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 8px; }
.format-item {
  display: flex;
  flex-direction: column;
  gap: 5px;
  align-items: flex-start;
  text-align: left;
  padding: 9px 11px;
  background: var(--surface);
  border-color: var(--border);
  border-radius: 8px;
}
.format-item:hover { border-color: var(--signal-border); background: var(--signal-tint); }
.format-label { font-size: 10px; color: var(--text-dim); font-weight: 700; }
.format-label small { font-weight: 400; color: var(--text-muted); }
.format-item code { font-size: 12px; color: var(--text); word-break: break-all; }
.copy-mark { font-size: 10px; color: var(--text-muted); }
.var-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.var-row input { width: 110px; font-family: ui-monospace, monospace; }
.var-row code { flex: 1; font-size: 12px; background: var(--surface); padding: 7px 9px; border-radius: 6px; word-break: break-all; }
.file-btn {
  display: inline-flex;
  align-items: center;
  padding: 7px 13px;
  border: 1px solid var(--border);
  border-radius: 7px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.file-btn:hover { border-color: var(--signal-border); }
.file-name { margin: 10px 0 0; }
.image-colors { display: flex; gap: 7px; flex-wrap: wrap; margin-top: 12px; }
.image-colors button {
  width: 30px;
  height: 30px;
  padding: 0;
  border-radius: 7px;
  border: 1px solid rgba(0, 0, 0, 0.08);
  cursor: pointer;
}
.image-colors button:hover { transform: scale(1.12); }
.named-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); gap: 6px; }
.named-grid button {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  text-align: left;
  font-weight: 400;
  border-color: var(--border);
}
.named-grid i { width: 16px; height: 16px; border-radius: 4px; flex: none; box-shadow: inset 0 0 0 1px rgba(0,0,0,.08); }
.named-grid span { flex: 1; font-size: 11px; color: var(--border); }
.named-grid code { font-size: 10px; color: var(--border); }

/* 配色方案 */
.harmony-tabs { display: flex; gap: 5px; flex-wrap: wrap; }
.harmony-tabs button { padding: 5px 11px; font-size: 11px; }
.harmony-tabs button.active { color: var(--accent); background: var(--signal-border); border-color: var(--signal-border); }
.harmony-strip { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 8px; }
.harmony-chip {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  justify-content: flex-end;
  gap: 4px;
  min-height: 104px;
  padding: 11px;
  border: 0;
  border-radius: 9px;
  text-align: left;
}
.harmony-chip strong { font-size: 13px; font-family: ui-monospace, monospace; }
.harmony-chip small { font-size: 10px; opacity: 0.8; }
.harmony-chip:hover { filter: brightness(1.06); }
.card > .row-actions { margin-top: 12px; }
.random-strip { display: grid; grid-template-columns: repeat(auto-fit, minmax(110px, 1fr)); gap: 10px; }
.random-chip { display: grid; gap: 6px; }
.random-swatch { height: 92px; border: 0; border-radius: 9px; cursor: pointer; }
.random-swatch:hover { filter: brightness(1.06); }
.random-meta { display: flex; align-items: center; justify-content: space-between; gap: 4px; }
.random-meta code { font-size: 11px; color: var(--text); }
button.mini.locked { color: var(--warn); background: var(--warn-tint); border-color: var(--border); }

/* 色阶 */
.scale-strip { display: grid; grid-template-columns: repeat(11, minmax(0, 1fr)); gap: 4px; }
.scale-chip {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  justify-content: flex-end;
  gap: 3px;
  min-height: 104px;
  padding: 8px 6px;
  border: 0;
  border-radius: 7px;
  text-align: left;
  overflow: hidden;
}
.scale-chip span { font-size: 10px; opacity: 0.8; }
.scale-chip strong { font-size: 9px; font-family: ui-monospace, monospace; word-break: break-all; }
.scale-chip small { font-size: 9px; opacity: 0.7; }
.scale-chip:hover { filter: brightness(1.08); }
.prefix-input { width: 100px; font-family: ui-monospace, monospace; }

/* 渐变 */
.gradient-preview {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 150px;
  border-radius: 10px;
  color: var(--text);
  text-shadow: 0 1px 8px rgba(0, 0, 0, 0.35);
}
.gradient-preview span { font-size: 10px; letter-spacing: 0.2em; }
.gradient-preview strong { font-size: 28px; letter-spacing: -0.02em; }
.stops { display: grid; gap: 7px; margin-top: 12px; }
.stop-row {
  display: grid;
  grid-template-columns: 36px 84px 1fr 42px 26px;
  align-items: center;
  gap: 9px;
  padding-bottom: 7px;
  border-bottom: 1px solid var(--border);
  font-size: 11px;
}
.stop-row:last-child { border-bottom: 0; }
.stop-row code { color: var(--text); }
.preset-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(126px, 1fr)); gap: 8px; }
.preset-item { display: grid; gap: 6px; padding: 6px; font-size: 11px; font-weight: 500; }
.preset-item i { display: block; height: 42px; border-radius: 6px; }
.preset-item:hover { border-color: var(--signal-border); }

/* 对比度 */
.contrast-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
.color-field { display: grid; gap: 5px; font-size: 11px; color: var(--text-muted); }
.color-input-row { display: flex; gap: 7px; }
.color-input-row input:not([type='color']) { flex: 1; min-width: 0; font-family: ui-monospace, monospace; }
.contrast-demo {
  display: flex;
  flex-direction: column;
  gap: 5px;
  margin-top: 14px;
  padding: 22px;
  border-radius: 9px;
  min-height: 100px;
  justify-content: center;
}
.contrast-demo strong { font-size: 18px; }
.contrast-demo span { font-size: 12px; opacity: 0.85; }
.ratio-box {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-top: 14px;
  padding: 12px 14px;
  background: var(--signal-tint);
  border: 1px solid var(--signal-border);
  border-radius: 9px;
}
.ratio-box div { display: flex; align-items: baseline; gap: 10px; }
.ratio-box span { font-size: 11px; color: var(--text-dim); }
.ratio-box strong { font-size: 22px; color: var(--accent); font-family: ui-monospace, monospace; letter-spacing: -0.02em; }
.ratio-badge { font-size: 11px; font-weight: 700; color: var(--accent); background: var(--signal-tint); border-radius: 999px; padding: 4px 10px; }
.level-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-top: 10px; }
.level-grid > div { display: grid; gap: 3px; padding: 10px; border-radius: 8px; border: 1px solid var(--border); }
.level-grid > div.pass { background: var(--success-tint); border-color: var(--success); }
.level-grid > div.fail { background: var(--danger-tint); border-color: var(--danger); }
.level-icon { font-size: 12px; font-weight: 700; }
.level-grid > div.pass .level-icon { color: var(--success); }
.level-grid > div.fail .level-icon { color: var(--danger); }
.level-grid strong { font-size: 12px; }
.level-grid small { font-size: 10px; color: var(--text-muted); }
.suggest-row { display: flex; align-items: center; gap: 12px; margin-top: 12px; }
.suggest-swatch { width: 56px; height: 56px; border-radius: 9px; box-shadow: inset 0 0 0 1px rgba(0,0,0,.08); }
.suggest-meta { display: grid; gap: 4px; flex: 1; }
.suggest-meta code { font-size: 14px; }
.suggest-meta small { font-size: 11px; color: var(--text-muted); }

/* 收藏 */
.saved-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); gap: 8px; }
.saved-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  border: 1px solid var(--border);
  border-radius: 8px;
}
.saved-swatch { width: 30px; height: 30px; flex: none; border: 0; border-radius: 6px; cursor: pointer; }
.saved-item code { flex: 1; font-size: 11px; }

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
  .workbench { grid-template-columns: 1fr; }
  .two-col, .contrast-grid { grid-template-columns: 1fr; }
  .scale-strip { grid-template-columns: repeat(6, minmax(0, 1fr)); }
}
@media (max-width: 620px) {
  .picker-row { grid-template-columns: 1fr; }
  .sv-pad { height: 180px; }
  .scale-strip { grid-template-columns: repeat(4, minmax(0, 1fr)); }
  .level-grid { grid-template-columns: repeat(2, 1fr); }
  .stop-row { grid-template-columns: 32px 76px 1fr 24px; }
  .stop-row > :nth-child(4) { display: none; }
}
</style>
