//! The pairing screen's halo: fine dashes on concentric rings around the Medusa tile, brighter near the centre and
//! fading out at the edges, turning and breathing slowly while the screen is idle. A tap anywhere sends a drop in
//! reverse: rings start wide and travel inward to the touch point, pulling and lighting the dashes as they pass,
//! and end in a small bead where the drop would have landed.
//!
//! All dashes go into one mesh per frame (eight vertices each, a few thousand at most).
use crate::motion;
use crate::paint::{along, medusa};
use crate::theme::{LIME, OK, TEXT};
use eframe::egui::{Color32, Mesh, Painter, Pos2, Rect, Shape, Stroke, Vec2, vec2};
use std::f32::consts::TAU;

/// How long a reversed drop takes, in seconds.
pub const RIPPLE_SECS: f32 = 0.9;
/// Taps past this many overlapping drops replace the oldest.
pub const MAX_RIPPLES: usize = 5;
/// Rings per drop, spaced `RING_GAP` apart at the start and meeting at the touch point.
const RINGS: usize = 4;
const RING_GAP: f32 = 30.0;

/// Distance between rings and between dashes along a ring, dash length and width (points).
const GAP: f32 = 10.0;
const PITCH: f32 = 12.5;
const DASH: f32 = 5.0;
const WIDTH: f32 = 1.3;
/// Rings stop here, whatever the screen size, which keeps the mesh to a few thousand dashes.
const MAX_R: f32 = 380.0;

#[derive(Clone, Copy, Debug)]
struct Ripple {
    at: Pos2,
    start: f64,
    reach: f32,
}

/// Where the halo goes: the area it fills, its centre and the clear disc around the centre.
#[derive(Clone, Copy)]
pub struct Field {
    pub rect: Rect,
    pub centre: Pos2,
    pub hole: f32,
}

#[derive(Default)]
pub struct Halo {
    ripples: Vec<Ripple>,
    /// The idle motion's own clock: it runs only while the halo moves, so it picks up where it stopped.
    clock: f64,
    last: f64,
}

impl Halo {
    /// Starts a reversed drop at `at`: rings `reach` points out travel in to it. Nothing under reduced motion.
    pub fn tap(&mut self, at: Pos2, now: f64, reach: f32) {
        if motion::reduced() {
            return;
        }
        if self.ripples.len() >= MAX_RIPPLES {
            self.ripples.remove(0);
        }
        self.ripples.push(Ripple { at, start: now, reach });
    }

    /// Moves the idle clock on while `idle` and drops finished ripples. Call once a frame.
    pub fn advance(&mut self, now: f64, idle: bool) {
        if idle {
            self.clock += (now - self.last).clamp(0.0, 0.1);
        }
        self.last = now;
        self.ripples.retain(|r| ((now - r.start) as f32) < RIPPLE_SECS && !motion::reduced());
    }

    /// Drops in flight (they need every frame).
    pub fn ripples(&self) -> usize {
        self.ripples.len()
    }

