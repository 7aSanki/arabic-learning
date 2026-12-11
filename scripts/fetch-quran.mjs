// Imports Uthmani Qur'anic text word by word from the Quran.com API (Quran Foundation),
// and stores a snapshot in content/sources/quran/. Qur'anic text in this project comes
// ONLY from this snapshot — it is never typed by hand or generated.
// Usage: node scripts/fetch-quran.mjs [surah ...]   (default: 1)
import { writeFile, mkdir } from 'node:fs/promises';

const API = 'https://api.quran.com/api/v4';
const AUDIO_BASE = 'https://audio.qurancdn.com/';
const TRANSLATION = 20; // Saheeh International (English verse translation)
const TRANSLATION_JA = 35; // Ryoichi Mita (Japanese verse translation)
const TAFSIR_AR = 16; // Tafsir al-Muyassar (Arabic explanation of each verse)
const clean = (t) => String(t || '').replace(/<sup[^>]*>.*?<\/sup>/g, '').replace(/<[^>]+>/g, '').trim();

async function getJson(url) {
  const res = await fetch(url, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`${url} -> ${res.status}`);
  return res.json();
}

async function tafsir(key) {
  const d = await getJson(`${API}/tafsirs/${TAFSIR_AR}/by_ayah/${key}`);
  return clean(d.tafsir?.text);
}

async function fetchSurah(n) {
  const url = `${API}/verses/by_chapter/${n}?words=true&word_fields=text_uthmani&fields=text_uthmani&translations=${TRANSLATION},${TRANSLATION_JA}&per_page=300`;
  const { verses } = await getJson(url);
  const chapter = (await getJson(`${API}/chapters/${n}`)).chapter;
  return {
    source: {
      name: 'Quran.com API v4 (Quran Foundation)',
      url,
      script: 'Uthmani (text_uthmani)',
      wordTranslation: 'Quran.com word-by-word English',
      verseTranslation: 'Saheeh International (translation id 20)',
      verseTranslationJa: 'Ryoichi Mita (translation id 35)',
      verseTafsirAr: 'Tafsir al-Muyassar (tafsir id 16)',
      wordAudio: `${AUDIO_BASE}wbw/`,
      fetchedAt: new Date().toISOString(),
    },
    surah: { number: n, nameArabic: chapter.name_arabic, nameSimple: chapter.name_simple, translatedName: chapter.translated_name?.name },
    verses: verses.map((v) => ({
      key: v.verse_key,
      textUthmani: v.text_uthmani,
      translation: clean(v.translations?.find((t) => t.resource_id === TRANSLATION)?.text),
      translationJa: clean(v.translations?.find((t) => t.resource_id === TRANSLATION_JA)?.text),
      words: v.words
        .filter((w) => w.char_type_name === 'word')
        .map((w) => ({
          position: w.position,
          textUthmani: w.text_uthmani,
          translation: w.translation?.text || '',
          transliteration: w.transliteration?.text || '',
          audioUrl: w.audio_url ? AUDIO_BASE + w.audio_url : null,
        })),
    })),
  };
}

const surahs = process.argv.slice(2).map(Number).filter(Boolean);
await mkdir('content/sources/quran', { recursive: true });
for (const n of surahs.length ? surahs : [1]) {
  const data = await fetchSurah(n);
  for (const v of data.verses) v.tafsirAr = await tafsir(v.key);
  const file = `content/sources/quran/${String(n).padStart(3, '0')}.json`;
  await writeFile(file, JSON.stringify(data, null, 2) + '\n');
  console.log(`wrote ${file}: ${data.verses.length} verses, ${data.verses.reduce((a, v) => a + v.words.length, 0)} words`);
}
