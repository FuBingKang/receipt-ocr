/**
 * 商户模板记忆（IndexedDB）
 *
 * 纯前端方案唯一能"越用越准"的抓手：
 * 同一个商户第二次上传时，套用上次人工修正过的商户全名、附加费清单、合计锚点。
 *
 * 不存金额和日期——那些每次都变，存了反而会误导。
 */

export interface MerchantTemplate {
  /** 归一化后的商户 key，见 templateKey() */
  key: string;
  /** 人工确认过的商户全名，下次直接复用 */
  merchant: string;
  /** 该商户的附加费名称，如 ['餐位费', '打包费'] */
  chargeNames: string[];
  /** 上次命中的合计锚点，用于调规则时排查 */
  totalAnchor?: string;
  updatedAt: number;
  /** 模板被自动套用的次数，只增不减 */
  hits: number;
}

export interface TemplateInput {
  merchant: string;
  chargeNames?: string[];
  totalAnchor?: string;
  /** 显式传入才改命中次数；不传时保留数据库里的旧值 */
  hits?: number;
}

const DB_NAME = 'receipt-ocr';
const STORE = 'merchant_templates';
const VERSION = 1;

/**
 * 归一化商户名做 key：
 * 全角转半角、去掉括号/分隔符字符本身（保留里面的分店名）、去空格、转大写。
 * 这样"永辉超市（中关村店）"和"永辉超市 中关村店"命中同一条模板，
 * 但"中关村店"和"五道口店"不会混成一条——分店名要留着，否则复用的商户名就错了。
 */
export function templateKey(merchant: string): string {
  return merchant
    .replace(/[\uFF01-\uFF5E]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[()[\]{}【】「」『』<>《》·•\-_/\\,，。.、:：;；!！?？"'“”‘’]/g, '')
    .replace(/\s/g, '')
    .toUpperCase();
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB 打开失败'));
  });
}

function tx<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(STORE, mode);
        const req = run(t.objectStore(STORE));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error('IndexedDB 操作失败'));
        t.oncomplete = () => db.close();
      }),
  );
}

/**
 * 把已有记录与本次输入合并成待写入的完整记录。
 * 抽成纯函数便于单测：重新「记住这个商户」不该把累计命中次数清零，
 * 只有 bumpHits() 显式传入 hits 时才递增。
 */
export function mergeTemplate(
  existing: MerchantTemplate | null | undefined,
  input: TemplateInput,
  now: number = Date.now(),
): MerchantTemplate {
  return {
    key: templateKey(input.merchant),
    merchant: input.merchant.trim(),
    chargeNames: input.chargeNames ?? existing?.chargeNames ?? [],
    totalAnchor: input.totalAnchor ?? existing?.totalAnchor,
    updatedAt: now,
    hits: input.hits ?? existing?.hits ?? 0,
  };
}

export async function getTemplate(merchant: string): Promise<MerchantTemplate | null> {
  const key = templateKey(merchant);
  if (!key) return null;
  try {
    const hit = await tx<MerchantTemplate | undefined>('readonly', (s) => s.get(key));
    return hit ?? null;
  } catch {
    // 隐私模式 / 禁用存储时静默降级，模板只是加速项，不能挡住主流程
    return null;
  }
}

export async function saveTemplate(input: TemplateInput): Promise<MerchantTemplate | null> {
  const key = templateKey(input.merchant);
  if (!key) return null;

  try {
    // 读和写放在同一个事务里：先取旧记录再合并，避免把 hits 覆盖成 0，
    // 也避免"读到旧值 → 写回"之间被别的写入插队。
    const db = await openDb();
    return await new Promise<MerchantTemplate>((resolve, reject) => {
      const t = db.transaction(STORE, 'readwrite');
      const store = t.objectStore(STORE);
      let record: MerchantTemplate | null = null;
      const getReq = store.get(key);
      getReq.onsuccess = () => {
        record = mergeTemplate(getReq.result as MerchantTemplate | undefined, input);
        store.put(record);
      };
      getReq.onerror = () => reject(getReq.error ?? new Error('IndexedDB 读取失败'));
      t.oncomplete = () => {
        db.close();
        if (record) resolve(record);
        else reject(new Error('IndexedDB 写入未完成'));
      };
      const fail = () => {
        db.close();
        reject(t.error ?? new Error('IndexedDB 写入失败'));
      };
      t.onerror = fail;
      t.onabort = fail;
    });
  } catch {
    // 存储不可用时不挡主流程
    return null;
  }
}

export async function bumpHits(t: MerchantTemplate): Promise<void> {
  await saveTemplate({ ...t, hits: t.hits + 1 });
}

export async function listTemplates(): Promise<MerchantTemplate[]> {
  try {
    const all = await tx<MerchantTemplate[]>('readonly', (s) => s.getAll());
    return (all ?? []).sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return [];
  }
}
