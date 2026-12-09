import test from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStorage, FakeEditor } from './helpers.mjs';
import { createNotesStore, NOTES_KEY, noteTitle, notePreview, sectionFor } from '../src/notes-store.js';
import { createCaptureStore, CAPTURE_KEYS, HISTORY_LIMIT } from '../src/capture-store.js';

test('notes: create, edit, search, pin, trash, restore, destroy, tidy', () => {
  let t = 1000;
  const s = new MemoryStorage();
  const notes = createNotesStore(s, { now: () => t });
  const a = notes.create('Groceries\nmilk eggs');
  t += 10;
  const b = notes.create('Ideas\nmagic trick');
  notes.create('   ');
  assert.equal(notes.list()[0].id, b.id);
  t += 10; notes.update(a.id, { body: 'Groceries\nmilk eggs bread' });
  assert.equal(notes.list()[0].id, a.id, 'edited note moves to top');
  assert.deepEqual(notes.search('MILK bread').map(n => n.id), [a.id]);
  notes.update(b.id, { pinned: true });
  assert.equal(notes.get(b.id).pinned, true);
  notes.tidy();
  assert.equal(notes.list().length, 2, 'blank note dropped');
  notes.remove(a.id);
  assert.equal(notes.list().length, 1);
  assert.equal(notes.trash()[0].id, a.id);
  assert.equal(notes.search('milk').length, 0, 'trash is not searched');
  notes.restore(a.id);
  assert.equal(notes.list().length, 2);
  notes.remove(a.id);
  t += 31 * 86400000; notes.tidy();
  assert.equal(notes.get(a.id), null, 'expired trash purged');
  assert.ok(notes.destroy(b.id));
  assert.deepEqual(JSON.parse(s.getItem(NOTES_KEY)), []);
});

test('notes: reload from storage and import/export round-trip', () => {
  const s = new MemoryStorage();
  const n1 = createNotesStore(s);
  n1.create('One\ntwo');
  const exported = n1.exportJSON();
  const n2 = createNotesStore(s);
  assert.equal(n2.list().length, 1);
  const n3 = createNotesStore(new MemoryStorage());
  assert.equal(n3.importJSON(exported), 1);
  assert.equal(n3.importJSON(exported), 0, 'no duplicates');
  assert.throws(() => n3.importJSON('{"x":1}'));
  assert.ok(!exported.includes('capture'));
});

test('notes: titles, previews and iOS-style sections', () => {
  assert.equal(noteTitle('\n  Hello  \nworld'), 'Hello');
  assert.equal(noteTitle(''), 'New Note');
  assert.equal(notePreview('Title\nline two\nline three'), 'line two line three');
  const now = new Date(2026, 11, 9, 12).getTime();
  assert.equal(sectionFor(now - 3600e3, now), 'Today');
  assert.equal(sectionFor(now - 86400e3, now), 'Yesterday');
  assert.equal(sectionFor(now - 4 * 86400e3, now), 'Previous 7 Days');
  assert.equal(sectionFor(now - 20 * 86400e3, now), 'Previous 30 Days');
  assert.equal(sectionFor(new Date(2025, 2, 1).getTime(), now), '2025');
});

test('captures live under their own keys, capped history, interrupted marking', () => {
  const s = new MemoryStorage();
  const caps = createCaptureStore(s);
  for (let i = 0; i < HISTORY_LIMIT + 5; i++) caps.save({ sessionId: `s${i}`, state: 'final' });
  assert.equal(caps.history().length, HISTORY_LIMIT);
  assert.equal(caps.history()[0].sessionId, `s${HISTORY_LIMIT + 4}`);
  caps.save({ sessionId: 'live', state: 'armed' });
  caps.markInterrupted();
  assert.equal(caps.latest().state, 'interrupted');
  assert.equal(caps.history().filter(h => h.sessionId === 'live').length, 1);
  assert.equal(s.getItem(NOTES_KEY), null);
  caps.clear();
  assert.equal(s.getItem(CAPTURE_KEYS.latest), null);
  assert.equal(s.getItem(CAPTURE_KEYS.history), null);
});

test('end to end: armed note saves only gibberish; capture holds the committed text', () => {
  const s = new MemoryStorage();
  const notes = createNotesStore(s);
  const caps = createCaptureStore(s);
  notes.create('Normal note about a terrace garden');
  const note = notes.create('');
  const ed = new FakeEditor({ noteId: note.id });
  ed.type('my ');
  ed.type('terrscr'); ed.autocorrectWithDelimiter('terrace', ' ');
  ed.type('wrld');
  ed.done();
  notes.update(note.id, { body: ed.value });
  caps.save(ed.snap());
  const saved = notes.get(note.id).body;
  assert.ok(!saved.includes('terrace') && !saved.includes('wrld') && !/\bmy\b/.test(saved));
  assert.deepEqual(notes.search('terrace').map(n => n.body), ['Normal note about a terrace garden']);
  assert.equal(notes.list().length, 2, 'normal note untouched');
  const latest = JSON.parse(s.getItem(CAPTURE_KEYS.latest));
  assert.equal(latest.text, 'my terrace wrld');
  assert.equal(latest.resolvedText, 'my terrace [?]');
  assert.equal(latest.noteId, note.id);
  assert.deepEqual(latest.words.map(w => w.status), ['unchanged-at-commit', 'changed-at-commit', 'unresolved']);
  assert.ok(!s.getItem(NOTES_KEY).includes('changed-at-commit'));
});

test('sample notes: added once, spread over sections, removed without touching real or edited notes', async () => {
  const { sampleNotes } = await import('../src/sample-notes.js');
  const { createNotesStore, sectionFor } = await import('../src/notes-store.js');
  const { MemoryStorage } = await import('./helpers.mjs');
  const now = new Date(2026, 11, 9, 21, 0).getTime();
  const store = createNotesStore(new MemoryStorage(), { now: () => now });
  const mine = store.create('My own note');
  const samples = sampleNotes(now);
  assert.equal(store.addSamples(samples), samples.length);
  assert.equal(store.addSamples(samples), 0, 'not added twice');
  assert.ok(samples.every(s => s.updatedAt <= now));
  const sections = new Set(store.list().map(n => sectionFor(n.updatedAt, now)));
  for (const s of ['Today', 'Yesterday', 'Previous 7 Days', 'Previous 30 Days']) assert.ok(sections.has(s), s);
  assert.ok(store.list().some(n => n.pinned));
  assert.ok(!JSON.parse(store.exportJSON()).notes.some(n => n.sample), 'samples are not exported');
  const edited = store.list().find(n => n.sample);
  store.update(edited.id, { body: edited.body + '\nmore' });
  store.remove(store.list().find(n => n.sample).id); // one sample in the trash
  store.removeSamples();
  assert.equal(store.hasSamples(), false);
  assert.ok(store.get(mine.id), 'own note kept');
  assert.ok(store.get(edited.id), 'edited sample kept');
  assert.equal(store.all().length, 2);
});
