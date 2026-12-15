//! Painting helpers egui does not have: real linear gradients on rounded shapes (mesh vertex colours, with an
//! anti-aliased feather), gradient strokes, soft shadows and glows, round-capped polylines, the text shimmer,
//! typing dots and ring gauges. The signature gradient lives here too.
use crate::motion;
use crate::theme::{JADE, LIME, ON_ACCENT, SCRIM, SHEEN, TEAL};
use eframe::egui::{Color32, Galley, Mesh, Painter, Pos2, Rect, Shape, Stroke, Vec2, pos2, vec2};
use std::f32::consts::{FRAC_PI_2, PI, TAU};
use std::sync::Arc;

/// The signature gradient at `t` (0 lime, 0.5 jade, 1 teal), interpolated like CSS (gamma space).
pub fn medusa(t: f32) -> Color32 {
    let t = t.clamp(0.0, 1.0);
    if t < 0.5 { LIME.lerp_to_gamma(JADE, t * 2.0) } else { JADE.lerp_to_gamma(TEAL, t * 2.0 - 1.0) }
}

/// Where `p` falls (0..1) on a CSS-style linear gradient across `rect` at `deg` (135 = top-left to bottom-right).
pub fn along(rect: Rect, deg: f32, p: Pos2) -> f32 {
    // CSS angles: 0deg points up, 90deg right
    let a = deg.to_radians();
    let dir = vec2(a.sin(), -a.cos());
    let half = (rect.width() * dir.x.abs() + rect.height() * dir.y.abs()) / 2.0;
    if half <= 0.0 {
        return 0.5;
    }
    (((p - rect.center()).dot(dir) / half) + 1.0) / 2.0
}

/// Outline of a rounded rectangle, clockwise from the top-left corner, with per-corner radii `[nw, ne, se, sw]`.
pub fn rounded_outline(rect: Rect, radii: [f32; 4]) -> Vec<Pos2> {
    // an inverted rect (an empty intersection) gets no corners rather than a panicking clamp
    let max = (rect.width().min(rect.height()) / 2.0).max(0.0);
    let corners = [
        (pos2(rect.left(), rect.top()), vec2(1.0, 1.0), PI),
        (pos2(rect.right(), rect.top()), vec2(-1.0, 1.0), PI * 1.5),
        (pos2(rect.right(), rect.bottom()), vec2(-1.0, -1.0), 0.0),
        (pos2(rect.left(), rect.bottom()), vec2(1.0, -1.0), FRAC_PI_2),
    ];
    let mut out = Vec::with_capacity(4 * 9);
    for ((corner, inward, start), r) in corners.into_iter().zip(radii) {
        let r = r.clamp(0.0, max);
        if r < 0.5 {
            out.push(corner);
            continue;
        }
        let c = corner + inward * r;
        let n = ((r * 0.6).ceil() as usize).clamp(4, 14);
        for i in 0..=n {
            out.push(c + Vec2::angled(start + FRAC_PI_2 * i as f32 / n as f32) * r);
        }
    }
    out
}

fn feather(p: &Painter) -> f32 {
    1.0 / p.ctx().pixels_per_point().max(0.5)
}

/// Outward normals of a closed convex outline.
fn normals(pts: &[Pos2]) -> Vec<Vec2> {
    let n = pts.len();
    let centroid = pts.iter().fold(Vec2::ZERO, |a, p| a + p.to_vec2()) / n.max(1) as f32;
    (0..n)
        .map(|i| {
            let (prev, next) = (pts[(i + n - 1) % n], pts[(i + 1) % n]);
            let t = (next - prev).normalized();
            let mut nv = vec2(t.y, -t.x);
            if nv.dot(pts[i].to_vec2() - centroid) < 0.0 {
                nv = -nv;
            }
            nv
        })
        .collect()
}

