//! Small motion kit: easing, time-based tweens and stagger, a damped spring, and the ambient art
//! (soft orbs, thin arcs, the Medusa mark drawn in). Everything reads egui's clock, so it runs at any frame rate.
use eframe::egui::{Color32, Context, Id, Mesh, Painter, Pos2, Rect, Shape, Stroke, Vec2, pos2};
use std::cell::Cell;
use std::f32::consts::TAU;
use std::sync::OnceLock;
use std::sync::atomic::{AtomicBool, Ordering};

/// Android's "remove animations" switch (set from MedusaActivity.java): snap to final states, no ambient motion.
pub static REDUCED: AtomicBool = AtomicBool::new(false);

pub fn reduced() -> bool {
    REDUCED.load(Ordering::Relaxed) || REDUCED_HERE.get()
}

thread_local! {
    static BUSY: Cell<bool> = const { Cell::new(false) };
    /// Reduced motion for this thread only: tests run in parallel, so one test's switch must not reach another.
    static REDUCED_HERE: Cell<bool> = const { Cell::new(false) };
}

/// Tests: act as if "remove animations" were on, on this thread only.
#[cfg(test)]
pub fn reduce_here(on: bool) {
    REDUCED_HERE.set(on);
}

/// Something is mid-animation this frame, so the app keeps repainting.
pub fn busy() {
    BUSY.set(true);
}

/// Whether anything animated since the last call.
pub fn take_busy() -> bool {
    BUSY.replace(false)
}

/// Strong ease-out (quart): fast start, soft landing. For things entering or responding.
pub fn ease_out(t: f32) -> f32 {
    1.0 - (1.0 - t.clamp(0.0, 1.0)).powi(4)
}

/// Ease-in-out (cubic): for things moving or morphing on screen.
pub fn ease_in_out(t: f32) -> f32 {
    let t = t.clamp(0.0, 1.0);
    if t < 0.5 { 4.0 * t * t * t } else { 1.0 - (-2.0 * t + 2.0).powi(3) / 2.0 }
}

/// Raw 0..1 progress of an animation that started at `start` and lasts `dur` seconds. 1 when motion is reduced.
pub fn linear(now: f64, start: f64, dur: f32) -> f32 {
    if reduced() {
        return 1.0;
    }
    let t = ((now - start) as f32 / dur).clamp(0.0, 1.0);
    if t < 1.0 {
        busy();
    }
    t
}

/// Eased-out progress of a one-shot animation.
pub fn tween(now: f64, start: f64, dur: f32) -> f32 {
    ease_out(linear(now, start, dur))
}

/// Item `i` of a list entering together: same tween, 35 ms later per item, capped at 8 items.
pub fn stagger(now: f64, start: f64, i: usize, dur: f32) -> f32 {
    tween(now, start + i.min(8) as f64 * 0.035, dur)
}

/// Damped spring kept in egui memory under `id`, following `target`. Slight overshoot (damping ratio ~0.75),
/// interruptible: a new target keeps the current velocity.
pub fn spring(ctx: &Context, id: Id, target: f32, now: f64) -> f32 {
    let (mut x, mut v, last) = ctx.data(|d| d.get_temp::<(f32, f32, f64)>(id)).unwrap_or((target, 0.0, now));
    if reduced() {
        (x, v) = (target, 0.0);
    }
    // clamp the step so a resume after minutes in the background does not explode the integration
    let mut dt = ((now - last) as f32).clamp(0.0, 1.0 / 30.0);
    while dt > 0.0 {
        let h = dt.min(1.0 / 240.0);
        v += (300.0 * (target - x) - 26.0 * v) * h;
        x += v * h;
        dt -= h;
    }
    if (target - x).abs() < 0.001 && v.abs() < 0.01 {
        (x, v) = (target, 0.0);
    } else {
        busy();
    }
    ctx.data_mut(|d| d.insert_temp(id, (x, v, now)));
    x
}

