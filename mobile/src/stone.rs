//! Set in stone: finished work the user froze, so no agent can change it (src/stone.ts on the PC, which holds the lines
//! and refuses the changes; the phone asks for it, shows it and releases it). Here: the press and hold that spreads
//! stone over a finished step, the face with its own veins (the PC draws the same ones), and the page of stones.
use crate::{
    Anchor, App, Icon, Sheet, android,
    api::{self, Run, Task},
    motion, paint,
    screens::spot,
    theme::*,
    widgets::{self, Kind, big_title, empty_state, pill, rise, tapped},
};
use eframe::egui::{Color32, Context, Painter, Pos2, Rect, Response, Sense, Stroke, Ui, Vec2, pos2, vec2};

/// The PC's stone, dark: neutral greys, never mint, because the colour leaves what is held.
pub const STONE: Color32 = Color32::from_rgb(0x2c, 0x31, 0x2f);
pub const STONE_TEXT: Color32 = Color32::from_rgb(0xdf, 0xe0, 0xdf);
const LIT: Color32 = Color32::from_rgba_premultiplied(41, 41, 41, 41);
const CUT: Color32 = Color32::from_rgba_premultiplied(0, 0, 0, 128);

/// How long a finger rests before the stone starts, how long it then takes to cover the step, and how long it takes to
/// go back when let go (the PC's times, src/stone-view.tsx).
const REST: f64 = 0.16;
const HOLD: f64 = 0.65;
const LEAVE: f64 = 0.24;
/// A finger lifted this soon after the stone started was a slow tap, so it still opens the step.
const SLOW_TAP: f64 = 0.13;
/// How far a resting finger may drift, in points.
const DRIFT: f32 = 10.0;

type Lines = [[(f32, f32); 6]; 4];
type Grains = Vec<(f32, f32, f32)>;

/// The veins and grain of one stone, 0 to 1 across it, drawn from its seed. Step by step the same as `veins` in
/// src/stone.ts, so a stone looks the same on both screens.
pub fn veins(seed: &str) -> (Lines, Grains) {
    let mut h: u32 = 2_166_136_261;
    for b in seed.bytes() {
        h = (h ^ u32::from(b)).wrapping_mul(16_777_619);
    }
    let mut next = || {
        h = h.wrapping_add(0x6d2b_79f5);
        let mut t = (h ^ (h >> 15)).wrapping_mul(h | 1);
        t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(t | 61));
        f64::from(t ^ (t >> 14)) / 4_294_967_296.0
    };
    let mut lines: Lines = Default::default();
    for (i, line) in lines.iter_mut().enumerate() {
        let mut x = (i as f64 + next()) / 4.0;
        let lean = (next() - 0.5) * 0.12;
        line[0] = (x as f32, 0.0);
        for (j, at) in line.iter_mut().enumerate().skip(1) {
            x += lean + (next() - 0.5) * 0.05;
            *at = (x as f32, j as f32 / 5.0);
        }
    }
    let grains = (0..70).map(|_| (next() as f32, next() as f32, next() as f32)).collect();
    (lines, grains)
}

