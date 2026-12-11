import '@fontsource/noto-naskh-arabic/400.css';
import '@fontsource/noto-naskh-arabic/700.css';
import '@fontsource/amiri/400.css';
import './styles.css';
import { h, ar, api, content, timeAgo, playItem, bustAudioCache, ApiError } from './lib.js';
import { lessonPlayer } from './player.js';
import { enablePush, pushState, registerServiceWorker } from './push.js';

const app = document.getElementById('app');
const state = { me: null };

// ---------------------------------------------------------------- theme
const savedTheme = localStorage.getItem('theme');
if (savedTheme) document.documentElement.dataset.theme = savedTheme;
function setTheme(v) {
  if (v === 'system') { delete document.documentElement.dataset.theme; localStorage.removeItem('theme'); }
  else { document.documentElement.dataset.theme = v; localStorage.setItem('theme', v); }
}

// ---------------------------------------------------------------- chrome
function topbar() {
  const role = state.me?.user.role;
  return h('header', { class: 'topbar' },
    h('a', { class: 'brand', href: '#/' }, 'Qirāʾa', h('span', { class: 'ar', lang: 'ar' }, 'قِرَاءَة')),
    state.me && h('nav', { class: 'nav' },
      role === 'learner' && h('a', { class: 'icon-btn', href: '#/path' }, 'Lessons'),
      role === 'learner' && h('a', { class: 'icon-btn', href: '#/notes' }, 'Notes'),
      role === 'mentor' && h('a', { class: 'icon-btn', href: '#/mentor/audio' }, 'Audio'),
      h('a', { class: 'icon-btn', href: '#/settings' }, 'Settings')));
}

function page(...children) {
  app.replaceChildren(topbar(), ...children);
}

function errorBox() { return h('div', { class: 'error', role: 'alert' }); }

// ---------------------------------------------------------------- auth
// Sign-in goes through Firebase Authentication (Google, or email + password with a
// verified email). The Firebase ID token is exchanged for our own session cookie.
let fb = null;
const loadFirebase = async () => (fb ||= await import('./firebase.js'));

async function finishSignIn(user, profile) {
  const idToken = await user.getIdToken(true);
  try {
    const r = await api('/auth/firebase', { method: 'POST', body: { idToken, ...profile } });
    if (r.needsProfile) return profileView(user, r);
  } catch (e) {
    if (e.code === 'email_not_verified') return verifyView(user);
    throw e;
  }
  await fb.firebaseSignOut(); // our HttpOnly cookie is the session from here on
  await loadMe();
  location.hash = '#/';
  route();
}

