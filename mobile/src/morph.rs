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
use crate::theme::{ACCENT, MARK, OK, SURFACE};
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
    /// Where the content is held while it grows: `None` keeps its middle in the container's middle (a screen
    /// whose content sits in the middle); `Some(lead)` holds the content's top, just under the bar (`lead`
    /// points down), at the container's top edge, so a page or a run shows its first rows from the first frame
    /// instead of an empty middle.
    pub pin: Option<f32>,
    /// Room left above the held content at the start, shrinking to none at the end: where the title of the card
    /// it grew out of rides along the container's top (a run's goal flying to the bar).
    pub head: f32,
}

impl Grow {
    pub fn new(from: Shape, to: Shape) -> Self {
        Grow { from, to, pin: None, head: 0.0 }
    }

    /// The same, holding the content's top `lead` points down at the container's top edge.
    pub fn pinned(self, lead: f32) -> Self {
        Grow { pin: Some(lead), ..self }
    }

    /// The same, with `head` points of room over the held content at the start (none at the end).
    #[cfg(test)]
    pub fn headed(self, head: f32) -> Self {
        Grow { head, ..self }
    }

    /// The container at `t` (0 = the shape it came from, 1 = full size).
    pub fn at(&self, t: f32) -> Shape {
        let t = t.clamp(0.0, 1.0);
        let mut s = self.from.lerp(&self.to, t);
        if self.pin.is_some() && self.head == 0.0 {
            // a page held at its top leads with that edge: it reaches the bar early, so the screen under it is
            // never left as a sliver between the bar and the container (one with a card's title riding its top
            // keeps that edge in step with the rest, so the title lands back on the card's own)
            let k = 1.0 - (1.0 - t) * (1.0 - t);
            s.rect.min.y = self.from.rect.top() + (self.to.rect.top() - self.from.rect.top()) * k;
        }
        s
    }

    /// How the incoming content (laid out for `to`) is placed at `t`: scaled about the container's centre, from
    /// a size near the origin's (never below 55 %) up to its own, so it grows with the container.
    pub fn content(&self, t: f32) -> TSTransform {
        let t = t.clamp(0.0, 1.0);
        let s0 = (self.from.rect.width() / self.to.rect.width().max(1.0)).clamp(0.55, 1.0);
        let s = s0 + (1.0 - s0) * t;
        let box_ = self.at(t).rect;
        match self.pin {
            None => {
                let c = box_.center();
                TSTransform::new(c.to_vec2() - self.to.rect.center().to_vec2() * s, s)
            }
            Some(lead) => {
                // the content point held at the container's top: `lead` down at first, the very top at the end
                let held = pos2(self.to.rect.center().x, self.to.rect.top() + lead * (1.0 - t));
                let at = pos2(box_.center().x, box_.top() + self.head * (1.0 - t));
                TSTransform::new(at.to_vec2() - held.to_vec2() * s, s)
            }
        }
    }

    /// Where the content held at its top starts (in its own layout): just under the bar. What is above it lies
    /// under the bar at rest, so it is never shown in the container either.
    pub fn first_row(&self) -> Option<f32> {
        self.pin.map(|lead| self.to.rect.top() + lead)
    }

    /// The opening the container's fill and its content spread through: it opens out of the middle of the shape
    /// the container came from and reaches the container's own edges 35 % of the way. Until it has passed over
    /// that shape (the card, the tile), the part of the shape outside it still shows, uncut, so neither end of the
    /// transition jumps and the card's own words never sit under the incoming content.
    pub fn iris(&self, t: f32) -> Shape {
        let s = self.at(t);
        if !self.opens(&s) {
            return s;
        }
        let k = motion::ease(t / IRIS);
        let dot = Shape::new(Rect::from_center_size(self.from.rect.center(), Vec2::ZERO), 0.0);
        dot.lerp(&s, k)
    }

    /// Where the incoming content shows at `t` (a mask, not a fade): a window opening from the container's
    /// middle, from 5 % of the way to 55 %.
    pub fn reveal(&self, t: f32) -> Rect {
        let s = self.at(t);
        let k = motion::ease((t - 0.05) / 0.5);
        Rect::from_center_size(s.rect.center(), s.rect.size() * k)
    }

