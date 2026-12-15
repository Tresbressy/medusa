//! The screens: pairing, Home (greeting or a run as a chat), Agents, More and its pages, and the loading and
//! offline states. Each list scrolls under the floating chrome, so it pads itself with `Pad`.
use super::*;
use crate::api::{Agent, Task};
use crate::usage;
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
        let code_k = if motion::reduced() { code as u8 as f32 } else { ctx.animate_bool_with_time_and_easing(Id::unique("pair-mode-k"), code, 0.35, motion::ease_in_out) };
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
            self.anchor(Anchor::Tile, tile_rect, morph::tile_radius(tile), SURFACE, None, time);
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
                (fc, fr, motion::ease_in_out(t / 0.3))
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
                let trace = if fresh { 1.0 } else { motion::ease_in_out(motion::linear(time, at + 0.1, 0.9)) };
                let mark = trace * (1.0 - success.map_or(0.0, |t| motion::ease_in_out(motion::linear(time, t, 0.35))));
                let geo = morph::ScanMorph { tile: tile_rect, vf: tile_rect, screen: ctx.content_rect() };
                geo.paint_tile(p, 0.0, morph::Look { ok, mark }, |_, _| {});
            }
            if let Some(t) = success {
                let ring = motion::tween(time, t, 0.45);
                let r = tile * 0.56;
                let pts = paint::arc_points(c, r, -std::f32::consts::FRAC_PI_2, ring * std::f32::consts::TAU);
                paint::round_line(p, &pts, Stroke::new(3.0, OK));
                check(p, c, r, motion::ease_out(motion::linear(time, t + 0.2, 0.3)), OK);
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
                    rise(ui, motion::tween(time, at + 0.2, 0.35), |ui| heading(ui, title, display(27.0), TEXT));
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
                self.anchor(Anchor::Mark, r.shrink(4.0), r.width() / 2.0, Color32::TRANSPARENT, None, time); // the launch iris closes on it as a circle of background
                let fresh = self.splash.is_some_and(|sp| self.enter_at() <= sp + 0.56);
                let trace = if fresh { 1.0 } else { motion::ease_in_out(motion::linear(time, self.enter_at(), 0.8)) };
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
                let k = motion::tween(time, enter + 0.1, 0.35);
                rise(ui, k, |ui| section(ui, "Pick up where you left off"));
                measured.1 = ui.cursor().top() - head_top;
                let rows_top = ui.cursor().top();
                let w = ui.available_width().min(520.0);
                // a card whose goal is flying to or from the bar leaves its own goal out: it is the one flying
                let flying = self.nav.as_ref().and_then(|n| self.flying_goal(n)).map(|(id, _)| id);
                ui.vertical_centered(|ui| {
                    ui.set_max_width(w);
                    for (i, run) in open.iter().enumerate() {
                        let k = motion::stagger(time, enter + 0.2, i, 0.35);
                        let goal = flying.as_deref() != Some(run.id.as_str());
                        let resp = rise(ui, k, |ui| tap_card(ui, ("open", &run.id), |ui| open_run_row(ui, run, goal, time)));
                        // the run grows out of its card, its goal flying up into the bar
                        self.anchor(Anchor::Run(run.id.clone()), resp.rect, R_CARD, SURFACE, Some((resp.rect.min + vec2(39.0, 18.0), 15.0)), time);
                        if tapped(&resp) {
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
        let step = |i: usize| motion::stagger(time, at, i, 0.32);
        let live = working(&run.status) && self.live();
        self.live_fx |= live;
        let out = ScrollArea::vertical().auto_shrink(false).stick_to_bottom(true).id_salt(("run", id)).show(ui, |ui| {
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
                let started = if run.created > 0.0 { format!("Started {} ago", ago_long(now - run.created)) } else { String::new() };
                let meta = [started, run.branch.clone()].into_iter().filter(|s| !s.is_empty()).collect::<Vec<_>>().join(" · ");
                if !meta.is_empty() {
                    let (r, _) = ui.allocate_exact_size(vec2(w, 16.0), Sense::hover());
                    let g = elided(ui, &meta, caption(), FAINT, w - 8.0);
                    ui.painter().galley(pos2(r.right() - g.size().x - 4.0, r.top()), g, FAINT);
                }
            });
            ui.add_space(14.0);

            // Medusa's reply
            rise(ui, step(1), |ui| {
                let (r, _) = ui.allocate_exact_size(vec2(w, 32.0), Sense::hover());
                let c = pos2(r.left() + 16.0, r.center().y);
                paint::avatar(ui.painter(), c, 16.0);
                // the status is in the bar and in the line under the name, so no chip repeats it here
                widgets::text_at(ui.painter(), pos2(r.left() + 42.0, c.y), Align2::LEFT_CENTER, "Medusa", headline(), TEXT, 0.0);
                if let Some(started) = running_since(&run) {
                    timer = true;
                    let t = clock(now - started);
                    let tr = widgets::text_at(ui.painter(), pos2(r.right() - 4.0, c.y), Align2::RIGHT_CENTER, &t, mono(13.0), MUTED, 0.0);
                    icon(ui.painter(), Icon::Clock, pos2(tr.left() - 10.0, c.y), 13.0, FAINT);
                }
                ui.add_space(6.0);
                ui.horizontal(|ui| {
                    ui.add_space(42.0);
                    let g = widgets::wrapped(ui, &run_line(&run), body_large(), TEXT, w - 46.0, 6);
                    let (r, _) = ui.allocate_exact_size(g.size(), Sense::hover());
                    ui.painter().galley(r.min, g, TEXT);
                });
                if let Some(hint) = blocked_hint(&run) {
                    ui.add_space(4.0);
                    ui.horizontal(|ui| {
                        ui.add_space(42.0);
                        let g = widgets::wrapped(ui, hint, body(), MUTED, w - 46.0, 2);
                        let (r, _) = ui.allocate_exact_size(g.size(), Sense::hover());
                        ui.painter().galley(r.min, g, MUTED);
                    });
                }
                if let Some(doing) = doing(&run).filter(|_| self.live()) {
                    // what it is doing now: the typing dots are the live status, the words stay still
                    ui.add_space(2.0);
                    let (r, _) = ui.allocate_exact_size(vec2(w, 24.0), Sense::hover());
                    paint::typing_dots(ui.painter(), pos2(r.left() + 46.0, r.center().y), time, LIME);
                    let g = elided(ui, &format!("{doing}…"), medium(14.0), MUTED, w - 80.0);
                    ui.painter().galley(pos2(r.left() + 74.0, r.center().y - g.size().y / 2.0), g, MUTED);
                }
            });
            ui.add_space(10.0);

            // progress
            if !run.tasks.is_empty() {
                rise(ui, step(2), |ui| {
                    ui.horizontal(|ui| {
                        ui.add_space(42.0);
                        ui.vertical(|ui| {
                            let total = run.tasks.len();
                            let done = accepted(&run);
                            let target = done as f32 / total as f32;
                            let shown = ui.ctx().animate_value_with_time(Id::unique(("progress", &run.id)), target, 0.6);
                            ui.horizontal(|ui| {
                                ui.label(RichText::new(task_count(&run)).font(caption()).color(MUTED));
                                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                                    ui.label(RichText::new(format!("{:.0}%", target * 100.0)).font(semibold(12.5)).color(TEXT));
                                });
                            });
                            ui.add_space(-4.0);
                            bar(ui, shown, progress_color(&run.status), 6.0);
                        });
                    });
                });
                ui.add_space(12.0);
                rise(ui, step(3), |ui| {
                    ui.horizontal(|ui| {
                        ui.add_space(42.0);
                        ui.vertical(|ui| {
                            card_with(ui, Margin { left: 14, right: 14, top: 12, bottom: 12 }, |ui| {
                                ui.spacing_mut().item_spacing.y = 0.0;
                                let n = run.tasks.len();
                                for (i, t) in run.tasks.iter().enumerate() {
                                    timer |= task_row(ui, t, i, n, now, time, self.live());
                                }
                            });
                        });
                    });
                });
            }

            // activity
            if !events.is_empty() {
                ui.add_space(14.0);
                rise(ui, step(4), |ui| {
                    ui.horizontal(|ui| {
                        ui.add_space(42.0);
                        ui.vertical(|ui| {
                            ui.label(RichText::new("Activity").font(caption()).color(FAINT));
                            for e in events.iter().rev().take(6).rev() {
                                ui.horizontal_top(|ui| {
                                    ui.spacing_mut().item_spacing.x = 10.0;
                                    let (r, _) = ui.allocate_exact_size(vec2(34.0, 18.0), Sense::hover());
                                    ui.painter().text(r.left_center(), Align2::LEFT_CENTER, ago(now - e.at), mono(12.0), FAINT);
                                    let g = widgets::wrapped(ui, &e.message, body(), MUTED, ui.available_width(), 3);
                                    let (r, _) = ui.allocate_exact_size(g.size(), Sense::hover());
                                    ui.painter().galley(r.min, g, MUTED);
                                });
                            }
                        });
                    });
                });
            }
            ui.add_space(16.0);

            // actions, nearest the thumb
            let st = run.status.as_str();
            let op = |op: &str| serde_json::json!({ "op": op, "run": run.id });
            // a button whose action is on its way says so until the desktop answers ("Pausing run")
            let in_flight = (self.busy && self.last_run == run.id).then(|| self.last_op.clone());
            let doing = |op: &str, label: &'static str| if in_flight.as_deref() == Some(op) { busy_label(op) } else { label };
            rise(ui, step(5), |ui| {
                ui.add_enabled_ui(!self.busy && self.live(), |ui| {
                    let bw = ((ui.available_width() - 8.0) / 2.0).min(220.0);
                    ui.horizontal(|ui| {
                        if finished(st) {
                            ui.label(RichText::new(if st == "merged" { "This run is merged." } else { "This run was cancelled." }).font(body()).color(MUTED));
                            return;
                        }
                        let can_cancel = !finished(st);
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
                        if matches!(st, "paused" | "blocked") && tapped(&pill(ui, doing("resume", "Resume run"), Some(Icon::Play), Kind::Primary, bw)) {
                            self.act(ctx, op("resume"));
                        }
                        if can_cancel {
                            let b = pill(ui, doing("cancel", "Cancel run"), Some(Icon::Close), Kind::Secondary, bw);
                            if self.sheet.is_none() {
                                self.anchor(Anchor::Sheet, b.rect, b.rect.height() / 2.0, RAISED, None, time);
                            }
                            if tapped(&b) {
                                self.hint(Anchor::Sheet, b.rect, b.rect.height() / 2.0, RAISED, time);
                                self.open_sheet(Sheet::Cancel(run.id.clone()));
                            }
                        }
                    });
                });
            });
            ui.add_space(pad.bottom);
        });
        self.scroll = out.state.clamped_offset().y;
        timer
    }

    // ------------------------------------------------------------ Agents

    pub(crate) fn agents(&mut self, ui: &mut Ui, ctx: &egui::Context, time: f64, pad: Pad) {
        let Some(snap) = self.snap.clone() else {
            self.waiting(ui, ctx, time, pad, Skeleton::Agents);
            return;
        };
        let at = self.enter_at();
        if self.pull_track(ctx, ui.max_rect(), time) {
            self.refresh_usage(ctx);
        }
        let out = ScrollArea::vertical().auto_shrink(false).id_salt("agents").show(ui, |ui| {
            ui.add_space(pad.top);
            self.pull_space(ui, time);
            let ready = snap.agents.iter().filter(|a| a.ready).count();
            let sub = if snap.refreshing { "Refreshing usage…".to_string() } else { format!("{ready} of {} ready", snap.agents.len()) };
            big_title(ui, "Agents", Some((&sub, MUTED)));
            if snap.agents.is_empty() {
                empty_state(ui, Icon::Agents, "No agents yet", "Sign in to a provider in the desktop app.");
            } else {
                // one grouped list, an agent per row split by hairlines; pull down to refresh the usage
                let now = now_ms();
                rise(ui, motion::tween(time, at, 0.35), |ui| {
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
            ui.add_space(pad.bottom);
        });
        self.scroll = out.state.clamped_offset().y;
    }

    // ------------------------------------------------------------ More

    pub(crate) fn more(&mut self, ui: &mut Ui, ctx: &egui::Context, now: f64, time: f64, pad: Pad) -> bool {
        if let Some(p) = self.page {
            return self.more_page(ui, ctx, now, p, time, pad);
        }
        let at = self.enter_at();
        let snap = self.snap.clone().unwrap_or_default();
        let active = snap.runs.iter().filter(|r| working(&r.status)).count();
        let done = snap.runs.iter().filter(|r| finished(&r.status)).count();
        let (state, color) = self.conn_label();
        let out = ScrollArea::vertical().auto_shrink(false).id_salt("more").show(ui, |ui| {
            ui.add_space(pad.top);
            big_title(ui, "More", None);
            // two grouped lists: what the agents did, and the desktop this phone drives (its link, settings, about)
            let workspace: Vec<MoreRow> = vec![
                (Icon::Runs, "Runs", if active > 0 { format!("{active} active") } else { snap.runs.len().to_string() }, Page::Runs),
                (Icon::Activity, "Activity", String::new(), Page::Activity),
                (Icon::History, "History", format!("{done} done"), Page::History),
            ];
            let app: Vec<MoreRow> = vec![
                (Icon::Gear, "Settings", String::new(), Page::Settings),
                (Icon::Info, "About", format!("v{}", env!("CARGO_PKG_VERSION")), Page::About),
            ];
            for (gi, (title, rows)) in [("Workspace", workspace), ("Desktop", app)].into_iter().enumerate() {
                rise(ui, motion::stagger(time, at, gi, 0.35), |ui| {
                    section(ui, title);
                    card_with(ui, Margin::ZERO, |ui| {
                        ui.spacing_mut().item_spacing.y = 0.0;
                        let desktop = gi == 1;
                        if desktop {
                            // the desktop this phone drives and how the link is, as the group's first row
                            let name = if snap.app.is_empty() { "Desktop".to_string() } else { format!("{} on your desktop", snap.app) };
                            let sub = if snap.root.is_empty() { self.base() } else { snap.root.clone() };
                            info_row(ui, Icon::Desktop, &name, &format!("{state} · {sub}"), color);
                        }
                        let n = rows.len();
                        for (i, (kind, label, value, page)) in rows.into_iter().enumerate() {
                            let row = list_row(ui, kind, MUTED, label, &value, true, i == 0 && !desktop, i + 1 == n);
                            self.anchor(Anchor::Page(page), row.rect, 0.0, SURFACE, None, time);
                            if tapped(&row) {
                                self.page = Some(page);
                            }
                        }
                    });
                });
                ui.add_space(4.0);
            }
            ui.add_space(pad.bottom);
        });
        self.scroll = out.state.clamped_offset().y;
        false
    }

    fn more_page(&mut self, ui: &mut Ui, ctx: &egui::Context, now: f64, page: Page, time: f64, pad: Pad) -> bool {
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
                        let resp = rise(ui, motion::stagger(time, at, i, 0.35), |ui| tap_card(ui, ("run-card", &run.id), |ui| run_card(ui, run, now, time, live, &mut timer)));
                        self.anchor(Anchor::Run(run.id.clone()), resp.rect, R_CARD, SURFACE, Some((resp.rect.min + vec2(17.0, 45.0), 16.0)), time);
                        // a working run's status dot pulses (the only loop on the page), at the slow live rate
                        self.ambient |= live && working(&run.status);
                        if tapped(&resp) {
                            self.open_run(&run.id);
                        }
                        ui.add_space(2.0);
                    }
                }
                Page::Activity => {
                    big_title(ui, "Activity", Some((&format!("{} events", snap.events.len()), MUTED)));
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
                        self.anchor(Anchor::PairRow, row.rect, 0.0, SURFACE, None, time);
                        if tapped(&row) {
                            (self.pair_host, self.pair_port, self.pair_open, self.pair) = (self.host.clone(), self.port.clone(), true, PairState::Idle);
                        }
                        let unpair = list_row(ui, Icon::Close, ERR, "Unpair this phone", "", false, false, true);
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
                        paint::mark(ui.painter(), r.shrink(8.0), motion::ease_in_out(motion::linear(time, at, 0.9)), 1.6, 1.0);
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
                self.anchor(Anchor::PairRow, again.rect, again.rect.height() / 2.0, SURFACE, None, time);
                if tapped(&again) {
                    (self.pair_host, self.pair_port, self.pair_open, self.pair) = (self.host.clone(), self.port.clone(), true, PairState::Idle);
                }
            });
            return;
        }
        let line = self.connecting_line(ctx, time);
        if let Skeleton::Agents = shape {
            // the title is known before anything arrives; what is happening sits where its count will be
            big_title(ui, "Agents", line.map(|l| (l, MUTED)));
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
            Skeleton::Agents => {
                // one grouped list of agent rows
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
        if let Skeleton::Run = shape {
            ui.add_space(14.0);
            ui.vertical_centered(|ui| ui.label(RichText::new(line).font(caption()).color(MUTED)));
        }
    }
}

