//! The Lesson's embedded browser view: one child webview ("docs") in
//! the main window, placed over the pane's box by the frontend. Remote pages
//! get no IPC (the capability is scoped to the main webview, and Tauri
//! refuses app commands from remote origins). A few hosts always open in the
//! user's browser, and so does any download.
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::webview::{DownloadEvent, NewWindowResponse, PageLoadEvent, WebviewBuilder};
use tauri::{
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Rect, State, Url, Webview,
    WebviewUrl,
};
use tauri_plugin_opener::OpenerExt;

/// The child webview's label.
pub const LABEL: &str = "docs";

/// Hosts that always open in the user's own browser: sign-in, add-ons and
/// site blockers stay there (Discord, Facebook and eBay need a signed-in
/// browser; Firefox add-on pages need Firefox). Settings can add more.
pub const BROWSER_ONLY: &[&str] = &[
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

/// `host` is one of [`BROWSER_ONLY`] or `extra`, or a subdomain of one.
fn browser_only_host(host: &str, extra: &[String]) -> bool {
    let host = host.trim_end_matches('.').to_ascii_lowercase();
    BROWSER_ONLY
        .iter()
        .copied()
        .chain(extra.iter().map(String::as_str))
        .filter(|h| !h.is_empty())
        .any(|h| host == h || host.ends_with(&format!(".{h}")))
}

/// True when `url` must open in the user's browser instead of the pane:
/// anything that is not https, and the browser-only hosts.
pub fn opens_in_browser(url: &str, extra: &[String]) -> bool {
    match Url::parse(url) {
        Ok(u) if u.scheme() == "https" => u.host_str().is_none_or(|h| browser_only_host(h, extra)),
        _ => true,
    }
}

/// True when `url` may be handed to the user's browser: web and mail links
/// only. Anything else (`file:`, `smb:`, another app's URL scheme) is dropped,
/// so a page in the pane cannot open local files or start other apps.
pub fn browser_may_open(url: &str) -> bool {
    Url::parse(url).is_ok_and(|u| matches!(u.scheme(), "http" | "https" | "mailto"))
}

/// The user's extra browser-only hosts from settings.
fn extra_hosts(app: &AppHandle) -> Vec<String> {
    app.try_state::<crate::commands::AppState>()
        .and_then(|s| s.settings().ok())
        .map(|s| s.local.browser_only_hosts)
        .unwrap_or_default()
}

/// What a navigation inside the pane does.
#[derive(Debug, PartialEq)]
enum Nav {
    Allow,
    /// A browser-only page: refused, and the pane offers Open in browser.
    Blocked,
    Refuse,
}

fn navigation(url: &Url, extra: &[String]) -> Nav {
    match url.scheme() {
        "http" | "https" if url.host_str().is_some_and(|h| browser_only_host(h, extra)) => {
            Nav::Blocked
        }
        "http" | "https" | "about" | "data" | "blob" => Nav::Allow,
        _ => Nav::Refuse,
    }
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Bounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    /// The main webview's page height (`window.innerHeight`), used to find
    /// where the page starts in the window; see [`top_inset`].
    #[serde(default)]
    pub viewport_height: Option<f64>,
}

impl Bounds {
    /// The box in window coordinates: `top_inset` is added to the page's y.
    fn rect(self, top_inset: f64) -> Result<Rect, String> {
        let ok = [self.x, self.y, self.width, self.height]
            .iter()
            .all(|v| v.is_finite() && *v >= 0.0);
        if !ok {
            return Err("the pane has no size yet".into());
        }
        Ok(Rect {
            position: LogicalPosition::new(self.x, self.y + top_inset).into(),
            size: LogicalSize::new(self.width, self.height).into(),
        })
    }
}

/// How far below the webview's top its page starts: the part of a
/// `webview_height` tall webview that a `viewport_height` tall page leaves
/// uncovered, 0 when the page fills it or a value is missing.
fn inset(webview_height: f64, viewport_height: Option<f64>) -> f64 {
    match viewport_height {
        Some(v) if v.is_finite() && webview_height.is_finite() && webview_height > v => {
            webview_height - v
        }
        _ => 0.0,
    }
}

/// On macOS the main webview covers the whole window, title bar included,
/// and its page starts below the title bar, while a child webview is placed
/// from the window's top. The frontend measures the pane in page
/// coordinates, so the child goes this much lower (the title bar's height).
fn top_inset(app: &AppHandle, bounds: &Bounds) -> f64 {
    let Some(main) = app.get_webview("main") else {
        return 0.0;
    };
    match (main.bounds(), main.window().scale_factor()) {
        (Ok(b), Ok(scale)) => inset(
            b.size.to_logical::<f64>(scale).height,
            bounds.viewport_height,
        ),
        _ => 0.0,
    }
}

/// Sent to the main webview as the `web-pane` event; fields that did not
/// change are left out.
#[derive(Debug, Clone, Default, Serialize)]
pub struct WebPaneEvent {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub loading: Option<bool>,
    /// A browser-only page the pane refused to load.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub blocked: Option<String>,
}

fn emit(app: &AppHandle, event: WebPaneEvent) {
    let _ = app.emit_to("main", "web-pane", event);
}

/// Opens `url` in the user's browser, or drops it when it is not a web or
/// mail link (see [`browser_may_open`]).
fn open_in_browser(app: &AppHandle, url: &str) {
    if !browser_may_open(url) {
        eprintln!("not opening a link that is not a web or mail link");
        return;
    }
    if let Err(e) = app.opener().open_url(url, None::<&str>) {
        eprintln!("could not open {url} in the browser: {e}");
    }
}

/// The pane's webview, created on first use.
#[derive(Default)]
pub struct WebPane(Mutex<Option<Webview>>);

impl WebPane {
    fn with<T>(&self, f: impl FnOnce(&Webview) -> tauri::Result<T>) -> Result<Option<T>, String> {
        let guard = self.0.lock().map_err(|e| e.to_string())?;
        match guard.as_ref() {
            Some(w) => f(w).map(Some).map_err(|e| e.to_string()),
            None => Ok(None),
        }
    }
}

fn builder(app: &AppHandle, url: Url) -> WebviewBuilder<tauri::Wry> {
    let nav_app = app.clone();
    let new_window_app = app.clone();
    let download_app = app.clone();
    let load_app = app.clone();
    let title_app = app.clone();
    WebviewBuilder::new(LABEL, WebviewUrl::External(url))
        .focused(false)
        .on_navigation(move |url| match navigation(url, &extra_hosts(&nav_app)) {
            Nav::Allow => true,
            Nav::Blocked => {
                emit(
                    &nav_app,
                    WebPaneEvent {
                        blocked: Some(url.to_string()),
                        ..Default::default()
                    },
                );
                false
            }
            Nav::Refuse => false,
        })
        .on_new_window(move |url, _features| {
            if opens_in_browser(url.as_str(), &extra_hosts(&new_window_app)) {
                open_in_browser(&new_window_app, url.as_str());
            } else if let Some(w) = new_window_app.get_webview(LABEL) {
                let _ = w.navigate(url);
            }
            NewWindowResponse::Deny
        })
        .on_download(move |_webview, event| {
            if let DownloadEvent::Requested { url, .. } = event {
                open_in_browser(&download_app, url.as_str());
            }
            false
        })
        .on_page_load(move |_webview, payload| {
            emit(
                &load_app,
                WebPaneEvent {
                    url: Some(payload.url().to_string()),
                    loading: Some(matches!(payload.event(), PageLoadEvent::Started)),
                    ..Default::default()
                },
            );
        })
        .on_document_title_changed(move |webview, title| {
            emit(
                &title_app,
                WebPaneEvent {
                    url: webview.url().ok().map(|u| u.to_string()),
                    title: Some(title),
                    ..Default::default()
                },
            );
        })
}

/// Shows `url` in the pane over `bounds`, or opens it in the user's browser.
/// Returns "pane" or "browser".
#[tauri::command]
pub async fn web_pane_open(
    app: AppHandle,
    pane: State<'_, WebPane>,
    url: String,
    bounds: Bounds,
) -> Result<&'static str, String> {
    if opens_in_browser(&url, &extra_hosts(&app)) {
        if !browser_may_open(&url) {
            return Err("Only web and mail links open in the browser.".into());
        }
        app.opener()
            .open_url(&url, None::<&str>)
            .map_err(|e| e.to_string())?;
        return Ok("browser");
    }
    let parsed = Url::parse(&url).map_err(|e| e.to_string())?;
    let rect = bounds.rect(top_inset(&app, &bounds))?;
    let mut guard = pane.0.lock().map_err(|e| e.to_string())?;
    match guard.as_ref() {
        Some(w) => {
            w.navigate(parsed).map_err(|e| e.to_string())?;
            w.set_bounds(rect).map_err(|e| e.to_string())?;
            w.show().map_err(|e| e.to_string())?;
        }
        None => {
            let window = app
                .get_window("main")
                .ok_or("the main window is not open")?;
            let w = window
                .add_child(builder(&app, parsed), rect.position, rect.size)
                .map_err(|e| e.to_string())?;
            *guard = Some(w);
        }
    }
    Ok("pane")
}

