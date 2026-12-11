// Text-to-speech behind a provider interface.
//   provider = { id, voice, contentType, ext, synthesize(text) -> Promise<Uint8Array> }
// Selected by env.TTS_PROVIDER. Without credentials the mock provider is used.

/** Mock: a short, quiet WAV tone whose length tracks the text. Clearly not speech. */
export const mockProvider = {
  id: 'mock',
  voice: 'tone',
  contentType: 'audio/wav',
  ext: 'wav',
  async synthesize(text) {
    const rate = 16000;
    const seconds = Math.min(3, 0.4 + [...text].length * 0.06);
    const n = Math.floor(rate * seconds);
    const buf = new ArrayBuffer(44 + n * 2);
    const v = new DataView(buf);
    const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE');
    w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    w(36, 'data'); v.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) {
      const env = Math.min(1, i / 800, (n - i) / 800);
      v.setInt16(44 + i * 2, Math.sin((2 * Math.PI * 440 * i) / rate) * 3000 * env, true);
    }
    return new Uint8Array(buf);
  },
};

/** Google Cloud Text-to-Speech (REST, API key). */
export function googleProvider(apiKey, fetchImpl, voice = 'ar-XA-Wavenet-B') {
  return {
    id: 'google',
    voice,
    contentType: 'audio/mpeg',
    ext: 'mp3',
    async synthesize(text) {
      const res = await fetchImpl(`https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(apiKey)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          input: { text },
          voice: { languageCode: 'ar-XA', name: voice },
          audioConfig: { audioEncoding: 'MP3', speakingRate: 0.9 },
        }),
      });
      if (!res.ok) throw new Error(`Google TTS failed: ${res.status}`);
      const { audioContent } = await res.json();
      const bin = atob(audioContent);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    },
  };
}

export function getTtsProvider(env, fetchImpl) {
  if (env.TTS_PROVIDER === 'google') {
    if (env.GOOGLE_TTS_API_KEY) return googleProvider(env.GOOGLE_TTS_API_KEY, fetchImpl, env.GOOGLE_TTS_VOICE || undefined);
    console.warn('[tts] TTS_PROVIDER=google but GOOGLE_TTS_API_KEY is not set; using mock provider');
  }
  return mockProvider;
}
