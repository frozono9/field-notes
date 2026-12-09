import test from 'node:test';
import assert from 'node:assert/strict';
import { FakeEditor } from './helpers.mjs';
import { STATUS, isKeystroke } from '../src/armed-engine.js';

const words = ed => ed.snap().words;

test('autocorrect delivered as a separate replacement event, then space', () => {
  const ed = new FakeEditor();
  ed.type('terrscr');
  assert.equal(ed.value, 'terrscr', 'in-progress word is untouched');
  ed.replace(0, 7, 'terrace');
  assert.equal(ed.value, 'terrace', 'no capture before a delimiter');
  assert.equal(words(ed).length, 0);
  ed.key(' ');
  const [w] = words(ed);
  assert.equal(w.observed, 'terrace');
  assert.equal(w.typed, 'terrscr');
  assert.equal(w.status, STATUS.CHANGED);
  assert.equal(ed.value.length, 'terrace '.length);
  assert.ok(!ed.value.includes('terrace'));
  assert.notEqual(ed.value.trim(), 'terrscr');
  assert.equal(ed.value.trim(), w.shown);
  assert.equal(ed.snap().text, 'terrace ');
  assert.equal(ed.snap().resolvedText, 'terrace ');
});

test('autocorrect merged into the delimiter event', () => {
  const ed = new FakeEditor();
  ed.type('terrscr');
  ed.autocorrectWithDelimiter('terrace', ' ');
  const [w] = words(ed);
  assert.deepEqual([w.observed, w.typed, w.status], ['terrace', 'terrscr', STATUS.CHANGED]);
  assert.ok(!ed.value.includes('terrace'));
  assert.equal(ed.caret, 8);
});

test('keyboard that inserts the space first and swaps the word right after', () => {
  const ed = new FakeEditor();
  ed.type('terrscr');
  ed.key(' ');
  assert.equal(words(ed)[0].status, STATUS.UNCHANGED);
  ed.replace(0, 7, 'terrace');
  const ws = words(ed);
  assert.equal(ws.length, 1);
  assert.equal(ws[0].observed, 'terrace');
  assert.equal(ws[0].typed, 'terrscr');
  assert.equal(ws[0].status, STATUS.CHANGED);
  assert.equal(ws[0].reason, 'replaced-right-after-delimiter');
  assert.ok(!ed.value.includes('terrace'));
});

test('word typed correctly is captured as unchanged and still disguised', () => {
  const ed = new FakeEditor();
  ed.type('hello ');
  const [w] = words(ed);
  assert.equal(w.status, STATUS.UNCHANGED);
  assert.equal(w.observed, 'hello');
  assert.notEqual(ed.value, 'hello ');
});

test('punctuation and newline are delimiters; capitalisation preserved', () => {
  const ed = new FakeEditor();
  ed.type('Terrscr');
  ed.autocorrectWithDelimiter('Terrace', '.');
  ed.type('\nok,');
  const ws = words(ed);
  assert.deepEqual(ws.map(w => w.observed), ['Terrace', 'ok']);
  assert.match(ed.value[0], /[A-Z]/);
  assert.equal(ed.value[7], '.');
  assert.equal(ed.snap().text, 'Terrace.\nok,');
});

test('Done finalises a last word without a space, conservatively', () => {
  const ed = new FakeEditor();
  ed.type('hello wrld');
  const before = ed.value;
  assert.ok(before.endsWith('wrld'));
  ed.done();
  const ws = words(ed);
  assert.equal(ws.length, 2);
  assert.equal(ws[1].observed, 'wrld');
  assert.equal(ws[1].status, STATUS.UNRESOLVED);
  assert.equal(ws[1].reason, 'finished-without-delimiter');
  assert.ok(!ed.value.endsWith('wrld'), 'final word is disguised too');
  const s = ed.snap();
  assert.equal(s.state, 'final');
  assert.equal(s.text, 'hello wrld', 'text holds editor values, never guesses');
  assert.equal(s.resolvedText, 'hello [?]');
  assert.equal(s.shownText, ed.value);
  assert.equal(s.peekText, `hello ${ws[1].shown}`);
  assert.equal(ws[1].guess?.word, 'world');
  assert.equal(ws[1].guess?.confirmed, false);
  assert.equal(ws[1].guess?.source, 'local-fallback');
  assert.equal(s.lastWord.status, STATUS.UNRESOLVED);
});

