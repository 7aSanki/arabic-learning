// Rule-based conversion of the project's Latin transliteration (kitābun, ḥabbun,
// al-qamaru, bis'mi) into katakana for the Japanese interface. Deterministic, so the
// same sound is always written the same way. Emphatic/throat letters map to their
// nearest Japanese row (ḥ, kh → ハ; ṣ → サ; ḍ → ダ; ṭ → タ; ẓ, dh → ザ; q → カ; ʿ, ' → silent).

const ROWS = {
  // consonant: [a, i, u, coda]
  k: ['カ', 'キ', 'ク', 'ク'], q: ['カ', 'キ', 'ク', 'ク'], g: ['ガ', 'ギ', 'グ', 'グ'], gh: ['ガ', 'ギ', 'グ', 'グ'],
  s: ['サ', 'スィ', 'ス', 'ス'], 'ṣ': ['サ', 'スィ', 'ス', 'ス'], th: ['サ', 'スィ', 'ス', 'ス'],
  sh: ['シャ', 'シ', 'シュ', 'シュ'],
  z: ['ザ', 'ズィ', 'ズ', 'ズ'], dh: ['ザ', 'ズィ', 'ズ', 'ズ'], 'ẓ': ['ザ', 'ズィ', 'ズ', 'ズ'],
  j: ['ジャ', 'ジ', 'ジュ', 'ジュ'],
  t: ['タ', 'ティ', 'トゥ', 'トゥ'], 'ṭ': ['タ', 'ティ', 'トゥ', 'トゥ'],
  d: ['ダ', 'ディ', 'ドゥ', 'ドゥ'], 'ḍ': ['ダ', 'ディ', 'ドゥ', 'ドゥ'],
  n: ['ナ', 'ニ', 'ヌ', 'ン'],
  h: ['ハ', 'ヒ', 'フ', 'フ'], 'ḥ': ['ハ', 'ヒ', 'フ', 'フ'], kh: ['ハ', 'ヒ', 'フ', 'フ'],
  f: ['ファ', 'フィ', 'フ', 'フ'],
  b: ['バ', 'ビ', 'ブ', 'ブ'], m: ['マ', 'ミ', 'ム', 'ム'],
  y: ['ヤ', 'イ', 'ユ', 'イ'], w: ['ワ', 'ウィ', 'ウ', 'ウ'],
  r: ['ラ', 'リ', 'ル', 'ル'], l: ['ラ', 'リ', 'ル', 'ル'],
  '': ['ア', 'イ', 'ウ', ''],
};
const VOWELS = { a: [0, false], i: [1, false], u: [2, false], 'ā': [0, true], 'ī': [1, true], 'ū': [2, true], e: [1, false], o: [2, false] };
const DIGRAPHS = ['sh', 'kh', 'gh', 'th', 'dh'];
const GLOTTAL = /['’ʿʾ`]/;

function tokenize(word) {
  const s = word.toLowerCase().normalize('NFC');
  const out = [];
  for (let i = 0; i < s.length;) {
    const ch = s[i];
    if (GLOTTAL.test(ch) || ch === '-' || ch === ' ') { out.push({ t: 'break' }); i++; continue; }
    if (VOWELS[ch]) { out.push({ t: 'v', v: ch }); i++; continue; }
    const di = s.slice(i, i + 2);
    if (DIGRAPHS.includes(di)) { out.push({ t: 'c', c: di }); i += 2; continue; }
    if (ROWS[ch]) { out.push({ t: 'c', c: ch }); i++; continue; }
    i++; // ignore anything else (punctuation)
  }
  return out;
}

export function toKatakana(translit) {
  const tokens = tokenize(String(translit || ''));
  let out = '';
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok.t === 'break') continue;
    if (tok.t === 'v') {
      const [idx, long] = VOWELS[tok.v];
      out += ROWS[''][idx] + (long ? 'ー' : '');
      continue;
    }
    // consonant: doubled (same consonant next, possibly across a hyphen) → ッ / ン
    let j = i + 1;
    while (tokens[j]?.t === 'break') j++;
    const next = tokens[j];
    if (next?.t === 'c' && next.c === tok.c) {
      out += tok.c === 'n' || tok.c === 'm' ? 'ン' : 'ッ';
      continue;
    }
    if (next?.t === 'v' && j === i + 1) {
      const [idx, long] = VOWELS[next.v];
      out += ROWS[tok.c][idx] + (long ? 'ー' : '');
      i = j;
      continue;
    }
    out += ROWS[tok.c][3];
  }
  return out.replace(/^ッ+/, '').replace(/ー{2,}/g, 'ー');
}

export const isKatakana = (s) => typeof s === 'string' && s.length > 0 && /^[゠-ヿ・ー]+$/.test(s);
