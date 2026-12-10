import { createNotesStore, noteTitle, notePreview, sectionFor } from './notes-store.js';
import { createCaptureStore } from './capture-store.js';
import { ArmedEngine } from './armed-engine.js';
import { tokenize } from './text.js';
import { plainEditor } from './plain-editor.js';
import { sampleNotes } from './sample-notes.js';
import { stampText, dateWord } from './stamp.js';

const PREFS_KEY = 'fieldnotes.prefs.v1';
const $ = sel => document.querySelector(sel);
const storage = (() => { try { localStorage.setItem('fieldnotes.probe', '1'); localStorage.removeItem('fieldnotes.probe'); return localStorage; } catch { return memoryStorage(); } })();
const notes = createNotesStore(storage);
const captures = createCaptureStore(storage);
captures.markInterrupted();

// Same-origin integration hook (no UI, no network). See README.
window.fieldNotesCapture = Object.freeze({
  latest: () => captures.latest(),
  history: () => captures.history(),
  clear: () => captures.clear(),
});

const PREF_DEFAULTS = {
  textSize: 'default', longPressArm: false, armNewNotes: true,
  scrambleDelay: 500,               // ms without typing before the scramble
  sharePeek: true, deletePeek: true, // peek switches
  datePeek: true, dateDelay: 2000, dateHold: 3000, // word in the date: after / back after (ms)
};
const prefs = Object.assign({}, PREF_DEFAULTS, readJSON(PREFS_KEY));
const state = { view: 'v-list', noteId: null, search: '', lockStamp: false, stampTs: 0 };
const PICKERS = [['scramble-delay', 'scrambleDelay'], ['date-delay', 'dateDelay'], ['date-hold', 'dateHold']];
let armed = null;       // { engine, noteId }
let finalizing = null;
let finishing = false;  // set before the Done/Share blur so it is not treated as a plain keyboard dismissal
let saveTimer = 0, captureTimer = 0, scrambleTimer = 0;

const ta = plainEditor($('#editor'));
const editorView = $('#v-editor');
const decoy = $('#editor-decoy');
const pageBody = ta.parentElement;

