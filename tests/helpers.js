// Test harness: runs the real Pages Function router against an in-process D1
// stand-in (node:sqlite with the real migrations) and an in-memory R2 bucket.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { handle } from '../src/server/app.js';
import { FIREBASE_JWKS_URL, resetJwksCache } from '../src/server/firebase-auth.js';

// ---------------------------------------------------------------- fake Firebase Auth
// Tokens are signed with a test RSA key; the JWKS URL is answered with its public half.
export const FIREBASE_PROJECT = 'test-project';
const b64u = (buf) => Buffer.from(buf).toString('base64url');
async function rsaKey(kid) {
  const pair = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  return { kid, privateKey: pair.privateKey, publicJwk: { kty: 'RSA', n: jwk.n, e: jwk.e, kid, alg: 'RS256', use: 'sig' } };
}
export const signingKey = await rsaKey('test-kid-1');
export const strangerKey = await rsaKey('test-kid-1'); // same kid, different key → bad signature

let uidCounter = 0;
/** Mints a Firebase-style ID token. Override any claim, or the key/kid, to test rejections. */
export async function mintIdToken(overrides = {}, { key = signingKey, kid = key.kid, nowSec } = {}) {
  const now = nowSec ?? Math.floor(Date.UTC(2026, 11, 1, 9, 0, 0) / 1000);
  const claims = {
    iss: `https://securetoken.google.com/${FIREBASE_PROJECT}`, aud: FIREBASE_PROJECT,
    auth_time: now - 10, iat: now - 10, exp: now + 3600,
    sub: `uid-${++uidCounter}`, email: `user${uidCounter}@example.com`, email_verified: true,
    firebase: { sign_in_provider: 'google.com' },
    ...overrides,
  };
  const header = b64u(JSON.stringify({ alg: 'RS256', kid, typ: 'JWT' }));
  const body = b64u(JSON.stringify(claims));
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key.privateKey, new TextEncoder().encode(`${header}.${body}`));
  return `${header}.${body}.${b64u(sig)}`;
}

class D1Statement {
  constructor(db, sql, params = []) { this.db = db; this.sql = sql; this.params = params; }
  bind(...params) {
    if (params.some((p) => p === undefined)) throw new Error('D1_TYPE_ERROR: undefined is not a supported bind value');
    return new D1Statement(this.db, this.sql, params);
  }
  async first(col) {
    const row = this.db.prepare(this.sql).get(...this.params);
    if (!row) return null;
    return col ? row[col] : { ...row };
  }
  async all() { return { success: true, results: this.db.prepare(this.sql).all(...this.params).map((r) => ({ ...r })) }; }
  runSync() {
    const r = this.db.prepare(this.sql).run(...this.params);
    return { success: true, meta: { changes: r.changes, last_row_id: Number(r.lastInsertRowid) } };
  }
  async run() { return this.runSync(); }
}

export class D1Shim {
  constructor() {
    this.db = new DatabaseSync(':memory:');
    this.db.exec('PRAGMA foreign_keys = ON');
    const dir = join(import.meta.dirname, '..', 'migrations');
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) this.db.exec(readFileSync(join(dir, f), 'utf8'));
  }
  prepare(sql) { return new D1Statement(this.db, sql); }
  async batch(stmts) {
    this.db.exec('BEGIN');
    try { const out = stmts.map((s) => s.runSync()); this.db.exec('COMMIT'); return out; }
    catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }
  async exec(sql) { this.db.exec(sql); }
}

export class R2Shim {
  constructor() { this.objects = new Map(); }
  async put(key, value, opts = {}) {
    const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : new Uint8Array(value instanceof ArrayBuffer ? value : value.buffer ? value : value);
    this.objects.set(key, { bytes: new Uint8Array(bytes), httpMetadata: opts.httpMetadata || {}, customMetadata: opts.customMetadata || {} });
    return { key };
  }
  async get(key) {
    const o = this.objects.get(key);
    if (!o) return null;
    return { key, body: o.bytes, httpMetadata: o.httpMetadata, customMetadata: o.customMetadata, arrayBuffer: async () => o.bytes.buffer };
  }
  async delete(key) { this.objects.delete(key); }
}

