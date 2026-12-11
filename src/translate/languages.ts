import type { LanguageCode, LanguageMeta } from './types';

/** 语言表：一份数据同时供下拉框、三个免费接口和大模型提示词使用 */
export const LANGUAGES: LanguageMeta[] = [
  { code: 'auto', label: '自动检测', native: 'Auto detect', tts: '', google: 'auto', mymemory: 'autodetect', libre: 'auto', llm: 'the source language' },
  { code: 'zh-CN', label: '简体中文', native: '简体中文', tts: 'zh-CN', google: 'zh-CN', mymemory: 'zh-CN', libre: 'zh', llm: 'Simplified Chinese' },
  { code: 'zh-TW', label: '繁體中文', native: '繁體中文', tts: 'zh-TW', google: 'zh-TW', mymemory: 'zh-TW', libre: 'zh', llm: 'Traditional Chinese' },
  { code: 'en', label: '英语', native: 'English', tts: 'en-US', google: 'en', mymemory: 'en', libre: 'en', llm: 'English' },
  { code: 'ja', label: '日语', native: '日本語', tts: 'ja-JP', google: 'ja', mymemory: 'ja', libre: 'ja', llm: 'Japanese' },
  { code: 'ko', label: '韩语', native: '한국어', tts: 'ko-KR', google: 'ko', mymemory: 'ko', libre: 'ko', llm: 'Korean' },
  { code: 'fr', label: '法语', native: 'Français', tts: 'fr-FR', google: 'fr', mymemory: 'fr', libre: 'fr', llm: 'French' },
  { code: 'de', label: '德语', native: 'Deutsch', tts: 'de-DE', google: 'de', mymemory: 'de', libre: 'de', llm: 'German' },
  { code: 'es', label: '西班牙语', native: 'Español', tts: 'es-ES', google: 'es', mymemory: 'es', libre: 'es', llm: 'Spanish' },
  { code: 'it', label: '意大利语', native: 'Italiano', tts: 'it-IT', google: 'it', mymemory: 'it', libre: 'it', llm: 'Italian' },
  { code: 'pt', label: '葡萄牙语', native: 'Português', tts: 'pt-BR', google: 'pt', mymemory: 'pt', libre: 'pt', llm: 'Portuguese' },
  { code: 'ru', label: '俄语', native: 'Русский', tts: 'ru-RU', google: 'ru', mymemory: 'ru', libre: 'ru', llm: 'Russian' },
  { code: 'uk', label: '乌克兰语', native: 'Українська', tts: 'uk-UA', google: 'uk', mymemory: 'uk', libre: 'uk', llm: 'Ukrainian' },
  { code: 'ar', label: '阿拉伯语', native: 'العربية', tts: 'ar-SA', google: 'ar', mymemory: 'ar', libre: 'ar', llm: 'Arabic' },
  { code: 'th', label: '泰语', native: 'ไทย', tts: 'th-TH', google: 'th', mymemory: 'th', libre: 'th', llm: 'Thai' },
  { code: 'vi', label: '越南语', native: 'Tiếng Việt', tts: 'vi-VN', google: 'vi', mymemory: 'vi', libre: 'vi', llm: 'Vietnamese' },
  { code: 'hi', label: '印地语', native: 'हिन्दी', tts: 'hi-IN', google: 'hi', mymemory: 'hi', libre: 'hi', llm: 'Hindi' },
  { code: 'id', label: '印尼语', native: 'Bahasa Indonesia', tts: 'id-ID', google: 'id', mymemory: 'id', libre: 'id', llm: 'Indonesian' },
  { code: 'tr', label: '土耳其语', native: 'Türkçe', tts: 'tr-TR', google: 'tr', mymemory: 'tr', libre: 'tr', llm: 'Turkish' },
  { code: 'nl', label: '荷兰语', native: 'Nederlands', tts: 'nl-NL', google: 'nl', mymemory: 'nl', libre: 'nl', llm: 'Dutch' },
  { code: 'pl', label: '波兰语', native: 'Polski', tts: 'pl-PL', google: 'pl', mymemory: 'pl', libre: 'pl', llm: 'Polish' },
  { code: 'sv', label: '瑞典语', native: 'Svenska', tts: 'sv-SE', google: 'sv', mymemory: 'sv', libre: 'sv', llm: 'Swedish' },
  { code: 'el', label: '希腊语', native: 'Ελληνικά', tts: 'el-GR', google: 'el', mymemory: 'el', libre: 'el', llm: 'Greek' },
  { code: 'he', label: '希伯来语', native: 'עברית', tts: 'he-IL', google: 'iw', mymemory: 'he', libre: 'he', llm: 'Hebrew' },
];

