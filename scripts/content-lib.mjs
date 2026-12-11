// Loads content/ (levels → units → lessons → items), expands references
// (letters, Qur'an words) and validates everything. Used by the build, the
// validation script and the tests.
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { toKatakana, isKatakana } from './kana.mjs';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const LEVELS = ['content/level0/level.json'];
export const LANGS = ['en', 'ar', 'ja'];
const OVERLAYS = { ar: 'content/level0/i18n/ar.json', ja: 'content/level0/i18n/ja.json' };

const read = (p) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));
const TATWEEL = 'ـ';

// ---------------------------------------------------------------- Arabic helpers
const LETTER_RE = /[ء-غف-يٱ]/;
const MARK_RE = /[ً-ٰٟۖ-ۭ]/;
const VOWEL_RE = /[ً-ِْ]/; // tanwin ×3, fatha, damma, kasra, sukun
const ARABIC_RE = /[؀-ۿ]/;
const EXEMPT = new Set(['ا', 'آ', 'ٱ', 'ى']);

export const hasArabic = (s) => typeof s === 'string' && ARABIC_RE.test(s);
export const stripMarks = (s) => s.replace(/[ً-ٰٟۖ-ۭـ]/g, '');

/** Returns the letters in `text` that carry no vowel mark (empty = fully vowelled). */
export function unvowelledLetters(text) {
  const chars = [...text];
  const letters = [];
  for (let i = 0; i < chars.length; i++) {
    if (!LETTER_RE.test(chars[i])) continue;
    let j = i + 1;
    let marks = '';
    while (j < chars.length && (MARK_RE.test(chars[j]) || chars[j] === TATWEEL)) marks += chars[j++];
    letters.push({ ch: chars[i], marks, index: i });
  }
  const missing = [];
  letters.forEach((l, k) => {
    if (EXEMPT.has(l.ch) || VOWEL_RE.test(l.marks)) return;
    const prev = letters[k - 1];
    const next = letters[k + 1];
    if (l.ch === 'و' && prev && prev.marks.includes('ُ')) return; // long ū
    if (l.ch === 'ي' && prev && prev.marks.includes('ِ')) return; // long ī
    if (l.ch === 'ل' && prev && (prev.ch === 'ا' || prev.ch === 'ٱ') && next && next.marks.includes('ّ')) return; // al- + sun letter
    missing.push(l.ch);
  });
  return missing;
}

export function positionalForms(letter) {
  if (letter.standalone) return { isolated: letter.ar, initial: letter.ar, medial: letter.ar, final: letter.ar };
  if (!letter.connects) {
    return { isolated: letter.ar, initial: letter.ar, medial: TATWEEL + letter.ar, final: TATWEEL + letter.ar };
  }
  return { isolated: letter.ar, initial: letter.ar + TATWEEL, medial: TATWEEL + letter.ar + TATWEEL, final: TATWEEL + letter.ar };
}

const forvo = (ar) => `https://forvo.com/search/${encodeURIComponent(stripMarks(ar))}/ar/`;

