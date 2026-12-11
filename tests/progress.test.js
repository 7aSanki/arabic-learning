import { describe, it, expect } from 'vitest';
import { createApp } from './helpers.js';
import { catalog } from '../src/server/catalog.js';

const [FIRST, SECOND, THIRD] = catalog.lessonOrder;

describe('per-lesson progress (D1) and the home screen', () => {
  it('home starts at Level 0 · Unit 1 · Lesson 1 with 0% and nothing to review', async () => {
    const app = createApp();
    const learner = await app.signup('learner', 'Amina');
    const { data } = await learner.get('/api/home');
    expect(data.continue).toMatchObject({ lessonId: FIRST, breadcrumb: 'Level 0 · Unit 1 · Lesson 1', resumeStep: 0 });
    expect(data.progress).toEqual({ done: 0, total: 32, percent: 0 });
    expect(data.review.count).toBe(0);
    expect(data.unreadNotes).toEqual([]);
  });

  it('saves the current step and resumes from it', async () => {
    const app = createApp();
    const learner = await app.signup('learner', 'Amina');
    expect((await learner.put(`/api/progress/${FIRST}`, { body: { step: 3 } })).status).toBe(200);
    const { data } = await learner.get('/api/home');
    expect(data.continue.resumeStep).toBe(3);
    const row = (await learner.get('/api/progress')).data.progress[0];
    expect(row).toMatchObject({ lesson_id: FIRST, status: 'in_progress', step: 3 });
  });

  it('completing a lesson advances Continue, the breadcrumb and the progress bar', async () => {
    const app = createApp();
    const learner = await app.signup('learner', 'Amina');
    const r = await learner.post(`/api/progress/${FIRST}/complete`, { body: { score: 85 } });
    expect(r.data).toMatchObject({ ok: true, firstTime: true });
    let { data } = await learner.get('/api/home');
    expect(data.continue).toMatchObject({ lessonId: SECOND, breadcrumb: 'Level 0 · Unit 1 · Lesson 2' });
    expect(data.progress).toEqual({ done: 1, total: 32, percent: 3 });

    await learner.post(`/api/progress/${SECOND}/complete`, { body: { score: 90 } });
    ({ data } = await learner.get('/api/home'));
    expect(data.continue.lessonId).toBe(THIRD);
    expect(data.progress.done).toBe(2);
  });

  it('a step save never downgrades a completed lesson', async () => {
    const app = createApp();
    const learner = await app.signup('learner', 'Amina');
    await learner.post(`/api/progress/${FIRST}/complete`, { body: { score: 70 } });
    await learner.put(`/api/progress/${FIRST}`, { body: { step: 1 } });
    const row = (await learner.get('/api/progress')).data.progress[0];
    expect(row.status).toBe('completed');
  });

  it('completed lessons become due for review after a day: Review (N)', async () => {
    const app = createApp();
    const learner = await app.signup('learner', 'Amina');
    await learner.post(`/api/progress/${FIRST}/complete`, { body: { score: 80 } });
    await learner.post(`/api/progress/${SECOND}/complete`, { body: { score: 80 } });
    expect((await learner.get('/api/home')).data.review.count).toBe(0);
    app.advanceDays(1);
    let { data } = await learner.get('/api/home');
    expect(data.review).toEqual({ count: 2, lessonIds: [FIRST, SECOND] });

    const rev = await learner.post(`/api/progress/${FIRST}/review`, { body: { score: 90 } });
    expect(rev.data.reviewCount).toBe(1);
    expect(rev.data.reviewDueAt).toBe(app.clock.now + 3 * 86_400_000);
    ({ data } = await learner.get('/api/home'));
    expect(data.review.count).toBe(1);

    // A weak review resets the interval to one day.
    app.advanceDays(3);
    const weak = await learner.post(`/api/progress/${FIRST}/review`, { body: { score: 40 } });
    expect(weak.data).toMatchObject({ reviewCount: 0, reviewDueAt: app.clock.now + 86_400_000 });
  });

  it('cannot review an unfinished lesson; unknown lessons are 404; mentors cannot write progress', async () => {
    const app = createApp();
    const learner = await app.signup('learner', 'Amina');
    expect((await learner.post(`/api/progress/${FIRST}/review`, { body: { score: 90 } })).status).toBe(409);
    expect((await learner.post('/api/progress/NOPE/complete', { body: { score: 90 } })).status).toBe(404);
    const mentor = await app.signup('mentor', 'Yusuf');
    expect((await mentor.post(`/api/progress/${FIRST}/complete`, { body: { score: 90 } })).status).toBe(403);
  });

  it('the mentor sees the learner’s progress', async () => {
    const app = createApp();
    const { mentor, learner } = await app.linkPair('Yusuf', 'Amina');
    await learner.post(`/api/progress/${FIRST}/complete`, { body: { score: 75 } });
    const { data } = await mentor.get('/api/learners');
    expect(data.learners[0]).toMatchObject({ name: 'Amina', done: 1, total: 32 });
    expect(data.learners[0].next.breadcrumb).toBe('Level 0 · Unit 1 · Lesson 2');
    expect(data.learners[0].lastCompleted.id).toBe(FIRST);
    const prog = await mentor.get(`/api/progress?learner=${learner.user.id}`);
    expect(prog.data.progress[0]).toMatchObject({ lesson_id: FIRST, status: 'completed', score: 75 });
  });

  it('unread notes appear on home until marked read', async () => {
    const app = createApp();
    const { mentor, learner } = await app.linkPair('Yusuf', 'Amina');
    const n = await mentor.post('/api/notes', { body: { learnerId: learner.user.id, body: 'Great work on bā’!' } });
    expect(n.status).toBe(201);
    let { data } = await learner.get('/api/home');
    expect(data.unreadNotes.map((x) => x.body)).toEqual(['Great work on bā’!']);
    expect(data.unreadNotes[0].mentor_name).toBe('Yusuf');
    await learner.post(`/api/notes/${n.data.id}/read`, { body: {} });
    ({ data } = await learner.get('/api/home'));
    expect(data.unreadNotes).toEqual([]);
    expect((await learner.get('/api/notes')).data.notes[0].read_at).toBe(app.clock.now);
  });
});
