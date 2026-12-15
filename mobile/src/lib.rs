//! Medusa for the phone: egui app shared by desktop (main.rs) and Android (android_main).
//! This file holds the app state, the frame loop and the chrome (top bar, floating tab bar, composer, drawer,
//! sheets, banner, toasts, gestures). The screens are in screens.rs.
mod android;
mod api;
mod backdrop;
#[cfg(debug_assertions)]
mod devshot;
mod halo;
mod icons;
mod ime;
mod morph;
mod motion;
mod paint;
mod scanner;
mod screens;
mod theme;
mod usage;
mod widgets;

use api::{Msg, Run, Snapshot};
use eframe::egui::{
    self, Align, Align2, Color32, Frame, Id, Key, KeyboardShortcut, Layout, Margin, Modifiers, Pos2, Rect, RichText,
    ScrollArea, Sense, Stroke, Ui, UiBuilder, Vec2, emath::TSTransform, pos2, vec2,
};
use icons::{Icon, icon, icon_filled};
use std::sync::mpsc::{Receiver, Sender, channel};
use std::time::Duration;
use theme::*;
use widgets::{Kind, elided, pill, tapped};

const COMPOSER: &str = "composer";
/// How long the splash lasts: the mark draws itself, then its cover shrinks into the first screen's tile.
const SPLASH: f64 = 0.95;
/// How long the green check stays up after a pairing succeeds, before Home.
const PAIRED_HOLD: f64 = 1.3;
/// Height of the floating tab bar.
const TAB_H: f32 = 64.0;
/// Height of the top bar under the status bar.
const BAR_H: f32 = 56.0;
/// Pull distance that triggers a refresh.
const PULL: f32 = 64.0;

#[cfg(target_os = "android")]
static ANDROID: std::sync::OnceLock<winit::platform::android::activity::AndroidApp> = std::sync::OnceLock::new();

#[derive(serde::Serialize, serde::Deserialize)]
struct Saved {
    host: String,
    port: String,
    token: String,
}

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
enum Tab {
    Home,
    Agents,
    More,
}

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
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

/// A bottom sheet: asking before something that cannot be undone, or the composer's + (goals to start from).
#[derive(Clone, PartialEq, Debug)]
enum Sheet {
    Cancel(String),
    Merge(String),
    Prompts,
}

/// The composer's + sheet: the start of a goal for each common kind of run. A pick puts it in the composer to be
/// finished (the ones ending in a space want the rest typed).
const STARTERS: [(Icon, &str, &str); 5] = [
    (Icon::Bug, "Fix a bug", "Fix the bug where "),
    (Icon::Flask, "Add tests", "Add tests for "),
    (Icon::Branch, "Review changes", "Review the latest changes and fix anything that looks wrong"),
    (Icon::Doc, "Write docs", "Document "),
    (Icon::Sparkle, "Refactor", "Refactor "),
];

struct Toast {
    msg: String,
    color: Color32,
    at: f64,
    until: f64,
}

/// A drawer being dragged by hand: where it started (0 closed, 1 open), where the finger went down and where it
/// was last seen.
#[derive(Clone, Copy)]
struct Swipe {
    from: f32,
    origin: Pos2,
    last: Pos2,
}

/// Width of the strip where a swipe right opens the drawer. With button navigation it starts at the screen's left
/// edge. With gesture navigation Android's back gesture owns a strip at each edge (`App::gesture_left`, measured
/// by MedusaActivity): the app still sees the start of a back swipe until Android takes it over (a touch cancel),
/// so the drawer's strip starts just inside Android's and a back swipe never drags the drawer. Kept narrow: a
/// wider strip would only take more sideways drags away from the screen's own content.
const EDGE: f32 = 22.0;

/// Pull-to-refresh: the finger's y when the list was at its top, the shown pull, whether a release refreshes,
/// and since when the spinner holds while the refresh runs.
#[derive(Default, Clone, Copy)]
struct Pull {
    from: Option<f32>,
    dist: f32,
    armed: bool,
    hold: Option<f64>,
}

/// Where the floating chrome of a screen sits.
struct Lay {
    pad: Pad,
    bar: Rect,
    tabs: Rect,
    composer: Rect,
    suggest: Option<Rect>,
    fade_top: f32,
    keyboard: bool,
}

/// Space the floating chrome takes at the top and bottom of a screen's scroll area.
#[derive(Clone, Copy)]
struct Pad {
    top: f32,
    bottom: f32,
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
    /// Action results come back here, not on the live link: a reconnect replaces the link, and a result sent to
    /// the dropped one would be lost, leaving `busy` set and the action buttons disabled for good.
    actions: (Sender<Msg>, Receiver<Msg>),
    snap: Option<Snapshot>,
    goal: String,
    focus: bool,
    clear_goal: bool,
    /// After a start: the newest run id before it, so the new run opens once it shows up.
    await_new: Option<String>,
    sheet: Option<Sheet>,
    /// The sheet last shown, kept while it slides away.
    sheet_last: Option<Sheet>,
    /// How far a finger has pulled the sheet down, in points.
    sheet_drag: f32,
    busy: bool,
    last_op: String,
    toast: Option<Toast>,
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
    /// Which half of the pair screen's toggle is on: scan the QR, or type the address and code.
    pair_mode: PairMode,
    advanced: bool,
    /// The pair screen's dash halo and the reversed drops a tap starts.
    halo: halo::Halo,
    /// The halo turns and breathes this frame (pair screen only, about 24 fps).
    halo_idle: bool,
    // Settings edits these drafts; Save and reconnect commits them, leaving Settings throws them away.
    edit_host: String,
    edit_port: String,
    edit_token: String,
    // Motion clocks (egui time, seconds).
    splash: Option<f64>,
    /// When the screen last changed (the backdrop drifts for a while after).
    nav_at: f64,
    /// Where entrances (list staggers, typed lines) count from: the last forward navigation. Going back uncovers a
    /// screen that was already there, so its entrances do not replay.
    entered: f64,
    /// Drawing a screen that is not the current one (under or inside a transition): its entrances show finished
    /// and it records no anchors.
    still: bool,
    /// Drawing inside a growing container this frame: anchors are not recorded (they would be scaled).
    scaled: bool,
    /// The main area's screen when no transition runs, and the screen change in flight, if any.
    shown: Screen,
    nav: Option<Nav<Screen>>,
    /// The same one level up: the pair screen or the paired app.
    root_shown: Root,
    root_nav: Option<Nav<Root>>,
    /// Where things sit on screen this moment (cards, rows, tabs, the pairing tile), so a screen can grow out
    /// of the thing that opened it and shrink back into it.
    anchors: std::collections::HashMap<Anchor, Spot>,
    /// What the next screen change grows out of, set by the tap that causes it.
    nav_hint: Option<Anchor>,
    /// The container of the screen transition drawn last (tests read where it grew from).
    last_grow: Option<morph::Grow>,
    /// The scanner's morph out of the pairing tile: 0 the tile, 1 the full scanner.
    scan: motion::Drive,
    /// The scanner while it morphs back into the tile (the camera is already off; its last frame shows).
    scan_last: Option<scanner::Scanner>,
    /// The pairing tile's rectangle on the pair screen, where the scanner grows from.
    tile: Option<Rect>,
    /// The sheet's morph out of the button that opened it.
    sheet_m: motion::Drive,
    /// The connection-lost banner growing out of its icon, and the reason it shows (kept while it shrinks away).
    banner_m: motion::Drive,
    banner_why: String,
    greet_at: Option<f64>,
    drawer_at: f64,
    /// Slow ambient motion is on screen (about 11 fps).
    ambient: bool,
    /// The ambient backdrop's own clock (seconds): it runs only while the backdrop moves, so the backdrop holds
    /// still where it was, and picks up from there, instead of jumping on the next frame.
    drift: f64,
    /// Egui time of the last frame, to advance `drift`.
    drift_last: f64,
    /// The backdrop moves this frame: for a few seconds after a screen opens, and while something is working.
    drift_on: bool,
    /// Live effects (shimmer, typing dots, progress glint) are on screen (about 30 fps).
    live_fx: bool,
    /// The current screen's scroll offset last frame: collapses the large title, gates pull-to-refresh.
    scroll: f32,
    swipe: Option<Swipe>,
    pull: Pull,
    /// The suggestion row's sideways scroll offset last frame.
    suggest_scroll: f32,
    /// The finger went down in the drawer's edge strip (kept through the frame it lifts): the drag is the drawer's.
    edge_drag: bool,
    /// Android's back gesture strip at the left edge, in points (0 with button navigation). The drawer's strip
    /// starts where it ends, so a back swipe never drags the drawer.
    gesture_left: f32,
    /// How many times Back with nothing left to close handed the app to Android (it goes to the background).
    went_background: u32,
    /// Where a touch that Android cancelled went down: egui still counts it as pressed until the next touch, and it
    /// must not start a drawer swipe.
    dead_press: Option<Pos2>,
    /// The composer's height last frame (it grows with the text).
    composer_h: f32,
    /// The full-screen QR scanner, while open (scanner.rs).
    scanner: Option<scanner::Scanner>,
    /// The camera the scanner reads; a test swaps in its own.
    camera: Box<dyn scanner::Camera>,
    /// Where the paired app's bottom chrome starts this frame (toasts float just above it); none on the pair screen.
    toast_floor: Option<f32>,
    /// Zoom the UI so the screen is about [`DESIGN_W`] points wide (off in tests, which pick their own sizes).
    fit_zoom: bool,
    /// The Agents refresh arrow's angle and when it was last drawn.
    spin: (f32, f64),
    /// How far a closing sheet's content has blended into it, and when.
    sheet_hide: (f32, f64),
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum PairMode {
    Scan,
    Code,
}

/// What the main area shows: the screen a navigation goes to or comes back from.
#[derive(Clone, PartialEq, Debug)]
enum Screen {
    Home,
    Run(String),
    Agents,
    More,
    Page(Page),
}

impl Screen {
    /// Pages and open runs sit one level in: going to one grows it out of its row or card, leaving it shrinks it back.
    fn depth(&self) -> u8 {
        matches!(self, Screen::Run(_) | Screen::Page(_)) as u8
    }

    fn is_home(&self) -> bool {
        matches!(self, Screen::Home | Screen::Run(_))
    }

    /// The tab this screen belongs to: moving between tabs sweeps, moving within one grows.
    fn tab(&self) -> Tab {
        match self {
            Screen::Home | Screen::Run(_) => Tab::Home,
            Screen::Agents => Tab::Agents,
            Screen::More | Screen::Page(_) => Tab::More,
        }
    }

    /// The thing this screen grows out of when nothing more specific opened it.
    fn anchor(&self) -> Anchor {
        match self {
            Screen::Home => Anchor::Tab(Tab::Home),
            Screen::Run(id) => Anchor::Run(id.clone()),
            Screen::Agents => Anchor::Tab(Tab::Agents),
            Screen::More => Anchor::Tab(Tab::More),
            Screen::Page(p) => Anchor::Page(*p),
        }
    }

    fn backdrop(&self) -> backdrop::Backdrop {
        use backdrop::Backdrop as B;
        match self {
            Screen::Home => B::HOME,
            Screen::Run(_) => B::RUN,
            Screen::Agents => B::AGENTS,
            Screen::More => B::MORE,
            Screen::Page(Page::Settings) => B::SETTINGS,
            Screen::Page(Page::Runs | Page::Activity) => B::LIST,
            Screen::Page(Page::History) => B::HISTORY,
            Screen::Page(Page::About) => B::ABOUT,
        }
    }
}

/// The top level: pairing, or the paired app.
#[derive(Clone, Copy, PartialEq, Debug)]
enum Root {
    Pair,
    Main,
}

/// Things on screen a screen can grow out of.
#[derive(Clone, PartialEq, Eq, Hash, Debug)]
enum Anchor {
    Run(String),
    Page(Page),
    Tab(Tab),
    /// A row in the drawer that switches tabs.
    DrawerTab(Tab),
    /// Settings' pairing rows and the offline screen's "Pair again".
    PairRow,
    Composer,
    /// The pairing tile.
    Tile,
    /// The Home greeting's mark.
    Mark,
    /// The button that opened the sheet.
    Sheet,
}

/// Where an anchor was last drawn: its shape, its fill colour, when, and where its title sits (a run card's goal
/// moves up into the header).
#[derive(Clone, Copy, Debug)]
struct Spot {
    shape: morph::Shape,
    fill: Color32,
    at: f64,
    title: Option<(Pos2, f32)>,
}

/// A screen change in flight: `top` grows out of an anchor on `base` (progress 1) or shrinks back into it (0).
/// A navigation the other way mid-flight turns the same progress around.
///
/// Two kinds: a screen one level in (a run, a More page, the pair screen) grows out of the card or row that
/// opened it; a switch between tabs is a `sweep`: the new screen, whole and at its own size, is uncovered by a
/// luminous front rising from the tab bar to the top, while the background blends between the two.
#[derive(Clone, Debug)]
struct Nav<S> {
    base: S,
    top: S,
    drive: motion::Drive,
    hint: Option<Anchor>,
    sweep: bool,
    /// When it started (a run's goal flies up from its card only if the card was there then).
    at: f64,
    /// How far the screen being left has gone into the background (0..1), in a grow: the screen underneath as
    /// the new one grows over it, or the content of the one shrinking back into its card. Nothing of the old
    /// screen stays in view once the new one owns the screen, and nothing of it vanishes in one frame.
    leave: Leave,
}

/// How the screen a grow leaves goes: `base` blends into the background under a screen growing over it, `top`
/// (the content of a screen shrinking back into its card) blends into its container's colour. Each follows the
/// geometry, and eases over a few frames instead of jumping when the transition turns around.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
struct Leave {
    base: f32,
    top: f32,
    last: Option<f64>,
}

/// How long a tab sweep takes, front from the tab bar to the top.
const SWEEP_SECS: f32 = 0.32;

/// 0 below `a`, 1 above `b`, eased between.
fn smooth(a: f32, b: f32, x: f32) -> f32 {
    motion::ease_in_out((x - a) / (b - a))
}

impl Leave {
    /// The screen underneath has blended into the background by this far into a grow (0.45 of the progress,
    /// about 40 % of its time).
    const BASE: (f32, f32) = (0.04, 0.45);
    /// A screen shrinking back has blended into its container by the time it is this small (about half its time).
    const TOP: (f32, f32) = (0.3, 0.62);

    fn follow(&mut self, t: f32, forward: bool, now: f64) {
        let dt = self.last.replace(now).map_or(0.0, |l| (now - l) as f32).clamp(0.0, 0.1);
        let base = if forward { smooth(Self::BASE.0, Self::BASE.1, t) } else { 0.0 };
        let top = if forward { 0.0 } else { 1.0 - smooth(Self::TOP.0, Self::TOP.1, t) };
        // the geometry's own pace is well under this; a turn-around eases over about four frames
        let max = if motion::reduced() { 1.0 } else { 16.0 * dt };
        self.base += (base - self.base).clamp(-max, max);
        self.top += (top - self.top).clamp(-max, max);
    }
}

impl<S: PartialEq + Clone> Nav<S> {
    fn new(from: S, to: S, back: bool, hint: Option<Anchor>, sweep: bool, at: f64) -> Self {
        let mut drive = if sweep { motion::Drive::glide(0.0, SWEEP_SECS) } else { motion::Drive::brisk(if back { 1.0 } else { 0.0 }) };
        drive.set(if back { 0.0 } else { 1.0 });
        let leave = Leave::default();
        if back { Nav { base: to, top: from, drive, hint, sweep, at, leave } } else { Nav { base: from, top: to, drive, hint, sweep, at, leave } }
    }

    /// Steps the transition to `now`; returns its progress.
    fn step(&mut self, now: f64) -> f32 {
        let t = self.drive.step(now);
        self.leave.follow(t, self.drive.target() >= 0.5, now);
        t
    }

    /// The progress as drawn: a sweep's even glide eased out (fast off the tab bar, landing softly at the top);
    /// a grow's spring is already eased.
    fn eased(&self) -> f32 {
        let t = self.drive.value();
        if self.sweep { 1.0 - (1.0 - t).powi(3) } else { t }
    }

