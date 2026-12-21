// Typed wrappers over the Tauri commands in src-tauri/src/commands.rs.
import { Channel, invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";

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
}
export interface GuideStep {
  text: string;
  command: string | null;
  new_terminal: boolean;
  /** Page (and #anchor) the step's Read button opens in the Course pane. */
  read?: string | null;
  /** Gives the step a Check button. */
  check?: StepCheck | null;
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
  steps: GuideStep[];
}

/** One entry of a bundled course's contents. */
export interface TocEntry {
  page: string;
  title: string;
  depth: number;
  /** Chapter number for numbered mdBook chapters, e.g. "3.1". */
  number?: string | null;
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
export interface WebPaneEvent {
  url?: string;
  title?: string;
  loading?: boolean;
  /** A browser-only page the pane refused to load. */
  blocked?: string;
}
export interface Catalog {
  sections: SectionInfo[];
  activities: Activity[];
}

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
/** settings::Settings. Never holds the API key. */
export interface Settings {
  version: number;
  onboarded: boolean;
  profile: Profile;
  claude: ClaudeSettings;
  local: LocalExtras;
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
  runSetup: async (id: string, onEvent: (e: SetupEvent) => void) => {
    const channel = new Channel<SetupEvent>();
    channel.onmessage = onEvent;
    return announce(await invoke<ProgressView>("run_setup", { id, onEvent: channel }));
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
  writeFile: (path: string, contents: string) => invoke<void>("ws_write_file", { path, contents }),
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
  /** Shows the page in the Course pane, or opens it in the browser for browser-only hosts. */
  webPaneOpen: (url: string, bounds: PaneBounds) => invoke<"pane" | "browser">("web_pane_open", { url, bounds }),
  webPaneBounds: (bounds: PaneBounds) => invoke<void>("web_pane_bounds", { bounds }),
  webPaneHide: () => invoke<void>("web_pane_hide"),
  webPaneBack: () => invoke<void>("web_pane_back"),
  webPaneReload: () => invoke<void>("web_pane_reload"),
  webPaneClose: () => invoke<void>("web_pane_close"),
  onWebPane: (cb: (e: WebPaneEvent) => void): Promise<UnlistenFn> => listen<WebPaneEvent>("web-pane", (e) => cb(e.payload)),
  updateStatus: () => invoke<UpdateStatus>("update_status"),
  /** Installs the published build and restarts into it. */
  updateRestart: () => invoke<void>("update_restart"),
};

/** The user's rule: books must score strictly above 4.0 on Goodreads. */
export const MIN_GOODREADS_AVG = 4.0;