    /// Whether the container at `s` opens over its origin rather than covering it at once: not when it does not
    /// hold it, nor when the origin's title rides its top (a run out of its card: the card's lines would show
    /// beside the run's, so the container covers the card and stands in for it).
    fn opens(&self, s: &Shape) -> bool {
        self.head == 0.0 && s.rect.expand(0.5).contains_rect(self.from.rect)
    }

    /// Fills the container: the origin's colour blending into the background (`ground`) as it grows. Opaque.
    /// When the container holds the shape it came from (a card growing into a screen), the fill spreads around
    /// that shape and through it from its middle, instead of covering it at once.
    pub fn fill(&self, p: &Painter, t: f32, from_color: Color32, ground: impl Fn(Pos2) -> Color32) {
        self.fill_open(p, t, from_color, ground, 0.0);
    }

    /// The same, with the shape it came from showing through a hole `hole` of the way open (0..1, from that
    /// shape's middle to its edges): a container that stands in for its card while it shrinks back (its content
    /// already gone) lets the card come through it as it lands, instead of the card's lines appearing at once.
    pub fn fill_open(&self, p: &Painter, t: f32, from_color: Color32, ground: impl Fn(Pos2) -> Color32, hole: f32) {
        let s = self.at(t);
        let k = motion::ease(t);
        let col = |q: Pos2| blend(from_color, ground(q), k);
        let hole = hole.clamp(0.0, 1.0);
        if hole > 0.0 && !self.opens(&s) && s.rect.expand(0.5).contains_rect(self.from.rect) {
            let dot = Shape::new(Rect::from_center_size(self.from.rect.center(), Vec2::ZERO), 0.0);
            let open = dot.lerp(&self.from, motion::ease(hole));
            band(p, &open.ring(), &s.ring(), 6, None, &col);
            return;
        }
        if self.opens(&s) && t < IRIS {
            band(p, &self.from.ring(), &s.ring(), 6, None, &col);
            let iris = self.iris(t);
            if iris.rect.width() > 0.5 && iris.rect.height() > 0.5 {
                fan(p, &iris.ring(), None, &col);
            }
        } else {
            paint::fill_outline(p, &s.outline(), col);
        }
        // no outline: a drawn edge made the container read as a box laid over the screen
    }
}

/// A tab's page and its button in the tab bar as one shape: at 0 the page is its button (the pill, or the round
/// Desktop button), at 1 it is the whole page. A tab switch runs two of these at once: the page being left shrinks
/// into its own button while the tapped tab's page grows out of its button, each with its live content scaled
/// inside it (filling its width, its first rows held at its top), so the shape is never an empty box. Nothing
/// fades: the shape's corners, size and colour change, and the content inside moves and scales with it.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct TabMorph {
    /// The tab's button.
    pub tab: Shape,
    /// The page at rest (the whole screen).
    pub page: Rect,
    /// How far down the page its first row sits (just under the header): it is held at the shape's top.
    pub lead: f32,
    /// 0: the page grows out of `tab` (a page opened from the header). ±1: a switch between tab buttons, where the
    /// page slides in whole from that side (+1 the right) and the page left slides out the other way, side by side.
    pub slide: f32,
}

/// The corner radius a tab's shape passes through on its way between its button and the page: a card's.
pub const TAB_MORPH_R: f32 = 30.0;

impl TabMorph {
    /// The shape at `t` (0 the button, 1 the page). Its top edge leads (it rises out of the tab bar first and
    /// lands softly under the header), the other edges follow evenly; its corners go from the button's round
    /// ends to a card's and square off onto the page's edges over the last stretch.
    pub fn at(&self, t: f32) -> Shape {
        let t = t.clamp(0.0, 1.0);
        if self.slide != 0.0 {
            return Shape::new(self.page.translate(vec2(self.slide * (1.0 - t) * self.page.width(), 0.0)), 0.0);
        }
        let (a, b) = (self.tab.rect, self.page);
        let lead = t + 0.5 * t * (1.0 - t); // the top leads a little, without a jump
        let mix = |p: f32, q: f32, k: f32| p + (q - p) * k;
        let rect = Rect::from_min_max(pos2(mix(a.left(), b.left(), t), mix(a.top(), b.top(), lead)), pos2(mix(a.right(), b.right(), t), mix(a.bottom(), b.bottom(), t)));
        let square = 1.0 - motion::ease((t - 0.7) / 0.3);
        let r = mix(self.tab.radius, TAB_MORPH_R, motion::ease(t / 0.6)) * square;
        Shape::new(rect, r.clamp(0.0, rect.width().min(rect.height()) / 2.0))
    }

