//! The app's controls: pill buttons (a flat accent primary), icon buttons, cards, grouped list rows, chips, fields,
//! progress bars, large titles, empty states, and the small motions (rise, the live pulse).
use crate::icons::{Icon, icon};
use crate::theme::*;
use crate::{android, ime, motion, paint};
use eframe::egui::{
    self, Align2, Color32, FontId, Frame, Galley, Id, Margin, Painter, Pos2, Rect, Response, RichText, Sense, Stroke,
    StrokeKind, Ui, emath::TSTransform, pos2, text::LayoutJob, vec2,
};
use std::sync::Arc;

/// A click that also gives the light haptic tick a native control gives.
pub fn tapped(resp: &Response) -> bool {
    let c = resp.clicked();
    if c {
        android::haptic(android::Haptic::Tap);
    }
    c
}

/// Pressed things ease down to 97 % and spring back on release: the app heard the tap.
pub fn press(resp: &Response, rect: Rect) -> Rect {
    let k = resp.ctx.animate_bool_with_time_and_easing(resp.id.with("press"), resp.is_pointer_button_down_on(), 0.16, motion::ease_out);
    if k > 0.0 && k < 1.0 {
        motion::busy();
    }
    Rect::from_center_size(rect.center(), rect.size() * motion::press_scale(k))
}

#[derive(Clone, Copy, PartialEq)]
pub enum Kind {
    /// Flat accent fill: the one main action of a screen.
    Primary,
    /// Surface with a hairline.
    Secondary,
    /// Destructive: a white fill (Medusa colours have no red).
    Danger,
    /// Text only, for the quiet second choice.
    Quiet,
}

/// Pill button, radius = half height, 48 pt tall (44 pt target plus breathing room). Long labels are cut with "…".
pub fn pill(ui: &mut Ui, text: &str, lead: Option<Icon>, kind: Kind, width: f32) -> Response {
    pill_h(ui, text, lead, kind, width, 48.0)
}

pub fn pill_h(ui: &mut Ui, text: &str, lead: Option<Icon>, kind: Kind, width: f32, h: f32) -> Response {
    // a disabled mint button would fade to a murky green with its dark words lost on it: it rests as a plain
    // outlined one instead, faded like every disabled button
    let kind = if ui.is_enabled() { kind } else { disabled_kind(kind) };
    let fg = match kind {
        Kind::Primary | Kind::Danger => ON_ACCENT,
        Kind::Secondary => TEXT,
        Kind::Quiet => MUTED,
    };
    let lead_w = if lead.is_some() { 26.0 } else { 0.0 };
    let max_text = (ui.available_width() - 44.0 - lead_w).max(40.0);
    let galley = elided(ui, text, semibold(15.0), fg, max_text);
    let w = width.max(galley.size().x + lead_w + 44.0).min(ui.available_width());
    let (rect, resp) = ui.allocate_exact_size(vec2(w, h.max(TAP)), Sense::click());
    if ui.is_rect_visible(rect) {
        let mut p = ui.painter().clone();
        if !ui.is_enabled() {
            p.multiply_opacity(0.38);
        }
        let r = press(&resp, rect);
        let down = resp.is_pointer_button_down_on();
        let rad = r.height() / 2.0;
        match kind {
            Kind::Primary => {
                p.rect_filled(r, rad, if down { ACCENT_DOWN } else { ACCENT });
            }
            Kind::Danger => {
                p.rect_filled(r, rad, if down { ERR.gamma_multiply(0.85) } else { ERR });
            }
            Kind::Secondary => {
                p.rect(r, rad, if down { RAISED } else { SURFACE }, Stroke::new(1.0, LINE), StrokeKind::Inside);
            }
            Kind::Quiet => {
                if down {
                    p.rect_filled(r, rad, RAISED);
                }
            }
        }
        let left = r.center().x - (galley.size().x + lead_w) / 2.0;
        if let Some(kind) = lead {
            icon(&p, kind, pos2(left + 9.0, r.center().y), 18.0, fg);
        }
        p.galley(pos2(left + lead_w, r.center().y - galley.size().y / 2.0), galley, fg);
    }
    resp
}

