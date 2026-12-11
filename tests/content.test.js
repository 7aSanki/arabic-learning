import { describe, it, expect } from 'vitest';
import { loadContent, validate, unvowelledLetters } from '../scripts/content-lib.mjs';
import { planLesson, STEPS, scorePercent } from '../src/client/steps.js';

const content = loadContent();
const items = [...content.items.values()];
const lessonsByUnit = (n) => content.lessons.filter((l) => l.unit.number === n);

describe('Level 0 content validation', () => {
  it('passes the validator with no errors', () => {
    expect(validate(content)).toEqual([]);
  });

  it('every lesson is flagged draft', () => {
    expect(content.lessons.length).toBe(32);
    expect(content.lessons.every((l) => l.status === 'draft')).toBe(true);
  });

  it('every item has Arabic text, an English meaning and an audio source', () => {
    for (const i of items) {
      expect(i.ar, i.id).toMatch(/[؀-ۿ]/);
      expect(i.en, i.id).toBeTruthy();
      expect(i.audio.url || i.audio.tts, i.id).toBeTruthy();
    }
  });

  it('covers all 28 letters by shape group, plus hamza, each with 4 positional forms', () => {
    const letters = items.filter((i) => i.type === 'letter');
    const shapeUnitLetters = new Set(lessonsByUnit(1).flatMap((l) => l.items.map((i) => i.ar)));
    expect(shapeUnitLetters.size).toBe(28);
    expect(letters.length).toBe(29);
    for (const l of letters) expect(Object.keys(l.forms)).toEqual(['isolated', 'initial', 'medial', 'final']);
    expect(content.items.get('ltr-ba').forms).toEqual({ isolated: 'ب', initial: 'بـ', medial: 'ـبـ', final: 'ـب' });
    expect(content.items.get('ltr-dal').forms.initial).toBe('د'); // non-connector
    const formLetters = new Set(lessonsByUnit(2).flatMap((l) => l.items.map((i) => i.id)));
    expect(formLetters.size).toBe(28); // every letter appears in the positional-forms unit
  });

  it('covers harakat, sukun, shadda, tanween, long vowels, sun/moon letters and hamza', () => {
    const all = items.map((i) => i.ar).join(' ');
    for (const mark of ['َ', 'ِ', 'ُ', 'ْ', 'ّ', 'ً', 'ٌ', 'ٍ']) expect(all).toContain(mark);
    const titles = content.lessons.map((l) => l.title.toLowerCase()).join(' | ');
    for (const t of ['fatḥa', 'kasra', 'ḍamma', 'sukūn', 'shadda', 'tanwīn', 'long vowels', 'sun and moon', 'hamza']) expect(titles).toContain(t);
  });

  it('has a drill for each hard-sound pair', () => {
    const drills = lessonsByUnit(5).map((l) => l.title);
    expect(drills).toEqual(['ح or ه', 'ع or ء', 'ق or ك', 'ص or س', 'ض or د', 'ط or ت', 'ظ or ذ']);
    for (const l of lessonsByUnit(5)) expect(l.pairs.length).toBeGreaterThanOrEqual(2);
  });

  it('contains Bismillah and all of Al-Fatiha word by word from the source snapshot', () => {
    const quran = items.filter((i) => i.type === 'quran');
    expect(quran.length).toBe(29);
    const verses = new Set(quran.map((i) => i.verse));
    expect([...verses]).toEqual(['1:1', '1:2', '1:3', '1:4', '1:5', '1:6', '1:7']);
    const snap = content.quranSnapshots.get(1);
    expect(snap.source.name).toMatch(/Quran\.com/);
    expect(snap.source.script).toMatch(/Uthmani/);
    expect(content.items.get('q-1-1-1').ar).toBe(snap.verses[0].words[0].textUthmani);
    expect(lessonsByUnit(6)[0].title).toBe('Bismillah');
  });

  it('authored Arabic is fully vowelled; the check catches missing vowels', () => {
    expect(unvowelledLetters('كِتَابٌ')).toEqual([]);
    expect(unvowelledLetters('الشَّمْسُ')).toEqual([]);
    expect(unvowelledLetters('نُورٌ')).toEqual([]);
    expect(unvowelledLetters('كتاب')).toEqual(['ك', 'ت', 'ب']);
    expect(unvowelledLetters('كِتَاب')).toEqual(['ب']);
  });

  it('the validator reports broken content', () => {
    const broken = loadContent();
    const lesson = broken.lessons[0];
    lesson.status = 'published';
    broken.items.set('bad', { id: 'bad', type: 'text', ar: 'كتب', translit: 'k', en: '', audio: {}, findOnline: 'x' });
    const q = broken.items.get('q-1-1-1');
    broken.items.set('q-1-1-1', { ...q, ar: q.ar + 'ا' });
    const errors = validate(broken).join('\n');
    expect(errors).toContain('status must be "draft"');
    expect(errors).toContain('item bad: missing English meaning');
    expect(errors).toContain('item bad: missing audio source');
    expect(errors).toContain('not fully vowelled');
    expect(errors).toContain("Qur'anic text does not match the source snapshot");
  });
});

describe('7-step lesson cycle (§5.2)', () => {
  const lesson = content.lessons[0];

  it('plans the seven steps in order, with tracing for Level 0', () => {
    const plan = planLesson(lesson);
    expect(plan.map((s) => s.name)).toEqual(STEPS.map((s) => s.name));
    expect(plan.map((s) => s.name)).toEqual(['Meet', 'Listen & repeat', 'Trace', 'Recognise', 'Distinguish', 'Read', 'Wrap up']);
    const trace = plan.find((s) => s.key === 'trace');
    expect(trace.tasks.map((t) => t.text)).toEqual(['ا', 'ب', 'ت', 'ث']);
    for (const l of content.lessons) expect(planLesson(l).find((s) => s.key === 'trace').tasks.length, l.id).toBeGreaterThan(0);
  });

  it('recognise offers the right answer among up to four choices', () => {
    const rec = planLesson(lesson).find((s) => s.key === 'recognise');
    expect(rec.tasks).toHaveLength(lesson.items.length);
    for (const t of rec.tasks) {
      expect(t.options.length).toBeGreaterThanOrEqual(2);
      expect(t.options.length).toBeLessThanOrEqual(4);
      expect(t.options.some((o) => o.item.id === t.item.id)).toBe(true);
    }
  });

  it('distinguish uses minimal pairs, including items borrowed from other lessons', () => {
    const l = content.lessons.find((x) => x.id === 'L0-U3-02');
    const dist = planLesson(l).find((s) => s.key === 'distinguish');
    expect(dist.tasks).toHaveLength(2);
    expect(dist.tasks[0].options.map((o) => o.item.id).sort()).toEqual(['u3-fatha-ba', 'u3-kasra-bi']);
  });

  it('forms lessons show positional forms; review runs steps 4–6 only', () => {
    const l = content.lessons.find((x) => x.focus === 'forms');
    const read = planLesson(l, { rand: () => 0.3 }).find((s) => s.key === 'read');
    expect(read.tasks[0].display.form).toBe('initial');
    expect(planLesson(lesson, { mode: 'review' }).map((s) => s.number)).toEqual([4, 5, 6, 7]);
  });

  it('scores only the practice steps', () => {
    expect(scorePercent([{ step: 'recognise', correct: true }, { step: 'read', correct: false }, { step: 'meet', correct: false }])).toBe(50);
  });
});
