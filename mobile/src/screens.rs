//! The screens: pairing, Chat (the greeting, or a run as a chat with its plan as a checklist), Tasks (the project's
//! overview and search), Outputs, Desktop and the pages one level in, and the loading and offline states. Each list scrolls under the floating chrome, so it pads itself with `Pad`.
use super::*;
use crate::api::{Agent, Task};
use crate::usage;
use egui::Response;
use crate::widgets::{bar, big_title, card, card_with, chip, empty_state, list_row, rise, section, tap_card};

impl App {
    // ------------------------------------------------------------ pairing

    pub(crate) fn pair(&mut self, ui: &mut Ui, ctx: &egui::Context, top: f32, time: f64) {
        let at = self.enter_at();
        let screen = ui.max_rect();
        let bottom = insets(ctx).1;
        let success = match self.pair {
            PairState::Success(t) => Some(t),
            _ => None,
        };
        let (error, shake) = match &self.pair {
            PairState::Error(e, t) => (Some(e.clone()), motion::shake(time, *t)),
            _ => (None, 0.0),
        };
        // a touch anywhere sends a drop in reverse; it only reads the pointer, so every control still gets its tap
        let press = ctx.input(|i| i.pointer.any_pressed().then(|| i.pointer.press_origin()).flatten());
        #[cfg(debug_assertions)]
        let press = press.or_else(|| crate::devshot::tap(ctx));
        if success.is_none()
            && let Some(pos) = press
            && screen.contains(pos)
        {
            self.halo.tap(pos, time, (screen.width().max(screen.height()) * 0.42).clamp(180.0, 340.0));
        }
        // the halo turns and breathes while the screen is visible, except while typing (the keyboard is up)
        let typing = ctx.memory(|m| m.focused().is_some());
        let idle = !motion::reduced() && !typing && success.is_none();
        self.halo.advance(time, idle);
        self.halo_idle = idle;
        if self.halo.ripples() > 0 {
            motion::busy();
        }
        let code = self.pair_mode == PairMode::Code;
        let code_k = if motion::reduced() { code as u8 as f32 } else { ctx.animate_bool_with_time_and_easing(Id::unique("pair-mode-k"), code, 0.35, motion::ease) };
        // the halo takes the top half; typing the code needs the room, so it folds down to a band
        let view_h = screen.height() - top;
        let scan_h = (view_h * 0.4).clamp(210.0, 430.0);
        let code_h = (view_h * 0.24).clamp(140.0, 220.0);
        let field_h = scan_h + (code_h - scan_h) * code_k;
        ScrollArea::vertical().auto_shrink(false).id_salt("pair").show(ui, |ui| {
            let (field, _) = ui.allocate_exact_size(vec2(ui.available_width(), top + field_h), Sense::hover());
            spot("field", field);
            let tile = (field_h * 0.36).clamp(60.0, 104.0);
            let c = pos2(field.center().x, field.top() + top + field_h * 0.5);
            let ok = success.map_or(0.0, |t| motion::tween(time, t, 0.5));
            let tile_rect = Rect::from_center_size(c, Vec2::splat(tile));
            self.tile = Some(tile_rect);
            self.anchor(Anchor::Tile, tile_rect, morph::tile_radius(tile), SURFACE, time);
            // the scanner draws the tile while it grows out of it or shrinks back into it, from the same geometry
            // (once it has landed back in the tile the pair screen draws the tile again, in the same frame the
            // scanner stops drawing it: a frame with neither showed an empty tile)
            let scanning = self.scanner.is_some() || (self.scan_last.is_some() && !self.scan.settled_at(0.0));
            let front = scanning.then(|| {
                let vf = crate::scanner::viewfinder(ctx.content_rect(), top);
                let t = self.scan.value();
                let (fc, fr) = morph::ScanMorph { tile: tile_rect, vf, screen: ctx.content_rect() }.front(t);
                // the sweep eases off as the scanner closes back onto the tile, so the dashes are all home before
                // it lands (they would snap back in one frame)
                (fc, fr, motion::ease(t / 0.3))
            });
            let p = ui.painter();
            self.halo.paint(p, halo::Field { rect: field, centre: c, hole: tile * 0.74 + 8.0 }, time, 1.0, ok, front);
            self.halo.paint_rings(p, time);
            // no glow behind the tile: the mark is monochrome (the paired state lights its own green below)
            paint::shadow(p, tile_rect, morph::tile_radius(tile), 18.0, 0.55);
            if !scanning {
                // the mark traces itself as the screen opens, unless the splash has just drawn it into the tile;
                // a finished pairing turns the tile green and undraws the mark as the check draws in
                let fresh = self.splash.is_some_and(|sp| at <= sp + 0.56);
                let trace = if fresh { 1.0 } else { motion::ease(motion::linear(time, at + 0.1, 0.9)) };
                let mark = trace * (1.0 - success.map_or(0.0, |t| motion::ease(motion::linear(time, t, 0.35))));
                let geo = morph::ScanMorph { tile: tile_rect, vf: tile_rect, screen: ctx.content_rect() };
                geo.paint_tile(p, 0.0, morph::Look { ok, mark }, |_, _| {});
            }
            if let Some(t) = success {
                let ring = motion::tween(time, t, 0.45);
                let r = tile * 0.56;
                let pts = paint::arc_points(c, r, -std::f32::consts::FRAC_PI_2, ring * std::f32::consts::TAU);
                paint::round_line(p, &pts, Stroke::new(3.0, OK));
                check(p, c, r, motion::ease(motion::linear(time, t + 0.2, 0.3)), OK);
            }
            Frame::new().inner_margin(Margin::symmetric(GUTTER as i8, 0)).show(ui, |ui| {
                let w = ui.available_width().min(400.0);
                ui.vertical_centered(|ui| {
                    ui.set_max_width(w);
                    ui.add_space(4.0);
                    let title = match (success, self.paired) {
                        (Some(_), _) => "Paired",
                        (None, true) => "Connect a new desktop",
                        (None, false) => "Connect to your desktop",
                    };
                    rise(ui, motion::tween(time, at + 0.2, motion::ENTER), |ui| heading(ui, title, display(27.0), TEXT));
                    if success.is_some() {
                        ui.add_space(2.0);
                        rise(ui, motion::tween(time, at + 0.4, 0.4), |ui| {
                            ui.label(RichText::new("Connected to your desktop. Opening Medusa…").font(medium(16.0)).color(MUTED));
                        });
                        return;
                    }
                    ui.add_space(14.0);
                    ui.allocate_ui_with_layout(vec2(w, 0.0), Layout::top_down(Align::Min), |ui| {
                        ui.set_width(w);
                        self.pair_controls(ui, ctx, time, at, error.as_deref(), shake);
                    });
                });
            });
            ui.add_space(24.0 + bottom);
        });
    }

    /// Everything under the pair screen's title: the toggle, the steps for the chosen way, and its controls.
    fn pair_controls(&mut self, ui: &mut Ui, ctx: &egui::Context, time: f64, at: f64, error: Option<&str>, shake: f32) {
        let code = self.pair_mode == PairMode::Code;
        let step = |i: usize| motion::stagger(time, at + 0.35, i, 0.4);
        rise(ui, step(0), |ui| {
            if let Some(i) = widgets::segmented(ui, Id::unique("pair-mode"), &["Scan QR", "Enter code"], code as usize, time) {
                self.pair_mode = if i == 1 { PairMode::Code } else { PairMode::Scan };
                if i == 0 {
                    ctx.memory_mut(|m| m.focused().map(|f| m.surrender_focus(f))); // closes the keyboard
                }
            }
        });
        ui.add_space(14.0);
        let steps = if code { CODE_STEPS } else { SCAN_STEPS };
        for (i, text) in steps.iter().enumerate() {
            rise(ui, step(i + 1), |ui| step_row(ui, i + 1, text));
        }
        ui.add_space(10.0);
        rise(ui, step(4), |ui| {
            if !code {
                if let Some(e) = error {
                    error_line(ui, e);
                }
                if self.paired {
                    // a scanned code pairs straight away, so say so before Scan code, as Enter code does before Pair
                    replaces_line(ui);
                    ui.add_space(6.0);
                }
                if self.pair == PairState::Pairing {
                    // a link or a scanned code is being traded for the token
                    pair_button(ui, &self.pair, time, "Pair");
                } else {
                    let resp = widgets::pill_h(ui, "Scan QR code", Some(Icon::Qr), Kind::Primary, ui.available_width(), 52.0);
                    spot("scan", resp.rect);
                    if tapped(&resp) {
                        self.open_scanner();
                    }
                }
            } else {
                self.code_entry(ui, ctx, time, error, shake);
            }
            if self.paired && tapped(&pill(ui, "Keep the current desktop", None, Kind::Quiet, ui.available_width())) {
                self.cancel_pair();
            }
            if !self.paired {
                let demo = pill(ui, "Try the demo", None, Kind::Quiet, ui.available_width());
                spot("demo", demo.rect);
                if tapped(&demo) {
                    self.start_demo(time);
                }
            }
            ui.add_space(10.0);
            ui.horizontal_wrapped(|ui| {
                let (r, _) = ui.allocate_exact_size(vec2(16.0, 18.0), Sense::hover());
                icon(ui.painter(), Icon::Lock, r.center(), 14.0, FAINT);
                ui.label(RichText::new("Your phone and desktop must be on the same Wi-Fi.").font(caption()).color(FAINT));
            });
        });
    }

    /// The "Enter code" half: address and port, the six code boxes, Pair, and the token way behind a quiet link.
    fn code_entry(&mut self, ui: &mut Ui, ctx: &egui::Context, time: f64, error: Option<&str>, shake: f32) {
        host_port(ui, "pair", ("Desktop IP", &mut self.pair_host), &mut self.pair_port);
        ui.label(RichText::new("Code").font(caption()).color(MUTED));
        ui.with_visual_transform(TSTransform::from_translation(vec2(shake, 0.0)), |ui| {
            code_boxes(ui, &mut self.code, error.is_some(), time);
        });
        self.code = self.code.to_uppercase().chars().filter(|c| api::CODE_CHARS.contains(*c)).take(6).collect();
        if let Some(e) = error {
            error_line(ui, e);
        }
        if self.paired {
            replaces_line(ui);
        }
        ui.add_space(6.0);
        let label = if self.paired { "Replace and pair" } else { "Pair" };
        let resp = pair_button(ui, &self.pair, time, label);
        spot("pair", resp.rect);
        if resp.clicked() && self.pair != PairState::Pairing {
            android::haptic(android::Haptic::Tap);
            match api::pair_target(self.pair_host.trim(), self.pair_port.trim(), &self.code) {
                Ok(t) => self.begin_pair(ctx, t),
                Err(e) => {
                    self.pair = PairState::Error(e.into(), time);
                    android::haptic(android::Haptic::Reject);
                }
            }
        }
        ui.add_space(4.0);
        let (r, resp) = ui.allocate_exact_size(vec2(ui.available_width(), TAP), Sense::click());
        spot("token", r);
        let k = if motion::reduced() { self.advanced as u8 as f32 } else { ui.ctx().animate_bool_with_time(Id::unique("advanced-k"), self.advanced, 0.2) };
        let p = ui.painter();
        let label = "Use a token instead";
        let g = elided(ui, label, medium(15.0), MUTED, (r.width() - 60.0).max(1.0));
        let x = r.center().x - (g.size().x + 44.0) / 2.0;
        icon(p, Icon::Key, pos2(x + 9.0, r.center().y), 18.0, MUTED);
        p.galley(pos2(x + 26.0, r.center().y - g.size().y / 2.0), g.clone(), MUTED);
        // the chevron turns as the section opens
        let cc = pos2(x + 26.0 + g.size().x + 14.0, r.center().y);
        let a = k * std::f32::consts::FRAC_PI_2;
        let pts: Vec<Pos2> = [(-2.5, -5.0), (3.0, 0.0), (-2.5, 5.0)].iter().map(|&(x, y)| cc + egui::emath::Rot2::from_angle(a) * vec2(x, y)).collect();
        paint::round_line(p, &pts, Stroke::new(1.75, FAINT));
        if resp.clicked() {
            android::haptic(android::Haptic::Select);
            self.advanced = !self.advanced;
        }
        if k > 0.0 {
            rise(ui, k, |ui| {
                card(ui, |ui| {
                    widgets::field(ui, "Token", &mut self.pair_token, "From Settings › Phone remote", ime::Field::Secret);
                    let ready = !self.pair_host.trim().is_empty() && !self.pair_token.trim().is_empty();
                    ui.add_space(4.0);
                    ui.add_enabled_ui(ready, |ui| {
                        if tapped(&pill(ui, "Connect with token", Some(Icon::Link), Kind::Secondary, ui.available_width())) {
                            (self.host, self.port, self.token) = (self.pair_host.trim().into(), self.pair_port.trim().into(), self.pair_token.trim().into());
                            self.cancel_pair();
                            self.connect(ctx);
                        }
                    });
                });
            });
        }
    }

    // ------------------------------------------------------------ Home

    pub(crate) fn home(&mut self, ui: &mut Ui, ctx: &egui::Context, now: f64, time: f64, pad: Pad) -> bool {
        match (self.run.clone(), self.pending.clone()) {
            (Some(id), _) => self.run_view(ui, ctx, now, &id, time, pad),
            (None, Some(goal)) => {
                self.pending_view(ui, &goal, time, pad);
                false
            }
            (None, None) => {
                self.greeting(ui, time, pad);
                false
            }
        }
    }

    /// A goal just sent, before its run exists: already the user's message, laid out as the run will show it
    /// (the run takes its place without a move), with what is happening under it.
    fn pending_view(&mut self, ui: &mut Ui, goal: &str, time: f64, pad: Pad) {
        let live = !motion::reduced();
        self.live_fx |= live;
        ScrollArea::vertical().auto_shrink(false).id_salt("pending").show(ui, |ui| {
            ui.add_space(pad.top + 6.0);
            let w = ui.available_width();
            let max = (w * 0.82).min(460.0);
            let g = widgets::wrapped(ui, goal, body_large(), ON_LIGHT, max - 32.0, 12);
            let size = g.size() + vec2(32.0, 24.0);
            let (row, _) = ui.allocate_exact_size(vec2(w, size.y), Sense::hover());
            let bubble = Rect::from_min_size(pos2(row.right() - size.x, row.top()), size);
            spot("goal-bubble", bubble);
            let p = ui.painter();
            p.rect_filled(bubble, egui::CornerRadius { nw: 22, ne: 22, sw: 22, se: 6 }, RAISED);
            p.galley(bubble.min + vec2(16.0, 12.0), g, TEXT);
            let (r, _) = ui.allocate_exact_size(vec2(w, 16.0), Sense::hover());
            let g = elided(ui, "Sent", caption(), FAINT, w - 8.0);
            ui.painter().galley(pos2(r.right() - g.size().x - 4.0, r.top()), g, FAINT);
            ui.add_space(14.0);
            let (r, _) = ui.allocate_exact_size(vec2(w, 32.0), Sense::hover());
            let c = pos2(r.left() + 16.0, r.center().y);
            paint::avatar(ui.painter(), c, 16.0);
            widgets::text_at(ui.painter(), pos2(r.left() + 42.0, c.y), Align2::LEFT_CENTER, "Medusa", headline(), TEXT, 0.0);
            ui.add_space(6.0);
            let (r, _) = ui.allocate_exact_size(vec2(w, 24.0), Sense::hover());
            paint::typing_dots(ui.painter(), pos2(r.left() + 46.0, r.center().y), time, LIME);
            let g = elided(ui, "Starting the run on your desktop…", medium(14.0), MUTED, w - 80.0);
            ui.painter().galley(pos2(r.left() + 74.0, r.center().y - g.size().y / 2.0), g, MUTED);
        });
        self.scroll = 0.0;
    }