test('Done after a suggestion replaced the last word reports an observed change', () => {
  const ed = new FakeEditor();
  ed.type('terrscr');
  ed.replace(0, 7, 'terrace');
  ed.done();
  const [w] = words(ed);
  assert.equal(w.status, STATUS.CHANGED);
  assert.equal(w.reason, 'changed-before-done');
  assert.ok(!ed.value.includes('terrace'));
});

test('blur captures the trailing word but keeps the session armed', () => {
  const ed = new FakeEditor();
  ed.type('abc');
  ed.done('blur');
  assert.equal(ed.snap().state, 'paused');
  assert.equal(words(ed)[0].reason, 'keyboard-dismissed-without-delimiter');
  ed.type(' more ');
  assert.equal(ed.snap().state, 'armed');
  assert.deepEqual(words(ed).map(w => w.observed), ['abc', 'more']);
});

test('in-progress word is never captured while the caret is on it', () => {
  const ed = new FakeEditor();
  ed.type('a b');
  assert.equal(words(ed).length, 1);
  assert.ok(ed.value.endsWith(' b'));
});

test('IME composition is left alone until it ends', () => {
  const ed = new FakeEditor();
  ed.compose(['t', 'te', 'ter']);
  assert.equal(ed.value, 'ter');
  ed.engine.compositionStart();
  ed.key(' ');
  assert.equal(words(ed).length, 0, 'no capture while composing');
  ed.engine.compositionEnd();
  ed.sync();
  assert.equal(words(ed).length, 1);
});

test('paste and dictation are captured as untraced', () => {
  const ed = new FakeEditor();
  ed.paste('foo bar ');
  const ws = words(ed);
  assert.deepEqual(ws.map(w => w.status), [STATUS.UNTRACED, STATUS.UNTRACED]);
  assert.deepEqual(ws.map(w => w.typed), [null, null]);
});

test('deleting a disguised word removes it from the capture', () => {
  const ed = new FakeEditor();
  ed.type('one two ');
  for (let i = 0; i < 4; i++) ed.backspace();
  const s = ed.snap();
  assert.deepEqual(s.words.map(w => w.observed), ['one']);
  assert.equal(s.discardedWords, 1);
});

test('editing a disguised word marks it unresolved instead of re-capturing', () => {
  const ed = new FakeEditor();
  ed.type('house ');
  ed.backspace(); ed.backspace();
  ed.type('x ');
  const ws = words(ed);
  assert.equal(ws.length, 1);
  assert.equal(ws[0].observed, 'house');
  assert.equal(ws[0].status, STATUS.UNRESOLVED);
  assert.equal(ws[0].reason, 'edited-after-capture');
});

test('double-space period does not re-process the previous word', () => {
  const ed = new FakeEditor();
  ed.type('cat ');
  const shown = words(ed)[0].shown;
  ed.replace(3, 4, '. ', 'insertText');
  assert.equal(words(ed).length, 1);
  assert.equal(ed.value, `${shown}. `);
});

test('text present before arming is never modified', () => {
  const ed = new FakeEditor({ initialValue: 'Shopping list ' });
  ed.type('milk ');
  assert.ok(ed.value.startsWith('Shopping list '));
  assert.deepEqual(words(ed).map(w => w.observed), ['milk']);
});

test('the visible value never contains a captured word (leak check)', () => {
  const ed = new FakeEditor();
  const plan = [['thsi', 'this'], ['wotd', 'word'], ['terrscr', 'terrace'], ['mafic', 'magic']];
  for (const [typed, fixed] of plan) { ed.type(typed); ed.autocorrectWithDelimiter(fixed, ' '); }
  for (const [, fixed] of plan) assert.ok(!ed.value.toLowerCase().includes(fixed), fixed);
  assert.equal(ed.snap().text, 'this word terrace magic ');
  assert.equal(ed.value.length, ed.snap().text.length);
});

test('keystroke classification', () => {
  assert.equal(isKeystroke('insertText', 'a'), true);
  assert.equal(isKeystroke('insertText', 'terrace'), false);
  assert.equal(isKeystroke('insertReplacementText', null), false);
  assert.equal(isKeystroke('insertFromPaste', null), false);
  assert.equal(isKeystroke('deleteContentBackward', null), true);
});