async function authView(mode, initialError) {
  page(h('div', { class: 'card' }, h('p', { class: 'muted' }, 'Loading sign-in…')));
  await loadFirebase();
  const pending = await fb.pendingRedirectUser();
  if (pending) return finishSignIn(pending).catch(async (e) => { await fb.firebaseSignOut(); authView(mode, e); });

  const err = errorBox();
  const showErr = (e) => { err.textContent = e.message && !e.code?.startsWith?.('auth/') ? e.message : fb.friendlyError(e); };
  const busy = (btn, on) => { btn.disabled = on; };
  const signup = mode === 'signup';
  if (initialError) queueMicrotask(() => showErr(initialError));

  const google = h('button', { class: 'btn block', type: 'button' }, h('span', { 'aria-hidden': 'true', style: { fontWeight: 700, color: '#4285F4' } }, 'G'), 'Continue with Google');
  google.addEventListener('click', async () => {
    busy(google, true); err.textContent = '';
    try { const user = await fb.googleSignIn(); if (user) await finishSignIn(user); }
    catch (e) { showErr(e); } finally { busy(google, false); }
  });

  const submit = h('button', { class: 'btn primary block', type: 'submit', style: { marginTop: '8px' } }, signup ? 'Create account' : 'Sign in');
  const form = h('form', {},
    signup && [h('label', { for: 'name' }, 'Your name'), h('input', { id: 'name', name: 'name', autocomplete: 'name', required: true })],
    h('label', { for: 'email' }, 'Email'), h('input', { id: 'email', name: 'email', type: 'email', autocomplete: 'email', required: true }),
    h('label', { for: 'password' }, 'Password'),
    h('input', { id: 'password', name: 'password', type: 'password', minlength: 8, required: true, autocomplete: signup ? 'new-password' : 'current-password' }),
    submit);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(form));
    busy(submit, true); err.textContent = '';
    try {
      const user = signup ? await fb.emailSignUp(f.email.trim(), f.password, f.name?.trim()) : await fb.emailSignIn(f.email.trim(), f.password);
      await finishSignIn(user);
    } catch (x) { showErr(x); } finally { busy(submit, false); }
  });

  const forgot = h('button', { class: 'btn ghost small', type: 'button', style: { padding: '6px 0' } }, 'Forgot password?');
  forgot.addEventListener('click', async () => {
    const email = form.email.value.trim();
    if (!email) { err.textContent = 'Type your email above first.'; return; }
    try { await fb.resetPassword(email); err.textContent = ''; forgot.textContent = 'If that account exists, a reset link is on its way.'; }
    catch (x) { showErr(x); }
  });

  page(h('div', { class: 'card stack' },
    h('h1', {}, signup ? 'Create your account' : 'Welcome back'),
    h('p', { class: 'muted' }, signup ? 'Learn to read Arabic with a mentor beside you.' : 'Sign in to continue where you left off.'),
    google,
    h('p', { class: 'muted small center' }, 'or with email'),
    form, err,
    !signup && forgot,
    h('p', { class: 'muted small center', style: { marginTop: '14px' } },
      signup ? ['Already have an account? ', h('a', { href: '#/login' }, 'Sign in')] : ['New here? ', h('a', { href: '#/signup' }, 'Create an account')])));
}

function profileView(user, info) {
  const err = errorBox();
  const form = h('form', { class: 'card' },
    h('h1', {}, 'One last step'),
    h('p', { class: 'muted' }, `Signed in as ${info.email}. How will you use the app?`),
    h('label', { for: 'pname' }, 'Your name'), h('input', { id: 'pname', name: 'name', value: info.name || user.displayName || '', required: true, autocomplete: 'name' }),
    h('label', {}, 'I am a'),
    h('div', { class: 'segmented' },
      h('input', { type: 'radio', id: 'r-learner', name: 'role', value: 'learner', checked: true }), h('label', { for: 'r-learner' }, 'Learner'),
      h('input', { type: 'radio', id: 'r-mentor', name: 'role', value: 'mentor' }), h('label', { for: 'r-mentor' }, 'Mentor')),
    h('p', { class: 'muted small', style: { marginTop: '10px' } }, 'Your role can’t be changed later.'),
    err,
    h('button', { class: 'btn primary block', type: 'submit', style: { marginTop: '8px' } }, 'Continue'));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(form));
    try { await finishSignIn(user, { role: f.role, name: f.name.trim() }); } catch (x) { err.textContent = x.message; }
  });
  page(form);
}

function verifyView(user) {
  const msg = h('p', { class: 'muted small' });
  const done = h('button', { class: 'btn primary block', type: 'button' }, 'I’ve verified my email');
  done.addEventListener('click', async () => {
    await user.reload();
    if (!user.emailVerified) { msg.textContent = 'Not verified yet — open the link in the email, then try again.'; return; }
    try { await finishSignIn(user); } catch (x) { msg.textContent = x.message; }
  });
  const resend = h('button', { class: 'btn ghost block', type: 'button' }, 'Send the email again');
  resend.addEventListener('click', async () => {
    try { await fb.resendVerification(user); msg.textContent = 'Sent. Check your inbox and spam folder.'; } catch (x) { msg.textContent = fb.friendlyError(x); }
  });
  page(h('div', { class: 'card stack' },
    h('h1', {}, 'Check your email'),
    h('p', {}, `We sent a verification link to ${user.email}. Open it, then come back here.`),
    done, resend, msg,
    h('button', { class: 'btn ghost small', type: 'button', onclick: async () => { await fb.firebaseSignOut(); authView('login'); } }, 'Use a different account')));
}