/* ---------- helpers ---------- */
function memoryStorage() {
  const m = new Map();
  return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) };
}
function readJSON(key) { try { return JSON.parse(storage.getItem(key)) || {}; } catch { return {}; } }
function savePrefs() { try { storage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* ignore */ } }
function esc(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
const plural = (n, w) => (n === 0 ? `No ${w}s` : `${n} ${w}${n === 1 ? '' : 's'}`);
const raf2 = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
const sleep = ms => new Promise(r => setTimeout(r, ms));

function rowWhen(ts) {
  const now = Date.now();
  const sec = sectionFor(ts, now);
  const d = new Date(ts);
  if (sec === 'Today') return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  if (sec === 'Yesterday') return 'Yesterday';
  if (now - ts < 7 * 86400000) return d.toLocaleDateString(undefined, { weekday: 'long' });
  return d.toLocaleDateString(undefined, { day: '2-digit', month: '2-digit', year: 'numeric' });
}
// Performer cue: an armed note's stamp omits the word "at" (see stamp.js).
function renderStamp(month = null) {
  $('#stamp').textContent = stampText(state.stampTs, state.lockStamp, month);
}

/* ---------- navigation ---------- */
function show(id, { back = false, instant = false } = {}) {
  endPeek();
  if (id !== 'v-editor') endDatePeek();
  const prev = document.getElementById(state.view);
  const next = document.getElementById(id);
  if (prev === next) return;
  document.querySelectorAll('.view').forEach(v => { v.classList.toggle('instant', instant); });
  if (back) {
    next.classList.remove('behind'); next.classList.add('active');
    prev.classList.remove('active', 'behind');
  } else {
    prev.classList.remove('active'); prev.classList.add('behind');
    next.classList.add('active');
  }
  document.querySelectorAll('.view').forEach(v => { if (v !== next && v !== prev) v.classList.remove('active', 'behind'); });
  state.view = id;
  setThemeColor();
  if (instant) requestAnimationFrame(() => document.querySelectorAll('.view').forEach(v => v.classList.remove('instant')));
}

const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
// Top bar colour. Light and dark each have their own <meta> (media query),
// so the right one applies before this script runs.
function setThemeColor() {
  $('#theme-color')?.setAttribute('content', state.view === 'v-editor' ? '#ffffff' : '#f2f2f7');
  $('#theme-color-dark')?.setAttribute('content', '#000000');
}
darkQuery.addEventListener?.('change', setThemeColor);

/* ---------- rendering ---------- */
function renderList() {
  const q = state.search.trim();
  const list = notes.search(q);
  const pinned = list.filter(n => n.pinned);
  const rest = list.filter(n => !n.pinned);
  const groups = [];
  if (pinned.length) groups.push(['Pinned', pinned]);
  for (const n of rest) {
    const sec = sectionFor(n.updatedAt);
    const g = groups.find(x => x[0] === sec && x[1] !== pinned);
    if (g) g[1].push(n); else groups.push([sec, [n]]);
  }
  const host = $('#list');
  if (!list.length) {
    host.innerHTML = `<p class="empty">${q ? 'No Results' : 'No Notes'}</p>`;
  } else {
    host.innerHTML = groups.map(([title, items]) => `
      <h2 class="group-title">${esc(title)}</h2>
      <ul class="group notes-group">${items.map(n => noteRow(n, q)).join('')}</ul>`).join('');
  }
  const total = notes.list().length;
  $('#note-count').textContent = plural(total, 'Note');
  $('#count-notes').textContent = total;
  $('#count-trash').textContent = notes.trash().length;
}
function snippet(body, q) {
  const preview = notePreview(body);
  if (!q) return preview || 'No additional text';
  const lower = body.toLowerCase();
  const i = lower.indexOf(q.toLowerCase().split(/\s+/)[0]);
  if (i < 0) return preview || 'No additional text';
  const start = Math.max(0, i - 20);
  return (start ? '…' : '') + body.slice(start, start + 120).replace(/\s+/g, ' ');
}
function noteRow(n, q) {
  return `<li data-id="${n.id}">
    <span class="swipe-act pin" data-swipe="pin"><svg><use href="#i-pin-fill"/></svg></span>
    <span class="swipe-act del" data-swipe="delete"><svg><use href="#i-trash-fill"/></svg></span>
    <button class="note-row" data-open="${n.id}">
      <div class="note-title">${esc(noteTitle(n.body))}</div>
      <div class="note-sub"><span class="when">${esc(rowWhen(n.updatedAt))}</span>${esc(snippet(n.body, q))}</div>
    </button></li>`;
}
function renderTrash() {
  const list = notes.trash();
  $('#trash-list').innerHTML = list.length
    ? `<ul class="group notes-group">${list.map(n => `<li><button class="note-row" data-trash="${n.id}">
        <div class="note-title">${esc(noteTitle(n.body))}</div>
        <div class="note-sub"><span class="when">${esc(rowWhen(n.updatedAt))}</span>${esc(notePreview(n.body) || 'No additional text')}</div>
      </button></li>`).join('')}</ul>`
    : '<p class="empty">No Notes</p>';
  $('#trash-count').textContent = plural(list.length, 'Note');
}
function renderSettings() {
  document.documentElement.dataset.textSize = prefs.textSize;
  document.querySelectorAll('#text-size button').forEach(b => b.setAttribute('aria-checked', String(b.dataset.size === prefs.textSize)));
  $('#pref-longpress').checked = !!prefs.longPressArm;
  $('#pref-armall').checked = prefs.armNewNotes !== false;
  $('#pref-sharepeek').checked = !!prefs.sharePeek;
  $('#pref-deletepeek').checked = !!prefs.deletePeek;
  $('#pref-datepeek').checked = !!prefs.datePeek;
  for (const [id, key] of PICKERS) {
    const sel = $(`#pref-${id}`);
    if (![...sel.options].some(o => Number(o.value) === prefs[key])) prefs[key] = PREF_DEFAULTS[key];
    sel.value = String(prefs[key]);
    $(`[data-for="pref-${id}"]`).textContent = sel.selectedOptions[0]?.textContent || '';
  }
  for (const id of ['date-delay', 'date-hold']) {
    $(`#row-${id}`).classList.toggle('off', !prefs.datePeek);
    $(`#pref-${id}`).disabled = !prefs.datePeek;
  }
  $('#pref-samples').checked = notes.hasSamples();
  $('#capture-count').textContent = captures.count();
}

/* ---------- editor ---------- */
/** Armed notes turn off the keyboard's autocorrect and QuickType suggestions:
 * the suggestion bar would show the real word above the scramble. The app's
 * own offline correction runs at the pause instead. Must be set before the
 * keyboard opens; it takes effect on the next focus. */
function keyboardAssist(on) {
  ta.setAttribute('autocorrect', on ? 'on' : 'off');
  ta.setAttribute('spellcheck', on ? 'true' : 'false');
  ta.setAttribute('autocomplete', on ? 'on' : 'off');
}
function openNote(id, { focus = false, isArmed = false, instant = false } = {}) {
  endPeek();
  endDatePeek();
  const n = notes.get(id);
  if (!n) return;
  state.noteId = id;
  endDeleteReveal(); deleteRevealed.clear();
  ta.value = n.body;
  state.lockStamp = isArmed; // keep the armed stamp unchanged until the note is closed
  keyboardAssist(!isArmed);
  state.stampTs = n.updatedAt;
  renderStamp();
  if (isArmed) {
    armed = { noteId: id, engine: new ArmedEngine({ noteId: id, initialValue: n.body, deferRewrite: true, scrambleAfterIdle: true }) };
    persistCapture(true);
  }
  renderDecoy();
  show('v-editor', { instant });
  ta.scrollTop = 0;
  if (focus) {
    ta.focus({ preventScroll: true });
    ta.setSelectionRange(ta.value.length, ta.value.length);
  }
}
function newNote({ isArmed = false } = {}) {
  if (armed) return; // never stack sessions
  const n = notes.create('');
  openNote(n.id, { focus: true, isArmed, instant: false });
}
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 350);
}
function saveNow() {
  clearTimeout(saveTimer);
  if (!state.noteId) return;
  // While armed the textarea holds the spectator's real text; only the decoy
  // that is on screen is ever written to the note.
  const n = notes.update(state.noteId, { body: visibleText() });
  if (n && !state.lockStamp) { state.stampTs = n.updatedAt; if (!dateShowing) renderStamp(); }
}
function persistCapture(now = false) {
  clearTimeout(captureTimer);
  if (!armed) return;
  const write = () => armed && captures.save(armed.engine.snapshot());
  if (now) write(); else captureTimer = setTimeout(write, 120);
}
/** Text the note currently shows (the decoy overlay while armed). */
function visibleText() { return armed ? armed.engine.display() : ta.value; }

