/**
 * 小票图像预处理
 *
 * v1 只做三件事：EXIF 摆正、小字上采样、长图切块。
 * v2 补上 P2 的三项，针对手拍场景的「整行漏检」：
 *   1. 透视矫正：手拿小票时纸面是梯形，检测模型对小字容易漏框。
 *      基于亮纸区域的左右边界拟合四角，做单应变换拉正。
 *   2. 反光抑制：过曝区域做局部对比增强 + 高光压缩，恢复残存的笔画对比。
 *   3. 自适应分块：切点选在文字行之间的空白带，不再硬切在一行字中间。
 *
 * 三条都有护栏：检测不到合理四边形 / 没有明显过曝 / 找不到空白带时，
 * 自动退回原行为，绝不把正常图片改坏。
 *
 * 刻意不做全局二值化：热敏纸褪色时二值化会把淡字整片抹掉。
 */
export interface Chunk {
  /** 预处理后的像素块 */
  data: ImageData;
  /** 该块在「矫正后坐标系」里的 y 偏移，用于把识别结果拼回整图 */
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
  /** 是否启用透视矫正，默认开 */
  enableDeskew?: boolean;
  /** 是否启用反光抑制，默认开 */
  enableGlareReduction?: boolean;
  /**
   * P0-3 召回补强配置透传：仅作为「选项暴露」，prepare() 不消费该字段，
   * 三条护栏（透视矫正 / 反光抑制 / 对比度拉伸）与分块逻辑一行未动。
   * 由 worker 读取后交给 src/ocr/recall.ts 做门控编排。
   */
  recall?: Record<string, unknown>;
}

/** 预处理默认选项（导出供 worker / 召回层读取，护栏逻辑不变） */
export const DEFAULT_PREPARE_OPTIONS: Required<PrepareOptions> = {
  minWidth: 1000,
  maxScale: 2,
  chunkHeight: 2200,
  chunkOverlap: 120,
  clipPercent: 0.02,
  enableDeskew: true,
  enableGlareReduction: true,
  recall: {},
};
const DEFAULTS = DEFAULT_PREPARE_OPTIONS;

/**
 * 主扫识别参数：上一轮真实小票实拍实验已证明 0.2 / 1.8 / 1280 是当前最优组合，
 * 把整图 maxSideLen 提到 2000、或把 detThreshold 降到 0.1 都会让行数下降 / 小字漏更多，
 * 结论已回退。此处作为唯一真相暴露给 worker 与 kieInput，严禁改动主扫档位。
 */
export const MAIN_SCAN_PARAMS = {
  detThreshold: 0.2,
  unclipRatio: 1.8,
  maxSideLen: 1280,
} as const;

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
  for (let v = 0; v < 256; v++) lut[v] = Math.round((v - low) * scale);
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

/* ------------------------------------------------------------------ *
 * P2-1 透视矫正
 * ------------------------------------------------------------------ */

type Pt = [number, number];

export interface PaperQuad {
  tl: Pt;
  tr: Pt;
  br: Pt;
  bl: Pt;
}

/** 8 元线性方程组的高斯消元（部分主元），解不出来返回 null */
function solveLinear(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) pivot = r;
    }
    if (Math.abs(M[pivot][col]) < 1e-9) return null;
    [M[col], M[pivot]] = [M[pivot], M[col]];
    const p = M[col][col];
    for (let j = col; j <= n; j++) M[col][j] /= p;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = M[r][col];
      if (f === 0) continue;
      for (let j = col; j <= n; j++) M[r][j] -= f * M[col][j];
    }
  }
  return M.map((row) => row[n]);
}

/** DLT 求 3x3 单应（h33 = 1），src 四点 → dst 四点 */
function homography(src: Pt[], dst: Pt[]): number[] | null {
  const A: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i];
    const [u, v] = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }
  const h = solveLinear(A, b);
  return h ? [...h, 1] : null;
}

function toGray(src: ImageData): Uint8Array {
  const { data, width, height } = src;
  const gray = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    gray[p] = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
  }
  return gray;
}

/**
 * 估计小票纸面的四个角。
 * 小票是浅色纸、背景通常偏暗，逐行找「最长亮段」的左右端点，
 * 再对 y 做最小二乘拟合，得到上下两条边的左右端点。
 * 拟合不成立时返回 null，prepare 会跳过矫正。
 */
