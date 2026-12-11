// Push notification texts, in the recipient's interface language (no mixing).
export const LANGS = ['en', 'ar', 'ja'];
export const pickLang = (l) => (LANGS.includes(l) ? l : 'en');

const num = (lang, n) => new Intl.NumberFormat(lang === 'ar' ? 'ar-EG' : lang).format(n);

const T = {
  en: {
    crumb: (l, u, n) => `Level ${l} · Unit ${u} · Lesson ${n}`,
    linked: { title: () => 'New learner linked', body: (p) => `${p.name} joined with your invite code.` },
    lesson_completed: { title: (p) => `${p.name} finished a lesson`, body: (p) => `${p.crumb}: ${p.title} (${p.score}%)` },
    mentor_note: { title: (p) => `Note from ${p.name}`, body: (p) => p.text },
  },
  ar: {
    crumb: (l, u, n) => `المستوى ${l} · الوحدة ${u} · الدرس ${n}`,
    linked: { title: () => 'انضمّ متعلّم جديد', body: (p) => `انضمّ ${p.name} بكود الدعوة الذي أرسلته.` },
    lesson_completed: { title: (p) => `أنهى ${p.name} درسًا`, body: (p) => `${p.crumb}: ${p.title} (${p.score}٪)` },
    mentor_note: { title: (p) => `ملاحظة من ${p.name}`, body: (p) => p.text },
  },
  ja: {
    crumb: (l, u, n) => `レベル${l}・ユニット${u}・レッスン${n}`,
    linked: { title: () => '新しい学習者がつながりました', body: (p) => `${p.name}さんが招待コードで参加しました。` },
    lesson_completed: { title: (p) => `${p.name}さんがレッスンを終えました`, body: (p) => `${p.crumb}：${p.title}（${p.score}%）` },
    mentor_note: { title: (p) => `${p.name}さんからのメモ`, body: (p) => p.text },
  },
};

export function crumbFor(lang, lesson) {
  const L = pickLang(lang);
  return T[L].crumb(num(L, lesson.levelNumber), num(L, lesson.unitNumber), num(L, lesson.lessonNumber));
}

export function message(lang, kind, params) {
  const L = pickLang(lang);
  const m = T[L][kind];
  const p = { ...params };
  if (typeof p.score === 'number') p.score = num(L, p.score);
  return { title: m.title(p), body: m.body(p) };
}
