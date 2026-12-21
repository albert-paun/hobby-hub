// file:line references in terminal output (Rust compiler errors, Python
// tracebacks), so a click opens the file at that line.
export interface FileRef {
  /** 0-based start column and exclusive end column of the clickable text. */
  start: number;
  end: number;
  path: string;
  line: number;
  col: number;
}
const EXTENSIONS = "rs|py|js|mjs|cjs|jsx|ts|tsx|html|css|json|toml|md|txt|sh|yaml|yml";
// `File "/x/main.py", line 12` from a Python traceback.
const PYTHON = /File "([^"]+)", line (\d+)/g;
// `src/main.rs:4:5` from rustc, `main.py:12` from linters and pytest.
const PATH_LINE = new RegExp(`(?<![\\w./@+-])((?:\\.{0,2}/)?[\\w.@+-]+(?:/[\\w.@+-]+)*\\.(?:${EXTENSIONS})):(\\d+)(?::(\\d+))?(?![\\w])`, "g");
export function findFileRefs(text: string): FileRef[] {
  const refs: FileRef[] = [];
  for (const m of text.matchAll(PYTHON)) {
    refs.push({ start: m.index, end: m.index + m[0].length, path: m[1], line: Number(m[2]), col: 1 });
  }
  for (const m of text.matchAll(PATH_LINE)) {
    const start = m.index;
    if (refs.some((r) => start < r.end && r.start < start + m[0].length)) continue;
    refs.push({ start, end: start + m[0].length, path: m[1], line: Number(m[2]), col: m[3] ? Number(m[3]) : 1 });
  }
  return refs.sort((a, b) => a.start - b.start);
}
/**
 * The workspace path (`activities/<id>/...`) for a path printed in the
 * terminal, or null when it points outside the activity folder.
 * `folder` is workspace-relative, `folderAbs` the same folder on disk.
 */
export function resolveRef(path: string, folder: string, folderAbs: string): string | null {
  let rel: string;
  if (path.startsWith("/")) {
    const base = folderAbs.replace(/\/+$/, "");
    if (!path.startsWith(`${base}/`)) return null;
    rel = path.slice(base.length + 1);
  } else {
    rel = path.replace(/^(\.\/)+/, "");
  }
  const parts = rel.split("/");
  if (!rel || parts.some((p) => p === ".." || p === "" || p === ".")) return null;
  return `${folder}/${rel}`;
}
