//! Outside the window: the evening notification and the Dock badge after
//! quit, through `UNUserNotificationCenter`, and the running Dock badge.
//!
//! The page builds the plan (which dates, what text); this module checks it,
//! turns it into requests and replaces every pending request whose id starts
//! with `hh.evening.` or `hh.badge.`, so stale ones never pile up. Other
//! notifications are never touched.
//!
//! `UNUserNotificationCenter` raises an Objective-C exception in a process
//! that is not a `.app` bundle (tests, `cargo run`), so it is used only when
//! the main bundle has an identifier; otherwise `NoopNotifier` answers.
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::Receiver;
use std::sync::{Arc, LazyLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, State};

use crate::clock;

pub const EVENING_PREFIX: &str = "hh.evening.";
pub const BADGE_PREFIX: &str = "hh.badge.";
pub const BADGE_NOW: &str = "hh.badge.now";
/// Every completion handler of one schedule must have run by then.
pub const SCHEDULE_DEADLINE: Duration = Duration::from_secs(2);
/// The permission prompt waits for the learner's click.
pub const AUTHORIZE_DEADLINE: Duration = Duration::from_secs(120);
/// `hh.badge.now` fires this long after scheduling (at quit).
pub const BADGE_NOW_SECONDS: u32 = 5;
const MAX_ITEMS: usize = 7;
const MAX_BODY: usize = 200;
const BAD_PLAN: &str = "bad evening plan";

/// What macOS allows Hobby Hub. Each Settings control is gated on its own
/// value: the evening prompt on `alert_enabled`, the closed-app badge on
/// `badge_enabled`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct NotifyStatus {
    /// False outside a bundled app: nothing can be scheduled.
    pub available: bool,
    pub authorized: bool,
    pub alert_enabled: bool,
    pub badge_enabled: bool,
}

/// One evening notification: "Tonight: step 4 of … · about 15 min".
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EveningItem {
    /// Local "yyyy-mm-dd".
    pub date: String,
    pub body: String,
    /// Sets the Dock badge to 1 (the Dock badge switch is on).
    pub badge: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct EveningPart {
    /// "HH:MM"; ignored when there are no items.
    pub time: String,
    pub items: Vec<EveningItem>,
}

/// The badge while the app is closed: badge-only requests.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct BadgePart {
    /// Local "yyyy-mm-dd" dates, each at 04:00.
    pub dates: Vec<String>,
    /// `hh.badge.now`, 5 s after scheduling (only in the plan made at quit).
    pub now: bool,
}

/// The whole set of Hobby Hub requests; scheduling replaces the old set.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct EveningPlan {
    pub evening: EveningPart,
    pub badge: BadgePart,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Trigger {
    /// A non-repeating calendar trigger at a local date and time.
    At {
        year: i32,
        month: u32,
        day: u32,
        hour: u32,
        minute: u32,
    },
    /// A non-repeating time-interval trigger.
    After { seconds: u32 },
}

/// One notification request as macOS gets it. Badge-only requests have no
/// title, body or thread; no request ever has a sound.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Request {
    pub id: String,
    pub title: Option<String>,
    pub body: Option<String>,
    pub badge: Option<u32>,
    pub thread: Option<String>,
    pub trigger: Trigger,
}

pub trait Notifier: Send + Sync {
    fn status(&self) -> Result<NotifyStatus, String>;
    /// Asks macOS for permission (the prompt shows only the first time),
    /// then returns the status.
    fn authorize(&self, alert: bool, badge: bool) -> Result<NotifyStatus, String>;
    /// Replaces every pending `hh.evening.` and `hh.badge.` request with the
    /// plan's, and removes delivered badge requests. Returns once macOS has
    /// answered every request, or `Err("timed out")` after 2 s.
    fn schedule(&self, plan: &EveningPlan) -> Result<(), String>;
    /// Removes every pending `hh.evening.` and `hh.badge.` request.
    fn clear(&self) -> Result<(), String>;
    /// The app's notification badge count; 0 also removes delivered badge
    /// requests.
    fn set_badge(&self, n: i64) -> Result<(), String>;
}