export function detectPaperQuad(src: ImageData): PaperQuad | null {
  const { width: w, height: h } = src;
  const gray = toGray(src);
  let sum = 0;
  let sum2 = 0;
  for (let p = 0; p < gray.length; p++) {
    sum += gray[p];
    sum2 += gray[p] * gray[p];
  }
  const mean = sum / gray.length;
  const std = Math.sqrt(Math.max(0, sum2 / gray.length - mean * mean));
  const thr = Math.max(120, Math.min(225, mean + std * 0.35));

  const ys: number[] = [];
  const lefts: number[] = [];
  const rights: number[] = [];
  const step = Math.max(1, Math.floor(h / 120));
  for (let y = 0; y < h; y += step) {
    let bestL = -1;
    let bestR = -1;
    let bestLen = 0;
    let curL = -1;
    for (let x = 0; x < w; x++) {
      if (gray[y * w + x] > thr) {
        if (curL < 0) curL = x;
      } else if (curL >= 0) {
        const len = x - curL;
        if (len > bestLen) { bestLen = len; bestL = curL; bestR = x - 1; }
        curL = -1;
      }
    }
    if (curL >= 0 && w - curL > bestLen) { bestLen = w - curL; bestL = curL; bestR = w - 1; }
    if (bestLen >= w * 0.28 && bestLen <= w * 0.98) {
      ys.push(y);
      lefts.push(bestL);
      rights.push(bestR);
    }
  }
  if (ys.length < 12) return null;

  const fit = (vals: number[]): [number, number] => {
    const n = ys.length;
    let sy = 0;
    let sv = 0;
    let syy = 0;
    let syv = 0;
    for (let i = 0; i < n; i++) {
      sy += ys[i];
      sv += vals[i];
      syy += ys[i] * ys[i];
      syv += ys[i] * vals[i];
    }
    const den = n * syy - sy * sy;
    if (Math.abs(den) < 1e-6) return [0, sv / n];
    const a = (n * syv - sy * sv) / den;
    return [a, (sv - a * sy) / n];
  };
  const [aL, bL] = fit(lefts);
  const [aR, bR] = fit(rights);
  const l0 = bL;
  const r0 = bR;
  const l1 = aL * (h - 1) + bL;
  const r1 = aR * (h - 1) + bR;

  // 护栏：不合理就放弃矫正，宁可不矫正也不能把图改坏
  if (r0 - l0 < w * 0.25 || r1 - l1 < w * 0.25) return null;
  if (Math.abs(aL) > 0.8 || Math.abs(aR) > 0.8) return null;
  if (l0 < -w * 0.1 || l1 < -w * 0.1 || r0 > w * 1.1 || r1 > w * 1.1) return null;
  if (((r0 - l0) + (r1 - l1)) / 2 * h < w * h * 0.25) return null;

  return { tl: [l0, 0], tr: [r0, 0], br: [r1, h - 1], bl: [l1, h - 1] };
}

