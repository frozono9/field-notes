import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import vm from 'node:vm';

const root = new URL('../', import.meta.url);
const ORIGIN = 'https://example.github.io';
const SCOPE = `${ORIGIN}/field-notes/`;

class FakeResponse {
  constructor(body, { status = 200, type = 'basic' } = {}) { this.body = body; this.status = status; this.ok = status < 400; this.type = type; }
  clone() { return new FakeResponse(this.body, this); }
}
function loadSW({ online = true } = {}) {
  const listeners = {};
  const stores = new Map();
  const fetched = [];
  const keyOf = r => (typeof r === 'string' ? new URL(r, SCOPE).href : r.url).split('?')[0];
  const caches = {
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map());
      const m = stores.get(name);
      return {
        async addAll(reqs) { for (const r of reqs) { const res = await sandbox.fetch(r); if (!res.ok) throw new Error('bad'); m.set(keyOf(r), res); } },
        async put(r, res) { m.set(keyOf(r), res); },
        async match(r) { return m.get(keyOf(r)); },
      };
    },
    async keys() { return [...stores.keys()]; },
    async delete(n) { return stores.delete(n); },
  };
  const sandbox = {
    self: null, caches, URL, Promise, console,
    location: new URL(`${SCOPE}sw.js`),
    clients: { claim: async () => { sandbox.claimed = true; } },
    skipWaiting: () => { sandbox.skipped = true; },
    Request: class { constructor(url, init) { this.url = new URL(url, SCOPE).href; this.cache = init?.cache; this.method = 'GET'; } },
    fetch: async r => {
      const url = typeof r === 'string' ? new URL(r, SCOPE).href : r.url;
      fetched.push(url);
      if (!online) throw new TypeError('offline');
      const path = new URL(url).pathname.replace('/field-notes/', '') || 'index.html';
      return existsSync(new URL(path, root)) ? new FakeResponse(path) : new FakeResponse('', { status: 404 });
    },
    addEventListener: (t, fn) => { listeners[t] = fn; },
  };
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(readFileSync(new URL('sw.js', root), 'utf8'), sandbox);
  const fire = async (type, extra = {}) => {
    let p = null, responded = null;
    const ev = { ...extra, waitUntil: x => { p = x; }, respondWith: x => { responded = x; } };
    listeners[type](ev);
    if (p) await p;
    return responded ? await responded : undefined;
  };
  return { sandbox, stores, fire, fetched, setOnline: v => { online = v; } };
}
const req = (path, mode = 'cors', method = 'GET') => ({ url: new URL(path, SCOPE).href, mode, method });

test('install precaches every asset (all exist on disk) and activates immediately', async () => {
  const sw = loadSW();
  await sw.fire('install');
  const cache = [...sw.stores.values()][0];
  const src = readFileSync(new URL('sw.js', root), 'utf8');
  const assets = JSON.parse(src.match(/const ASSETS = (\[[\s\S]*?\]);/)[1].replace(/'/g, '"').replace(/,\s*\]/, ']'));
  assert.equal(cache.size, assets.length);
  for (const a of assets) assert.ok(a.startsWith('./'), `${a} must be relative for GitHub Pages`);
  assert.ok(sw.sandbox.skipped);
});

test('works offline after install: navigation and assets served from cache', async () => {
  const sw = loadSW();
  await sw.fire('install');
  sw.setOnline(false);
  const nav = await sw.fire('fetch', { request: req('./some/deep/link', 'navigate') });
  assert.equal(nav.body, 'index.html');
  const js = await sw.fire('fetch', { request: req('./src/armed-engine.js?v=2') });
  assert.equal(js.body, 'src/armed-engine.js');
});

test('ignores cross-origin and non-GET requests', async () => {
  const sw = loadSW();
  await sw.fire('install');
  const before = sw.fetched.length;
  assert.equal(await sw.fire('fetch', { request: { url: 'https://other.example/x.js', mode: 'cors', method: 'GET' } }), undefined);
  assert.equal(await sw.fire('fetch', { request: req('./x', 'cors', 'POST') }), undefined);
  assert.equal(sw.fetched.length, before);
});

test('activate removes old versions only and claims clients', async () => {
  const sw = loadSW();
  await sw.sandbox.caches.open('field-notes-v0');
  await sw.sandbox.caches.open('unrelated-cache');
  await sw.fire('install');
  await sw.fire('activate');
  const names = await sw.sandbox.caches.keys();
  assert.ok(!names.includes('field-notes-v0'));
  assert.ok(names.includes('unrelated-cache'));
  assert.ok(sw.sandbox.claimed);
});
