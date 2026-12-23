//! Medusa's line icon set: drawn as vector paths on a 24 grid, 1.75 pt stroke at 24 pt, round caps and joins.
//! The tab icons have filled variants for the selected tab.
use crate::paint::{arc_points, round_line, rounded_outline};
use eframe::egui::{Color32, Painter, Pos2, Rect, Shape, Stroke, Vec2, vec2};
use std::f32::consts::{FRAC_PI_2, PI, TAU};

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Icon {
    Menu,
    Compose,
    Agents,
    Plus,
    Send,
    Gear,
    Runs,
    Activity,
    History,
    Info,
    Back,
    Chevron,
    Close,
    Check,
    Pause,
    Play,
    Merge,
    Branch,
    WifiOff,
    Link,
    Scan,
    Qr,
    Key,
    Sparkle,
    Clock,
    Refresh,
    Folder,
    Lock,
    Desktop,
    Bug,
    Doc,
    Flask,
    Alert,
    /// The Chat tab: a speech bubble.
    Chat,
    /// The Tasks tab: a checklist.
    Tasks,
    /// The Outputs tab: two pages, one over the other.
    Outputs,
    /// The Desktop tab: a laptop.
    Laptop,
    Search,
    Mic,
    Share,
    /// Set in stone: a boulder with its edges.
    Stone,
}