/** 把梯形纸面拉成矩形。返回原图表示矫正未执行 */
export function warpPerspective(src: ImageData, quad: PaperQuad): ImageData {
  // 角点是像素中心坐标（0..w-1），像素数 = 跨度 + 1
  const outW = Math.round(
    (quad.tr[0] - quad.tl[0] + quad.br[0] - quad.bl[0]) / 2,
  ) + 1;
  const outH = Math.round(
    Math.max(quad.bl[1], quad.br[1]) - Math.min(quad.tl[1], quad.tr[1]) + 1,
  );
  if (outW < src.width * 0.3 || outW > src.width * 2 || outH < src.height * 0.3) return src;

  const dstQuad: Pt[] = [[0, 0], [outW - 1, 0], [outW - 1, outH - 1], [0, outH - 1]];
  // 直接求 dst→src，避免再对 3x3 矩阵求逆
  const h = homography(dstQuad, [quad.tl, quad.tr, quad.br, quad.bl]);
  if (!h) return src;

  const sw = src.width;
  const sh = src.height;
  const s = src.data;
  const out = new ImageData(outW, outH);
  const d = out.data;

  for (let v = 0; v < outH; v++) {
    for (let u = 0; u < outW; u++) {
      const den = h[6] * u + h[7] * v + 1;
      const x = (h[0] * u + h[1] * v + h[2]) / den;
      const y = (h[3] * u + h[4] * v + h[5]) / den;
      const oi = (v * outW + u) * 4;
      if (x < 0 || y < 0 || x >= sw - 1 || y >= sh - 1) {
        d[oi] = 255; d[oi + 1] = 255; d[oi + 2] = 255; d[oi + 3] = 255;
        continue;
      }
      const x0 = Math.floor(x);
      const y0 = Math.floor(y);
      const fx = x - x0;
      const fy = y - y0;
      const i00 = (y0 * sw + x0) * 4;
      const i10 = i00 + 4;
      const i01 = i00 + sw * 4;
      const i11 = i01 + 4;
      for (let c = 0; c < 3; c++) {
        const top = s[i00 + c] * (1 - fx) + s[i10 + c] * fx;
        const bot = s[i01 + c] * (1 - fx) + s[i11 + c] * fx;
        d[oi + c] = top * (1 - fy) + bot * fy;
      }
      d[oi + 3] = 255;
    }
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * P2-2 反光抑制
 * ------------------------------------------------------------------ */

/**
 * 过曝护栏：只有明显反光（≥2% 像素接近纯白）才动手。
 * 处理 = 局部对比增强（积分图算窗口均值）+ 高光压缩，
 * 目的是放大反光区里残存的笔画差异，而不是把白纸涂灰。
 */
export function reduceGlare(src: ImageData): ImageData {
  const { data, width: w, height: h } = src;
  const gray = toGray(src);
  let blown = 0;
  for (let p = 0; p < gray.length; p++) if (gray[p] >= 248) blown++;
  if (blown / gray.length < 0.02) return src;

  const integral = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let rowSum = 0;
    for (let x = 0; x < w; x++) {
      rowSum += gray[y * w + x];
      integral[(y + 1) * (w + 1) + (x + 1)] =
        integral[y * (w + 1) + (x + 1)] + rowSum;
    }
  }

  const radius = Math.max(8, Math.floor(w / 24));
  const out = new ImageData(w, h);
  const d = out.data;
  for (let y = 0; y < h; y++) {
    const y1 = Math.max(0, y - radius);
    const y2 = Math.min(h - 1, y + radius);
    for (let x = 0; x < w; x++) {
      const x1 = Math.max(0, x - radius);
      const x2 = Math.min(w - 1, x + radius);
      const count = (x2 - x1 + 1) * (y2 - y1 + 1);
      const sum =
        integral[(y2 + 1) * (w + 1) + (x2 + 1)] -
        integral[y1 * (w + 1) + (x2 + 1)] -
        integral[(y2 + 1) * (w + 1) + x1] +
        integral[y1 * (w + 1) + x1];
      const p = y * w + x;
      const lum = gray[p];
      let v = (lum - sum / count) * 1.35 + (sum / count) * 0.9 + 12;
      if (lum > 232) v = Math.min(v, 232 + (lum - 232) * 0.45);
      v = Math.max(0, Math.min(255, v));
      const scale = v / Math.max(8, lum);
      const i = p * 4;
      d[i] = data[i] * scale;
      d[i + 1] = data[i + 1] * scale;
      d[i + 2] = data[i + 2] * scale;
      d[i + 3] = 255;
    }
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * P2-3 自适应分块
 * ------------------------------------------------------------------ */

/** 在 [y0,y1) 里找暗像素最少的一行，作为不切断文字的切点 */
function findBlankRow(gray: Uint8Array, w: number, h: number, y0: number, y1: number, thr: number): number {
  let bestY = y0;
  let bestCount = Infinity;
  const from = Math.max(0, Math.floor(y0));
  const to = Math.min(h, Math.floor(y1));
  for (let y = from; y < to; y++) {
    let dark = 0;
    for (let x = 0; x < w; x += 2) if (gray[y * w + x] < thr) dark++;
    if (dark < bestCount) { bestCount = dark; bestY = y; }
  }
  return bestY;
}

/**
 * 把位图缩放 → 矫正 → 反光抑制 → 整图对比度拉伸 → 沿空白行切块。
 * 注意：矫正会改变画布尺寸，offsetY 与识别 bbox 都基于「矫正后坐标系」；
 * 将来做「点原图定位字段」时需要把 bbox 反变换回原图，此处先留说明。
 */
export function prepare(bitmap: ImageBitmap, options: PrepareOptions = {}): Chunk[] {
  const o = { ...DEFAULTS, ...options };
  const scale = Math.min(o.maxScale, Math.max(1, o.minWidth / bitmap.width));
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);

  const [, ctx] = makeCanvas(w, h);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, w, h);
  let work = ctx.getImageData(0, 0, w, h);

  if (o.enableDeskew) {
    const quad = detectPaperQuad(work);
    if (quad) {
      const warped = warpPerspective(work, quad);
      if (warped !== work) work = warped;
    }
  }
  if (o.enableGlareReduction) work = reduceGlare(work);
  work = contrastStretch(work, o.clipPercent);

  const gray = toGray(work);
  let mean = 0;
  for (let p = 0; p < gray.length; p++) mean += gray[p];
  mean /= gray.length || 1;
  const blankThr = Math.max(60, mean - 25);

  const chunks: Chunk[] = [];
  let y = 0;
  while (y < work.height) {
    let end = Math.min(y + o.chunkHeight, work.height);
    if (end < work.height) {
      const cut = findBlankRow(
        gray, work.width, work.height,
        end - o.chunkOverlap,
        Math.min(end + o.chunkOverlap, work.height),
        blankThr,
      );
      if (cut > y + 200) end = cut;
    }
    const ch = end - y;
    if (ch < 32) break;

    const startByte = y * work.width * 4;
    const endByte = end * work.width * 4;
    const data = new ImageData(
      new Uint8ClampedArray(work.data.subarray(startByte, endByte)),
      work.width,
      ch,
    );
    chunks.push({ data, offsetY: y });
    if (end >= work.height) break;
    y = end - o.chunkOverlap;
  }
  return chunks;
}
