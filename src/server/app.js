// API router for Pages Functions. `handle(request, env, deps)` is pure enough to
// test in Node with a D1/R2 stand-in; deps lets tests inject fetch and the clock.
import { catalog, getLesson, getItem } from './catalog.js';
import { crumbFor, pickLang } from './messages.js';
import { award, statsFor, DAILY_GOALS, safeTz } from './rewards.js';
import { randomToken, newId, inviteCode, sha256Hex } from './crypto.js';
import { notify } from './notify.js';
import { getTtsProvider } from './tts.js';
import { verifyFirebaseIdToken, TokenError } from './firebase-auth.js';

const DAY = 86_400_000;
const SESSION_TTL = 30 * DAY;
const INVITE_TTL = 7 * DAY;
export const REVIEW_INTERVALS_DAYS = [1, 3, 7, 14, 30, 60];
const MAX_AUDIO_BYTES = 5 * 1024 * 1024;

class HttpError extends Error {
  constructor(status, message, code) { super(message); this.status = status; this.code = code; }
}

// Fixed-window rate limit stored in D1, keyed by bucket + client IP (+ user when known).
export const RATE_LIMITS = {
  auth: { limit: 20, windowMs: 10 * 60_000 },
  link: { limit: 10, windowMs: 10 * 60_000 },
  invite: { limit: 20, windowMs: 60 * 60_000 },
};
async function rateLimit(ctx, bucket, extra = '') {
  const { limit, windowMs } = RATE_LIMITS[bucket];
  const ip = ctx.request.headers.get('cf-connecting-ip') || 'local';
  const key = `${bucket}:${ip}:${extra}`;
  const now = ctx.now();
  const row = await ctx.env.DB.prepare(
    `INSERT INTO rate_limits (key, count, reset_at) VALUES (?, 1, ?)
     ON CONFLICT (key) DO UPDATE SET
       count = CASE WHEN rate_limits.reset_at <= ? THEN 1 ELSE rate_limits.count + 1 END,
       reset_at = CASE WHEN rate_limits.reset_at <= ? THEN excluded.reset_at ELSE rate_limits.reset_at END
     RETURNING count, reset_at`,
  ).bind(key, now + windowMs, now, now).first();
  if (row.count > limit) {
    throw new HttpError(429, `Too many attempts. Try again in ${Math.ceil((row.reset_at - now) / 60_000)} min.`, 'rate_limited');
  }
}

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers } });

async function body(ctx) {
  try { return await ctx.request.json(); } catch { throw new HttpError(400, 'Expected a JSON body', 'bad_json'); }
}

function requireUser(ctx, role) {
  if (!ctx.user) throw new HttpError(401, 'Sign in first', 'signed_out');
  if (role && ctx.user.role !== role) throw new HttpError(403, `Only a ${role} can do that`, `only_${role}`);
  return ctx.user;
}

function publicUser(u) {
  return u && { id: u.id, email: u.email, name: u.name, role: u.role };
}
const prefsOf = (u) => ({ lang: pickLang(u.lang), tz: u.tz, dailyGoal: u.daily_goal });

function cookie(token, maxAgeSec) {
  return `sid=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAgeSec}`;
}

async function currentUser(ctx) {
  const m = /(?:^|;\s*)sid=([^;]+)/.exec(ctx.request.headers.get('cookie') || '');
  if (!m) return null;
  const row = await ctx.env.DB.prepare(
    'SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ? AND s.expires_at > ?',
  ).bind(m[1], ctx.now()).first();
  if (row) ctx.sessionToken = m[1];
  return row || null;
}

async function startSession(ctx, user, status = 200) {
  const token = randomToken();
  await ctx.env.DB.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?,?,?)')
    .bind(token, user.id, ctx.now() + SESSION_TTL).run();
  return json({ user: publicUser(user) }, status, { 'set-cookie': cookie(token, SESSION_TTL / 1000) });
}

async function mentorOf(ctx, learnerId) {
  return ctx.env.DB.prepare('SELECT u.* FROM links l JOIN users u ON u.id = l.mentor_id WHERE l.learner_id = ?')
    .bind(learnerId).first();
}

