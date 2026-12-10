# Notes

An offline, installable iPhone notes PWA with an optional **armed note** for a one-phone typing effect. It is plain static files with no build step and no dependencies, and every path is relative, so it can be served from any GitHub Pages sub-path.

The interface follows iOS Notes: system colours and font, inset grouped lists, the yellow accent, a bold Title first line, and the Notes toolbars. The editor is a plain-text contenteditable whose first line is the Title (::first-line), so iOS draws its caret, selection and highlights on the real layout. Armed notes turn off the keyboard's autocorrect and QuickType suggestions so the suggestion bar never shows the real word; the app's own offline correction runs at the pause instead.

## Normal use
- Notes are listed under Pinned / Today / Yesterday / Previous 7 Days / Previous 30 Days / month / year. Live search covers visible note text only.
- New Note is the compose button. Text autosaves (debounced, plus on blur and when the app is backgrounded). Empty notes are discarded when you leave them.
- Swipe a row left to delete it (a full swipe deletes at once) or right to pin it. The editor's **⋯** menu has Pin, Settings and Delete.
- Deleted notes go to **Folders → Recently Deleted** for 30 days, with Recover and Delete Permanently. Undo is also offered in a toast.
- **⋯ → Settings** (in the note list or the editor) has text size, Export / Import (JSON backup of notes only) and the performer controls.
- **Settings → Sample Notes** (on/off) fills the list with 15 everyday notes dated from today back five months (two pinned) so the app looks used. Turning it off removes them, including any in Recently Deleted; a sample you edited becomes yours and stays. Samples are never exported.
- Everything is stored in `localStorage` on the device. The app makes no network requests beyond loading its own files.

## Performing
1. **Set up (performer).** Use either method:
   - **⋯ → Settings → Start Armed Note**, or
   - enable **Long-Press New Note to Arm** once, then long-press the compose button (about 0.65 s) anywhere.

   Either way, a blank note opens that looks like any new note. **Performer's cue:** an armed note's date stamp has no "at" (`9 December 2026 19:04` instead of `9 December 2026 at 19:04`).
2. **Hand off.** Give the phone over with the keyboard up, or let the spectator tap the page. They type normally on the real iOS keyboard. Autocorrect, QuickType suggestions, dictation and other languages' input all work natively. No space or return is needed.
3. **Spectator finishes** by tapping **Done** (top right). Done also covers a last word with no space. Tapping **‹ Notes**, Share, Delete or compose also finishes the session. Dismissing the keyboard any other way keeps the session armed (paused), in case they carry on typing.
4. **Scramble on pause.** While they type, the letters show exactly as typed. Space and return do not scramble. After a pause in typing set by **Settings → Scramble After** (0.3–3 s, default 0.5 s), and immediately on Done, Share or keyboard dismissal, everything they typed so far is first autocorrected (offline, see Peek) and then turned into a realistic mistype of the corrected word (when it has the same length): each letter has a 67% chance of slipping to a key touching it on the keyboard (at least one always does, never all of them), keeping length, case and punctuation, and never forming a real word. A native replacement of already-scrambled text (autocorrect landing late) stays scrambled. The real text area keeps their real text underneath, transparent, so the keyboard's autocorrect, suggestions and selection work on what they actually typed. The disguise is written into the note only on Done. The saved note, the list, previews, search and Share contain only the gibberish. Ordinary notes are never touched.
5. **Peek.** While the spectator is still typing or after Done, press and hold the **Share** icon in the header for a little under half a second. Keyboard-committed words appear while you hold. The word still being typed stays scrambled. Releasing immediately restores the scrambled version. A short tap on Share finishes the session and shares only the visible scrambled note. The **⋯** button opens the note menu. Words without a resolved keyboard value stay scrambled. The peek also works when reopening a saved performance note, provided its text matches the captured version.