/// The stone over `rect`, spread from `from` by `k` (0 none, 1 all of it).
pub fn face(p: &Painter, rect: Rect, radius: f32, seed: &str, from: Pos2, k: f32) {
    if k <= 0.0 || !rect.is_positive() {
        return;
    }
    let far = [rect.left_top(), rect.right_top(), rect.left_bottom(), rect.right_bottom()].into_iter().map(|c| c.distance(from)).fold(0.0, f32::max);
    let r = if k >= 1.0 { f32::INFINITY } else { far * k };
    // the shape, row by row: the rounded rectangle where the spreading circle has reached it
    let inset = |y: f32| {
        let d = (rect.top() + radius - y).max(y - (rect.bottom() - radius)).max(0.0);
        radius - (radius * radius - d * d).max(0.0).sqrt()
    };
    let (top, bottom) = (rect.top().max(from.y - r), rect.bottom().min(from.y + r));
    let (mut left, mut right) = (Vec::new(), Vec::new());
    const ROWS: usize = 28;
    for i in 0..=ROWS {
        let y = top + (bottom - top) * i as f32 / ROWS as f32;
        let reach = (r * r - (y - from.y).powi(2)).max(0.0).sqrt();
        let (a, b) = ((rect.left() + inset(y)).max(from.x - reach), (rect.right() - inset(y)).min(from.x + reach));
        if b > a {
            left.push(pos2(a, y));
            right.push(pos2(b, y));
        }
    }
    if left.len() < 2 {
        return;
    }
    let mut outline = right;
    outline.extend(left.into_iter().rev());
    paint::fill_outline(p, &outline, |_| STONE);
    let inside = |q: Pos2| rect.shrink(1.0).contains(q) && q.distance(from) < r;
    let at = |x: f32, y: f32| pos2(rect.left() + x * rect.width(), rect.top() + y * rect.height());
    let (lines, grains) = veins(seed);
    for (x, y, w) in grains {
        let q = at(x, y);
        if inside(q) {
            p.circle_filled(q, 0.75, if w < 0.5 { LIT } else { CUT });
        }
    }
    for line in lines {
        for pair in line.windows(2) {
            let (a, b) = (at(pair[0].0, pair[0].1), at(pair[1].0, pair[1].1));
            // in short pieces, so a vein ends where the stone has reached
            const CUTS: usize = 6;
            for i in 0..CUTS {
                let (q0, q1) = (a.lerp(b, i as f32 / CUTS as f32), a.lerp(b, (i + 1) as f32 / CUTS as f32));
                if inside(q0) && inside(q1) {
                    p.line_segment([q0 + vec2(1.25, 0.0), q1 + vec2(1.25, 0.0)], Stroke::new(1.0, LIT));
                    p.line_segment([q0, q1], Stroke::new(1.0, CUT));
                }
            }
        }
    }
    // the light on its top edge
    let edge = (rect.right() - radius).min(from.x + (r * r - (rect.top() - from.y).powi(2)).max(0.0).sqrt());
    if edge > rect.left() + radius {
        p.hline((rect.left() + radius)..=edge, rect.top() + 0.5, Stroke::new(1.0, LIT));
    }
}

/// A finger resting on a finished step.
pub struct Hold {
    run: String,
    task: String,
    /// When the finger landed: a new touch is not this one.
    touch: f64,
    /// When the stone started.
    from: f64,
    /// Let go too soon, or refused by the desktop: when, and how far it had come.
    left: Option<(f64, f32)>,
    /// All the way: the desktop has been asked.
    pub sent: bool,
}

impl Hold {
    fn k(&self, time: f64) -> f32 {
        match self.left {
            Some((at, k)) => k * (1.0 - motion::tween(time, at, LEAVE as f32)),
            None if self.sent => 1.0,
            None => motion::tween(time, self.from, HOLD as f32),
        }
    }
}

/// What a stone's veins are drawn from (seedOf in src/stone.ts).
pub fn seed(run: &str, task: &str) -> String {
    format!("{run}:{task}")
}

impl App {
    /// The stone a step is set in, if any.
    pub fn stone_of(&self, t: &Task) -> Option<&api::Stone> {
        let id = t.stone.as_deref()?;
        self.snap.as_ref()?.stones.as_ref()?.iter().find(|s| s.id == id)
    }

    /// How much of the step is stone right now.
    pub fn stone_k(&self, run: &str, t: &Task, time: f64) -> f32 {
        if t.stone.is_some() {
            return 1.0;
        }
        self.hold.as_ref().filter(|h| h.run == run && h.task == t.id).map_or(0.0, |h| h.k(time))
    }

