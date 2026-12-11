<script setup lang="ts">
import { RouterLink, RouterView } from 'vue-router';
import { TOOLS, TOOL_GROUPS } from './tools';

const toolsOf = (group: string) => TOOLS.filter((tool) => tool.group === group);
</script>

<template>
  <div class="shell">
    <header class="topbar">
      <RouterLink class="brand" to="/">
        <span class="brand-mark">U</span>
        <span class="brand-name">
          <strong>Utiny</strong>
          <small>优匣</small>
        </span>
      </RouterLink>
      <span class="slogan">Tiny but useful web utilities</span>
      <span class="top-meta">LOCAL FIRST · NO ACCOUNT</span>
    </header>

    <div class="body">
      <aside class="sidebar">
        <div class="side-head">INDEX</div>

        <RouterLink class="nav-home" to="/">
          <span class="home-icon"></span>
          工具箱首页
        </RouterLink>

        <nav v-for="group in TOOL_GROUPS" :key="group" class="nav-group">
          <p class="nav-label">{{ group }}</p>
          <RouterLink
            v-for="tool in toolsOf(group)"
            :key="tool.id"
            class="nav-item"
            :to="tool.path"
          >
            <span class="nav-mark">{{ tool.mark }}</span>
            <span class="nav-name">{{ tool.name }}</span>
            <span v-if="tool.status === 'soon'" class="nav-soon">SOON</span>
          </RouterLink>
        </nav>

        <div class="side-foot">
          <div class="row"><span>ENGINE</span><b>READY</b></div>
          <div class="row"><span>DATA</span><b>ON DEVICE</b></div>
          <div class="row"><span>BUILD</span><b>v0.1.0</b></div>
        </div>
      </aside>

      <main class="content">
        <RouterView />
      </main>
    </div>
  </div>
</template>

<style>
/* 阿里巴巴普惠体 2.0：本地托管，字重 200=Thin / 300=Light */
@font-face {
  font-family: 'Alibaba PuHuiTi 2.0';
  src: url('/fonts/AlibabaPuHuiTi-2-35-Thin.woff2') format('woff2');
  font-weight: 200;
  font-style: normal;
  font-display: swap;
}
@font-face {
  font-family: 'Alibaba PuHuiTi 2.0';
  src: url('/fonts/AlibabaPuHuiTi-2-45-Light.woff2') format('woff2');
  font-weight: 300;
  font-style: normal;
  font-display: swap;
}

:root {
  /* 底色：冷灰蓝，光斑在 body 上 */
  --bg: #e6ecf3;

  /* 玻璃表面 */
  --glass: rgba(255, 255, 255, 0.62);
  --glass-strong: rgba(255, 255, 255, 0.8);
  --glass-soft: rgba(255, 255, 255, 0.44);
  --glass-border: rgba(255, 255, 255, 0.78);
  --glass-highlight: rgba(255, 255, 255, 0.92);

  /* 兼容工具视图的旧 token 名 */
  --surface: var(--glass);
  --surface-2: var(--glass-soft);
  --surface-3: var(--glass-strong);
  --border: var(--glass-border);
  --border-strong: rgba(140, 160, 185, 0.32);
  /* 旧强调色别名 → 新信号色：漏了会让 primary 按钮背景失效、白字压浅底 */
  --accent: var(--signal);
  --line: var(--border-strong);
  --ink: var(--text);
  --muted: var(--text-muted);
  --page: var(--bg);

  /* 新拟态：克制的双向阴影 */
  --shadow-dark: rgba(163, 177, 198, 0.38);
  --shadow-light: rgba(255, 255, 255, 0.92);
  --raised: 5px 5px 12px var(--shadow-dark), -5px -5px 12px var(--shadow-light);
  --raised-sm: 3px 3px 7px var(--shadow-dark), -3px -3px 7px var(--shadow-light);
  --pressed: inset 3px 3px 7px var(--shadow-dark), inset -3px -3px 7px var(--shadow-light);

  /* 文字：高对比优先 */
  --text: #1b2637;
  --text-dim: #4a5b70;
  --text-muted: #6b7c92;
  --text-faint: #94a3b8;
  --on-signal: #ffffff;

  /* 信号色：深青玉 */
  --signal: #2c7a7b;
  --signal-soft: #3a9a9b;
  --signal-tint: rgba(44, 122, 123, 0.1);
  --signal-border: rgba(44, 122, 123, 0.28);

  /* 语义色 */
  --success: #2f855a;
  --success-tint: rgba(47, 133, 90, 0.1);
  --danger: #c53030;
  --danger-tint: rgba(197, 48, 48, 0.1);
  --warn: #b7791f;
  --warn-tint: rgba(183, 121, 31, 0.12);

  /* 字体：普惠体承载中文与正文，英文数字仍交给 Inter / Space Grotesk 保持辨识度 */
  --font-display: 'Space Grotesk', 'Alibaba PuHuiTi 2.0', 'Inter', 'PingFang SC', sans-serif;
  --font-body: 'Alibaba PuHuiTi 2.0', 'Inter', 'PingFang SC', 'Microsoft YaHei', system-ui, sans-serif;
  --font-mono: 'IBM Plex Mono', 'JetBrains Mono', 'SFMono-Regular', Consolas, monospace;

  --topbar-h: 64px;
}

