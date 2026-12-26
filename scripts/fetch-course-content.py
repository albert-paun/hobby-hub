#!/usr/bin/env python3
"""Download the open-licence course texts and convert them for the Course pane.

Writes src-tauri/content/<id>/{manifest.json,pages/*.md,licence files} and
src-tauri/content/SOURCES.md. Every source is pinned to a commit, so running
this again gives the same files. Python 3 standard library only.

    python3 scripts/fetch-course-content.py
"""

import base64
import io
import json
import posixpath
import re
import shutil
import sys
import tarfile
import tempfile
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "src-tauri" / "content"

# Images bigger than this are left out (alt text instead) to keep the app small.
# A source may set a lower "max_image_bytes".
MAX_IMAGE_BYTES = 200 * 1024
IMAGE_LEFT_OUT = "(picture left out to keep the app small)"

SOURCES = {
    "rust-book": {
        "repo": "rust-lang/book",
        # The commit Rust 1.94.1 ships (src/doc/book submodule).
        "commit": "39aeceaa3aeab845bc4517e7a44e48727d3b9dbe",
        "title": "The Rust Programming Language",
        "short_title": "The Rust Book",
        "attribution": "Steve Klabnik, Carol Nichols and Chris Krycho, "
        "with contributions from the Rust Community",
        "licence": "MIT or Apache-2.0",
        "licence_files": ["LICENSE-MIT", "LICENSE-APACHE", "COPYRIGHT"],
        "changes": "Converted to plain Markdown: code listings filled in, "
        "hidden lines left out, large pictures left out.",
        "base_url": "https://doc.rust-lang.org/book/",
        "url_style": "html",
        "kind": "mdbook",
    },
    "rust-by-example": {
        "repo": "rust-lang/rust-by-example",
        # The commit Rust 1.94.1 ships (src/doc/rust-by-example submodule).
        "commit": "8de6ff811315ac3a96ebe01d74057382e42ffdee",
        "title": "Rust by Example",
        "short_title": "Rust by Example",
        "attribution": "the Rust Community",
        "licence": "MIT or Apache-2.0",
        "licence_files": ["LICENSE-MIT", "LICENSE-APACHE"],
        "changes": "Converted to plain Markdown: hidden lines left out; "
        "examples are not editable or runnable here.",
        "base_url": "https://doc.rust-lang.org/rust-by-example/",
        "url_style": "html",
        "kind": "mdbook",
    },
    "opensource-guide": {
        "repo": "github/opensource.guide",
        "commit": "e7ac98e94600c5eea834f9a026c000d26b28df24",
        "title": "Open Source Guides",
        "short_title": "Open Source Guides",
        "attribution": "the Open Source Guides authors (github.com/github/opensource.guide)",
        "licence": "CC BY 4.0",
        "licence_files": ["LICENSE", "notices.md"],
        "changes": "English articles only, converted to plain Markdown: quote boxes "
        "shown as quotes, avatars and pictures left out, checklists as plain lists.",
        "base_url": "https://opensource.guide/",
        "url_style": "dir",
        "kind": "opensource-guide",
    },
    "bandit": {
        "repo": "OverTheWireOrg/OverTheWire-website",
        # gh-pages (the default branch) on 2026-12-20.
        "commit": "828d6bc8576a529598628c35c3ea0156c1730edb",
        "title": "OverTheWire: Bandit",
        "short_title": "Bandit",
        "attribution": "OverTheWire.org",
        "licence": "MIT",
        "licence_files": ["LICENSE"],
        "changes": "Level pages converted to plain Markdown.",
        "base_url": "https://overthewire.org/wargames/bandit/",
        "url_style": "html",
        "kind": "bandit",
    },
    "rust-wasm-book": {
        "repo": "rustwasm/book",
        # The last commit; the repo was archived on 2025-08-25.
        "commit": "fd0e80576e334ead48481e855312729430227648",
        "title": "The Rust and WebAssembly Book",
        "short_title": "Rust and WebAssembly",
        "attribution": "the Rust and WebAssembly Working Group",
        "licence": "MIT",
        "licence_files": ["LICENSE"],
        "changes": "Converted to plain Markdown, large pictures left out. The Hobby Hub "
        "steps use Vite and wasm-pack build --target web where the book uses webpack "
        "and create-wasm-app, and wasm-pack test --node where it uses a headless browser.",
        "base_url": "https://rustwasm.github.io/docs/book/",
        "url_style": "html",
        "kind": "mdbook",
        # Its profiler screenshots would double the bundle; over 100 KB each
        # becomes a link to the live picture.
        "max_image_bytes": 100 * 1024,
    },
}


