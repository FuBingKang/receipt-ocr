import type { FlagKey, RegexFlags } from './types';

export const FLAG_KEYS: FlagKey[] = ['g', 'i', 'm', 's', 'u', 'y', 'd'];

export const FLAG_INFO: Record<FlagKey, { label: string; detail: string }> = {
  g: { label: 'g', detail: '全局：查找所有匹配，而不是只找第一个' },
  i: { label: 'i', detail: '忽略大小写' },
  m: { label: 'm', detail: '多行：^ 和 $ 匹配每一行的首尾' },
  s: { label: 's', detail: '点号通配：. 也能匹配换行符' },
  u: { label: 'u', detail: 'Unicode：按码点处理，支持 \\p{...} 属性类' },
  y: { label: 'y', detail: '粘连：只从上次匹配结束处开始，适合逐段解析' },
  d: { label: 'd', detail: '索引：额外返回每个捕获组的位置' },
};

export const DEFAULT_FLAGS: RegexFlags = {
  g: true,
  i: false,
  m: false,
  s: false,
  u: false,
  y: false,
  d: true,
};

/** 把标志对象拼成 /pattern/flags 中的 flags 部分，顺序固定便于展示 */
export function flagsToString(flags: RegexFlags): string {
  return FLAG_KEYS.filter((key) => flags[key]).join('');
}

/** 从字符串读取标志：忽略重复与未知字母，宿主浏览器不支持的标志由编译阶段报错 */
export function stringToFlags(value: string): RegexFlags {
  const flags = { ...DEFAULT_FLAGS, g: false, d: false } as RegexFlags;
  for (const char of value) {
    if ((FLAG_KEYS as string[]).includes(char)) flags[char as FlagKey] = true;
  }
  return flags;
}

export function toggleFlag(flags: RegexFlags, key: FlagKey): RegexFlags {
  return { ...flags, [key]: !flags[key] };
}
