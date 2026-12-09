import test from 'node:test';
import assert from 'node:assert/strict';
import { makeGibberish } from '../src/gibberish.js';
import { isKnownWord, localGuess, keyboardDistance, WORDS } from '../src/fallback.js';
import { tokenize } from '../src/text.js';

const diffRatio = (a, b) => [...a].filter((c, i) => c.toLowerCase() !== b[i].toLowerCase()).length / a.length;

test('same UTF-16 length, much worse, never the word or the typed trace', () => {
  const cases = [['terrace', 'terrscr'], ['this', 'thsi'], ['magic', 'mafic'], ['wonderful', 'wondrful'], ['a', 'a'], ['of', null]];
  for (const [word, typed] of cases) {
    for (let s = 0; s < 40; s++) {
      const g = makeGibberish(word, { typed, seed: `s${s}`, isWord: isKnownWord });
      assert.equal(g.length, word.length, `${word} → ${g}`);
      assert.notEqual(g.toLowerCase(), word);
      if (typed) assert.notEqual(g.toLowerCase(), typed);
      if (word.length > 1) assert.ok(!isKnownWord(g), `${g} is a real word`);
      assert.ok(diffRatio(g, word) >= 0.5, `${word} → ${g} too similar`);
      assert.match(g, /^[a-z]+$/);
    }
  }
});

test('deterministic per seed, varies across seeds', () => {
  const a = makeGibberish('terrace', { typed: 'terrscr', seed: 'x' });
  assert.equal(a, makeGibberish('terrace', { typed: 'terrscr', seed: 'x' }));
  const set = new Set(Array.from({ length: 20 }, (_, i) => makeGibberish('terrace', { typed: 'terrscr', seed: i })));
  assert.ok(set.size > 5);
});

test('keeps case pattern, apostrophes, digits and astral characters in place', () => {
  const t = makeGibberish('Terrace', { seed: 1 });
  assert.match(t, /^[A-Z][a-z]{6}$/);
  assert.match(makeGibberish('NASA', { seed: 2 }), /^[A-Z]{4}$/);
  const d = makeGibberish("don't", { seed: 3 });
  assert.equal(d[3], "'");
  assert.equal(d.length, 5);
  const m = makeGibberish('abc123', { seed: 4 });
  assert.equal(m.slice(3), '123');
  assert.equal(makeGibberish('2026', { seed: 5 }), '2026');
});

test('tokenizer handles apostrophes, punctuation and newlines', () => {
  assert.deepEqual(tokenize("it's a test.\nNew—line 'quoted'").map(t => t.text), ["it's", 'a', 'test', 'New', 'line', 'quoted']);
});

test('local fallback guess is keyboard-aware, unconfirmed and has no hard-coded mappings', () => {
  const g = localGuess('wrld');
  assert.equal(g.word, 'world');
  assert.equal(g.confirmed, false);
  assert.equal(g.source, 'local-fallback');
  assert.equal(localGuess('hello'), null, 'real words need no guess');
  assert.equal(localGuess('zzqxv'), null, 'far strings get no guess');
  assert.ok(keyboardDistance('cst', 'cat') < keyboardDistance('cxt', 'cut'));
  assert.ok(WORDS.length > 20000, 'full frequency dictionary is bundled');
});

test('local guess corrects common touch-typing slips like a phone keyboard would', () => {
  const cases = { terrscr: 'terrace', teh: 'the', recieve: 'receive', helko: 'hello', elephsnt: 'elephant',
    bwach: 'beach', ocesn: 'ocean', guitsr: 'guitar', frirnd: 'friend', mountian: 'mountain', kitchwn: 'kitchen', Terrscr: 'Terrace' };
  for (const [typed, want] of Object.entries(cases)) assert.equal(localGuess(typed)?.word, want, typed);
});