    /// The content's scale at `t`: the shape's width over the page's, so the page always fills it side to side.
    pub fn scale(&self, t: f32) -> f32 {
        (self.at(t).rect.width() / self.page.width().max(1.0)).clamp(0.05, 1.0)
    }

    /// How the page's content (laid out for the whole screen) is placed at `t`: scaled to the shape's width,
    /// centred on it, its first row (`lead` down at first, the very top at the end) held at the shape's top.
    pub fn content(&self, t: f32) -> TSTransform {
        let s = self.scale(t);
        let shape = self.at(t).rect;
        let held = pos2(self.page.center().x, self.first_row(t));
        let at = pos2(shape.center().x, shape.top());
        TSTransform::new(at.to_vec2() - held.to_vec2() * s, s)
    }

    /// Where the content shows, on screen: inside the shape, kept off its round corners (an inset of 0.3 of the
    /// radius stays inside the rounded outline), so nothing of the page pokes out of the shape.
    pub fn window(&self, t: f32) -> Rect {
        let s = self.at(t);
        s.rect.shrink(s.radius * 0.3)
    }

    /// The top of what shows of the content, in its own layout: its first row while it is small (what lies under
    /// the header at rest never rides in the shape), the very top once it is the page.
    pub fn first_row(&self, t: f32) -> f32 {
        if self.slide != 0.0 {
            return self.page.top();
        }
        self.page.top() + self.lead * (1.0 - t.clamp(0.0, 1.0))
    }

    /// The shape's colour at `t`: the tab button's colour while it is small, turning into the background as it
    /// becomes the page (opaque all the way). It keeps the button's colour longer than an even blend would, so
    /// the shape reads as a shape over the page under it while it moves, and is the background when it lands.
    pub fn fill(&self, t: f32, button: Color32, ground: Color32) -> Color32 {
        if self.slide != 0.0 {
            return ground;
        }
        blend(button, ground, t.clamp(0.0, 1.0).powi(2))
    }

    /// Paints the shape at `t`, with a soft shadow under it while it is in flight (none at either end).
    pub fn paint(&self, p: &Painter, t: f32, button: Color32, ground: impl Fn(Pos2) -> Color32) {
        let t = t.clamp(0.0, 1.0);
        let s = self.at(t);
        if s.rect.width() < 0.5 || s.rect.height() < 0.5 {
            return;
        }
        let lift = 4.0 * t * (1.0 - t);
        if lift > 0.01 && self.slide == 0.0 {
            paint::shadow(p, s.rect, s.radius, 24.0, 0.5 * lift);
        }
        paint::fill_outline(p, &s.outline(), |q| self.fill(t, button, ground(q)));
    }
}

/// How far into a grow its opening reaches the container's edges.
pub const IRIS: f32 = 0.35;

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

/// Four rounded corners of `rect`, each with legs `leg` long, as strokes coloured per point. With legs reaching the middle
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

/// How the tile reads at the moment: `ok` turns its outline the success green, `mark` traces the mark (0..1).
#[derive(Clone, Copy, Debug, Default)]
pub struct Look {
    pub ok: f32,
    pub mark: f32,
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
/// into the brackets. The second starts at full speed as the first lands, so the motion never stops.
pub fn phases(t: f32) -> (f32, f32) {
    (motion::ease(t / 0.52), motion::ease((t - 0.5) / 0.5))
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
        let k = motion::ease(t / 0.7);
        Shape::new(Rect::from_center_size(f.rect.center(), f.rect.size() * k), f.radius * k)
    }

