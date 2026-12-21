// Hosts whose pages open in the user's own browser instead of the Course
// pane. The backend decides for real (webpane::opens_in_browser); this copy
// picks icons and labels.
/** The same list as BROWSER_ONLY in src-tauri/src/webpane.rs. */
export const BROWSER_ONLY = [
  "discord.com",
  "discord.gg",
  "discordapp.com",
  "facebook.com",
  "ebay.com",
  "ebay.co.uk",
  "ebay.ca",
  "ebay.com.au",
  "ebay.de",
  "ebay.fr",
  "ebay.it",
  "ebay.es",
  "addons.mozilla.org",
];
let extraHosts: string[] = [];
/** The user's extra browser-only hosts, from Settings. */
export function setExtraBrowserHosts(hosts: string[]): void {
  extraHosts = hosts.map((h) => h.trim().toLowerCase()).filter(Boolean);
}
/** True when the page opens in the user's browser instead of the pane (as webpane::opens_in_browser). */
export function opensInBrowser(url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return true;
  }
  if (u.protocol !== "https:") return true;
  const host = u.hostname.replace(/\.$/, "").toLowerCase();
  return [...BROWSER_ONLY, ...extraHosts].some((b) => host === b || host.endsWith(`.${b}`));
}
