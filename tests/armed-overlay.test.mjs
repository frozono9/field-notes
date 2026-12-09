// Overlay mode (deferRewrite), which the app uses: the real textarea value is
// never rewritten while the keyboard is up; display() is what the note shows.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FakeEditor, MemoryStorage } from './helpers.mjs';
import { STATUS, decoyWord } from '../src/armed-engine.js';
import { createNotesStore } from '../src/notes-store.js';
import { createCaptureStore } from '../src/capture-store.js';

const overlay = (opts = {}) => new FakeEditor({ deferRewrite: true, ...opts });
const shown = ed => ed.engine.display();
const letters = s => [...s].filter(c => /\p{L}/u.test(c)).length;
const differsEverywhere = (a, b) => [...a].every((c, i) => !/\p{L}/u.test(b[i]) || c !== b[i]);

test('armed: disguised from the first keystroke, before any Space or Done', () => {
  const ed = overlay();
  ed.key('h');
  assert.equal(ed.value, 'h', 'real value is the keyboard\'s, untouched');
  assert.equal(shown(ed).length, 1);
  assert.notEqual(shown(ed), 'h');
  ed.type('ello');
  assert.equal(ed.value, 'hello');
  assert.equal(shown(ed).length, 5);
  assert.ok(differsEverywhere(shown(ed), 'hello'), shown(ed));
  assert.equal(ed.snap().words.length, 0, 'nothing captured mid-word');
});

test('armed: the decoy is stable while typing (each keystroke only appends)', () => {
  const ed = overlay();
  let prev = '';
  for (const ch of 'Wonderful') {
    ed.key(ch);
    assert.ok(shown(ed).startsWith(prev), `${shown(ed)} should extend ${prev}`);
    prev = shown(ed);
  }
  assert.match(prev[0], /[A-Z]/, 'capitalisation follows the typed text');
  ed.backspace(); ed.key('l');
  assert.equal(shown(ed), prev, 'retyping the same letter restores the same decoy');
});

test('armed: Space commit keeps the same decoy and never rewrites the real value', () => {
  const ed = overlay();
  ed.type('hello');
  const before = shown(ed);
  ed.key(' ');
  assert.equal(ed.value, 'hello ');
  assert.equal(shown(ed), `${before} `, 'no visible jump when the word is committed');
  const [w] = ed.snap().words;
  assert.equal(w.status, STATUS.UNCHANGED);
  assert.equal(w.shown, before);
});

test('armed: autocorrect before/with/after the Space is captured on the untouched real value', () => {
  for (const order of ['replace-then-space', 'with-space', 'space-then-replace']) {
    const ed = overlay();
    ed.type('terrscr');
    if (order === 'replace-then-space') { ed.replace(0, 7, 'terrace'); ed.key(' '); }
    if (order === 'with-space') ed.autocorrectWithDelimiter('terrace', ' ');
    if (order === 'space-then-replace') { ed.key(' '); ed.replace(0, 7, 'terrace'); }
    assert.equal(ed.value, 'terrace ', order);
    const ws = ed.snap().words;
    assert.equal(ws.length, 1, order);
    assert.deepEqual([ws[0].observed, ws[0].typed, ws[0].status], ['terrace', 'terrscr', STATUS.CHANGED], order);
    assert.ok(!shown(ed).includes('terrace') && !shown(ed).includes('terrscr'), order);
    assert.equal(shown(ed).length, 8);
  }
});

test('armed: Done without a space disguises the visible note it already showed and ends the session', () => {
  const ed = overlay();
  ed.type('hello wrld');
  const visible = shown(ed);
  assert.equal(ed.value, 'hello wrld');
  const out = ed.done();
  assert.equal(ed.value, visible, 'Done writes exactly the decoy that was on screen');
  assert.equal(out.replacements.length, 1);
  const s = ed.snap();
  assert.equal(s.state, 'final');
  assert.equal(s.shownText, ed.value);
  assert.equal(s.text, 'hello wrld', 'capture keeps the editor values, never guesses');
  assert.equal(s.resolvedText, 'hello [?]');
  const [a, b] = s.words;
  assert.equal(a.status, STATUS.UNCHANGED);
  assert.equal(b.status, STATUS.UNRESOLVED);
  assert.equal(b.reason, 'finished-without-delimiter');
  assert.equal(b.guess?.confirmed, false);
  assert.equal(s.peekText, `hello ${b.shown}`, 'peek reveals only the keyboard-committed word');
  assert.ok(!s.peekText.includes('wrld') && !s.peekText.includes('world'));
});

test('armed: Done on an empty note is a no-op', () => {
  const ed = overlay();
  const out = ed.done();
  assert.equal(ed.value, '');
  assert.equal(out.replacements.length, 0);
  assert.equal(ed.snap().state, 'final');
});