/** Draw note text into an overlay with an optional caret or selection at
 * [a, b). The first line is styled as the Title by CSS (::first-line), the
 * same rule the editor uses, so both lay out identically. */
function paintNote(el, text, sel = null) {
  const frag = document.createDocumentFragment();
  if (!sel) {
    frag.append(text);
  } else {
    const a = Math.min(sel.a, text.length), b = Math.min(Math.max(sel.b, a), text.length);
    frag.append(text.slice(0, a));
    const span = document.createElement('span');
    if (a === b) span.className = 'decoy-caret';
    else { span.className = 'decoy-sel'; span.textContent = text.slice(a, b); }
    frag.append(span, text.slice(b));
    // ::first-line does not size the drawn caret, so mark it when it sits on
    // the Title line (only the first visual line is the Title).
    const nl = text.indexOf('\n');
    if (a === b && (nl < 0 || a <= nl)) span.classList.add('in-title');
  }
  if (text.endsWith('\n')) frag.append('\n'); // keep an empty last line visible
  el.replaceChildren(frag);
  const caret = el.querySelector('.decoy-caret.in-title');
  if (caret && text.length) {
    // A wrapped Title continues at body size: undo the mark past the first line.
    const r = document.createRange();
    const first = el.firstChild;
    if (first && first.nodeType === Node.TEXT_NODE && first.length) {
      r.setStart(first, 0); r.setEnd(first, 1);
      if (caret.getBoundingClientRect().top - r.getBoundingClientRect().bottom > 4) caret.classList.remove('in-title');
    }
  }
}

/* Ordinary notes show the editor itself. While armed (or during a Delete
 * peek) the editor's text is transparent and #editor-decoy draws what the
 * note shows, with its own caret, on the same line layout. */
function renderDecoy() {
  if (!armed && !deleteReveal) {
    if (!decoy.hidden) { decoy.hidden = true; decoy.textContent = ''; }
    pageBody.classList.remove('masked');
    return;
  }
  let text = visibleText();
  const focused = document.activeElement === ta;
  let a = ta.selectionStart ?? text.length;
  let b = ta.selectionEnd ?? a;
  if (deleteReveal && deleteReveal.caret === a && a === b) {
    // Delete peek: the word left of the caret is drawn as what was meant.
    const r = deleteReveal;
    text = text.slice(0, r.start) + r.word + text.slice(r.end);
    a = b = r.start + r.word.length;
  } else if (deleteReveal) {
    deleteReveal = null;
    if (!armed) { renderDecoy(); return; }
  }
  paintNote(decoy, text, focused ? { a, b } : null);
  decoy.hidden = false;
  pageBody.classList.add('masked');
  decoy.scrollTop = ta.scrollTop;
}

/** Text index under a point in the visible overlay (for caret placement). */
function overlayIndexAt(x, y) {
  const el = decoy;
  if (!armed || el.hidden || !document.caretRangeFromPoint) return null;
  el.style.pointerEvents = 'auto';
  let range = null;
  try { range = document.caretRangeFromPoint(x, y); } finally { el.style.pointerEvents = ''; }
  if (!range || !el.contains(range.startContainer)) return null;
  let idx = 0;
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n === range.startContainer) return Math.min(idx + range.startOffset, ta.value.length);
    idx += n.data.length;
  }
  return Math.min(idx, ta.value.length);
}

