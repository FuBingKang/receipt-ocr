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
      <span class="top-meta">浏览器本地运行 · 无需注册</span>
    </header>

    <div class="body">
      <aside class="sidebar">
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
            <span v-if="tool.status === 'soon'" class="nav-soon">soon</span>
          </RouterLink>
        </nav>

        <div class="side-foot">
          <strong>Utiny·优匣</strong>
          <span>把常用操作，收进一个小盒子。</span>
        </div>
      </aside>

      <main class="content">
        <RouterView />
      </main>
    </div>
  </div>
</template>

<style>
:root {
  --ink: #111827;
  --muted: #6b7280;
  --line: #e8eaf0;
  --accent: #4f46e5;
  --page: #f7f8fa;
}

* {
  box-sizing: border-box;
}

body {
  margin: 0;
  background: var(--page);
  color: var(--ink);
  font-family: system-ui, -apple-system, 'PingFang SC', sans-serif;
  -webkit-font-smoothing: antialiased;
}
</style>

<style scoped>
.shell {
  min-height: 100vh;
}

.topbar {
  position: sticky;
  top: 0;
  z-index: 10;
  height: 64px;
  display: flex;
  align-items: center;
  gap: 18px;
  padding: 0 28px;
  background: #fff;
  border-bottom: 1px solid var(--line);
}

.brand {
  display: flex;
  align-items: center;
  gap: 10px;
  text-decoration: none;
  color: inherit;
}

.brand-mark {
  width: 32px;
  height: 32px;
  border-radius: 9px;
  background: var(--accent);
  color: #fff;
  display: grid;
  place-items: center;
  font-size: 18px;
  font-weight: 800;
  letter-spacing: -0.06em;
}

.brand-name {
  display: flex;
  align-items: baseline;
  gap: 7px;
}

.brand-name strong {
  font-size: 17px;
  letter-spacing: -0.02em;
}

.brand-name small {
  font-size: 11px;
  color: #9ca3af;
}

.slogan {
  font-size: 12px;
  color: var(--muted);
  padding-left: 18px;
  border-left: 1px solid var(--line);
}

.top-meta {
  margin-left: auto;
  font-size: 11px;
  color: #9ca3af;
}

.body {
  display: flex;
  align-items: flex-start;
}

.sidebar {
  position: sticky;
  top: 64px;
  flex: none;
  width: 224px;
  height: calc(100vh - 64px);
  overflow-y: auto;
  background: #fff;
  border-right: 1px solid var(--line);
  padding: 22px 14px;
  display: flex;
  flex-direction: column;
}

.nav-home,
.nav-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 11px;
  border-radius: 8px;
  text-decoration: none;
  color: #4b5563;
  font-size: 13px;
}

.nav-home {
  font-weight: 600;
  color: var(--ink);
  margin-bottom: 18px;
}

.home-icon {
  width: 16px;
  height: 16px;
  border: 2px solid currentColor;
  border-radius: 5px;
  flex: none;
}

.nav-home:hover,
.nav-item:hover {
  background: #f5f6fa;
}

.nav-home.router-link-active,
.nav-item.router-link-active {
  background: #eef2ff;
  color: var(--accent);
  font-weight: 600;
}

.nav-group + .nav-group {
  margin-top: 18px;
}

.nav-label {
  margin: 0 0 6px;
  padding: 0 11px;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.08em;
  color: #9ca3af;
}

.nav-mark {
  width: 22px;
  height: 22px;
  flex: none;
  border-radius: 6px;
  background: #f5f6fa;
  color: #6b7280;
  display: grid;
  place-items: center;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  font-weight: 700;
}

.router-link-active .nav-mark {
  background: #fff;
  color: var(--accent);
}

.nav-name {
  flex: 1;
  white-space: nowrap;
}

.nav-soon {
  font-size: 10px;
  color: #b6bac4;
}

.side-foot {
  margin-top: auto;
  padding: 16px 11px 4px;
  border-top: 1px solid var(--line);
  display: grid;
  gap: 5px;
}

.side-foot strong {
  font-size: 12px;
}

.side-foot span {
  font-size: 11px;
  color: #9ca3af;
  line-height: 1.6;
}

.content {
  flex: 1;
  min-width: 0;
  padding: 28px 32px 56px;
}

@media (max-width: 860px) {
  .topbar {
    padding: 0 18px;
  }
  .slogan,
  .top-meta {
    display: none;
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
    scrollbar-width: none;
    padding: 10px 14px;
    border-right: none;
    border-bottom: 1px solid var(--line);
  }
  .sidebar::-webkit-scrollbar {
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
  .nav-label,
  .nav-soon,
  .side-foot {
    display: none;
  }
  .nav-item {
    flex: none;
  }
  .nav-name {
    white-space: nowrap;
  }
  .content {
    padding: 22px 18px 44px;
  }
}
</style>