/// Fills a closed convex outline with a colour per point. Interior rings keep a three-stop gradient smooth,
/// and a one-pixel feather ring fades the edge like egui's own anti-aliasing.
pub fn fill_outline(p: &Painter, pts: &[Pos2], color: impl Fn(Pos2) -> Color32) {
    if pts.len() < 3 {
        return;
    }
    let n = pts.len() as u32;
    let centroid = (pts.iter().fold(Vec2::ZERO, |a, p| a + p.to_vec2()) / n as f32).to_pos2();
    let f = feather(p);
    let norms = normals(pts);
    let mut m = Mesh::default();
    m.colored_vertex(centroid, color(centroid));
    // rings: 1/3, 2/3, the edge pulled in half a pixel, then the transparent feather half a pixel out
    let rings: [f32; 3] = [1.0 / 3.0, 2.0 / 3.0, 1.0];
    for (ri, s) in rings.iter().enumerate() {
        for (i, q) in pts.iter().enumerate() {
            let mut v = centroid + (*q - centroid) * *s;
            if ri == 2 {
                v -= norms[i] * f * 0.5;
            }
            m.colored_vertex(v, color(v));
        }
    }
    for (i, q) in pts.iter().enumerate() {
        m.colored_vertex(*q + norms[i] * f * 0.5, Color32::TRANSPARENT);
    }
    for i in 0..n {
        let j = (i + 1) % n;
        m.add_triangle(0, 1 + i, 1 + j);
        for ring in 0..3u32 {
            let (a, b) = (1 + ring * n, 1 + (ring + 1) * n);
            m.add_triangle(a + i, a + j, b + i);
            m.add_triangle(a + j, b + j, b + i);
        }
    }
    p.add(Shape::mesh(m));
}

/// A rounded rectangle filled with the signature gradient at 135 degrees, scaled by `alpha`.
pub fn gradient_rect(p: &Painter, rect: Rect, radius: f32, alpha: f32) {
    gradient_rect_corners(p, rect, [radius; 4], alpha);
}

pub fn gradient_rect_corners(p: &Painter, rect: Rect, radii: [f32; 4], alpha: f32) {
    let pts = rounded_outline(rect, radii);
    fill_outline(p, &pts, |q| medusa(along(rect, 135.0, q)).gamma_multiply(alpha));
}

/// A circle filled with the signature gradient.
pub fn gradient_circle(p: &Painter, c: Pos2, r: f32, alpha: f32) {
    let rect = Rect::from_center_size(c, Vec2::splat(r * 2.0));
    gradient_rect(p, rect, r, alpha);
}

/// A gradient stroke along a closed convex outline: focus rings, the active-run border.
pub fn stroke_outline(p: &Painter, pts: &[Pos2], width: f32, color: impl Fn(Pos2) -> Color32) {
    if pts.len() < 3 {
        return;
    }
    let n = pts.len() as u32;
    let norms = normals(pts);
    let f = feather(p);
    let half = (width / 2.0).max(f * 0.5);
    let mut m = Mesh::default();
    // four rings: outer feather, outer edge, inner edge, inner feather
    for (off, solid) in [(half + f * 0.5, false), (half - f * 0.5, true), (-half + f * 0.5, true), (-half - f * 0.5, false)] {
        for (i, q) in pts.iter().enumerate() {
            let v = *q + norms[i] * off;
            m.colored_vertex(v, if solid { color(*q) } else { Color32::TRANSPARENT });
        }
    }
    for ring in 0..3u32 {
        for i in 0..n {
            let j = (i + 1) % n;
            let (a, b) = (ring * n, (ring + 1) * n);
            m.add_triangle(a + i, a + j, b + i);
            m.add_triangle(a + j, b + j, b + i);
        }
    }
    p.add(Shape::mesh(m));
}

/// Gradient ring around a rounded rect (focus ring, live border).
pub fn gradient_ring(p: &Painter, rect: Rect, radius: f32, width: f32, alpha: f32) {
    let pts = rounded_outline(rect, [radius; 4]);
    stroke_outline(p, &pts, width, |q| medusa(along(rect, 135.0, q)).gamma_multiply(alpha));
}

