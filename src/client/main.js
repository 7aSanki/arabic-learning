import '@fontsource/noto-naskh-arabic/400.css';
import '@fontsource/noto-naskh-arabic/700.css';
import '@fontsource/amiri/400.css';
import '@fontsource/nunito/400.css';
import '@fontsource/nunito/700.css';
import '@fontsource/nunito/800.css';
import '@fontsource/baloo-bhaijaan-2/400.css';
import '@fontsource/baloo-bhaijaan-2/700.css';
import '@fontsource/m-plus-rounded-1c/400.css';
import '@fontsource/m-plus-rounded-1c/700.css';
import '@fontsource/m-plus-rounded-1c/800.css';
import './styles.css';
import { h, ar, api, content, playItem, bustAudioCache, ApiError } from './lib.js';
import { lessonPlayer, BADGE_ICONS } from './player.js';
import { enablePush, pushState, registerServiceWorker } from './push.js';
import { t, L, LANGS, DICTS, getLang, setLang, applyDocument, crumb, fmtDate, timeAgo, pickOne, greetingKey, errorText, pron, fmtNum, fmtPct } from './i18n.js';
import { soundOn, setSound } from './celebrate.js';

const app = document.getElementById('app');
const state = { me: null };
applyDocument();

// ---------------------------------------------------------------- theme
const savedTheme = localStorage.getItem('theme');
if (savedTheme) document.documentElement.dataset.theme = savedTheme;
function setTheme(v) {
  if (v === 'system') { delete document.documentElement.dataset.theme; localStorage.removeItem('theme'); }
  else { document.documentElement.dataset.theme = v; localStorage.setItem('theme', v); }
}

// ---------------------------------------------------------------- chrome
const flameSvg = () => {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'flame-icon'); s.setAttribute('aria-hidden', 'true');
  s.innerHTML = '<path fill="currentColor" d="M12 2c1 3.5-1.5 5-1.5 7.5 0 1.4 1 2.5 2.3 2.5 1.6 0 2.4-1.4 2.2-3.2C17.8 10.6 19 13 19 15.5 19 19.1 15.9 22 12 22s-7-2.9-7-6.5C5 10 10.5 7.5 12 2z"/>';
  return s;
};
function goalRing(xp, goal) {
  const r = 18, c = 2 * Math.PI * r, pct = Math.min(1, goal ? xp / goal : 0);
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 46 46'); s.setAttribute('class', `ring${pct >= 1 ? ' done' : ''}`); s.setAttribute('aria-hidden', 'true');
  s.innerHTML = `<circle class="track" cx="23" cy="23" r="${r}" fill="none" stroke-width="6"/>
    <circle class="fill" cx="23" cy="23" r="${r}" fill="none" stroke-width="6" stroke-linecap="round"
      stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - pct)}" transform="rotate(-90 23 23)"/>`;
  return s;
}

function topbar(active) {
  const role = state.me?.user.role;
  const link = (href, key) => h('a', { class: 'icon-btn', href, 'aria-current': active === key ? 'page' : null }, t(`nav.${key}`));
  return h('header', { class: 'topbar' },
    h('a', { class: 'brand', href: '#/' }, h('span', { class: 'mark', 'aria-hidden': 'true' }, 'ق'), t('brand')),
    state.me && h('nav', { class: 'nav' },
      role === 'learner' && link('#/path', 'lessons'),
      role === 'learner' && link('#/badges', 'badges'),
      role === 'mentor' && link('#/mentor/audio', 'audio'),
      link('#/settings', 'settings')));
}
function page(active, ...children) { app.replaceChildren(topbar(active), ...children); }
const errorBox = () => h('div', { class: 'error', role: 'alert' });

function langSwitch() {
  return h('div', { class: 'lang-switch', role: 'group', 'aria-label': t('settings.language') },
    LANGS.map((code) => h('button', {
      type: 'button', lang: code, 'aria-pressed': String(getLang() === code),
      onclick: () => changeLang(code),
    }, DICTS[code].langName)));
}
async function changeLang(code) {
  setLang(code);
  fb?.setAuthLanguage?.(code);
  if (state.me) {
    try { state.me.prefs = (await api('/me/prefs', { method: 'PUT', body: { lang: code } })).prefs; } catch { /* offline: keep local */ }
  }
  route();
}