    /// The dashes in `at`. `fade` (0..1) fades the whole halo, `ok` (0..1) turns it to the success green, `front`
    /// is the scanner's wavefront (centre, radius and how strongly it sweeps the dashes outward).
    /// Returns how many dashes were drawn.
    pub fn paint(&self, p: &Painter, at: Field, now: f64, fade: f32, ok: f32, front: Option<(Pos2, f32, f32)>) -> usize {
        let Field { rect: field, centre: c, hole } = at;
        if fade <= 0.0 || field.width() < 1.0 || field.height() < 1.0 {
            return 0;
        }
        let t = self.clock as f32;
        let far = [field.left_top(), field.right_top(), field.left_bottom(), field.right_bottom()]
            .into_iter()
            .map(|q| q.distance(c))
            .fold(0.0, f32::max)
            .min(MAX_R);
        // where the dashes have faded out, from the centre
        let span = (far.min(field.width().max(field.height()) * 0.62) - hole).max(1.0);
        let live = self.live(now);
        let f = 1.0 / p.ctx().pixels_per_point().max(0.5);
        let mut mesh = Mesh::default();
        let estimate = ((far * far - hole * hole).max(0.0) * std::f32::consts::PI / (GAP * PITCH)) as usize;
        mesh.reserve_vertices(estimate * 8);
        mesh.reserve_triangles(estimate * 10);
        let mut drawn = 0;
        let mut i = 0usize;
        let mut r = hole + GAP * 0.8;
        while r < far {
            let x = ((r - hole) / span).clamp(0.0, 1.0);
            let base = (1.0 - x).powf(1.5);
            if base * fade < 0.012 {
                break;
            }
            // each ring turns its own way and speed; a slow swell travels outward through the rings
            let spin = if i.is_multiple_of(2) { 1.0 } else { -0.8 } * (0.03 + 0.012 * (i % 3) as f32);
            let a0 = i as f32 * 2.399 + t * spin;
            let rr = r * (1.0 + 0.014 * (t * 0.8 - i as f32 * 0.42).sin());
            let wave = 0.78 + 0.22 * (t * 1.1 - r * 0.035).sin();
            let n = ((TAU * r / PITCH).round() as usize).max(8);
            for j in 0..n {
                let dir = Vec2::angled(a0 + j as f32 * TAU / n as f32);
                let mut q = c + dir * rr;
                if !field.expand(DASH).contains(q) {
                    continue;
                }
                // dissolve into the background at the sides and the bottom
                let side = ((q.x - field.left()).min(field.right() - q.x) / 40.0).clamp(0.0, 1.0);
                let foot = ((field.bottom() - q.y) / 56.0).clamp(0.0, 1.0);
                let mut alpha = base * wave * side * foot * fade;
                let mut boost = 0.0;
                for rp in &live {
                    let (pull, glow) = rp.at_point(q);
                    q += pull;
                    boost += glow;
                }
                alpha = (alpha + boost * fade * 0.9).min(1.0);
                // the scanner's wavefront sweeps the dashes outward ahead of it, so they stream off the screen
                // into the dimmed surround instead of being cut by it
                if let Some((fc, fr, k)) = front {
                    let d = q - fc;
                    let len = d.length().max(1e-3);
                    let lead = fr + 36.0;
                    if len < lead + 120.0 && k > 0.0 {
                        let push = (lead + 120.0 - len).min(160.0) * 0.55 * k;
                        q += d / len * push;
                        boost += 0.6 * (push / 88.0).min(1.0);
                    }
                }
                if alpha < 0.01 {
                    continue;
                }
                let lit = (0.45 * (1.0 - x) * (1.0 - x) + 0.55 * boost.min(1.0)).min(1.0);
                let mut col = medusa(along(field, 135.0, q)).lerp_to_gamma(TEXT, lit);
                if ok > 0.0 {
                    col = col.lerp_to_gamma(OK, ok);
                }
                let tangent = vec2(-dir.y, dir.x);
                dash(&mut mesh, q, tangent, DASH * (1.0 + 0.7 * boost.min(1.5)) / 2.0, WIDTH / 2.0, f, col.gamma_multiply(alpha));
                drawn += 1;
            }
            r += GAP;
            i += 1;
        }
        p.add(Shape::mesh(mesh));
        drawn
    }

    /// The drops' own rings and the bead each one ends in, over the whole screen (they show over empty space
    /// where there are no dashes to light).
    pub fn paint_rings(&self, p: &Painter, now: f64) {
        for rp in self.live(now) {
            for k in 0..RINGS {
                let r = rp.ring(k);
                if r > 1.0 {
                    p.circle_stroke(rp.at, r, Stroke::new(1.2, LIME.gamma_multiply(0.16 * rp.env / (1.0 + k as f32 * 0.6))));
                }
            }
            // the bead: swells as the rings meet, then sinks
            let b = ((rp.u - 0.72) / 0.28).clamp(0.0, 1.0);
            if b > 0.0 {
                let s = (b * std::f32::consts::PI).sin();
                motion::orb(p, rp.at, 26.0 * s + 4.0, LIME.gamma_multiply(0.3 * s));
                p.circle_filled(rp.at, 1.5 + 2.5 * s, TEXT.gamma_multiply(0.85 * s));
            }
        }
    }

    fn live(&self, now: f64) -> Vec<Live> {
        self.ripples
            .iter()
            .filter_map(|r| {
                let u = ((now - r.start) as f32 / RIPPLE_SECS).clamp(0.0, 1.0);
                (u < 1.0).then(|| {
                    // fade in over the first 12 %, out over the last 15 %
                    let env = (u / 0.12).min(1.0) * ((1.0 - u) / 0.15).min(1.0);
                    Live { at: r.at, u, shrink: 1.0 - motion::ease(u), reach: r.reach, env }
                })
            })
            .collect()
    }
}

/// One drop at this frame: `shrink` goes 1 to 0 (eased out) as the rings travel in.
struct Live {
    at: Pos2,
    u: f32,
    shrink: f32,
    reach: f32,
    env: f32,
}

impl Live {
    fn ring(&self, k: usize) -> f32 {
        (self.reach + k as f32 * RING_GAP) * self.shrink
    }

