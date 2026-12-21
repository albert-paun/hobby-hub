// Claude's answers are markdown from an external process: parse, then sanitize
// before it touches innerHTML.
import DOMPurify from "dompurify";
import { marked } from "marked";

export function renderMarkdown(md: string): string {
  return DOMPurify.sanitize(marked.parse(md, { async: false }));
}