* {
  box-sizing: border-box;
}

html,
body {
  margin: 0;
  padding: 0;
}

body {
  min-height: 100vh;
  background-color: var(--bg);
  /* 两枚极淡光斑：玻璃下方的纵深，不是紫粉渐变 */
  background-image:
    radial-gradient(ellipse 620px 420px at 10% 6%, rgba(125, 211, 252, 0.2), transparent 68%),
    radial-gradient(ellipse 520px 400px at 92% 94%, rgba(167, 139, 250, 0.12), transparent 68%);
  background-attachment: fixed;
  color: var(--text);
  font-family: var(--font-body);
  font-size: 14px;
  line-height: 1.5;
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
}

/* 控件新拟态：轻量微凸起；各视图 scoped 样式优先 */
button,
input[type='text'],
input[type='number'],
input[type='search'],
input[type='email'],
select,
textarea {
  border-radius: 9px;
  box-shadow: var(--raised-sm);
}

button:active {
  box-shadow: var(--pressed);
}

::selection {
  background: var(--signal);
  color: var(--on-signal);
}

:focus-visible {
  outline: 2px solid var(--signal);
  outline-offset: 2px;
}

::-webkit-scrollbar {
  width: 10px;
  height: 10px;
}

::-webkit-scrollbar-track {
  background: transparent;
}

::-webkit-scrollbar-thumb {
  background: rgba(140, 160, 185, 0.32);
  border: 2px solid transparent;
  border-radius: 6px;
  background-clip: padding-box;
}

::-webkit-scrollbar-thumb:hover {
  background: rgba(140, 160, 185, 0.55);
  background-clip: padding-box;
}

@media (prefers-reduced-motion: reduce) {
  *,
  *::before,
  *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
    scroll-behavior: auto !important;
  }
}
</style>

<style scoped>
.shell {
  min-height: 100vh;
}

/* ── 磨砂玻璃顶栏 ──────────────────────────────────── */
.topbar {
  position: sticky;
  top: 0;
  z-index: 20;
  height: var(--topbar-h);
  display: flex;
  align-items: center;
  gap: 24px;
  padding: 0 28px;
  background: rgba(255, 255, 255, 0.58);
  backdrop-filter: blur(22px) saturate(1.4);
  -webkit-backdrop-filter: blur(22px) saturate(1.4);
  border-bottom: 1px solid rgba(255, 255, 255, 0.72);
  box-shadow: 0 2px 18px rgba(163, 177, 198, 0.16);
}

.brand {
  display: flex;
  align-items: center;
  gap: 12px;
  text-decoration: none;
  color: var(--text);
}

.brand-mark {
  width: 32px;
  height: 32px;
  border: none;
  border-radius: 9px;
  background: var(--signal);
  color: var(--on-signal);
  display: grid;
  place-items: center;
  font-family: var(--font-mono);
  font-size: 16px;
  font-weight: 700;
  box-shadow: var(--raised-sm), inset 0 1px 0 rgba(255, 255, 255, 0.28);
}

.brand-name {
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.brand-name strong {
  font-family: var(--font-display);
  font-size: 17px;
  font-weight: 700;
  letter-spacing: -0.03em;
}

.brand-name small {
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--text-muted);
}

.slogan {
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--text-muted);
  padding-left: 24px;
  border-left: 1px solid rgba(140, 160, 185, 0.25);
}

.top-meta {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 9px;
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 0.1em;
  color: var(--text-faint);
}

.top-meta::before {
  content: '';
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--success);
  box-shadow: 0 0 0 3px rgba(47, 133, 90, 0.14);
}

/* ── 主体 ─────────────────────────────────────────── */
.body {
  display: flex;
  align-items: flex-start;
}

.sidebar {
  position: sticky;
  top: var(--topbar-h);
  flex: none;
  width: 236px;
  height: calc(100vh - var(--topbar-h));
  overflow-y: auto;
  background: var(--glass-soft);
  backdrop-filter: blur(18px);
  -webkit-backdrop-filter: blur(18px);
  border-right: 1px solid rgba(255, 255, 255, 0.6);
  box-shadow: 3px 0 18px rgba(163, 177, 198, 0.1);
  padding: 22px 14px;
  display: flex;
  flex-direction: column;
}

