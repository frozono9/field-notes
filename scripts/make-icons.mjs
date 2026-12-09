// Generates the home-screen icon (white page, yellow header band, ruled lines)
// as PNG + SVG with no dependencies. Run: node scripts/make-icons.mjs
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const out = p => fileURLToPath(new URL(`../icons/${p}`, import.meta.url));
const WHITE = [255, 255, 255], TOP = [255, 214, 72], BOT = [251, 190, 20], LINE = [222, 222, 226], DOT = [196, 196, 200];

function shade(u, v) {
  // u,v in [0,1). Full-bleed square (iOS applies its own corner mask).
  const x = u * 100, y = v * 100;
  if (y < 25) { const t = y / 25; return TOP.map((c, i) => Math.round(c + (BOT[i] - c) * t)); }
  if (y < 26.2) return [232, 176, 20];
  if (Math.abs(y - 30.5) < 1.25 && ((x + 1.5) % 6.4) < 2.5) return DOT;
  for (const ly of [47, 63, 79]) if (Math.abs(y - ly) < 0.85 && x > 7) return LINE;
  return WHITE;
}

function png(size) {
  const ss = 4, row = size * 4 + 1;
  const buf = Buffer.alloc(row * size);
  for (let y = 0; y < size; y++) {
    buf[y * row] = 0;
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0;
      for (let sy = 0; sy < ss; sy++) for (let sx = 0; sx < ss; sx++) {
        const c = shade((x + (sx + 0.5) / ss) / size, (y + (sy + 0.5) / ss) / size);
        r += c[0]; g += c[1]; b += c[2];
      }
      const n = ss * ss, o = y * row + 1 + x * 4;
      buf[o] = Math.round(r / n); buf[o + 1] = Math.round(g / n); buf[o + 2] = Math.round(b / n); buf[o + 3] = 255;
    }
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = b => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(buf, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

for (const s of [180, 192, 512]) writeFileSync(out(`icon-${s}.png`), png(s));
writeFileSync(out('icon.svg'), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="rgb(${TOP})"/><stop offset="1" stop-color="rgb(${BOT})"/></linearGradient><clipPath id="c"><rect width="100" height="100" rx="22.5"/></clipPath></defs>
<g clip-path="url(#c)"><rect width="100" height="100" fill="#fff"/><rect width="100" height="25" fill="url(#g)"/><rect y="25" width="100" height="1.2" fill="rgb(232,176,20)"/>
<path d="M2 30.5H100" stroke="rgb(${DOT})" stroke-width="2.5" stroke-dasharray="2.5 3.9"/>
<path d="M7 47H100M7 63H100M7 79H100" stroke="rgb(${LINE})" stroke-width="1.7"/></g>
</svg>
`);
console.log('icons written');
