// On-device persistence for armed sessions. Separate from notes; captures are never searched, exported
// with notes, or sent anywhere. The editor can show a momentary peek.
//
// Integration contract (same-origin code only):
//   localStorage['fieldnotes.capture.latest.v1']  -> JSON snapshot (see README)
//   localStorage['fieldnotes.capture.history.v1'] -> JSON array, newest first, max 20
//   window.fieldNotesCapture.latest() / .history() / .clear()

export const CAPTURE_KEYS = Object.freeze({
  latest: 'fieldnotes.capture.latest.v1',
  history: 'fieldnotes.capture.history.v1',
});
export const HISTORY_LIMIT = 20;

export function createCaptureStore(storage) {
  const read = (key, fallback) => {
    try { const v = storage.getItem(key); return v ? JSON.parse(v) : fallback; } catch { return fallback; }
  };
  const write = (key, v) => { try { storage.setItem(key, JSON.stringify(v)); return true; } catch { return false; } };

  return {
    save(snapshot) {
      write(CAPTURE_KEYS.latest, snapshot);
      const hist = read(CAPTURE_KEYS.history, []).filter(s => s && s.sessionId !== snapshot.sessionId);
      hist.unshift(snapshot);
      write(CAPTURE_KEYS.history, hist.slice(0, HISTORY_LIMIT));
    },
    latest() { return read(CAPTURE_KEYS.latest, null); },
    history() { return read(CAPTURE_KEYS.history, []); },
    count() { return read(CAPTURE_KEYS.history, []).length; },
    /** Marks a session that was still open when the app was closed/reloaded. */
    markInterrupted() {
      const latest = read(CAPTURE_KEYS.latest, null);
      if (latest && (latest.state === 'armed' || latest.state === 'paused')) {
        this.save({ ...latest, state: 'interrupted' });
      }
    },
    clear() {
      try { storage.removeItem(CAPTURE_KEYS.latest); storage.removeItem(CAPTURE_KEYS.history); } catch { /* ignore */ }
    },
  };
}
