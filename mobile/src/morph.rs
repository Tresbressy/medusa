//! Shape morphs: how one screen turns into the next. Nothing here fades a screen. A screen grows out of the shape
//! it was opened from (a card, a row, a tab, the pairing tile) and its content is revealed through that growing
//! shape; going back runs the same geometry in reverse. The shapes, the content transform and the reveal masks
//! are all described here as functions of one progress value, so both sides of a transition draw from the same
//! numbers.
//!
//! The signature move is [`ScanMorph`]: the pairing tile becomes the scanner's viewfinder. Its outline grows and
//! splits into the four corner brackets, the Medusa mark becomes the three finder squares of a QR code (and is
//! absorbed into the brackets), the camera opens through an iris in the middle and the dim surround sweeps out
//! from the tile behind a gradient wavefront.
use crate::motion;
use crate::paint::{self, along, medusa};
use crate::theme::{OK, SURFACE};
use eframe::egui::epaint::{Vertex, WHITE_UV};
use eframe::egui::{Color32, Mesh, Painter, Pos2, Rect, Shape as EShape, TextureId, Vec2, emath::TSTransform, pos2, vec2};
use std::f32::consts::{FRAC_PI_2, PI, TAU};
use std::sync::OnceLock;

/// A rounded rectangle in the middle of a morph.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Shape {
    pub rect: Rect,
    pub radius: f32,
}

pub fn lerp_rect(a: Rect, b: Rect, t: f32) -> Rect {
    Rect::from_min_max(a.min + (b.min - a.min) * t, a.max + (b.max - a.max) * t)
}

impl Shape {
    pub fn new(rect: Rect, radius: f32) -> Self {
        Shape { rect, radius }
    }

    pub fn lerp(&self, to: &Shape, t: f32) -> Shape {
        Shape { rect: lerp_rect(self.rect, to.rect, t), radius: self.radius + (to.radius - self.radius) * t }
    }

    pub fn outline(&self) -> Vec<Pos2> {
        paint::rounded_outline(self.rect, [self.radius; 4])
    }

    /// The outline with the same number of points for every shape (each corner's arc, then its next side), so
    /// two shapes' outlines match point for point and the band between them never folds.
    pub fn ring(&self) -> Vec<Pos2> {
        const ARC: usize = 8;
        const SIDE: usize = 10;
        let r = self.radius.clamp(0.0, (self.rect.width().min(self.rect.height()) / 2.0).max(0.0));
        let rect = self.rect;
        let corners = [
            (rect.left_top(), vec2(1.0, 1.0), PI),
            (rect.right_top(), vec2(-1.0, 1.0), PI * 1.5),
            (rect.right_bottom(), vec2(-1.0, -1.0), 0.0),
            (rect.left_bottom(), vec2(1.0, -1.0), FRAC_PI_2),
        ];
        let arcs: Vec<Vec<Pos2>> = corners
            .iter()
            .map(|&(corner, inward, start)| (0..=ARC).map(|i| corner + inward * r + Vec2::angled(start + FRAC_PI_2 * i as f32 / ARC as f32) * r).collect())
            .collect();
        let mut out = Vec::with_capacity(4 * (ARC + 1 + SIDE));
        for k in 0..4 {
            out.extend_from_slice(&arcs[k]);
            let (a, b) = (arcs[k][ARC], arcs[(k + 1) % 4][0]);
            out.extend((1..=SIDE).map(|i| a + (b - a) * (i as f32 / (SIDE + 1) as f32)));
        }
        out
    }
}

/// A screen growing out of `from` (on the screen under it) into `to` (where it rests): a container transform.
/// There is no alpha anywhere in it: what changes is the container's rectangle, its corner radius, its fill
/// colour (from the shape's own colour to the background) and the content's scale and position.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Grow {
    pub from: Shape,
    pub to: Shape,
}

impl Grow {
    /// The container at `t` (0 = the shape it came from, 1 = full size).
    pub fn at(&self, t: f32) -> Shape {
        self.from.lerp(&self.to, t.clamp(0.0, 1.0))
    }