/// A transition's progress, 0 (from) to 1 (to), pulled toward its target by a critically damped spring: it eases
/// in and out on its own, never overshoots from rest, and a new target mid-way turns it around from where it is,
/// with the speed it has, instead of jumping. Every screen change, the scanner morph and the sheets run on one.
/// Under reduced motion it snaps to the target and asks for no frames.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Drive {
    x: f32,
    v: f32,
    target: f32,
    /// Angular frequency (1/s): about 5 / `omega` seconds to settle.
    omega: f32,
    /// Damping ratio: 1 is critically damped (never passes the target); a little under 1 arrives sooner and
    /// passes it by a hair, which the clamped value hides, instead of creeping the last few points.
    zeta: f32,
    /// A glide instead of a spring: seconds to cross 0..1 at an even pace (0 = spring). The caller eases it,
    /// so a turn-around mid-way retraces the same curve back from wherever it is.
    secs: f32,
    last: Option<f64>,
}

impl Drive {
    /// Resting at `x`, settling in about 0.45 s once moved.
    pub const fn at(x: f32) -> Self {
        Drive { x, v: 0.0, target: x, omega: 12.0, zeta: 1.0, secs: 0.0, last: None }
    }

    /// Resting at `x`, gliding at an even pace that crosses 0..1 in `secs` once moved (the caller eases it).
    pub const fn glide(x: f32, secs: f32) -> Self {
        Drive { x, v: 0.0, target: x, omega: 12.0, zeta: 1.0, secs, last: None }
    }


    /// A brisk one for screen changes: 98 % of the way in about 0.27 s and there at 0.33 s, with no long tail
    /// (a critically damped spring creeps over its last few points for a quarter of a second, which reads as the
    /// old screen lingering). It passes the target by under half a percent, which the clamped value never shows.
    pub const fn brisk(x: f32) -> Self {
        Drive { x, v: 0.0, target: x, omega: 16.0, zeta: 0.85, secs: 0.0, last: None }
    }

    /// Heads for `target`, from wherever it is now.
    pub fn set(&mut self, target: f32) {
        self.target = target;
    }

    /// Advances to `now` and returns the value, clamped to 0..1. Marks the frame busy while it moves.
    pub fn step(&mut self, now: f64) -> f32 {
        if reduced() {
            (self.x, self.v, self.last) = (self.target, 0.0, Some(now));
            return self.value();
        }
        let last = self.last.replace(now).unwrap_or(now);
        // a slow phone still lands on time: frames up to 10 fps count in full (the small steps keep the
        // spring stable), only a longer stall is cut short
        let mut dt = ((now - last) as f32).clamp(0.0, 0.1);
        if self.secs > 0.0 {
            let step = dt / self.secs;
            self.x = if self.target > self.x { (self.x + step).min(self.target) } else { (self.x - step).max(self.target) };
            if self.x != self.target {
                busy();
            }
            return self.value();
        }
        while dt > 0.0 {
            let h = dt.min(1.0 / 240.0);
            let w = self.omega;
            self.v += (w * w * (self.target - self.x) - 2.0 * self.zeta * w * self.v) * h;
            self.x += self.v * h;
            dt -= h;
        }
        if (self.target - self.x).abs() < 0.002 && self.v.abs() < 0.02 {
            (self.x, self.v) = (self.target, 0.0);
        } else {
            busy();
        }
        self.value()
    }

    /// The value at the last step, 0..1.
    pub fn value(&self) -> f32 {
        self.x.clamp(0.0, 1.0)
    }

    pub fn target(&self) -> f32 {
        self.target
    }

    /// Still on its way to the target.
    pub fn moving(&self) -> bool {
        self.x != self.target || self.v != 0.0
    }

    /// Resting at the target (and nowhere else).
    pub fn settled_at(&self, x: f32) -> bool {
        !self.moving() && self.target == x
    }
}

/// Gentle horizontal shake after an error: a damped sine over 0.45 s, in points.
pub fn shake(now: f64, at: f64) -> f32 {
    let t = linear(now, at, 0.45);
    (t * 26.0).sin() * 7.0 * (1.0 - t)
}