// ---------------------------------------------------------------- loading
export function loadContent() {
  const letters = read('content/level0/letters.json').letters;
  const ov = Object.fromEntries(Object.entries(OVERLAYS).map(([lang, path]) => [lang, read(path)]));
  const tr = (en, pick) => ({ en, ar: pick(ov.ar) ?? null, ja: pick(ov.ja) ?? null });
  const letterById = new Map(letters.map((l) => [l.id, l]));
  const quranCache = new Map();
  const quran = (surah) => {
    if (!quranCache.has(surah)) {
      const p = `content/sources/quran/${String(surah).padStart(3, '0')}.json`;
      quranCache.set(surah, existsSync(join(ROOT, p)) ? read(p) : null);
    }
    return quranCache.get(surah);
  };

  const items = new Map(); // id -> expanded item
  const problems = [];
  const addItem = (item, where) => {
    const prev = items.get(item.id);
    if (prev && JSON.stringify(prev) !== JSON.stringify(item)) problems.push(`${where}: item id "${item.id}" is defined twice with different content`);
    items.set(item.id, item);
    return item;
  };

  const expandRef = (ref, where) => {
    if (ref.letter) {
      const l = letterById.get(ref.letter);
      if (!l) { problems.push(`${where}: unknown letter "${ref.letter}"`); return null; }
      return addItem({
        id: `ltr-${l.id}`, type: 'letter', ar: l.ar, name: l.name, translit: l.translit, kana: l.kana || toKatakana(l.translit),
        meaning: tr(l.en, (o) => o.letters?.[l.id]?.sound),
        example: { ar: l.example.ar, meaning: tr(l.example.en, (o) => o.letters?.[l.id]?.example) },
        forms: positionalForms(l), connects: l.connects,
        audio: { tts: l.name }, findOnline: forvo(l.name),
      }, where);
    }
    return addItem({
      id: ref.id, type: 'text', ar: ref.ar, translit: ref.translit, kana: ref.kana || toKatakana(ref.translit),
      meaning: tr(ref.en, (o) => o.items?.[ref.id]),
      audio: ref.audioUrl ? { url: ref.audioUrl } : { tts: ref.tts || ref.ar }, findOnline: forvo(ref.ar),
    }, where);
  };

  const expandQuran = (spec, where) => {
    const data = quran(spec.surah);
    if (!data) { problems.push(`${where}: missing Qur'an snapshot for surah ${spec.surah} (run npm run fetch:quran)`); return []; }
    const out = [];
    for (const v of data.verses) {
      const ayah = Number(v.key.split(':')[1]);
      if (ayah < spec.from || ayah > spec.to) continue;
      for (const w of v.words) {
        out.push(addItem({
          id: `q-${v.key.replace(':', '-')}-${w.position}`, type: 'quran', ar: w.textUthmani,
          translit: w.transliteration, kana: toKatakana(w.transliteration),
          // Word meanings exist only in English from the trusted source; Arabic/Japanese show the verse translation.
          meaning: { en: w.translation, ar: null, ja: null },
          audio: w.audioUrl ? { url: w.audioUrl } : { tts: w.textUthmani },
          ref: `${v.key}:${w.position}`, verse: v.key,
          findOnline: `https://quran.com/${v.key.replace(':', '/')}`,
          source: data.source.name,
        }, where));
      }
    }
    return out;
  };

  const levels = [];
  const lessons = [];
  for (const levelPath of LEVELS) {
    const level = read(levelPath);
    const lv = { id: level.id, number: level.number, title: tr(level.title, (o) => o.level?.title), description: tr(level.description, (o) => o.level?.description), units: [] };
    levels.push(lv);
    level.units.forEach((unitPath, ui) => {
      const unit = read(join(dirname(levelPath), unitPath));
      const un = { id: unit.id, number: ui + 1, title: tr(unit.title, (o) => o.units?.[unit.id]?.title), description: tr(unit.description, (o) => o.units?.[unit.id]?.description), lessons: [] };
      lv.units.push(un);
      unit.lessons.forEach((ls, li) => {
        const where = `${unitPath} › ${ls.id}`;
        const lessonItems = ls.quran ? expandQuran(ls.quran, where) : (ls.items || []).map((r) => expandRef(r, where)).filter(Boolean);
        const lesson = {
          id: ls.id, title: tr(ls.title, (o) => o.lessons?.[ls.id]?.title), status: ls.status, kind: ls.kind, focus: ls.focus || null,
          intro: tr(ls.intro, (o) => o.lessons?.[ls.id]?.intro),
          level: { id: lv.id, number: lv.number, title: lv.title },
          unit: { id: un.id, number: un.number, title: un.title },
          number: li + 1,
          breadcrumb: `Level ${lv.number} · Unit ${un.number} · Lesson ${li + 1}`,
          items: lessonItems,
          pairs: ls.pairs || defaultPairs(lessonItems),
          trace: ls.trace || defaultTrace(ls, lessonItems),
          verses: ls.quran ? quranVerses(quran(ls.quran.surah), ls.quran) : null,
        };
        un.lessons.push({ id: lesson.id, number: lesson.number, title: lesson.title, status: lesson.status, kind: lesson.kind, itemCount: lessonItems.length });
        lessons.push(lesson);
      });
    });
  }
  // Pairs may borrow items from other lessons: attach them as support items.
  for (const lesson of lessons) {
    const own = new Set(lesson.items.map((i) => i.id));
    lesson.support = [...new Set(lesson.pairs.flat())].filter((id) => !own.has(id) && items.has(id)).map((id) => items.get(id));
  }
  return { levels, lessons, items, letters, problems, quranSource: quran(1)?.source || null, quranSnapshots: quranCache };
}

function defaultPairs(items) {
  const pairs = [];
  for (let i = 0; i + 1 < items.length && pairs.length < 3; i += 2) pairs.push([items[i].id, items[i + 1].id]);
  return pairs;
}

function defaultTrace(ls, items) {
  if (ls.focus === 'forms') {
    return items.slice(0, 2).flatMap((i) => [i.forms.initial, i.forms.medial, i.forms.final]);
  }
  return items.slice(0, ls.kind === 'letters' ? 7 : 3).map((i) => i.ar);
}

function quranVerses(data, spec) {
  return data.verses
    .filter((v) => { const a = Number(v.key.split(':')[1]); return a >= spec.from && a <= spec.to; })
    .map((v) => ({ key: v.key, ar: v.textUthmani, translation: { en: v.translation, ja: v.translationJa || null, ar: v.tafsirAr || null } }));
}