    /// How the incoming content (laid out for `to`) is placed at `t`: scaled about the container's centre, from
    /// a size near the origin's (never below 55 %) up to its own, so it grows with the container.
    pub fn content(&self, t: f32) -> TSTransform {
        let t = t.clamp(0.0, 1.0);
        let s0 = (self.from.rect.width() / self.to.rect.width().max(1.0)).clamp(0.55, 1.0);
        let s = s0 + (1.0 - s0) * t;
        let c = self.from.rect.center() + (self.to.rect.center() - self.from.rect.center()) * t;
        TSTransform::new(c.to_vec2() - self.to.rect.center().to_vec2() * s, s)
    }

    /// The opening the container's fill spreads through over the shape it came from: it grows out of that
    /// shape's centre and covers it by 30 % of the way. Until then the shape under it (the card, the tile) still
    /// shows, so neither end of the transition jumps.
    pub fn iris(&self, t: f32) -> Shape {
        let k = motion::ease_out(t / 0.3);
        Shape::new(Rect::from_center_size(self.from.rect.center(), self.from.rect.size() * k), self.from.radius * k)
    }

    /// Where the incoming content shows at `t` (a mask, not a fade): a window opening from the container's
    /// middle, from 12 % of the way to 62 %.
    pub fn reveal(&self, t: f32) -> Rect {
        let s = self.at(t);
        let k = motion::ease_in_out((t - 0.12) / 0.5);
        Rect::from_center_size(s.rect.center(), s.rect.size() * k)
    }

    /// Fills the container: the origin's colour blending into the background (`ground`) as it grows. Opaque.
    /// When the container holds the shape it came from (a card growing into a screen), the fill spreads around
    /// that shape and through it from its middle, instead of covering it at once.
    pub fn fill(&self, p: &Painter, t: f32, from_color: Color32, ground: impl Fn(Pos2) -> Color32) {
        let s = self.at(t);
        let k = motion::ease_in_out(t);
        let col = |q: Pos2| blend(from_color, ground(q), k);
        if s.rect.expand(0.5).contains_rect(self.from.rect) {
            band(p, &self.from.ring(), &s.ring(), 6, None, &col);
            let iris = self.iris(t);
            if iris.rect.width() > 0.5 && iris.rect.height() > 0.5 {
                fan(p, &iris.ring(), None, &col);
            }
        } else {
            paint::fill_outline(p, &s.outline(), col);
        }
        // a fine gradient edge that thins away as the container reaches the screen's edges
        let w = 1.4 * (1.0 - t);
        if w > 0.05 {
            paint::stroke_outline(p, &s.outline(), w, |q| medusa(along(s.rect, 135.0, q)).gamma_multiply(0.55));
        }
    }
}

/// The container's colour: the origin's colour turning into the background's, never see-through.
pub fn blend(from: Color32, ground: Color32, k: f32) -> Color32 {
    from.to_opaque().lerp_to_gamma(ground.to_opaque(), k.clamp(0.0, 1.0)).to_opaque()
}

/// The part of `rect` inside the circle (`c`, `r`), as an axis-aligned rectangle: a reveal mask for things that
/// a circular wavefront uncovers. Empty (inverted) when the band of `rect` is not reached yet.
pub fn circle_clip(c: Pos2, r: f32, rect: Rect) -> Rect {
    let dy = (rect.top() - c.y).abs().max((rect.bottom() - c.y).abs());
    if dy >= r {
        return Rect::from_min_max(pos2(c.x, rect.top()), pos2(c.x - 1.0, rect.bottom()));
    }
    let half = (r * r - dy * dy).sqrt();
    let x = rect.x_range().intersection(eframe::egui::Rangef::new(c.x - half, c.x + half));
    Rect::from_x_y_ranges(x, rect.y_range())
}

/// A picture under the screen (the camera preview): its texture and where each screen point falls on it.
pub struct Picture<'a> {
    pub tex: TextureId,
    pub uv: &'a dyn Fn(Pos2) -> Pos2,
}

fn vertex(m: &mut Mesh, q: Pos2, pic: Option<&Picture>, col: Color32) {
    let uv = pic.map_or(WHITE_UV, |p| (p.uv)(q));
    m.vertices.push(Vertex { pos: q, uv, color: col });
}

fn mesh_for(pic: Option<&Picture>) -> Mesh {
    pic.map_or_else(Mesh::default, |p| Mesh::with_texture(p.tex))
}