// ---------------------------------------------------------------- sign-in (Firebase)
let fb = null;
const loadFirebase = async () => {
  fb ||= await import('./firebase.js');
  fb.setAuthLanguage(getLang());
  return fb;
};

async function finishSignIn(user, profile) {
  const idToken = await user.getIdToken(true);
  try {
    const r = await api('/auth/firebase', { method: 'POST', body: { idToken, ...profile } });
    if (r.needsProfile) return profileView(user, r);
  } catch (e) {
    if (e.code === 'email_not_verified') return verifyView(user);
    throw e;
  }
  await fb.firebaseSignOut();
  await loadMe();
  location.hash = '#/';
  route();
}

async function authView(mode, initialError) {
  page(null, h('div', { class: 'card' }, h('p', { class: 'muted' }, t('common.loading'))));
  await loadFirebase();
  const pending = await fb.pendingRedirectUser();
  if (pending) return finishSignIn(pending).catch(async (e) => { await fb.firebaseSignOut(); authView(mode, e); });

  const err = errorBox();
  const showErr = (e) => { err.textContent = errorText(e); };
  if (initialError) queueMicrotask(() => showErr(initialError));
  const signup = mode === 'signup';

  const google = h('button', { class: 'btn block', type: 'button' }, h('span', { 'aria-hidden': 'true', style: { fontWeight: 800, color: '#4285F4' } }, 'G'), t('auth.google'));
  google.addEventListener('click', async () => {
    google.disabled = true; err.textContent = '';
    try { const user = await fb.googleSignIn(); if (user) await finishSignIn(user); }
    catch (e) { showErr(e); } finally { google.disabled = false; }
  });

  const submit = h('button', { class: 'btn primary block', type: 'submit', style: { marginTop: '12px' } }, signup ? t('auth.createAccount') : t('auth.signIn'));
  const form = h('form', {},
    signup && [h('label', { for: 'name' }, t('auth.name')), h('input', { id: 'name', name: 'name', autocomplete: 'name', required: true })],
    h('label', { for: 'email' }, t('auth.email')), h('input', { id: 'email', name: 'email', type: 'email', autocomplete: 'email', required: true, dir: 'ltr' }),
    h('label', { for: 'password' }, t('auth.password')),
    h('input', { id: 'password', name: 'password', type: 'password', minlength: 8, required: true, dir: 'ltr', autocomplete: signup ? 'new-password' : 'current-password' }),
    submit);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(form));
    submit.disabled = true; err.textContent = '';
    try {
      const user = signup ? await fb.emailSignUp(f.email.trim(), f.password, f.name?.trim()) : await fb.emailSignIn(f.email.trim(), f.password);
      await finishSignIn(user);
    } catch (x) { showErr(x); } finally { submit.disabled = false; }
  });

  const forgot = h('button', { class: 'btn ghost small', type: 'button', style: { padding: '6px 0' } }, t('auth.forgot'));
  forgot.addEventListener('click', async () => {
    const email = form.email.value.trim();
    if (!email) { err.textContent = t('auth.typeEmailFirst'); return; }
    try { await fb.resetPassword(email); err.textContent = ''; forgot.textContent = t('auth.resetSent'); } catch (x) { showErr(x); }
  });

  page(null,
    h('div', { class: 'auth-hero' }, ar('اقْرَأْ', 'l'), h('h1', {}, signup ? t('auth.createTitle') : t('auth.welcomeBack')),
      h('p', { class: 'muted' }, signup ? t('auth.createSub') : t('auth.welcomeSub'))),
    h('div', { class: 'card stack' },
      google,
      h('p', { class: 'muted small center' }, t('auth.orEmail')),
      form, err,
      !signup && forgot),
    h('p', { class: 'muted small center', style: { marginTop: '14px' } },
      signup ? [t('auth.haveAccount'), ' ', h('a', { href: '#/login' }, t('auth.signInLink'))] : [t('auth.newHere'), ' ', h('a', { href: '#/signup' }, t('auth.createLink'))]),
    langSwitch());
}

