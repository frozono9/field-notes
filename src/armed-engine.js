// Armed-note engine. DOM-free so it can be unit tested; app.js feeds it the
// real <textarea> value after every native event.
//
// Principle: we never predict what iOS will do. We let the native keyboard
// (autocorrect, QuickType, inline prediction, dictation, IME) finish, then read
// the ACTUAL editor value. A word is captured once it is followed by a
// delimiter the keyboard committed (space, punctuation, newline), or when the
// performer-designated Done control finalises the note.
//
// For every captured word we record:
//   observed – the word exactly as it stood in the editor at capture time
//   typed    – the last keystroke-level snapshot of that word (raw trace) or null
//   status   – see STATUS below. Only `changed-at-commit` means "the editor
//              value changed between the last keystroke and the committing
//              delimiter", which is what native autocorrect looks like. It is an
//              observation of the editor, not a promise about why it changed.
//   guess    – optional local offline guess, always {confirmed:false}.
// The visible word is then replaced (same length) with gibberish.
//
// Overlay mode (`deferRewrite: true`, used by the app): the real <textarea>
// value is never rewritten while the session is live, so the native keyboard
// keeps its own context for autocorrect. Instead `display()` returns a
// same-length decoy of the whole note (every letter the spectator typed is
// disguised from the first keystroke, prefix-stable while typing) that the app
// draws over the transparent textarea. The decoy is written into the real value
// only by `finalize({mode:'done'})`, after the keyboard has been dismissed.

import { tokenize } from './text.js';
import { makeGibberish, rng } from './gibberish.js';
import { neighbours, LETTERS } from './keyboard.js';
import { isKnownWord, localGuess } from './fallback.js';

export const STATUS = Object.freeze({
  CHANGED: 'changed-at-commit',     // typed trace ≠ editor value when a delimiter committed it
  UNCHANGED: 'unchanged-at-commit', // committed by a delimiter exactly as typed
  UNTRACED: 'untraced',             // appeared without keystrokes (paste, dictation, suggestion tap)
  UNRESOLVED: 'unresolved',         // never committed by the keyboard, or edited afterwards
});

const PREEXISTING = -1; // text that was in the note before arming: never touched
const PENDING = 0;      // typed by the spectator, not yet captured

const KEYSTROKE_DELETE = new Set([
  'deleteContentBackward', 'deleteContentForward', 'deleteWordBackward', 'deleteWordForward',
  'deleteSoftLineBackward', 'deleteSoftLineForward', 'deleteHardLineBackward', 'deleteHardLineForward',
]);

export function isKeystroke(inputType, data) {
  if (inputType === 'insertText') return typeof data === 'string' && [...data].length === 1;
  if (inputType === 'insertCompositionText') return true;
  return KEYSTROKE_DELETE.has(inputType);
}

/**
 * Disguise for one character of an in-progress word. It depends only on the
 * session, the word's start offset and the word typed so far up to this
 * character, so the decoy of a word never changes while more letters are
 * appended. Every letter is replaced (never equal to the typed one); other
 * characters (digits, apostrophes, marks, astral chars) are kept in place.
 */
export function decoyChar(ch, key) {
  if (ch.length !== 1 || !/\p{L}/u.test(ch)) return ch;
  const lower = ch.toLowerCase();
  const r = rng(key);
  const near = neighbours(lower);
  const pool = near.length && r() < 0.7 ? near : [...LETTERS].filter(c => c !== lower);
  const c = pool[Math.floor(r() * pool.length)];
  return ch !== lower ? c.toUpperCase() : c;
}

export function decoyWord(word, start, sessionId) {
  let out = '';
  for (let k = 0; k < word.length; k++) out += decoyChar(word[k], `${sessionId}|${start}|${word.slice(0, k + 1)}`);
  return out;
}

/**
 * Realistic "typed without looking" version of a word: most letters (not all)
 * become a key that touches them on the keyboard; length, case, digits and
 * punctuation are kept. Never the word itself, never another real word.
 * Deterministic per key.
 */
