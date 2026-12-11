import { describe, it, expect } from 'vitest';
import { createApp } from './helpers.js';
import { getTtsProvider, mockProvider } from '../src/server/tts.js';

const LETTER = 'ltr-ba';
const QURAN_WORD = 'q-1-1-1';

describe('audio pipeline (§6.1)', () => {
  it('synthesises TTS once, caches it in R2, then serves from cache', async () => {
    const app = createApp();
    const learner = await app.signup('learner', 'Amina');
    const first = await learner.get(`/api/audio/${LETTER}`);
    expect(first.status).toBe(200);
    expect(first.res.headers.get('x-audio-source')).toBe('tts-new:mock');
    expect(first.res.headers.get('content-type')).toBe('audio/wav');
    const bytes = new Uint8Array(await first.res.arrayBuffer());
    expect(new TextDecoder().decode(bytes.slice(0, 4))).toBe('RIFF');
    const keys = [...app.env.AUDIO.objects.keys()];
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatch(/^tts\/mock\/tone\/[0-9a-f]{64}\.wav$/);

    const second = await learner.get(`/api/audio/${LETTER}`);
    expect(second.res.headers.get('x-audio-source')).toBe('tts-cache');
  });

  it('Qur’an words redirect to their word-by-word recitation URL', async () => {
    const app = createApp();
    const r = await app.request('GET', `/api/audio/${QURAN_WORD}`);
    expect(r.status).toBe(302);
    expect(r.res.headers.get('location')).toBe('https://audio.qurancdn.com/wbw/001_001_001.mp3');
  });

  it('a mentor recording is uploaded to R2 and preferred for their learners only', async () => {
    const app = createApp();
    const { mentor, learner } = await app.linkPair();
    const outsider = await app.signup('learner', 'Outsider');
    const audio = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4]);
    const up = await mentor.post(`/api/audio/${LETTER}`, { raw: audio, headers: { 'content-type': 'audio/webm;codecs=opus' } });
    expect(up.status).toBe(201);
    expect(up.data.key).toMatch(new RegExp(`^recordings/${mentor.user.id}/${LETTER}-\\d+\\.webm$`));
    expect(app.env.AUDIO.objects.has(up.data.key)).toBe(true);

    const mine = await learner.get(`/api/audio/${LETTER}`);
    expect(mine.res.headers.get('x-audio-source')).toBe('mentor');
    expect(new Uint8Array(await mine.res.arrayBuffer())).toEqual(audio);
    expect((await outsider.get(`/api/audio/${LETTER}`)).res.headers.get('x-audio-source')).toMatch(/^tts/);
    expect((await mentor.get('/api/recordings')).data.recordings.map((r) => r.item_id)).toEqual([LETTER]);

    // Re-recording replaces the old object.
    app.advanceDays(1);
    const again = await mentor.post(`/api/audio/${LETTER}`, { raw: audio, headers: { 'content-type': 'audio/ogg' } });
    expect(app.env.AUDIO.objects.has(up.data.key)).toBe(false);
    expect(app.env.AUDIO.objects.has(again.data.key)).toBe(true);
  });

  it('validates uploads: mentors only, audio types only, known items only', async () => {
    const app = createApp();
    const { mentor, learner } = await app.linkPair();
    const raw = new Uint8Array([1, 2, 3]);
    expect((await learner.post(`/api/audio/${LETTER}`, { raw, headers: { 'content-type': 'audio/webm' } })).status).toBe(403);
    expect((await mentor.post(`/api/audio/${LETTER}`, { raw, headers: { 'content-type': 'text/html' } })).status).toBe(415);
    expect((await mentor.post('/api/audio/unknown-item', { raw, headers: { 'content-type': 'audio/webm' } })).status).toBe(404);
    expect((await mentor.post(`/api/audio/${LETTER}`, { raw: new Uint8Array(), headers: { 'content-type': 'audio/webm' } })).status).toBe(400);
  });

  it('TTS provider: mock without a key, Google with one (cached under its own key)', async () => {
    expect(getTtsProvider({}, fetch).id).toBe('mock');
    expect(getTtsProvider({ TTS_PROVIDER: 'google' }, fetch).id).toBe('mock');
    const app = createApp({ TTS_PROVIDER: 'google', GOOGLE_TTS_API_KEY: 'test-key' });
    app.setFetch(async (url, init) => {
      expect(String(url)).toContain('texttospeech.googleapis.com');
      expect(JSON.parse(init.body).voice.languageCode).toBe('ar-XA');
      return Response.json({ audioContent: Buffer.from('ID3fake-mp3').toString('base64') });
    });
    const r = await app.request('GET', '/api/audio/ltr-ta');
    expect(r.res.headers.get('x-audio-source')).toBe('tts-new:google');
    expect(r.res.headers.get('content-type')).toBe('audio/mpeg');
    expect([...app.env.AUDIO.objects.keys()][0]).toMatch(/^tts\/google\/ar-XA-Wavenet-B\/[0-9a-f]{64}\.mp3$/);
  });

  it('the mock provider produces a valid WAV', async () => {
    const wav = await mockProvider.synthesize('بَاءْ');
    const v = new DataView(wav.buffer);
    expect(v.getUint32(24, true)).toBe(16000);
    expect(wav.length).toBe(44 + v.getUint32(40, true));
  });
});

describe('without an R2 binding (R2 not enabled yet)', () => {
  it('still serves TTS (uncached) and refuses uploads with 503', async () => {
    const app = createApp();
    delete app.env.AUDIO;
    const { mentor, learner } = await app.linkPair();
    const r = await learner.get('/api/audio/ltr-ba');
    expect(r.status).toBe(200);
    expect(r.res.headers.get('x-audio-source')).toBe('tts-new:mock');
    const up = await mentor.post('/api/audio/ltr-ba', { raw: new Uint8Array([1, 2]), headers: { 'content-type': 'audio/webm' } });
    expect(up.status).toBe(503);
    expect((await app.request('GET', '/api/health')).data.bindings).toEqual({ DB: true, AUDIO: false });
  });
});
