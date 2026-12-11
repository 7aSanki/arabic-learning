// Interface language: English, Arabic (RTL) or Japanese. One language at a time,
// everywhere: UI text, numbers, dates, lesson content and pronunciation guides.
import en from './locales/en.js';
import ar from './locales/ar.js';
import ja from './locales/ja.js';

export const DICTS = { en, ar, ja };
export const LANGS = ['en', 'ar', 'ja'];
const LOCALE = { en: 'en', ar: 'ar-EG', ja: 'ja' };

const store = typeof localStorage !== 'undefined' ? localStorage : null;
function detect() {
  const saved = store?.getItem('lang');
  if (LANGS.includes(saved)) return saved;
  const nav = (typeof navigator !== 'undefined' && navigator.language || 'en').slice(0, 2);
  return LANGS.includes(nav) ? nav : 'en';
}
let lang = detect();

export const getLang = () => lang;
export const isRtl = () => lang === 'ar';

export function setLang(next) {
  if (!LANGS.includes(next)) return;
  lang = next;
  store?.setItem('lang', next);
  applyDocument();
}

export function applyDocument() {
  if (typeof document === 'undefined') return;
  const html = document.documentElement;
  html.lang = lang;
  html.dir = isRtl() ? 'rtl' : 'ltr';
  document.title = DICTS[lang].brand;
}

const lookup = (dict, key) => key.split('.').reduce((o, k) => (o == null ? undefined : o[k]), dict);

export const fmtNum = (n) => new Intl.NumberFormat(LOCALE[lang]).format(n);
export const fmtPct = (n) => new Intl.NumberFormat(LOCALE[lang], { style: 'percent' }).format(n / 100);
export const fmtDate = (ms) => new Date(ms).toLocaleDateString(LOCALE[lang], { day: 'numeric', month: 'long' });

/** Translate a key; {placeholders} are filled, numbers formatted for the language. */
export function t(key, params = {}) {
  const v = lookup(DICTS[lang], key);
  if (v == null) return key;
  if (typeof v !== 'string') return v;
  return v.replace(/\{(\w+)\}/g, (m, k) => (k in params ? (typeof params[k] === 'number' ? fmtNum(params[k]) : String(params[k])) : m));
}

/** Pick the current language from a content object { en, ar, ja }. */
export const L = (obj) => (obj == null ? null : typeof obj === 'string' ? obj : obj[lang] ?? null);

/** Pronunciation guide in the current script: Latin for English, katakana for Japanese, none for Arabic. */
export const pron = (item) => (lang === 'ja' ? item.kana : lang === 'en' ? item.translit : null);

export const crumb = (level, unit, lesson) => t('crumb', { level, unit, lesson });
export const pickOne = (arr) => arr[Math.floor(Math.random() * arr.length)];

export function errorText(err) {
  const byCode = err?.code && lookup(DICTS[lang], 'errors')[err.code];
  if (byCode) return byCode;
  if (err instanceof TypeError) return t('errors.network');
  return t('errors.generic');
}

export function timeAgo(ms) {
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 60) return t('time.justNow');
  if (s < 3600) return t('time.minutes', { n: Math.floor(s / 60) });
  if (s < 86400) return t('time.hours', { n: Math.floor(s / 3600) });
  return fmtDate(ms);
}

export function greetingKey(date = new Date()) {
  const h = date.getHours();
  return h < 12 ? 'home.morning' : h < 18 ? 'home.afternoon' : 'home.evening';
}
