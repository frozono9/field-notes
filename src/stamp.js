// Date stamp shown above a note, and the "word in the date" peek.
import { tokenize } from './text.js';

/** "10 December 2026 at 11:10" (armed: no "at"). With `month`, that word
 * replaces the month name: "10 Building 2026 11:10". Locale order is kept. */
export function stampText(ts, isArmed, month = null, locale = undefined) {
  const d = new Date(ts);
  const parts = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric' }).formatToParts(d);
  const date = parts.map(p => (p.type === 'month' && month ? month : p.value)).join('');
  const time = d.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
  return isArmed ? `${date} ${time}` : `${date} at ${time}`;
}

/** The word to put in the date: the last word the peek reveals (the corrected
 * word behind the most recent scramble), capitalised like a month name. */
export function dateWord(snapshot) {
  if (!snapshot || typeof snapshot.peekText !== 'string') return null;
  const shown = tokenize(snapshot.shownText || '');
  const meant = tokenize(snapshot.peekText);
  let word = null;
  for (let i = meant.length - 1; i >= 0 && !word; i--) {
    if (!shown[i] || shown[i].text !== meant[i].text) word = meant[i].text;
  }
  if (!word) return null;
  return word.charAt(0).toLocaleUpperCase() + word.slice(1);
}