function profileView(user, info) {
  const err = errorBox();
  const form = h('form', { class: 'card' },
    h('h1', {}, t('profile.title')),
    h('p', { class: 'muted' }, t('profile.signedInAs', { email: info.email })),
    h('label', { for: 'pname' }, t('auth.name')), h('input', { id: 'pname', name: 'name', value: info.name || user.displayName || '', required: true, autocomplete: 'name' }),
    h('label', {}, t('profile.iAm')),
    h('div', { class: 'segmented' },
      h('input', { type: 'radio', id: 'r-learner', name: 'role', value: 'learner', checked: true }), h('label', { for: 'r-learner' }, t('profile.learner')),
      h('input', { type: 'radio', id: 'r-mentor', name: 'role', value: 'mentor' }), h('label', { for: 'r-mentor' }, t('profile.mentor'))),
    h('p', { class: 'muted small', style: { marginTop: '10px' } }, t('profile.roleFixed')),
    err,
    h('button', { class: 'btn primary block', type: 'submit', style: { marginTop: '8px' } }, t('profile.continue')));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(form));
    try { await finishSignIn(user, { role: f.role, name: f.name.trim() }); } catch (x) { err.textContent = errorText(x); }
  });
  page(null, form);
}

function verifyView(user) {
  const msg = h('p', { class: 'muted small' });
  const done = h('button', { class: 'btn primary block', type: 'button' }, t('verify.done'));
  done.addEventListener('click', async () => {
    await user.reload();
    if (!user.emailVerified) { msg.textContent = t('verify.notYet'); return; }
    try { await finishSignIn(user); } catch (x) { msg.textContent = errorText(x); }
  });
  const resend = h('button', { class: 'btn ghost block', type: 'button' }, t('verify.resend'));
  resend.addEventListener('click', async () => {
    try { await fb.resendVerification(user); msg.textContent = t('verify.resent'); } catch (x) { msg.textContent = errorText(x); }
  });
  page(null, h('div', { class: 'card stack' },
    h('h1', {}, t('verify.title')),
    h('p', {}, t('verify.sent', { email: user.email })),
    done, resend, msg,
    h('button', { class: 'btn ghost small', type: 'button', onclick: async () => { await fb.firebaseSignOut(); authView('login'); } }, t('verify.other'))));
}

async function loadMe() {
  try { state.me = await api('/me'); } catch (e) { if (e.status === 401) state.me = null; else throw e; }
  if (state.me) syncPrefs();
  return state.me;
}
// The device's language choice and time zone win; tell the server so streaks and notifications match.
function syncPrefs() {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const p = state.me.prefs || {};
  const patch = {};
  if (p.lang !== getLang()) patch.lang = getLang();
  if (p.tz !== tz) patch.tz = tz;
  if (Object.keys(patch).length) api('/me/prefs', { method: 'PUT', body: patch }).then((r) => { state.me.prefs = r.prefs; }).catch(() => {});
}