/// How a disabled pill of `kind` is drawn: the filled kinds as outlined ones (then faded with the rest).
fn disabled_kind(kind: Kind) -> Kind {
    match kind {
        Kind::Primary | Kind::Danger => Kind::Secondary,
        k => k,
    }
}

/// A 44 pt icon button with no fill at rest; a soft disc shows while pressed.
pub fn icon_button(ui: &mut Ui, rect: Rect, id: impl std::hash::Hash + std::fmt::Debug, kind: Icon, color: Color32) -> Response {
    let resp = ui.interact(rect, Id::unique(("icon-button", id)), Sense::click());
    let k = ui.ctx().animate_bool_with_time(resp.id.with("down"), resp.is_pointer_button_down_on(), 0.12);
    let p = ui.painter();
    if k > 0.0 {
        p.circle_filled(rect.center(), rect.width() / 2.0 * (0.8 + 0.2 * k), RAISED.gamma_multiply(k));
    }
    icon(p, kind, rect.center(), 22.0, color);
    resp
}

/// Card: `surface` fill, a hairline and the card radius. No heavy borders.
pub fn card<R>(ui: &mut Ui, add: impl FnOnce(&mut Ui) -> R) -> Response {
    card_with(ui, Margin::same(16), add)
}

pub fn card_with<R>(ui: &mut Ui, margin: Margin, add: impl FnOnce(&mut Ui) -> R) -> Response {
    Frame::new()
        .fill(SURFACE)
        .stroke(Stroke::new(1.0, LINE))
        .corner_radius(R_CARD as u8)
        .inner_margin(margin)
        .show(ui, |ui| {
            ui.set_width(ui.available_width());
            ui.vertical(add)
        })
        .response
}

/// A tappable card that eases down to 97 % while pressed.
pub fn tap_card<R>(ui: &mut Ui, id: impl std::hash::Hash + std::fmt::Debug, add: impl FnOnce(&mut Ui) -> R) -> Response {
    let id = Id::unique(("tap-card", id));
    let prev = ui.ctx().read_response(id);
    let down = prev.as_ref().is_some_and(|r| r.is_pointer_button_down_on());
    let k = ui.ctx().animate_bool_with_time_and_easing(id.with("press"), down, 0.16, motion::ease_out);
    if k > 0.0 && k < 1.0 {
        motion::busy();
    }
    let c = prev.map_or(Pos2::ZERO, |r| r.rect.center()).to_vec2();
    let t = TSTransform::from_translation(c) * TSTransform::from_scaling(motion::press_scale(k)) * TSTransform::from_translation(-c);
    let out = ui.with_visual_transform(t, |ui| card(ui, add)).inner;
    let resp = ui.interact(out.rect, id, Sense::click());
    if down {
        ui.painter().rect_filled(out.rect.shrink(out.rect.width() * 0.015), R_CARD, SHEEN.gamma_multiply(0.02));
    }
    resp
}

/// Status chip: tinted capsule with the status in its colour, first letter capitalised.
pub fn chip(ui: &mut Ui, text: &str, color: Color32) -> Response {
    status_chip(ui, text, color, None)
}

/// A status chip whose dot pulses while the thing it is about works (`live`: the time). Callers keep the slow
/// live repaint on while it shows.
pub fn status_chip(ui: &mut Ui, text: &str, color: Color32, live: Option<f64>) -> Response {
    Frame::new()
        .fill(color.gamma_multiply(0.14))
        .corner_radius(10)
        .inner_margin(Margin { left: 9, right: 10, top: 3, bottom: 3 })
        .show(ui, |ui| {
            ui.spacing_mut().item_spacing.x = 6.0;
            ui.horizontal(|ui| {
                let (r, _) = ui.allocate_exact_size(vec2(6.0, 14.0), Sense::hover());
                match live {
                    Some(time) => status_dot(ui.painter(), r.center(), color, true, time),
                    None => {
                        ui.painter().circle_filled(r.center(), 3.0, color);
                    }
                }
                ui.label(RichText::new(sentence(text)).font(caption()).color(color));
            });
        })
        .response
}

/// "not signed in" → "Not signed in", "ready_to_merge" → "Ready to merge".
pub fn sentence(s: &str) -> String {
    let s = s.replace('_', " ");
    let mut c = s.chars();
    match c.next() {
        Some(f) => f.to_uppercase().chain(c).collect(),
        None => String::new(),
    }
}

