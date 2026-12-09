import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  contrastStretch,
  detectPaperQuad,
  reduceGlare,
  warpPerspective,
} from '../src/ocr/preprocess';

/** Node 环境没有 ImageData，用最小实现替身，让纯函数可测 */
beforeAll(() => {
  class FakeImageData {
    data: Uint8ClampedArray;
    width: number;
    height: number;
    constructor(a: number | Uint8ClampedArray, b: number, c?: number) {
      if (typeof a === 'number') {
        this.width = a;
        this.height = b;
        this.data = new Uint8ClampedArray(a * b * 4);
      } else {
        this.data = a;
        this.width = b;
        this.height = c ?? 0;
      }
    }
  }
  vi.stubGlobal('ImageData', FakeImageData);
});

function img(w: number, h: number, paint: (x: number, y: number) => number): ImageData {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const g = paint(x, y);
      const i = (y * w + x) * 4;
      data[i] = g;
      data[i + 1] = g;
      data[i + 2] = g;
      data[i + 3] = 255;
    }
  }
  return new ImageData(data, w, h);
}

const lum = (im: ImageData, x: number, y: number): number =>
  im.data[(y * im.width + x) * 4];

describe('P2 · 透视矫正', () => {
  it('能从「白纸梯形 + 深色背景」里估出四个角', () => {
    const w = 120;
    const h = 160;
    // 顶部 x∈[30,90]，底部 x∈[20,100]，模拟手持倾斜
    const trapezoid = img(w, h, (x, y) => {
      const l = 30 - (10 * y) / h;
      const r = 90 + (10 * y) / h;
      return x >= l && x <= r ? 230 : 60;
    });

    const q = detectPaperQuad(trapezoid);
    expect(q).not.toBeNull();
    expect(q!.tl[0]).toBeGreaterThan(28);
    expect(q!.tl[0]).toBeLessThan(32);
    expect(q!.tr[0]).toBeGreaterThan(88);
    expect(q!.tr[0]).toBeLessThan(92);
    expect(q!.bl[0]).toBeGreaterThan(18);
    expect(q!.bl[0]).toBeLessThan(23);
    expect(q!.br[0]).toBeGreaterThan(98);
    expect(q!.br[0]).toBeLessThan(103);
  });

  it('护栏：整张纯白、没有可分辨纸面时放弃矫正', () => {
    const flat = img(80, 100, () => 250);
    expect(detectPaperQuad(flat)).toBeNull();
  });

  it('护栏：没有明暗对比的灰图放弃矫正', () => {
    const flat = img(80, 100, () => 150);
    expect(detectPaperQuad(flat)).toBeNull();
  });

  it('恒等四边形 warp 后像素保持不变', () => {
    const w = 40;
    const h = 30;
    const src = img(w, h, (x, y) => (x + y) % 2 ? 200 : 90);
    const q = { tl: [0, 0] as [number, number], tr: [w - 1, 0] as [number, number], br: [w - 1, h - 1] as [number, number], bl: [0, h - 1] as [number, number] };
    const out = warpPerspective(src, q);
    expect(out.width).toBe(w);
    expect(out.height).toBe(h);
    expect(lum(out, 10, 10)).toBeCloseTo(lum(src, 10, 10), 0);
    expect(lum(out, 21, 7)).toBeCloseTo(lum(src, 21, 7), 0);
  });

  it('护栏：变形过度的四边形跳过 warp，返回原图', () => {
    const src = img(60, 60, () => 200);
    const q = { tl: [0, 0] as [number, number], tr: [5, 0] as [number, number], br: [5, 59] as [number, number], bl: [0, 59] as [number, number] };
    expect(warpPerspective(src, q)).toBe(src);
  });
});

describe('P2 · 反光抑制', () => {
  it('护栏：没有明显过曝时原样返回，不改动正常图片', () => {
    const src = img(60, 60, () => 200);
    expect(reduceGlare(src)).toBe(src);
  });

  it('明显过曝时返回新图，且高光像素被压低', () => {
    const src = img(60, 60, (x) => (x < 30 ? 255 : 120));
    const out = reduceGlare(src);
    expect(out).not.toBe(src);
    expect(lum(out, 5, 30)).toBeLessThan(255);
    expect(lum(out, 45, 30)).toBeLessThanOrEqual(255);
  });
});

describe('对比度拉伸仍保持原有行为', () => {
  it('低对比图不做破坏性拉伸', () => {
    const src = img(40, 40, () => 128);
    expect(contrastStretch(src, 0.02)).toBe(src);
  });
});