    fn greeting(&mut self, ui: &mut Ui, time: f64, pad: Pad) {
        let open: Vec<Run> = self
            .snap
            .as_ref()
            .map(|s| s.runs.iter().filter(|r| !finished(&r.status)).cloned().collect())
            .unwrap_or_default();
        let view_h = ui.max_rect().height();
        // heights measured on the last frame (fonts and card padding decide them), estimates before that
        let mid = Id::unique("greeting-measure");
        let (greet_h, head_h, row_h) = ui.ctx().data(|d| d.get_temp::<(f32, f32, f32)>(mid)).unwrap_or((GREETING_H, RESUME_HEAD, RESUME_ROW));
        let open = &open[..resume_cards_with(view_h - pad.top - pad.bottom, open.len(), greet_h, head_h, row_h)];
        let hello = greeting(local_hour());
        let enter = self.enter_at();
        let out = ScrollArea::vertical().auto_shrink(false).id_salt("home").show(ui, |ui| {
            ui.add_space(pad.top);
            let block = greet_h + if open.is_empty() { 0.0 } else { head_h + open.len() as f32 * row_h };
            ui.add_space(((view_h - pad.top - pad.bottom - block) / 2.0).max(8.0));
            let top = ui.cursor().top();
            let mut measured = (greet_h, head_h, row_h);
            ui.vertical_centered(|ui| {
                // the mark, still and monochrome (the splash lands here when the app opens on Home, already drawn)
                let (r, _) = ui.allocate_exact_size(vec2(64.0, 64.0), Sense::hover());
                self.anchor(Anchor::Mark, r.shrink(4.0), r.width() / 2.0, Color32::TRANSPARENT, time); // the launch iris closes on it as a circle of background
                let fresh = self.splash.is_some_and(|sp| self.enter_at() <= sp + 0.56);
                let trace = if fresh { 1.0 } else { motion::ease(motion::linear(time, self.enter_at(), 0.8)) };
                paint::mark(ui.painter(), r.shrink(4.0), trace, 1.4, 1.0);
                ui.add_space(10.0);
                heading(ui, hello, display(30.0), TEXT);
                ui.add_space(-2.0);
                heading(ui, "What should your agents build?", medium(17.0), MUTED);
                if let Some(line) = self.connecting_line(ui.ctx(), time) {
                    ui.add_space(10.0);
                    ui.label(RichText::new(line).font(caption()).color(MUTED));
                }
            });
            // the connecting line comes and goes, so it is left out of the measure
            if self.connecting_line(ui.ctx(), time).is_none() {
                measured.0 = ui.cursor().top() - top;
            }
            if !open.is_empty() {
                let head_top = ui.cursor().top();
                ui.add_space(26.0);
                let k = motion::tween(time, enter + 0.1, motion::ENTER);
                // the heading lines up with the cards' column, which a tablet centres
                let w = ui.available_width().min(520.0);
                let inset = (ui.available_width() - w) / 2.0;
                rise(ui, k, |ui| {
                    ui.horizontal(|ui| {
                        ui.spacing_mut().item_spacing.x = 0.0;
                        ui.add_space(inset);
                        ui.vertical(|ui| section(ui, "Pick up where you left off"));
                    })
                });
                measured.1 = ui.cursor().top() - head_top;
                let rows_top = ui.cursor().top();
                ui.vertical_centered(|ui| {
                    ui.set_max_width(w);
                    for (i, run) in open.iter().enumerate() {
                        let k = motion::stagger(time, enter + 0.2, i, motion::ENTER);
                        let goal = !self.growing(&run.id);
                        let resp = rise(ui, k, |ui| tap_card(ui, ("open", &run.id), |ui| open_run_row(ui, run, goal, time)));
                        // the run grows out of its card
                        self.anchor(Anchor::Run(run.id.clone()), resp.rect, R_CARD, SURFACE, time);
                        if tapped(&resp) {
                            self.hint(Anchor::Run(run.id.clone()), resp.rect, R_CARD, SURFACE, time); // it grows out of this one, not another for the same run
                            self.open_run(&run.id);
                        }
                        if working(&run.status) && self.live() {
                            self.ambient = true; // a stale "active" run from a sleeping desktop is not moving
                        }
                        ui.add_space(2.0);
                    }
                });
                measured.2 = (ui.cursor().top() - rows_top) / open.len() as f32;
            }
            ui.ctx().data_mut(|d| d.insert_temp(mid, measured));
            ui.add_space(pad.bottom);
        });
        self.scroll = out.state.clamped_offset().y;
    }

    /// A run as a chat: the goal as the user's message, Medusa's reply in a wide panel (what the run is doing in
    /// plain sentences, a link to the step it is on, the branch and agents as a short list), the plan as a checklist
    /// the desktop ticks off as the agents finish, the run's activity, and its actions nearest the thumb.
    fn run_view(&mut self, ui: &mut Ui, ctx: &egui::Context, now: f64, id: &str, time: f64, pad: Pad) -> bool {
        let Some(snap) = self.snap.clone() else {
            self.waiting(ui, ctx, time, pad, Skeleton::Run);
            return false;
        };
        let Some(run) = snap.runs.iter().find(|r| r.id == id).cloned() else {
            ui.add_space(pad.top);
            empty_state(ui, Icon::Runs, "This run is gone", "It is no longer in the desktop's list.");
            ui.vertical_centered(|ui| {
                if tapped(&pill(ui, "New run", Some(Icon::Compose), Kind::Primary, 180.0)) {
                    self.new_run();
                }
            });
            return false;
        };
        let mut timer = false;
        // a blocked run's reason is its main line, so the activity does not repeat it
        let said = blocked_reason(&run);
        let events: Vec<_> = snap.events.iter().filter(|e| e.run.as_deref() == Some(id) && Some(e.message.trim()) != said).collect();
        // the chat builds itself once per visit: the goal, then Medusa's reply (SSE updates do not replay it)
        let at = self.enter_at();
        let step = |i: usize| motion::stagger(time, at, i, 0.26);
        let live = self.live();
        self.live_fx |= live && working(&run.status);
        let focus = self.task_focus.clone().filter(|(r, _, at)| r == id && time - at < FOCUS_SECS);
        let out = ScrollArea::vertical().auto_shrink(false).stick_to_bottom(focus.is_none()).id_salt(("run", id)).show(ui, |ui| {
            ui.add_space(pad.top + 6.0);
            let w = ui.available_width();
            // the goal, as the user's message, with when it started under it
            rise(ui, step(0), |ui| {
                let max = (w * 0.82).min(460.0);
                let g = widgets::wrapped(ui, &run.goal, body_large(), ON_LIGHT, max - 32.0, 12);
                let size = g.size() + vec2(32.0, 24.0);
                let (row, _) = ui.allocate_exact_size(vec2(w, size.y), Sense::hover());
                let bubble = Rect::from_min_size(pos2(row.right() - size.x, row.top()), size);
                spot("goal-bubble", bubble);
                let p = ui.painter();
                p.rect_filled(bubble, egui::CornerRadius { nw: 22, ne: 22, sw: 22, se: 6 }, RAISED);
                p.galley(bubble.min + vec2(16.0, 12.0), g, TEXT);
                if run.created > 0.0 {
                    let (r, _) = ui.allocate_exact_size(vec2(w, 16.0), Sense::hover());
                    let g = elided(ui, &format!("Started {} ago", ago_long(now - run.created)), caption(), FAINT, w - 8.0);
                    ui.painter().galley(pos2(r.right() - g.size().x - 4.0, r.top()), g, FAINT);
                }
            });
            ui.add_space(14.0);

            // Medusa's reply, a wide panel
            rise(ui, step(1), |ui| {
                panel(ui, |ui| {
                    let w = ui.available_width();
                    let (r, _) = ui.allocate_exact_size(vec2(w, 28.0), Sense::hover());
                    let c = pos2(r.left() + 14.0, r.center().y);
                    paint::avatar(ui.painter(), c, 14.0);
                    widgets::text_at(ui.painter(), pos2(r.left() + 36.0, c.y), Align2::LEFT_CENTER, "Medusa", headline(), TEXT, 0.0);
                    if let Some(started) = running_since(&run) {
                        timer = true;
                        let t = clock(now - started);
                        let tr = widgets::text_at(ui.painter(), pos2(r.right(), c.y), Align2::RIGHT_CENTER, &t, mono(13.0), MUTED, 0.0);
                        icon(ui.painter(), Icon::Clock, pos2(tr.left() - 10.0, c.y), 13.0, FAINT);
                    }
                    ui.add_space(8.0);
                    // the run's line in plain sentences, with the step it is on as a link into the checklist
                    let current = current_task(&run).filter(|_| !finished(&run.status));
                    let line = run_line(&run);
                    let mut job = egui::text::LayoutJob::default();
                    job.wrap.max_width = w;
                    let plain = egui::TextFormat { font_id: body_large(), color: TEXT, line_height: Some(22.0), ..Default::default() };
                    job.append(&line, 0.0, plain.clone());
                    let mut link = None;
                    if let Some(t) = current {
                        let lead = if t.status == "blocked" { " Stopped at " } else { " Now on " };
                        job.append(lead, 0.0, plain.clone());
                        let start = job.text.chars().count();
                        let f = egui::TextFormat { color: LIME, underline: Stroke::new(1.0, LIME.gamma_multiply(0.6)), ..plain.clone() };
                        job.append(&t.title, 0.0, f);
                        link = Some((start, job.text.chars().count(), t.id.clone()));
                        job.append(".", 0.0, plain);
                    }
                    let g = ui.painter().layout_job(job);
                    let (r, resp) = ui.allocate_exact_size(g.size(), Sense::click());
                    if let Some((start, end, task)) = link {
                        let at = g.pos_from_cursor(egui::text::CCursor::new(start + 1)).translate(r.min.to_vec2());
                        spot("task-link", at.expand2(vec2(2.0, 0.0)));
                        let hit = resp.interact_pointer_pos().map(|q| g.cursor_from_pos(q - r.min).index.0);
                        if tapped(&resp) && hit.is_some_and(|i| (start..end).contains(&i)) {
                            android::haptic(android::Haptic::Select);
                            self.task_focus = Some((run.id.clone(), task, time));
                        }
                    }
                    ui.painter().galley(r.min, g, TEXT);
                    if let Some(hint) = blocked_hint(&run) {
                        ui.add_space(4.0);
                        let g = widgets::wrapped(ui, hint, body(), MUTED, w, 2);
                        let (r, _) = ui.allocate_exact_size(g.size(), Sense::hover());
                        ui.painter().galley(r.min, g, MUTED);
                    }
                    // the facts as a short list with bold labels
                    let agents = run_agents(&run);
                    let facts: Vec<(&str, String)> = [("Branch", run.branch.clone()), ("Lead", run.lead.clone()), ("Workers", agents), ("Cost", run.spent.map(|c| c.line()).unwrap_or_default())].into_iter().filter(|(_, v)| !v.is_empty()).collect();
                    if !facts.is_empty() {
                        ui.add_space(8.0);
                        for (label, value) in facts {
                            bullet(ui, label, &value, w);
                        }
                    }
                    // what it is doing right now: the typing dots are the live status, the words stay still
                    if let Some(doing) = live_step(&run).filter(|_| live) {
                        ui.add_space(6.0);
                        let (r, _) = ui.allocate_exact_size(vec2(w, 24.0), Sense::hover());
                        paint::typing_dots(ui.painter(), pos2(r.left() + 4.0, r.center().y), time, LIME);
                        let g = elided(ui, &format!("{doing}…"), medium(14.0), MUTED, w - 32.0);
                        ui.painter().galley(pos2(r.left() + 32.0, r.center().y - g.size().y / 2.0), g, MUTED);
                    }
                });
            });
            ui.add_space(12.0);

            // the plan, as a checklist the desktop ticks off
            if !run.tasks.is_empty() {
                rise(ui, step(2), |ui| {
                    panel(ui, |ui| {
                        ui.spacing_mut().item_spacing.y = 0.0;
                        let w = ui.available_width();
                        let (r, _) = ui.allocate_exact_size(vec2(w, 24.0), Sense::hover());
                        widgets::text_at(ui.painter(), r.left_center(), Align2::LEFT_CENTER, "Plan", semibold(16.0), TEXT, 0.0);
                        let s = widgets::text_at(ui.painter(), r.right_center(), Align2::RIGHT_CENTER, &done_line(&run), medium(14.0), MUTED, 0.0);
                        spot("checklist-summary", s);
                        ui.add_space(8.0);
                        let (done, total) = progress_of(&run);
                        let target = if total == 0 { 0.0 } else { done as f32 / total as f32 };
                        let shown = if motion::reduced() { target } else { ui.ctx().animate_value_with_time(Id::unique(("progress", &run.id)), target, 0.6) };
                        let (r, _) = ui.allocate_exact_size(vec2(w, PROGRESS_H), Sense::hover());
                        widgets::bar_in(ui.painter(), r, shown, progress_color(&run.status));
                        ui.add_space(6.0);
                        let n = run.tasks.len();
                        for (i, t) in run.tasks.iter().enumerate() {
                            let lit = focus.as_ref().filter(|(_, task, _)| *task == t.id).map(|(_, _, at)| *at);
                            let k = self.stone_k(&run.id, t, time);
                            let held = self.stone_of(t).map(|s| if s.held > 0 || s.worn { format!("Set in stone · {}", s.note) } else { "Set in stone".into() });
                            let (row, ticking) = checklist_row(ui, &run, t, i + 1 == n, now, time, live, lit, (k, held));
                            timer |= ticking;
                            // a finished step opens its changes under it, fetched from the desktop on the tap
                            if t.status == "accepted" {
                                let open = self.changes.as_ref().is_some_and(|(r, k, _)| *r == run.id && *k == t.id);
                                let hit = ui.interact(row, Id::unique(("changes", &run.id, &t.id)), Sense::click());
                                spot(["done-step-0", "done-step-1", "done-step-2"][i.min(2)], row);
                                let counts = self.hold_step(ctx, &run, t, &hit, time);
                                if counts && tapped(&hit) && self.live() {
                                    android::haptic(android::Haptic::Select);
                                    self.changes = (!open).then(|| (run.id.clone(), t.id.clone(), None));
                                    if !open && self.demo {
                                        self.changes = Some((run.id.clone(), t.id.clone(), Some(Ok((crate::demo::DIFF.into(), false)))));
                                    } else if !open {
                                        api::spawn_diff(self.base(), self.token.trim().into(), run.id.clone(), t.id.clone(), self.actions.0.clone(), ctx.clone());
                                    }
                                }
                                if open {
                                    let got = self.changes.as_ref().and_then(|c| c.2.clone());
                                    changes_block(ui, got.as_ref(), time);
                                    self.stone_button(ui, ctx, &run, t, time);
                                }
                            }
                            if let Some(at) = lit {
                                let flag = Id::unique(("focus-scrolled", at.to_bits()));
                                if !ui.ctx().data(|d| d.get_temp::<bool>(flag).unwrap_or(false)) {
                                    ui.scroll_to_rect(row, Some(Align::Center));
                                    ui.ctx().data_mut(|d| d.insert_temp(flag, true));
                                }
                            }
                        }
                        // under the steps, so nothing jumps when the first one is set and this goes
                        if snap.stones.as_ref().is_some_and(|s| s.is_empty()) && run.tasks.iter().any(|t| t.settable) {
                            ui.add_space(4.0);
                            crate::stone::hint(ui, "Press and hold a finished step to set it in stone. No agent can change it after that.");
                        }
                    });
                });
            }

            // activity
            if !events.is_empty() {
                ui.add_space(14.0);
                rise(ui, step(3), |ui| {
                    ui.horizontal(|ui| {
                        ui.add_space(6.0);
                        ui.label(RichText::new("Activity").font(caption()).color(FAINT));
                    });
                    for e in events.iter().rev().take(6).rev() {
                        ui.horizontal_top(|ui| {
                            ui.add_space(6.0);
                            ui.spacing_mut().item_spacing.x = 10.0;
                            let (r, _) = ui.allocate_exact_size(vec2(34.0, 18.0), Sense::hover());
                            ui.painter().text(r.left_center(), Align2::LEFT_CENTER, ago(now - e.at), mono(12.0), FAINT);
                            let g = widgets::wrapped(ui, &e.message, body(), MUTED, ui.available_width(), 3);
                            let (r, _) = ui.allocate_exact_size(g.size(), Sense::hover());
                            ui.painter().galley(r.min, g, MUTED);
                        });
                    }
                });
            }
            ui.add_space(16.0);

            // actions, nearest the thumb
            let st = run.status.as_str();
            let op = |op: &str| serde_json::json!({ "op": op, "run": run.id });
            // a button whose action is on its way says so until the desktop answers ("Pausing run")
            let in_flight = (self.busy && self.last_run == run.id).then(|| self.last_op.clone());
            let doing = |op: &str, label: &'static str| if in_flight.as_deref() == Some(op) { busy_label(op) } else { label };
            rise(ui, step(4), |ui| {
                ui.add_enabled_ui(!self.busy && self.live(), |ui| {
                    let bw = ((ui.available_width() - 8.0) / 2.0).min(220.0);
                    // stopped by a stone: letting go of it is the way on, then Resume
                    let hit = run.tasks.iter().filter(|t| t.status == "blocked").flat_map(|t| &t.stopped).find(|id| snap.stones.iter().flatten().any(|s| s.id == **id));
                    if let Some(id) = hit.filter(|_| matches!(st, "blocked" | "paused")) {
                        let b = pill(ui, "Release the stone", Some(Icon::Stone), Kind::Secondary, bw.max(190.0));
                        spot("release-stone", b.rect);
                        if tapped(&b) {
                            self.hint(Anchor::Sheet, b.rect, b.rect.height() / 2.0, RAISED, time);
                            self.open_sheet(Sheet::Unstone(id.clone()));
                        }
                    }
                    if crate::recap::has_recap(&run) {
                        let b = pill(ui, "Share a recap", Some(Icon::Share), Kind::Secondary, bw);
                        spot("share-recap", b.rect);
                        if tapped(&b) && self.demo {
                            self.say(DEMO_ONLY, WARN, time, 3.5);
                        } else if tapped(&b) {
                            self.hint(Anchor::Sheet, b.rect, R_CONTROL, SURFACE, time);
                            self.open_share(ctx, &run.id);
                        }
                    }
                    ui.horizontal(|ui| {
                        if finished(st) {
                            // the same goal as a new run, from the latest code
                            if tapped(&pill(ui, doing("again", "Run again"), Some(Icon::Refresh), Kind::Primary, bw)) {
                                self.await_new = Some(snap.runs.first().map(|r| r.id.clone()).unwrap_or_default());
                                self.act(ctx, op("again"));
                            }
                            ui.add_space(8.0);
                            ui.label(RichText::new(if st == "merged" { "Merged." } else { "Cancelled." }).font(body()).color(MUTED));
                            return;
                        }
                        if st == "ready" {
                            let b = pill(ui, doing("merge", "Merge run"), Some(Icon::Merge), Kind::Primary, bw);
                            if tapped(&b) {
                                self.hint(Anchor::Sheet, b.rect, b.rect.height() / 2.0, ACCENT, time);
                                self.open_sheet(Sheet::Merge(run.id.clone()));
                            }
                        }
                        if working(st) && tapped(&pill(ui, doing("pause", "Pause run"), Some(Icon::Pause), Kind::Secondary, bw)) {
                            self.act(ctx, op("pause"));
                        }
                        let resume = if run.awaiting == "plan" { "Approve plan" } else { "Resume run" };
                        if matches!(st, "paused" | "blocked") && tapped(&pill(ui, doing("resume", resume), Some(Icon::Play), Kind::Primary, bw)) {
                            self.act(ctx, op("resume"));
                        }
                        let b = pill(ui, doing("cancel", "Cancel run"), Some(Icon::Close), Kind::Secondary, bw);
                        if self.sheet.is_none() {
                            self.anchor(Anchor::Sheet, b.rect, b.rect.height() / 2.0, RAISED, time);
                        }
                        if tapped(&b) {
                            self.hint(Anchor::Sheet, b.rect, b.rect.height() / 2.0, RAISED, time);
                            self.open_sheet(Sheet::Cancel(run.id.clone()));
                        }
                    });
                });
            });
            ui.add_space(pad.bottom);
        });
        self.scroll = out.state.clamped_offset().y;
        timer
    }

