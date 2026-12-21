# Hobby Hub

Hobby Hub is a desktop app for spending free time on things you build, solve or fix instead of on social media. It is for analytical people who can't always go out and don't want to do the arts: guided coding builds, puzzles, a homelab done by hand, Nand2Tetris, photo geolocation challenges, repairing free broken electronics, learning to contribute to open source, an essay editor and a reading list.

It is a personal project. Take whatever parts are useful to you. The content is only what I wanted to do; the catalog is a JSON file, so the app works just as well for entirely different activities.

It was vibe-coded, but with a clear intent: AI as a teacher that gets you off AI. The AI features explain, quiz and point at the problem, and they never write your code for you.

What it has:

- Integrated environments: each activity opens a workbench with an editor, a terminal and the course text side by side, and one click sets up the activity's folder and tools.
- Course content in the app: the Rust Book, Rust by Example, the Open Source Guides and the OverTheWire Bandit pages are bundled; other courses show as the live page next to your code.
- Result checks: many steps have a Check button that runs your program and says what is right, what is wrong and where to look.
- Points that unlock more activities. More gamification is planned, to help you keep coming back.

Hobby Hub runs on macOS only for now. It is built with [Tauri](https://tauri.app), which also targets Windows and Linux, so adding them is mostly a matter of testing the setup steps there.

![First-run setup](docs/screenshots/welcome.png)
![Home](docs/screenshots/home.png)
![A workbench with the Guide, the editor, the terminal and the Course pane, after a passed check](docs/screenshots/workbench.png)
![Settings: connecting Claude](docs/screenshots/settings.png)

## Install

You need a Mac with Apple silicon or Intel and about 10 GB of free space for the build tools and the build. Open Terminal (in Applications > Utilities) and paste these one at a time.

1. Install Homebrew, the package manager the setup script uses. Skip this if `brew --version` already prints a version.

   ```bash
   /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
   ```

   It asks for your Mac password and may install Apple's Command Line Tools (git and a compiler). When it finishes, it prints two or three commands under "Next steps"; run them, then open a new Terminal window. If it fails, see [brew.sh](https://brew.sh).

2. Get the code into a folder called `hobby-hub` in your home folder:

   ```bash
   git clone https://github.com/albert-paun/hobby-hub.git ~/hobby-hub
   ```

   If it says `xcode-select: note: no developer tools were found`, run `xcode-select --install`, wait for it to finish and run the clone again.

3. Run the setup script:

   ```bash
   cd ~/hobby-hub && ./scripts/install.sh
   ```

   It checks for Homebrew, the Command Line Tools, Node.js and Rust, installs what is missing with Homebrew (never with `sudo`), installs the Rust version the project pins, builds the app and puts it in `~/Applications/Hobby Hub.app`. The first build takes several minutes. If a step fails, the script stops and says what to do; fix that and run it again.

To update later:

```bash
cd ~/hobby-hub && ./scripts/update.sh
```

It downloads the latest code, builds it and publishes it to the installed app, which then shows "Update ready" and installs it when you quit it or press Restart now. Your progress and files are kept. If it says git could not update the folder, you changed files in `~/hobby-hub`; `git status` lists them.

## Connect your own Claude

The AI features (Understand my code, book suggestions, the feedback on a check and the pretend maintainer's code review) use Claude Code, the `claude` command-line tool. Everything else works without it. Open Settings > Claude in the app and pick one:

- **Claude Code with your own sign-in.** Install Claude Code with `brew install --cask claude-code` or `curl -fsSL https://claude.ai/install.sh | bash` (both from [Anthropic's setup page](https://code.claude.com/docs/en/setup)), run `claude` once in Terminal and sign in. The app finds `claude` on your login shell's PATH; "Choose claude…" picks another copy, which must answer `--version` with "Claude Code".
- **An Anthropic API key.** Claude Code still has to be installed. Paste the key in Settings > Claude and press Save key. It is stored in the macOS Keychain (service "Hobby Hub"), never in a file or a log, and is never shown again. The app passes it only to the `claude` process it starts, as `ANTHROPIC_API_KEY`. Remove key deletes it.

Your Claude Code setup (`~/.claude`, its MCP servers and plugins) is used as it is and never written to.

## First run and Settings

The first start shows a short setup in three steps, all optional:

- **What you already know**: your skills with a level each (beginner, intermediate or advanced), what you are new to, and the languages you are learning. Every AI prompt gets this, so explanations start at your level and compare new things to what you know.
- **Reading and writing**: what you like to read, the books you enjoyed most and the ones you have already read (never suggested, never worth points), and your own writing topics.
- **Connect Claude**: as above.

Settings has the same fields, plus Advanced (this computer only): extra lines and links for a section's notice box, sites that always open in your browser, read-only MCP tools that Understand my code may use, and the message shown when Claude is signed out. Nothing in Settings is sent anywhere except into the prompts of your own Claude runs.

## Sections

The sidebar lists Home, Coding, Puzzles, Homelab, Nand2Tetris, Geolocation, Electronics repair, Open source, Understand my code, Writing, Reading and Settings, with your points and the next unlock at the bottom. Home shows what you have started, up to three activities to try next and anything recently unlocked.

Finishing an activity earns points, and points only unlock more activities. There are no streaks, deadlines or reminders, and nothing expires.

- **Coding**: small builds in Rust, JavaScript, networking in Python, PortSwigger SQL injection labs, an AI chat loop, Tauri, Flask, React, Rustlings and more. Each card says whether it starts from scratch or uses some Python or SQL.
- **Puzzles**: Advent of Code in Python, OverTheWire Bandit, picoCTF.
- **Homelab**: if you have a home server (a Raspberry Pi or an old laptop), understand and redo parts of it by hand: Pi-hole, WireGuard, network mapping, one self-hosted service and scanning your own server, with a lab notebook and a terminal for ssh.
- **Nand2Tetris**: the 12 projects of the free Nand to Tetris course, from logic gates to a computer, an assembler, a VM translator, a game in Jack, a compiler and an OS. Projects 1-5 run in the course's online IDE. Projects 6-12 are written here (Python, and Jack for 9 and 12) and tested with the course's own tools, which need Java; setup downloads the course's desktop software (a zip under 1 MB on Google Drive) and checks its SHA-256 before unpacking it.
- **Geolocation**: working out where and when a photo or video was taken, using only published challenges and guides (Bellingcat, Sofia Santos's OSINT exercises, GeoHints, SunCalc, OpenStreetMap search). A Rules box says never to use it on real people.
- **Electronics repair**: fixing devices people give away for free, with iFixit's guides. The only purchase is a cheap precision screwdriver set. A Safety box covers mains devices, capacitors and lithium batteries, and `safety.md` is the checklist before each repair.
- **Open source**: learning git by hand, a practice contribution, then real ones. See below.
- **Understand my code**: a chat with Claude about a folder, a file, pasted code or a git URL, in teaching mode.
- **Writing**: an essay editor that saves markdown.
- **Reading**: non-fiction above 4.0 on Goodreads, graded readers for the languages you are learning, and "More suggestions" from Claude.

### Open source

The path starts with "How contributing to open source works" (the words and steps from fork to pull request). A Before you contribute box lists the rules to follow, says not to open AI-written pull requests, and reminds you to check your employer's open source policy, if you have a job, before posting on a real project.

- **Git by hand**: Learn Git Branching and Oh My Git! in the browser, then six situations typed by hand in a real repository: commits, a branch, a merge, a merge conflict, a rebase and keeping a fork in sync. `python3 check.py` prints PASS or FAIL for each check with a hint, and ends with `Solved.`.
- **Practice contribution**: one whole contribution to tinyquery, a small Python and SQL tool with a real bug, all on your Mac. A Project view stands in for GitHub (fork, issues, pull request, checks), and every git command is one you type. Maya Chen, the maintainer, is Claude with read-only tools: she reviews the fix, the test and the CONTRIBUTING rules and never writes code for you. After her first review she merges a change to the same query, so you resolve a real conflict.
- **After the course**: GitHub's free Skills courses and an egghead video course, a first real pull request to First Contributions, bug reports with Firefox Nightly and Discord Canary, a Fedora VM (VMware Fusion or UTM) for Test Days, triage of SQLFluff and Firefox bugs, and a first real fix in SQLFluff or a docs fix in a Python library you use.

### Workbench

A VS Code-style layout built on Monaco (the editor inside VS Code) and xterm.js, all bundled:

- an Explorer (the activity's files) and a Guide (numbered steps, a button per step command, Read buttons for the course text, Check buttons, Docs links)
- editor tabs with VS Code shortcuts and IntelliSense for JS/TS/JSON/CSS/HTML
- terminal tabs at the bottom (`+` opens another; Cmd+` shows or hides them)
- the Course pane right of the editor: bundled courses in a reader with contents and the licence at the end of each page, every other course as the live page in an embedded browser view. Sign-in sites (Discord, Facebook, eBay, Firefox add-ons) and downloads open in your browser.
- Run (or F5) saves and runs the activity; Mark done adds its points.

A Check runs a command from the built-in catalog (never a shell string, never `sudo`) in the activity folder with a time limit, and shows each expectation as passed or not, with what was expected and what you got, plus a hint that points to where to look. "Ask Claude for feedback" adds a short comment from Claude with one hint and no code.

## How the AI is used

Every AI feature runs your installed Claude Code like this:

```
claude -p --output-format stream-json --verbose --permission-mode dontAsk --permission-prompts none --setting-sources user \
  --tools=<list> --allowedTools=<list> [--strict-mcp-config] [--no-session-persistence | --session-id <uuid> | --resume <uuid>]
```

- The prompt goes on stdin, never on the command line.
- `--permission-mode dontAsk` refuses every tool not in `--allowedTools`, whatever your own default mode is.
- Only read-only tools are listed: `Read`, `Grep`, `Glob`, and `WebSearch` and `WebFetch` where the feature needs the web. No run gets `Bash`, `Edit`, `Write` or `NotebookEdit`, so Claude cannot change your files.
- Understand my code lets Claude read files outside the loaded folder and fetch web pages, so only load code you trust.
- `--strict-mcp-config` (no MCP servers) is passed on every run, except Understand my code when you have listed read-only MCP tools in Settings; then your MCP servers load and only those tools are allowed. Names that suggest writing (write, edit, delete, create, run, push and so on) are refused.
- `--setting-sources user` loads your own `~/.claude` settings (and any managed settings) but not the `.claude` settings of the folder being read. `claude -p` skips the folder trust prompt, so without it a cloned repository's hooks or `env` settings could run.
- The app passes no `--settings`, `--mcp-config`, `--agent`, `--model` or permission-skipping flags.
- Every prompt starts in teaching mode: explain, ask, quiz, never write or fix the code. An answer that contains code is asked for again once, and any code left is removed before you see it.

## Updates

`npm run release` (which `scripts/install.sh` and `scripts/update.sh` call) builds the app with a build id, zips it into `~/Library/Application Support/dev.hobbyhub.desktop/updates/` and writes `latest.json` there last. The first run installs the app in `~/Applications` instead. The installed app reads `latest.json` when it starts and when its window gains focus, shows "Update ready", and installs the new build on Restart now or when it closes: the zip is checked against the SHA-256 in `latest.json` and the old bundle is put back if anything fails.

Updates never use the network: each Mac builds its own copies from its own clone, so there is no download server and no signing key. Builds in `src-tauri/target`, `npx tauri dev` and copies anywhere else never update themselves.

## Where data lives

- Settings: `~/Library/Application Support/dev.hobbyhub.desktop/settings.json` (no secrets; an API key is in the Keychain).
- Progress: `~/Library/Application Support/dev.hobbyhub.desktop/progress.json`. Points are worked out from it, never stored.
- Workspace: `~/HobbyHub/`, created on first use: `activities/<id>/` (your activity folders), `understand/` (git clones and pasted snippets), `writing/` (essays) and `.runs/books/` (the working folder for book suggestions).
- The activity catalog (`src-tauri/catalog/activities.json`), the course text (`src-tauri/content/`) and the seed books (`src-tauri/data/books.json`) are built into the app.

The editor and terminal file commands are limited to `~/HobbyHub`. The app opens no listening sockets, and closing the window stops its terminals, setup steps and Claude runs.

## Developer commands

```sh
npm install                 # uses the public npm registry via the project .npmrc
npx tauri dev               # run the app in development (Vite on 127.0.0.1:1420)
npm run check               # eslint, tsc, vitest, cargo fmt --check, clippy -D warnings, cargo test
cargo test --manifest-path src-tauri/Cargo.toml --test setup_e2e     # real setup + Run through the terminal
cargo test --manifest-path src-tauri/Cargo.toml --test course_e2e    # the whole practice contribution with a stub reviewer
cargo test --manifest-path src-tauri/Cargo.toml --test git_practice  # the six git situations
cargo test --manifest-path src-tauri/Cargo.toml --test checks_e2e    # step checks: wrong answers fail, right ones pass
python3 scripts/fetch-course-content.py  # rebuild the bundled course text from its pinned commits
npx tauri build --bundles app   # -> src-tauri/target/release/bundle/macos/Hobby Hub.app
npm run release             # build, publish to the local update channel, install on first run
```

Live tests that need the network or Claude Code are ignored by default:

```sh
cargo test --manifest-path src-tauri/Cargo.toml -- --ignored --test-threads=1
```

They cover real installs, Claude explaining a sample project and declining to write code, book suggestions, feedback on a wrong program, Maya's reviews, and every seed book's Goodreads score. Each Claude test checks that Claude changed no file in the folder it read and that your Claude configuration is unchanged. Set `HOBBYHUB_LIVE_SETTINGS` to a `settings.json` to run them with that profile and those MCP tools.

`rust-toolchain.toml` pins Rust 1.94.1. App icons are generated from `src-tauri/app-icon.png` (drawn by `python3 scripts/make-icon.py`) with `npx tauri icon src-tauri/app-icon.png`.

## Goodreads rule

A book appears only if its average rating on its own `https://www.goodreads.com/book/show/<id>` page is above 4.0. For new suggestions the app fetches each page itself, and the page score wins over whatever Claude reported. If Goodreads blocks the fetch, the app uses the score in Claude's search evidence only when that evidence contains the number, and the card says so. Goodreads rate-limits bursts, so fetches are spaced about 4 seconds apart.

## Network caveats

Some parts need sites that a school or work network may block: tool installs (crates.io, npm, PyPI, Homebrew), Bandit over ssh on port 2220, Advent of Code, picoCTF, PortSwigger, Goodreads, the Nand2Tetris software download (Google Drive) and online IDE, Bellingcat, iFixit, GitHub, Fedora and Mozilla sites, and the Fedora ISO (about 3 GB). If one fails, do that activity on another network.

## Credits

Hobby Hub is built on other people's work. Thank you to all of them.

### Bundled course text

These are copied into the app, each with its own licence and attribution kept; `src-tauri/content/SOURCES.md` has the pinned commits and why each may be redistributed in an AGPL-3.0 project.

| Source | Licence |
|---|---|
| [The Rust Programming Language](https://doc.rust-lang.org/book/) by Steve Klabnik, Carol Nichols and Chris Krycho, with contributions from the Rust Community ([rust-lang/book](https://github.com/rust-lang/book)) | MIT or Apache-2.0 |
| [Rust by Example](https://doc.rust-lang.org/rust-by-example/) by the Rust Community ([rust-lang/rust-by-example](https://github.com/rust-lang/rust-by-example)) | MIT or Apache-2.0 |
| [Open Source Guides](https://opensource.guide/) by the Open Source Guides authors ([github/opensource.guide](https://github.com/github/opensource.guide)) | CC BY 4.0 |
| [OverTheWire Bandit](https://overthewire.org/wargames/bandit/) level pages ([OverTheWireOrg/OverTheWire-website](https://github.com/OverTheWireOrg/OverTheWire-website)) | MIT |

### Courses, games and guides linked from the activities

Shown as the live page or opened in your browser; nothing is copied.

| Resource | Licence or terms |
|---|---|
| [Rustlings](https://rustlings.rust-lang.org/) | MIT |
| [Nand to Tetris](https://www.nand2tetris.org/) and its [online IDE](https://nand2tetris.github.io/web-ide/) (Noam Nisan and Shimon Schocken) | CC BY-NC-SA 3.0 |
| [iFixit](https://www.ifixit.com/) guides and Answers | CC BY-NC-SA 3.0 |
| [GitHub Skills](https://skills.github.com/) | MIT |
| [Learn Git Branching](https://learngitbranching.js.org/) | MIT |
| [Oh My Git!](https://ohmygit.org/) | Blue Oak Model License 1.0.0 |
| [First Contributions](https://github.com/firstcontributions/first-contributions) | MIT |
| [PortSwigger Web Security Academy](https://portswigger.net/web-security) | Proprietary, free to use |
| [Advent of Code](https://adventofcode.com/) by Eric Wastl | Free to use, not to copy |
| [picoCTF](https://picoctf.org/) | Proprietary, free to use |
| [Implement DNS in a weekend](https://implement-dns.wizardzines.com/) by Julia Evans | No open licence; free to read |
| [Bellingcat](https://www.bellingcat.com/) guides, [toolkit](https://bellingcat.gitbook.io/toolkit), [Challenge site](https://challenge.bellingcat.com/) and [OpenStreetMap Search](https://osm-search.bellingcat.com/) | No open licence; free to use |
| [Sofia Santos's OSINT exercises](https://gralhix.com/) | No open licence; free to use |
| [GeoHints](https://geohints.com/), [Plonkit](https://www.plonkit.net/), [SunCalc](https://www.suncalc.org/), [Overpass Turbo](https://overpass-turbo.eu/), [InVID-WeVerify](https://www.invid-project.eu/) | Free to use |
| [egghead: How to Contribute to an Open Source Project on GitHub](https://egghead.io/courses/how-to-contribute-to-an-open-source-project-on-github) by Kent C. Dodds | Free to watch |
| [Coursera: Build a Modern Computer from First Principles](https://www.coursera.org/learn/build-a-computer) | Free to audit |
| [The Restart Project](https://therestartproject.org/), [Freecycle](https://www.freecycle.org/), [Olio](https://olioapp.com/) | Free to use |
| [Google Maps](https://www.google.com/maps) and [Google Earth](https://earth.google.com/web/) | Google's terms of service; free to use |
| [rustup](https://rustup.rs/) and [Adoptium Temurin](https://adoptium.net/) (installed by you when an activity needs them, not shipped) | MIT or Apache-2.0; GPL-2.0 with the Classpath Exception |
| [MDN Web Docs](https://developer.mozilla.org/) | CC BY-SA 2.5 (prose), CC0 or MIT (code) |
| [react.dev](https://react.dev/), [Tauri docs](https://v2.tauri.app/), [Flask docs](https://flask.palletsprojects.com/), [Vite](https://vite.dev/), [mitmproxy docs](https://docs.mitmproxy.org/) | CC BY 4.0, MIT, BSD-3-Clause, MIT, MIT |
| [Pi-hole docs](https://docs.pi-hole.net/), [OWASP WSTG](https://owasp.org/www-project-web-security-testing-guide/), [Docker docs](https://docs.docker.com/) | CC BY-SA 4.0, CC BY-SA 4.0, Apache-2.0 |
| [WireGuard](https://www.wireguard.com/), [Caddy](https://caddyserver.com/), [Nmap](https://nmap.org/), [systemd](https://www.freedesktop.org/wiki/Software/systemd/), [awesome-selfhosted](https://github.com/awesome-selfhosted/awesome-selfhosted) | Reference pages |
| [Python](https://docs.python.org/3/), [Node.js](https://nodejs.org/), [RFC Editor](https://www.rfc-editor.org/), [Chrome DevTools](https://developer.chrome.com/docs/devtools), [OpenAI](https://platform.openai.com/docs) and [Anthropic](https://docs.anthropic.com/) API docs, [the HAR 1.2 spec](http://www.softwareishard.com/blog/har-12-spec/) | Reference pages |
| [Fedora](https://fedoraproject.org/) (docs, wiki, Test Days, Bugzilla), [Mozilla](https://www.mozilla.org/) (Bugzilla, support, source docs, Firefox Nightly), [Discord testing clients](https://support.discord.com/hc/en-us/articles/360035675191-Discord-Testing-Clients), [UTM](https://getutm.app/), [VMware Fusion](https://www.vmware.com/products/desktop-hypervisor/workstation-and-fusion), [Linux Mint](https://linuxmint.com/), [ChromeOS Flex](https://chromeos.google/products/chromeos-flex/), [Arch wiki and AUR](https://wiki.archlinux.org/), [SQLFluff](https://github.com/sqlfluff/sqlfluff), [PyPI](https://pypi.org/), [goodfirstissue.dev](https://goodfirstissue.dev/), [Up For Grabs](https://up-for-grabs.net/), [GitHub Docs](https://docs.github.com/), [LeechBlock NG](https://addons.mozilla.org/firefox/addon/leechblock-ng/), [uBlock Origin](https://github.com/gorhill/uBlock) | Reference pages and tools |
| [Goodreads](https://www.goodreads.com/) | Book scores are read from its public book pages |

### Libraries shipped in the app

| Library | Licence |
|---|---|
| [Tauri](https://tauri.app) 2 with [tauri-plugin-dialog](https://github.com/tauri-apps/plugins-workspace) and [tauri-plugin-opener](https://github.com/tauri-apps/plugins-workspace), and [@tauri-apps/api](https://github.com/tauri-apps/tauri) | Apache-2.0 or MIT |
| [Monaco Editor](https://github.com/microsoft/monaco-editor) | MIT |
| [Lucide](https://lucide.dev) icon path data in `src/ui/icons.ts` ([lucide-icons/lucide](https://github.com/lucide-icons/lucide)); some of those icons come from [Feather](https://github.com/feathericons/feather) by Cole Bemis | ISC; MIT for the Feather icons. Full notices in `src/ui/LICENSE-lucide.txt` |
| [xterm.js](https://github.com/xtermjs/xterm.js) and [@xterm/addon-fit](https://github.com/xtermjs/xterm.js) | MIT |
| [marked](https://github.com/markedjs/marked) | MIT |
| [DOMPurify](https://github.com/cure53/DOMPurify) | MPL-2.0 or Apache-2.0 |
| [portable-pty](https://github.com/wezterm/wezterm/tree/main/pty) | MIT |
| [include_dir](https://github.com/Michael-F-Bryan/include_dir) | MIT |
| [serde](https://serde.rs/), [serde_json](https://github.com/serde-rs/json), [regex](https://github.com/rust-lang/regex), [dirs](https://github.com/dirs-dev/dirs-rs), [ureq](https://github.com/algesten/ureq), [libc](https://github.com/rust-lang/libc), [sha2](https://github.com/RustCrypto/hashes), [uuid](https://github.com/uuid-rs/uuid), [security-framework](https://github.com/kornelski/rust-security-framework) | MIT or Apache-2.0 |

Built with [Vite](https://vite.dev/), [TypeScript](https://www.typescriptlang.org/), [Vitest](https://vitest.dev/), [ESLint](https://eslint.org/) and [jsdom](https://github.com/jsdom/jsdom) (MIT, Apache-2.0, MIT, MIT, MIT). Their full licence texts are in `node_modules` and the Cargo registry after installing.

## Licence

Copyright (C) 2026 albert-paun. Licensed under the GNU Affero General Public License v3.0 only; see [LICENSE](LICENSE).

The bundled course text keeps its own licences (see Credits and `src-tauri/content/SOURCES.md`).
