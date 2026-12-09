import { describe, expect, it } from 'vitest';
import { computeDiff, splitLines } from '../src/diff/compute';
import { tokenizeSyntax } from '../src/diff/highlight';
import { diffSequence, isLargeDiff } from '../src/diff/myers';
import { buildPatch } from '../src/diff/patch';
import { tokenizeLine } from '../src/diff/tokenize';
import { DEFAULT_DIFF_OPTIONS, type DiffOptions } from '../src/diff/types';

const opts = (patch: Partial<DiffOptions> = {}): DiffOptions => ({ ...DEFAULT_DIFF_OPTIONS, ...patch });

describe('splitLines', () => {
  it('处理空文本与末尾换行', () => {
    expect(splitLines('')).toEqual([]);
    expect(splitLines('a\n')).toEqual(['a']);
    expect(splitLines('a\nb')).toEqual(['a', 'b']);
    expect(splitLines('\n')).toEqual(['']);
  });

  it('统一 CRLF 与 CR', () => {
    expect(splitLines('a\r\nb\rc')).toEqual(['a', 'b', 'c']);
  });
});

describe('diffSequence', () => {
  it('相同序列全部 equal', () => {
    expect(diffSequence(['a', 'b'], ['a', 'b']).map((op) => op.kind)).toEqual(['equal', 'equal']);
  });

  it('识别纯插入与纯删除', () => {
    expect(diffSequence([], ['a', 'b']).map((op) => op.kind)).toEqual(['added', 'added']);
    expect(diffSequence(['a', 'b'], []).map((op) => op.kind)).toEqual(['removed', 'removed']);
  });

  it('识别中间替换', () => {
    const ops = diffSequence(['a', 'b', 'c'], ['a', 'x', 'c']);
    expect(ops.map((op) => op.kind)).toEqual(['equal', 'removed', 'added', 'equal']);
    expect(ops[1].value).toBe('b');
    expect(ops[2].value).toBe('x');
  });

  it('交错修改仍保持原有行顺序', () => {
    const a = ['1', '2', '3', '4', '5'];
    const b = ['1', 'two', '3', '4', 'five'];
    const ops = diffSequence(a, b);
    const rebuiltA = ops.filter((op) => op.kind !== 'added').map((op) => op.value);
    const rebuiltB = ops.filter((op) => op.kind !== 'removed').map((op) => op.value);
    expect(rebuiltA).toEqual(a);
    expect(rebuiltB).toEqual(b);
  });

  it('完全不同时全部替换，超大输入走降级阈值', () => {
    const a = Array.from({ length: 100 }, (_, i) => `a${i}`);
    const b = Array.from({ length: 100 }, (_, i) => `b${i}`);
    const ops = diffSequence(a, b);
    expect(ops.filter((op) => op.kind === 'removed')).toHaveLength(100);
    expect(ops.filter((op) => op.kind === 'added')).toHaveLength(100);
    expect(isLargeDiff(100, 100)).toBe(false);
    expect(isLargeDiff(4001, 4001)).toBe(true);
    expect(isLargeDiff(1500, 1500)).toBe(true);
  });
});