// ---------------------------------------------------------------- learner home (§7)
async function learnerHome() {
  const [data, catalog] = await Promise.all([api('/home'), content('catalog.json')]);
  const st = data.stats;
  const c = data.continue;
  const lessonMeta = c && catalog.levels.flatMap((lv) => lv.units.flatMap((u) => u.lessons.map((l) => ({ ...l, unit: u, level: lv })))).find((l) => l.id === c.lessonId);
  const firstGlyph = c ? (await content(`lessons/${c.lessonId}.json`).catch(() => null))?.items?.[0]?.ar : null;

  const streakLabel = st.streak > 0 ? (st.doneToday ? t('home.streakDone') : st.streakAtRisk ? t('home.streakRisk') : t('home.streak')) : t('home.streakStart');
  const stats = h('div', { class: 'stats' },
    h('div', { class: `stat flame${st.streak && st.doneToday ? '' : ' cold'}` }, h('div', { class: 'big' }, flameSvg(), fmtNum(st.streak)), h('div', { class: 'lbl' }, streakLabel)),
    h('div', { class: 'stat' }, goalRing(st.today.xp, st.today.goal),
      h('div', { class: 'lbl' }, st.today.xp >= st.today.goal ? t('home.goalDone') : `${fmtNum(st.today.xp)} / ${fmtNum(st.today.goal)}`)),
    h('a', { class: 'stat level', href: '#/badges' }, h('div', { class: 'big' }, '⭐', fmtNum(st.level)), h('div', { class: 'lbl' }, t('home.level', { n: st.level }))));

  const tile = c
    ? h('a', { class: 'tile', href: `#/lesson/${c.lessonId}` },
      h('div', { class: 'crumb' }, crumb(c.levelNumber, c.unitNumber, c.lessonNumber)),
      firstGlyph && h('div', { class: 'glyph', lang: 'ar', dir: 'rtl' }, firstGlyph),
      h('div', { class: 'title' }, L(lessonMeta?.title)),
      h('div', { class: 'unit' }, L(lessonMeta?.unit.title)),
      h('div', { class: 'go' }, c.resumeStep > 0 ? t('home.continueStep', { n: c.resumeStep + 1 }) : (data.progress.done ? t('home.continue') : t('home.start'))))
    : h('div', { class: 'tile' }, h('div', { class: 'title' }, t('home.levelComplete')), h('p', {}, t('home.levelCompleteSub')));

  const levelbar = h('div', { class: 'levelbar' },
    h('div', { class: 'row' }, h('span', {}, t('home.level', { n: st.level })), h('span', {}, t('home.toNext', { n: st.xpForNext - st.xpIntoLevel, next: st.level + 1 }))),
    h('div', { class: 'bar', role: 'progressbar', 'aria-valuenow': st.xpIntoLevel, 'aria-valuemax': st.xpForNext }, h('span', { style: { width: `${Math.round((st.xpIntoLevel / st.xpForNext) * 100)}%` } })),
    h('div', { class: 'row', style: { marginTop: '10px' } }, h('span', {}, t('home.lessonsDone', { done: data.progress.done, total: data.progress.total }))),
    h('div', { class: 'bar thin tilebar' }, h('span', { style: { width: `${data.progress.percent}%` } })));

  const pair = h('div', { class: 'pair' },
    h('a', { class: `pill-card${data.review.count ? ' hot' : ''}`, href: data.review.count ? '#/review' : '#/path' },
      h('div', { class: 'k' }, t('home.review'), h('span', { class: `count${data.review.count ? '' : ' quiet'}` }, fmtNum(data.review.count))),
      h('div', { class: 'v' }, data.review.count ? t('home.reviewDue', { n: data.review.count }) : t('home.reviewNone'))),
    h('a', { class: 'pill-card', href: '#/badges' },
      h('div', { class: 'k' }, t('home.badges'), h('span', { 'aria-hidden': 'true' }, st.badges[0] ? BADGE_ICONS[st.badges[0].id] : '🏅')),
      h('div', { class: 'v' }, t('home.badgesCount', { n: st.badges.length }))));

  const children = [
    h('div', { class: 'greeting' }, t(greetingKey(), { name: state.me.user.name })),
    stats, tile, levelbar, pair,
  ];
  if (data.unreadNotes.length) {
    children.push(h('h2', {}, t('home.notesFrom', { name: data.unreadNotes[0].mentor_name })));
    for (const n of data.unreadNotes) children.push(noteCard(n, true));
  } else if (!data.mentor) {
    children.push(linkMentorCard());
  }
  children.push(h('p', { class: 'cheer' }, pickOne(t('home.cheers'))));
  page('home', ...children);
}

function noteCard(n, markable) {
  const card = h('div', { class: 'card note' }, h('div', {}, n.body), h('div', { class: 'meta' }, `${n.mentor_name} · ${timeAgo(n.created_at)}`));
  if (markable) {
    card.append(h('button', { class: 'btn ghost small', type: 'button', style: { padding: '6px 0', marginTop: '6px' }, onclick: async (e) => {
      e.target.disabled = true;
      await api(`/notes/${n.id}/read`, { method: 'POST', body: {} });
      card.remove();
    } }, t('home.markRead')));
  }
  return card;
}

