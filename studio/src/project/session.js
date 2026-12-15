// One local slot. A sample or a newly imported project does not own it.
// A different tab can take ownership; compare before every write.
export const DRAFT_KEY = 'taas.studio.draft.v1';

export function createSession(storage) {
  let owned = null;
  let previous;
  let opened;
  let exported;
  let requested = false;
  let stored = null;
  let available = true;
  let reason = '';

  function read() {
    try {
      stored = storage().getItem(DRAFT_KEY);
      available = true;
    } catch {
      available = false;
    }
  }

  function state() {
    const different = stored !== null && stored !== owned;
    // Changed since the last download request is not the same as protected
    // against loss. A download request cannot attest to a file on disk.
    const changed = previous !== exported;
    const dirty = previous !== opened && (previous === null || previous !== owned || owned !== stored);
    return {
      continue: different && available,
      replace: different && dirty && !!previous && available,
      dirty, changed, requested: requested && !changed,
      message: reason || (!available ? 'draftUnavailable' :
        different && dirty ? 'draftProtected' : owned && !different ? 'draftSaved' : ''),
    };
  }

  function start(text, restoredDraft) {
    read();
    // Continue may upgrade the game catalogue in memory. Keep the old
    // bytes until the next real edit, and never claim another tab’s draft.
    owned = text === stored || restoredDraft === stored ? stored : null;
    previous = opened = exported = text;
    requested = false;
    reason = '';
    return state();
  }

  function change(text, replace = false) {
    if (text === previous && !replace) { read(); return state(); }
    previous = text;
    reason = '';
    read();
    if (text === null) {
      reason = 'draftUnsupported';
    } else if (available && (replace || stored === null || stored === owned || stored === text)) {
      try {
        if (stored !== text) storage().setItem(DRAFT_KEY, text);
        owned = stored = text;
      } catch {
        reason = 'draftUnavailable';
      }
    }
    return state();
  }

  return {
    start, change, state,
    current() { read(); return available ? stored : null; },
    downloaded(text) { exported = text; requested = true; return state(); },
  };
}