/// Fills a convex outline with `col`, or with the picture tinted by `col`.
pub fn fan(p: &Painter, outline: &[Pos2], pic: Option<&Picture>, col: &dyn Fn(Pos2) -> Color32) {
    if outline.len() < 3 {
        return;
    }
    let n = outline.len() as u32;
    let c = (outline.iter().fold(Vec2::ZERO, |a, q| a + q.to_vec2()) / n as f32).to_pos2();
    let mut m = mesh_for(pic);
    vertex(&mut m, c, pic, col(c));
    for q in outline {
        vertex(&mut m, *q, pic, col(*q));
    }
    for i in 0..n {
        m.add_triangle(0, 1 + i, 1 + (i + 1) % n);
    }
    p.add(EShape::mesh(m));
}

/// Fills the band between two closed outlines of the same length (point `i` of one faces point `i` of the
/// other), in `loops` rings so a colour that changes across the screen stays smooth.
pub fn band(p: &Painter, inner: &[Pos2], outer: &[Pos2], loops: usize, pic: Option<&Picture>, col: &dyn Fn(Pos2) -> Color32) {
    let n = inner.len().min(outer.len()) as u32;
    if n < 3 {
        return;
    }
    let loops = loops.max(1) as u32;
    let mut m = mesh_for(pic);
    for l in 0..=loops {
        let s = l as f32 / loops as f32;
        for i in 0..n as usize {
            let q = inner[i] + (outer[i] - inner[i]) * s;
            vertex(&mut m, q, pic, col(q));
        }
    }
    for l in 0..loops {
        for i in 0..n {
            let j = (i + 1) % n;
            let (a, b) = (l * n, (l + 1) * n);
            m.add_triangle(a + i, a + j, b + i);
            m.add_triangle(a + j, b + j, b + i);
        }
    }
    p.add(EShape::mesh(m));
}

/// Where each point of `outline` meets the circle (`c`, `r`) on the ray from `c`, stopped at the edges of
/// `bounds` (a little past the screen), so the band between them covers the circle's part of the screen.
pub fn rays_to_circle(outline: &[Pos2], c: Pos2, r: f32, bounds: Rect) -> Vec<Pos2> {
    outline
        .iter()
        .map(|q| {
            let d = *q - c;
            let len = d.length().max(1e-3);
            let dir = d / len;
            let tx = if dir.x > 1e-6 { (bounds.right() - c.x) / dir.x } else if dir.x < -1e-6 { (bounds.left() - c.x) / dir.x } else { f32::INFINITY };
            let ty = if dir.y > 1e-6 { (bounds.bottom() - c.y) / dir.y } else if dir.y < -1e-6 { (bounds.top() - c.y) / dir.y } else { f32::INFINITY };
            c + dir * r.min(tx).min(ty).max(len)
        })
        .collect()
}

/// The gradient wavefront on a circle: a bright leading edge with a soft trail inward.
pub fn wavefront(p: &Painter, c: Pos2, r: f32, trail: f32, screen: Rect, strength: f32) {
    if r <= 1.0 || strength <= 0.0 {
        return;
    }
    const N: u32 = 120;
    let rings: [(f32, f32); 4] = [(-trail, 0.0), (-trail * 0.18, 0.5), (0.0, 0.75), (2.5, 0.0)];
    let mut m = Mesh::default();
    for (off, k) in rings {
        for i in 0..N {
            let q = c + Vec2::angled(i as f32 / N as f32 * TAU) * (r + off).max(0.0);
            m.colored_vertex(q, medusa(along(screen, 135.0, q)).gamma_multiply(k * strength));
        }
    }
    for ring in 0..3u32 {
        for i in 0..N {
            let j = (i + 1) % N;
            let (a, b) = (ring * N, (ring + 1) * N);
            m.add_triangle(a + i, a + j, b + i);
            m.add_triangle(a + j, b + j, b + i);
        }
    }
    p.add(EShape::mesh(m));
}

/// Four rounded corners of `rect`, each with legs `leg` long, as gradient strokes. With legs reaching the middle
/// of each side the corners join into the whole rounded outline: that is how the tile's outline splits into the
/// viewfinder's brackets.
pub fn corners(p: &Painter, rect: Rect, radius: f32, leg: f32, width: f32, color: impl Fn(Pos2) -> Color32) {
    let radius = radius.clamp(0.0, rect.width().min(rect.height()) / 2.0);
    let corners = [(rect.left_top(), vec2(1.0, 1.0)), (rect.right_top(), vec2(-1.0, 1.0)), (rect.right_bottom(), vec2(-1.0, -1.0)), (rect.left_bottom(), vec2(1.0, -1.0))];
    for (k, (corner, inward)) in corners.into_iter().enumerate() {
        let from = PI + k as f32 * FRAC_PI_2;
        let c = corner + inward * radius;
        let travel = |a: f32| vec2(-a.sin(), a.cos()); // direction of a clockwise arc at angle a
        let mut pts = paint::arc_points(c, radius.max(0.5), from, FRAC_PI_2);
        let (first, last) = (pts[0], pts[pts.len() - 1]);
        if leg > 0.5 {
            pts.insert(0, first - travel(from) * leg);
            pts.push(last + travel(from + FRAC_PI_2) * leg);
        }
        paint::color_line(p, &pts, width, &color);
    }
}