function applyOut(out) {
  if (!out) return;
  if (out.replacements.length) {
    for (const r of out.replacements) {
      try { ta.setRangeText(r.text, r.start, r.end, 'preserve'); } catch { /* fall through */ }
    }
    if (ta.value !== out.value) ta.value = out.value;
    if (document.activeElement === ta && Number.isInteger(out.selectionStart)) {
      try { ta.setSelectionRange(out.selectionStart, out.selectionEnd); } catch { /* ignore */ }
    }
  }
  renderDecoy();
  persistCapture();
}
/** Armed: restart the idle countdown after which the typed text scrambles. */
function scheduleScramble() {
  clearTimeout(scrambleTimer);
  if (armed) scrambleTimer = setTimeout(scrambleNow, prefs.scrambleDelay);
}
function scrambleNow() {
  clearTimeout(scrambleTimer);
  if (!armed) return;
  // Only the overlay changes; the keyboard's text (even marked/predictive
  // text mid-composition) is never touched, so this is safe at any moment.
  if (!armed.engine.composing) armed.engine.sync(editorSel());
  if (armed.engine.scramble()) { renderDecoy(); persistCapture(true); saveNow(); scheduleDatePeek(); }
}

/* Word in the date: a while after a scramble, the month in the stamp shows
 * the corrected word, then changes back. Typing again cancels a pending
 * change (the next scramble schedules a new one). */
let dateTimer = 0, dateBackTimer = 0, dateShowing = false;
function currentSnapshot() {
  return armed?.engine.snapshot() ??
    captures.history().find(s => s.noteId === state.noteId && s.state === 'final');
}
function scheduleDatePeek() {
  clearTimeout(dateTimer);
  if (!prefs.datePeek || !state.noteId) return;
  const noteId = state.noteId;
  dateTimer = setTimeout(() => {
    if (state.noteId !== noteId || state.view !== 'v-editor') return;
    const word = dateWord(currentSnapshot());
    if (!word) return;
    renderStamp(word);
    dateShowing = true;
    clearTimeout(dateBackTimer);
    dateBackTimer = setTimeout(endDatePeek, prefs.dateHold);
  }, prefs.dateDelay);
}
function endDatePeek() {
  clearTimeout(dateTimer); clearTimeout(dateBackTimer);
  if (dateShowing) { dateShowing = false; if (state.stampTs) renderStamp(); }
}
function editorSel() { return { value: ta.value, selectionStart: ta.selectionStart, selectionEnd: ta.selectionEnd }; }

/** Let the native keyboard finish (composition, pending autocorrect, last input). */
async function settle() {
  const t0 = Date.now();
  while (armed && armed.engine.composing && Date.now() - t0 < 500) await sleep(30);
  await raf2();
  await sleep(80);
}

/** Dismiss the keyboard without the blur being read as a plain dismissal. */
function dismissKeyboard() {
  finishing = true;
  try { if (document.activeElement === ta) ta.blur(); } finally { finishing = false; }
}
/** Capture what is pending, write the decoy into the (now keyboard-less) editor, end the session. */
function completeArmed() {
  if (!armed) return;
  const { engine } = armed;
  const out = engine.finalize({ ...editorSel(), mode: 'done' });
  if (ta.value !== out.value) ta.value = out.value;
  captures.save(engine.snapshot());
  armed = null;
  scheduleDatePeek();
  keyboardAssist(true);
  clearTimeout(scrambleTimer);
  clearTimeout(captureTimer);
  renderDecoy();
  saveNow();
}
/** Done/back: let the keyboard settle, then end the armed session. */
function finalizeArmed() {
  if (finalizing) return finalizing;
  if (!armed) return Promise.resolve();
  dismissKeyboard();
  finalizing = (async () => {
    await settle();
    completeArmed();
  })().finally(() => { finalizing = null; });
  return finalizing;
}
async function softFinalize() {
  await settle();
  if (!armed || finalizing || document.activeElement === ta) return;
  applyOut(armed.engine.finalize({ ...editorSel(), mode: 'blur' }));
  scrambleNow();
  persistCapture(true);
  saveNow();
}
async function leaveEditor() {
  if (armed) await finalizeArmed();
  else if (document.activeElement === ta) ta.blur();
  saveNow();
  const id = state.noteId;
  state.noteId = null;
  notes.tidy();
  renderList();
  show('v-list', { back: true });
  if (id && !notes.get(id)) { /* empty note discarded */ }
}