    /// Follows the finger on a finished step. Returns whether its tap should count: one that ended a hold does not
    /// also open the step.
    pub fn hold_step(&mut self, ctx: &Context, run: &Run, t: &Task, hit: &Response, time: f64) -> bool {
        let mine = self.hold.as_ref().is_some_and(|h| h.run == run.id && h.task == t.id);
        if t.stone.is_some() {
            if mine {
                self.hold = None;
            }
            return true;
        }
        let (origin, since, pos, pressed) = ctx.input(|i| (i.pointer.press_origin(), i.pointer.press_start_time(), i.pointer.latest_pos(), i.pointer.primary_down()));
        let still = pressed && matches!((origin, pos), (Some(a), Some(b)) if a.distance(b) < DRIFT);
        if !mine {
            // a hold that is still being answered keeps its stone; anything else gives way to a new one
            let free = self.hold.as_ref().is_none_or(|h| h.left.is_some());
            if hit.is_pointer_button_down_on() && still && free && t.settable && self.live() && let Some(since) = since {
                if time - since >= REST {
                    android::haptic(android::Haptic::Tap);
                    self.hold = Some(Hold { run: run.id.clone(), task: t.id.clone(), touch: since, from: time, left: None, sent: false });
                    motion::busy();
                } else {
                    ctx.request_repaint(); // nothing moves yet, but the time has to be watched
                }
            }
            return true;
        }
        let Some(h) = self.hold.as_mut() else { return true };
        let k = h.k(time);
        let mut counts = false;
        if let Some((at, _)) = h.left {
            if time - at >= LEAVE {
                self.hold = None;
            }
            motion::busy();
        } else if !h.sent {
            motion::busy();
            // egui stops counting a press as this row's after 0.8 s, when it can no longer be a click, so the hold
            // follows the finger itself
            if !still || since != Some(h.touch) {
                counts = time - h.from < SLOW_TAP;
                h.left = Some((time, k));
            } else if time - h.from >= HOLD {
                h.sent = true;
                android::haptic(android::Haptic::Confirm);
                self.set_stone(ctx, &run.id, &t.id);
            }
        }
        counts
    }

    /// The desktop said no: the stone goes back where it came from, and its reason is in the toast.
    pub fn stone_refused(&mut self, time: f64) {
        if let Some(h) = self.hold.as_mut().filter(|h| h.sent) {
            (h.sent, h.left) = (false, Some((time, 1.0)));
        }
    }

    pub fn set_stone(&mut self, ctx: &Context, run: &str, task: &str) {
        if self.demo || self.link.is_none() {
            // the demo has no desktop to ask, and this is the one thing in it worth feeling
            if let Some(s) = self.snap.as_mut()
                && let Some(t) = s.runs.iter_mut().find(|r| r.id == run).and_then(|r| r.tasks.iter_mut().find(|t| t.id == task))
            {
                let id = format!("demo-{run}-{task}");
                t.stone = Some(id.clone());
                let stone = api::Stone { id, seed: seed(run, task), title: t.title.clone(), detail: "Demo · 12 lines".into(), note: "Nothing has tried to change it".into(), ..Default::default() };
                s.stones.get_or_insert_default().insert(0, stone);
            }
            return;
        }
        self.act(ctx, serde_json::json!({ "op": "stone", "run": run, "task": task }));
    }

    pub fn release_stone(&mut self, ctx: &Context, id: &str) {
        if self.demo || self.link.is_none() {
            if let Some(s) = self.snap.as_mut() {
                s.stones.get_or_insert_default().retain(|x| x.id != id);
                for t in s.runs.iter_mut().flat_map(|r| r.tasks.iter_mut()) {
                    t.stone.take_if(|x| x == id);
                }
            }
            return;
        }
        self.act(ctx, serde_json::json!({ "op": "unstone", "id": id }));
    }

    /// The same choice as a button, under an opened step.
    pub fn stone_button(&mut self, ui: &mut Ui, ctx: &Context, run: &Run, t: &Task, time: f64) {
        let set = self.stone_of(t).map(|s| s.id.clone());
        if set.is_none() && !t.settable {
            return;
        }
        ui.add_space(4.0);
        ui.horizontal(|ui| {
            ui.add_space(34.0);
            let b = pill(ui, if set.is_some() { "Release from stone" } else { "Set in stone" }, Some(Icon::Stone), Kind::Secondary, 200.0);
            spot("stone-button", b.rect);
            if tapped(&b) {
                match set {
                    Some(id) => {
                        self.hint(Anchor::Sheet, b.rect, b.rect.height() / 2.0, RAISED, time);
                        self.open_sheet(Sheet::Unstone(id));
                    }
                    None => self.set_stone(ctx, &run.id, &t.id),
                }
            }
        });
        ui.add_space(8.0);
    }

