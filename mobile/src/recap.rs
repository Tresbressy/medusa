//! Sharing a finished run's recap: a sheet with the picture the PC drew, what to leave in or out, and one button that
//! opens Android's own share sheet. The picture and its words come from the PC (`GET /api/recap`, src/recap.ts), so
//! the privacy rule lives in one place: the goal is drawn only once the user turns it on here, and the names of
//! repositories, branches, files and accounts never are.
use crate::{
    App, Sheet, android, api, base64, motion,
    paint::shadow,
    screens::spot,
    theme::*,
    widgets::{self, Kind, pill, tapped},
};
use eframe::egui::{Color32, Context, Rect, Sense, Stroke, StrokeKind, TextureOptions, Ui, UiBuilder, epaint::RectShape, pos2, vec2};

/// What the picture shows: the goal, and tokens with their cost.
pub type Show = (bool, bool);

/// What the PC sent back, and when it came.
type Answer = (f64, Result<api::Recap, String>);

/// The open share sheet.
pub struct Share {
    pub run: String,
    pub show: Show,
    /// The pictures asked for so far, each with when it was asked for and, once it came, when that was: switching an
    /// option back shows its picture at once.
    pub got: Vec<(Show, f64, Option<Answer>)>,
}

/// The sheet without its picture: title, two switches, the privacy line and the button.
const REST_H: f32 = 306.0;
const SWITCH_H: f32 = 52.0;

/// The sheet's height, with the picture as tall as the screen has room for.
pub fn height(screen: f32, bottom: f32) -> f32 {
    REST_H + (screen - bottom - 72.0 - REST_H).clamp(96.0, 340.0)
}

/// Whether the PC draws a recap for this run (hasRecap in src/recap.ts): it is finished and something in it was done.
pub fn has_recap(run: &api::Run) -> bool {
    matches!(run.status.as_str(), "ready" | "merged") && crate::accepted(run) > 0
}

impl App {
    /// Opens the sheet for a run. The goal starts switched off every time.
    pub fn open_share(&mut self, ctx: &Context, run: &str) {
        self.share = Some(Share { run: run.into(), show: (false, true), got: Vec::new() });
        self.open_sheet(Sheet::Share);
        self.draw_recap(ctx);
    }

    /// Asks the PC for the picture with the switches as they are, unless it came or is on its way.
    fn draw_recap(&mut self, ctx: &Context) {
        let Some(s) = self.share.as_mut() else { return };
        let show = s.show;
        if s.got.iter().any(|(k, _, r)| *k == show && !matches!(r, Some((_, Err(_))))) {
            return;
        }
        s.got.retain(|(k, ..)| *k != show); // a try that failed
        s.got.push((show, ctx.input(|i| i.time), None));
        let run = s.run.clone();
        api::spawn_recap(self.base(), self.token.trim().into(), run, show, self.actions.0.clone(), ctx.clone());
    }

    /// Flips the switches named, and has that picture drawn.
    pub fn toggle_recap(&mut self, ctx: &Context, goal: bool, cost: bool) {
        if let Some(s) = self.share.as_mut() {
            s.show = (s.show.0 ^ goal, s.show.1 ^ cost);
        }
        self.draw_recap(ctx);
    }

    /// The PC's answer. Only the sheet still open for that run takes it.
    pub fn on_recap(&mut self, run: &str, show: Show, got: Result<api::Recap, String>, time: f64) {
        if let Some(entry) = self.share.as_mut().filter(|s| s.run == run).and_then(|s| s.got.iter_mut().find(|(k, ..)| *k == show)) {
            entry.2 = Some((time, got));
        }
    }