async function loadMe() {
  try { state.me = await api('/me'); } catch (e) { if (e.status === 401) state.me = null; else throw e; }
  return state.me;
}

// ---------------------------------------------------------------- learner home (§7)
async function learnerHome() {
  const data = await api('/home');
  const children = [];
  const c = data.continue;
  children.push(h('div', { class: 'crumb' }, c ? c.breadcrumb : 'Level 0 complete'));
  children.push(h('div', { class: 'bar', role: 'progressbar', 'aria-label': 'Level progress', 'aria-valuenow': data.progress.percent, 'aria-valuemin': 0, 'aria-valuemax': 100 },
    h('span', { style: { width: `${data.progress.percent}%` } })));
  children.push(h('p', { class: 'muted small', style: { marginTop: '6px' } }, `${data.progress.done} of ${data.progress.total} lessons · ${data.progress.percent}%`));

  if (c) {
    children.push(h('a', { class: 'card continue', href: `#/lesson/${c.lessonId}` },
      h('div', { class: 'label' }, c.resumeStep > 0 ? 'Continue' : 'Start'),
      h('div', { class: 'title' }, c.title),
      h('div', { class: 'muted' }, `${c.unitTitle}`),
      h('div', { class: 'btn primary block go' }, c.resumeStep > 0 ? `Continue · step ${c.resumeStep + 1} of 7` : 'Continue')));
  } else {
    children.push(h('div', { class: 'card continue' }, h('div', { class: 'title' }, 'You have finished Level 0. Mabrūk!'), h('p', { class: 'muted' }, 'Keep your reviews going while the next level is prepared.')));
  }

  children.push(h('a', { class: 'card list-link', href: data.review.count ? '#/review' : '#/', style: { marginTop: '12px' }, 'aria-disabled': data.review.count ? null : 'true' },
    h('div', {}, h('div', { style: { fontWeight: 600 } }, `Review (${data.review.count})`), h('div', { class: 'muted small' }, data.review.count ? 'Lessons ready to revisit' : 'Nothing due — well done')),
    h('span', { class: `pill${data.review.count ? '' : ' quiet'}` }, String(data.review.count))));

  if (data.unreadNotes.length) {
    children.push(h('h2', {}, `Notes from ${data.unreadNotes[0].mentor_name}`));
    for (const n of data.unreadNotes) children.push(noteCard(n, true));
  } else if (!data.mentor) {
    children.push(linkMentorCard());
  }
  page(...children);
}

function noteCard(n, markable) {
  const card = h('div', { class: 'card note' }, h('div', {}, n.body), h('div', { class: 'meta' }, `${n.mentor_name} · ${timeAgo(n.created_at)}`));
  if (markable) {
    card.append(h('button', { class: 'btn ghost small', type: 'button', style: { padding: '6px 0', marginTop: '6px' }, onclick: async (e) => {
      e.target.disabled = true;
      await api(`/notes/${n.id}/read`, { method: 'POST', body: {} });
      card.remove();
    } }, 'Mark as read'));
  }
  return card;
}

function linkMentorCard() {
  const err = errorBox();
  const input = h('input', { id: 'code', placeholder: 'e.g. 7KQ2MX9P', autocomplete: 'off', style: { textTransform: 'uppercase', letterSpacing: '0.12em' } });
  const form = h('form', { class: 'card', style: { marginTop: '24px' } },
    h('div', { style: { fontWeight: 600 } }, 'Link with your mentor'),
    h('p', { class: 'muted small' }, 'Ask your mentor for an invite code. They will see your progress and can send you notes.'),
    input, err,
    h('button', { class: 'btn primary block', type: 'submit', style: { marginTop: '10px' } }, 'Link'));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await api('/link', { method: 'POST', body: { code: input.value } }); await loadMe(); route(); }
    catch (x) { err.textContent = x.message; }
  });
  return form;
}

