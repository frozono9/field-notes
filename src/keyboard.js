// QWERTY geometry used for plausible "fat finger" noise and keyboard-aware
// distance in the offline fallback. Pure data; no platform assumptions.

const ROWS = [
  { keys: 'qwertyuiop', offset: 0 },
  { keys: 'asdfghjkl', offset: 0.35 },
  { keys: 'zxcvbnm', offset: 0.95 },
];

const POS = new Map();
ROWS.forEach((row, r) => {
  [...row.keys].forEach((k, c) => POS.set(k, { x: c + row.offset, y: r }));
});

const NEIGHBOURS = new Map();
for (const [k, a] of POS) {
  const list = [];
  for (const [j, b] of POS) {
    if (j === k) continue;
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    if (d < 1.45) list.push(j);
  }
  NEIGHBOURS.set(k, list);
}

export function neighbours(ch) {
  return NEIGHBOURS.get(ch) || [];
}

export function areNeighbours(a, b) {
  return neighbours(a).includes(b);
}

export const LETTERS = 'abcdefghijklmnopqrstuvwxyz';
