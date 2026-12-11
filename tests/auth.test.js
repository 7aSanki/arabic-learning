import { describe, it, expect } from 'vitest';
import { createApp, mintIdToken, strangerKey, FIREBASE_PROJECT } from './helpers.js';
import { RATE_LIMITS } from '../src/server/app.js';

const NOW_SEC = Math.floor(Date.UTC(2026, 11, 1, 9, 0, 0) / 1000);
const signIn = (app, idToken, extra = {}) => app.request('POST', '/api/auth/firebase', { body: { idToken, ...extra } });
const cookieOf = (r) => r.res.headers.get('set-cookie').split(';')[0];

describe('Firebase sign-in', () => {
  it('first sign-in asks for a profile, then creates the user with a role and a session', async () => {
    const app = createApp();
    const token = await mintIdToken({ sub: 'google-uid-1', email: 'Amina@Example.com', name: 'Amina K' });
    const first = await signIn(app, token);
    expect(first.status).toBe(200);
    expect(first.data).toEqual({ needsProfile: true, email: 'amina@example.com', name: 'Amina K' });
    expect(first.res.headers.get('set-cookie')).toBeNull();

    const created = await signIn(app, token, { role: 'learner', name: 'Amina' });
    expect(created.status).toBe(201);
    expect(created.data.user).toMatchObject({ email: 'amina@example.com', name: 'Amina', role: 'learner' });
    expect(created.res.headers.get('set-cookie')).toMatch(/^sid=[\w-]+; HttpOnly; Secure; SameSite=Lax/);
    const me = await app.request('GET', '/api/me', { cookie: cookieOf(created) });
    expect(me.data.user.role).toBe('learner');

    // Next time the same Firebase uid signs straight in, keeping its role.
    const again = await signIn(app, await mintIdToken({ sub: 'google-uid-1', email: 'amina@example.com' }), { role: 'mentor' });
    expect(again.status).toBe(200);
    expect(again.data.user.role).toBe('learner');
    const row = app.env.DB.db.prepare('SELECT firebase_uid, auth_provider FROM users').get();
    expect({ ...row }).toEqual({ firebase_uid: 'google-uid-1', auth_provider: 'google.com' });
  });

  it('email/password accounts must verify their email first', async () => {
    const app = createApp();
    const unverified = await mintIdToken({ sub: 'pw-1', email: 'sara@example.com', email_verified: false, firebase: { sign_in_provider: 'password' } });
    const r = await signIn(app, unverified, { role: 'learner' });
    expect(r.status).toBe(403);
    expect(r.data.code).toBe('email_not_verified');
    const verified = await mintIdToken({ sub: 'pw-1', email: 'sara@example.com', email_verified: true, firebase: { sign_in_provider: 'password' } });
    expect((await signIn(app, verified, { role: 'learner' })).status).toBe(201);
  });

  it.each([
    ['another project', { aud: 'someone-elses-project' }, {}],
    ['wrong issuer', { iss: 'https://evil.example/' + FIREBASE_PROJECT }, {}],
    ['expired', { exp: NOW_SEC - 1 }, {}],
    ['issued in the future', { iat: NOW_SEC + 3600 }, {}],
    ['missing subject', { sub: '' }, {}],
    ['bad signature', {}, { key: strangerKey }],
    ['unknown key id', {}, { kid: 'not-a-google-key' }],
  ])('rejects a token: %s', async (_label, claims, opts) => {
    const app = createApp();
    const r = await signIn(app, await mintIdToken(claims, opts), { role: 'learner' });
    expect(r.status).toBe(401);
    expect(r.data.code).toBe('invalid_token');
    expect(app.env.DB.db.prepare('SELECT COUNT(*) AS n FROM users').get().n).toBe(0);
  });

  it('rejects malformed tokens and unconfigured servers', async () => {
    const app = createApp();
    expect((await signIn(app, 'not.a.jwt')).status).toBe(401);
    expect((await signIn(app, undefined)).status).toBe(401);
    const bare = createApp({ FIREBASE_PROJECT_ID: '' });
    const r = await signIn(bare, await mintIdToken());
    expect(r.status).toBe(401);
    expect(r.data.error).toContain('FIREBASE_PROJECT_ID');
  });

  it('refuses a second account for an email that already exists', async () => {
    const app = createApp();
    await signIn(app, await mintIdToken({ sub: 'a', email: 'same@example.com' }), { role: 'learner' });
    const r = await signIn(app, await mintIdToken({ sub: 'b', email: 'same@example.com' }), { role: 'mentor' });
    expect(r.status).toBe(409);
    expect(r.data.code).toBe('email_in_use');
  });

  it('stores no passwords at all', async () => {
    const app = createApp();
    await app.signup('learner', 'Omar');
    const cols = app.env.DB.db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
    expect(cols).not.toContain('password_hash');
    expect(cols).toContain('firebase_uid');
  });

  it('requires a session, and logout ends it', async () => {
    const app = createApp();
    expect((await app.request('GET', '/api/me')).status).toBe(401);
    const learner = await app.signup('learner', 'Hana');
    expect((await learner.post('/api/auth/logout', { body: {} })).status).toBe(200);
    expect((await learner.get('/api/me')).status).toBe(401);
  });

  it('expires sessions after 30 days', async () => {
    const app = createApp();
    const learner = await app.signup('learner', 'Zaid');
    app.advanceDays(31);
    expect((await learner.get('/api/me')).status).toBe(401);
  });

  it('refuses cross-origin state changes', async () => {
    const app = createApp();
    const r = await app.request('POST', '/api/auth/firebase', { body: {}, headers: { origin: 'https://evil.example' } });
    expect(r.status).toBe(403);
  });
});