function linkMentorCard() {
  const err = errorBox();
  const input = h('input', { id: 'code', placeholder: t('link.placeholder'), autocomplete: 'off', dir: 'ltr', style: { textTransform: 'uppercase', letterSpacing: '0.12em' } });
  const form = h('form', { class: 'card', style: { marginTop: '22px' } },
    h('div', { style: { fontWeight: 800 } }, t('link.title')),
    h('p', { class: 'muted small' }, t('link.help')),
    input, err,
    h('button', { class: 'btn primary block', type: 'submit', style: { marginTop: '10px' } }, t('link.button')));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await api('/link', { method: 'POST', body: { code: input.value } }); await loadMe(); route(); } catch (x) { err.textContent = errorText(x); }
  });
  return form;
}

async function lessonView(id, mode = 'learn', onDone, onNext) {
  const lesson = await content(`lessons/${id}.json`);
  let resumeStep = 0;
  if (mode === 'learn') {
    const { progress } = await api('/progress');
    const row = progress.find((p) => p.lesson_id === id);
    if (row?.status === 'in_progress') resumeStep = row.step;
  }
  const goHome = () => { location.hash = '#/'; route(); };
  const nextLesson = async () => {
    const d = await api('/home');
    if (d.continue && d.continue.lessonId !== id) { location.hash = `#/lesson/${d.continue.lessonId}`; } else goHome();
  };
  app.replaceChildren(lessonPlayer(lesson, { mode, resumeStep, onExit: onDone || goHome, onNext: onNext || nextLesson }));
}

async function reviewView() {
  const ids = (await api('/home')).review.lessonIds;
  if (!ids.length) { location.hash = '#/'; return; }
  let i = 0;
  const step = () => { i++; if (i < ids.length) lessonView(ids[i], 'review', home, step); else home(); };
  const home = () => { location.hash = '#/'; route(); };
  await lessonView(ids[0], 'review', home, step);
}

async function pathView() {
  const [catalog, { progress }] = await Promise.all([content('catalog.json'), api('/progress')]);
  const status = new Map(progress.map((p) => [p.lesson_id, p.status]));
  const out = [h('h1', {}, t('path.title'))];
  for (const level of catalog.levels) {
    out.push(h('p', { class: 'muted' }, `${t('path.level', { n: level.number })} · ${L(level.title)}`));
    for (const unit of level.units) {
      out.push(h('h2', {}, `${t('path.unit', { n: unit.number })} · ${L(unit.title)}`));
      out.push(h('div', { class: 'card' }, unit.lessons.map((l) => h('a', { class: 'item-row', href: `#/lesson/${l.id}`, style: { textDecoration: 'none', color: 'inherit' } },
        h('span', {}, L(l.title)),
        h('span', { class: 'tag' }, status.get(l.id) === 'completed' ? `${t('path.done')} ✓` : status.get(l.id) === 'in_progress' ? t('path.started') : t('path.draft'))))));
    }
  }
  page('lessons', ...out);
}

async function badgesView() {
  const st = await api('/badges');
  const earned = new Map(st.badges.map((b) => [b.id, b.earnedAt]));
  const all = Object.keys(BADGE_ICONS);
  page('badges',
    h('h1', {}, t('badges.title')),
    h('p', { class: 'muted' }, t('home.badgesCount', { n: earned.size })),
    h('div', { class: 'badge-grid' }, all.map((id) => h('div', { class: `badge${earned.has(id) ? '' : ' locked'}` },
      h('div', { class: 'medal', 'aria-hidden': 'true' }, BADGE_ICONS[id]),
      h('b', {}, t(`badges.${id}`)[0]),
      h('small', {}, t(`badges.${id}`)[1]),
      h('small', {}, earned.has(id) ? `${t('badges.earned')} · ${fmtDate(earned.get(id))}` : t('badges.locked'))))));
}

async function notesView() {
  const { notes } = await api('/notes');
  page('notes', h('h1', {}, t('notes.title')),
    notes.length ? notes.map((n) => noteCard(n, !n.read_at)) : h('p', { class: 'muted' }, t('notes.empty')));
}

