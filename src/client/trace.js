// Letter-tracing canvas (§5.2 step 3). A faint guide glyph is drawn; the learner
// traces over it with finger, pen or mouse. "Check" scores how much of the guide
// was covered and how much of the ink stayed on the guide.
import { h } from './lib.js';

const SIZE = 600; // internal resolution (CSS scales it)

function glyphMask(text, font) {
  const c = makeCanvas(SIZE, SIZE);
  const g = c.getContext('2d');
  fitText(g, text, font);
  g.fillStyle = '#000';
  g.fillText(text, SIZE / 2, SIZE / 2);
  return g.getImageData(0, 0, SIZE, SIZE).data;
}

function makeCanvas(w, hgt) {
  const c = document.createElement('canvas'); c.width = w; c.height = hgt; return c;
}

function fitText(g, text, font) {
  let px = text.length > 3 ? 220 : 360;
  g.direction = 'rtl';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  do {
    g.font = `${px}px ${font}`;
    px -= 10;
  } while (g.measureText(text).width > SIZE * 0.86 && px > 60);
}

export function traceCanvas(text, { font = '"Noto Naskh Arabic", "Amiri", serif' } = {}) {
  const guide = h('canvas', { width: SIZE, height: SIZE, 'aria-hidden': 'true' });
  const ink = h('canvas', { width: SIZE, height: SIZE, role: 'img', 'aria-label': `Tracing area for ${text}` });
  const wrap = h('div', { class: 'trace-wrap' }, guide, ink);
  const gctx = guide.getContext('2d');
  const ictx = ink.getContext('2d');
  let mask = null;
  let strokes = 0;

  const css = getComputedStyle(document.documentElement);
  const drawGuide = () => {
    gctx.clearRect(0, 0, SIZE, SIZE);
    // baseline + midline helpers
    gctx.strokeStyle = css.getPropertyValue('--line').trim() || '#ddd';
    gctx.lineWidth = 3;
    gctx.setLineDash([8, 10]);
    for (const y of [SIZE * 0.5, SIZE * 0.68]) { gctx.beginPath(); gctx.moveTo(30, y); gctx.lineTo(SIZE - 30, y); gctx.stroke(); }
    gctx.setLineDash([]);
    fitText(gctx, text, font);
    gctx.fillStyle = css.getPropertyValue('--muted').trim() || '#999';
    gctx.globalAlpha = 0.5;
    gctx.fillText(text, SIZE / 2, SIZE / 2);
    gctx.globalAlpha = 1;
    mask = glyphMask(text, font);
  };
  const fontsReady = document.fonts ? document.fonts.load(`100px ${font}`, text).catch(() => {}) : Promise.resolve();
  fontsReady.then(drawGuide);

  const pos = (e) => {
    const r = ink.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * SIZE, ((e.clientY - r.top) / r.height) * SIZE];
  };
  let drawing = false;
  ink.addEventListener('pointerdown', (e) => {
    drawing = true; strokes++;
    ink.setPointerCapture(e.pointerId);
    ictx.strokeStyle = css.getPropertyValue('--accent').trim() || '#2e6a58';
    ictx.lineWidth = 26; ictx.lineCap = 'round'; ictx.lineJoin = 'round';
    ictx.beginPath(); ictx.moveTo(...pos(e)); ictx.lineTo(...pos(e)); ictx.stroke();
  });
  ink.addEventListener('pointermove', (e) => { if (!drawing) return; ictx.lineTo(...pos(e)); ictx.stroke(); });
  const end = () => { drawing = false; };
  ink.addEventListener('pointerup', end);
  ink.addEventListener('pointercancel', end);

  return {
    el: wrap,
    clear() { ictx.clearRect(0, 0, SIZE, SIZE); strokes = 0; },
    /** { coverage, accuracy, passed } — coverage: guide pixels inked; accuracy: ink on (or near) the guide. */
    check() {
      if (!mask || strokes === 0) return { coverage: 0, accuracy: 0, passed: false };
      const user = ictx.getImageData(0, 0, SIZE, SIZE).data;
      let guidePx = 0, covered = 0, inkPx = 0, onGuide = 0;
      const STEP = 3, NEAR = 12;
      const near = (x, y) => {
        for (let dy = -NEAR; dy <= NEAR; dy += 6) for (let dx = -NEAR; dx <= NEAR; dx += 6) {
          const xx = x + dx, yy = y + dy;
          if (xx >= 0 && yy >= 0 && xx < SIZE && yy < SIZE && mask[(yy * SIZE + xx) * 4 + 3] > 60) return true;
        }
        return false;
      };
      for (let y = 0; y < SIZE; y += STEP) for (let x = 0; x < SIZE; x += STEP) {
        const i = (y * SIZE + x) * 4 + 3;
        const g = mask[i] > 60, u = user[i] > 60;
        if (g) { guidePx++; if (u) covered++; }
        if (u) { inkPx++; if (near(x, y)) onGuide++; }
      }
      const coverage = guidePx ? covered / guidePx : 0;
      const accuracy = inkPx ? onGuide / inkPx : 0;
      return { coverage, accuracy, passed: coverage >= 0.45 && accuracy >= 0.6 };
    },
  };
}