/// Draws `kind` centred on `c`, `size` points tall, as lines.
pub fn icon(p: &Painter, kind: Icon, c: Pos2, size: f32, color: Color32) {
    let k = size / 24.0;
    let s = Stroke::new(1.75 * k.max(0.75), color);
    let at = |x: f32, y: f32| c + vec2(x, y) * k;
    let line = |pts: &[(f32, f32)]| round_line(p, &pts.iter().map(|&(x, y)| at(x, y)).collect::<Vec<_>>(), s);
    // closed shapes are one closed path, so they have no ends to cap and no seam where they meet
    let closed = |pts: &[(f32, f32)]| {
        let pts: Vec<Pos2> = pts.iter().map(|&(x, y)| at(x, y)).collect();
        p.add(Shape::closed_line(crate::paint::round_corners(&pts, s.width * 0.8, true), s));
    };
    let ring = |x: f32, y: f32, r: f32| {
        let mut pts = arc_points(at(x, y), r * k, 0.0, TAU);
        pts.pop();
        p.add(Shape::closed_line(pts, s));
    };
    let dot = |x: f32, y: f32, r: f32| {
        p.circle_filled(at(x, y), r * k, color);
    };
    let rrect = |x0: f32, y0: f32, x1: f32, y1: f32, r: f32| {
        let rect = Rect::from_min_max(at(x0, y0), at(x1, y1));
        p.add(Shape::closed_line(rounded_outline(rect, [r * k; 4]), s));
    };
    let arc = |x: f32, y: f32, r: f32, from: f32, sweep: f32| {
        round_line(p, &arc_points(at(x, y), r * k, from, sweep), s);
    };
    match kind {
        Icon::Menu => {
            line(&[(-8.0, -3.5), (8.0, -3.5)]);
            line(&[(-8.0, 3.5), (2.5, 3.5)]);
        }
        Icon::Compose => {
            // the open square is one path, so its corners carry no caps
            let mut pts = vec![at(0.5, -7.5)];
            pts.extend(arc_points(at(-4.5, -4.5), 3.0 * k, -FRAC_PI_2, -FRAC_PI_2));
            pts.extend(arc_points(at(-4.5, 4.5), 3.0 * k, PI, -FRAC_PI_2));
            pts.extend(arc_points(at(4.5, 4.5), 3.0 * k, FRAC_PI_2, -FRAC_PI_2));
            pts.push(at(7.5, -0.5));
            round_line(p, &pts, s);
            closed(&[(-2.0, 2.0), (-1.4, -1.0), (6.2, -8.6), (8.6, -6.2), (1.0, 1.4)]);
        }
        Icon::Agents => {
            rrect(-8.5, -4.0, 8.5, 8.5, 4.0);
            dot(-3.5, 2.0, 1.6);
            dot(3.5, 2.0, 1.6);
            line(&[(0.0, -4.0), (0.0, -7.0)]);
            dot(0.0, -8.8, 1.7);
            line(&[(-11.0, 1.0), (-11.0, 3.5)]);
            line(&[(11.0, 1.0), (11.0, 3.5)]);
        }
        Icon::Plus => {
            line(&[(-7.0, 0.0), (7.0, 0.0)]);
            line(&[(0.0, -7.0), (0.0, 7.0)]);
        }
        Icon::Send => {
            line(&[(0.0, 7.5), (0.0, -7.0)]);
            line(&[(-6.0, -1.0), (0.0, -7.0), (6.0, -1.0)]);
        }
        Icon::Gear => {
            let mut pts = Vec::new();
            for i in 0..8 {
                let a = i as f32 * TAU / 8.0;
                for (da, r) in [(-0.26, 6.6), (-0.14, 9.2), (0.14, 9.2), (0.26, 6.6)] {
                    pts.push((Vec2::angled(a + da) * r).to_pos2());
                }
            }
            let v: Vec<(f32, f32)> = pts.iter().map(|q: &Pos2| (q.x, q.y)).collect();
            closed(&v);
            ring(0.0, 0.0, 3.0);
        }
        Icon::Runs => {
            for y in [-6.0, 0.0, 6.0] {
                dot(-8.0, y, 1.5);
                line(&[(-4.0, y), (8.0, y)]);
            }
        }
        Icon::Activity => line(&[(-10.0, 0.5), (-5.5, 0.5), (-2.5, -7.0), (2.0, 7.5), (5.0, 0.5), (10.0, 0.5)]),
        Icon::History => {
            arc(0.0, 0.0, 8.5, PI * 0.95, PI * 1.6);
            line(&[(-9.6, -5.6), (-8.2, -2.0), (-4.6, -3.4)]);
            line(&[(0.0, -4.5), (0.0, 0.5), (3.5, 2.5)]);
        }
        Icon::Info => {
            ring(0.0, 0.0, 9.0);
            line(&[(0.0, -0.5), (0.0, 5.0)]);
            dot(0.0, -4.2, 1.3);
        }
        Icon::Back => line(&[(4.0, -7.0), (-3.0, 0.0), (4.0, 7.0)]),
        Icon::Chevron => line(&[(-2.5, -6.0), (3.5, 0.0), (-2.5, 6.0)]),
        Icon::Close => {
            line(&[(-6.0, -6.0), (6.0, 6.0)]);
            line(&[(6.0, -6.0), (-6.0, 6.0)]);
        }
        Icon::Check => line(&[(-6.5, 0.5), (-2.0, 5.0), (7.0, -5.0)]),
        Icon::Pause => {
            line(&[(-3.5, -6.5), (-3.5, 6.5)]);
            line(&[(3.5, -6.5), (3.5, 6.5)]);
        }
        Icon::Play => closed(&[(-4.5, -7.0), (7.0, 0.0), (-4.5, 7.0)]),
        Icon::Merge => {
            ring(-5.5, -7.0, 2.3);
            ring(-5.5, 7.5, 2.3);
            ring(6.0, 1.5, 2.3);
            line(&[(-5.5, -4.7), (-5.5, 5.2)]);
            let pts = quad(at(-5.5, -4.5), at(-5.0, 1.5), at(3.7, 1.5));
            round_line(p, &pts, s);
        }
        Icon::Share => {
            // the PC's share icon (lucide share-2): one point out to two
            ring(6.0, -7.0, 3.0);
            ring(-6.0, 0.0, 3.0);
            ring(6.0, 7.0, 3.0);
            line(&[(-3.4, 1.5), (3.4, 5.5)]);
            line(&[(3.4, -5.5), (-3.4, -1.5)]);
        }
        Icon::Stone => {
            // the PC's stone icon (lucide stone)
            closed(&[(-0.7, -9.8), (-3.5, -9.6), (-5.6, -7.8), (-9.6, 0.2), (-9.9, 3.1), (-8.2, 5.3), (-2.2, 9.3), (0.0, 9.9), (2.2, 9.3), (8.2, 5.3), (9.7, 3.2), (9.8, 0.7), (7.8, -5.3), (6.9, -6.9), (5.3, -7.8)]);
            line(&[(0.0, 9.9), (2.0, 0.0), (9.8, 3.2)]);
            line(&[(2.0, 0.0), (-3.5, -9.6)]);
        }
        Icon::Branch => {
            ring(-5.0, 7.0, 2.3);
            ring(-5.0, -7.0, 2.3);
            ring(5.5, -4.0, 2.3);
            line(&[(-5.0, -4.7), (-5.0, 4.7)]);
            let pts = quad(at(5.5, -1.7), at(5.5, 3.0), at(-4.5, 4.4));
            round_line(p, &pts, s);
        }
        Icon::WifiOff => {
            arc(0.0, 6.0, 15.0, -PI * 0.78, PI * 0.56);
            arc(0.0, 6.0, 9.5, -PI * 0.76, PI * 0.52);
            dot(0.0, 6.0, 1.7);
            line(&[(-9.0, -9.0), (9.0, 9.0)]);
        }
        Icon::Link => {
            rrect_rot(p, at(-3.2, 3.2), 13.0 * k, 7.0 * k, s);
            rrect_rot(p, at(3.2, -3.2), 13.0 * k, 7.0 * k, s);
        }
        Icon::Scan => {
            for (sx, sy) in [(-1.0, -1.0), (1.0, -1.0), (1.0, 1.0), (-1.0, 1.0)] {
                line(&[(8.5 * sx, 3.5 * sy), (8.5 * sx, 8.5 * sy), (3.5 * sx, 8.5 * sy)]);
            }
            line(&[(-5.0, 0.0), (5.0, 0.0)]);
        }
        Icon::Qr => {
            // three finder squares with their centre modules, and a scatter of modules in the fourth corner
            for (x, y) in [(-6.0, -6.0), (6.0, -6.0), (-6.0, 6.0)] {
                rrect(x - 3.2, y - 3.2, x + 3.2, y + 3.2, 1.6);
                dot(x, y, 1.15);
            }
            for (x, y) in [(3.4, 3.4), (8.6, 3.4), (6.0, 6.0), (3.4, 8.6), (8.6, 8.6)] {
                dot(x, y, 1.15);
            }
        }
        Icon::Key => {
            ring(-4.5, 0.0, 4.5);
            line(&[(0.0, 0.0), (9.0, 0.0), (9.0, 3.5)]);
            line(&[(5.5, 0.0), (5.5, 2.5)]);
        }
        Icon::Sparkle => {
            sparkle(p, at(-1.5, 1.5), 8.5 * k, s);
            sparkle(p, at(7.0, -6.5), 3.6 * k, s);
        }
        Icon::Clock => {
            ring(0.0, 0.0, 9.0);
            line(&[(0.0, -5.0), (0.0, 0.0), (3.5, 2.0)]);
        }
        Icon::Refresh => refresh(p, c, size, color, 0.0),
        Icon::Folder => closed(&[(-9.0, -6.5), (-3.5, -6.5), (-1.5, -4.0), (9.0, -4.0), (9.0, 7.0), (-9.0, 7.0)]),
        Icon::Lock => {
            rrect(-7.0, -1.5, 7.0, 8.5, 2.5);
            arc(0.0, -3.5, 4.5, PI, PI);
            line(&[(-4.5, -3.5), (-4.5, -1.5)]);
            line(&[(4.5, -3.5), (4.5, -1.5)]);
        }
        Icon::Desktop => {
            rrect(-9.5, -7.5, 9.5, 4.5, 2.5);
            line(&[(-3.5, 8.5), (3.5, 8.5)]);
            line(&[(0.0, 4.5), (0.0, 8.5)]);
        }
        Icon::Bug => {
            rrect(-5.0, -4.0, 5.0, 8.5, 5.0);
            line(&[(0.0, -1.0), (0.0, 8.0)]);
            arc(0.0, -4.0, 3.2, PI, PI);
            for y in [-1.0, 3.0, 7.0] {
                line(&[(-5.0, y), (-8.5, y - 1.5)]);
                line(&[(5.0, y), (8.5, y - 1.5)]);
            }
        }
        Icon::Doc => {
            closed(&[(-6.5, -9.0), (2.0, -9.0), (7.0, -4.0), (7.0, 9.0), (-6.5, 9.0)]);
            line(&[(2.0, -9.0), (2.0, -4.0), (7.0, -4.0)]);
            line(&[(-3.0, 1.0), (3.5, 1.0)]);
            line(&[(-3.0, 4.8), (3.5, 4.8)]);
        }
        Icon::Flask => {
            closed(&[(-3.0, -9.0), (3.0, -9.0), (3.0, -2.5), (8.5, 7.0), (7.0, 9.0), (-7.0, 9.0), (-8.5, 7.0), (-3.0, -2.5)]);
            line(&[(-5.5, 3.5), (5.5, 3.5)]);
        }
        Icon::Alert => {
            closed(&[(0.0, -9.0), (9.5, 8.0), (-9.5, 8.0)]);
            line(&[(0.0, -2.5), (0.0, 2.5)]);
            dot(0.0, 5.3, 1.2);
        }
        Icon::Chat => {
            // a round bubble, its tail at the lower left
            arc(0.5, -0.5, 8.5, 2.6, TAU - 0.6);
            line(&[(-3.04, 7.23), (-8.8, 8.8), (-6.78, 3.88)]);
        }
        Icon::Tasks => {
            line(&[(-9.0, -5.5), (-7.0, -3.5), (-3.5, -7.5)]);
            line(&[(1.0, -5.5), (9.0, -5.5)]);
            ring(-6.2, 5.0, 2.8);
            line(&[(1.0, 5.0), (9.0, 5.0)]);
        }
        Icon::Outputs => {
            rrect(-8.5, -3.5, 3.5, 8.5, 2.5);
            outputs_back(p, &at, s);
        }
        Icon::Laptop => {
            rrect(-7.5, -7.5, 7.5, 3.5, 2.0);
            line(&[(-7.5, 3.5), (-10.0, 7.5), (10.0, 7.5), (7.5, 3.5)]);
        }
        Icon::Search => {
            ring(-1.5, -1.5, 6.5);
            line(&[(3.3, 3.3), (8.5, 8.5)]);
        }
        Icon::Mic => {
            rrect(-3.5, -9.0, 3.5, 3.0, 3.5);
            arc(0.0, -1.0, 6.5, 0.0, PI);
            line(&[(0.0, 5.5), (0.0, 9.0)]);
            line(&[(-3.5, 9.0), (3.5, 9.0)]);
        }
    }
}