// ---------------------------------------------------------------- the pairing tile and the scanner

/// The scanner's viewfinder corner radius.
pub const VF_RADIUS: f32 = 28.0;
/// The pairing tile's corner radius for a tile `side` points wide.
pub fn tile_radius(side: f32) -> f32 {
    side * 0.27
}

/// How the tile reads at the moment: `ok` turns it the success green, `mark` traces the mark (0..1), `breathe`
/// is its glow's slow pulse.
#[derive(Clone, Copy, Debug, Default)]
pub struct Look {
    pub ok: f32,
    pub mark: f32,
    pub breathe: f32,
}

/// The pairing tile becoming the scanner's viewfinder. `tile` is the tile on the pair screen, `vf` the
/// viewfinder, `screen` the whole screen. Both screens draw from this one description: the pair screen at
/// `t = 0`, the scanner at every other `t`.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ScanMorph {
    pub tile: Rect,
    pub vf: Rect,
    pub screen: Rect,
}

/// The two halves of the mark's morph: `a` the mark becoming the finder squares, `b` the squares being absorbed
/// into the brackets. They overlap a little so the motion never stops.
pub fn phases(t: f32) -> (f32, f32) {
    (motion::ease_in_out(t / 0.55), motion::ease_in_out((t - 0.45) / 0.55))
}

impl ScanMorph {
    /// The tile's outline at `t`: from the tile to the viewfinder.
    pub fn frame(&self, t: f32) -> Shape {
        Shape::new(self.tile, tile_radius(self.tile.width())).lerp(&Shape::new(self.vf, VF_RADIUS), t.clamp(0.0, 1.0))
    }

    /// The opening in the middle where the camera shows: it grows from the frame's centre and fills the frame
    /// by 70 % of the way.
    pub fn iris(&self, t: f32) -> Shape {
        let f = self.frame(t);
        let k = motion::ease_out(t / 0.7);
        Shape::new(Rect::from_center_size(f.rect.center(), f.rect.size() * k), f.radius * k)
    }

    /// The wavefront behind which the scanner's surround is uncovered: centred on the frame, starting at its
    /// corners and passing the screen's far corner by 85 % of the way.
    pub fn front(&self, t: f32) -> (Pos2, f32) {
        let f = self.frame(t);
        let c = f.rect.center();
        let r0 = f.rect.size().length() / 2.0;
        let far = [self.screen.left_top(), self.screen.right_top(), self.screen.left_bottom(), self.screen.right_bottom()]
            .into_iter()
            .map(|q| q.distance(c))
            .fold(0.0, f32::max)
            + FRONT_TRAIL
            + 8.0;
        (c, r0 + (far - r0).max(0.0) * motion::ease_in_out(t / 0.85))
    }

    /// The brackets' legs: the whole half-side (one joined outline) until a quarter of the way, then the
    /// viewfinder's short legs.
    pub fn leg(&self, t: f32) -> f32 {
        let f = self.frame(t);
        let full = (f.rect.width() / 2.0 - f.radius).max(0.0);
        let short = (self.vf.width() * 0.14).clamp(18.0, 40.0);
        full + (short - full) * motion::ease_in_out((t - 0.2) / 0.8)
    }