/// A soft glow or shadow around a rounded rect: `color` at the edge fading out over `spread` points.
/// The inside is filled too, so it works under translucent shapes. `offset` moves it (drop shadows).
pub fn glow(p: &Painter, rect: Rect, radius: f32, spread: f32, offset: Vec2, color: impl Fn(Pos2) -> Color32) {
    let rect = rect.translate(offset);
    let pts = rounded_outline(rect, [radius; 4]);
    let n = pts.len() as u32;
    let norms = normals(pts.as_slice());
    let centroid = rect.center();
    let mut m = Mesh::default();
    m.colored_vertex(centroid, color(centroid));
    // edge, then two falloff rings for a gaussian-ish curve
    for (off, k) in [(0.0, 1.0), (spread * 0.35, 0.42), (spread, 0.0)] {
        for (i, q) in pts.iter().enumerate() {
            let v = *q + norms[i] * off;
            m.colored_vertex(v, color(*q).gamma_multiply(k));
        }
    }
    for i in 0..n {
        let j = (i + 1) % n;
        m.add_triangle(0, 1 + i, 1 + j);
        for ring in 0..2u32 {
            let (a, b) = (1 + ring * n, 1 + (ring + 1) * n);
            m.add_triangle(a + i, a + j, b + i);
            m.add_triangle(a + j, b + j, b + i);
        }
    }
    p.add(Shape::mesh(m));
}

/// Soft drop shadow for floating chrome (tab bar, sheets, toasts).
pub fn shadow(p: &Painter, rect: Rect, radius: f32, spread: f32, alpha: f32) {
    let c = SCRIM.gamma_multiply(alpha);
    glow(p, rect.shrink(2.0), radius, spread, vec2(0.0, spread * 0.25), |_| c);
}

/// Signature-gradient glow, for the primary action and the live progress fill.
pub fn gradient_glow(p: &Painter, rect: Rect, radius: f32, spread: f32, alpha: f32) {
    glow(p, rect, radius, spread, Vec2::ZERO, |q| medusa(along(rect, 135.0, q)).gamma_multiply(alpha));
}

/// A polyline with round caps and joins (dots at the ends and sharp corners), the way the icon set is drawn.
pub fn round_line(p: &Painter, pts: &[Pos2], stroke: Stroke) {
    if pts.len() < 2 {
        return;
    }
    p.line(pts.to_vec(), stroke);
    let r = stroke.width / 2.0;
    let c = stroke.color;
    p.circle_filled(pts[0], r, c);
    p.circle_filled(pts[pts.len() - 1], r, c);
    for w in pts.windows(3) {
        let (a, b) = ((w[1] - w[0]).normalized(), (w[2] - w[1]).normalized());
        if a.dot(b) < 0.9 {
            p.circle_filled(w[1], r, c);
        }
    }
}

/// An open polyline with a colour per point (mitred, feathered): the gradient mark and progress strokes.
pub fn color_line(p: &Painter, pts: &[Pos2], width: f32, color: impl Fn(Pos2) -> Color32) {
    if pts.len() < 2 {
        return;
    }
    let f = feather(p);
    let half = (width / 2.0).max(f * 0.5);
    let n = pts.len();
    let mut m = Mesh::default();
    for i in 0..n {
        let a = if i > 0 { (pts[i] - pts[i - 1]).normalized() } else { (pts[1] - pts[0]).normalized() };
        let b = if i + 1 < n { (pts[i + 1] - pts[i]).normalized() } else { a };
        let t = (a + b).normalized();
        let t = if t.length_sq() < 0.5 { a } else { t };
        let nv = vec2(-t.y, t.x);
        let miter = 1.0 / nv.dot(vec2(-a.y, a.x)).max(0.4);
        let c = color(pts[i]);
        for (off, col) in [(half + f * 0.5, Color32::TRANSPARENT), (half - f * 0.5, c), (-half + f * 0.5, c), (-half - f * 0.5, Color32::TRANSPARENT)] {
            m.colored_vertex(pts[i] + nv * off * miter, col);
        }
    }
    for i in 0..(n as u32 - 1) {
        let (a, b) = (i * 4, (i + 1) * 4);
        for k in 0..3 {
            m.add_triangle(a + k, a + k + 1, b + k);
            m.add_triangle(a + k + 1, b + k + 1, b + k);
        }
    }
    p.add(Shape::mesh(m));
    // round caps
    p.circle_filled(pts[0], half, color(pts[0]));
    p.circle_filled(pts[n - 1], half, color(pts[n - 1]));
}

