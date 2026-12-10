<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { JsonTreeNode as Node } from '../json/tree';

const props = defineProps<{
  node: Node;
  depth: number;
  filter: string;
  expandToken: number;
  collapseToken: number;
}>();

const emit = defineEmits<{ copy: [text: string, label?: string] }>();

const open = ref(props.depth < 2);
watch(
  () => props.expandToken,
  () => {
    open.value = true;
  },
);
watch(
  () => props.collapseToken,
  () => {
    open.value = false;
  },
);

function contains(node: Node, query: string): boolean {
  return (
    node.key.toLowerCase().includes(query) ||
    node.preview.toLowerCase().includes(query) ||
    node.path.toLowerCase().includes(query) ||
    node.children.some((child) => contains(child, query))
  );
}

const query = computed(() => props.filter.trim().toLowerCase());
const visible = computed(() => !query.value || contains(props.node, query.value));
const children = computed(() =>
  !query.value
    ? props.node.children
    : props.node.children.filter((child) => contains(child, query.value)),
);

const kindLabel: Record<Node['kind'], string> = {
  object: '对象',
  array: '数组',
  string: '字符串',
  number: '数字',
  boolean: '布尔',
  null: '空值',
};

function copyKey(): void {
  // 根节点没有 key，退回 $；其余只复制属性名，不复制完整路径
  emit('copy', props.node.key || props.node.path, '键名');
}

function forwardCopy(text: string, label?: string): void {
  emit('copy', text, label);
}

function copyValue(): void {
  const value = props.node.value;
  emit('copy', typeof value === 'string' ? value : JSON.stringify(value, null, 2), '值');
}
</script>

<template>
  <div v-if="visible" class="node">
    <div class="line">
      <button
        v-if="node.expandable"
        class="caret"
        type="button"
        :aria-label="open ? '折叠' : '展开'"
        @click="open = !open"
      >
        {{ open ? '▾' : '▸' }}
      </button>
      <span v-else class="caret-space"></span>

      <button class="key" type="button" :title="`复制键名 ${node.key || node.path}`" @click="copyKey">
        {{ node.key || '$' }}
      </button>
      <span class="colon">:</span>
      <button
        class="value"
        type="button"
        :class="`k-${node.kind}`"
        :title="node.expandable ? node.preview : `复制值 ${node.preview}`"
        @click="copyValue"
      >
        {{ node.preview }}
        <span v-if="node.expandable && !open" class="folded">（{{ node.childCount }} 项）</span>
      </button>
      <span class="kind" :class="`k-${node.kind}`">{{ kindLabel[node.kind] }}</span>
      <span v-if="node.truncated" class="truncated">已截断</span>
    </div>

    <div v-if="node.expandable && open" class="children">
      <JsonTreeNode
        v-for="child in children"
        :key="child.id"
        :node="child"
        :depth="depth + 1"
        :filter="filter"
        :expand-token="expandToken"
        :collapse-token="collapseToken"
        @copy="forwardCopy"
      />
    </div>
  </div>
</template>

<style scoped>
.node {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  line-height: 1.75;
}

.line {
  display: flex;
  align-items: baseline;
  gap: 6px;
  white-space: nowrap;
}

.line:hover {
  background: #f7f8fc;
}

.caret,
.caret-space {
  width: 14px;
  flex: none;
  text-align: center;
}

.caret {
  border: 0;
  background: none;
  color: #6b7280;
  cursor: pointer;
  padding: 0;
  font-size: 12px;
}

.key,
.value {
  border: 0;
  background: none;
  padding: 0;
  cursor: pointer;
  font: inherit;
  max-width: 46%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.key {
  color: #4338ca;
}

.key:hover,
.value:hover {
  text-decoration: underline;
}

.colon {
  color: #9ca3af;
}

.value.k-string {
  color: #0f766e;
}
.value.k-number {
  color: #b45309;
}
.value.k-boolean {
  color: #6d28d9;
}
.value.k-null {
  color: #9ca3af;
}
.value.k-object,
.value.k-array {
  color: #374151;
}

.folded {
  color: #9ca3af;
  font-size: 11px;
}

.kind {
  font-family: var(--font-body);
  font-size: 10px;
  color: #9ca3af;
  background: #f3f4f6;
  border-radius: 4px;
  padding: 0 5px;
}

.truncated {
  font-family: var(--font-body);
  font-size: 10px;
  color: #b45309;
}

.children {
  padding-left: 18px;
  border-left: 1px dotted #e5e7eb;
  margin-left: 6px;
}
</style>
