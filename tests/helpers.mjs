import { ArmedEngine } from '../src/armed-engine.js';

export class MemoryStorage {
  constructor() { this.map = new Map(); }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
  setItem(k, v) { this.map.set(k, String(v)); }
  removeItem(k) { this.map.delete(k); }
  get length() { return this.map.size; }
  key(i) { return [...this.map.keys()][i] ?? null; }
}

/**
 * Minimal simulated textarea that applies edits the way the native editor
 * would, then feeds the engine like app.js does (beforeinput → mutate → input).
 */
export class FakeEditor {
  constructor(opts = {}) {
    this.value = opts.initialValue || '';
    this.caret = this.value.length;
    this.engine = new ArmedEngine({ sessionId: 'test', now: () => 1000, ...opts });
  }
  #fire(inputType, data, mutate, isComposing = false) {
    this.engine.beforeInput({ inputType, data });
    mutate();
    const out = this.engine.input({ value: this.value, selectionStart: this.caret, selectionEnd: this.caret, inputType, data, isComposing });
    this.value = out.value; // app applies replacements to the textarea
    return out;
  }
  key(ch) {
    return this.#fire('insertText', ch, () => {
      this.value = this.value.slice(0, this.caret) + ch + this.value.slice(this.caret);
      this.caret += ch.length;
    });
  }
  type(str) { for (const ch of str) this.key(ch); }
  backspace() {
    return this.#fire('deleteContentBackward', null, () => {
      if (!this.caret) return;
      this.value = this.value.slice(0, this.caret - 1) + this.value.slice(this.caret);
      this.caret--;
    });
  }
  /** Native replacement of [start,end) (autocorrect / suggestion tap). */
  replace(start, end, text, inputType = 'insertReplacementText') {
    return this.#fire(inputType, inputType === 'insertReplacementText' ? null : text, () => {
      const delta = text.length - (end - start);
      this.value = this.value.slice(0, start) + text + this.value.slice(end);
      if (this.caret >= end) this.caret += delta;
    });
  }
  /** One event that swaps the current word and inserts a delimiter. */
  autocorrectWithDelimiter(word, delim = ' ') {
    return this.#fire('insertText', delim, () => {
      const before = this.value.slice(0, this.caret);
      const m = before.match(/[\p{L}'’]+$/u);
      const start = m ? this.caret - m[0].length : this.caret;
      this.value = this.value.slice(0, start) + word + delim + this.value.slice(this.caret);
      this.caret = start + word.length + delim.length;
    });
  }
  paste(text) {
    return this.#fire('insertFromPaste', null, () => {
      this.value = this.value.slice(0, this.caret) + text + this.value.slice(this.caret);
      this.caret += text.length;
    });
  }
  compose(steps) {
    this.engine.compositionStart();
    const start = this.caret;
    let cur = '';
    for (const s of steps) {
      this.#fire('insertCompositionText', s, () => {
        this.value = this.value.slice(0, start) + s + this.value.slice(start + cur.length);
        cur = s; this.caret = start + s.length;
      }, true);
    }
    this.engine.compositionEnd();
    return this.sync();
  }
  sync() {
    const out = this.engine.sync({ value: this.value, selectionStart: this.caret, selectionEnd: this.caret });
    this.value = out.value; return out;
  }
  done(mode = 'done') {
    const out = this.engine.finalize({ value: this.value, selectionStart: this.caret, selectionEnd: this.caret, mode });
    this.value = out.value; return out;
  }
  snap() { return this.engine.snapshot(); }
}