// ---------------------------------------------------------------- settings
async function settingsView() {
  const push = await pushState();
  const pushMsg = h('p', { class: 'muted small' }, push.status && push.status !== 'on' ? t(`settings.${push.status}`) : '');
  const pushBtn = h('button', { class: 'btn', type: 'button', disabled: !push.canEnable }, push.subscribed ? `${t('settings.on')} ✓` : t('settings.turnOn'));
  pushBtn.addEventListener('click', async () => {
    try { pushMsg.textContent = t(`settings.${await enablePush(state.me.vapidPublicKey)}`); pushBtn.textContent = `${t('settings.on')} ✓`; }
    catch (e) { pushMsg.textContent = e.status ? t(`settings.${e.status}`) : errorText(e); }
  });
  const theme = h('select', { id: 'theme' }, ['system', 'light', 'dark'].map((v) => h('option', { value: v, selected: (localStorage.getItem('theme') || 'system') === v }, t(`settings.themes.${v}`))));
  theme.addEventListener('change', () => setTheme(theme.value));
  const u = state.me.user;
  const goal = state.me.prefs?.dailyGoal ?? 30;
  const goals = h('div', { class: 'segmented' }, [10, 30, 60, 100].flatMap((g) => [
    h('input', { type: 'radio', id: `g${g}`, name: 'goal', value: g, checked: g === goal, onchange: async () => {
      state.me.prefs = (await api('/me/prefs', { method: 'PUT', body: { dailyGoal: g } })).prefs;
    } }),
    h('label', { for: `g${g}` }, t(`settings.goals.${g}`)),
  ]));
  const sound = h('div', { class: 'segmented' },
    h('input', { type: 'radio', id: 's-on', name: 'sound', checked: soundOn(), onchange: () => setSound(true) }), h('label', { for: 's-on' }, t('settings.soundOn')),
    h('input', { type: 'radio', id: 's-off', name: 'sound', checked: !soundOn(), onchange: () => setSound(false) }), h('label', { for: 's-off' }, t('settings.soundOff')));
  page('settings',
    h('h1', {}, t('settings.title')),
    h('div', { class: 'card stack' },
      h('div', {}, h('div', { style: { fontWeight: 800 } }, u.name), h('div', { class: 'muted small' }, h('span', { dir: 'ltr' }, u.email), ` · ${t(`settings.roles.${u.role}`)}`)),
      u.role === 'learner' && h('div', { class: 'muted small' }, state.me.mentor ? t('settings.mentor', { name: state.me.mentor.name }) : t('settings.notLinked'))),
    h('h2', {}, t('settings.language')), h('div', { class: 'card' }, langSwitch()),
    u.role === 'learner' && [h('h2', {}, t('settings.dailyGoal')), h('div', { class: 'card' }, goals)],
    h('h2', {}, t('settings.sound')), h('div', { class: 'card' }, sound),
    h('h2', {}, t('settings.notifications')),
    h('div', { class: 'card' }, h('p', { class: 'small' }, u.role === 'mentor' ? t('settings.notifMentor') : t('settings.notifLearner')), pushBtn, pushMsg),
    h('h2', {}, t('settings.appearance')),
    h('div', { class: 'card' }, h('label', { for: 'theme', style: { marginTop: 0 } }, t('settings.theme')), theme),
    h('button', { class: 'btn block', type: 'button', style: { marginTop: '24px' }, onclick: async () => {
      await api('/auth/logout', { method: 'POST', body: {} });
      state.me = null; location.hash = '#/login';
    } }, t('settings.signOut')));
}