    // ------------------------------------------------------------ Tasks

    /// The project's overview: what needs you or is working ("Important", collapsible), every run, what the runs
    /// made (a gallery of results), and a short grouped list into agents, settings and history. While searching,
    /// the runs that match what is typed instead.
    pub(crate) fn tasks(&mut self, ui: &mut Ui, ctx: &egui::Context, now: f64, time: f64, pad: Pad) -> bool {
        let Some(snap) = self.snap.clone() else {
            self.waiting(ui, ctx, time, pad, Skeleton::Tasks);
            return false;
        };
        let live = self.live();
        if let Some(q) = self.search.clone() {
            self.search_results(ui, &snap, &q, now, time, pad);
            return false;
        }
        let at = self.enter_at();
        let important = important_runs(&snap);
        let made = made_runs(&snap);
        let out = ScrollArea::vertical().auto_shrink(false).id_salt("tasks").show(ui, |ui| {
            ui.add_space(pad.top + 4.0);
            let w = ui.available_width();
            // Important · N, folding away on a tap
            let head = fold_head(ui, &format!("Important · {}", important.len()), self.important_open);
            spot("important", head.rect);
            if tapped(&head) {
                android::haptic(android::Haptic::Select);
                self.important_open = !self.important_open;
            }
            let k = if motion::reduced() {
                f32::from(u8::from(self.important_open))
            } else {
                ui.ctx().animate_bool_with_time_and_easing(Id::unique("important-open"), self.important_open, 0.24, motion::ease)
            };
            let mid = Id::unique("important-h");
            let full_h = ui.ctx().data(|d| d.get_temp::<f32>(mid)).unwrap_or(important.len().max(1) as f32 * IMPORTANT_ROW);
            if k > 0.0 {
                let top = ui.cursor().top();
                let rect = Rect::from_min_size(pos2(ui.max_rect().left(), top), vec2(w, full_h.max(1.0)));
                let clip = Rect::from_min_size(rect.min, vec2(w, full_h * k)).intersect(ui.clip_rect());
                let mut child = ui.new_child(UiBuilder::new().max_rect(rect).layout(Layout::top_down(Align::Min)));
                child.set_clip_rect(clip);
                child.spacing_mut().item_spacing.y = 0.0;
                if important.is_empty() {
                    let (r, _) = child.allocate_exact_size(vec2(w, 44.0), Sense::hover());
                    let g = elided(&child, "Nothing needs you right now.", body(), MUTED, w - 12.0);
                    child.painter().galley(pos2(r.left() + 6.0, r.center().y - g.size().y / 2.0), g, MUTED);
                }
                for (i, run) in important.iter().enumerate() {
                    let goal = !self.growing(&run.id);
                    let resp = rise(&mut child, motion::stagger(time, at, i, 0.3), |ui| important_row(ui, run, &snap, now, time, live, goal));
                    self.anchor(Anchor::Run(run.id.clone()), resp.rect, 14.0, SURFACE, time);
                    self.live_fx |= live && working(&run.status) && !motion::reduced();
                    if tapped(&resp) {
                        self.hint(Anchor::Run(run.id.clone()), resp.rect, 14.0, SURFACE, time); // it grows out of this one, not another for the same run
                        self.open_run_from(&run.id);
                    }
                }
                let used = child.min_rect().height();
                ui.ctx().data_mut(|d| d.insert_temp(mid, used));
                ui.allocate_exact_size(vec2(w, used * k), Sense::hover());
            }
            ui.add_space(4.0);
            // every run, one level in
            let all = plain_row(ui, "All runs", &snap.runs.len().to_string());
            spot("all-runs", all.rect);
            self.anchor(Anchor::Page(Page::Runs), all.rect, 14.0, SURFACE, time);
            if tapped(&all) {
                self.page = Some(Page::Runs);
            }
            // goals the desktop starts by itself; a tap asks before removing one
            if !snap.schedules.is_empty() {
                ui.add_space(10.0);
                group_head(ui, &format!("Scheduled · {}", snap.schedules.len()));
                card_with(ui, Margin::same(4), |ui| {
                    ui.spacing_mut().item_spacing.y = 0.0;
                    for (i, x) in snap.schedules.iter().enumerate() {
                        let row = crate::choice_row(ui, if x.daily { Icon::Refresh } else { Icon::Clock }, &x.goal, &crate::when(x.at, x.daily, now), TEXT, None);
                        spot(["schedule-0", "schedule-1", "schedule-2"][i.min(2)], row.rect);
                        if tapped(&row) {
                            self.hint(Anchor::Sheet, row.rect, 16.0, RAISED, time);
                            self.open_sheet(Sheet::Unschedule(x.id.clone()));
                        }
                    }
                });
            }
            // what the runs made, a row of result cards that runs off the edge
            if !made.is_empty() {
                ui.add_space(14.0);
                let (r, _) = ui.allocate_exact_size(vec2(w, 34.0), Sense::hover());
                widgets::text_at(ui.painter(), pos2(r.left() + 4.0, r.center().y), Align2::LEFT_CENTER, "Made here", display(22.0), TEXT, -0.01);
                ui.add_space(6.0);
                let out = ScrollArea::horizontal().id_salt("made-here").auto_shrink([false, true]).scroll_bar_visibility(egui::scroll_area::ScrollBarVisibility::AlwaysHidden).show(ui, |ui| {
                    ui.horizontal(|ui| {
                        ui.spacing_mut().item_spacing.x = 12.0;
                        for run in &made {
                            let resp = output_card(ui, run, &snap, now, MADE_W, MADE_PREVIEW, !self.growing(&run.id));
                            self.anchor(Anchor::Run(run.id.clone()), resp.rect, R_CARD, PAPER, time);
                            if tapped(&resp) {
                                self.hint(Anchor::Run(run.id.clone()), resp.rect, R_CARD, PAPER, time); // it grows out of this one, not another for the same run
                                self.open_run_from(&run.id);
                            }
                        }
                    });
                });
                spot("made-here", Rect::from_min_size(out.inner_rect.min, vec2(out.inner_rect.width(), out.content_size.y)));
            }
            // the rest, as one grouped list
            ui.add_space(16.0);
            let ready = snap.agents.iter().filter(|a| a.ready).count();
            let done = snap.runs.iter().filter(|r| finished(&r.status)).count();
            rise(ui, motion::tween(time, at + 0.1, motion::ENTER), |ui| {
                card_with(ui, Margin::ZERO, |ui| {
                    ui.spacing_mut().item_spacing.y = 0.0;
                    let agents = list_row(ui, Icon::Agents, MUTED, "Agents & usage", &format!("{ready} of {} ready", snap.agents.len()), true, true, false);
                    spot("row-agents", agents.rect);
                    if tapped(&agents) {
                        self.hint(Anchor::Tab(Tab::Desktop), agents.rect, 0.0, SURFACE, time);
                        self.go_tab(Tab::Desktop);
                    }
                    for (kind, label, value, page, last) in [(Icon::Gear, "Settings", String::new(), Page::Settings, false), (Icon::History, "History", format!("{done} done"), Page::History, true)] {
                        let row = list_row(ui, kind, MUTED, label, &value, true, false, last);
                        self.anchor(Anchor::Page(page), row.rect, 0.0, SURFACE, time);
                        if tapped(&row) {
                            self.page = Some(page);
                        }
                    }
                });
            });
            ui.add_space(pad.bottom);
        });
        self.scroll = out.state.clamped_offset().y;
        false
    }

    /// Tasks while searching: every run whose goal, branch, steps or status has all the words typed, as they are typed.
    fn search_results(&mut self, ui: &mut Ui, snap: &Snapshot, q: &str, now: f64, time: f64, pad: Pad) {
        let live = self.live();
        let hits: Vec<&Run> = snap.runs.iter().filter(|r| matches_query(r, q)).collect();
        let out = ScrollArea::vertical().auto_shrink(false).id_salt("search").show(ui, |ui| {
            ui.add_space(pad.top + 4.0);
            ui.spacing_mut().item_spacing.y = 0.0;
            if hits.is_empty() {
                empty_state(ui, Icon::Search, "No runs match", "Try fewer words, a branch name or a step.");
            } else {
                let what = if q.trim().is_empty() { format!("{} runs", hits.len()) } else { format!("{} of {} runs", hits.len(), snap.runs.len()) };
                group_head(ui, &what);
                ui.add_space(4.0);
            }
            for run in hits {
                let resp = important_row(ui, run, snap, now, time, live, !self.growing(&run.id));
                self.anchor(Anchor::Run(run.id.clone()), resp.rect, 14.0, SURFACE, time);
                self.live_fx |= live && working(&run.status) && !motion::reduced();
                if tapped(&resp) {
                    ui.ctx().memory_mut(|m| m.surrender_focus(Id::unique("search")));
                    self.hint(Anchor::Run(run.id.clone()), resp.rect, 14.0, SURFACE, time); // it grows out of this one, not another for the same run
                    self.open_run_from(&run.id);
                }
            }
            ui.add_space(pad.bottom);
        });
        self.scroll = out.state.clamped_offset().y;
    }

    // ------------------------------------------------------------ Outputs