ta.addEventListener('focus', () => { editorView.classList.add('editing'); renderDecoy(); });
ta.addEventListener('blur', () => {
  endDeleteReveal(false);
  editorView.classList.remove('editing');
  renderDecoy();
  if (armed && !finalizing && !finishing) softFinalize(); else if (!finishing) saveNow();
});
ta.addEventListener('scroll', () => { decoy.scrollTop = ta.scrollTop; }, { passive: true });
ta.addEventListener('select', () => renderDecoy());
document.addEventListener('selectionchange', () => { if (document.activeElement === ta) renderDecoy(); });
// The overlay's Title line is taller than the textarea's, so place the caret
// where the tap landed on the overlay rather than on the hidden textarea.
let tapStart = null;
ta.addEventListener('pointerdown', e => { tapStart = { x: e.clientX, y: e.clientY, t: Date.now() }; });
ta.addEventListener('pointerup', e => {
  const s = tapStart; tapStart = null;
  if (!s || Date.now() - s.t > 450 || Math.hypot(e.clientX - s.x, e.clientY - s.y) > 10) return;
  const { clientX: x, clientY: y } = e;
  setTimeout(() => {
    if (document.activeElement !== ta) return;
    const i = overlayIndexAt(x, y);
    if (i == null || (ta.selectionStart === i && ta.selectionEnd === i)) return;
    try { ta.setSelectionRange(i, i); } catch { /* ignore */ }
    renderDecoy();
  }, 0);
});
/* Delete peek: the first Delete at the end of a scrambled word shows the word
 * that was meant (keyboard correction or offline guess) instead of deleting;
 * the next Delete brings the scramble back and deletes one character. Each
 * word reveals once. Works while armed and after Done, as long as the note
 * has only been shortened from the end since. */
let deleteReveal = null;          // { start, end, word, caret }
const deleteRevealed = new Set(); // word starts already revealed in this note
function endDeleteReveal(render = true) {
  if (!deleteReveal) return;
  deleteReveal = null;
  if (render) renderDecoy();
}
function deletePeekCandidate() {
  if (!prefs.deletePeek) return null;
  const caret = ta.selectionStart;
  if (caret !== ta.selectionEnd || !caret) return null;
  const snap = armed ? armed.engine.snapshot()
    : captures.history().find(x => x.noteId === state.noteId && x.state === 'final');
  if (!snap || typeof snap.peekText !== 'string') return null;
  const shown = visibleText();
  if (!snap.shownText.startsWith(shown)) return null;
  const tokens = tokenize(snap.shownText);
  const i = tokens.findIndex(t => t.end === caret);
  if (i < 0 || deleteRevealed.has(tokens[i].start)) return null;
  const peekTok = tokenize(snap.peekText)[i];
  if (!peekTok || peekTok.text === tokens[i].text) return null;
  return { start: tokens[i].start, end: tokens[i].end, word: peekTok.text, caret };
}
ta.addEventListener('beforeinput', e => {
  if (e.inputType === 'deleteContentBackward' && !deleteReveal && !(armed && armed.engine.composing)) {
    const hit = deletePeekCandidate();
    if (hit) {
      e.preventDefault();
      deleteRevealed.add(hit.start);
      deleteReveal = hit;
      renderDecoy();
      return;
    }
  }
  if (deleteReveal) endDeleteReveal(false); // next key: back to the scramble, then the edit runs
  if (armed) armed.engine.beforeInput({ inputType: e.inputType, data: e.data });
});
ta.addEventListener('compositionstart', () => { if (armed) armed.engine.compositionStart(); });
ta.addEventListener('compositionend', () => {
  if (!armed) return;
  armed.engine.compositionEnd();
  setTimeout(() => { if (armed) applyOut(armed.engine.sync(editorSel())); }, 0);
});
ta.addEventListener('input', e => {
  endPeek();
  if (armed) {
    applyOut(armed.engine.input({ ...editorSel(), inputType: e.inputType, data: e.data ?? null, isComposing: !!e.isComposing }));
    clearTimeout(dateTimer);
    scheduleScramble();
  } else {
    renderDecoy();
  }
  scheduleSave();
});

// Buttons that must not steal focus before we read the editor.
document.querySelectorAll('[data-keepfocus]').forEach(b => {
  const keep = e => { if (document.activeElement === ta) e.preventDefault(); };
  b.addEventListener('pointerdown', keep);
  b.addEventListener('mousedown', keep);
});

