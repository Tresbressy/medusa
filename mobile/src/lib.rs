//! Medusa phone remote: egui app shared by desktop (main.rs) and Android (android_main).
mod android;
mod api;
#[cfg(debug_assertions)]
mod devshot;
mod motion;

use api::{Msg, Run, Snapshot};
use eframe::egui::{
    self, Align, Align2, Color32, FontFamily, FontId, Frame, Id, Key, Layout, Margin, Painter, Pos2, Rect, Response,
    RichText, ScrollArea, Sense, Shape, Stroke, StrokeKind, Ui, UiBuilder, emath::TSTransform, pos2, text::LayoutJob, vec2,
};
use std::sync::mpsc::{Receiver, Sender, channel};
use std::time::Duration;

// Claude Duet dark theme, same as the PC app.
const BG: Color32 = Color32::from_rgb(0x26, 0x26, 0x24);
const DRAWER: Color32 = Color32::from_rgb(0x1f, 0x1e, 0x1d);
const SURFACE: Color32 = Color32::from_rgb(0x30, 0x30, 0x2e);
const RAISED: Color32 = Color32::from_rgb(0x3a, 0x3a, 0x37);
const BORDER: Color32 = Color32::from_rgb(0x3d, 0x3d, 0x3a);
const TEXT: Color32 = Color32::from_rgb(0xfa, 0xf9, 0xf5);
const MUTED: Color32 = Color32::from_rgb(0xb9, 0xb6, 0xad);
const ACCENT: Color32 = Color32::from_rgb(0xd9, 0x77, 0x57);
const FOCUS: Color32 = Color32::from_rgb(0xe9, 0x9b, 0x80);
const OK: Color32 = Color32::from_rgb(0x7f, 0xb0, 0x69);
const WARN: Color32 = Color32::from_rgb(0xe0, 0xa4, 0x58);
const ERR: Color32 = Color32::from_rgb(0xe0, 0x6c, 0x5a);
const LAVENDER: Color32 = Color32::from_rgb(0xa9, 0x9b, 0xd8);
const SKY: Color32 = Color32::from_rgb(0x7f, 0xb2, 0xd9);
const TAP: f32 = 44.0;
const COMPOSER: &str = "composer";

#[cfg(target_os = "android")]
static ANDROID: std::sync::OnceLock<winit::platform::android::activity::AndroidApp> = std::sync::OnceLock::new();

#[derive(serde::Serialize, serde::Deserialize)]
struct Saved {
    host: String,
    port: String,
    token: String,
}

#[derive(Clone, Copy, PartialEq)]
enum Tab {
    Home,
    Agents,
    More,
}

#[derive(Clone, Copy, PartialEq)]
enum Page {
    Runs,
    Activity,
    History,
    Settings,
    About,
}

enum Conn {
    Connecting,
    Live,
    Down(String),
}

#[derive(Clone, Copy)]
enum Icon {
    Menu,
    Refresh,
    Home,
    Agents,
    More,
    Plus,
    Send,
    New,
    Gear,
    Runs,
    Activity,
    History,
    Info,
    Back,
    Dot,
}

struct App {
    host: String,
    port: String,
    token: String,
    paired: bool,
    tab: Tab,
    run: Option<String>,
    page: Option<Page>,
    drawer: bool,
    conn: Conn,
    link: Option<(Sender<Msg>, Receiver<Msg>)>,
    snap: Option<Snapshot>,
    goal: String,
    focus: bool,
    clear_goal: bool,
    /// After a start: the newest run id before it, so the new run opens once it shows up.
    await_new: Option<String>,
    confirm_cancel: bool,
    busy: bool,
    last_op: String,
    toast: Option<(String, Color32, f64)>,
    // Pairing inputs stay apart from host/port/token until an exchange succeeds, so a failure keeps the old link.
    pair_host: String,
    pair_port: String,
    code: String,
    pair_token: String,
    pair: PairState,
    pair_to: Option<api::Target>,
    pair_rx: Option<Receiver<Result<String, String>>>,
    /// Pair screen over a paired app: a link arrived (confirm replacing) or "Pair a new desktop".
    pair_open: bool,
    advanced: bool,
    // Motion clocks (egui time, seconds).
    splash: Option<f64>,
    nav: (bool, u8, u8, Option<String>),
    nav_at: f64,
    nav_dir: f32,
    greet_at: Option<f64>,
    drawer_at: f64,
    ambient: bool,
}

#[derive(Clone, PartialEq, Debug)]
enum PairState {
    Idle,
    Pairing,
    Success(f64),
    Error(String, f64),
}

impl App {
    fn blank() -> Self {
        Self {
            host: String::new(),
            port: "47821".into(),
            token: String::new(),
            paired: false,
            tab: Tab::Home,
            run: None,
            page: None,
            drawer: false,
            conn: Conn::Connecting,
            link: None,
            snap: None,
            goal: String::new(),
            focus: false,
            clear_goal: false,
            await_new: None,
            confirm_cancel: false,
            busy: false,
            last_op: String::new(),
            toast: None,
            pair_host: String::new(),
            pair_port: "47821".into(),
            code: String::new(),
            pair_token: String::new(),
            pair: PairState::Idle,
            pair_to: None,
            pair_rx: None,
            pair_open: false,
            advanced: false,
            splash: None,
            nav: (true, 0, 0, None),
            nav_at: 0.0,
            nav_dir: 1.0,
            greet_at: None,
            drawer_at: 0.0,
            ambient: false,
        }
    }

    fn new(cc: &eframe::CreationContext<'_>) -> Self {
        style(&cc.egui_ctx);
        android::register(&cc.egui_ctx);
        let saved: Option<Saved> = cc.storage.and_then(|s| eframe::get_value(s, eframe::APP_KEY));
        let mut app = Self::blank();
        if let Some(s) = saved {
            (app.host, app.port, app.token) = (s.host, s.port, s.token);
        }
        // dev only, with devshot: MEDUSA_SCREEN=pair | home | new | agents | more | settings | drawer | <run id> | <run id>!
        #[cfg(debug_assertions)]
        if let Ok(s) = std::env::var("MEDUSA_SCREEN") {
            if app.host.is_empty() {
                (app.host, app.token) = ("127.0.0.1".into(), "test-token".into()); // the mock server
            }
            app.confirm_cancel = s.ends_with('!');
            match s.trim_end_matches('!') {
                "pair" => app.host.clear(),
                "home" => {}
                "new" => app.focus = true,
                "agents" => app.tab = Tab::Agents,
                "more" => app.tab = Tab::More,
                "settings" => (app.tab, app.page) = (Tab::More, Some(Page::Settings)),
                "drawer" => app.drawer = true,
                id => app.run = Some(id.into()),
            }
        }
        (app.pair_host, app.pair_port, app.pair_token) = (app.host.clone(), app.port.clone(), app.token.clone());
        if !app.host.is_empty() && !app.token.is_empty() {
            app.connect(&cc.egui_ctx);
        }
        app
    }

    /// A `medusa://pair` link from the browser: pair right away, or ask first when it would replace a paired desktop.
    fn on_link(&mut self, ctx: &egui::Context, uri: &str, now: f64) {
        let Some(t) = api::parse_link(uri) else {
            self.toast = Some(("That pairing link is not valid. Scan the QR code again.".into(), ERR, now + 5.0));
            return;
        };
        self.cancel_pair(); // a newer link wins over an exchange still in flight
        (self.pair_host, self.pair_port, self.code) = (t.host.clone(), t.port.clone(), t.code.clone());
        (self.advanced, self.drawer) = (false, false);
        if self.paired {
            self.pair_open = true; // the pair screen shows "Replace and pair"
        } else {
            self.begin_pair(ctx, t);
        }
    }

    /// Exchanges the code for the token. No bearer token is sent; a newer attempt drops the older result.
    fn begin_pair(&mut self, ctx: &egui::Context, t: api::Target) {
        let (tx, rx) = channel();
        api::spawn_pair(t.clone(), tx, ctx.clone());
        (self.pair_to, self.pair_rx, self.pair) = (Some(t), Some(rx), PairState::Pairing);
    }

    fn on_pair(&mut self, ctx: &egui::Context, res: Result<String, String>, now: f64) {
        let Some(t) = self.pair_to.take() else { return }; // cancelled meanwhile
        match res {
            Ok(token) => {
                (self.host, self.port, self.token) = (t.host, t.port, token);
                self.pair_token = self.token.clone();
                self.code.clear();
                (self.pair_open, self.advanced, self.tab, self.page, self.run) = (false, false, Tab::Home, None, None);
                self.connect(ctx);
                self.pair = PairState::Success(now);
            }
            Err(e) => self.pair = PairState::Error(e, now), // host, port, token and the live link stay as they were
        }
    }

    fn cancel_pair(&mut self) {
        (self.pair_open, self.pair_to, self.pair_rx, self.pair) = (false, None, None, PairState::Idle);
    }

    /// When the current screen started entering: after the splash, or at the last navigation.
    fn enter_at(&self) -> f64 {
        self.nav_at.max(self.splash.unwrap_or(0.0) + 0.55)
    }

    fn base(&self) -> String {
        format!("http://{}:{}", self.host.trim(), self.port.trim())
    }

    fn connect(&mut self, ctx: &egui::Context) {
        let (tx, rx) = channel();
        api::spawn_stream(self.base(), self.token.trim().into(), tx.clone(), ctx.clone());
        self.link = Some((tx, rx)); // dropping the old receiver stops the old stream thread
        self.conn = Conn::Connecting;
        self.snap = None;
        self.paired = true;
    }

    fn act(&mut self, ctx: &egui::Context, body: serde_json::Value) {
        if let Some((tx, _)) = &self.link {
            self.busy = true;
            self.last_op = body["op"].as_str().unwrap_or_default().into();
            api::spawn_action(self.base(), self.token.trim().into(), body, tx.clone(), ctx.clone());
        }
    }

    fn start(&mut self, ctx: &egui::Context) {
        self.await_new = Some(self.snap.as_ref().and_then(|s| s.runs.first()).map(|r| r.id.clone()).unwrap_or_default());
        self.clear_goal = true;
        let goal = self.goal.trim().to_string();
        android::haptic(android::Haptic::Select);
        self.act(ctx, serde_json::json!({ "op": "start", "goal": goal }));
        ctx.memory_mut(|m| m.surrender_focus(Id::unique(COMPOSER))); // closes the soft keyboard
    }

    fn live(&self) -> bool {
        matches!(self.conn, Conn::Live)
    }

    fn down(&self) -> Option<&str> {
        match &self.conn {
            Conn::Down(why) => Some(why),
            _ => None,
        }
    }

    fn drain(&mut self, now: f64) {
        let Some((_, rx)) = &self.link else { return };
        while let Ok(msg) = rx.try_recv() {
            match msg {
                Msg::Live(s) => {
                    if let (Some(prev), Some(first)) = (&self.await_new, s.runs.first())
                        && &first.id != prev
                    {
                        (self.tab, self.run, self.await_new) = (Tab::Home, Some(first.id.clone()), None);
                    }
                    self.snap = Some(*s);
                    self.conn = Conn::Live;
                }
                Msg::Down(why) => self.conn = Conn::Down(why),
                Msg::Done(r) => {
                    self.busy = false;
                    self.toast = Some(match r {
                        Ok(()) => {
                            if self.clear_goal {
                                self.goal.clear();
                            }
                            let msg = match self.last_op.as_str() {
                                "start" => "Run started",
                                "pause" => "Paused",
                                "resume" => "Resumed",
                                "cancel" => "Run cancelled",
                                "merge" => "Merged",
                                "refresh" => "Refreshing usage",
                                _ => "Done",
                            };
                            android::haptic(android::Haptic::Confirm);
                            (msg.into(), OK, now + 2.5)
                        }
                        Err(e) => {
                            self.await_new = None;
                            android::haptic(android::Haptic::Reject);
                            (e, ERR, now + 6.0)
                        }
                    });
                    self.clear_goal = false;
                }
            }
        }
    }
}

