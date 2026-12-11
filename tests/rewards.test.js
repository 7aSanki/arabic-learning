import { describe, it, expect } from 'vitest';
import { createApp } from './helpers.js';
import { catalog } from '../src/server/catalog.js';
import { levelInfo, xpFor, nextStreak, currentStreak, dayKey } from '../src/server/rewards.js';

const [L1, L2, L3] = catalog.lessonOrder;
const complete = (c, id, score = 80) => c.post(`/api/progress/${id}/complete`, { body: { score } });

describe('XP and levels', () => {
  it('awards XP for lessons and reviews, with a perfect-score bonus', () => {
    expect(xpFor('lesson', 0)).toBe(20);
    expect(xpFor('lesson', 80)).toBe(36);
    expect(xpFor('lesson', 100)).toBe(50);
    expect(xpFor('lesson_repeat', 100)).toBe(5);
    expect(xpFor('review', 90)).toBe(19);
  });

  it('levels grow: 0, 50, 150, 300 XP …', () => {
    expect(levelInfo(0)).toEqual({ level: 1, xpIntoLevel: 0, xpForNext: 50 });
    expect(levelInfo(49).level).toBe(1);
    expect(levelInfo(50)).toEqual({ level: 2, xpIntoLevel: 0, xpForNext: 100 });
    expect(levelInfo(300).level).toBe(4);
  });

  it('completing a lesson returns the reward and updates home stats', async () => {
    const app = createApp();
    const learner = await app.signup('learner', 'Amina');
    const r = await complete(learner, L1, 100);
    expect(r.data.reward).toMatchObject({ xpGained: 50, xp: 50, level: 2, leveledUp: true, streak: 1, streakExtended: true });
    expect(r.data.reward.badges).toEqual(expect.arrayContaining(['first_lesson', 'perfect', 'goal_reached']));
    const { data } = await learner.get('/api/home');
    expect(data.stats).toMatchObject({ xp: 50, level: 2, streak: 1, doneToday: true, today: { xp: 50, goal: 30 } });
    expect(data.stats.badges.map((b) => b.id)).toEqual(expect.arrayContaining(['first_lesson', 'perfect']));
    // Repeating a finished lesson gives a little XP and no duplicate badges.
    const again = await complete(learner, L1, 100);
    expect(again.data.reward).toMatchObject({ xpGained: 5, badges: [] });
  });
});

describe('daily streak with freezes', () => {
  const user = (o) => ({ streak: 0, streak_freezes: 0, streak_last_day: null, ...o });

  it('continues on consecutive days, ignores a second activity the same day', () => {
    expect(nextStreak(user({}), '2026-12-01')).toMatchObject({ streak: 1, extended: true });
    expect(nextStreak(user({ streak: 4, streak_last_day: '2026-12-01' }), '2026-12-02')).toMatchObject({ streak: 5 });
    expect(nextStreak(user({ streak: 4, streak_last_day: '2026-12-02' }), '2026-12-02')).toMatchObject({ streak: 4, extended: false });
  });

  it('earns a freeze every 7 days (max 2) and spends it on a missed day', () => {
    expect(nextStreak(user({ streak: 6, streak_last_day: '2026-12-06' }), '2026-12-07')).toMatchObject({ streak: 7, freezes: 1, earnedFreeze: true });
    expect(nextStreak(user({ streak: 13, streak_freezes: 2, streak_last_day: '2026-12-01' }), '2026-12-02')).toMatchObject({ streak: 14, freezes: 2 });
    expect(nextStreak(user({ streak: 9, streak_freezes: 1, streak_last_day: '2026-12-01' }), '2026-12-03')).toMatchObject({ streak: 10, freezes: 0, freezesUsed: 1 });
  });

  it('resets when the missed days are more than the freezes', () => {
    expect(nextStreak(user({ streak: 9, streak_freezes: 1, streak_last_day: '2026-12-01' }), '2026-12-04')).toMatchObject({ streak: 1, freezes: 1 });
    expect(currentStreak(user({ streak: 9, streak_freezes: 0, streak_last_day: '2026-12-01' }), '2026-12-03')).toMatchObject({ streak: 0, lost: 9 });
    expect(currentStreak(user({ streak: 9, streak_freezes: 0, streak_last_day: '2026-12-01' }), '2026-12-02')).toMatchObject({ streak: 9, atRisk: true });
  });

  it('uses the learner’s own time zone for “today”', () => {
    const t = Date.UTC(2026, 11, 1, 22, 0); // 22:00 UTC
    expect(dayKey(t, 'UTC')).toBe('2026-12-01');
    expect(dayKey(t, 'Asia/Tokyo')).toBe('2026-12-02');
    expect(dayKey(t, 'Not/AZone')).toBe('2026-12-01');
  });

  it('end to end: two days in a row, then a gap', async () => {
    const app = createApp();
    const learner = await app.signup('learner', 'Amina');
    await complete(learner, L1);
    app.advanceDays(1);
    expect((await complete(learner, L2)).data.reward.streak).toBe(2);
    app.advanceDays(3);
    expect((await learner.get('/api/home')).data.stats.streak).toBe(0);
    expect((await complete(learner, L3)).data.reward.streak).toBe(1);
  });
});

