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

import { tokenize } from './text.js';
import { makeGibberish } from './gibberish.js';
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

export class ArmedEngine {
  constructor({ sessionId, noteId = null, initialValue = '', now = () => Date.now(), guesser = localGuess } = {}) {
    this.sessionId = sessionId || `s-${Math.random().toString(36).slice(2, 10)}`;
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
    const diff = { start: synced.value.length, end: synced.value.length, removedIds: new Set() };
    this.#commitPass(synced, diff, mode);
    this.raw = null;
    this.#reconcile();
    this.state = mode === 'done' ? 'final' : 'paused';
    if (mode === 'done') this.finalizedAt = this.now();
    this.updatedAt = this.now();
    return synced;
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
        if (fullyOne && this.words.get(captured[0]).shown === w.text) continue;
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
      late.shown = makeGibberish(observed, { typed: late.typed, seed: `${this.sessionId}:${late.id}:late`, isWord: isKnownWord });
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
    const shown = makeGibberish(observed, { typed, seed: `${this.sessionId}:${id}`, isWord: isKnownWord });
    let guess = null;
    if ((status === STATUS.UNRESOLVED || status === STATUS.UNTRACED) && this.guesser) {
      guess = this.guesser(observed) || null;
    }
    const delimiter = out.value.slice(w.end, w.end + 1) || null;
    this.words.set(id, {
      id, observed, typed, shown, status, reason, guess,
      committedBy: mode === 'delimiter' ? 'delimiter' : mode,
      delimiter: mode === 'delimiter' ? delimiter : null,
      capturedAt: this.now(), removed: false, edited: false,
      start: w.start, capturedEvent: this.eventCount,
    });
    this.#replace(out, w.start, w.end, shown);
    for (let i = w.start; i < w.end; i++) this.mask[i] = id;
    if (this.raw && this.raw.start === w.start) this.raw = null;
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
    rec.shown = w.text;
    for (const id of rest) {
      const other = this.words.get(id);
      other.status = STATUS.UNRESOLVED; other.reason = 'merged'; other.mergedInto = first; other.removed = true;
    }
    for (let i = w.start; i < w.end; i++) this.mask[i] = first;
  }

  #replace(out, start, end, text) {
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

  /** Rebuilds the note with observed words in place of the visible gibberish. */
  #shadow(mode) {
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

  snapshot() {
    const words = this.orderedWords().map((r, index) => ({ index, ...r }));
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
      shownText: this.prev,
      peekText: this.#shadow('peek'),
      lastWord: last ? { observed: last.observed, status: last.status, guess: last.guess } : null,
      words,
      discardedWords: [...this.words.values()].filter(r => r.removed).length,
    };
  }
}