    /// How this drop moves and lights a dash at `q`: a pull toward the touch point and a brightness boost, both
    /// strongest on a ring.
    fn at_point(&self, q: Pos2) -> (Vec2, f32) {
        let d = q - self.at;
        let dist = d.length();
        if dist < 0.5 {
            return (Vec2::ZERO, 0.0);
        }
        let w = 12.0 + 12.0 * self.shrink;
        let mut g = 0.0;
        for k in 0..RINGS {
            let off = (dist - self.ring(k)) / w;
            if off.abs() < 3.0 {
                g += (-off * off).exp() / (1.0 + k as f32 * 0.6);
            }
        }
        g *= self.env;
        (-d / dist * g * 6.0, g)
    }
}

/// A feathered dash centred on `c` along `t` (unit): a solid core and a one-pixel transparent rim.
fn dash(m: &mut Mesh, c: Pos2, t: Vec2, half_len: f32, half_w: f32, f: f32, col: Color32) {
    let n = vec2(-t.y, t.x);
    let (a, b) = (c - t * half_len, c + t * half_len);
    let (inner, outer) = ((half_w - f * 0.5).max(0.0), half_w + f * 0.5);
    let base = m.vertices.len() as u32;
    for v in [a + n * inner, b + n * inner, b - n * inner, a - n * inner] {
        m.colored_vertex(v, col);
    }
    for v in [a - t * f + n * outer, b + t * f + n * outer, b + t * f - n * outer, a - t * f - n * outer] {
        m.colored_vertex(v, Color32::TRANSPARENT);
    }
    for [x, y, z] in [[0, 1, 2], [0, 2, 3], [4, 5, 1], [4, 1, 0], [5, 6, 2], [5, 2, 1], [6, 7, 3], [6, 3, 2], [7, 4, 0], [7, 0, 3]] {
        m.add_triangle(base + x, base + y, base + z);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use eframe::egui::{Context, LayerId, pos2};

    #[test]
    fn rings_travel_inward_and_meet_at_the_touch_point() {
        let mut h = Halo::default();
        h.tap(pos2(100.0, 100.0), 0.0, 200.0);
        let at = |h: &Halo, t: f64| h.live(t).first().map(|l| l.ring(0)).unwrap_or(-1.0);
        let (a, b, c) = (at(&h, 0.05), at(&h, 0.4), at(&h, 0.85));
        assert!(a > b && b > c && c >= 0.0, "shrinking: {a} {b} {c}");
        assert!(c < 10.0, "nearly at the point by the end: {c}");
        h.advance(1.0, false);
        assert_eq!(h.ripples(), 0, "gone after {RIPPLE_SECS} s");
        for i in 0..9 {
            h.tap(pos2(i as f32, 0.0), 2.0, 200.0);
        }
        assert_eq!(h.ripples(), MAX_RIPPLES, "overlapping drops are capped");
        motion::reduce_here(true);
        h.advance(2.1, false);
        assert_eq!(h.ripples(), 0, "reduced motion clears them");
        h.tap(pos2(0.0, 0.0), 3.0, 200.0);
        assert_eq!(h.ripples(), 0, "and starts none");
        motion::reduce_here(false);
    }

    #[test]
    fn a_ring_lights_and_pulls_the_dashes_it_passes() {
        let mut h = Halo::default();
        h.tap(pos2(0.0, 0.0), 0.0, 200.0);
        let l = &h.live(0.3)[0];
        let on = pos2(l.ring(0), 0.0);
        let (pull, glow) = l.at_point(on);
        assert!(glow > 0.5 && pull.x < 0.0, "pulled toward the touch point: {pull:?} {glow}");
        let (_, between) = l.at_point(pos2(l.ring(0) / 2.0, 0.0)); // inside the first ring, where none passes
        assert!(between < glow);
    }

    #[test]
    fn the_field_stays_a_few_thousand_dashes_even_on_a_tablet() {
        let ctx = Context::default();
        let mut out = ctx.run_ui(Default::default(), |ui| {
            let p = Painter::new(ui.ctx().clone(), LayerId::background(), Rect::EVERYTHING);
            let mut h = Halo::default();
            for (w, hgt) in [(360.0, 340.0), (440.0, 420.0), (1200.0, 520.0)] {
                let field = Rect::from_min_size(Pos2::ZERO, vec2(w, hgt));
                h.tap(field.center() + vec2(40.0, 20.0), 0.0, 260.0);
                let n = h.paint(&p, Field { rect: field, centre: field.center(), hole: 60.0 }, 0.3, 1.0, 0.0, None);
                assert!((600..=4500).contains(&n), "{w}x{hgt}: {n} dashes");
            }
        });
        out.textures_delta.clear();
    }
}