/** Creates an app instance with its own DB/R2, a controllable clock and a fetch spy. */
export function createApp(envOverrides = {}) {
  const clock = { now: Date.UTC(2026, 11, 1, 9, 0, 0) };
  const fetchCalls = [];
  let fetchImpl = async () => new Response(null, { status: 201 });
  const env = { DB: new D1Shim(), AUDIO: new R2Shim(), TTS_PROVIDER: 'mock', FIREBASE_PROJECT_ID: FIREBASE_PROJECT, ...envOverrides };
  resetJwksCache();
  const deps = {
    now: () => clock.now,
    fetch: async (url, init) => {
      if (String(url) === FIREBASE_JWKS_URL) {
        return Response.json({ keys: [signingKey.publicJwk] }, { headers: { 'cache-control': 'public, max-age=3600' } });
      }
      fetchCalls.push({ url: String(url), init });
      return fetchImpl(url, init);
    },
  };
  const app = {
    env, clock, fetchCalls,
    setFetch(fn) { fetchImpl = fn; },
    advanceDays(d) { clock.now += d * 86_400_000; },
    async request(method, path, { body, cookie, headers = {}, raw } = {}) {
      const init = { method, headers: { ...headers } };
      if (cookie) init.headers.cookie = cookie;
      if (raw !== undefined) init.body = raw;
      else if (body !== undefined) { init.body = JSON.stringify(body); init.headers['content-type'] = 'application/json'; }
      const res = await handle(new Request(`https://app.test${path}`, init), env, deps);
      const type = res.headers.get('content-type') || '';
      const data = type.includes('json') ? await res.json() : null;
      return { status: res.status, data, res };
    },
    /** Firebase sign-in as a new user with a role; returns a client bound to the session cookie. */
    async signup(role, name = role, email = `${name.toLowerCase().replace(/\W/g, '')}@example.com`) {
      const idToken = await mintIdToken({ email, name }, { nowSec: Math.floor(clock.now / 1000) });
      const r = await app.request('POST', '/api/auth/firebase', { body: { idToken, role, name } });
      if (r.status !== 201) throw new Error(`signup failed: ${JSON.stringify(r.data)}`);
      const cookie = r.res.headers.get('set-cookie').split(';')[0];
      return app.client(cookie, r.data.user);
    },
    client(cookie, user) {
      const call = (method) => (path, opts = {}) => app.request(method, path, { ...opts, cookie });
      return { cookie, user, get: call('GET'), post: call('POST'), put: call('PUT'), del: call('DELETE') };
    },
    async linkPair(mentorName = 'Mentor', learnerName = 'Learner') {
      const mentor = await app.signup('mentor', mentorName);
      const learner = await app.signup('learner', learnerName);
      const { data } = await mentor.post('/api/invites', { body: {} });
      const linked = await learner.post('/api/link', { body: { code: data.code } });
      if (linked.status !== 200) throw new Error(`link failed: ${JSON.stringify(linked.data)}`);
      return { mentor, learner };
    },
    logs() {
      return env.DB.db.prepare('SELECT * FROM notification_log ORDER BY created_at, rowid').all().map((r) => ({ ...r }));
    },
  };
  return app;
}

/** Simulates a browser's push subscription: a P-256 key pair plus auth secret. */
export async function fakeBrowserSubscription(endpoint = 'https://push.example.net/send/abc123') {
  const keys = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey));
  const auth = crypto.getRandomValues(new Uint8Array(16));
  const b64u = (b) => Buffer.from(b).toString('base64url');
  return { endpoint, keys: { p256dh: b64u(pub), auth: b64u(auth) }, privateKey: keys.privateKey, rawPublic: pub, rawAuth: auth };
}

/** Decrypts an aes128gcm Web Push body the way a browser would (RFC 8291). */
export async function decryptPushBody(body, sub) {
  const buf = new Uint8Array(body);
  const salt = buf.slice(0, 16);
  const idlen = buf[20];
  const asPublic = buf.slice(21, 21 + idlen);
  const cipher = buf.slice(21 + idlen);
  const enc = new TextEncoder();
  const hkdf = async (s, ikm, info, len) => new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: s, info }, await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']), len * 8));
  const asKey = await crypto.subtle.importKey('raw', asPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: asKey }, sub.privateKey, 256));
  const keyInfo = new Uint8Array([...enc.encode('WebPush: info\0'), ...sub.rawPublic, ...asPublic]);
  const ikm = await hkdf(sub.rawAuth, shared, keyInfo, 32);
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, key, cipher));
  if (plain[plain.length - 1] !== 2) throw new Error('missing last-record delimiter');
  return JSON.parse(new TextDecoder().decode(plain.slice(0, -1)));
}

export async function makeVapidEnv() {
  const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const pub = Buffer.from(await crypto.subtle.exportKey('raw', keys.publicKey)).toString('base64url');
  const d = (await crypto.subtle.exportKey('jwk', keys.privateKey)).d;
  return { env: { VAPID_PUBLIC_KEY: pub, VAPID_PRIVATE_KEY: d, VAPID_SUBJECT: 'mailto:test@example.com' }, publicKey: keys.publicKey };
}