export const SCRAMBLE_CHANCE = 0.67;
const typoCache = new Map();
export function typoWord(word, key = '') {
  const cacheKey = `${key}|${word}`;
  if (typoCache.has(cacheKey)) return typoCache.get(cacheKey);
  const chars = [...word];
  const idx = chars.map((c, i) => (c.length === 1 && /[a-z]/i.test(c) && neighbours(c.toLowerCase()).length ? i : -1)).filter(i => i >= 0);
  const n = idx.length;
  let best = word;
  for (let attempt = 0; attempt < 16 && n; attempt++) {
    const r = rng(`${cacheKey}|${attempt}`);
    // Each letter has a SCRAMBLE_CHANCE of slipping to a neighbouring key;
    // at least one always slips, and (3+ letters) never all of them.
    let pick = idx.filter(() => r() < SCRAMBLE_CHANCE);
    if (!pick.length) pick = [idx[Math.floor(r() * n)]];
    if (n >= 3 && pick.length === n) pick.splice(Math.floor(r() * n), 1);
    const out = [...chars];
    for (const i of pick) {
      const lower = out[i].toLowerCase();
      const near = neighbours(lower);
      const c = near[Math.floor(r() * near.length)];
      out[i] = out[i] !== lower ? c.toUpperCase() : c;
    }
    best = out.join('');
    if (best.toLowerCase() !== word.toLowerCase() && (n < 2 || !isKnownWord(best))) break;
  }
  typoCache.set(cacheKey, best);
  return best;
}

export class ArmedEngine {
  constructor({ sessionId, noteId = null, initialValue = '', now = () => Date.now(), guesser = localGuess, deferRewrite = false, scrambleAfterIdle = false } = {}) {
    this.sessionId = sessionId || `s-${Math.random().toString(36).slice(2, 10)}`;
    this.defer = !!deferRewrite;
    // Idle mode (overlay only): typed text shows as typed until scramble() is
    // called (the app calls it after 1 s without input), then every letter the
    // spectator typed so far is disguised. The peek shows the keyboard's own
    // correction where it committed one, otherwise the offline guess.
    this.idleMode = this.defer && !!scrambleAfterIdle;
    this.scr = new Array(initialValue.length).fill(false);
    this.face = new Array(initialValue.length).fill(null); // frozen scrambled char per position
    this.noteId = noteId;
    this.now = now;
    this.guesser = guesser;
    this.prev = initialValue;
    this.mask = new Array(initialValue.length).fill(PREEXISTING);
    this.words = new Map();
    this.nextId = 1;
    this.composing = false;
    this.pending = null;   // from beforeinput
    this.raw = null;       // {start, text, replacedAfter}
    this.state = 'armed';  // armed | paused | final | interrupted
    this.startedAt = now();
    this.updatedAt = this.startedAt;
    this.finalizedAt = null;
    this.eventCount = 0;
  }

  beforeInput({ inputType, data } = {}) { this.pending = { inputType, data }; }
  compositionStart() { this.composing = true; }
  compositionEnd() { this.composing = false; }

  /** Feed after every native `input` event. Returns what the editor should now show. */
  input({ value, selectionStart = value.length, selectionEnd = selectionStart, inputType, data, isComposing = false }) {
    const it = inputType ?? this.pending?.inputType ?? 'unknown';
    const d = data !== undefined ? data : (this.pending?.data ?? null);
    this.pending = null;
    this.eventCount++;
    if (this.state === 'paused') this.state = 'armed';
    const composing = isComposing || this.composing;
    // The caret only disambiguates the edit region for keystroke-style edits,
    // which always happen at the caret. Replacements can happen anywhere.
    const diff = this.#diff(value, isKeystroke(it, d) ? selectionEnd : null);
    const out = { value, selectionStart, selectionEnd, replacements: [] };
    if (!composing) this.#commitPass(out, diff, 'delimiter');
    this.#updateRaw(out, it, d, diff);
    this.#reconcile();
    this.updatedAt = this.now();
    return out;
  }

  /** Re-read the editor without a native event (compositionend, blur, Done). */
  sync({ value, selectionStart, selectionEnd } = {}) {
    if (value === this.prev) {
      const out = { value, selectionStart, selectionEnd, replacements: [] };
      if (!this.composing) this.#commitPass(out, { start: value.length, end: value.length, removedIds: new Set() }, 'delimiter');
      this.#reconcile();
      return out;
    }
    return this.input({ value, selectionStart, selectionEnd, inputType: 'sync', data: null });
  }

