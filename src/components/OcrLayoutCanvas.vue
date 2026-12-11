<script setup lang="ts">
/**
 * OCR 文本版面还原画布
 *
 * 每条 OCR 文本行按 bbox 相对并集包围盒的百分比坐标绝对定位，
 * 宽高比与原图排版一致；稳定配色让文本行与结构化字段卡片一一对应。
 * 只接收 props / 发出事件，不持有识别状态，便于在其它页面复用。
 */
import { computed } from 'vue';
import type { OcrLine } from '../ocr/client';
import {
  colorForLine,
  FIELD_LABELS,
  layoutBounds,
  type FieldKey,
} from '../visual/ocrLayout';

const props = withDefaults(
  defineProps<{
    lines: OcrLine[];
    highlightedIndices?: number[];
    lineLabels?: Record<number, FieldKey[]>;
    detailIndex?: number | null;
  }>(),
  {
    highlightedIndices: () => [],
    lineLabels: () => ({}),
    detailIndex: null,
  },
);

const emit = defineEmits<{
  (e: 'line-hover', index: number | null): void;
  (e: 'line-click', index: number): void;
}>();

interface VisibleLine {
  index: number;
  line: OcrLine;
}

const bounds = computed(() => layoutBounds(props.lines));
const visibleLines = computed<VisibleLine[]>(() =>
  props.lines
    .map((line, index) => ({ index, line }))
    .filter((entry) => entry.line.text.trim().length > 0),
);

const canvasStyle = computed<Record<string, string>>(() => {
  const b = bounds.value;
  if (!b) return {};
  return { 'aspect-ratio': `${b.width} / ${b.height}` } as Record<string, string>;
});

/** 把原始四点 bbox 转成画布内的百分比定位样式 */
function lineStyle(index: number): Record<string, string> {
  const b = bounds.value;
  const line = props.lines[index];
  if (!b || !line || line.box.length === 0) return {};
  const xs = line.box.map((point) => point[0]);
  const ys = line.box.map((point) => point[1]);
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  const width = Math.max(...xs) - left;
  const height = Math.max(...ys) - top;
  const color = colorForLine(index);
  return {
    left: `${((left - b.minX) / b.width) * 100}%`,
    top: `${((top - b.minY) / b.height) * 100}%`,
    width: `${Math.max(0.5, (width / b.width) * 100)}%`,
    height: `${Math.max(0.6, (height / b.height) * 100)}%`,
    '--line-color': color,
    borderColor: color,
    color,
  };
}

function isHighlighted(index: number): boolean {
  return props.highlightedIndices.includes(index);
}

function labelsOf(index: number): string[] {
  return (props.lineLabels[index] ?? []).map((key) => FIELD_LABELS[key]);
}

const activeIndex = computed<number | null>(() => {
  if (props.detailIndex !== null && props.detailIndex !== undefined) return props.detailIndex;
  return props.highlightedIndices.length ? props.highlightedIndices[0] : null;
});
const activeLine = computed<OcrLine | null>(() =>
  activeIndex.value === null ? null : props.lines[activeIndex.value] ?? null,
);
const confidenceText = computed<string>(() =>
  activeLine.value ? `${Math.round(activeLine.value.confidence * 100)}%` : '',
);
</script>

<template>
  <div class="canvas-block">
    <div class="canvas-wrap">
      <div v-if="bounds && visibleLines.length" class="canvas" :style="canvasStyle">
        <button
          v-for="entry in visibleLines"
          :key="entry.index"
          type="button"
          class="text-line"
          :class="{
            highlighted: isHighlighted(entry.index),
            dimmed: highlightedIndices.length > 0 && !isHighlighted(entry.index),
          }"
          :style="lineStyle(entry.index)"
          :aria-label="`第 ${entry.index + 1} 行：${entry.line.text}`"
          @mouseenter="emit('line-hover', entry.index)"
          @mouseleave="emit('line-hover', null)"
          @focus="emit('line-hover', entry.index)"
          @blur="emit('line-hover', null)"
          @click="emit('line-click', entry.index)"
        >
          <span class="line-text">{{ entry.line.text }}</span>
          <span v-if="labelsOf(entry.index).length" class="line-chips">
            <i v-for="label in labelsOf(entry.index)" :key="label">{{ label }}</i>
          </span>
        </button>
      </div>
      <p v-else class="canvas-empty">暂无带坐标的 OCR 文本行</p>
    </div>

    <div class="detail" :class="{ active: !!activeLine }">
      <template v-if="activeLine">
        <span class="detail-index">行 {{ (activeIndex ?? 0) + 1 }}</span>
        <span class="detail-text">{{ activeLine.text }}</span>
        <span class="detail-confidence">置信度 {{ confidenceText }}</span>
        <span v-if="activeIndex !== null && labelsOf(activeIndex).length" class="detail-fields">
          对应字段：{{ labelsOf(activeIndex ?? 0).join(' / ') }}
        </span>
      </template>
      <span v-else class="detail-tip">悬停或点击彩色文本行，查看原文、置信度与对应字段</span>
    </div>
  </div>
</template>

<style scoped>
.canvas-block {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.canvas-wrap {
  max-height: 560px;
  overflow: auto;
  padding: 12px;
  background: #fbfbfd;
  background-image: linear-gradient(#f1f2f6 1px, transparent 1px),
    linear-gradient(90deg, #f1f2f6 1px, transparent 1px);
  background-size: 24px 24px;
  border: 1px solid var(--line, #e8eaf0);
  border-radius: 10px;
}

.canvas {
  position: relative;
  width: 100%;
  min-height: 140px;
  margin: 0 auto;
}

.text-line {
  position: absolute;
  display: flex;
  align-items: center;
  gap: 3px;
  margin: 0;
  padding: 1px 4px;
  border: 1.5px solid currentColor;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.94);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: clamp(9px, 1vw, 12px);
  line-height: 1.25;
  text-align: left;
  cursor: pointer;
  white-space: nowrap;
  overflow: visible;
  transition: box-shadow 0.15s ease, background 0.15s ease, opacity 0.15s ease;
}

.text-line:hover,
.text-line.highlighted {
  z-index: 3;
  background: #fff;
  font-weight: 700;
  box-shadow: 0 0 0 2px currentColor, 0 4px 12px rgba(17, 24, 39, 0.14);
}

.text-line.dimmed {
  opacity: 0.5;
}

.line-text {
  overflow: visible;
}

.line-chips {
  display: inline-flex;
  gap: 2px;
}

.line-chips i {
  padding: 0 3px;
  border-radius: 3px;
  background: var(--line-color, currentColor);
  color: #fff;
  font-family: var(--font-body);
  font-size: 9px;
  font-style: normal;
  white-space: nowrap;
}

.canvas-empty {
  margin: 0;
  padding: 48px 12px;
  color: var(--muted, #6b7280);
  font-size: 13px;
  text-align: center;
}

.detail {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  min-height: 32px;
  padding: 7px 10px;
  border: 1px solid var(--line, #e8eaf0);
  border-radius: 8px;
  background: #fff;
  font-size: 12px;
}

.detail.active {
  border-color: #c7d2fe;
  background: #f7f8ff;
}

.detail-index {
  flex: none;
  padding: 2px 6px;
  border-radius: 4px;
  background: #eef2ff;
  color: #4338ca;
  font-weight: 700;
}

.detail-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--ink, #111827);
}

.detail-confidence,
.detail-fields {
  flex: none;
  color: var(--muted, #6b7280);
}

.detail-tip {
  color: var(--muted, #6b7280);
}
</style>