    /// What the runs made: a card per run with results or a branch ready to merge, newest first.
    pub(crate) fn outputs(&mut self, ui: &mut Ui, ctx: &egui::Context, now: f64, time: f64, pad: Pad) {
        let Some(snap) = self.snap.clone() else {
            self.waiting(ui, ctx, time, pad, Skeleton::Tasks);
            return;
        };
        let at = self.enter_at();
        let made = made_runs(&snap);
        let out = ScrollArea::vertical().auto_shrink(false).id_salt("outputs").show(ui, |ui| {
            ui.add_space(pad.top);
            let ready = made.iter().filter(|r| r.status == "ready").count();
            let sub = match (ready, made.len()) {
                (_, 0) => String::new(),
                (0, n) => format!("{n} results"),
                (r, _) => format!("{r} ready to merge"),
            };
            big_title(ui, "Outputs", (!sub.is_empty()).then_some((sub.as_str(), MUTED)));
            if made.is_empty() {
                empty_state(ui, Icon::Outputs, "Nothing made yet", "What your runs make shows up here, ready to merge.");
            }
            let w = ui.available_width();
            for (i, run) in made.iter().enumerate() {
                let goal = !self.growing(&run.id);
                let h = preview_height(ui, run, w, 150.0);
                let resp = rise(ui, motion::stagger(time, at, i, motion::ENTER), |ui| output_card(ui, run, &snap, now, w, h, goal));
                self.anchor(Anchor::Run(run.id.clone()), resp.rect, R_CARD, PAPER, time);
                if tapped(&resp) {
                    self.hint(Anchor::Run(run.id.clone()), resp.rect, R_CARD, PAPER, time); // it grows out of this one, not another for the same run
                    self.open_run_from(&run.id);
                }
                ui.add_space(14.0);
            }
            ui.add_space(pad.bottom);
        });
        self.scroll = out.state.clamped_offset().y;
    }

    // ------------------------------------------------------------ Desktop

    /// The desktop this phone drives: its link, the agents with their 5-hour and weekly usage (pull down to refresh
    /// it), and a grouped list into settings, activity, history and about.
    pub(crate) fn desktop(&mut self, ui: &mut Ui, ctx: &egui::Context, time: f64, pad: Pad) {
        let Some(snap) = self.snap.clone() else {
            self.waiting(ui, ctx, time, pad, Skeleton::Agents);
            return;
        };
        let at = self.enter_at();
        if self.pull_track(ctx, ui.max_rect(), time) {
            self.refresh_usage(ctx);
        }
        let (state, color) = self.conn_label();
        let out = ScrollArea::vertical().auto_shrink(false).id_salt("desktop").show(ui, |ui| {
            ui.add_space(pad.top);
            self.pull_space(ui, time);
            let ready = snap.agents.iter().filter(|a| a.ready).count();
            let sub = if snap.refreshing { "Refreshing usage…".to_string() } else { format!("{ready} of {} agents ready", snap.agents.len()) };
            big_title(ui, "Desktop", Some((&sub, MUTED)));
            rise(ui, motion::tween(time, at, motion::ENTER), |ui| {
                card_with(ui, Margin::ZERO, |ui| {
                    let name = if snap.app.is_empty() { "Your desktop".to_string() } else { format!("{} on your desktop", snap.app) };
                    let sub = if snap.root.is_empty() { self.base() } else { snap.root.clone() };
                    info_row(ui, Icon::Laptop, &name, &format!("{state} · {sub}"), color);
                });
            });
            ui.add_space(14.0);
            if let Some(pool) = &snap.pool {
                group_head(ui, "Team workspace");
                ui.add_space(6.0);
                card(ui, |ui| {
                    let (badge, badge_color) = pool_status_chip(pool);
                    chip(ui, &badge, badge_color);
                    if let Some(status) = &pool.status
                        && *status != badge
                    {
                        ui.label(RichText::new(status).font(body()).color(MUTED));
                    }
                    ui.label(RichText::new(format!("{} API calls left today", pool.remaining)).font(body()).color(TEXT));
                    ui.label(RichText::new(format!("{} volunteers · {} compute workers", pool.volunteers, pool.compute)).font(body()).color(MUTED));
                    let control = |this: &mut Self, ui: &mut Ui, label: &str, op: &'static str, id: &str| {
                        ui.add_enabled_ui(this.live() && !this.busy, |ui| {
                            let b = pill(ui, label, None, Kind::Secondary, ui.available_width());
                            if tapped(&b) {
                                this.hint(Anchor::Sheet, b.rect, b.rect.height() / 2.0, RAISED, time);
                                this.open_sheet(Sheet::Pool {
                                    op,
                                    root: snap.root.clone(),
                                    revision: pool.revision,
                                    id: id.into(),
                                    answer: None,
                                });
                            }
                        });
                    };
                    if pool.sharing {
                        control(self, ui, "Pause sharing", "poolPause", "");
                    }
                    ui.label(RichText::new(pool_handoff(pool)).font(caption()).color(FAINT));
                    if pool.jobs.is_empty() {
                        ui.add_space(4.0);
                        ui.label(RichText::new("No shared team tasks right now.").font(caption()).color(MUTED));
                    }
                    for job in &pool.jobs {
                        ui.add_space(10.0);
                        let (sep, _) = ui.allocate_exact_size(vec2(ui.available_width(), 1.0), Sense::hover());
                        ui.painter().hline(sep.x_range(), sep.center().y, Stroke::new(1.0, LINE));
                        ui.add_space(6.0);
                        ui.push_id(&job.id, |ui| {
                            let stage_line = match (job.stage.trim(), job.status.as_deref()) {
                                ("", Some(st)) => st.to_string(),
                                (stage, Some(st)) if !st.eq_ignore_ascii_case(stage) => format!("{stage} · {st}"),
                                (stage, _) => stage.to_string(),
                            };
                            if !stage_line.is_empty() {
                                ui.label(RichText::new(stage_line).font(caption()).color(MUTED));
                            }
                            ui.label(RichText::new(&job.goal).font(semibold(15.0)).color(TEXT));
                            if let Some(handoff) = job.desktop_handoff.as_deref().or_else(|| job_handoff(pool, job)) {
                                ui.label(RichText::new(handoff).font(caption()).color(FAINT));
                            }
                            if job.can_accept {
                                control(self, ui, "Volunteer", "poolAccept", &job.id);
                            }
                            if job.can_answer {
                                ui.add_space(4.0);
                                ui.label(RichText::new("Answer").font(caption()).color(MUTED));
                                let field_id = Id::unique(("pool-answer", job.id.as_str()));
                                let prev = self.pool_answers.get(&job.id).cloned().unwrap_or_default();
                                let mut draft = prev.clone();
                                let mut ime_action = None;
                                let enabled = self.live() && !self.busy;
                                ui.add_enabled_ui(enabled, |ui| {
                                    egui::ScrollArea::vertical().max_height(125.0).show(ui, |ui| {
                                    let out = egui::TextEdit::multiline(&mut draft)
                                        .id(field_id)
                                        .hint_text(RichText::new("Write your answer for the team…").color(FAINT))
                                        .font(egui::FontId::proportional(15.0))
                                        .desired_rows(3)
                                        .desired_width(f32::INFINITY)
                                        .margin(Margin::symmetric(12, 10))
                                        .show(ui);
                                    ime_action = ime::sync(ctx, &out.response, &mut draft, ime::Field::Prose);
                                    if out.response.has_focus() {
                                        widgets::focus_ring(ui.painter(), out.response.rect.expand(2.5), R_CONTROL + 2.5);
                                    }
                                    });
                                });
                                if draft != prev {
                                    if draft.is_empty() {
                                        self.pool_answers.remove(&job.id);
                                    } else {
                                        self.pool_answers.insert(job.id.clone(), draft.clone());
                                    }
                                }
                                let trimmed = draft.trim().to_string();
                                let over = trimmed.len() > crate::api::POOL_ANSWER_MAX_BYTES;
                                if over {
                                    ui.label(RichText::new("Answer must be 24 KiB or less.").font(caption()).color(ERR));
                                }
                                let can_send = enabled && !trimmed.is_empty() && !over;
                                let send_resp = ui
                                    .add_enabled_ui(can_send, |ui| pill(ui, "Send answer", None, Kind::Primary, ui.available_width()))
                                    .inner;
                                if can_send && (tapped(&send_resp) || ime_action == Some(ime::Action::Send)) {
                                    ctx.memory_mut(|m| m.surrender_focus(field_id));
                                    self.hint(Anchor::Sheet, send_resp.rect, send_resp.rect.height() / 2.0, ACCENT, time);
                                    self.open_sheet(Sheet::Pool {
                                        op: "poolAnswer",
                                        root: snap.root.clone(),
                                        revision: pool.revision,
                                        id: job.id.clone(),
                                        answer: Some(trimmed),
                                    });
                                } else if ime_action.is_some() && trimmed.is_empty() {
                                    ctx.memory_mut(|m| m.surrender_focus(field_id));
                                }
                            }
                            if job.can_release {
                                control(self, ui, "Release task", "poolRelease", &job.id);
                            }
                            if pool.can_approve && job.can_approve {
                                control(self, ui, "Approve API call", "poolApprove", &job.id);
                            }
                        });
                    }
                });
                ui.add_space(14.0);
            }
            group_head(ui, "Agents & usage");
            ui.add_space(6.0);
            if snap.agents.is_empty() {
                empty_state(ui, Icon::Agents, "No agents yet", "Sign in to a provider in the desktop app.");
            } else {
                // one grouped list, an agent per row split by hairlines; pull down to refresh the usage
                let now = now_ms();
                rise(ui, motion::tween(time, at + 0.05, motion::ENTER), |ui| {
                    card_with(ui, Margin { left: 16, right: 16, top: 4, bottom: 4 }, |ui| {
                        ui.spacing_mut().item_spacing.y = 0.0;
                        let n = snap.agents.len();
                        for (i, a) in snap.agents.iter().enumerate() {
                            let a = steady(ui.ctx(), a, snap.refreshing);
                            agent_row(ui, &a, now, i + 1 == n);
                        }
                    });
                });
            }
            if !snap.connections.is_empty() {
                ui.add_space(16.0);
                group_head(ui, "Connected apps");
                ui.add_space(6.0);
                card_with(ui, Margin::ZERO, |ui| {
                    ui.spacing_mut().item_spacing.y = 0.0;
                    let n = snap.connections.len();
                    for (i, c) in snap.connections.iter().enumerate() {
                        let state = if c.live { "Connected" } else if c.used { "Not open" } else { "Not seen yet" };
                        app_row(ui, c, state, i + 1 == n);
                    }
                });
            }
            ui.add_space(16.0);
            let done = snap.runs.iter().filter(|r| finished(&r.status)).count();
            let mut rows: Vec<MoreRow> = vec![
                (Icon::Gear, "Settings", String::new(), Page::Settings),
                (Icon::Activity, "Activity", format!("{} events", snap.events.len()), Page::Activity),
                (Icon::History, "History", format!("{done} done"), Page::History),
                (Icon::Info, "About", format!("v{}", env!("CARGO_PKG_VERSION")), Page::About),
            ];
            if let Some(stones) = &snap.stones {
                rows.insert(1, (Icon::Stone, "Set in stone", stones.len().to_string(), Page::Stones));
            }
            rise(ui, motion::tween(time, at + 0.1, motion::ENTER), |ui| {
                card_with(ui, Margin::ZERO, |ui| {
                    ui.spacing_mut().item_spacing.y = 0.0;
                    let n = rows.len();
                    for (i, (kind, label, value, page)) in rows.into_iter().enumerate() {
                        let row = list_row(ui, kind, MUTED, label, &value, true, i == 0, i + 1 == n);
                        self.anchor(Anchor::Page(page), row.rect, 0.0, SURFACE, time);
                        if tapped(&row) {
                            self.page = Some(page);
                        }
                    }
                });
            });
            ui.add_space(pad.bottom);
        });
        self.scroll = out.state.clamped_offset().y;
    }

    pub(crate) fn more_page(&mut self, ui: &mut Ui, ctx: &egui::Context, now: f64, page: Page, time: f64, pad: Pad) -> bool {
        let at = self.enter_at();
        let mut timer = false;
        let snap = self.snap.clone().unwrap_or_default();
        let list = matches!(page, Page::Runs | Page::History | Page::Activity);
        let live = self.live();
        if list && self.pull_track(ctx, ui.max_rect(), time) {
            if self.down().is_some() {
                self.connect(ctx);
            } else {
                self.say("Up to date. The desktop sends changes live.", OK, time, 2.5);
            }
        }
        let out = ScrollArea::vertical().auto_shrink(false).id_salt(("page", page as u8)).show(ui, |ui| {
            ui.add_space(pad.top);
            if list {
                self.pull_space(ui, time);
            }
            match page {
                Page::Runs | Page::History => {
                    let runs: Vec<&Run> = snap.runs.iter().filter(|r| page == Page::Runs || finished(&r.status)).collect();
                    let sub = match page {
                        Page::Runs => format!("{} runs", runs.len()),
                        _ => format!("{} finished", runs.len()),
                    };
                    big_title(ui, page_title(page), Some((&sub, MUTED)));
                    if runs.is_empty() {
                        let (t, b) = if page == Page::Runs { ("No runs yet", "Start one from Home and it shows up here.") } else { ("Nothing finished yet", "Merged and cancelled runs land here.") };
                        empty_state(ui, if page == Page::Runs { Icon::Runs } else { Icon::History }, t, b);
                        ui.vertical_centered(|ui| {
                            if page == Page::Runs && tapped(&pill(ui, "New run", Some(Icon::Compose), Kind::Primary, 180.0)) {
                                self.new_run();
                            }
                        });
                    }
                    for (i, run) in runs.into_iter().enumerate() {
                        let resp = rise(ui, motion::stagger(time, at, i, motion::ENTER), |ui| tap_card(ui, ("run-card", &run.id), |ui| run_card(ui, run, now, time, live, &mut timer)));
                        self.anchor(Anchor::Run(run.id.clone()), resp.rect, R_CARD, SURFACE, time);
                        // a working run's status dot pulses (the only loop on the page), at the slow live rate
                        self.ambient |= live && working(&run.status);
                        if tapped(&resp) {
                            self.hint(Anchor::Run(run.id.clone()), resp.rect, R_CARD, SURFACE, time); // it grows out of this one, not another for the same run
                            self.open_run_from(&run.id);
                        }
                        ui.add_space(2.0);
                    }
                }
                Page::Stones => self.stones_page(ui, snap.stones.as_deref().unwrap_or_default(), at, time),
                Page::Activity => {
                    big_title(ui, "Activity", Some((&format!("{} events", snap.events.len()), MUTED)));
                    if let Some(b) = &snap.bench {
                        bench_card(ui, b);
                        ui.add_space(8.0);
                    }
                    if snap.events.is_empty() {
                        empty_state(ui, Icon::Activity, "Quiet so far", "What your agents do shows up here.");
                    } else {
                        card_with(ui, Margin::symmetric(14, 8), |ui| {
                            ui.spacing_mut().item_spacing.y = 0.0;
                            let n = snap.events.len();
                            for (i, e) in snap.events.iter().rev().enumerate() {
                                let run = e.run.as_deref().and_then(|id| snap.runs.iter().find(|r| r.id == id));
                                let color = run.map_or(FAINT, |r| run_color(&r.status));
                                event_row(ui, &e.message, &ago(now - e.at), color, i + 1 == n);
                            }
                        });
                    }
                }
                Page::Settings => {
                    big_title(ui, "Settings", None);
                    section(ui, "Desktop");
                    card(ui, |ui| {
                        host_port(ui, "settings", ("Host / IP", &mut self.edit_host), &mut self.edit_port);
                        widgets::field_with_id(ui, Id::unique(("settings", "token")), "Token", &mut self.edit_token, "Pairing token", ime::Field::Secret);
                        ui.add_space(6.0);
                        let ready = !self.edit_host.trim().is_empty() && !self.edit_token.trim().is_empty();
                        ui.add_enabled_ui(ready, |ui| {
                            if tapped(&pill(ui, "Save and reconnect", Some(Icon::Refresh), Kind::Primary, ui.available_width())) {
                                self.save_settings(ctx, time);
                            }
                        });
                    });
                    ui.add_space(4.0);
                    section(ui, "Pairing");
                    card_with(ui, Margin::ZERO, |ui| {
                        ui.spacing_mut().item_spacing.y = 0.0;
                        let row = list_row(ui, Icon::Scan, MUTED, "Pair again", "", true, true, false);
                        self.anchor(Anchor::PairRow, row.rect, 0.0, SURFACE, time);
                        if tapped(&row) {
                            (self.pair_host, self.pair_port, self.pair_open, self.pair) = (self.host.clone(), self.port.clone(), true, PairState::Idle);
                        }
                        let unpair = list_row(ui, Icon::Close, ERR, if self.demo { "Leave the demo" } else { "Unpair this phone" }, "", false, false, true);
                        spot("unpair", unpair.rect);
                        if tapped(&unpair) {
                            self.hint(Anchor::PairRow, unpair.rect, 0.0, SURFACE, time); // the pair screen grows out of it
                            self.unpair();
                        }
                    });
                }
                Page::About => {
                    ui.add_space(8.0);
                    ui.vertical_centered(|ui| {
                        let (r, _) = ui.allocate_exact_size(vec2(112.0, 112.0), Sense::hover());
                        paint::mark(ui.painter(), r.shrink(8.0), motion::ease(motion::linear(time, at, 0.9)), 1.6, 1.0);
                        ui.add_space(8.0);
                        widgets::text_at(ui.painter(), pos2(r.center().x, ui.cursor().top()), Align2::CENTER_TOP, "Medusa", display(26.0), TEXT, -0.02);
                        ui.add_space(34.0);
                        ui.label(RichText::new(format!("Version {}", env!("CARGO_PKG_VERSION"))).font(caption()).color(MUTED));
                        ui.add_space(4.0);
                        let g = widgets::wrapped(ui, "Watch runs, start new ones, pause, cancel and merge, from your phone.", body(), MUTED, ui.available_width().min(320.0), 3);
                        let (r, _) = ui.allocate_exact_size(vec2(ui.available_width(), g.size().y), Sense::hover());
                        ui.painter().galley(pos2(r.center().x - g.size().x / 2.0, r.top()), g, MUTED);
                    });
                    ui.add_space(12.0);
                    card_with(ui, Margin::ZERO, |ui| {
                        ui.spacing_mut().item_spacing.y = 0.0;
                        let desktop = format!("{} · API v{}", if snap.app.is_empty() { "-" } else { &snap.app }, snap.version);
                        let repo = if snap.root.is_empty() { "-".to_string() } else { snap.root.clone() };
                        let _ = list_row(ui, Icon::Desktop, MUTED, "Desktop", &desktop, false, true, false);
                        let _ = list_row(ui, Icon::Folder, MUTED, "Repo", &repo, false, false, false);
                        let _ = list_row(ui, Icon::Link, MUTED, "Address", &self.base(), false, false, true);
                    });
                    ui.add_space(6.0);
                    ui.horizontal_wrapped(|ui| {
                        let (r, _) = ui.allocate_exact_size(vec2(16.0, 18.0), Sense::hover());
                        icon(ui.painter(), Icon::Lock, r.center(), 14.0, FAINT);
                        ui.label(RichText::new("Talks to your desktop over your local network only. Inter is used under the SIL Open Font License.").font(caption()).color(FAINT));
                    });
                }
            }
            ui.add_space(pad.bottom);
        });
        self.scroll = out.state.clamped_offset().y;
        timer
    }

    // ------------------------------------------------------------ loading and offline

    /// Before the first snapshot: after 300 ms (a fast load shows nothing at all), the screen's shape in flat
    /// blocks, still (no shimmer, no spinner), with what is happening in words. Offline instead: a calm "can't
    /// reach the desktop" state with Reconnect.
    fn waiting(&mut self, ui: &mut Ui, ctx: &egui::Context, time: f64, pad: Pad, shape: Skeleton) {
        ui.add_space(pad.top);
        if let Some(why) = self.down().map(str::to_string) {
            empty_state(ui, Icon::WifiOff, "Can't reach the desktop", "Check that Medusa is open and on the same Wi-Fi.");
            ui.vertical_centered(|ui| {
                // the reason can be long; it wraps (centred, three lines at most) instead of being cut. One that only
                // says the title again is left out.
                if !why.starts_with("Can't reach the desktop") {
                    let w = ui.available_width().min(420.0) - 32.0;
                    let probe = widgets::wrapped(ui, &why, caption(), FAINT, w, 3);
                    let (r, _) = ui.allocate_exact_size(vec2(w, probe.size().y), Sense::hover());
                    widgets::centered(ui, r, &why, caption(), FAINT, 3);
                }
                ui.add_space(12.0);
                if tapped(&pill(ui, "Reconnect", Some(Icon::Refresh), Kind::Primary, 180.0)) {
                    self.connect(ctx);
                }
                ui.add_space(4.0);
                let again = pill(ui, "Pair again", Some(Icon::Scan), Kind::Quiet, 180.0);
                self.anchor(Anchor::PairRow, again.rect, again.rect.height() / 2.0, SURFACE, time);
                if tapped(&again) {
                    (self.pair_host, self.pair_port, self.pair_open, self.pair) = (self.host.clone(), self.port.clone(), true, PairState::Idle);
                }
            });
            return;
        }
        let line = self.connecting_line(ctx, time);
        if let Skeleton::Agents = shape {
            // the title is known before anything arrives; what is happening sits where its count will be
            big_title(ui, "Desktop", line.map(|l| (l, MUTED)));
        }
        let Some(line) = line else { return };
        let p = ui.painter().clone();
        let w = ui.available_width();
        let block = |ui: &mut Ui, h: f32| ui.allocate_exact_size(vec2(w, h), Sense::hover()).0;
        let bar = |r: Rect, x: f32, y: f32, frac: f32, lh: f32| p.rect_filled(Rect::from_min_size(r.min + vec2(x, y), vec2((r.width() - x - 18.0) * frac, lh)), lh / 2.0, RAISED);
        match shape {
            Skeleton::Run => {
                // the goal on the right, Medusa's reply under it
                let r = block(ui, 46.0);
                p.rect_filled(Rect::from_min_max(pos2(r.right() - w * 0.62, r.top()), r.max), R_SHEET, SURFACE);
                ui.add_space(16.0);
                let r = block(ui, 96.0);
                p.circle_filled(pos2(r.left() + 16.0, r.top() + 16.0), 16.0, SURFACE);
                for (j, frac) in [0.3, 0.9, 0.7].into_iter().enumerate() {
                    bar(r, 42.0, 10.0 + j as f32 * 28.0, frac, if j == 0 { 14.0 } else { 11.0 });
                }
            }
            Skeleton::Tasks => {
                // the overview's rows: a mark, a title and a line under it
                for _ in 0..4 {
                    let r = block(ui, IMPORTANT_ROW);
                    p.circle_stroke(pos2(r.left() + 16.0, r.top() + 22.0), 9.5, Stroke::new(2.0, RAISED));
                    bar(r, 40.0, 15.0, 0.62, 14.0);
                    bar(r, 40.0, 38.0, 0.4, 11.0);
                }
            }
            Skeleton::Agents => {
                // the desktop's row, then one grouped list of agent rows
                let r = block(ui, 62.0);
                p.rect(r, R_CARD, SURFACE, Stroke::new(1.0, LINE), egui::StrokeKind::Inside);
                ui.add_space(14.0);
                let r = block(ui, 3.0 * 132.0);
                p.rect(r, R_CARD, SURFACE, Stroke::new(1.0, LINE), egui::StrokeKind::Inside);
                for i in 0..3 {
                    let row = Rect::from_min_size(r.min + vec2(0.0, i as f32 * 132.0), vec2(w, 132.0));
                    p.circle_stroke(pos2(row.left() + 50.0, row.top() + 46.0), 29.0, Stroke::new(5.0, RAISED));
                    bar(row, 96.0, 26.0, 0.45, 15.0);
                    bar(row, 96.0, 50.0, 0.3, 11.0);
                    bar(row, 16.0, 98.0, 0.9, 5.0);
                    if i < 2 {
                        p.hline((row.left() + 16.0)..=row.right(), row.bottom(), Stroke::new(1.0, LINE));
                    }
                }
            }
        }
        if let Skeleton::Run | Skeleton::Tasks = shape {
            ui.add_space(14.0);
            ui.vertical_centered(|ui| ui.label(RichText::new(line).font(caption()).color(MUTED)));
        }
    }
}

