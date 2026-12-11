// Lesson player: renders the plan from steps.js one task at a time, in the current
// interface language, and ends with a celebration of what the learner earned.
import { h, ar, api, audioControls, playItem } from './lib.js';
import { planLesson, scorePercent } from './steps.js';
import { traceCanvas } from './trace.js';
import { t, L, pron, pickOne, errorText } from './i18n.js';
import { sfx, confetti, countUp } from './celebrate.js';

export const BADGE_ICONS = {
  first_lesson: '🌱', first_review: '🔁', perfect: '💯', goal_reached: '🎯', streak_3: '🔥', streak_7: '📅', streak_30: '🏆',
  letters: '✍️', forms: '🧩', marks: '🎵', sounds: '👂', fatiha: '📖', level0: '🎓', xp_500: '⭐', xp_1500: '🌟',
};

export function lessonPlayer(lesson, { mode = 'learn', resumeStep = 0, onExit, onNext }) {
  const plan = planLesson(lesson, { mode });
  const root = h('section', { class: 'player' });
  const results = [];
  let s = mode === 'learn' ? Math.min(Math.max(0, resumeStep), plan.length - 1) : 0;
  let t0 = 0;
  const totalTasks = plan.reduce((n, st) => n + st.tasks.length, 0);
  const doneBefore = (si) => plan.slice(0, si).reduce((n, st) => n + st.tasks.length, 0);
  const isQuran = lesson.kind === 'quran';

  const saveStep = () => {
    if (mode === 'learn') api(`/progress/${lesson.id}`, { method: 'PUT', body: { step: s } }).catch(() => {});
  };
  const next = () => {
    t0++;
    if (t0 >= plan[s].tasks.length) { s++; t0 = 0; saveStep(); }
    while (s < plan.length && plan[s].tasks.length === 0) s++;
    render();
  };
  const record = (correct) => results.push({ step: plan[s].key, correct });
  const meaningOf = (item) => L(item.meaning);
  const sayOf = (item) => pron(item);

  function header() {
    const pct = Math.round(((doneBefore(s) + t0) / totalTasks) * 100);
    return h('div', {},
      h('div', { class: 'player-head' },
        h('button', { class: 'icon-btn', type: 'button', onclick: onExit, 'aria-label': t('player.leave') }, '✕'),
        h('div', { class: 'bar', role: 'progressbar', 'aria-valuenow': pct, 'aria-valuemin': 0, 'aria-valuemax': 100 }, h('span', { style: { width: `${pct}%` } }))),
      h('div', { class: 'row spread' },
        h('div', { class: 'step-name' }, `${t('player.stepOf', { n: plan[s].number })} · ${t(`steps.${plan[s].key}`)}`),
        h('span', { class: 'tag' }, mode === 'review' ? t('player.review') : t('player.draft'))));
  }

  const arText = (text, size = 'xl') => ar(text, size, { quran: isQuran });

  function meet(task) {
    const { item } = task;
    const say = sayOf(item);
    return [
      h('div', { class: 'card stage' },
        arText(item.ar, isQuran ? 'l' : 'xl'),
        item.name && h('div', { class: 'muted' }, ar(item.name, 'm', { tag: 'span' }), say ? ` · ${say}` : ''),
        !item.name && say && h('div', { class: 'muted' }, say),
        meaningOf(item) && h('div', { class: 'meaning' }, meaningOf(item)),
        item.forms && lesson.focus === 'forms' && h('div', { class: 'forms' },
          ['isolated', 'initial', 'medial', 'final'].map((f) => h('div', {}, ar(item.forms[f], 'm', { tag: 'span' }), h('small', {}, t(`player.forms.${f}`))))),
        item.example && h('p', { class: 'muted small', style: { marginTop: '14px' } },
          `${t('player.example')}: `, ar(item.example.ar, 'm', { tag: 'span' }), ` · ${L(item.example.meaning)}`),
        audioControls(item, { autoplay: true })),
      t0 === 0 && L(lesson.intro) && h('p', { class: 'muted', style: { marginTop: '14px' } }, L(lesson.intro)),
      t0 === 0 && lesson.verses && h('div', { class: 'card', style: { marginTop: '12px' } },
        lesson.verses.map((v) => h('div', {}, h('div', { class: 'verse', lang: 'ar', dir: 'rtl' }, v.ar),
          h('p', { class: 'muted small center' }, L(v.translation)))),
        h('p', { class: 'muted small' }, t('player.quranCredit'))),
      h('div', { class: 'footer-actions' }, h('button', { class: 'btn primary', type: 'button', onclick: next }, t('player.next'))),
    ];
  }

  function listen(task) {
    const { item } = task;
    let phase = 0;
    const status = h('p', { class: 'muted center' }, t('player.listenThen'));
    const go = h('button', { class: 'btn primary', type: 'button' }, t('player.hearSlow'));
    go.addEventListener('click', () => {
      if (phase === 0) { playItem(item.id, 0.75); status.textContent = t('player.sayAloudSlow'); go.textContent = t('player.hearNormal'); phase = 1; }
      else if (phase === 1) { playItem(item.id, 1); status.textContent = t('player.sayAgain'); go.textContent = t('player.iSaidIt'); phase = 2; }
      else next();
    });
    setTimeout(() => playItem(item.id, 1), 250);
    return [
      h('div', { class: 'card stage' }, arText(item.ar, isQuran ? 'l' : 'xl'), sayOf(item) && h('div', { class: 'muted' }, sayOf(item)), audioControls(item)),
      status,
      h('div', { class: 'footer-actions' }, go),
    ];
  }

  function trace(task) {
    const pad = traceCanvas(task.text, task.quran ? { font: '"Amiri", "Noto Naskh Arabic", serif' } : undefined);
    const fb = h('div', { class: 'feedback center' });
    let attempts = 0;
    const skip = h('button', { class: 'btn ghost', type: 'button', hidden: true, onclick: next }, t('player.skip'));
    const check = h('button', { class: 'btn primary', type: 'button' }, t('player.check'));
    check.addEventListener('click', () => {
      const r = pad.check();
      attempts++;
      if (r.passed) { sfx.correct(); fb.className = 'feedback ok center'; fb.textContent = t('player.traceGood'); check.textContent = t('player.next'); check.onclick = next; }
      else { fb.className = 'feedback no center'; fb.textContent = r.coverage < 0.45 ? t('player.traceMore') : t('player.traceStay'); }
      if (attempts >= 2 && !r.passed) skip.hidden = false;
    });
    return [
      h('p', { class: 'muted center' }, t('player.traceHint')),
      pad.el, fb,
      h('div', { class: 'footer-actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { pad.clear(); fb.textContent = ''; } }, t('player.clear')), skip, check),
    ];
  }

  function choose(task, prompt) {
    const fb = h('div', { class: 'feedback center', 'aria-live': 'polite' });
    let answered = false;
    const cont = h('button', { class: 'btn primary', type: 'button', disabled: true, onclick: next }, t('player.continue'));
    const buttons = task.options.map((o) => {
      const b = h('button', { class: `btn choice${isQuran ? ' quran' : ''}`, type: 'button', lang: 'ar', dir: 'rtl' }, o.display.text);
      b.dataset.id = o.item.id;
      b.addEventListener('click', () => {
        if (answered) return;
        answered = true;
        const ok = o.item.id === task.item.id;
        record(ok);
        b.classList.add(ok ? 'correct' : 'wrong');
        if (ok) { sfx.correct(); fb.className = 'feedback center ok'; fb.textContent = pickOne(t('player.praise')); }
        else {
          sfx.wrong();
          buttons.find((x) => x.dataset.id === task.item.id)?.classList.add('correct');
          fb.className = 'feedback center no';
          const answer = [sayOf(task.item) || task.item.ar, meaningOf(task.item)].filter(Boolean).join(' · ');
          fb.textContent = t('player.thatWas', { answer });
        }
        cont.disabled = false;
      });
      return b;
    });
    setTimeout(() => playItem(task.item.id), 250);
    return [
      h('p', { class: 'center' }, prompt),
      h('div', { class: 'audio-row' },
        h('button', { class: 'btn', type: 'button', onclick: () => playItem(task.item.id, 1) }, `▶ ${t('player.playAgain')}`),
        h('button', { class: 'btn', type: 'button', onclick: () => playItem(task.item.id, 0.75) }, t('player.slow'))),
      h('div', { class: 'choices' }, buttons),
      fb,
      h('div', { class: 'footer-actions' }, cont),
    ];
  }

  function read(task) {
    const { item, display } = task;
    const say = sayOf(item);
    const reveal = h('div', { hidden: true },
      h('div', { class: 'muted' }, item.name ? ar(item.name, 'm', { tag: 'span' }) : '', say ? (item.name ? ` · ${say}` : say) : ''),
      meaningOf(item) && h('div', { class: 'meaning' }, meaningOf(item)),
      display.form && h('p', { class: 'muted small' }, t('player.formShown', { form: t(`player.forms.${display.form}`) })),
      audioControls(item));
    const actions = h('div', { class: 'footer-actions' });
    const show = h('button', { class: 'btn primary', type: 'button' }, t('player.showAnswer'));
    show.addEventListener('click', () => {
      reveal.hidden = false;
      playItem(item.id);
      actions.replaceChildren(
        h('button', { class: 'btn bad', type: 'button', onclick: () => { record(false); next(); } }, t('player.notYet')),
        h('button', { class: 'btn good', type: 'button', onclick: () => { record(true); sfx.correct(); next(); } }, t('player.gotIt')));
    });
    actions.append(show);
    return [
      h('p', { class: 'center muted' }, t('player.readHint')),
      h('div', { class: 'card stage' }, arText(display.text, isQuran ? 'l' : 'xl'), reveal),
      actions,
    ];
  }

  function wrap() {
    const score = scorePercent(results);
    const xpEl = h('div', { class: 'xp', 'aria-live': 'polite' }, '');
    const list = h('div', { class: 'reward-list' });
    const status = h('p', { class: 'muted center small' }, t('player.saving'));
    const home = h('button', { class: 'btn', type: 'button', disabled: true, onclick: onExit }, t('player.backHome'));
    const more = h('button', { class: 'btn gold', type: 'button', disabled: true, onclick: () => (onNext ? onNext() : onExit()) }, t('reward.keepGoing'));
    const path = mode === 'review' ? `/progress/${lesson.id}/review` : `/progress/${lesson.id}/complete`;
    const item = (ico, cls, title, sub) => h('div', { class: 'reward' }, h('div', { class: `ico ${cls}`, 'aria-hidden': 'true' }, ico), h('div', {}, h('b', {}, title), sub && h('span', { class: 'muted small' }, sub)));
    api(path, { method: 'POST', body: { score } })
      .then((r) => {
        const w = r.reward;
        sfx.fanfare();
        confetti();
        countUp(xpEl, w.xpGained, (n) => t('reward.xp', { n }));
        let delay = 0;
        const add = (el) => { el.style.animationDelay = `${(delay += 0.15)}s`; list.append(el); };
        if (w.streakExtended) add(item('🔥', 'flame', t('reward.streak', { n: w.streak }), t('reward.streakUp')));
        if (w.freezesUsed) add(item('🧊', 'tile', t('reward.freezeUsed')));
        if (w.earnedFreeze) add(item('🧊', 'tile', t('reward.freezeEarned')));
        if (w.goalReachedNow) add(item('🎯', 'gold', t('reward.goal')));
        if (w.leveledUp) add(item('⭐', 'gold', t('reward.levelUp', { n: w.level }), t('reward.levelUpSub')));
        for (const b of w.badges) {
          add(item(BADGE_ICONS[b] || '🏅', 'gold', t(`badges.${b}`)[0], `${t('reward.newBadge')} · ${t(`badges.${b}`)[1]}`));
          setTimeout(() => sfx.badge(), 900);
        }
        status.textContent = mode === 'review'
          ? t('player.nextReview', { n: Math.max(1, Math.round((r.reviewDueAt - Date.now()) / 86_400_000)) })
          : r.notified ? t('player.mentorTold') : t('player.saved');
      })
      .catch((e) => { status.textContent = t('player.couldNotSave', { msg: errorText(e) }); })
      .finally(() => { home.disabled = false; more.disabled = false; });
    return [
      h('div', { class: 'celebrate' },
        h('div', { class: 'burst' }, mode === 'review' ? t('player.reviewComplete') : t('player.lessonComplete')),
        h('h1', { style: { marginTop: '6px' } }, L(lesson.title)),
        xpEl,
        h('p', { class: 'muted' }, t('player.score', { n: score })),
        h('div', { class: 'row', style: { justifyContent: 'center', gap: '14px' } },
          lesson.items.slice(0, 8).map((i) => ar(i.ar, 'm', { tag: 'span', quran: isQuran })))),
      list, status,
      h('div', { class: 'footer-actions' }, home, more),
    ];
  }

  function render() {
    if (s >= plan.length) { onExit(); return; }
    const task = plan[s].tasks[t0];
    const body = {
      meet, listen, trace,
      recognise: (x) => choose(x, t('player.whichHeard')),
      distinguish: (x) => choose(x, t('player.whichOfTwo')),
      read, wrap,
    }[task.type](task);
    root.replaceChildren(header(), h('div', { style: { marginTop: '16px' } }, body));
    window.scrollTo(0, 0);
  }

  while (s < plan.length && plan[s].tasks.length === 0) s++;
  render();
  return root;
}

