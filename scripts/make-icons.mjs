// Generates the original app icon (forest-green tile, lined page with folded corner)
// as PNG + SVG with no dependencies. Run: node scripts/make-icons.mjs
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const out = p => fileURLToPath(new URL(`../icons/${p}`, import.meta.url));
const BG = [40, 93, 70], PAGE = [255, 252, 244], LINE = [214, 200, 172], FOLD = [236, 222, 196];

function shade(u, v) {
  // u,v in [0,1). Full-bleed square (iOS applies its own corner mask).
  const x = u * 100, y = v * 100;
  if (x < 22 || x > 78 || y < 16 || y > 84) return BG;
  const inCornerBox = x > 64 && y < 30;
  if (inCornerBox && x - 64 > y - 16) return BG;   // cut-away corner
  if (inCornerBox) return FOLD;                      // folded flap
  for (const ly of [40, 52, 64]) {
    const end = ly === 64 ? 56 : 69;
    if (Math.abs(y - ly) < 1.6 && x > 31 && x < end) return LINE;
  }
  return PAGE;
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
<rect width="100" height="100" rx="22" fill="rgb(${BG})"/>
<path d="M22 16h42l14 14v54H22z" fill="rgb(${PAGE})"/>
<path d="M64 16v14h14z" fill="rgb(${FOLD})"/>
<path d="M31 40h38M31 52h38M31 64h25" stroke="rgb(${LINE})" stroke-width="3.2" stroke-linecap="round"/>
</svg>
`);
console.log('icons written');