impl eframe::App for App {
    fn ui(&mut self, ui: &mut Ui, _frame: &mut eframe::Frame) {
        let ctx = ui.ctx().clone();
        #[cfg(debug_assertions)]
        devshot::tick(&ctx);
        let time = ctx.input(|i| i.time);
        let splash = *self.splash.get_or_insert(time);
        self.ambient = false;
        if let Some(link) = android::take_link() {
            self.on_link(&ctx, &link, time);
        }
        self.drain(time);
        if let Some(res) = self.pair_rx.as_ref().and_then(|rx| rx.try_recv().ok()) {
            self.pair_rx = None;
            self.on_pair(&ctx, res, time);
        }
        if self.toast.as_ref().is_some_and(|t| t.2 < time) {
            self.toast = None;
        }
        let now = now_ms();
        let (top, bottom) = insets(&ctx);
        let mut timer = false;

        // navigation clock: content slides in from the side it came from, lists stagger from here
        let pairing = !self.paired || self.pair_open || matches!(self.pair, PairState::Success(t) if time < t + 1.3);
        let key = (pairing, self.tab as u8, self.page.map_or(0, |p| p as u8 + 1), self.run.clone());
        if key != self.nav {
            let rank = |k: &(bool, u8, u8, Option<String>)| k.1 as i32 * 10 + k.2.min(1) as i32 + k.3.is_some() as i32;
            self.nav_dir = if rank(&key) >= rank(&self.nav) { 1.0 } else { -1.0 };
            (self.nav, self.nav_at) = (key, time);
        }

        if pairing {
            egui::CentralPanel::default()
                .frame(Frame::new().fill(BG).inner_margin(Margin::symmetric(16, 0)))
                .show(ui, |ui| self.pair(ui, &ctx, top, time));
        } else {
            if ctx.input(|i| i.key_pressed(Key::Escape)) {
                self.drawer = false;
            }
            // empty Home: the backdrop spans the whole screen, so the panels above it go see-through (no seams)
            let bare = self.tab == Tab::Home && self.run.is_none();
            let fill = if bare { Color32::TRANSPARENT } else { BG };
            if bare {
                let p = ctx.layer_painter(egui::LayerId::background());
                let screen = ctx.content_rect();
                p.rect_filled(screen, 0.0, BG);
                motion::ambient(&p, screen, time, motion::tween(time, self.enter_at(), 0.6) * 0.7, ACCENT, LAVENDER);
                self.ambient = true;
            }
            self.top_bar(ui, &ctx, top, fill);
            // a tall bottom inset means the soft keyboard is up: hide the tabs, keep the composer above it
            let keyboard = bottom > 120.0;
            if !keyboard {
                self.tab_bar(ui, bottom, time);
            }
            if self.tab == Tab::Home {
                self.composer(ui, &ctx, if keyboard { bottom } else { 0.0 }, fill);
            }
            egui::CentralPanel::default()
                .frame(Frame::new().fill(fill).inner_margin(Margin::symmetric(16, 0)))
                .show(ui, |ui| {
                    let k = motion::tween(time, self.enter_at(), 0.26);
                    let slide = TSTransform::from_translation(vec2((1.0 - k) * 28.0 * self.nav_dir, 0.0));
                    ui.with_visual_transform(slide, |ui| {
                        ui.multiply_opacity(k);
                        timer = match self.tab {
                            Tab::Home => self.home(ui, &ctx, now, time),
                            Tab::Agents => {
                                self.agents(ui, time);
                                false
                            }
                            Tab::More => self.more(ui, &ctx, now, time),
                        };
                    });
                });
            self.drawer_ui(&ctx, top, bottom, time);
        }
        if !motion::reduced() && time < splash + 0.85 {
            splash_ui(&ctx, time - splash);
        }
        if let Some((msg, color, _)) = &self.toast {
            egui::Area::new(Id::unique("toast"))
                .order(egui::Order::Tooltip)
                .anchor(Align2::CENTER_TOP, vec2(0.0, top + 64.0))
                .show(&ctx, |ui| {
                    Frame::new().fill(RAISED).stroke(Stroke::new(1.0, BORDER)).corner_radius(20).inner_margin(Margin::symmetric(16, 10)).show(
                        ui,
                        |ui| {
                            ui.horizontal(|ui| {
                                let (r, _) = ui.allocate_exact_size(vec2(8.0, 16.0), Sense::hover());
                                ui.painter().circle_filled(r.center(), 4.0, *color);
                                ui.label(RichText::new(msg.as_str()).size(15.0));
                            });
                        },
                    );
                });
        }

        // repaint only for new data (the stream thread wakes us), timers, toasts and animations;
        // the ambient backdrop and live pulses tick at ~11 fps
        if motion::take_busy() {
            ctx.request_repaint();
        } else if self.snap.as_ref().is_some_and(|s| s.refreshing) {
            ctx.request_repaint_after(Duration::from_millis(16)); // spinning refresh icon
        } else if self.ambient && !motion::reduced() {
            ctx.request_repaint_after(Duration::from_millis(90));
        } else if timer {
            ctx.request_repaint_after(Duration::from_secs(1));
        } else if let Some(t) = &self.toast {
            ctx.request_repaint_after(Duration::from_secs_f64((t.2 - time).max(0.1)));
        } else {
            ctx.request_repaint_after(Duration::from_secs(30)); // keeps "ago" labels and the greeting fresh
        }
    }

    fn save(&mut self, storage: &mut dyn eframe::Storage) {
        let s = Saved { host: self.host.clone(), port: self.port.clone(), token: self.token.clone() };
        eframe::set_value(storage, eframe::APP_KEY, &s);
    }
}

// ---------------------------------------------------------------- chrome: top bar, tabs, composer, drawer

impl App {
    fn top_bar(&mut self, ui: &mut Ui, ctx: &egui::Context, top: f32, fill: Color32) {
        egui::Panel::top("top")
            .resizable(false)
            .show_separator_line(false)
            .frame(Frame::new().fill(fill).inner_margin(Margin { left: 16, right: 16, top: 0, bottom: 8 }))
            .show(ui, |ui| {
                ui.add_space(top + 8.0);
                let (rect, _) = ui.allocate_exact_size(vec2(ui.available_width(), TAP), Sense::hover());
                if round_button(ui, Rect::from_min_size(rect.min, vec2(TAP, TAP)), "menu", Icon::Menu).clicked() {
                    self.drawer = true;
                    ctx.memory_mut(|m| m.surrender_focus(Id::unique(COMPOSER)));
                }
                let title = match (self.tab, self.page) {
                    (Tab::Home, _) => repo_name(self.snap.as_ref()),
                    (Tab::Agents, _) => "Agents".into(),
                    (Tab::More, None) => "More".into(),
                    (Tab::More, Some(p)) => page_title(p).into(),
                };
                ui.painter().text(rect.center(), Align2::CENTER_CENTER, title, bold(17.0), TEXT);

                // right: connection dot + refresh, one pill
                let r = Rect::from_min_max(pos2(rect.right() - 80.0, rect.top()), rect.max);
                let resp = ui.interact(r, Id::unique("top-refresh"), Sense::click());
                let p = ui.painter();
                p.rect_filled(press(&resp, r), TAP / 2.0, if resp.is_pointer_button_down_on() { RAISED } else { SURFACE });
                let dot = match self.conn {
                    Conn::Live => OK,
                    Conn::Connecting => WARN,
                    Conn::Down(_) => ERR,
                };
                let working_now = self.snap.as_ref().is_some_and(|s| s.runs.iter().any(|r| working(&r.status)));
                if self.live() && working_now {
                    pulse(p, pos2(r.left() + 24.0, r.center().y), 5.0, dot, ctx.input(|i| i.time));
                    self.ambient = true;
                }
                p.circle_filled(pos2(r.left() + 24.0, r.center().y), 5.0, dot);
                let refreshing = self.snap.as_ref().is_some_and(|s| s.refreshing);
                let spin = if refreshing { ctx.input(|i| i.time) as f32 * 6.0 } else { 0.0 };
                refresh_icon(p, pos2(r.right() - 26.0, r.center().y), 22.0, TEXT, spin);
                if resp.clicked() {
                    if matches!(self.conn, Conn::Down(_)) {
                        self.connect(ctx);
                    } else if !refreshing && !self.busy {
                        self.act(ctx, serde_json::json!({ "op": "refresh" }));
                    }
                }
            });
    }

    fn tab_bar(&mut self, ui: &mut Ui, bottom: f32, time: f64) {
        egui::Panel::bottom("tabs")
            .resizable(false)
            .show_separator_line(false)
            .frame(Frame::new().fill(DRAWER).inner_margin(Margin { left: 24, right: 24, top: 8, bottom: 8 }))
            .show(ui, |ui| {
                let (rect, _) = ui.allocate_exact_size(vec2(ui.available_width(), 48.0), Sense::hover());
                let w = rect.width() / 3.0;
                // the pill springs to the selected tab and settles after a small overshoot
                let x = motion::spring(ui.ctx(), Id::unique("tab-pill"), self.tab as usize as f32, time);
                let pill = Rect::from_center_size(pos2(rect.left() + w * (x + 0.5), rect.center().y), vec2((w - 8.0).min(88.0), 44.0));
                ui.painter().rect_filled(pill, 22.0, RAISED);
                for (i, (tab, icon_kind)) in [(Tab::Home, Icon::Home), (Tab::Agents, Icon::Agents), (Tab::More, Icon::More)].into_iter().enumerate() {
                    let cell = Rect::from_min_size(pos2(rect.left() + w * i as f32, rect.top()), vec2(w, 48.0));
                    if ui.interact(cell, Id::unique(("tab", i)), Sense::click()).clicked() {
                        if self.tab == tab {
                            self.page = None; // tapping the open tab goes back to its top
                        }
                        self.tab = tab;
                    }
                    icon(ui.painter(), icon_kind, cell.center(), 24.0, if self.tab == tab { TEXT } else { MUTED });
                }
                ui.add_space(bottom);
            });
    }