test('armed: peek while active shows committed words only; in-progress word stays disguised', () => {
  const ed = overlay();
  ed.type('terrscr'); ed.autocorrectWithDelimiter('terrace', ' ');
  ed.type('wrl');
  const s = ed.snap();
  assert.equal(s.shownText, shown(ed));
  assert.equal(s.peekText.slice(0, 8), 'terrace ');
  assert.equal(s.peekText.slice(8), shown(ed).slice(8), 'pending word is not eligible');
  assert.ok(!s.peekText.includes('wrl'));
});

test('armed: blur only pauses; resuming the same word keeps capture intact', () => {
  const ed = overlay();
  ed.type('abc');
  const visible = shown(ed);
  ed.done('blur');
  assert.equal(ed.value, 'abc', 'keyboard dismissal does not rewrite the value');
  assert.equal(shown(ed), visible);
  assert.equal(ed.snap().state, 'paused');
  ed.type('d ');
  assert.equal(ed.snap().state, 'armed');
  const [w] = ed.snap().words;
  assert.deepEqual([w.observed, w.status], ['abcd', STATUS.UNCHANGED]);
});

test('armed: editing a committed word never exposes the real text', () => {
  const ed = overlay();
  ed.type('house ');
  ed.backspace(); ed.backspace();
  assert.ok(!shown(ed).includes('hous'));
  ed.type('x ');
  assert.equal(ed.value, 'housx ');
  assert.ok(!shown(ed).includes('housx'));
  const [w] = ed.snap().words;
  assert.equal(w.status, STATUS.UNRESOLVED);
  assert.ok(!ed.snap().peekText.includes('hous'), 'edited word is not revealed');
});

test('armed: text present before arming is shown and kept as is', () => {
  const ed = overlay({ initialValue: 'List: ' });
  ed.type('milk');
  assert.ok(shown(ed).startsWith('List: '));
  assert.ok(!shown(ed).includes('milk'));
});

test('armed: leak check across a whole performance (live display, saved note, search)', () => {
  const s = new MemoryStorage();
  const notes = createNotesStore(s);
  const caps = createCaptureStore(s);
  const note = notes.create('');
  const ed = overlay({ noteId: note.id });
  const plan = [['thsi', 'this'], ['wotd', 'word'], ['terrscr', 'terrace'], ['mafic', 'magic']];
  for (const [typed, fixed] of plan) {
    for (const ch of typed) {
      ed.key(ch);
      notes.update(note.id, { body: shown(ed) }); // app autosaves only the visible decoy
    }
    ed.autocorrectWithDelimiter(fixed, ' ');
    assert.ok(!shown(ed).toLowerCase().includes(fixed) && !shown(ed).toLowerCase().includes(typed));
  }
  ed.type('fin');
  ed.done();
  notes.update(note.id, { body: ed.value });
  caps.save(ed.snap());
  const body = notes.get(note.id).body;
  for (const [typed, fixed] of plan) {
    assert.ok(!body.includes(fixed) && !body.includes(typed), fixed);
    assert.equal(notes.search(fixed).length, 0, fixed);
  }
  assert.ok(!body.includes('fin'));
  assert.equal(letters(body), letters('this word terrace magic fin'));
  assert.equal(caps.latest().text, 'this word terrace magic fin');
  assert.equal(caps.latest().peekText, 'this word terrace magic ' + body.slice(-3));
});

test('decoyWord is deterministic, same length, letters always replaced', () => {
  const a = decoyWord("Don't 42", 0, 's');
  assert.equal(a, decoyWord("Don't 42", 0, 's'));
  assert.equal(a.length, 8);
  assert.equal(a[3], "'");
  assert.equal(a.slice(5), ' 42');
  assert.ok(differsEverywhere(a, "Don't 42"));
});

test('app wiring: armed engine uses overlay mode; saves, Share and peek use the visible decoy', () => {
  const app = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
  assert.match(app, /new ArmedEngine\(\{[^}]*deferRewrite: true/);
  assert.match(app, /notes\.update\(state\.noteId, \{ body: visibleText\(\) \}\)/);
  assert.match(app, /share: async \(\) => \{[\s\S]*?else if \(armed\) \{ dismissKeyboard\(\); completeArmed\(\); \}[\s\S]*?const text = ta\.value;/);
  assert.match(app, /snapshot\.shownText !== shown/);
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /<div id="editor-decoy" aria-hidden="true" hidden><\/div>/);
  assert.match(readFileSync(new URL('../sw.js', import.meta.url), 'utf8'), /CACHE_VERSION = 'field-notes-v12'/);
});