/// Section caption above a group.
pub fn section(ui: &mut Ui, text: &str) {
    ui.add_space(4.0);
    ui.horizontal(|ui| {
        ui.add_space(4.0);
        ui.label(RichText::new(text).font(caption()).color(MUTED));
    });
}

/// Large title at the top of a list screen; the bar's small title takes over once it scrolls away.
pub fn big_title(ui: &mut Ui, text: &str, sub: Option<(&str, Color32)>) {
    let g = ui.painter().layout_job(job(text, large_title(), TEXT, -0.02, f32::INFINITY));
    let (r, _) = ui.allocate_exact_size(vec2(ui.available_width(), g.size().y + 2.0), Sense::hover());
    ui.painter().galley(r.min + vec2(2.0, 0.0), g, TEXT);
    if let Some((s, color)) = sub {
        ui.add_space(-4.0);
        ui.horizontal(|ui| {
            ui.add_space(2.0);
            ui.label(RichText::new(s).font(medium(14.0)).color(color));
        });
    }
    ui.add_space(8.0);
}

/// One row of an inset grouped list: icon (in `tint`: muted, or red for a destructive row), title, value,
/// chevron. Rows share one card, split by hairlines; a pressed row's fill follows the card's corners where it
/// touches them (`first`, `last`).
#[allow(clippy::too_many_arguments)]
pub fn list_row(ui: &mut Ui, kind: Icon, tint: Color32, title: &str, value: &str, chevron: bool, first: bool, last: bool) -> Response {
    let (rect, resp) = ui.allocate_exact_size(vec2(ui.available_width(), 54.0), Sense::click());
    let p = ui.painter();
    if resp.is_pointer_button_down_on() {
        p.rect_filled(rect, row_corners(first, last), RAISED);
    }
    let ic = pos2(rect.left() + 28.0, rect.center().y);
    icon(p, kind, ic, 20.0, tint);
    let text_x = rect.left() + 54.0;
    let right = rect.right() - if chevron { 36.0 } else { 16.0 };
    let vg = elided(ui, value, body(), MUTED, (rect.width() * 0.4).max(20.0));
    let vw = vg.size().x;
    p.galley(pos2(right - vw, rect.center().y - vg.size().y / 2.0), vg, MUTED);
    let color = if tint == ERR { ERR } else { TEXT };
    let tg = elided(ui, title, medium(16.0), color, (right - vw - 12.0 - text_x).max(20.0));
    p.galley(pos2(text_x, rect.center().y - tg.size().y / 2.0), tg, color);
    if chevron {
        icon(p, Icon::Chevron, pos2(rect.right() - 20.0, rect.center().y), 16.0, FAINT);
    }
    if !last {
        p.hline(text_x..=rect.right(), rect.bottom(), Stroke::new(1.0, LINE));
    }
    resp
}

/// The corners of a row inside a card with no inner margin: the card's radius where the row meets its corners.
pub fn row_corners(first: bool, last: bool) -> egui::CornerRadius {
    let (t, b) = (if first { R_CARD as u8 } else { 0 }, if last { R_CARD as u8 } else { 0 });
    egui::CornerRadius { nw: t, ne: t, sw: b, se: b }
}

/// A segmented toggle: a raised track with a thumb that slides (on a spring) to the chosen option. Returns the
/// option tapped this frame. Each segment's response has the id `id.with(i)`.
pub fn segmented(ui: &mut Ui, id: Id, options: &[&str], selected: usize, time: f64) -> Option<usize> {
    let w = ui.available_width().max(1.0);
    let (rect, _) = ui.allocate_exact_size(vec2(w, TAP), Sense::hover());
    let n = options.len().max(1) as f32;
    let seg = rect.width() / n;
    let x = motion::spring(ui.ctx(), id.with("thumb"), selected as f32, time);
    let p = ui.painter().clone();
    p.rect(rect, rect.height() / 2.0, RAISED, Stroke::new(1.0, LINE), StrokeKind::Inside);
    let thumb = Rect::from_min_size(pos2(rect.left() + seg * x, rect.top()), vec2(seg, rect.height())).shrink(4.0);
    paint::shadow(&p, thumb, thumb.height() / 2.0, 8.0, 0.25);
    p.rect(thumb, thumb.height() / 2.0, HIGH, Stroke::new(1.0, LINE_STRONG), StrokeKind::Inside);
    let mut picked = None;
    for (i, label) in options.iter().enumerate() {
        let r = Rect::from_min_size(pos2(rect.left() + seg * i as f32, rect.top()), vec2(seg, rect.height()));
        let resp = ui.interact(r, id.with(i), Sense::click());
        // the label lights up as the thumb arrives under it
        let on = (1.0 - (x - i as f32).abs()).clamp(0.0, 1.0);
        let color = MUTED.lerp_to_gamma(TEXT, on);
        let g = elided(ui, label, semibold(14.5), color, (seg - 16.0).max(1.0));
        p.galley(r.center() - g.size() / 2.0, g, color);
        if resp.clicked() && i != selected {
            android::haptic(android::Haptic::Select);
            picked = Some(i);
        }
    }
    picked
}