/* ---------- menus / sheets / toast ---------- */
function closeOverlays() {
  $('#scrim').hidden = true; $('#scrim').className = '';
  $('#menu').hidden = true; $('#sheet').hidden = true;
}
function openMenu(anchor, items) {
  const m = $('#menu');
  m.innerHTML = items.map((it, i) => `<button data-menu="${i}" class="${it.danger ? 'danger' : ''}"><span>${esc(it.label)}</span>${it.icon ? `<svg><use href="#${it.icon}"/></svg>` : ''}</button>`).join('');
  const r = anchor.getBoundingClientRect();
  m.style.top = `${r.bottom + 6}px`;
  m.style.right = `${Math.max(8, window.innerWidth - r.right)}px`;
  m.hidden = false; $('#scrim').hidden = false;
  m.onclick = e => {
    const b = e.target.closest('[data-menu]');
    if (!b) return;
    closeOverlays();
    items[Number(b.dataset.menu)].run();
  };
}
function openSheet(title, actions) {
  const host = $('#sheet-actions');
  host.innerHTML = (title ? `<div class="sheet-title">${esc(title)}</div>` : '') +
    actions.map((a, i) => `<button class="sheet-btn ${a.danger ? 'danger' : ''}" data-sheet="${i}">${esc(a.label)}</button>`).join('');
  $('#sheet').hidden = false; $('#scrim').hidden = false; $('#scrim').className = 'dim';
  $('#sheet').onclick = e => {
    const b = e.target.closest('[data-sheet]');
    if (!b) return;
    closeOverlays();
    if (b.dataset.sheet !== 'cancel') actions[Number(b.dataset.sheet)].run();
  };
}
let toastTimer = 0;
function toast(msg, action) {
  const t = $('#toast');
  t.innerHTML = `<span>${esc(msg)}</span>${action ? '<button>Undo</button>' : ''}`;
  t.hidden = false;
  if (action) t.querySelector('button').onclick = () => { t.hidden = true; action(); };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 3500);
}
$('#scrim').addEventListener('click', closeOverlays);

function deleteNote(id, { fromEditor = false } = {}) {
  notes.remove(id);
  renderList(); renderTrash();
  toast('Note moved to Recently Deleted', () => { notes.restore(id); renderList(); renderTrash(); });
  if (fromEditor) { state.noteId = null; show('v-list', { back: true }); }
}
function togglePin(id) {
  const n = notes.get(id);
  if (n) notes.update(id, { pinned: !n.pinned });
  renderList();
}