    fn composer(&mut self, ui: &mut Ui, ctx: &egui::Context, bottom: f32, fill: Color32) {
        egui::Panel::bottom("composer")
            .resizable(false)
            .show_separator_line(false)
            .frame(Frame::new().fill(fill).inner_margin(Margin { left: 16, right: 16, top: 8, bottom: 12 }))
            .show(ui, |ui| {
                let (rect, _) = ui.allocate_exact_size(vec2(ui.available_width(), 52.0), Sense::hover());
                let id = Id::unique(COMPOSER);
                let focused = ctx.memory(|m| m.has_focus(id));
                let p = ui.painter().clone();
                p.rect(rect, 26.0, SURFACE, Stroke::new(1.0, if focused { FOCUS } else { BORDER }), StrokeKind::Inside);

                let plus = Rect::from_center_size(pos2(rect.left() + 26.0, rect.center().y), vec2(TAP, TAP));
                let plus_resp = ui.interact(plus, Id::unique("plus"), Sense::click());
                if plus_resp.is_pointer_button_down_on() {
                    p.circle_filled(plus.center(), 18.0, RAISED);
                }
                icon(&p, Icon::Plus, plus.center(), 22.0, TEXT);
                if plus_resp.clicked() {
                    (self.run, self.confirm_cancel, self.focus) = (None, false, true); // fresh run
                }

                let can = !self.goal.trim().is_empty() && !self.busy && self.live();
                let send = Rect::from_center_size(pos2(rect.right() - 26.0, rect.center().y), vec2(TAP, TAP));
                let send_resp = ui.interact(send, Id::unique("send"), if can { Sense::click() } else { Sense::hover() });
                let radius = if send_resp.is_pointer_button_down_on() { 17.0 } else { 18.0 };
                p.circle_filled(send.center(), radius, if can { ACCENT } else { RAISED });
                icon(&p, Icon::Send, send.center(), 20.0, if can { BG } else { MUTED });

                let text_rect = Rect::from_min_max(pos2(plus.right() + 2.0, rect.top()), pos2(send.left() - 4.0, rect.bottom()));
                let te = ui.put(
                    text_rect,
                    egui::TextEdit::singleline(&mut self.goal)
                        .id(id)
                        .frame(Frame::NONE)
                        .margin(Margin::ZERO)
                        .hint_text(RichText::new("Ask Medusa").color(MUTED))
                        .font(FontId::proportional(17.0))
                        .align(Align2::LEFT_CENTER)
                        .desired_width(text_rect.width()),
                );
                if std::mem::take(&mut self.focus) {
                    te.request_focus();
                }
                let enter = te.lost_focus() && ui.input(|i| i.key_pressed(Key::Enter));
                if can && (send_resp.clicked() || enter) {
                    self.start(ctx);
                }
                ui.add_space(bottom);
            });
    }

    fn drawer_ui(&mut self, ctx: &egui::Context, top: f32, bottom: f32, time: f64) {
        // a spring, so a tap mid-way reverses smoothly; the scrim follows the same value
        let t = motion::spring(ctx, Id::unique("drawer"), if self.drawer { 1.0 } else { 0.0 }, time);
        if t <= 0.001 {
            self.drawer_at = time; // rows stagger in from the next opening
            return;
        }
        let screen = ctx.content_rect();
        // backdrop: dims the app, a tap anywhere on it closes the drawer
        egui::Area::new(Id::unique("backdrop")).order(egui::Order::Middle).fixed_pos(screen.min).constrain(false).show(ctx, |ui| {
            let (r, resp) = ui.allocate_exact_size(screen.size(), Sense::click());
            ui.painter().rect_filled(r, 0.0, Color32::from_black_alpha((150.0 * t.clamp(0.0, 1.0)) as u8));
            if resp.clicked() {
                self.drawer = false;
            }
        });
        let w = (screen.width() * 0.84).min(340.0);
        let pos = pos2(screen.left() - (1.0 - t) * w, screen.top());
        egui::Area::new(Id::unique("drawer-panel")).order(egui::Order::Foreground).fixed_pos(pos).constrain(false).show(ctx, |ui| {
            let rect = Rect::from_min_size(pos, vec2(w, screen.height()));
            let swipe = ui.allocate_rect(rect, Sense::drag());
            if swipe.dragged() && swipe.drag_delta().x < -4.0 {
                self.drawer = false; // swipe left closes
            }
            // painted wider to the left, so the overshoot never shows a gap at the screen edge
            ui.painter().rect_filled(rect.with_min_x(rect.left() - 48.0), 0.0, DRAWER);
            let foot = rect.bottom() - bottom - 16.0 - 52.0;
            let body = Rect::from_min_max(pos2(rect.left() + 12.0, rect.top() + top + 16.0), pos2(rect.right() - 12.0, foot - 8.0));
            ui.scope_builder(UiBuilder::new().max_rect(body), |ui| {
                for (tab, icon_kind, label) in [(Tab::Home, Icon::Home, "Home"), (Tab::Agents, Icon::Agents, "Agents"), (Tab::More, Icon::More, "More")] {
                    if nav_row(ui, icon_kind, label).clicked() {
                        (self.tab, self.page, self.drawer) = (tab, None, false);
                    }
                }
                ui.add_space(16.0);
                ui.horizontal(|ui| {
                    ui.add_space(16.0);
                    ui.label(bold_text("Runs", 15.0).color(MUTED));
                });
                let runs = self.snap.as_ref().map(|s| s.runs.clone()).unwrap_or_default();
                if runs.is_empty() {
                    ui.horizontal(|ui| {
                        ui.add_space(16.0);
                        ui.label(RichText::new("No runs yet").color(MUTED));
                    });
                }
                ScrollArea::vertical().auto_shrink(false).show(ui, |ui| {
                    for (i, run) in runs.iter().enumerate() {
                        let open = self.tab == Tab::Home && self.run.as_deref() == Some(run.id.as_str());
                        let k = motion::stagger(time, self.drawer_at + 0.06, i, 0.3);
                        if rise(ui, k, |ui| run_row(ui, run, open)).clicked() {
                            (self.tab, self.run, self.confirm_cancel, self.drawer) = (Tab::Home, Some(run.id.clone()), false, false);
                        }
                    }
                    ui.add_space(64.0); // room to scroll the last run above the floating buttons
                });
            });

            // floating footer: New (left), refresh + settings (right)
            let new_rect = Rect::from_min_size(pos2(rect.left() + 16.0, foot), vec2(112.0, 52.0));
            let new_resp = ui.interact(new_rect, Id::unique("drawer-new"), Sense::click());
            let p = ui.painter();
            let r = press(&new_resp, new_rect);
            p.rect_filled(r, 26.0, ACCENT);
            icon(p, Icon::New, pos2(r.left() + 30.0, r.center().y), 22.0, BG);
            p.text(pos2(r.left() + 50.0, r.center().y), Align2::LEFT_CENTER, "New", bold(17.0), BG);
            if new_resp.clicked() {
                (self.tab, self.run, self.confirm_cancel, self.focus, self.drawer) = (Tab::Home, None, false, true, false);
            }
            let tools = Rect::from_min_size(pos2(rect.right() - 16.0 - 112.0, foot), vec2(112.0, 52.0));
            ui.painter().rect(tools, 26.0, SURFACE, Stroke::new(1.0, BORDER), StrokeKind::Inside);
            let refresh = Rect::from_min_size(tools.min, vec2(56.0, 52.0));
            let settings = Rect::from_min_size(pos2(tools.center().x, tools.top()), vec2(56.0, 52.0));
            let refreshing = self.snap.as_ref().is_some_and(|s| s.refreshing);
            let spin = if refreshing { ctx.input(|i| i.time) as f32 * 6.0 } else { 0.0 };
            refresh_icon(ui.painter(), refresh.center(), 22.0, TEXT, spin);
            icon(ui.painter(), Icon::Gear, settings.center(), 22.0, TEXT);
            if ui.interact(refresh, Id::unique("drawer-refresh"), Sense::click()).clicked() && !refreshing && !self.busy {
                self.act(ctx, serde_json::json!({ "op": "refresh" }));
            }
            if ui.interact(settings, Id::unique("drawer-settings"), Sense::click()).clicked() {
                (self.tab, self.page, self.drawer) = (Tab::More, Some(Page::Settings), false);
            }
        });
    }
}

// ---------------------------------------------------------------- screens

impl App {
    fn pair(&mut self, ui: &mut Ui, ctx: &egui::Context, top: f32, time: f64) {
        let at = self.enter_at();
        motion::ambient(ui.painter(), ui.max_rect().expand2(vec2(16.0, 0.0)), time, motion::tween(time, at - 0.3, 0.8), ACCENT, LAVENDER);
        self.ambient = true;
        let success = match self.pair {
            PairState::Success(t) => Some(t),
            _ => None,
        };
        let (error, shake) = match &self.pair {
            PairState::Error(e, t) => (Some(e.clone()), motion::shake(time, *t)),
            _ => (None, 0.0),
        };
        ScrollArea::vertical().auto_shrink(false).show(ui, |ui| {
            ui.add_space(top + 24.0);
            let w = ui.available_width().min(420.0);
            ui.vertical_centered(|ui| {
                ui.set_max_width(w);
                // a glowing pill opens into a phone, a scan line reads the QR on it; a green check on success
                let (hero, _) = ui.allocate_exact_size(vec2(w, 244.0), Sense::hover());
                phone_hero(ui.painter(), hero, time, at, success);
                let title = match (success, self.paired) {
                    (Some(_), _) => "Paired",
                    (None, true) => "Pair a new desktop",
                    (None, false) => "Pair your phone",
                };
                reveal(ui, title, bold(28.0), TEXT, time, at + 0.35);
                rise(ui, motion::tween(time, at + 0.55, 0.4), |ui| {
                    let sub = if success.is_some() {
                        "Connected to your desktop. Opening Medusa…"
                    } else {
                        "On your computer open Medusa > Settings > Phone remote, scan the QR code with this phone's camera and tap Open Medusa."
                    };
                    ui.label(RichText::new(sub).size(16.0).color(MUTED));
                });
            });
            if success.is_some() {
                return;
            }
            ui.add_space(16.0);
            rise(ui, motion::stagger(time, at + 0.6, 1, 0.4), |ui| {
                card(ui, |ui| {
                    ui.label(bold_text("Or type the code", 16.0));
                    ui.add_space(4.0);
                    field(ui, "Desktop IP", &mut self.pair_host, "192.168.1.20", false);
                    field(ui, "Port", &mut self.pair_port, "47821", false);
                    ui.label(RichText::new("Code").size(14.0).color(MUTED));
                    ui.with_visual_transform(TSTransform::from_translation(vec2(shake, 0.0)), |ui| {
                        ui.add(
                            egui::TextEdit::singleline(&mut self.code)
                                .hint_text("6 characters")
                                .char_limit(6)
                                .font(FontId::monospace(26.0))
                                .align(Align2::CENTER_CENTER)
                                .desired_width(f32::INFINITY)
                                .margin(Margin::symmetric(14, 10)),
                        );
                    });
                    self.code = self.code.to_uppercase().chars().filter(|c| api::CODE_CHARS.contains(*c)).collect();
                    if let Some(e) = &error {
                        ui.label(RichText::new(e.as_str()).size(14.0).color(ERR));
                    }
                    if self.paired {
                        ui.label(RichText::new("This replaces the desktop this phone is paired with now.").size(14.0).color(WARN));
                    }
                    ui.add_space(8.0);
                    let label = if self.paired { "Replace and pair" } else { "Pair" };
                    if pair_button(ui, &self.pair, time, label).clicked() && self.pair != PairState::Pairing {
                        match api::pair_target(self.pair_host.trim(), self.pair_port.trim(), &self.code) {
                            Ok(t) => self.begin_pair(ctx, t),
                            Err(e) => self.pair = PairState::Error(e.into(), time),
                        }
                    }
                    if self.paired && pill(ui, "Cancel", None, None, ui.available_width()).clicked() {
                        self.cancel_pair();
                    }
                });
            });
            ui.add_space(8.0);
            rise(ui, motion::stagger(time, at + 0.6, 2, 0.4), |ui| {
                let arrow = if self.advanced { "Hide token sign-in" } else { "Advanced: use a token instead" };
                if pill(ui, arrow, None, None, ui.available_width()).clicked() {
                    self.advanced = !self.advanced;
                }
                if self.advanced {
                    card(ui, |ui| {
                        field(ui, "Token", &mut self.pair_token, "From Settings > Phone remote", true);
                        let ready = !self.pair_host.trim().is_empty() && !self.pair_token.trim().is_empty();
                        ui.add_enabled_ui(ready, |ui| {
                            if pill(ui, "Connect with token", None, Some(ACCENT), ui.available_width()).clicked() {
                                (self.host, self.port, self.token) = (self.pair_host.trim().into(), self.pair_port.trim().into(), self.pair_token.trim().into());
                                self.cancel_pair();
                                self.connect(ctx);
                            }
                        });
                    });
                }
                ui.label(RichText::new("Both devices must be on the same Wi-Fi. Plain HTTP on your local network only.").size(14.0).color(MUTED));
                ui.add_space(24.0);
            });
        });
    }