/// Points of an arc around `c`, angle 0 at 3 o'clock, clockwise on screen.
pub fn arc_points(c: Pos2, r: f32, from: f32, sweep: f32) -> Vec<Pos2> {
    let n = ((sweep.abs() * r / 4.0).ceil() as usize).clamp(6, 96);
    (0..=n).map(|i| c + Vec2::angled(from + sweep * i as f32 / n as f32) * r).collect()
}

/// A ring gauge: track, then `frac` of the circle from 12 o'clock in `color`, round-capped.
pub fn ring_gauge(p: &Painter, c: Pos2, r: f32, width: f32, frac: f32, track: Color32, color: impl Fn(f32) -> Color32) {
    p.circle_stroke(c, r, Stroke::new(width, track));
    let frac = frac.clamp(0.0, 1.0);
    if frac <= 0.001 {
        return;
    }
    let pts = arc_points(c, r, -FRAC_PI_2, TAU * frac);
    let k = pts.len().max(2) as f32 - 1.0;
    let idx = |q: Pos2| pts.iter().position(|x| *x == q).unwrap_or(0) as f32 / k * frac;
    color_line(p, &pts, width, |q| color(idx(q)));
}

/// Text with a soft highlight sweeping across it ("thinking"): the base text, then brighter copies clipped to
/// three nested bands so the band has a soft edge. `phase` 0..1 moves the band across and a little past.
pub fn shimmer(p: &Painter, pos: Pos2, galley: &Arc<Galley>, base: Color32, highlight: Color32, phase: f32) {
    p.galley_with_override_text_color(pos, galley.clone(), base);
    if motion::reduced() {
        return;
    }
    let rect = Rect::from_min_size(pos, galley.size());
    let x = rect.left() - 60.0 + (rect.width() + 120.0) * phase;
    for (half, a) in [(46.0, 0.35), (28.0, 0.45), (12.0, 0.6)] {
        let band = Rect::from_min_max(pos2(x - half, rect.top() - 2.0), pos2(x + half, rect.bottom() + 2.0));
        p.with_clip_rect(band.intersect(p.clip_rect())).galley_with_override_text_color(pos, galley.clone(), highlight.gamma_multiply(a));
    }
}

/// Three dots that rise and fall one after another (Medusa is working).
pub fn typing_dots(p: &Painter, left_center: Pos2, time: f64, color: Color32) {
    for i in 0..3 {
        let phase = if motion::reduced() { 0.0 } else { ((time * 1.6 - i as f64 * 0.18).rem_euclid(1.0)) as f32 };
        let lift = (phase * TAU).sin().max(0.0);
        let c = left_center + vec2(i as f32 * 9.0, -lift * 3.5);
        p.circle_filled(c, 3.0, color.gamma_multiply(0.45 + 0.55 * lift));
    }
}

/// The Medusa mark painted with the signature gradient (each outline coloured along 135 degrees).
pub fn gradient_mark(p: &Painter, rect: Rect, t: f32, width: f32, alpha: f32) {
    for pts in motion::mark_paths(rect, t) {
        color_line(p, &pts, width * 3.5, |q| medusa(along(rect, 135.0, q)).gamma_multiply(0.10 * alpha));
        color_line(p, &pts, width, |q| medusa(along(rect, 135.0, q)).gamma_multiply(alpha));
    }
}

/// The brand avatar: the mark in dark ink on a gradient disc (light ink would fade on the lime end).
pub fn avatar(p: &Painter, c: Pos2, r: f32) {
    gradient_circle(p, c, r, 1.0);
    // a soft top highlight gives the disc some volume
    let hl = Rect::from_center_size(c - vec2(0.0, r * 0.35), vec2(r * 1.3, r * 0.9));
    glow(p, hl.shrink(r * 0.3), r * 0.3, r * 0.3, Vec2::ZERO, |_| SHEEN.gamma_multiply(0.07));
    motion::logo(p, Rect::from_center_size(c, Vec2::splat(r * 1.5)), 1.0, ON_ACCENT, (r / 10.0).max(1.0));
}