// ---------------------------------------------------------------- mentor (§7.1)
async function mentorHome() {
  const { learners } = await api('/learners');
  const codeBox = h('div', { class: 'code', 'aria-live': 'polite' });
  const codeMeta = h('p', { class: 'muted small' }, t('mentor.inviteHelp'));
  const err = errorBox();
  const gen = h('button', { class: 'btn primary', type: 'button' }, t('mentor.generate'));
  gen.addEventListener('click', async () => {
    try {
      const r = await api('/invites', { method: 'POST', body: {} });
      codeBox.textContent = r.code;
      codeMeta.textContent = t('mentor.expires', { date: fmtDate(r.expiresAt) });
    } catch (e) { err.textContent = errorText(e); }
  });
  page('home',
    h('div', { class: 'greeting' }, t('mentor.hello', { name: state.me.user.name })),
    h('div', { class: 'card stack' }, h('div', { style: { fontWeight: 800 } }, t('mentor.inviteTitle')), codeBox, codeMeta, err, gen),
    h('h2', {}, t('mentor.learners')),
    learners.length ? learners.map((l) => h('a', { class: 'card learner-row', href: `#/mentor/learner/${l.id}`, style: { textDecoration: 'none', color: 'inherit' } },
      h('div', { style: { flex: 1 } },
        h('div', { style: { fontWeight: 800 } }, l.name),
        h('div', { class: 'muted small' }, t('mentor.stats', { level: l.level, xp: l.xp, streak: l.streak })),
        h('div', { class: 'muted small' }, l.next ? t('mentor.next', { crumb: l.next.breadcrumb }) : t('mentor.levelDone')),
        l.lastCompleted && h('div', { class: 'muted small' }, t('mentor.lastFinished', { title: l.lastCompleted.title, ago: timeAgo(l.lastCompleted.at) })),
        h('div', { class: 'bar thin tilebar', style: { marginTop: '8px' } }, h('span', { style: { width: `${Math.round((l.done / l.total) * 100)}%` } }))),
      h('span', { class: 'count' }, fmtNum(l.done))))
      : h('p', { class: 'muted' }, t('mentor.noLearners')));
}

async function mentorLearner(id) {
  const [{ learners }, { progress }, { notes }, catalog] = await Promise.all([
    api('/learners'), api(`/progress?learner=${encodeURIComponent(id)}`), api(`/notes?learner=${encodeURIComponent(id)}`), content('catalog.json')]);
  const l = learners.find((x) => x.id === id);
  if (!l) { location.hash = '#/mentor'; return; }
  const byId = new Map(progress.map((p) => [p.lesson_id, p]));
  const err = errorBox();
  const text = h('textarea', { rows: 4, maxlength: 2000, placeholder: t('mentor.notePlaceholder') });
  const form = h('form', { class: 'card' }, h('label', { style: { marginTop: 0 } }, t('mentor.noteTo', { name: l.name })), text, err,
    h('button', { class: 'btn primary', type: 'submit', style: { marginTop: '10px' } }, t('mentor.sendNote')));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await api('/notes', { method: 'POST', body: { learnerId: id, body: text.value } }); route(); } catch (x) { err.textContent = errorText(x); }
  });
  page('home',
    h('a', { href: '#/mentor', class: 'small' }, t('mentor.backToLearners')),
    h('h1', { style: { marginTop: '10px' } }, l.name),
    h('p', { class: 'muted' }, t('mentor.stats', { level: l.level, xp: l.xp, streak: l.streak })),
    h('p', { class: 'muted' }, t('mentor.summary', { done: l.done, total: l.total, due: l.reviewDue })),
    form,
    notes.length > 0 && [h('h2', {}, t('mentor.sentNotes')), notes.slice(0, 5).map((n) => h('div', { class: 'card note' }, n.body,
      h('div', { class: 'meta' }, `${timeAgo(n.created_at)} · ${n.read_at ? t('notes.read') : t('notes.unread')}`)))],
    h('h2', {}, t('mentor.progress')),
    catalog.levels[0].units.map((u) => h('div', { class: 'card' }, h('div', { style: { fontWeight: 800, marginBottom: '6px' } }, `${t('path.unit', { n: u.number })} · ${L(u.title)}`),
      u.lessons.map((ls) => {
        const p = byId.get(ls.id);
        return h('div', { class: 'item-row small' }, h('span', {}, L(ls.title)),
          h('span', { class: 'tag' }, p?.status === 'completed' ? `${fmtPct(p.score ?? 0)} ✓` : p ? t('mentor.stepN', { n: p.step + 1 }) : '—'));
      }))));
}

async function mentorAudio(lessonId) {
  const catalog = await content('catalog.json');
  const lessons = catalog.levels.flatMap((lv) => lv.units.flatMap((u) => u.lessons.map((l) => ({ ...l, unit: u }))));
  const current = lessonId || lessons[0].id;
  const select = h('select', {}, lessons.map((l) => h('option', { value: l.id, selected: l.id === current },
    t('mentor.lessonOption', { unit: l.unit.number, lesson: l.number, title: L(l.title) }))));
  select.addEventListener('change', () => { location.hash = `#/mentor/audio/${select.value}`; });
  const [lesson, { recordings }] = await Promise.all([content(`lessons/${current}.json`), api('/recordings')]);
  const have = new Set(recordings.map((r) => r.item_id));
  page('audio',
    h('h1', {}, t('mentor.recordings')),
    h('p', { class: 'muted small' }, t('mentor.recordingsHelp')),
    select,
    h('div', { class: 'card', style: { marginTop: '14px' } }, lesson.items.map((item) => recorderRow(item, have.has(item.id)))));
}