    fn home(&mut self, ui: &mut Ui, ctx: &egui::Context, now: f64, time: f64) -> bool {
        match self.run.clone() {
            Some(id) => self.run_view(ui, ctx, now, &id, time),
            None => {
                self.greeting(ui, time);
                false
            }
        }
    }

    fn greeting(&mut self, ui: &mut Ui, time: f64) {
        let open: Vec<Run> = self
            .snap
            .as_ref()
            .map(|s| s.runs.iter().filter(|r| !matches!(r.status.as_str(), "cancelled" | "merged")).take(3).cloned().collect())
            .unwrap_or_default();
        let block = 76.0 + if open.is_empty() { 0.0 } else { 24.0 + open.len() as f32 * 52.0 };
        ui.add_space(((ui.available_height() - block) / 2.0).max(16.0));
        // typed once per launch; the open runs rise in on every visit
        let hello = greeting(local_hour());
        let at = *self.greet_at.get_or_insert(self.enter_at());
        let typed_end = at + TYPE_STEP * hello.len() as f64;
        let enter = self.enter_at().max(typed_end);
        ui.vertical_centered(|ui| {
            typed(ui, hello, bold(28.0), time, at);
            reveal(ui, "What should your agents build?", bold(20.0), MUTED, time, typed_end + 0.05);
            match &self.conn {
                Conn::Live => {}
                Conn::Connecting => {
                    ui.add_space(8.0);
                    ui.label(RichText::new("Connecting to the desktop app…").size(14.0).color(MUTED));
                }
                Conn::Down(why) => {
                    ui.add_space(8.0);
                    ui.label(RichText::new(format!("Reconnecting: {why}")).size(14.0).color(ERR));
                }
            }
            if !open.is_empty() {
                ui.add_space(24.0);
                let w = ui.available_width().min(340.0);
                for (i, run) in open.iter().enumerate() {
                    let k = motion::stagger(time, enter + 0.2, i, 0.35);
                    if rise(ui, k, |ui| pill(ui, &run.goal, Some((Icon::Dot, run_color(&run.status))), None, w)).clicked() {
                        (self.run, self.confirm_cancel) = (Some(run.id.clone()), false);
                    }
                }
            }
        });
    }

    fn run_view(&mut self, ui: &mut Ui, ctx: &egui::Context, now: f64, id: &str, time: f64) -> bool {
        let Some(snap) = self.snap.clone() else {
            waiting(ui, time, self.down());
            return false;
        };
        let Some(run) = snap.runs.iter().find(|r| r.id == id).cloned() else {
            ui.add_space(32.0);
            ui.vertical_centered(|ui| {
                ui.label(RichText::new("This run is no longer in the list.").color(MUTED));
                if pill(ui, "New run", Some((Icon::Plus, BG)), Some(ACCENT), 0.0).clicked() {
                    self.run = None;
                }
            });
            return false;
        };
        let mut timer = false;
        let events: Vec<_> = snap.events.iter().filter(|e| e.run.as_deref() == Some(id)).collect();
        // the chat builds itself once per visit: the goal, then Medusa's reply (SSE updates do not replay it)
        let at = self.enter_at();
        let step = |i: usize| motion::stagger(time, at, i, 0.3);
        let live_pulse = working(&run.status) && self.live();
        self.ambient |= live_pulse;
        ScrollArea::vertical().auto_shrink(false).stick_to_bottom(true).show(ui, |ui| {
            ui.add_space(8.0);
            // the goal, as the user's message
            let max = ui.available_width() * 0.82;
            rise(ui, step(0), |ui| {
                ui.with_layout(Layout::right_to_left(Align::Min), |ui| {
                    Frame::new().fill(SURFACE).corner_radius(20).inner_margin(Margin::symmetric(16, 12)).show(ui, |ui| {
                        ui.set_max_width(max);
                        ui.add(egui::Label::new(RichText::new(&run.goal).size(17.0)).wrap());
                    });
                });
            });
            ui.add_space(16.0);

            // Medusa's reply: status, progress, tasks, activity
            ui.multiply_opacity(step(1));
            ui.horizontal(|ui| {
                let (r, _) = ui.allocate_exact_size(vec2(24.0, 24.0), Sense::hover());
                if live_pulse {
                    pulse(ui.painter(), r.center(), 12.0, ACCENT, time);
                }
                ui.painter().circle_filled(r.center(), 12.0, ACCENT);
                icon(ui.painter(), Icon::Agents, r.center(), 15.0, BG);
                ui.label(bold_text("Medusa", 16.0));
                chip(ui, &run.status, run_color(&run.status));
                if let Some(started) = running_since(&run) {
                    timer = true;
                    ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                        ui.label(RichText::new(clock(now - started)).monospace().color(ACCENT));
                    });
                }
            });
            ui.label(RichText::new(status_line(&run)).size(17.0));
            progress(ui, &run);
            if !run.branch.is_empty() {
                ui.label(RichText::new(&run.branch).monospace().size(13.0).color(MUTED));
            }
            ui.add_space(8.0);
            if !run.tasks.is_empty() {
                rise(ui, step(2), |ui| card(ui, |ui| {
                    for (i, t) in run.tasks.iter().enumerate() {
                        if i > 0 {
                            ui.add_space(4.0);
                            let (r, _) = ui.allocate_exact_size(vec2(ui.available_width(), 1.0), Sense::hover());
                            ui.painter().rect_filled(r, 0.0, BORDER);
                            ui.add_space(4.0);
                        }
                        ui.label(RichText::new(&t.title).size(16.0));
                        ui.horizontal(|ui| {
                            chip(ui, &t.status, task_color(&t.status));
                            let meta: Vec<String> = [t.worker.clone(), t.skill.clone(), format!("try {}", t.attempts)]
                                .into_iter()
                                .filter(|s| !s.is_empty())
                                .collect();
                            ui.label(RichText::new(meta.join(" · ")).size(13.0).color(MUTED));
                            if let (true, Some(started)) = (t.status == "running", t.started) {
                                timer = true;
                                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                                    ui.label(RichText::new(clock(now - started)).monospace().color(ACCENT));
                                });
                            }
                        });
                    }
                }));
            }
            ui.multiply_opacity(step(3));
            if !events.is_empty() {
                ui.add_space(8.0);
                ui.label(bold_text("Activity", 14.0).color(MUTED));
                for e in events.iter().rev().take(8).rev() {
                    ui.horizontal_wrapped(|ui| {
                        ui.label(RichText::new(ago(now - e.at)).monospace().size(13.0).color(MUTED));
                        ui.label(RichText::new(&e.message).size(15.0));
                    });
                }
            }
            ui.add_space(12.0);

            // actions, nearest the thumb
            let st = run.status.as_str();
            let op = |op: &str| serde_json::json!({ "op": op, "run": run.id });
            ui.add_enabled_ui(!self.busy && self.live(), |ui| {
                ui.horizontal_wrapped(|ui| {
                    if st == "ready" && pill(ui, "Merge", None, Some(OK), 0.0).clicked() {
                        self.act(ctx, op("merge"));
                    }
                    if matches!(st, "planning" | "active" | "testing") && pill(ui, "Pause", None, None, 0.0).clicked() {
                        self.act(ctx, op("pause"));
                    }
                    if matches!(st, "paused" | "blocked") && pill(ui, "Resume", None, Some(ACCENT), 0.0).clicked() {
                        self.act(ctx, op("resume"));
                    }
                    if !matches!(st, "cancelled" | "merged") {
                        if !self.confirm_cancel {
                            if pill(ui, "Cancel run", None, None, 0.0).clicked() {
                                self.confirm_cancel = true;
                            }
                        } else {
                            if pill(ui, "Confirm cancel", None, Some(ERR), 0.0).clicked() {
                                self.confirm_cancel = false;
                                self.act(ctx, op("cancel"));
                            }
                            if pill(ui, "Keep running", None, None, 0.0).clicked() {
                                self.confirm_cancel = false;
                            }
                        }
                    }
                });
            });
            ui.add_space(12.0);
        });
        timer
    }

    fn agents(&mut self, ui: &mut Ui, time: f64) {
        let Some(snap) = &self.snap else {
            waiting(ui, time, self.down());
            return;
        };
        let at = self.enter_at();
        ScrollArea::vertical().auto_shrink(false).show(ui, |ui| {
            ui.add_space(4.0);
            ui.horizontal(|ui| {
                let (r, _) = ui.allocate_exact_size(vec2(8.0, 16.0), Sense::hover());
                ui.painter().circle_filled(r.center(), 4.0, if self.live() { OK } else { WARN });
                let note = if snap.refreshing { "Refreshing usage…" } else { "Live · quota left per provider" };
                ui.label(RichText::new(note).size(14.0).color(MUTED));
            });
            ui.add_space(4.0);
            if snap.agents.is_empty() {
                ui.label(RichText::new("No agents").color(MUTED));
            }
            for (i, a) in snap.agents.iter().enumerate() {
                rise(ui, motion::stagger(time, at, i, 0.35), |ui| card(ui, |ui| {
                    ui.horizontal(|ui| {
                        ui.label(bold_text(&a.provider, 19.0));
                        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                            chip(ui, &a.status, if a.ready { OK } else { WARN });
                        });
                    });
                    ui.label(RichText::new(&a.model).size(14.0).color(MUTED));
                    ui.add_space(8.0);
                    match a.left {
                        Some(left) => {
                            let c = if left > 50.0 { OK } else if left > 20.0 { WARN } else { ERR };
                            let shown = ui.ctx().animate_value_with_time(Id::unique(("left", &a.id)), left / 100.0, 0.5);
                            bar(ui, shown, c, 12.0);
                            ui.horizontal(|ui| {
                                ui.label(bold_text(format!("{left:.0}%"), 22.0));
                                ui.label(RichText::new("left").size(15.0).color(MUTED));
                            });
                        }
                        None => {
                            bar(ui, 0.0, MUTED, 12.0);
                            ui.label(RichText::new("Quota unknown").size(15.0).color(MUTED));
                        }
                    }
                }));
                ui.add_space(4.0);
            }
        });
    }

    fn more(&mut self, ui: &mut Ui, ctx: &egui::Context, now: f64, time: f64) -> bool {
        if let Some(p) = self.page {
            return self.more_page(ui, ctx, now, p, time);
        }
        let at = self.enter_at();
        let snap = self.snap.clone().unwrap_or_default();
        let active = snap.runs.iter().filter(|r| working(&r.status)).count();
        let done = snap.runs.iter().filter(|r| finished(&r.status)).count();
        let tiles = [
            ("Runs", Icon::Runs, ACCENT, format!("{active} active"), Some(Page::Runs)),
            ("Activity", Icon::Activity, SKY, format!("{}", snap.events.len()), Some(Page::Activity)),
            ("History", Icon::History, OK, format!("{done} done"), Some(Page::History)),
            ("Refresh usage", Icon::Refresh, WARN, if snap.refreshing { "Refreshing".into() } else { String::new() }, None),
            ("Settings", Icon::Gear, LAVENDER, String::new(), Some(Page::Settings)),
            ("About", Icon::Info, FOCUS, format!("v{}", env!("CARGO_PKG_VERSION")), Some(Page::About)),
        ];
        ScrollArea::vertical().auto_shrink(false).show(ui, |ui| {
            ui.add_space(4.0);
            let gap = 12.0;
            let w = (ui.available_width() - gap) / 2.0;
            for (row, pair) in tiles.chunks(2).enumerate() {
                ui.horizontal(|ui| {
                    ui.spacing_mut().item_spacing.x = gap;
                    for (col, (title, icon_kind, color, note, page)) in pair.iter().enumerate() {
                        let k = motion::stagger(time, at, row * 2 + col, 0.35);
                        if rise(ui, k, |ui| tile(ui, title, *icon_kind, *color, note, w)).clicked() {
                            match page {
                                Some(p) => self.page = Some(*p),
                                None if !snap.refreshing && !self.busy => self.act(ctx, serde_json::json!({ "op": "refresh" })),
                                None => {}
                            }
                        }
                    }
                });
                ui.add_space(gap - ui.spacing().item_spacing.y);
            }
            ui.add_space(12.0);
            ui.vertical_centered(|ui| {
                let (text, color) = match &self.conn {
                    Conn::Live => (format!("Live · {}", snap.root), MUTED),
                    Conn::Connecting => ("Connecting to the desktop app…".into(), MUTED),
                    Conn::Down(why) => (format!("Reconnecting: {why}"), ERR),
                };
                ui.label(RichText::new(text).size(14.0).color(color));
            });
        });
        false
    }

    fn more_page(&mut self, ui: &mut Ui, ctx: &egui::Context, now: f64, page: Page, time: f64) -> bool {
        let at = self.enter_at();
        let mut timer = false;
        let snap = self.snap.clone().unwrap_or_default();
        let (rect, _) = ui.allocate_exact_size(vec2(ui.available_width(), TAP), Sense::hover());
        if round_button(ui, Rect::from_min_size(rect.min, vec2(TAP, TAP)), "back", Icon::Back).clicked() {
            self.page = None;
        }
        ui.add_space(8.0);
        ScrollArea::vertical().auto_shrink(false).show(ui, |ui| match page {
            Page::Runs | Page::History => {
                let runs: Vec<&Run> = snap.runs.iter().filter(|r| page == Page::Runs || finished(&r.status)).collect();
                if page == Page::History {
                    ui.label(RichText::new(format!("{} completed runs", runs.len())).size(15.0).color(MUTED));
                }
                if runs.is_empty() {
                    ui.label(RichText::new("No runs yet").color(MUTED));
                }
                for (i, run) in runs.into_iter().enumerate() {
                    if rise(ui, motion::stagger(time, at, i, 0.35), |ui| run_card(ui, run, now, &mut timer)).clicked() {
                        (self.tab, self.run, self.page, self.confirm_cancel) = (Tab::Home, Some(run.id.clone()), None, false);
                    }
                    ui.add_space(4.0);
                }
            }
            Page::Activity => {
                if snap.events.is_empty() {
                    ui.label(RichText::new("Nothing yet").color(MUTED));
                } else {
                    card(ui, |ui| {
                        for e in snap.events.iter().rev() {
                            ui.horizontal_wrapped(|ui| {
                                ui.label(RichText::new(ago(now - e.at)).monospace().size(13.0).color(MUTED));
                                ui.label(RichText::new(&e.message).size(15.0));
                            });
                        }
                    });
                }
            }
            Page::Settings => {
                card(ui, |ui| {
                    field(ui, "Host / IP", &mut self.host, "192.168.1.20", false);
                    field(ui, "Port", &mut self.port, "47821", false);
                    field(ui, "Token", &mut self.token, "Pairing token", true);
                    ui.add_space(8.0);
                    let ready = !self.host.trim().is_empty() && !self.token.trim().is_empty();
                    ui.add_enabled_ui(ready, |ui| {
                        if pill(ui, "Save and reconnect", None, Some(ACCENT), ui.available_width()).clicked() {
                            self.connect(ctx);
                            self.toast = Some(("Reconnecting".into(), WARN, ctx.input(|i| i.time) + 2.5));
                        }
                    });
                    if pill(ui, "Pair with a QR code", None, None, ui.available_width()).clicked() {
                        (self.pair_host, self.pair_port, self.pair_open, self.pair) = (self.host.clone(), self.port.clone(), true, PairState::Idle);
                    }
                    if pill(ui, "Unpair", None, None, ui.available_width()).clicked() {
                        (self.link, self.paired, self.page, self.run, self.tab) = (None, false, None, None, Tab::Home);
                        self.cancel_pair();
                    }
                });
                ui.label(RichText::new("Pairing again keeps this desktop until the new one says yes. Unpair stops the live link.").size(14.0).color(MUTED));
            }
            Page::About => {
                card(ui, |ui| {
                    ui.label(bold_text(format!("Medusa Remote {}", env!("CARGO_PKG_VERSION")), 19.0));
                    ui.label(RichText::new("Phone remote for the Medusa desktop app: watch runs, start new ones, pause, cancel and merge.").size(15.0).color(MUTED));
                    ui.add_space(8.0);
                    let rows = [
                        ("Desktop", format!("{} (API v{})", if snap.app.is_empty() { "-" } else { &snap.app }, snap.version)),
                        ("Repo", if snap.root.is_empty() { "-".into() } else { snap.root.clone() }),
                        ("Address", self.base()),
                    ];
                    for (k, v) in rows {
                        ui.horizontal_wrapped(|ui| {
                            ui.label(RichText::new(k).size(14.0).color(MUTED));
                            ui.label(RichText::new(v).size(14.0));
                        });
                    }
                });
                ui.label(RichText::new("Plain HTTP on your local network only.").size(14.0).color(MUTED));
            }
        });
        timer
    }
}