/// The back page of the Outputs icon: only its top and right edges show past the front page.
fn outputs_back(p: &Painter, at: &dyn Fn(f32, f32) -> Pos2, s: Stroke) {
    let k = (at(1.0, 0.0) - at(0.0, 0.0)).x;
    let mut pts = vec![at(-3.5, -3.5)];
    pts.extend(arc_points(at(-1.0, -6.0), 2.5 * k, PI, FRAC_PI_2));
    pts.extend(arc_points(at(6.0, -6.0), 2.5 * k, -FRAC_PI_2, FRAC_PI_2));
    pts.extend(arc_points(at(6.0, 1.0), 2.5 * k, 0.0, FRAC_PI_2));
    pts.push(at(3.5, 3.5));
    round_line(p, &pts, s);
}

/// The filled variant for the selected tab. `cut` is the colour behind the icon, used for details cut out of it.
pub fn icon_filled(p: &Painter, kind: Icon, c: Pos2, size: f32, color: Color32, cut: Color32) {
    let k = size / 24.0;
    let at = |x: f32, y: f32| c + vec2(x, y) * k;
    match kind {
        Icon::Agents => {
            p.rect_filled(Rect::from_min_max(at(-9.4, -4.9), at(9.4, 9.4)), 5.0 * k, color);
            p.circle_filled(at(-3.5, 2.2), 1.9 * k, cut);
            p.circle_filled(at(3.5, 2.2), 1.9 * k, cut);
            round_line(p, &[at(0.0, -4.0), at(0.0, -7.0)], Stroke::new(1.75 * k, color));
            p.circle_filled(at(0.0, -8.8), 2.1 * k, color);
            round_line(p, &[at(-11.6, 1.0), at(-11.6, 3.5)], Stroke::new(1.75 * k, color));
            round_line(p, &[at(11.6, 1.0), at(11.6, 3.5)], Stroke::new(1.75 * k, color));
        }
        Icon::Chat => {
            p.circle_filled(at(0.5, -0.5), 9.4 * k, color);
            p.add(Shape::convex_polygon(vec![at(-3.3, 7.6), at(-9.2, 9.2), at(-7.2, 3.5)], color, Stroke::new(1.0 * k, color)));
        }
        Icon::Tasks => {
            let s = Stroke::new(2.4 * k, color);
            round_line(p, &[at(-9.0, -5.5), at(-7.0, -3.5), at(-3.5, -7.5)], s);
            round_line(p, &[at(1.0, -5.5), at(9.0, -5.5)], s);
            p.circle_filled(at(-6.2, 5.0), 3.7 * k, color);
            round_line(p, &[at(1.0, 5.0), at(9.0, 5.0)], s);
        }
        Icon::Outputs => {
            p.rect_filled(Rect::from_min_max(at(-9.4, -4.4), at(4.4, 9.4)), 3.2 * k, color);
            outputs_back(p, &at, Stroke::new(1.75 * k, color));
        }
        Icon::Laptop => {
            p.rect_filled(Rect::from_min_max(at(-8.4, -8.4), at(8.4, 4.4)), 2.6 * k, color);
            round_line(p, &[at(-7.5, 3.5), at(-10.0, 7.5), at(10.0, 7.5), at(7.5, 3.5)], Stroke::new(1.75 * k, color));
        }
        _ => icon(p, kind, c, size, color),
    }
}