    /// The wavefront behind which the scanner's surround is uncovered: centred on the frame, starting inside it
    /// (so at rest no ring of the dim surround is left around the tile: it would vanish in one frame as the
    /// scanner lands back in the tile) and passing the screen's far corner by 85 % of the way.
    pub fn front(&self, t: f32) -> (Pos2, f32) {
        let f = self.frame(t);
        let c = f.rect.center();
        let r0 = f.rect.width().min(f.rect.height()) / 2.0 - 1.0;
        let far = [self.screen.left_top(), self.screen.right_top(), self.screen.left_bottom(), self.screen.right_bottom()]
            .into_iter()
            .map(|q| q.distance(c))
            .fold(0.0, f32::max)
            + FRONT_TRAIL
            + 8.0;
        (c, r0 + (far - r0).max(0.0) * motion::ease(t / 0.85))
    }

    /// The brackets' legs: the whole half-side (one joined outline) until a quarter of the way, then the
    /// viewfinder's short legs.
    pub fn leg(&self, t: f32) -> f32 {
        let f = self.frame(t);
        let full = (f.rect.width() / 2.0 - f.radius).max(0.0);
        let short = (self.vf.width() * 0.14).clamp(18.0, 40.0);
        full + (short - full) * motion::ease((t - 0.2) / 0.8)
    }

    /// The tile (or the viewfinder, or anything between) at `t`: its body, the opening drawn by `iris`, the
    /// outline or brackets, and the mark or the finder squares.
    pub fn paint_tile(&self, p: &Painter, t: f32, look: Look, iris: impl FnOnce(&Painter, Shape)) {
        let t = t.clamp(0.0, 1.0);
        let f = self.frame(t);
        // the body: a surface tile (no glow around it: the mark is monochrome); it is a ring around the opening
        // and gone once the opening fills the frame
        if t < 1.0 {
            paint::fill_outline(p, &f.outline(), |_| SURFACE);
        }
        let open = self.iris(t);
        if t > 0.0 && open.rect.width() > 0.5 {
            iris(p, open);
        }
        // the outline, splitting into the brackets
        let width = 1.3 + (4.0 - 1.3) * motion::ease(t);
        let strength = 0.6 + 0.4 * t;
        // one flat accent, at rest and in motion (the tile, the brackets): no gradient on the outline
        let color = ACCENT.lerp_to_gamma(OK, look.ok).gamma_multiply(strength);
        corners(p, f.rect, f.radius, self.leg(t), width, |_| color);
        self.paint_mark(p, t, look);
    }

    /// The mark, the finder squares and the QR's scattered modules between them. Every frame of it is made of
    /// clean shapes: the mark undraws along its own strokes while the finder squares draw themselves in at their
    /// places (the way the paired check replaces the mark), the data modules pop up in place, and then the
    /// squares are absorbed into the brackets. No outline is ever bent between two shapes.
    pub(crate) fn paint_mark(&self, p: &Painter, t: f32, look: Look) {
        let f = self.frame(t);
        let (a, b) = phases(t);
        let side = f.rect.width();
        let qr = lerp_rect(f.rect.shrink(side * 0.19), f.rect, b);
        let module = qr.width() / 21.0;
        // the mark and the QR it becomes are monochrome, like the launcher icon: no hue, no glow
        let colour = |_: Pos2| MARK;
        // the mark goes in the first part, the squares come in over the second (they overlap a little)
        let draw = motion::ease((a - 0.35) / 0.65);
        // the QR's data modules pop up in place once the squares are coming, and shrink away into the brackets
        let grow = (draw * (1.0 - b) * 1.4).min(1.0);
        if grow > 0.01 {
            for (i, &(x, y)) in MODULES.iter().enumerate() {
                let at = qr.min + vec2(x + 0.5, y + 0.5) * module;
                let pop = ((grow * 1.6) - i as f32 * 0.04).clamp(0.0, 1.0);
                let s = module * 0.82 * pop;
                if s > 0.2 {
                    paint::fill_outline(p, &paint::rounded_outline(Rect::from_center_size(at, vec2(s, s)), [s * 0.25; 4]), colour);
                }
            }
        }
        for line in self.mark_lines(t, look) {
            paint::color_line(p, &line.pts, line.width, colour);
        }
    }