/// Not a bundled app: nothing to schedule, and macOS is never asked.
pub struct NoopNotifier;

impl Notifier for NoopNotifier {
    fn status(&self) -> Result<NotifyStatus, String> {
        Ok(NotifyStatus::default())
    }
    fn authorize(&self, _alert: bool, _badge: bool) -> Result<NotifyStatus, String> {
        Ok(NotifyStatus::default())
    }
    fn schedule(&self, _plan: &EveningPlan) -> Result<(), String> {
        Ok(())
    }
    fn clear(&self) -> Result<(), String> {
        Ok(())
    }
    fn set_badge(&self, _n: i64) -> Result<(), String> {
        Ok(())
    }
}

/// The app's notifier, managed by Tauri.
pub struct Notify(pub Arc<dyn Notifier>);

/// `UnNotifier` inside a `.app` bundle with an identifier, else `NoopNotifier`.
pub fn system_notifier() -> Arc<dyn Notifier> {
    #[cfg(target_os = "macos")]
    if mac::is_bundled_app() {
        return Arc::new(mac::UnNotifier);
    }
    Arc::new(NoopNotifier)
}

// ---- dates ----

type Ymd = (i32, u32, u32);

static DATE: LazyLock<regex::Regex> =
    LazyLock::new(|| regex::Regex::new(r"^(\d{4})-(\d{2})-(\d{2})$").unwrap());
static HH_MM: LazyLock<regex::Regex> =
    LazyLock::new(|| regex::Regex::new(r"^([01]\d|2[0-3]):([0-5]\d)$").unwrap());

fn is_leap(y: i32) -> bool {
    (y % 4 == 0 && y % 100 != 0) || y % 400 == 0
}

fn days_in_month(y: i32, m: u32) -> u32 {
    match m {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if is_leap(y) => 29,
        2 => 28,
        _ => 0,
    }
}

/// A real "yyyy-mm-dd" date.
fn parse_date(s: &str) -> Option<Ymd> {
    let c = DATE.captures(s)?;
    let y: i32 = c[1].parse().ok()?;
    let m: u32 = c[2].parse().ok()?;
    let d: u32 = c[3].parse().ok()?;
    ((1..=12).contains(&m) && d >= 1 && d <= days_in_month(y, m)).then_some((y, m, d))
}

fn parse_time(s: &str) -> Option<(u32, u32)> {
    let c = HH_MM.captures(s)?;
    Some((c[1].parse().ok()?, c[2].parse().ok()?))
}