// ---------------------------------------------------------------- widgets

fn style(ctx: &egui::Context) {
    fonts(ctx);
    use egui::TextStyle;
    ctx.all_styles_mut(|s| {
        s.text_styles = [
            (TextStyle::Heading, FontId::new(26.0, FontFamily::Name("bold".into()))),
            (TextStyle::Body, FontId::proportional(16.0)),
            (TextStyle::Button, FontId::proportional(16.0)),
            (TextStyle::Small, FontId::proportional(13.0)),
            (TextStyle::Monospace, FontId::monospace(14.0)),
        ]
        .into();
        s.interaction.selectable_labels = false; // taps go to cards, not text selection
        s.spacing.item_spacing = vec2(8.0, 8.0);
        s.spacing.button_padding = vec2(16.0, 8.0);
        s.spacing.scroll.floating = true;
        let v = &mut s.visuals;
        v.dark_mode = true;
        v.override_text_color = Some(TEXT);
        v.panel_fill = BG;
        v.window_fill = SURFACE;
        v.window_stroke = Stroke::new(1.0, BORDER);
        v.extreme_bg_color = BG;
        v.faint_bg_color = SURFACE;
        v.hyperlink_color = ACCENT;
        v.selection.bg_fill = ACCENT.gamma_multiply(0.45);
        v.selection.stroke = Stroke::new(1.0, FOCUS);
        v.text_cursor.stroke = Stroke::new(2.0, FOCUS);
        for (w, fill, stroke) in [
            (&mut v.widgets.noninteractive, SURFACE, BORDER),
            (&mut v.widgets.inactive, RAISED, BORDER),
            (&mut v.widgets.hovered, Color32::from_rgb(0x44, 0x43, 0x40), Color32::from_rgb(0x5a, 0x59, 0x55)),
            (&mut v.widgets.active, Color32::from_rgb(0x4c, 0x4b, 0x47), FOCUS),
            (&mut v.widgets.open, RAISED, BORDER),
        ] {
            w.bg_fill = fill;
            w.weak_bg_fill = fill;
            w.bg_stroke = Stroke::new(1.0, stroke);
            w.fg_stroke = Stroke::new(1.0, TEXT);
            w.corner_radius = egui::CornerRadius::same(14);
            w.expansion = 0.0;
        }
        v.widgets.noninteractive.fg_stroke = Stroke::new(1.0, MUTED);
    });
}

/// The phone's own UI font (Roboto on Android, Segoe UI on Windows) plus a "bold" family.
/// Falls back to egui's built-in font when the files are missing.
fn fonts(ctx: &egui::Context) {
    let (regular, heavy) = if cfg!(target_os = "android") {
        ("/system/fonts/Roboto-Regular.ttf", "/system/fonts/Roboto-Bold.ttf")
    } else {
        ("C:/Windows/Fonts/segoeui.ttf", "C:/Windows/Fonts/segoeuib.ttf")
    };
    let mut defs = egui::FontDefinitions::default();
    let mut bold_list = defs.families[&FontFamily::Proportional].clone();
    if let Ok(bytes) = std::fs::read(regular) {
        // Android 12+ ships one variable Roboto and no Roboto-Bold.ttf: use its weight axis instead
        let b = std::fs::read(heavy).map(egui::FontData::from_owned).unwrap_or_else(|_| {
            egui::FontData::from_owned(bytes.clone()).tweak(egui::FontTweak {
                coords: egui::epaint::text::VariationCoords::new([(b"wght", 700.0)]),
                ..Default::default()
            })
        });
        defs.font_data.insert("ui".into(), egui::FontData::from_owned(bytes).into());
        defs.font_data.insert("ui-bold".into(), b.into());
        defs.families.entry(FontFamily::Proportional).or_default().insert(0, "ui".into());
        bold_list.insert(0, "ui-bold".into());
    }
    defs.families.insert(FontFamily::Name("bold".into()), bold_list);
    ctx.set_fonts(defs);
}

fn bold(size: f32) -> FontId {
    FontId::new(size, FontFamily::Name("bold".into()))
}

fn bold_text(text: impl Into<String>, size: f32) -> RichText {
    RichText::new(text).size(size).family(FontFamily::Name("bold".into()))
}

/// Status bar / navigation bar (and soft keyboard) insets in points.
fn insets(ctx: &egui::Context) -> (f32, f32) {
    #[cfg(target_os = "android")]
    {
        // NativeActivity resizes its content view for the system bars and the keyboard, the surface stays full screen
        if let Some(app) = ANDROID.get() {
            let r = app.content_rect();
            let ppp = ctx.pixels_per_point();
            let h = ctx.viewport_rect().height();
            if r.bottom > r.top {
                return ((r.top as f32 / ppp).clamp(24.0, 64.0), (h - r.bottom as f32 / ppp).clamp(16.0, h * 0.6));
            }
        }
        (32.0, 24.0)
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = ctx;
        (0.0, 0.0)
    }
}