async function assertMentorOf(ctx, learnerId) {
  if (!learnerId || typeof learnerId !== 'string') throw new HttpError(400, 'Which learner?', 'no_learner');
  const link = await ctx.env.DB.prepare('SELECT 1 FROM links WHERE learner_id = ? AND mentor_id = ?')
    .bind(learnerId, ctx.user.id).first();
  if (!link) throw new HttpError(403, 'That learner is not linked to you', 'not_your_learner');
}

async function progressRows(ctx, userId) {
  return (await ctx.env.DB.prepare('SELECT * FROM progress WHERE user_id = ?').bind(userId).all()).results;
}

function summarise(rows, now) {
  const completed = new Set(rows.filter((r) => r.status === 'completed').map((r) => r.lesson_id));
  const order = catalog.lessonOrder;
  const nextId = order.find((id) => !completed.has(id)) || null;
  const due = rows
    .filter((r) => r.status === 'completed' && r.review_due_at != null && r.review_due_at <= now)
    .sort((a, b) => a.review_due_at - b.review_due_at)
    .map((r) => r.lesson_id)
    .filter((id) => getLesson(id));
  const done = order.filter((id) => completed.has(id)).length;
  return { completed, nextId, due, done, total: order.length };
}

// ---------------------------------------------------------------- handlers

/**
 * Exchange a Firebase ID token for our own session cookie.
 * First sign-in returns { needsProfile: true } until the client sends a role and name.
 * Email/password accounts must have a verified email.
 */
async function firebaseSignIn(ctx) {
  await rateLimit(ctx, 'auth');
  const { idToken, role, name } = await body(ctx);
  let claims;
  try {
    claims = await verifyFirebaseIdToken(idToken, ctx.env.FIREBASE_PROJECT_ID, { fetch: ctx.fetch, now: ctx.now });
  } catch (err) {
    if (err instanceof TokenError) throw new HttpError(401, `Sign-in could not be verified: ${err.message}`, 'invalid_token');
    throw err;
  }
  const provider = claims.firebase?.sign_in_provider || 'unknown';
  const email = String(claims.email || '').trim().toLowerCase();
  if (!email) throw new HttpError(400, 'Your account has no email address', 'no_email');
  if (!claims.email_verified) throw new HttpError(403, 'Please verify your email address first', 'email_not_verified');

  const existing = await ctx.env.DB.prepare('SELECT * FROM users WHERE firebase_uid = ?').bind(claims.sub).first();
  if (existing) {
    await ctx.env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND expires_at <= ?').bind(existing.id, ctx.now()).run();
    return startSession(ctx, existing);
  }
  const sameEmail = await ctx.env.DB.prepare('SELECT 1 FROM users WHERE email = ?').bind(email).first();
  if (sameEmail) throw new HttpError(409, 'An account with this email already exists. Sign in the way you did before.', 'email_in_use');
  if (role === undefined) {
    return json({ needsProfile: true, email, name: claims.name || '' });
  }
  if (!['learner', 'mentor'].includes(role)) throw new HttpError(400, 'Role must be learner or mentor', 'bad_role');
  const displayName = String(name || claims.name || '').trim().slice(0, 80) || email.split('@')[0];
  const user = { id: newId(), email, name: displayName, role };
  await ctx.env.DB.prepare('INSERT INTO users (id, email, name, role, firebase_uid, auth_provider, created_at) VALUES (?,?,?,?,?,?,?)')
    .bind(user.id, user.email, user.name, user.role, claims.sub, provider, ctx.now()).run();
  return startSession(ctx, user, 201);
}

async function logout(ctx) {
  if (ctx.sessionToken) await ctx.env.DB.prepare('DELETE FROM sessions WHERE token = ?').bind(ctx.sessionToken).run();
  return json({ ok: true }, 200, { 'set-cookie': cookie('', 0) });
}

async function me(ctx) {
  const user = requireUser(ctx);
  const out = { user: publicUser(user), prefs: prefsOf(user), vapidPublicKey: ctx.env.VAPID_PUBLIC_KEY || null };
  if (user.role === 'learner') out.mentor = publicUser(await mentorOf(ctx, user.id));
  return json(out);
}

