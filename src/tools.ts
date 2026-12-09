/** 工具注册中心：新增工具时只需在这里加一条，导航、首页卡片、路由会自动带上 */
export type ToolGroup = '开发辅助' | '视觉工具' | '效率工具';

export interface ToolMeta {
  id: string;
  name: string;
  /** 卡片角标，用短字符代替图标，保持轻量 */
  mark: string;
  description: string;
  path: string;
  group: ToolGroup;
  status: 'ready' | 'soon';
  features: string[];
}

export const TOOLS: ToolMeta[] = [
  {
    id: 'json',
    name: 'JSON 工具',
    mark: '{}',
    description: '格式化、压缩、校验，一眼定位语法错误。',
    path: '/json',
    group: '开发辅助',
    status: 'soon',
    features: ['缩进格式化与一键压缩', '语法校验与错误定位', '大文本折叠预览'],
  },
  {
    id: 'diff',
    name: '代码对比',
    mark: '≠',
    description: '两段文本逐行比对，差异高亮。',
    path: '/diff',
    group: '开发辅助',
    status: 'soon',
    features: ['逐行 / 逐词差异高亮', '左右并排与统一视图切换', '忽略空白与大小写'],
  },
  {
    id: 'timestamp',
    name: '时间戳转换',
    mark: 'T',
    description: '时间与时间戳互转，多时区对照。',
    path: '/timestamp',
    group: '开发辅助',
    status: 'soon',
    features: ['秒 / 毫秒时间戳互转', 'UTC 与本地时区对照', '常用时区快捷切换'],
  },
  {
    id: 'color',
    name: '配色工具',
    mark: '#',
    description: '色值转换、配色预览与渐变生成。',
    path: '/color',
    group: '视觉工具',
    status: 'soon',
    features: ['HEX / RGB / HSL 互转', '调色板与对比度检查', 'CSS 渐变代码生成'],
  },
  {
    id: 'regex',
    name: '正则测试',
    mark: '.*',
    description: '实时匹配、替换与分组捕获查看。',
    path: '/regex',
    group: '开发辅助',
    status: 'soon',
    features: ['实时匹配高亮', '分组捕获结果列表', 'flags 开关与替换预览'],
  },
  {
    id: 'receipt-ocr',
    name: '小票 OCR 解析',
    mark: 'R',
    description: '上传小票图片，本地识别并结构化提取金额与商品。',
    path: '/receipt-ocr',
    group: '效率工具',
    status: 'ready',
    features: ['图片不出本机，浏览器端识别', '商户 / 日期 / 合计 / 明细结构化提取', '人工校对后导出 CSV / JSON'],
  },
];

export const TOOL_GROUPS: ToolGroup[] = ['开发辅助', '视觉工具', '效率工具'];

export const getTool = (id: string | undefined): ToolMeta | undefined =>
  TOOLS.find((tool) => tool.id === id);

export const isReady = (tool: ToolMeta): boolean => tool.status === 'ready';