fn card<R>(ui: &mut Ui, add: impl FnOnce(&mut Ui) -> R) -> Response {
    Frame::new()
        .fill(SURFACE)
        .stroke(Stroke::new(1.0, BORDER))
        .corner_radius(20)
        .inner_margin(16)
        .show(ui, |ui| {
            ui.set_width(ui.available_width());
            ui.vertical(add)
        })
        .response
}

/// Pressed things ease down to 96% and spring back on release: the app heard the tap.
fn press(resp: &Response, rect: Rect) -> Rect {
    let k = resp.ctx.animate_bool_with_time_and_easing(resp.id.with("press"), resp.is_pointer_button_down_on(), 0.12, motion::ease_out);
    rect.shrink2(rect.size() * 0.02 * k)
}

/// Enters from 10 pt below while fading in; `k` is its 0..1 progress. Always the same scope, so widget ids stay stable.
fn rise<R>(ui: &mut Ui, k: f32, add: impl FnOnce(&mut Ui) -> R) -> R {
    ui.with_visual_transform(TSTransform::from_translation(vec2(0.0, (1.0 - k) * 10.0)), |ui| {
        ui.multiply_opacity(k);
        add(ui)
    })
    .inner
}

/// A one-line heading revealed word by word: each word rises 6 pt and fades in, 55 ms apart.
fn reveal(ui: &mut Ui, text: &str, font: FontId, color: Color32, time: f64, start: f64) {
    let p = ui.painter().clone();
    let words: Vec<_> = text.split(' ').map(|w| p.layout_no_wrap(w.into(), font.clone(), color)).collect();
    let space = p.layout_no_wrap("a a".into(), font.clone(), color).size().x - p.layout_no_wrap("aa".into(), font, color).size().x;
    let w = words.iter().map(|g| g.size().x).sum::<f32>() + space * (words.len().saturating_sub(1)) as f32;
    let h = words.iter().map(|g| g.size().y).fold(0.0, f32::max);
    let (rect, _) = ui.allocate_exact_size(vec2(w, h), Sense::hover());
    let mut x = rect.left();
    for (i, g) in words.into_iter().enumerate() {
        let k = motion::tween(time, start + i as f64 * 0.055, 0.3);
        let mut wp = p.clone();
        wp.multiply_opacity(k);
        let gw = g.size().x;
        wp.galley(pos2(x, rect.top() + (1.0 - k) * 6.0), g, color);
        x += gw + space;
    }
}

const TYPE_STEP: f64 = 0.045;

/// Types `text` once from `start` with a caret that blinks a few times, in the space of the finished text.
fn typed(ui: &mut Ui, text: &str, font: FontId, time: f64, start: f64) {
    let p = ui.painter().clone();
    let full = p.layout_no_wrap(text.into(), font.clone(), TEXT);
    let (rect, _) = ui.allocate_exact_size(full.size() + vec2(8.0, 0.0), Sense::hover());
    let count = text.chars().count();
    let n = if motion::reduced() { count } else { (((time - start) / TYPE_STEP).max(0.0) as usize).min(count) };
    let shown = p.layout_no_wrap(text.chars().take(n).collect(), font, TEXT);
    let caret_x = rect.left() + shown.size().x + 3.0;
    p.galley(rect.min, shown, TEXT);
    let done = start + TYPE_STEP * count as f64;
    let caret = if motion::reduced() || time > done + 1.6 {
        false
    } else {
        motion::busy();
        time < done || ((time - done) / 0.4) as i32 % 2 == 1
    };
    if caret {
        p.rect_filled(Rect::from_min_size(pos2(caret_x, rect.top() + 5.0), vec2(2.5, rect.height() - 10.0)), 1.0, ACCENT);
    }
}

/// A soft ring that swells out of a live dot. Callers keep the ~11 fps ambient repaint on while it shows.
fn pulse(p: &Painter, c: Pos2, r: f32, color: Color32, time: f64) {
    if motion::reduced() {
        return;
    }
    let f = (time * 0.8).fract() as f32;
    p.circle_filled(c, r + 8.0 * motion::ease_out(f), color.gamma_multiply(0.35 * (1.0 - f)));
}

/// The pair button morphs: full width "Pair", a narrower "Pairing" pill with orbiting dots, then green.
fn pair_button(ui: &mut Ui, state: &PairState, time: f64, label: &str) -> Response {
    let (rect, resp) = ui.allocate_exact_size(vec2(ui.available_width(), 52.0), Sense::click());
    let busy = *state == PairState::Pairing;
    let k = ui.ctx().animate_bool_with_time_and_easing(resp.id.with("morph"), busy, 0.25, motion::ease_in_out);
    let w = rect.width() + (176.0f32.min(rect.width()) - rect.width()) * k;
    let r = press(&resp, Rect::from_center_size(rect.center(), vec2(w, rect.height())));
    let p = ui.painter();
    let fill = match state {
        PairState::Success(_) => OK,
        _ => ACCENT,
    };
    p.rect_filled(r, r.height() / 2.0, fill);
    if busy {
        let g = p.layout_no_wrap("Pairing".into(), bold(17.0), BG);
        let x = r.center().x - (g.size().x + 26.0) / 2.0;
        p.galley(pos2(x, r.center().y - g.size().y / 2.0), g.clone(), BG);
        let c = pos2(x + g.size().x + 16.0, r.center().y);
        for i in 0..3 {
            let a = time as f32 * 5.0 + i as f32 * std::f32::consts::TAU / 3.0;
            p.circle_filled(c + egui::Vec2::angled(a) * 6.0, 2.4, BG);
        }
        if !motion::reduced() {
            motion::busy();
        }
    } else {
        let text = if matches!(state, PairState::Success(_)) { "Paired" } else { label };
        p.text(r.center(), Align2::CENTER_CENTER, text, bold(17.0), BG);
    }
    resp
}

/// Pairing hero: a glowing pill opens into a phone outline with a QR and a scan line; on success, a green check.
fn phone_hero(p: &Painter, rect: Rect, time: f64, at: f64, success: Option<f64>) {
    let lerp = |a: f32, b: f32, t: f32| a + (b - a) * t;
    let m = motion::ease_in_out(motion::linear(time, at + 0.05, 0.6));
    let gone = success.map_or(0.0, |t| motion::tween(time, t, 0.3));
    let c = rect.center();
    motion::orb(p, c, lerp(110.0, 170.0, m), ACCENT.gamma_multiply(0.3 * (1.0 - gone)));
    let phone = Rect::from_center_size(c, vec2(lerp(156.0, 118.0, m), lerp(30.0, 214.0, m)));
    let radius = lerp(15.0, 24.0, m);
    let mut ph = p.clone();
    ph.multiply_opacity(1.0 - gone);
    ph.rect_filled(phone, radius, ACCENT.gamma_multiply(0.85 * (1.0 - m)));
    ph.rect_stroke(phone, radius, Stroke::new(6.0, ACCENT.gamma_multiply(0.12)), StrokeKind::Middle);
    ph.rect_stroke(phone, radius, Stroke::new(1.6, ACCENT.lerp_to_gamma(TEXT, m * 0.6)), StrokeKind::Middle);
    let inner = ((m - 0.6) / 0.4).clamp(0.0, 1.0);
    if inner > 0.0 {
        ph.multiply_opacity(inner);
        ph.rect_filled(Rect::from_center_size(pos2(c.x, phone.top() + 12.0), vec2(30.0, 5.0)), 3.0, BORDER);
        // a stand-in QR: three finder squares and a sprinkle of modules
        let qr = Rect::from_center_size(c + vec2(0.0, 4.0), vec2(70.0, 70.0));
        let cell = qr.width() / 9.0;
        let ink = TEXT.gamma_multiply(0.75);
        for (fx, fy) in [(0.0, 0.0), (6.0, 0.0), (0.0, 6.0)] {
            let f = Rect::from_min_size(qr.min + vec2(fx, fy) * cell, vec2(3.0, 3.0) * cell);
            ph.rect_stroke(f.shrink(cell * 0.35), 2.0, Stroke::new(cell * 0.7, ink), StrokeKind::Middle);
            ph.rect_filled(Rect::from_center_size(f.center(), vec2(cell, cell)), 1.5, ink);
        }
        for i in 0..9u32 {
            for j in 0..9u32 {
                let corner = (i < 4 && j < 4) || (i > 4 && j < 4) || (i < 4 && j > 4);
                if !corner && ((i * 31 + j * 17) ^ (i * j)) % 5 < 3 {
                    let r = Rect::from_min_size(qr.min + vec2(i as f32, j as f32) * cell, vec2(cell, cell));
                    ph.rect_filled(r.shrink(0.8), 1.0, ink);
                }
            }
        }
        // the scan line sweeps down and back (ambient rate)
        let phase = if motion::reduced() { 0.5 } else { ((time - at) / 1.3).rem_euclid(2.0) as f32 };
        let y = qr.top() - 6.0 + (qr.height() + 12.0) * motion::ease_in_out(if phase > 1.0 { 2.0 - phase } else { phase });
        let (x0, x1) = (phone.left() + 12.0, phone.right() - 12.0);
        ph.rect_filled(Rect::from_min_max(pos2(x0, y - 7.0), pos2(x1, y + 7.0)), 7.0, ACCENT.gamma_multiply(0.14));
        ph.line_segment([pos2(x0, y), pos2(x1, y)], Stroke::new(1.6, FOCUS));
        ph.text(pos2(c.x, phone.bottom() - 22.0), Align2::CENTER_CENTER, "Scan", FontId::proportional(13.0), MUTED);
    }
    if let Some(t) = success {
        let ring = motion::tween(time, t, 0.45);
        motion::orb(p, c, 120.0, OK.gamma_multiply(0.3 * ring));
        let pts: Vec<Pos2> = (0..=64).map(|i| c + egui::Vec2::angled(-std::f32::consts::FRAC_PI_2 + ring * std::f32::consts::TAU * i as f32 / 64.0) * 44.0).collect();
        p.line(pts, Stroke::new(3.0, OK));
        check(p, c, 44.0, motion::ease_out(motion::linear(time, t + 0.2, 0.3)), OK);
    }
}

/// A checkmark in a box of half-size `s` around `c`, drawn up to fraction `t`.
fn check(p: &Painter, c: Pos2, s: f32, t: f32, color: Color32) {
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
        p.line(line, Stroke::new(4.0, color));
    }
}

/// First 0.85 s: the Medusa mark traces itself over drifting orbs and arcs, the wordmark rises, then it all
/// fades into the real screen. Taps go straight through to the app underneath.
fn splash_ui(ctx: &egui::Context, s: f64) {
    let p = ctx.layer_painter(egui::LayerId::new(egui::Order::Tooltip, Id::unique("splash")));
    let screen = ctx.content_rect();
    let time = ctx.input(|i| i.time);
    let out = motion::ease_out(((s - 0.55) / 0.3).clamp(0.0, 1.0) as f32);
    motion::busy();
    p.rect_filled(screen, 0.0, BG.gamma_multiply(1.0 - out));
    let mut p = p.clone();
    p.multiply_opacity(1.0 - out);
    motion::ambient(&p, screen, time, motion::ease_out((s / 0.4) as f32), ACCENT, LAVENDER);
    let draw = motion::ease_in_out(((s - 0.02) / 0.5).clamp(0.0, 1.0) as f32);
    let size = 132.0 * (1.0 + 0.12 * out);
    let c = screen.center() - vec2(0.0, 36.0);
    motion::orb(&p, c, 150.0, ACCENT.gamma_multiply(0.28 * draw));
    motion::logo(&p, Rect::from_center_size(c, vec2(size, size)), draw, FOCUS, 1.6);
    // the wordmark rises through a mask the size of its final line
    let rise = motion::ease_out(((s - 0.2) / 0.35).clamp(0.0, 1.0) as f32);
    let g = p.layout_no_wrap("Medusa".into(), bold(30.0), TEXT);
    let pos = pos2(c.x - g.size().x / 2.0, c.y + size / 2.0 + 18.0);
    let clip = Rect::from_min_size(pos, g.size());
    p.with_clip_rect(clip).galley(pos + vec2(0.0, (1.0 - rise) * g.size().y), g, TEXT);
}