// ---------------------------------------------------------------- validation
export function validate(content) {
  const errors = [...content.problems];
  const seenLessons = new Set();
  for (const lesson of content.lessons) {
    const at = `lesson ${lesson.id}`;
    if (seenLessons.has(lesson.id)) errors.push(`${at}: duplicate lesson id`);
    seenLessons.add(lesson.id);
    checkLangs(errors, `${at} title`, lesson.title);
    checkLangs(errors, `${at} intro`, lesson.intro);
    for (const v of lesson.verses || []) checkLangs(errors, `${at} verse ${v.key} translation`, v.translation);
    if (lesson.status !== 'draft') errors.push(`${at}: status must be "draft" until reviewed (found "${lesson.status}")`);
    if (lesson.items.length < 2) errors.push(`${at}: needs at least 2 items`);
    if (lesson.level.number === 0 && (!lesson.trace || lesson.trace.length === 0)) errors.push(`${at}: Level 0 lessons need trace targets`);
    for (const t of lesson.trace || []) if (!hasArabic(t)) errors.push(`${at}: trace target "${t}" has no Arabic`);
    for (const [a, b] of lesson.pairs) {
      if (!content.items.has(a) || !content.items.has(b)) errors.push(`${at}: pair [${a}, ${b}] references an unknown item`);
    }
  }
  for (const item of content.items.values()) {
    const at = `item ${item.id}`;
    if (!item.id) errors.push('item without id');
    if (!hasArabic(item.ar)) errors.push(`${at}: missing Arabic text`);
    if (item.type === 'quran') { if (!item.meaning?.en) errors.push(`${at}: missing English meaning`); }
    else checkLangs(errors, `${at} meaning`, item.meaning);
    if (!isKatakana(item.kana)) errors.push(`${at}: missing or invalid katakana (${item.kana})`);
    if (!item.audio || !(item.audio.url || (item.audio.tts && hasArabic(item.audio.tts)))) errors.push(`${at}: missing audio source`);
    if (item.audio?.url && !/^https:\/\//.test(item.audio.url)) errors.push(`${at}: audio url must be https`);
    if (!item.findOnline) errors.push(`${at}: missing "find audio online" link`);
    if (item.type === 'letter') {
      for (const f of ['isolated', 'initial', 'medial', 'final']) if (!hasArabic(item.forms?.[f])) errors.push(`${at}: missing ${f} form`);
      for (const [label, text] of [['name', item.name], ['example', item.example?.ar]]) {
        if (!hasArabic(text)) errors.push(`${at}: missing ${label}`);
        else if (unvowelledLetters(text).length) errors.push(`${at}: ${label} "${text}" is not fully vowelled (${unvowelledLetters(text).join(' ')})`);
      }
      checkLangs(errors, `${at} example meaning`, item.example?.meaning);
    } else if (item.type === 'text') {
      if (!item.translit) errors.push(`${at}: missing transliteration`);
      const missing = unvowelledLetters(item.ar);
      if (missing.length) errors.push(`${at}: "${item.ar}" is not fully vowelled (${missing.join(' ')})`);
    } else if (item.type === 'quran') {
      // Qur'anic text must match the imported source snapshot exactly.
      const [s, a, w] = item.ref.split(':').map(Number);
      const snap = content.quranSnapshots.get(s);
      const word = snap?.verses.find((v) => v.key === `${s}:${a}`)?.words.find((x) => x.position === w);
      if (!snap?.source?.name) errors.push(`${at}: Qur'an snapshot has no source attribution`);
      if (!word || word.textUthmani !== item.ar) errors.push(`${at}: Qur'anic text does not match the source snapshot`);
      if (!/[ً-ْ]/.test(item.ar)) errors.push(`${at}: Qur'anic word carries no vowel marks`);
    }
  }
  for (const level of content.levels) {
    checkLangs(errors, `level ${level.id} title`, level.title);
    for (const unit of level.units) { checkLangs(errors, `unit ${unit.id} title`, unit.title); checkLangs(errors, `unit ${unit.id} description`, unit.description); }
  }
  return errors;
}

/** Every language present, and no Latin letters inside Arabic or Japanese text (no mixing). */
export function checkLangs(errors, at, value) {
  for (const lang of LANGS) {
    const text = value?.[lang];
    if (!text || !String(text).trim()) { errors.push(`${at}: missing ${lang}`); continue; }
    if (lang !== 'en' && /[A-Za-z]/.test(String(text).replace(/Quran\.com/g, ''))) errors.push(`${at}: ${lang} text contains Latin letters: "${text}"`);
  }
}

export function contentStats(content) {
  const units = content.levels.flatMap((l) => l.units);
  return { levels: content.levels.length, units: units.length, lessons: content.lessons.length, items: content.items.size };
}