/// The shape the screen shows while its first snapshot is on its way.
#[derive(Clone, Copy)]
pub(crate) enum Skeleton {
    Run,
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
    let total = run.tasks.len();
    if total > 0 {
        let frac = accepted(run) as f32 / total as f32;
        let shown = ui.ctx().animate_value_with_time(Id::unique(("card-progress", &run.id)), frac, 0.6);
        ui.add_space(2.0);
        bar(ui, shown, progress_color(&run.status), 4.0);
    }
    ui.horizontal(|ui| {
        let (r, _) = ui.allocate_exact_size(vec2(14.0, 16.0), Sense::hover());
        icon(ui.painter(), Icon::Branch, r.center(), 13.0, FAINT);
        let meta = if run.branch.is_empty() { task_count(run) } else { format!("{} · {}", run.branch, task_count(run)) };
        let g = elided(ui, &meta, caption(), MUTED, ui.available_width());
        let (r, _) = ui.allocate_exact_size(g.size(), Sense::hover());
        ui.painter().galley(r.min, g, MUTED);
    });
}

/// One task in the run's timeline: a node (done, running, waiting, blocked), the rail to the next one,
/// the title, its meta and a timer while it runs. Returns whether a timer shows.
fn task_row(ui: &mut Ui, t: &Task, i: usize, n: usize, now: f64, time: f64, live: bool) -> bool {
    let w = ui.available_width();
    let meta: Vec<String> = [t.worker.clone(), t.skill.clone(), if t.attempts > 1 { format!("try {}", t.attempts) } else { String::new() }]
        .into_iter()
        .filter(|s| !s.is_empty())
        .collect();
    let running = t.status == "running" && live;
    let mut timer = false;
    let right = match (t.status.as_str(), t.started) {
        ("running", Some(started)) => {
            timer = true;
            clock(now - started)
        }
        (s, _) => widgets::sentence(s),
    };
    let rw = ui.painter().layout_no_wrap(right.clone(), if timer { mono(12.5) } else { caption() }, MUTED).size().x;
    let title = widgets::wrapped(ui, &t.title, medium(15.0), TEXT, w - 36.0 - rw - 10.0, 2);
    let meta_g = elided(ui, &meta.join(" · "), caption(), MUTED, w - 36.0 - rw - 10.0);
    let h = (title.size().y + meta_g.size().y + 18.0).max(52.0);
    let (r, _) = ui.allocate_exact_size(vec2(w, h), Sense::hover());
    let p = ui.painter();
    let c = pos2(r.left() + 10.0, r.top() + 18.0);
    // rail to the next node, green once this one is done
    if i + 1 < n {
        let color = if t.status == "accepted" { OK.gamma_multiply(0.6) } else { LINE };
        p.line_segment([c + vec2(0.0, 12.0), pos2(c.x, r.bottom() + 6.0)], Stroke::new(1.5, color));
    }
    match t.status.as_str() {
        "accepted" => {
            p.circle_filled(c, 10.0, OK);
            icon(p, Icon::Check, c, 13.0, ON_ACCENT);
        }
        "blocked" => {
            p.circle_filled(c, 10.0, ERR);
            icon(p, Icon::Close, c, 11.0, ON_ACCENT);
        }
        "running" | "reviewing" => {
            if running && !motion::reduced() {
                // live status: a lime arc turns round the node while the task runs
                let a = time as f32 * 4.0;
                p.circle_stroke(c, 9.5, Stroke::new(2.0, LIME.gamma_multiply(0.18)));
                paint::round_line(p, &paint::arc_points(c, 9.5, a, 4.2), Stroke::new(2.0, LIME));
            } else {
                p.circle_stroke(c, 9.5, Stroke::new(2.0, LIME));
            }
            p.circle_filled(c, 3.8, LIME);
        }
        _ => {
            p.circle_stroke(c, 8.5, Stroke::new(1.5, FAINT));
        }
    }
    let x = r.left() + 32.0;
    let title_h = title.size().y;
    p.galley(pos2(x, r.top() + 8.0), title, TEXT);
    p.galley(pos2(x, r.top() + 10.0 + title_h), meta_g, MUTED);
    let color = if timer { MUTED } else { task_color(&t.status) };
    widgets::text_at(p, pos2(r.right(), r.top() + 18.0), Align2::RIGHT_CENTER, &right, if timer { mono(12.5) } else { caption() }, color, 0.0);
    timer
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
        match a.left.map(usage::level) {
            Some(col) => {
                paint::ring_gauge(p, c, 29.0, 5.0, shown, RAISED, |f| col.lerp_to_gamma(TEXT, 0.12 * (1.0 - f)));
                widgets::text_at(p, c + vec2(0.0, -1.0), Align2::CENTER_CENTER, &format!("{:.0}", a.left.unwrap_or(0.0)), display(19.0), TEXT, -0.01);
                p.text(c + vec2(0.0, 13.0), Align2::CENTER_CENTER, "% left", egui::FontId::new(9.5, theme::family("medium")), MUTED);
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
        let model = elided(ui, &a.model, mono(12.5), MUTED, tw);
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
    let k = ui.ctx().animate_bool_with_time_and_easing(resp.id.with("morph"), busy, 0.25, motion::ease_in_out);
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
    p.hline(x..=rect.right(), rect.bottom(), Stroke::new(1.0, LINE));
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
