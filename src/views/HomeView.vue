<script setup lang="ts">
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import { TOOLS, TOOL_GROUPS, isReady, type ToolGroup } from '../tools';

const readyCount = computed(() => TOOLS.filter(isReady).length);
const grouped = computed(() => {
  const map = {} as Record<ToolGroup, typeof TOOLS>;
  for (const group of TOOL_GROUPS) map[group] = TOOLS.filter((tool) => tool.group === group);
  return map;
});

function scrollToTools() {
  document.getElementById('tool-list')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
</script>

<template>
  <div class="home">
    <section class="hero">
      <div class="hero-copy">
        <span class="eyebrow">UTINY · 优匣</span>
        <h1>把常用操作，<br />收进一个小盒子。</h1>
        <p class="tagline">Tiny but useful web utilities.</p>
        <p class="intro">打开即用，无需注册。数据留在你的浏览器里，不被上传。</p>
        <div class="hero-actions">
          <RouterLink class="primary" to="/receipt-ocr">试试小票 OCR</RouterLink>
          <button class="secondary" type="button" @click="scrollToTools">浏览全部工具</button>
        </div>
      </div>
      <div class="hero-art" aria-hidden="true">
        <div class="art-card main">
          <span class="art-mark">U</span>
          <span class="art-lines"><i></i><i></i><i></i></span>
        </div>
        <div class="art-chip chip-a">{}</div>
        <div class="art-chip chip-b">.*</div>
        <div class="art-chip chip-c">#</div>
      </div>
    </section>

    <section class="metrics" aria-label="站点概览">
      <div><strong>{{ TOOLS.length }}</strong><span>个工具</span></div>
      <div><strong>{{ readyCount }}</strong><span>个已上线</span></div>
      <div><strong>0</strong><span>次上传</span></div>
      <div><strong>∞</strong><span>次使用</span></div>
    </section>

    <section id="tool-list" class="tool-list">
      <header class="section-head">
        <div>
          <h2>工具箱</h2>
          <p>按场景分组，点开就能用。</p>
        </div>
        <span class="count">{{ TOOLS.length }} 个工具 · 持续增加</span>
      </header>

      <div v-for="group in TOOL_GROUPS" :key="group" class="group">
        <h3>{{ group }}</h3>
        <div class="grid">
          <RouterLink v-for="tool in grouped[group]" :key="tool.id" class="card" :to="tool.path">
            <span class="mark">{{ tool.mark }}</span>
            <span class="card-body">
              <span class="card-title">
                {{ tool.name }}
                <i v-if="isReady(tool)" class="live" title="已上线"></i>
              </span>
              <span class="card-desc">{{ tool.description }}</span>
            </span>
            <span class="status" :class="tool.status">{{ isReady(tool) ? '可用' : '规划中' }}</span>
          </RouterLink>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.home {
  max-width: 1080px;
  margin: 0 auto;
  color: #111827;
  font-family: system-ui, -apple-system, 'PingFang SC', sans-serif;
}

.hero {
  display: grid;
  grid-template-columns: 1.2fr 0.8fr;
  align-items: center;
  gap: 40px;
  padding: 44px 0 36px;
}

.eyebrow {
  display: inline-block;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.16em;
  color: #4f46e5;
  background: #eef2ff;
  border-radius: 999px;
  padding: 5px 12px;
}

h1 {
  font-size: clamp(30px, 4vw, 44px);
  line-height: 1.24;
  letter-spacing: -0.02em;
  margin: 18px 0 12px;
  font-weight: 700;
}

.tagline {
  margin: 0;
  color: #374151;
  font-size: 15px;
  font-weight: 600;
}

.intro {
  margin: 8px 0 26px;
  color: #6b7280;
  font-size: 13px;
  line-height: 1.7;
}

.hero-actions {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
}

.primary,
.secondary {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 10px 18px;
  border-radius: 8px;
  font-size: 13px;
  font-weight: 600;
  text-decoration: none;
  cursor: pointer;
  border: 1px solid transparent;
}

.primary {
  background: #4f46e5;
  color: #fff;
  box-shadow: 0 4px 14px rgba(79, 70, 229, 0.2);
}

.primary:hover {
  background: #4338ca;
}

.secondary {
  background: #fff;
  color: #374151;
  border-color: #e5e7eb;
}

.secondary:hover {
  border-color: #c7c9d1;
}

.hero-art {
  position: relative;
  height: 240px;
  display: grid;
  place-items: center;
}

.art-card {
  width: 210px;
  height: 150px;
  background: #fff;
  border: 1px solid #e8eaf0;
  border-radius: 16px;
  box-shadow: 0 20px 50px rgba(17, 24, 39, 0.08);
  display: flex;
  align-items: center;
  gap: 18px;
  padding: 24px;
  transform: rotate(-3deg);
}

.art-mark {
  font-size: 38px;
  font-weight: 800;
  color: #fff;
  background: #4f46e5;
  width: 62px;
  height: 62px;
  border-radius: 16px;
  display: grid;
  place-items: center;
  letter-spacing: -0.06em;
}

.art-lines {
  display: grid;
  gap: 9px;
  flex: 1;
}

.art-lines i {
  height: 7px;
  border-radius: 4px;
  background: #eef0f5;
}

.art-lines i:nth-child(2) {
  width: 70%;
}

.art-lines i:nth-child(3) {
  width: 45%;
}

.art-chip {
  position: absolute;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 13px;
  font-weight: 700;
  color: #4f46e5;
  background: #fff;
  border: 1px solid #e8eaf0;
  border-radius: 10px;
  padding: 8px 12px;
  box-shadow: 0 8px 20px rgba(17, 24, 39, 0.07);
}

.chip-a {
  top: 18px;
  right: 14px;
  transform: rotate(6deg);
}

.chip-b {
  bottom: 28px;
  left: 6px;
  transform: rotate(-7deg);
}

.chip-c {
  bottom: 8px;
  right: 40px;
  transform: rotate(4deg);
}

.metrics {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 1px;
  background: #e8eaf0;
  border: 1px solid #e8eaf0;
  border-radius: 12px;
  overflow: hidden;
}

.metrics div {
  background: #fff;
  padding: 16px 20px;
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.metrics strong {
  font-size: 20px;
  letter-spacing: -0.02em;
}

.metrics span {
  font-size: 12px;
  color: #6b7280;
}

.tool-list {
  padding: 40px 0 20px;
  scroll-margin-top: 24px;
}

.section-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 22px;
}

.section-head h2 {
  font-size: 22px;
  margin: 0 0 4px;
  letter-spacing: -0.01em;
}

.section-head p {
  margin: 0;
  color: #6b7280;
  font-size: 13px;
}

.count {
  font-size: 12px;
  color: #9ca3af;
  white-space: nowrap;
}

.group + .group {
  margin-top: 28px;
}

.group h3 {
  font-size: 12px;
  font-weight: 700;
  color: #9ca3af;
  letter-spacing: 0.08em;
  margin: 0 0 12px;
}

.grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(290px, 1fr));
  gap: 12px;
}