/// Circular arrow; `rot` (radians) spins it while something refreshes.
pub fn refresh(p: &Painter, c: Pos2, size: f32, color: Color32, rot: f32) {
    let k = size / 24.0;
    let s = Stroke::new(1.75 * k.max(0.75), color);
    let r = 7.5 * k;
    let (a0, sweep) = (rot - 1.0, 5.0);
    let pts = arc_points(c, r, a0, sweep);
    let end = *pts.last().unwrap_or(&c);
    round_line(p, &pts, s);
    let t = Vec2::angled(a0 + sweep + FRAC_PI_2); // direction of travel at the end
    let n = vec2(-t.y, t.x);
    round_line(p, &[end - t * 3.6 * k + n * 3.0 * k, end, end - t * 3.6 * k - n * 3.0 * k], s);
}

fn quad(a: Pos2, b: Pos2, e: Pos2) -> Vec<Pos2> {
    (0..=10)
        .map(|i| {
            let t = i as f32 / 10.0;
            let u = 1.0 - t;
            (a.to_vec2() * u * u + b.to_vec2() * 2.0 * u * t + e.to_vec2() * t * t).to_pos2()
        })
        .collect()
}

/// A four-pointed star with curved sides.
fn sparkle(p: &Painter, c: Pos2, r: f32, s: Stroke) {
    let tips = [c + vec2(0.0, -r), c + vec2(r, 0.0), c + vec2(0.0, r), c + vec2(-r, 0.0)];
    let mut pts = Vec::new();
    for i in 0..4 {
        let (a, b) = (tips[i], tips[(i + 1) % 4]);
        pts.extend(quad(a, c + ((a - c) + (b - c)) * 0.12, b).into_iter().skip(if i == 0 { 0 } else { 1 }));
    }
    pts.push(pts[1]);
    round_line(p, &pts, s);
}

