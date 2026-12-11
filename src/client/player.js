// Lesson player: renders the plan from steps.js one task at a time.
import { h, ar, api, audioControls, playItem } from './lib.js';
import { planLesson, scorePercent } from './steps.js';
import { traceCanvas } from './trace.js';

const FORM_LABEL = { isolated: 'isolated', initial: 'initial', medial: 'medial', final: 'final' };

export function lessonPlayer(lesson, { mode = 'learn', resumeStep = 0, onExit }) {
  const plan = planLesson(lesson, { mode });
  const root = h('section', { class: 'player' });
  const results = [];
  let s = mode === 'learn' ? Math.min(Math.max(0, resumeStep), plan.length - 1) : 0;
  let t = 0;
  const totalTasks = plan.reduce((n, st) => n + st.tasks.length, 0);
  const doneBefore = (si) => plan.slice(0, si).reduce((n, st) => n + st.tasks.length, 0);
  const isQuran = lesson.kind === 'quran';

  const saveStep = () => {
    if (mode === 'learn') api(`/progress/${lesson.id}`, { method: 'PUT', body: { step: s } }).catch(() => {});
  };

  const next = () => {
    t++;
    if (t >= plan[s].tasks.length) { s++; t = 0; saveStep(); }
    while (s < plan.length && plan[s].tasks.length === 0) s++;
    render();
  };

  const record = (correct) => results.push({ step: plan[s].key, correct });

  function header() {
    const pct = Math.round(((doneBefore(s) + t) / totalTasks) * 100);
    return h('div', {},
      h('div', { class: 'player-head' },
        h('button', { class: 'icon-btn', type: 'button', onclick: onExit, 'aria-label': 'Leave lesson' }, '✕'),
        h('div', { class: 'bar', role: 'progressbar', 'aria-valuenow': pct, 'aria-valuemin': 0, 'aria-valuemax': 100 }, h('span', { style: { width: `${pct}%` } })),
      ),
      h('div', { class: 'row spread' },
        h('div', { class: 'step-name' }, `Step ${plan[s].number} of 7 · ${plan[s].name}`),
        mode === 'review' ? h('span', { class: 'tag' }, 'Review') : h('span', { class: 'tag' }, lesson.status),
      ),
    );
  }

  const arText = (text, size = 'xl') => ar(text, size, { quran: isQuran });

  function meet(task) {
    const { item } = task;
    return [
      h('div', { class: 'card stage' },
        arText(item.ar, isQuran ? 'l' : 'xl'),
        item.name && h('div', { class: 'muted' }, ar(item.name, 'm', { tag: 'span' }), ` · ${item.translit}`),
        !item.name && h('div', { class: 'muted' }, item.translit),
        h('div', { class: 'meaning' }, item.en),
        item.forms && lesson.focus === 'forms' && h('div', { class: 'forms' },
          ['isolated', 'initial', 'medial', 'final'].map((f) => h('div', {}, ar(item.forms[f], 'm', { tag: 'span' }), h('small', {}, f)))),
        item.example && h('p', { class: 'muted small', style: { marginTop: '14px' } }, 'Example: ', ar(item.example.ar, 'm', { tag: 'span' }), ` — ${item.example.en}`),
        audioControls(item, { autoplay: true }),
      ),
      t === 0 && lesson.intro && h('p', { class: 'muted', style: { marginTop: '14px' } }, lesson.intro),
      t === 0 && lesson.verses && h('div', { class: 'card', style: { marginTop: '12px' } },
        lesson.verses.map((v) => h('div', {}, h('div', { class: 'verse', lang: 'ar', dir: 'rtl' }, v.ar), h('p', { class: 'muted small center' }, `${v.key} — ${v.en}`))),
        h('p', { class: 'muted small' }, 'Uthmani text and word-by-word meanings: Quran.com (Quran Foundation). Verse translation: Saheeh International.')),
      h('div', { class: 'footer-actions' }, h('button', { class: 'btn primary', type: 'button', onclick: next }, 'Next')),
    ];
  }

  function listen(task) {
    const { item } = task;
    let phase = 0;
    const status = h('p', { class: 'muted center' }, 'Listen, then say it aloud.');
    const go = h('button', { class: 'btn primary', type: 'button' }, 'Hear it slowly');
    go.addEventListener('click', () => {
      if (phase === 0) { playItem(item.id, 0.75); status.textContent = 'Now say it aloud — slowly.'; go.textContent = 'Hear it at normal speed'; phase = 1; }
      else if (phase === 1) { playItem(item.id, 1); status.textContent = 'Say it once more, at normal speed.'; go.textContent = 'I said it'; phase = 2; }
      else next();
    });
    setTimeout(() => playItem(item.id, 1), 250);
    return [
      h('div', { class: 'card stage' }, arText(item.ar, isQuran ? 'l' : 'xl'), h('div', { class: 'muted' }, item.translit), audioControls(item)),
      status,
      h('div', { class: 'footer-actions' }, go),
    ];
  }

  function trace(task) {
    const pad = traceCanvas(task.text, task.quran ? { font: '"Amiri", "Noto Naskh Arabic", serif' } : undefined);
    const fb = h('div', { class: 'feedback center' });
    let attempts = 0;
    const check = h('button', { class: 'btn primary', type: 'button' }, 'Check');
    check.addEventListener('click', () => {
      const r = pad.check();
      attempts++;
      if (r.passed) { fb.className = 'feedback ok center'; fb.textContent = 'Lovely — that follows the shape.'; check.textContent = 'Next'; check.onclick = next; }
      else { fb.className = 'feedback no center'; fb.textContent = r.coverage < 0.45 ? 'Keep going — trace over more of the shape.' : 'Try to stay on the grey guide.'; }
      if (attempts >= 2 && !r.passed) skip.hidden = false;
    });
    const skip = h('button', { class: 'btn ghost', type: 'button', hidden: true, onclick: next }, 'Skip for now');
    return [
      h('p', { class: 'muted center' }, 'Trace the shape with your finger. Arabic is written right to left.'),
      pad.el,
      fb,
      h('div', { class: 'footer-actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { pad.clear(); fb.textContent = ''; } }, 'Clear'),
        skip, check),
    ];
  }

  function choose(task, prompt) {
    const fb = h('div', { class: 'feedback center' });
    let answered = false;
    const cont = h('button', { class: 'btn primary', type: 'button', disabled: true, onclick: next }, 'Continue');
    const buttons = task.options.map((o) => {
      const b = h('button', { class: `btn choice${isQuran ? ' quran' : ''}`, type: 'button', lang: 'ar', dir: 'rtl' }, o.display.text);
      b.addEventListener('click', () => {
        if (answered) return;
        answered = true;
        const ok = o.item.id === task.item.id;
        record(ok);
        b.classList.add(ok ? 'correct' : 'wrong');
        if (!ok) buttons.find((x) => x.dataset.id === task.item.id)?.classList.add('correct');
        fb.className = `feedback center ${ok ? 'ok' : 'no'}`;
        fb.textContent = ok ? 'Correct.' : `That was ${task.item.translit} — ${task.item.en}.`;
        cont.disabled = false;
      });
      b.dataset.id = o.item.id;
      return b;
    });
    setTimeout(() => playItem(task.item.id), 250);
    return [
      h('p', { class: 'center' }, prompt),
      h('div', { class: 'audio-row' },
        h('button', { class: 'btn', type: 'button', onclick: () => playItem(task.item.id, 1) }, '▶ Play again'),
        h('button', { class: 'btn', type: 'button', onclick: () => playItem(task.item.id, 0.75) }, 'Slow 0.75×')),
      h('div', { class: 'choices', style: task.options.length === 2 ? {} : undefined }, buttons),
      fb,
      h('div', { class: 'footer-actions' }, cont),
    ];
  }

  function read(task) {
    const { item, display } = task;
    const reveal = h('div', { hidden: true },
      h('div', { class: 'muted' }, item.name ? `${item.translit} · ` : '', item.name ? ar(item.name, 'm', { tag: 'span' }) : item.translit),
      h('div', { class: 'meaning' }, item.en),
      display.form && h('p', { class: 'muted small' }, `${FORM_LABEL[display.form]} form`),
      audioControls(item, { autoplay: false }));
    const actions = h('div', { class: 'footer-actions' });
    const show = h('button', { class: 'btn primary', type: 'button' }, 'Show answer');
    show.addEventListener('click', () => {
      reveal.hidden = false;
      playItem(item.id);
      actions.replaceChildren(
        h('button', { class: 'btn bad', type: 'button', onclick: () => { record(false); next(); } }, 'Not yet'),
        h('button', { class: 'btn good', type: 'button', onclick: () => { record(true); next(); } }, 'Got it'),
      );
    });
    actions.append(show);
    return [
      h('p', { class: 'center muted' }, 'Read it aloud, then check yourself.'),
      h('div', { class: 'card stage' }, arText(display.text, isQuran ? 'l' : 'xl'), reveal),
      actions,
    ];
  }

  function wrap() {
    const score = scorePercent(results);
    const status = h('p', { class: 'muted center' }, 'Saving…');
    const done = h('button', { class: 'btn primary', type: 'button', disabled: true, onclick: onExit }, 'Back home');
    const path = mode === 'review' ? `/progress/${lesson.id}/review` : `/progress/${lesson.id}/complete`;
    api(path, { method: 'POST', body: { score } })
      .then((r) => {
        status.textContent = mode === 'review'
          ? `Review saved. Next review in ${Math.round((r.reviewDueAt - Date.now()) / 86_400_000)} day(s).`
          : r.notified ? 'Saved. Your mentor has been told.' : 'Saved.';
      })
      .catch((e) => { status.textContent = `Could not save: ${e.message}`; })
      .finally(() => { done.disabled = false; });
    return [
      h('div', { class: 'card stage' },
        h('div', { class: 'step-name' }, mode === 'review' ? 'Review complete' : 'Lesson complete'),
        h('h1', { style: { marginTop: '8px' } }, lesson.title),
        h('p', { class: 'muted' }, `${score}% on the practice steps`),
        h('div', { class: 'row', style: { justifyContent: 'center', gap: '14px', marginTop: '10px' } },
          lesson.items.slice(0, 8).map((i) => ar(i.ar, 'm', { tag: 'span', quran: isQuran })))),
      status,
      h('div', { class: 'footer-actions' }, done),
    ];
  }

  function render() {
    if (s >= plan.length) { onExit(); return; }
    const task = plan[s].tasks[t];
    const body = {
      meet, listen, trace,
      recognise: (x) => choose(x, 'Which one did you hear?'),
      distinguish: (x) => choose(x, 'Listen closely — which of the two?'),
      read, wrap,
    }[task.type](task);
    root.replaceChildren(header(), h('div', { style: { marginTop: '16px' } }, body));
    window.scrollTo(0, 0);
  }

  while (s < plan.length && plan[s].tasks.length === 0) s++;
  render();
  return root;
}