def fail(msg):
    print(f"fetch-course-content: {msg}", file=sys.stderr)
    sys.exit(1)


def download(repo, commit, into):
    url = f"https://codeload.github.com/{repo}/tar.gz/{commit}"
    print(f"downloading {repo}@{commit[:7]}")
    with urllib.request.urlopen(url, timeout=120) as resp:
        data = resp.read()
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as tar:
        tar.extractall(into, filter="data")
    (top,) = [p for p in Path(into).iterdir() if p.is_dir()]
    return top


# ---------------------------------------------------------------- shared bits

FENCE = re.compile(r"^(\s*)(`{3,}|~{3,})(.*)$")
FERRIS = {
    "does_not_compile": "This code does not compile!",
    "panics": "This code panics!",
    "not_desired_behavior": "This code does not produce the desired behavior.",
}


def page_url(src, page):
    if src["url_style"] == "dir":
        return src["base_url"] + page + "/"
    return src["base_url"] + page + ".html"


def make_link_fixer(src, page, md_links):
    here = page_url(src, page)

    def fix(target):
        if re.match(r"^[a-zA-Z][a-zA-Z0-9+.-]*:", target):
            return target
        if md_links:
            target = re.sub(r"\.md(?=$|#)", ".html", target)
        return urllib.parse.urljoin(here, target)

    return fix


INLINE_LINK = re.compile(r"(\]\(\s*<?)([^)\s>]+)")
REF_DEF = re.compile(r"^(\s{0,3}\[[^\]]+\]:\s*<?)(\S+?)(>?(?:\s.*)?)$")
HREF = re.compile(r"(\bhref=\")([^\"]*)")


def fix_links_in_line(line, fix):
    m = REF_DEF.match(line)
    if m:
        return m.group(1) + fix(m.group(2)) + m.group(3)
    # Leave inline code spans alone.
    parts = re.split(r"(`+[^`]*`+)", line)
    for i in range(0, len(parts), 2):
        parts[i] = INLINE_LINK.sub(lambda m: m.group(1) + fix(m.group(2)), parts[i])
        parts[i] = HREF.sub(lambda m: m.group(1) + fix(m.group(2)), parts[i])
    return "".join(parts)


def transform_lines(text, fix, rust_hidden):
    """Fix links outside code, reduce fence info strings, drop hidden lines."""
    out = []
    fence = None  # (marker, is_rust)
    for line in text.split("\n"):
        m = FENCE.match(line)
        if fence is None and m:
            indent, marker, info = m.groups()
            tokens = [t for t in re.split(r"[,\s]+", info.strip()) if t]
            first = tokens[0] if tokens else ""
            if first.startswith("{") or first.startswith("."):
                first = ""
            for token, note in FERRIS.items():
                if token in tokens:
                    out.append(f"{indent}*{note}*")
                    out.append("")
            out.append(f"{indent}{marker}{first}")
            fence = (marker, rust_hidden and first in ("rust", ""))
            continue
        if fence is not None:
            if m and m.group(2).startswith(fence[0]) and not m.group(3).strip():
                out.append(line)
                fence = None
                continue
            if fence[1]:
                stripped = line.lstrip()
                if stripped == "#" or stripped.startswith("# "):
                    continue
                if stripped.startswith("##"):
                    line = line.replace("##", "#", 1)
            out.append(line)
            continue
        line = line.replace("<!-- ignore -->", "")
        line = re.sub(
            r'<span class="filename">(.*?)</span>', lambda m: f"*{m.group(1)}*", line
        )
        h = re.match(r"^(#{1,6}\s.*?)\s*\{#([\w-]+)\}\s*$", line)
        if h:
            out.append(f'<a id="{h.group(2)}"></a>')
            out.append("")
            line = h.group(1)
        out.append(fix_links_in_line(line, fix))
    return "\n".join(out)


