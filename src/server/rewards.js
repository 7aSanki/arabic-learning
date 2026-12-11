// Motivation engine: XP, levels, daily streak (with freezes), daily goal, badges.
import { catalog } from './catalog.js';
import { newId } from './crypto.js';

export const DAILY_GOALS = [10, 30, 60, 100];
export const MAX_FREEZES = 2;

/** XP needed to reach level n is 25·n·(n−1): 0, 50, 150, 300, 500, 750 … */
export const xpForLevel = (n) => 25 * n * (n - 1);
export function levelInfo(xp) {
  let level = 1;
  while (xp >= xpForLevel(level + 1)) level++;
  const base = xpForLevel(level);
  const next = xpForLevel(level + 1);
  return { level, xpIntoLevel: xp - base, xpForNext: next - base };
}

export function xpFor(kind, score) {
  if (kind === 'lesson') return 20 + Math.round(score / 5) + (score === 100 ? 10 : 0); // 20–50
  if (kind === 'lesson_repeat') return 5;
  if (kind === 'review') return 10 + Math.round(score / 10); // 10–20
  return 0;
}

export function safeTz(tz) {
  try { new Intl.DateTimeFormat('en-CA', { timeZone: tz }); return tz; } catch { return 'UTC'; }
}
/** Calendar day (YYYY-MM-DD) in the user's time zone. */
export function dayKey(ms, tz) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: safeTz(tz), year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
}
const dayNumber = (key) => { const [y, m, d] = key.split('-').map(Number); return Date.UTC(y, m - 1, d) / 86_400_000; };
export const daysBetween = (a, b) => dayNumber(b) - dayNumber(a);

/** Streak as it stands today: alive if the missed days can be covered by freezes. */
export function currentStreak(user, today) {
  if (!user.streak_last_day || !user.streak) return { streak: 0, atRisk: false, doneToday: false };
  const gap = daysBetween(user.streak_last_day, today);
  if (gap <= 0) return { streak: user.streak, atRisk: false, doneToday: true };
  const missed = gap - 1;
  if (missed <= user.streak_freezes) return { streak: user.streak, atRisk: true, doneToday: false, freezesNeeded: missed };
  return { streak: 0, atRisk: false, doneToday: false, lost: user.streak };
}

export function nextStreak(user, today) {
  const s = { streak: user.streak, freezes: user.streak_freezes, last: user.streak_last_day, extended: false, freezesUsed: 0, earnedFreeze: false };
  if (s.last === today) return s;
  const gap = s.last ? daysBetween(s.last, today) : null;
  if (gap === 1) s.streak += 1;
  else if (gap != null && gap > 1 && gap - 1 <= s.freezes) { s.freezesUsed = gap - 1; s.freezes -= gap - 1; s.streak += 1; }
  else s.streak = 1;
  s.extended = true;
  s.last = today;
  if (s.streak % 7 === 0 && s.freezes < MAX_FREEZES) { s.freezes += 1; s.earnedFreeze = true; }
  return s;
}

// ---------------------------------------------------------------- badges
const unitLessons = (unitNumber) => catalog.lessonOrder.filter((id) => catalog.lessons[id].unitNumber === unitNumber);
export const BADGES = [
  { id: 'first_lesson', test: (s) => s.completed.size >= 1 },
  { id: 'first_review', test: (s) => s.reviews >= 1 },
  { id: 'perfect', test: (s) => s.perfect },
  { id: 'goal_reached', test: (s) => s.goalReached },
  { id: 'streak_3', test: (s) => s.bestStreak >= 3 },
  { id: 'streak_7', test: (s) => s.bestStreak >= 7 },
  { id: 'streak_30', test: (s) => s.bestStreak >= 30 },
  { id: 'letters', test: (s) => unitLessons(1).every((id) => s.completed.has(id)) },
  { id: 'forms', test: (s) => unitLessons(2).every((id) => s.completed.has(id)) },
  { id: 'marks', test: (s) => unitLessons(3).every((id) => s.completed.has(id)) },
  { id: 'sounds', test: (s) => unitLessons(5).every((id) => s.completed.has(id)) },
  { id: 'fatiha', test: (s) => unitLessons(6).every((id) => s.completed.has(id)) },
  { id: 'level0', test: (s) => catalog.lessonOrder.every((id) => s.completed.has(id)) },
  { id: 'xp_500', test: (s) => s.xp >= 500 },
  { id: 'xp_1500', test: (s) => s.xp >= 1500 },
];

