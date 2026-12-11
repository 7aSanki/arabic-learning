// The 7-step lesson cycle (docs/design.md §5.2), generated purely from lesson data.
// No DOM here so it can be unit-tested.

export const STEPS = [
  { key: 'meet', name: 'Meet' },
  { key: 'listen', name: 'Listen & repeat' },
  { key: 'trace', name: 'Trace' },
  { key: 'recognise', name: 'Recognise' },
  { key: 'distinguish', name: 'Distinguish' },
  { key: 'read', name: 'Read' },
  { key: 'wrap', name: 'Wrap up' },
];
const REVIEW_KEYS = ['recognise', 'distinguish', 'read', 'wrap'];
export const SCORED = new Set(['recognise', 'distinguish', 'read']);

function shuffle(arr, rand) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

const FORM_KEYS = ['isolated', 'initial', 'medial', 'final'];

/** What to show for an item: in "forms" lessons a random positional form. */
export function displayFor(lesson, item, rand = Math.random) {
  if (lesson.focus === 'forms' && item.forms) {
    const form = FORM_KEYS[Math.floor(rand() * 4)];
    return { text: item.forms[form], form };
  }
  return { text: item.ar, form: null };
}

export function planLesson(lesson, { mode = 'learn', rand = Math.random } = {}) {
  const items = lesson.items;
  const pool = new Map([...items, ...(lesson.support || [])].map((i) => [i.id, i]));
  const quran = lesson.kind === 'quran';
  const optionsFor = (item) => {
    const others = shuffle(items.filter((o) => o.id !== item.id && o.ar !== item.ar), rand).slice(0, 3);
    return shuffle([item, ...others], rand).map((o) => ({ item: o, display: displayFor(lesson, o, rand) }));
  };
  const tasks = {
    meet: () => items.map((item) => ({ type: 'meet', item })),
    listen: () => items.map((item) => ({ type: 'listen', item })),
    trace: () => (lesson.trace || []).map((text) => ({ type: 'trace', text, quran })),
    recognise: () => shuffle(items, rand).map((item) => ({ type: 'recognise', item, options: optionsFor(item) })),
    distinguish: () => (lesson.pairs || [])
      .map(([a, b]) => [pool.get(a), pool.get(b)])
      .filter(([a, b]) => a && b)
      .map(([a, b]) => {
        const target = rand() < 0.5 ? a : b;
        return { type: 'distinguish', item: target, options: [a, b].map((o) => ({ item: o, display: displayFor(lesson, o, rand) })) };
      }),
    read: () => shuffle(items, rand).map((item) => ({ type: 'read', item, display: displayFor(lesson, item, rand) })),
    wrap: () => [{ type: 'wrap' }],
  };
  const keys = mode === 'review' ? REVIEW_KEYS : STEPS.map((s) => s.key);
  return keys.map((key) => {
    const index = STEPS.findIndex((s) => s.key === key);
    return { key, name: STEPS[index].name, number: index + 1, tasks: tasks[key]() };
  });
}

export function scorePercent(results) {
  const scored = results.filter((r) => SCORED.has(r.step));
  if (!scored.length) return 100;
  return Math.round((scored.filter((r) => r.correct).length / scored.length) * 100);
}
