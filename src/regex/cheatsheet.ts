export interface CheatItem {
  code: string;
  desc: string;
}

export interface CheatSection {
  title: string;
  items: CheatItem[];
}

export const CHEAT_SHEETS: CheatSection[] = [
  {
    title: '字符类',
    items: [
      { code: '.', desc: '除换行外的任意字符；开启 s 后包含换行' },
      { code: '\\d / \\D', desc: '数字 / 非数字' },
      { code: '\\w / \\W', desc: '单词字符（字母数字下划线）/ 非单词字符' },
      { code: '\\s / \\S', desc: '空白字符 / 非空白字符' },
      { code: '[abc]', desc: 'a、b、c 中的任意一个' },
      { code: '[^abc]', desc: '不是 a、b、c 的任意一个字符' },
      { code: '[a-z0-9]', desc: '范围：小写字母或数字' },
      { code: '\\p{L}', desc: 'Unicode 字母（需要 u 标志）' },
    ],
  },
  {
    title: '量词',
    items: [
      { code: '*', desc: '重复 0 次或多次' },
      { code: '+', desc: '重复 1 次或多次' },
      { code: '?', desc: '出现 0 次或 1 次' },
      { code: '{n}', desc: '重复恰好 n 次' },
      { code: '{n,}', desc: '至少重复 n 次' },
      { code: '{n,m}', desc: '重复 n 到 m 次' },
      { code: '*? / +? / {n,m}?', desc: '惰性量词：尽可能少地匹配' },
    ],
  },
  {
    title: '分组与断言',
    items: [
      { code: '(...)', desc: '捕获组，按顺序编号 1、2、3…' },
      { code: '(?:...)', desc: '非捕获组，只分组不保存' },
      { code: '(?<name>...)', desc: '命名捕获组，用组名取值' },
      { code: 'a|b', desc: '分支：匹配 a 或 b' },
      { code: '(?=...) / (?!...)', desc: '正 / 负向前瞻' },
      { code: '(?<=...) / (?<!...)', desc: '正 / 负向后顾' },
      { code: '\\1 / \\k<name>', desc: '反向引用前面捕获到的内容' },
    ],
  },
  {
    title: '锚点与边界',
    items: [
      { code: '^', desc: '文本开头；开启 m 后为每行开头' },
      { code: '$', desc: '文本结尾；开启 m 后为每行结尾' },
      { code: '\\b / \\B', desc: '单词边界 / 非单词边界' },
      { code: '\\A / \\z', desc: 'JS 不支持，请用 ^ 与 $ 配合 m 标志' },
    ],
  },
  {
    title: '标志',
    items: [
      { code: 'g', desc: '全局匹配，查找所有结果' },
      { code: 'i', desc: '忽略大小写' },
      { code: 'm', desc: '多行模式，^ $ 作用于每行' },
      { code: 's', desc: 'dotAll，. 可以匹配换行' },
      { code: 'u', desc: 'Unicode 模式，按码点处理' },
      { code: 'y', desc: '粘连模式，从 lastIndex 处严格开始' },
      { code: 'd', desc: '返回捕获组的起止索引' },
    ],
  },
  {
    title: '替换占位符',
    items: [
      { code: '$&', desc: '本次匹配到的完整文本' },
      { code: '$1 / $<name>', desc: '第 1 个捕获组 / 命名组的内容' },
      { code: '$`', desc: '匹配文本之前的部分' },
      { code: "$'", desc: '匹配文本之后的部分' },
      { code: '$$', desc: '字面量 $' },
    ],
  },
];