/// Soft radial glow: a triangle fan, `color` at the centre fading to transparent at radius `r`.
pub fn orb(p: &Painter, c: Pos2, r: f32, color: Color32) {
    let mut m = Mesh::default();
    m.colored_vertex(c, color);
    const N: u32 = 40;
    for i in 0..N {
        let d = Vec2::angled(i as f32 / N as f32 * TAU);
        m.colored_vertex(c + d * r * 0.45, color.gamma_multiply(0.55));
        m.colored_vertex(c + d * r, Color32::TRANSPARENT);
    }
    for i in 0..N {
        let (a, b) = (1 + 2 * i, 1 + 2 * ((i + 1) % N));
        m.add_triangle(0, a, b);
        m.add_triangle(a, b, a + 1);
        m.add_triangle(b, a + 1, b + 1);
    }
    p.add(Shape::mesh(m));
}

/// Thin glowing arc: a wide faint stroke under a fine bright one.
pub fn arc(p: &Painter, c: Pos2, r: f32, from: f32, sweep: f32, color: Color32) {
    let pts: Vec<Pos2> = (0..=48).map(|i| c + Vec2::angled(from + sweep * i as f32 / 48.0) * r).collect();
    p.line(pts.clone(), Stroke::new(5.0, color.gamma_multiply(0.12)));
    p.line(pts, Stroke::new(1.2, color));
}

// The Medusa mark from src/medusa.svg (desktop app icon), snakes only, as outlines.
const MARK: [&str; 4] = [
    "M1034 804C1041 745 1050 674 1074 624C1122 515 1218 450 1332 450C1518 450 1631 597 1631 806C1631 1020 1484 1203 1484 1390C1484 1484 1529 1546 1592 1546C1642 1546 1683 1508 1683 1450C1683 1411 1668 1387 1656 1365C1645 1345 1665 1332 1685 1352C1719 1385 1736 1427 1736 1474C1736 1565 1665 1630 1576 1630C1450 1630 1370 1518 1370 1355C1370 1164 1471 1008 1471 830C1471 690 1415 618 1330 618C1243 618 1204 689 1183 797C1167 881 1154 938 1112 1018L1095 991C1128 928 1140 868 1155 792C1178 666 1233 590 1330 590C1434 590 1499 679 1499 830C1499 1017 1398 1173 1398 1355C1398 1504 1468 1602 1576 1602C1650 1602 1705 1551 1708 1475C1695 1534 1649 1574 1592 1574C1506 1574 1456 1497 1456 1390C1456 1192 1603 1013 1603 806C1603 614 1501 478 1332 478C1201 478 1096 576 1072 727C1063 781 1058 836 1047 875Q1038 840 1034 804Z",
    "M931 1055L947 1079C909 1128 892 1166 870 1218C847 1274 796 1252 796 1357Q777 1376 795 1400C800 1434 779 1479 810 1482C826 1484 832 1496 851 1484C871 1471 874 1444 899 1419C960 1357 948 1323 940 1286C932 1246 962 1189 997 1144L1014 1167C982 1212 961 1252 967 1281C982 1344 980 1373 919 1439C895 1462 892 1491 866 1507Q839 1524 810 1511C742 1500 776 1432 768 1405Q757 1379 769 1353C769 1234 818 1258 844 1206C869 1146 889 1110 931 1055Z",
    "M875 1419C871 1403 885 1380 897 1379C910 1390 905 1423 875 1419Z",
    "M387 1354C391 1366 359 1399 359 1450C359 1510 400 1552 456 1552C528 1552 569 1480 569 1390C569 1216 421 1029 421 806C421 594 541 455 714 455C879 455 978 573 1003 762C1016 865 1025 928 1078 1011C1121 1079 1155 1113 1193 1198C1218 1259 1271 1236 1271 1367Q1268 1362 1263 1359L1263 1401Q1268 1399 1272 1392C1264 1444 1295 1488 1237 1505C1208 1513 1182 1501 1166 1475Q1147 1443 1121 1415C1085 1373 1074 1333 1086 1290C1101 1235 1054 1174 1004 1110C926 1010 900 941 876 810C856 687 807 615 717 615C627 615 572 697 572 830C572 1017 672 1161 672 1355C672 1520 591 1625 471 1625C384 1625 318 1556 318 1474C318 1425 344 1376 369 1356Q383 1345 387 1354ZM1146 1386C1135 1393 1137 1427 1168 1425C1171 1409 1156 1386 1146 1386Z",
];

