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
  // This run checks ordinary notes too, so new notes start unarmed here.
  await page.evaluateOnNewDocument(() => { if (!localStorage.getItem('fieldnotes.prefs.v1')) localStorage.setItem('fieldnotes.prefs.v1', JSON.stringify({ armNewNotes: false })); });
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

  // Performer arms via ⋯ → Settings → Start Armed Note
  const openSettings = async () => {
    await page.click('#v-list [data-act="list-menu"]');
    await page.evaluate(() => [...document.querySelectorAll('#menu button')].find(b => b.textContent.trim() === 'Settings').click());
    await page.waitForSelector('#v-settings.active');
    await new Promise(r => setTimeout(r, 550));
  };
  await openSettings();
  await page.click('[data-act="arm"]');
  await page.waitForSelector('#v-editor.active');
  await new Promise(r => setTimeout(r, 450)); // let the slide-in finish before tapping
  assert.doesNotMatch(await page.$eval('#stamp', e => e.textContent), / at /, 'armed cue');
  // Record what Share would send (no share sheet in headless Chrome).
  await page.evaluate(() => { window.__shared = []; navigator.share = async d => { window.__shared.push(d.text); }; });
  const decoyText = () => page.$eval('#editor-decoy', e => (e.hidden ? null : e.textContent.replace(/\n$/, '')));
  const insert = c => page.evaluate(ch => document.execCommand('insertText', false, ch), c);
  await page.tap('#editor');
  // Spectator types: letters show as typed; Space does not scramble.
  for (const ch of 'hello') await insert(ch);
  assert.equal(await page.$eval('#editor', e => e.value), 'hello', 'real value left to the keyboard');
  assert.equal(await decoyText(), 'hello', 'visible while typing');
  assert.equal(await page.$eval('#editor', e => getComputedStyle(e).webkitTextFillColor), 'rgba(0, 0, 0, 0)', 'native text hidden');
  assert.equal(await page.$$eval('#editor-decoy .decoy-caret', e => e.length), 1, 'overlay caret while focused');
  // Autocorrect-like replacement before the space, then a new word.
  await insert(' ');
  for (const ch of 'terrscr') await insert(ch);
  await page.evaluate(() => { const t = document.querySelector('#editor'); t.setSelectionRange(6, 13); document.execCommand('insertText', false, 'terrace'); });
  await insert(' ');
  assert.equal(await decoyText(), 'hello terrace ', 'Space does not scramble');
  for (const ch of 'wrld') await insert(ch);
  // Half a second without typing scrambles everything typed so far.
  await new Promise(r => setTimeout(r, 1300));
  const mid = await decoyText();
  assert.equal(mid.length, 18);
  assert.ok(!/hello|terrace|terrscr|wrld/.test(mid), mid);
  // Autosave writes only the decoy.
  await new Promise(r => setTimeout(r, 450));
  assert.ok(!/hello|terrace|wrld/.test(await page.evaluate(() => localStorage.getItem('fieldnotes.notes.v1'))));
  // Hold Share (touch) while still armed: keyboard correction or offline guess.
  // The Share icon moves when Done shows/hides, so locate it for every hold.
  const holdShare = async () => {
    const box = await (await page.$('[data-act="share"]')).boundingBox();
    await page.touchscreen.touchStart(box.x + box.width / 2, box.y + box.height / 2);
    await new Promise(r => setTimeout(r, 700));
  };
  await holdShare();
  const peekLive = await page.$eval('#editor-peek', e => (e.hidden ? null : e.textContent));
  await page.touchscreen.touchEnd();
  assert.equal(peekLive, 'hello terrace world');
  assert.equal(await page.$eval('#editor-peek', e => e.hidden), true, 'release returns to the decoy');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'editor', 'keyboard stays up through the hold');
  assert.deepEqual(await page.evaluate(() => window.__shared), [], 'a hold does not share');
  // Dismiss the keyboard some other way (blur): stays armed, value untouched.
  await page.evaluate(() => document.querySelector('#editor').blur());
  await new Promise(r => setTimeout(r, 300));
  assert.equal(await page.$eval('#editor', e => e.value), 'hello terrace wrld');
  assert.equal(await decoyText(), mid);
  assert.equal(await page.$$eval('#editor-decoy .decoy-caret', e => e.length), 0);
  assert.equal((await page.evaluate(() => window.fieldNotesCapture.latest())).state, 'paused');
  // Tap back in and finish with Done (no trailing space).
  await page.tap('#editor');
  await page.evaluate(() => { const t = document.querySelector('#editor'); t.setSelectionRange(t.value.length, t.value.length); });
  await page.waitForSelector('[data-act="done"]', { visible: true });
  await page.tap('[data-act="done"]');
  await new Promise(r => setTimeout(r, 400));
  const final = await page.$eval('#editor', e => e.value);
  assert.equal(final, mid, 'Done writes exactly the decoy that was on screen');
  assert.equal(await decoyText(), null, 'decoy overlay removed after Done');
  assert.equal(await page.evaluate(() => document.activeElement.id === 'editor'), false);
  const cap = await page.evaluate(() => window.fieldNotesCapture.latest());
  assert.equal(cap.state, 'final');
  assert.equal(cap.text, 'hello terrace wrld');
  assert.deepEqual(cap.words.map(w => w.status), ['unchanged-at-commit', 'changed-at-commit', 'unresolved']);
  assert.equal(cap.shownText, final);
  await holdShare();
  const peekFinal = await page.$eval('#editor-peek', e => (e.hidden ? null : e.textContent));
  await page.touchscreen.touchEnd();
  assert.equal(peekFinal, 'hello terrace world');
  assert.equal(await page.$eval('#editor-peek', e => e.hidden), true);
  // Short tap Share: shares only the visible decoy.
  await page.tap('[data-act="share"]');
  await new Promise(r => setTimeout(r, 100));
  assert.deepEqual(await page.evaluate(() => window.__shared), [final]);
  await page.click('[data-act="editor-back"]');
  await page.waitForSelector('#v-list.active');

  // Second armed note finished by a short Share tap straight from typing.
  const settle = () => new Promise(r => setTimeout(r, 450));
  await settle();
  await openSettings();
  await page.click('[data-act="arm"]');
  await page.waitForSelector('#v-editor.active');
  await new Promise(r => setTimeout(r, 450)); // let the slide-in finish before tapping
  await page.tap('#editor');
  for (const ch of 'secret') await insert(ch);
  await page.tap('[data-act="share"]'); // before the 1 s pause: Share still scrambles first
  await new Promise(r => setTimeout(r, 150));
  const shared = await page.evaluate(() => window.__shared);
  const visible2 = await page.$eval('#editor', e => e.value);
  assert.equal(shared.at(-1), visible2, 'Share sends the scrambled note');
  assert.equal(visible2.length, 6);
  assert.ok(!visible2.includes('secret'), visible2);
  assert.equal((await page.evaluate(() => window.fieldNotesCapture.latest())).text, 'secret');
  await page.click('[data-act="editor-back"]');
  await page.waitForSelector('#v-list.active');
  const listText = await page.$eval('#list', e => e.textContent);
  assert.ok(!/hello|terrace|wrld|secret/.test(listText), listText);
  await page.type('#search', 'terrace');
  assert.equal(await page.$$eval('.note-row', e => e.length), 0, 'search does not leak');
  const stored = await page.evaluate(() => localStorage.getItem('fieldnotes.notes.v1'));
  assert.ok(!/hello|terrace|wrld|secret/.test(stored));

  // Offline reload through the service worker
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload({ waitUntil: 'networkidle0' });
  await page.setOfflineMode(true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#v-list.active');
  assert.equal(await page.$$eval('.note-row', e => e.length), 3);
  assert.deepEqual(errors, []);
  console.log('browser smoke: ok');
} finally {
  await browser.close();
  server.close();
}
