import type { EditKind } from './types';

export interface EditOp<T> {
  kind: EditKind;
  value: T;
}

/** 超过该规模直接降级为整段替换，避免 O(ND) 回溯占用数 GB 内存 */
export const MAX_CELLS = 2_000_000;
export const MAX_SEQUENCE = 4000;

export const isLargeDiff = (aLen: number, bLen: number): boolean =>
  aLen * bLen > MAX_CELLS || aLen + bLen > MAX_SEQUENCE;

/**
 * Myers O(ND) 最短编辑脚本。先剥离公共前后缀以压缩问题规模。
 * 返回值中 equal 行的 value 取自 a，added 行的 value 取自 b，removed 行取自 a。
 */
export function diffSequence<T>(
  a: readonly T[],
  b: readonly T[],
  same: (x: T, y: T) => boolean = (x, y) => x === y,
): EditOp<T>[] {
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && same(a[prefix], b[prefix])) prefix++;

  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    same(a[a.length - 1 - suffix], b[b.length - 1 - suffix])
  ) {
    suffix++;
  }

  const ops: EditOp<T>[] = [];
  for (let i = 0; i < prefix; i++) ops.push({ kind: 'equal', value: a[i] });

  const midA = a.slice(prefix, a.length - suffix);
  const midB = b.slice(prefix, b.length - suffix);

  if (midA.length === 0) {
    for (const value of midB) ops.push({ kind: 'added', value });
  } else if (midB.length === 0) {
    for (const value of midA) ops.push({ kind: 'removed', value });
  } else if (isLargeDiff(midA.length, midB.length)) {
    for (const value of midA) ops.push({ kind: 'removed', value });
    for (const value of midB) ops.push({ kind: 'added', value });
  } else {
    ops.push(...myersCore(midA, midB, same));
  }

  for (let i = a.length - suffix; i < a.length; i++) ops.push({ kind: 'equal', value: a[i] });
  return ops;
}

function myersCore<T>(
  a: readonly T[],
  b: readonly T[],
  same: (x: T, y: T) => boolean,
): EditOp<T>[] {
  const n = a.length;
  const m = b.length;
  const max = n + m;
  const offset = max + 1;
  const size = 2 * max + 3;

  const v = new Int32Array(size);
  const trace: Int32Array[] = [];
  let found = -1;

  for (let d = 0; d <= max; d++) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      const idx = k + offset;
      let x: number;
      // k 从左侧边界下来是「新增」，从右侧过来是「删除」
      if (k === -d || (k !== d && v[idx - 1] < v[idx + 1])) {
        x = v[idx + 1];
      } else {
        x = v[idx - 1] + 1;
      }
      let y = x - k;
      while (x < n && y < m && same(a[x], b[y])) {
        x++;
        y++;
      }
      v[idx] = x;
      if (x >= n && y >= m) {
        found = d;
        break;
      }
    }
    if (found >= 0) break;
  }

  const ops: EditOp<T>[] = [];
  let x = n;
  let y = m;

  for (let d = found; d > 0; d--) {
    const snapshot = trace[d];
    const k = x - y;
    const idx = k + offset;
    let prevK: number;
    if (k === -d || (k !== d && snapshot[idx - 1] < snapshot[idx + 1])) {
      prevK = k + 1;
    } else {
      prevK = k - 1;
    }
    const prevX = snapshot[prevK + offset];
    const prevY = prevX - prevK;

    while (x > prevX && y > prevY) {
      ops.push({ kind: 'equal', value: a[x - 1] });
      x--;
      y--;
    }
    if (x === prevX) {
      ops.push({ kind: 'added', value: b[y - 1] });
      y--;
    } else {
      ops.push({ kind: 'removed', value: a[x - 1] });
      x--;
    }
  }

  while (x > 0 && y > 0) {
    ops.push({ kind: 'equal', value: a[x - 1] });
    x--;
    y--;
  }
  while (x > 0) {
    ops.push({ kind: 'removed', value: a[x - 1] });
    x--;
  }
  while (y > 0) {
    ops.push({ kind: 'added', value: b[y - 1] });
    y--;
  }

  ops.reverse();
  return ops;
}
