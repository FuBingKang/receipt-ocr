export interface RegexPreset {
  name: string;
  pattern: string;
  flags: string;
  text: string;
  note: string;
}

/** 常用表达式示例：点击即填入模式与测试文本 */
export const REGEX_PRESETS: RegexPreset[] = [
  {
    name: '电子邮箱',
    pattern: String.raw`[\w.+-]+@[\w-]+(?:\.[\w-]+)+`,
    flags: 'gi',
    text: '联系我们：hello@utiny.dev 或 support.team@example.com.cn\n无效：name@@site、@nohost.com',
    note: '宽松的业务邮箱写法；严格校验应交给专门的库。',
  },
  {
    name: '中国大陆手机号',
    pattern: String.raw`(?<!\d)1[3-9]\d{9}(?!\d)`,
    flags: 'g',
    text: '手机号：13812345678、19900001111\n错误：12345678901、138123456789',
    note: '用前后断言避免误匹配长数字串。',
  },
  {
    name: 'URL 链接',
    pattern: String.raw`https?:\/\/[\w.-]+(?::\d+)?(?:\/[^\s]*)?`,
    flags: 'gi',
    text: '文档 https://example.com/docs?v=2 \n本地 http://localhost:5173/regex',
    note: '匹配 http/https 链接，跳过空格。',
  },
  {
    name: 'IPv4 地址',
    pattern: String.raw`\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b`,
    flags: 'g',
    text: '网关 192.168.1.1，DNS 8.8.8.8\n非法 999.1.1.1',
    note: '逐段限制 0–255，比 \d{1,3} 更准确。',
  },
  {
    name: '日期 YYYY-MM-DD',
    pattern: String.raw`\b(?<year>\d{4})-(?<month>0[1-9]|1[0-2])-(?<day>0[1-9]|[12]\d|3[01])\b`,
    flags: 'g',
    text: '发布 2026-12-09，截止 2026-01-31\n无效 2026-13-01',
    note: '命名捕获组 year / month / day，可直接在结果中查看。',
  },
  {
    name: '时间 HH:mm:ss',
    pattern: String.raw`\b([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?\b`,
    flags: 'g',
    text: '会议 09:30，开始于 14:05:30\n非法 25:61',
    note: '秒数可选；24 小时制。',
  },
  {
    name: '十六进制颜色',
    pattern: String.raw`#(?:[\da-f]{3}|[\da-f]{6})\b`,
    flags: 'gi',
    text: '主色 #4f46e5，背景 #fff，强调 #0f766e\n非法 #12345',
    note: '同时支持 3 位与 6 位写法。',
  },
  {
    name: '中文字符',
    pattern: String.raw`[\u4e00-\u9fa5]+`,
    flags: 'g',
    text: 'Utiny 优匣：Tiny but useful web utilities.\n把常用操作，收进一个小盒子。',
    note: '匹配常用汉字区间；生僻字需要扩展区。',
  },
  {
    name: '整数与小数',
    pattern: String.raw`-?\d+(?:\.\d+)?`,
    flags: 'g',
    text: '温度 -3.5℃，价格 128，折扣 0.85，编号 007',
    note: '有符号数字，小数点后至少一位。',
  },
  {
    name: '18 位身份证号',
    pattern: String.raw`\b\d{17}[\dXx]\b`,
    flags: 'g',
    text: '示例 11010519491231002X\n位数不对 1101051949123100',
    note: '只校验格式，不包含校验位算法与行政区划合法性。',
  },
  {
    name: 'Markdown 链接',
    pattern: String.raw`\[([^\]]+)\]\(([^)\s]+)\)`,
    flags: 'g',
    text: '看 [Utiny](https://example.com) 和 [文档](/docs)',
    note: '组 1 是链接文字，组 2 是地址，适合练习替换。',
  },
  {
    name: '重复单词',
    pattern: String.raw`\b(\w+)\s+\1\b`,
    flags: 'gi',
    text: 'This is is a test. the the result is fine.',
    note: '反向引用 \\1 找出连续重复的单词，可替换为 $1 去重。',
  },
  {
    name: 'HTML 标签',
    pattern: String.raw`<(?<tag>[a-z][\w-]*)\b[^>]*>|</\k<tag>>`,
    flags: 'gi',
    text: '<div class="box"><p>你好</p></div>',
    note: '演示命名组与反向引用；解析真实 HTML 请用 DOM。',
  },
];
