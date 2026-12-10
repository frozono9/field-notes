import test from 'node:test';
import assert from 'node:assert/strict';
import { stampText, dateWord } from '../src/stamp.js';

const ts = new Date(2026, 11, 10, 11, 10).getTime();

test('stamp: normal has "at", armed omits it, month can be replaced keeping locale order', () => {
  assert.equal(stampText(ts, false, null, 'en-GB'), '10 December 2026 at 11:10');
  assert.equal(stampText(ts, true, null, 'en-GB'), '10 December 2026 11:10');
  assert.equal(stampText(ts, true, 'Building', 'en-GB'), '10 Building 2026 11:10');
  assert.match(stampText(ts, true, 'Building', 'en-US'), /^Building 10, 2026 /);
});

test('date word: last revealed word, capitalised; null when nothing differs', () => {
  assert.equal(dateWord({ shownText: 'vuiksinf', peekText: 'building' }), 'Building');
  assert.equal(dateWord({ shownText: 'my hpuse ok', peekText: 'my house ok' }), 'House');
  assert.equal(dateWord({ shownText: 'same', peekText: 'same' }), null);
  assert.equal(dateWord(null), null);
});
