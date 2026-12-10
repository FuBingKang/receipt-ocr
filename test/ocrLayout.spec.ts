/**
 * OCR 版面还原 / 结构化字段溯源纯函数层回归测试
 *
 * 断言围绕两条底线：
 *   1. 几何计算要稳——并集包围盒、轴对齐矩形、稳定配色不能因脏数据崩溃或除零。
 *   2. 溯源要如实——bbox 优先于原文、日期与时间共用命中行、匹配不到就返回 none，
 *      绝不能把字段编造到不相干的 OCR 行上。
 *
 * 夹具复用 extract/v2/pipeline 从三张真票 OCR 行抽取出的 ReceiptV2（自带 source_bbox），
 * 再辅以 emptyReceiptV2() + 定点覆盖的小夹具覆盖分支，不自行拼装复杂 schema。
 */
import { describe, expect, it } from 'vitest';
import type { OcrLine } from '../src/ocr/client';
import { extractReceiptV2 } from '../src/extract/v2/pipeline';
import { projectReceipt } from '../src/schema/projection';
import { emptyReceiptV2, type BBox, type ReceiptV2 } from '../src/schema/v2';
import {
  bboxToRect,
  buildFieldMatches,
  colorForLine,
  fieldLabelsByLine,
  FIELD_KEYS,
  FIELD_LABELS,
  layoutBounds,
  type FieldKey,
  type FieldMatch,
} from '../src/visual/ocrLayout';
import { ARABICA, ZORBA } from './fixtures/receipts';

// ---- 夹具工厂：只造坐标与单个 Field，契约骨架一律来自 emptyReceiptV2 ----

const box = (x: number, y: number, w = 100, h = 22): BBox => [
  [x, y],
  [x + w, y],
  [x + w, y + h],
  [x, y + h],
];

const ocrLine = (text: string, x: number, y: number, w = 100, h = 22): OcrLine => ({
  text,
  confidence: 0.9,
  box: box(x, y, w, h),
});

const fieldOf = (value: string, source: string, source_bbox?: BBox) => ({
  value,
  confidence: 0.9,
  source,
  ...(source_bbox ? { source_bbox } : {}),
});

const receiptOf = (overrides: Partial<ReceiptV2>): ReceiptV2 => ({
  ...emptyReceiptV2(),
  ...overrides,
});

const fieldOfMatch = (matches: FieldMatch[], field: FieldKey): FieldMatch => {
  const found = matches.find((m) => m.field === field);
  if (!found) throw new Error(`missing field match: ${field}`);
  return found;
};

// ---- bboxToRect ----

describe('bboxToRect：四点多边形归一化', () => {
  it('轴对齐四边形算出正确的矩形几何量', () => {
    const rect = bboxToRect([
      [10, 20],
      [50, 20],
      [50, 40],
      [10, 40],
    ]);
    expect(rect).toEqual({
      left: 10,
      top: 20,
      right: 50,
      bottom: 40,
      width: 40,
      height: 20,
      area: 800,
      cx: 30,
      cy: 30,
    });
  });

  it('旋转/斜置多边形取坐标轴外接矩形', () => {
    const rect = bboxToRect([
      [5, 10],
      [15, 0],
      [25, 10],
      [15, 20],
    ]);
    expect(rect).not.toBeNull();
    expect(rect!.left).toBe(5);
    expect(rect!.right).toBe(25);
    expect(rect!.top).toBe(0);
    expect(rect!.bottom).toBe(20);
    expect(rect!.width).toBe(20);
    expect(rect!.height).toBe(20);
    expect(rect!.cx).toBe(15);
    expect(rect!.cy).toBe(10);
  });

  it('少于 3 个点、空框、null / undefined 都返回 null', () => {
    expect(bboxToRect(null)).toBeNull();
    expect(bboxToRect(undefined)).toBeNull();
    expect(bboxToRect([] as unknown as BBox)).toBeNull();
    expect(
      bboxToRect([
        [0, 0],
        [1, 1],
      ] as unknown as BBox),
    ).toBeNull();
  });

  it('含 NaN / Infinity / 空点时返回 null，不传播脏坐标', () => {
    expect(
      bboxToRect([
        [0, 0],
        [NaN, 1],
        [2, 2],
      ] as unknown as BBox),
    ).toBeNull();
    expect(
      bboxToRect([
        [0, 0],
        [Infinity, 1],
        [2, 2],
      ] as unknown as BBox),
    ).toBeNull();
    expect(
      bboxToRect([
        [0, 0],
        [null, 1],
        [2, 2],
      ] as unknown as BBox),
    ).toBeNull();
  });

  it('三点三角形与零宽/零高不抛错，尺寸被夹到 0', () => {
    const tri = bboxToRect([
      [0, 0],
      [10, 0],
      [5, 10],
    ]);
    expect(tri!.width).toBe(10);
    expect(tri!.height).toBe(10);

    expect(() =>
      bboxToRect([
        [5, 5],
        [5, 5],
        [5, 5],
      ]),
    ).not.toThrow();
    const flat = bboxToRect([
      [5, 5],
      [5, 5],
      [5, 5],
    ])!;
    expect(flat.width).toBe(0);
    expect(flat.height).toBe(0);
    expect(flat.area).toBe(0);
    expect(Number.isFinite(flat.cx)).toBe(true);
    expect(Number.isFinite(flat.cy)).toBe(true);
  });
});

