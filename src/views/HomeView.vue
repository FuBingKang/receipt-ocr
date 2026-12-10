<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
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

/* 首页玻璃面板：实时本地时钟 + 秒针 */
const now = ref(new Date());
let timer: number | undefined;
onMounted(() => {
  timer = window.setInterval(() => { now.value = new Date(); }, 1000);
});
onUnmounted(() => {
  if (timer !== undefined) window.clearInterval(timer);
});
const clock = computed(() =>
  now.value.toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' }),
);
const handAngle = computed(() => now.value.getSeconds() * 6);
</script>

<template>
  <div class="home">
    <section class="hero">
      <div class="hero-copy">
        <div class="hero-tag"><span class="tick"></span>UTINY / UTILITY BOX</div>
        <h1>把常用操作，<br />收进一个盒子<span class="punct">.</span></h1>
        <p class="tagline">Tiny but useful web utilities.</p>
        <p class="intro">打开即用，无需注册。数据留在你的浏览器里，不被上传。</p>
        <div class="hero-actions">
          <RouterLink class="btn-primary" to="/receipt-ocr">试试小票 OCR</RouterLink>
          <button class="btn-glass" type="button" @click="scrollToTools">浏览全部工具</button>
        </div>
      </div>

      <div class="hero-panel" aria-hidden="true">
        <div class="panel-head">
          <span>SYS / MONITOR</span>
          <span class="live-dot"></span>
        </div>
        <div class="dial">
          <div class="dial-hand" :style="{ transform: `translate(-50%, -100%) rotate(${handAngle}deg)` }"></div>
          <div class="dial-core">
            <span class="dial-time">{{ clock }}</span>
            <span class="dial-label">LOCAL TIME</span>
          </div>
        </div>
        <div class="panel-readouts">
          <div><span>MODULES</span><b>{{ TOOLS.length }}</b></div>
          <div><span>ONLINE</span><b>{{ readyCount }}</b></div>
          <div><span>UPLINK</span><b class="off">OFF</b></div>
        </div>
      </div>
    </section>

    <section class="readouts" aria-label="站点概览">
      <div class="readout">
        <span class="readout-label">MODULES</span>
        <strong>{{ TOOLS.length }}</strong>
        <span class="readout-unit">个工具</span>
      </div>
      <div class="readout">
        <span class="readout-label">ONLINE</span>
        <strong>{{ readyCount }}</strong>
        <span class="readout-unit">个已上线</span>
      </div>
      <div class="readout">
        <span class="readout-label">UPLOADS</span>
        <strong>0</strong>
        <span class="readout-unit">次上传</span>
      </div>
      <div class="readout">
        <span class="readout-label">RUNS</span>
        <strong>∞</strong>
        <span class="readout-unit">次使用</span>
      </div>
    </section>

    <section id="tool-list" class="index">
      <header class="index-head">
        <div>
          <h2>工具索引</h2>
          <p>按场景分组，点开就能用。</p>
        </div>
        <span class="count">{{ TOOLS.length }} MODULES / {{ readyCount }} ONLINE</span>
      </header>

      <div v-for="group in TOOL_GROUPS" :key="group" class="group">
        <div class="group-head"><span>{{ group }}</span><i></i></div>
        <div class="rows">
          <RouterLink
            v-for="tool in grouped[group]"
            :key="tool.id"
            class="row"
            :to="tool.path"
          >
            <span class="row-mark">{{ tool.mark }}</span>
            <span class="row-main">
              <span class="row-title">{{ tool.name }}</span>
              <span class="row-desc">{{ tool.description }}</span>
            </span>
            <span class="row-state" :class="tool.status">
              <i class="dot"></i>{{ isReady(tool) ? 'ONLINE' : 'PLANNED' }}
            </span>
            <span class="row-enter"></span>
          </RouterLink>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.home {
  max-width: 1180px;
  margin: 0 auto;
}

/* ── Hero ──────────────────────────────────────────── */
.hero {
  display: grid;
  grid-template-columns: 1.15fr 0.85fr;
  align-items: center;
  gap: 56px;
  padding: 44px 0 8px;
}

.hero-tag {
  display: inline-flex;
  align-items: center;
  gap: 11px;
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 0.16em;
  color: var(--signal);
}

.hero-tag .tick {
  width: 20px;
  height: 1px;
  background: var(--signal);
}

h1 {
  font-family: var(--font-display);
  font-size: clamp(38px, 5vw, 66px);
  font-weight: 700;
  line-height: 1.12;
  letter-spacing: -0.045em;
  margin: 20px 0 18px;
  color: var(--text);
}

.punct {
  color: var(--signal);
}