    /// The Set in stone page: a slab for everything that is held.
    pub fn stones_page(&mut self, ui: &mut Ui, stones: &[api::Stone], at: f64, time: f64) {
        let sub = match stones.iter().filter(|s| !s.worn).count() {
            1 => "1 piece of work no agent can change".to_string(),
            n => format!("{n} pieces of work no agent can change"),
        };
        big_title(ui, "Set in stone", Some((&sub, MUTED)));
        if stones.is_empty() {
            empty_state(ui, Icon::Stone, "Nothing is set in stone yet", "Press and hold a finished step in a run. After that no agent can change it until you release it.");
        }
        for (i, s) in stones.iter().enumerate() {
            let r = rise(ui, motion::stagger(time, at, i, motion::ENTER), |ui| slab(ui, s));
            spot(["slab-0", "slab-1", "slab-2"][i.min(2)], r.rect);
            if tapped(&r) {
                self.hint(Anchor::Sheet, r.rect, R_CARD, STONE, time);
                self.open_sheet(Sheet::Unstone(s.id.clone()));
            }
            ui.add_space(4.0);
        }
    }
}

fn slab(ui: &mut Ui, s: &api::Stone) -> Response {
    let w = ui.available_width();
    let room = w - 32.0;
    let title = widgets::wrapped(ui, &s.title, headline(), TEXT, room, 3);
    let detail = widgets::wrapped(ui, &s.detail, body_small(), STONE_TEXT, room, 2);
    let note = widgets::wrapped(ui, &s.note, body_small(), STONE_TEXT, room, 2);
    let h = 16.0 + title.size().y + 4.0 + detail.size().y + 4.0 + note.size().y + 16.0;
    let (r, resp) = ui.allocate_exact_size(vec2(w, h), Sense::click());
    let rect = widgets::press(&resp, r);
    let p = ui.painter();
    face(p, rect, R_CARD, &s.seed, rect.left_top(), 1.0);
    let mut y = rect.top() + 16.0;
    for (g, c) in [(title, TEXT), (detail, STONE_TEXT), (note, STONE_TEXT)] {
        let h = g.size().y;
        p.galley(pos2(rect.left() + 16.0, y), g, c);
        y += h + 4.0;
    }
    resp
}

/// 13 / 400, the PC's secondary rows.
fn body_small() -> eframe::egui::FontId {
    eframe::egui::FontId::proportional(13.0)
}

/// A line of quiet words the width of the column, for the hint over the plan.
pub fn hint(ui: &mut Ui, text: &str) {
    let w = ui.available_width();
    let g = widgets::wrapped(ui, text, body_small(), MUTED, w, 3);
    let (r, _) = ui.allocate_exact_size(Vec2::new(w, g.size().y + 6.0), Sense::hover());
    ui.painter().galley(r.min, g, MUTED);
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The same numbers as tests/stone.test.ts: a stone looks the same on the phone and the PC.
    #[test]
    fn veins_match_the_pcs() {
        let (lines, grains) = veins("a1b2c3d4");
        let near = |a: f32, b: f64| assert!((f64::from(a) - b).abs() < 1e-5, "{a} is not {b}");
        for (at, want) in lines[0].iter().zip([0.046_785, 0.010_175, 0.011_597, -0.013_152, -0.033_400, -0.038_385]) {
            near(at.0, want);
        }
        near(lines[3][5].0, 0.863_089);
        let last = grains[69];
        near(last.0, 0.992_496);
        near(last.1, 0.223_538);
        near(last.2, 0.392_629);
        assert_ne!(veins("a1b2c3d5").0, lines);
    }
}