// ---- layoutBounds ----

describe('layoutBounds：并集包围盒', () => {
  it('多行的 min / width / height 取所有 bbox 的并集', () => {
    const bounds = layoutBounds([
      ocrLine('A', 20, 30, 100, 22),
      ocrLine('B', 200, 10, 100, 22),
      ocrLine('C', 50, 60, 40, 10),
    ]);
    expect(bounds).toEqual({ minX: 20, minY: 10, width: 280, height: 60 });
  });

  it('空数组返回 null', () => {
    expect(layoutBounds([])).toBeNull();
  });

  it('全部 bbox 非法时返回 null', () => {
    const lines: OcrLine[] = [
      { ...ocrLine('x', 0, 0), box: [[0, 0], [1, 1]] as unknown as BBox },
      { ...ocrLine('y', 0, 0), box: [[0, 0], [NaN, 1], [2, 2]] as unknown as BBox },
    ];
    expect(layoutBounds(lines)).toBeNull();
  });

  it('单行零尺寸仍保证宽高至少为 1，杜绝除零', () => {
    const line: OcrLine = {
      ...ocrLine('点', 0, 0),
      box: [
        [5, 5],
        [5, 5],
        [5, 5],
      ],
    };
    expect(layoutBounds([line])).toEqual({ minX: 5, minY: 5, width: 1, height: 1 });
  });
});

// ---- colorForLine ----

