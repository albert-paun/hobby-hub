// Bundled course pages and their web addresses. Kept out of the workbench
// so pages outside it (section cards, Home) can work out reading progress.
// content::resolve in src-tauri/src/content.rs mirrors resolveCourseUrl;
// src/__tests__/fixtures/resolve-*.json hold both to the same answers.
import type { CourseManifest } from "./api";

export interface CourseRef {
  source: string;
  page: string;
  anchor: string | null;
}

/** The bundled page a URL points at, or null when it is not bundled. */
export function resolveCourseUrl(index: CourseManifest[], url: string): CourseRef | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const anchor = u.hash.length > 1 ? decodeURIComponent(u.hash.slice(1)) : null;
  const bare = u.origin + u.pathname;
  for (const m of index) {
    if (!bare.startsWith(m.base_url)) continue;
    const rest = bare.slice(m.base_url.length);
    let page: string;
    if (rest === "" || rest === "index.html") page = m.index_page;
    else if (m.url_style === "html") {
      if (!rest.endsWith(".html")) return null;
      page = rest.slice(0, -".html".length);
    } else page = rest.replace(/\/(index\.html)?$/, "");
    return m.toc.some((t) => t.page === page) ? { source: m.id, page, anchor } : null;
  }
  return null;
}

/** The page's address on the course's own website. */
export function courseUrl(m: CourseManifest, page: string, anchor: string | null = null): string {
  const base = page === m.index_page ? m.base_url : m.url_style === "html" ? `${m.base_url}${page}.html` : `${m.base_url}${page}/`;
  return anchor ? `${base}#${anchor}` : base;
}