#[tauri::command]
pub async fn web_pane_bounds(
    app: AppHandle,
    pane: State<'_, WebPane>,
    bounds: Bounds,
) -> Result<(), String> {
    let rect = bounds.rect(top_inset(&app, &bounds))?;
    pane.with(|w| w.set_bounds(rect)).map(|_| ())
}

/// Sets the bounds of the view and shows it, on the page it holds. False
/// when no view exists yet.
fn show_at(pane: &WebPane, rect: Rect) -> Result<bool, String> {
    pane.with(|w| {
        w.set_bounds(rect)?;
        w.show()
    })
    .map(|r| r.is_some())
}
/// Shows the hidden docs webview again at `bounds`, on the page it holds,
/// without navigating. Returns false when no view exists yet.
#[tauri::command]
pub async fn web_pane_show(
    app: AppHandle,
    pane: State<'_, WebPane>,
    bounds: Bounds,
) -> Result<bool, String> {
    let rect = bounds.rect(top_inset(&app, &bounds))?;
    show_at(&pane, rect)
}
#[tauri::command]
pub async fn web_pane_hide(pane: State<'_, WebPane>) -> Result<(), String> {
    pane.with(|w| w.hide()).map(|_| ())
}

#[tauri::command]
pub async fn web_pane_back(pane: State<'_, WebPane>) -> Result<(), String> {
    pane.with(|w| w.eval("history.back()")).map(|_| ())
}

