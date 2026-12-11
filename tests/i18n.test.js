import { describe, it, expect } from 'vitest';
import en from '../src/client/locales/en.js';
import ar from '../src/client/locales/ar.js';
import ja from '../src/client/locales/ja.js';

/** Flatten a dictionary to [path, value] pairs (arrays indexed). */
function flat(obj, prefix = '') {
  return Object.entries(obj).flatMap(([k, v]) => (v && typeof v === 'object' ? flat(v, `${prefix}${k}.`) : [[`${prefix}${k}`, v]]));
}
const placeholders = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
const withoutAllowed = (s) => String(s).replace(/\{\w+\}/g, '').replace(/Quran\.com/g, '');

describe('interface dictionaries', () => {
  const E = Object.fromEntries(flat(en));
  for (const [name, dict] of [['ar', ar], ['ja', ja]]) {
    const D = Object.fromEntries(flat(dict));

    it(`${name} has exactly the same keys as English`, () => {
      expect(Object.keys(D).sort()).toEqual(Object.keys(E).sort());
    });

    it(`${name} uses the same {placeholders} as English`, () => {
      for (const [k, v] of Object.entries(E)) expect(placeholders(D[k]), k).toEqual(placeholders(v));
    });

    it(`${name} contains no Latin letters (no mixing)`, () => {
      const offenders = Object.entries(D).filter(([, v]) => /[A-Za-z]/.test(withoutAllowed(v)));
      expect(offenders).toEqual([]);
    });

    it(`${name} has no empty strings`, () => {
      expect(Object.entries(D).filter(([, v]) => !String(v).trim())).toEqual([]);
    });
  }

  it('English contains no Arabic-script or Japanese text outside proper names', () => {
    const offenders = flat(en).filter(([, v]) => /[؀-ۿ぀-ヿ一-鿿]/.test(String(v)));
    expect(offenders).toEqual([]);
  });

  it('every badge the server can award has a name and description', async () => {
    const { BADGES } = await import('../src/server/rewards.js');
    for (const b of BADGES) for (const d of [en, ar, ja]) expect(d.badges[b.id], b.id).toHaveLength(2);
  });

  it('every server error code has a translation', async () => {
    const fs = await import('node:fs');
    const src = fs.readFileSync('src/server/app.js', 'utf8');
    const codes = [...src.matchAll(/new HttpError\(\d+, [^)]*?, '([a-z_]+)'\)/g)].map((m) => m[1]);
    codes.push('only_learner', 'only_mentor');
    for (const c of new Set(codes)) for (const d of [en, ar, ja]) expect(d.errors[c], c).toBeTruthy();
  });
});
