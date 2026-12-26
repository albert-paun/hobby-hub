# Course content: sources, licences and decisions

Hobby Hub shows course text in the Course pane next to the editor. Text is
bundled only where its licence allows copying; every other site opens as the
live page in the pane's embedded browser view, with nothing copied. A few
sites always open in the browser. The bundled files are made by
`python3 scripts/fetch-course-content.py` from the pinned commits below; each
folder keeps the original licence files.

Licences and terms were checked on 2026-12-20.

Hobby Hub's own code is licensed under the GNU AGPL v3.0 (see `LICENSE` at
the top of the repository). The bundled course texts below are not: each keeps
its own licence and attribution, and the last column records why it may be
redistributed inside an AGPL-3.0 repository.

## Bundled

| Source | Licence | Folder | What is bundled | Redistribution here |
|---|---|---|---|---|
| The Rust Programming Language, by Steve Klabnik, Carol Nichols and Chris Krycho, with contributions from the Rust Community ([rust-lang/book](https://github.com/rust-lang/book) @ `39aeceaa3aeab845bc4517e7a44e48727d3b9dbe`, the commit Rust 1.94.1 ships) | MIT or Apache-2.0 (`LICENSE-MIT`, `LICENSE-APACHE`, `COPYRIGHT`) | `rust-book/` | Every chapter. Code listings filled in from the book's listings, hidden lines left out, diagrams as embedded pictures (four screenshots over 200 KB left out). | Allowed: MIT and Apache-2.0 are permissive and compatible with AGPL-3.0; the licence files and copyright notice are kept. |
| Rust by Example, by the Rust Community ([rust-lang/rust-by-example](https://github.com/rust-lang/rust-by-example) @ `8de6ff811315ac3a96ebe01d74057382e42ffdee`) | MIT or Apache-2.0 (`LICENSE-MIT`, `LICENSE-APACHE`) | `rust-by-example/` | Every page; examples are shown, not runnable. | Allowed: MIT and Apache-2.0 are permissive and compatible with AGPL-3.0; the licence files are kept. |
| Open Source Guides, by the Open Source Guides authors ([github/opensource.guide](https://github.com/github/opensource.guide) @ `e7ac98e94600c5eea834f9a026c000d26b28df24`) | CC BY 4.0 (`LICENSE`, `notices.md`) | `opensource-guide/` | The English articles. Changes: converted to plain Markdown, quote boxes shown as quotes, avatars and pictures left out, checklists as plain lists, a contents page added. | Allowed: CC BY 4.0 permits redistribution with attribution and a note of changes. It is shipped as separate content under its own licence, not relicensed, with the attribution, licence and changes kept. |
| OverTheWire Bandit level pages ([OverTheWireOrg/OverTheWire-website](https://github.com/OverTheWireOrg/OverTheWire-website) @ `828d6bc8576a529598628c35c3ea0156c1730edb`, `wargames/bandit/`) | MIT, Copyright (c) 2017 OverTheWire.org (`LICENSE`) | `bandit/` | The game page and every level page. | Allowed: MIT is permissive and compatible with AGPL-3.0; the licence file is kept. |
| The Rust and WebAssembly Book, by the Rust and WebAssembly Working Group ([rustwasm/book](https://github.com/rustwasm/book) @ `fd0e80576e334ead48481e855312729430227648`, the last commit before the repository was archived) | MIT, Copyright (c) 2018 Aaron Turon (`LICENSE`) | `rust-wasm-book/` | Every page: the tutorial and the reference. Changes: converted to plain Markdown, pictures over 100 KB (the profiler screenshots) left out and linked to the live picture; the course steps use Vite and `wasm-pack build --target web` where the book uses webpack and create-wasm-app. | Allowed: MIT is permissive and compatible with AGPL-3.0; the licence file is kept. |

## Written for Hobby Hub

| Source | Licence | Folder | Redistribution here |
|---|---|---|---|
| tinyquery, the pretend project of the practice contribution course | MIT (`LICENSE`, tinyquery contributors) | `src-tauri/course/tinyquery/` | Allowed: MIT is compatible with AGPL-3.0. |

## Bundled in the app's code

| Source | Licence | File | Redistribution here |
|---|---|---|---|
| Lucide icons ([lucide-icons/lucide](https://github.com/lucide-icons/lucide)), the path data of the app's icons; some of them come from Feather by Cole Bemis | ISC, Copyright (c) 2026 Lucide Icons and Contributors; MIT, Copyright (c) 2013-present Cole Bemis, for the Feather icons (`src/ui/LICENSE-lucide.txt`) | `src/ui/icons.ts` | Allowed: ISC and MIT are permissive and compatible with AGPL-3.0; the full licence text with both notices is kept next to the file. |

## Shown as the live page in the Course pane (nothing copied)

Nothing from these sources is redistributed, so their licences put no
conditions on this repository.

| Source | Licence or terms | Why not bundled |
|---|---|---|
| Rustlings | MIT | `rustlings init` already puts the exercises and their READMEs in the activity folder. |
| Nand to Tetris project pages and online IDE | CC BY-NC-SA 3.0; asks that solutions are not posted | The site has no clean source to convert, the project specs are already in the local `nand2tetris/projects/` files, and the IDE is interactive. |
| iFixit guides and Answers | CC BY-NC-SA 3.0 | Picture-heavy guides, picked per device. |
| GitHub Skills (Introduction to GitHub, Resolve merge conflicts, Review pull requests) | MIT | The course runs in the learner's own copy on GitHub; the steps appear as they go. |
| Learn Git Branching | MIT | Interactive. |
| First Contributions | MIT | Done on GitHub. |
| react.dev (Learn React and its four chapters, and Using TypeScript), Tauri docs, Flask docs (the quickstart and the tutorial) | CC BY 4.0, MIT, BSD-3-Clause | Pages built from MDX with live sandboxes, Astro components and Sphinx; the Learn React challenges run in their sandboxes. |
| mitmproxy docs, Vite guide | MIT, MIT (GitHub licence API for mitmproxy/mitmproxy and vitejs/vite) | Reference pages. |
| wasm-bindgen guide, wasm-pack docs (wasm-bindgen/wasm-bindgen, wasm-bindgen/wasm-pack) | MIT or Apache-2.0 (`LICENSE-MIT`, `LICENSE-APACHE`; GitHub licence API, checked 2026-12-26) | Maintained reference; read live, it matches the installed versions. |
| TanStack Query docs, React TypeScript Cheatsheet, Vitest docs, Testing Library docs (TanStack/query, typescript-cheatsheets/react, vitest-dev/vitest, testing-library/testing-library-docs) | MIT (GitHub licence API, checked 2026-12-26) | Reference pages; read live, they match the installed versions. |
| Pi-hole docs, OWASP WSTG, Docker docs | CC BY-SA 4.0, CC BY-SA 4.0, Apache-2.0 | Reference pages. |
| MDN, including every chapter of the JavaScript Guide | Prose CC BY-SA 2.5; code examples CC0 (added on or after 20 August 2010) or MIT (before); confirmed from mdn/content `LICENSE.md` | Reference pages; the guide is read live, so it stays current. |
| OverTheWire Leviathan and Natas | No licence found for the level pages of these games | Continuation links after Bandit; the games are played over SSH and in the browser. |
| Pro Git, by Scott Chacon and Ben Straub | CC BY-NC-SA 3.0 | Continuation link after Learn Git Branching. The non-commercial terms are not compatible with redistribution under AGPL-3.0. |
| Rust Atomics and Locks, by Mara Bos | All rights reserved; free to read online | Continuation link after the Rust Book. |
| TypeScript Handbook and TSConfig reference (microsoft/TypeScript-Website) | Docs CC BY 4.0 (`LICENSE`), code MIT (`LICENSE-CODE`), GitHub licence API, checked 2026-12-26 | The pages' compiler errors and type readouts are made by twoslash when the site is built and are not in the Markdown, so a bundle would lose what the text points at. |
| Fastify docs (fastify/fastify `docs/`), node-postgres docs (brianc/node-postgres `docs/`) | MIT, MIT (GitHub licence API, checked 2026-12-26) | Reference pages built with Docusaurus and Nextra; read live, they match the installed versions. |
| PostgreSQL documentation | PostgreSQL Licence (`COPYRIGHT` in postgres/postgres, checked 2026-12-26) | A large reference written in SGML; the Node API course links the version 18 pages. |
| The scikit-learn MOOC, by the scikit-learn developers at Inria (INRIA/scikit-learn-mooc) | CC BY 4.0 (`LICENSE`, GitHub licence API, checked 2026-12-26) | A Jupyter Book: the outputs, tables and plots are made when the book is built and are not in its source, so a bundle would lose what the text points at. The course runs its code as scripts in the activity folder. |
| scikit-learn User Guide and examples (scikit-learn/scikit-learn `doc/`), skrub docs (skrub-data/skrub) | BSD-3-Clause, BSD-3-Clause (`COPYING`, `LICENSE.txt`, GitHub licence API, checked 2026-12-26) | Sphinx pages with generated plots, like the Flask docs; the course links the version 1.8 pages, the version it installs. |
| OWASP API Security Top 10 (OWASP/API-Security) | CC BY-SA 4.0 (`LICENSE`, checked 2026-12-26) | Read and continuation link in the full-stack capstone. |
| The Twelve-Factor App (heroku/12factor) | MIT (GitHub licence API, checked 2026-12-26) | Read and continuation link in the full-stack capstone. |
| PortSwigger Web Security Academy | Proprietary, all rights reserved (no open licence; the terms URL returned 404) | Not allowed to copy; labs need a login. |
| Advent of Code | "Free to use, not free to copy" (about page) | Not allowed to copy. Sign in with GitHub in the pane; Google blocks sign-in in embedded views. |
| Bellingcat articles, toolkit and Challenge site | No open licence found | Not allowed to copy. `www.bellingcat.com` may not load on some school or work networks. |
| Implement DNS in a weekend, picoCTF, Coursera, egghead, GeoHints, Plonkit, Sofia Santos's exercises, OpenAI and Anthropic docs, the HAR spec post, WireGuard, Caddy, the Oh My Git! site, UTM docs, the InVID-WeVerify plugin page, The Restart Project, Olio, Freecycle | Proprietary or no licence found | A live view needs no licence; nothing is copied. |
| Python, Node.js, npm docs, RFC Editor, systemd, Nmap, Fedora docs, wiki and Bugzilla, Arch wiki and AUR, SQLFluff, PyPI, GitHub Docs, Chrome DevTools, Mozilla (Bugzilla, SUMO, firefox-source-docs), awesome-selfhosted, uBlock wiki, goodfirstissue.dev, Up For Grabs, OSM Search, Overpass Turbo, SunCalc, Google Maps and Earth, Linux Mint, ChromeOS Flex, VMware, Fedora download, rustup, Adoptium Temurin | Various | Reference pages and tools, not course text. |

## Downloaded at setup, not bundled
The scikit-learn course's setup runs `get_datasets.py` in the learner's
folder, which downloads these CSV files from the MOOC's repository
(INRIA/scikit-learn-mooc @ `3335e1195dc0f3782d4e084ae3de2fd4b627f716`,
`datasets/`) and checks each one's SHA-256. Nothing is redistributed by this
repository. Licences from the MOOC's `datasets/README.md`:
| Files | Source | Licence |
|---|---|---|
| `adult-census.csv`, `adult-census-numeric.csv`, `adult-census-numeric-test.csv`, `adult-census-numeric-all.csv` | Adult, Becker and Kohavi (1996), UCI Machine Learning Repository, via OpenML | CC BY 4.0 |
| `blood_transfusion.csv` | Blood Transfusion Service Center, Yeh (2008), UCI Machine Learning Repository | CC BY 4.0 |
| `penguins.csv`, `penguins_classification.csv`, `penguins_regression.csv` | palmerpenguins, Horst, Hill and Gorman (2020) | CC0 1.0 |
| `ames_housing_no_missing.csv`, `house_prices.csv` | Ames housing, De Cock (2011), via OpenML | Public domain |
The full-stack capstone's `data/make-sample.py` writes made-up transactions
with a fixed seed in the learner's folder; no real data is involved.
## Always opened in the browser

| Source | Why |
|---|---|
| Discord (discord.com, discord.gg, discordapp.com) | Stays behind any site blocker in the user's own browser. |
| Facebook Marketplace, eBay | Need the user's signed-in browser. |
| Firefox add-on pages (addons.mozilla.org) | Installing needs Firefox. |
| Any download (Firefox Nightly, Fedora ISO, Oh My Git!, UTM) | The page shows in the pane; the download itself goes to the browser. |
| Sites added in Settings | The user's own choice. |