    /// The strokes of the mark and of the finder squares at `t`: each one a stretch of the mark's own outline or
    /// of a square's own outline (moved and scaled whole, never bent between the two).
    pub fn mark_lines(&self, t: f32, look: Look) -> Vec<MarkLine> {
        let f = self.frame(t);
        let (a, b) = phases(t);
        let side = f.rect.width();
        let mark_rect = f.rect.shrink(side * 0.17);
        let qr = lerp_rect(f.rect.shrink(side * 0.19), f.rect, b);
        let module = qr.width() / 21.0;
        let mark_w = (self.tile.width() / 60.0).max(1.1);
        let keep = 1.0 - motion::ease(a / 0.6);
        let draw = motion::ease((a - 0.35) / 0.65);
        let traced = if look.mark >= 1.0 { 1.0 } else { look.mark.max(0.0) };
        let take = |n: f32| if n >= 1.0 { N } else { (N as f32 * n).round() as usize };
        let mut out = Vec::new();
        let mut drawn = [false; 8];
        for pair in pairs() {
            // the mark: each of its strokes once (one stroke feeds two inner squares), shortening from its end
            let shown = traced * keep;
            if shown > 0.0 && !std::mem::replace(&mut drawn[pair.mark.min(7)], true) {
                let mut pts: Vec<Pos2> = pair.src.iter().take(take(shown)).map(|s| mark_rect.min + s.to_vec2() * mark_rect.width()).collect();
                if shown >= 1.0 && pts.len() > 1 {
                    pts.push(pts[0]); // closed
                }
                if pts.len() > 1 {
                    out.push(MarkLine { pts, width: mark_w, glow: true });
                }
            }
            // the finder square: drawn in along its own outline, then drawn into its bracket's corner
            let w = pair.width * module * (1.0 - b);
            if draw > 0.0 && w >= 0.15 {
                let corner = [qr.left_top(), qr.right_top(), qr.left_bottom()][pair.corner];
                let inward = [vec2(1.0, 1.0), vec2(-1.0, 1.0), vec2(1.0, -1.0)][pair.corner];
                let anchor = corner + inward * f.radius * 0.29;
                let mut pts: Vec<Pos2> = pair.dst.iter().take(take(draw)).map(|d| anchor + (qr.min + d.to_vec2() * module - anchor) * (1.0 - b)).collect();
                if draw >= 1.0 && pts.len() > 1 {
                    pts.push(pts[0]);
                }
                if pts.len() > 1 {
                    out.push(MarkLine { pts, width: w, glow: false });
                }
            }
        }
        out
    }
}

/// One stroke of the tile's mark or of a finder square.
pub struct MarkLine {
    pub pts: Vec<Pos2>,
    pub width: f32,
    /// A stroke of the mark itself (not of a finder square).
    #[cfg_attr(not(test), allow(dead_code))]
    pub glow: bool,
}

/// How far behind the wavefront its glow trails, in points.
pub const FRONT_TRAIL: f32 = 70.0;

/// Points per outline in the mark-to-finder morph.
const N: usize = 160;

