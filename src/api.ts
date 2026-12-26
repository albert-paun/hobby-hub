// Typed wrappers over the Tauri commands in src-tauri/src/commands.rs.
import { Channel, invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";

declare global {
  interface Window {
    __hhSmokeQuits?: { at: number }[];
    __hhSmokeRealQuit?: boolean;
  }
}
export type SectionId = "coding" | "puzzles" | "homelab" | "nand2tetris" | "geolocation" | "repair" | "opensource";

/** A boxed list at the top of a section, such as safety rules. */
export interface Notice {
  title: string;
  items: string[];
}

export interface SectionInfo {
  id: SectionId;
  title: string;
  blurb: string;
  notice?: Notice | null;
}

export interface Link {
  label: string;
  url: string;
}

export type SetupStep =
  | { kind: "require_tool"; tool: string; check: string[]; install?: string[] | null; install_note?: string | null }
  | { kind: "scaffold" }
  | { kind: "run"; label: string; argv: string[]; skip_if_exists?: string | null };

export type Level = "beginner" | "uses-python" | "uses-sql";
export const LEVEL_LABELS: Record<Level, string> = {
  beginner: "Beginner",
  "uses-python": "Uses some Python",
  "uses-sql": "Uses some SQL",
};
/** catalog::ExitExpect */
export type ExitExpect = "success" | "failure";
/** catalog::Expect: what a check's output must show. */
export interface Expect {
  exit?: ExitExpect | null;
  stdout_has?: string[];
  stdout_any?: string[];
  stdout_lacks?: string[];
  stdout_lines?: string[] | null;
  stdout_regex?: string | null;
  output_has?: string[];
  /** check.py's PASS/FAIL report. */
  report?: boolean;
}
/** catalog::StepCheck: run by the backend from the embedded catalog, never sent from here. */
export interface StepCheck {
  argv: string[];
  stdin?: string | null;
  timeout_secs?: number | null;
  expect: Expect;
  hint: string;
  /** What is checked, in plain words. */
  label?: string | null;
  /** Sub-folder of the activity folder it runs in; else the activity's project_dir. */
  dir?: string | null;
}
export interface GuideStep {
  text: string;
  command: string | null;
  new_terminal: boolean;
  /** Page (and #anchor) the Lesson shows under this step. */
  read?: string | null;
  /** Last bundled page of the range this step covers, from read's page on. */
  read_to?: string | null;
  /** Gives the step a Check button. */
  check?: StepCheck | null;
  /** What passing this step's check makes for the Built shelf. */
  built?: BuiltSpec | null;
}
/** catalog::BuiltKind */
export type BuiltKind = "program" | "chips" | "device" | "geolocation" | "essay" | "pull_request" | "setup" | "report" | "notes" | "other";
/** catalog::Ask: what the Built card asks the learner to add. */
export type Ask = "photo" | "link";
/** catalog::Capture: what is read from the learner's folder when the thing is made. */
export interface Capture {
  file?: string | null;
  output?: boolean;
  excerpt?: string | null;
  heading?: string | null;
  files?: string[];
}
/** catalog::BuiltSpec. After load every activity has one with a title and a kind. */
export interface BuiltSpec {
  title?: string | null;
  kind?: BuiltKind | null;
  /** What the learner will have built; also the locked card's preview. */
  summary?: string | null;
  capture?: Capture | null;
  ask?: Ask | null;
  /** False for preparation (safety, a toolkit): finishing it adds nothing to Built. */
  shelf?: boolean | null;
}
/** catalog::ExtraKind */
export type ExtraKind = "bonus" | "idea" | "activity";
/** catalog::ExtraDef: a worthwhile addition revealed now and then after a step. */
export interface ExtraDef {
  id: string;
  after_step: number;
  kind: ExtraKind;
  title: string;
  text: string;
  read?: string | null;
  /** The activity an `activity` extra points at. */
  activity?: string | null;
}
/** checks::CheckItem: one expectation and how it went. */
export interface CheckItem {
  label: string;
  passed: boolean;
  expected: string;
  actual: string;
}
/** checks::CheckResult */
export interface CheckResult {
  passed: boolean;
  items: CheckItem[];
  /** Only when it failed. */
  hint: string | null;
  /** The last lines of stdout, then stderr. */
  output: string;
  exit_code: number | null;
  timed_out: boolean;
}
/** aicheck::Feedback: Claude's short feedback on a check result. */
export interface Feedback {
  text: string;
  /** True when code was removed from the reply. */
  code_removed: boolean;
}
export interface Activity {
  id: string;
  section: SectionId;
  track: string;
  title: string;
  blurb: string;
  links: Link[];
  points: number;
  unlock_points: number;
  /** Id of the activity that must be finished first. */
  after?: string | null;
  /** Folder under activities/, shared by a course; defaults to the id. */
  folder?: string | null;
  template: string | null;
  setup: SetupStep[];
  level: Level;
  time: string;
  run_command: string | null;
  open_file: string | null;
  /** Shows the Project view (the contribution course's pretend GitHub). */
  project_panel?: boolean;
  /** The bundled pages this activity covers; derived from the steps when absent. */
  reading?: ReadingRange[];
  steps: GuideStep[];
  /** What finishing it makes; filled in from the section when not authored. */
  built?: BuiltSpec | null;
  extras?: ExtraDef[];
  /** The part's title inside its course ("Understanding Ownership"); only on course parts. */
  short_title?: string | null;
  /** Sub-folder the terminal and checks start in, such as "minigrep". */
  project_dir?: string | null;
  /** Display only: activities this one goes with. */
  pairs_with?: string[];
  /** Where to go after an open-ended single. */
  keep_going?: ContinueLink[];
  /** The course id, filled in by Rust at load. src/courses.ts never reads it. */
  course?: string | null;
}
/** catalog::PartName: what a course calls its parts. */
export type PartName = "chapter" | "part" | "project";
/** catalog::ContinueLink: a web page (url) or a course in the app (course). */
export interface ContinueLink {
  label: string;
  url?: string | null;
  course?: string | null;
  /** One line under the label on the course page. */
  text?: string | null;
}
/** catalog::CourseDef: activities of one section and track, each opened by finishing the one before. */
export interface CourseDef {
  id: string;
  section: SectionId;
  track: string;
  title: string;
  blurb: string;
  part_name: PartName;
  /** Number of the first part (Nand2Tetris Part II starts at 6). */
  number_from: number;
  /** The course name inside part titles when it differs from title. */
  title_in_parts?: string | null;
  by?: string | null;
  source?: Link | null;
  /** Activity ids, in order. */
  parts: string[];
  keep_going?: ContinueLink[];
}
/** catalog::PathDef: courses of one section track in a numbered order. */
export interface PathDef {
  id: string;
  section: SectionId;
  track: string;
  blurb: string;
  /** Course ids, in order. */
  courses: string[];
  /** Courses outside the path that it assumes. */
  builds_on?: string[];
}
/** catalog::ReadingRange: bundled pages `from` to `to` of `source`, in contents order. */
export interface ReadingRange {
  source: string;
  from: string;
  to: string;
}
/** learning::PageState: where the learner is in one bundled page. */
export interface PageState {
  /** Scroll fraction, 0 to 1. */
  pos: number;
  /** Id of the last heading above the top of the view. */
  anchor: string | null;
  /** How far through that heading's section the view top is, 0 to 1. */
  anchor_offset: number;
  /** Highest scroll fraction reached; never goes down. */
  max: number;
  read: boolean;
  /** Milliseconds since 1970. */
  updated: number;
}
/** learning::ActivityState */
export interface ActivityState {
  current_step: number;
  done_steps: number[];
  visited_steps: number[];
  last_url: string | null;
  /** Where the editor was in this activity. */
  editor?: EditorAt | null;
  updated: number;
}
/** learning::EditorAt: a file relative to the activity folder and a 1-based line and column. */
export interface EditorAt {
  path: string;
  line: number;
  col: number;
}
/** learning::Learning, the contents of learning.json. Page keys are "<source>/<page>". */
export interface Learning {
  version: number;
  pages: Record<string, PageState>;
  activities: Record<string, ActivityState>;
}
/** learning::PagePatch: pos, anchor and anchor_offset replace; max and read only go up. */
export interface PagePatch {
  pos: number;
  anchor: string | null;
  anchor_offset: number;
  max: number;
  read: boolean;
}
/** learning::ActivityPatch; absent fields leave the state as it is. */
export interface ActivityPatch {
  current_step?: number | null;
  done_add?: number[];
  done_remove?: number[];
  visited_add?: number[];
  last_url?: string | null;
  /** Absent leaves it unchanged; it is never cleared. */
  editor?: EditorAt | null;
}
/** learning::Legacy: the localStorage keys from before learning.json. */
export interface LegacyLearning {
  checks: Record<string, number[]>;
  course: Record<string, string>;
}

/** One entry of a bundled course's contents. */
export interface TocEntry {
  page: string;
  title: string;
  depth: number;
  /** Chapter number for numbered mdBook chapters, e.g. "3.1". */
  number?: string | null;
  /** Words on the page, for the reading estimate. */
  words?: number;
}
/** A course text bundled into the app (src-tauri/content/<id>/manifest.json). */
export interface CourseManifest {
  id: string;
  title: string;
  short_title: string;
  attribution: string;
  licence: string;
  licence_files: string[];
  changes: string;
  repo: string;
  commit: string;
  base_url: string;
  /** "html": pages are <base>page.html; "dir": pages are <base>page/. */
  url_style: "html" | "dir";
  index_page: string;
  toc: TocEntry[];
}
/** Where the embedded browser view sits, in CSS pixels of the window. */
export interface PaneBounds {
  x: number;
  y: number;
  width: number;
  height: number;
  /** window.innerHeight: lets the backend find where the page starts in the window (below the title bar). */
  viewportHeight?: number;
}
/** The `web-pane` event; fields that did not change are left out. */
/** An Edit menu command, routed by src/editCommands.ts. */
export type EditCommand = "undo" | "redo" | "selectAll";
export interface WebPaneEvent {
  url?: string;
  title?: string;
  loading?: boolean;
  /** A browser-only page the pane refused to load. */
  blocked?: string;
}
export interface Catalog {
  sections: SectionInfo[];
  /** Absent in test fixtures: every activity is then a single. */
  courses?: CourseDef[];
  /** Absent in test fixtures. */
  paths?: PathDef[];
  activities: Activity[];
  /** From skills.json. */
  skills?: SkillDef[];
}
/** skills::SkillLevel: a level has a number and what it opens up, never a title. */
export interface SkillLevelDef {
  /** Units needed. */
  at: number;
  /** What the learner can do at this level. */
  can: string;
}
/** skills::SkillDef */
export interface SkillDef {
  id: string;
  title: string;
  /** "<section>/<track>" */
  tracks: string[];
  activities: string[];
  /** Fed by finished writing pieces (3 units each). */
  writing: boolean;
  levels: SkillLevelDef[];
}

/** journal::Session: a run of work with no gap over 30 minutes. Times are ms since 1970 (UTC). */
export interface Session {
  start: number;
  end: number;
  active_min: number;
  /** Activity -> active minutes. */
  active_by: Record<string, number>;
  /** Activity -> steps completed in this session. */
  steps: Record<string, number>;
  checks: number;
  pages: string[];
  finished: string[];
  writing: string[];
  built: string[];
  /** Extra keys ("<activity>/<id>") revealed. */
  extras: string[];
  /** Bonus extra keys marked done. */
  extras_done: string[];
}
/** journal::CodeSnapshot */
export interface CodeSnapshot {
  path: string;
  text: string;
  truncated: boolean;
}
/** journal::BuiltEntry: one real thing the learner made. */
export interface BuiltEntry {
  /** "<activity>", "<activity>#<step>" or "writing:<name>". */
  key: string;
  kind: BuiltKind;
  title: string;
  activity: string | null;
  created: number;
  updated: number;
  /** Made before the journal existed; dated with Journal.backfill_label. */
  backfilled: boolean;
  /** Removed from Built; never shown. */
  hidden: boolean;
  output: string | null;
  code: CodeSnapshot | null;
  files: string[];
  excerpt: string | null;
  /** Words of an essay. */
  words?: number | null;
  /** Shown through api.builtPhoto. */
  photo: string | null;
  link: string | null;
  note: string | null;
}
/** journal::ExtraState */
export interface ExtraState {
  /** ms since 1970 when revealed. */
  revealed: number;
  done: boolean;
}
/** journal::CapturedOutput */
export interface CapturedOutput {
  step: number;
  text: string;
  at: number;
}
/** journal::Seen */
export interface Seen {
  recap_session: number | null;
  months: string[];
  /** "<session start>:<steps at the answer>" */
  pause_answered: string | null;
  evening_offer: boolean;
}
/** commands::JournalView: journal.json, and whether it is saved this session. */
export interface Journal {
  version: number;
  created: number;
  /** "Before {Month yyyy}" */
  backfill_label: string;
  sessions: Session[];
  built: BuiltEntry[];
  extras: Record<string, ExtraState>;
  /** "2026-W52" -> evenings; 0 = no goal. */
  goals: Record<string, number>;
  skill_floor: Record<string, number>;
  outputs: Record<string, CapturedOutput>;
  surprise: { since: number };
  seen: Seen;
  /** False when journal.json could not be read this session. */
  writable?: boolean;
  /** The first failed save of this session. */
  save_error?: string | null;
}
/** journal_seen kinds. */
export type SeenKind = "recap" | "month" | "evening_offer" | "pause";

export interface Book {
  id: string;
  title: string;
  author: string;
  goodreads_avg: number;
  goodreads_url: string;
  verified_on: string;
  why: string;
  /** Read before Hobby Hub: shown as read, worth no points. */
  already_read: boolean;
  /** Empty when the score came from the Goodreads page, else SCORE_FROM_SNIPPET. */
  score_source: string;
}

export interface GradedReader {
  id: string;
  /** Language code, such as "fr" or "es". */
  language: string;
  level: string;
  title: string;
  author: string;
  goodreads_avg: number;
  goodreads_url: string;
  verified_on: string;
}

export interface BooksView {
  books: Book[];
  graded_readers: GradedReader[];
}

export interface Progress {
  version: number;
  completed: string[];
  setup_done: Record<string, string>;
  finished_books: string[];
  finished_writing: string[];
  added_books: Book[];
  current_graded: string | null;
}

export interface ProgressView {
  progress: Progress;
  points: number;
  unlocked: string[];
}

export interface WritingItem {
  name: string;
  title: string;
  words: number;
  finished: boolean;
}

export interface PlannedStep {
  kind: "require_tool" | "scaffold" | "run";
  tool: string | null;
  description: string;
  check: string[];
  argv: string[];
  needed: boolean;
  note: string | null;
}
export interface SetupPlan {
  activity_id: string;
  folder: string;
  steps: PlannedStep[];
}
export type SetupEvent =
  | { kind: "step"; description: string }
  | { kind: "log"; line: string }
  | { kind: "failed"; step: string; stderr_tail: string }
  | { kind: "done"; folder: string };
export type PtyEvent = { kind: "data"; data: string } | { kind: "exit"; code: number | null };
export interface DirItem {
  name: string;
  /** Relative to the Hobby Hub folder. */
  path: string;
  is_dir: boolean;
}
/** claude::AiEvent: one streamed event of a Claude Code run. */
export type AiEvent =
  | { kind: "text"; line: string }
  | { kind: "progress"; line: string }
  | { kind: "done"; ok: boolean; exit_code: number | null; stderr_tail: string };

export type TargetInput =
  | { kind: "folder"; path: string }
  | { kind: "file"; path: string }
  | { kind: "pasted"; text: string; language: string }
  | { kind: "git"; url: string };

export interface Target {
  id: number;
  kind: "folder" | "file" | "pasted" | "git";
  cwd: string;
  label: string;
  file: string | null;
  session_id: string | null;
  /** E.g. an earlier clone that could not be updated. */
  note: string | null;
}

export interface CourseComment {
  author: string;
  body: string;
}
export interface CourseIssue {
  number: number;
  title: string;
  labels: string[];
  author: string;
  body: string;
  state: "open" | "closed";
  assigned: string | null;
  comments: CourseComment[];
  /** True where the learner may comment to ask for the issue. */
  can_claim: boolean;
}
export interface CourseCheck {
  name: string;
  ok: boolean;
  output: string;
}
export interface ReviewComment {
  file: string;
  line: number | null;
  body: string;
}
export interface Review {
  verdict: "approve" | "request_changes";
  summary: string;
  comments: ReviewComment[];
}
export type BranchStatus = "up_to_date" | "behind" | "conflicts";
export type PrState = "open" | "changes_requested" | "merged";
export interface CourseRound {
  head: string;
  checks: CourseCheck[];
  status: BranchStatus;
  /** Null when Maya did not review that round. */
  review: Review | null;
  notes: string[];
  code_removed: boolean;
}
export interface CoursePr {
  number: number;
  branch: string;
  title: string;
  body: string;
  state: PrState;
  status: BranchStatus;
  rounds: CourseRound[];
}
/** course::CourseView: the pretend GitHub of the contribution course. */
export interface CourseView {
  upstream_url: string;
  fork_url: string | null;
  readme: string;
  contributing: string;
  issues: CourseIssue[];
  fork_branches: string[];
  pr: CoursePr | null;
  events: string[];
}

export type UnderstandMode = "explain" | "ask" | "quiz" | "check";

export interface Suggestion {
  title: string;
  author: string;
  score: number;
  source_url: string;
  score_source: string;
  why: string;
}

/** books::SCORE_FROM_SNIPPET: the score was read from a search snippet, not the page. */
export const SCORE_FROM_SNIPPET = "web search snippet";
/** True for a score taken from a search snippet. */
export function isSnippetSource(source: string): boolean {
  return source === SCORE_FROM_SNIPPET;
}

/** settings::Level */
export type SkillLevel = "beginner" | "intermediate" | "advanced";
export interface Skill {
  name: string;
  level: SkillLevel;
  note: string;
}
/** settings::Profile: who the learner is; every AI prompt uses it. */
export interface Profile {
  skills: Skill[];
  beginner_at: string;
  reading_interests: string;
  books_enjoyed: string[];
  books_read: string[];
  /** Language codes such as "fr" or "es". */
  languages: string[];
  writing_topics: string[];
}
/** settings::ClaudeMode */
export type ClaudeMode = "claude_code" | "api_key";
export interface ClaudeSettings {
  mode: ClaudeMode;
  /** Absolute path to claude; null finds it on the PATH. */
  program: string | null;
}
/** settings::ExtraNotice: lines and links added to one section's notice. */
export interface ExtraNotice {
  section: string;
  items: string[];
  links: Link[];
}
/** settings::LocalExtras: additions for this machine only. */
export interface LocalExtras {
  notices: ExtraNotice[];
  browser_only_hosts: string[];
  understand_mcp_tools: string[];
  sign_in_hint: string;
}
/** settings::Motivation: the switches of Settings › Motivation. */
export interface Motivation {
  pause_prompt: boolean;
  sounds: boolean;
  dock_badge: boolean;
  badge_closed: boolean;
  surprises: boolean;
  weekly: boolean;
  evening: boolean;
  /** "HH:MM", kept when evening is off. */
  evening_time: string;
}
/** settings::Motivation::default */
export const MOTIVATION_DEFAULTS: Readonly<Motivation> = Object.freeze({
  pause_prompt: true,
  sounds: true,
  dock_badge: true,
  badge_closed: false,
  surprises: true,
  weekly: true,
  evening: false,
  evening_time: "19:30",
});
/** The motivation switches, with the defaults for anything missing. */
export function motivationOf(settings?: Settings | null): Motivation {
  return { ...MOTIVATION_DEFAULTS, ...(settings?.motivation ?? {}) };
}
/** notify::NotifyStatus: what macOS allows Hobby Hub. */
export interface NotifyStatus {
  /** False outside the installed app: nothing can be scheduled. */
  available: boolean;
  authorized: boolean;
  /** The evening prompt needs this. */
  alert_enabled: boolean;
  /** The badge while the app is closed needs this. */
  badge_enabled: boolean;
}
/** notify::EveningItem: one evening notification. */
export interface EveningItem {
  /** Local "yyyy-mm-dd". */
  date: string;
  body: string;
  /** Sets the Dock badge to 1. */
  badge: boolean;
}
/** notify::EveningPlan: every Hobby Hub notification; scheduling replaces the old set. */
export interface EveningPlan {
  evening: { time: string; items: EveningItem[] };
  /** Badge-only requests: each date at 04:00, and `now` 5 s after scheduling (at quit). */
  badge: { dates: string[]; now: boolean };
}
/** settings::Settings. Never holds the API key. */
export interface Settings {
  version: number;
  onboarded: boolean;
  profile: Profile;
  claude: ClaudeSettings;
  local: LocalExtras;
  motivation?: Motivation;
}
/** claude::ClaudeStatus: whether the AI features can run. Never holds the key. */
export interface ClaudeStatus {
  installed: boolean;
  /** null when `claude auth status` could not be read. */
  signed_in: boolean | null;
  /** What to tell the user; empty when Claude is ready. */
  message: string;
  /** Where claude was found. */
  program: string | null;
  mode: ClaudeMode;
  /** Whether a key is stored (only checked in API key mode). */
  has_api_key: boolean;
}

/** update::Manifest: a build published by `npm run release`. */
export interface UpdateManifest {
  build: number;
  version: string;
  commit: string;
  file: string;
  sha256: string;
}
export interface UpdateStatus {
  /** UTC yyyymmddHHMMSS baked in by `npm run release`; 0 for other builds. */
  current_build: number;
  current_commit: string;
  /** True only for ~/Applications/Hobby Hub.app, the copy that updates itself. */
  managed: boolean;
  ready: UpdateManifest | null;
}
/** The photo picker for a Built entry: png, jpg, jpeg, heic or webp; null when cancelled. */
async function pickPhoto(): Promise<string | null> {
  const chosen = await open({
    directory: false,
    multiple: false,
    filters: [{ name: "Photos", extensions: ["png", "jpg", "jpeg", "heic", "webp"] }],
  });
  return typeof chosen === "string" ? chosen : null;
}
/** The native picker returns one path, or null when cancelled. */
async function pick(directory: boolean): Promise<string | null> {
  const chosen = await open({ directory, multiple: false });
  return typeof chosen === "string" ? chosen : null;
}

export const PROGRESS_EVENT = "hobbyhub:progress";

// Every command that changes progress returns the new view; broadcast it so
// the points badge and any open view can refresh.
function announce(view: ProgressView): ProgressView {
  window.dispatchEvent(new CustomEvent<ProgressView>(PROGRESS_EVENT, { detail: view }));
  return view;
}

export const api = {
  getSettings: () => invoke<Settings>("get_settings"),
  /** Validated by the backend; the error names the field. */
  saveSettings: (settings: Settings) => invoke<Settings>("save_settings", { settings }),
  /** Stores the key in the Keychain and switches to it; the key never comes back. */
  claudeSetApiKey: (key: string) => invoke<Settings>("claude_set_api_key", { key }),
  claudeClearApiKey: () => invoke<Settings>("claude_clear_api_key"),
  /** Uses this claude program after checking it is Claude Code; null finds claude on the PATH. */
  claudeSetProgram: (path: string | null) => invoke<Settings>("claude_set_program", { path }),
  /** The file picker for choosing the claude program. */
  chooseClaudeProgram: () => pick(false),
  getCatalog: () => invoke<Catalog>("get_catalog"),
  getProgress: () => invoke<ProgressView>("get_progress"),
  setActivityDone: async (id: string, done: boolean) =>
    announce(await invoke<ProgressView>("set_activity_done", { id, done })),
  getBooks: () => invoke<BooksView>("get_books"),
  setBookFinished: async (id: string, finished: boolean) =>
    announce(await invoke<ProgressView>("set_book_finished", { id, finished })),
  setCurrentGraded: async (id: string | null) =>
    announce(await invoke<ProgressView>("set_current_graded", { id })),
  listWriting: () => invoke<WritingItem[]>("list_writing"),
  loadWriting: (name: string) => invoke<string>("load_writing", { name }),
  saveWriting: (name: string, text: string) => invoke<void>("save_writing", { name, text }),
  deleteWriting: (name: string) => invoke<void>("delete_writing", { name }),
  setWritingFinished: async (name: string, finished: boolean) =>
    announce(await invoke<ProgressView>("set_writing_finished", { name, finished })),
  openLink: (url: string) => openUrl(url),
  pickFolder: () => pick(true),
  pickFile: () => pick(false),
  getSetupPlan: (id: string) => invoke<SetupPlan>("get_setup_plan", { id }),
  /** `quiet`: set a course part up without the dialog; Rust checks the rules and never installs. */
  runSetup: async (id: string, onEvent: (e: SetupEvent) => void, quiet?: boolean) => {
    const channel = new Channel<SetupEvent>();
    channel.onmessage = onEvent;
    return announce(await invoke<ProgressView>("run_setup", { id, onEvent: channel, quiet }));
  },
  ptySpawn: (cwd: string, cols: number, rows: number, onEvent: (e: PtyEvent) => void) => {
    const channel = new Channel<PtyEvent>();
    channel.onmessage = onEvent;
    return invoke<number>("pty_spawn", { cwd, cols, rows, onEvent: channel });
  },
  ptyWrite: (id: number, data: string) => invoke<void>("pty_write", { id, data }),
  ptyResize: (id: number, cols: number, rows: number) => invoke<void>("pty_resize", { id, cols, rows }),
  ptyKill: (id: number) => invoke<void>("pty_kill", { id }),
  listDir: (path: string) => invoke<DirItem[]>("ws_list_dir", { path }),
  readFile: (path: string) => invoke<string>("ws_read_file", { path }),
  /**
   * `base` (the SHA-256 the editor last read or wrote) makes Rust refuse a
   * file changed or deleted on disk; `createNew` refuses an existing file.
   */
  writeFile: (path: string, contents: string, opts: { base?: string; createNew?: boolean } = {}) =>
    invoke<void>("ws_write_file", { path, contents, base: opts.base, createNew: opts.createNew }),
  /** `runId` lets `aiCancel(runId)` stop a slow clone. */
  understandPrepare: (input: TargetInput, runId: string) => invoke<Target>("understand_prepare", { input, runId }),
  understandAsk: (targetId: number, mode: UnderstandMode, text: string, runId: string, onEvent: (e: AiEvent) => void) => {
    const channel = new Channel<AiEvent>();
    channel.onmessage = onEvent;
    return invoke<void>("understand_ask", { targetId, mode, text, runId, onEvent: channel });
  },
  courseOpen: () => invoke<CourseView>("course_open"),
  courseFork: () => invoke<CourseView>("course_fork"),
  courseComment: (issue: number, text: string) => invoke<CourseView>("course_comment", { issue, text }),
  /** Opens the pull request with PULL_REQUEST.md as its description, then runs the checks and Maya's review. */
  courseOpenPr: (branch: string, title: string, runId: string, onEvent: (e: AiEvent) => void) => {
    const channel = new Channel<AiEvent>();
    channel.onmessage = onEvent;
    return invoke<CourseView>("course_open_pr", { branch, title, runId, onEvent: channel });
  },
  courseRequestReview: (runId: string, onEvent: (e: AiEvent) => void) => {
    const channel = new Channel<AiEvent>();
    channel.onmessage = onEvent;
    return invoke<CourseView>("course_request_review", { runId, onEvent: channel });
  },
  /** Stops only that run; a book search keeps going. */
  aiCancel: (runId: string) => invoke<void>("ai_cancel", { runId }),
  /** Runs step `step` (1-based)'s check in the activity folder; `aiCancel(runId)` stops it. */
  runCheck: (activityId: string, step: number, runId: string) => invoke<CheckResult>("run_check", { activityId, step, runId }),
  /** Claude reads the activity folder read-only and comments on the result. */
  aiCheck: (activityId: string, step: number, result: CheckResult, runId: string, onEvent: (e: AiEvent) => void) => {
    const channel = new Channel<AiEvent>();
    channel.onmessage = onEvent;
    return invoke<Feedback>("ai_check", { activityId, step, result, runId, onEvent: channel });
  },
  /** Whether Claude Code is installed and signed in. */
  claudeStatus: () => invoke<ClaudeStatus>("claude_status"),
  suggestBooks: (onEvent: (e: AiEvent) => void) => {
    const channel = new Channel<AiEvent>();
    channel.onmessage = onEvent;
    return invoke<Suggestion[]>("suggest_books", { onEvent: channel });
  },
  addBook: async (suggestion: Suggestion) => announce(await invoke<ProgressView>("add_book", { suggestion })),
  contentIndex: () => invoke<CourseManifest[]>("content_index"),
  contentPage: (source: string, page: string) => invoke<string>("content_page", { source, page }),
  contentLicence: (source: string, file: string) => invoke<string>("content_licence", { source, file }),
  learningGet: () => invoke<Learning>("learning_get"),
  learningSetPage: (key: string, patch: PagePatch) => invoke<PageState>("learning_set_page", { key, patch }),
  learningSetActivity: (id: string, patch: ActivityPatch) => invoke<ActivityState>("learning_set_activity", { id, patch }),
  learningImport: (legacy: LegacyLearning) => invoke<Learning>("learning_import", { legacy }),
  journalGet: () => invoke<Journal>("journal_get"),
  /** One active minute in the workbench (activity) or Writing (null). */
  journalTick: (activity: string | null) => invoke<void>("journal_tick", { activity }),
  /** week "2026-W52", evenings 0 to 7 (0 = no goal). */
  journalSetGoal: (week: string, evenings: number) => invoke<Journal>("journal_set_goal", { week, evenings }),
  /** Reveals once; a second call returns the stored state. */
  journalRevealExtra: (activity: string, extra: string) => invoke<ExtraState>("journal_reveal_extra", { activity, extra }),
  journalExtraDone: (activity: string, extra: string, done: boolean) =>
    invoke<ExtraState>("journal_extra_done", { activity, extra, done }),
  /** recap: session start; month: "yyyy-mm"; evening_offer: ""; pause: "<session start>:<steps>". */
  journalSeen: (kind: SeenKind, key: string) => invoke<Journal>("journal_seen", { kind, key }),
  /** New highest levels per skill; merged with max, so a level never falls. */
  journalSkillFloor: (levels: Record<string, number>) => invoke<Journal>("journal_skill_floor", { levels }),
  pickPhoto,
  builtSetPhoto: (key: string, path: string) => invoke<BuiltEntry>("built_set_photo", { key, path }),
  /** null clears it. */
  builtSetLink: (key: string, url: string | null) => invoke<BuiltEntry>("built_set_link", { key, url }),
  builtSetNote: (key: string, note: string) => invoke<BuiltEntry>("built_set_note", { key, note }),
  /** "Remove from Built": hidden, kept in the file. */
  builtHide: (key: string) => invoke<BuiltEntry>("built_hide", { key }),
  /** A JPEG data URL. */
  builtPhoto: (key: string) => invoke<string>("built_photo", { key }),
  /** The path with the home folder written as ~. */
  displayPath: (path: string) => invoke<string>("display_path", { path }),
  /** Shows the page in the Lesson's web view, or opens it in the browser for browser-only hosts. */
  webPaneOpen: (url: string, bounds: PaneBounds) => invoke<"pane" | "browser">("web_pane_open", { url, bounds }),
  webPaneBounds: (bounds: PaneBounds) => invoke<void>("web_pane_bounds", { bounds }),
  /** Shows the hidden view again at `bounds` without reloading it; false when there is no view. */
  webPaneShow: (bounds: PaneBounds) => invoke<boolean>("web_pane_show", { bounds }),
  webPaneHide: () => invoke<void>("web_pane_hide"),
  webPaneBack: () => invoke<void>("web_pane_back"),
  webPaneReload: () => invoke<void>("web_pane_reload"),
  webPaneClose: () => invoke<void>("web_pane_close"),
  onWebPane: (cb: (e: WebPaneEvent) => void): Promise<UnlistenFn> => listen<WebPaneEvent>("web-pane", (e) => cb(e.payload)),
  /** Sends the command to the native first responder, as the predefined menu item would. */
  editNative: (cmd: EditCommand) => invoke<boolean>("edit_native", { cmd }),
  onEditCommand: (cb: (cmd: EditCommand) => void): Promise<UnlistenFn> => listen<EditCommand>("edit-command", (e) => cb(e.payload)),
  /** Cmd+Q or the close button: save, then answer with quitReady or quitCancel within 5 s. */
  onQuitRequested: (cb: () => void): Promise<UnlistenFn> => listen<null>("app-quit-requested", () => cb()),
  /**
   * The page is ready for the app to exit. The smoke build records the call
   * in window.__hhSmokeQuits instead, unless __hhSmokeRealQuit is set, so a
   * real-app run can check the quit order and still close the app itself.
   */
  quitReady: (): Promise<void> => {
    if (import.meta.env.VITE_HH_SMOKE && !window.__hhSmokeRealQuit) {
      (window.__hhSmokeQuits ??= []).push({ at: Date.now() });
      return Promise.resolve();
    }
    return invoke<void>("quit_ready");
  },
  quitCancel: () => invoke<void>("quit_cancel"),
  notifyStatus: () => invoke<NotifyStatus>("notify_status"),
  /** Asks macOS for alert and badge permission (the prompt shows once), then returns the status. */
  notifyAuthorize: (alert: boolean, badge: boolean) => invoke<NotifyStatus>("notify_authorize", { alert, badge }),
  /** Replaces every pending evening and badge request; resolves once macOS answered (2 s at most). */
  notifySchedule: (plan: EveningPlan) => invoke<void>("notify_schedule", { plan }),
  notifyClear: () => invoke<void>("notify_clear"),
  /** The running app's Dock badge: "1" or nothing. */
  dockBadgeSet: (show: boolean) => invoke<void>("dock_badge_set", { show }),
  updateStatus: () => invoke<UpdateStatus>("update_status"),
  /** Installs the published build and restarts into it. */
  updateRestart: () => invoke<void>("update_restart"),
};

/** The user's rule: books must score strictly above 4.0 on Goodreads. */
export const MIN_GOODREADS_AVG = 4.0;
