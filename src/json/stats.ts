/** 文本级统计：体量、节点分布、精度风险、重复键（JSON.parse 会静默覆盖，必须提醒） */

export type JsonValueType = 'object' | 'array' | 'string' | 'number' | 'boolean' | 'null';

export interface DuplicateKey {
  path: string;
  key: string;
  count: number;
}

export interface JsonStats {
  bytes: number;
  chars: number;
  lines: number;
  nodes: number;
  depth: number;
  types: Record<JsonValueType, number>;
  /** 超出 Number.MAX_SAFE_INTEGER 的数字个数 */
  largeNumbers: number;
  duplicateKeys: DuplicateKey[];
}

export function typeOf(value: unknown): JsonValueType {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'object') return 'object';
  return typeof value as 'string' | 'number' | 'boolean';
}

export function analyzeJson(text: string, value: unknown, scanText = text): JsonStats {
  const types: Record<JsonValueType, number> = {
    object: 0,
    array: 0,
    string: 0,
    number: 0,
    boolean: 0,
    null: 0,
  };
  let nodes = 0;
  let depth = 0;
  let largeNumbers = 0;

  const walk = (item: unknown, level: number): void => {
    nodes += 1;
    depth = Math.max(depth, level);
    const kind = typeOf(item);
    types[kind] += 1;
    if (kind === 'number' && !Number.isSafeInteger(item as number)) largeNumbers += 1;
    if (kind === 'array') {
      for (const child of item as unknown[]) walk(child, level + 1);
    } else if (kind === 'object') {
      for (const child of Object.values(item as Record<string, unknown>)) walk(child, level + 1);
    }
  };
  // 根记 0 层，子树逐层 +1：{"a":[1]} 的最大深度为 2
  walk(value, 0);

  return {
    bytes: new TextEncoder().encode(text).length,
    chars: text.length,
    lines: text.split('\n').length,
    nodes,
    depth,
    types,
    largeNumbers,
    duplicateKeys: scanDuplicateKeys(scanText),
  };
}

interface ScanFrame {
  kind: 'object' | 'array';
  path: string;
  keys: Map<string, number>;
  index: number;
}

/** 轻量扫描字符串 token，找出同一对象里出现多次的键名 */
export function scanDuplicateKeys(text: string): DuplicateKey[] {
  const stack: ScanFrame[] = [];
  const found: DuplicateKey[] = [];
  let lastKey = '';
  let i = 0;

  while (i < text.length) {
    const ch = text[i];

    if (ch === '"') {
      i += 1;
      let raw = '';
      while (i < text.length && text[i] !== '"') {
        if (text[i] === '\\' && i + 1 < text.length) {
          raw += text[i] + text[i + 1];
          i += 2;
        } else {
          raw += text[i];
          i += 1;
        }
      }
      i += 1; // 收尾引号

      let j = i;
      while (j < text.length && /\s/.test(text[j])) j += 1;
      const parent = stack[stack.length - 1];
      if (parent?.kind === 'object' && text[j] === ':') {
        lastKey = raw;
        const key = decodeKey(raw);
        const count = (parent.keys.get(raw) ?? 0) + 1;
        parent.keys.set(raw, count);
        const existing = found.find((f) => f.path === parent.path && f.key === key);
        if (count === 2 && !existing) found.push({ path: parent.path || '$', key, count });
        else if (count > 2 && existing) existing.count = count;
      }
      continue;
    }

    if (ch === '{' || ch === '[') {
      const parent = stack[stack.length - 1];
      let path = '$';
      if (parent?.kind === 'array') {
        path = `${parent.path}[${parent.index}]`;
        parent.index += 1;
      } else if (parent?.kind === 'object') {
        path = `${parent.path}.${decodeKey(lastKey)}`;
      }
      stack.push({ kind: ch === '{' ? 'object' : 'array', path, keys: new Map(), index: 0 });
      i += 1;
      continue;
    }

    if (ch === '}' || ch === ']') {
      stack.pop();
      i += 1;
      continue;
    }

    i += 1;
  }

  return found;
}

function decodeKey(raw: string): string {
  try {
    return JSON.parse(`"${raw}"`) as string;
  } catch {
    return raw;
  }
}