function recorderRow(item, recorded) {
  const status = h('span', { class: 'tag' }, recorded ? `${t('mentor.yourVoice')} ✓` : t('mentor.defaultAudio'));
  const rec = h('button', { class: 'btn', type: 'button' }, `● ${t('mentor.record')}`);
  const file = h('input', { type: 'file', accept: 'audio/*', style: { display: 'none' } });
  const upload = async (blob) => {
    status.textContent = t('mentor.uploading');
    try {
      await api(`/audio/${encodeURIComponent(item.id)}`, { method: 'POST', raw: blob, headers: { 'content-type': (blob.type || 'audio/webm').split(';')[0] } });
      status.textContent = `${t('mentor.yourVoice')} ✓`; bustAudioCache();
    } catch (e) { status.textContent = errorText(e); }
  };
  file.addEventListener('change', () => file.files[0] && upload(file.files[0]));
  let recorder = null;
  rec.addEventListener('click', async () => {
    if (recorder) { recorder.stop(); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const chunks = [];
      recorder = new MediaRecorder(stream);
      recorder.ondataavailable = (e) => chunks.push(e.data);
      recorder.onstop = () => {
        stream.getTracks().forEach((tr) => tr.stop());
        upload(new Blob(chunks, { type: recorder.mimeType || 'audio/webm' }));
        recorder = null; rec.textContent = `● ${t('mentor.record')}`;
      };
      recorder.start(); rec.textContent = `■ ${t('mentor.stop')}`;
    } catch { status.textContent = t('mentor.micUnavailable'); }
  });
  const say = pron(item);
  return h('div', { class: 'item-row' },
    h('div', {}, ar(item.ar, 'm', { quran: item.type === 'quran' }), h('div', { class: 'muted small' }, [say, L(item.meaning)].filter(Boolean).join(' · ')), status),
    h('div', { class: 'row' },
      h('button', { class: 'btn ghost', type: 'button', onclick: () => playItem(item.id), 'aria-label': t('mentor.playCurrent') }, '▶'),
      rec,
      h('button', { class: 'btn ghost', type: 'button', onclick: () => file.click() }, t('mentor.upload')), file));
}

// ---------------------------------------------------------------- router
async function route() {
  applyDocument();
  const hash = location.hash.replace(/^#/, '') || '/';
  try {
    if (!state.me) await loadMe();
    if (!state.me) return authView(hash === '/signup' ? 'signup' : 'login');
    const role = state.me.user.role;
    let m;
    if (hash === '/login' || hash === '/signup') { location.hash = '#/'; return; }
    if (hash === '/settings') return settingsView();
    if (role === 'mentor') {
      if ((m = hash.match(/^\/mentor\/learner\/(.+)$/))) return mentorLearner(decodeURIComponent(m[1]));
      if ((m = hash.match(/^\/mentor\/audio(?:\/(.+))?$/))) return mentorAudio(m[1] && decodeURIComponent(m[1]));
      return mentorHome();
    }
    if ((m = hash.match(/^\/lesson\/(.+)$/))) return lessonView(decodeURIComponent(m[1]));
    if (hash === '/review') return reviewView();
    if (hash === '/notes') return notesView();
    if (hash === '/path') return pathView();
    if (hash === '/badges') return badgesView();
    return learnerHome();
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) { state.me = null; return authView('login'); }
    page(null, h('div', { class: 'card' }, h('p', {}, t('common.somethingWrong')), h('p', { class: 'muted small' }, errorText(e)),
      h('button', { class: 'btn', type: 'button', onclick: route }, t('common.tryAgain'))));
  }
}

window.addEventListener('hashchange', route);
registerServiceWorker();
route();
