//! The one clock the backend reads for learning data, the session journal
//! and the backfill label. A smoke build's patch adds its clock offset in
//! `now_ms` and nowhere else, so every caller moves together.

/// Milliseconds since 1970 (UTC).
pub fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// A moment in the Mac's local time zone.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LocalDate {
    pub year: i32,
    /// 1..=12
    pub month: u32,
    /// 1..=31
    pub day: u32,
    /// 0..=23
    pub hour: u32,
    /// 0..=59
    pub minute: u32,
    /// ISO weekday: 1 = Monday ... 7 = Sunday.
    pub weekday: u32,
}

/// `ms` (since 1970, UTC) in local time, through `localtime_r`.
pub fn local_date(ms: u64) -> LocalDate {
    let secs = (ms / 1000) as libc::time_t;
    // SAFETY: `tm` is plain data that localtime_r fills in; both pointers
    // are valid for the call and nothing else holds them.
    let mut tm: libc::tm = unsafe { std::mem::zeroed() };
    let ok = unsafe { !libc::localtime_r(&secs, &mut tm).is_null() };
    if !ok {
        return LocalDate {
            year: 1970,
            month: 1,
            day: 1,
            hour: 0,
            minute: 0,
            weekday: 4,
        };
    }
    LocalDate {
        year: tm.tm_year + 1900,
        month: (tm.tm_mon + 1) as u32,
        day: tm.tm_mday as u32,
        hour: tm.tm_hour as u32,
        minute: tm.tm_min as u32,
        weekday: if tm.tm_wday == 0 {
            7
        } else {
            tm.tm_wday as u32
        },
    }
}

/// Now, in local time.
pub fn local_today() -> LocalDate {
    local_date(now_ms())
}

/// "January" for 1 ... "December" for 12; "" for anything else.
pub fn month_name(month: u32) -> &'static str {
    const NAMES: [&str; 12] = [
        "January",
        "February",
        "March",
        "April",
        "May",
        "June",
        "July",
        "August",
        "September",
        "October",
        "November",
        "December",
    ];
    month
        .checked_sub(1)
        .and_then(|i| NAMES.get(i as usize))
        .copied()
        .unwrap_or("")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn today_is_the_local_date_of_now() {
        let a = local_today();
        let b = local_date(now_ms());
        assert_eq!((a.year, a.month, a.day), (b.year, b.month, b.day));
        assert!((1..=12).contains(&a.month));
        assert!((1..=31).contains(&a.day));
        assert!((1..=7).contains(&a.weekday));
        assert!(a.year >= 2024);
    }

    #[test]
    fn dates_are_in_range_through_a_year() {
        let day = 86_400_000u64;
        let start = 1_767_225_600_000u64; // 2026-01-01T00:00Z
        for i in 0..400 {
            let d = local_date(start + i * day);
            assert!((1..=12).contains(&d.month), "{d:?}");
            assert!(d.hour < 24 && d.minute < 60, "{d:?}");
        }
        // Consecutive days step the weekday by one.
        let a = local_date(start + 12 * 3_600_000);
        let b = local_date(start + day + 12 * 3_600_000);
        assert_eq!(b.weekday, a.weekday % 7 + 1);
    }

    #[test]
    fn month_names() {
        assert_eq!(month_name(3), "March");
        assert_eq!(month_name(1), "January");
        assert_eq!(month_name(12), "December");
        assert_eq!(month_name(0), "");
        assert_eq!(month_name(13), "");
    }
}
