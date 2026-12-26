import type { Activity, BooksView, Catalog, CourseDef, CourseManifest, GuideStep, Journal, ProgressView, Session, SkillDef, StepCheck, WritingItem } from "../api";
const step = (text: string, command: string | null = null, new_terminal = false): GuideStep => ({ text, command, new_terminal });
const steps = [step("Read the page."), step("Write it down."), step("Finished: it is written down.")];

export const catalog: Catalog = {
  sections: [
    { id: "coding", title: "Coding", blurb: "Small programming projects." },
    { id: "puzzles", title: "Puzzles", blurb: "Wargames and Advent of Code." },
    { id: "homelab", title: "Homelab", blurb: "Your home server, by hand." },
    {
      id: "repair",
      title: "Electronics repair",
      blurb: "Fix free broken electronics.",
      notice: { title: "Safety", items: ["Unplug it first.", "Never open microwaves."] },
    },
  ],
  activities: [
    {
      id: "rust-book",
      section: "coding",
      track: "Rust",
      title: "The Rust Book, chapters 1-3",
      blurb: "Type every example.",
      links: [{ label: "The Rust Book", url: "https://doc.rust-lang.org/book/" }],
      points: 30,
      unlock_points: 0,
      template: "rust-hello",
      setup: [{ kind: "scaffold" }],
      level: "beginner",
      time: "3-4 evenings",
      run_command: "cargo run",
      open_file: "src/main.rs",
      steps: [
        { ...step("Press Run."), read: "https://doc.rust-lang.org/book/ch01-03-hello-cargo.html" },
        step("List the files.", "ls"),
        step("Second terminal.", "nc 127.0.0.1 7878", true),
        step("Log in.", "ssh <your-server>"),
        step("Finished: it runs."),
      ],
    },
    {
      id: "python-tool-calling",
      section: "coding",
      track: "AI from scratch",
      title: "Let the model call your Python functions",
      blurb: "Let the model call your functions.",
      links: [],
      points: 60,
      unlock_points: 250,
      template: "python-agent-skeleton",
      setup: [],
      level: "uses-python",
      time: "a weekend",
      run_command: "python3 main.py",
      open_file: "main.py",
      steps,
    },
    {
      id: "aoc-archive",
      section: "puzzles",
      track: "Advent of Code",
      title: "Advent of Code in Python",
      blurb: "Any year, any day.",
      links: [{ label: "2015", url: "https://adventofcode.com/2015" }],
      points: 30,
      unlock_points: 0,
      template: "aoc-python",
      setup: [],
      level: "uses-python",
      time: "1 evening per day",
      run_command: "python3 day01.py",
      open_file: "day01.py",
      steps,
    },
    {
      id: "bandit",
      section: "puzzles",
      track: "Wargames",
      title: "OverTheWire Bandit",
      blurb: "SSH wargame.",
      links: [],
      points: 30,
      unlock_points: 0,
      template: "notes",
      setup: [],
      level: "beginner",
      time: "1 evening for a few levels",
      run_command: "ssh bandit0@bandit.labs.overthewire.org -p 2220",
      open_file: "notes.md",
      steps,
    },
    {
      id: "pihole-by-hand",
      section: "homelab",
      track: "Network",
      title: "Understand your Pi-hole",
      blurb: "DNS ad-blocking yourself.",
      links: [],
      points: 40,
      unlock_points: 0,
      template: "lab-notebook",
      setup: [],
      level: "beginner",
      time: "1-2 evenings",
      run_command: null,
      open_file: "notes.md",
      steps,
    },
    {
      id: "wireguard-by-hand",
      section: "homelab",
      track: "Network",
      title: "Set up WireGuard yourself",
      blurb: "Your own VPN.",
      links: [],
      points: 45,
      unlock_points: 40,
      template: "lab-notebook",
      setup: [],
      level: "beginner",
      time: "1-2 evenings",
      run_command: null,
      open_file: "notes.md",
      steps,
    },
    {
      id: "repair-01-safety",
      section: "repair",
      track: "Start here",
      title: "Safety and a basic toolkit",
      blurb: "What is safe to open.",
      links: [{ label: "iFixit", url: "https://www.ifixit.com/Guide" }],
      points: 20,
      unlock_points: 0,
      folder: "repair",
      template: "repair",
      setup: [{ kind: "scaffold" }],
      level: "beginner",
      time: "1 evening",
      run_command: null,
      open_file: "safety.md",
      steps,
    },
    {
      id: "repair-02-find",
      section: "repair",
      track: "Start here",
      title: "Find something free to fix",
      blurb: "Olio and Freecycle.",
      links: [],
      points: 20,
      unlock_points: 0,
      after: "repair-01-safety",
      folder: "repair",
      template: "repair",
      setup: [{ kind: "scaffold" }],
      level: "beginner",
      time: "a week of looking",
      run_command: null,
      open_file: "repair-log.md",
      steps,
    },
  ],
};

