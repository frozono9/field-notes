// Optional browser smoke test (desktop Chrome in iPhone-sized emulation).
// It exercises the real DOM wiring; it does NOT reproduce iOS autocorrect.
//   PUPPETEER_CORE=/path/to/node_modules/puppeteer-core \
//   CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
//   node scripts/smoke-browser.mjs
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const root = fileURLToPath(new URL('..', import.meta.url));
const mod = process.env.PUPPETEER_CORE;
if (!mod) { console.log('skip: set PUPPETEER_CORE to a puppeteer-core directory'); process.exit(0); }
const puppeteer = createRequire(pathToFileURL(join(mod, 'package.json')).href)(mod);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml' };

const server = http.createServer(async (req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^\/+/, '') || 'index.html';
  try { const body = await readFile(join(root, path)); res.writeHead(200, { 'content-type': types[extname(path)] || 'application/octet-stream' }); res.end(body); }
  catch { res.writeHead(404); res.end(); }
}).listen(0);
const base = `http://127.0.0.1:${server.address().port}/`;
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--no-first-run'] });
const errors = [];
try {
  const page = await browser.newPage();
  page.on('pageerror', e => errors.push(e.message));
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });
  await page.goto(base, { waitUntil: 'networkidle0' });
  await page.waitForFunction(() => navigator.serviceWorker && navigator.serviceWorker.controller !== undefined);

  // Normal note
  await page.click('#compose');
  await page.waitForSelector('#v-editor.active');
  await page.evaluate(() => document.execCommand('insertText', false, 'Groceries\nmilk and eggs'));
  await page.click('[data-act="done"]');
  await page.click('[data-act="editor-back"]');
  await page.waitForSelector('#v-list.active');
  const titles = await page.$$eval('.note-title', els => els.map(e => e.textContent));
  assert.deepEqual(titles, ['Groceries']);

  // Performer arms via Folders → Settings → Start Armed Note
  await page.click('[data-act="to-folders"]');
  await page.click('[data-act="open-settings"]');
  await page.click('[data-act="arm"]');
  await page.waitForSelector('#v-editor.active');
  assert.doesNotMatch(await page.$eval('#stamp', e => e.textContent), / at /, 'armed cue');
  await page.focus('#editor');
  // Spectator types; simulate an autocorrect-like replacement before the space.
  for (const ch of 'terrscr') await page.evaluate(c => document.execCommand('insertText', false, c), ch);
  await page.evaluate(() => { const t = document.querySelector('#editor'); t.setSelectionRange(0, 7); document.execCommand('insertText', false, 'terrace'); });
  await page.evaluate(() => document.execCommand('insertText', false, ' '));
  for (const ch of 'wrld') await page.evaluate(c => document.execCommand('insertText', false, c), ch);
  const mid = await page.$eval('#editor', e => e.value);
  assert.equal(mid.length, 12);
  assert.ok(!mid.includes('terrace'), mid);
  assert.ok(mid.endsWith('wrld'), 'in-progress word untouched');
  await page.click('[data-act="done"]');
  await new Promise(r => setTimeout(r, 400));
  const final = await page.$eval('#editor', e => e.value);
  assert.ok(!final.includes('terrace') && !final.endsWith('wrld'), final);
  const cap = await page.evaluate(() => window.fieldNotesCapture.latest());
  assert.equal(cap.state, 'final');
  assert.equal(cap.text, 'terrace wrld');
  assert.equal(cap.words[0].status, 'changed-at-commit');
  assert.equal(cap.words[1].status, 'unresolved');
  await page.click('[data-act="editor-back"]');
  await page.waitForSelector('#v-list.active');
  const listText = await page.$eval('#list', e => e.textContent);
  assert.ok(!listText.includes('terrace') && !listText.includes('wrld'));
  await page.type('#search', 'terrace');
  assert.equal(await page.$$eval('.note-row', e => e.length), 0, 'search does not leak');
  const stored = await page.evaluate(() => localStorage.getItem('fieldnotes.notes.v1'));
  assert.ok(!stored.includes('terrace'));

  // Offline reload through the service worker
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload({ waitUntil: 'networkidle0' });
  await page.setOfflineMode(true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#v-list.active');
  assert.equal(await page.$$eval('.note-row', e => e.length), 2);
  assert.deepEqual(errors, []);
  console.log('browser smoke: ok');
} finally {
  await browser.close();
  server.close();
}
