// Idle mode (what the app uses): typed text is visible until 1 s without
// typing, then scrambled; Space/Enter do not scramble. Peek shows the
// keyboard's correction or the offline guess.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FakeEditor } from './helpers.mjs';
import { STATUS } from '../src/armed-engine.js';

const idle = (opts = {}) => new FakeEditor({ deferRewrite: true, scrambleAfterIdle: true, ...opts });
const shown = ed => ed.engine.display();
const pause = ed => ed.engine.scramble();
const differsEverywhere = (a, b) => [...a].every((c, i) => !/\p{L}/u.test(b[i]) || c !== b[i]);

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
  assert.equal(s.length, 7);
  assert.ok(differsEverywhere(s, 'terrscr'), s);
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
  assert.equal(ed.value.length, 7);
  assert.ok(differsEverywhere(ed.value, 'terrscr'), ed.value);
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