describe('preferences', () => {
  it('saves language, time zone and daily goal, rejecting bad values', async () => {
    const app = createApp();
    const learner = await app.signup('learner', 'Amina');
    expect((await learner.get('/api/me')).data.prefs).toEqual({ lang: 'en', tz: 'UTC', dailyGoal: 30 });
    const r = await learner.put('/api/me/prefs', { body: { lang: 'ja', tz: 'Asia/Tokyo', dailyGoal: 60 } });
    expect(r.data.prefs).toEqual({ lang: 'ja', tz: 'Asia/Tokyo', dailyGoal: 60 });
    const bad = await learner.put('/api/me/prefs', { body: { lang: 'xx', tz: 'Nope/Zone', dailyGoal: 7 } });
    expect(bad.data.prefs).toEqual({ lang: 'en', tz: 'UTC', dailyGoal: 60 });
  });
});

describe('notifications in the recipient’s language', () => {
  it('a Japanese mentor gets a Japanese message; an Arabic learner gets Arabic', async () => {
    const app = createApp();
    const { mentor, learner } = await app.linkPair('Yusuf', 'Amina');
    await mentor.put('/api/me/prefs', { body: { lang: 'ja' } });
    await learner.put('/api/me/prefs', { body: { lang: 'ar' } });
    await complete(learner, L1, 90);
    const toMentor = app.logs().find((l) => l.kind === 'lesson_completed');
    expect(toMentor.title).toBe('Aminaさんがレッスンを終えました');
    expect(toMentor.body).toBe('レベル0・ユニット1・レッスン1：アリフと舟の仲間（90%）');
    await mentor.post('/api/notes', { body: { learnerId: learner.user.id, body: 'أحسنت!' } });
    const toLearner = app.logs().find((l) => l.kind === 'mentor_note');
    expect(toLearner.title).toBe('ملاحظة من Yusuf');
    const home = (await learner.get('/api/home')).data;
    expect(home.continue.breadcrumb).toBe('المستوى ٠ · الوحدة ١ · الدرس ٢');
  });

  it('every API error carries a code the client can translate', async () => {
    const app = createApp();
    const learner = await app.signup('learner', 'Amina');
    for (const r of [
      await learner.post('/api/link', { body: { code: 'NOPE1234' } }),
      await learner.post('/api/progress/NOPE/complete', { body: {} }),
      await learner.post('/api/invites', { body: {} }),
      await app.request('GET', '/api/home'),
    ]) expect(r.data.code, JSON.stringify(r.data)).toMatch(/^[a-z_]+$/);
  });
});

describe('mentor sees motivation stats', () => {
  it('learner list includes XP, level, streak and badge count', async () => {
    const app = createApp();
    const { mentor, learner } = await app.linkPair();
    await complete(learner, L1, 100);
    const { data } = await mentor.get('/api/learners');
    expect(data.learners[0]).toMatchObject({ xp: 50, level: 2, streak: 1, doneToday: true });
    expect(data.learners[0].badges).toBeGreaterThanOrEqual(3);
    expect(data.learners[0]).not.toHaveProperty('streak_freezes');
  });
});
