// File extension -> Monaco language id, and the name the status bar shows.
const BY_EXTENSION: Record<string, string> = {
  rs: "rust",
  py: "python",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "javascript",
  ts: "typescript",
  tsx: "typescript",
  md: "markdown",
  html: "html",
  css: "css",
  json: "json",
  sh: "shell",
  zsh: "shell",
  yaml: "yaml",
  yml: "yaml",
  toml: "ini",
  sql: "sql",
};
const LABELS: Record<string, string> = {
  rust: "Rust",
  python: "Python",
  javascript: "JavaScript",
  typescript: "TypeScript",
  markdown: "Markdown",
  html: "HTML",
  css: "CSS",
  json: "JSON",
  shell: "Shell Script",
  yaml: "YAML",
  // Only .toml files map to ini.
  ini: "TOML",
  sql: "SQL",
  plaintext: "Plain Text",
};
/** Monaco language id for a file path; 'plaintext' when unknown. */
export function languageFor(path: string): string {
  const name = path.split("/").pop() ?? "";
  const dot = name.lastIndexOf(".");
  if (dot < 0) return "plaintext";
  return BY_EXTENSION[name.slice(dot + 1).toLowerCase()] ?? "plaintext";
}
/** Status bar label for a Monaco language id. */
export function languageLabel(id: string): string {
  return LABELS[id] ?? "Plain Text";
}