/// The shape the screen shows while its first snapshot is on its way.
#[derive(Clone, Copy)]
pub(crate) enum Skeleton {
    Run,
    Tasks,
    Agents,
}

// ---------------------------------------------------------------- screen parts

fn body_large() -> egui::FontId {
    egui::FontId::proportional(16.0)
}

/// Text on the user's bubble.
const ON_LIGHT: Color32 = TEXT;

/// "5 minutes", "2 hours": for sentences ("Started 5 minutes ago").
fn ago_long(ms: f64) -> String {
    let s = (ms.max(0.0) / 1000.0) as u64;
    let (n, unit) = match s {
        0..60 => return "moments".into(),
        60..3600 => (s / 60, "minute"),
        3600..86400 => (s / 3600, "hour"),
        _ => (s / 86400, "day"),
    };
    format!("{n} {unit}{}", if n == 1 { "" } else { "s" })
}

/// The Home list of open runs: status dot, goal, progress caption, chevron.
fn open_run_row(ui: &mut Ui, run: &Run, goal: bool, time: f64) {
    let (r, _) = ui.allocate_exact_size(vec2(ui.available_width(), 38.0), Sense::hover());
    let p = ui.painter();
    widgets::status_dot(p, pos2(r.left() + 6.0, r.top() + 10.0), run_color(&run.status), working(&run.status), time);
    if goal {
        let g = elided(ui, &run.goal, semibold(15.0), TEXT, r.width() - 44.0);
        p.galley(pos2(r.left() + 22.0, r.top() + 1.0), g, TEXT);
    }
    let sub = format!("{} · {}", widgets::sentence(&run.status), task_count(run));
    let s = elided(ui, &sub, caption(), MUTED, r.width() - 44.0);
    p.galley(pos2(r.left() + 22.0, r.top() + 21.0), s, MUTED);
    icon(p, Icon::Chevron, pos2(r.right() - 6.0, r.center().y), 16.0, FAINT);
}

/// A run in the Runs and History lists. `live`: the desktop is connected, so a working run's bar moves.
fn run_card(ui: &mut Ui, run: &Run, now: f64, time: f64, live: bool, timer: &mut bool) {
    ui.horizontal(|ui| {
        widgets::status_chip(ui, &run.status, run_color(&run.status), (live && working(&run.status)).then_some(time));
        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
            if let Some(started) = running_since(run) {
                *timer = true;
                ui.label(RichText::new(clock(now - started)).font(mono(13.0)).color(MUTED));
            } else if run.created > 0.0 {
                let a = ago(now - run.created);
                let when = if a == "now" { "just now".to_string() } else { format!("{a} ago") }; // never "now ago"
                ui.label(RichText::new(when).font(caption()).color(FAINT));
            }
        });
    });
    ui.add_space(2.0);
    let g = widgets::wrapped(ui, &run.goal, semibold(16.0), TEXT, ui.available_width(), 2);
    let (r, _) = ui.allocate_exact_size(g.size(), Sense::hover());
    ui.painter().galley(r.min, g, TEXT);
    let (done, total) = progress_of(run);
    if total > 0 {
        let frac = done as f32 / total as f32;
        let shown = ui.ctx().animate_value_with_time(Id::unique(("card-progress", &run.id)), frac, 0.6);
        ui.add_space(2.0);
        bar(ui, shown, progress_color(&run.status), PROGRESS_H);
    }
    ui.horizontal(|ui| {
        let (r, _) = ui.allocate_exact_size(vec2(14.0, 16.0), Sense::hover());
        icon(ui.painter(), Icon::Branch, r.center(), 13.0, FAINT);
        let count = if run.tasks.is_empty() && run.progress.is_none() { task_count(run) } else { done_line(run) };
        let meta = if run.branch.is_empty() { count } else { format!("{} · {count}", run.branch) };
        let g = elided(ui, &meta, caption(), MUTED, ui.available_width());
        let (r, _) = ui.allocate_exact_size(g.size(), Sense::hover());
        ui.painter().galley(r.min, g, MUTED);
    });
}

fn event_row(ui: &mut Ui, message: &str, when: &str, color: Color32, last: bool) {
    let w = ui.available_width();
    let g = widgets::wrapped(ui, message, body(), TEXT, w - 64.0, 4);
    let h = (g.size().y + 22.0).max(44.0);
    let (r, _) = ui.allocate_exact_size(vec2(w, h), Sense::hover());
    let p = ui.painter();
    p.circle_filled(pos2(r.left() + 5.0, r.top() + 11.0 + 9.0), 3.5, color);
    p.galley(pos2(r.left() + 20.0, r.top() + 11.0), g, TEXT);
    p.text(pos2(r.right(), r.top() + 20.0), Align2::RIGHT_CENTER, when, mono(12.0), FAINT);
    if !last {
        p.hline((r.left() + 20.0)..=r.right(), r.bottom(), Stroke::new(1.0, LINE));
    }
}

/// Why a blocked run stopped, in the desktop's own words, when the desktop says (API.md, `runs[].note`).
fn blocked_reason(run: &Run) -> Option<&str> {
    Some(run.note.trim()).filter(|n| run.status == "blocked" && !n.is_empty())
}

/// The run's main line under Medusa. A blocked run says why it stopped rather than only that it did.
pub(crate) fn run_line(run: &Run) -> String {
    match blocked_reason(run) {
        Some(why) => {
            let why = widgets::sentence(why);
            if why.ends_with(['.', '!', '?']) { why } else { format!("{why}.") }
        }
        None if run.status == "blocked" => "Blocked. The desktop app shows why.".into(),
        None => status_line(run),
    }
}

/// What to do about a blocked run, under its reason; Resume and Cancel stay below.
pub(crate) fn blocked_hint(run: &Run) -> Option<&'static str> {
    (run.status == "blocked").then_some("Fix this on the desktop, then tap Resume run to try again.")
}

/// The agent as last known: while the desktop refreshes usage, a reading that went missing (a probe still running)
/// keeps showing the one before it, so a card never empties mid-refresh. Kept per agent in egui's memory.
fn steady(ctx: &egui::Context, a: &Agent, refreshing: bool) -> Agent {
    let id = Id::unique(("last-usage", &a.id));
    let mut a = a.clone();
    if let Some((left, limits)) = ctx.data(|d| d.get_temp::<(Option<f32>, Vec<crate::api::Window>)>(id)).filter(|_| refreshing) {
        if a.left.is_none() {
            a.left = left;
        }
        if a.limits.is_empty() {
            a.limits = limits;
        }
    }
    ctx.data_mut(|d| d.insert_temp(id, (a.left, a.limits.clone())));
    a
}