/// A link half: a rounded capsule tilted 45 degrees.
fn rrect_rot(p: &Painter, c: Pos2, len: f32, w: f32, s: Stroke) {
    let rect = Rect::from_center_size(Pos2::ZERO, vec2(len, w));
    let rot = Vec2::angled(-PI / 4.0);
    let mut pts: Vec<Pos2> = rounded_outline(rect, [w / 2.0; 4])
        .into_iter()
        .map(|q| c + vec2(q.x * rot.x - q.y * rot.y, q.x * rot.y + q.y * rot.x))
        .collect();
    pts.push(pts[0]);
    p.line(pts, s);
}

/// Every icon, for the icon test.
#[cfg(test)]
const ALL: [Icon; 41] = [
    Icon::Menu,
    Icon::Compose,
    Icon::Agents,
    Icon::Plus,
    Icon::Send,
    Icon::Gear,
    Icon::Runs,
    Icon::Activity,
    Icon::History,
    Icon::Info,
    Icon::Back,
    Icon::Chevron,
    Icon::Close,
    Icon::Check,
    Icon::Pause,
    Icon::Play,
    Icon::Merge,
    Icon::Branch,
    Icon::WifiOff,
    Icon::Link,
    Icon::Scan,
    Icon::Qr,
    Icon::Key,
    Icon::Sparkle,
    Icon::Clock,
    Icon::Refresh,
    Icon::Folder,
    Icon::Lock,
    Icon::Desktop,
    Icon::Bug,
    Icon::Doc,
    Icon::Flask,
    Icon::Alert,
    Icon::Chat,
    Icon::Tasks,
    Icon::Outputs,
    Icon::Laptop,
    Icon::Search,
    Icon::Mic,
    Icon::Share,
    Icon::Stone,
];