**Peek (hold Share).** Each scrambled word is shown as the keyboard committed it when iOS changed it (they pressed space and autocorrect fired). Otherwise it is shown as the offline correction: a keyboard-distance and word-frequency match against a bundled ~31,000-word English dictionary (`src/words.js`), e.g. "terrscr" → "terrace", "wrld" → "world". iOS only applies autocorrect at a space or punctuation, and a web page cannot read the keyboard's pending suggestion, so with no space the correction comes from this dictionary. Words not close to any dictionary word are shown as typed.

**Peek (Delete).** With the cursor at the end of a scrambled word, the first Delete deletes nothing: the word is drawn as the corrected word instead. The next Delete restores the scramble and removes one character, and so on. Each word reveals once, so deleting back into the previous word reveals that one too. Works while armed and after Done (as long as the note has only been shortened from the end since).

**Peek (Word in Date).** A set time after each scramble (**Date Changes After**, default 2 s), the month in the date above the note becomes the corrected word, capitalised: `10 December 2026 11:10` → `10 Building 2026 11:10`. After **Date Changes Back After** (default 3 s) it goes back to the month. With several words, it uses the last scrambled one. Typing again before it fires cancels it, and the next scramble schedules a new one. It also fires after Done.

**Peek settings** (⋯ → Settings → Peeks): Hold Share, First Delete and Word in Date each have an on/off switch (all on by default), plus the two Word in Date timings.

## How capture works (and its limits)
The engine (`src/armed-engine.js`) is DOM-free. After every native `input` event (and after `compositionend` or Done) it diffs the real textarea value and keeps a per-character map of which words it has already captured. The app runs it with `deferRewrite: true`: the engine never rewrites the textarea while the session is live. `display()` returns the decoy that `#editor-decoy` draws over the transparent textarea, and `finalize({mode:'done'})` returns that same decoy as the one write into the real value.
- A word is captured only once a committed delimiter follows it (space, punctuation, newline) and the caret has left it, or at Done/blur. IME composition is never touched mid-composition.
- `typed` is the last keystroke-level snapshot of that word. Single-character `insertText` and deletions count as keystrokes. Replacement events (`insertReplacementText`, multi-character inserts, paste) do not, so an autocorrect swap shows up as a difference.
- These iOS-style orderings all work: replacement first and then the space; replacement and space in one event; and space first with the swap immediately after.
- Statuses are conservative:

| status | meaning |
|---|---|
| `changed-at-commit` | The editor value differed from the typed trace when it was committed. This looks like native autocorrect or a suggestion, but it is an observation, not a guarantee of cause. |
| `unchanged-at-commit` | Committed by a delimiter exactly as typed. |
| `untraced` | Appeared without keystrokes (paste, dictation, tapping a prediction), so a correction can't be determined. |
| `unresolved` | Never committed by the keyboard (Done or blur with no delimiter), edited after capture, or merged with another word. |

- Raw or guessed text is never labelled as a confirmed correction. An optional **local offline fallback** (`src/fallback.js`) works only on `unresolved`/`untraced` words: a keyboard-weighted nearest match against a small common-word list. It contains no hand-written typo mappings. Its result is stored only in `word.guess` as `{word, distance, source: "local-fallback", confirmed: false}` and is never written into `text`/`resolvedText`.
- Text that was already in the note when it was armed is never modified.
- Reloading or killing the app mid-session ends it. The stored snapshot is marked `interrupted`. The note keeps only the last autosaved decoy.
- Not yet verified on a physical iPhone. Desktop tests cannot reproduce iOS autocorrect, so rehearse on the actual phone, iOS version and keyboard settings you'll perform with.

## Integration API (on-device only)
| key / API | content |
|---|---|
| `localStorage['fieldnotes.capture.latest.v1']` | Latest session snapshot (JSON) |
| `localStorage['fieldnotes.capture.history.v1']` | Array of snapshots, newest first, max 20 |
| `window.fieldNotesCapture.latest()` / `.history()` / `.clear()` | Same data, for same-origin code |

