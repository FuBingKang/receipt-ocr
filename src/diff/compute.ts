import { tokenizeSyntax } from './highlight';
import { diffSequence, isLargeDiff } from './myers';
import { MAX_WORD_LINE, tokenizeLine } from './tokenize';
import {
  DEFAULT_DIFF_OPTIONS,
  type CellKind,
  type DiffCell,
  type DiffHunk,
  type DiffOptions,
  type DiffResult,
  type DiffRow,
  type DiffStats,
  type EditKind,
  type RenderToken,
  type UnifiedLine,
} from './types';

interface LineRef {
  no: number;
  text: string;
}

interface RawPair {
  kind: 'equal' | 'added' | 'removed';
  left: LineRef | null;
  right: LineRef | null;
}

interface Pair {
  kind: CellKind;
  left: LineRef | null;
  right: LineRef | null;
}

/** 末尾换行不额外产生一行空行；全空文本返回空数组 */
export function splitLines(text: string): string[] {
  const normalized = text.replace(/\r\n?/g, '\n');
  if (normalized === '') return [];
  const lines = normalized.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

function normalizeLine(line: string, options: DiffOptions): string {
  let value = line;
  if (options.ignoreEol) value = value.replace(/[\t ]+$/, '');
  if (options.ignoreWhitespace) value = value.replace(/\s+/g, '');
  if (options.ignoreCase) value = value.toLowerCase();
  return value;
}

function buildRender(text: string, diff: EditKind): RenderToken[] {
  return tokenizeSyntax(text).map((token) => ({ text: token.text, syntax: token.cls, diff }));
}

function buildWordRender(
  leftText: string,
  rightText: string,
  enabled: boolean,
  options: DiffOptions,
): { left: RenderToken[]; right: RenderToken[] } {
  if (!enabled || leftText.length > MAX_WORD_LINE || rightText.length > MAX_WORD_LINE) {
    return {
      left: buildRender(leftText, 'removed'),
      right: buildRender(rightText, 'added'),
    };
  }

  const leftTokens = tokenizeLine(leftText);
  const rightTokens = tokenizeLine(rightText);
  const sameToken = (x: string, y: string): boolean => {
    let a = x;
    let b = y;
    if (options.ignoreCase) {
      a = a.toLowerCase();
      b = b.toLowerCase();
    }
    if (options.ignoreWhitespace) {
      a = a.replace(/\s+/g, '');
      b = b.replace(/\s+/g, '');
    }
    return a === b;
  };
  const ops = diffSequence(leftTokens, rightTokens, sameToken);

  const left: RenderToken[] = [];
  const right: RenderToken[] = [];
  for (const op of ops) {
    if (op.kind === 'equal') {
      left.push(...buildRender(op.value, 'equal'));
      right.push(...buildRender(op.value, 'equal'));
    } else if (op.kind === 'removed') {
      left.push(...buildRender(op.value, 'removed'));
    } else {
      right.push(...buildRender(op.value, 'added'));
    }
  }
  return { left, right };
}

/** 将删除/新增相邻的两块配成「修改」，让并排视图同一行对齐 */
function pairChanges(raw: RawPair[]): Pair[] {
  const paired: Pair[] = [];
  let i = 0;

  while (i < raw.length) {
    if (raw[i].kind === 'removed') {
      const removed: LineRef[] = [];
      while (i < raw.length && raw[i].kind === 'removed') {
        removed.push(raw[i].left as LineRef);
        i++;
      }
      const added: LineRef[] = [];
      while (i < raw.length && raw[i].kind === 'added') {
        added.push(raw[i].right as LineRef);
        i++;
      }
      emitPaired(paired, removed, added);
    } else if (raw[i].kind === 'added') {
      const added: LineRef[] = [];
      while (i < raw.length && raw[i].kind === 'added') {
        added.push(raw[i].right as LineRef);
        i++;
      }
      const removed: LineRef[] = [];
      while (i < raw.length && raw[i].kind === 'removed') {
        removed.push(raw[i].left as LineRef);
        i++;
      }
      emitPaired(paired, removed, added);
    } else {
      paired.push(raw[i] as Pair);
      i++;
    }
  }
  return paired;
}

function emitPaired(paired: Pair[], removed: LineRef[], added: LineRef[]): void {
  const count = Math.min(removed.length, added.length);
  for (let k = 0; k < count; k++) {
    paired.push({ kind: 'modified', left: removed[k], right: added[k] });
  }
  for (let k = count; k < removed.length; k++) {
    paired.push({ kind: 'removed', left: removed[k], right: null });
  }
  for (let k = count; k < added.length; k++) {
    paired.push({ kind: 'added', left: null, right: added[k] });
  }
}

export function computeDiff(
  leftText: string,
  rightText: string,
  options: DiffOptions = DEFAULT_DIFF_OPTIONS,
): DiffResult {
  const leftLines = splitLines(leftText);
  const rightLines = splitLines(rightText);
  const truncated = isLargeDiff(leftLines.length, rightLines.length);

  const leftKeys = leftLines.map((line) => normalizeLine(line, options));
  const rightKeys = rightLines.map((line) => normalizeLine(line, options));
  const leftIndex = leftLines.map((_, index) => index);
  const rightIndex = rightLines.map((_, index) => index);
  const ops = diffSequence(leftIndex, rightIndex, (i, j) => leftKeys[i] === rightKeys[j]);

  const raw: RawPair[] = [];
  let li = 0;
  let ri = 0;
  for (const op of ops) {
    if (op.kind === 'equal') {
      raw.push({
        kind: 'equal',
        left: { no: li + 1, text: leftLines[li] },
        right: { no: ri + 1, text: rightLines[ri] },
      });
      li++;
      ri++;
    } else if (op.kind === 'removed') {
      raw.push({ kind: 'removed', left: { no: li + 1, text: leftLines[li] }, right: null });
      li++;
    } else {
      raw.push({ kind: 'added', left: null, right: { no: ri + 1, text: rightLines[ri] } });
      ri++;
    }
  }

  const paired = pairChanges(raw);
  const rows: DiffRow[] = paired.map((pair, index) => {
    const left: DiffCell | null = pair.left
      ? { number: pair.left.no, text: pair.left.text, kind: pair.kind, render: [] }
      : null;
    const right: DiffCell | null = pair.right
      ? { number: pair.right.no, text: pair.right.text, kind: pair.kind, render: [] }
      : null;

    if (pair.kind === 'modified' && left && right) {
      const word = buildWordRender(left.text, right.text, options.wordLevel && !truncated, options);
      left.render = word.left;
      right.render = word.right;
    } else {
      if (left) left.render = buildRender(left.text, pair.kind === 'equal' ? 'equal' : 'removed');
      if (right) right.render = buildRender(right.text, pair.kind === 'equal' ? 'equal' : 'added');
    }

    return { key: `r${index}`, kind: pair.kind, left, right, hunkIndex: null };
  });

  // 变更块：相邻变更按上下文合并成一处
  const context = Math.max(0, Math.min(20, options.contextLines));
  const ranges: Array<{ start: number; end: number }> = [];
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].kind === 'equal') continue;
    const start = Math.max(0, i - context);
    const end = Math.min(rows.length, i + context + 1);
    const last = ranges[ranges.length - 1];
    if (last && start <= last.end) last.end = Math.max(last.end, end);
    else ranges.push({ start, end });
  }

  const leftCursor: number[] = [];
  const rightCursor: number[] = [];
  let runningLeft = 1;
  let runningRight = 1;
  for (const row of rows) {
    leftCursor.push(runningLeft);
    rightCursor.push(runningRight);
    if (row.left) runningLeft++;
    if (row.right) runningRight++;
  }

  const hunks: DiffHunk[] = ranges.map((range, index) => {
    const leftStart = leftCursor[range.start];
    const rightStart = rightCursor[range.start];
    const leftAtEnd = range.end < rows.length ? leftCursor[range.end] : runningLeft;
    const rightAtEnd = range.end < rows.length ? rightCursor[range.end] : runningRight;
    for (let i = range.start; i < range.end; i++) rows[i].hunkIndex = index;
    return {
      index,
      start: range.start,
      end: range.end,
      leftStart,
      leftCount: leftAtEnd - leftStart,
      rightStart,
      rightCount: rightAtEnd - rightStart,
    };
  });

  const unified: UnifiedLine[] = [];
  rows.forEach((row, index) => {
    const hunkIndex = row.hunkIndex;
    if (row.kind === 'modified') {
      if (row.left) {
        unified.push({
          key: `u${index}a`, prefix: '-', kind: 'removed',
          numberLeft: row.left.number, numberRight: null,
          text: row.left.text, render: row.left.render, hunkIndex,
        });
      }
      if (row.right) {
        unified.push({
          key: `u${index}b`, prefix: '+', kind: 'added',
          numberLeft: null, numberRight: row.right.number,
          text: row.right.text, render: row.right.render, hunkIndex,
        });
      }
    } else if (row.kind === 'removed' && row.left) {
      unified.push({
        key: `u${index}`, prefix: '-', kind: 'removed',
        numberLeft: row.left.number, numberRight: null,
        text: row.left.text, render: row.left.render, hunkIndex,
      });
    } else if (row.kind === 'added' && row.right) {
      unified.push({
        key: `u${index}`, prefix: '+', kind: 'added',
        numberLeft: null, numberRight: row.right.number,
        text: row.right.text, render: row.right.render, hunkIndex,
      });
    } else if (row.left && row.right) {
      unified.push({
        key: `u${index}`, prefix: ' ', kind: 'equal',
        numberLeft: row.left.number, numberRight: row.right.number,
        text: row.left.text, render: row.left.render, hunkIndex,
      });
    }
  });

  const stats: DiffStats = {
    added: rows.filter((row) => row.kind === 'added').length,
    removed: rows.filter((row) => row.kind === 'removed').length,
    modified: rows.filter((row) => row.kind === 'modified').length,
    equal: rows.filter((row) => row.kind === 'equal').length,
    changeCount: hunks.length,
  };

  return {
    rows,
    unified,
    hunks,
    stats,
    identical: hunks.length === 0,
    truncated,
  };
}
