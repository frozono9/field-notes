// Gives a contenteditable="plaintext-only" element the small part of the
// <textarea> API the app uses (value, selectionStart/End, setSelectionRange,
// setRangeText). A contenteditable can style its first line as the Notes
// Title with ::first-line, so iOS draws its caret, selection, loupe and
// autocorrect highlight on the same layout the note is shown with.
//
// WebKit stores line breaks as "\n" text (white-space: pre-wrap). When the
// text ends with a line break it keeps one extra "\n" so the empty last line
// renders; that placeholder is not part of the value.

export function plainEditor(el) {
  let saved = { start: 0, end: 0 }; // selection while the editor is not focused

  const nodeLen = n => (n.nodeType === Node.TEXT_NODE ? n.data.length : n.nodeName === 'BR' ? 1 : n.textContent.length);
  const raw = () => {
    let s = '';
    for (const n of el.childNodes) s += n.nodeType === Node.TEXT_NODE ? n.data : n.nodeName === 'BR' ? '\n' : n.textContent;
    return s;
  };
  const read = () => {
    const r = raw();
    return r.endsWith('\n') ? r.slice(0, -1) : r;
  };
  const write = v => {
    el.textContent = v.endsWith('\n') ? `${v}\n` : v;
  };

  /** DOM point → text offset. */
  const toOffset = (node, offset) => {
    if (node === el) {
      let o = 0;
      for (let i = 0; i < offset && i < el.childNodes.length; i++) o += nodeLen(el.childNodes[i]);
      return o;
    }
    let o = 0;
    for (const n of el.childNodes) {
      if (n === node || n.contains(node)) {
        return o + (n.nodeType === Node.TEXT_NODE ? offset : node.nodeType === Node.TEXT_NODE ? offset : Math.min(offset, nodeLen(n)));
      }
      o += nodeLen(n);
    }
    return o;
  };
  /** Text offset → DOM point. */
  const toPoint = off => {
    let o = 0;
    for (let i = 0; i < el.childNodes.length; i++) {
      const n = el.childNodes[i];
      const len = nodeLen(n);
      if (n.nodeType === Node.TEXT_NODE && off <= o + len) return { node: n, offset: off - o };
      if (n.nodeType !== Node.TEXT_NODE && off <= o) return { node: el, offset: i };
      o += len;
    }
    return { node: el, offset: el.childNodes.length };
  };
  const live = () => {
    const sel = document.getSelection();
    if (!sel || !sel.rangeCount || document.activeElement !== el) return null;
    const r = sel.getRangeAt(0);
    if (!el.contains(r.startContainer)) return null;
    const max = read().length;
    return {
      start: Math.min(toOffset(r.startContainer, r.startOffset), max),
      end: Math.min(toOffset(r.endContainer, r.endOffset), max),
    };
  };
  const current = () => {
    const s = live();
    if (s) saved = s;
    const max = read().length;
    return { start: Math.min(saved.start, max), end: Math.min(saved.end, max) };
  };
  const apply = (start, end) => {
    const max = read().length;
    start = Math.max(0, Math.min(start, max));
    end = Math.max(start, Math.min(end, max));
    saved = { start, end };
    if (document.activeElement !== el) return;
    const sel = document.getSelection();
    const a = toPoint(start), b = toPoint(end);
    const range = document.createRange();
    range.setStart(a.node, a.offset);
    range.setEnd(b.node, b.offset);
    sel.removeAllRanges();
    sel.addRange(range);
  };

  Object.defineProperties(el, {
    value: { get: read, set: v => { write(String(v)); saved = { start: Math.min(saved.start, read().length), end: Math.min(saved.end, read().length) }; }, configurable: true },
    selectionStart: { get: () => current().start, configurable: true },
    selectionEnd: { get: () => current().end, configurable: true },
    setSelectionRange: { value: (s, e = s) => apply(s, e), configurable: true },
    setRangeText: {
      value: (text, start = current().start, end = current().end) => {
        const v = read();
        const caret = current();
        write(v.slice(0, start) + text + v.slice(end));
        const delta = text.length - (end - start);
        const fix = p => (p >= end ? p + delta : p > start ? start : p);
        apply(fix(caret.start), fix(caret.end));
      },
      configurable: true,
    },
  });
  /** Some engines wrap new lines in <div>s (e.g. Chrome for multi-line
   * insertText). Flatten to plain "\n" text, keeping the caret. */
  const flatten = () => {
    const els = [...el.childNodes].filter(n => n.nodeType === Node.ELEMENT_NODE);
    if (!els.length || (els.length === 1 && els[0].nodeName === 'BR' && el.lastChild === els[0])) return;
    const sel = document.getSelection();
    const r = sel && sel.rangeCount ? sel.getRangeAt(0) : null;
    const out = { s: '', caret: null };
    const walk = node => {
      node.childNodes.forEach((c, i) => {
        if (r && node === r.endContainer && i === r.endOffset) out.caret = out.s.length;
        if (c.nodeType === Node.TEXT_NODE) {
          if (r && c === r.endContainer) out.caret = out.s.length + r.endOffset;
          out.s += c.data;
        } else if (c.nodeName === 'BR') {
          out.s += '\n';
        } else {
          if (out.s.length && !out.s.endsWith('\n')) out.s += '\n';
          walk(c);
        }
      });
      if (r && node === r.endContainer && r.endOffset >= node.childNodes.length && out.caret == null) out.caret = out.s.length;
    };
    walk(el);
    const v = out.s.endsWith('\n') && el.lastChild?.nodeName === 'BR' ? out.s.slice(0, -1) : out.s;
    write(v);
    const c = Math.min(out.caret ?? v.length, v.length);
    apply(c, c);
  };
  el.addEventListener('input', flatten);
  document.addEventListener('selectionchange', () => { const s = live(); if (s) saved = s; });
  return el;
}