/// One outline of the mark paired with one outline of a finder square: `src` in the mark's unit square, `dst` in
/// QR modules (21 to a side), `corner` the finder it belongs to (top left, top right, bottom left) and `width` its
/// stroke in modules.
struct Pair {
    /// Which of the mark's strokes `src` is.
    mark: usize,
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
                Pair { mark: m, src, dst, corner, width: if inner { 1.5 } else { 1.0 } }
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
        let (c0, r0) = g.front(0.0);
        assert!(r0 < g.tile.width() / 2.0, "the wavefront starts inside the tile");
        // so at rest the dim surround between the tile and the front is nothing at all
        let inner = resample(&g.frame(0.0).outline(), 240);
        let outer = rays_to_circle(&inner, c0, r0, g.screen.expand(2000.0));
        assert!(inner.iter().zip(&outer).all(|(a, b)| a.distance(*b) < 1e-3), "no ring of the surround is left around the tile");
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
        let g = Grow::new(card, full);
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
        let g = Grow::new(card, Shape::new(Rect::from_min_size(Pos2::ZERO, vec2(400.0, 800.0)), 0.0));
        assert_eq!(g.iris(0.0).rect.width(), 0.0, "at rest the card itself shows");
        assert!(g.iris(IRIS).rect.contains_rect(card.rect), "covered by the time the iris has opened");
        assert_eq!(g.iris(IRIS), g.at(IRIS), "and the opening is the whole container from then on");
        assert!(g.reveal(0.05).width() <= 0.0, "the content is masked, not faded, at the start");
        assert_eq!(g.reveal(1.0), g.at(1.0).rect);
        // the outlines match point for point whatever the shapes
        assert_eq!(card.ring().len(), g.to.ring().len());
    }

    #[test]
    fn a_page_grows_with_its_first_rows_in_view_from_the_first_frame() {
        // a page grown out of a row showed as a box, empty while its middle (blank on a list) was in view
        let row = Shape::new(Rect::from_min_size(pos2(16.0, 520.0), vec2(368.0, 52.0)), 16.0);
        let full = Shape::new(Rect::from_min_size(Pos2::ZERO, vec2(400.0, 800.0)), 0.0);
        let lead = 92.0;
        let g = Grow::new(row, full).pinned(lead);
        assert_eq!(g.content(1.0), TSTransform::IDENTITY, "it lands exactly in place");
        for t in [0.0, 0.1, 0.25, 0.5, 0.75, 0.9] {
            let tf = g.content(t);
            let box_ = g.at(t).rect;
            // the page's first row (just under the bar) is at the container's top edge, inside it
            let first = tf * pos2(200.0, lead * (1.0 - t));
            assert!((first.y - box_.top()).abs() < 1e-3 && box_.x_range().contains(first.x), "at {t}: {first:?} in {box_:?}");
            let row_below = tf * pos2(200.0, lead + 40.0);
            assert!(box_.contains(row_below) || t < 0.05, "at {t} the first rows show inside the container");
        }
        // the container leads with its top edge, so no sliver of the screen under it stays below the bar
        assert!(g.at(0.5).rect.top() < g.from.rect.top() * 0.3);
    }

    #[test]
    fn a_run_grows_out_of_its_card_as_that_card_with_its_title_on_top() {
        // the run shrinking back into its card showed its rows over the card's own lines and the flying goal
        // over the run's rows; the container now covers the card from the first frame and keeps room over the
        // run's rows for the goal, in step with the card's edges so it lands back on the card's title
        let card = Shape::new(Rect::from_min_size(pos2(20.0, 360.0), vec2(352.0, 72.0)), 16.0);
        let full = Shape::new(Rect::from_min_size(Pos2::ZERO, vec2(392.0, 800.0)), 0.0);
        let (lead, head) = (60.0, 47.0);
        let g = Grow::new(card, full).pinned(lead).headed(head);
        assert_eq!(g.at(0.0), card);
        assert_eq!(g.at(1.0), full);
        assert_eq!(g.content(1.0), TSTransform::IDENTITY);
        for i in 0..=20 {
            let t = i as f32 / 20.0;
            assert_eq!(g.iris(t), g.at(t), "at {t} the card never shows beside the run's rows");
            assert_eq!(g.at(t), card.lerp(&full, t), "at {t} the edges move together");
            let first = g.content(t) * pos2(196.0, g.first_row().unwrap());
            let room = head * (1.0 - t);
            assert!(first.y >= g.at(t).rect.top() + room - 1e-3, "at {t} the first row is under the room for the title");
        }
        let first = g.content(0.0) * pos2(196.0, lead);
        assert!((first.y - (card.rect.top() + head)).abs() < 1e-3, "at rest the run's rows start under the card's title");
    }

    #[test]
    fn the_mark_turns_into_the_finder_squares_through_clean_shapes_only() {
        // half way the mark's outlines were bent toward the squares: a broken, distorted mark
        let g = geo();
        let look = Look { ok: 0.0, mark: 1.0 };
        for i in 0..=40 {
            let t = i as f32 / 40.0;
            let f = g.frame(t);
            let (_, b) = phases(t);
            let mark_rect = f.rect.shrink(f.rect.width() * 0.17);
            let qr = lerp_rect(f.rect.shrink(f.rect.width() * 0.19), f.rect, b);
            let module = qr.width() / 21.0;
            for line in g.mark_lines(t, look) {
                let on_mark = |q: &Pos2| pairs().iter().any(|p| p.src.iter().any(|s| (mark_rect.min + s.to_vec2() * mark_rect.width()).distance(*q) < 1e-3));
                let on_square = |q: &Pos2| {
                    pairs().iter().any(|p| {
                        let corner = [qr.left_top(), qr.right_top(), qr.left_bottom()][p.corner];
                        let inward = [vec2(1.0, 1.0), vec2(-1.0, 1.0), vec2(1.0, -1.0)][p.corner];
                        let anchor = corner + inward * f.radius * 0.29;
                        p.dst.iter().any(|d| (anchor + (qr.min + d.to_vec2() * module - anchor) * (1.0 - b)).distance(*q) < 1e-3)
                    })
                };
                let ok = if line.glow { line.pts.iter().all(on_mark) } else { line.pts.iter().all(on_square) };
                assert!(ok, "at {t} every stroke is a stretch of the mark or of a square, never a blend");
            }
        }
        // the ends: the whole mark at rest, the squares (then the brackets alone) at the far end
        assert!(g.mark_lines(0.0, look).iter().all(|l| l.glow));
        assert!(g.mark_lines(0.5, look).iter().all(|l| !l.glow), "half way it reads as the finder squares");
    }

    fn tab_morph() -> TabMorph {
        let button = Rect::from_center_size(pos2(140.0, 860.0), vec2(80.0, 46.0));
        TabMorph { tab: Shape::new(button, 23.0), page: Rect::from_min_size(Pos2::ZERO, vec2(412.0, 915.0)), lead: 70.0, slide: 0.0 }
    }

    #[test]
    fn a_tab_page_is_its_button_at_rest_and_the_whole_page_once_open() {
        let m = tab_morph();
        assert_eq!(m.at(0.0), m.tab, "shut, the page is its button: the pill, round ends and all");
        let open = m.at(1.0);
        assert_eq!((open.rect, open.radius), (m.page, 0.0), "open, it is the page, square onto the screen's edges");
        assert_eq!(m.content(1.0), TSTransform::IDENTITY, "and the content sits where it is laid out");
        assert_eq!(m.first_row(1.0), m.page.top());
        assert_eq!(m.first_row(0.0), m.page.top() + m.lead, "small, its first rows ride at the top, not the header's band");
        assert_eq!(m.fill(1.0, Color32::WHITE, Color32::BLACK), Color32::BLACK, "it lands as the background");
        assert_eq!(m.fill(0.0, Color32::WHITE, Color32::BLACK), Color32::WHITE, "it starts as the button");
    }

    #[test]
    fn a_tab_page_grows_steadily_with_its_content_filling_it_and_never_outside_it() {
        let m = tab_morph();
        let mut last = m.at(0.0);
        for i in 1..=60 {
            let t = i as f32 / 60.0;
            let s = m.at(t);
            assert!(s.rect.width() >= last.rect.width() && s.rect.height() >= last.rect.height(), "it only grows on the way out: {t}");
            assert!(s.rect.top() <= last.rect.top() + 1e-3, "its top edge only rises: {t}");
            assert!(s.radius <= s.rect.width().min(s.rect.height()) / 2.0 + 1e-3, "its corners fit it: {t}");
            // the content fills the shape side to side, its first row at the shape's top
            let c = m.content(t);
            let left = c * pos2(m.page.left(), m.first_row(t));
            let right = c * pos2(m.page.right(), m.first_row(t));
            assert!((left.x - s.rect.left()).abs() < 0.5 && (right.x - s.rect.right()).abs() < 0.5, "content as wide as the shape: {t}");
            assert!((left.y - s.rect.top()).abs() < 0.5, "first row held at the shape's top: {t}");
            // what shows of it stays inside the rounded outline
            let w = m.window(t);
            assert!(s.rect.contains_rect(w));
            let centre = s.rect.min + vec2(s.radius, s.radius);
            assert!((w.min - centre).length() <= s.radius + 1e-3, "the window's corner stays inside the round corner: {t}");
            last = s;
        }
    }
}