/// The mark's outlines as polylines in a unit square (absolute M/L/C/Q/Z only, which is all MARK uses).
pub fn mark() -> &'static Vec<Vec<Pos2>> {
    static PATHS: OnceLock<Vec<Vec<Pos2>>> = OnceLock::new();
    PATHS.get_or_init(|| {
        let unit = |x: f32, y: f32| pos2((x - 136.0) / 1776.0, (y - 136.0) / 1776.0);
        let mut out = Vec::new();
        for d in MARK {
            let mut cur: Vec<Pos2> = Vec::new();
            let mut nums: Vec<f32> = Vec::new();
            let mut cmd = ' ';
            let mut num = String::new();
            for ch in d.chars().chain(std::iter::once('E')) {
                if ch.is_ascii_digit() || ch == '.' {
                    num.push(ch);
                    continue;
                }
                if !num.is_empty() {
                    nums.push(num.parse().unwrap_or(0.0));
                    num.clear();
                }
                if !ch.is_ascii_alphabetic() {
                    continue;
                }
                let last = cur.last().copied().unwrap_or(Pos2::ZERO);
                match cmd {
                    'M' => {
                        if cur.len() > 1 {
                            out.push(std::mem::take(&mut cur));
                        }
                        cur = vec![unit(nums[0], nums[1])];
                    }
                    'L' => cur.push(unit(nums[0], nums[1])),
                    'C' => {
                        let (b, c, e) = (unit(nums[0], nums[1]), unit(nums[2], nums[3]), unit(nums[4], nums[5]));
                        for i in 1..=10 {
                            let t = i as f32 / 10.0;
                            let u = 1.0 - t;
                            cur.push((last.to_vec2() * u * u * u + b.to_vec2() * 3.0 * u * u * t + c.to_vec2() * 3.0 * u * t * t + e.to_vec2() * t * t * t).to_pos2());
                        }
                    }
                    'Q' => {
                        let (b, e) = (unit(nums[0], nums[1]), unit(nums[2], nums[3]));
                        for i in 1..=6 {
                            let t = i as f32 / 6.0;
                            let u = 1.0 - t;
                            cur.push((last.to_vec2() * u * u + b.to_vec2() * 2.0 * u * t + e.to_vec2() * t * t).to_pos2());
                        }
                    }
                    'Z' => {
                        if let Some(&first) = cur.first() {
                            cur.push(first);
                        }
                        out.push(std::mem::take(&mut cur));
                    }
                    _ => {}
                }
                (cmd, nums) = (ch, Vec::new());
            }
        }
        out
    })
}

/// The mark's outlines placed in the square `rect`, each traced up to fraction `t` (0..1).
pub fn mark_paths(rect: Rect, t: f32) -> Vec<Vec<Pos2>> {
    let s = rect.width();
    let mut out = Vec::new();
    for path in mark() {
        let pts: Vec<Pos2> = path.iter().map(|q| rect.min + q.to_vec2() * s).collect();
        let total: f32 = pts.windows(2).map(|w| w[0].distance(w[1])).sum();
        let mut left = total * t.clamp(0.0, 1.0);
        let mut drawn = vec![pts[0]];
        for w in pts.windows(2) {
            let d = w[0].distance(w[1]);
            if d >= left {
                drawn.push(w[0] + (w[1] - w[0]) * (left / d.max(1e-6)));
                break;
            }
            drawn.push(w[1]);
            left -= d;
        }
        // drop zero-length steps so stroke normals stay defined
        drawn.dedup_by(|a, b| a.distance(*b) < 0.05);
        if drawn.len() > 1 {
            out.push(drawn);
        }
    }
    out
}

/// Ease-out progress (0..1) of a press: things pressed ease down to 97 % and spring back on release.
pub fn press_scale(k: f32) -> f32 {
    1.0 - 0.03 * k.clamp(0.0, 1.0)
}