/// Labelled text field: caption label, raised fill, a flat accent ring while focused. `kind` picks the phone's
/// keyboard for it (an address, a number, a token, which is also shown masked).
pub fn field(ui: &mut Ui, label: &str, value: &mut String, hint: &str, kind: ime::Field) -> Response {
    field_inner(ui, None, label, value, hint, kind)
}

/// A field with a fixed id, so it keeps its focus and cursor wherever it moves on the screen.
pub fn field_with_id(ui: &mut Ui, id: Id, label: &str, value: &mut String, hint: &str, kind: ime::Field) -> Response {
    field_inner(ui, Some(id), label, value, hint, kind)
}

fn field_inner(ui: &mut Ui, id: Option<Id>, label: &str, value: &mut String, hint: &str, kind: ime::Field) -> Response {
    ui.label(RichText::new(label).font(caption()).color(MUTED));
    ui.add_space(-2.0);
    let mut edit = egui::TextEdit::singleline(value);
    if let Some(id) = id {
        edit = edit.id(id);
    }
    let resp = edit
        .hint_text(RichText::new(hint).color(FAINT))
        .password(kind == ime::Field::Secret)
        .font(FontId::proportional(16.0))
        .desired_width(f32::INFINITY)
        .margin(Margin::symmetric(14, 13))
        .show(ui)
        .response
        .response;
    // on Android the keyboard edits a real text field that this one mirrors (src/ime.rs); its Done key closes it
    if ime::sync(ui.ctx(), &resp, value, kind).is_some() {
        resp.surrender_focus();
    }
    if resp.has_focus() {
        focus_ring(ui.painter(), resp.rect.expand(2.5), R_CONTROL + 4.5);
    }
    ui.add_space(2.0);
    resp
}

/// Thin progress bar: a raised track and a flat fill in `color` (lime while a run works, `ok` once it is ready,
/// `faint` once it is over). It never glows or glints: the progress itself is the news.
pub fn bar(ui: &mut Ui, frac: f32, color: Color32, h: f32) {
    let (rect, _) = ui.allocate_exact_size(vec2(ui.available_width(), h), Sense::hover());
    bar_in(ui.painter(), rect, frac, color);
}

pub fn bar_in(p: &Painter, rect: Rect, frac: f32, color: Color32) {
    let h = rect.height();
    p.rect_filled(rect, h / 2.0, RAISED);
    let w = rect.width() * frac.clamp(0.0, 1.0);
    if w <= 0.5 {
        return;
    }
    p.rect_filled(Rect::from_min_size(rect.min, vec2(w.max(h), h)), h / 2.0, color);
}

/// The focus ring of a field: a flat accent outline.
pub fn focus_ring(p: &Painter, rect: Rect, radius: f32) {
    p.rect_stroke(rect, radius, Stroke::new(2.0, ACCENT.gamma_multiply(0.7)), StrokeKind::Middle);
}

/// Centred empty state: a large icon on a raised disc, a headline and one line of help.
pub fn empty_state(ui: &mut Ui, kind: Icon, title: &str, body_text: &str) {
    ui.add_space(28.0);
    ui.vertical_centered(|ui| {
        let (r, _) = ui.allocate_exact_size(vec2(84.0, 84.0), Sense::hover());
        let p = ui.painter();
        p.circle_filled(r.center(), 32.0, RAISED);
        icon(p, kind, r.center(), 28.0, MUTED);
        ui.add_space(8.0);
        ui.label(RichText::new(title).font(title_font()).color(TEXT));
        ui.label(RichText::new(body_text).font(body()).color(MUTED));
    });
    ui.add_space(8.0);
}

