/** 行级 / 词级共用的编辑操作类型 */
export type EditKind = 'equal' | 'added' | 'removed';

export type CellKind = 'equal' | 'added' | 'removed' | 'modified';

export interface DiffOptions {
  /** 忽略所有空白差异（含缩进变化） */
  ignoreWhitespace: boolean;
  /** 忽略大小写 */
  ignoreCase: boolean;
  /** 忽略行尾空白与 CR */
  ignoreEol: boolean;
  /** 变更块前后保留的上下文行数 */
  contextLines: number;
  /** 是否计算行内逐词差异 */
  wordLevel: boolean;
}

export const DEFAULT_DIFF_OPTIONS: DiffOptions = {
  ignoreWhitespace: false,
  ignoreCase: false,
  ignoreEol: false,
  contextLines: 3,
  wordLevel: true,
};

/** 渲染最小单元：diff 状态 + 语法着色 class */
export interface RenderToken {
  text: string;
  diff: EditKind;
  syntax: string;
}

export interface DiffCell {
  /** 原始文件行号（1-based），新增侧为 null */
  number: number | null;
  text: string;
  kind: CellKind;
  render: RenderToken[];
}

export interface DiffRow {
  key: string;
  kind: CellKind;
  left: DiffCell | null;
  right: DiffCell | null;
  /** 所属变更块序号，null 表示未变更 */
  hunkIndex: number | null;
}

/** 统一视图的一行；修改行拆成相邻的 - 与 + 两条 */
export interface UnifiedLine {
  key: string;
  prefix: ' ' | '+' | '-';
  kind: EditKind;
  numberLeft: number | null;
  numberRight: number | null;
  text: string;
  render: RenderToken[];
  hunkIndex: number | null;
}

export interface DiffHunk {
  index: number;
  /** rows 数组起始下标（含） */
  start: number;
  /** rows 数组结束下标（不含） */
  end: number;
  leftStart: number;
  leftCount: number;
  rightStart: number;
  rightCount: number;
}

export interface DiffStats {
  added: number;
  removed: number;
  modified: number;
  equal: number;
  /** 变更块数量，即「第几处不同」的总数 */
  changeCount: number;
}

export interface DiffResult {
  rows: DiffRow[];
  unified: UnifiedLine[];
  hunks: DiffHunk[];
  stats: DiffStats;
  /** 两段文本在忽略规则下是否完全一致 */
  identical: boolean;
  /** 超大输入已降级为整段替换，词级高亮不再可靠 */
  truncated: boolean;
}
