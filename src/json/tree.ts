/** 树视图数据模型：路径唯一、超长文本折叠、节点数上限保护 */

import { typeOf } from './stats';

export type JsonKind = 'object' | 'array' | 'string' | 'number' | 'boolean' | 'null';

export interface JsonTreeNode {
  id: string;
  key: string;
  path: string;
  kind: JsonKind;
  /** 标量值展示，容器显示条目数 */
  preview: string;
  children: JsonTreeNode[];
  expandable: boolean;
  childCount: number;
  /** 节点数达到上限，未继续展开 */
  truncated: boolean;
  value: unknown;
}

const MAX_NODES = 5000;
const MAX_PREVIEW = 120;

export function buildTree(value: unknown): JsonTreeNode {
  let used = 1;
  const build = (item: unknown, key: string, path: string): JsonTreeNode => {
    const kind = typeOf(item);
    const isContainer = kind === 'object' || kind === 'array';
    const entries: [string, unknown][] = isContainer
      ? Array.isArray(item)
        ? (item as unknown[]).map((v, index) => [String(index), v])
        : Object.entries(item as Record<string, unknown>)
      : [];

    const node: JsonTreeNode = {
      id: path,
      key,
      path,
      kind,
      preview: previewOf(item, kind, entries.length),
      children: [],
      expandable: isContainer && entries.length > 0,
      childCount: entries.length,
      truncated: false,
      value: item,
    };

    if (!isContainer) return node;
    if (used >= MAX_NODES) {
      node.truncated = true;
      return node;
    }

    for (const [childKey, childValue] of entries) {
      used += 1;
      const childPath =
        kind === 'array' ? `${path}[${childKey}]` : path === '$' ? `$.${childKey}` : `${path}.${childKey}`;
      node.children.push(build(childValue, childKey, childPath));
      if (used >= MAX_NODES) {
        node.truncated = true;
        break;
      }
    }
    return node;
  };

  return build(value, '', '$');
}

function previewOf(item: unknown, kind: JsonKind, count: number): string {
  if (kind === 'object') return `{ ${count} 项 }`;
  if (kind === 'array') return `[ ${count} 项 ]`;
  if (kind === 'null') return 'null';
  const text = String(item);
  const shown = kind === 'string' ? JSON.stringify(item as string) : text;
  return shown.length > MAX_PREVIEW ? `${shown.slice(0, MAX_PREVIEW)}…` : shown;
}