/* ---------- actions ---------- */
const actions = {
  'open-notes': () => { renderList(); show('v-list'); },
  'open-trash': () => { renderTrash(); show('v-trash'); },
  'open-settings': () => { renderSettings(); show('v-settings'); },
  'to-folders': () => { renderList(); show('v-folders', { back: true }); },
  'to-list': () => { renderList(); show('v-list', { back: true }); },
  compose: async () => {
    if (state.view === 'v-editor') await leaveEditorSilently();
    newNote({ isArmed: prefs.armNewNotes !== false });
  },
  'editor-back': () => leaveEditor(),
  done: () => { if (armed) finalizeArmed(); else ta.blur(); },
  share: async () => {
    // Finish synchronously so navigator.share still runs inside the tap's
    // user activation, and share exactly the decoy that is on screen.
    if (finalizing) await finalizing;
    else if (armed) { dismissKeyboard(); completeArmed(); }
    saveNow();
    const text = ta.value;
    try {
      if (navigator.share) await navigator.share({ text });
      else { await navigator.clipboard.writeText(text); toast('Copied'); }
    } catch { /* cancelled */ }
  },
  'note-menu': btn => {
    const n = notes.get(state.noteId);
    if (!n) return;
    openMenu(btn, [
      { label: n.pinned ? 'Unpin Note' : 'Pin Note', icon: 'i-pin', run: () => togglePin(n.id) },
      { label: 'Settings', icon: 'i-gear', run: async () => {
        await leaveEditorSilently();
        renderSettings();
        show('v-settings');
      } },
      { label: 'Delete', icon: 'i-trash', danger: true, run: async () => { if (armed) await finalizeArmed(); saveNow(); deleteNote(n.id, { fromEditor: true }); } },
    ]);
  },
  'list-menu': btn => openMenu(btn, [
    { label: 'New Note', icon: 'i-compose', run: () => newNote({ isArmed: prefs.armNewNotes !== false }) },
    { label: 'Recently Deleted', icon: 'i-trash', run: () => { renderTrash(); show('v-trash'); } },
    { label: 'Settings', icon: 'i-gear', run: () => { renderSettings(); show('v-settings'); } },
  ]),
  arm: () => {
    // Explicit performer setup: fresh armed note, ready to hand over.
    renderList();
    show('v-list', { instant: true });
    newNote({ isArmed: true });
  },
  'clear-captures': () => openSheet('Delete all stored performance sessions from this device?', [
    { label: 'Clear Stored Sessions', danger: true, run: () => { captures.clear(); renderSettings(); } },
  ]),
  export: () => {
    const blob = new Blob([notes.exportJSON()], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `notes-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  },
  import: () => $('#import-file').click(),
};
async function leaveEditorSilently() {
  if (armed) await finalizeArmed();
  saveNow();
  state.noteId = null;
  notes.tidy();
}

document.addEventListener('click', e => {
  const btn = e.target.closest('[data-act]');
  if (btn && !btn.disabled) {
    if (btn === peekButton && suppressPeekClick) { suppressPeekClick = false; return; }
    if (btn.dataset.act === 'compose' && btn.dataset.longpressed) { delete btn.dataset.longpressed; return; }
    actions[btn.dataset.act]?.(btn);
    return;
  }
  const open = e.target.closest('[data-open]');
  if (open) {
    const li = open.closest('li');
    if (li && li.classList.contains('swiped')) { resetSwipe(li); return; }
    openNote(open.dataset.open);
    return;
  }
  const sw = e.target.closest('[data-swipe]');
  if (sw) {
    const id = sw.closest('li').dataset.id;
    if (sw.dataset.swipe === 'delete') deleteNote(id); else togglePin(id);
    return;
  }
  const tr = e.target.closest('[data-trash]');
  if (tr) {
    const id = tr.dataset.trash;
    openSheet('Recently deleted notes can’t be edited.', [
      { label: 'Recover', run: () => { notes.restore(id); renderTrash(); renderList(); } },
      { label: 'Delete Permanently', danger: true, run: () => { notes.destroy(id); renderTrash(); renderList(); } },
    ]);
  }
});

$('#search').addEventListener('input', e => { state.search = e.target.value; renderList(); });
$('#text-size').addEventListener('click', e => {
  const b = e.target.closest('[data-size]');
  if (!b) return;
  prefs.textSize = b.dataset.size; savePrefs(); renderSettings();
});
$('#pref-longpress').addEventListener('change', e => { prefs.longPressArm = e.target.checked; savePrefs(); });
$('#pref-armall').addEventListener('change', e => { prefs.armNewNotes = e.target.checked; savePrefs(); });
$('#pref-sharepeek').addEventListener('change', e => { prefs.sharePeek = e.target.checked; savePrefs(); });
$('#pref-deletepeek').addEventListener('change', e => { prefs.deletePeek = e.target.checked; savePrefs(); });
$('#pref-datepeek').addEventListener('change', e => { prefs.datePeek = e.target.checked; savePrefs(); renderSettings(); });
for (const [id, key] of PICKERS) {
  $(`#pref-${id}`).addEventListener('change', e => { prefs[key] = Number(e.target.value); savePrefs(); renderSettings(); });
}
$('#pref-samples').addEventListener('change', e => {
  if (e.target.checked) notes.addSamples(sampleNotes()); else notes.removeSamples();
  renderList(); renderTrash(); renderSettings();
});
$('#import-file').addEventListener('change', async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try { const n = notes.importJSON(await file.text()); renderList(); toast(`Imported ${plural(n, 'Note')}`); }
  catch (err) { toast(`Import failed: ${err.message}`); }
});

/* Hold the editor's Share button to show captured text as a temporary overlay. */
const peekButton = $('[data-act="share"]');
const peek = $('#editor-peek');
let peekGesture = null;
let suppressPeekClick = false;

function endPeek() {
  if (peekGesture) clearTimeout(peekGesture.timer);
  peekGesture = null;
  peek.hidden = true;
  peek.textContent = '';
  peek.parentElement.classList.remove('peeking');
}

peekButton.addEventListener('pointerdown', e => {
  if (!e.isPrimary || e.button !== 0) return;
  endPeek();
  suppressPeekClick = false;
  if (!prefs.sharePeek) return;
  const snapshot = armed?.engine.snapshot() ??
    captures.history().find(s => s.noteId === state.noteId && s.state === 'final');
  const shown = visibleText();
  if (!snapshot || snapshot.shownText !== shown || typeof snapshot.peekText !== 'string' || snapshot.peekText === shown) return;
  const { pointerId, clientX, clientY } = e;
  const timer = setTimeout(() => {
    if (snapshot.shownText !== visibleText()) return;
    suppressPeekClick = true;
    paintNote(peek, snapshot.peekText);
    peek.hidden = false;
    peek.parentElement.classList.add('peeking');
    peek.scrollTop = ta.scrollTop;
  }, 420);
  peekGesture = { pointerId, clientX, clientY, timer };
});

window.addEventListener('pointermove', e => {
  if (peekGesture?.pointerId !== e.pointerId) return;
  if (Math.hypot(e.clientX - peekGesture.clientX, e.clientY - peekGesture.clientY) > 16) endPeek();
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  window.addEventListener(type, e => {
    if (peekGesture?.pointerId === e.pointerId) endPeek();
  });
}
peekButton.addEventListener('keydown', e => {
  if (e.key === 'Enter' || e.key === ' ') suppressPeekClick = false;
});
peekButton.addEventListener('contextmenu', e => e.preventDefault());
window.addEventListener('blur', endPeek);
window.addEventListener('pagehide', endPeek);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) endPeek();
});