  /**
   * Capture every still-pending word, including a last word with no delimiter.
   * mode: 'done' (explicit Done control – ends the session) or 'blur'
   * (keyboard dismissed – session stays armed and resumes on further typing).
   */
  finalize({ value, selectionStart, selectionEnd, mode = 'done' } = {}) {
    const synced = this.sync({ value, selectionStart, selectionEnd });
    // Overlay mode: the decoy is already on screen, so dismissing the keyboard
    // only pauses. Capturing the caret word here would turn a resumed word into
    // an "edited" one.
    if (this.defer && mode !== 'done') {
      this.state = 'paused';
      this.updatedAt = this.now();
      return synced;
    }
    const diff = { start: synced.value.length, end: synced.value.length, removedIds: new Set() };
    this.#commitPass(synced, diff, mode);
    this.raw = null;
    this.#reconcile();
    if (this.defer) {
      if (this.idleMode) this.scramble();
      // Keyboard is gone: write the decoy into the real value once.
      const shown = this.display();
      if (shown !== synced.value) {
        synced.replacements.push({ start: 0, end: synced.value.length, text: shown });
        synced.value = shown;
      }
      this.prev = shown;
      for (const rec of this.words.values()) rec.current = rec.shown;
      this.defer = false;
    }
    this.state = mode === 'done' ? 'final' : 'paused';
    if (mode === 'done') this.finalizedAt = this.now();
    this.updatedAt = this.now();
    return synced;
  }

  /** Disguise everything the spectator has typed so far (idle mode). */
  scramble() {
    let changed = false;
    for (let i = 0; i < this.mask.length; i++) {
      if (this.mask[i] !== PREEXISTING && !this.scr[i]) { this.scr[i] = true; changed = true; }
    }
    if (changed) this.updatedAt = this.now();
    return changed;
  }

  #diff(value, caret) {
    const a = this.prev, b = value;
    const max = Math.min(a.length, b.length);
    let p = 0;
    while (p < max && a[p] === b[p]) p++;
    if (Number.isInteger(caret) && caret >= 0 && caret <= b.length) p = Math.min(p, caret);
    let s = 0;
    while (s < max - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
    if (Number.isInteger(caret) && caret >= 0 && caret <= b.length) s = Math.min(s, b.length - caret);
    const removed = this.mask.slice(p, a.length - s);
    const removedIds = new Set(removed.filter(x => x > 0));
    this.mask = this.mask.slice(0, p).concat(new Array(b.length - p - s).fill(PENDING), this.mask.slice(a.length - s));
    // A native replacement of already-scrambled text (e.g. autocorrect landing
    // after the pause) stays scrambled; fresh keystrokes show until the next pause.
    const wasScrambled = this.scr.slice(p, a.length - s).some(Boolean);
    this.scr = this.scr.slice(0, p).concat(new Array(b.length - p - s).fill(wasScrambled), this.scr.slice(a.length - s));
    this.face = this.face.slice(0, p).concat(new Array(b.length - p - s).fill(null), this.face.slice(a.length - s));
    this.prev = b;
    return { start: p, end: b.length - s, removedIds };
  }

