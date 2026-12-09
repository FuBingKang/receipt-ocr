/// <reference types="vite/client" />

/** 由 vite.config.ts 的 define 注入：模型根目录，缺省 /models/ppocrv5 */
declare const __MODEL_BASE_URL__: string;

declare module '*.vue' {
  import type { DefineComponent } from 'vue';
  const component: DefineComponent<{}, {}, any>;
  export default component;
}