describe('colorForLine：稳定配色', () => {
  it('同一 index 颜色稳定，不同合法 index 颜色不同', () => {
    expect(colorForLine(3)).toBe(colorForLine(3));
    expect(colorForLine(0)).not.toBe(colorForLine(1));
    expect(colorForLine(10)).toBe(colorForLine(0)); // 调色板循环
  });

  it('负数 / 小数 / NaN / Infinity 不越界不抛错，回落到首色', () => {
    for (const bad of [-1, -99, 2.7, NaN, Infinity, -Infinity]) {
      expect(() => colorForLine(bad)).not.toThrow();
      expect(colorForLine(bad)).toBe(colorForLine(0));
      expect(colorForLine(bad)).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  it('FIELD_KEYS / FIELD_LABELS 覆盖 6 个展示字段', () => {
    expect(FIELD_KEYS).toHaveLength(6);
    for (const key of FIELD_KEYS) expect(FIELD_LABELS[key]).toBeTruthy();
  });
});

// ---- buildFieldMatches ----

describe('buildFieldMatches：真实小票的字段溯源', () => {
  it('receipt 为 null 时 6 字段全部 none 且行列表为空（不编造）', () => {
    const matches = buildFieldMatches(ARABICA, null);
    expect(matches).toHaveLength(6);
    expect(matches.map((m) => m.field)).toEqual([...FIELD_KEYS]);
    for (const m of matches) {
      expect(m.basis).toBe('none');
      expect(m.lineIndices).toEqual([]);
      expect(m.color).toBeNull();
      expect(m.note).toBe('未定位到票面原文');
    }
  });

  it('% Arabica：bbox 命中商户/单号，date 与 time 共用同一行，金额退到数值行', () => {
    const receipt = extractReceiptV2(ARABICA);
    const matches = buildFieldMatches(ARABICA, receipt);
    const shop = fieldOfMatch(matches, 'shop');
    const serialNo = fieldOfMatch(matches, 'serialNo');
    const date = fieldOfMatch(matches, 'date');
    const time = fieldOfMatch(matches, 'time');
    const mall = fieldOfMatch(matches, 'mall');
    const amount = fieldOfMatch(matches, 'amount');

    // 商户 / 单号有 source_bbox，按 bbox 命中原始行
    expect(shop).toMatchObject({ basis: 'bbox', lineIndices: [0] });
    expect(shop.source).toBe(receipt.merchant!.source);
    expect(serialNo).toMatchObject({ basis: 'bbox', lineIndices: [9] });

    // 日期与时间都来自 transaction_at，必须是同一行、同一依据、同一颜色
    expect(date.lineIndices).toEqual([8]);
    expect(time.lineIndices).toEqual([8]);
    expect(time.basis).toBe(date.basis);
    expect(time.source).toBe(date.source);
    expect(time.color).toBe(date.color);
    expect(ARABICA[8].text).toContain('2026-11-12');

    // 商场为派生字段，靠地址原文命中
    expect(mall).toMatchObject({ basis: 'text', lineIndices: [25], source: '前滩太古里' });
    expect(ARABICA[25].text).toContain('前滩太古里');

    // totals 无 bbox 且明细金额(141/-15)不等于 126 → 退到数值相等的行
    expect(amount.basis).toBe('text');
    expect(amount.lineIndices.length).toBeGreaterThan(0);
    for (const index of amount.lineIndices) expect(ARABICA[index].text).toContain('126');
  });

  it('ZORBA：金额与带框明细相等时按 bbox 命中明细所在的行', () => {
    const receipt = extractReceiptV2(ZORBA);
    const amount = fieldOfMatch(buildFieldMatches(ZORBA, receipt), 'amount');
    expect(amount.basis).toBe('bbox');
    expect(amount.lineIndices.length).toBeGreaterThan(0);
    // 命中「157 / x1 / 原价」这一整行外接框覆盖的 cell（下标 10~12）
    expect(amount.lineIndices.every((i) => i >= 10 && i <= 12)).toBe(true);
    expect(amount.color).not.toBeNull();
    expect(amount.note).toContain('bbox');
  });
});

describe('buildFieldMatches：映射分支与防误匹配', () => {
  it('bbox 命中优先于 source 文本命中', () => {
    const lines = [ocrLine('无关店', 0, 0), ocrLine('目标店', 0, 100)];
    // bbox 指向行 0；source 文本「目标店」只会命中行 1
    const receipt = receiptOf({ merchant: fieldOf('目标店', '目标店', box(0, 0)) });
    const shop = fieldOfMatch(buildFieldMatches(lines, receipt), 'shop');
    expect(shop.basis).toBe('bbox');
    expect(shop.lineIndices).toEqual([0]);
    expect(shop.lineIndices).not.toContain(1);
  });

  it('source_bbox 缺失但 source 原文能在 OCR 行找到时 basis 为 text', () => {
    const lines = [ocrLine('无关店', 0, 0), ocrLine('目标店', 0, 100)];
    const receipt = receiptOf({ merchant: fieldOf('目标店', '目标店') });
    const shop = fieldOfMatch(buildFieldMatches(lines, receipt), 'shop');
    expect(shop.basis).toBe('text');
    expect(shop.lineIndices).toEqual([1]);
    expect(shop.note).toContain('原文');
    expect(shop.color).not.toBeNull();
  });

  it('商场派生自店名、票面无商场原文时复用商户的 bbox 映射', () => {
    const lines = [ocrLine('某某店', 0, 0)];
    const receipt = receiptOf({
      // 投影会从店名派生出「国金中心」，但 OCR 行文本被压成「某某店」，原文匹配必然落空
      merchant: fieldOf('国金中心店', 'head#0 | 某某店', box(0, 0)),
    });
    expect(projectReceipt(receipt).mall).toBe('国金中心');
    const mall = fieldOfMatch(buildFieldMatches(lines, receipt), 'mall');
    expect(mall.source).toBe('国金中心');
    expect(mall.basis).toBe('bbox');
    expect(mall.lineIndices).toEqual([0]);
  });

  it('商场派生成功但票面完全找不到时 basis=none、note 明确', () => {
    const lines = [ocrLine('普通店铺', 0, 0)];
    const receipt = receiptOf({
      merchant: fieldOf('普通店铺', '普通店铺', box(0, 0)),
      extras: { address: '国金中心' },
    });
    expect(projectReceipt(receipt).mall).toBe('国金中心');
    const mall = fieldOfMatch(buildFieldMatches(lines, receipt), 'mall');
    expect(mall.source).toBe('国金中心');
    expect(mall.basis).toBe('none');
    expect(mall.lineIndices).toEqual([]);
    expect(mall.note).toBe('未定位到票面原文');
    expect(mall.color).toBeNull();
  });

  it('金额从金额相等的 line_items 的 source_bbox 命中', () => {
    const lines = [ocrLine('商品', 0, 0), ocrLine('88.00', 0, 100)];
    const receipt = receiptOf({
      line_items: [
        {
          type: 'goods',
          name: '商品',
          amount: 88,
          confidence: 0.9,
          source: '商品 88.00',
          source_bbox: box(0, 100),
        },
      ],
      totals: { original: 88, paid: 88 },
    });
    const amount = fieldOfMatch(buildFieldMatches(lines, receipt), 'amount');
    expect(amount.basis).toBe('bbox');
    expect(amount.lineIndices).toEqual([1]);
  });

  it('没有带框明细时退到金额数值相等的文本行', () => {
    const lines = [ocrLine('商品', 0, 0), ocrLine('88.00', 0, 100)];
    const receipt = receiptOf({ totals: { original: 88, paid: 88 } });
    const amount = fieldOfMatch(buildFieldMatches(lines, receipt), 'amount');
    expect(amount.basis).toBe('text');
    expect(amount.lineIndices).toEqual([1]);
    expect(amount.note).toContain('原文');
  });

  it('bbox 完全不相交且原文不存在时不把字段匹配到无关行', () => {
    const lines = [
      ocrLine('店铺甲', 0, 0),
      ocrLine('日期乙', 0, 100),
      ocrLine('单号丙', 0, 200),
      ocrLine('金额丁', 0, 300),
    ];
    const far = box(0, 1000); // 与所有行都不相交
    const receipt = receiptOf({
      merchant: fieldOf('某某店', '火星文字', far),
      transaction_at: fieldOf('2026-01-01T10:00:00', '不存在的日期', far),
      order_no: fieldOf('XYZ', '不存在的单号', far),
      totals: { paid: 999.99 },
    });
    const matches = buildFieldMatches(lines, receipt);
    for (const m of matches) {
      expect(m.basis, m.field).toBe('none');
      expect(m.lineIndices, m.field).toEqual([]);
      expect(m.color, m.field).toBeNull();
    }
  });
});

// ---- fieldLabelsByLine ----

describe('fieldLabelsByLine：行下标反查字段', () => {
  it('同一行命中多个字段时标签完整且不重复，未命中行不出现', () => {
    const matches = buildFieldMatches(ARABICA, extractReceiptV2(ARABICA));
    const labels = fieldLabelsByLine(matches);
    expect(labels[8]).toEqual(['date', 'time']);
    expect(labels[0]).toEqual(['shop']);
    expect(labels[9]).toEqual(['serialNo']);
    expect(labels[25]).toEqual(['mall']);
    expect(labels[27]).toEqual(['amount']);
    expect(labels[1]).toBeUndefined();
  });

  it('同一字段的重复行下标被去重', () => {
    const dup = (field: FieldKey, lineIndices: number[]): FieldMatch => ({
      field,
      lineIndices,
      source: 'x',
      basis: 'text',
      note: '',
      color: '#000000',
    });
    const labels = fieldLabelsByLine([dup('shop', [3, 3]), dup('date', [3]), dup('amount', [7])]);
    expect(labels[3]).toEqual(['shop', 'date']);
    expect(labels[7]).toEqual(['amount']);
    expect(Object.keys(labels).sort()).toEqual(['3', '7']);
  });
});