async function savePrefs(ctx) {
  const user = requireUser(ctx);
  const { lang, tz, dailyGoal } = await body(ctx);
  const next = {
    lang: lang === undefined ? user.lang : pickLang(lang),
    tz: tz === undefined ? user.tz : safeTz(String(tz)),
    daily_goal: dailyGoal === undefined ? user.daily_goal : (DAILY_GOALS.includes(Number(dailyGoal)) ? Number(dailyGoal) : user.daily_goal),
  };
  await ctx.env.DB.prepare('UPDATE users SET lang = ?, tz = ?, daily_goal = ? WHERE id = ?').bind(next.lang, next.tz, next.daily_goal, user.id).run();
  return json({ prefs: prefsOf({ ...user, ...next }) });
}

async function badges(ctx) {
  const user = requireUser(ctx, 'learner');
  return json(await statsFor(ctx, user));
}

async function createInvite(ctx) {
  const mentor = requireUser(ctx, 'mentor');
  await rateLimit(ctx, 'invite', mentor.id);
  const code = inviteCode();
  const expiresAt = ctx.now() + INVITE_TTL;
  await ctx.env.DB.prepare('INSERT INTO invite_codes (code, mentor_id, created_at, expires_at) VALUES (?,?,?,?)')
    .bind(code, mentor.id, ctx.now(), expiresAt).run();
  return json({ code, expiresAt }, 201);
}