async function lessonView(id, mode = 'learn', onDone) {
  const lesson = await content(`lessons/${id}.json`);
  let resumeStep = 0;
  if (mode === 'learn') {
    const { progress } = await api('/progress');
    const row = progress.find((p) => p.lesson_id === id);
    if (row?.status === 'in_progress') resumeStep = row.step;
  }
  app.replaceChildren(lessonPlayer(lesson, { mode, resumeStep, onExit: onDone || (() => { location.hash = '#/'; }) }));
}

async function reviewView() {
  const data = await api('/home');
  const ids = data.review.lessonIds;
  if (!ids.length) { location.hash = '#/'; return; }
  let i = 0;
  const nextLesson = () => {
    i++;
    if (i < ids.length) lessonView(ids[i], 'review', nextLesson);
    else location.hash = '#/';
  };
  await lessonView(ids[0], 'review', nextLesson);
}

async function pathView() {
  const [catalog, { progress }] = await Promise.all([content('catalog.json'), api('/progress')]);
  const status = new Map(progress.map((p) => [p.lesson_id, p.status]));
  const out = [h('h1', {}, 'Lessons')];
  for (const level of catalog.levels) {
    out.push(h('p', { class: 'muted' }, `Level ${level.number} · ${level.title}`));
    for (const unit of level.units) {
      out.push(h('h2', {}, `Unit ${unit.number} · ${unit.title}`));
      out.push(h('div', { class: 'card' }, unit.lessons.map((l) => h('a', { class: 'item-row list-link', href: `#/lesson/${l.id}` },
        h('span', {}, `${l.number}. ${l.title}`),
        h('span', { class: 'tag' }, status.get(l.id) === 'completed' ? 'done ✓' : status.get(l.id) === 'in_progress' ? 'started' : l.status)))));
    }
  }
  if (catalog.quranSource) out.push(h('p', { class: 'muted small', style: { marginTop: '18px' } }, `Qur'anic text: ${catalog.quranSource.name}, ${catalog.quranSource.script}.`));
  page(...out);
}

async function notesView() {
  const { notes } = await api('/notes');
  page(h('h1', {}, 'Notes'),
    notes.length ? notes.map((n) => noteCard(n, !n.read_at)) : h('p', { class: 'muted' }, 'No notes yet. Your mentor’s notes will appear here.'));
}

// ---------------------------------------------------------------- settings
async function settingsView() {
  const push = await pushState();
  const pushMsg = h('p', { class: 'muted small' }, push.message);
  const pushBtn = h('button', { class: 'btn', type: 'button', disabled: !push.canEnable }, push.subscribed ? 'Notifications on ✓' : 'Turn on notifications');
  pushBtn.addEventListener('click', async () => {
    try { pushMsg.textContent = await enablePush(state.me.vapidPublicKey); pushBtn.textContent = 'Notifications on ✓'; }
    catch (e) { pushMsg.textContent = e.message; }
  });
  const theme = h('select', { id: 'theme' },
    ['system', 'light', 'dark'].map((v) => h('option', { value: v, selected: (localStorage.getItem('theme') || 'system') === v }, v[0].toUpperCase() + v.slice(1))));
  theme.addEventListener('change', () => setTheme(theme.value));
  const u = state.me.user;
  page(
    h('h1', {}, 'Settings'),
    h('div', { class: 'card stack' },
      h('div', {}, h('div', { style: { fontWeight: 600 } }, u.name), h('div', { class: 'muted small' }, `${u.email} · ${u.role}`)),
      u.role === 'learner' && h('div', { class: 'muted small' }, state.me.mentor ? `Mentor: ${state.me.mentor.name}` : 'Not linked to a mentor yet')),
    h('h2', {}, 'Notifications'),
    h('div', { class: 'card' },
      h('p', { class: 'small' }, u.role === 'mentor' ? 'Get a notification when a learner finishes a lesson.' : 'Get a notification when your mentor sends a note.'),
      pushBtn, pushMsg),
    h('h2', {}, 'Appearance'),
    h('div', { class: 'card' }, h('label', { for: 'theme', style: { marginTop: 0 } }, 'Theme'), theme),
    h('button', { class: 'btn block', type: 'button', style: { marginTop: '24px' }, onclick: async () => {
      await api('/auth/logout', { method: 'POST', body: {} });
      state.me = null; location.hash = '#/login';
    } }, 'Sign out'));
}

