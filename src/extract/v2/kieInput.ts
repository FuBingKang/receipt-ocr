/**
 * KIE 结构化入参契约（P0-4，架构评审 §4.2）
 *
 * 缺口不是「缺能力」而是「缺序列化」：layout.ts 早已产出 bbox / confidence /
 * reading order / section / 列语义，只是 extractReceiptV2Async 只把 raw_rows
 * （重组后的纯文本 string[]）交给兜底。本文件提供一个纯函数投影层：
 *   buildLayout(lines) → KieInput
 * 不动 buildLayout、不动 parseReceiptV2 出口。
 *
 * ★ 隐私红线：image 只有元数据，结构上没有任何像素 / image / data 字段，
 *   KieInput 可整体跨 postMessage / HTTP 传输而不带原图。
 *
 * ★ 坐标系：所有 bbox 均为「矫正后坐标系」（preprocess.ts:418-419），
 *   与 OcrLine.box / Field.source_bbox 语义一致。
 */
import type { OcrLine } from '../../ocr/client';
import { MAIN_SCAN_PARAMS } from '../../ocr/preprocess';
import type { BBox, ReceiptV2 } from '../../schema/v2';
import { buildLayout, rowBBox, type ColumnInfo, type Layout, type Row, type Section } from './layout';
import type { ColumnKind } from './slots';

export const KIE_INPUT_VERSION = 'kie-input/1.0' as const;

/** 单个 OCR 文本框，与 layout.Cell 一一对应，但保证可 JSON 序列化 */
export interface KieSpan {
  /** 稳定 id：r{rowIndex}s{spanIndex}，供 KieEvidence.span_ids 锚定 */
  id: string;
  /** normalizeLine 后的文本 */
  text: string;
  /** OCR 原文；source 必须由此重建，禁止模型自报 */
  raw: string;
  /** 四点多边形，矫正后坐标系 */
  bbox: [number, number][];
  confidence: number;
  numeric: boolean;
  value: number | null;
  /** → ColumnInfo.index */
  column_index: number | null;
  column_kind: ColumnKind | null;
}

export interface KieRow {
  /** 阅读顺序（yKey 排序后的序号），显式给出，禁止模型自行排序 */
  index: number;
  section: Section;
  bbox: [number, number][];
  /** 行内平均置信度 */
  confidence: number;
  /** 倾斜补偿后的排序键，供跨行备注归属判断 */
  y_key: number;
  /** 仅展示 / 向后兼容，禁止作为唯一输入 */
  text: string;
  /** 按 xc 升序，保留列内顺序 */
  spans: KieSpan[];
}

export interface KieColumn {
  index: number;
  kind: ColumnKind;
  left: number;
  right: number;
  center: number;
  /** 语义来自票面表头 or 数值聚类推断（可信度不同） */
  from_header: boolean;
}

export interface KieBoundaries {
  header_row_index: number;
  summary_start: number;
  payment_start: number;
}

/** 只有元数据，结构上杜绝传原图 */
export interface KieImageMeta {
  width: number;
  height: number;
  skew: number;
  rectified: boolean;
  coordinate_system: 'rectified';
}

export interface KieOcrMeta {
  engine: string;
  det_threshold: number;
  unclip_ratio: number;
  max_side_len: number;
}

export interface KieInput {
  /** 独立协议版本，参与缓存键与灰度 */
  schema_version: typeof KIE_INPUT_VERSION;
  image: KieImageMeta;
  ocr: KieOcrMeta;
  rows: KieRow[];
  columns: KieColumn[];
  boundaries: KieBoundaries;
  /** 本地草稿，供「只补缺失 / 低置信字段」 */
  draft: ReceiptV2;
  /** 向后兼容保留（禁止作为唯一输入） */
  raw_rows: string[];
}

function columnOf(columns: ColumnInfo[], index: number | undefined): ColumnInfo | undefined {
  if (index === undefined) return undefined;
  return columns.find((c) => c.index === index);
}

function buildRow(row: Row, rowIndex: number, layout: Layout): KieRow {
  const sorted = [...row.cells].sort((a, b) => a.xc - b.xc);
  const spans: KieSpan[] = sorted.map((cell, spanIndex) => {
    const col = columnOf(layout.columns, cell.column);
    return {
      id: `r${rowIndex}s${spanIndex}`,
      text: cell.text,
      raw: cell.raw,
      bbox: cell.box as [number, number][],
      confidence: cell.confidence,
      numeric: cell.numeric,
      value: cell.value,
      column_index: cell.column ?? null,
      column_kind: col ? col.kind : null,
    };
  });
  return {
    index: rowIndex,
    section: row.section,
    bbox: rowBBox(row) as [number, number][],
    confidence: row.confidence,
    y_key: row.yKey,
    text: row.text,
    spans,
  };
}

function imageMeta(lines: OcrLine[], layout: Layout): KieImageMeta {
  let width = 0;
  let height = 0;
  for (const line of lines) {
    for (const p of line.box) {
      if (Number.isFinite(p[0])) width = Math.max(width, p[0]);
      if (Number.isFinite(p[1])) height = Math.max(height, p[1]);
    }
  }
  return {
    width: Math.round(width),
    height: Math.round(height),
    skew: layout.skew,
    rectified: true,
    coordinate_system: 'rectified',
  };
}

/**
 * 纯函数：复用 buildLayout(lines)，一次性投影成可序列化结构。
 * lines 与 extractReceiptV2(lines) 用的是同一份 OcrLine[]，
 * 因此对同一输入调用两次结果确定一致；不缓存 Layout 实例。
 */
export function buildKieInput(lines: OcrLine[], draft: ReceiptV2): KieInput {
  const layout = buildLayout(lines);
  const rows: KieRow[] = layout.rows.map((row, i) => buildRow(row, i, layout));
  const columns: KieColumn[] = layout.columns.map((c) => ({
    index: c.index,
    kind: c.kind,
    left: c.left,
    right: c.right,
    center: c.center,
    from_header: c.fromHeader,
  }));
  return {
    schema_version: KIE_INPUT_VERSION,
    image: imageMeta(lines, layout),
    ocr: {
      engine: 'ppocrv5-local',
      det_threshold: MAIN_SCAN_PARAMS.detThreshold,
      unclip_ratio: MAIN_SCAN_PARAMS.unclipRatio,
      max_side_len: MAIN_SCAN_PARAMS.maxSideLen,
    },
    rows,
    columns,
    boundaries: {
      header_row_index: layout.headerRowIndex,
      summary_start: layout.summaryStart,
      payment_start: layout.paymentStart,
    },
    draft,
    raw_rows: layout.rows.map((row) => row.text),
  };
}

/** 供证据校验构建 span_id → KieSpan 索引 */
export function indexSpans(input: KieInput): Map<string, KieSpan> {
  const index = new Map<string, KieSpan>();
  for (const row of input.rows) {
    for (const span of row.spans) index.set(span.id, span);
  }
  return index;
}

/** 由若干 span 的 bbox 生成外接矩形，用作重建后的 source_bbox */
export function evidenceBBox(spans: KieSpan[]): BBox {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const span of spans) {
    for (const p of span.bbox) {
      xs.push(p[0]);
      ys.push(p[1]);
    }
  }
  if (!xs.length || !ys.length) {
    return [
      [0, 0],
      [0, 0],
      [0, 0],
      [0, 0],
    ];
  }
  const left = Math.min(...xs);
  const right = Math.max(...xs);
  const top = Math.min(...ys);
  const bottom = Math.max(...ys);
  return [
    [left, top],
    [right, top],
    [right, bottom],
    [left, bottom],
  ];
}
