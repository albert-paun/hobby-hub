# Hobby Hub

Hobby Hub is a desktop app for spending free time on things you build, solve or fix instead of on social media. It is for analytical people who can't always go out and don't want to do the arts: guided coding builds, puzzles, a homelab done by hand, Nand2Tetris, photo geolocation challenges, repairing free broken electronics, learning to contribute to open source, an essay editor and a reading list.

It is a personal project. Take whatever parts are useful to you. The content is only what I wanted to do; the catalog is a JSON file, so the app works just as well for entirely different activities.

It was vibe-coded, but with a clear intent: AI as a teacher that gets you off AI. The AI features explain, quiz and point at the problem, and they never write your code for you.

What it has:

- Integrated environments: each activity opens a workbench with an editor, a terminal and the course text side by side, and one click sets up the activity's folder and tools.
- Course content in the app: the Rust Book, Rust by Example, the Open Source Guides and the OverTheWire Bandit pages are bundled; other courses show as the live page next to your code.
- Result checks: many steps have a Check button that runs your program and says what is right, what is wrong and where to look.
- Points that unlock more activities, and a quiet motivation layer built into the screens: a Tonight card that resumes exactly where you stopped, a short recap after each session, a shelf of the things you built, skill levels, a weekly rhythm and an optional evening prompt. See [Motivation](#motivation).

Hobby Hub runs on macOS only for now. It is built with [Tauri](https://tauri.app), which also targets Windows and Linux, so adding them is mostly a matter of testing the setup steps there.

![First-run setup](docs/screenshots/welcome.png)
![Home: the Tonight card with the step to continue, its progress bar and the week's evenings, then Continue and the totals](docs/screenshots/home.png)
![A workbench: the Lesson at step 6 over chapter 3.5 of The Rust Book after a passed check, with the nearest milestone and a revealed idea to build, the square-numbers program in the editor and the Check tab](docs/screenshots/workbench.png)
![Progress: the Built shelf with each program's real output, chips, notes and casebook entries](docs/screenshots/progress.png)
![Settings: the Motivation switches](docs/screenshots/settings.png)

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

Settings has the same fields, plus Motivation (the switches listed under [Motivation](#motivation)) and Advanced (this computer only): extra lines and links for a section's notice box, sites that always open in your browser, read-only MCP tools that Understand my code may use, and the message shown when Claude is signed out. Nothing in Settings is sent anywhere except into the prompts of your own Claude runs.

## Sections

The sidebar lists Home, Progress, Coding, Puzzles, Homelab, Nand2Tetris, Geolocation, Electronics repair, Open source, Understand my code, Writing, Reading and Settings, with your points and the next unlock at the bottom. Home starts with the Tonight card (see [Motivation](#motivation)), then what else you have started, up to three activities to try next and anything recently unlocked. Progress holds what you built, your skills, your records and a page per month.

Finishing an activity earns points, and points only unlock more activities. There are no streaks, deadlines or lives, and nothing expires; the only reminder is the evening prompt, which is off until you switch it on.

- **Coding**: whole courses that run to the end of their source: the Rust Book, Rustlings and Rust by Example, MDN's JavaScript Guide with Node, Implement DNS in a weekend, PortSwigger's Web Security Academy (every server-side and client-side topic), Flask's tutorial and Learn React. After the JavaScript courses comes the Full-stack path, six numbered courses in order: TypeScript (the whole Handbook), a Node.js API with Fastify on a local PostgreSQL, React with TypeScript, Rust and WebAssembly, machine learning with the scikit-learn MOOC, and a capstone, a spending tracker that uses all of them. Next to them are single projects: a web server, sockets, mitmproxy, an AI chat loop and Tauri apps. Each card says whether it starts from scratch or uses some Python or SQL.
- **Puzzles**: all of Advent of Code 2015 in Python, every OverTheWire Bandit level, and five picoCTF puzzles in each of its six categories.
- **Homelab**: if you have a home server (a Raspberry Pi or an old laptop), understand and redo parts of it by hand: Pi-hole, WireGuard, network mapping, one self-hosted service and scanning your own server, with a lab notebook and a terminal for ssh.
- **Nand2Tetris**: the 12 projects of the free Nand to Tetris course, from logic gates to a computer, an assembler, a VM translator, a game in Jack, a compiler and an OS. Projects 1-5 run in the course's online IDE. Projects 6-12 are written here (Python, and Jack for 9 and 12) and tested with the course's own tools, which need Java; setup downloads the course's desktop software (a zip under 1 MB on Google Drive) and checks its SHA-256 before unpacking it.
- **Geolocation**: working out where and when a photo or video was taken, using only published challenges and guides (Bellingcat, Sofia Santos's OSINT exercises, GeoHints, SunCalc, OpenStreetMap search). A Rules box says never to use it on real people.
- **Electronics repair**: fixing devices people give away for free, with iFixit's guides. The only purchase is a cheap precision screwdriver set. A Safety box covers mains devices, capacitors and lithium batteries, and `safety.md` is the checklist before each repair.
- **Open source**: learning git, all of Learn Git Branching and Oh My Git!, a practice contribution, then real ones and every Open Source Guide. See below.
- **Understand my code**: a chat with Claude about a folder, a file, pasted code or a git URL, in teaching mode.
- **Writing**: an essay editor that saves markdown.
- **Reading**: non-fiction above 4.0 on Goodreads, graded readers for the languages you are learning, and "More suggestions" from Claude.

### Open source

The path starts with "How contributing to open source works" (the words and steps from fork to pull request). A Before you contribute box lists the rules to follow, says not to open AI-written pull requests, and reminds you to check your employer's open source policy, if you have a job, before posting on a real project.

- **Git**: all 36 levels of Learn Git Branching in the browser and all twelve chapters of Oh My Git!, then Git by hand, six situations typed by hand in a real repository: commits, a branch, a merge, a merge conflict, a rebase and keeping a fork in sync. `python3 check.py` prints PASS or FAIL for each check with a hint, and ends with `Solved.`.
- **Practice contribution**: one whole contribution to tinyquery, a small Python and SQL tool with a real bug, all on your Mac. A Project view stands in for GitHub (fork, issues, pull request, checks), and every git command is one you type. Maya Chen, the maintainer, is Claude with read-only tools: she reviews the fix, the test and the CONTRIBUTING rules and never writes code for you. After her first review she merges a change to the same query, so you resolve a real conflict.
- **After the course**: GitHub's free Skills courses and an egghead video course, a first real pull request to First Contributions, bug reports with Firefox Nightly and Discord Canary, a Fedora VM (VMware Fusion or UTM) for Test Days, triage of SQLFluff and Firefox bugs, a first real fix in SQLFluff or a docs fix in a Python library you use, and the twelve Open Source Guides written for maintainers.

### Workbench

A VS Code-style layout built on Monaco (the editor inside VS Code) and xterm.js, all bundled:

- the activity bar on the left: Lesson, Explorer (the activity's files) and Project
- the Lesson column: "Step 3 of 7" with one segment per step, and the current step as a card with its command (Run, or Type when part of it needs filling in), its check and Done · next step. The step's reading sits right under the card: bundled courses in a reader with contents, read marks, a reading bar and copy buttons on code blocks, and the place you stopped saved per page; every other course as the live page in an embedded browser view. Steps are never locked, and a step can be marked done by hand. Sign-in sites (Discord, Facebook, eBay, Firefox add-ons) and downloads open in your browser.
- editor tabs with VS Code shortcuts, IntelliSense for JS/TS/JSON/CSS/HTML and word wrap
- autosave like VS Code: files save a second after you stop typing, when you click away, switch tabs or leave the window, and before Run, a check or a step command. If a file changed on disk meanwhile, a bar above the editor lets you choose which version to keep instead of overwriting it.
- terminal tabs at the bottom (`+` opens another; Cmd+` shows or hides them), with a Check tab next to them for activities whose steps have checks
- Cmd+F works on every screen: in the editor, a terminal and the writing editor it opens their own find; everywhere else (Home, Progress, section pages, Settings, the Lesson and its reader, the Check tab) a find bar searches the page's text, with Cmd+G and Cmd+Shift+G for the next and previous match. Pages in the embedded browser view keep their own find. Cmd+A, undo and redo act on whichever part has focus.
- Run (or F5) saves and runs the activity; Mark done adds its points.

A Check runs a command from the built-in catalog (never a shell string, never `sudo`) in the activity folder with a time limit. The Check tab lists each expectation as passed or not; when one fails it comes first, with the first difference, what was expected and what you got, plus a hint that points to where to look. A passed check marks its step done. "Ask Claude for feedback" adds a short comment from Claude with one hint and no code.

Progress is shown, never required: step and page bars on activity cards and in Continue on Home, a row of totals on Home, a bar toward the next unlock under your points, and a card after Mark done that lists what it opened. Nothing expires or resets, and steps and pages earn no points; points still come only from finishing activities, books and writing.

Each of these rests on a finding about motivation:

- The step segments and the bar toward the next unlock use the goal-gradient effect: people put in more effort as a visible goal gets closer (Hull 1932; Kivetz, Urminsky and Zheng 2006).
- The step and page bars on cards and in Continue follow the progress principle: seeing small wins in meaningful work is a strong daily motivator (Amabile and Kramer 2011). Showing the next step lets you recognise where you were instead of recalling it.
- The reading bar and the totals on Home are performance feedback, which supports the feeling of competence (Sailer et al. 2017). The totals never fall on their own, so there is no loss framing of the kind that makes streaks feel coercive.
- The card after Mark done is informational feedback, which self-determination theory finds supports intrinsic motivation where controlling feedback undermines it (Ryan and Deci 2000).
- Check results talk about the task, not the person, and a failed check is "Not yet", because task-focused feedback helps and feedback about the self can hurt (Kluger and DeNisi 1996; Hattie and Timperley 2007).
- Steps and pages earn no points, because expected rewards for doing a task lower intrinsic interest in it (overjustification; Deci, Koestner and Ryan 1999).

### Adding a course

Courses are data, so a new one needs no code change:

1. Add the activity to `src-tauri/catalog/activities.json` with 4 to 8 steps.
2. Give a step a `read` URL for the page it is about, and a `check` where its result can be tested.
3. Optionally bundle the course text: add the source to `SOURCES` in `scripts/fetch-course-content.py`, pinned to a commit, and run it. It writes `src-tauri/content/<id>/`, and links to those pages then open in the reader.
4. For bundled text, list the activity's `reading` ranges (`source`, `from`, `to` pages); a step that covers several pages can add `read_to`.
5. In step texts, write "below" for the step's own page, and "from Docs" only for another link of the activity.

A course with several parts is declared in the file's `courses` list, so its section page shows one card for it:

1. Give it an `id` that is not an activity id, its `section` and `track`, a `title`, a one-sentence `blurb`, and `part_name` (`chapter`, `part` or `project`). Add `by` and `source` when the source has an author.
2. List its activities in order in `parts`. They sit next to each other in the activities list, in that order, and each one after the first has `after` set to the part before it and `unlock_points` 0.
3. Title each part "{course title}, {part_name} {n}: {short title}" and give it that `short_title`. Every part ends with a step that starts "Finished:" and names the part that opens next, and later parts may have 3 steps.
4. Add `keep_going` links (at most 5) to the course, or to a single activity with no end, for what to do after it: a `url`, or a `course` id for another course in Hobby Hub.

Courses meant to be taken in order can form a path, declared in the file's `paths` list. Its track on the section page then shows the path's blurb, a "Builds on" line, how many of its courses are finished and "Step n of N" on each card:

1. Give it an `id` that is not an activity or course id, its `section` and `track`, and a one-sentence `blurb`.
2. List 2 to 10 course ids in `courses`, in the order they sit in the catalog. Every activity of that section and track must be in one of them.
3. Optionally name up to 3 courses outside the path in `builds_on`; they are linked from the "Builds on" line.

`cargo test` checks the catalog: every range, read page and "below" or "from Docs" has to match something real, and every course's parts, titles and links have to follow the rules above. The Lesson, progress, checks and copy buttons then work as they do for the existing courses.

## Motivation

The aim is an app you want to open on an ordinary evening and leave feeling you got something done. The course material is the same as without it: there are no quizzes, mascots, lives or points for steps. The mechanics below live inside the existing screens, and each one is based on published research. The stronger hooks have a switch in Settings > Motivation and are on by default; the rest have no switch, because they only show information about your own work where you look for it.

| | What it does | Where | Switch |
|---|---|---|---|
| 1 | **Tonight**: one button that resumes the exact step, the page at the place you stopped and the editor at the line you were on, with an estimated time | Top of Home | No switch |
| 2 | **Session recap**: what you built, pages read, checks passed, skill movement and the distance to the next milestone, ending on the win and a teaser of the next step | The pause sheet, or one line on Home the next time (click it for the whole recap) | No switch |
| 3 | **Built**: a shelf of the real things you made: programs with their code and real output, Nand2Tetris chips, notes, casebook entries, essays, pull request links and repair photos | Progress, and the line after finishing an activity | No switch |
| 4 | **Skills**: Rust, Python, networking, hardware, OSINT, Git, writing and more gain levels from real steps; each level says what it lets you build, and a row opens to show every level. No rank titles | Progress, the step card, the recap | No switch |
| 5 | **Head start and finish lines**: setting up counts as the first segment, so a course never sits at 0%, and "2 steps to finish …" shows when a milestone is close | Lesson header, activity cards, Tonight | No switch |
| 6 | **Surprises**: now and then a finished step reveals a bonus section, an idea you can build now or a related activity; never points, at most one an evening | Under the step card | Surprises |
| 7 | **Weekly rhythm**: "This week" with seven dots that start again each Monday; a missed day loses nothing | Tonight card | Weekly rhythm |
| 8 | **Feedback**: a short animation and a quiet sound when a check passes, a step is done or an activity is finished | Lesson | Sounds (the animations stay) |
| 9 | **Evening prompt**: one quiet macOS notification at the time you pick, naming tonight's step; none on evenings you already worked | Notification Centre | Evening prompt, off until you switch it on |
| 10 | **Pause this session?**: on Cmd+Q in the middle of a working session, a sheet with the session's recap, the nearest milestone and what's next. Keep going is the default; Pause and quit (or a second Cmd+Q) leaves at once. It asks once per session and again only after another step | Over any screen | Ask before pausing a session |
| 11 | **Dock badge**: a 1 on the app icon while tonight's step is waiting, gone once you have worked that evening | Dock | Dock badge, and "Also show it while Hobby Hub is closed" |
| 12 | **Weekly intention**: a goal you set yourself, 1 to 7 evenings, or none | The week row on Tonight | Weekly rhythm |
| 13 | **Personal records**: best week, most pages in an evening and longest working session, against yourself only | Progress, and the recap when one is beaten | No switch |
| 14 | **Set completion**: "Rust: 2 of 3 finished" for each track | Section pages, the line after finishing | No switch |
| 15 | **Monthly summary**: evenings, time worked, steps, pages, what you built, skills and records for a month | A line on Home in the first days of a month, and a page per month under Progress | No switch |
| 16 | **Previews**: each locked activity says what you will be able to build | Locked cards and the "Now open" list after finishing | No switch |

Cmd+F on every screen is part of the same work; see [Workbench](#workbench).

Notes:

- The evening prompt and the closed-app badge need macOS notification permission, which is asked only when you tick one of them. The badge while the app is closed works only while Hobby Hub is kept in the Dock; with that box off, the badge shows only while the app is open.
- Sessions, records and the week start with the release that added them. The Built shelf is filled from the activities you had already finished, and skills count every step already done.
- Nothing here changes points, and switching a mechanic off loses nothing: revealed extras stay revealed and evenings are still logged.

Research behind each mechanic:

1. Tonight: Fogg, B. J. (2009). A behavior model for persuasive design. *Persuasive '09*, ACM. Ovsiankina, M. (1928). Die Wiederaufnahme unterbrochener Handlungen. *Psychologische Forschung*, 11, 302-379. Zeigarnik, B. (1927). Das Behalten erledigter und unerledigter Handlungen. *Psychologische Forschung*, 9, 1-85. Masicampo, E. J., & Baumeister, R. F. (2011). Consider it done! *Journal of Personality and Social Psychology*, 101(4), 667-683. Buehler, R., Griffin, D., & Ross, M. (1994). Exploring the "planning fallacy". *Journal of Personality and Social Psychology*, 67(3), 366-381.
2. Session recap: Kahneman, D., Fredrickson, B. L., Schreiber, C. A., & Redelmeier, D. A. (1993). When more pain is preferred to less: Adding a better end. *Psychological Science*, 4(6), 401-405. Fredrickson, B. L., & Kahneman, D. (1993). Duration neglect in retrospective evaluations of affective episodes. *Journal of Personality and Social Psychology*, 65(1), 45-55. Amabile, T. M., & Kramer, S. J. (2011). *The Progress Principle*. Harvard Business Review Press. Loewenstein, G. (1994). The psychology of curiosity. *Psychological Bulletin*, 116(1), 75-98.
3. Built: Norton, M. I., Mochon, D., & Ariely, D. (2012). The IKEA effect: When labor leads to love. *Journal of Consumer Psychology*, 22(3), 453-460.
4. Skills: Ryan, R. M., & Deci, E. L. (2000). Self-determination theory and the facilitation of intrinsic motivation, social development, and well-being. *American Psychologist*, 55(1), 68-78. Sailer, M., Hense, J. U., Mayr, S. K., & Mandl, H. (2017). How gamification motivates. *Computers in Human Behavior*, 69, 371-380. Mekler, E. D., Brühlmann, F., Tuch, A. N., & Opwis, K. (2017). Towards understanding the effects of individual gamification elements on intrinsic motivation and performance. *Computers in Human Behavior*, 71, 525-534. Oyserman, D. (2009). Identity-based motivation. *Journal of Consumer Psychology*, 19(3), 250-260. Bryan, C. J., Walton, G. M., Rogers, T., & Dweck, C. S. (2011). Motivating voter turnout by invoking the self. *PNAS*, 108(31), 12653-12656.
5. Head start and finish lines: Nunes, J. C., & Drèze, X. (2006). The endowed progress effect. *Journal of Consumer Research*, 32(4), 504-512. Kivetz, R., Urminsky, O., & Zheng, Y. (2006). The goal-gradient hypothesis resurrected. *Journal of Marketing Research*, 43(1), 39-58.
6. Surprises: Ferster, C. B., & Skinner, B. F. (1957). *Schedules of Reinforcement*. Appleton-Century-Crofts. Shen, L., Fishbach, A., & Hsee, C. K. (2015). The motivating-uncertainty effect. *Journal of Consumer Research*, 41(5), 1301-1315. Deci, E. L., Koestner, R., & Ryan, R. M. (1999). A meta-analytic review of experiments examining the effects of extrinsic rewards on intrinsic motivation. *Psychological Bulletin*, 125(6), 627-668.
7. Weekly rhythm: Dai, H., Milkman, K. L., & Riis, J. (2014). The fresh start effect. *Management Science*, 60(10), 2563-2582. Lally, P., van Jaarsveld, C. H. M., Potts, H. W. W., & Wardle, J. (2010). How are habits formed. *European Journal of Social Psychology*, 40(6), 998-1009. Kahneman, D., & Tversky, A. (1979). Prospect theory. *Econometrica*, 47(2), 263-291.
8. Feedback: Hattie, J., & Timperley, H. (2007). The power of feedback. *Review of Educational Research*, 77(1), 81-112. Ferster and Skinner (1957), above.
9. Evening prompt: Gollwitzer, P. M. (1999). Implementation intentions: Strong effects of simple plans. *American Psychologist*, 54(7), 493-503. Gollwitzer, P. M., & Sheeran, P. (2006). Implementation intentions and goal achievement: A meta-analysis. *Advances in Experimental Social Psychology*, 38, 69-119. Karlan, D., McConnell, M., Mullainathan, S., & Zinman, J. (2016). Getting to the top of mind: How reminders increase saving. *Management Science*, 62(12), 3393-3411.
10. Pause this session?: Kahneman et al. (1993), above. Johnson, E. J., & Goldstein, D. (2003). Do defaults save lives? *Science*, 302(5649), 1338-1339. Kivetz et al. (2006) and Ovsiankina (1928), above.
11. Dock badge: Fogg (2009) and Ovsiankina (1928), above.
12. Weekly intention: Locke, E. A., & Latham, G. P. (2002). Building a practically useful theory of goal setting and task motivation. *American Psychologist*, 57(9), 705-717. Cialdini, R. B. (2021). *Influence, New and Expanded*. Harper Business. Harkin, B., Webb, T. L., Chang, B. P. I., et al. (2016). Does monitoring goal progress promote goal attainment? *Psychological Bulletin*, 142(2), 198-229.
13. Personal records: Elliot, A. J., Murayama, K., & Pekrun, R. (2011). A 3 × 2 achievement goal model. *Journal of Educational Psychology*, 103(3), 632-648. Allen, E. J., Dechow, P. M., Pope, D. G., & Wu, G. (2017). Reference-dependent preferences: Evidence from marathon runners. *Management Science*, 63(6), 1657-1672.
14. Set completion: Barasz, K., John, L. K., Keenan, E. A., & Norton, M. I. (2017). Pseudo-set framing. *Journal of Experimental Psychology: General*, 146(10), 1460-1477.
15. Monthly summary: Kahneman, D., Wakker, P. P., & Sarin, R. (1997). Back to Bentham? Explorations of experienced utility. *Quarterly Journal of Economics*, 112(2), 375-406. Dai et al. (2014) and Harkin et al. (2016), above.
16. Previews: Loewenstein, G. (1987). Anticipation and the valuation of delayed consumption. *Economic Journal*, 97(387), 666-684. Loewenstein (1994), above.

The way they fit together follows Fogg (2009) and the trigger, action, reward and investment loop of Eyal, N. (2014), *Hooked*, Portfolio, which is a practitioner framework rather than evidence. Hamari, J., Koivisto, J., & Sarsa, H. (2014). Does gamification work? A literature review of empirical studies on gamification. *HICSS 2014*, 3025-3034, finds that effects depend on the context and the user, which is why the set is small and informational. Cmd+F everywhere follows the consistency heuristic of Nielsen, J. (1993), *Usability Engineering*, Academic Press, and Krug, S. (2014), *Don't Make Me Think, Revisited*, New Riders.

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
- Learning: `learning.json` in the same folder: each activity's current step, done and visited steps, last page and where the editor cursor was, and each bundled page's saved position and whether it was read. Nothing in it is pruned, and a file that cannot be read is moved aside to `learning.json.corrupt` rather than overwritten.
- Sessions: `journal.json` in the same folder: your sessions (start, end, active minutes, what you did in each), the Built shelf, revealed extras, weekly goals and which recaps and month summaries you have seen. It never changes points. A file that cannot be read is moved aside to `journal.json.corrupt`.
- Photos you add to Built: `built/` in the same folder, as JPEG copies.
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
cargo test --manifest-path src-tauri/Cargo.toml --test full_stack_live -- --ignored --test-threads=1  # set up the first part of each Full-stack path course
```

They cover real installs (the Full-stack path ones install `postgresql@18` and `wasm-pack` with Homebrew when they are missing, start each project's PostgreSQL in a temp folder and stop it again), Claude explaining a sample project and declining to write code, book suggestions, feedback on a wrong program, Maya's reviews, and every seed book's Goodreads score. Each Claude test checks that Claude changed no file in the folder it read and that your Claude configuration is unchanged. Set `HOBBYHUB_LIVE_SETTINGS` to a `settings.json` to run them with that profile and those MCP tools.

`rust-toolchain.toml` pins Rust 1.94.1. App icons are generated from `src-tauri/app-icon.png` (drawn by `python3 scripts/make-icon.py`) with `npx tauri icon src-tauri/app-icon.png`.

## Goodreads rule

A book appears only if its average rating on its own `https://www.goodreads.com/book/show/<id>` page is above 4.0. For new suggestions the app fetches each page itself, and the page score wins over whatever Claude reported. If Goodreads blocks the fetch, the app uses the score in Claude's search evidence only when that evidence contains the number, and the card says so. Goodreads rate-limits bursts, so fetches are spaced about 4 seconds apart.

## Network caveats

Some parts need sites that a school or work network may block: tool installs (crates.io, npm, PyPI, Homebrew, which installs PostgreSQL and wasm-pack for the Full-stack path), wasm-pack's first build, which downloads wasm-bindgen's command-line tool from GitHub, the scikit-learn MOOC's datasets, which setup downloads from raw.githubusercontent.com, Bandit over ssh on port 2220, Advent of Code, picoCTF, PortSwigger, Goodreads, the Nand2Tetris software download (Google Drive) and online IDE, Bellingcat, iFixit, GitHub, Fedora and Mozilla sites, and the Fedora ISO (about 3 GB). If one fails, do that activity on another network.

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
| [The Rust and WebAssembly Book](https://rustwasm.github.io/docs/book/) by the Rust and WebAssembly Working Group ([rustwasm/book](https://github.com/rustwasm/book), archived) | MIT |

### Courses, games and guides linked from the activities

Shown as the live page or opened in your browser; nothing is copied.

| Resource | Licence or terms |
|---|---|
| [Rustlings](https://rustlings.rust-lang.org/) | MIT |
| [Nand to Tetris](https://www.nand2tetris.org/) and its [online IDE](https://nand2tetris.github.io/web-ide/) (Noam Nisan and Shimon Schocken) | CC BY-NC-SA 3.0 |
| [iFixit](https://www.ifixit.com/) guides and Answers | CC BY-NC-SA 3.0 |
| [GitHub Skills](https://skills.github.com/) | MIT |
| [Learn Git Branching](https://learngitbranching.js.org/) by Peter Cottle and contributors | MIT |
| [Pro Git](https://git-scm.com/book/en/v2) by Scott Chacon and Ben Straub | CC BY-NC-SA 3.0 |
| [Oh My Git!](https://ohmygit.org/) | Blue Oak Model License 1.0.0 |
| [First Contributions](https://github.com/firstcontributions/first-contributions) | MIT |
| [PortSwigger Web Security Academy](https://portswigger.net/web-security) | Proprietary, free to use |
| [Advent of Code](https://adventofcode.com/) by Eric Wastl | Free to use, not to copy |
| [picoCTF](https://picoctf.org/) | Proprietary, free to use |
| [OverTheWire Leviathan](https://overthewire.org/wargames/leviathan/) and [Natas](https://overthewire.org/wargames/natas/) | Free to play |
| [Implement DNS in a weekend](https://implement-dns.wizardzines.com/) by Julia Evans | No open licence; free to read |
| [Bellingcat](https://www.bellingcat.com/) guides, [toolkit](https://bellingcat.gitbook.io/toolkit), [Challenge site](https://challenge.bellingcat.com/) and [OpenStreetMap Search](https://osm-search.bellingcat.com/) | No open licence; free to use |
| [Sofia Santos's OSINT exercises](https://gralhix.com/) | No open licence; free to use |
| [GeoHints](https://geohints.com/), [Plonkit](https://www.plonkit.net/), [SunCalc](https://www.suncalc.org/), [Overpass Turbo](https://overpass-turbo.eu/), [InVID-WeVerify](https://www.invid-project.eu/) | Free to use |
| [egghead: How to Contribute to an Open Source Project on GitHub](https://egghead.io/courses/how-to-contribute-to-an-open-source-project-on-github) by Kent C. Dodds | Free to watch |
| [Coursera: Build a Modern Computer from First Principles](https://www.coursera.org/learn/build-a-computer) | Free to audit |
| [The Restart Project](https://therestartproject.org/), [Freecycle](https://www.freecycle.org/), [Olio](https://olioapp.com/) | Free to use |
| [Google Maps](https://www.google.com/maps) and [Google Earth](https://earth.google.com/web/) | Google's terms of service; free to use |
| [rustup](https://rustup.rs/) and [Adoptium Temurin](https://adoptium.net/) (installed by you when an activity needs them, not shipped) | MIT or Apache-2.0; GPL-2.0 with the Classpath Exception |
| [MDN Web Docs](https://developer.mozilla.org/), including the [JavaScript Guide](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Guide) | CC BY-SA 2.5 (prose), CC0 or MIT (code) |
| [react.dev](https://react.dev/) with the [Learn React](https://react.dev/learn) chapters, [Tauri docs](https://v2.tauri.app/), [Flask docs](https://flask.palletsprojects.com/) with the [Flask tutorial](https://flask.palletsprojects.com/en/stable/tutorial/), [Vite](https://vite.dev/), [mitmproxy docs](https://docs.mitmproxy.org/) | CC BY 4.0, MIT, BSD-3-Clause, MIT, MIT |
| [Rust Atomics and Locks](https://marabos.nl/atomics/) by Mara Bos | Free to read online |
| [Pi-hole docs](https://docs.pi-hole.net/), [OWASP WSTG](https://owasp.org/www-project-web-security-testing-guide/), [Docker docs](https://docs.docker.com/) | CC BY-SA 4.0, CC BY-SA 4.0, Apache-2.0 |
| [WireGuard](https://www.wireguard.com/), [Caddy](https://caddyserver.com/), [Nmap](https://nmap.org/), [systemd](https://www.freedesktop.org/wiki/Software/systemd/), [awesome-selfhosted](https://github.com/awesome-selfhosted/awesome-selfhosted) | Reference pages |
| [Python](https://docs.python.org/3/), [Node.js](https://nodejs.org/), [RFC Editor](https://www.rfc-editor.org/), [Chrome DevTools](https://developer.chrome.com/docs/devtools), [OpenAI](https://platform.openai.com/docs) and [Anthropic](https://docs.anthropic.com/) API docs, [the HAR 1.2 spec](http://www.softwareishard.com/blog/har-12-spec/) | Reference pages |
| [Fedora](https://fedoraproject.org/) (docs, wiki, Test Days, Bugzilla), [Mozilla](https://www.mozilla.org/) (Bugzilla, support, source docs, Firefox Nightly), [Discord testing clients](https://support.discord.com/hc/en-us/articles/360035675191-Discord-Testing-Clients), [UTM](https://getutm.app/), [VMware Fusion](https://www.vmware.com/products/desktop-hypervisor/workstation-and-fusion), [Linux Mint](https://linuxmint.com/), [ChromeOS Flex](https://chromeos.google/products/chromeos-flex/), [Arch wiki and AUR](https://wiki.archlinux.org/), [SQLFluff](https://github.com/sqlfluff/sqlfluff), [PyPI](https://pypi.org/), [goodfirstissue.dev](https://goodfirstissue.dev/), [Up For Grabs](https://up-for-grabs.net/), [GitHub Docs](https://docs.github.com/), [LeechBlock NG](https://addons.mozilla.org/firefox/addon/leechblock-ng/), [uBlock Origin](https://github.com/gorhill/uBlock) | Reference pages and tools |
| [TypeScript Handbook](https://www.typescriptlang.org/docs/handbook/intro.html) and [TSConfig reference](https://www.typescriptlang.org/tsconfig/) | CC BY 4.0 (docs), MIT (code) |
| [Fastify docs](https://fastify.dev/docs/latest/), [node-postgres docs](https://node-postgres.com/), [TanStack Query docs](https://tanstack.com/query/latest), [React TypeScript Cheatsheet](https://react-typescript-cheatsheet.netlify.app/), [Vitest](https://vitest.dev/), [Testing Library](https://testing-library.com/), [The Twelve-Factor App](https://12factor.net/) | MIT |
| [PostgreSQL documentation](https://www.postgresql.org/docs/18/) | PostgreSQL Licence |
| [wasm-bindgen guide](https://wasm-bindgen.github.io/wasm-bindgen/) and [wasm-pack docs](https://wasm-bindgen.github.io/wasm-pack/) | MIT or Apache-2.0 |
| [scikit-learn MOOC](https://inria.github.io/scikit-learn-mooc/) by the scikit-learn developers at Inria | CC BY 4.0 |
| [scikit-learn User Guide](https://scikit-learn.org/1.8/user_guide.html) and [skrub](https://skrub-data.org/stable/) | BSD-3-Clause |
| The scikit-learn MOOC's datasets (downloaded by setup into your folder, not shipped): adult census and blood transfusion (UCI Machine Learning Repository), palmerpenguins, Ames housing | CC BY 4.0, CC BY 4.0, CC0 1.0, public domain |
| [OWASP API Security Top 10](https://owasp.org/API-Security/) | CC BY-SA 4.0 |
| [npm docs](https://docs.npmjs.com/) | CC BY 4.0 |
| [Goodreads](https://www.goodreads.com/) | Book scores are read from its public book pages |

### Libraries shipped in the app

| Library | Licence |
|---|---|
| [Tauri](https://tauri.app) 2 with [tauri-plugin-dialog](https://github.com/tauri-apps/plugins-workspace) and [tauri-plugin-opener](https://github.com/tauri-apps/plugins-workspace), and [@tauri-apps/api](https://github.com/tauri-apps/tauri) | Apache-2.0 or MIT |
| [Monaco Editor](https://github.com/microsoft/monaco-editor) | MIT |
| [Lucide](https://lucide.dev) icon path data in `src/ui/icons.ts` ([lucide-icons/lucide](https://github.com/lucide-icons/lucide)); some of those icons come from [Feather](https://github.com/feathericons/feather) by Cole Bemis | ISC; MIT for the Feather icons. Full notices in `src/ui/LICENSE-lucide.txt` |
| [xterm.js](https://github.com/xtermjs/xterm.js) and [@xterm/addon-fit](https://github.com/xtermjs/xterm.js) | MIT |
| [@xterm/addon-search](https://github.com/xtermjs/xterm.js) | MIT |
| [marked](https://github.com/markedjs/marked) | MIT |
| [DOMPurify](https://github.com/cure53/DOMPurify) | MPL-2.0 or Apache-2.0 |
| [portable-pty](https://github.com/wezterm/wezterm/tree/main/pty) | MIT |
| [include_dir](https://github.com/Michael-F-Bryan/include_dir) | MIT |
| [objc2](https://github.com/madsmtm/objc2) (macOS only) | MIT |
| [objc2-app-kit](https://github.com/madsmtm/objc2) (macOS only) | Zlib, Apache-2.0 or MIT |
| [serde](https://serde.rs/), [serde_json](https://github.com/serde-rs/json), [regex](https://github.com/rust-lang/regex), [dirs](https://github.com/dirs-dev/dirs-rs), [ureq](https://github.com/algesten/ureq), [libc](https://github.com/rust-lang/libc), [sha2](https://github.com/RustCrypto/hashes), [uuid](https://github.com/uuid-rs/uuid), [security-framework](https://github.com/kornelski/rust-security-framework) | MIT or Apache-2.0 |

Built with [Vite](https://vite.dev/), [TypeScript](https://www.typescriptlang.org/), [Vitest](https://vitest.dev/), [ESLint](https://eslint.org/) and [jsdom](https://github.com/jsdom/jsdom) (MIT, Apache-2.0, MIT, MIT, MIT). Their full licence texts are in `node_modules` and the Cargo registry after installing.

## Licence

Copyright (C) 2026 albert-paun. Licensed under the GNU Affero General Public License v3.0 only; see [LICENSE](LICENSE).

The bundled course text keeps its own licences (see Credits and `src-tauri/content/SOURCES.md`).
