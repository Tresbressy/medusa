//! Usage windows on the Agents screen: each agent's 5-hour and weekly bars, and when each resets.
use crate::api::{Agent, Window};
use crate::theme::{FAINT, MUTED, OK, TEXT, caption, semibold};
use crate::widgets::{bar_in, elided};
use eframe::egui::{Id, Rect, Sense, Ui, pos2, vec2};

/// The two windows every card shows, in order, with what to call them when the desktop sent no label.
pub const MAIN: [(&str, &str); 2] = [("5h", "5-hour"), ("week", "Weekly")];

const DAY: f64 = 86_400_000.0;
const WEEKDAYS: [&str; 7] = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/// When a window resets, relative to `now` (both epoch ms): "resets in 2h 10m" within a day, "resets Mon" within
/// six days (the local weekday), "resets in 9d" past that, "resets now" once due.
pub fn resets(reset: f64, now: f64) -> String {
    let left = reset - now;
    if left <= 30_000.0 {
        return "resets now".into();
    }
    // the unit follows the rounded minutes, so 59m 30s reads "in 1h", never "in 60m", and a day never "in 24h"
    let mins = (left / 60_000.0).ceil() as u64;
    match mins {
        m if m < 60 => format!("resets in {m}m"),
        m if m < 24 * 60 => match m % 60 {
            0 => format!("resets in {}h", m / 60),
            r => format!("resets in {}h {r}m", m / 60),
        },
        m if m < 6 * 24 * 60 => format!("resets {}", WEEKDAYS[weekday(reset)]),
        _ => format!("resets in {}d", (left / DAY).round() as u64),
    }
}

/// The local weekday (0 = Sunday) at epoch ms `ms`, from the C runtime so no time-zone crate is needed; UTC if
/// the runtime cannot say.
pub fn weekday(ms: f64) -> usize {
    match local(ms) {
        Some(tm) if (0..7).contains(&tm[6]) => tm[6] as usize,
        // 1 January 1970 was a Thursday
        _ => (((ms / 1000.0).floor() as i64).div_euclid(86_400) + 4).rem_euclid(7) as usize,
    }
}

/// Seconds since local midnight at `ms` (UTC's when the time zone cannot be read).
pub fn since_midnight(ms: f64) -> f64 {
    match local(ms) {
        Some(tm) if (0..24).contains(&tm[2]) => f64::from(tm[2] * 3600 + tm[1] * 60 + tm[0]),
        _ => (ms / 1000.0).rem_euclid(86_400.0).floor(),
    }
}

/// The C library's broken-down local time: sec, min, hour, mday, mon, year, wday, ...
fn local(ms: f64) -> Option<[i32; 16]> {
    let t = (ms / 1000.0).floor() as i64;
    #[repr(C, align(8))]
    struct Tm([i32; 16]); // bigger than every libc `struct tm`
    let mut tm = Tm([0; 16]);
    #[cfg(unix)]
    let ok = {
        unsafe extern "C" {
            fn localtime_r(t: *const i64, out: *mut Tm) -> *mut Tm;
        }
        !unsafe { localtime_r(&t, &mut tm) }.is_null()
    };
    #[cfg(windows)]
    let ok = {
        unsafe extern "C" {
            fn _localtime64_s(out: *mut Tm, t: *const i64) -> i32;
        }
        unsafe { _localtime64_s(&mut tm, &t) == 0 }
    };
    #[cfg(not(any(unix, windows)))]
    let ok = false;
    ok.then_some(tm.0)
}

/// The fill of every usage bar and ring: one colour however much is left, as on the PC. A fifth or less left
/// says "Low" in words (`value`), never by colour alone.
pub const FILL: eframe::egui::Color32 = OK;

/// At or under this share left, a window reads "Low".
pub const LOW: f32 = 20.0;

/// "64% left", or a quiet "—" when the window is unknown.
pub fn value(w: Option<&Window>) -> String {
    match w.and_then(|w| w.left) {
        Some(l) if l <= LOW => format!("{:.0}% left · Low", l.floor()),
        Some(l) => format!("{:.0}% left", l.floor()),
        None => "—".into(),
    }
}

/// The windows past the main two, on one line: "Opus weekly 70% left · resets Fri".
pub fn others(a: &Agent, now: f64) -> String {
    a.limits
        .iter()
        .filter(|w| !MAIN.iter().any(|(k, _)| *k == w.window))
        .map(|w| {
            let mut s = format!("{} {}", w.label, value(Some(w)));
            if let Some(r) = w.reset {
                s += &format!(", {}", resets(r, now));
            }
            s
        })
        .collect::<Vec<_>>()
        .join(" · ")
}

/// Height of [`windows`].
pub const HEIGHT: f32 = 48.0;

