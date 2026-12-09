// Idle mode (what the app uses): typed text is visible until 1 s without
// typing, then scrambled; Space/Enter do not scramble. Peek shows the
// keyboard's correction or the offline guess.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FakeEditor } from './helpers.mjs';
import { STATUS, typoWord } from '../src/armed-engine.js';
import { areNeighbours } from '../src/keyboard.js';
import { isKnownWord } from '../src/fallback.js';

/** Most letters changed, at least one kept (3+ letters), each change a neighbouring key. */
function looksMistyped(out, word) {
  assert.equal(out.length, word.length);
  assert.notEqual(out.toLowerCase(), word.toLowerCase());
  let changed = 0;
  for (let i = 0; i < word.length; i++) {
    if (out[i] === word[i]) continue;
    changed++;
    assert.ok(areNeighbours(word[i].toLowerCase(), out[i].toLowerCase()), `${word[i]}→${out[i]} in ${out}`);
    assert.equal(out[i] === out[i].toUpperCase(), word[i] === word[i].toUpperCase(), 'case kept');
  }
  if (word.length >= 3) {
    assert.ok(changed >= 1, `something changed: ${out}`);
    assert.ok(changed < word.length, `not every letter changed: ${out}`);
  }
}

const idle = (opts = {}) => new FakeEditor({ deferRewrite: true, scrambleAfterIdle: true, ...opts });
const shown = ed => ed.engine.display();
const pause = ed => ed.engine.scramble();

test('idle: typing shows the real letters; nothing scrambles on keystrokes', () => {
  const ed = idle();
  ed.type('terrscr');
  assert.equal(shown(ed), 'terrscr');
  assert.equal(ed.value, 'terrscr');
});

test('idle: Space and Enter do not scramble', () => {
  const ed = idle();
  ed.type('hello'); ed.key(' ');
  assert.equal(shown(ed), 'hello ');
  ed.type('there'); ed.key('\n');
  assert.equal(shown(ed), 'hello there\n');
});

test('idle: the pause scrambles everything typed so far, same length', () => {
  const ed = idle();
  ed.type('terrscr');
  assert.equal(pause(ed), true);
  const s = shown(ed);
  looksMistyped(s, 'terrscr');
  assert.equal(ed.value, 'terrscr', 'real value stays with the keyboard');
  assert.equal(pause(ed), false, 'second pause is a no-op');
});

test('idle: peek after a pause with no Space shows the offline correction', () => {
  const ed = idle();
  ed.type('terrscr');
  pause(ed);
  const snap = ed.snap();
  assert.equal(snap.peekText, 'terrace');
  assert.equal(snap.shownText, shown(ed));
  assert.notEqual(snap.shownText, 'terrace');
});

test('idle: peek prefers the keyboard\'s own autocorrect when it happened', () => {
  const ed = idle();
  ed.type('teh');
  ed.autocorrectWithDelimiter('tea', ' '); // keyboard chose differently from our guess
  pause(ed);
  assert.equal(ed.snap().words[0].status, STATUS.CHANGED);
  assert.equal(ed.snap().peekText, 'tea ');
});

test('idle: autocorrect landing after the pause stays scrambled (no flash)', () => {
  const ed = idle();
  ed.type('terrscr');
  pause(ed);
  ed.autocorrectWithDelimiter('terrace', ' ');
  const s = shown(ed);
  assert.ok(!s.includes('terrace') && !s.includes('terrscr'), s);
  assert.equal(ed.snap().peekText, 'terrace ');
});

test('idle: new words after a pause show until the next pause', () => {
  const ed = idle();
  ed.type('magic ');
  pause(ed);
  const first = shown(ed).slice(0, 6);
  ed.type('wrld');
  assert.equal(shown(ed), `${first}wrld`);
  pause(ed);
  assert.ok(!shown(ed).includes('wrld'));
  assert.equal(ed.snap().peekText, 'magic world');
});

test('idle: Done writes the scrambled text even without a pause', () => {
  const ed = idle();
  ed.type('terrscr');
  ed.done();
  looksMistyped(ed.value, 'terrscr');
  const snap = ed.snap();
  assert.equal(snap.state, 'final');
  assert.equal(snap.shownText, ed.value);
  assert.equal(snap.peekText, 'terrace');
});

test('idle: text present before arming is never scrambled or guessed', () => {
  const ed = idle({ initialValue: 'Lsit: ' });
  ed.type('mlik');
  pause(ed);
  assert.ok(shown(ed).startsWith('Lsit: '));
  assert.equal(ed.snap().peekText, 'Lsit: milk');
});

test('typoWord: realistic slips across many words, never a real word', () => {
  for (const w of ['building', 'terrace', 'hello', 'cat', 'magic', 'Elephant', 'world', 'chocolate', 'yesterday', 'Paris', 'banana']) {
    for (const seed of ['a', 'b', 'c', 'd']) {
      const out = typoWord(w, seed);
      looksMistyped(out, w);
      assert.ok(!isKnownWord(out), `${out} is a real word`);
      assert.equal(typoWord(w, seed), out, 'deterministic');
    }
  }
  assert.equal(typoWord("don't", 'x').length, 5);
  assert.equal(typoWord("don't", 'x')[3], "'", 'punctuation kept');
});

test('idle: scrambled word keeps its look when the keyboard later commits it', () => {
  const ed = idle();
  ed.type('building');
  pause(ed);
  const before = shown(ed);
  ed.key(' ');
  assert.equal(shown(ed), `${before} `);
});

test('idle: Delete on a scrambled word removes one letter and keeps the rest as shown', () => {
  const ed = idle();
  ed.type('my terrscr');
  pause(ed);
  const before = shown(ed);
  ed.backspace();
  assert.equal(shown(ed), before.slice(0, -1));
  ed.backspace(); ed.backspace();
  assert.equal(shown(ed), before.slice(0, -3));
});

test('typoWord: about 67% of letters change across many words', () => {
  let changed = 0, total = 0;
  const words = ['building', 'terrace', 'elephant', 'chocolate', 'yesterday', 'mountain', 'garden', 'pencil'];
  for (const w of words) for (let i = 0; i < 60; i++) {
    const out = typoWord(w, `rate${i}`);
    for (let k = 0; k < w.length; k++) { total++; if (out[k] !== w[k]) changed++; }
  }
  const rate = changed / total;
  assert.ok(rate > 0.58 && rate < 0.74, `rate ${rate.toFixed(3)}`);
});

test('idle: autocorrect first, then scramble; the correction is what gets saved', () => {
  const ed = idle();
  ed.type('Tesring');
  pause(ed);
  const s = shown(ed);
  // the gibberish is a mistype of the corrected word
  let changed = 0;
  for (let i = 0; i < 7; i++) if (s[i] !== 'Testing'[i]) { changed++; assert.ok(areNeighbours('Testing'[i].toLowerCase(), s[i].toLowerCase()), s); }
  assert.ok(changed >= 1 && changed < 7, s);
  ed.done();
  const snap = ed.snap();
  assert.equal(snap.correctedText, 'Testing');
  assert.equal(snap.peekText, 'Testing');
  assert.equal(snap.lastWord.corrected, 'Testing');
  assert.equal(snap.words[0].corrected, 'Testing');
  assert.equal(snap.words[0].observed, 'Tesring', 'raw keystrokes kept for reference');
});
