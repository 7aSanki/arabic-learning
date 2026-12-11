// Server view of the content catalog. Generated from content/ by scripts/build-content.mjs.
import data from '../shared/catalog.generated.json';

export const catalog = data;

export function getLesson(id) {
  return catalog.lessons[id] || null;
}

export function getItem(id) {
  return catalog.items[id] || null;
}