MIME = {".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg", ".gif": "image/gif"}


def inline_images(text, base_dir, max_bytes=MAX_IMAGE_BYTES):
    """Turn local images into data: URIs; big ones become their alt text."""

    def load(src):
        if re.match(r"^[a-zA-Z][a-zA-Z0-9+.-]*:", src):
            return None
        path = (base_dir / urllib.parse.unquote(src)).resolve()
        if not path.is_file() or path.suffix.lower() not in MIME:
            fail(f"image not found: {src} (from {base_dir})")
        return path

    def data_uri(path):
        raw = path.read_bytes()
        if len(raw) > max_bytes:
            return None
        return f"data:{MIME[path.suffix.lower()]};base64,{base64.b64encode(raw).decode()}"

    def html_img(m):
        tag = m.group(0)
        src = re.search(r'\bsrc="([^"]*)"', tag)
        if not src:
            return tag
        path = load(src.group(1))
        if path is None:
            return tag
        uri = data_uri(path)
        if uri is None:
            alt = re.search(r'\balt="([^"]*)"', tag)
            alt = " ".join(alt.group(1).split()) if alt else "Picture"
            return f"*{alt} {IMAGE_LEFT_OUT}*"
        return tag[: src.start(1)] + uri + tag[src.end(1):]

    def md_img(m):
        alt, src = m.group(1), m.group(2)
        path = load(src)
        if path is None:
            return m.group(0)
        uri = data_uri(path)
        if uri is None:
            return f"*{' '.join(alt.split()) or 'Picture'} {IMAGE_LEFT_OUT}*"
        return f"![{alt}]({uri})"

    text = re.sub(r"<img\b[^>]*>", html_img, text)
    return re.sub(r"!\[([^\]]*)\]\(([^)\s]+)\)", md_img, text)


def front_matter(text):
    meta = {}
    if text.startswith("---\n"):
        end = text.index("\n---", 4)
        for line in text[4:end].split("\n"):
            m = re.match(r"^(\w+):\s*(.*)$", line)
            if m:
                meta[m.group(1)] = m.group(2).strip().strip("'\"")
        text = text[end + 4:].lstrip("\n")
    return meta, text


def plain_title(title):
    return title.replace("`", "").replace("\\", "")


# -------------------------------------------------------------------- mdBook

INCLUDE = re.compile(r"\{\{#(include|rustdoc_include)\s+([^}]+?)\s*\}\}")
ANCHOR = re.compile(r"ANCHOR(?:_END)?:\s*[\w-]+")


def take_include(path, spec):
    lines = path.read_text(encoding="utf-8").split("\n")
    if lines and lines[-1] == "":
        lines.pop()
    if spec:
        parts = spec.split(":")
        if len(parts) == 1 and not parts[0].isdigit() and parts[0]:
            # mdBook joins every region with this name, in file order: a listing can
            # show its start, skip the middle ("// --snip--"), then show its end.
            name = parts[0]
            open_re = re.compile(rf"ANCHOR:\s*{re.escape(name)}\b")
            close_re = re.compile(rf"ANCHOR_END:\s*{re.escape(name)}\b")
            kept, inside, found = [], False, False
            for l in lines:
                if close_re.search(l):
                    inside = False
                elif open_re.search(l):
                    inside, found = True, True
                elif inside:
                    kept.append(l)
            if not found:
                fail(f"anchor {name} not found in {path}")
            lines = kept
        elif len(parts) == 1 and parts[0].isdigit():
            n = int(parts[0])
            lines = lines[n - 1:n]
        elif len(parts) == 2:
            a = int(parts[0]) if parts[0] else 1
            b = int(parts[1]) if parts[1] else len(lines)
            lines = lines[a - 1:b]
    return "\n".join(l for l in lines if not ANCHOR.search(l))