// ---------------------------------------------------------------- mentor (§7.1)
async function mentorHome() {
  const { learners } = await api('/learners');
  const codeBox = h('div', { class: 'code', 'aria-live': 'polite' });
  const codeMeta = h('p', { class: 'muted small' }, 'Share a code with one learner. Each code works once and lasts 7 days.');
  const gen = h('button', { class: 'btn primary', type: 'button' }, 'Generate invite code');
  gen.addEventListener('click', async () => {
    const r = await api('/invites', { method: 'POST', body: {} });
    codeBox.textContent = r.code;
    codeMeta.textContent = `Expires ${new Date(r.expiresAt).toLocaleDateString()}. Your learner enters it on their home screen.`;
  });
  page(
    h('h1', {}, `Salām, ${state.me.user.name}`),
    h('p', { class: 'muted' }, 'Mentor'),
    h('div', { class: 'card stack' }, h('div', { style: { fontWeight: 600 } }, 'Invite a learner'), codeBox, codeMeta, gen),
    h('h2', {}, `Your learners (${learners.length})`),
    learners.length ? learners.map((l) => h('a', { class: 'card list-link', href: `#/mentor/learner/${l.id}` },
      h('div', {},
        h('div', { style: { fontWeight: 600 } }, l.name),
        h('div', { class: 'muted small' }, l.next ? `Next: ${l.next.breadcrumb}` : 'Level 0 complete'),
        l.lastCompleted && h('div', { class: 'muted small' }, `Last finished: ${l.lastCompleted.title} · ${timeAgo(l.lastCompleted.at)}`),
        h('div', { class: 'bar', style: { marginTop: '8px', width: '180px' } }, h('span', { style: { width: `${Math.round((l.done / l.total) * 100)}%` } }))),
      h('span', { class: 'pill' }, `${l.done}/${l.total}`)))
      : h('p', { class: 'muted' }, 'No learners linked yet. Generate a code above.'));
}

async function mentorLearner(id) {
  const [{ learners }, { progress }, { notes }, catalog] = await Promise.all([
    api('/learners'), api(`/progress?learner=${encodeURIComponent(id)}`), api(`/notes?learner=${encodeURIComponent(id)}`), content('catalog.json')]);
  const l = learners.find((x) => x.id === id);
  if (!l) { location.hash = '#/mentor'; return; }
  const byId = new Map(progress.map((p) => [p.lesson_id, p]));
  const err = errorBox();
  const text = h('textarea', { rows: 4, maxlength: 2000, placeholder: 'Encouragement, a tip, what to focus on next…' });
  const form = h('form', { class: 'card' }, h('label', { style: { marginTop: 0 } }, `Note to ${l.name}`), text, err,
    h('button', { class: 'btn primary', type: 'submit', style: { marginTop: '10px' } }, 'Send note'));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await api('/notes', { method: 'POST', body: { learnerId: id, body: text.value } }); route(); }
    catch (x) { err.textContent = x.message; }
  });
  page(
    h('a', { href: '#/mentor', class: 'small' }, '← Learners'),
    h('h1', { style: { marginTop: '10px' } }, l.name),
    h('p', { class: 'muted' }, `${l.done} of ${l.total} lessons · ${l.reviewDue} due for review`),
    form,
    notes.length > 0 && [h('h2', {}, 'Sent notes'), notes.slice(0, 5).map((n) => h('div', { class: 'card note' }, n.body,
      h('div', { class: 'meta' }, `${timeAgo(n.created_at)} · ${n.read_at ? 'read' : 'unread'}`)))],
    h('h2', {}, 'Progress'),
    catalog.levels[0].units.map((u) => h('div', { class: 'card' }, h('div', { style: { fontWeight: 600, marginBottom: '6px' } }, `Unit ${u.number} · ${u.title}`),
      u.lessons.map((ls) => {
        const p = byId.get(ls.id);
        return h('div', { class: 'item-row small' }, h('span', {}, `${ls.number}. ${ls.title}`),
          h('span', { class: 'tag' }, p?.status === 'completed' ? `${p.score ?? '–'}% ✓` : p ? `step ${p.step + 1}` : '—'));
      }))));
}

