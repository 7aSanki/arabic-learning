import { describe, it, expect } from 'vitest';
import { createApp, fakeBrowserSubscription, decryptPushBody, makeVapidEnv } from './helpers.js';
import { catalog } from '../src/server/catalog.js';
import { vapidAuthorization } from '../src/server/push.js';

const FIRST = catalog.lessonOrder[0];

async function subscribe(client, endpoint) {
  const sub = await fakeBrowserSubscription(endpoint);
  const r = await client.post('/api/push/subscribe', { body: { endpoint: sub.endpoint, keys: sub.keys } });
  expect(r.status).toBe(201);
  return sub;
}

describe('notification triggers', () => {
  it('learner completing a lesson notifies the mentor (logged when no VAPID keys)', async () => {
    const app = createApp();
    const { mentor, learner } = await app.linkPair('Yusuf', 'Amina');
    const r = await learner.post(`/api/progress/${FIRST}/complete`, { body: { score: 88 } });
    expect(r.data.notified).toBe('logged:no-vapid-keys');
    const log = app.logs().filter((l) => l.kind === 'lesson_completed');
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ user_id: mentor.user.id, title: 'Amina finished a lesson' });
    expect(log[0].body).toContain('Level 0 · Unit 1 · Lesson 1');
    expect(log[0].body).toContain('88%');
    expect((await mentor.get('/api/notifications')).data.notifications[0].kind).toBe('lesson_completed');
  });

  it('only the first completion notifies; an unlinked learner notifies nobody', async () => {
    const app = createApp();
    const { learner } = await app.linkPair();
    await learner.post(`/api/progress/${FIRST}/complete`, { body: { score: 60 } });
    const again = await learner.post(`/api/progress/${FIRST}/complete`, { body: { score: 95 } });
    expect(again.data).toMatchObject({ firstTime: false, notified: null });
    expect(app.logs().filter((l) => l.kind === 'lesson_completed')).toHaveLength(1);

    const solo = await app.signup('learner', 'Solo');
    const r = await solo.post(`/api/progress/${FIRST}/complete`, { body: { score: 60 } });
    expect(r.data.notified).toBeNull();
  });

  it('a mentor note notifies the learner', async () => {
    const app = createApp();
    const { mentor, learner } = await app.linkPair('Yusuf', 'Amina');
    const r = await mentor.post('/api/notes', { body: { learnerId: learner.user.id, body: 'Practise ع vs ء today.' } });
    expect(r.data.notified).toBe('logged:no-vapid-keys');
    const log = app.logs().find((l) => l.kind === 'mentor_note');
    expect(log).toMatchObject({ user_id: learner.user.id, title: 'Note from Yusuf', body: 'Practise ع vs ء today.' });
  });

  it('with VAPID keys, both directions send real encrypted Web Push requests', async () => {
    const vapid = await makeVapidEnv();
    const app = createApp(vapid.env);
    const { mentor, learner } = await app.linkPair('Yusuf', 'Amina');
    const mentorSub = await subscribe(mentor, 'https://fcm.googleapis.com/fcm/send/mentor-device');
    const learnerSub = await subscribe(learner, 'https://updates.push.services.mozilla.com/wpush/v2/learner-device');
    app.fetchCalls.length = 0;

    // learner -> mentor
    const done = await learner.post(`/api/progress/${FIRST}/complete`, { body: { score: 92 } });
    expect(done.data.notified).toBe('sent:201');
    // mentor -> learner
    const note = await mentor.post('/api/notes', { body: { learnerId: learner.user.id, body: 'Beautiful tracing!' } });
    expect(note.data.notified).toBe('sent:201');

    expect(app.fetchCalls.map((c) => c.url)).toEqual([mentorSub.endpoint, learnerSub.endpoint]);
    for (const call of app.fetchCalls) {
      expect(call.init.method).toBe('POST');
      expect(call.init.headers['Content-Encoding']).toBe('aes128gcm');
      expect(call.init.headers.TTL).toBe('86400');
      expect(call.init.headers.Authorization).toMatch(/^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]+$/);
    }
    // The browser-side decryption recovers the exact payloads.
    const toMentor = await decryptPushBody(app.fetchCalls[0].init.body, mentorSub);
    expect(toMentor).toMatchObject({ kind: 'lesson_completed', title: 'Amina finished a lesson', url: '/#/mentor' });
    const toLearner = await decryptPushBody(app.fetchCalls[1].init.body, learnerSub);
    expect(toLearner).toMatchObject({ kind: 'mentor_note', title: 'Note from Yusuf', body: 'Beautiful tracing!', url: '/#/notes' });
  });

  it('the VAPID JWT is signed by the configured key for the push service origin', async () => {
    const vapid = await makeVapidEnv();
    const header = await vapidAuthorization('https://fcm.googleapis.com/fcm/send/x', vapid.env, Date.UTC(2026, 0, 1));
    const [, jwt] = header.match(/^vapid t=([^,]+), k=/);
    const [h, c, s] = jwt.split('.');
    const claims = JSON.parse(Buffer.from(c, 'base64url').toString());
    expect(claims).toMatchObject({ aud: 'https://fcm.googleapis.com', sub: 'mailto:test@example.com' });
    expect(JSON.parse(Buffer.from(h, 'base64url').toString())).toEqual({ typ: 'JWT', alg: 'ES256' });
    const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, vapid.publicKey,
      Buffer.from(s, 'base64url'), new TextEncoder().encode(`${h}.${c}`));
    expect(ok).toBe(true);
  });

  it('expired subscriptions (410) are removed', async () => {
    const vapid = await makeVapidEnv();
    const app = createApp(vapid.env);
    const { mentor, learner } = await app.linkPair();
    await subscribe(learner, 'https://push.example.net/gone');
    app.setFetch(async () => new Response(null, { status: 410 }));
    const r = await mentor.post('/api/notes', { body: { learnerId: learner.user.id, body: 'hello' } });
    expect(r.data.notified).toBe('sent:410');
    expect(app.env.DB.db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions').get().n).toBe(0);
  });

  it('rejects malformed subscriptions', async () => {
    const app = createApp();
    const learner = await app.signup('learner', 'Amina');
    expect((await learner.post('/api/push/subscribe', { body: { endpoint: 'http://insecure', keys: {} } })).status).toBe(400);
  });
});