def resolve_includes(text, md_dir):
    def sub(m):
        arg = m.group(2)
        file, _, spec = arg.partition(":")
        path = (md_dir / file).resolve()
        if not path.is_file():
            fail(f"include not found: {arg} (from {md_dir})")
        return take_include(path, spec)

    return INCLUDE.sub(sub, text)


LISTING = re.compile(
    r"""<Listing((?:\s+[\w-]+=(?:"[^"]*"|'[^']*'))*)\s*>\n?(.*?)\n?</Listing>""", re.S)


def convert_listings(text):
    def sub(m):
        attrs = {k: a or b for k, a, b in
                 re.findall(r"""([\w-]+)=(?:"([^"]*)"|'([^']*)')""", m.group(1))}
        parts = []
        if "file-name" in attrs:
            parts.append(f"*Filename: {attrs['file-name']}*\n")
        parts.append(m.group(2).strip("\n"))
        number, caption = attrs.get("number"), attrs.get("caption")
        if number and caption:
            parts.append(f"\n**Listing {number}**: {caption}")
        elif number:
            parts.append(f"\n**Listing {number}**")
        elif caption:
            parts.append(f"\n*{caption}*")
        return "\n".join(parts)

    return LISTING.sub(sub, text)


def parse_summary(src_dir):
    """Read mdBook's SUMMARY.md: order, titles, depth and chapter numbers."""
    rows = []
    for line in (src_dir / "SUMMARY.md").read_text(encoding="utf-8").split("\n"):
        m = re.match(r"^(\s*)(- )?\[(.+)\]\(([^)]*)\)\s*$", line)
        if m and m.group(4):
            file = m.group(4).removeprefix("./")
            rows.append((len(m.group(1).expandtabs(4)), bool(m.group(2)), m.group(3), file))
    # Depth counts the open ancestors, so a book may indent one chapter's
    # pages by 4 spaces and another's by 2.
    toc, counters, open_indents = [], [], []
    for indent, bullet, title, file in rows:
        while open_indents and open_indents[-1] > indent:
            open_indents.pop()
        if not open_indents or open_indents[-1] < indent:
            open_indents.append(indent)
        entry = {"page": file[:-3] if file.endswith(".md") else file,
                 "title": plain_title(title), "depth": len(open_indents) - 1}
        if bullet:
            depth = entry["depth"]
            counters = counters[: depth + 1]
            while len(counters) < depth + 1:
                counters.append(0)
            counters[depth] += 1
            entry["number"] = ".".join(str(c) for c in counters)
        toc.append(entry)
    return toc


def build_mdbook(src, top, out_pages):
    src_dir = top / "src"
    toc = parse_summary(src_dir)
    for entry in toc:
        page = entry["page"]
        md = src_dir / (page + ".md")
        text = md.read_text(encoding="utf-8")
        text = resolve_includes(text, md.parent)
        text = convert_listings(text)
        text = inline_images(text, md.parent, src.get("max_image_bytes", MAX_IMAGE_BYTES))
        text = transform_lines(text, make_link_fixer(src, page, md_links=True), True)
        write_page(out_pages, page, text)
    return toc, toc[0]["page"]


# ---------------------------------------------------------- opensource.guide