/// An agent, one row of the Agents list: a ring gauge with the tightest window's percent left, the provider and
/// model, its status, and under them the 5-hour and weekly windows with when each resets.
fn agent_row(ui: &mut Ui, a: &Agent, now: f64, last: bool) {
    ui.add_space(12.0);
    {
        let (r, _) = ui.allocate_exact_size(vec2(ui.available_width(), 68.0), Sense::hover());
        let c = pos2(r.left() + 34.0, r.center().y);
        let shown = ui.ctx().animate_value_with_time(Id::unique(("left", &a.id)), a.left.unwrap_or(0.0) / 100.0, 0.7);
        let p = ui.painter();
        match a.left.map(|_| usage::FILL) {
            Some(col) => {
                paint::ring_gauge(p, c, 29.0, 5.0, shown, RAISED, |f| col.lerp_to_gamma(TEXT, 0.12 * (1.0 - f)));
                widgets::text_at(p, c + vec2(0.0, -1.0), Align2::CENTER_CENTER, &format!("{:.0}", a.left.unwrap_or(0.0)), display(19.0), TEXT, -0.01);
                p.text(c + vec2(0.0, 13.0), Align2::CENTER_CENTER, "% left", egui::FontId::new(10.0, theme::family("medium")), MUTED);
            }
            None => {
                p.circle_stroke(c, 29.0, Stroke::new(5.0, RAISED));
                p.text(c, Align2::CENTER_CENTER, "–", display(19.0), FAINT);
            }
        }
        let x = r.left() + 80.0;
        let tw = r.right() - x;
        let name = elided(ui, &a.provider, semibold(17.0), TEXT, tw);
        let nh = name.size().y;
        p.galley(pos2(x, r.top() + 4.0), name, TEXT);
        let model = elided(ui, &a.model, mono(12.0), MUTED, tw);
        p.galley(pos2(x, r.top() + 8.0 + nh), model, MUTED);
        ui.scope_builder(UiBuilder::new().max_rect(Rect::from_min_max(pos2(x - 2.0, r.bottom() - 24.0), r.max)), |ui| {
            let color = if a.ready { OK } else { WARN };
            let status = if a.left.is_none() && a.ready { format!("{} · usage unknown", a.status) } else { a.status.clone() };
            chip(ui, &status, color);
        });
        ui.add_space(14.0);
        usage::windows(ui, a, now);
        let more = usage::others(a, now);
        if !more.is_empty() {
            ui.add_space(4.0);
            let g = elided(ui, &more, caption(), FAINT, ui.available_width());
            let (r, _) = ui.allocate_exact_size(vec2(ui.available_width(), g.size().y), Sense::hover());
            ui.painter().galley(r.min, g, FAINT);
        }
    }
    ui.add_space(12.0);
    if !last {
        let (r, _) = ui.allocate_exact_size(vec2(ui.available_width(), 1.0), Sense::hover());
        ui.painter().hline(r.x_range(), r.center().y, Stroke::new(1.0, LINE));
    }
}

/// An app that uses Medusa on the PC: its name and whether it is connected now. Nothing to tap, so it never lights up.
fn app_row(ui: &mut Ui, c: &crate::api::Connection, state: &str, last: bool) {
    let (rect, _) = ui.allocate_exact_size(vec2(ui.available_width(), 54.0), Sense::hover());
    let p = ui.painter();
    icon(p, Icon::Link, pos2(rect.left() + 28.0, rect.center().y), 20.0, if c.live { OK } else { MUTED });
    let value = elided(ui, state, body(), MUTED, (rect.width() * 0.4).max(20.0));
    let (x, right) = (rect.left() + 54.0, rect.right() - 16.0 - value.size().x);
    p.galley(pos2(right, rect.center().y - value.size().y / 2.0), value, MUTED);
    let name = elided(ui, &c.app, medium(16.0), TEXT, (right - 12.0 - x).max(20.0));
    p.galley(pos2(x, rect.center().y - name.size().y / 2.0), name, TEXT);
    if !last {
        p.hline(x..=rect.right(), rect.bottom(), Stroke::new(1.0, LINE));
    }
}

/// Address and port side by side: the address takes two thirds, the port at least 84 pt, and in a very narrow
/// window (split screen) they share what is left, never asking for a negative width.
/// `form` names the form, so each field keeps its own id.
fn host_port(ui: &mut Ui, form: &str, (label, host): (&str, &mut String), port: &mut String) {
    let w = ui.available_width();
    let gap = 10.0;
    let pw = ((w - gap) / 3.0).max(84.0).min(((w - gap) / 2.0).max(0.0));
    ui.horizontal_top(|ui| {
        ui.spacing_mut().item_spacing.x = gap;
        ui.allocate_ui_with_layout(vec2((w - pw - gap).max(0.0), 90.0), Layout::top_down(Align::Min), |ui| {
            widgets::field_with_id(ui, Id::unique((form, "host")), label, host, "192.168.1.20", ime::Field::Address);
        });
        ui.allocate_ui_with_layout(vec2(pw, 90.0), Layout::top_down(Align::Min), |ui| {
            widgets::field_with_id(ui, Id::unique((form, "port")), "Port", port, "47821", ime::Field::Number);
        });
    });
}

/// The six-box code entry: one hidden text field under six boxes; the next box to fill has the focus ring.
fn code_boxes(ui: &mut Ui, code: &mut String, error: bool, time: f64) {
    let w = ui.available_width();
    let gap = 8.0;
    let bw = ((w - gap * 5.0) / 6.0).min(54.0);
    let total = bw * 6.0 + gap * 5.0;
    let (row, _) = ui.allocate_exact_size(vec2(w, 58.0), Sense::hover());
    let start = pos2(row.left() + (w - total) / 2.0, row.top());
    let field_rect = Rect::from_min_size(start, vec2(total, 58.0));
    let id = Id::unique("pair-code");
    let resp = ui
        .scope_builder(UiBuilder::new().max_rect(field_rect), |ui| {
            let v = ui.visuals_mut();
            v.text_cursor.stroke = Stroke::NONE;
            v.text_cursor.blink = false; // the boxes draw their own caret; egui's hidden one would still wake the app
            v.selection.bg_fill = Color32::TRANSPARENT;
            v.selection.stroke = Stroke::NONE;
            v.extreme_bg_color = Color32::TRANSPARENT;
            ui.add_sized(
                field_rect.size(),
                egui::TextEdit::singleline(code).id(id).char_limit(6).frame(Frame::NONE).text_color(Color32::TRANSPARENT).font(display(22.0)),
            )
        })
        .inner;
    // on Android the keyboard edits a real text field that this one mirrors (src/ime.rs); its Done key closes it
    if crate::ime::sync(ui.ctx(), &resp, code, crate::ime::Field::Code).is_some() {
        resp.surrender_focus();
    }
    let focused = resp.has_focus();
    let p = ui.painter();
    let chars: Vec<char> = code.chars().collect();
    for i in 0..6 {
        let b = Rect::from_min_size(start + vec2(i as f32 * (bw + gap), 0.0), vec2(bw, 58.0));
        let active = focused && i == chars.len().min(5);
        let stroke = if error { ERR.gamma_multiply(0.7) } else { LINE };
        p.rect(b, 12.0, RAISED, Stroke::new(1.0, stroke), egui::StrokeKind::Inside);
        if active {
            widgets::focus_ring(p, b, 12.0);
            let phase = (time * 1.8).fract();
            if chars.len() < 6 && (motion::reduced() || phase < 0.6) {
                let caret = Rect::from_center_size(b.center(), vec2(2.0, 24.0));
                p.rect_filled(caret, 1.0, ACCENT);
            }
            if chars.len() < 6 && !motion::reduced() {
                // one frame when the caret next turns on or off, not a frame every 16 ms
                // (a few ms late, so the frame lands past the change and does not ask again straight away)
                let next = if phase < 0.6 { 0.6 - phase } else { 1.0 - phase } / 1.8;
                ui.ctx().request_repaint_after(Duration::from_secs_f64(next + 0.004));
            }
        }
        if let Some(ch) = chars.get(i) {
            p.text(b.center(), Align2::CENTER_CENTER, ch.to_string(), display(24.0), TEXT);
        }
    }
}

/// The pair button morphs: a full-width accent "Pair", a narrower "Pairing" pill with orbiting dots, then green.
fn pair_button(ui: &mut Ui, state: &PairState, time: f64, label: &str) -> egui::Response {
    let (rect, resp) = ui.allocate_exact_size(vec2(ui.available_width(), 52.0), Sense::click());
    let busy = *state == PairState::Pairing;
    let k = ui.ctx().animate_bool_with_time_and_easing(resp.id.with("morph"), busy, 0.25, motion::ease);
    let w = rect.width() + (176.0f32.min(rect.width()) - rect.width()) * k;
    let r = widgets::press(&resp, Rect::from_center_size(rect.center(), vec2(w, rect.height())));
    let p = ui.painter();
    let fill = match state {
        PairState::Success(_) => OK,
        _ if resp.is_pointer_button_down_on() => ACCENT_DOWN,
        _ => ACCENT,
    };
    p.rect_filled(r, r.height() / 2.0, fill);
    if busy {
        let g = p.layout_no_wrap("Pairing".into(), semibold(16.0), ON_ACCENT);
        let x = r.center().x - (g.size().x + 26.0) / 2.0;
        p.galley(pos2(x, r.center().y - g.size().y / 2.0), g.clone(), ON_ACCENT);
        let c = pos2(x + g.size().x + 16.0, r.center().y);
        for i in 0..3 {
            let a = time as f32 * 5.0 + i as f32 * std::f32::consts::TAU / 3.0;
            p.circle_filled(c + egui::Vec2::angled(a) * 6.0, 2.4, ON_ACCENT);
        }
        if !motion::reduced() {
            motion::busy();
        }
    } else {
        let text = if matches!(state, PairState::Success(_)) { "Paired" } else { label };
        p.text(r.center(), Align2::CENTER_CENTER, text, semibold(16.0), ON_ACCENT);
    }
    resp
}

/// The pair screen's steps, one list per half of the toggle. Words between `**` are the ones to look for.
const SCAN_STEPS: [&str; 3] = ["Open **Medusa** on your desktop", "Go to **Settings › Phone remote**", "Tap **Scan QR code** and aim at the QR"];
const CODE_STEPS: [&str; 3] = ["Open **Medusa** on your desktop", "Go to **Settings › Phone remote**", "Type the **IP** and **code** it shows"];

/// A numbered step: the number in a small disc, the words muted and the key words bright.
fn step_row(ui: &mut Ui, n: usize, text: &str) {
    let w = ui.available_width();
    let mut job = egui::text::LayoutJob::default();
    for (i, part) in text.split("**").enumerate() {
        let (font_id, color) = if i % 2 == 1 { (semibold(15.0), TEXT) } else { (medium(15.0), MUTED) };
        job.append(part, 0.0, egui::TextFormat { font_id, color, line_height: Some(21.0), ..Default::default() });
    }
    // wraps on narrow phones instead of cutting the instruction short
    job.wrap.max_width = (w - 40.0).max(1.0);
    job.wrap.max_rows = 3;
    let g = ui.painter().layout_job(job);
    let (r, _) = ui.allocate_exact_size(vec2(w, (g.size().y + 14.0).max(38.0)), Sense::hover());
    let c = pos2(r.left() + 13.0, r.top() + 19.0);
    let p = ui.painter();
    p.circle(c, 12.0, RAISED, Stroke::new(1.0, LINE));
    p.text(c, Align2::CENTER_CENTER, n.to_string(), semibold(13.0), TEXT);
    let first = g.rows.first().map_or(g.size().y, |row| row.height());
    p.galley(pos2(r.left() + 38.0, c.y - first / 2.0), g, TEXT);
}

fn error_line(ui: &mut Ui, e: &str) {
    ui.horizontal_wrapped(|ui| {
        let (r, _) = ui.allocate_exact_size(vec2(16.0, 18.0), Sense::hover());
        icon(ui.painter(), Icon::Alert, r.center(), 15.0, ERR);
        ui.label(RichText::new(e).font(medium(14.0)).color(ERR));
    });
}

/// Over a paired phone: pairing with another desktop replaces this one.
fn replaces_line(ui: &mut Ui) {
    ui.label(RichText::new("This replaces the desktop this phone is paired with now.").font(medium(14.0)).color(WARN));
}

// Tests find the pair screen's controls by name.
#[cfg(test)]
thread_local! {
    pub(crate) static SPOTS: std::cell::RefCell<std::collections::HashMap<&'static str, Rect>> = Default::default();
}

pub(crate) fn spot(_name: &'static str, _rect: Rect) {
    #[cfg(test)]
    SPOTS.with(|s| s.borrow_mut().insert(_name, _rect));
}

/// A checkmark in a box of half-size `s` around `c`, drawn up to fraction `t`.
pub(crate) fn check(p: &egui::Painter, c: Pos2, s: f32, t: f32, color: Color32) {
    let pts = [c + vec2(-0.45, 0.02) * s, c + vec2(-0.12, 0.34) * s, c + vec2(0.48, -0.3) * s];
    let (a, b) = (pts[0].distance(pts[1]), pts[1].distance(pts[2]));
    let mut left = (a + b) * t;
    let mut line = vec![pts[0]];
    for (i, len) in [a, b].into_iter().enumerate() {
        line.push(pts[i] + (pts[i + 1] - pts[i]) * (left / len).min(1.0));
        left -= len;
        if left <= 0.0 {
            break;
        }
    }
    if t > 0.0 {
        paint::round_line(p, &line, Stroke::new(4.0, color));
    }
}

const GREETING_H: f32 = 150.0;
const RESUME_HEAD: f32 = 50.0;
const RESUME_ROW: f32 = 84.0;

/// How many "pick up where you left off" cards fit beside the greeting without sliding under the
/// suggestions: at most three, and at least one so an open run is never hidden.
#[cfg(test)]
pub(crate) fn resume_cards(avail: f32, open: usize) -> usize {
    resume_cards_with(avail, open, GREETING_H, RESUME_HEAD, RESUME_ROW)
}

fn resume_cards_with(avail: f32, open: usize, greet_h: f32, head_h: f32, row_h: f32) -> usize {
    let fit = ((avail - greet_h - head_h) / row_h.max(1.0)).floor().max(1.0) as usize;
    open.min(3).min(fit)
}

