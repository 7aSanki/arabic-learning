// Fails (exit 1) if any lesson or item breaks the content rules in docs/design.md §4.
import { loadContent, validate, contentStats } from './content-lib.mjs';

const content = loadContent();
const errors = validate(content);
const s = contentStats(content);
if (errors.length) {
  console.error(`Content validation FAILED (${errors.length} problems):`);
  for (const e of errors) console.error('  - ' + e);
  process.exit(1);
}
const byType = {};
for (const i of content.items.values()) byType[i.type] = (byType[i.type] || 0) + 1;
console.log(`Content validation passed: ${s.lessons} lessons (all draft), ${s.items} items ${JSON.stringify(byType)}.`);
console.log('Every item has Arabic text, meanings in English/Arabic/Japanese (Qur\'an: trusted verse translations), katakana and an audio source;');
console.log('no Latin letters in Arabic or Japanese text; Qur\'anic words match the source snapshot.');