ASIDE = re.compile(r"<aside\b[^>]*>(.*?)</aside>", re.S)
CHECKBOX = re.compile(
    r'<div[^>]*>\s*<input type="checkbox"[^>]*>\s*<label[^>]*>(.*?)</label>\s*</div>', re.S)


def aside_to_quote(m):
    inner = re.sub(r"<img\b[^>]*>", "", m.group(1))
    inner = re.sub(r"</?p\b[^>]*>", "\n\n", inner)
    paras, cur = [], []
    for line in inner.split("\n"):
        line = line.strip()
        if line:
            cur.append(line)
        elif cur:
            paras.append(" ".join(cur))
            cur = []
    if cur:
        paras.append(" ".join(cur))
    return "\n>\n".join(f"> {p}" for p in paras)


def build_opensource_guide(src, top, out_pages):
    articles = []
    for md in sorted((top / "_articles").glob("*.md")):
        meta, text = front_matter(md.read_text(encoding="utf-8"))
        if meta.get("lang", "en") != "en":
            continue
        page = md.stem
        text = ASIDE.sub(aside_to_quote, text)
        text = CHECKBOX.sub(lambda m: "- [ ] " + " ".join(m.group(1).split()), text)
        text = re.sub(r"<img\b[^>]*\bsrc=[^>]*>", "", text)
        text = re.sub(r"\{%.*?%\}", "", text, flags=re.S)
        text = transform_lines(text, make_link_fixer(src, page, md_links=False), False)
        title = meta["title"]
        write_page(out_pages, page, f"# {title}\n\n{text}")
        articles.append((float(meta.get("order", 99)), title, page, meta.get("description", "")))
    articles.sort()
    index = ["# Open Source Guides", "",
             "Guides from GitHub's opensource.guide for people who use, start "
             "and contribute to open source projects.", ""]
    for _, title, page, desc in articles:
        index.append(f"- [{title}]({page_url(src, page)}): {desc}")
    write_page(out_pages, "index", "\n".join(index))
    toc = [{"page": "index", "title": "Open Source Guides", "depth": 0}]
    toc += [{"page": page, "title": title, "depth": 1} for _, title, page, _ in articles]
    return toc, "index"


# -------------------------------------------------------------------- Bandit


def build_bandit(src, top, out_pages):
    game = top / "wargames" / "bandit"
    levels = []
    for md in game.glob("*.md"):
        meta, text = front_matter(md.read_text(encoding="utf-8"))
        page = md.stem
        if page == "index":
            title = "Bandit"
            order = -1
        else:
            level = int(meta.get("level", re.sub(r"\D", "", page)))
            title = f"Level {level}"
            order = level
            text = f"# Bandit Level {level}\n\n{text}"
        text = transform_lines(text, make_link_fixer(src, page, md_links=False), False)
        write_page(out_pages, page, text)
        levels.append((order, page, title))
    levels.sort()
    toc = [{"page": p, "title": t, "depth": 0 if o < 0 else 1} for o, p, t in levels]
    return toc, "index"


# -------------------------------------------------------------------- output


def write_page(out_pages, page, text):
    path = out_pages / (page + ".md")
    path.parent.mkdir(parents=True, exist_ok=True)
    text = re.sub(r"\n{3,}", "\n\n", text.strip("\n")) + "\n"
    path.write_text(text, encoding="utf-8")


BUILDERS = {"mdbook": build_mdbook, "opensource-guide": build_opensource_guide,
            "bandit": build_bandit}