const LANG_MAP = new Map<LanguageCode, LanguageMeta>(LANGUAGES.map((item) => [item.code, item]));

export const getLanguage = (code: LanguageCode): LanguageMeta | undefined => LANG_MAP.get(code);

export const languageLabel = (code: LanguageCode): string => LANG_MAP.get(code)?.label ?? code;

/** 目标语言不能是 auto / 与源语言相同 */
export const TARGET_LANGUAGES = LANGUAGES.filter((item) => item.code !== 'auto');
export const SOURCE_LANGUAGES = LANGUAGES;

export interface LanguageDetection {
  code: LanguageCode;
  label: string;
  confidence: number;
}

// ── 本地语种检测：脚本范围优先，拉丁语系用词频打分 ─────────────────

const HAN = /[\u3400-\u4dbf\u4e00-\u9fff]/g;
const KANA = /[\u3040-\u30ff]/g;
const HANGUL = /[\uac00-\ud7af\u1100-\u11ff]/g;
const CYRILLIC = /[\u0400-\u04ff]/g;
const ARABIC = /[\u0600-\u06ff]/g;
const HEBREW = /[\u0590-\u05ff]/g;
const DEVANAGARI = /[\u0900-\u097f]/g;
const THAI = /[\u0e00-\u0e7f]/g;
const GREEK = /[\u0370-\u03ff]/g;
const LATIN = /[A-Za-zÀ-ÿ]/g;

const TRADITIONAL = /[這為說時會來對開關點買賣東車馬鳥魚無與臺國體發見裡]{1}/g;
const SIMPLIFIED = /[这为说时会来对开关点买卖东车马鸟鱼无与台国体发见里]{1}/g;

const STOPWORDS: Record<Exclude<LanguageCode, 'auto'>, string[]> = {
  'zh-CN': [], 'zh-TW': [], ja: [], ko: [], ru: [], uk: [], ar: [], th: [], vi: [], hi: [], el: [], he: [],
  en: 'the be to of and a in that have i it for not on with he as you do at this but his by from they we say her she or an will my one all would there their what so up out if about who get which go me hello world test please thank how are can need want make use just like know time work'.split(' '),
  fr: 'le la les de des du et est que qui un une dans pour sur au aux avec ne pas ce cette je tu il elle nous vous ils ont sont plus mais où très bon merci bonjour monde comment ça va bien tout'.split(' '),
  de: 'der die das den dem des ein eine und ist sind nicht ich du er sie es wir ihr mit für auf im am zu vom als auch aber danke bitte'.split(' '),
  es: 'el la los las de del y en que un una por para con no se su es son como más pero mi tú hola gracias favor'.split(' '),
  it: 'il lo la gli le di a da in con per che non un una sono è e questo mi ti si grazie per favore'.split(' '),
  pt: 'o a os as de do da dos das e em para com não que um uma se na no mais mas como meu você obrigado por favor'.split(' '),
  nl: 'de het een en van in op te dat die niet ik je hij zij wij jullie met voor als maar zo dank je'.split(' '),
  pl: 'i w na do z że nie się jak jest to a o przez mi my pan dziękuję proszę'.split(' '),
  sv: 'och i att det som är på för med en ett av till om inte du han hon vi ni de den tack'.split(' '),
  tr: 've bir için bu ile olarak ama değil ben sen o biz siz onlar çok daha en gibi ise merhaba lütfen'.split(' '),
  id: 'dan yang di ke dari untuk dengan tidak ini itu saya kamu mereka adalah pada terima kasih tolong'.split(' '),
};

