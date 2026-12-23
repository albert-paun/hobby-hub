// The frontend's copy of journal.json (sessions, Built, extras, goals).
// Loaded once; refreshed shortly after a work event the frontend caused.
// When it cannot be read, everything sees an empty journal, so no view
// fails because of it.
import { api, type Journal, type Session } from "./api";

export const REFRESH_DEBOUNCE_MS = 300;

export function emptyJournal(): Journal {
  return {
    version: 1,
    created: 0,
    backfill_label: "",
    sessions: [],
    built: [],
    extras: {},
    goals: {},
    skill_floor: {},
    outputs: {},
    surprise: { since: 0 },
    seen: { recap_session: null, months: [], pause_answered: null, evening_offer: false },
  };
}
function session(s: Partial<Session>): Session {
  return {
    start: 0,
    end: 0,
    active_min: 0,
    active_by: {},
    steps: {},
    checks: 0,
    pages: [],
    finished: [],
    writing: [],
    built: [],
    extras: [],
    extras_done: [],
    ...s,
  };
}
/** Every field present, whatever the backend or a test sent. */
export function normaliseJournal(j: Partial<Journal> | null | undefined): Journal {
  const e = emptyJournal();
  if (!j || typeof j !== "object") return e;
  return {
    ...e,
    ...j,
    sessions: (j.sessions ?? []).map(session),
    built: j.built ?? [],
    extras: j.extras ?? {},
    goals: j.goals ?? {},
    skill_floor: j.skill_floor ?? {},
    outputs: j.outputs ?? {},
    surprise: { ...e.surprise, ...(j.surprise ?? {}) },
    seen: { ...e.seen, ...(j.seen ?? {}) },
  };
}

let data: Journal = emptyJournal();
let loading: Promise<Journal> | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<(j: Journal) => void>();

const keep = (j: Journal): Journal => {
  data = normaliseJournal(j);
  for (const cb of listeners) cb(data);
  return data;
};

export const journal = {
  /** Loads once per app start; a failure is an empty journal. */
  load(): Promise<Journal> {
    loading ??= api
      .journalGet()
      .then(keep)
      .catch(() => data);
    return loading;
  },
  get(): Journal {
    return data;
  },
  /**
   * Reads journal.json now, for pages that show the log (Home, Progress, a
   * month), so they never show a stale week. A failure keeps what is held.
   */
  fresh(): Promise<Journal> {
    const read = api
      .journalGet()
      .then(keep)
      .catch(() => data);
    loading ??= read;
    return read;
  },
  /** Takes the view a journal command returned. */
  set(j: Journal): Journal {
    return keep(j);
  },
  /** Reads journal.json again 300 ms after the last call. */
  refreshSoon(): void {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      void api
        .journalGet()
        .then(keep)
        .catch(() => {});
    }, REFRESH_DEBOUNCE_MS);
  },
  /** Called with the new journal after each load, set or refresh. */
  onChange(cb: (j: Journal) => void): () => void {
    listeners.add(cb);
    return () => listeners.delete(cb);
  },
};

/** Forget everything; tests only. */
export function resetJournalForTests(): void {
  data = emptyJournal();
  loading = null;
  if (timer) clearTimeout(timer);
  timer = null;
  listeners.clear();
}