/// Days since 1970-01-01 of a civil date (Howard Hinnant's algorithm).
fn days_from_civil((y, m, d): Ymd) -> i64 {
    let y = if m <= 2 { y as i64 - 1 } else { y as i64 };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = (m as i64 + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d as i64 - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

fn civil_from_days(z: i64) -> Ymd {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    let y = yoe + era * 400 + i64::from(m <= 2);
    (y as i32, m, d)
}

fn add_days(date: Ymd, n: i64) -> Ymd {
    civil_from_days(days_from_civil(date) + n)
}

fn ymd_text((y, m, d): Ymd) -> String {
    format!("{y:04}-{m:02}-{d:02}")
}

fn today() -> Ymd {
    let t = clock::local_today();
    (t.year, t.month, t.day)
}

// ---- the plan ----

/// Dates are real, unique, not before `today`, at most 7 per part; the
/// time is "HH:MM"; bodies 1 to 200 characters without control characters.
pub fn validate(plan: &EveningPlan, today: Ymd) -> Result<(), String> {
    let bad = || BAD_PLAN.to_string();
    let dates = |list: &mut dyn Iterator<Item = &str>| -> Result<(), String> {
        let mut seen = Vec::new();
        for s in list {
            let d = parse_date(s).ok_or_else(bad)?;
            if d < today || seen.contains(&d) {
                return Err(bad());
            }
            seen.push(d);
        }
        (seen.len() <= MAX_ITEMS).then_some(()).ok_or_else(bad)
    };
    let e = &plan.evening;
    if !e.items.is_empty() && parse_time(&e.time).is_none() {
        return Err(bad());
    }
    dates(&mut e.items.iter().map(|i| i.date.as_str()))?;
    for i in &e.items {
        let n = i.body.chars().count();
        if n == 0 || n > MAX_BODY || i.body.chars().any(char::is_control) {
            return Err(bad());
        }
    }
    dates(&mut plan.badge.dates.iter().map(String::as_str))
}

/// The requests a valid plan stands for.
pub fn requests(plan: &EveningPlan) -> Vec<Request> {
    let mut out = Vec::new();
    let (hour, minute) = parse_time(&plan.evening.time).unwrap_or((19, 30));
    for item in &plan.evening.items {
        let Some((year, month, day)) = parse_date(&item.date) else {
            continue;
        };
        out.push(Request {
            id: format!("{EVENING_PREFIX}{}", item.date),
            title: Some("Hobby Hub".into()),
            body: Some(item.body.clone()),
            badge: item.badge.then_some(1),
            thread: Some("evening".into()),
            trigger: Trigger::At {
                year,
                month,
                day,
                hour,
                minute,
            },
        });
    }
    let badge_only = |id: String, trigger: Trigger| Request {
        id,
        title: None,
        body: None,
        badge: Some(1),
        thread: None,
        trigger,
    };
    for date in &plan.badge.dates {
        let Some((year, month, day)) = parse_date(date) else {
            continue;
        };
        out.push(badge_only(
            format!("{BADGE_PREFIX}{date}"),
            Trigger::At {
                year,
                month,
                day,
                hour: 4,
                minute: 0,
            },
        ));
    }
    if plan.badge.now {
        out.push(badge_only(
            BADGE_NOW.into(),
            Trigger::After {
                seconds: BADGE_NOW_SECONDS,
            },
        ));
    }
    out
}

/// Whether a pending request is one of ours.
pub fn is_ours(id: &str) -> bool {
    id.starts_with(EVENING_PREFIX) || id.starts_with(BADGE_PREFIX)
}

/// The delivered badge requests to remove, by fixed id: `hh.badge.now` and
/// `hh.badge.<date>` for the 7 days before `today`, today and the 7 after.
pub fn delivered_badge_ids(today: Ymd) -> Vec<String> {
    let mut ids = vec![BADGE_NOW.to_string()];
    ids.extend((-7..=7).map(|n| format!("{BADGE_PREFIX}{}", ymd_text(add_days(today, n)))));
    ids
}

/// Waits for `n` answers on `rx` until `deadline`.
pub fn wait_all<T>(rx: &Receiver<T>, n: usize, deadline: Instant) -> Result<Vec<T>, String> {
    let mut out = Vec::with_capacity(n);
    while out.len() < n {
        let left = deadline
            .checked_duration_since(Instant::now())
            .ok_or("timed out")?;
        match rx.recv_timeout(left) {
            Ok(v) => out.push(v),
            Err(_) => return Err("timed out".into()),
        }
    }
    Ok(out)
}

// ---- commands ----

async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn notify_status(notify: State<'_, Notify>) -> Result<NotifyStatus, String> {
    let n = notify.0.clone();
    blocking(move || n.status()).await
}

/// Called only from the two Settings controls, each a click of the learner.
/// Always asks for alert and badge together, so whichever control is clicked
/// first gets the one prompt macOS shows.
#[tauri::command]
pub async fn notify_authorize(
    notify: State<'_, Notify>,
    alert: bool,
    badge: bool,
) -> Result<NotifyStatus, String> {
    let n = notify.0.clone();
    blocking(move || n.authorize(alert, badge)).await
}

#[tauri::command]
pub async fn notify_schedule(notify: State<'_, Notify>, plan: EveningPlan) -> Result<(), String> {
    validate(&plan, today())?;
    let n = notify.0.clone();
    blocking(move || n.schedule(&plan)).await.inspect_err(|e| {
        eprintln!("Hobby Hub evening prompt not scheduled: {e}");
    })
}

#[tauri::command]
pub async fn notify_clear(notify: State<'_, Notify>) -> Result<(), String> {
    let n = notify.0.clone();
    blocking(move || n.clear()).await
}

static BADGE_WARNED: AtomicBool = AtomicBool::new(false);

/// The running app's Dock badge: "1" or nothing.
#[tauri::command]
pub fn dock_badge_set(app: AppHandle, show: bool) {
    set_dock_badge(&app, show);
}

pub fn set_dock_badge(app: &AppHandle, show: bool) {
    let result = match app.get_webview_window("main") {
        Some(w) => w
            .set_badge_count(show.then_some(1))
            .map_err(|e| e.to_string()),
        None => Err("no main window".into()),
    };
    if let Err(e) = result {
        if !BADGE_WARNED.swap(true, Ordering::Relaxed) {
            eprintln!("Hobby Hub Dock badge not set: {e}");
        }
    }
}

/// At start: no badge left from a notification or the last run. The page
/// sets the running badge from its own rule right after.
pub fn clear_at_start(app: &AppHandle) {
    set_dock_badge(app, false);
    if let Some(notify) = app.try_state::<Notify>() {
        let n = notify.0.clone();
        std::thread::spawn(move || {
            if let Err(e) = n.set_badge(0) {
                eprintln!("Hobby Hub notification badge not cleared: {e}");
            }
        });
    }
}

// ---- macOS ----

#[cfg(target_os = "macos")]
mod mac {
    use super::*;
    use block2::RcBlock;
    use objc2::rc::{autoreleasepool, Retained};
    use objc2::runtime::Bool;
    use objc2_foundation::{NSArray, NSBundle, NSDateComponents, NSError, NSNumber, NSString};
    use objc2_user_notifications::{
        UNAuthorizationOptions, UNAuthorizationStatus, UNCalendarNotificationTrigger,
        UNMutableNotificationContent, UNNotificationRequest, UNNotificationSetting,
        UNNotificationSettings, UNNotificationTrigger, UNTimeIntervalNotificationTrigger,
        UNUserNotificationCenter,
    };
    use std::ptr::NonNull;
    use std::sync::mpsc;

    /// The main bundle is a `.app` with an identifier (never under tests or
    /// `cargo run`).
    pub fn is_bundled_app() -> bool {
        autoreleasepool(|_| {
            let bundle = NSBundle::mainBundle();
            bundle.bundleIdentifier().is_some() && bundle.bundlePath().to_string().ends_with(".app")
        })
    }

    pub struct UnNotifier;

    fn strings(ids: &[String]) -> Retained<NSArray<NSString>> {
        let list: Vec<Retained<NSString>> = ids.iter().map(|s| NSString::from_str(s)).collect();
        NSArray::from_retained_slice(&list)
    }

    fn read_status(
        center: &UNUserNotificationCenter,
        deadline: Instant,
    ) -> Result<NotifyStatus, String> {
        let (tx, rx) = mpsc::channel();
        let block = RcBlock::new(move |s: NonNull<UNNotificationSettings>| {
            // SAFETY: macOS passes a valid settings object for the call.
            let s = unsafe { s.as_ref() };
            let _ = tx.send((s.authorizationStatus(), s.alertSetting(), s.badgeSetting()));
        });
        center.getNotificationSettingsWithCompletionHandler(&block);
        let (auth, alert, badge) = wait_all(&rx, 1, deadline)?.pop().ok_or("timed out")?;
        Ok(NotifyStatus {
            available: true,
            authorized: [
                UNAuthorizationStatus::Authorized,
                UNAuthorizationStatus::Provisional,
                UNAuthorizationStatus::Ephemeral,
            ]
            .contains(&auth),
            alert_enabled: alert == UNNotificationSetting::Enabled,
            badge_enabled: badge == UNNotificationSetting::Enabled,
        })
    }

    /// The ids of our pending requests.
    fn pending_ours(
        center: &UNUserNotificationCenter,
        deadline: Instant,
    ) -> Result<Vec<String>, String> {
        let (tx, rx) = mpsc::channel();
        let block = RcBlock::new(move |list: NonNull<NSArray<UNNotificationRequest>>| {
            // SAFETY: macOS passes a valid array for the call.
            let list = unsafe { list.as_ref() };
            let ids: Vec<String> = (0..list.count())
                .map(|i| list.objectAtIndex(i).identifier().to_string())
                .filter(|id| is_ours(id))
                .collect();
            let _ = tx.send(ids);
        });
        center.getPendingNotificationRequestsWithCompletionHandler(&block);
        wait_all(&rx, 1, deadline)?
            .pop()
            .ok_or_else(|| "timed out".into())
    }

    fn un_request(r: &Request) -> Retained<UNNotificationRequest> {
        // No sound is ever set, so every request is silent.
        let content = UNMutableNotificationContent::new();
        if let Some(t) = &r.title {
            content.setTitle(&NSString::from_str(t));
        }
        if let Some(b) = &r.body {
            content.setBody(&NSString::from_str(b));
        }
        if let Some(t) = &r.thread {
            content.setThreadIdentifier(&NSString::from_str(t));
        }
        if let Some(n) = r.badge {
            content.setBadge(Some(&NSNumber::new_u32(n)));
        }
        let id = NSString::from_str(&r.id);
        let request = |trigger: &UNNotificationTrigger| {
            UNNotificationRequest::requestWithIdentifier_content_trigger(
                &id,
                &content,
                Some(trigger),
            )
        };
        match r.trigger {
            Trigger::At {
                year,
                month,
                day,
                hour,
                minute,
            } => {
                let c = NSDateComponents::new();
                c.setYear(year as isize);
                c.setMonth(month as isize);
                c.setDay(day as isize);
                c.setHour(hour as isize);
                c.setMinute(minute as isize);
                request(
                    &UNCalendarNotificationTrigger::triggerWithDateMatchingComponents_repeats(
                        &c, false,
                    ),
                )
            }
            Trigger::After { seconds } => request(
                &UNTimeIntervalNotificationTrigger::triggerWithTimeInterval_repeats(
                    seconds as f64,
                    false,
                ),
            ),
        }
    }

    fn replace(requests: &[Request]) -> Result<(), String> {
        let delivered = delivered_badge_ids(today());
        autoreleasepool(|_| {
            let deadline = Instant::now() + SCHEDULE_DEADLINE;
            let center = UNUserNotificationCenter::currentNotificationCenter();
            let pending = pending_ours(&center, deadline)?;
            center.removePendingNotificationRequestsWithIdentifiers(&strings(&pending));
            center.removeDeliveredNotificationsWithIdentifiers(&strings(&delivered));
            let (tx, rx) = mpsc::channel::<Option<String>>();
            for r in requests {
                let tx = tx.clone();
                let block = RcBlock::new(move |err: *mut NSError| {
                    // SAFETY: null or a valid error for the call.
                    let message =
                        unsafe { err.as_ref() }.map(|e| e.localizedDescription().to_string());
                    let _ = tx.send(message);
                });
                center.addNotificationRequest_withCompletionHandler(&un_request(r), Some(&block));
            }
            let errors = wait_all(&rx, requests.len(), deadline)?;
            match errors.into_iter().flatten().next() {
                Some(e) => Err(e),
                None => Ok(()),
            }
        })
    }

    impl Notifier for UnNotifier {
        fn status(&self) -> Result<NotifyStatus, String> {
            autoreleasepool(|_| {
                read_status(
                    &UNUserNotificationCenter::currentNotificationCenter(),
                    Instant::now() + SCHEDULE_DEADLINE,
                )
            })
        }
        fn authorize(&self, _alert: bool, _badge: bool) -> Result<NotifyStatus, String> {
            autoreleasepool(|_| {
                let center = UNUserNotificationCenter::currentNotificationCenter();
                let (tx, rx) = mpsc::channel();
                let block = RcBlock::new(move |_granted: Bool, err: *mut NSError| {
                    // SAFETY: null or a valid error for the call.
                    let message =
                        unsafe { err.as_ref() }.map(|e| e.localizedDescription().to_string());
                    let _ = tx.send(message);
                });
                center.requestAuthorizationWithOptions_completionHandler(
                    UNAuthorizationOptions::Alert | UNAuthorizationOptions::Badge,
                    &block,
                );
                if let Some(Some(e)) = wait_all(&rx, 1, Instant::now() + AUTHORIZE_DEADLINE)?.pop()
                {
                    eprintln!("Hobby Hub notification permission: {e}");
                }
                // The answer is the settings, not `granted`: each control
                // needs its own setting enabled.
                read_status(&center, Instant::now() + SCHEDULE_DEADLINE)
            })
        }
        fn schedule(&self, plan: &EveningPlan) -> Result<(), String> {
            replace(&requests(plan))
        }
        fn clear(&self) -> Result<(), String> {
            replace(&[])
        }
        fn set_badge(&self, n: i64) -> Result<(), String> {
            autoreleasepool(|_| {
                let center = UNUserNotificationCenter::currentNotificationCenter();
                if n == 0 {
                    center.removeDeliveredNotificationsWithIdentifiers(&strings(
                        &delivered_badge_ids(today()),
                    ));
                }
                if objc2::available!(macos = 14.0) {
                    center.setBadgeCount_withCompletionHandler(n as isize, None);
                }
                Ok(())
            })
        }
    }
}

// ---- tests ----

/// Keeps what would be pending, for tests.
#[cfg(test)]
#[derive(Default)]
pub struct RecordingNotifier {
    pub pending: std::sync::Mutex<Vec<Request>>,
    pub status: NotifyStatus,
    pub authorized_with: std::sync::Mutex<Vec<(bool, bool)>>,
    pub badge: std::sync::Mutex<Option<i64>>,
}

#[cfg(test)]
impl Notifier for RecordingNotifier {
    fn status(&self) -> Result<NotifyStatus, String> {
        Ok(self.status)
    }
    fn authorize(&self, alert: bool, badge: bool) -> Result<NotifyStatus, String> {
        self.authorized_with.lock().unwrap().push((alert, badge));
        Ok(self.status)
    }
    fn schedule(&self, plan: &EveningPlan) -> Result<(), String> {
        let mut pending = self.pending.lock().unwrap();
        pending.retain(|r| !is_ours(&r.id));
        pending.extend(requests(plan));
        Ok(())
    }
    fn clear(&self) -> Result<(), String> {
        self.pending.lock().unwrap().retain(|r| !is_ours(&r.id));
        Ok(())
    }
    fn set_badge(&self, n: i64) -> Result<(), String> {
        *self.badge.lock().unwrap() = Some(n);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const TODAY: Ymd = (2026, 3, 30);

    fn item(date: &str) -> EveningItem {
        EveningItem {
            date: date.into(),
            body: "Tonight: step 4 of A guessing game in Rust \u{b7} about 15 min".into(),
            badge: true,
        }
    }

    fn plan(dates: &[&str], badge: &[&str], now: bool) -> EveningPlan {
        EveningPlan {
            evening: EveningPart {
                time: "19:30".into(),
                items: dates.iter().map(|d| item(d)).collect(),
            },
            badge: BadgePart {
                dates: badge.iter().map(|d| d.to_string()).collect(),
                now,
            },
        }
    }

    fn other(id: &str) -> Request {
        Request {
            id: id.into(),
            title: Some("Other".into()),
            body: Some("x".into()),
            badge: None,
            thread: None,
            trigger: Trigger::After { seconds: 60 },
        }
    }

    fn ids(n: &RecordingNotifier) -> Vec<String> {
        n.pending
            .lock()
            .unwrap()
            .iter()
            .map(|r| r.id.clone())
            .collect()
    }

    #[test]
    fn schedule_replaces_only_our_two_prefixes() {
        let n = RecordingNotifier::default();
        n.pending.lock().unwrap().extend([
            other("other.reminder"),
            other("hh.evening.2026-03-01"),
            other("hh.badge.2026-03-01"),
            other("hh.badge.now"),
            other("hh.eveningish"),
        ]);
        n.schedule(&plan(&["2026-03-30", "2026-03-31"], &["2026-03-31"], false))
            .unwrap();
        assert_eq!(
            ids(&n),
            [
                "other.reminder",
                "hh.eveningish",
                "hh.evening.2026-03-30",
                "hh.evening.2026-03-31",
                "hh.badge.2026-03-31"
            ]
        );
        n.clear().unwrap();
        assert_eq!(ids(&n), ["other.reminder", "hh.eveningish"]);
    }

    #[test]
    fn evening_requests_carry_the_text_time_and_badge_flag() {
        let mut p = plan(&["2026-03-31"], &[], false);
        let r = &requests(&p)[0];
        assert_eq!(r.title.as_deref(), Some("Hobby Hub"));
        assert_eq!(r.body.as_deref(), Some(item("x").body.as_str()));
        assert_eq!(r.thread.as_deref(), Some("evening"));
        assert_eq!(r.badge, Some(1));
        assert_eq!(
            r.trigger,
            Trigger::At {
                year: 2026,
                month: 3,
                day: 31,
                hour: 19,
                minute: 30
            }
        );
        p.evening.items[0].badge = false;
        assert_eq!(requests(&p)[0].badge, None);
    }

    #[test]
    fn badge_only_requests_have_no_title_body_or_thread() {
        let rs = requests(&plan(&[], &["2026-03-31", "2026-04-01"], true));
        assert_eq!(rs.len(), 3);
        for r in &rs {
            assert!(
                r.title.is_none() && r.body.is_none() && r.thread.is_none(),
                "{r:?}"
            );
            assert_eq!(r.badge, Some(1));
        }
        assert_eq!(
            rs[1].trigger,
            Trigger::At {
                year: 2026,
                month: 4,
                day: 1,
                hour: 4,
                minute: 0
            }
        );
        assert_eq!(rs[2].id, "hh.badge.now");
        assert_eq!(rs[2].trigger, Trigger::After { seconds: 5 });
    }

    #[test]
    fn badge_now_only_when_the_plan_says_so() {
        let rs = requests(&plan(&["2026-03-31"], &["2026-03-31"], false));
        assert!(rs.iter().all(|r| r.id != BADGE_NOW));
        let rs = requests(&plan(&[], &[], true));
        assert_eq!(
            rs.iter().map(|r| r.id.as_str()).collect::<Vec<_>>(),
            [BADGE_NOW]
        );
    }

    #[test]
    fn plan_validation() {
        let ok = |p: &EveningPlan| validate(p, TODAY);
        assert_eq!(ok(&EveningPlan::default()), Ok(()));
        let week = [
            "2026-03-30",
            "2026-03-31",
            "2026-04-01",
            "2026-04-02",
            "2026-04-03",
            "2026-04-04",
            "2026-04-05",
        ];
        assert_eq!(ok(&plan(&week, &week, true)), Ok(()));
        let bad = |p: EveningPlan| assert_eq!(ok(&p), Err(BAD_PLAN.to_string()), "{p:?}");
        // An eighth date.
        let mut eight = week.to_vec();
        eight.push("2026-04-06");
        bad(plan(&eight, &[], false));
        bad(plan(&[], &eight, false));
        // Not real dates, before today, repeated.
        for d in [
            "2026-02-30",
            "2026-13-01",
            "2026-3-31",
            "31-03-2026",
            "2026-03-29",
            "",
        ] {
            bad(plan(&[d], &[], false));
            bad(plan(&[], &[d], false));
        }
        bad(plan(&["2026-03-31", "2026-03-31"], &[], false));
        bad(plan(&[], &["2026-03-31", "2026-03-31"], false));
        // The time.
        for t in ["24:00", "7:30", "19:60", "", "19:30:00"] {
            let mut p = plan(&["2026-03-31"], &[], false);
            p.evening.time = t.into();
            bad(p);
        }
        // The body.
        for b in [
            String::new(),
            "x".repeat(201),
            "line\nbreak".into(),
            "tab\there".into(),
        ] {
            let mut p = plan(&["2026-03-31"], &[], false);
            p.evening.items[0].body = b;
            bad(p);
        }
        let mut p = plan(&["2026-03-31"], &[], false);
        p.evening.items[0].body = "\u{e9}".repeat(200);
        assert_eq!(ok(&p), Ok(()));
        // A leap day is a real date.
        assert_eq!(validate(&plan(&["2028-02-29"], &[], false), TODAY), Ok(()));
    }

    #[test]
    fn validation_uses_the_local_date_of_today() {
        let t = clock::local_today();
        let today = ymd_text((t.year, t.month, t.day));
        let yesterday = ymd_text(add_days((t.year, t.month, t.day), -1));
        assert_eq!(
            validate(&plan(&[&today], &[&today], false), super::today()),
            Ok(())
        );
        assert!(validate(&plan(&[&yesterday], &[], false), super::today()).is_err());
    }

    #[test]
    fn the_plan_reads_the_pages_json() {
        let p: EveningPlan = serde_json::from_str(
            r#"{"evening":{"time":"21:15","items":[{"date":"2026-03-31","body":"Tonight","badge":false}]},"badge":{"dates":["2026-04-01"],"now":true}}"#,
        )
        .unwrap();
        assert_eq!(p.evening.items[0].date, "2026-03-31");
        assert!(p.badge.now);
        let empty: EveningPlan = serde_json::from_str("{}").unwrap();
        assert_eq!(empty, EveningPlan::default());
    }

    #[test]
    fn delivered_badge_ids_cover_a_week_each_side() {
        let ids = delivered_badge_ids((2026, 1, 3));
        assert_eq!(ids.len(), 16);
        assert_eq!(ids[0], "hh.badge.now");
        assert_eq!(ids[1], "hh.badge.2025-12-27");
        assert_eq!(ids[8], "hh.badge.2026-01-03");
        assert_eq!(ids[15], "hh.badge.2026-01-10");
        assert!(ids.iter().all(|id| is_ours(id)));
    }

    #[test]
    fn day_arithmetic_crosses_months_years_and_leap_days() {
        assert_eq!(add_days((2026, 3, 31), 1), (2026, 4, 1));
        assert_eq!(add_days((2026, 12, 31), 1), (2027, 1, 1));
        assert_eq!(add_days((2028, 2, 28), 1), (2028, 2, 29));
        assert_eq!(add_days((2027, 2, 28), 1), (2027, 3, 1));
        assert_eq!(add_days((2026, 1, 1), -1), (2025, 12, 31));
        assert_eq!(days_from_civil((1970, 1, 1)), 0);
        for n in -800..800 {
            assert_eq!(add_days(add_days(TODAY, n), -n), TODAY);
        }
    }

    #[test]
    fn waiting_stops_at_the_deadline() {
        let (tx, rx) = std::sync::mpsc::channel();
        for i in 0..3 {
            let tx = tx.clone();
            std::thread::spawn(move || tx.send(i).unwrap());
        }
        let mut got = wait_all(&rx, 3, Instant::now() + Duration::from_secs(2)).unwrap();
        got.sort();
        assert_eq!(got, [0, 1, 2]);
        // One answer never comes.
        tx.send(9).unwrap();
        let start = Instant::now();
        assert_eq!(
            wait_all(&rx, 2, Instant::now() + Duration::from_millis(100)),
            Err("timed out".into())
        );
        assert!(start.elapsed() < Duration::from_secs(1));
    }

    #[test]
    fn noop_notifier_outside_a_bundled_app() {
        // The test binary has no bundle identifier, so macOS is never asked.
        let n = system_notifier();
        assert_eq!(n.status(), Ok(NotifyStatus::default()));
        assert!(!n.authorize(true, true).unwrap().available);
        assert_eq!(n.schedule(&plan(&["2026-03-31"], &[], true)), Ok(()));
        assert_eq!(n.set_badge(0), Ok(()));
    }

    #[test]
    fn recording_notifier_answers_with_its_status() {
        let n = RecordingNotifier {
            status: NotifyStatus {
                available: true,
                authorized: true,
                alert_enabled: false,
                badge_enabled: true,
            },
            ..Default::default()
        };
        assert!(!n.authorize(true, true).unwrap().alert_enabled);
        assert_eq!(*n.authorized_with.lock().unwrap(), [(true, true)]);
        n.set_badge(0).unwrap();
        assert_eq!(*n.badge.lock().unwrap(), Some(0));
    }
}