  #commitPass(out, diff, mode) {
    const caret = out.selectionStart;
    const collapsed = out.selectionStart === out.selectionEnd;
    for (const w of tokenize(out.value)) {
      const ids = this.mask.slice(w.start, w.end);
      if (ids.some(x => x === PREEXISTING)) continue;
      const touchesCaret = collapsed && caret >= w.start && caret <= w.end;
      const canCommit = mode !== 'delimiter' || !touchesCaret;
      const captured = [...new Set(ids.filter(x => x > 0))];
      if (captured.length) {
        const fullyOne = captured.length === 1 && ids.every(x => x === captured[0]);
        if (fullyOne && this.words.get(captured[0]).current === w.text) continue;
        if (!canCommit) continue;
        if (this.#lateReplacement(w, diff, w.end >= diff.start && w.start <= diff.end)) {
          this.#capture(out, w, diff, mode);
          continue;
        }
        this.#absorbEdit(w, captured);
        continue;
      }
      if (!canCommit) continue;
      this.#capture(out, w, diff, mode);
    }
  }

  #capture(out, w, diff, mode) {
    const observed = w.text;
    const typed = this.raw && this.raw.start === w.start ? this.raw.text : null;
    const overlapsEdit = w.end >= diff.start && w.start <= diff.end;
    let status, reason;
    const late = this.#lateReplacement(w, diff, overlapsEdit);
    if (late) {
      // Some keyboards insert the delimiter first and swap the word a moment
      // later. If the word we captured on the previous event is replaced in
      // place, update that capture instead of treating it as an edit.
      late.observed = observed;
      late.status = late.typed !== null && late.typed !== observed ? STATUS.CHANGED : STATUS.UNCHANGED;
      late.reason = 'replaced-right-after-delimiter';
      late.guess = null;
      late.shown = this.defer
        ? this.#decoyFor(observed, w.start, late.typed)
        : makeGibberish(observed, { typed: late.typed, seed: `${this.sessionId}:${late.id}:late`, isWord: isKnownWord });
      late.current = this.defer ? observed : late.shown;
      late.capturedAt = this.now();
      this.#replace(out, w.start, w.end, late.shown);
      for (let i = w.start; i < w.end; i++) this.mask[i] = late.id;
      late.removed = false;
      return;
    }
    if (diff.removedIds.size && overlapsEdit) {
      status = STATUS.UNRESOLVED; reason = 'replaced-captured-text';
    } else if (mode !== 'delimiter') {
      if (typed !== null && typed !== observed && this.raw.replacedAfter) {
        status = STATUS.CHANGED; reason = 'changed-before-done';
      } else {
        status = STATUS.UNRESOLVED;
        reason = mode === 'done' ? 'finished-without-delimiter' : 'keyboard-dismissed-without-delimiter';
      }
    } else if (typed === null) {
      status = STATUS.UNTRACED; reason = 'no-keystroke-trace';
    } else if (typed === observed) {
      status = STATUS.UNCHANGED; reason = 'delimiter';
    } else {
      status = STATUS.CHANGED; reason = 'delimiter';
    }
    const id = this.nextId++;
    const shown = this.defer
      ? this.#decoyFor(observed, w.start, typed)
      : makeGibberish(observed, { typed, seed: `${this.sessionId}:${id}`, isWord: isKnownWord });
    let guess = null;
    if ((status === STATUS.UNRESOLVED || status === STATUS.UNTRACED) && this.guesser) {
      guess = this.guesser(observed) || null;
    }
    const delimiter = out.value.slice(w.end, w.end + 1) || null;
    this.words.set(id, {
      id, observed, typed, shown, current: this.defer ? observed : shown, status, reason, guess,
      committedBy: mode === 'delimiter' ? 'delimiter' : mode,
      delimiter: mode === 'delimiter' ? delimiter : null,
      capturedAt: this.now(), removed: false, edited: false,
      start: w.start, capturedEvent: this.eventCount,
    });
    this.#replace(out, w.start, w.end, shown);
    for (let i = w.start; i < w.end; i++) this.mask[i] = id;
    if (this.raw && this.raw.start === w.start) this.raw = null;
  }

  /** Captured decoy: identical to what was on screen while typing, unless that happens to be a word. */
  #decoyFor(observed, start, typed) {
    if (this.idleMode) return typoWord(this.#corrected(observed), `${this.sessionId}|${start}`);
    const d = decoyWord(observed, start, this.sessionId);
    const lower = d.toLowerCase();
    if ([...observed].length > 1 && (isKnownWord(d) || (typed && lower === typed.toLowerCase()))) {
      return makeGibberish(observed, { typed, seed: `${this.sessionId}:${start}`, isWord: isKnownWord });
    }
    return d;
  }

  #lateReplacement(w, diff, overlapsEdit) {
    if (diff.removedIds.size !== 1 || !overlapsEdit) return null;
    const [id] = diff.removedIds;
    const rec = this.words.get(id);
    if (!rec || rec.edited || rec.committedBy !== 'delimiter') return null;
    if (rec.start !== w.start || this.eventCount - rec.capturedEvent > 2) return null;
    if (diff.start < w.start || diff.end > w.end) return null; // only the word itself changed
    return rec;
  }

  #absorbEdit(w, ids) {
    const [first, ...rest] = ids;
    const rec = this.words.get(first);
    rec.status = STATUS.UNRESOLVED;
    rec.reason = 'edited-after-capture';
    rec.edited = true;
    // In overlay mode w.text is the real (undisguised) text: never show it.
    rec.shown = this.idleMode ? typoWord(this.#corrected(w.text), `${this.sessionId}|${w.start}`)
      : this.defer ? decoyWord(w.text, w.start, this.sessionId) : w.text;
    rec.current = w.text;
    for (const id of rest) {
      const other = this.words.get(id);
      other.status = STATUS.UNRESOLVED; other.reason = 'merged'; other.mergedInto = first; other.removed = true;
    }
    for (let i = w.start; i < w.end; i++) this.mask[i] = first;
  }

  #replace(out, start, end, text) {
    if (this.defer) return; // overlay mode: the real value is left to the keyboard
    if (out.value.slice(start, end) === text) return;
    out.value = out.value.slice(0, start) + text + out.value.slice(end);
    out.replacements.push({ start, end, text });
    this.prev = out.value;
  }

  #updateRaw(out, inputType, data, diff) {
    if (isKeystroke(inputType, data)) {
      const caret = out.selectionStart;
      const w = tokenize(out.value).find(t => caret >= t.start && caret <= t.end);
      if (w && this.mask.slice(w.start, w.end).every(x => x === PENDING)) {
        this.raw = { start: w.start, text: w.text, replacedAfter: false };
      } else {
        this.raw = null;
      }
    } else if (this.raw && diff.end >= this.raw.start && diff.start <= this.raw.start + this.raw.text.length + 1) {
      this.raw.replacedAfter = true;
    }
  }

  #reconcile() {
    const live = new Set(this.mask.filter(x => x > 0));
    for (const rec of this.words.values()) if (!live.has(rec.id)) rec.removed = true;
  }

  /** Words in the order they currently appear in the note. */
  orderedWords() {
    const seen = [];
    let last = null;
    for (const id of this.mask) {
      if (id > 0 && id !== last && !seen.includes(id)) seen.push(id);
      last = id;
    }
    return seen.map(id => this.words.get(id)).filter(r => r && !r.removed);
  }

  /**
   * What the note shows. Without overlay mode this is the editor value itself.
   * In overlay mode every spectator-typed letter is disguised (same length, so
   * caret/selection indices map 1:1); text present before arming is kept.
   * mode 'peek' additionally reveals words the keyboard committed
   * (changed/unchanged-at-commit) whose text is still exactly as captured.
   */
  display(mode = 'shown') {
    if (!this.defer) return this.prev;
    const v = this.prev;
    const starts = new Array(v.length).fill(-1);
    for (const t of tokenize(v)) for (let k = t.start; k < t.end; k++) starts[k] = t.start;
    let out = '';
    let i = 0;
    while (i < v.length) {
      const id = this.mask[i];
      if (id > 0) {
        let j = i;
        while (j < v.length && this.mask[j] === id) j++;
        const rec = this.words.get(id);
        const text = v.slice(i, j);
        const intact = rec.current === text;
        const ok = rec.status === STATUS.CHANGED || rec.status === STATUS.UNCHANGED;
        if (mode === 'peek' && ok && intact) out += rec.observed;
        else if (this.idleMode) {
          for (let k = i; k < j; k++) {
            if (!this.scr[k]) out += v[k];
            // Once shown, a scrambled letter keeps its look (Delete only removes it).
            else out += (this.face[k] ??= intact && rec.shown.length === text.length ? rec.shown[k - i] : this.#maskChar(v, k, starts[k]));
          }
        }
        else if (intact) out += rec.shown;
        else for (let k = i; k < j; k++) out += this.#maskChar(v, k, starts[k]);
        i = j;
      } else if (id === PENDING) {
        out += !this.idleMode ? this.#maskChar(v, i, starts[i])
          : !this.scr[i] ? v[i] : (this.face[i] ??= this.#maskChar(v, i, starts[i]));
        i++;
      } else {
        out += v[i++];
      }
    }
    return out;
  }

  #maskChar(v, k, start) {
    if (start < 0) return v[k];
    if (this.idleMode) {
      let end = start;
      while (end < v.length && this.#inToken(v, end, start)) end++;
      return typoWord(this.#corrected(v.slice(start, end)), `${this.sessionId}|${start}`)[k - start] ?? v[k];
    }
    return decoyChar(v[k], `${this.sessionId}|${start}|${v.slice(start, k + 1)}`);
  }

  /** Autocorrect first, then scramble: the base for the scramble is the
   * corrected word when it has the same length (the overlay maps 1:1). */
  #corrected(text) {
    const g = this.guesser ? this.guesser(text) : null;
    return g && g.word.length === text.length ? g.word : text;
  }

  #inToken(v, i, start) {
    // same token as `start` (tokens are contiguous word characters/joiners)
    if (!this._tok || this._tokV !== v) { this._tokV = v; this._tok = new Map(tokenize(v).map(t => [t.start, t.end])); }
    return i < (this._tok.get(start) ?? start);
  }

  /** Rebuilds the note with observed words in place of the visible gibberish. */
  #shadow(mode) {
    if (mode === 'peek' && this.idleMode) return this.#idlePeek();
    if (mode === 'peek' && this.defer) return this.display('peek');
    let out = '';
    let i = 0;
    const v = this.prev;
    while (i < v.length) {
      const id = this.mask[i];
      if (id > 0) {
        let j = i;
        while (j < v.length && this.mask[j] === id) j++;
        const rec = this.words.get(id);
        const ok = rec.status === STATUS.CHANGED || rec.status === STATUS.UNCHANGED;
        if (mode === 'peek') out += ok ? rec.observed : v.slice(i, j);
        else out += mode === 'resolved' && !ok ? '[?]' : rec.observed;
        i = j;
      } else if (id === PENDING && mode === 'resolved' && /[\p{L}\p{N}]/u.test(v[i])) {
        let j = i;
        while (j < v.length && this.mask[j] === PENDING && /[\p{L}\p{M}\p{N}'’]/u.test(v[j])) j++;
        out += '[?]';
        i = j;
      } else {
        out += v[i++];
      }
    }
    return out;
  }

  /** Idle-mode peek: each scrambled word as the keyboard committed it if it
   * changed it, else the offline guess, else exactly as typed. */
  #idlePeek() {
    const v = this.prev;
    let out = '';
    let i = 0;
    for (const t of tokenize(v)) {
      out += v.slice(i, t.start);
      i = t.end;
      const ids = this.mask.slice(t.start, t.end);
      const scrambled = this.scr.slice(t.start, t.end).some(Boolean);
      if (ids.some(x => x === PREEXISTING) || !scrambled) { out += t.text; continue; }
      const rec = ids[0] > 0 && ids.every(x => x === ids[0]) ? this.words.get(ids[0]) : null;
      // Live, the editor holds the real text; after Done it holds the decoy,
      // so fall back to what was captured for that word.
      const real = this.defer ? t.text : (rec ? rec.observed : t.text);
      if (rec && rec.status === STATUS.CHANGED && rec.current === t.text) { out += real; continue; }
      const g = this.guesser ? this.guesser(real) : null;
      out += g?.word || real;
    }
    return out + v.slice(i);
  }

  snapshot() {
    const correctedOf = r => (r.status === STATUS.CHANGED ? r.observed : (this.guesser?.(r.observed)?.word || r.observed));
    const words = this.orderedWords().map((r, index) => ({ index, ...r, corrected: correctedOf(r) }));
    const last = words[words.length - 1] || null;
    return {
      schema: 'field-notes.capture',
      version: 1,
      sessionId: this.sessionId,
      noteId: this.noteId,
      state: this.state,
      startedAt: this.startedAt,
      updatedAt: this.updatedAt,
      finalizedAt: this.finalizedAt,
      text: this.#shadow('observed'),
      resolvedText: this.#shadow('resolved'),
      shownText: this.display(),
      peekText: this.#shadow('peek'),
      lastWord: last ? { observed: last.observed, corrected: last.corrected, status: last.status, guess: last.guess } : null,
      correctedText: this.idleMode ? this.#idlePeek() : this.#shadow('peek'),
      words,
      discardedWords: [...this.words.values()].filter(r => r.removed).length,
    };
  }
}
