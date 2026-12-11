// Generates the PWA icons (a bā' bowl and its dot) as PNG without dependencies.
import { writeFileSync, mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };

function icon(size, maskable) {
  const bg = [46, 106, 88], fg = [246, 244, 239];
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const r = size * (maskable ? 0 : 0.22);
  const s = size * (maskable ? 0.78 : 1); const off = (size - s) / 2;
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const i = y * (size * 4 + 1) + 1 + x * 4;
      // rounded-square background
      const cx = Math.min(Math.max(x, r), size - r), cy = Math.min(Math.max(y, r), size - r);
      const inBg = maskable || Math.hypot(x - cx, y - cy) <= r;
      // glyph in [off, off+s]
      const u = (x - off) / s, v = (y - off) / s;
      const d = Math.hypot(u - 0.5, v - 0.42);
      const bowl = v > 0.42 && d > 0.27 && d < 0.35 && u > 0.12 && u < 0.88;
      const tips = (Math.hypot(u - 0.19, v - 0.40) < 0.04) || (Math.hypot(u - 0.81, v - 0.40) < 0.04);
      const dot = Math.hypot(u - 0.5, v - 0.88) < 0.055;
      const on = bowl || tips || dot;
      const col = on ? fg : bg;
      raw[i] = col[0]; raw[i + 1] = col[1]; raw[i + 2] = col[2]; raw[i + 3] = inBg ? 255 : 0;
    }
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

mkdirSync('public/icons', { recursive: true });
writeFileSync('public/icons/icon-192.png', icon(192, false));
writeFileSync('public/icons/icon-512.png', icon(512, false));
writeFileSync('public/icons/icon-maskable-512.png', icon(512, true));
writeFileSync('public/icons/icon.svg', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" rx="22" fill="#2e6a58"/><path d="M19 40 A31 31 0 0 0 81 40" fill="none" stroke="#f6f4ef" stroke-width="8" stroke-linecap="round"/><circle cx="50" cy="88" r="5.5" fill="#f6f4ef"/></svg>\n`);
console.log('icons written to public/icons');