/// A row on the More tab: icon, label, trailing value, and the page it opens.
type MoreRow = (Icon, &'static str, String, Page);

fn pool_status_chip(pool: &crate::api::Pool) -> (String, Color32) {
    if let Some(status) = &pool.status
        && status.chars().count() <= 32
    {
        let color = if pool.paused || status.to_ascii_lowercase().contains("pause") {
            WARN
        } else if pool.sharing {
            OK
        } else {
            MUTED
        };
        return (status.clone(), color);
    }
    if pool.paused {
        ("Paused by owner".into(), WARN)
    } else if pool.pending {
        ("Awaiting owner sync".into(), WARN)
    } else if pool.sharing {
        ("Sharing active".into(), OK)
    } else {
        ("Sharing off".into(), MUTED)
    }
}

fn pool_handoff(pool: &crate::api::Pool) -> &str {
    if let Some(handoff) = &pool.desktop_handoff {
        return handoff.as_str();
    }
    if !pool.sharing {
        "Sharing is off. Enable sharing, lend calls, or submit tasks on your desktop."
    } else if pool.paused {
        "Workspace is paused. Resume or sync updates on your desktop."
    } else if pool.pending {
        "Sync workspace on your desktop after the owner receives your update."
    } else {
        "Edit sharing offers, lend calls, submit tasks, or sync on your desktop."
    }
}

fn job_handoff(pool: &crate::api::Pool, job: &crate::api::PoolJob) -> Option<&'static str> {
    match job.stage.as_str() {
        "Queued" => Some("Desktop required: owner sync assigns this task to an available worker."),
        "Offered" if job.can_accept => Some("Volunteer here, or run it from Team workspace on your desktop."),
        "Offered" => Some("Waiting for the assigned worker or desktop workspace sync."),
        "Accepted" if job.can_answer => Some("Send a text answer here. Open a draft or export a Git patch on your desktop."),
        "Accepted" => Some("Complete work and export patches or run local compute on your desktop."),
        "Submitted" if pool.can_approve && job.can_approve => Some("Approving queues the paid API call for the next owner sync on desktop."),
        "Submitted" => Some("Desktop required: an owner or manager must approve or assess this task."),
        "Approved" => Some("Desktop required: runs on the owner's PC at the next sync."),
        "Processing" => Some("Running organization assessment on the owner's desktop."),
        "Premium review" => Some("Desktop required: choose Astra Low or approve a premium call on the owner's PC."),
        "Compare" => Some("Desktop required: choose the winning response on the owner's PC."),
        "Complete" => Some("Desktop required to review patches in a worktree or open as a local draft."),
        "Declined" | "Failed" => Some("Desktop required to inspect details or archive this task."),
        _ if !job.can_accept && !(pool.can_approve && job.can_approve) && !job.can_release && !job.can_answer => {
            Some("Desktop required to manage or complete this task.")
        }
        _ => None,
    }
}

/// A row that only informs (no chevron, no tap): icon, title, and a line under it led by a status dot.
fn info_row(ui: &mut Ui, kind: Icon, title: &str, sub: &str, dot: Color32) {
    let (rect, _) = ui.allocate_exact_size(vec2(ui.available_width(), 62.0), Sense::hover());
    let p = ui.painter();
    icon(p, kind, pos2(rect.left() + 28.0, rect.center().y), 20.0, MUTED);
    let x = rect.left() + 54.0;
    let w = rect.right() - 16.0 - x;
    let t = elided(ui, title, headline(), TEXT, w);
    let th = t.size().y;
    p.galley(pos2(x, rect.center().y - th + 1.0), t, TEXT);
    let y = rect.center().y + 10.0;
    p.circle_filled(pos2(x + 3.0, y), 3.0, dot);
    let g = elided(ui, sub, caption(), MUTED, w - 12.0);
    p.galley(pos2(x + 11.0, y - g.size().y / 2.0), g, MUTED);
    // the only row of its card: no separator under it (one would cut across the card's round corner)
}

/// What a button says while its action is on its way to the desktop.
fn busy_label(op: &str) -> &'static str {
    match op {
        "pause" => "Pausing run",
        "resume" => "Resuming run",
        "cancel" => "Cancelling run",
        "merge" => "Merging run",
        _ => "Sending",
    }
}

/// A run's progress colour: lime while it works, `ok` once it is ready or merged, faint once it is over.
fn progress_color(status: &str) -> Color32 {
    if status == "ready" || status == "merged" {
        OK
    } else if finished(status) {
        FAINT
    } else {
        LIME
    }
}

/// One line of text, centred, wrapping onto a second or third line where it does not fit.
fn heading(ui: &mut Ui, text: &str, font: egui::FontId, color: Color32) {
    let w = ui.available_width();
    let probe = widgets::wrapped(ui, text, font.clone(), color, w, 3);
    let (r, _) = ui.allocate_exact_size(vec2(w, probe.size().y), Sense::hover());
    widgets::centered(ui, r, text, font, color, 3);
}

// ---------------------------------------------------------------- the chat's reply and checklist

/// How long a step opened from the reply's link stays lit in the checklist.
pub(crate) const FOCUS_SECS: f64 = 1.6;
/// How long a step's tick takes to draw once the desktop marks it done.
const TICK_SECS: f64 = 0.5;

/// A wide rounded panel for Medusa's side of the chat.
fn panel<R>(ui: &mut Ui, add: impl FnOnce(&mut Ui) -> R) -> Response {
    Frame::new()
        .fill(SURFACE)
        .stroke(Stroke::new(1.0, LINE))
        .corner_radius(R_SHEET as u8)
        .inner_margin(Margin { left: 16, right: 16, top: 14, bottom: 14 })
        .show(ui, |ui| {
            ui.set_width(ui.available_width());
            ui.vertical(add)
        })
        .response
}

/// The step the run is on: the first running or reviewing one, else the step it stopped at.
fn current_task(run: &Run) -> Option<&Task> {
    run.tasks.iter().find(|t| matches!(t.status.as_str(), "running" | "reviewing")).or_else(|| run.tasks.iter().find(|t| t.status == "blocked"))
}

/// The agents working the run's steps, each once, in the order they first appear.
fn run_agents(run: &Run) -> String {
    let mut seen: Vec<&str> = Vec::new();
    for who in run.tasks.iter().filter_map(Task::who) {
        if !seen.contains(&who) {
            seen.push(who);
        }
    }
    seen.join(", ")
}

/// The live line under the reply: the running step's own words from the desktop, else what the run is doing.
fn live_step(run: &Run) -> Option<String> {
    if !working(&run.status) {
        return None;
    }
    run.tasks.iter().filter(|t| t.status == "running").find_map(|t| t.step.clone()).or_else(|| doing(run))
}

/// One fact in the reply's list: a dot, a bold label and the value.
fn bullet(ui: &mut Ui, label: &str, value: &str, w: f32) {
    let mut job = egui::text::LayoutJob::default();
    job.wrap.max_width = w - 16.0;
    job.wrap.max_rows = 3;
    let line = Some(21.0);
    job.append(&format!("{label}: "), 0.0, egui::TextFormat { font_id: semibold(15.0), color: TEXT, line_height: line, ..Default::default() });
    job.append(value, 0.0, egui::TextFormat { font_id: body(), color: MUTED, line_height: line, ..Default::default() });
    let g = ui.painter().layout_job(job);
    let (r, _) = ui.allocate_exact_size(vec2(w, g.size().y + 4.0), Sense::hover());
    ui.painter().circle_filled(pos2(r.left() + 4.0, r.top() + 11.0), 2.5, MUTED);
    ui.painter().galley(pos2(r.left() + 16.0, r.top()), g, TEXT);
}

/// What the tick-off of a step looked like last frame: the status then, and when it turned accepted here.
#[derive(Clone)]
struct Seen(String, f64);

// Tests see which steps ticked off while they watched.
#[cfg(test)]
thread_local! {
    pub(crate) static TICKED: std::cell::RefCell<Vec<String>> = Default::default();
}

/// One step of the checklist: its mark (an empty circle while queued, a turning arc only while it runs or is
/// reviewed, a tick once accepted, a clear stop mark when blocked), the title with the agent working it, and a line
/// under it (the live step while it runs, the result once done, why it stopped). A step the desktop ticks off while
/// it shows draws its tick in (at once with reduced motion). Returns the row and whether a timer shows.
/// A finished step's changes, as the desktop sent them: added lines green, removed ones red, in mono.
fn changes_block(ui: &mut Ui, got: Option<&api::Diff>, time: f64) {
    ui.add_space(4.0);
    let w = ui.available_width();
    let (text, cut) = match got {
        None => {
            let (r, _) = ui.allocate_exact_size(vec2(w, 32.0), Sense::hover());
            paint::typing_dots(ui.painter(), pos2(r.left() + 38.0, r.center().y), time, MUTED);
            return;
        }
        Some(Err(e)) => (format!("Could not load the changes: {e}"), false),
        Some(Ok((d, _))) if d.trim().is_empty() => ("This step changed no files.".to_string(), false),
        Some(Ok((d, cut))) => (d.clone(), *cut),
    };
    let mut job = egui::text::LayoutJob::default();
    job.wrap.max_width = w - 24.0;
    // shortcut: the first 300 lines are drawn; the desktop shows the rest
    let lines: Vec<&str> = text.lines().collect();
    for line in lines.iter().take(300) {
        let color = if line.starts_with('+') && !line.starts_with("+++") {
            OK
        } else if line.starts_with('-') && !line.starts_with("---") {
            ERR
        } else if line.starts_with("@@") || line.starts_with("diff ") {
            FAINT
        } else {
            MUTED
        };
        job.append(line, 0.0, egui::TextFormat { font_id: mono(12.0), color, line_height: Some(16.0), ..Default::default() });
        job.append("\n", 0.0, egui::TextFormat { font_id: mono(12.0), line_height: Some(16.0), ..Default::default() });
    }
    if cut || lines.len() > 300 {
        job.append("Longer than this. The desktop shows all of it.", 0.0, egui::TextFormat { font_id: caption(), color: FAINT, ..Default::default() });
    }
    let g = ui.painter().layout_job(job);
    let (r, _) = ui.allocate_exact_size(vec2(w, g.size().y + 20.0), Sense::hover());
    spot("changes", r);
    ui.painter().rect_filled(r, 12.0, BG);
    ui.painter().galley(r.min + vec2(12.0, 10.0), g, MUTED);
    ui.add_space(6.0);
}

#[allow(clippy::too_many_arguments)]
fn checklist_row(ui: &mut Ui, run: &Run, t: &Task, last: bool, now: f64, time: f64, live: bool, lit: Option<f64>, (stone, held): (f32, Option<String>)) -> (Rect, bool) {
    let w = ui.available_width();
    let x = 34.0;
    let who = t.who().map(str::to_string);
    let chip_w = who.as_ref().map_or(0.0, |s| (ui.painter().layout_no_wrap(s.clone(), caption(), MUTED).size().x + 18.0).min(w * 0.36));
    let title = widgets::wrapped(ui, &t.title, medium(14.0), if t.status == "accepted" { MUTED } else { TEXT }, w - x - chip_w - 8.0, 2); // the PC's step title, 14 / 500
    let mut timer = false;
    let (line, line_color, right): (Option<String>, Color32, Option<String>) = match t.status.as_str() {
        "running" => {
            let right = t.started.map(|s| {
                timer = true;
                clock(now - s)
            });
            (Some(t.step.clone().unwrap_or_else(|| "Working".into())), MUTED, right)
        }
        "reviewing" => (Some(t.step.clone().map_or_else(|| "Reviewing the work".into(), |s| format!("Reviewing · {s}"))), MUTED, None),
        "accepted" => (t.result.clone(), MUTED, None),
        "blocked" => {
            let why = t.reason.clone().filter(|r| Some(r.trim()) != blocked_reason(run));
            (Some(why.map_or_else(|| "Blocked".into(), |r| format!("Blocked · {r}"))), ERR, None)
        }
        _ => (None, FAINT, None),
    };
    let rw = right.as_ref().map_or(0.0, |r| ui.painter().layout_no_wrap(r.clone(), mono(12.0), MUTED).size().x + 8.0);
    let sub = line.as_ref().map(|l| widgets::wrapped(ui, l, caption(), line_color, w - x - rw, 2));
    let held = held.map(|s| widgets::wrapped(ui, &s, caption(), crate::stone::STONE_TEXT, w - x, 2));
    let h = 14.0 + title.size().y + sub.as_ref().map_or(0.0, |g| g.size().y + 3.0) + held.as_ref().map_or(0.0, |g| g.size().y + 3.0) + 10.0;
    let (r, _) = ui.allocate_exact_size(vec2(w, h.max(46.0)), Sense::hover());
    let p = ui.painter();
    if let Some(at) = lit {
        // opened from the reply's link: lit, then fading back
        let k = 1.0 - ((time - at) / FOCUS_SECS).clamp(0.0, 1.0) as f32;
        p.rect_filled(r.expand2(vec2(8.0, 0.0)), 12.0, RAISED.gamma_multiply(k));
        motion::busy();
    }
    // the tick: the first frame that sees a step accepted after seeing it otherwise draws it in
    let id = Id::unique(("tick", &run.id, &t.id));
    let seen = ui.ctx().data(|d| d.get_temp::<Seen>(id));
    let ticked_at = match &seen {
        Some(Seen(was, _)) if *was != t.status && t.status == "accepted" => {
            #[cfg(test)]
            TICKED.with(|v| v.borrow_mut().push(t.id.clone()));
            time
        }
        Some(Seen(_, at)) if t.status == "accepted" => *at,
        _ => f64::NEG_INFINITY,
    };
    ui.ctx().data_mut(|d| d.insert_temp(id, Seen(t.status.clone(), ticked_at)));
    let c = pos2(r.left() + 11.0, r.top() + 14.0 + 10.0);
    crate::stone::face(p, r.expand2(vec2(8.0, 0.0)).shrink2(vec2(0.0, 2.0)), R_CONTROL, &crate::stone::seed(&run.id, &t.id), c, stone);
    match t.status.as_str() {
        "accepted" => {
            let k = if motion::reduced() { 1.0 } else { ((time - ticked_at) / TICK_SECS).clamp(0.0, 1.0) as f32 };
            if k < 1.0 {
                motion::busy();
            }
            let pop = 1.0 + 0.08 * (k * std::f32::consts::PI).sin(); // a small lift as it ticks, never a bounce
            // in stone the mint has left it
            let (disc, tick) = if stone >= 1.0 { (crate::stone::STONE_TEXT, crate::stone::STONE) } else { (OK, ON_ACCENT) };
            p.circle_filled(c, 10.0 * pop, disc);
            check_w(p, c, 13.0, motion::ease(k), tick, 1.6); // the PC's tick: 13 at a stroke of 1.6
        }
        "blocked" => {
            // the PC's blocked mark: the outline alert icon in full-strength text, with "Blocked" written out
            icon(p, Icon::Alert, c, 20.0, ERR);
        }
        "running" | "reviewing" => {
            if live && !motion::reduced() {
                // live status: an arc turns round the mark while the step is worked on, and only then
                let a = time as f32 * 4.0;
                p.circle_stroke(c, 9.25, Stroke::new(1.5, LIME.gamma_multiply(0.18)));
                paint::round_line(p, &paint::arc_points(c, 9.25, a, 4.2), Stroke::new(1.5, LIME));
            } else {
                p.circle_stroke(c, 9.25, Stroke::new(1.5, LIME));
            }
            p.circle_filled(c, 4.0, LIME); // the PC's mark: a 1.5 ring round an 8 dot
        }
        _ => {
            p.circle_stroke(c, 9.0, Stroke::new(1.5, FAINT));
        }
    }
    let title_h = title.size().y;
    p.galley(pos2(r.left() + x, r.top() + 14.0), title, TEXT);
    if let Some(who) = &who {
        let g = elided(ui, who, caption(), MUTED, chip_w - 18.0);
        let chip = Rect::from_min_size(pos2(r.right() - g.size().x - 18.0, r.top() + 13.0), vec2(g.size().x + 18.0, 22.0));
        p.rect_filled(chip, 11.0, RAISED.gamma_multiply(1.0 - stone.min(1.0)));
        p.galley(pos2(chip.left() + 9.0, chip.center().y - g.size().y / 2.0), g, MUTED);
    }
    let sub_h = sub.as_ref().map_or(0.0, |g| g.size().y + 3.0);
    if let Some(g) = held {
        p.galley(pos2(r.left() + x, r.top() + 14.0 + title_h + sub_h + 3.0), g, crate::stone::STONE_TEXT);
    }
    if let Some(g) = sub {
        let y = r.top() + 14.0 + title_h + 3.0;
        p.galley(pos2(r.left() + x, y), g, line_color);
        if let Some(right) = &right {
            widgets::text_at(p, pos2(r.right(), y), Align2::RIGHT_TOP, right, mono(12.0), MUTED, 0.0);
        }
    }
    if !last {
        p.hline((r.left() + x)..=r.right(), r.bottom(), Stroke::new(1.0, LINE));
    }
    (r, timer)
}