.tagline {
  margin: 0;
  font-family: var(--font-mono);
  font-size: 14px;
  color: var(--text-dim);
}

.intro {
  margin: 12px 0 30px;
  color: var(--text-muted);
  font-size: 13px;
  line-height: 1.8;
  max-width: 46ch;
}

.hero-actions {
  display: flex;
  gap: 14px;
  flex-wrap: wrap;
}

.btn-primary,
.btn-glass {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 12px 22px;
  border-radius: 10px;
  font-size: 13px;
  font-weight: 600;
  text-decoration: none;
  cursor: pointer;
  transition: transform 0.16s, box-shadow 0.16s;
}

.btn-primary {
  color: var(--on-signal);
  background: var(--signal);
  border: 1px solid rgba(255, 255, 255, 0.18);
  box-shadow: 4px 4px 10px rgba(163, 177, 198, 0.45), -4px -4px 10px rgba(255, 255, 255, 0.9), inset 0 1px 0 rgba(255, 255, 255, 0.24);
}

.btn-primary:hover {
  transform: translateY(-1px);
}

.btn-primary:active {
  transform: translateY(0);
  box-shadow: var(--pressed);
}

.btn-glass {
  color: var(--text);
  background: rgba(255, 255, 255, 0.58);
  border: 1px solid var(--glass-border);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  box-shadow: var(--raised-sm), inset 0 1px 0 var(--glass-highlight);
}

.btn-glass:hover {
  transform: translateY(-1px);
  background: rgba(255, 255, 255, 0.72);
}

.btn-glass:active {
  transform: translateY(0);
  box-shadow: var(--pressed);
}

/* ── 玻璃展示面板 ──────────────────────────────────── */
.hero-panel {
  position: relative;
  border-radius: 18px;
  padding: 18px 20px 20px;
  background: var(--glass);
  backdrop-filter: blur(24px) saturate(1.3);
  -webkit-backdrop-filter: blur(24px) saturate(1.3);
  border: 1px solid var(--glass-border);
  box-shadow: var(--raised), inset 0 1px 0 var(--glass-highlight);
}

.panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-bottom: 12px;
  border-bottom: 1px solid rgba(140, 160, 185, 0.2);
  font-family: var(--font-mono);
  font-size: 9px;
  letter-spacing: 0.14em;
  color: var(--text-muted);
}

.live-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--signal);
  box-shadow: 0 0 0 3px rgba(44, 122, 123, 0.14);
}

.dial {
  position: relative;
  width: 190px;
  height: 190px;
  margin: 22px auto 18px;
  display: grid;
  place-items: center;
}