export function progressView(overrides: Partial<ProgressView["progress"]> = {}, points = 30): ProgressView {
  const progress = {
    version: 1,
    completed: ["rust-book"],
    setup_done: {},
    finished_books: [],
    finished_writing: [],
    added_books: [],
    current_graded: null,
    ...overrides,
  };
  return {
    progress,
    points,
    // Same rule as progress::is_unlocked: enough points, and the `after` activity finished.
    unlocked: catalog.activities
      .filter((a) => a.unlock_points <= points && (!a.after || progress.completed.includes(a.after)))
      .map((a) => a.id),
  };
}

export const books: BooksView = {
  books: [
    {
      id: "say-nothing",
      title: "Say Nothing",
      author: "Patrick Radden Keefe",
      goodreads_avg: 4.47,
      goodreads_url: "https://www.goodreads.com/book/show/40163119",
      verified_on: "2026-12-18",
      why: "A true story of the Troubles.",
      already_read: false,
      score_source: "",
    },
    {
      id: "bad-blood",
      title: "Bad Blood",
      author: "John Carreyrou",
      goodreads_avg: 4.4,
      goodreads_url: "https://www.goodreads.com/book/show/37976541",
      verified_on: "2026-12-18",
      why: "The Theranos fraud.",
      already_read: true,
      score_source: "",
    },
    {
      id: "exactly-four",
      title: "Exactly Four Point Oh",
      author: "Someone",
      goodreads_avg: 4.0,
      goodreads_url: "https://www.goodreads.com/book/show/1",
      verified_on: "2026-12-18",
      why: "",
      already_read: false,
      score_source: "",
    },
  ],
  graded_readers: [
    {
      id: "fr-one",
      language: "fr",
      level: "A1-A2",
      title: "Short Stories in French for Beginners",
      author: "Olly Richards",
      goodreads_avg: 4.03,
      goodreads_url: "https://www.goodreads.com/book/show/39324214",
      verified_on: "2026-12-18",
    },
    {
      id: "ru-one",
      language: "ru",
      level: "A1-A2",
      title: "Russian Short Stories for Beginners",
      author: "Lingo Mastery",
      goodreads_avg: 4.11,
      goodreads_url: "https://www.goodreads.com/book/show/49013059",
      verified_on: "2026-12-18",
    },
  ],
};

export const drafts: WritingItem[] = [{ name: "on-cities", title: "On Cities", words: 5, finished: false }];

/** A small stand-in for content_index: part of the Rust Book. */
export const courseIndex: CourseManifest[] = [
  {
    id: "rust-book",
    title: "The Rust Programming Language",
    short_title: "The Rust Book",
    attribution: "Steve Klabnik, Carol Nichols and Chris Krycho, with contributions from the Rust Community",
    licence: "MIT or Apache-2.0",
    licence_files: ["LICENSE-MIT", "LICENSE-APACHE"],
    changes: "Converted to plain Markdown.",
    repo: "https://github.com/rust-lang/book",
    commit: "39aeceaa3aeab845bc4517e7a44e48727d3b9dbe",
    base_url: "https://doc.rust-lang.org/book/",
    url_style: "html",
    index_page: "title-page",
    toc: [
      { page: "title-page", title: "The Rust Programming Language", depth: 0 },
      { page: "ch01-03-hello-cargo", title: "Hello, Cargo!", depth: 1, number: "1.3" },
      { page: "ch03-01-variables-and-mutability", title: "Variables and Mutability", depth: 1, number: "3.1" },
    ],
  },
];
/** Markdown for each fixture page, as content_page returns it. */
export const coursePages: Record<string, string> = {
  "title-page": "# The Rust Programming Language\n\nThe book.\n",
  "ch01-03-hello-cargo":
    "## Hello, Cargo!\n\nCargo is Rust's build system.\n\n### Creating a Project with Cargo\n\nRun `cargo new`. See [Variables](https://doc.rust-lang.org/book/ch03-01-variables-and-mutability.html#shadowing) and [the Cargo book](https://doc.rust-lang.org/cargo/).\n",
  "ch03-01-variables-and-mutability": "## Variables and Mutability\n\nBy default, variables are immutable.\n\n### Shadowing\n\nYou can shadow.\n",
};