async function linkWithCode(ctx) {
  const learner = requireUser(ctx, 'learner');
  await rateLimit(ctx, 'link', learner.id); // invite codes must not be guessable by brute force
  const code = String((await body(ctx)).code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const invite = await ctx.env.DB.prepare('SELECT * FROM invite_codes WHERE code = ?').bind(code).first();
  if (!invite) throw new HttpError(404, 'That invite code does not exist', 'invite_not_found');
  if (invite.used_by) throw new HttpError(409, 'That invite code has already been used', 'invite_used');
  if (invite.expires_at <= ctx.now()) throw new HttpError(410, 'That invite code has expired', 'invite_expired');
  if (await mentorOf(ctx, learner.id)) throw new HttpError(409, 'You are already linked to a mentor', 'already_linked');
  await ctx.env.DB.batch([
    ctx.env.DB.prepare('UPDATE invite_codes SET used_by = ?, used_at = ? WHERE code = ?').bind(learner.id, ctx.now(), code),
    ctx.env.DB.prepare('INSERT INTO links (learner_id, mentor_id, created_at) VALUES (?,?,?)').bind(learner.id, invite.mentor_id, ctx.now()),
  ]);
  const mentor = await ctx.env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(invite.mentor_id).first();
  await notify(ctx, mentor.id, { kind: 'linked', params: () => ({ name: learner.name }), url: '/#/mentor' });
  return json({ mentor: publicUser(mentor) });
}

async function listLearners(ctx) {
  const mentor = requireUser(ctx, 'mentor');
  const learners = (await ctx.env.DB.prepare(
    'SELECT u.*, l.created_at AS linked_at FROM links l JOIN users u ON u.id = l.learner_id WHERE l.mentor_id = ? ORDER BY u.name',
  ).bind(mentor.id).all()).results;
  const out = [];
  for (const l of learners) {
    const rows = await progressRows(ctx, l.id);
    const s = summarise(rows, ctx.now());
    const last = rows.filter((r) => r.completed_at).sort((a, b) => b.completed_at - a.completed_at)[0];
    const st = await statsFor(ctx, l);
    const lang = pickLang(mentor.lang);
    out.push({
      id: l.id, name: l.name, email: l.email, linked_at: l.linked_at,
      done: s.done, total: s.total, reviewDue: s.due.length,
      xp: st.xp, level: st.level, streak: st.streak, doneToday: st.doneToday, badges: st.badges.length,
      next: s.nextId && { id: s.nextId, title: getLesson(s.nextId).title[lang], breadcrumb: crumbFor(lang, getLesson(s.nextId)) },
      lastCompleted: last && { id: last.lesson_id, title: getLesson(last.lesson_id)?.title[lang], at: last.completed_at },
    });
  }
  return json({ learners: out });
}

async function getProgress(ctx) {
  const user = requireUser(ctx);
  let userId = user.id;
  const learner = ctx.url.searchParams.get('learner');
  if (learner && learner !== user.id) {
    requireUser(ctx, 'mentor');
    await assertMentorOf(ctx, learner);
    userId = learner;
  }
  return json({ progress: await progressRows(ctx, userId) });
}

function lessonOr404(id) {
  const lesson = getLesson(id);
  if (!lesson) throw new HttpError(404, 'Unknown lesson', 'unknown_lesson');
  return lesson;
}

async function saveStep(ctx, lessonId) {
  const user = requireUser(ctx, 'learner');
  lessonOr404(lessonId);
  const step = Math.max(0, Math.min(7, Number((await body(ctx)).step) || 0));
  await ctx.env.DB.prepare(
    `INSERT INTO progress (user_id, lesson_id, status, step, updated_at) VALUES (?,?, 'in_progress', ?, ?)
     ON CONFLICT (user_id, lesson_id) DO UPDATE SET step = excluded.step, updated_at = excluded.updated_at
     WHERE progress.status = 'in_progress'`,
  ).bind(user.id, lessonId, step, ctx.now()).run();
  return json({ ok: true });
}

async function completeLesson(ctx, lessonId) {
  const user = requireUser(ctx, 'learner');
  const lesson = lessonOr404(lessonId);
  const score = Math.max(0, Math.min(100, Math.round(Number((await body(ctx)).score) || 0)));
  const prev = await ctx.env.DB.prepare('SELECT * FROM progress WHERE user_id = ? AND lesson_id = ?').bind(user.id, lessonId).first();
  const firstTime = !prev || prev.status !== 'completed';
  const now = ctx.now();
  await ctx.env.DB.prepare(
    `INSERT INTO progress (user_id, lesson_id, status, step, score, completed_at, review_count, review_due_at, updated_at)
     VALUES (?,?, 'completed', 7, ?, ?, 0, ?, ?)
     ON CONFLICT (user_id, lesson_id) DO UPDATE SET status = 'completed', step = 7, score = excluded.score,
       completed_at = COALESCE(progress.completed_at, excluded.completed_at),
       review_due_at = COALESCE(progress.review_due_at, excluded.review_due_at), updated_at = excluded.updated_at`,
  ).bind(user.id, lessonId, score, now, now + REVIEW_INTERVALS_DAYS[0] * DAY, now).run();
  let notified = null;
  if (firstTime) {
    const mentor = await mentorOf(ctx, user.id);
    if (mentor) {
      notified = await notify(ctx, mentor.id, {
        kind: 'lesson_completed',
        params: (lang) => ({ name: user.name, crumb: crumbFor(lang, lesson), title: lesson.title[lang], score }),
        url: '/#/mentor',
      });
    }
  }
  const reward = await award(ctx, user, { kind: firstTime ? 'lesson' : 'lesson_repeat', lessonId, score });
  return json({ ok: true, firstTime, notified, reward });
}

async function reviewLesson(ctx, lessonId) {
  const user = requireUser(ctx, 'learner');
  lessonOr404(lessonId);
  const score = Math.max(0, Math.min(100, Math.round(Number((await body(ctx)).score) || 0)));
  const row = await ctx.env.DB.prepare('SELECT * FROM progress WHERE user_id = ? AND lesson_id = ?').bind(user.id, lessonId).first();
  if (!row || row.status !== 'completed') throw new HttpError(409, 'Finish the lesson before reviewing it', 'review_before_finish');
  // A weak review (<60%) resets the interval; otherwise step up the ladder.
  const count = score < 60 ? 0 : row.review_count + 1;
  const days = REVIEW_INTERVALS_DAYS[Math.min(count, REVIEW_INTERVALS_DAYS.length - 1)];
  const dueAt = ctx.now() + days * DAY;
  await ctx.env.DB.prepare('UPDATE progress SET review_count = ?, review_due_at = ?, score = ?, updated_at = ? WHERE user_id = ? AND lesson_id = ?')
    .bind(count, dueAt, score, ctx.now(), user.id, lessonId).run();
  const reward = await award(ctx, user, { kind: 'review', lessonId, score });
  return json({ ok: true, reviewCount: count, reviewDueAt: dueAt, reward });
}

async function home(ctx) {
  const user = requireUser(ctx, 'learner');
  const rows = await progressRows(ctx, user.id);
  const s = summarise(rows, ctx.now());
  const next = s.nextId && getLesson(s.nextId);
  const row = next && rows.find((r) => r.lesson_id === next.id);
  const notes = (await ctx.env.DB.prepare(
    'SELECT n.id, n.body, n.created_at, u.name AS mentor_name FROM notes n JOIN users u ON u.id = n.mentor_id WHERE n.learner_id = ? AND n.read_at IS NULL ORDER BY n.created_at DESC',
  ).bind(user.id).all()).results;
  return json({
    continue: next ? {
      lessonId: next.id, unitNumber: next.unitNumber, lessonNumber: next.lessonNumber, levelNumber: next.levelNumber,
      breadcrumb: crumbFor(user.lang, next), resumeStep: row?.step || 0,
    } : null,
    stats: await statsFor(ctx, user),
    progress: { done: s.done, total: s.total, percent: s.total ? Math.round((s.done / s.total) * 100) : 0 },
    review: { count: s.due.length, lessonIds: s.due },
    unreadNotes: notes,
    mentor: publicUser(await mentorOf(ctx, user.id)),
  });
}

async function createNote(ctx) {
  const mentor = requireUser(ctx, 'mentor');
  const { learnerId, body: text } = await body(ctx);
  const clean = String(text || '').trim();
  if (!clean) throw new HttpError(400, 'Write something first', 'empty_note');
  if (clean.length > 2000) throw new HttpError(400, 'Notes are limited to 2000 characters', 'note_too_long');
  await assertMentorOf(ctx, learnerId);
  const id = newId();
  await ctx.env.DB.prepare('INSERT INTO notes (id, mentor_id, learner_id, body, created_at) VALUES (?,?,?,?,?)')
    .bind(id, mentor.id, learnerId, clean, ctx.now()).run();
  const notified = await notify(ctx, learnerId, {
    kind: 'mentor_note', params: () => ({ name: mentor.name, text: clean.slice(0, 140) }), url: '/#/notes',
  });
  return json({ id, notified }, 201);
}

async function listNotes(ctx) {
  const user = requireUser(ctx);
  let learnerId = user.id;
  if (user.role === 'mentor') {
    learnerId = ctx.url.searchParams.get('learner');
    await assertMentorOf(ctx, learnerId);
  }
  const notes = (await ctx.env.DB.prepare(
    'SELECT n.id, n.body, n.created_at, n.read_at, u.name AS mentor_name FROM notes n JOIN users u ON u.id = n.mentor_id WHERE n.learner_id = ? ORDER BY n.created_at DESC',
  ).bind(learnerId).all()).results;
  return json({ notes });
}

async function markNoteRead(ctx, id) {
  const user = requireUser(ctx, 'learner');
  await ctx.env.DB.prepare('UPDATE notes SET read_at = ? WHERE id = ? AND learner_id = ? AND read_at IS NULL')
    .bind(ctx.now(), id, user.id).run();
  return json({ ok: true });
}

async function subscribe(ctx) {
  const user = requireUser(ctx);
  const sub = await body(ctx);
  if (!sub?.endpoint?.startsWith('https://') || !sub.keys?.p256dh || !sub.keys?.auth) {
    throw new HttpError(400, 'Invalid push subscription', 'bad_subscription');
  }
  await ctx.env.DB.prepare(
    `INSERT INTO push_subscriptions (endpoint, user_id, p256dh, auth, created_at) VALUES (?,?,?,?,?)
     ON CONFLICT (endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth`,
  ).bind(sub.endpoint, user.id, sub.keys.p256dh, sub.keys.auth, ctx.now()).run();
  return json({ ok: true }, 201);
}

async function unsubscribe(ctx) {
  const user = requireUser(ctx);
  const { endpoint } = await body(ctx);
  await ctx.env.DB.prepare('DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?').bind(endpoint, user.id).run();
  return json({ ok: true });
}

async function listNotifications(ctx) {
  const user = requireUser(ctx);
  const rows = (await ctx.env.DB.prepare('SELECT * FROM notification_log WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 50')
    .bind(user.id).all()).results;
  return json({ notifications: rows });
}

// ---------------------------------------------------------------- audio (§6.1)

const AUDIO_TYPES = { 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/aac': 'aac' };

async function uploadRecording(ctx, itemId) {
  const mentor = requireUser(ctx, 'mentor');
  if (!getItem(itemId)) throw new HttpError(404, 'Unknown item', 'unknown_item');
  if (!ctx.env.AUDIO) throw new HttpError(503, 'Recording storage (R2) is not set up on this server yet', 'no_storage');
  const type = (ctx.request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  const ext = AUDIO_TYPES[type];
  if (!ext) throw new HttpError(415, 'Upload an audio file (webm, ogg, mp3, m4a, wav or aac)', 'bad_audio_type');
  const bytes = new Uint8Array(await ctx.request.arrayBuffer());
  if (bytes.length === 0) throw new HttpError(400, 'The recording is empty', 'empty_recording');
  if (bytes.length > MAX_AUDIO_BYTES) throw new HttpError(413, 'Recordings are limited to 5 MB', 'recording_too_large');
  const key = `recordings/${mentor.id}/${itemId}-${ctx.now()}.${ext}`;
  await ctx.env.AUDIO.put(key, bytes, { httpMetadata: { contentType: type } });
  const old = await ctx.env.DB.prepare('SELECT r2_key FROM audio_recordings WHERE item_id = ? AND mentor_id = ?').bind(itemId, mentor.id).first();
  await ctx.env.DB.prepare(
    `INSERT INTO audio_recordings (item_id, mentor_id, r2_key, content_type, created_at) VALUES (?,?,?,?,?)
     ON CONFLICT (item_id, mentor_id) DO UPDATE SET r2_key = excluded.r2_key, content_type = excluded.content_type, created_at = excluded.created_at`,
  ).bind(itemId, mentor.id, key, type, ctx.now()).run();
  if (old) await ctx.env.AUDIO.delete(old.r2_key);
  return json({ ok: true, key }, 201);
}

async function deleteRecording(ctx, itemId) {
  const mentor = requireUser(ctx, 'mentor');
  const old = await ctx.env.DB.prepare('SELECT r2_key FROM audio_recordings WHERE item_id = ? AND mentor_id = ?').bind(itemId, mentor.id).first();
  if (old) {
    await ctx.env.AUDIO?.delete(old.r2_key);
    await ctx.env.DB.prepare('DELETE FROM audio_recordings WHERE item_id = ? AND mentor_id = ?').bind(itemId, mentor.id).run();
  }
  return json({ ok: true });
}

async function listRecordings(ctx) {
  const mentor = requireUser(ctx, 'mentor');
  const rows = (await ctx.env.DB.prepare('SELECT item_id, created_at FROM audio_recordings WHERE mentor_id = ?').bind(mentor.id).all()).results;
  return json({ recordings: rows });
}

function streamObject(obj, source, contentType) {
  return new Response(obj.body, {
    headers: {
      'content-type': obj.httpMetadata?.contentType || contentType || 'application/octet-stream',
      'cache-control': source === 'mentor' ? 'private, max-age=60' : 'public, max-age=31536000, immutable',
      'x-audio-source': source,
    },
  });
}

export function ttsCacheKey(provider, hash) {
  return `tts/${provider.id}/${provider.voice}/${hash}.${provider.ext}`;
}

async function getAudio(ctx, itemId) {
  const item = getItem(itemId);
  if (!item) throw new HttpError(404, 'Unknown item', 'unknown_item');
  const forced = ctx.url.searchParams.get('source');
  // 1. Mentor recording (the learner's own mentor, or the mentor themself)
  if (ctx.user && forced !== 'tts' && forced !== 'url') {
    const mentorId = ctx.user.role === 'mentor' ? ctx.user.id : (await mentorOf(ctx, ctx.user.id))?.id;
    if (mentorId) {
      const rec = await ctx.env.DB.prepare('SELECT * FROM audio_recordings WHERE item_id = ? AND mentor_id = ?').bind(itemId, mentorId).first();
      const obj = rec && ctx.env.AUDIO && (await ctx.env.AUDIO.get(rec.r2_key));
      if (obj) return streamObject(obj, 'mentor', rec.content_type);
    }
  }
  // 2. Item URL from the content (e.g. Qur'an word-by-word recitation)
  if (item.audioUrl && forced !== 'tts') {
    return new Response(null, { status: 302, headers: { location: item.audioUrl, 'x-audio-source': 'url' } });
  }
  // 3. TTS, cached in R2 (served uncached if the R2 binding is missing)
  const text = item.tts || item.ar;
  const provider = getTtsProvider(ctx.env, ctx.fetch);
  const key = ttsCacheKey(provider, await sha256Hex(text));
  const bucket = ctx.env.AUDIO;
  const cached = bucket && (await bucket.get(key));
  if (cached) return streamObject(cached, 'tts-cache', provider.contentType);
  const bytes = await provider.synthesize(text);
  if (bucket) await bucket.put(key, bytes, { httpMetadata: { contentType: provider.contentType }, customMetadata: { text } });
  return new Response(bytes, {
    headers: { 'content-type': provider.contentType, 'cache-control': 'public, max-age=31536000, immutable', 'x-audio-source': `tts-new:${provider.id}` },
  });
}

async function health(ctx) {
  return json({
    ok: true,
    lessons: catalog.lessonOrder.length,
    push: Boolean(ctx.env.VAPID_PUBLIC_KEY && ctx.env.VAPID_PRIVATE_KEY),
    tts: getTtsProvider(ctx.env, ctx.fetch).id,
    firebase: Boolean(ctx.env.FIREBASE_PROJECT_ID),
    bindings: { DB: Boolean(ctx.env.DB), AUDIO: Boolean(ctx.env.AUDIO) },
  });
}

const ID = '([A-Za-z0-9_.:-]+)';
const routes = [
  ['GET', /^\/api\/health$/, health],
  ['POST', /^\/api\/auth\/firebase$/, firebaseSignIn],
  ['POST', /^\/api\/auth\/logout$/, logout],
  ['GET', /^\/api\/me$/, me],
  ['PUT', /^\/api\/me\/prefs$/, savePrefs],
  ['GET', /^\/api\/badges$/, badges],
  ['POST', /^\/api\/invites$/, createInvite],
  ['POST', /^\/api\/link$/, linkWithCode],
  ['GET', /^\/api\/learners$/, listLearners],
  ['GET', /^\/api\/home$/, home],
  ['GET', /^\/api\/progress$/, getProgress],
  ['PUT', new RegExp(`^/api/progress/${ID}$`), saveStep],
  ['POST', new RegExp(`^/api/progress/${ID}/complete$`), completeLesson],
  ['POST', new RegExp(`^/api/progress/${ID}/review$`), reviewLesson],
  ['GET', /^\/api\/notes$/, listNotes],
  ['POST', /^\/api\/notes$/, createNote],
  ['POST', new RegExp(`^/api/notes/${ID}/read$`), markNoteRead],
  ['POST', /^\/api\/push\/subscribe$/, subscribe],
  ['DELETE', /^\/api\/push\/subscribe$/, unsubscribe],
  ['GET', /^\/api\/notifications$/, listNotifications],
  ['GET', /^\/api\/recordings$/, listRecordings],
  ['GET', new RegExp(`^/api/audio/${ID}$`), getAudio],
  ['POST', new RegExp(`^/api/audio/${ID}$`), uploadRecording],
  ['DELETE', new RegExp(`^/api/audio/${ID}$`), deleteRecording],
];

export async function handle(request, env, deps = {}) {
  const ctx = {
    request, env,
    url: new URL(request.url),
    fetch: deps.fetch || ((...a) => fetch(...a)),
    now: deps.now || Date.now,
  };
  try {
    // Reject cross-site state changes (cookies are SameSite=Lax; this is belt and braces).
    const origin = request.headers.get('origin');
    if (request.method !== 'GET' && origin && origin !== ctx.url.origin) throw new HttpError(403, 'Cross-origin request refused', 'cross_origin');
    ctx.user = await currentUser(ctx);
    for (const [method, pattern, fn] of routes) {
      if (method !== request.method) continue;
      const m = ctx.url.pathname.match(pattern);
      if (m) return await fn(ctx, ...m.slice(1).map(decodeURIComponent));
    }
    return json({ error: 'Not found' }, 404);
  } catch (err) {
    if (err instanceof HttpError) return json({ error: err.message, ...(err.code && { code: err.code }) }, err.status);
    console.error(err);
    return json({ error: 'Server error' }, 500);
  }
}
