/**
 * 下载 PP-OCRv5 模型到 public/models/ppocrv5/（首次克隆必做）
 *
 * 来源：https://cdn.jsdelivr.net/gh/bent2685/ocr-web@v0.1.1/models
 * 许可：Apache-2.0（继承自 PaddleOCR），可商用。
 * 用法：pnpm setup:models [自定义CDN目录] 或 MODEL_BASE_URL=... pnpm setup:models
 */
import { mkdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_BASE = 'https://cdn.jsdelivr.net/gh/bent2685/ocr-web@v0.1.1/models';
const BASE = (process.argv[2] || process.env.MODEL_BASE_URL || DEFAULT_BASE).replace(/\/+$/, '');
const OUT_DIR = path.resolve(fileURLToPath(new URL('../public/models/ppocrv5/', import.meta.url)));

// size 与 jsDelivr 上的文件严格核对，来源换版本时能第一时间发现
const FILES = [
  { from: 'ppocrv5_det.onnx', to: 'det.onnx', size: 4819576 },
  { from: 'ppocrv5_rec.onnx', to: 'rec.onnx', size: 16557276 },
  { from: 'ppocrv5_dict.txt', to: 'dict.txt', size: 74012 },
];

if (typeof fetch !== 'function') {
  console.error('需要 Node 18 及以上版本（使用内置 fetch）');
  process.exit(1);
}

await mkdir(OUT_DIR, { recursive: true });

for (const f of FILES) {
  const dest = path.join(OUT_DIR, f.to);
  try {
    const existing = await stat(dest);
    if (existing.size === f.size) {
      console.log(`跳过 ${f.to}（已存在，${existing.size} B）`);
      continue;
    }
  } catch {
    // 文件不存在，正常下载
  }

  const url = `${BASE}/${f.from}`;
  process.stdout.write(`下载 ${f.from} -> ${f.to} ... `);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} 返回 HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length !== f.size) {
    throw new Error(
      `${f.to} 大小不符：期望 ${f.size} B，实际 ${buf.length} B。来源可能已更新，请核对 CDN 版本`,
    );
  }
  await writeFile(dest, buf);
  console.log(`${buf.length} B`);
}

console.log(`\n模型已就位：${OUT_DIR}`);
console.log('若改用外部 CDN：把 det.onnx / rec.onnx / dict.txt 上传到带 CORS 头的静态地址，');
console.log('构建时设置 VITE_MODEL_BASE_URL=<该目录>，产物将不再包含 public/models。');