// ---- Lesson fixtures: activities shaped like the catalog's, and a bigger slice of the bundled text ----

const RB = "https://doc.rust-lang.org/book/";
const check = (label: string): StepCheck => ({ argv: ["cargo", "run", "--quiet"], expect: { exit: "success" }, hint: "Read the error.", label });
const at = (text: string, more: Partial<GuideStep> = {}): GuideStep => ({ text, command: null, new_terminal: false, ...more });
const lessonActivity = (id: string, more: Partial<Activity>): Activity => ({ ...catalog.activities[0], id, links: [], reading: undefined, ...more });

export const lessonActivities: Activity[] = [
  lessonActivity("rust-book", {
    links: [{ label: "The Rust Book", url: RB }],
    reading: [
      { source: "rust-book", from: "ch01-03-hello-cargo", to: "ch01-03-hello-cargo" },
      { source: "rust-book", from: "ch03-01-variables-and-mutability", to: "ch03-05-control-flow" },
    ],
    steps: [
      at("Press Run.", { check: check("Prints Hello") }),
      at("Read chapter 1.3 below.", { read: `${RB}ch01-03-hello-cargo.html` }),
      at("Read chapter 3.1 below and type each example.", { read: `${RB}ch03-01-variables-and-mutability.html`, check: check("Prints the value of x") }),
      at("Remove `mut` and press Run.", { read: `${RB}ch03-01-variables-and-mutability.html`, check: check("Fails to compile") }),
      at("Work through chapters 3.2 to 3.5.", { read: `${RB}ch03-02-data-types.html`, read_to: "ch03-05-control-flow" }),
      at("Write a loop of squares.", { read: `${RB}ch03-05-control-flow.html#looping-through-a-collection-with-for`, check: check("Prints the squares") }),
      at("Finished: chapters 1 to 3 are typed out."),
    ],
  }),
  lessonActivity("rust-guessing-game", {
    points: 20,
    links: [{ label: "Programming a Guessing Game", url: `${RB}ch02-00-guessing-game-tutorial.html` }],
    reading: [{ source: "rust-book", from: "ch02-00-guessing-game-tutorial", to: "ch02-00-guessing-game-tutorial" }],
    steps: [
      at("Press Run.", { check: check("Prints Hello") }),
      at("Open Programming a Guessing Game below.", { read: `${RB}ch02-00-guessing-game-tutorial.html#processing-a-guess` }),
      at("Type a number in the terminal."),
      at("Add the secret number.", { read: `${RB}ch02-00-guessing-game-tutorial.html#generating-a-random-number` }),
      at("Add the match.", { read: `${RB}ch02-00-guessing-game-tutorial.html#comparing-the-guess-to-the-secret-number`, check: check("Compares") }),
      at("Wrap it in a loop.", { read: `${RB}ch02-00-guessing-game-tutorial.html#allowing-multiple-guesses-with-looping` }),
      at("Finished: the game prints You win!", { check: check("Prints You win!") }),
    ],
  }),
  lessonActivity("bandit", {
    links: [{ label: "Bandit level 0", url: "https://overthewire.org/wargames/bandit/bandit0.html" }],
    reading: [{ source: "bandit", from: "bandit0", to: "bandit1" }],
    run_command: "ssh bandit0@bandit.labs.overthewire.org -p 2220",
    steps: [
      at("Read Bandit level 0 below.", { read: "https://overthewire.org/wargames/bandit/bandit0.html" }),
      at("Press Run to connect as bandit0."),
      at("List the files here.", { command: "ls" }),
      at("Show the readme file.", { command: "cat readme" }),
      at("Connect as bandit1.", { command: "ssh bandit1@bandit.labs.overthewire.org -p 2220", read: "https://overthewire.org/wargames/bandit/bandit1.html" }),
      at("Finished for a first round."),
    ],
  }),
  lessonActivity("python-http-by-hand", {
    points: 35,
    run_command: "python3 main.py",
    links: [{ label: "Python socket module", url: "https://docs.python.org/3/library/socket.html" }],
    steps: [
      at("Press Run."),
      at("Add `import socket`."),
      at("Write the request."),
      at("Send it."),
      at("Read the reply."),
      at("Split the reply."),
      at("Finished: main.py prints HTTP/1.1 200 OK.", { check: { argv: ["python3", "main.py"], expect: { exit: "success" }, hint: "Print the status line.", label: "Prints the status line" } }),
    ],
  }),
  lessonActivity("n2t-01-logic", {
    run_command: null,
    links: [
      { label: "Project 1", url: "https://www.nand2tetris.org/project01" },
      { label: "Hardware Simulator (online IDE)", url: "https://nand2tetris.github.io/web-ide/chip/" },
      // A bundled page, so a Docs link can put the reader over the web view.
      { label: "The Rust Book", url: RB },
    ],
    steps: [
      at("Open Project 1 below.", { read: "https://www.nand2tetris.org/project01" }),
      at("Open the Hardware Simulator below.", { read: "https://nand2tetris.github.io/web-ide/chip/" }),
      at("Read Not.hdl in the editor."),
      at("Run the test in the Test panel."),
      at("Build And, Or, Xor, Mux and DMux."),
      at("Then the 16-bit chips."),
      at("Write one line per chip."),
      at("Finished: all 15 chips pass."),
    ],
  }),
  lessonActivity("git-learn-branching", {
    run_command: null,
    links: [{ label: "Learn Git Branching", url: "https://learngitbranching.js.org/" }],
    steps: [
      at("Open Learn Git Branching below.", { read: "https://learngitbranching.js.org/" }),
      at("Do the Introduction Sequence."),
      at("Do Ramping Up."),
      at("Do Push & Pull."),
      at("Write the commands in notes.md."),
      at("git switch and git checkout."),
      at("Finished."),
    ],
  }),
];