/// A checkmark with its own stroke width (see [`check`]).
fn check_w(p: &egui::Painter, c: Pos2, s: f32, t: f32, color: Color32, width: f32) {
    let pts = [c + vec2(-0.45, 0.02) * s, c + vec2(-0.12, 0.34) * s, c + vec2(0.48, -0.3) * s];
    let (a, b) = (pts[0].distance(pts[1]), pts[1].distance(pts[2]));
    let mut left = (a + b) * t;
    let mut line = vec![pts[0]];
    for (i, len) in [a, b].into_iter().enumerate() {
        line.push(pts[i] + (pts[i + 1] - pts[i]) * (left / len).min(1.0));
        left -= len;
        if left <= 0.0 {
            break;
        }
    }
    if t > 0.0 {
        paint::round_line(p, &line, Stroke::new(width, color));
    }
}

// ---------------------------------------------------------------- the Tasks overview

const IMPORTANT_ROW: f32 = 62.0;
/// A "Made here" card: its preview's size.
const MADE_W: f32 = 222.0;
const MADE_PREVIEW: f32 = 117.0;

/// A run that waits on the user: stopped, paused, or ready to merge.
fn needs_you(run: &Run) -> bool {
    matches!(run.status.as_str(), "blocked" | "paused" | "ready")
}

/// The Important section: runs that need the user first (blocked before ready before paused), then the ones
/// working, newest first within each.
pub(crate) fn important_runs(snap: &Snapshot) -> Vec<&Run> {
    let rank = |r: &Run| match r.status.as_str() {
        "blocked" => 0,
        "ready" => 1,
        "paused" => 2,
        _ => 3,
    };
    let mut runs: Vec<&Run> = snap.runs.iter().filter(|r| needs_you(r) || working(&r.status)).collect();
    runs.sort_by(|a, b| rank(a).cmp(&rank(b)).then(b.created.total_cmp(&a.created)));
    runs
}

/// What the runs made: runs ready to merge or merged, and any other with results, newest first.
pub(crate) fn made_runs(snap: &Snapshot) -> Vec<&Run> {
    let mut runs: Vec<&Run> = snap
        .runs
        .iter()
        .filter(|r| matches!(r.status.as_str(), "ready" | "merged") || (r.status != "cancelled" && r.tasks.iter().any(|t| t.result.is_some())))
        .collect();
    runs.sort_by(|a, b| (b.status == "ready").cmp(&(a.status == "ready")).then(b.created.total_cmp(&a.created)));
    runs
}

/// Whether every word typed is in the run's goal, branch, status or one of its steps (case ignored).
pub(crate) fn matches_query(run: &Run, q: &str) -> bool {
    let hay = std::iter::once(run.goal.as_str())
        .chain([run.branch.as_str(), run.status.as_str()])
        .chain(run.tasks.iter().map(|t| t.title.as_str()))
        .chain(run.tasks.iter().filter_map(|t| t.result.as_deref()))
        .collect::<Vec<_>>()
        .join("\n")
        .to_lowercase();
    q.split_whitespace().all(|w| hay.contains(&w.to_lowercase()))
}

/// When the run last changed, as far as the phone can tell: its newest event, step start or finish.
fn touched(run: &Run, snap: &Snapshot) -> f64 {
    let steps = run.tasks.iter().flat_map(|t| [t.started, t.finished]).flatten();
    let events = snap.events.iter().filter(|e| e.run.as_deref() == Some(run.id.as_str())).map(|e| e.at);
    steps.chain(events).fold(run.created, f64::max)
}

/// A run's status word for the overview ("Working", "Blocked") and what follows it (the step it is on, why it
/// stopped, how far it got).
fn overview_line(run: &Run) -> (&'static str, String) {
    let step = || current_task(run).map(|t| t.step.clone().unwrap_or_else(|| t.title.clone()));
    match run.status.as_str() {
        "planning" => ("Planning", "the tasks".into()),
        "active" => ("Working", step().unwrap_or_else(|| done_line(run))),
        "testing" => ("Testing", "running the tests".into()),
        "blocked" => ("Blocked", blocked_reason(run).map(str::to_string).or_else(|| current_task(run).and_then(|t| t.reason.clone())).unwrap_or_else(|| done_line(run))),
        "paused" => ("Paused", done_line(run)),
        "ready" => ("Ready", if run.branch.is_empty() { done_line(run) } else { run.branch.clone() }),
        "merged" => ("Merged", done_line(run)),
        "cancelled" => ("Cancelled", done_line(run)),
        _ => ("Waiting", done_line(run)),
    }
}

/// A section caption that folds its section: the caption, and a chevron that turns as it opens.
fn fold_head(ui: &mut Ui, text: &str, open: bool) -> Response {
    let (r, resp) = ui.allocate_exact_size(vec2(ui.available_width(), TAP), Sense::click());
    let p = ui.painter();
    let tr = widgets::text_at(p, pos2(r.left() + 4.0, r.center().y), Align2::LEFT_CENTER, text, semibold(17.0), MUTED, 0.0);
    let k = ui.ctx().animate_bool_with_time(resp.id.with("turn"), open, if motion::reduced() { 0.0 } else { 0.2 });
    let c = pos2(tr.right() + 14.0, r.center().y);
    // the chevron points down while open and right while folded
    let a = (1.0 - k) * -std::f32::consts::FRAC_PI_2;
    let rot = |v: Vec2| c + vec2(v.x * a.cos() - v.y * a.sin(), v.x * a.sin() + v.y * a.cos());
    paint::round_line(p, &[rot(vec2(-4.5, -2.2)), rot(vec2(0.0, 2.3)), rot(vec2(4.5, -2.2))], Stroke::new(1.8, MUTED));
    resp
}

/// A plain section caption.
fn group_head(ui: &mut Ui, text: &str) {
    let (r, _) = ui.allocate_exact_size(vec2(ui.available_width(), 28.0), Sense::hover());
    widgets::text_at(ui.painter(), pos2(r.left() + 4.0, r.center().y), Align2::LEFT_CENTER, text, semibold(17.0), MUTED, 0.0);
}

/// A row that opens a list one level in: its title, a count and a chevron right after them.
fn plain_row(ui: &mut Ui, title: &str, value: &str) -> Response {
    let (r, resp) = ui.allocate_exact_size(vec2(ui.available_width(), 48.0), Sense::click());
    let p = ui.painter();
    if resp.is_pointer_button_down_on() {
        p.rect_filled(r, 14.0, RAISED);
    }
    let t = widgets::text_at(p, pos2(r.left() + 4.0, r.center().y), Align2::LEFT_CENTER, title, semibold(17.0), MUTED, 0.0);
    let v = widgets::text_at(p, pos2(t.right() + 8.0, r.center().y), Align2::LEFT_CENTER, value, body(), FAINT, 0.0);
    icon(p, Icon::Chevron, pos2(v.right() + 12.0, r.center().y), 16.0, MUTED);
    resp
}

/// The status mark at the start of an overview row: an arc that turns while the run works (only then), a tick
/// once it is ready or merged, a stop mark when blocked, pause bars when paused.
fn run_mark(p: &egui::Painter, c: Pos2, status: &str, time: f64, live: bool) {
    let color = run_color(status);
    match status {
        "ready" | "merged" => {
            p.circle_filled(c, 10.0, color);
            check_w(p, c, 13.0, 1.0, ON_ACCENT, 2.2);
        }
        "blocked" => {
            p.circle_filled(c, 10.0, color);
            p.line_segment([c + vec2(0.0, -5.0), c + vec2(0.0, 1.5)], Stroke::new(2.2, ON_ACCENT));
            p.circle_filled(c + vec2(0.0, 5.0), 1.3, ON_ACCENT);
        }
        "paused" => {
            p.circle_stroke(c, 9.5, Stroke::new(2.0, color));
            for dx in [-2.4, 2.4] {
                p.line_segment([c + vec2(dx, -3.5), c + vec2(dx, 3.5)], Stroke::new(2.0, color));
            }
        }
        s if working(s) => {
            p.circle_stroke(c, 9.5, Stroke::new(2.0, color.gamma_multiply(0.18)));
            let a = if live && !motion::reduced() { time as f32 * 4.0 } else { -1.6 };
            paint::round_line(p, &paint::arc_points(c, 9.5, a, 4.2), Stroke::new(2.0, color));
        }
        _ => {
            p.circle_stroke(c, 9.0, Stroke::new(1.5, FAINT));
        }
    }
}

/// One run in the overview: its mark, its goal on one line, the status word in its colour with what it is on,
/// and how long ago it last changed.
#[allow(clippy::too_many_arguments)]
fn important_row(ui: &mut Ui, run: &Run, snap: &Snapshot, now: f64, time: f64, live: bool, goal: bool) -> Response {
    let (r, resp) = ui.allocate_exact_size(vec2(ui.available_width(), IMPORTANT_ROW), Sense::click());
    let p = ui.painter();
    if resp.is_pointer_button_down_on() {
        p.rect_filled(r, 14.0, RAISED);
    }
    run_mark(p, pos2(r.left() + 16.0, r.top() + 22.0), &run.status, time, live && working(&run.status));
    let x = r.left() + 40.0;
    let when = ago(now - touched(run, snap));
    let wr = widgets::text_at(p, pos2(r.right() - 4.0, r.top() + 21.0), Align2::RIGHT_CENTER, &when, caption(), FAINT, 0.0);
    if goal {
        let g = elided(ui, &run.goal, semibold(16.0), TEXT, wr.left() - 10.0 - x);
        p.galley(pos2(x, r.top() + 21.0 - g.size().y / 2.0), g, TEXT);
    }
    let (word, rest) = overview_line(run);
    let mut job = egui::text::LayoutJob::default();
    job.wrap.max_width = r.right() - 4.0 - x;
    job.wrap.max_rows = 1;
    job.wrap.break_anywhere = true;
    job.append(word, 0.0, egui::TextFormat { font_id: medium(14.0), color: run_color(&run.status), ..Default::default() });
    job.append(&format!(" · {rest}"), 0.0, egui::TextFormat { font_id: body(), color: MUTED, ..Default::default() });
    let g = ui.painter().layout_job(job);
    p.galley(pos2(x, r.top() + 44.0 - g.size().y / 2.0), g, MUTED);
    resp
}

/// What a run made, for its card's preview: its results one per line, else its goal.
fn made_lines(run: &Run) -> Vec<String> {
    let lines: Vec<String> = run.tasks.iter().filter_map(|t| t.result.clone()).collect();
    if lines.is_empty() { vec![run.goal.clone()] } else { lines }
}

/// "main-dark-mode · ready to merge · 2h".
fn made_meta(run: &Run, snap: &Snapshot, now: f64) -> String {
    let state = match run.status.as_str() {
        "ready" => "ready to merge".to_string(),
        "merged" => "merged".to_string(),
        _ => done_line(run),
    };
    [run.branch.clone(), state, ago(now - touched(run, snap))].into_iter().filter(|s| !s.is_empty()).collect::<Vec<_>>().join(" · ")
}

/// The height a preview needs for all of a run's results, at most `max`.
fn preview_height(ui: &Ui, run: &Run, w: f32, max: f32) -> f32 {
    let lines: f32 = made_lines(run).iter().map(|l| widgets::wrapped(ui, l, egui::FontId::proportional(13.0), INK, w - 28.0 - 18.0, 2).size().y + 6.0).sum();
    (lines + 24.0 - 6.0).clamp(56.0, max)
}

/// A result card: a light preview of what the run made (its results, ticked), its goal under it, and the branch
/// with its state and age.
#[allow(clippy::too_many_arguments)]
fn output_card(ui: &mut Ui, run: &Run, snap: &Snapshot, now: f64, w: f32, preview_h: f32, goal: bool) -> Response {
    let tw = w;
    let title = elided(ui, &run.goal, semibold(15.0), TEXT, tw - 4.0);
    let meta = elided(ui, &made_meta(run, snap, now), caption(), MUTED, tw - 4.0);
    let h = preview_h + 10.0 + title.size().y + 2.0 + meta.size().y;
    let (r, resp) = ui.allocate_exact_size(vec2(w, h), Sense::click());
    let k = ui.ctx().animate_bool_with_time_and_easing(resp.id.with("press"), resp.is_pointer_button_down_on(), 0.16, motion::ease);
    let preview = Rect::from_min_size(r.min, vec2(w, preview_h)).shrink(k * 3.0);
    let p = ui.painter();
    p.rect_filled(preview, R_CARD, PAPER);
    // the preview: up to as many results as fit, each with a small tick
    let inner = preview.shrink2(vec2(14.0, 12.0));
    let pp = p.with_clip_rect(preview.shrink(1.0).intersect(ui.clip_rect()));
    let mut y = inner.top();
    for line in made_lines(run) {
        let g = widgets::wrapped(ui, &line, egui::FontId::proportional(13.0), INK, inner.width() - 18.0, 2);
        if y + 16.0 > inner.bottom() {
            break;
        }
        check_w(&pp, pos2(inner.left() + 6.0, y + 8.0), 11.0, 1.0, INK_MUTED, 1.8);
        let gh = g.size().y;
        pp.galley(pos2(inner.left() + 18.0, y), g, INK);
        y += gh + 6.0;
    }
    if goal {
        p.galley(pos2(r.left() + 2.0, preview.bottom() + 10.0 - k * 3.0), title, TEXT);
    }
    p.galley(pos2(r.left() + 2.0, r.bottom() - meta.size().y), meta, MUTED);
    resp
}

/// The PC's benchmark of Medusa against one plain agent call: one row per measured line, the numbers under it.
fn bench_card(ui: &mut Ui, b: &crate::api::Bench) {
    section(ui, "Benchmark");
    card_with(ui, Margin::ZERO, |ui| {
        ui.spacing_mut().item_spacing.y = 0.0;
        if b.lines.is_empty() {
            let what = if b.running { "Measuring the first task" } else { "Nothing measured" };
            let _ = list_row(ui, Icon::Flask, MUTED, what, "", false, true, true);
        }
        let n = b.lines.len();
        for (i, l) in b.lines.iter().enumerate() {
            let kind = match l.label.as_str() {
                "Cost" => Icon::Sparkle,
                "Time" => Icon::Clock,
                _ => Icon::Check,
            };
            let _ = list_row(ui, kind, MUTED, &l.label, &l.value, false, i == 0, i + 1 == n);
        }
    });
    let mut about: Vec<String> = b.lines.iter().map(|l| l.detail.clone()).collect();
    about.push(format!("{} of {} tasks{}{}", b.done, b.tasks, if b.agent.is_empty() { String::new() } else { format!(" · {}", b.agent) }, if b.power.is_empty() { String::new() } else { format!(" · {} power", b.power) }));
    if !b.error.is_empty() {
        about.push(b.error.clone());
    }
    ui.add_space(4.0);
    ui.horizontal_wrapped(|ui| {
        ui.add_space(4.0);
        ui.label(RichText::new(about.join(" · ")).font(caption()).color(FAINT));
    });
}
