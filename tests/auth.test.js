import { describe, it, expect } from 'vitest';
import { createApp } from './helpers.js';

describe('auth', () => {
  it('signs up a learner and a mentor with their roles and a session cookie', async () => {
    const app = createApp();
    const r = await app.request('POST', '/api/auth/signup', { body: { email: 'Amina@Example.com', password: 'longenough', name: 'Amina', role: 'learner' } });
    expect(r.status).toBe(201);
    expect(r.data.user).toMatchObject({ email: 'amina@example.com', role: 'learner', name: 'Amina' });
    const setCookie = r.res.headers.get('set-cookie');
    expect(setCookie).toMatch(/^sid=[\w-]+; HttpOnly; Secure; SameSite=Lax/);
    const me = await app.request('GET', '/api/me', { cookie: setCookie.split(';')[0] });
    expect(me.data.user.role).toBe('learner');

    const mentor = await app.signup('mentor', 'Yusuf');
    expect((await mentor.get('/api/me')).data.user.role).toBe('mentor');
  });

  it('rejects bad input, duplicate emails, unknown roles and wrong passwords', async () => {
    const app = createApp();
    expect((await app.request('POST', '/api/auth/signup', { body: { email: 'x', password: 'longenough', role: 'learner' } })).status).toBe(400);
    expect((await app.request('POST', '/api/auth/signup', { body: { email: 'a@b.co', password: 'short', role: 'learner' } })).status).toBe(400);
    expect((await app.request('POST', '/api/auth/signup', { body: { email: 'a@b.co', password: 'longenough', role: 'admin' } })).status).toBe(400);
    await app.signup('learner', 'Sara', 'sara@example.com');
    expect((await app.request('POST', '/api/auth/signup', { body: { email: 'sara@example.com', password: 'longenough', role: 'mentor' } })).status).toBe(409);
    expect((await app.request('POST', '/api/auth/login', { body: { email: 'sara@example.com', password: 'wrong password' } })).status).toBe(401);
    const ok = await app.request('POST', '/api/auth/login', { body: { email: 'sara@example.com', password: 'correct horse' } });
    expect(ok.status).toBe(200);
  });

  it('stores passwords hashed, never in plain text', async () => {
    const app = createApp();
    await app.signup('learner', 'Omar');
    const row = app.env.DB.db.prepare('SELECT password_hash FROM users').get();
    expect(row.password_hash).toMatch(/^pbkdf2\$100000\$/);
    expect(row.password_hash).not.toContain('correct horse');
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
    const r = await app.request('POST', '/api/auth/login', { body: {}, headers: { origin: 'https://evil.example' } });
    expect(r.status).toBe(403);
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