export const lessonIndex: CourseManifest[] = [
  {
    ...courseIndex[0],
    toc: [
      { page: "title-page", title: "The Rust Programming Language", depth: 0 },
      { page: "ch01-03-hello-cargo", title: "Hello, Cargo!", depth: 1, number: "1.3" },
      { page: "ch02-00-guessing-game-tutorial", title: "Programming a Guessing Game", depth: 0, number: "2" },
      { page: "ch03-01-variables-and-mutability", title: "Variables and Mutability", depth: 1, number: "3.1" },
      { page: "ch03-02-data-types", title: "Data Types", depth: 1, number: "3.2" },
      { page: "ch03-03-how-functions-work", title: "Functions", depth: 1, number: "3.3" },
      { page: "ch03-04-comments", title: "Comments", depth: 1, number: "3.4" },
      { page: "ch03-05-control-flow", title: "Control Flow", depth: 1, number: "3.5" },
    ],
  },
  {
    id: "bandit",
    title: "OverTheWire: Bandit",
    short_title: "Bandit",
    attribution: "OverTheWire.org",
    licence: "MIT",
    licence_files: ["LICENSE"],
    changes: "Level pages converted to plain Markdown.",
    repo: "https://github.com/OverTheWireOrg/OverTheWire-website",
    commit: "828d6bc8576a529598628c35c3ea0156c1730edb",
    base_url: "https://overthewire.org/wargames/bandit/",
    url_style: "html",
    index_page: "index",
    toc: [
      { page: "index", title: "Bandit", depth: 0 },
      { page: "bandit0", title: "Level 0", depth: 1 },
      { page: "bandit1", title: "Level 1", depth: 1 },
    ],
  },
];
/** Markdown for the Lesson fixture pages, by "<source>/<page>". */
export const lessonPages: Record<string, string> = {
  "rust-book/title-page": "# The Rust Programming Language\n\nThe book.\n",
  "rust-book/ch01-03-hello-cargo": coursePages["ch01-03-hello-cargo"],
  "rust-book/ch02-00-guessing-game-tutorial":
    "# Programming a Guessing Game\n\nIntro.\n\n## Processing a Guess\n\nRead a line.\n\n## Generating a Random Number\n\nUse rand.\n\n## Comparing the Guess to the Secret Number\n\nMatch.\n\n## Allowing Multiple Guesses with Looping\n\nLoop.\n",
  "rust-book/ch03-01-variables-and-mutability": coursePages["ch03-01-variables-and-mutability"],
  "rust-book/ch03-02-data-types": "## Data Types\n\nScalars.\n",
  "rust-book/ch03-03-how-functions-work": "## Functions\n\nfn.\n",
  "rust-book/ch03-04-comments": "## Comments\n\n//.\n",
  "rust-book/ch03-05-control-flow": "## Control Flow\n\nif.\n\n### Looping Through a Collection with for\n\nfor.\n",
  "bandit/index": "# Bandit\n\nThe wargame.\n",
  "bandit/bandit0": "# Bandit Level 0\n\nLog in with SSH.\n",
  "bandit/bandit1": "# Bandit Level 1\n\nThe password is in a file.\n",
};