    /// The tile (or the viewfinder, or anything between) at `t`: its body, the opening drawn by `iris`, the
    /// outline or brackets, and the mark or the finder squares.
    pub fn paint_tile(&self, p: &Painter, t: f32, look: Look, iris: impl FnOnce(&Painter, Shape)) {
        let t = t.clamp(0.0, 1.0);
        let f = self.frame(t);
        let (a, _) = phases(t);
        // the body: a surface tile with a soft gradient rim; it thins to a ring around the opening and is gone
        // once the opening fills the frame
        if t < 1.0 {
            let rim = (0.08 + 0.04 * look.breathe) * (1.0 - a);
            if rim > 0.0 {
                paint::gradient_glow(p, f.rect, f.radius, 10.0, rim);
            }
            paint::fill_outline(p, &f.outline(), |_| SURFACE);
        }
        let open = self.iris(t);
        if t > 0.0 && open.rect.width() > 0.5 {
            iris(p, open);
        }
        // the outline, splitting into the brackets
        let width = 1.3 + (4.0 - 1.3) * motion::ease_in_out(t);
        let strength = 0.6 + 0.4 * t;
        let ring = f.rect;
        corners(p, f.rect, f.radius, self.leg(t), width, |q| medusa(along(ring, 135.0, q)).lerp_to_gamma(OK, look.ok).gamma_multiply(strength));
        self.paint_mark(p, t, look);
    }

    /// The mark, the finder squares and the QR's scattered modules between them.
    fn paint_mark(&self, p: &Painter, t: f32, look: Look) {
        let f = self.frame(t);
        let (a, b) = phases(t);
        let side = f.rect.width();
        let mark_rect = f.rect.shrink(side * 0.17);
        let qr = lerp_rect(f.rect.shrink(side * 0.19), f.rect, b);
        let module = qr.width() / 21.0;
        let tile_side = self.tile.width();
        let mark_w = (tile_side / 60.0).max(1.1);
        let colour = |q: Pos2| medusa(along(f.rect, 135.0, q)).lerp_to_gamma(OK, look.ok);
        // the QR's scattered modules spill out of the mark's centre, hold, and shrink away into their places
        let grow = (a * (1.0 - b) * 1.4).min(1.0);
        if grow > 0.01 {
            for &(x, y) in &MODULES {
                let at = qr.min + vec2(x + 0.5, y + 0.5) * module;
                let c = mark_rect.center() + (at - mark_rect.center()) * a;
                let s = module * 0.82 * grow;
                paint::fill_outline(p, &paint::rounded_outline(Rect::from_center_size(c, vec2(s, s)), [s * 0.25; 4]), colour);
            }
        }
        for pair in pairs() {
            let corner = [qr.left_top(), qr.right_top(), qr.left_bottom()][pair.corner];
            let inward = [vec2(1.0, 1.0), vec2(-1.0, 1.0), vec2(1.0, -1.0)][pair.corner];
            let anchor = corner + inward * f.radius * 0.29;
            let traced = if look.mark >= 1.0 { N } else { (N as f32 * look.mark.max(0.0)).round() as usize };
            let mut pts: Vec<Pos2> = pair
                .src
                .iter()
                .zip(&pair.dst)
                .take(traced)
                .map(|(s, d)| {
                    let from = mark_rect.min + s.to_vec2() * mark_rect.width();
                    let cell = qr.min + d.to_vec2() * module;
                    let to = anchor + (cell - anchor) * (1.0 - b);
                    from + (to - from) * a
                })
                .collect();
            if look.mark >= 1.0 && pts.len() > 1 {
                pts.push(pts[0]); // closed
            }
            let w = (mark_w + (pair.width * module - mark_w) * a) * (1.0 - b);
            if pts.len() < 2 || w < 0.15 {
                continue;
            }
            if a < 1.0 {
                // the mark's own soft glow stroke, tightening as it turns into a square
                paint::color_line(p, &pts, w * (3.5 - 2.5 * a), |q| colour(q).gamma_multiply(0.10 * (1.0 - a)));
            }
            paint::color_line(p, &pts, w, colour);
        }
    }
}

/// How far behind the wavefront its glow trails, in points.
pub const FRONT_TRAIL: f32 = 70.0;

/// Points per outline in the mark-to-finder morph.
const N: usize = 160;

/// One outline of the mark paired with one outline of a finder square: `src` in the mark's unit square, `dst` in
/// QR modules (21 to a side), `corner` the finder it belongs to (top left, top right, bottom left) and `width` its
/// stroke in modules.
struct Pair {
    src: Vec<Pos2>,
    dst: Vec<Pos2>,
    corner: usize,
    width: f32,
}