describe('rate limiting', () => {
  it('limits sign-in attempts per IP, then resets after the window', async () => {
    const app = createApp();
    const headers = { 'cf-connecting-ip': '203.0.113.7' };
    for (let i = 0; i < RATE_LIMITS.auth.limit; i++) {
      expect((await app.request('POST', '/api/auth/firebase', { body: { idToken: 'x.y.z' }, headers })).status).toBe(401);
    }
    const blocked = await app.request('POST', '/api/auth/firebase', { body: { idToken: 'x.y.z' }, headers });
    expect(blocked.status).toBe(429);
    expect(blocked.data.code).toBe('rate_limited');
    // A different IP is unaffected; the same IP recovers after the window.
    expect((await app.request('POST', '/api/auth/firebase', { body: { idToken: 'x.y.z' }, headers: { 'cf-connecting-ip': '198.51.100.1' } })).status).toBe(401);
    app.clock.now += RATE_LIMITS.auth.windowMs;
    expect((await app.request('POST', '/api/auth/firebase', { body: { idToken: 'x.y.z' }, headers })).status).toBe(401);
  });

  it('stops invite-code guessing', async () => {
    const app = createApp();
    const learner = await app.signup('learner', 'Guesser');
    for (let i = 0; i < RATE_LIMITS.link.limit; i++) {
      expect((await learner.post('/api/link', { body: { code: `WRONG${i}AA` } })).status).toBe(404);
    }
    expect((await learner.post('/api/link', { body: { code: 'WRONGXAA' } })).status).toBe(429);
  });
});

describe('mentor invite codes and linking', () => {
  it('a mentor generates a code and a learner links with it', async () => {
    const app = createApp();
    const mentor = await app.signup('mentor', 'Yusuf');
    const learner = await app.signup('learner', 'Amina');
    const invite = await mentor.post('/api/invites', { body: {} });
    expect(invite.status).toBe(201);
    expect(invite.data.code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);

    const link = await learner.post('/api/link', { body: { code: invite.data.code.toLowerCase() } });
    expect(link.status).toBe(200);
    expect(link.data.mentor.name).toBe('Yusuf');
    expect((await learner.get('/api/me')).data.mentor.name).toBe('Yusuf');
    const { data } = await mentor.get('/api/learners');
    expect(data.learners.map((l) => l.name)).toEqual(['Amina']);
    expect(data.learners[0]).toMatchObject({ done: 0, total: 32 });
  });

  it('codes are single-use, expire, and only work for learners', async () => {
    const app = createApp();
    const mentor = await app.signup('mentor', 'Yusuf');
    const a = await app.signup('learner', 'Amina');
    const b = await app.signup('learner', 'Bilal');
    const { data: { code } } = await mentor.post('/api/invites', { body: {} });
    expect((await mentor.post('/api/link', { body: { code } })).status).toBe(403);
    expect((await a.post('/api/link', { body: { code } })).status).toBe(200);
    expect((await b.post('/api/link', { body: { code } })).status).toBe(409);
    expect((await b.post('/api/link', { body: { code: 'NOTACODE' } })).status).toBe(404);

    const { data: { code: late } } = await mentor.post('/api/invites', { body: {} });
    app.advanceDays(8);
    expect((await b.post('/api/link', { body: { code: late } })).status).toBe(410);
  });

  it('a learner cannot create invites or link twice', async () => {
    const app = createApp();
    const { learner } = await app.linkPair();
    expect((await learner.post('/api/invites', { body: {} })).status).toBe(403);
    const other = await app.signup('mentor', 'Other');
    const { data: { code } } = await other.post('/api/invites', { body: {} });
    expect((await learner.post('/api/link', { body: { code } })).status).toBe(409);
  });

  it('a mentor only sees and writes to their own learners', async () => {
    const app = createApp();
    const { learner } = await app.linkPair('Yusuf', 'Amina');
    const stranger = await app.signup('mentor', 'Stranger');
    expect((await stranger.get('/api/learners')).data.learners).toEqual([]);
    expect((await stranger.get(`/api/progress?learner=${learner.user.id}`)).status).toBe(403);
    expect((await stranger.post('/api/notes', { body: { learnerId: learner.user.id, body: 'hi' } })).status).toBe(403);
  });
});
