// Offline fallback for words the native keyboard never got a chance to resolve
// (for example the last word when the spectator taps Done without a space).
//
// IMPORTANT: anything produced here is a GUESS. It is stored only in
// `word.guess` with `confirmed: false` and `source: "local-fallback"`, is never
// written into `text`/`resolvedText`, and is never labelled as a native
// correction. There are deliberately no hand-written typo→word mappings: the
// guess is a plain keyboard-weighted nearest match against a small list of
// common English words, ordered roughly by frequency.

import { areNeighbours } from './keyboard.js';

const COMMON = `
the be to of and a in that have i it for not on with he as you do at this but his by from they we say her she or an
will my one all would there their what so up out if about who get which go me when make can like time no just him know
take people into year your good some could them see other than then now look only come its over think also back after
use two how our work first well way even new want because any these give day most us is was are been has had were said
did made went got took came saw knew thought told found left felt kept heard man woman child world life hand part place
case week company system program question government number night point home water room mother father area money story
fact month lot right study book eye job word business issue side kind head house service friend power hour game line end
member law car city community name president team minute idea kid body information school face others level office door
health person art war history party result change morning reason research girl guy moment air teacher force education foot
boy age policy music market sense nation plan college interest death experience effect class control care field development
role effort rate heart drug show leader light voice wife police mind price report decision son view relationship town road
arm difference value building action model season society tax director position player record paper space ground form event
official matter center couple site project activity star table need court oil situation cost industry figure street image
phone data picture practice piece land product doctor wall patient worker news test movie north love support technology step
baby computer type attention film tree source organization hair window evidence population truth song letter garden
kitchen bridge island river ocean mountain forest desert castle market window yellow purple orange green black white silver
golden happy sad angry quiet loud bright dark warm cold fresh simple strange secret magic little great small large long young
old early late high low best better happy please thanks hello goodbye yes maybe always never often sometimes together again
coffee tea bread apple banana cherry lemon pizza pasta chocolate sugar honey butter cheese dinner lunch breakfast summer winter
spring autumn monday tuesday wednesday thursday friday saturday sunday january february march april june july august
september october november december dog cat horse bird fish lion tiger elephant rabbit mouse snake dragon flower rose daisy
tulip guitar piano violin drum dance party birthday holiday travel beach train plane ticket hotel camera picture mirror candle
clock watch key lock box gift card number seven three four five six eight nine ten twenty hundred thousand million
`.trim().split(/\s+/);

export const WORDS = [...new Set(COMMON)];
const WORD_SET = new Set(WORDS);

export function isKnownWord(w) {
  return WORD_SET.has(String(w).toLowerCase());
}

/** Damerau–Levenshtein with cheaper substitutions between neighbouring keys. */
export function keyboardDistance(a, b) {
  a = a.toLowerCase(); b = b.toLowerCase();
  const m = a.length, n = b.length;
  const d = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) d[i][0] = i;
  for (let j = 0; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const same = a[i - 1] === b[j - 1];
      const sub = same ? 0 : (areNeighbours(a[i - 1], b[j - 1]) ? 0.5 : 1);
      let v = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + sub);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, d[i - 2][j - 2] + 0.7);
      d[i][j] = v;
    }
  }
  return d[m][n];
}

/**
 * Returns {word, distance, source:'local-fallback', confirmed:false} or null.
 * Only proposes a word when it is reasonably close.
 */
export function localGuess(typed) {
  if (!typed || !/^[a-z'’]+$/i.test(typed)) return null;
  const lower = typed.toLowerCase();
  if (WORD_SET.has(lower)) return null; // nothing to guess: it is already a word
  const limit = Math.max(1, Math.min(3, lower.length * 0.34));
  let best = null;
  for (const w of WORDS) {
    if (Math.abs(w.length - lower.length) > 2) continue;
    const dist = keyboardDistance(lower, w);
    if (dist <= limit && (!best || dist < best.distance)) best = { word: w, distance: dist };
  }
  return best ? { ...best, source: 'local-fallback', confirmed: false } : null;
}
