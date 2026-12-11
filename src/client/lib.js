// Tiny DOM + API + audio helpers. Text always goes in via textContent (no innerHTML).

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

/** Arabic text element: RTL, naskh font (Amiri for Qur'anic text). */
export function ar(text, size = 'm', opts = {}) {
  return h(opts.tag || 'div', { class: `ar ar-${size}${opts.quran ? ' quran' : ''} ${opts.class || ''}`, lang: 'ar', dir: 'rtl' }, text);
}

export class ApiError extends Error {
  constructor(status, message, code) { super(message); this.status = status; this.code = code; }
}

export async function api(path, { method = 'GET', body, raw, headers = {} } = {}) {
  const init = { method, credentials: 'same-origin', headers: { ...headers } };
  if (raw) { init.body = raw; } else if (body !== undefined) { init.body = JSON.stringify(body); init.headers['content-type'] = 'application/json'; }
  const res = await fetch(`/api${path}`, init);
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
  if (!res.ok) throw new ApiError(res.status, data?.error || `Request failed (${res.status})`, data?.code);
  return data;
}

const contentCache = new Map();
export async function content(path) {
  if (!contentCache.has(path)) {
    contentCache.set(path, fetch(`/content/${path}`).then((r) => {
      if (!r.ok) throw new Error(`Could not load ${path}`);
      return r.json();
    }).catch((e) => { contentCache.delete(path); throw e; }));
  }
  return contentCache.get(path);
}

// ---------------------------------------------------------------- audio (§6.1)
const player = typeof Audio !== 'undefined' ? new Audio() : null;
let cacheBust = 0;
export function bustAudioCache() { cacheBust = Date.now(); }

/** Play an item's audio. rate 0.75 = slow mode; pitch is preserved. */
export function playItem(itemId, rate = 1) {
  if (!player) return Promise.resolve();
  player.pause();
  player.src = `/api/audio/${encodeURIComponent(itemId)}${cacheBust ? `?v=${cacheBust}` : ''}`;
  player.preservesPitch = true;
  player.playbackRate = rate;
  player.defaultPlaybackRate = rate;
  return player.play().catch(() => {});
}

export function audioControls(item, { autoplay = false } = {}) {
  if (autoplay) setTimeout(() => playItem(item.id), 250);
  return h('div', { class: 'audio-row' },
    h('button', { class: 'btn', type: 'button', onclick: () => playItem(item.id, 1), 'aria-label': 'Play' }, '▶ Play'),
    h('button', { class: 'btn', type: 'button', onclick: () => playItem(item.id, 0.75), 'aria-label': 'Play slowly at 0.75 speed' }, 'Slow 0.75×'),
    h('a', { class: 'btn ghost', href: item.findOnline, target: '_blank', rel: 'noopener noreferrer' }, 'Find audio online ↗'),
  );
}

export function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

export function timeAgo(ms) {
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(ms).toLocaleDateString();
}
