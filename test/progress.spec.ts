import { describe, expect, it } from 'vitest';
import { ModelProgressTracker, MODEL_SIZES, TOTAL_MODEL_BYTES } from '../src/ocr/progress';

const DET = MODEL_SIZES.detection;
const REC = MODEL_SIZES.recognition;

describe('ModelProgressTracker', () => {
  it('两个模型并行下载时合并成一条总进度', () => {
    let now = 0;
    const tracker = new ModelProgressTracker({ minInterval: 0, now: () => now });

    const a = tracker.update({ file: 'detection', loaded: 1_000_000, total: DET });
    now = 100;
    const b = tracker.update({ file: 'recognition', loaded: 4_000_000, total: REC });

    expect(a?.stage).toBe('loading-model');
    expect(a?.percent).toBeGreaterThan(0);
    expect(b?.loaded).toBe(5_000_000);
    expect(b?.total).toBe(TOTAL_MODEL_BYTES);
    expect(b!.percent).toBeGreaterThan(a!.percent);
    expect(b!.percent).toBeLessThan(100);
  });

  it('两个文件都下完后切到 engine-init，进度封顶 99%', () => {
    const tracker = new ModelProgressTracker({ minInterval: 0, now: () => 0 });
    tracker.update({ file: 'detection', loaded: DET, total: DET });
    const last = tracker.update({ file: 'recognition', loaded: REC, total: REC });

    // 字典和 ORT WASM 没有下载回调，留 1% 给后续初始化
    expect(last?.stage).toBe('engine-init');
    expect(last?.percent).toBe(99);
  });

  it('回调给的是累计值，乱序/回退不会让进度倒退或翻倍', () => {
    let now = 0;
    const tracker = new ModelProgressTracker({ minInterval: 0, now: () => now });
    tracker.update({ file: 'detection', loaded: 3_000_000, total: DET });
    now = 10;
    expect(tracker.update({ file: 'detection', loaded: 1_000_000, total: DET })).toBeNull();
    now = 20;
    const next = tracker.update({ file: 'detection', loaded: 4_000_000, total: DET });
    expect(next?.loaded).toBe(4_000_000);
  });

  it('字典文件不走 onProgress，不参与统计', () => {
    const tracker = new ModelProgressTracker({ minInterval: 0, now: () => 0 });
    expect(tracker.update({ file: 'dictionary', loaded: 74_012, total: 74_012 })).toBeNull();
  });

  it('百分比未前进时按最小间隔节流，阶段切换则立即上报', () => {
    let now = 0;
    const tracker = new ModelProgressTracker({ minInterval: 80, now: () => now });
    tracker.update({ file: 'detection', loaded: 1_000_000, total: DET });
    now = 10;
    expect(tracker.update({ file: 'detection', loaded: 1_001_000, total: DET })).toBeNull();

    now = 100;
    tracker.update({ file: 'detection', loaded: DET, total: DET });
    const last = tracker.update({ file: 'recognition', loaded: REC, total: REC });
    expect(last?.stage).toBe('engine-init');
  });

  it('content-length 缺失时用内置字节数兜底', () => {
    const tracker = new ModelProgressTracker({ minInterval: 0, now: () => 0 });
    const snap = tracker.update({ file: 'detection', loaded: DET, total: 0 });
    expect(snap?.total).toBe(TOTAL_MODEL_BYTES);
    expect(snap?.loaded).toBe(DET);
  });
});