.side-head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 0 11px;
  margin-bottom: 16px;
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 0.14em;
  color: var(--text-faint);
}

.side-head::after {
  content: '';
  flex: 1;
  height: 1px;
  background: rgba(140, 160, 185, 0.22);
}

.nav-home,
.nav-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 11px;
  border-radius: 10px;
  text-decoration: none;
  color: var(--text-dim);
  font-size: 13px;
  transition: background 0.18s, box-shadow 0.18s, color 0.18s;
}

.nav-home {
  color: var(--text);
  font-weight: 600;
  margin-bottom: 18px;
}

.home-icon {
  width: 15px;
  height: 15px;
  border: 1.5px solid currentColor;
  border-radius: 4px;
  flex: none;
  position: relative;
}

.home-icon::after {
  content: '';
  position: absolute;
  left: 3px;
  right: 3px;
  top: 5px;
  height: 1.5px;
  background: currentColor;
}

.nav-home:hover,
.nav-item:hover {
  background: rgba(255, 255, 255, 0.5);
  box-shadow: var(--raised-sm);
  color: var(--text);
}

.nav-home.router-link-active,
.nav-item.router-link-active {
  background: rgba(255, 255, 255, 0.66);
  box-shadow: var(--pressed);
  color: var(--signal);
  font-weight: 600;
}

.nav-group + .nav-group {
  margin-top: 20px;
}

.nav-label {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 0 0 8px;
  padding: 0 11px;
  font-family: var(--font-mono);
  font-size: 10px;
  font-weight: 500;
  letter-spacing: 0.1em;
  color: var(--text-faint);
}

.nav-label::after {
  content: '';
  flex: 1;
  height: 1px;
  background: rgba(140, 160, 185, 0.22);
}

.nav-mark {
  width: 23px;
  height: 23px;
  flex: none;
  border-radius: 7px;
  color: var(--text-muted);
  display: grid;
  place-items: center;
  font-family: var(--font-mono);
  font-size: 10px;
  font-weight: 600;
  background: rgba(255, 255, 255, 0.55);
  box-shadow: var(--raised-sm);
}

.router-link-active .nav-mark {
  color: var(--signal);
  box-shadow: var(--pressed);
  background: rgba(255, 255, 255, 0.4);
}

.nav-name {
  flex: 1;
  white-space: nowrap;
}

.nav-soon {
  font-family: var(--font-mono);
  font-size: 9px;
  letter-spacing: 0.06em;
  color: var(--text-faint);
}

.side-foot {
  margin-top: auto;
  padding: 16px 13px 12px;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.4);
  box-shadow: var(--pressed);
  display: grid;
  gap: 7px;
  font-family: var(--font-mono);
  font-size: 10px;
  color: var(--text-faint);
}

.side-foot .row {
  display: flex;
  justify-content: space-between;
  gap: 8px;
}

.side-foot b {
  color: var(--success);
  font-weight: 600;
}

/* ── 内容区：透明，让光斑透出 ──────────────────────── */
.content {
  flex: 1;
  min-width: 0;
  min-height: calc(100vh - var(--topbar-h));
  padding: 36px 40px 64px;
  background: transparent;
}

/* ── 窄屏 ─────────────────────────────────────────── */
@media (max-width: 860px) {
  .topbar {
    padding: 0 16px;
  }

  .slogan {
    display: none;
  }

  .top-meta {
    font-size: 9px;
  }

  .body {
    flex-direction: column;
  }

  .sidebar {
    position: static;
    width: 100%;
    height: auto;
    flex-direction: row;
    align-items: center;
    gap: 4px;
    overflow-x: auto;
    padding: 10px 14px;
    border-right: none;
    border-bottom: 1px solid rgba(255, 255, 255, 0.6);
    box-shadow: 0 3px 18px rgba(163, 177, 198, 0.1);
    scrollbar-width: none;
  }

  .sidebar::-webkit-scrollbar {
    display: none;
  }

  .side-head,
  .nav-label,
  .nav-soon,
  .side-foot {
    display: none;
  }

  .nav-home {
    margin: 0;
    flex: none;
  }

  .nav-group {
    display: flex;
    align-items: center;
    gap: 4px;
    margin: 0 !important;
  }

  .nav-group + .nav-group {
    margin: 0 !important;
  }

  .nav-item {
    flex: none;
  }

  .content {
    padding: 24px 16px 48px;
  }
}
</style>
