<script setup lang="ts">
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import { getTool } from '../tools';

const props = defineProps<{ toolId: string }>();
const tool = computed(() => getTool(props.toolId));
</script>

<template>
  <div v-if="tool" class="placeholder">
    <RouterLink class="back" to="/">← 返回工具箱</RouterLink>
    <div class="head">
      <span class="mark">{{ tool.mark }}</span>
      <div>
        <span class="eyebrow">{{ tool.group }} · 规划中</span>
        <h1>{{ tool.name }}</h1>
        <p>{{ tool.description }}</p>
      </div>
    </div>

    <section class="card">
      <h2>正在打磨的功能</h2>
      <ul>
        <li v-for="feature in tool.features" :key="feature">
          <span class="tick"></span>{{ feature }}
        </li>
      </ul>
      <p class="note">这个工具还没有上线。先看看已经能用的：</p>
      <RouterLink class="cta" to="/receipt-ocr">去试试小票 OCR 解析 →</RouterLink>
    </section>
  </div>
  <div v-else class="placeholder">
    <RouterLink class="back" to="/">← 返回工具箱</RouterLink>
    <h1>工具不存在</h1>
  </div>
</template>

<style scoped>
.placeholder {
  max-width: 720px;
  margin: 0 auto;
  color: var(--text);
  font-family: var(--font-body);
}

.back {
  display: inline-block;
  font-size: 12px;
  color: var(--text-dim);
  text-decoration: none;
  margin-bottom: 22px;
}

.back:hover {
  color: var(--signal);
}

.head {
  display: flex;
  align-items: center;
  gap: 18px;
  margin-bottom: 28px;
}

.mark {
  flex: none;
  width: 64px;
  height: 64px;
  border-radius: 16px;
  background: var(--signal-tint);
  color: var(--signal);
  display: grid;
  place-items: center;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 24px;
  font-weight: 700;
}

.eyebrow {
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.1em;
  color: var(--text-muted);
}

h1 {
  font-size: 26px;
  margin: 4px 0 6px;
  letter-spacing: -0.02em;
}

.head p {
  margin: 0;
  color: var(--text-dim);
  font-size: 13px;
}

.card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 14px;
  padding: 24px 26px;
}

.card h2 {
  font-size: 14px;
  margin: 0 0 16px;
}

ul {
  list-style: none;
  margin: 0 0 24px;
  padding: 0;
  display: grid;
  gap: 12px;
}

li {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 13px;
  color: var(--text);
}

.tick {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--signal-tint);
  flex: none;
}

.note {
  font-size: 12px;
  color: var(--text-muted);
  margin: 0 0 12px;
  padding-top: 18px;
  border-top: 1px solid var(--border);
}

.cta {
  display: inline-flex;
  font-size: 13px;
  font-weight: 600;
  color: var(--signal);
  text-decoration: none;
}

.cta:hover {
  text-decoration: underline;
}
</style>