    pub fn share_body(&mut self, ui: &mut Ui, ctx: &Context, rest: Rect, time: f64) {
        let Some(s) = &self.share else { return };
        let (show, asked, got) = s.got.iter().find(|(k, ..)| *k == s.show).map_or((s.show, time, None), |(k, at, r)| (*k, *at, r.clone()));
        let p = ui.painter().clone();
        // the picture, or its shape in a still block while the PC draws it
        let ph = rest.height() - REST_H;
        let pic = Rect::from_min_size(pos2(rest.center().x - ph * 9.0 / 32.0, rest.top() + 68.0), vec2(ph * 9.0 / 16.0, ph));
        spot("recap-picture", pic);
        let edge = Stroke::new(1.0, LINE_STRONG);
        match &got {
            Some((at, Ok(r))) => {
                let k = motion::tween(time, *at, motion::ENTER);
                shadow(&p, pic, R_CONTROL, 16.0, 0.4 * k);
                p.rect_filled(pic, R_CONTROL, RAISED);
                let uv = Rect::from_min_max(pos2(0.0, 0.0), pos2(1.0, 1.0));
                p.add(RectShape::filled(pic, R_CONTROL, Color32::WHITE.gamma_multiply(k)).with_texture(r.picture.id(), uv));
                p.rect_stroke(pic, R_CONTROL, edge, StrokeKind::Inside);
            }
            Some((_, Err(e))) => {
                p.rect(pic, R_CONTROL, RAISED, edge, StrokeKind::Inside);
                said(ui, pic, e);
            }
            None => {
                // like every wait: nothing for the first 0.3 s, then the shape
                if time - asked > crate::CONNECTING_AFTER {
                    p.rect(pic, R_CONTROL, RAISED, edge, StrokeKind::Inside);
                    said(ui, pic, "Your PC is drawing it");
                } else {
                    ctx.request_repaint_after(std::time::Duration::from_secs_f64(crate::CONNECTING_AFTER));
                }
            }
        }
        let inner = Rect::from_min_max(pos2(rest.left() + 24.0, pic.bottom() + 12.0), rest.max - vec2(24.0, 20.0));
        ui.scope_builder(UiBuilder::new().max_rect(inner).id_salt("share-body"), |ui| {
            ui.spacing_mut().item_spacing.y = 0.0;
            let goal = widgets::switch_row(ui, "Show the goal", "In your own words, so check it first", show.0, SWITCH_H, time);
            spot("recap-goal", goal.rect);
            let cost = widgets::switch_row(ui, "Show tokens and cost", "", show.1, SWITCH_H, time);
            spot("recap-cost", cost.rect);
            let (goal, cost) = (tapped(&goal), tapped(&cost));
            if self.sheet.is_some() && (goal || cost) {
                android::haptic(android::Haptic::Select);
                self.toggle_recap(ctx, goal, cost);
            }
            let (r, _) = ui.allocate_exact_size(vec2(ui.available_width(), 42.0), Sense::hover());
            widgets::centered(ui, r, "Repository, branch, file and account names are never in the picture.", caption(), FAINT, 2);
            ui.add_space(8.0);
            let failed = matches!(&got, Some((_, Err(_))));
            ui.add_enabled_ui(got.is_some(), |ui| {
                let w = ui.available_width();
                let b = pill(ui, if failed { "Try again" } else { "Share picture" }, (!failed).then_some(crate::Icon::Share), Kind::Primary, w);
                spot("recap-share", b.rect);
                if tapped(&b) && self.sheet.is_some() {
                    android::haptic(android::Haptic::Select);
                    match got {
                        Some((_, Ok(r))) => {
                            android::share(&r.png, &r.text);
                            self.sheet = None;
                        }
                        _ => self.draw_recap(ctx),
                    }
                }
            });
        });
    }
}

/// Words in the middle of the picture's place, while there is no picture.
fn said(ui: &Ui, pic: Rect, text: &str) {
    let room = pic.shrink(12.0);
    let h = widgets::wrapped(ui, text, body(), MUTED, room.width(), 8).size().y;
    widgets::centered(ui, Rect::from_center_size(room.center(), vec2(room.width(), h)), text, body(), MUTED, 8);
}

/// The picture's bytes from the PC's answer, and the texture the sheet shows them with. None when either can't be read.
pub fn decode(ctx: &Context, v: &serde_json::Value) -> Option<api::Recap> {
    let png = base64::decode(v["png"].as_str()?)?;
    let img = eframe::icon_data::from_png_bytes(&png).ok()?;
    let size = [img.width as usize, img.height as usize];
    if size.iter().any(|s| *s == 0 || *s > 2048) {
        return None; // the PC draws 1080 × 1920
    }
    // shown at under half its size: mipmaps keep the small text from shimmering
    let options = TextureOptions { mipmap_mode: Some(eframe::egui::TextureFilter::Linear), ..TextureOptions::LINEAR };
    let picture = ctx.load_texture("recap", eframe::egui::ColorImage::from_rgba_unmultiplied(size, &img.rgba), options);
    Some(api::Recap { png: png.into(), text: v["text"].as_str()?.into(), picture })
}
