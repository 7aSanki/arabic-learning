// Joy: tiny synthesized sounds (no audio files) and a confetti burst in the tile colours.
const store = typeof localStorage !== 'undefined' ? localStorage : null;
export const soundOn = () => store?.getItem('sound') !== 'off';
export const setSound = (on) => store?.setItem('sound', on ? 'on' : 'off');
const reducedMotion = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

let ctx = null;
function tone(freq, start, dur, type = 'sine', gain = 0.12) {
  ctx ||= new (window.AudioContext || window.webkitAudioContext)();
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.value = freq;
  const t0 = ctx.currentTime + start;
  g.gain.setValueAtTime(0, t0);
  g.gain.linearRampToValueAtTime(gain, t0 + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g).connect(ctx.destination);
  o.start(t0);
  o.stop(t0 + dur + 0.05);
}
export const sfx = {
  correct() { if (soundOn()) { tone(660, 0, 0.18); tone(990, 0.09, 0.25); } },
  wrong() { if (soundOn()) tone(220, 0, 0.25, 'triangle', 0.08); },
  fanfare() { if (soundOn()) [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.11, 0.35, 'triangle', 0.1)); },
  badge() { if (soundOn()) [784, 988, 1319].forEach((f, i) => tone(f, i * 0.09, 0.4, 'sine', 0.1)); },
};

const COLORS = ['#0e7c86', '#22b3bd', '#f4b63f', '#e2516d', '#cdefe3', '#ffffff'];
export function confetti(duration = 2400) {
  if (reducedMotion() || typeof document === 'undefined') return;
  const c = document.createElement('canvas');
  c.className = 'confetti';
  c.setAttribute('aria-hidden', 'true');
  document.body.append(c);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  c.width = innerWidth * dpr; c.height = innerHeight * dpr;
  const g = c.getContext('2d');
  g.scale(dpr, dpr);
  const pieces = Array.from({ length: 140 }, () => ({
    x: innerWidth / 2 + (Math.random() - 0.5) * 80, y: innerHeight * 0.35,
    vx: (Math.random() - 0.5) * 11, vy: -Math.random() * 12 - 4,
    size: 6 + Math.random() * 7, rot: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.3,
    color: COLORS[Math.floor(Math.random() * COLORS.length)], star: Math.random() < 0.35,
  }));
  const start = performance.now();
  const frame = (now) => {
    const k = (now - start) / duration;
    g.clearRect(0, 0, innerWidth, innerHeight);
    for (const p of pieces) {
      p.vy += 0.32; p.vx *= 0.99; p.x += p.vx; p.y += p.vy; p.rot += p.vr;
      g.save(); g.translate(p.x, p.y); g.rotate(p.rot); g.globalAlpha = Math.max(0, 1 - k); g.fillStyle = p.color;
      if (p.star) { // small 8-point star, like the zellige tile
        g.beginPath();
        for (let i = 0; i < 16; i++) { const r = i % 2 ? p.size * 0.45 : p.size; const a = (i * Math.PI) / 8; g.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
        g.fill();
      } else g.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
      g.restore();
    }
    if (k < 1) requestAnimationFrame(frame); else c.remove();
  };
  requestAnimationFrame(frame);
}

/** Animate a number from 0 to `to` inside `el`, using a formatter. */
export function countUp(el, to, format, ms = 900) {
  if (reducedMotion()) { el.textContent = format(to); return; }
  const start = performance.now();
  const step = (now) => {
    const k = Math.min(1, (now - start) / ms);
    el.textContent = format(Math.round(to * (1 - Math.pow(1 - k, 3))));
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