/// Puts a spring at `x` with no velocity, for gestures that drag the value by hand.
pub fn spring_set(ctx: &Context, id: Id, x: f32, now: f64) {
    ctx.data_mut(|d| d.insert_temp(id, (x, 0.0f32, now)));
}

/// Hands a dragged spring back with the finger's velocity, so the release carries on smoothly.
pub fn spring_fling(ctx: &Context, id: Id, x: f32, v: f32, now: f64) {
    ctx.data_mut(|d| d.insert_temp(id, (x, v, now)));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn easing_endpoints() {
        for f in [ease_out, ease_in_out] {
            assert_eq!(f(0.0), 0.0);
            assert_eq!(f(1.0), 1.0);
            assert_eq!(f(-1.0), 0.0);
            assert_eq!(f(2.0), 1.0);
        }
        assert!(ease_out(0.5) > 0.5, "ease-out runs ahead early");
        assert_eq!(linear(10.0, 9.0, 0.5), 1.0);
        assert_eq!(linear(9.0, 9.0, 0.5), 0.0);
        assert!(stagger(1.0, 1.0, 20, 0.3) == stagger(1.0, 1.0, 8, 0.3), "stagger caps at 8 items");
    }

    #[test]
    fn spring_settles_with_small_overshoot() {
        let ctx = Context::default();
        let id = Id::unique("s");
        spring(&ctx, id, 0.0, 0.0);
        let (mut x, mut peak) = (0.0, 0.0f32);
        for i in 1..=120 {
            x = spring(&ctx, id, 1.0, i as f64 / 60.0);
            peak = peak.max(x);
        }
        assert_eq!(x, 1.0, "settled within 2 s");
        assert!(peak > 1.0 && peak < 1.08, "small overshoot, got {peak}");
        // a resume after a long pause takes one clamped step, not a jump
        let y = spring(&ctx, id, 0.0, 600.0);
        assert!(y > 0.5 && y <= 1.0);
    }

    #[test]
    fn a_drive_eases_to_its_target_and_turns_around_mid_way() {
        let mut d = Drive::at(0.0);
        d.step(0.0);
        d.set(1.0);
        let mut prev = 0.0;
        let mut t = 0.0;
        while t < 0.15 {
            t += 1.0 / 60.0;
            let x = d.step(t);
            assert!(x >= prev, "rises monotonically from rest");
            prev = x;
        }
        assert!(prev > 0.1 && prev < 0.8, "mid-way after 0.15 s: {prev}");
        // turned around: it carries on a moment, then heads back, with no jump
        d.set(0.0);
        let mut last = prev;
        for i in 1..=90 {
            let x = d.step(t + i as f64 / 60.0);
            assert!((x - last).abs() < 0.12, "no jump: {last} -> {x}");
            last = x;
        }
        assert!(d.settled_at(0.0), "back at rest within 1.5 s");
        reduce_here(true);
        d.set(1.0);
        assert_eq!(d.step(9.0), 1.0, "reduced motion snaps");
        assert!(!d.moving());
        reduce_here(false);
    }

    #[test]
    fn a_brisk_drive_lands_without_a_long_tail_and_never_shows_its_overshoot() {
        let mut d = Drive::brisk(0.0);
        d.step(0.0);
        d.set(1.0);
        let (mut t, mut landed, mut prev) = (0.0, None, 0.0);
        while t < 1.0 {
            t += 1.0 / 60.0;
            let x = d.step(t);
            assert!((0.0..=1.0).contains(&x) && x >= prev, "rises, clamped: {prev} -> {x}");
            prev = x;
            if landed.is_none() && x >= 0.998 {
                landed = Some(t);
            }
        }
        let landed = landed.expect("lands");
        assert!(landed < 0.36, "there in about a third of a second, not {landed}");
        assert!(d.settled_at(1.0));
    }

    #[test]
    fn mark_parses() {
        let m = mark();
        assert_eq!(m.len(), 5, "four paths, the last with two outlines");
        assert!(m.iter().flatten().all(|p| (0.0..=1.0).contains(&p.x) && (0.0..=1.0).contains(&p.y)));
    }
}
