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

test('editor is a native textarea with autocorrect and spellcheck enabled', () => {
  const tag = html.match(/<textarea[^>]*id="editor"[^>]*>/)[0];
  assert.match(tag, /autocorrect="on"/);
  assert.match(tag, /spellcheck="true"/);
  assert.match(tag, /autocapitalize="sentences"/);
  assert.doesNotMatch(tag, /readonly|contenteditable/);
  assert.match(read('src/styles.css'), /#editor\s*\{[^}]*font-size: var\(--text-size\)/);
  assert.match(read('src/styles.css'), /--text-size: 17px/, 'base size ≥16px avoids iOS focus zoom');
});

test('no network calls or remote URLs in app code', () => {
  for (const f of readdirSync(new URL('src/', root))) {
    const code = read(`src/${f}`);
    assert.doesNotMatch(code, /\bfetch\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource|https?:\/\//, f);
  }
  assert.doesNotMatch(html, /https?:\/\/(?!www\.w3\.org)/);
});

test('peek overlay is hidden by default and outside the note editor', () => {
  assert.match(html, /<\/textarea>\s*<div id="editor-peek" aria-hidden="true" hidden>/);
});
