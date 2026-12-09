import type { CellKind, DiffResult } from './types';

/** 从 diff 结果生成标准 unified patch，可直接保存为 .diff */
export function buildPatch(result: DiffResult, leftName = 'left', rightName = 'right'): string {
  if (result.identical) return '# 两段内容完全一致\n';

  const lines = [`--- a/${leftName}`, `+++ b/${rightName}`];
  for (const hunk of result.hunks) {
    lines.push(`@@ -${hunk.leftStart},${hunk.leftCount} +${hunk.rightStart},${hunk.rightCount} @@`);
    for (let i = hunk.start; i < hunk.end; i++) {
      appendRow(lines, result.rows[i].kind, result.rows[i].left?.text, result.rows[i].right?.text);
    }
  }
  return `${lines.join('\n')}\n`;
}

function appendRow(
  lines: string[],
  kind: CellKind,
  leftText: string | undefined,
  rightText: string | undefined,
): void {
  if (kind === 'modified') {
    if (leftText !== undefined) lines.push(`-${leftText}`);
    if (rightText !== undefined) lines.push(`+${rightText}`);
  } else if (kind === 'removed' && leftText !== undefined) {
    lines.push(`-${leftText}`);
  } else if (kind === 'added' && rightText !== undefined) {
    lines.push(`+${rightText}`);
  } else if (kind === 'equal' && leftText !== undefined) {
    lines.push(` ${leftText}`);
  }
}
