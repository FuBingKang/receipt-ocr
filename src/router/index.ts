import { createRouter, createWebHashHistory, type RouteRecordRaw } from 'vue-router';
import { TOOLS } from '../tools';

const BRAND = 'Utiny';

/** hash 路由：纯静态托管（Cloudflare Pages / Vercel / 任意对象存储）无需服务端 rewrite */
const routes: RouteRecordRaw[] = [
  {
    path: '/',
    name: 'home',
    component: () => import('../views/HomeView.vue'),
    meta: { title: '首页' },
  },
  {
    path: '/json',
    name: 'json',
    component: () => import('../views/JsonToolView.vue'),
    meta: { title: 'JSON 工具' },
  },
  {
    path: '/diff',
    name: 'diff',
    component: () => import('../views/DiffView.vue'),
    meta: { title: '代码对比' },
  },
  {
    path: '/translate',
    name: 'translate',
    component: () => import('../views/TranslateView.vue'),
    meta: { title: '文本翻译' },
  },
  {
    path: '/receipt-ocr',
    name: 'receipt-ocr',
    component: () => import('../views/ReceiptOcrView.vue'),
    meta: { title: '小票 OCR 解析' },
  },
  {
    path: '/timestamp',
    name: 'timestamp',
    component: () => import('../views/TimestampView.vue'),
    meta: { title: '时间戳转换' },
  },
  {
    path: '/color',
    name: 'color',
    component: () => import('../views/ColorView.vue'),
    meta: { title: '配色工具' },
  },
  {
    path: '/regex',
    name: 'regex',
    component: () => import('../views/RegexView.vue'),
    meta: { title: '正则测试' },
  },
  ...TOOLS.filter((tool) => tool.status === 'soon').map(
    (tool): RouteRecordRaw => ({
      path: tool.path,
      name: tool.id,
      component: () => import('../views/PlaceholderView.vue'),
      props: { toolId: tool.id },
      meta: { title: tool.name },
    }),
  ),
  { path: '/:pathMatch(.*)*', redirect: '/' },
];

export const router = createRouter({
  history: createWebHashHistory(),
  routes,
  scrollBehavior: () => ({ top: 0 }),
});

router.afterEach((to) => {
  document.title = to.meta.title ? `${to.meta.title} · ${BRAND}` : BRAND;
});