    fn heading(&self) -> &S {
        if self.drive.target() >= 0.5 { &self.top } else { &self.base }
    }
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
            actions: channel(),
            snap: None,
            goal: String::new(),
            focus: false,
            clear_goal: false,
            await_new: None,
            sheet: None,
            sheet_last: None,
            sheet_drag: 0.0,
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
            pair_mode: PairMode::Scan,
            advanced: false,
            halo: halo::Halo::default(),
            halo_idle: false,
            edit_host: String::new(),
            edit_port: String::new(),
            edit_token: String::new(),
            splash: None,
            nav_at: 0.0,
            entered: 0.0,
            still: false,
            scaled: false,
            shown: Screen::Home,
            nav: None,
            root_shown: Root::Pair,
            root_nav: None,
            anchors: Default::default(),
            nav_hint: None,
            scan: motion::Drive::brisk(0.0),
            scan_last: None,
            tile: None,
            last_grow: None,
            sheet_m: motion::Drive::brisk(0.0),
            banner_m: motion::Drive::at(0.0),
            banner_why: String::new(),
            greet_at: None,
            drawer_at: 0.0,
            ambient: false,
            drift: 0.0,
            drift_last: 0.0,
            drift_on: false,
            live_fx: false,
            scroll: 0.0,
            swipe: None,
            pull: Pull::default(),
            suggest_scroll: 0.0,
            edge_drag: false,
            composer_h: 52.0,
            gesture_left: 0.0,
            went_background: 0,
            dead_press: None,
            scanner: None,
            camera: scanner::platform_camera(),
            toast_floor: None,
            fit_zoom: false,
            spin: (0.0, 0.0),
            sheet_hide: (0.0, 0.0),
        }
    }

    fn new(cc: &eframe::CreationContext<'_>) -> Self {
        theme::style(&cc.egui_ctx);
        android::register(&cc.egui_ctx);
        let saved: Option<Saved> = cc.storage.and_then(|s| eframe::get_value(s, eframe::APP_KEY));
        let mut app = Self::blank();
        app.fit_zoom = true;
        if let Some(s) = saved {
            (app.host, app.port, app.token) = (s.host, s.port, s.token);
        }
        // dev only, with devshot: MEDUSA_SCREEN=pair | pair-code | pair-new | pair-ok | home | new | agents | more | settings | runs | activity | about
        // | drawer | <run id> | <run id>! (`!` = the cancel sheet); MEDUSA_GOAL=<text> types into the composer.
        #[cfg(debug_assertions)]
        if let Ok(s) = std::env::var("MEDUSA_SCREEN") {
            if app.host.is_empty() {
                (app.host, app.token) = ("127.0.0.1".into(), "test-token".into()); // the mock server
            }
            let id = s.trim_end_matches('!');
            match id {
                "pair" => app.host.clear(),
                "pair-code" => {
                    app.host.clear();
                    (app.pair_mode, app.code) = (PairMode::Code, "K7M".into());
                }
                "pair-new" => app.pair_open = true,
                "pair-ok" => app.pair = PairState::Success(0.6), // the check, held from 0.6 s to 1.9 s
                "home" => {}
                "new" => app.focus = true,
                "agents" => app.tab = Tab::Agents,
                "more" => app.tab = Tab::More,
                "settings" => (app.tab, app.page) = (Tab::More, Some(Page::Settings)),
                "runs" => (app.tab, app.page) = (Tab::More, Some(Page::Runs)),
                "activity" => (app.tab, app.page) = (Tab::More, Some(Page::Activity)),
                "about" => (app.tab, app.page) = (Tab::More, Some(Page::About)),
                "drawer" => app.drawer = true,
                "scan" => {
                    app.host.clear();
                    app.open_scanner(); // with MEDUSA_SCAN=<file.ppm> a still image plays as the camera
                }
                id => app.run = Some(id.into()),
            }
            if s.ends_with('!') {
                app.sheet = Some(Sheet::Cancel(id.into()));
            }
            if let Ok(g) = std::env::var("MEDUSA_GOAL") {
                app.goal = g;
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
            self.say("That pairing link is not valid. Scan the QR code again.", ERR, now, 5.0);
            return;
        };
        self.cancel_pair(); // a newer link wins over an exchange still in flight
        self.close_scanner();
        (self.pair_host, self.pair_port, self.code) = (t.host.clone(), t.port.clone(), t.code.clone());
        (self.advanced, self.drawer, self.sheet) = (false, false, None);
        if self.paired {
            (self.pair_open, self.pair_mode) = (true, PairMode::Code); // the pair screen shows "Replace and pair"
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
                android::haptic(android::Haptic::Confirm);
            }
            Err(e) => {
                self.pair = PairState::Error(e, now); // host, port, token and the live link stay as they were
                android::haptic(android::Haptic::Reject);
            }
        }
    }

    /// Settings › Unpair this phone: stops the live link and forgets the desktop's host and token, so the
    /// saved state (written on the next save, at the latest when Android suspends the app) no longer
    /// reconnects on launch. The host stays typed into the pair screen for an easy re-pair; the token does not.
    fn unpair(&mut self) {
        (self.link, self.paired, self.page, self.run, self.tab) = (None, false, None, None, Tab::Home);
        (self.snap, self.conn, self.sheet, self.drawer, self.busy) = (None, Conn::Connecting, None, false, false);
        (self.await_new, self.clear_goal) = (None, false); // a run started before unpairing must not open later
        self.host.clear();
        self.token.clear();
        self.pair_token.clear();
        self.cancel_pair();
    }

    /// The pair screen shows while unpaired, while "Pair a new desktop" is open, and for 1.3 s after a pairing
    /// succeeds (the green check), then Home.
    fn pairing_screen(&self, time: f64) -> bool {
        !self.paired || self.pair_open || matches!(self.pair, PairState::Success(t) if time < t + PAIRED_HOLD)
    }

    fn cancel_pair(&mut self) {
        (self.pair_open, self.pair_to, self.pair_rx, self.pair) = (false, None, None, PairState::Idle);
    }

    /// When the current screen started entering: after the splash, or at the last forward navigation. A screen
    /// drawn under or inside a transition, but not the current one, shows its entrances finished.
    fn enter_at(&self) -> f64 {
        if self.still { -1e9 } else { self.entered.max(self.splash.unwrap_or(0.0) + 0.55) }
    }

    /// The main area's screen for the current state.
    fn screen(&self) -> Screen {
        match (self.tab, self.page, &self.run) {
            (Tab::Home, _, Some(id)) => Screen::Run(id.clone()),
            (Tab::Home, _, None) => Screen::Home,
            (Tab::Agents, _, _) => Screen::Agents,
            (Tab::More, Some(p), _) => Screen::Page(p),
            (Tab::More, None, _) => Screen::More,
        }
    }

    /// Puts the state that decides what a screen shows to `s`, and returns what was there.
    fn show_as(&mut self, s: &Screen) -> (Tab, Option<Page>, Option<String>, f32, Pull, bool) {
        let saved = (self.tab, self.page, self.run.clone(), self.scroll, self.pull, self.still);
        match s {
            Screen::Home => (self.tab, self.run) = (Tab::Home, None),
            Screen::Run(id) => (self.tab, self.run) = (Tab::Home, Some(id.clone())),
            Screen::Agents => self.tab = Tab::Agents,
            Screen::More => (self.tab, self.page) = (Tab::More, None),
            Screen::Page(p) => (self.tab, self.page) = (Tab::More, Some(*p)),
        }
        self.still = true;
        saved
    }

    fn restore(&mut self, saved: (Tab, Option<Page>, Option<String>, f32, Pull, bool)) {
        (self.tab, self.page, self.run, self.scroll, self.pull, self.still) = saved;
    }

    /// Remembers where `anchor` is drawn this frame (only for the screen as it really sits, not one being
    /// scaled inside a transition).
    fn anchor(&mut self, anchor: Anchor, rect: Rect, radius: f32, fill: Color32, title: Option<(Pos2, f32)>, time: f64) {
        if !self.still && !self.scaled {
            self.anchors.insert(anchor, Spot { shape: morph::Shape::new(rect, radius), fill, at: time, title });
        }
    }

    /// The tap that changes the screen names what the next screen grows out of.
    fn hint(&mut self, anchor: Anchor, rect: Rect, radius: f32, fill: Color32, time: f64) {
        self.anchors.insert(anchor.clone(), Spot { shape: morph::Shape::new(rect, radius), fill, at: time, title: None });
        self.nav_hint = Some(anchor);
    }

    /// Where an anchor sat in the last moments, if it is still on screen.
    fn spot(&self, anchor: &Anchor, time: f64) -> Option<Spot> {
        self.anchors.get(anchor).filter(|s| time - s.at < 0.35 && s.shape.rect.is_positive()).copied()
    }

    /// The shape a transition grows out of: its hint, else the screen's own anchor, else a card-sized shape in
    /// the middle of `full`.
    /// A run's goal flying between the card it was opened from and the bar: only out of a card that was on Home
    /// when the run opened (a run opened another way, or from another tab, never borrows a stale card). The
    /// run's id, and where the card's title sat and its size.
    fn flying_goal(&self, n: &Nav<Screen>) -> Option<(String, (Pos2, f32))> {
        if n.sweep || n.base != Screen::Home {
            return None;
        }
        let Screen::Run(id) = &n.top else { return None };
        let spot = self.anchors.get(&Anchor::Run(id.clone())).filter(|s| s.at >= n.at - 0.35)?;
        Some((id.clone(), spot.title?))
    }

    fn origin(&self, hint: Option<&Anchor>, own: Anchor, full: Rect, time: f64) -> Spot {
        hint.and_then(|h| self.spot(h, time)).or_else(|| self.spot(&own, time)).unwrap_or(Spot {
            shape: morph::Shape::new(Rect::from_center_size(full.center(), full.size() * vec2(0.8, 0.4)), R_SHEET),
            fill: SURFACE,
            at: time,
            title: None,
        })
    }

    /// Follows the state with the main area's screen: a change starts a transition (out of the anchor that
    /// opened it, or back into it), a change back mid-way turns the transition around from where it is.
    fn follow_nav(&mut self, time: f64) {
        let cur = self.screen();
        if let Some(nav) = &mut self.nav {
            if cur == nav.top {
                nav.drive.set(1.0);
            } else if cur == nav.base {
                nav.drive.set(0.0);
            } else {
                // somewhere else altogether: start over from where this one was heading
                self.shown = nav.heading().clone();
                self.nav = None;
            }
        }
        if self.nav.is_none() && cur != self.shown {
            let old = std::mem::replace(&mut self.shown, cur.clone());
            let sweep = old.tab() != cur.tab();
            let back = !sweep && cur.depth() < old.depth();
            self.nav = Some(Nav::new(old, cur, back, self.nav_hint.take(), sweep, time));
            // a tab sweeps in whole: its entrances do not replay under the front (they would show it half there)
            self.screen_changed(time, back || sweep);
        }
        self.nav_hint = None;
        if let Some(nav) = &mut self.nav {
            let t = nav.step(time);
            if !nav.drive.moving() {
                self.shown = if t >= 1.0 { nav.top.clone() } else { nav.base.clone() };
                self.nav = None;
            }
        }
    }

    /// The same one level up, between the pair screen and the paired app.
    fn follow_root(&mut self, pairing: bool, time: f64) {
        let cur = if pairing { Root::Pair } else { Root::Main };
        if let Some(nav) = &mut self.root_nav {
            if cur == nav.top {
                nav.drive.set(1.0);
            } else {
                nav.drive.set(0.0);
            }
        } else if cur != self.root_shown {
            let paired_now = cur == Root::Main && matches!(self.pair, PairState::Success(_));
            // the pair screen grows out of the row that opened it and shrinks back into it; a finished pairing
            // grows the app out of the pairing tile instead
            let back = cur == Root::Main && !paired_now;
            let hint = if paired_now { Anchor::Tile } else { Anchor::PairRow };
            self.root_nav = Some(Nav::new(self.root_shown, cur, back, Some(hint), false, time));
            self.root_shown = cur;
            if let Some(nav) = self.nav.take() {
                self.shown = nav.heading().clone();
            }
            if cur == Root::Main && !back {
                self.shown = self.screen(); // a fresh start: Home, no transition of its own inside this one
            }
            self.screen_changed(time, back);
        }
        if let Some(nav) = &mut self.root_nav {
            let t = nav.step(time);
            if !nav.drive.moving() {
                self.root_shown = if t >= 1.0 { nav.top } else { nav.base };
                self.root_nav = None;
            }
        }
    }

    fn screen_changed(&mut self, time: f64, back: bool) {
        self.nav_at = time;
        if !back {
            self.entered = time;
        }
        self.scroll = 0.0;
        self.pull = Pull::default();
        // Settings opens on the desktop in use: an edit left there unsaved is gone
        (self.edit_host, self.edit_port, self.edit_token) = (self.host.clone(), self.port.clone(), self.token.clone());
    }

    /// The background for the moment: each screen's own, blended through every transition in flight.
    fn backdrop(&self, time: f64, pairing: bool) -> backdrop::Backdrop {
        use backdrop::Backdrop as B;
        let ok = match self.pair {
            PairState::Success(t) => motion::tween(time, t, 0.5),
            _ => 0.0,
        };
        let pair = B::PAIR.lerp(&B::PAIRED, ok).lerp(&B::SCAN, self.scan.value());
        let d = self.drift as f32;
        let drift = [vec2((d * 0.21).sin() * 0.08, (d * 0.17).cos() * 0.045), vec2((d * 0.15).cos() * 0.09, (d * 0.19).sin() * 0.05)];
        let of = |s: &Screen| if *s == Screen::Home { s.backdrop().drifted(drift) } else { s.backdrop() };
        let main = match &self.nav {
            Some(n) => of(&n.base).lerp(&of(&n.top), n.eased()),
            None => of(&self.shown),
        };
        let side = |r: Root| if r == Root::Pair { pair } else { main };
        match &self.root_nav {
            Some(n) => side(n.base).lerp(&side(n.top), n.drive.value()),
            None => side(if pairing { Root::Pair } else { Root::Main }),
        }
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

    /// Settings › Save and reconnect: the edited address, port and token become the desktop in use.
    fn save_settings(&mut self, ctx: &egui::Context, time: f64) {
        (self.host, self.port, self.token) = (self.edit_host.trim().into(), self.edit_port.trim().into(), self.edit_token.trim().into());
        (self.edit_host, self.edit_port, self.edit_token) = (self.host.clone(), self.port.clone(), self.token.clone());
        self.connect(ctx);
        self.say("Reconnecting", WARN, time, 2.5);
    }

    fn act(&mut self, ctx: &egui::Context, body: serde_json::Value) {
        if self.link.is_some() {
            self.busy = true;
            self.last_op = body["op"].as_str().unwrap_or_default().into();
            api::spawn_action(self.base(), self.token.trim().into(), body, self.actions.0.clone(), ctx.clone());
        }
    }

    fn refresh_usage(&mut self, ctx: &egui::Context) {
        let refreshing = self.snap.as_ref().is_some_and(|s| s.refreshing);
        if matches!(self.conn, Conn::Down(_)) {
            self.connect(ctx);
        } else if !refreshing && !self.busy {
            self.act(ctx, serde_json::json!({ "op": "refresh" }));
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

    /// Opens a run as the Home chat, from anywhere; closes whatever floats over it.
    fn open_run(&mut self, id: &str) {
        (self.tab, self.run, self.page, self.sheet, self.drawer) = (Tab::Home, Some(id.into()), None, None, false);
    }

    /// A fresh Home with the composer focused.
    fn new_run(&mut self) {
        (self.tab, self.run, self.page, self.sheet, self.drawer, self.focus) = (Tab::Home, None, None, None, false, true);
    }

    fn open_sheet(&mut self, sheet: Sheet) {
        android::haptic(android::Haptic::Select);
        self.sheet_last = Some(sheet.clone());
        self.sheet = Some(sheet);
    }

    /// The sheet's main button: run its action and close it.
    fn confirm_sheet(&mut self, ctx: &egui::Context) {
        let Some(sheet) = self.sheet.take() else { return };
        let (op, id) = match &sheet {
            Sheet::Cancel(id) => ("cancel", id),
            Sheet::Merge(id) => ("merge", id),
            Sheet::Prompts => return,
        };
        self.act(ctx, serde_json::json!({ "op": op, "run": id }));
    }

    /// One step back: the drawer, else the sheet, else a More page, else the open run, else to Home. Returns
    /// false on Home with nothing open: there Back belongs to Android, which puts the app in the background.
    fn back(&mut self) -> bool {
        if self.swipe.is_some() || self.drawer {
            (self.drawer, self.swipe) = (false, None);
        } else if self.sheet.is_some() {
            self.sheet = None;
        } else if self.tab == Tab::More && self.page.is_some() {
            self.page = None;
        } else if self.tab == Tab::Home && self.run.is_some() {
            self.run = None;
        } else if self.tab != Tab::Home {
            self.tab = Tab::Home;
        } else {
            return false;
        }
        true
    }

    fn say(&mut self, msg: &str, color: Color32, now: f64, secs: f64) {
        self.toast = Some(Toast { msg: msg.into(), color, at: now, until: now + secs });
    }

    fn live(&self) -> bool {
        matches!(self.conn, Conn::Live)
    }

    /// The connection-lost banner, everywhere except screens that show the offline state themselves.
    fn shows_banner(&self) -> bool {
        let offline_screen = self.snap.is_none() && (self.tab == Tab::Agents || (self.tab == Tab::Home && self.run.is_some()));
        self.down().is_some() && !offline_screen
    }

    fn down(&self) -> Option<&str> {
        match &self.conn {
            Conn::Down(why) => Some(why),
            _ => None,
        }
    }

    fn drain(&mut self, now: f64) {
        let mut msgs: Vec<Msg> = self.actions.1.try_iter().collect();
        if let Some((_, rx)) = &self.link {
            msgs.extend(rx.try_iter());
        }
        let mut toast = None;
        let mut open = None;
        for msg in msgs {
            let msg = match msg {
                Msg::Fresh(slot) => match slot.lock().ok().and_then(|mut s| s.take()) {
                    Some(s) => Msg::Live(s),
                    None => continue,
                },
                other => other,
            };
            match msg {
                Msg::Fresh(_) => {}
                Msg::Live(s) => {
                    if let (Some(prev), Some(first)) = (&self.await_new, s.runs.first())
                        && &first.id != prev
                    {
                        open = Some(first.id.clone());
                    }
                    self.snap = Some(*s);
                    self.conn = Conn::Live;
                }
                Msg::Down(why) => self.conn = Conn::Down(why),
                Msg::Ping => {}
                Msg::Done(r) => {
                    self.busy = false;
                    toast = Some(match r {
                        Ok(()) => {
                            if self.clear_goal {
                                self.goal.clear();
                            }
                            android::haptic(android::Haptic::Confirm);
                            (done_message(&self.last_op).to_string(), OK, 2.5)
                        }
                        Err(e) => {
                            self.await_new = None;
                            android::haptic(android::Haptic::Reject);
                            (e, ERR, 6.0)
                        }
                    });
                    self.clear_goal = false;
                }
            }
        }
        if let Some(id) = open {
            self.await_new = None;
            self.nav_hint = Some(Anchor::Composer);
            self.open_run(&id);
        }
        if let Some((msg, color, secs)) = toast {
            self.say(&msg, color, now, secs);
        }
    }
}

/// What a finished action says in its toast.
fn done_message(op: &str) -> &'static str {
    match op {
        "start" => "Run started",
        "pause" => "Paused",
        "resume" => "Resumed",
        "cancel" => "Run cancelled",
        "merge" => "Merged",
        "refresh" => "Refreshing usage",
        _ => "Done",
    }
}

/// Where a released drawer goes: a flick decides (`velocity` in drawer widths per second), else the halfway mark.
fn settle(progress: f32, velocity: f32) -> bool {
    if velocity > 0.8 {
        true
    } else if velocity < -0.8 {
        false
    } else {
        progress > 0.5
    }
}

impl eframe::App for App {
    fn ui(&mut self, ui: &mut Ui, _frame: &mut eframe::Frame) {
        let ctx = ui.ctx().clone();
        #[cfg(debug_assertions)]
        devshot::tick(&ctx);
        #[cfg(debug_assertions)]
        devshot::act(self, &ctx);
        if self.fit_zoom {
            fit_zoom(&ctx);
        }
        ime::begin_frame(&ctx);
        #[cfg(target_os = "android")]
        {
            self.gesture_left = android::back_gesture_left(&ctx);
        }
        let time = ctx.input(|i| i.time);
        let first = self.splash.is_none();
        let splash = *self.splash.get_or_insert(time);
        (self.ambient, self.live_fx, self.halo_idle) = (false, false, false);
        if let Some(link) = android::take_link() {
            self.on_link(&ctx, &link, time);
        }
        self.drain(time);
        if let Some(res) = self.pair_rx.as_ref().and_then(|rx| rx.try_recv().ok()) {
            self.pair_rx = None;
            self.on_pair(&ctx, res, time);
        }
        if self.toast.as_ref().is_some_and(|t| t.until + 0.3 < time) {
            self.toast = None;
        }
        let now = now_ms();
        let (top, bottom) = insets(&ctx);
        let mut timer = false;
        let pairing = self.pairing_screen(time);
        if first {
            // the first screen is simply there (the splash hands over to it)
            (self.shown, self.root_shown) = (self.screen(), if pairing { Root::Pair } else { Root::Main });
        }

        // Android's Back (the button, and the edge swipe, which Android turns into the same key) arrives as
        // BrowserBack: winit marks it handled, so it is ours to act on, and with nothing left to close the app hands
        // itself to Android (to the background). A keyboard shown for a field takes the first Back itself and never
        // sends it here. A desktop keyboard's Escape steps back too, unless it only leaves a text field.
        let typing = ctx.memory(|m| m.focused().is_some());
        let system_back = ctx.input(|i| i.key_pressed(Key::BrowserBack));
        let back = system_back || ctx.input(|i| i.key_pressed(Key::Escape) && !typing);
        let mut handled = true;
        if back && self.scanner.is_some() {
            self.close_scanner(); // the scanner is the top layer: Back closes it and nothing else
        } else if pairing {
            if back && self.paired && self.pair_open {
                self.cancel_pair(); // as the pair screen's Cancel
            } else if back {
                handled = false; // the first screen of an unpaired app
            }
            self.sheet = None;
        } else {
            if back {
                handled = self.back();
            }
            self.gestures(&ctx, time);
        }
        if system_back && !handled {
            self.went_background += 1;
            android::to_background();
        }
        let pairing = self.pairing_screen(time);

        // every transition steps once, before anything is drawn, so all layers read the same progress
        self.scan.step(time);
        self.follow_root(pairing, time);
        if !pairing {
            self.follow_nav(time);
        }

        // the backdrop drifts for a few seconds after a screen opens and while something works, then holds still
        // so an idle phone can sleep (it would otherwise wake about 11 times a second for as long as it is open)
        let working_now = self.live() && self.snap.as_ref().is_some_and(|s| s.runs.iter().any(|r| working(&r.status)));
        self.drift_on = !motion::reduced() && (time < self.nav_at.max(splash + 0.55) + DRIFT_FOR || working_now);
        if self.drift_on {
            self.drift += (time - self.drift_last).clamp(0.0, 0.1);
        }
        self.drift_last = time;

        // once the scanner covers the screen, the screen under it is not drawn (or swiped) at all
        let covered = self.scanner.is_some() && self.scan.settled_at(1.0);
        let ground = self.backdrop(time, pairing);
        self.toast_floor = None;
        egui::CentralPanel::default().frame(Frame::new()).show(ui, |ui| {
            ground.paint(ui.painter(), ui.max_rect());
            if !covered {
                timer = self.roots(ui, &ctx, top, bottom, now, time, pairing, &ground);
            }
        });
        if !covered && !pairing {
            self.drawer_ui(&ctx, top, bottom, time);
            self.sheet_ui(&ctx, bottom, time);
        }
        let scan_wake = self.scanner_ui(&ctx, top, bottom, time);
        if !motion::reduced() && time < splash + SPLASH {
            self.splash_ui(&ctx, time - splash, &ground);
        }
        self.toast_ui(&ctx, top, time);

        // repaint only for new data (the stream thread wakes us), timers, toasts and animations;
        // live effects tick at ~30 fps, the pair screen's halo at ~24 fps, the ambient backdrop and live dots at ~11 fps
        let refreshing = self.snap.as_ref().is_some_and(|s| s.refreshing);
        if motion::take_busy() {
            ctx.request_repaint();
        } else if (refreshing || self.live_fx) && !motion::reduced() {
            ctx.request_repaint_after(Duration::from_millis(33));
        } else if self.halo_idle && !motion::reduced() {
            ctx.request_repaint_after(Duration::from_millis(HALO_MS));
        } else if self.ambient && !motion::reduced() {
            ctx.request_repaint_after(Duration::from_millis(90));
        } else if timer {
            ctx.request_repaint_after(Duration::from_secs(1));
        } else if let PairState::Success(t) = self.pair
            && time < t + PAIRED_HOLD
        {
            ctx.request_repaint_after(Duration::from_secs_f64((t + PAIRED_HOLD - time).max(0.016))); // then Home
        } else if let Some(t) = &self.toast {
            ctx.request_repaint_after(Duration::from_secs_f64((t.until - time).max(0.05)));
        } else {
            ctx.request_repaint_after(Duration::from_secs(30)); // keeps "ago" labels and the greeting fresh
        }
        if let Some(secs) = scan_wake {
            ctx.request_repaint_after(Duration::from_secs_f64(secs.max(0.016))); // the scanner's message times out
        }
        // the keyboard's field follows the focus; egui is never let ask NativeActivity for a keyboard of its own
        let ime_cmds = ime::end_frame(&ctx);
        #[cfg(target_os = "android")]
        ime_cmds.into_iter().for_each(android::ime);
        #[cfg(not(target_os = "android"))]
        drop(ime_cmds);
    }

    fn save(&mut self, storage: &mut dyn eframe::Storage) {
        let s = Saved { host: self.host.clone(), port: self.port.clone(), token: self.token.clone() };
        eframe::set_value(storage, eframe::APP_KEY, &s);
    }
}

// ---------------------------------------------------------------- layout and chrome

impl App {
    /// The pair screen or the paired app, or, while one grows out of the other, both: the one underneath, then
    /// the other inside a container that grows out of the row or tile that opened it.
    #[allow(clippy::too_many_arguments)]
    fn roots(&mut self, ui: &mut Ui, ctx: &egui::Context, top: f32, bottom: f32, now: f64, time: f64, pairing: bool, ground: &backdrop::Backdrop) -> bool {
        let full = ui.max_rect();
        let cur = if pairing { Root::Pair } else { Root::Main };
        let Some(nav) = self.root_nav.clone() else {
            return self.draw_root(ui, ctx, cur, true, top, bottom, now, time, None, ground);
        };
        let t = nav.drive.value();
        let mut timer = self.draw_root(ui, ctx, nav.base, nav.base == cur, top, bottom, now, time, None, ground);
        if nav.base != cur {
            block(ui, full, "root-base-block");
        }
        // the screen being left blends into the background as the other grows over it
        sink(ui.painter(), ground, full, nav.leave.base);
        let own = if nav.top == Root::Pair { Anchor::PairRow } else { Anchor::Tile };
        let from = self.origin(nav.hint.as_ref(), own, full, time);
        let grow = morph::Grow::new(from.shape, morph::Shape::new(full, 0.0));
        self.last_grow = Some(grow);
        grow.fill(ui.painter(), t, from.fill, |q| ground.at(full, q));
        let veil = Veil { k: nav.leave.top, from: from.fill, ground: *ground, full };
        timer |= self.draw_root(ui, ctx, nav.top, nav.top == cur, top, bottom, now, time, Some(Mask::Grow(grow, t, Some(veil))), ground);
        if nav.top != cur {
            block(ui, grow.at(t).rect, "root-top-block");
        } else if displaced(grow.content(t), full) {
            // still growing: its controls are hit where they will land, not where they are drawn
            block(ui, full, "root-top-moving");
        }
        // a finished pairing: the green check rides the growing app to its middle, undrawing as it goes
        if nav.top == Root::Main && nav.base == Root::Pair && matches!(self.pair, PairState::Success(_)) {
            let shape = grow.at(t);
            let c = shape.rect.center();
            let r = from.shape.rect.width() * 0.56 * (1.0 - t) + 26.0 * t;
            let left = 1.0 - motion::ease_in_out(t / 0.8);
            let p = ui.painter();
            let pts = paint::arc_points(c, r, -std::f32::consts::FRAC_PI_2, left * std::f32::consts::TAU);
            paint::round_line(p, &pts, Stroke::new(3.0, OK.lerp_to_gamma(ACCENT, t)));
            screens::check(p, c, r, left, OK.lerp_to_gamma(ACCENT, t));
        }
        timer
    }

    #[allow(clippy::too_many_arguments)]
    fn draw_root(&mut self, ui: &mut Ui, ctx: &egui::Context, r: Root, current: bool, top: f32, bottom: f32, now: f64, time: f64, mask: Option<Mask>, ground: &backdrop::Backdrop) -> bool {
        let full = ui.max_rect();
        let mut timer = false;
        let (still, scaled) = (self.still, self.scaled);
        (self.still, self.scaled) = (still || !current, scaled || matches!(mask, Some(Mask::Grow(..))));
        layer(ui, ("root", r as u8), full, mask, |ui| match r {
            Root::Pair => self.pair(ui, ctx, top, time),
            Root::Main => timer = self.main_ui(ui, ctx, top, bottom, now, time, !current, ground),
        });
        (self.still, self.scaled) = (still, scaled);
        timer
    }

    /// Where the floating chrome sits for screen `s`, and the room it leaves the screen's list.
    fn layout(&self, s: &Screen, full: Rect, top: f32, bottom: f32, banner: f32) -> Lay {
        // a tall bottom inset means the soft keyboard is up: hide the tabs, keep the composer above it
        let keyboard = bottom > 120.0;
        let home = s.is_home();
        let bar_bottom = full.top() + top + BAR_H;
        let tabs_top = if keyboard { full.bottom() - bottom } else { full.bottom() - bottom.max(10.0) - 10.0 - TAB_H };
        let composer_bottom = if keyboard { full.bottom() - bottom - 8.0 } else { tabs_top - 10.0 };
        let suggest = *s == Screen::Home && self.goal.is_empty() && !keyboard && full.height() > 560.0;
        let composer_top = composer_bottom - if home { self.composer_h } else { 0.0 };
        let content_bottom = composer_top - if suggest { SUGGEST_H + 10.0 } else { 0.0 };
        Lay {
            pad: Pad { top: bar_bottom - full.top() + 4.0 + 60.0 * banner, bottom: full.bottom() - content_bottom + 16.0 },
            bar: Rect::from_min_max(full.min, pos2(full.right(), bar_bottom)),
            tabs: Rect::from_min_max(pos2(full.left(), tabs_top), pos2(full.right(), tabs_top + TAB_H)),
            composer: Rect::from_min_max(pos2(full.left() + 12.0, composer_top), pos2(full.right() - 12.0, composer_bottom)),
            suggest: suggest.then(|| Rect::from_min_max(pos2(full.left(), composer_top - 10.0 - SUGGEST_H), pos2(full.right(), composer_top - 10.0))),
            fade_top: if home { content_bottom - 28.0 } else { tabs_top - 28.0 },
            keyboard,
        }
    }

    /// The paired app: the current screen scrolls under a top bar, a floating composer (Home) and a floating tab
    /// bar, all drawn over it in the same layer so they win the taps. A screen change draws both screens: the
    /// one underneath, then the other inside a container growing out of (or shrinking back into) the card, row
    /// or tab that opened it. `frozen`: drawn under the pair screen, as it was when that opened.
    #[allow(clippy::too_many_arguments)]
    fn main_ui(&mut self, ui: &mut Ui, ctx: &egui::Context, top: f32, bottom: f32, now: f64, time: f64, frozen: bool, ground: &backdrop::Backdrop) -> bool {
        let full = ui.max_rect();
        let saved = frozen.then(|| {
            let shown = self.shown.clone();
            self.show_as(&shown)
        });
        let cur = self.screen();
        if !frozen {
            self.banner_m.set(self.shows_banner() as u8 as f32);
            if let Some(why) = self.down() {
                self.banner_why = why.to_string();
            }
        }
        let banner = self.banner_m.step(time);
        let nav = if frozen { None } else { self.nav.clone() };
        // Home and an open run share the composer: between the two it stays put as chrome; to or from another
        // tab it belongs to the Home side and moves with it
        let shared = match &nav {
            Some(n) => n.base.is_home() && n.top.is_home(),
            None => cur.is_home(),
        };
        let mut timer = false;
        let lay = self.layout(&cur, full, top, bottom, banner);
        // the screen whose bar shows: one title at a time, never two overlapping or one half cut
        let mut bar_screen = cur.clone();
        // how much of that bar's own title and buttons shows (0..1), and the screen whose bar it hands over to or
        // takes over from: the old ones leave before the bar changes and the new ones come in after, never cut
        let mut bar_k = 1.0;
        let mut bar_other: Option<Screen> = None;
        // a tab sweep's front: where it is, how far it has come, and the x of the tab it rises from
        let mut front: Option<(f32, f32, f32)> = None;
        match &nav {
            None => timer |= self.draw_screen(ui, ctx, &cur, true, top, bottom, now, time, banner, None, !shared, ground),
            Some(n) if n.sweep => {
                // the old screen stays as it is; the new one, whole and at its own size, is uncovered by a front
                // rising from the tab bar, over an opaque ground (the blended background) of its own
                let e = n.eased();
                timer |= self.draw_screen(ui, ctx, &n.base, n.base == cur, top, bottom, now, time, banner, None, !shared, ground);
                if n.base != cur {
                    block(ui, full, "nav-base-block");
                }
                let start = self.layout(&n.top, full, top, bottom, banner).tabs.center().y;
                let y = sweep_front(full, start, e);
                let clip = Rect::from_min_max(pos2(full.left(), y), full.max);
                if clip.height() > 0.0 {
                    ground.paint(&ui.painter().with_clip_rect(clip.intersect(ui.clip_rect())), full);
                    timer |= self.draw_screen(ui, ctx, &n.top, n.top == cur, top, bottom, now, time, banner, Some(Mask::Clip(clip)), !shared, ground);
                    if n.top != cur {
                        block(ui, clip, "nav-top-block");
                    }
                }
                let x = self.anchors.get(&Anchor::Tab(n.heading().tab())).map_or(full.center().x, |s| s.shape.rect.center().x);
                front = Some((y, e, x));
                // the bar changes as the front reaches it: from then on the whole screen under it is the new one
                // (the front's light then passes over the new title)
                let (yb, span) = (lay.bar.bottom(), (lay.bar.bottom() - full.top()).max(1.0));
                (bar_screen, bar_other, bar_k) = if y > yb {
                    // the old bar leaves over about five frames, before the front gets near it (a front this
                    // fast would otherwise take it in two)
                    (n.base.clone(), Some(n.top.clone()), smooth(yb, yb + 90.0, y).min(1.0 - smooth(0.18, 0.48, n.drive.value())))
                } else {
                    (n.top.clone(), Some(n.base.clone()), smooth(0.0, 0.6, (yb - y) / span))
                };
                if !n.drive.moving() {
                    bar_k = 1.0;
                }
            }
            Some(n) => {
                let t = n.drive.value();
                timer |= self.draw_screen(ui, ctx, &n.base, n.base == cur, top, bottom, now, time, banner, None, !shared, ground);
                if n.base != cur {
                    block(ui, full, "nav-base-block");
                }
                // the screen being left blends into the background as the new one grows over it, so none of it
                // (a large title, the card above) stays beside the container once that owns the screen
                sink(ui.painter(), ground, full, n.leave.base);
                let from = self.origin(n.hint.as_ref(), n.top.anchor(), full, time);
                // the page or run grows with its first rows (just under the bar) held at the container's top
                let lead = self.layout(&n.top, full, top, bottom, banner).pad.top;
                // a run out of its card keeps room over its rows for the card's title, which rides up with it
                let head = self.flying_goal(n).map_or(0.0, |(_, (at, size))| (at.y - from.shape.rect.top() + size * 1.4 + 8.0).max(0.0));
                let grow = morph::Grow::new(from.shape, morph::Shape::new(full, 0.0)).pinned(lead).headed(head);
                self.last_grow = Some(grow);
                // shrinking back with its content gone, the container lets the card it stands in for come through
                // as it lands
                let hole = n.leave.top * (1.0 - smooth(0.0, 0.12, t));
                grow.fill_open(ui.painter(), t, from.fill, |q| ground.at(full, q), hole);
                let veil = Veil { k: n.leave.top, from: from.fill, ground: *ground, full };
                timer |= self.draw_screen(ui, ctx, &n.top, n.top == cur, top, bottom, now, time, banner, Some(Mask::Grow(grow, t, Some(veil))), !shared, ground);
                if n.top != cur {
                    block(ui, grow.at(t).rect, "nav-top-block");
                } else if displaced(grow.content(t), full) {
                    // still growing: its controls are hit where they will land, not where they are drawn (the
                    // chrome drawn after this stays tappable)
                    block(ui, full, "nav-top-moving");
                }
                // the bar changes half way
                (bar_screen, bar_other) = if t >= 0.5 { (n.top.clone(), Some(n.base.clone())) } else { (n.base.clone(), Some(n.top.clone())) };
                bar_k = smooth(0.0, 0.2, (t - 0.5).abs());
            }
        }

        if !frozen {
            // toasts float just above the bottom chrome, clear of the bar and of the first rows under it
            self.toast_floor = Some(if lay.keyboard || cur.is_home() { lay.composer.top() } else { lay.tabs.top() });
        }
        if shared && cur.is_home() {
            self.composer(ui, ctx, lay.composer, time);
        }
        if let Some((y, _, _)) = front
            && y < lay.bar.bottom()
        {
            // the front is in the bar: what is left of the old screen up there goes under the new screen's bar
            // (Home's bar is bare)
            let rest = Rect::from_min_max(full.min, pos2(full.right(), y));
            ground.paint(&ui.painter().with_clip_rect(rest.intersect(ui.clip_rect())), full);
        }
        ui.scope_builder(UiBuilder::new().max_rect(full).id_salt("top-bar"), |ui| {
            self.top_bar(ui, ctx, lay.bar, top, &bar_screen, (bar_k, bar_other.as_ref()), time, ground, nav.as_ref());
        });
        if let Some((y, e, x)) = front {
            paint::sweep_front(ui.painter(), full.x_range(), y, x, e);
        }
        if banner > 0.0 {
            self.banner(ui, ctx, Rect::from_min_size(pos2(full.left() + 16.0, lay.bar.bottom() + 4.0), vec2(full.width() - 32.0, 52.0)), banner);
        }
        if !lay.keyboard {
            self.tab_bar(ui, lay.tabs, time);
        }
        if let Some(saved) = saved {
            self.restore(saved);
        }
        timer
    }

    /// One screen of the paired app, with Home's own chrome (the suggestions, and the composer when `home_chrome`)
    /// when it is Home. `current`: the screen the state says; any other is drawn as it was, under or inside a
    /// transition. `grow`: drawn inside a container at that progress.
    #[allow(clippy::too_many_arguments)]
    fn draw_screen(&mut self, ui: &mut Ui, ctx: &egui::Context, s: &Screen, current: bool, top: f32, bottom: f32, now: f64, time: f64, banner: f32, mask: Option<Mask>, home_chrome: bool, ground: &backdrop::Backdrop) -> bool {
        let full = ui.max_rect();
        let saved = (!current).then(|| self.show_as(s));
        let scaled = self.scaled;
        self.scaled |= matches!(mask, Some(Mask::Grow(..)));
        let lay = self.layout(s, full, top, bottom, banner);
        let content = Rect::from_min_max(pos2(full.left() + GUTTER, full.top()), pos2(full.right() - GUTTER, full.bottom()));
        let mut timer = false;
        layer(ui, ("screen", format!("{s:?}")), full, mask, |ui| {
            if *s == Screen::Home {
                arcs(ui.painter(), full, self.drift);
                self.ambient |= self.drift_on;
            }
            ui.scope_builder(UiBuilder::new().max_rect(content).id_salt("content"), |ui| {
                timer = match self.tab {
                    Tab::Home => self.home(ui, ctx, now, time, lay.pad),
                    Tab::Agents => {
                        self.agents(ui, ctx, time, lay.pad);
                        false
                    }
                    Tab::More => self.more(ui, ctx, now, time, lay.pad),
                };
            });
            // the list dissolves into the bottom chrome through a fade painted over it, under this screen's own
            // suggestions and composer (painted after, they always sit on top of it)
            let fade = Rect::from_min_max(pos2(full.left(), lay.fade_top), full.max);
            paint::fill_outline(ui.painter(), &paint::rounded_outline(fade, [0.0; 4]), |q| {
                let t = ((q.y - fade.top()) / 36.0).clamp(0.0, 1.0);
                ground.at(full, q).gamma_multiply(0.97 * t)
            });
            if let Some(r) = lay.suggest {
                self.suggestions(ui, r, time);
            }
            if home_chrome && s.is_home() {
                self.composer(ui, ctx, lay.composer, time);
            }
        });
        self.scaled = scaled;
        if let Some(saved) = saved {
            self.restore(saved);
        }
        timer
    }

    /// The top bar of screen `shown`: menu or back, the title (for Home the repo and the connection, for a run its
    /// goal) and an action. During a screen change it shows one screen's bar at a time (the caller switches it
    /// as a sweep's front passes it, or half way through a grow), so two titles never overlap and none is ever
    /// cut; a run's goal travels up from the card it was opened from.
    #[allow(clippy::too_many_arguments)]
    fn top_bar(&mut self, ui: &mut Ui, ctx: &egui::Context, rect: Rect, top: f32, shown: &Screen, hand: (f32, Option<&Screen>), time: f64, ground: &backdrop::Backdrop, nav: Option<&Nav<Screen>>) {
        // `hand`: how much of this bar's own title and buttons shows, and the screen it hands over to (or takes
        // over from); a button the two bars share stays put
        // the list dissolves into it through a short fade; a hairline appears once the list scrolls under
        let bare = *shown == Screen::Home;
        let scrolled = if *shown == self.screen() { (self.scroll / 12.0).clamp(0.0, 1.0) } else { 0.0 };
        let p = ui.painter().clone();
        let full = ui.max_rect();
        if !bare {
            // egui has no backdrop blur, and see-through text under the title reads as a glitch,
            // so the material is opaque and the translucency lives in the fade below it
            paint::fill_outline(&p, &paint::rounded_outline(rect, [0.0; 4]), |q| ground.at(full, q));
            let fade = Rect::from_min_size(rect.left_bottom(), vec2(rect.width(), 20.0));
            paint::fill_outline(&p, &paint::rounded_outline(fade, [0.0; 4]), |q| ground.at(full, q).gamma_multiply((1.0 - (q.y - fade.top()) / 20.0).clamp(0.0, 1.0)));
            p.hline(rect.x_range(), rect.bottom(), Stroke::new(1.0, LINE.gamma_multiply(scrolled)));
        }
        let _ = ui.interact(rect, Id::unique("top-bar-blocker"), Sense::click()); // taps never fall through to the list
        let row = Rect::from_min_max(pos2(rect.left() + 8.0, rect.top() + top + 6.0), pos2(rect.right() - 8.0, rect.bottom() - 6.0));
        let left = Rect::from_center_size(pos2(row.left() + TAP / 2.0, row.center().y), vec2(TAP, TAP));
        let right = Rect::from_center_size(pos2(row.right() - TAP / 2.0, row.center().y), vec2(TAP, TAP));
        let (k, other) = hand;
        // which button each side shows: a button both bars have stays whole; one that changes shrinks away and
        // the new one grows in (a small piece, so a short fade goes with it)
        let left_of = |s: &Screen| matches!(s, Screen::Page(_));
        let right_of = |s: &Screen| match s {
            Screen::Home | Screen::Run(_) => 1,
            Screen::Agents => 2,
            _ => 0,
        };
        let lk = if other.is_some_and(|o| left_of(o) != left_of(shown)) { k } else { 1.0 };
        let rk = if other.is_some_and(|o| right_of(o) != right_of(shown)) { k } else { 1.0 };
        let leaving = |ui: &mut Ui, at: Rect, kk: f32, add: &mut dyn FnMut(&mut Ui, Rect)| {
            if kk <= 0.01 {
                return;
            }
            ui.scope(|ui| {
                ui.multiply_opacity(kk);
                add(ui, Rect::from_center_size(at.center(), at.size() * (0.6 + 0.4 * kk)));
            });
        };
        if matches!(shown, Screen::Page(_)) {
            leaving(ui, left, lk, &mut |ui, r| {
                if tapped(&widgets::icon_button(ui, r, "back", Icon::Back, TEXT)) {
                    self.page = None;
                }
            });
        } else {
            leaving(ui, left, lk, &mut |ui, r| {
                if tapped(&widgets::icon_button(ui, r, "menu", Icon::Menu, TEXT)) {
                    self.drawer = true;
                    ctx.memory_mut(|m| m.surrender_focus(Id::unique(COMPOSER)));
                }
            });
        }
        let title_w = row.width() - 2.0 * TAP - 16.0;
        let band = Rect::from_min_max(pos2(left.right(), row.top()), pos2(right.left(), row.bottom()));
        // a run's goal flying between the card it was opened from and the header: only out of a card that was on
        // Home when the run opened (a run opened another way, or another tab, never borrows a stale card)
        let flying = nav.and_then(|n| self.flying_goal(n).map(|(id, t)| (id, t, n.drive.value())));
        // Home's title, under a goal setting off: it leaves over about five frames from the tap (the spring
        // would take it in two), and comes back as the goal lands in its card
        let home_k = nav.map_or(1.0, |n| {
            if n.drive.target() >= 0.5 { 1.0 - smooth(0.0, 0.085, (time - n.at) as f32) } else { 1.0 - smooth(0.0, 0.3, n.drive.value()) }
        });
        // the run's line under its goal: in as the goal arrives; out over four frames as it sets off back down
        // (it falls through where the line sits)
        let sub_k = |t: f32| {
            nav.map_or(1.0, |n| if n.drive.target() >= 0.5 { smooth(0.8, 0.97, t) } else { 1.0 - smooth(0.0, 0.07, (time - n.at) as f32) })
        };
        match &flying {
            // the goal is the run's title: once it has landed the run's own title takes its place, and the run's
            // line comes in under it as the goal arrives; Home's title leaves as soon as the goal sets off (it
            // would sit where the goal lands)
            Some((id, _, t)) => match shown {
                Screen::Run(_) if *t >= 0.97 => self.bar_title(ui, &p, shown, band, title_w, None, (1.0, 1.0), time),
                // (its line only once the goal is all but there: the goal rises past where the line sits)
                Screen::Run(_) => self.bar_title(ui, &p, shown, band, title_w, Some(id.as_str()), (0.0, sub_k(*t)), time),
                _ => {
                    if home_k > 0.01 {
                        self.bar_title(ui, &p, shown, band, title_w, None, (home_k, home_k), time);
                    }
                }
            },
            None if k > 0.01 => self.bar_title(ui, &p, shown, band, title_w, None, (k, k), time),
            None => {}
        }
        if let Some((id, (from, size), t)) = flying
            && t < 0.97
            && let Some(run) = self.snap.as_ref().and_then(|s| s.runs.iter().find(|r| r.id == id))
        {
            let e = motion::ease_in_out(t);
            let font = semibold(size + (16.0 - size) * e);
            let g = elided(ui, &run.goal, font, TEXT, title_w);
            let sub = self.bar_text(&Screen::Run(id)).1;
            let sh = elided(ui, &sub, caption(), MUTED, title_w).size().y;
            let to = pos2(band.center().x - g.size().x / 2.0, band.center().y - (g.size().y + sh) / 2.0);
            // it rides the container's top edge, as the title of the card the container grew out of: its height
            // over that edge goes from the card's to the bar's while the edge itself leads up to the bar
            let at = match self.last_grow {
                Some(grow) => {
                    let over = (from.y - grow.from.rect.top()) + ((to.y - grow.to.rect.top()) - (from.y - grow.from.rect.top())) * e;
                    pos2(from.x + (to.x - from.x) * e, grow.at(t).rect.top() + over)
                }
                None => from + (to - from) * e,
            };
            ui.painter().galley(at, g, TEXT);
            #[cfg(test)]
            FLEW.with(|f| f.set(true));
        }
        if bare || matches!(shown, Screen::Run(_)) {
            leaving(ui, right, rk, &mut |ui, r| {
                if tapped(&widgets::icon_button(ui, r, "compose", Icon::Compose, TEXT)) {
                    self.new_run();
                }
            });
        } else if *shown == Screen::Agents {
            let refreshing = self.snap.as_ref().is_some_and(|s| s.refreshing);
            let (spin, lit) = self.refresh_spin(ctx, refreshing, time);
            leaving(ui, right, rk, &mut |ui, r| {
                let resp = widgets::icon_button(ui, r, "refresh", Icon::Dot, Color32::TRANSPARENT);
                icons::refresh(ui.painter(), r.center(), 22.0 * r.width() / TAP, TEXT.lerp_to_gamma(LIME, lit), spin);
                if tapped(&resp) {
                    self.refresh_usage(ctx);
                }
            });
        }
    }

    /// A screen's title in the bar, its line under it, and whether the title only shows once the large title has
    /// scrolled away.
    fn bar_text(&self, s: &Screen) -> (String, String, bool) {
        match s {
            Screen::Home => (repo_name(self.snap.as_ref()), self.conn_label().0.to_string(), true),
            Screen::Run(id) => match self.snap.as_ref().and_then(|sn| sn.runs.iter().find(|r| &r.id == id)) {
                Some(run) => (run.goal.clone(), format!("{} · {}", repo_name(self.snap.as_ref()), widgets::sentence(&run.status)), true),
                None => (repo_name(self.snap.as_ref()), self.conn_label().0.to_string(), true),
            },
            Screen::Agents => ("Agents".into(), String::new(), false),
            Screen::More => ("More".into(), String::new(), false),
            Screen::Page(p) => (page_title(*p).into(), String::new(), false),
        }
    }

    /// Draws `s`'s bar title in the middle of `band` (the run whose goal is `flying` draws only its line).
    #[allow(clippy::too_many_arguments)]
    /// `k`: how much of the title and of the line under it shows (they leave and arrive with the bar's change).
    fn bar_title(&mut self, ui: &Ui, p: &egui::Painter, s: &Screen, band: Rect, title_w: f32, flying: Option<&str>, k: (f32, f32), time: f64) {
        #[cfg(test)]
        BAR_TITLES.with(|b| b.borrow_mut().push(format!("{s:?}")));
        let (title_k, sub_k) = k;
        let under = p.clone();
        let mut p = p.clone();
        p.multiply_opacity(title_k);
        let center = band.center();
        let (title, sub, always) = self.bar_text(s);
        if !always {
            // the small title takes over as the large one scrolls away
            let k = ((self.scroll - 26.0) / 18.0).clamp(0.0, 1.0);
            if k > 0.0 && s == &self.screen() {
                let g = elided(ui, &title, headline(), TEXT, title_w);
                p.galley(pos2(center.x - g.size().x / 2.0, center.y - g.size().y / 2.0 + (1.0 - k) * 4.0), g, TEXT);
            }
            return;
        }
        let (_, color) = self.conn_label();
        let g = elided(ui, &title, headline(), TEXT, title_w);
        let sg = elided(ui, &sub, caption(), MUTED, title_w - 12.0);
        let h = g.size().y + sg.size().y;
        let is_flying = matches!(s, Screen::Run(id) if Some(id.as_str()) == flying);
        if !is_flying {
            p.galley(pos2(center.x - g.size().x / 2.0, center.y - h / 2.0), g.clone(), TEXT);
        }
        if sub_k <= 0.01 {
            return;
        }
        let mut p = under;
        p.multiply_opacity(sub_k);
        let sy = center.y - h / 2.0 + g.size().y;
        let sx = center.x - (sg.size().x + 10.0) / 2.0;
        let live = self.live() && self.snap.as_ref().is_some_and(|sn| sn.runs.iter().any(|r| working(&r.status)));
        let dot = pos2(sx + 3.0, sy + sg.size().y / 2.0);
        if live {
            widgets::pulse(&p, dot, 3.0, color, time);
            self.ambient = true;
        }
        p.circle_filled(dot, 3.0, color);
        p.galley(pos2(sx + 10.0, sy), sg, MUTED);
    }

    /// The Agents refresh arrow: it spins while usage refreshes and, once the desktop answers, carries on to the
    /// end of its turn and settles there (it never jumps back), its colour easing back from lime. The angle and
    /// how lit it is.
    fn refresh_spin(&mut self, ctx: &egui::Context, refreshing: bool, time: f64) -> (f32, f32) {
        use std::f32::consts::TAU;
        let lit = if motion::reduced() { refreshing as u8 as f32 } else { ctx.animate_bool_with_time(Id::unique("refresh-lit"), refreshing, 0.25) };
        let (mut a, last) = self.spin;
        let dt = ((time - last) as f32).clamp(0.0, 0.1);
        if motion::reduced() {
            a = 0.0;
        } else if refreshing {
            a = (a + dt * 6.0).rem_euclid(TAU);
        } else if a > 0.0 {
            let rest = TAU - a;
            let step = (rest * 8.0).clamp(1.5, 6.0) * dt;
            a = if step >= rest { 0.0 } else { a + step };
            motion::busy();
        }
        self.spin = (a, time);
        (a, lit)
    }

    /// Connection state for the bar: label and dot colour.
    fn conn_label(&self) -> (&'static str, Color32) {
        match self.conn {
            Conn::Live => ("Live", OK),
            Conn::Connecting => ("Connecting…", WARN),
            Conn::Down(_) => ("Offline", ERR),
        }
    }

    /// Connection lost: a banner under the bar with the reason and Retry. It grows out of its own icon (a dot
    /// that swells to a circle, then stretches into the banner) and shrinks back into it once the link is back.
    fn banner(&mut self, ui: &mut Ui, ctx: &egui::Context, rect: Rect, k: f32) {
        let why = self.banner_why.clone();
        let ic = pos2(rect.left() + 26.0, rect.center().y);
        let a = motion::ease_out(k / 0.35);
        let b = motion::ease_in_out((k - 0.25) / 0.75);
        let dot = Rect::from_center_size(ic, Vec2::splat(rect.height() * 0.8 * a));
        let shape = morph::Shape::new(dot, dot.height() / 2.0).lerp(&morph::Shape::new(rect, 16.0), b);
        let r = shape.rect;
        let p = ui.painter().clone();
        paint::shadow(&p, r, shape.radius, 14.0, 0.35 * b);
        paint::fill_outline(&p, &shape.outline(), |_| ERR_SURFACE);
        paint::stroke_outline(&p, &shape.outline(), 1.0, |_| ERR.gamma_multiply(0.35));
        let p = p.with_clip_rect(r.shrink(1.0).intersect(p.clip_rect()));
        icon(&p, Icon::WifiOff, ic, 20.0 * a, ERR);
        let btn = Rect::from_min_size(pos2(rect.right() - 84.0, rect.top() + 8.0), vec2(76.0, rect.height() - 16.0));
        let tw = btn.left() - rect.left() - 58.0;
        let t1 = elided(ui, "Connection lost", semibold(14.0), TEXT, tw);
        let t2 = elided(ui, &format!("Reconnecting · {why}"), caption(), MUTED, tw);
        let y = rect.center().y - (t1.size().y + t2.size().y) / 2.0;
        let h1 = t1.size().y;
        p.galley(pos2(rect.left() + 48.0, y), t1, TEXT);
        p.galley(pos2(rect.left() + 48.0, y + h1), t2, MUTED);
        let _ = ui.interact(r, Id::unique("banner-blocker"), Sense::click());
        if k < 0.9 {
            return; // Retry takes taps once the banner is out
        }
        let resp = ui.interact(btn, Id::unique("banner-retry"), Sense::click());
        let bt = widgets::press(&resp, btn);
        p.rect_filled(bt, bt.height() / 2.0, if resp.is_pointer_button_down_on() { HIGH } else { RAISED });
        p.text(bt.center(), Align2::CENTER_CENTER, "Retry", semibold(14.0), TEXT);
        if tapped(&resp) {
            self.connect(ctx);
        }
    }

    fn tab_bar(&mut self, ui: &mut Ui, strip: Rect, time: f64) {
        let w = (strip.width() - 40.0).min(340.0);
        let rect = Rect::from_center_size(strip.center(), vec2(w, TAB_H));
        let p = ui.painter().clone();
        paint::shadow(&p, rect, TAB_H / 2.0, 22.0, 0.55);
        p.rect(rect, TAB_H / 2.0, SURFACE.gamma_multiply(0.97), Stroke::new(1.0, LINE), egui::StrokeKind::Inside);
        let _ = ui.interact(rect, Id::unique("tabs-blocker"), Sense::click());
        let inner = rect.shrink(6.0);
        let cw = inner.width() / 3.0;
        // the selected indicator springs to its tab and settles after a small overshoot
        let x = motion::spring(ui.ctx(), Id::unique("tab-pill"), self.tab as usize as f32, time);
        let pill_rect = Rect::from_center_size(pos2(inner.left() + cw * (x + 0.5), inner.center().y), vec2(cw - 4.0, inner.height()));
        p.rect_filled(pill_rect, pill_rect.height() / 2.0, RAISED);
        paint::gradient_ring(&p, pill_rect, pill_rect.height() / 2.0, 1.0, 0.35);
        for (i, (tab, kind, label)) in [(Tab::Home, Icon::Home, "Home"), (Tab::Agents, Icon::Agents, "Agents"), (Tab::More, Icon::More, "More")].into_iter().enumerate() {
            let cell = Rect::from_min_size(pos2(inner.left() + cw * i as f32, inner.top()), vec2(cw, inner.height()));
            // each tab's screen grows out of its cell, shaped like the indicator
            let at = Rect::from_center_size(cell.center(), vec2(cw - 4.0, inner.height()));
            self.anchor(Anchor::Tab(tab), at, at.height() / 2.0, RAISED, None, time);
            let resp = ui.interact(cell, Id::unique(("tab", i)), Sense::click());
            screens::spot(["tab-home", "tab-agents", "tab-more"][i], cell);
            // selection colour follows the indicator, so icons cross-fade as it passes
            let near = (1.0 - (x - i as f32).abs()).clamp(0.0, 1.0);
            let color = FAINT.lerp_to_gamma(TEXT, near);
            let ic = pos2(cell.center().x, cell.top() + 19.0);
            let s = widgets::press(&resp, cell).height() / cell.height();
            if near > 0.5 {
                icon_filled(&p, kind, ic, 22.0 * s, color, RAISED);
            } else {
                icon(&p, kind, ic, 22.0 * s, color);
            }
            p.text(pos2(cell.center().x, cell.bottom() - 11.0), Align2::CENTER_CENTER, label, medium(11.5), color);
            if resp.clicked() {
                android::haptic(android::Haptic::Select);
                if self.tab == tab {
                    self.page = None; // tapping the open tab goes back to its top
                    if tab == Tab::Home {
                        self.run = None;
                    }
                }
                self.tab = tab;
            }
        }
    }

    /// Rounded multi-line composer: + (ways to start a goal), the text, and a gradient send button that morphs
    /// between disabled, ready and sending. Enter (the keyboard's Send key on a phone) sends, Shift+Enter breaks the line.
    fn composer(&mut self, ui: &mut Ui, ctx: &egui::Context, rect: Rect, time: f64) {
        let id = Id::unique(COMPOSER);
        self.anchor(Anchor::Composer, rect, R_SHEET, SURFACE, None, time); // a run it starts grows out of it
        let focused = ctx.memory(|m| m.has_focus(id));
        let p = ui.painter().clone();
        let fk = ctx.animate_bool_with_time(id.with("focus"), focused, 0.2);
        paint::shadow(&p, rect, R_SHEET, 18.0, 0.45);
        p.rect(rect, R_SHEET, SURFACE, Stroke::new(1.0, LINE), egui::StrokeKind::Inside);
        if fk > 0.0 {
            paint::gradient_ring(&p, rect.expand(1.0), R_SHEET + 1.0, 1.5, 0.55 * fk);
        }
        let _ = ui.interact(rect, Id::unique("composer-blocker"), Sense::click());
        let base_y = rect.bottom() - 26.0;

        let plus = Rect::from_center_size(pos2(rect.left() + 26.0, base_y), vec2(TAP, TAP));
        let plus_resp = widgets::icon_button(ui, plus, "plus", Icon::Plus, MUTED);
        screens::spot("plus", plus);
        if tapped(&plus_resp) {
            // a sheet of goals to start from grows out of the button; a pick fills the composer
            self.hint(Anchor::Sheet, plus, TAP / 2.0, RAISED, time);
            self.open_sheet(Sheet::Prompts);
        }

        let sending = self.busy && self.last_op == "start";
        let can = !self.goal.trim().is_empty() && !self.busy && self.live();
        let send = Rect::from_center_size(pos2(rect.right() - 26.0, base_y), vec2(TAP, TAP));
        screens::spot("send", send);
        screens::spot("composer", rect);
        let send_resp = ui.interact(send, Id::unique("send"), if can { Sense::click() } else { Sense::hover() });
        let ke = ctx.animate_bool_with_time_and_easing(id.with("can"), can || sending, 0.2, motion::ease_out);
        let ks = ctx.animate_bool_with_time_and_easing(id.with("sending"), sending, 0.24, motion::ease_out);
        let r = 17.0 * if send_resp.is_pointer_button_down_on() { 0.92 } else { 1.0 };
        if ke < 1.0 {
            p.circle_filled(send.center(), r, RAISED.gamma_multiply(1.0 - ke));
        }
        if ke > 0.0 {
            paint::gradient_glow(&p, Rect::from_center_size(send.center(), vec2(r, r) * 1.6), r, 10.0, 0.25 * ke);
            paint::gradient_circle(&p, send.center(), r * (0.8 + 0.2 * ke), ke);
        }
        if ks < 1.0 {
            let c = FAINT.lerp_to_gamma(ON_ACCENT, ke);
            let mut ip = p.clone();
            ip.multiply_opacity(1.0 - ks);
            icon(&ip, Icon::Send, send.center() - vec2(0.0, 2.0 * ks), 18.0, c);
        }
        if ks > 0.0 {
            // sending: the arrow lifts away and a spinner arc turns in its place
            let a = if motion::reduced() { 0.0 } else { time as f32 * 7.0 };
            let pts = paint::arc_points(send.center(), 7.5, a, 4.4);
            let mut sp = p.clone();
            sp.multiply_opacity(ks);
            paint::round_line(&sp, &pts, Stroke::new(2.0, ON_ACCENT));
            motion::busy();
        }

        // the text: grows to five lines, then scrolls
        let text_rect = Rect::from_min_max(pos2(plus.right() - 2.0, rect.top()), pos2(send.left() - 2.0, rect.bottom()));
        let enter = focused && ui.input(|i| i.key_pressed(Key::Enter) && !i.modifiers.shift);
        if enter {
            ui.input_mut(|i| i.consume_key(Modifiers::NONE, Key::Enter));
        }
        let hint = if self.run.is_some() { "Start another run" } else { "Ask Medusa to build something" };
        let mut text_h = 20.0;
        let mut ime_action = None;
        ui.scope_builder(UiBuilder::new().max_rect(text_rect).layout(Layout::top_down(Align::Min)).id_salt("composer-text"), |ui| {
            ScrollArea::vertical().max_height(COMPOSER_MAX - 4.0).auto_shrink([false, true]).stick_to_bottom(true).show(ui, |ui| {
                let out = egui::TextEdit::multiline(&mut self.goal)
                    .id(id)
                    // a custom frame replaces the theme's, so the padding lives on the frame
                    .frame(Frame::NONE.inner_margin(Margin { left: 4, right: 4, top: 15, bottom: 13 }))
                    .hint_text(RichText::new(hint).color(FAINT))
                    .font(egui::FontId::proportional(16.0))
                    .desired_rows(1)
                    .desired_width(text_rect.width() - 8.0)
                    .return_key(KeyboardShortcut::new(Modifiers::SHIFT, Key::Enter))
                    .show(ui);
                text_h = out.galley.size().y;
                // on Android the keyboard edits a real text field that this one mirrors (src/ime.rs)
                ime_action = ime::sync(ctx, &out.response, &mut self.goal, ime::Field::Prose);
                if std::mem::take(&mut self.focus) {
                    out.response.request_focus();
                }
            });
        });
        // grows with the text to five lines, then the text scrolls inside
        let h = (text_h + 30.0).clamp(52.0, COMPOSER_MAX);
        if (h - self.composer_h).abs() > 0.5 {
            self.composer_h = h;
            ctx.request_repaint();
        }
        let ime_send = ime_action == Some(ime::Action::Send);
        if can && (tapped(&send_resp) || enter || ime_send) {
            self.start(ctx);
        } else if ime_action.is_some() && self.goal.trim().is_empty() {
            ctx.memory_mut(|m| m.surrender_focus(id)); // Send on an empty goal puts the keyboard away
        }
    }

    /// Puts a goal to start from in the composer (in front of anything already typed) with the cursor at its end,
    /// and gives the composer the focus, so the keyboard comes up to finish it.
    fn fill_goal(&mut self, ctx: &egui::Context, start: &str) {
        let rest = self.goal.trim_start().to_string();
        let caret = start.chars().count();
        self.goal = format!("{start}{rest}");
        let id = Id::unique(COMPOSER);
        let mut state = egui::text_edit::TextEditState::load(ctx, id).unwrap_or_default();
        state.cursor.set_char_range(Some(egui::text::CCursorRange::one(egui::text::CCursor::new(caret))));
        state.store(ctx, id);
        (self.sheet, self.focus) = (None, true);
        android::haptic(android::Haptic::Select);
    }

    /// Suggestion cards above the empty composer; a tap fills the composer.
    fn suggestions(&mut self, ui: &mut Ui, rect: Rect, time: f64) {
        const ITEMS: [(Icon, &str, &str); 4] = [
            (Icon::Bug, "Fix a bug", "Find and fix the flaky login test"),
            (Icon::Flask, "Add tests", "Cover the API client with unit tests"),
            (Icon::Doc, "Write docs", "Document the setup steps in the README"),
            (Icon::Sparkle, "Refactor", "Split the largest module into smaller parts"),
        ];
        let at = self.enter_at() + 0.35;
        // the row runs to the screen edge, where a swipe right opens the drawer: a drag that starts in that strip
        // belongs to the drawer alone, so the row under it neither scrolls nor flings as well
        let source = egui::scroll_area::ScrollSource {
            drag: if self.edge_drag { egui::scroll_area::DragScroll::Never } else { egui::scroll_area::DragScroll::OnTouch },
            ..Default::default()
        };
        let out = ui.scope_builder(UiBuilder::new().max_rect(rect).id_salt("suggest"), |ui| {
            ScrollArea::horizontal().scroll_bar_visibility(egui::scroll_area::ScrollBarVisibility::AlwaysHidden).scroll_source(source).show(ui, |ui| {
                ui.horizontal(|ui| {
                    ui.add_space(16.0);
                    ui.spacing_mut().item_spacing.x = 10.0;
                    for (i, (kind, title, goal)) in ITEMS.into_iter().enumerate() {
                        let k = motion::stagger(time, at, i, 0.35);
                        let resp = widgets::rise(ui, k, |ui| suggestion_card(ui, kind, title, goal));
                        if resp.clicked() {
                            android::haptic(android::Haptic::Select);
                            self.goal = goal.into();
                            self.focus = true;
                        }
                    }
                    ui.add_space(6.0);
                });
            })
        });
        self.suggest_scroll = out.inner.state.clamped_offset().x;
    }

    /// Where the drawer's edge strip starts and ends (x, points): just inside Android's back gesture strip.
    fn edge_strip(&self, ctx: &egui::Context) -> (f32, f32) {
        let start = ctx.content_rect().left() + self.gesture_left.max(0.0);
        (start, start + EDGE)
    }

    /// Edge swipe opens the drawer and follows the finger; a swipe left on it (or its scrim) closes it.
    fn gestures(&mut self, ctx: &egui::Context, time: f64) {
        let id = Id::unique("drawer");
        let w = drawer_width(ctx.content_rect());
        let (down, origin, pos, vel) = ctx.input(|i| (i.pointer.primary_down(), i.pointer.press_origin(), i.pointer.interact_pos(), i.pointer.velocity()));
        let (strip_from, strip_to) = self.edge_strip(ctx);
        let in_strip = |x: f32| x >= strip_from && x < strip_to;
        // Android took the touch over (its back gesture, or anything else that cancels a touch): the drawer goes
        // back to where the swipe found it instead of settling as if the finger had let go there
        let cancelled = ctx.input(|i| i.events.iter().any(|e| matches!(e, egui::Event::Touch { phase: egui::TouchPhase::Cancel, .. })));
        if cancelled {
            if let Some(s) = self.swipe.take() {
                self.drawer = s.from > 0.5;
                motion::spring_fling(ctx, id, (s.from + (s.last.x - s.origin.x) / w).clamp(0.0, 1.0), 0.0, time);
            }
            (self.edge_drag, self.dead_press) = (false, origin);
            return;
        }
        if origin.is_none() || origin != self.dead_press || ctx.input(|i| i.pointer.any_pressed()) {
            self.dead_press = None;
        } else {
            self.edge_drag = false;
            return;
        }
        // egui forgets the press origin on the frame the finger lifts, so the edge mark holds through that frame
        if let Some(o) = origin {
            self.edge_drag = !self.drawer && in_strip(o.x);
        } else if !ctx.input(|i| i.pointer.any_released()) {
            self.edge_drag = false;
        }
        // A swipe under way comes first: egui forgets the press origin on the frame the finger lifts, so the
        // release has to be handled from the swipe's own record (and the last position if the touch is gone).
        if let Some(s) = &mut self.swipe {
            if let Some(pos) = pos {
                s.last = pos;
            }
            let progress = (s.from + (s.last.x - s.origin.x) / w).clamp(0.0, 1.0);
            if down {
                motion::spring_set(ctx, id, progress, time);
                motion::busy();
            } else {
                self.drawer = settle(progress, vel.x / w);
                if self.drawer {
                    android::haptic(android::Haptic::Tap);
                }
                motion::spring_fling(ctx, id, progress, (vel.x / w).clamp(-6.0, 6.0), time);
                self.swipe = None;
            }
            return;
        }
        let (Some(origin), Some(pos)) = (origin, pos) else { return };
        let d = pos - origin;
        if down && self.sheet.is_none() && d.x.abs() > 10.0 && d.x.abs() > d.y.abs() * 1.4 {
            if !self.drawer && in_strip(origin.x) && d.x > 0.0 {
                self.swipe = Some(Swipe { from: 0.0, origin, last: pos });
                ctx.memory_mut(|m| m.surrender_focus(Id::unique(COMPOSER)));
            } else if self.drawer && d.x < 0.0 {
                self.swipe = Some(Swipe { from: 1.0, origin, last: pos });
            }
        }
    }

    fn drawer_ui(&mut self, ctx: &egui::Context, top: f32, bottom: f32, time: f64) {
        // a spring, so a tap mid-way reverses smoothly; the scrim follows the same value
        let t = motion::spring(ctx, Id::unique("drawer"), if self.drawer { 1.0 } else { 0.0 }, time);
        if self.swipe.is_none() && t <= 0.001 {
            self.drawer_at = time; // rows stagger in from the next opening
            return;
        }
        let t = t.max(0.0);
        let screen = ctx.content_rect();
        // backdrop: dims the app, a tap anywhere on it closes the drawer
        egui::Area::new(Id::unique("backdrop")).fade_in(false).order(egui::Order::Middle).fixed_pos(screen.min).constrain(false).show(ctx, |ui| {
            let (r, resp) = ui.allocate_exact_size(screen.size(), Sense::click());
            ui.painter().rect_filled(r, 0.0, SCRIM.gamma_multiply(0.63 * t.clamp(0.0, 1.0)));
            if resp.clicked() {
                self.drawer = false;
            }
        });
        let w = drawer_width(screen);
        let pos = pos2(screen.left() - (1.0 - t) * w, screen.top());
        egui::Area::new(Id::unique("drawer-panel")).fade_in(false).order(egui::Order::Foreground).fixed_pos(pos).constrain(false).show(ctx, |ui| {
            let rect = Rect::from_min_size(pos, vec2(w, screen.height()));
            let _ = ui.allocate_rect(rect, Sense::click()); // keeps taps on the panel off the scrim
            let p = ui.painter().clone();
            // painted wider to the left, so the overshoot never shows a gap at the screen edge
            let panel = rect.with_min_x(rect.left() - 48.0);
            paint::shadow(&p, panel, 0.0, 30.0, 0.6 * t.clamp(0.0, 1.0));
            p.rect_filled(panel, egui::CornerRadius { nw: 0, sw: 0, ne: 26, se: 26 }, PANEL);
            motion::orb(&p, pos2(rect.left() + 40.0, rect.top() + top + 30.0), 180.0, ACCENT.gamma_multiply(0.07));

            // header: the mark, the name, the repo
            let head = Rect::from_min_size(pos2(rect.left() + 20.0, rect.top() + top + 18.0), vec2(w - 40.0, 40.0));
            paint::avatar(&p, pos2(head.left() + 18.0, head.center().y), 18.0);
            widgets::text_at(&p, pos2(head.left() + 46.0, head.top() + 1.0), Align2::LEFT_TOP, "Medusa", display(20.0), TEXT, -0.01);
            let (state, color) = self.conn_label();
            let sub = format!("{} · {}", repo_name(self.snap.as_ref()), state);
            let g = elided(ui, &sub, caption(), MUTED, head.width() - 60.0);
            p.circle_filled(pos2(head.left() + 49.0, head.bottom() - 6.0), 3.0, color);
            p.galley(pos2(head.left() + 57.0, head.bottom() - 6.0 - g.size().y / 2.0), g, MUTED);

            let foot_h = 64.0;
            let body_rect = Rect::from_min_max(pos2(rect.left() + 12.0, head.bottom() + 18.0), pos2(rect.right() - 12.0, rect.bottom() - bottom - foot_h));
            ui.scope_builder(UiBuilder::new().max_rect(body_rect).id_salt("drawer-body"), |ui| {
                ui.spacing_mut().item_spacing.y = 2.0;
                ui.add_space(2.0);
                ui.horizontal(|ui| {
                    ui.add_space(4.0);
                    if tapped(&pill(ui, "New run", Some(Icon::Compose), Kind::Primary, ui.available_width() - 4.0)) {
                        self.new_run();
                    }
                });
                ui.add_space(10.0);
                for (tab, kind, label) in [(Tab::Home, Icon::Home, "Home"), (Tab::Agents, Icon::Agents, "Agents"), (Tab::More, Icon::More, "More")] {
                    let resp = nav_row(ui, kind, label, self.tab == tab && self.page.is_none() && (tab != Tab::Home || self.run.is_none()));
                    self.anchor(Anchor::DrawerTab(tab), resp.rect, 14.0, RAISED, None, time);
                    if tapped(&resp) {
                        self.nav_hint = Some(Anchor::DrawerTab(tab));
                        (self.tab, self.page, self.drawer) = (tab, None, false);
                        if tab == Tab::Home {
                            self.run = None;
                        }
                    }
                }
                ui.add_space(14.0);
                ui.horizontal(|ui| {
                    ui.add_space(14.0);
                    ui.label(RichText::new("Recent runs").font(caption()).color(FAINT));
                });
                ui.add_space(4.0);
                let runs = self.snap.as_ref().map(|s| s.runs.clone()).unwrap_or_default();
                if runs.is_empty() {
                    ui.horizontal(|ui| {
                        ui.add_space(14.0);
                        let text = if self.snap.is_none() { "Waiting for the desktop…" } else { "No runs yet. Start one above." };
                        ui.label(RichText::new(text).font(body()).color(MUTED));
                    });
                }
                ScrollArea::vertical().auto_shrink(false).id_salt("drawer-runs").show(ui, |ui| {
                    for (i, run) in runs.iter().enumerate() {
                        let open = self.tab == Tab::Home && self.run.as_deref() == Some(run.id.as_str());
                        let k = motion::stagger(time, self.drawer_at + 0.06, i, 0.3);
                        let resp = widgets::rise(ui, k, |ui| run_row(ui, run, open, time));
                        self.anchor(Anchor::Run(run.id.clone()), resp.rect, 14.0, RAISED, Some((resp.rect.min + vec2(32.0, 11.0), 15.0)), time);
                        if resp.clicked() {
                            android::haptic(android::Haptic::Tap);
                            self.open_run(&run.id);
                        }
                        if working(&run.status) && self.live() {
                            self.ambient = true; // a stale "active" run from a sleeping desktop is not moving
                        }
                    }
                    ui.add_space(12.0);
                });
            });

            // footer: hairline, then settings
            let foot = Rect::from_min_max(pos2(rect.left() + 12.0, rect.bottom() - bottom - foot_h), pos2(rect.right() - 12.0, rect.bottom() - bottom));
            p.hline((foot.left() + 8.0)..=(foot.right() - 8.0), foot.top(), Stroke::new(1.0, LINE));
            let row = Rect::from_min_size(pos2(foot.left(), foot.top() + 8.0), vec2(foot.width(), 48.0));
            let resp = ui.interact(row, Id::unique("drawer-settings"), Sense::click());
            if resp.is_pointer_button_down_on() {
                p.rect_filled(row, 14.0, RAISED);
            }
            icon(&p, Icon::Gear, pos2(row.left() + 24.0, row.center().y), 20.0, MUTED);
            p.text(pos2(row.left() + 48.0, row.center().y), Align2::LEFT_CENTER, "Settings", medium(15.0), TEXT);
            icon(&p, Icon::Chevron, pos2(row.right() - 18.0, row.center().y), 14.0, FAINT);
            if tapped(&resp) {
                self.hint(Anchor::Page(Page::Settings), row, 14.0, RAISED, time);
                (self.tab, self.page, self.drawer) = (Tab::More, Some(Page::Settings), false);
            }
        });
    }

    /// Bottom sheet: grows out of the button that opened it (its outline, corners and fill morph into the sheet's,
    /// its content revealed through it) over a dimming scrim, and shrinks back into the button when it closes.
    /// It follows a finger pulling it down; let go past a third of its height or with a flick, it goes.
    fn sheet_ui(&mut self, ctx: &egui::Context, bottom: f32, time: f64) {
        let prompts = matches!(self.sheet.as_ref().or(self.sheet_last.as_ref()), Some(Sheet::Prompts));
        let h = if prompts { 76.0 + STARTER_H * STARTERS.len() as f32 + 12.0 } else { 304.0 };
        self.sheet_m.set(self.sheet.is_some() as u8 as f32);
        let m = self.sheet_m.step(time);
        // the finger's pull: followed exactly while dragging, springing back once let go, held while it goes away
        let off_id = Id::unique("sheet-off");
        let off = if self.sheet_drag > 0.0 {
            motion::spring_set(ctx, off_id, self.sheet_drag, time);
            self.sheet_drag
        } else if self.sheet.is_some() {
            motion::spring(ctx, off_id, 0.0, time)
        } else {
            ctx.data(|d| d.get_temp::<(f32, f32, f64)>(off_id)).map_or(0.0, |s| s.0)
        };
        if self.sheet.is_some() {
            self.sheet_last = self.sheet.clone();
        } else {
            self.sheet_drag = 0.0;
        }
        if m <= 0.0 && !self.sheet_m.moving() {
            motion::spring_set(ctx, off_id, 0.0, time);
            return;
        }
        let Some(sheet) = self.sheet_last.clone() else { return };
        let screen = ctx.content_rect();
        egui::Area::new(Id::unique("sheet-scrim")).fade_in(false).order(egui::Order::Middle).fixed_pos(screen.min).constrain(false).show(ctx, |ui| {
            let (r, resp) = ui.allocate_exact_size(screen.size(), Sense::click());
            ui.painter().rect_filled(r, 0.0, SCRIM.gamma_multiply(0.59 * m));
            if resp.clicked() {
                self.sheet = None;
            }
        });
        let run = self.snap.as_ref().and_then(|s| s.runs.iter().find(|r| Some(&r.id) == sheet_run(&sheet)).cloned());
        let goal = run.as_ref().map_or("This run".to_string(), |r| format!("“{}”", r.goal));
        let branch = run.as_ref().map(|r| r.branch.clone()).filter(|b| !b.is_empty()).unwrap_or_else(|| "its branch".into());
        let (kind, tint, title, text, yes, no, yes_kind) = match sheet {
            Sheet::Prompts => (Icon::Plus, ACCENT, "Start from", String::new(), "", "", Kind::Primary),
            Sheet::Cancel(_) => (
                Icon::Cancel,
                ERR,
                "Cancel this run?",
                format!("{goal} stops now. Finished work stays on {branch}; nothing is merged."),
                "Cancel run",
                "Keep running",
                Kind::Danger,
            ),
            Sheet::Merge(_) => (
                Icon::Merge,
                OK,
                "Merge this run?",
                format!("{branch} merges into your working branch on the desktop. Review it there first if you like."),
                "Merge",
                "Not now",
                Kind::Primary,
            ),
        };
        let w = (screen.width() - 16.0).min(520.0);
        let rest = Rect::from_min_size(pos2(screen.center().x - w / 2.0, screen.bottom() - bottom.max(8.0) - 8.0 - h), vec2(w, h)).translate(vec2(0.0, off));
        let from = self.spot(&Anchor::Sheet, time).or_else(|| self.anchors.get(&Anchor::Sheet).copied()).map_or(
            morph::Shape::new(Rect::from_center_size(pos2(rest.center().x, rest.bottom() - 40.0), vec2(160.0, 48.0)), 24.0),
            |s| s.shape,
        );
        let grow = morph::Grow::new(from, morph::Shape::new(rest, 28.0));
        let shape = grow.at(m);
        // closing, its words and buttons blend into the sheet's colour before it lands on the button (they are
        // never left to be cut away by the shrinking shape); reopening mid-way brings them back over a few frames
        let hide = if self.sheet.is_some() { 0.0 } else { 1.0 - smooth(0.45, 0.85, m) };
        let (was, last) = self.sheet_hide;
        let max = if motion::reduced() { 1.0 } else { 16.0 * ((time - last) as f32).clamp(0.0, 0.1) };
        let hide = was + (hide - was).clamp(-max, max);
        self.sheet_hide = (hide, time);
        egui::Area::new(Id::unique("sheet-panel")).fade_in(false).order(egui::Order::Foreground).fixed_pos(screen.min).constrain(false).show(ctx, |ui| {
            let p = ui.painter().clone();
            paint::shadow(&p, shape.rect, shape.radius, 30.0, 0.6 * m);
            grow.fill(&p, m, RAISED, |_| SURFACE);
            // its hairline thins out as it lands on the button (which has none), rather than going in one frame
            let line = smooth(0.0, 0.35, m);
            if line > 0.0 {
                paint::stroke_outline(&p, &shape.outline(), line, |_| LINE.gamma_multiply(line));
            }
            let tf = grow.content(m);
            ui.set_clip_rect((tf.inverse() * shape.rect.shrink(1.0).intersect(grow.reveal(m))).intersect(ui.clip_rect()));
            ui.with_visual_transform(tf, |ui| {
                let drag = ui.allocate_rect(rest, Sense::click_and_drag());
                // the sheet follows the finger down (never up past its resting place); on release it goes away once
                // pulled past a third of its height or flicked down, else it springs back from where it was let go
                if drag.dragged() && self.sheet.is_some() {
                    self.sheet_drag = drag.total_drag_delta().map_or(self.sheet_drag, |d| d.y.max(0.0));
                    motion::busy();
                }
                if drag.drag_stopped() && self.sheet_drag > 0.0 {
                    let fling = ctx.input(|i| i.pointer.velocity().y);
                    if self.sheet_drag > h / 3.0 || fling > 600.0 {
                        self.sheet = None;
                    }
                    self.sheet_drag = 0.0;
                }
                let p = ui.painter().clone();
                p.rect_filled(Rect::from_center_size(pos2(rest.center().x, rest.top() + 10.0), vec2(36.0, 4.0)), 2.0, HIGH);
                if prompts {
                    widgets::text_at(&p, pos2(rest.left() + 24.0, rest.top() + 30.0), Align2::LEFT_TOP, title, title_font(), TEXT, -0.01);
                    let list = Rect::from_min_max(pos2(rest.left() + 12.0, rest.top() + 76.0), rest.max - vec2(12.0, 12.0));
                    ui.scope_builder(UiBuilder::new().max_rect(list).id_salt("sheet-starters"), |ui| {
                        ui.spacing_mut().item_spacing.y = 0.0;
                        for (i, (kind, name, start)) in STARTERS.into_iter().enumerate() {
                            let row = starter_row(ui, kind, name, start);
                            screens::spot(["starter-0", "starter-1", "starter-2", "starter-3", "starter-4"][i], row.rect);
                            if tapped(&row) && self.sheet.is_some() {
                                self.fill_goal(ctx, start);
                            }
                        }
                    });
                    return;
                }
                let c = pos2(rest.center().x, rest.top() + 56.0);
                p.circle_filled(c, 26.0, tint.gamma_multiply(0.14));
                icon(&p, kind, c, 26.0, tint);
                widgets::text_at(&p, pos2(rest.center().x, c.y + 40.0), Align2::CENTER_TOP, title, title_font(), TEXT, -0.01);
                let inner = Rect::from_min_max(pos2(rest.left() + 24.0, c.y + 74.0), rest.max - vec2(24.0, 20.0));
                ui.scope_builder(UiBuilder::new().max_rect(inner).id_salt("sheet-body"), |ui| {
                    let (r, _) = ui.allocate_exact_size(vec2(ui.available_width(), 64.0), Sense::hover());
                    widgets::centered(ui, r, &text, body(), MUTED, 3);
                    ui.add_space(8.0);
                    ui.horizontal(|ui| {
                        let bw = (ui.available_width() - 8.0) / 2.0;
                        let keep = pill(ui, no, None, Kind::Secondary, bw);
                        screens::spot("sheet-no", keep.rect);
                        if tapped(&keep) {
                            self.sheet = None;
                        }
                        if tapped(&pill(ui, yes, None, yes_kind, bw)) {
                            self.confirm_sheet(ctx);
                        }
                    });
                });
                if hide > 0.001 {
                    let k = motion::ease_in_out(m);
                    let fill = morph::blend(RAISED, SURFACE, k).gamma_multiply(hide.min(1.0));
                    paint::fill_outline(ui.painter(), &paint::rounded_outline(rest, [28.0; 4]), |_| fill);
                }
            });
            if displaced(tf, rest) {
                // growing or shrinking: its buttons are hit where they rest, not where they are drawn
                ui.interact(rest, Id::unique("sheet-moving"), Sense::click_and_drag());
            }
        });
    }

    /// The first 0.95 s: the Medusa mark traces itself over a cover painted in the backdrop, the wordmark rises,
    /// then the cover shrinks into the first screen's own mark (the pair screen's tile, or Home's greeting mark)
    /// with the mark riding down into it, so the splash becomes part of the screen instead of fading off it.
    /// Taps go straight through to the app underneath.
    fn splash_ui(&mut self, ctx: &egui::Context, s: f64, ground: &backdrop::Backdrop) {
        let p = ctx.layer_painter(egui::LayerId::new(egui::Order::Tooltip, Id::unique("splash")));
        let screen = ctx.content_rect();
        let time = ctx.input(|i| i.time);
        motion::busy();
        let draw = motion::ease_in_out(((s - 0.02) / 0.5) as f32);
        let out = motion::ease_in_out(((s - 0.55) / (SPLASH - 0.55)) as f32);
        let c = screen.center() - vec2(0.0, 36.0);
        let big = Rect::from_center_size(c, Vec2::splat(132.0));
        // where it lands: the tile's mark, else Home's mark, else a small mark in the middle
        let (target, mark) = match self.spot(&Anchor::Tile, time) {
            Some(t) => (t, t.shape.rect.shrink(t.shape.rect.width() * 0.17)),
            None => match self.spot(&Anchor::Mark, time) {
                Some(m) => (m, m.shape.rect),
                None => {
                    let r = Rect::from_center_size(c, Vec2::splat(40.0));
                    (Spot { shape: morph::Shape::new(r, 12.0), fill: SURFACE, at: time, title: None }, r)
                }
            },
        };
        // the cover is an iris: a circle around where the mark lands, covering the screen, closing in on it and
        // turning into its tile (no edge, no frame: only the pair screen showing more and more around it)
        let tc = target.shape.rect.center();
        let far = [screen.left_top(), screen.right_top(), screen.left_bottom(), screen.right_bottom()].into_iter().map(|q| q.distance(tc)).fold(0.0, f32::max) + 2.0;
        let grow = morph::Grow::new(target.shape, morph::Shape::new(Rect::from_center_size(tc, Vec2::splat(2.0 * far)), far));
        let cover = grow.at(1.0 - out);
        if target.fill.a() == 0 {
            // Home's mark has no tile: the iris (a circle all the way) closes as the background itself, so it meets
            // the screen under it without an edge (the mark has no glow to light)
            disc(&p, tc, cover.rect.width() / 2.0, |q| ground.at(screen, q));
        } else {
            grow.fill(&p, 1.0 - out, target.fill, |q| ground.at(screen, q));
        }
        // what shows inside the iris: the square inside its round corners
        let clip = cover.rect.shrink(cover.radius.min(cover.rect.width() / 2.0) * (1.0 - std::f32::consts::FRAC_1_SQRT_2)).intersect(screen);
        let p = p.with_clip_rect(clip);
        let m = morph::lerp_rect(big, mark, out);
        paint::mark(&p, m, draw, 1.8 - 0.6 * out, 1.0);
        // the wordmark rises through a mask the size of its final line, and is covered up by the closing iris
        let rise = motion::ease_out(((s - 0.2) / 0.35) as f32);
        let g = p.layout_job(theme::job("Medusa", display_bold(32.0), TEXT, -0.02, f32::INFINITY));
        let pos = pos2(c.x - g.size().x / 2.0, big.bottom() + 18.0);
        let line = Rect::from_min_size(pos, g.size()).intersect(clip);
        p.with_clip_rect(line).galley(pos + vec2(0.0, (1.0 - rise) * g.size().y), g, TEXT);
    }

    /// A toast grows out of a dot at the top: the dot swells into a circle around its icon, the circle stretches
    /// into the pill and the message is uncovered as it goes; it shrinks back the same way.
    fn toast_ui(&mut self, ctx: &egui::Context, top: f32, time: f64) {
        let Some(t) = &self.toast else { return };
        // the exit is only timed once it is due: a tween that has not started yet would still mark every frame busy
        // and keep the app repainting for the toast's whole life (the frame loop wakes at `until` for it)
        let out = if time >= t.until { motion::tween(time, t.until, 0.25) } else { 0.0 };
        let k = motion::tween(time, t.at, 0.32) * (1.0 - out);
        let (msg, color) = (t.msg.clone(), t.color);
        let kind = if color == ERR { Icon::Alert } else if color == OK { Icon::Check } else { Icon::Info };
        // in the paired app it floats just above the composer or the tab bar, so it never lands on the first rows
        // of a screen (a run's own message sits right under the bar); on the pair screen it hangs under the top
        let (align, at) = match self.toast_floor {
            Some(floor) => (Align2::CENTER_BOTTOM, vec2(0.0, floor - ctx.content_rect().bottom() - 12.0)),
            None => (Align2::CENTER_TOP, vec2(0.0, top + 64.0)),
        };
        egui::Area::new(Id::unique("toast")).fade_in(false).order(egui::Order::Tooltip).anchor(align, at).interactable(false).show(ctx, |ui| {
            let max = (ctx.content_rect().width() - 48.0).max(120.0);
            let g = widgets::wrapped(ui, &msg, medium(14.0), TEXT, max - 56.0, 3);
            let size = vec2(g.size().x + 56.0, (g.size().y + 22.0).max(44.0));
            let (r, _) = ui.allocate_exact_size(size, Sense::hover());
            screens::spot("toast", r);
            let a = motion::ease_out(k / 0.4);
            let b = motion::ease_in_out((k - 0.3) / 0.7);
            let dot = Rect::from_center_size(r.center(), Vec2::splat(r.height() * a));
            let shape = morph::Shape::new(dot, dot.height() / 2.0).lerp(&morph::Shape::new(r, 22.0), b);
            let p = ui.painter();
            paint::shadow(p, shape.rect, shape.radius, 18.0, 0.5 * a);
            paint::fill_outline(p, &shape.outline(), |_| RAISED);
            paint::stroke_outline(p, &shape.outline(), 1.0, |_| LINE);
            // the icon rides the left edge as the pill opens
            let ic = pos2((shape.rect.left() + 24.0).min(shape.rect.center().x), r.center().y);
            p.circle_filled(ic, 11.0 * a, color.gamma_multiply(0.18));
            icon(p, kind, ic, 14.0 * a, color);
            p.with_clip_rect(shape.rect.shrink(2.0)).galley(pos2(r.left() + 42.0, r.center().y - g.size().y / 2.0), g, TEXT);
        });
    }

    /// Pull-to-refresh for a list at its top. Returns true when a release should refresh.
    fn pull_track(&mut self, ctx: &egui::Context, area: Rect, time: f64) -> bool {
        let (down, origin, pos) = ctx.input(|i| (i.pointer.primary_down(), i.pointer.press_origin(), i.pointer.interact_pos()));
        let at_top = self.scroll <= 0.5;
        let inside = origin.is_some_and(|o| area.contains(o));
        if down && inside && at_top && self.swipe.is_none() && !self.drawer && self.sheet.is_none() {
            if let Some(pos) = pos {
                let from = *self.pull.from.get_or_insert(pos.y);
                self.pull.dist = ((pos.y - from).max(0.0) * 0.5).min(110.0);
                let armed = self.pull.dist >= PULL;
                if armed && !self.pull.armed {
                    android::haptic(android::Haptic::Select);
                }
                self.pull.armed = armed;
                if self.pull.dist > 0.0 {
                    motion::busy();
                }
            }
            return false;
        }
        let fire = self.pull.armed && !down;
        self.pull.from = None;
        self.pull.armed = false;
        if fire {
            self.pull.hold = Some(time);
        }
        // spring back, or hold at the spinner while the refresh runs (at least half a second)
        let holding = self.pull.hold.is_some_and(|t| time < t + 0.6 || self.busy || self.snap.as_ref().is_some_and(|s| s.refreshing));
        if !holding {
            self.pull.hold = None;
        }
        let target = if holding { 52.0 } else { 0.0 };
        let dt = ctx.input(|i| i.stable_dt).min(0.05);
        self.pull.dist += (target - self.pull.dist) * (1.0 - (-dt * 14.0).exp());
        if (self.pull.dist - target).abs() < 0.5 {
            self.pull.dist = target;
        } else {
            motion::busy();
        }
        if holding {
            self.live_fx = true;
        }
        fire
    }

    /// Space for the pull and its indicator, at the top of a list.
    fn pull_space(&self, ui: &mut Ui, time: f64) {
        let d = self.pull.dist;
        if d <= 0.5 {
            return;
        }
        let (r, _) = ui.allocate_exact_size(vec2(ui.available_width(), d), Sense::hover());
        let c = pos2(r.center().x, r.top() + d / 2.0);
        let k = (d / PULL).min(1.0);
        let mut ip = ui.painter().clone();
        ip.multiply_opacity(k);
        let disc = Rect::from_center_size(c, vec2(36.0, 36.0));
        paint::shadow(&ip, disc, 18.0, 10.0, 0.4);
        ip.circle_filled(c, 18.0, RAISED);
        let spin = if self.pull.hold.is_some() && !motion::reduced() { time as f32 * 7.0 } else { k * std::f32::consts::TAU * 0.8 };
        let arc = paint::arc_points(c, 18.0, -std::f32::consts::FRAC_PI_2, std::f32::consts::TAU * k * 0.999);
        paint::color_line(&ip, &arc, 2.0, |q| paint::medusa(paint::along(disc, 135.0, q)));
        icons::refresh(&ip, c, 18.0, if k >= 1.0 { TEXT } else { MUTED }, spin);
    }
}

fn sheet_run(s: &Sheet) -> Option<&String> {
    match s {
        Sheet::Cancel(id) | Sheet::Merge(id) => Some(id),
        Sheet::Prompts => None,
    }
}

/// Height of one row in the + sheet.
const STARTER_H: f32 = 56.0;

/// One row of the + sheet: icon, name and the words it starts the goal with.
fn starter_row(ui: &mut Ui, kind: Icon, title: &str, start: &str) -> egui::Response {
    let (rect, resp) = ui.allocate_exact_size(vec2(ui.available_width(), STARTER_H), Sense::click());
    let r = widgets::press(&resp, rect);
    let p = ui.painter();
    if resp.is_pointer_button_down_on() {
        p.rect_filled(r, R_CONTROL, RAISED);
    }
    let ic = pos2(r.left() + 22.0, r.center().y);
    p.circle_filled(ic, 16.0, ACCENT.gamma_multiply(0.12));
    icon(p, kind, ic, 18.0, LIME);
    let w = r.width() - 60.0;
    let t = elided(ui, title, semibold(15.0), TEXT, w);
    let g = elided(ui, start.trim_end(), caption(), MUTED, w);
    let top = r.center().y - (t.size().y + 2.0 + g.size().y) / 2.0;
    let gy = top + t.size().y + 2.0;
    p.galley(pos2(r.left() + 50.0, top), t, TEXT);
    p.galley(pos2(r.left() + 50.0, gy), g, MUTED);
    resp
}

fn title_font() -> egui::FontId {
    semibold(19.0)
}

const SUGGEST_H: f32 = 76.0;
/// The pair screen's idle halo repaints at about 24 fps: slow motion, half the frames of the live effects.
const HALO_MS: u64 = 42;
/// How long the ambient backdrop drifts after a screen opens, when nothing is working.
const DRIFT_FOR: f64 = 4.0;
/// The composer grows to five lines of text.
const COMPOSER_MAX: f32 = 5.0 * 20.0 + 32.0;

fn suggestion_card(ui: &mut Ui, kind: Icon, title: &str, goal: &str) -> egui::Response {
    let (rect, resp) = ui.allocate_exact_size(vec2(212.0, SUGGEST_H), Sense::click());
    let r = widgets::press(&resp, rect);
    let p = ui.painter();
    p.rect(r, R_CARD, if resp.is_pointer_button_down_on() { RAISED } else { SURFACE.gamma_multiply(0.94) }, Stroke::new(1.0, LINE), egui::StrokeKind::Inside);
    let ic = pos2(r.left() + 26.0, r.top() + 26.0);
    p.circle_filled(ic, 14.0, ACCENT.gamma_multiply(0.12));
    icon(p, kind, ic, 16.0, LIME);
    let t = elided(ui, title, semibold(14.0), TEXT, r.width() - 60.0);
    p.galley(pos2(r.left() + 48.0, ic.y - t.size().y / 2.0), t, TEXT);
    let g = elided(ui, goal, caption(), MUTED, r.width() - 32.0);
    p.galley(pos2(r.left() + 14.0, r.bottom() - 14.0 - g.size().y), g, MUTED);
    resp
}

fn drawer_width(screen: Rect) -> f32 {
    (screen.width() * 0.84).min(330.0)
}

fn nav_row(ui: &mut Ui, kind: Icon, label: &str, selected: bool) -> egui::Response {
    let (rect, resp) = ui.allocate_exact_size(vec2(ui.available_width(), 48.0), Sense::click());
    let p = ui.painter();
    if selected || resp.is_pointer_button_down_on() {
        p.rect_filled(rect, 14.0, RAISED);
    }
    let c = pos2(rect.left() + 26.0, rect.center().y);
    if selected {
        icon_filled(p, kind, c, 20.0, TEXT, RAISED);
    } else {
        icon(p, kind, c, 20.0, MUTED);
    }
    p.text(pos2(rect.left() + 50.0, rect.center().y), Align2::LEFT_CENTER, label, medium(16.0), if selected { TEXT } else { TEXT.gamma_multiply(0.85) });
    resp
}

fn run_row(ui: &mut Ui, run: &Run, open: bool, time: f64) -> egui::Response {
    let (rect, resp) = ui.allocate_exact_size(vec2(ui.available_width(), 56.0), Sense::click());
    let p = ui.painter();
    if open || resp.is_pointer_button_down_on() {
        p.rect_filled(rect, 14.0, RAISED);
    }
    let color = run_color(&run.status);
    widgets::status_dot(p, pos2(rect.left() + 18.0, rect.top() + 20.0), color, working(&run.status), time);
    let g = elided(ui, &run.goal, medium(15.0), TEXT, rect.width() - 44.0);
    p.galley(pos2(rect.left() + 32.0, rect.top() + 11.0), g, TEXT);
    let sub = format!("{} · {}", widgets::sentence(&run.status), task_count(run));
    let s = elided(ui, &sub, caption(), MUTED, rect.width() - 44.0);
    p.galley(pos2(rect.left() + 32.0, rect.top() + 31.0), s, MUTED);
    resp
}

/// Swallows taps on `rect` (drawn after what it covers, so it is hit first).
fn block(ui: &mut Ui, rect: Rect, salt: &str) {
    let _ = ui.interact(rect, Id::unique(salt), Sense::click_and_drag());
}

/// Whether content drawn through `tf` sits anywhere in `rect` more than a point and a half from where it is laid
/// out. A visual transform moves only what is painted: the content is still hit where it is laid out, so while
/// this holds, its taps must be blocked (they would land on whatever is laid out under the finger).
pub(crate) fn displaced(tf: TSTransform, rect: Rect) -> bool {
    // scale and move: a point's displacement is linear in the point, so the corners bound it
    [rect.left_top(), rect.right_top(), rect.left_bottom(), rect.right_bottom()].into_iter().any(|p| (tf * p).distance(p) > 1.5)
}

/// Draws `add` in its own scope (stable ids under `salt`), inside a growing container when `grow` is given: the
/// content is scaled and moved with it (visuals only: the caller blocks its taps while it is `displaced`) and
/// clipped to the container's shape.
fn layer(ui: &mut Ui, salt: impl std::hash::Hash + std::fmt::Debug, full: Rect, mask: Option<Mask>, add: impl FnOnce(&mut Ui)) {
    #[cfg(test)]
    LAYER_OPACITY.with(|o| o.set(o.get().min(ui.opacity())));
    // every way in draws the content one scope down, as the grow's visual transform does: the content's ids (a
    // list's scroll state) stay the same from inside a transition to the settled screen, so a run's chat, stuck
    // to its bottom while it grew, does not show its top for a frame as it lands
    ui.scope_builder(UiBuilder::new().max_rect(full).id_salt(salt), |ui| match mask {
        None => {
            ui.scope(add);
        }
        Some(Mask::Clip(clip)) => {
            // whole and in place, only cut to the part a sweep has uncovered (taps outside it miss it too)
            ui.set_clip_rect(clip.intersect(ui.clip_rect()));
            ui.scope(add);
        }
        Some(Mask::Grow(g, t, veil)) => {
            let tf = g.content(t);
            // the clip is given in layout space; the visual transform moves it onto the container. The content
            // shows through the fill's opening from the first frame (held at its top), so it is never an empty
            // box, and never over the card it grows out of: that card shows only outside the opening.
            let mut clip = (tf.inverse() * g.iris(t).rect).intersect(ui.clip_rect());
            if let Some(y) = g.first_row() {
                // nothing that lies under the bar at rest (on a run: what has scrolled up) shows in the container,
                // over its first rows or in the room kept there for the card's title
                clip.min.y = clip.min.y.max(y);
            }
            let veil = veil.filter(|v| v.k > 0.001);
            if veil.is_some_and(|v| v.k >= 0.999) {
                // wholly blended into the container: nothing of it is drawn, not even outside the round corners
                clip = Rect::from_min_size(clip.min, Vec2::ZERO);
            }
            ui.set_clip_rect(clip);
            ui.with_visual_transform(tf, |ui| {
                add(ui);
                if let Some(v) = veil {
                    // the container's own colour over the content, in the content's layout space (the transform
                    // moves it onto the container), cut to the opening the content shows through
                    let inv = tf.inverse();
                    let shape: Vec<Pos2> = g.iris(t).outline().into_iter().map(|q| inv * q).collect();
                    let k = motion::ease_in_out(t);
                    paint::fill_outline(ui.painter(), &shape, |q| morph::blend(v.from, v.ground.at(v.full, tf * q), k).gamma_multiply(v.k));
                }
            });
        }
    });
}

/// A filled circle whose colour is given point by point (rings close enough to follow a radial glow).
fn disc(p: &egui::Painter, c: Pos2, r: f32, color: impl Fn(Pos2) -> Color32) {
    if r <= 0.5 {
        return;
    }
    const N: u32 = 64;
    let rings: Vec<f32> = [8.0, 20.0, 33.3, 50.0, 74.0, 110.0, 180.0, 300.0, 500.0, 800.0, 1300.0].into_iter().filter(|&d| d < r).chain([r]).collect();
    let mut m = egui::Mesh::default();
    m.colored_vertex(c, color(c));
    for &d in &rings {
        for i in 0..N {
            let q = c + Vec2::angled(i as f32 / N as f32 * std::f32::consts::TAU) * d;
            m.colored_vertex(q, color(q));
        }
    }
    for i in 0..N {
        m.add_triangle(0, 1 + i, 1 + (i + 1) % N);
    }
    for k in 1..rings.len() as u32 {
        let (a0, b0) = (1 + (k - 1) * N, 1 + k * N);
        for i in 0..N {
            let j = (i + 1) % N;
            m.add_triangle(a0 + i, a0 + j, b0 + i);
            m.add_triangle(a0 + j, b0 + j, b0 + i);
        }
    }
    p.add(egui::Shape::mesh(m));
}

/// How a screen drawn inside a transition is masked.
#[derive(Clone, Copy, Debug)]
enum Mask {
    /// Inside a container growing out of a card or row, at that progress, blended this far into the container's
    /// own colour (a screen shrinking back into its card leaves before the container lands).
    Grow(morph::Grow, f32, Option<Veil>),
    /// Whole and in place, showing only inside this rectangle (a tab sweep).
    Clip(Rect),
}

/// A screen's content blending into its container's colour: `k` how far (0..1), `from` the colour of the shape
/// the container grew out of, `ground` the background the container's colour turns into.
#[derive(Clone, Copy, Debug)]
struct Veil {
    k: f32,
    from: Color32,
    ground: backdrop::Backdrop,
    full: Rect,
}

/// Paints the background over `full`, `k` of the way (0..1): the screen under a grow blending into it.
fn sink(p: &egui::Painter, ground: &backdrop::Backdrop, full: Rect, k: f32) {
    if k <= 0.001 {
        return;
    }
    paint::fill_outline(p, &paint::rounded_outline(full, [0.0; 4]), |q| ground.at(full, q).gamma_multiply(k));
}

/// Where a tab sweep's front is at `e` (eased): from `start` (the tab bar) up to the top of `full`.
fn sweep_front(full: Rect, start: f32, e: f32) -> f32 {
    start + (full.top() - start) * e.clamp(0.0, 1.0)
}

// Tests: the lowest opacity any screen was drawn at (a screen is never faded, so it stays 1), and the screens
// whose bar titles were drawn.
#[cfg(test)]
thread_local! {
    static LAYER_OPACITY: std::cell::Cell<f32> = const { std::cell::Cell::new(1.0) };
    static BAR_TITLES: std::cell::RefCell<Vec<String>> = const { std::cell::RefCell::new(Vec::new()) };
    static FLEW: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

/// Home's slowly turning arcs (the backdrop under them is the shared one).
fn arcs(p: &egui::Painter, rect: Rect, drift: f64) {
    let t = if motion::reduced() { 0.0 } else { drift as f32 };
    let s = rect.width().min(rect.height());
    let c = rect.center() - vec2(0.0, rect.height() * 0.06);
    motion::arc(p, c, s * 0.46, t * 0.12, 1.9, ACCENT.gamma_multiply(0.26));
    motion::arc(p, c, s * 0.62, -t * 0.08 + 2.4, 1.3, TEAL.gamma_multiply(0.21));
    motion::arc(p, c, s * 0.78, t * 0.05 + 4.0, 0.9, ACCENT.gamma_multiply(0.14));
}

/// The width, in points, the layout is designed for: the UI is zoomed so the screen is about this wide, so it keeps
/// its proportions from a small phone to a large one.
const DESIGN_W: f32 = 392.0;

/// The zoom for a screen `w` points wide at zoom 1 (Android's own density already applied): it maps the width to
/// [`DESIGN_W`], held between 0.9 (a very narrow phone keeps its text readable) and 1.3 (a tablet or a phone
/// turned sideways does not blow up).
fn design_zoom(w: f32) -> f32 {
    if !w.is_finite() || w <= 0.0 { 1.0 } else { (w / DESIGN_W).clamp(0.9, 1.3) }
}

/// Keeps the zoom at [`design_zoom`] for the screen as it is now: on start, on rotation and on any resize. The
/// insets, the keyboard and every layout read points, so they follow it on the next frame.
fn fit_zoom(ctx: &egui::Context) {
    let z = ctx.zoom_factor();
    let want = design_zoom(ctx.viewport_rect().width() * z);
    if (want - z).abs() > 0.004 {
        ctx.set_zoom_factor(want);
    }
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
                return bars(r.top as f32 / ppp, r.bottom as f32 / ppp, h);
            }
        }
        (32.0, 24.0)
    }
    #[cfg(not(target_os = "android"))]
    {
        #[cfg(test)]
        if let Some(i) = ctx.data(|d| d.get_temp::<(f32, f32)>(Id::unique("test-insets"))) {
            return i; // a test's status bar and keyboard
        }
        let _ = ctx;
        (0.0, 0.0)
    }
}