/// Pill button, radius = half height. `fill` None = surface with a border. Long text is cut with "…".
fn pill(ui: &mut Ui, text: &str, lead: Option<(Icon, Color32)>, fill: Option<Color32>, width: f32) -> Response {
    let fg = if fill.is_some() { BG } else { TEXT };
    let lead_w = if lead.is_some() { 26.0 } else { 0.0 };
    let max_text = (ui.available_width() - 40.0 - lead_w).max(40.0);
    let galley = elided(ui, text, bold(16.0), fg, max_text);
    let w = width.max(galley.size().x + lead_w + 40.0).min(ui.available_width());
    let (rect, resp) = ui.allocate_exact_size(vec2(w, TAP), Sense::click());
    if ui.is_rect_visible(rect) {
        let mut p = ui.painter().clone();
        if !ui.is_enabled() {
            p.multiply_opacity(0.4);
        }
        let r = press(&resp, rect);
        let pressed = resp.is_pointer_button_down_on();
        match fill {
            Some(c) => p.rect_filled(r, r.height() / 2.0, c),
            None => p.rect(r, r.height() / 2.0, if pressed { RAISED } else { SURFACE }, Stroke::new(1.0, BORDER), StrokeKind::Inside),
        };
        let left = r.center().x - (galley.size().x + lead_w) / 2.0;
        if let Some((kind, color)) = lead {
            icon(&p, kind, pos2(left + 9.0, r.center().y), 18.0, color);
        }
        p.galley(pos2(left + lead_w, r.center().y - galley.size().y / 2.0), galley, fg);
    }
    resp
}

fn round_button(ui: &mut Ui, rect: Rect, id: &str, kind: Icon) -> Response {
    let resp = ui.interact(rect, Id::unique(id), Sense::click());
    let p = ui.painter();
    let pressed = resp.is_pointer_button_down_on();
    p.circle_filled(rect.center(), rect.width() / 2.0 - if pressed { 1.0 } else { 0.0 }, if pressed { RAISED } else { SURFACE });
    icon(p, kind, rect.center(), 22.0, TEXT);
    resp
}

fn nav_row(ui: &mut Ui, kind: Icon, label: &str) -> Response {
    let (rect, resp) = ui.allocate_exact_size(vec2(ui.available_width(), 52.0), Sense::click());
    let p = ui.painter();
    if resp.is_pointer_button_down_on() {
        p.rect_filled(rect, 26.0, RAISED);
    }
    icon(p, kind, pos2(rect.left() + 28.0, rect.center().y), 26.0, TEXT);
    p.text(pos2(rect.left() + 60.0, rect.center().y), Align2::LEFT_CENTER, label, FontId::proportional(21.0), TEXT);
    resp
}

fn run_row(ui: &mut Ui, run: &Run, open: bool) -> Response {
    let (rect, resp) = ui.allocate_exact_size(vec2(ui.available_width(), TAP + 4.0), Sense::click());
    let p = ui.painter();
    if open || resp.is_pointer_button_down_on() {
        p.rect_filled(rect, rect.height() / 2.0, RAISED);
    }
    let dot = match run.status.as_str() {
        "ready" => Some(OK),
        s if working(s) => Some(ACCENT),
        _ => None,
    };
    let galley = elided(ui, &run.goal, bold(16.0), TEXT, rect.width() - 56.0);
    p.galley(pos2(rect.left() + 16.0, rect.center().y - galley.size().y / 2.0), galley, TEXT);
    if let Some(c) = dot {
        p.circle_filled(pos2(rect.right() - 20.0, rect.center().y), 5.0, c);
    }
    resp
}

fn run_card(ui: &mut Ui, run: &Run, now: f64, timer: &mut bool) -> Response {
    let resp = card(ui, |ui| {
        ui.horizontal(|ui| {
            chip(ui, &run.status, run_color(&run.status));
            if let Some(started) = running_since(run) {
                *timer = true;
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    ui.label(RichText::new(clock(now - started)).monospace().color(ACCENT));
                });
            }
        });
        ui.label(RichText::new(&run.goal).size(17.0));
        progress(ui, run);
    });
    resp.interact(Sense::click())
}

fn tile(ui: &mut Ui, title: &str, kind: Icon, color: Color32, note: &str, w: f32) -> Response {
    let (rect, resp) = ui.allocate_exact_size(vec2(w, 150.0), Sense::click());
    let r = press(&resp, rect);
    let p = ui.painter();
    let fill = if resp.is_pointer_button_down_on() { RAISED } else { SURFACE };
    p.rect(r, 20.0, fill, Stroke::new(1.0, BORDER), StrokeKind::Inside);
    p.text(r.left_top() + vec2(18.0, 20.0), Align2::LEFT_TOP, title, bold(19.0), TEXT);
    let c = r.left_bottom() + vec2(18.0 + 14.0, -20.0 - 14.0);
    p.circle_filled(c, 18.0, color.gamma_multiply(0.16));
    icon(p, kind, c, 22.0, color);
    p.text(pos2(r.right() - 18.0, c.y), Align2::RIGHT_CENTER, note, FontId::proportional(14.0), MUTED);
    resp
}

fn field(ui: &mut Ui, label: &str, value: &mut String, hint: &str, secret: bool) {
    ui.label(RichText::new(label).size(14.0).color(MUTED));
    ui.add(
        egui::TextEdit::singleline(value)
            .hint_text(hint.to_string())
            .password(secret)
            .font(FontId::proportional(17.0))
            .desired_width(f32::INFINITY)
            .margin(Margin::symmetric(14, 12)),
    );
    ui.add_space(4.0);
}

fn chip(ui: &mut Ui, text: &str, color: Color32) {
    let mut t = text.to_string();
    if let Some(c) = t.get_mut(0..1) {
        c.make_ascii_uppercase();
    }
    Frame::new()
        .fill(color.gamma_multiply(0.18))
        .corner_radius(11)
        .inner_margin(Margin::symmetric(10, 3))
        .show(ui, |ui| ui.label(RichText::new(t).size(13.0).color(color)));
}

fn bar(ui: &mut Ui, frac: f32, color: Color32, h: f32) {
    let (rect, _) = ui.allocate_exact_size(vec2(ui.available_width(), h), Sense::hover());
    ui.painter().rect_filled(rect, h / 2.0, BORDER);
    let mut fill = rect;
    fill.set_width(rect.width() * frac.clamp(0.0, 1.0));
    if fill.width() > 0.0 {
        ui.painter().rect_filled(fill, h / 2.0, color);
    }
}

fn progress(ui: &mut Ui, run: &Run) {
    let total = run.tasks.len();
    let done = run.tasks.iter().filter(|t| t.status == "accepted").count();
    let target = if total == 0 { 0.0 } else { done as f32 / total as f32 };
    let shown = ui.ctx().animate_value_with_time(Id::unique(("progress", &run.id)), target, 0.5);
    bar(ui, shown, run_color(&run.status), 6.0);
}

/// Before the first snapshot: three skeleton cards with a slow highlight sweeping across.
/// The sweep stops (cards stay) once the link reports an error.
fn waiting(ui: &mut Ui, time: f64, error: Option<&str>) {
    ui.add_space(8.0);
    let sweep = error.is_none() && !motion::reduced();
    let phase = if sweep { (time / 1.4).fract() as f32 } else { -1.0 };
    for (i, h) in [104.0, 76.0, 128.0].into_iter().enumerate() {
        let (r, _) = ui.allocate_exact_size(vec2(ui.available_width(), h), Sense::hover());
        let p = ui.painter();
        p.rect(r, 20.0, SURFACE, Stroke::new(1.0, BORDER), StrokeKind::Inside);
        let lines = [(0.45, 18.0), (0.8, 12.0), (0.6, 12.0)];
        for (j, (frac, lh)) in lines.into_iter().enumerate().take(if i == 1 { 2 } else { 3 }) {
            let line = Rect::from_min_size(r.min + vec2(18.0, 20.0 + j as f32 * 26.0), vec2((r.width() - 36.0) * frac, lh));
            p.rect_filled(line, lh / 2.0, RAISED);
            if phase >= 0.0 {
                // the highlight: a soft band crossing every line at the same x, cards one after another
                let x = r.left() - 120.0 + (r.width() + 240.0) * ((phase * 1.3 - i as f32 * 0.1).rem_euclid(1.3)).min(1.0);
                let mut m = egui::Mesh::default();
                let glow = Color32::from_white_alpha(14);
                for (k, (dx, c)) in [(-70.0, Color32::TRANSPARENT), (0.0, glow), (70.0, Color32::TRANSPARENT)].into_iter().enumerate() {
                    m.colored_vertex(pos2(x + dx, line.top()), c);
                    m.colored_vertex(pos2(x + dx, line.bottom()), c);
                    if k > 0 {
                        let b = k as u32 * 2;
                        m.add_triangle(b - 2, b - 1, b);
                        m.add_triangle(b - 1, b, b + 1);
                    }
                }
                p.with_clip_rect(line.shrink2(vec2(lh / 2.0, 0.0))).add(Shape::mesh(m));
            }
        }
        ui.add_space(4.0);
    }
    if sweep {
        motion::busy();
    }
    ui.vertical_centered(|ui| {
        let (text, color) = match error {
            Some(e) => (format!("Reconnecting: {e}"), ERR),
            None => ("Waiting for the desktop app…".into(), MUTED),
        };
        ui.label(RichText::new(text).size(14.0).color(color));
    });
}

fn elided(ui: &Ui, text: &str, font: FontId, color: Color32, max_w: f32) -> std::sync::Arc<egui::text::Galley> {
    let mut job = LayoutJob::simple(text.to_owned(), font, color, max_w);
    job.wrap.max_rows = 1;
    job.wrap.break_anywhere = true;
    ui.painter().layout_job(job)
}

// ---------------------------------------------------------------- icons, drawn on a 24 grid