async function mentorAudio(lessonId) {
  const catalog = await content('catalog.json');
  const lessons = catalog.levels.flatMap((lv) => lv.units.flatMap((u) => u.lessons.map((l) => ({ ...l, unit: u }))));
  const current = lessonId || lessons[0].id;
  const select = h('select', {}, lessons.map((l) => h('option', { value: l.id, selected: l.id === current }, `U${l.unit.number}·L${l.number} ${l.title}`)));
  select.addEventListener('change', () => { location.hash = `#/mentor/audio/${select.value}`; });
  const [lesson, { recordings }] = await Promise.all([content(`lessons/${current}.json`), api('/recordings')]);
  const have = new Set(recordings.map((r) => r.item_id));
  const rows = lesson.items.map((item) => recorderRow(item, have.has(item.id)));
  page(
    h('h1', {}, 'Your recordings'),
    h('p', { class: 'muted small' }, 'Your linked learners hear your voice instead of the default audio. Record in a quiet room, about 1–2 seconds per item.'),
    select,
    h('div', { class: 'card', style: { marginTop: '14px' } }, rows));
}

function recorderRow(item, recorded) {
  const status = h('span', { class: 'tag' }, recorded ? 'your voice ✓' : 'default audio');
  const rec = h('button', { class: 'btn', type: 'button' }, '● Record');
  const file = h('input', { type: 'file', accept: 'audio/*', style: { display: 'none' } });
  const upload = async (blob) => {
    status.textContent = 'uploading…';
    try {
      await api(`/audio/${encodeURIComponent(item.id)}`, { method: 'POST', raw: blob, headers: { 'content-type': (blob.type || 'audio/webm').split(';')[0] } });
      status.textContent = 'your voice ✓'; bustAudioCache();
    } catch (e) { status.textContent = e.message; }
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
        stream.getTracks().forEach((t) => t.stop());
        upload(new Blob(chunks, { type: recorder.mimeType || 'audio/webm' }));
        recorder = null; rec.textContent = '● Record';
      };
      recorder.start(); rec.textContent = '■ Stop';
    } catch { status.textContent = 'microphone not available — upload a file instead'; }
  });
  return h('div', { class: 'item-row' },
    h('div', {}, ar(item.ar, 'm', { quran: item.type === 'quran' }), h('div', { class: 'muted small' }, `${item.translit} · ${item.en}`), status),
    h('div', { class: 'row' },
      h('button', { class: 'btn ghost', type: 'button', onclick: () => playItem(item.id), 'aria-label': 'Play current audio' }, '▶'),
      rec,
      h('button', { class: 'btn ghost', type: 'button', onclick: () => file.click() }, 'Upload'), file));
}

// ---------------------------------------------------------------- router
async function route() {
  const hash = location.hash.replace(/^#/, '') || '/';
  try {
    if (!state.me) await loadMe();
    if (!state.me) {
      if (hash === '/signup') return authView('signup');
      return authView('login');
    }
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
    return learnerHome();
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) { state.me = null; return authView('login'); }
    page(h('div', { class: 'card' }, h('p', {}, 'Something went wrong.'), h('p', { class: 'muted small' }, e.message),
      h('button', { class: 'btn', type: 'button', onclick: route }, 'Try again')));
  }
}

window.addEventListener('hashchange', route);
registerServiceWorker();
route();