fn title_font() -> FontId {
    semibold(18.0)
}

/// One line, cut with "…" at `max_w`.
pub fn elided(ui: &Ui, text: &str, font: FontId, color: Color32, max_w: f32) -> Arc<Galley> {
    let mut job = LayoutJob::simple(text.replace('\n', " "), font, color, max_w.max(1.0));
    job.wrap.max_rows = 1;
    job.wrap.break_anywhere = true;
    ui.painter().layout_job(job)
}

/// Wrapped body text with the 1.45 line height, at most `rows` rows (then "…").
pub fn wrapped(ui: &Ui, text: &str, font: FontId, color: Color32, max_w: f32, rows: usize) -> Arc<Galley> {
    let line = font.size * 1.4;
    let mut job = LayoutJob::default();
    job.append(text, 0.0, egui::TextFormat { font_id: font, color, line_height: Some(line), ..Default::default() });
    job.wrap.max_width = max_w.max(1.0);
    job.wrap.max_rows = rows;
    ui.painter().layout_job(job)
}

/// Wrapped text centred in `rect` row by row (at most `rows` rows), from its top.
pub fn centered(ui: &Ui, rect: Rect, text: &str, font: FontId, color: Color32, rows: usize) -> Rect {
    let mut job = LayoutJob::default();
    let line = font.size * 1.4;
    job.append(text, 0.0, egui::TextFormat { font_id: font, color, line_height: Some(line), ..Default::default() });
    job.wrap.max_width = rect.width().max(1.0);
    job.wrap.max_rows = rows;
    job.halign = egui::Align::Center;
    let g = ui.painter().layout_job(job);
    let r = g.rect.translate(pos2(rect.center().x, rect.top()).to_vec2());
    ui.painter().galley(pos2(rect.center().x, rect.top()), g, color);
    r
}

/// Enters from 12 pt below while fading in; `k` is its 0..1 progress. Always the same scope, so widget ids stay
/// stable. Until it is in place it takes no taps: its controls are hit where they will land, not where they show.
pub fn rise<R>(ui: &mut Ui, k: f32, add: impl FnOnce(&mut Ui) -> R) -> R {
    let tf = TSTransform::from_translation(vec2(0.0, (1.0 - k) * 12.0));
    let out = ui.with_visual_transform(tf, |ui| {
        ui.multiply_opacity(k);
        add(ui)
    });
    let laid = out.response.rect;
    if crate::displaced(tf, laid) {
        let _ = ui.interact(laid.union(tf * laid), out.response.id.with("rising"), Sense::click_and_drag());
    }
    out.inner
}

/// A soft ring that swells out of a live dot. Callers keep the live repaint on while it shows.
pub fn pulse(p: &Painter, c: Pos2, r: f32, color: Color32, time: f64) {
    if motion::reduced() {
        return;
    }
    let f = (time * 0.8).fract() as f32;
    p.circle_filled(c, r + 8.0 * motion::ease_out(f), color.gamma_multiply(0.3 * (1.0 - f)));
}

/// A small status dot, pulsing while `live`.
pub fn status_dot(p: &Painter, c: Pos2, color: Color32, live: bool, time: f64) {
    if live {
        pulse(p, c, 4.0, color, time);
    }
    p.circle_filled(c, 4.0, color);
}

/// Painter text with tracking, anchored like `Painter::text`.
pub fn text_at(p: &Painter, pos: Pos2, anchor: Align2, text: &str, font: FontId, color: Color32, tracking: f32) -> Rect {
    let g = p.layout_job(job(text, font, color, tracking, f32::INFINITY));
    let rect = anchor.anchor_size(pos, g.size());
    p.galley(rect.min, g, color);
    rect
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sentence_case_for_statuses() {
        assert_eq!(sentence("not signed in"), "Not signed in");
        assert_eq!(sentence("ready_to_merge"), "Ready to merge");
        assert_eq!(sentence(""), "");
        assert_eq!(sentence("éclair"), "Éclair", "non-ASCII first letters do not panic");
    }
}