// ---- Motivation fixtures: sessions, journals and skills ----

/** A session with every field, zero unless given. */
export const session = (more: Partial<Session> = {}): Session => ({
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
  ...more,
});
/** journal_get's answer with every field, empty unless given. */
export const journalOf = (more: Partial<Journal> = {}): Journal => ({
  version: 1,
  created: 1,
  backfill_label: "Before March 2026",
  sessions: [],
  built: [],
  extras: {},
  goals: {},
  skill_floor: {},
  outputs: {},
  surprise: { since: 0 },
  seen: { recap_session: null, months: [], pause_answered: null, evening_offer: false },
  writable: true,
  save_error: null,
  ...more,
});
/** Skills over the fixture catalog: Rust from coding/Rust, Puzzles, and Writing. */
export const skills: SkillDef[] = [
  {
    id: "rust",
    title: "Rust",
    tracks: ["coding/Rust"],
    activities: [],
    writing: false,
    levels: [
      { at: 2, can: "Build and run a Cargo project" },
      { at: 5, can: "Write programs with loops" },
      { at: 9, can: "Build a small app" },
    ],
  },
  {
    id: "puzzles",
    title: "Puzzles",
    tracks: ["puzzles/Advent of Code"],
    activities: ["bandit"],
    writing: false,
    levels: [
      { at: 1, can: "Solve a first puzzle" },
      { at: 4, can: "Solve a week of puzzles" },
    ],
  },
  {
    id: "writing",
    title: "Writing",
    tracks: [],
    activities: [],
    writing: true,
    levels: [
      { at: 3, can: "Finish a short piece" },
      { at: 9, can: "Finish three pieces" },
    ],
  },
];
/** The fixture catalog with skills, a bonus and an idea on rust-book, and previews. */
export const skillCatalog: Catalog = {
  ...catalog,
  skills,
  activities: catalog.activities.map((a) =>
    a.id === "rust-book"
      ? {
          ...a,
          built: { title: "Rust, chapters 1 to 3", kind: "program", summary: "A Cargo project with every example." },
          extras: [
            { id: "temps", after_step: 2, kind: "bonus", title: "Temperatures both ways", text: "Convert both ways." },
            { id: "fib", after_step: 3, kind: "idea", title: "The nth Fibonacci number", text: "Loops and a function." },
            { id: "aoc", after_step: 1, kind: "activity", activity: "aoc-archive", title: "Advent of Code is open", text: "Puzzles." },
          ],
        }
      : { ...a, built: { title: a.title, kind: "other", summary: `What ${a.title} makes.` } },
  ),
};
// ---- Courses: a 5-chapter course, a locked course, a course next to a single, and singles ----
const courseStep = (text: string): GuideStep => ({ text, command: null, new_terminal: false });
const courseActivity = (id: string, section: Activity["section"], track: string, title: string, more: Partial<Activity> = {}): Activity => ({
  id,
  section,
  track,
  title,
  blurb: `${title}, in one sentence.`,
  links: [],
  points: 20,
  unlock_points: 0,
  template: null,
  setup: [{ kind: "scaffold" }],
  level: "beginner",
  time: "1 evening",
  run_command: "cargo run",
  open_file: "src/main.rs",
  steps: [courseStep("Read the page."), courseStep("Type the listing."), courseStep("Run it."), courseStep("Finished: it runs.")],
  ...more,
});
const chapter = (n: number, short: string, more: Partial<Activity> = {}): Activity =>
  courseActivity(`ch${n}`, "coding", "Rust", `The Rust Book, chapter ${n}: ${short}`, {
    short_title: short,
    folder: "rust-book",
    template: "rust-hello",
    setup: [{ kind: "require_tool", tool: "cargo", check: ["cargo", "--version"] }, { kind: "scaffold" }],
    after: n > 1 ? `ch${n - 1}` : undefined,
    ...more,
  });