/// A few data modules of a QR code, away from the finders (module coordinates).
const MODULES: [(f32, f32); 16] = [
    (8.0, 1.0),
    (10.0, 3.0),
    (9.0, 5.0),
    (12.0, 2.0),
    (8.0, 9.0),
    (10.0, 8.0),
    (12.0, 10.0),
    (15.0, 9.0),
    (17.0, 11.0),
    (19.0, 8.0),
    (9.0, 13.0),
    (11.0, 15.0),
    (13.0, 12.0),
    (16.0, 15.0),
    (18.0, 17.0),
    (12.0, 19.0),
];

/// `n` points evenly spaced along a closed outline.
pub fn resample(path: &[Pos2], n: usize) -> Vec<Pos2> {
    let mut pts: Vec<Pos2> = path.to_vec();
    if pts.first() != pts.last()
        && let Some(&first) = pts.first()
    {
        pts.push(first);
    }
    let total: f32 = pts.windows(2).map(|w| w[0].distance(w[1])).sum();
    if total <= 0.0 {
        return vec![pts.first().copied().unwrap_or(Pos2::ZERO); n];
    }
    let mut out = Vec::with_capacity(n);
    let (mut seg, mut walked) = (0usize, 0.0f32);
    for i in 0..n {
        let want = total * i as f32 / n as f32;
        while seg + 1 < pts.len() - 1 && walked + pts[seg].distance(pts[seg + 1]) < want {
            walked += pts[seg].distance(pts[seg + 1]);
            seg += 1;
        }
        let len = pts[seg].distance(pts[seg + 1]).max(1e-6);
        out.push(pts[seg] + (pts[seg + 1] - pts[seg]) * ((want - walked) / len).clamp(0.0, 1.0));
    }
    out
}

fn signed_area(pts: &[Pos2]) -> f32 {
    let n = pts.len();
    (0..n).map(|i| pts[i].x * pts[(i + 1) % n].y - pts[(i + 1) % n].x * pts[i].y).sum::<f32>() / 2.0
}