/// The 5-hour and weekly windows side by side: label and percent left, a thin bar, when it resets.
pub fn windows(ui: &mut Ui, a: &Agent, now: f64) {
    let w = ui.available_width();
    let (r, _) = ui.allocate_exact_size(vec2(w, HEIGHT), Sense::hover());
    let gap = 16.0;
    let col = ((w - gap) / 2.0).max(1.0);
    for (i, (kind, fallback)) in MAIN.iter().enumerate() {
        let x = r.left() + i as f32 * (col + gap);
        let cell = Rect::from_min_size(pos2(x, r.top()), vec2(col, HEIGHT));
        let win = a.window(kind);
        let label = win.map_or(*fallback, |w| w.label.as_str());
        let p = ui.painter();
        let v = elided(ui, &value(win), semibold(13.0), if win.and_then(|w| w.left).is_some() { TEXT } else { FAINT }, col * 0.6);
        let vw = v.size().x;
        p.galley(pos2(cell.right() - vw, cell.top()), v, TEXT);
        let l = elided(ui, label, caption(), MUTED, (col - vw - 6.0).max(1.0));
        p.galley(pos2(cell.left(), cell.top() + 1.0), l, MUTED);
        let left = win.and_then(|w| w.left);
        let frac = ui.ctx().animate_value_with_time(Id::unique(("window", &a.id, *kind)), left.unwrap_or(0.0) / 100.0, 0.7);
        let track = Rect::from_min_size(pos2(cell.left(), cell.top() + 21.0), vec2(col, crate::theme::PROGRESS_H));
        bar_in(p, track, if left.is_some() { frac } else { 0.0 }, left.map_or(FAINT, |_| FILL));
        if let Some(reset) = win.and_then(|w| w.reset) {
            let g = elided(ui, &resets(reset, now), caption(), FAINT, col);
            ui.painter().galley(pos2(cell.left(), cell.top() + 31.0), g, FAINT);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const M: f64 = 60_000.0;
    const H: f64 = 60.0 * M;

    #[test]
    fn reset_times_read_compactly_relative_to_now() {
        let now = 1_797_240_000_000.0;
        assert_eq!(resets(now - H, now), "resets now", "a window past its reset");
        assert_eq!(resets(now + 20_000.0, now), "resets now");
        assert_eq!(resets(now + 61_000.0, now), "resets in 2m", "rounded up, never 'in 0m'");
        assert_eq!(resets(now + 47.0 * M, now), "resets in 47m");
        assert_eq!(resets(now + 2.0 * H + 10.0 * M, now), "resets in 2h 10m");
        assert_eq!(resets(now + 3.0 * H, now), "resets in 3h");
        assert_eq!(resets(now + 23.0 * H + 59.0 * M, now), "resets in 23h 59m");
        let day = resets(now + 3.0 * 24.0 * H, now);
        assert_eq!(day, format!("resets {}", WEEKDAYS[weekday(now + 3.0 * 24.0 * H)]));
        assert_eq!(resets(now + 9.2 * 24.0 * H, now), "resets in 9d");
    }

    #[test]
    fn weekdays_follow_the_calendar() {
        // whatever the time zone, consecutive days are consecutive weekdays, and a week later it is the same day
        let t = 1_797_249_600_000.0; // noon UTC, far from midnight in most zones
        for k in 0..7 {
            let d = weekday(t + k as f64 * DAY);
            assert_eq!((d + 7 - weekday(t)) % 7, k);
            assert_eq!(weekday(t + (k + 7) as f64 * DAY), d);
        }
        // 1 January 2026, noon UTC, was a Thursday in every zone within twelve hours of UTC
        assert_eq!(weekday(1_767_268_800_000.0), 4);
    }

    #[test]
    fn values_and_extra_windows() {
        let w = |kind: &str, label: &str, left: Option<f32>, reset: Option<f64>| Window { window: kind.into(), label: label.into(), left, reset };
        assert_eq!(value(Some(&w("5h", "5-hour", Some(63.9), None))), "63% left");
        assert_eq!(value(Some(&w("5h", "5-hour", None, None))), "—");
        assert_eq!(value(None), "—");
        let a = Agent {
            limits: vec![
                w("5h", "5-hour", Some(10.0), None),
                w("week", "Weekly", Some(90.0), None),
                w("opus weekly", "Opus weekly", Some(70.0), Some(1000.0 + 47.0 * M)),
                w("credits", "Credits", None, None),
            ],
            ..Default::default()
        };
        assert_eq!(others(&a, 1000.0), "Opus weekly 70% left, resets in 47m · Credits —");
        let at = |left: f32| value(Some(&w("five_hour", "5-hour", Some(left), None)));
        assert_eq!((at(51.0), at(21.0), at(20.0), at(3.4)), ("51% left".into(), "21% left".into(), "20% left · Low".into(), "3% left · Low".into()));
    }
}