/// The top and bottom insets from where the content view starts and ends on a screen `h` points tall.
/// Never panics: the keyboard cap (60 % of the screen) is at least the 16 pt floor even on a tiny window, and
/// a NaN from a size Android has not reported yet falls back to the same insets as no content rect at all.
#[cfg_attr(not(target_os = "android"), allow(dead_code))] // only Android has system bars; tests call it everywhere
fn bars(content_top: f32, content_bottom: f32, h: f32) -> (f32, f32) {
    let top = if !content_top.is_finite() { 32.0 } else { content_top.clamp(24.0, 64.0) };
    let gap = h - content_bottom;
    let bottom = if !gap.is_finite() { 24.0 } else { gap.clamp(16.0, (h * 0.6).max(16.0)) };
    (top, bottom)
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

fn accepted(run: &Run) -> usize {
    run.tasks.iter().filter(|t| t.status == "accepted").count()
}

/// "2 of 4 tasks", "No tasks yet".
fn task_count(run: &Run) -> String {
    match run.tasks.len() {
        0 => "No tasks yet".into(),
        1 => format!("{} of 1 task", accepted(run)),
        n => format!("{} of {n} tasks", accepted(run)),
    }
}

fn status_line(run: &Run) -> String {
    let total = run.tasks.len();
    let done = accepted(run);
    // "0 of 0 tasks accepted" reads like a glitch: say the count only once there are tasks
    let count = if total == 0 { String::new() } else { format!(" {done} of {total} tasks accepted.") };
    match run.status.as_str() {
        "planning" => "Planning the tasks.".into(),
        "active" => format!("Working on it.{count}"),
        "paused" if total == 0 => "Paused.".into(),
        "paused" => format!("Paused with {done} of {total} tasks accepted."),
        "blocked" => "Blocked. Check the desktop app.".into(),
        "testing" => "All tasks in. Running the tests.".into(),
        "ready" => format!("Ready to merge.{count}"),
        "cancelled" => "Cancelled.".into(),
        "merged" => "Merged.".into(),
        s => widgets::sentence(s),
    }
}

/// What Medusa is doing right now, for the "thinking" line: the running task, else a status-based phrase.
fn doing(run: &Run) -> Option<String> {
    if !working(&run.status) {
        return None;
    }
    let running: Vec<&str> = run.tasks.iter().filter(|t| t.status == "running").map(|t| t.title.as_str()).collect();
    Some(match (run.status.as_str(), running.as_slice()) {
        ("planning", _) => "Planning the tasks".into(),
        ("testing", _) => "Running the tests".into(),
        (_, [one]) => format!("Working on {one}"),
        (_, [first, rest @ ..]) => format!("Working on {first} and {} more", rest.len()),
        _ => "Reviewing the work".into(),
    })
}

/// Earliest start among the run's running tasks.
fn running_since(run: &Run) -> Option<f64> {
    run.tasks.iter().filter(|t| t.status == "running").filter_map(|t| t.started).reduce(f64::min)
}

fn run_color(status: &str) -> Color32 {
    match status {
        "active" | "testing" => LIME,
        "ready" | "merged" => OK,
        "paused" | "planning" => WARN,
        "blocked" => ERR,
        _ => MUTED,
    }
}

fn task_color(status: &str) -> Color32 {
    match status {
        "running" | "reviewing" => LIME,
        "accepted" => OK,
        "blocked" => ERR,
        _ => FAINT,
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
    eframe::run_native("Medusa", options, Box::new(|cc| Ok(Box::new(App::new(cc)))))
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
mod tests;
