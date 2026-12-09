// Produces the "much worse" visible stand-in for a committed word.
//
// Guarantees (tested):
//  - identical UTF-16 length to the committed word, so caret/selection indices
//    and the engine's per-character mask stay aligned;
//  - non-letter characters (apostrophes, digits, marks, astral chars) are kept
//    in place; only single-code-unit letters are rewritten;
//  - differs from the committed word in at least ~60% of letter positions and
//    is never equal to the committed word, the typed trace, or a known word;
//  - case pattern follows the committed word (Capitalised, ALL CAPS);
//  - deterministic for a given seed (useful for tests and reproducibility).
//
// The noise is built from the spectator's own typed letters when available
// (so it resembles their typing, only sloppier) and from QWERTY neighbours.

import { neighbours, LETTERS } from './keyboard.js';

export function hashSeed(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

export function rng(seed) {
  let a = typeof seed === 'number' ? seed >>> 0 : hashSeed(String(seed));
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = (r, list) => list[Math.floor(r() * list.length)];

function noisy(ch, r) {
  const n = neighbours(ch);
  if (n.length) return pick(r, n);
  return pick(r, [...LETTERS]);
}

function isRewritable(ch) {
  return ch.length === 1 && /\p{L}/u.test(ch);
}

export function makeGibberish(committed, { typed = null, seed = 'field-notes', isWord = () => false } = {}) {
  const chars = [...committed];
  const slots = [];
  chars.forEach((c, i) => { if (isRewritable(c)) slots.push(i); });
  const n = slots.length;
  if (n === 0) return committed;

  const target = slots.map(i => chars[i].toLowerCase());
  const targetWord = target.join('');
  const typedLetters = typed ? [...typed.toLowerCase()].filter(c => /[a-z]/.test(c)) : [];
  const typedWord = typed ? typed.toLowerCase() : null;
  const r = rng(`${seed}|${committed}`);

  // Base: what the spectator actually typed, stretched/squeezed to length n.
  const base = (typedLetters.length ? typedLetters : target.map(c => (/[a-z]/.test(c) ? c : pick(r, [...LETTERS])))).slice();
  while (base.length < n) {
    const at = Math.floor(r() * (base.length + 1));
    const ref = base[Math.max(0, at - 1)] || pick(r, [...LETTERS]);
    base.splice(at, 0, r() < 0.5 ? ref : noisy(ref, r));
  }
  while (base.length > n) base.splice(1 + Math.floor(r() * Math.max(1, base.length - 2)), 1);

  const minDiff = n === 1 ? 1 : Math.ceil(n * 0.6);
  let out = null;
  for (let attempt = 0; attempt < 60; attempt++) {
    const cand = base.slice();
    const p = 0.5 + Math.min(0.4, attempt * 0.02);
    for (let i = 0; i < n; i++) if (r() < p) cand[i] = noisy(cand[i], r);
    if (n > 2 && r() < 0.3) {
      const i = Math.floor(r() * (n - 1));
      [cand[i], cand[i + 1]] = [cand[i + 1], cand[i]];
    }
    // Force enough positions to differ from the committed word.
    let diff = cand.reduce((acc, c, i) => acc + (c !== target[i] ? 1 : 0), 0);
    const same = cand.map((c, i) => (c === target[i] ? i : -1)).filter(i => i >= 0);
    while (diff < minDiff && same.length) {
      const i = same.splice(Math.floor(r() * same.length), 1)[0];
      let c = noisy(target[i], r);
      if (c === target[i]) c = pick(r, [...LETTERS].filter(x => x !== target[i]));
      cand[i] = c;
      diff++;
    }
    const word = cand.join('');
    if (word === targetWord) continue;
    if (typedWord && word === typedWord) continue;
    if (n > 1 && isWord(word)) continue;
    if (/(.)\1\1/.test(word)) continue;
    out = cand;
    break;
  }
  if (!out) out = target.map(c => { const x = noisy(c, r); return x === c ? 'q' : x; });

  const letterChars = slots.map(i => chars[i]);
  const allCaps = n > 1 && letterChars.every(c => c === c.toUpperCase() && c !== c.toLowerCase());
  slots.forEach((pos, k) => {
    const src = chars[pos];
    const upper = allCaps || (src === src.toUpperCase() && src !== src.toLowerCase());
    chars[pos] = upper ? out[k].toUpperCase() : out[k];
  });
  return chars.join('');
}