fn icon(p: &Painter, kind: Icon, c: Pos2, size: f32, color: Color32) {
    let k = size / 24.0;
    let s = Stroke::new(2.0 * k, color);
    let at = |x: f32, y: f32| c + vec2(x, y) * k;
    let poly = |pts: &[(f32, f32)]| {
        p.line(pts.iter().map(|&(x, y)| at(x, y)).collect(), s);
    };
    match kind {
        Icon::Menu => {
            poly(&[(-8.0, -4.0), (8.0, -4.0)]);
            poly(&[(-8.0, 4.0), (3.0, 4.0)]);
        }
        Icon::Refresh => refresh_icon(p, c, size, color, 0.0),
        Icon::Home => {
            p.add(Shape::closed_line([(-8.0, -1.0), (0.0, -8.5), (8.0, -1.0), (8.0, 8.0), (-8.0, 8.0)].iter().map(|&(x, y)| at(x, y)).collect(), s));
            poly(&[(-2.5, 8.0), (-2.5, 3.0), (2.5, 3.0), (2.5, 8.0)]);
        }
        Icon::Agents => {
            p.rect_stroke(Rect::from_center_size(at(0.0, 2.0), vec2(17.0, 13.0) * k), 4.0 * k, s, StrokeKind::Middle);
            p.circle_filled(at(-3.5, 2.0), 1.7 * k, color);
            p.circle_filled(at(3.5, 2.0), 1.7 * k, color);
            poly(&[(0.0, -4.5), (0.0, -7.5)]);
            p.circle_filled(at(0.0, -9.0), 1.7 * k, color);
        }
        Icon::More => {
            for (x, y) in [(-4.5, -4.5), (4.5, -4.5), (-4.5, 4.5), (4.5, 4.5)] {
                p.circle_stroke(at(x, y), 3.2 * k, s);
            }
        }
        Icon::Plus => {
            poly(&[(-7.0, 0.0), (7.0, 0.0)]);
            poly(&[(0.0, -7.0), (0.0, 7.0)]);
        }
        Icon::Send => {
            poly(&[(0.0, 7.0), (0.0, -7.0)]);
            poly(&[(-6.0, -1.0), (0.0, -7.0), (6.0, -1.0)]);
        }
        Icon::New => {
            poly(&[(1.0, -7.0), (-5.0, -7.0), (-8.0, -4.0), (-8.0, 5.0), (-5.0, 8.0), (4.0, 8.0), (7.0, 5.0), (7.0, -1.0)]);
            poly(&[(-1.5, 2.5), (-1.0, -0.5), (7.0, -8.5), (9.5, -6.0), (1.5, 2.0), (-1.5, 2.5)]);
        }
        Icon::Gear => {
            p.circle_stroke(c, 3.0 * k, s);
            p.circle_stroke(c, 7.0 * k, s);
            for i in 0..8 {
                let d = egui::Vec2::angled(i as f32 * std::f32::consts::FRAC_PI_4);
                p.line_segment([c + d * 7.0 * k, c + d * 10.0 * k], Stroke::new(3.0 * k, color));
            }
        }
        Icon::Runs => {
            for y in [-6.0, 0.0, 6.0] {
                p.circle_filled(at(-8.0, y), 1.6 * k, color);
                poly(&[(-4.0, y), (8.0, y)]);
            }
        }
        Icon::Activity => poly(&[(-10.0, 0.0), (-5.0, 0.0), (-2.0, -7.0), (2.0, 7.0), (5.0, 0.0), (10.0, 0.0)]),
        Icon::History => {
            p.circle_stroke(c, 9.0 * k, s);
            poly(&[(0.0, -5.0), (0.0, 0.0), (4.0, 3.0)]);
        }
        Icon::Info => {
            p.circle_stroke(c, 9.0 * k, s);
            poly(&[(0.0, -1.0), (0.0, 5.0)]);
            p.circle_filled(at(0.0, -4.5), 1.4 * k, color);
        }
        Icon::Back => poly(&[(4.0, -7.0), (-3.0, 0.0), (4.0, 7.0)]),
        Icon::Dot => {
            p.circle_filled(c, 4.0 * k, color);
        }
    }
}

/// Circular arrow; `rot` (radians) spins it while quotas refresh.
fn refresh_icon(p: &Painter, c: Pos2, size: f32, color: Color32, rot: f32) {
    let k = size / 24.0;
    let r = 7.5 * k;
    let (a0, a1) = (rot - 1.0, rot + 4.2);
    let pts: Vec<Pos2> = (0..=24).map(|i| c + egui::Vec2::angled(a0 + (a1 - a0) * i as f32 / 24.0) * r).collect();
    let end = *pts.last().unwrap_or(&c);
    p.line(pts, Stroke::new(2.0 * k, color));
    let t = egui::Vec2::angled(a1 + std::f32::consts::FRAC_PI_2); // direction of travel at the end
    let n = vec2(-t.y, t.x);
    p.add(Shape::convex_polygon(vec![end + t * 3.5 * k, end - t * 1.5 * k + n * 3.5 * k, end - t * 1.5 * k - n * 3.5 * k], color, Stroke::NONE));
}

// ---------------------------------------------------------------- data helpers

fn repo_name(snap: Option<&Snapshot>) -> String {
    let root = snap.map(|s| s.root.as_str()).unwrap_or_default();
    root.rsplit(['/', '\\']).find(|s| !s.is_empty()).unwrap_or("Medusa").to_string()
}

fn page_title(p: Page) -> &'static str {
    match p {
        Page::Runs => "Runs",
        Page::Activity => "Activity",
        Page::History => "History",
        Page::Settings => "Settings",
        Page::About => "About",
    }
}

fn working(status: &str) -> bool {
    matches!(status, "planning" | "active" | "testing")
}

fn finished(status: &str) -> bool {
    matches!(status, "merged" | "cancelled")
}

fn status_line(run: &Run) -> String {
    let total = run.tasks.len();
    let done = run.tasks.iter().filter(|t| t.status == "accepted").count();
    match run.status.as_str() {
        "planning" => "Planning the tasks.".into(),
        "active" => format!("Working on it. {done} of {total} tasks accepted."),
        "paused" => format!("Paused with {done} of {total} tasks accepted."),
        "blocked" => "Blocked. Check the desktop app.".into(),
        "testing" => "All tasks in. Running the tests.".into(),
        "ready" => format!("Ready to merge. {done} of {total} tasks accepted."),
        "cancelled" => "Cancelled.".into(),
        "merged" => "Merged.".into(),
        s => s.to_string(),
    }
}

/// Earliest start among the run's running tasks.
fn running_since(run: &Run) -> Option<f64> {
    run.tasks.iter().filter(|t| t.status == "running").filter_map(|t| t.started).reduce(f64::min)
}

fn run_color(status: &str) -> Color32 {
    match status {
        "active" | "testing" => ACCENT,
        "ready" | "merged" => OK,
        "paused" | "planning" => WARN,
        "blocked" => ERR,
        _ => MUTED,
    }
}

fn task_color(status: &str) -> Color32 {
    match status {
        "running" | "reviewing" => ACCENT,
        "accepted" => OK,
        "blocked" => ERR,
        _ => MUTED,
    }
}

fn greeting(hour: u32) -> &'static str {
    match hour {
        5..12 => "Good morning",
        12..17 => "Good afternoon",
        _ => "Good evening",
    }
}

/// Local hour 0-23 from the C runtime, so no time-zone crate is needed. Falls back to UTC.
fn local_hour() -> u32 {
    #[repr(C, align(8))]
    struct Tm([i32; 16]); // bigger than every libc `struct tm`; tm_hour is the third int
    let t = (now_ms() / 1000.0) as i64; // time_t is 64-bit on Windows and arm64 Android
    let mut tm = Tm([0; 16]);
    #[cfg(unix)]
    let ok = {
        unsafe extern "C" {
            fn localtime_r(t: *const i64, out: *mut Tm) -> *mut Tm;
        }
        !unsafe { localtime_r(&t, &mut tm) }.is_null()
    };
    #[cfg(windows)]
    let ok = {
        unsafe extern "C" {
            fn _localtime64_s(out: *mut Tm, t: *const i64) -> i32;
        }
        unsafe { _localtime64_s(&mut tm, &t) == 0 }
    };
    if ok { tm.0[2] as u32 % 24 } else { (t / 3600 % 24) as u32 }
}

fn now_ms() -> f64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0.0, |d| d.as_millis() as f64)
}

fn clock(ms: f64) -> String {
    let s = (ms.max(0.0) / 1000.0) as u64;
    if s >= 3600 { format!("{}:{:02}:{:02}", s / 3600, s / 60 % 60, s % 60) } else { format!("{:02}:{:02}", s / 60, s % 60) }
}

fn ago(ms: f64) -> String {
    let s = (ms.max(0.0) / 1000.0) as u64;
    match s {
        0..10 => "now".into(),
        10..60 => format!("{s}s"),
        60..3600 => format!("{}m", s / 60),
        3600..86400 => format!("{}h", s / 3600),
        _ => format!("{}d", s / 86400),
    }
}

pub fn run(options: eframe::NativeOptions) -> eframe::Result {
    eframe::run_native("Medusa Remote", options, Box::new(|cc| Ok(Box::new(App::new(cc)))))
}

#[cfg(target_os = "android")]
#[unsafe(no_mangle)]
fn android_main(app: winit::platform::android::activity::AndroidApp) {
    let _ = ANDROID.set(app.clone());
    let options = eframe::NativeOptions {
        persistence_path: app.internal_data_path().map(|p| p.join("medusa-remote.ron")),
        android_app: Some(app),
        ..Default::default()
    };
    if let Err(e) = run(options) {
        eprintln!("medusa-remote: {e}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn failed_pairing_keeps_the_old_desktop() {
        let ctx = egui::Context::default();
        let mut app = App::blank();
        (app.host, app.port, app.token, app.paired) = ("192.168.1.5".into(), "47821".into(), "old-token-123".into(), true);
        let t = api::pair_target("192.168.1.20", "47821", "K7MW3P").unwrap();
        app.pair_to = Some(t.clone());
        app.on_pair(&ctx, Err("Wrong code".into()), 1.0);
        assert_eq!((app.host.as_str(), app.token.as_str()), ("192.168.1.5", "old-token-123"));
        assert!(matches!(app.pair, PairState::Error(..)));
        // a result nobody waits for any more (cancelled or superseded) changes nothing
        app.on_pair(&ctx, Ok("new-token-456".into()), 2.0);
        assert_eq!(app.token, "old-token-123");
        // success commits host, port and token together and forgets the code
        (app.pair_to, app.code) = (Some(t), "K7MW3P".into());
        app.on_pair(&ctx, Ok("new-token-456".into()), 3.0);
        assert_eq!((app.host.as_str(), app.token.as_str(), app.code.as_str()), ("192.168.1.20", "new-token-456", ""));
        assert_eq!(app.pair, PairState::Success(3.0));
    }

    #[test]
    fn links_ask_before_replacing_a_paired_desktop() {
        let ctx = egui::Context::default();
        let mut app = App::blank();
        (app.paired, app.token) = (true, "old-token-123".into());
        app.on_link(&ctx, "medusa://pair?host=192.168.1.20:47821&code=K7MW3P", 0.0);
        assert!(app.pair_open && app.pair_to.is_none(), "waits for a tap, sends nothing yet");
        assert_eq!((app.pair_host.as_str(), app.code.as_str()), ("192.168.1.20", "K7MW3P"));
        app.on_link(&ctx, "medusa://pair?host=8.8.8.8:47821&code=K7MW3P", 0.0);
        assert!(app.toast.is_some() && app.pair_host == "192.168.1.20", "a bad link only shows a toast");
    }

    #[test]
    fn greeting_and_local_hour() {
        assert_eq!(greeting(9), "Good morning");
        assert_eq!(greeting(13), "Good afternoon");
        assert_eq!(greeting(22), "Good evening");
        assert_eq!(greeting(2), "Good evening");
        assert!(local_hour() < 24);
    }
}
