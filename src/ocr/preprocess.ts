/**
 * 小票图像预处理
 *
 * 设计原则：尽量少改像素，只做三件事
 *   1. EXIF 方向纠正（交给 createImageBitmap，不要手写旋转）
 *   2. 小字上采样（小票字高常常只有 8-12px，直接识别必错）
 *   3. 长图切块（iOS Safari 内存有限，整张长票容易崩）
 *
 * 刻意不做的事：全局二值化。热敏纸褪色时二值化会把淡字整片抹掉，
 * PP-OCR 本身对灰度图更鲁棒。只有极端低对比场景才调用 toBinary()。
 */

export interface Chunk {
  /** 预处理后的像素块 */
  data: ImageData;
  /** 该块在"缩放后坐标系"里的 y 偏移，用于把识别结果拼回整图 */
  offsetY: number;
}

export interface PrepareOptions {
  /** 图片宽度低于该值时放大。1000 是实测的性价比拐点 */
  minWidth?: number;
  /** 最大放大倍数，再大只会变慢 */
  maxScale?: number;
  /** 单块最大高度 */
  chunkHeight?: number;
  /** 块间重叠，避免一行字被切断 */
  chunkOverlap?: number;
  /** 对比度拉伸的裁剪分位，褪色小票可调到 0.01 */
  clipPercent?: number;
}

const DEFAULTS: Required<PrepareOptions> = {
  minWidth: 1000,
  maxScale: 2,
  chunkHeight: 2200,
  chunkOverlap: 120,
  clipPercent: 0.02,
};

/** 解码图片，同时按 EXIF 摆正 */
export async function decodeImage(file: Blob): Promise<ImageBitmap> {
  return await createImageBitmap(file, { imageOrientation: 'from-image' });
}

function makeCanvas(w: number, h: number): [OffscreenCanvas, OffscreenCanvasRenderingContext2D] {
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('OffscreenCanvas 2d context 不可用');
  return [canvas, ctx];
}

/**
 * 对比度拉伸：按分位数截断两端再线性映射
 * 比直方图均衡温和，不会把小票背景噪点放大成黑块
 */
export function contrastStretch(src: ImageData, clipPercent: number): ImageData {
  const { data, width, height } = src;
  const hist = new Uint32Array(256);
  const pixels = width * height;
  for (let i = 0; i < data.length; i += 4) {
    // 亮度用整数近似，避免每像素做浮点乘法
    const lum = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
    hist[lum]++;
  }

  const clip = Math.floor(pixels * clipPercent);
  let low = 0;
  let high = 255;
  let acc = 0;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc > clip) { low = v; break; }
  }
  acc = 0;
  for (let v = 255; v >= 0; v--) {
    acc += hist[v];
    if (acc > clip) { high = v; break; }
  }
  if (high - low < 16) return src; // 对比度已经很低，拉伸会炸，直接返回

  const scale = 255 / (high - low);
  const out = new ImageData(width, height);
  const lut = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v++) {
    lut[v] = Math.round((v - low) * scale);
  }
  for (let i = 0; i < data.length; i += 4) {
    out.data[i] = lut[data[i]];
    out.data[i + 1] = lut[data[i + 1]];
    out.data[i + 2] = lut[data[i + 2]];
    out.data[i + 3] = 255;
  }
  return out;
}

/**
 * 局部自适应二值化（Bradley），仅在极端场景手动调用
 * 阈值 = 局部均值 * (1 - t)，对光照不均的小票照片有效
 */
export function toBinary(src: ImageData, t = 0.15): ImageData {
  const { data, width, height } = src;
  const gray = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    gray[p] = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
  }

  // 积分图，比逐窗口求和快一个量级
  const integral = new Float64Array((width + 1) * (height + 1));
  for (let y = 0; y < height; y++) {
    let rowSum = 0;
    for (let x = 0; x < width; x++) {
      rowSum += gray[y * width + x];
      integral[(y + 1) * (width + 1) + (x + 1)] =
        integral[y * (width + 1) + (x + 1)] + rowSum;
    }
  }

  const radius = Math.max(4, Math.floor(width / 32));
  const out = new ImageData(width, height);
  for (let y = 0; y < height; y++) {
    const y1 = Math.max(0, y - radius);
    const y2 = Math.min(height - 1, y + radius);
    for (let x = 0; x < width; x++) {
      const x1 = Math.max(0, x - radius);
      const x2 = Math.min(width - 1, x + radius);
      const count = (x2 - x1 + 1) * (y2 - y1 + 1);
      const sum =
        integral[(y2 + 1) * (width + 1) + (x2 + 1)] -
        integral[y1 * (width + 1) + (x2 + 1)] -
        integral[(y2 + 1) * (width + 1) + x1] +
        integral[y1 * (width + 1) + x1];
      const p = y * width + x;
      const v = gray[p] * count <= sum * (1 - t) ? 0 : 255;
      const i = p * 4;
      out.data[i] = v;
      out.data[i + 1] = v;
      out.data[i + 2] = v;
      out.data[i + 3] = 255;
    }
  }
  return out;
}

/** 把位图缩放后切成若干块并做对比度拉伸 */
export function prepare(bitmap: ImageBitmap, options: PrepareOptions = {}): Chunk[] {
  const o = { ...DEFAULTS, ...options };
  const scale = Math.min(o.maxScale, Math.max(1, o.minWidth / bitmap.width));
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);

  const [, ctx] = makeCanvas(w, h);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, w, h);

  const chunks: Chunk[] = [];
  const step = Math.max(1, o.chunkHeight - o.chunkOverlap);
  for (let y = 0; y < h; y += step) {
    const ch = Math.min(o.chunkHeight, h - y);
    if (ch < 32) break;
    const data = ctx.getImageData(0, y, w, ch);
    chunks.push({ data: contrastStretch(data, o.clipPercent), offsetY: y });
    if (y + ch >= h) break;
  }
  return chunks;
}