describe('computeDiff', () => {
  it('完全一致时无变更', () => {
    const result = computeDiff('a\nb', 'a\nb');
    expect(result.identical).toBe(true);
    expect(result.stats.changeCount).toBe(0);
    expect(result.rows.every((row) => row.kind === 'equal')).toBe(true);
  });

  it('单行修改配成 modified 并给出逐词高亮', () => {
    const result = computeDiff('const a = 1;', 'const a = 2;');
    expect(result.stats.modified).toBe(1);
    const row = result.rows[0];
    expect(row.left?.number).toBe(1);
    expect(row.right?.number).toBe(1);
    expect(row.left?.render.some((t) => t.diff === 'removed' && t.text === '1')).toBe(true);
    expect(row.right?.render.some((t) => t.diff === 'added' && t.text === '2')).toBe(true);
  });

  it('新增与删除行分别落到正确一侧', () => {
    const result = computeDiff('a\nc', 'a\nb\nc');
    expect(result.stats.added).toBe(1);
    expect(result.rows[1].left).toBeNull();
    expect(result.rows[1].right?.text).toBe('b');
    expect(result.rows[1].right?.number).toBe(2);

    const removed = computeDiff('a\nb\nc', 'a\nc');
    expect(removed.stats.removed).toBe(1);
    expect(removed.rows[1].left?.text).toBe('b');
    expect(removed.rows[1].right).toBeNull();
  });

  it('忽略大小写与空白', () => {
    expect(computeDiff('Hello World', 'hello world', opts({ ignoreCase: true })).identical).toBe(true);
    expect(computeDiff('let  a=1', 'leta=1', opts({ ignoreWhitespace: true })).identical).toBe(true);
    expect(computeDiff('a   ', 'a', opts({ ignoreEol: true })).identical).toBe(true);
    expect(computeDiff('a   ', 'a').identical).toBe(false);
  });

  it('变更块按上下文合并并计数', () => {
    const left = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'].join('\n');
    const right = ['1', 'TWO', '3', '4', '5', '6', '7', '8', 'NINE', '10'].join('\n');
    const result = computeDiff(left, right, opts({ contextLines: 1 }));
    expect(result.stats.changeCount).toBe(2);
    expect(result.hunks).toHaveLength(2);
    expect(result.hunks[0].leftStart).toBe(1);
    expect(result.hunks[1].leftStart).toBe(8);
    expect(result.rows.filter((row) => row.hunkIndex !== null).length).toBeGreaterThan(0);
  });

  it('统一视图把修改行拆成连续两条', () => {
    const result = computeDiff('a\nb', 'a\nc');
    expect(result.unified.map((line) => line.prefix)).toEqual([' ', '-', '+']);
    expect(result.unified[1].numberLeft).toBe(2);
    expect(result.unified[2].numberRight).toBe(2);
  });

  it('超大输入标记为 truncated', () => {
    const a = Array.from({ length: 100 }, (_, i) => `a${i}`).join('\n');
    const b = Array.from({ length: 100 }, (_, i) => `b${i}`).join('\n');
    expect(computeDiff(a, b).truncated).toBe(false);

    const bigA = Array.from({ length: 4001 }, (_, i) => `a${i}`).join('\n');
    const bigB = Array.from({ length: 4001 }, (_, i) => `b${i}`).join('\n');
    expect(computeDiff(bigA, bigB).truncated).toBe(true);
  });
});

describe('buildPatch', () => {
  it('生成标准 unified diff', () => {
    const result = computeDiff('a\nb\nc', 'a\nx\nc');
    const patch = buildPatch(result, 'old.ts', 'new.ts');
    expect(patch.startsWith('--- a/old.ts\n+++ b/new.ts\n')).toBe(true);
    expect(patch).toContain('@@ -1,3 +1,3 @@');
    expect(patch).toContain('-b\n+x\n');
  });

  it('一致时给出明确提示', () => {
    expect(buildPatch(computeDiff('a', 'a'))).toContain('完全一致');
  });
});

describe('辅助词法', () => {
  it('分词保留空白与标点', () => {
    expect(tokenizeLine('const a = 1;')).toEqual(['const', ' ', 'a', ' ', '=', ' ', '1', ';']);
  });

  it('语法着色识别关键字、字符串、数字、注释', () => {
    const tokens = tokenizeSyntax('// hi\nconst s = "abc"');
    expect(tokens.some((token) => token.cls === 'tok-com')).toBe(true);
    expect(tokens.some((token) => token.cls === 'tok-kw' && token.text === 'const')).toBe(true);
    expect(tokens.some((token) => token.cls === 'tok-str' && token.text === '"abc"')).toBe(true);
  });
});