/// A tab sweep's front at height `y` across `xs`: a fine line of light in the signature colours (lime on the
/// left to teal on the right) with a soft glow above it and a short spill of light below it, brightest over
/// the tab it rose from (`focus` x). `e` is the sweep's progress: the light comes up as the front leaves the
/// tab bar and dies away as it reaches the top, so the finished screen carries no trace of it.
pub fn sweep_front(p: &Painter, xs: eframe::egui::Rangef, y: f32, focus: f32, e: f32) {
    let k = (e / 0.06).clamp(0.0, 1.0) * ((1.0 - e) / 0.3).clamp(0.0, 1.0);
    if k <= 0.001 || xs.span() <= 0.0 {
        return;
    }
    // rows: (offset from the front, strength)
    const ROWS: [(f32, f32); 6] = [(-30.0, 0.0), (-1.4, 0.22), (-0.6, 0.95), (0.6, 0.95), (1.6, 0.3), (44.0, 0.0)];
    const COLS: usize = 40;
    let w = xs.span();
    let mut m = Mesh::default();
    for (i, &(dy, a)) in ROWS.iter().enumerate() {
        for c in 0..=COLS {
            let f = c as f32 / COLS as f32;
            let x = xs.min + w * f;
            let near = (-((x - focus) / (0.42 * w)).powi(2)).exp();
            let s = k * a * (0.35 + 0.65 * near);
            let col = medusa(f);
            // half added light, half cover: it reads as a glow on any background
            let lit = Color32::from_rgba_premultiplied(
                (col.r() as f32 * s) as u8,
                (col.g() as f32 * s) as u8,
                (col.b() as f32 * s) as u8,
                (255.0 * s * 0.5) as u8,
            );
            m.colored_vertex(pos2(x, y + dy), lit);
            if i > 0 && c > 0 {
                let n = (COLS + 1) as u32;
                let (a0, b0) = ((i as u32 - 1) * n + c as u32 - 1, i as u32 * n + c as u32 - 1);
                m.add_triangle(a0, a0 + 1, b0);
                m.add_triangle(a0 + 1, b0 + 1, b0);
            }
        }
    }
    p.add(Shape::mesh(m));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gradient_stops_and_axis() {
        assert_eq!(medusa(0.0), LIME);
        assert_eq!(medusa(0.5), JADE);
        assert_eq!(medusa(1.0), TEAL);
        let r = Rect::from_min_size(Pos2::ZERO, vec2(100.0, 40.0));
        assert!(along(r, 135.0, r.left_top()).abs() < 1e-4, "135deg starts top-left");
        assert!((along(r, 135.0, r.right_bottom()) - 1.0).abs() < 1e-4, "and ends bottom-right");
        assert!((along(r, 90.0, r.center()) - 0.5).abs() < 1e-4);
    }

    #[test]
    fn rounded_outline_stays_inside_and_clamps() {
        let r = Rect::from_min_size(pos2(10.0, 10.0), vec2(80.0, 30.0));
        let pts = rounded_outline(r, [99.0; 4]);
        assert!(pts.iter().all(|p| r.expand(0.01).contains(*p)), "radius clamps to half the short side");
        let sharp = rounded_outline(r, [0.0; 4]);
        assert_eq!(sharp.len(), 4);
    }

    #[test]
    fn rounded_outline_of_an_empty_rect_does_not_panic() {
        // the progress glint is clipped to the fill; once it slides past the end the overlap is inverted
        let fill = Rect::from_min_size(pos2(0.0, 0.0), vec2(40.0, 6.0));
        let glint = Rect::from_center_size(pos2(80.0, 3.0), vec2(28.0, 6.0));
        let pts = rounded_outline(glint.intersect(fill), [3.0; 4]);
        assert_eq!(pts.len(), 4, "an empty rect has no room for corners");
    }
}
