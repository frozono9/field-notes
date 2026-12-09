import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = p => readFileSync(new URL(p, root), 'utf8');
const html = read('index.html');
const sw = read('sw.js');

test('index.html references only relative, precached assets', () => {
  const refs = [...html.matchAll(/(?:href|src)="([^"#][^"]*)"/g)].map(m => m[1]);
  assert.ok(refs.length >= 5);
  for (const r of refs) {
    assert.ok(r.startsWith('./'), `${r} must be relative`);
    assert.ok(sw.includes(`'${r}'`), `${r} must be precached`);
  }
  for (const f of readdirSync(new URL('src/', root))) assert.ok(sw.includes(`'./src/${f}'`), `src/${f} not precached`);
});

test('manifest is standalone with relative scope/start_url and existing icons', () => {
  const m = JSON.parse(read('manifest.webmanifest'));
  assert.equal(m.display, 'standalone');
  assert.equal(m.start_url, './');
  assert.equal(m.scope, './');
  for (const i of m.icons) { assert.ok(i.src.startsWith('./')); read(i.src); }
  assert.match(html, /apple-mobile-web-app-capable" content="yes"/);
  assert.match(html, /viewport-fit=cover/);
});

test('editor is a plain-text contenteditable with native keyboard features for ordinary notes', () => {
  const tag = html.match(/<div id="editor"[^>]*>/)[0];
  assert.match(tag, /contenteditable="plaintext-only"/);
  assert.match(tag, /autocorrect="on"/);
  assert.match(tag, /spellcheck="true"/);
  assert.match(tag, /autocapitalize="sentences"/);
  assert.match(read('src/styles.css'), /#editor\s*\{[^}]*font-size: var\(--text-size\)/);
  assert.match(read('src/styles.css'), /--text-size: 17px/, 'base size ≥16px avoids iOS focus zoom');
  assert.match(read('src/styles.css'), /#editor::first-line/, 'first line is the Title on the real editor');
});

test('no network calls or remote URLs in app code', () => {
  for (const f of readdirSync(new URL('src/', root))) {
    const code = read(`src/${f}`);
    assert.doesNotMatch(code, /\bfetch\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource|https?:\/\//, f);
  }
  assert.doesNotMatch(html, /https?:\/\/(?!www\.w3\.org)/);
});

test('peek overlay is hidden by default and outside the note editor', () => {
  assert.match(html, /<div id="editor"[^>]*><\/div>\s*<div id="editor-peek" aria-hidden="true" hidden>/);
});