const DIACRITICS: Array<[RegExp, LanguageCode, number]> = [
  [/ß|ä|ö|ü|Ä|Ö|Ü/g, 'de', 2],
  [/ñ|¿|¡/g, 'es', 3],
  [/ã|õ|ê/g, 'pt', 2],
  [/ç|œ|ë|ï/g, 'fr', 1],
  [/ø|å|æ/g, 'sv', 1],
  [/ğ|ş|ı|İ/g, 'tr', 3],
  [/ą|ę|ż|ł|ś/g, 'pl', 3],
];

function count(pattern: RegExp, text: string): number {
  return text.match(pattern)?.length ?? 0;
}

function normalizeLatin(word: string): string {
  return word.toLowerCase().replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '');
}

/** 返回 null 表示样本太少无法确定；confidence 是相对置信度，不是概率 */
export function detectLanguage(text: string): LanguageDetection | null {
  const sample = text.trim().slice(0, 4000);
  if (!sample || !/[\p{L}]/u.test(sample)) return null;

  const han = count(HAN, sample);
  const kana = count(KANA, sample);
  const hangul = count(HANGUL, sample);
  const cyrillic = count(CYRILLIC, sample);
  const arabic = count(ARABIC, sample);
  const hebrew = count(HEBREW, sample);
  const devanagari = count(DEVANAGARI, sample);
  const thai = count(THAI, sample);
  const greek = count(GREEK, sample);
  const latin = count(LATIN, sample);

  if (kana > 0 || (han > 0 && kana > han * 0.15)) return { code: 'ja', label: languageLabel('ja'), confidence: 0.99 };
  if (hangul > 0) return { code: 'ko', label: languageLabel('ko'), confidence: 0.99 };
  if (han > 0 && han >= latin * 0.3) {
    const traditional = count(TRADITIONAL, sample);
    const simplified = count(SIMPLIFIED, sample);
    const code: LanguageCode = traditional > simplified ? 'zh-TW' : 'zh-CN';
    return { code, label: languageLabel(code), confidence: 0.95 };
  }
  if (arabic > latin) return { code: 'ar', label: languageLabel('ar'), confidence: 0.95 };
  if (hebrew > latin) return { code: 'he', label: languageLabel('he'), confidence: 0.95 };
  if (devanagari > latin) return { code: 'hi', label: languageLabel('hi'), confidence: 0.95 };
  if (thai > latin) return { code: 'th', label: languageLabel('th'), confidence: 0.95 };
  if (greek > latin) return { code: 'el', label: languageLabel('el'), confidence: 0.95 };
  if (cyrillic > latin) {
    const code: LanguageCode = /[іїєґ]/i.test(sample) ? 'uk' : 'ru';
    return { code, label: languageLabel(code), confidence: 0.9 };
  }

  const words = (sample.toLowerCase().match(/[\p{L}À-ÿ]+/gu) ?? []).map(normalizeLatin).filter(Boolean);
  if (!words.length) return null;

  const scores = new Map<LanguageCode, number>();
  for (const word of words) {
    for (const lang of Object.keys(STOPWORDS) as Array<Exclude<LanguageCode, 'auto'>>) {
      if (STOPWORDS[lang].includes(word)) scores.set(lang, (scores.get(lang) ?? 0) + 1);
    }
  }
  for (const [pattern, lang, weight] of DIACRITICS) {
    const hits = count(pattern, sample);
    if (hits) scores.set(lang, (scores.get(lang) ?? 0) + hits * weight);
  }

  let best: LanguageCode = 'en';
  let bestScore = 0;
  let total = 0;
  for (const [lang, score] of scores) {
    total += score;
    if (score > bestScore) {
      best = lang;
      bestScore = score;
    }
  }
  if (bestScore === 0) return null;
  return { code: best, label: languageLabel(best), confidence: Math.min(0.98, bestScore / Math.max(total, 1)) };
}