export const courseCatalog: Catalog = {
  sections: [
    { id: "coding", title: "Coding", blurb: "Small programming projects." },
    { id: "homelab", title: "Homelab", blurb: "Your home server, by hand." },
    { id: "nand2tetris", title: "Nand2Tetris", blurb: "A computer from NAND gates." },
  ],
  courses: [
    {
      id: "the-rust-book",
      section: "coding",
      track: "Rust",
      title: "The Rust Book",
      blurb: "The official Rust book, typed and run here chapter by chapter.",
      part_name: "chapter",
      number_from: 1,
      by: "The Rust community",
      source: { label: "doc.rust-lang.org", url: "https://doc.rust-lang.org/book/" },
      parts: ["ch1", "ch2", "ch3", "ch4", "ch5"],
      keep_going: [
        { label: "Rust by Example", url: "https://example.com/rust-by-example" },
        { label: "Rustlings", course: "rustlings-exercises", text: "Small exercises." },
      ],
    },
    {
      id: "rustlings-exercises",
      section: "coding",
      track: "Rust",
      title: "Rustlings",
      blurb: "Small exercises that fix broken Rust.",
      part_name: "part",
      number_from: 1,
      parts: ["rl1", "rl2"],
    },
    {
      id: "javascript-with-node",
      section: "coding",
      track: "JavaScript",
      title: "JavaScript with Node",
      blurb: "The language, run with Node.",
      part_name: "part",
      number_from: 1,
      parts: ["js1", "js2"],
    },
    {
      id: "part-1",
      section: "nand2tetris",
      track: "Projects",
      title: "Part I: Hardware",
      title_in_parts: "Nand2Tetris",
      blurb: "Build the hardware.",
      part_name: "project",
      number_from: 1,
      parts: ["p1", "p2"],
    },
    {
      id: "part-2",
      section: "nand2tetris",
      track: "Projects",
      title: "Part II: Software",
      title_in_parts: "Nand2Tetris",
      blurb: "Write the software.",
      part_name: "project",
      number_from: 6,
      parts: ["p6", "p7"],
    },
  ],
  activities: [
    chapter(1, "Getting Started"),
    chapter(2, "Programming a Guessing Game", { built: { title: "Guessing game", kind: "program", summary: "A guessing game" } }),
    chapter(3, "Common Programming Concepts"),
    chapter(4, "Understanding Ownership", { built: { title: "Ownership", kind: "program", summary: "Strings that move and borrow" } }),
    chapter(5, "Using Structs to Structure Related Data", { time: "2 evenings" }),
    courseActivity("rl1", "coding", "Rust", "Rustlings, part 1: Intro", {
      short_title: "Intro",
      unlock_points: 40,
      built: { title: "Rustlings intro", kind: "program", summary: "The first exercises, fixed" },
    }),
    courseActivity("rl2", "coding", "Rust", "Rustlings, part 2: Ownership drills", { short_title: "Ownership drills", after: "rl1", pairs_with: ["ch4", "ch5"] }),
    courseActivity("js1", "coding", "JavaScript", "JavaScript with Node, part 1: Basics", { short_title: "Basics" }),
    courseActivity("js2", "coding", "JavaScript", "JavaScript with Node, part 2: Functions", { short_title: "Functions", after: "js1" }),
    courseActivity("node-web-server", "coding", "JavaScript", "A small web server", {
      keep_going: [{ label: "Node's HTTP docs", url: "https://example.com/node-http" }],
    }),
    courseActivity("ai-1", "coding", "AI from scratch", "Call a model from Python", { unlock_points: 250 }),
    courseActivity("ai-2", "coding", "AI from scratch", "Let the model call your functions"),
    courseActivity("net-1", "coding", "Networking", "Fetch a web page with a socket"),
    courseActivity("net-2", "coding", "Networking", "A chat room"),
    courseActivity("net-3", "coding", "Networking", "A DNS lookup by hand"),
    courseActivity("web-1", "coding", "Web frameworks", "A Flask app"),
    courseActivity("web-2", "coding", "Web frameworks", "A React page"),
    courseActivity("h-1", "homelab", "Network", "Pi-hole by hand"),
    courseActivity("h-2", "homelab", "Network", "WireGuard by hand"),
    courseActivity("h-3", "homelab", "Services", "Self-host a service"),
    courseActivity("p1", "nand2tetris", "Projects", "Nand2Tetris, project 1: Boolean logic", { short_title: "Boolean logic" }),
    courseActivity("p2", "nand2tetris", "Projects", "Nand2Tetris, project 2: Boolean arithmetic", { short_title: "Boolean arithmetic", after: "p1" }),
    courseActivity("p6", "nand2tetris", "Projects", "Nand2Tetris, project 6: An assembler", { short_title: "An assembler", after: "p2" }),
    courseActivity("p7", "nand2tetris", "Projects", "Nand2Tetris, project 7: The VM", { short_title: "The VM", after: "p6" }),
  ],
};
/** progress_get's answer for courseCatalog, with the same unlock rule as progress::is_unlocked. */
export function courseProgressView(overrides: Partial<ProgressView["progress"]> = {}, points = 30): ProgressView {
  const progress = { ...progressView().progress, completed: [], ...overrides };
  return {
    progress,
    points,
    unlocked: courseCatalog.activities.filter((a) => a.unlock_points <= points && (!a.after || progress.completed.includes(a.after))).map((a) => a.id),
  };
}
const RUST_BOOK = "/home/me/HobbyHub/activities/rust-book";
/** The learner mid-course: chapters 1 and 2 finished, chapter 3 set up at step 2. */
export const midCourse = (): ProgressView => courseProgressView({ completed: ["ch1", "ch2"], setup_done: { ch1: RUST_BOOK, ch2: RUST_BOOK, ch3: RUST_BOOK } });
/** Chapter 3 just finished: chapter 4 is open and not set up yet. */
export const afterChapter3 = (): ProgressView => courseProgressView({ completed: ["ch1", "ch2", "ch3"], setup_done: { ch1: RUST_BOOK, ch2: RUST_BOOK, ch3: RUST_BOOK } });
// ---- A path: courseCatalog plus a three-course "Full-stack path" track after JavaScript ----
const pathCourse = (id: string, title: string, parts: string[]): CourseDef => ({
  id,
  section: "coding",
  track: "Full-stack path",
  title,
  blurb: `${title}, in one sentence.`,
  part_name: "part",
  number_from: 1,
  parts,
});
const pathPart = (id: string, course: string, n: number, short: string, after: string): Activity =>
  courseActivity(id, "coding", "Full-stack path", `${course}, part ${n}: ${short}`, { short_title: short, after });