def build(source_id, src, work):
    top = download(src["repo"], src["commit"], work / source_id)
    for name in src["licence_files"]:
        if not (top / name).is_file():
            fail(f"{source_id}: licence file {name} missing at {src['commit']}")
    dest = OUT / source_id
    if dest.exists():
        shutil.rmtree(dest)
    pages = dest / "pages"
    pages.mkdir(parents=True)
    toc, index_page = BUILDERS[src["kind"]](src, top, pages)
    for name in src["licence_files"]:
        shutil.copyfile(top / name, dest / name)
    manifest = {
        "id": source_id,
        "title": src["title"],
        "short_title": src["short_title"],
        "attribution": src["attribution"],
        "licence": src["licence"],
        "licence_files": src["licence_files"],
        "changes": src["changes"],
        "repo": f"https://github.com/{src['repo']}",
        "commit": src["commit"],
        "base_url": src["base_url"],
        "url_style": src["url_style"],
        "index_page": index_page,
        "toc": toc,
    }
    (dest / "manifest.json").write_text(
        json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"{source_id}: {len(toc)} pages")


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="hobbyhub-content-") as tmp:
        for source_id, src in SOURCES.items():
            build(source_id, src, Path(tmp))
    (OUT / "SOURCES.md").write_text(SOURCES_MD.format(**{
        k.replace("-", "_"): v["commit"] for k, v in SOURCES.items()}), encoding="utf-8")
    total = sum(p.stat().st_size for p in OUT.rglob("*") if p.is_file())
    print(f"total {total / 1024:.0f} KB in {OUT.relative_to(ROOT)}")


SOURCES_MD = """\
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
| The Rust Programming Language, by Steve Klabnik, Carol Nichols and Chris Krycho, with contributions from the Rust Community ([rust-lang/book](https://github.com/rust-lang/book) @ `{rust_book}`, the commit Rust 1.94.1 ships) | MIT or Apache-2.0 (`LICENSE-MIT`, `LICENSE-APACHE`, `COPYRIGHT`) | `rust-book/` | Every chapter. Code listings filled in from the book's listings, hidden lines left out, diagrams as embedded pictures (four screenshots over 200 KB left out). | Allowed: MIT and Apache-2.0 are permissive and compatible with AGPL-3.0; the licence files and copyright notice are kept. |
| Rust by Example, by the Rust Community ([rust-lang/rust-by-example](https://github.com/rust-lang/rust-by-example) @ `{rust_by_example}`) | MIT or Apache-2.0 (`LICENSE-MIT`, `LICENSE-APACHE`) | `rust-by-example/` | Every page; examples are shown, not runnable. | Allowed: MIT and Apache-2.0 are permissive and compatible with AGPL-3.0; the licence files are kept. |
| Open Source Guides, by the Open Source Guides authors ([github/opensource.guide](https://github.com/github/opensource.guide) @ `{opensource_guide}`) | CC BY 4.0 (`LICENSE`, `notices.md`) | `opensource-guide/` | The English articles. Changes: converted to plain Markdown, quote boxes shown as quotes, avatars and pictures left out, checklists as plain lists, a contents page added. | Allowed: CC BY 4.0 permits redistribution with attribution and a note of changes. It is shipped as separate content under its own licence, not relicensed, with the attribution, licence and changes kept. |
| OverTheWire Bandit level pages ([OverTheWireOrg/OverTheWire-website](https://github.com/OverTheWireOrg/OverTheWire-website) @ `{bandit}`, `wargames/bandit/`) | MIT, Copyright (c) 2017 OverTheWire.org (`LICENSE`) | `bandit/` | The game page and every level page. | Allowed: MIT is permissive and compatible with AGPL-3.0; the licence file is kept. |
| The Rust and WebAssembly Book, by the Rust and WebAssembly Working Group ([rustwasm/book](https://github.com/rustwasm/book) @ `{rust_wasm_book}`, the last commit before the repository was archived) | MIT, Copyright (c) 2018 Aaron Turon (`LICENSE`) | `rust-wasm-book/` | Every page: the tutorial and the reference. Changes: converted to plain Markdown, pictures over 100 KB (the profiler screenshots) left out and linked to the live picture; the course steps use Vite and `wasm-pack build --target web` where the book uses webpack and create-wasm-app. | Allowed: MIT is permissive and compatible with AGPL-3.0; the licence file is kept. |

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
"""


if __name__ == "__main__":
    main()