.card {
  display: flex;
  align-items: flex-start;
  gap: 14px;
  background: #fff;
  border: 1px solid #e8eaf0;
  border-radius: 12px;
  padding: 18px;
  text-decoration: none;
  color: inherit;
  transition: border-color 0.15s, box-shadow 0.15s, transform 0.15s;
}

.card:hover {
  border-color: #c7d2fe;
  box-shadow: 0 10px 24px rgba(17, 24, 39, 0.06);
  transform: translateY(-2px);
}

.mark {
  flex: none;
  width: 40px;
  height: 40px;
  border-radius: 10px;
  background: #f5f6fa;
  color: #4f46e5;
  display: grid;
  place-items: center;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 15px;
  font-weight: 700;
}

.card-body {
  display: grid;
  gap: 5px;
  min-width: 0;
  flex: 1;
}

.card-title {
  font-size: 14px;
  font-weight: 650;
  display: flex;
  align-items: center;
  gap: 7px;
}

.live {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #10b981;
}

.card-desc {
  font-size: 12px;
  color: #6b7280;
  line-height: 1.6;
}

.status {
  flex: none;
  font-size: 11px;
  color: #9ca3af;
  background: #f5f6fa;
  border-radius: 999px;
  padding: 3px 9px;
}

.status.ready {
  color: #047857;
  background: #ecfdf5;
}

@media (max-width: 860px) {
  .hero {
    grid-template-columns: 1fr;
    padding-top: 28px;
  }
  .hero-art {
    display: none;
  }
  .metrics {
    grid-template-columns: repeat(2, 1fr);
  }
}

@media (max-width: 520px) {
  .section-head {
    align-items: flex-start;
    flex-direction: column;
  }
  .grid {
    grid-template-columns: 1fr;
  }
}
</style>