const afterNodeServer = courseCatalog.activities.findIndex((a) => a.id === "node-web-server") + 1;
export const pathCatalog: Catalog = {
  ...courseCatalog,
  courses: [
    ...(courseCatalog.courses ?? []),
    pathCourse("typescript", "TypeScript", ["ts1", "ts2"]),
    pathCourse("node-api", "Node API with PostgreSQL", ["api1", "api2"]),
    pathCourse("react-typescript", "React with TypeScript", ["rt1", "rt2"]),
  ],
  activities: [
    ...courseCatalog.activities.slice(0, afterNodeServer),
    pathPart("ts1", "TypeScript", 1, "Types", "js2"),
    pathPart("ts2", "TypeScript", 2, "Generics", "ts1"),
    pathPart("api1", "Node API with PostgreSQL", 1, "Routes", "ts2"),
    pathPart("api2", "Node API with PostgreSQL", 2, "Tests", "api1"),
    pathPart("rt1", "React with TypeScript", 1, "Typed components", "api2"),
    pathPart("rt2", "React with TypeScript", 2, "Fetching data", "rt1"),
    ...courseCatalog.activities.slice(afterNodeServer),
  ],
  paths: [
    {
      id: "full-stack",
      section: "coding",
      track: "Full-stack path",
      blurb: "From TypeScript to a typed API and a React front end.",
      courses: ["typescript", "node-api", "react-typescript"],
      builds_on: ["javascript-with-node", "the-rust-book"],
    },
  ],
};
/** progress_get's answer for pathCatalog, with the same unlock rule as progress::is_unlocked. */
export function pathProgressView(overrides: Partial<ProgressView["progress"]> = {}, points = 30): ProgressView {
  const progress = { ...progressView().progress, completed: [], ...overrides };
  return {
    progress,
    points,
    unlocked: pathCatalog.activities.filter((a) => a.unlock_points <= points && (!a.after || progress.completed.includes(a.after))).map((a) => a.id),
  };
}
/** JavaScript and TypeScript finished: the Node API is open. */
export const afterTypeScript = (): ProgressView => pathProgressView({ completed: ["js1", "js2", "ts1", "ts2"] });