/// The mark's five outlines matched to the six finder outlines: each pair runs the same way round and starts at
/// the points closest to each other, so the morph untwists rather than crossing over itself.
fn pairs() -> &'static [Pair] {
    static PAIRS: OnceLock<Vec<Pair>> = OnceLock::new();
    PAIRS.get_or_init(|| {
        let mark = motion::mark();
        let finder = |corner: usize, inner: bool| {
            let o = [vec2(0.0, 0.0), vec2(14.0, 0.0), vec2(0.0, 14.0)][corner];
            let (rect, r) = if inner { (Rect::from_min_max(pos2(2.75, 2.75), pos2(4.25, 4.25)), 0.35) } else { (Rect::from_min_max(pos2(0.5, 0.5), pos2(6.5, 6.5)), 1.3) };
            resample(&paint::rounded_outline(rect.translate(o), [r; 4]), N)
        };
        // left snake to the top-left finder, right snake to the top right, the small snake to the bottom left;
        // the eye and the dot become the inner squares
        let plan = [(3, 0, false), (0, 1, false), (1, 2, false), (4, 0, true), (2, 1, true), (2, 2, true)];
        plan.iter()
            .map(|&(m, corner, inner)| {
                let dst = finder(corner, inner);
                let mut src = resample(&mark[m.min(mark.len() - 1)], N);
                if signed_area(&src).signum() != signed_area(&dst).signum() {
                    src.reverse();
                }
                // in a shared unit square, start where the two outlines are closest
                let unit = |q: &Pos2| q.to_vec2() / 21.0;
                let best = (0..N)
                    .min_by(|&x, &y| {
                        let cost = |o: usize| (0..N).map(|i| (src[(i + o) % N].to_vec2() - unit(&dst[i])).length_sq()).sum::<f32>();
                        cost(x).total_cmp(&cost(y))
                    })
                    .unwrap_or(0);
                src.rotate_left(best);
                Pair { src, dst, corner, width: if inner { 1.5 } else { 1.0 } }
            })
            .collect()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn geo() -> ScanMorph {
        let screen = Rect::from_min_size(Pos2::ZERO, vec2(400.0, 800.0));
        ScanMorph { tile: Rect::from_center_size(pos2(200.0, 190.0), vec2(96.0, 96.0)), vf: Rect::from_center_size(pos2(200.0, 330.0), vec2(296.0, 296.0)), screen }
    }

    #[test]
    fn the_tile_grows_into_the_viewfinder_and_its_outline_splits_into_brackets() {
        let g = geo();
        assert_eq!(g.frame(0.0), Shape::new(g.tile, tile_radius(96.0)));
        assert_eq!(g.frame(1.0), Shape::new(g.vf, VF_RADIUS));
        let mid = g.frame(0.5);
        assert!(mid.rect.width() > 96.0 && mid.rect.width() < 296.0, "between the two: {mid:?}");
        assert!((g.leg(0.0) - (48.0 - tile_radius(96.0))).abs() < 1e-3, "at rest the corners join into one outline");
        assert!((g.leg(1.0) - (296.0f32 * 0.14).clamp(18.0, 40.0)).abs() < 1e-3, "and end as the short brackets");
        // the camera opens from the centre; the surround is uncovered from the frame outward past every corner
        assert_eq!(g.iris(0.0).rect.width(), 0.0);
        assert_eq!(g.iris(1.0), g.frame(1.0));
        let (c, r) = g.front(1.0);
        assert!(g.screen.left_top().distance(c) < r && g.screen.right_bottom().distance(c) < r);
        let (_, r0) = g.front(0.0);
        assert!((r0 - g.tile.size().length() / 2.0).abs() < 1e-3, "the wavefront starts at the tile's corners");
    }

    #[test]
    fn the_mark_and_the_finder_squares_have_matching_outlines() {
        let p = pairs();
        assert_eq!(p.len(), 6, "three finders, each a ring and a centre");
        for pair in p {
            assert_eq!((pair.src.len(), pair.dst.len()), (N, N));
            assert!(pair.src.iter().all(|q| (-0.01..=1.01).contains(&q.x) && (-0.01..=1.01).contains(&q.y)));
            assert!(pair.dst.iter().all(|q| (0.0..=21.0).contains(&q.x) && (0.0..=21.0).contains(&q.y)));
        }
        let (a, b) = phases(0.5);
        assert!(a > 0.95 && b < 0.05, "half way it reads as the QR's finder squares: {a} {b}");
    }

    #[test]
    fn a_circle_mask_reveals_rows_as_the_wavefront_reaches_them() {
        let row = Rect::from_min_max(pos2(0.0, 90.0), pos2(400.0, 110.0));
        assert!(circle_clip(pos2(200.0, 300.0), 150.0, row).width() <= 0.0, "not reached");
        let part = circle_clip(pos2(200.0, 300.0), 250.0, row);
        assert!(part.width() > 0.0 && part.width() < 400.0, "partly: {part:?}");
        assert_eq!(circle_clip(pos2(200.0, 300.0), 2000.0, row), row, "all of it");
    }

    #[test]
    fn a_grown_screen_starts_as_its_card_and_ends_full_size() {
        let card = Shape::new(Rect::from_min_size(pos2(20.0, 400.0), vec2(360.0, 80.0)), 16.0);
        let full = Shape::new(Rect::from_min_size(Pos2::ZERO, vec2(400.0, 800.0)), 0.0);
        let g = Grow { from: card, to: full };
        assert_eq!(g.at(0.0), card);
        assert_eq!(g.at(1.0), full);
        assert_eq!(g.content(1.0), TSTransform::IDENTITY);
        let t0 = g.content(0.0);
        assert!((t0 * full.rect.center()).distance(card.rect.center()) < 1e-3, "content starts centred on the card");
    }

    #[test]
    fn the_container_is_opaque_and_uncovers_its_card_gradually() {
        let see_through = Color32::from_rgba_premultiplied(10, 20, 10, 120);
        for k in [0.0, 0.3, 0.7, 1.0] {
            assert_eq!(blend(see_through, see_through, k).a(), 255, "never see-through at {k}");
        }
        let card = Shape::new(Rect::from_min_size(pos2(20.0, 400.0), vec2(360.0, 80.0)), 16.0);
        let g = Grow { from: card, to: Shape::new(Rect::from_min_size(Pos2::ZERO, vec2(400.0, 800.0)), 0.0) };
        assert_eq!(g.iris(0.0).rect.width(), 0.0, "at rest the card itself shows");
        assert_eq!(g.iris(0.3).rect, card.rect, "covered a third of the way in");
        assert!(g.reveal(0.05).width() <= 0.0, "the content is masked, not faded, at the start");
        assert_eq!(g.reveal(1.0), g.at(1.0).rect);
        // the outlines match point for point whatever the shapes
        assert_eq!(card.ring().len(), g.to.ring().len());
    }
}