.dial::before {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: 50%;
  background: repeating-conic-gradient(rgba(140, 160, 185, 0.42) 0deg 0.7deg, transparent 0.7deg 9deg);
  -webkit-mask: radial-gradient(transparent 0 77px, #000 78px 85px, transparent 86px);
  mask: radial-gradient(transparent 0 77px, #000 78px 85px, transparent 86px);
}

.dial::after {
  content: '';
  position: absolute;
  inset: 30px;
  border-radius: 50%;
  border: 1px solid rgba(140, 160, 185, 0.28);
  box-shadow: var(--pressed);
}

.dial-hand {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 2px;
  height: 62px;
  border-radius: 2px;
  background: linear-gradient(to bottom, var(--signal), transparent);
  transform-origin: bottom center;
  z-index: 1;
  transition: transform 0.35s cubic-bezier(0.2, 0.8, 0.2, 1);
}

.dial-core {
  position: relative;
  z-index: 2;
  display: grid;
  gap: 5px;
  text-align: center;
}

.dial-time {
  font-family: var(--font-mono);
  font-size: 30px;
  font-weight: 500;
  letter-spacing: -0.05em;
  color: var(--text);
  font-variant-numeric: tabular-nums;
}

.dial-label {
  font-family: var(--font-mono);
  font-size: 9px;
  letter-spacing: 0.14em;
  color: var(--text-muted);
}

.panel-readouts {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  border-top: 1px solid rgba(140, 160, 185, 0.2);
  padding-top: 14px;
}

.panel-readouts div {
  display: grid;
  gap: 5px;
  text-align: center;
  border-right: 1px solid rgba(140, 160, 185, 0.2);
}

.panel-readouts div:last-child {
  border-right: none;
}

.panel-readouts span {
  font-family: var(--font-mono);
  font-size: 9px;
  letter-spacing: 0.1em;
  color: var(--text-muted);
}

.panel-readouts b {
  font-family: var(--font-mono);
  font-size: 16px;
  font-weight: 600;
  color: var(--text);
}

.panel-readouts b.off {
  color: var(--success);
  font-size: 13px;
}

/* ── 玻璃读数条 ────────────────────────────────────── */
.readouts {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  margin: 48px 0 56px;
  border-radius: 16px;
  background: var(--glass);
  backdrop-filter: blur(20px) saturate(1.2);
  -webkit-backdrop-filter: blur(20px) saturate(1.2);
  border: 1px solid var(--glass-border);
  box-shadow: var(--raised), inset 0 1px 0 var(--glass-highlight);
  overflow: hidden;
}

.readout {
  display: grid;
  gap: 6px;
  padding: 18px 22px;
  border-right: 1px solid rgba(140, 160, 185, 0.2);
}

.readout:last-child {
  border-right: none;
}

.readout-label {
  font-family: var(--font-mono);
  font-size: 9px;
  letter-spacing: 0.14em;
  color: var(--text-muted);
}

.readout strong {
  font-family: var(--font-mono);
  font-size: 28px;
  font-weight: 600;
  line-height: 1;
  letter-spacing: -0.04em;
  color: var(--text);
}

.readout-unit {
  font-size: 11px;
  color: var(--text-muted);
}

/* ── 工具索引 ──────────────────────────────────────── */
.index {
  scroll-margin-top: 28px;
  padding-bottom: 24px;
}

.index-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 24px;
}

.index-head h2 {
  font-family: var(--font-display);
  font-size: 26px;
  font-weight: 700;
  letter-spacing: -0.03em;
  margin: 0 0 6px;
  color: var(--text);
}

.index-head p {
  margin: 0;
  color: var(--text-muted);
  font-size: 13px;
}

.count {
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 0.1em;
  color: var(--text-faint);
  white-space: nowrap;
}

.group + .group {
  margin-top: 28px;
}

.group-head {
  display: flex;
  align-items: center;
  gap: 14px;
  margin-bottom: 12px;
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 0.14em;
  color: var(--text-muted);
}

.group-head i {
  flex: 1;
  height: 1px;
  background: rgba(140, 160, 185, 0.22);
}

.rows {
  display: grid;
  gap: 10px;
}

.row {
  display: flex;
  align-items: center;
  gap: 18px;
  padding: 15px 18px;
  border-radius: 13px;
  text-decoration: none;
  color: inherit;
  background: var(--glass-soft);
  border: 1px solid rgba(255, 255, 255, 0.55);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  transition: background 0.18s, box-shadow 0.18s, transform 0.18s;
}

.row:hover {
  background: var(--glass-strong);
  box-shadow: var(--raised-sm);
  transform: translateY(-2px);
}

.row-mark {
  flex: none;
  width: 36px;
  height: 36px;
  border-radius: 10px;
  color: var(--signal);
  display: grid;
  place-items: center;
  font-family: var(--font-mono);
  font-size: 12px;
  font-weight: 600;
  background: rgba(255, 255, 255, 0.6);
  box-shadow: var(--raised-sm);
}

.row-main {
  display: grid;
  gap: 5px;
  min-width: 0;
  flex: 1;
}

.row-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--text);
}

.row-desc {
  font-size: 12px;
  color: var(--text-muted);
  line-height: 1.6;
}

.row-state {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-family: var(--font-mono);
  font-size: 9px;
  letter-spacing: 0.1em;
  color: var(--text-faint);
}

.row-state .dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--text-faint);
}

.row-state.ready {
  color: var(--success);
}

.row-state.ready .dot {
  background: var(--success);
  box-shadow: 0 0 0 3px rgba(47, 133, 90, 0.14);
}

.row-enter {
  flex: none;
  width: 6px;
  height: 6px;
  border-right: 1.5px solid rgba(140, 160, 185, 0.5);
  border-top: 1.5px solid rgba(140, 160, 185, 0.5);
  transform: rotate(45deg);
  transition: border-color 0.18s;
}

.row:hover .row-enter {
  border-color: var(--signal);
}

/* ── 响应式 ────────────────────────────────────────── */
@media (max-width: 960px) {
  .hero {
    grid-template-columns: 1fr;
    gap: 36px;
    padding-top: 32px;
  }

  .hero-panel {
    max-width: 420px;
  }
}

@media (max-width: 620px) {
  .readouts {
    grid-template-columns: repeat(2, 1fr);
  }

  .readout:nth-child(2) {
    border-right: none;
  }

  .readout:nth-child(-n + 2) {
    border-bottom: 1px solid rgba(140, 160, 185, 0.2);
  }

  .index-head {
    flex-direction: column;
    align-items: flex-start;
  }

  .row {
    gap: 12px;
    padding: 13px 12px;
  }

  .row-state,
  .row-enter {
    display: none;
  }
}
</style>