/* Long-press on the compose button arms a note (only when enabled). */
document.querySelectorAll('[data-act="compose"]').forEach(btn => {
  let timer = 0;
  const cancel = () => clearTimeout(timer);
  btn.addEventListener('pointerdown', () => {
    // iOS often sends no click after a long press; a stale flag would swallow the next tap.
    delete btn.dataset.longpressed;
    if (!prefs.longPressArm) return;
    timer = setTimeout(async () => {
      btn.dataset.longpressed = '1';
      if (state.view === 'v-editor') await leaveEditorSilently();
      if (state.view !== 'v-list') { renderList(); show('v-list', { instant: true }); }
      newNote({ isArmed: true });
    }, 650);
  });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(t => btn.addEventListener(t, cancel));
  btn.addEventListener('contextmenu', e => e.preventDefault());
});

/* Swipe actions on note rows. */
function resetSwipe(li) {
  li.classList.remove('swiped');
  const row = li.querySelector('.note-row');
  if (row) row.style.transform = '';
}
let swipe = null;
$('#list').addEventListener('touchstart', e => {
  const row = e.target.closest('.note-row');
  if (!row) return;
  document.querySelectorAll('#list li.swiped').forEach(li => { if (li !== row.parentElement) resetSwipe(li); });
  const t = e.touches[0];
  swipe = { row, li: row.parentElement, x: t.clientX, y: t.clientY, dx: 0, base: row.parentElement.classList.contains('swiped') ? Number(row.dataset.offset || 0) : 0, active: false };
}, { passive: true });
$('#list').addEventListener('touchmove', e => {
  if (!swipe) return;
  const t = e.touches[0];
  const dx = t.clientX - swipe.x, dy = t.clientY - swipe.y;
  if (!swipe.active) {
    if (Math.abs(dy) > 10) { swipe = null; return; }
    if (Math.abs(dx) < 10) return;
    swipe.active = true; swipe.row.classList.add('dragging');
  }
  swipe.dx = Math.max(-220, Math.min(120, swipe.base + dx));
  swipe.row.style.transform = `translateX(${swipe.dx}px)`;
}, { passive: true });
$('#list').addEventListener('touchend', () => {
  if (!swipe) return;
  const { row, li, dx, active } = swipe;
  swipe = null;
  if (!active) return;
  row.classList.remove('dragging');
  const w = row.offsetWidth;
  if (dx < -w * 0.55) { deleteNote(li.dataset.id); return; }
  if (dx < -40) { row.style.transform = 'translateX(-74px)'; row.dataset.offset = '-74'; li.classList.add('swiped'); }
  else if (dx > 40) { row.style.transform = 'translateX(74px)'; row.dataset.offset = '74'; li.classList.add('swiped'); }
  else resetSwipe(li);
});

/* Collapse large titles into the nav bar on scroll. */
document.querySelectorAll('.view .scroll').forEach(sc => {
  sc.addEventListener('scroll', () => sc.closest('.view').classList.toggle('scrolled', sc.scrollTop > 34), { passive: true });
});

/* Keep the app inside the visible area when the keyboard is up. */
function fitViewport() {
  const vv = window.visualViewport;
  if (!vv) return;
  document.documentElement.style.setProperty('--app-h', `${vv.height}px`);
  document.documentElement.style.setProperty('--app-y', `${vv.offsetTop}px`);
}
if (window.visualViewport) {
  visualViewport.addEventListener('resize', fitViewport);
  visualViewport.addEventListener('scroll', fitViewport);
  fitViewport();
}

/* Persist on backgrounding; never finalise here (the spectator may return). */
function flush() { saveNow(); persistCapture(true); }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });
window.addEventListener('pagehide', flush);

/* Boot */
notes.tidy();
renderSettings();
renderList();
document.getElementById('v-list').classList.add('active');
setThemeColor();

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  // Home-screen apps are usually resumed, not reloaded, so check for a new
  // version on launch/foreground and switch to it as soon as it is installed
  // (never in the middle of an armed note).
  let reloadPending = false;
  const reloadIfIdle = () => {
    if (armed || document.activeElement === ta) { reloadPending = true; return; }
    location.reload();
  };
  navigator.serviceWorker.register('./sw.js').then(reg => {
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
  }).catch(() => { /* offline support unavailable */ });
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController) reloadIfIdle(); });
  ta.addEventListener('blur', () => { if (reloadPending && !armed) setTimeout(() => { if (!armed && document.activeElement !== ta) location.reload(); }, 600); });
}
