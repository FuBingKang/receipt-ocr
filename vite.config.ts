import { defineConfig, loadEnv } from 'vite';
import vue from '@vitejs/plugin-vue';
import { viteStaticCopy } from 'vite-plugin-static-copy';

/**
 * 关键点：
 * 1. onnxruntime-web 1.31 运行时只加载 ort-wasm-simd-threaded.jsep.mjs/.wasm 这一对，
 *    旧配置把 dist 下 26 个文件全复制了（105MB），其余都是其他后端/变体，运行时用不到。
 * 2. 让 Vite 走包内的 non-bundle 入口（条件导出 onnxruntime-web-use-extern-wasm），
 *    否则 bundle 版里的 new URL('…wasm', import.meta.url) 会让 Vite 再静态产出一份 29MB wasm。
 * 3. 开 COOP/COEP 才能用 SharedArrayBuffer 多线程；不开也能跑，只是慢 2-3 倍。
 * 4. optimizeDeps 必须排除 onnxruntime-web，否则预构建会破坏 wasm 路径。
 * 5. VITE_MODEL_BASE_URL 指向外部 CDN 时不再复制 public/models，产物再省 21MB。
 */
export default defineConfig(({ mode }) => {
  // loadEnv 同时读取 .env 文件和进程里以 VITE_ 开头的变量（CI 注入也能生效）
  const env = loadEnv(mode, '.', 'VITE_');
  const modelBaseUrl = env.VITE_MODEL_BASE_URL || '';
  const externalModels = modelBaseUrl.length > 0;

  return {
    // public/ 里只有模型文件；外部托管时整个 public 都不需要
    publicDir: externalModels ? false : 'public',
    define: {
      __MODEL_BASE_URL__: JSON.stringify(modelBaseUrl || '/models/ppocrv5'),
    },
    plugins: [
      vue(),
      viteStaticCopy({
        targets: [
          { src: 'node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.mjs', dest: 'ort' },
          { src: 'node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.wasm', dest: 'ort' },
        ],
      }),
    ],
    resolve: {
      conditions: ['module', 'browser', 'development|production', 'onnxruntime-web-use-extern-wasm'],
    },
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
  };
});
