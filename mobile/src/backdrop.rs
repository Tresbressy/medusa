//! The one background layer under every screen: the Grove background with two soft light pools in the signature
//! colours. Each screen has its own target (where the pools sit, how big, which colour, how bright); during a
//! transition the shown backdrop is the blend of the two screens' targets at the transition's progress, so the
//! light flows across the screen with the change instead of cutting. It is always opaque: nothing fades.
use crate::theme::{BG, JADE, LIME, OK, SKY, TEAL};
use eframe::egui::{Color32, Mesh, Painter, Pos2, Rect, Shape, Vec2, pos2, vec2};

/// A light pool: centre in screen fractions (0..1 each way, may sit off screen), radius in screen widths,
/// colour and strength (how far the background leans toward the colour at the centre).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Pool {
    pub at: Vec2,
    pub r: f32,
    pub color: Color32,
    pub k: f32,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Backdrop {
    /// The base colour at the top and at the bottom of the screen.
    pub top: Color32,
    pub bottom: Color32,
    pub pools: [Pool; 2],
}

const fn pool(x: f32, y: f32, r: f32, color: Color32, k: f32) -> Pool {
    Pool { at: Vec2 { x, y }, r, color, k }
}

/// The darker ground under the scanner's camera (the camera covers it once frames arrive).
const DEEP: Color32 = Color32::from_rgb(0x0b, 0x10, 0x0d);

impl Backdrop {
    pub const PAIR: Backdrop = Backdrop { top: BG, bottom: BG, pools: [pool(0.5, 0.2, 1.0, JADE, 0.13), pool(0.95, 0.9, 0.8, TEAL, 0.06)] };
    /// The pair screen's light turns green while the check shows.
    pub const PAIRED: Backdrop = Backdrop { top: BG, bottom: BG, pools: [pool(0.5, 0.22, 1.1, OK, 0.2), pool(0.95, 0.9, 0.8, JADE, 0.08)] };
    pub const SCAN: Backdrop = Backdrop { top: DEEP, bottom: DEEP, pools: [pool(0.2, 0.05, 0.9, LIME, 0.07), pool(1.0, 0.85, 0.9, TEAL, 0.07)] };
    pub const HOME: Backdrop = Backdrop { top: BG, bottom: BG, pools: [pool(0.22, 0.2, 0.95, LIME, 0.12), pool(0.84, 0.72, 0.85, TEAL, 0.1)] };
    pub const RUN: Backdrop = Backdrop { top: BG, bottom: BG, pools: [pool(0.25, -0.06, 0.9, JADE, 0.09), pool(1.0, 0.1, 0.6, LIME, 0.05)] };
    pub const AGENTS: Backdrop = Backdrop { top: BG, bottom: BG, pools: [pool(0.9, -0.05, 0.9, TEAL, 0.1), pool(0.0, 0.95, 0.8, JADE, 0.05)] };
    pub const MORE: Backdrop = Backdrop { top: BG, bottom: BG, pools: [pool(0.2, -0.05, 0.85, LIME, 0.07), pool(1.0, 0.03, 0.6, TEAL, 0.06)] };
    pub const SETTINGS: Backdrop = Backdrop { top: BG, bottom: BG, pools: [pool(0.15, -0.05, 0.85, TEAL, 0.08), pool(1.0, 0.6, 0.7, JADE, 0.04)] };
    pub const LIST: Backdrop = Backdrop { top: BG, bottom: BG, pools: [pool(0.3, -0.05, 0.85, JADE, 0.08), pool(1.0, 0.05, 0.6, SKY, 0.05)] };
    pub const HISTORY: Backdrop = Backdrop { top: BG, bottom: BG, pools: [pool(0.3, -0.05, 0.85, LIME, 0.08), pool(1.0, 0.05, 0.6, JADE, 0.05)] };
    pub const ABOUT: Backdrop = Backdrop { top: BG, bottom: BG, pools: [pool(0.5, 0.18, 0.9, JADE, 0.14), pool(0.0, 0.9, 0.8, TEAL, 0.05)] };

    /// The blend of two targets at `t` (0 = `self`, 1 = `to`): pools travel, grow and change colour together.
    pub fn lerp(&self, to: &Backdrop, t: f32) -> Backdrop {
        if t <= 0.0 {
            return *self;
        } else if t >= 1.0 {
            return *to;
        }
        let p = |a: &Pool, b: &Pool| Pool { at: a.at + (b.at - a.at) * t, r: a.r + (b.r - a.r) * t, color: a.color.lerp_to_gamma(b.color, t), k: a.k + (b.k - a.k) * t };
        Backdrop {
            top: self.top.lerp_to_gamma(to.top, t),
            bottom: self.bottom.lerp_to_gamma(to.bottom, t),
            pools: [p(&self.pools[0], &to.pools[0]), p(&self.pools[1], &to.pools[1])],
        }
    }

    /// Moves the pools by `by` (screen fractions): the Home backdrop drifts this way.
    pub fn drifted(mut self, by: [Vec2; 2]) -> Backdrop {
        self.pools[0].at += by[0];
        self.pools[1].at += by[1];
        self
    }

    /// The colour at `q` on a screen `rect`. Always opaque.
    pub fn at(&self, rect: Rect, q: Pos2) -> Color32 {
        let w = rect.width().max(1.0);
        let y = ((q.y - rect.top()) / rect.height().max(1.0)).clamp(0.0, 1.0);
        let mut c = self.top.lerp_to_gamma(self.bottom, y);
        for p in &self.pools {
            let centre = rect.min + vec2(p.at.x * rect.width(), p.at.y * rect.height());
            let d = (q.distance(centre) / (p.r * w)).min(1.0);
            let fall = (1.0 - d) * (1.0 - d);
            c = c.lerp_to_gamma(p.color, (p.k * fall).clamp(0.0, 1.0));
        }
        c.to_opaque()
    }

    /// Paints the backdrop over all of `rect` as one mesh.
    pub fn paint(&self, p: &Painter, rect: Rect) {
        const COLS: u32 = 10;
        const ROWS: u32 = 20;
        let mut m = Mesh::default();
        for j in 0..=ROWS {
            for i in 0..=COLS {
                let q = pos2(rect.left() + rect.width() * i as f32 / COLS as f32, rect.top() + rect.height() * j as f32 / ROWS as f32);
                m.colored_vertex(q, self.at(rect, q));
            }
        }
        for j in 0..ROWS {
            for i in 0..COLS {
                let a = j * (COLS + 1) + i;
                let b = a + COLS + 1;
                m.add_triangle(a, a + 1, b);
                m.add_triangle(a + 1, b + 1, b);
            }
        }
        p.add(Shape::mesh(m));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_backdrop_blends_continuously_and_stays_opaque() {
        let r = Rect::from_min_size(Pos2::ZERO, vec2(400.0, 800.0));
        let (a, b) = (Backdrop::PAIR, Backdrop::SCAN);
        assert_eq!(a.lerp(&b, 0.0), a);
        assert_eq!(a.lerp(&b, 1.0), b);
        let q = pos2(200.0, 160.0);
        let mut prev = a.at(r, q);
        for i in 1..=20 {
            let c = a.lerp(&b, i as f32 / 20.0).at(r, q);
            assert_eq!(c.a(), 255, "never see-through");
            let step = (0..3).map(|k| (c[k] as i32 - prev[k] as i32).abs()).max().unwrap_or(0);
            assert!(step <= 4, "small steps, no cut: {prev:?} -> {c:?}");
            prev = c;
        }
    }
}