async function todayXp(DB, userId, today) {
  const r = await DB.prepare('SELECT COALESCE(SUM(amount), 0) AS xp FROM xp_events WHERE user_id = ? AND day_key = ?').bind(userId, today).first();
  return r.xp;
}

/** Records an activity, updates XP/streak and returns what changed (for the celebration). */
export async function award(ctx, user, { kind, lessonId, score }) {
  const { DB } = ctx.env;
  const now = ctx.now();
  const today = dayKey(now, user.tz);
  const amount = xpFor(kind, score);
  const before = levelInfo(user.xp);
  const xpBeforeToday = await todayXp(DB, user.id, today);
  const st = nextStreak(user, today);
  const xp = user.xp + amount;
  const best = Math.max(user.best_streak, st.streak);
  await DB.batch([
    DB.prepare('INSERT INTO xp_events (id, user_id, kind, lesson_id, amount, day_key, created_at) VALUES (?,?,?,?,?,?,?)')
      .bind(newId(), user.id, kind, lessonId || null, amount, today, now),
    DB.prepare('UPDATE users SET xp = ?, streak = ?, best_streak = ?, streak_last_day = ?, streak_freezes = ? WHERE id = ?')
      .bind(xp, st.streak, best, st.last, st.freezes, user.id),
  ]);
  const todayTotal = xpBeforeToday + amount;
  const goalReachedNow = xpBeforeToday < user.daily_goal && todayTotal >= user.daily_goal;
  const after = levelInfo(xp);

  // Badges
  const rows = (await DB.prepare('SELECT lesson_id, status, score FROM progress WHERE user_id = ?').bind(user.id).all()).results;
  const reviews = (await DB.prepare("SELECT COUNT(*) AS n FROM xp_events WHERE user_id = ? AND kind = 'review'").bind(user.id).first()).n;
  const goalEver = (await DB.prepare('SELECT COUNT(*) AS n FROM (SELECT SUM(amount) AS s FROM xp_events WHERE user_id = ? GROUP BY day_key HAVING s >= ?)').bind(user.id, user.daily_goal).first()).n > 0;
  const stats = {
    completed: new Set(rows.filter((r) => r.status === 'completed').map((r) => r.lesson_id)),
    reviews, perfect: rows.some((r) => r.score === 100), goalReached: goalEver, bestStreak: best, xp,
  };
  const have = new Set((await DB.prepare('SELECT badge_id FROM user_badges WHERE user_id = ?').bind(user.id).all()).results.map((r) => r.badge_id));
  const fresh = BADGES.filter((b) => !have.has(b.id) && b.test(stats)).map((b) => b.id);
  if (fresh.length) {
    await DB.batch(fresh.map((id) => DB.prepare('INSERT INTO user_badges (user_id, badge_id, earned_at) VALUES (?,?,?)').bind(user.id, id, now)));
  }
  Object.assign(user, { xp, streak: st.streak, best_streak: best, streak_last_day: st.last, streak_freezes: st.freezes });
  return {
    xpGained: amount, xp, level: after.level, xpIntoLevel: after.xpIntoLevel, xpForNext: after.xpForNext,
    leveledUp: after.level > before.level,
    streak: st.streak, streakExtended: st.extended, freezesUsed: st.freezesUsed, freezes: st.freezes, earnedFreeze: st.earnedFreeze,
    today: { xp: todayTotal, goal: user.daily_goal }, goalReachedNow,
    badges: fresh,
  };
}

/** Snapshot for the home screen and the mentor's learner list. */
export async function statsFor(ctx, user) {
  const today = dayKey(ctx.now(), user.tz);
  const s = currentStreak(user, today);
  const li = levelInfo(user.xp);
  const badges = (await ctx.env.DB.prepare('SELECT badge_id, earned_at FROM user_badges WHERE user_id = ? ORDER BY earned_at DESC').bind(user.id).all()).results;
  return {
    xp: user.xp, ...li,
    streak: s.streak, streakAtRisk: s.atRisk, doneToday: s.doneToday, freezes: user.streak_freezes, bestStreak: user.best_streak,
    today: { xp: await todayXp(ctx.env.DB, user.id, today), goal: user.daily_goal },
    badges: badges.map((b) => ({ id: b.badge_id, earnedAt: b.earned_at })),
  };
}
