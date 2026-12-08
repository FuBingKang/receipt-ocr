export interface FieldResult<T> {
  value: T;
  /** 0-1，用于 UI 高亮低置信字段 */
  confidence: number;
  /** 命中的依据，便于调规则时排查 */
  source: string;
}

export interface ItemLine {
  name: string;
  qty?: number;
  unitPrice?: number;
  amount: number;
}

export interface ReceiptResult {
  merchant: FieldResult<string> | null;
  date: FieldResult<string> | null;
  time: string | null;
  ticketNo: FieldResult<string> | null;
  total: FieldResult<number> | null;
  tax: FieldResult<number> | null;
  items: ItemLine[];
  /** 附加费（餐位费/打包费/配送费等），单独列，避免和商品混淆 */
  charges: ItemLine[];
  /** 明细求和，用于和 total 交叉校验 */
  itemSum: number;
  chargeSum: number;
  /** 按行重组后的原始文本，校对界面要展示它 */
  rawRows: string[];
  warnings: string[];
}
