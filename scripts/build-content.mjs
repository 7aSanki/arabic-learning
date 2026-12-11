// Expands content/ into: public/content/catalog.json, public/content/lessons/*.json
// (served to the app) and src/shared/catalog.generated.json (bundled into Functions).
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { loadContent, contentStats, ROOT } from './content-lib.mjs';

const content = loadContent();
const out = join(ROOT, 'public/content');
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'lessons'), { recursive: true });

const lessonOrder = content.lessons.map((l) => l.id);
writeFileSync(join(out, 'catalog.json'), JSON.stringify({ levels: content.levels, lessonOrder, quranSource: content.quranSource }));
for (const lesson of content.lessons) writeFileSync(join(out, 'lessons', `${lesson.id}.json`), JSON.stringify(lesson));

const server = {
  lessonOrder,
  lessons: Object.fromEntries(content.lessons.map((l) => [l.id, {
    id: l.id, title: l.title, levelLabel: `Level ${l.level.number}`, levelTitle: l.level.title,
    unitTitle: l.unit.title, unitNumber: l.unit.number, lessonNumber: l.number,
  }])),
  items: Object.fromEntries([...content.items.values()].map((i) => [i.id, { ar: i.ar, tts: i.audio.tts || null, audioUrl: i.audio.url || null }])),
};
mkdirSync(join(ROOT, 'src/shared'), { recursive: true });
writeFileSync(join(ROOT, 'src/shared/catalog.generated.json'), JSON.stringify(server, null, 1));
const s = contentStats(content);
console.log(`content: ${s.levels} level, ${s.units} units, ${s.lessons} lessons, ${s.items} items -> public/content`);