#[tauri::command]
pub async fn web_pane_reload(pane: State<'_, WebPane>) -> Result<(), String> {
    pane.with(|w| w.reload()).map(|_| ())
}

#[tauri::command]
pub async fn web_pane_close(pane: State<'_, WebPane>) -> Result<(), String> {
    let taken = pane.0.lock().map_err(|e| e.to_string())?.take();
    match taken {
        Some(w) => w.close().map_err(|e| e.to_string()),
        None => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn showing_without_a_view_reports_false() {
        let pane = WebPane::default();
        let rect = Rect {
            position: LogicalPosition::new(0.0, 0.0).into(),
            size: LogicalSize::new(10.0, 10.0).into(),
        };
        assert_eq!(pane.with(|_| Ok(())), Ok(None));
        assert_eq!(show_at(&pane, rect), Ok(false));
    }

    #[test]
    fn browser_only_hosts_and_their_subdomains_open_in_the_browser() {
        for url in [
            "https://discord.com/invite/x",
            "https://canary.discord.com/channels/1",
            "https://discord.gg/abc",
            "https://cdn.discordapp.com/a.png",
            "https://www.facebook.com/marketplace/",
            "https://www.ebay.co.uk/itm/1",
            "https://ebay.com/",
            "https://www.ebay.de/itm/1",
            "https://www.ebay.com.au/itm/1",
            "https://addons.mozilla.org/en-US/firefox/addon/leechblock-ng/",
            "https://WWW.Discord.COM./x",
        ] {
            assert!(opens_in_browser(url, &[]), "{url}");
        }
    }

    #[test]
    fn extra_hosts_from_settings_open_in_the_browser() {
        let extra = vec![
            "intranet.example".to_string(),
            "wiki.example.org".to_string(),
        ];
        for url in [
            "https://intranet.example/",
            "https://login.intranet.example/x",
            "https://wiki.example.org/page",
        ] {
            assert!(opens_in_browser(url, &extra), "{url}");
            assert!(!opens_in_browser(url, &[]), "{url}");
        }
        for url in ["https://example.org/", "https://notintranet.example/"] {
            assert!(!opens_in_browser(url, &extra), "{url}");
        }
        let nav = |s: &str| navigation(&Url::parse(s).unwrap(), &extra);
        assert_eq!(nav("https://login.intranet.example/"), Nav::Blocked);
        assert_eq!(nav("https://example.org/"), Nav::Allow);
    }

    #[test]
    fn other_https_pages_stay_in_the_pane() {
        for url in [
            "https://doc.rust-lang.org/book/",
            "https://portswigger.net/web-security",
            "https://github.com/skills/introduction-to-github",
            "https://notdiscord.com/",
            "https://discord.com.evil.example/",
            "https://mozilla.org/",
            "https://support.mozilla.org/",
        ] {
            assert!(!opens_in_browser(url, &[]), "{url}");
        }
    }

    #[test]
    fn non_https_urls_open_in_the_browser() {
        for url in [
            "http://x",
            "http://example.com/",
            "file:///etc/passwd",
            "mailto:a@b.c",
            "nonsense",
            "",
        ] {
            assert!(opens_in_browser(url, &[]), "{url}");
        }
    }

    #[test]
    fn only_web_and_mail_links_go_to_the_browser() {
        for url in [
            "https://discord.com/invite/x",
            "http://example.com/",
            "mailto:a@b.c",
        ] {
            assert!(browser_may_open(url), "{url}");
        }
        for url in [
            "file:///etc/passwd",
            "file:///Applications/Calculator.app",
            "smb://server.example/share",
            "afp://server.example/share",
            "x-example-app://do?thing=1",
            "javascript:alert(1)",
            "data:text/html,hi",
            "tel:123",
            "nonsense",
            "",
        ] {
            assert!(!browser_may_open(url), "{url}");
        }
    }

    #[test]
    fn navigations_inside_the_pane() {
        let nav = |s: &str| navigation(&Url::parse(s).unwrap(), &[]);
        assert_eq!(nav("https://doc.rust-lang.org/std/"), Nav::Allow);
        assert_eq!(nav("http://maintainers.github.com/"), Nav::Allow);
        assert_eq!(nav("about:blank"), Nav::Allow);
        assert_eq!(nav("https://discord.com/invite/x"), Nav::Blocked);
        assert_eq!(nav("http://www.facebook.com/"), Nav::Blocked);
        assert_eq!(nav("file:///etc/passwd"), Nav::Refuse);
        assert_eq!(nav("tauri://localhost/"), Nav::Refuse);
    }

    #[test]
    fn bounds_must_be_real_sizes() {
        let b = |x, y, width, height| Bounds {
            x,
            y,
            width,
            height,
            viewport_height: None,
        };
        assert!(b(10.0, 40.0, 400.0, 600.0).rect(0.0).is_ok());
        assert!(b(-1.0, 0.0, 1.0, 1.0).rect(0.0).is_err());
        assert!(b(0.0, 0.0, f64::NAN, 1.0).rect(0.0).is_err());
        assert!(b(0.0, 0.0, 1.0, f64::INFINITY).rect(0.0).is_err());
    }

    #[test]
    fn the_pane_goes_below_the_title_bar() {
        // Measured in the smoke run: an 820 pt main webview with a 788 pt page.
        assert_eq!(inset(820.0, Some(788.0)), 32.0);
        assert_eq!(inset(820.0, Some(820.0)), 0.0);
        assert_eq!(inset(820.0, Some(900.0)), 0.0);
        assert_eq!(inset(820.0, None), 0.0);
        assert_eq!(inset(820.0, Some(f64::NAN)), 0.0);
        let bounds: Bounds = serde_json::from_str(
            r#"{"x":900,"y":75,"width":380,"height":691,"viewportHeight":788}"#,
        )
        .unwrap();
        assert_eq!(bounds.viewport_height, Some(788.0));
        let rect = bounds.rect(32.0).unwrap();
        assert_eq!(rect.position, LogicalPosition::new(900.0, 107.0).into());
        assert_eq!(rect.size, LogicalSize::new(380.0, 691.0).into());
        let old: Bounds = serde_json::from_str(r#"{"x":0,"y":0,"width":0,"height":0}"#).unwrap();
        assert_eq!(old.viewport_height, None);
    }
}