Snapshot shape:
```jsonc
{
  "schema": "field-notes.capture", "version": 1,
  "sessionId": "s-…", "noteId": "n-…",
  "state": "armed | paused | final | interrupted",
  "startedAt": 0, "updatedAt": 0, "finalizedAt": 0,
  "text": "my terrace wrld",          // editor values as captured (in-progress text as typed)
  "resolvedText": "my terrace [?]",   // only delimiter-committed words; others "[?]"
  "shownText": "ny tetwsxe wfxb",   // matches the visible note after finalization
  "peekText": "my terrace wfxb",   // resolved words appear temporarily while held
  "correctedText": "my terrace world", // what was meant: keyboard correction, else offline correction
  "lastWord": { "observed": "wrld", "corrected": "world", "status": "unresolved", "guess": { "word": "world", "confirmed": false, "source": "local-fallback", "distance": 1 } },
  "words": [{ "index": 0, "observed": "terrace", "typed": "terrscr", "shown": "tetwsxe",
              "status": "changed-at-commit", "reason": "delimiter", "committedBy": "delimiter",
              "delimiter": " ", "guess": null, "capturedAt": 0 }],
  "discardedWords": 0
}
```
Other keys: notes are under `fieldnotes.notes.v1` and prefs under `fieldnotes.prefs.v1`. Notes export never includes captures. Settings → Clear Stored Sessions wipes both capture keys.

## Install on iPhone
Serve over HTTPS (GitHub Pages works). Open the URL in Safari, then Share → **Add to Home Screen**. Enable **Open as Web App**, tap **Add**, and launch it from the icon. A home-screen app has its own storage, separate from Safari tabs, so arm and perform inside the installed app. Open it once while online so the service worker caches everything. After that it works in Airplane Mode.

Deploying an update: change `CACHE_VERSION` in `sw.js`. Installed copies pick up the new version on the next launch or the one after.

## Test
```sh
npm test                 # node --test tests/*.test.mjs  (Node 20+; no dependencies)
npm run serve            # python3 -m http.server 8080 → http://localhost:8080/
```
- `tests/armed-idle.test.mjs`: the app's mode. Visible while typing, no scramble on Space/Enter, scramble on pause, peek with keyboard correction or offline guess, late autocorrect stays scrambled, Done without a pause, pre-existing text.
- `tests/armed-overlay.test.mjs`: overlay mode without idle scrambling (disguise from the first keystroke), autocorrect orderings on the untouched real value, Done, blur, edited words, leak check, app/Share wiring and the cache version.
- `tests/armed-engine.test.mjs`: the autocorrect orderings, Done without a space, blur, IME, paste, delete/edit, the double-space period, pre-existing text, and a leak check.
- `tests/gibberish.test.mjs`: same length, ≥50–60 % different, not a real word, case and apostrophes kept, deterministic, and the fallback is unconfirmed with no baked mappings.
- `tests/stores.test.mjs`: notes CRUD, search, pin, trash, import/export, separate capture keys, and an end-to-end check that no captured text appears in notes or search.
- `tests/service-worker.test.mjs`: the SW in a VM sandbox. Precache, offline navigation and assets, cross-origin ignored, old caches cleaned.
- `tests/static.test.mjs`: relative paths, everything precached, manifest, the textarea's autocorrect attributes, no network APIs or remote URLs in app code, hidden peek markup.
- Optional browser smoke test (real DOM in desktop Chrome, iPhone viewport). It includes an armed run with touch taps: one word typed and no Space, a held Share peek while typing, a blur that pauses, a Done tap, a held peek after Done, a short-tap Share, a second note finished by Share, and an offline reload through the service worker:
  `PUPPETEER_CORE=/path/to/node_modules/puppeteer-core node scripts/smoke-browser.mjs` (optional `CHROME=` path to the browser binary).

`node scripts/make-icons.mjs` regenerates the icons.
