// Word tokenisation shared by the armed engine and the gibberish generator.
// A "word" is a run of letters / marks / digits, optionally joined by a single
// apostrophe between two word characters (don't, it’s). Everything else
// (spaces, punctuation, newlines, emoji) is a delimiter.

const CORE = /[\p{L}\p{M}\p{N}]/u;
const JOINER = /['’]/;

export function isCoreChar(ch) {
  return ch !== undefined && CORE.test(ch);
}

/** Returns [{start, end, text}] using UTF-16 indices (matches textarea selection). */
export function tokenize(value) {
  const out = [];
  let i = 0;
  const n = value.length;
  while (i < n) {
    if (!isCoreChar(value[i])) { i++; continue; }
    const start = i;
    while (i < n) {
      if (isCoreChar(value[i])) { i++; continue; }
      if (JOINER.test(value[i]) && isCoreChar(value[i - 1]) && isCoreChar(value[i + 1])) { i++; continue; }
      break;
    }
    out.push({ start, end: i, text: value.slice(start, i) });
  }
  return out;
}

export function isLetter(ch) {
  return /\p{L}/u.test(ch);
}
