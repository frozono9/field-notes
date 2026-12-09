// Ordinary notes. Only the visible note text lives here; armed-session data is
// stored under a different key by capture-store.js and is never indexed here.

export const NOTES_KEY = 'fieldnotes.notes.v1';
export const TRASH_DAYS = 30;
const DAY = 86400000;

const uid = () => `n-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export function noteTitle(body) {
  const line = String(body || '').split('\n').find(l => l.trim());
  return line ? line.trim().slice(0, 120) : 'New Note';
}

export function notePreview(body) {
  const lines = String(body || '').split('\n').filter(l => l.trim());
  return lines.slice(1).join(' ').trim().slice(0, 160);
}

export function createNotesStore(storage, { now = () => Date.now() } = {}) {
  let notes = load();

  function load() {
    try {
      const raw = storage.getItem(NOTES_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter(n => n && typeof n.id === 'string') : [];
    } catch { return []; }
  }
  function persist() {
    try { storage.setItem(NOTES_KEY, JSON.stringify(notes)); return true; } catch { return false; }
  }
  const byRecent = (a, b) => b.updatedAt - a.updatedAt;

  const api = {
    reload() { notes = load(); return api; },
    all() { return notes.slice(); },
    list() { return notes.filter(n => !n.deletedAt).sort(byRecent); },
    trash() { return notes.filter(n => n.deletedAt).sort((a, b) => b.deletedAt - a.deletedAt); },
    get(id) { return notes.find(n => n.id === id) || null; },
    create(body = '') {
      const t = now();
      const note = { id: uid(), body, createdAt: t, updatedAt: t, pinned: false, deletedAt: null };
      notes.push(note);
      persist();
      return note;
    },
    update(id, patch) {
      const n = api.get(id);
      if (!n) return null;
      let changed = false;
      if (patch.body !== undefined && patch.body !== n.body) { n.body = patch.body; changed = true; delete n.sample; }
      if (patch.pinned !== undefined && patch.pinned !== n.pinned) n.pinned = !!patch.pinned;
      if (changed) n.updatedAt = now();
      persist();
      return n;
    },
    /** Moves to Recently Deleted. */
    remove(id) {
      const n = api.get(id);
      if (!n) return null;
      n.deletedAt = now(); n.pinned = false;
      persist();
      return n;
    },
    restore(id) {
      const n = api.get(id);
      if (!n) return null;
      n.deletedAt = null;
      persist();
      return n;
    },
    destroy(id) {
      const before = notes.length;
      notes = notes.filter(n => n.id !== id);
      persist();
      return notes.length !== before;
    },
    /** Drops empty notes (e.g. opened New Note and backed out) and expired trash. */
    tidy(exceptId = null) {
      const t = now();
      notes = notes.filter(n => n.id === exceptId || (n.body.trim() && !(n.deletedAt && t - n.deletedAt > TRASH_DAYS * DAY)));
      persist();
    },
    search(q) {
      const terms = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
      const live = api.list();
      if (!terms.length) return live;
      return live.filter(n => {
        const hay = n.body.toLowerCase();
        return terms.every(t => hay.includes(t));
      });
    },
    /** Sample notes (Settings → Sample Notes): tagged so they can be removed again. */
    hasSamples() { return notes.some(n => n.sample); },
    addSamples(list) {
      if (api.hasSamples()) return 0;
      for (const s of list) notes.push({ id: uid(), body: s.body, createdAt: s.createdAt, updatedAt: s.updatedAt, pinned: !!s.pinned, deletedAt: null, sample: true });
      persist();
      return list.length;
    },
    /** Removes untouched sample notes, wherever they are (list or trash). Edited ones are kept. */
    removeSamples() {
      const before = notes.length;
      notes = notes.filter(n => !n.sample);
      persist();
      return before - notes.length;
    },
    exportJSON() {
      return JSON.stringify({ app: 'field-notes', version: 1, exportedAt: now(), notes: api.list().filter(n => !n.sample) }, null, 2);
    },
    importJSON(text) {
      const data = JSON.parse(text);
      const list = Array.isArray(data) ? data : data.notes;
      if (!Array.isArray(list)) throw new Error('No notes found in file');
      let added = 0;
      for (const n of list) {
        if (!n || typeof n.body !== 'string') continue;
        if (n.id && api.get(n.id)) continue;
        const t = now();
        notes.push({
          id: typeof n.id === 'string' ? n.id : uid(), body: n.body,
          createdAt: Number(n.createdAt) || t, updatedAt: Number(n.updatedAt) || t,
          pinned: !!n.pinned, deletedAt: null,
        });
        added++;
      }
      persist();
      return added;
    },
  };
  return api;
}

/** iOS-style section for the list. */
export function sectionFor(ts, nowTs = Date.now()) {
  const d = new Date(ts), n = new Date(nowTs);
  const startOfToday = new Date(n.getFullYear(), n.getMonth(), n.getDate()).getTime();
  if (ts >= startOfToday) return 'Today';
  if (ts >= startOfToday - DAY) return 'Yesterday';
  if (ts >= startOfToday - 7 * DAY) return 'Previous 7 Days';
  if (ts >= startOfToday - 30 * DAY) return 'Previous 30 Days';
  if (d.getFullYear() === n.getFullYear()) return d.toLocaleString(undefined, { month: 'long' });
  return String(d.getFullYear());
}
