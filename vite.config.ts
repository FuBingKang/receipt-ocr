import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { viteStaticCopy } from 'vite-plugin-static-copy';

/**
 * 关键点：
 * 1. onnxruntime-web 的 .wasm / .mjs 必须能被静态访问，否则 Worker 里加载失败
 * 2. 开 COOP/COEP 才能用 SharedArrayBuffer 多线程；不开也能跑，只是慢 2-3 倍
 * 3. optimizeDeps 必须排除 onnxruntime-web，否则预构建会破坏 wasm 路径
 */
export default defineConfig({
  plugins: [
    vue(),
    viteStaticCopy({
      targets: [
        { src: 'node_modules/onnxruntime-web/dist/*.wasm', dest: 'ort' },
        { src: 'node_modules/onnxruntime-web/dist/*.mjs', dest: 'ort' },
      ],
    }),
  ],
  optimizeDeps: {
    exclude: ['onnxruntime-web'],
  },
  server: {
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    },
  },
  preview: {
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    },
  },
  worker: {
    format: 'es',
  },
});