#[cfg(test)]
mod tests {
    use super::*;
    use eframe::egui::{Context, LayerId, pos2};

    #[test]
    fn every_icon_draws_inside_its_box() {
        let ctx = Context::default();
        let mut out = ctx.run_ui(Default::default(), |ui| {
            let c = pos2(100.0, 100.0);
            for kind in ALL {
                let p = Painter::new(ui.ctx().clone(), LayerId::background(), Rect::EVERYTHING);
                let before = ctx.graphics(|g| g.get(LayerId::background()).map_or(0, |l| l.next_idx().0));
                icon(&p, kind, c, 24.0, Color32::WHITE);
                icon_filled(&p, kind, c, 24.0, Color32::WHITE, Color32::BLACK);
                let shapes: Vec<_> = ctx.graphics(|g| g.get(LayerId::background()).map(|l| l.all_entries().skip(before).map(|s| s.shape.visual_bounding_rect()).collect()).unwrap_or_default());
                assert!(!shapes.is_empty(), "{kind:?} draws something");
                for r in shapes {
                    assert!(Rect::from_center_size(c, Vec2::splat(26.0)).contains_rect(r), "{kind:?} stays in its 24 pt box (+1 pt stroke): {r:?}");
                }
            }
        });
        out.textures_delta.clear();
    }
}
