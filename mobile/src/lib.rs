//! Medusa for the phone: egui app shared by desktop (main.rs) and Android (android_main).
//! This file holds the app state, the frame loop and the chrome (top bar, floating tab bar, composer, drawer,
//! sheets, banner, toasts, gestures). The screens are in screens.rs.
mod android;
mod api;
mod backdrop;
mod base64;
mod demo;
#[cfg(debug_assertions)]
mod devshot;
mod halo;
mod icons;
mod ime;
mod morph;
mod motion;
mod paint;
mod recap;
mod scanner;
mod screens;
mod stone;
mod theme;
mod usage;
mod voice;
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

/// What the demo says when a tap would reach the PC.
const DEMO_ONLY: &str = "This is the demo. Pair your PC to do this for real";
const COMPOSER: &str = "composer";
/// How long the splash lasts: the mark draws itself, then its cover shrinks into the first screen's tile.
const SPLASH: f64 = 0.95;
/// How long the green check stays up after a pairing succeeds, before Home.
const PAIRED_HOLD: f64 = 1.3;
/// The widest the floating composer and tab bar grow (points): a tablet keeps them to a phone-like column.
const CHROME_W: f32 = 640.0;
/// Height of the floating tab bar (its capsule, and the round Desktop button beside it).
const TAB_H: f32 = 60.0;
/// Height of the floating header under the status bar: its capsules and the room around them.
const BAR_H: f32 = 64.0;
/// Height of the header's capsules and round buttons.
const CAPSULE_H: f32 = 52.0;
/// How far the list takes to dissolve into the bottom chrome.
const BOTTOM_FADE: f32 = 36.0;
/// The fade under the top bar's solid ground, ending at the bar's bottom edge.
const BAR_FADE: f32 = 14.0;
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

/// The tab bar: Chat (Home and the open run), Tasks (every run and its checklist), Outputs (what the runs made)
/// in the capsule, and Desktop (the paired desktop, its agents and usage, settings) as the round button beside it.
#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
enum Tab {
    Chat,
    Tasks,
    Outputs,
    Desktop,
}

impl Tab {
    const ALL: [Tab; 4] = [Tab::Chat, Tab::Tasks, Tab::Outputs, Tab::Desktop];

    fn icon(self) -> Icon {
        match self {
            Tab::Chat => Icon::Chat,
            Tab::Tasks => Icon::Tasks,
            Tab::Outputs => Icon::Outputs,
            Tab::Desktop => Icon::Laptop,
        }
    }

    /// The test name of its button.
    fn spot(self) -> &'static str {
        match self {
            Tab::Chat => "tab-chat",
            Tab::Tasks => "tab-tasks",
            Tab::Outputs => "tab-outputs",
            Tab::Desktop => "tab-desktop",
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
enum Page {
    Runs,
    Activity,
    History,
    /// Work no agent may change (stone.rs).
    Stones,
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
    Pool { op: &'static str, root: String, revision: u64, id: String, answer: Option<String> },
    Prompts,
    /// The composer's approvals: how far agents go without asking.
    Access,
    /// How strong the next run's models are (from the + sheet).
    Power,
    /// When to start the goal typed in the composer.
    Schedule,
    /// Removing a scheduled goal (its id).
    Unschedule(String),
    /// Sharing the recap of the run in `App::share`.
    Share,
    /// Releasing a stone (its id), so agents may change that work again.
    Unstone(String),
}

/// A row of the + sheet.
#[derive(Clone, PartialEq, Debug)]
enum Add {
    Attach,
    /// The thinking power, with the level it is at.
    Power,
    /// Keep the typed goal to start again later.
    Save,
    /// Start the typed goal at a time.
    Schedule,
    /// A kept goal, shown while the composer is empty.
    Saved(String),
    Starter(usize),
}

/// The approval levels, as the desktop's composer pill names them (src/labels.ts): what is sent, the name, what
/// it means.
const ACCESS: [(&str, &str, &str); 3] = [
    ("ask", "Ask for approval", "You approve the plan first; risky work stops"),
    ("auto", "Approve for me", "Only stop what looks unsafe"),
    ("full", "Full access", "Internet and any file; turned on at your PC"),
];

/// The thinking power levels, as the desktop's composer pill names them (src/power.ts): what is sent, the name,
/// what it means.
const POWER: [(&str, &str, &str); 4] = [
    ("low", "Low", "A strong lead with light, cheap workers"),
    ("medium", "Medium", "A strong lead with balanced workers"),
    ("high", "High", "Strong models that think carefully"),
    ("max", "Max", "The strongest models, thinking the most"),
];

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
    /// Showing the made-up desktop from the pair screen's Try the demo (checklist #16): nothing is sent anywhere.
    demo: bool,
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
    /// Files to send with the goal (name and bytes), picked with +; at most 3.
    files: Vec<(String, Vec<u8>)>,
    focus: bool,
    /// A goal just sent: it shows at once as the user's message (Home turns into its run) until the run arrives.
    pending: Option<String>,
    /// The goal of the start in flight, until the desktop answers. Unlike `pending` (the message on Home, which
    /// New run clears), it outlives any screen change, so a start that fails still gives its goal back.
    starting: Option<String>,
    /// The Tasks tab's search, while open: what is typed (runs filter as it changes).
    search: Option<String>,
    /// The search field takes the focus on its next frame (it just opened).
    focus_search: bool,
    /// The last words searched, which the results keep as they shrink back into the search button.
    search_last: String,
    /// The Tasks tab's "Important" section is open.
    important_open: bool,
    /// A task link tapped in a run's chat: the run, the task, and when (its checklist row lights up briefly).
    task_focus: Option<(String, String, f64)>,
    /// Where a run opened from the Tasks or Outputs tab came from: Back (and its shrink) returns there.
    run_from: Option<(Tab, Option<Page>)>,
    /// After a start: the newest run id before it, so the new run opens once it shows up.
    await_new: Option<String>,
    sheet: Option<Sheet>,
    /// The sheet last shown, kept while it slides away.
    sheet_last: Option<Sheet>,
    /// How far a finger has pulled the sheet down, in points.
    sheet_drag: f32,
    busy: bool,
    /// Actions sent and not yet answered; `busy` while any is.
    in_flight: u32,
    /// Voice typing: recording (the mic was tapped once), or the PC is writing a recording down.
    listening: bool,
    writing: bool,
    last_op: String,
    /// The run the last action was for (its button says what is happening while it runs).
    last_run: String,
    /// Draft text answers for team pool jobs, keyed by job id so snapshot updates keep edits.
    pool_answers: std::collections::HashMap<String, String>,
    /// The job id of the poolAnswer action in flight, so the draft clears only on success.
    answering_job: Option<String>,
    /// When the link last started connecting: the "Connecting to your desktop" line waits 300 ms, so a fast
    /// connection shows nothing at all.
    conn_at: f64,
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
    verification: String,
    /// The pair screen's dash halo and the reversed drops a tap starts.
    halo: halo::Halo,
    /// The halo turns and breathes this frame (pair screen only, about 24 fps).
    halo_idle: bool,
    // Settings edits these drafts; Save and reconnect commits them, leaving Settings throws them away.
    edit_host: String,
    edit_port: String,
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
    /// A tab switch in flight: each tab's page on its way into or out of its button, the page heading in last
    /// (drawn on top). Empty at rest; while it runs, `nav` is empty and each page holds its own grow.
    tabs: Vec<TabArea>,
    /// The tab pages' shapes drawn last, and their progress (tests read them).
    last_tabs: Vec<(Screen, morph::TabMorph, f32)>,
    /// The alerts permission is asked once a launch, on the first live snapshot.
    asked_alerts: bool,
    /// The task whose changes are open under its row on the run screen (run, task), and what the desktop sent.
    changes: Option<(String, String, Option<api::Diff>)>,
    /// The finger resting on a finished step (stone.rs).
    hold: Option<stone::Hold>,
    /// The share sheet's run, switches and pictures (recap.rs), kept until the sheet has slid away.
    share: Option<recap::Share>,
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
    drawer_at: f64,
    /// A live status dot pulses on screen (about 11 fps).
    ambient: bool,
    /// Live status that moves faster (typing dots, a running task's arc) is on screen (about 30 fps).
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
    Tasks,
    /// Tasks while searching: the results grow out of the search button and shrink back into it.
    Search,
    Outputs,
    Desktop,
    /// A page, one level into a tab (All runs and Settings from Tasks; Settings, Activity, History and About from
    /// Desktop).
    Page(Tab, Page),
}

impl Screen {
    /// Pages sit one level in and open runs one more (a run opens from a page's list too): going in grows the
    /// screen out of its row or card, coming out shrinks it back.
    fn depth(&self) -> u8 {
        match self {
            Screen::Run(_) => 2,
            Screen::Page(..) | Screen::Search => 1,
            _ => 0,
        }
    }

    fn is_home(&self) -> bool {
        matches!(self, Screen::Home | Screen::Run(_))
    }

    /// Screens with the composer at the bottom: the chat (Home and a run) and the Tasks overview.
    fn has_composer(&self) -> bool {
        matches!(self, Screen::Home | Screen::Run(_) | Screen::Tasks | Screen::Search)
    }

    /// The tab this screen belongs to: moving between tabs sweeps, moving within one grows.
    fn tab(&self) -> Tab {
        match self {
            Screen::Home | Screen::Run(_) => Tab::Chat,
            Screen::Tasks | Screen::Search => Tab::Tasks,
            Screen::Outputs => Tab::Outputs,
            Screen::Desktop => Tab::Desktop,
            Screen::Page(t, _) => *t,
        }
    }

    /// The thing this screen grows out of when nothing more specific opened it.
    fn anchor(&self) -> Anchor {
        match self {
            Screen::Run(id) => Anchor::Run(id.clone()),
            Screen::Page(_, p) => Anchor::Page(*p),
            Screen::Search => Anchor::Search,
            s => Anchor::Tab(s.tab()),
        }
    }

    fn backdrop(&self) -> backdrop::Backdrop {
        use backdrop::Backdrop as B;
        match self {
            Screen::Home => B::HOME,
            Screen::Run(_) => B::RUN,
            Screen::Tasks | Screen::Search => B::LIST,
            Screen::Outputs => B::HISTORY,
            Screen::Desktop => B::AGENTS,
            Screen::Page(_, Page::Settings) => B::SETTINGS,
            Screen::Page(_, Page::Runs | Page::Activity | Page::Stones) => B::MORE,
            Screen::Page(_, Page::History) => B::HISTORY,
            Screen::Page(_, Page::About) => B::ABOUT,
        }
    }
}

/// What [`App::show_as`] puts aside: the state that decides what a screen shows.
type Shown = (Tab, Option<Page>, Option<String>, f32, Pull, bool, Option<String>);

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
    /// Settings' pairing rows and the offline screen's "Pair again".
    PairRow,
    Composer,
    /// The pairing tile.
    Tile,
    /// The Home greeting's mark.
    Mark,
    /// The button that opened the sheet.
    Sheet,
    /// Tasks' search button.
    Search,
}

/// Where an anchor was last drawn: its shape, its fill colour, and when.
#[derive(Clone, Copy, Debug)]
struct Spot {
    shape: morph::Shape,
    fill: Color32,
    at: f64,
}

/// A screen change in flight: `top` grows out of an anchor on `base` (progress 1) or shrinks back into it (0).
/// A navigation the other way mid-flight turns the same progress around. A screen one level in (a run, a page,
/// the pair screen) grows out of the card or row that opened it; a switch between tabs is a [`TabArea`] morph.
#[derive(Clone, Debug)]
struct Nav<S> {
    base: S,
    top: S,
    drive: motion::Drive,
    hint: Option<Anchor>,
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

/// 0 below `a`, 1 above `b`, eased between.
fn smooth(a: f32, b: f32, x: f32) -> f32 {
    motion::ease((x - a) / (b - a))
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
    fn new(from: S, to: S, back: bool, hint: Option<Anchor>) -> Self {
        let mut drive = motion::Drive::brisk(if back { 1.0 } else { 0.0 });
        drive.set(if back { 0.0 } else { 1.0 });
        let leave = Leave::default();
        if back { Nav { base: to, top: from, drive, hint, leave } } else { Nav { base: from, top: to, drive, hint, leave } }
    }

    /// Steps the transition to `now`; returns its progress.
    fn step(&mut self, now: f64) -> f32 {
        let t = self.drive.step(now);
        self.leave.follow(t, self.drive.target() >= 0.5, now);
        t
    }

    fn heading(&self) -> &S {
        if self.drive.target() >= 0.5 { &self.top } else { &self.base }
    }
}

/// One tab's page in a tab switch: it grows out of its button in the tab bar into the whole page (`open` 1), or
/// shrinks back into it (0), as a shape with its live content inside ([`morph::TabMorph`]). A switch runs two at
/// once (the page left shrinks into its button while the tapped tab's grows out of its own), and a tap on a third
/// tab mid-way adds a third: every page keeps going from where it is, none jumps. `screen` is where the page is
/// (or is heading, while a grow inside it, `nav`, is still in flight: a run opened just before the switch).
#[derive(Clone, Debug)]
struct TabArea {
    screen: Screen,
    open: motion::Drive,
    nav: Option<Nav<Screen>>,
    /// What the page grows out of when it was opened by something other than its tab button (the header's
    /// avatar, the project capsule): it shrinks back into that too. None: its tab button.
    from: Option<Spot>,
}

impl TabArea {
    fn new(screen: Screen, from: f32, to: f32, nav: Option<Nav<Screen>>) -> Self {
        let mut open = motion::Drive::morph(from);
        open.set(to);
        TabArea { screen, open, nav, from: None }
    }

    /// Where the page is heading.
    fn heading(&self) -> &Screen {
        self.nav.as_ref().map_or(&self.screen, |n| n.heading())
    }

    /// The tab whose button the page grows out of and shrinks back into.
    fn tab(&self) -> Tab {
        self.heading().tab()
    }

    /// The tab bar's index for this page as drawn (a run growing out of another tab's row is between the two).
    fn index(&self) -> f32 {
        match &self.nav {
            Some(n) => tab_index(n.base.tab()) + (tab_index(n.top.tab()) - tab_index(n.base.tab())) * n.drive.value(),
            None => tab_index(self.screen.tab()),
        }
    }

    /// The background as drawn.
    fn backdrop(&self) -> backdrop::Backdrop {
        match &self.nav {
            Some(n) => n.base.backdrop().lerp(&n.top.backdrop(), n.drive.value()),
            None => self.screen.backdrop(),
        }
    }
}

/// How much of a tab page's way (0..1) is spent hidden in its button, under the tab bar.
const TAB_TUCK: f32 = 0.06;

/// A tab's place in the tab bar (Desktop's round button last).
fn tab_index(t: Tab) -> f32 {
    t as usize as f32
}

/// Whether going from `old` to `new` (with what was pressed, `hint`) is a switch between tabs, shown by the tabs'
/// pages morphing into and out of their buttons: the tab changes, and neither is a run opening from (or closing
/// back into) another tab's card or row, nor a screen opened by a press of something else (a drawer row, the
/// composer), which grows out of that instead.
fn tab_switch(old: &Screen, new: &Screen, hint: Option<&Anchor>) -> bool {
    let into_run = |a: &Screen, b: &Screen| matches!(b, Screen::Run(_)) && !matches!(a, Screen::Home | Screen::Run(_));
    old.tab() != new.tab() && !into_run(old, new) && !into_run(new, old) && hint.is_none_or(|h| matches!(h, Anchor::Tab(_)))
}

/// One area's screen follows `cur` by a grow: a grow in flight towards or from `cur` turns around; otherwise a
/// new one starts from where the area is heading. Returns whether a new one started, and whether it goes back.
fn regrow(shown: &mut Screen, nav: &mut Option<Nav<Screen>>, cur: &Screen, hint: Option<Anchor>) -> Option<bool> {
    if let Some(n) = nav {
        if *cur == n.top {
            n.drive.set(1.0);
            return None;
        } else if *cur == n.base {
            n.drive.set(0.0);
            return None;
        }
        // somewhere else altogether: start over from where this one was heading
        *shown = n.heading().clone();
        *nav = None;
    }
    if *cur == *shown {
        return None;
    }
    let old = std::mem::replace(shown, cur.clone());
    let back = cur.depth() < old.depth();
    *nav = Some(Nav::new(old, cur.clone(), back, hint));
    Some(back)
}

/// Steps a grow in flight; once it lands, the area shows where it went.
fn step_nav(shown: &mut Screen, nav: &mut Option<Nav<Screen>>, time: f64) {
    if let Some(n) = nav {
        let t = n.step(time);
        if !n.drive.moving() {
            *shown = if t >= 1.0 { n.top.clone() } else { n.base.clone() };
            *nav = None;
        }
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
            demo: false,
            tab: Tab::Chat,
            run: None,
            page: None,
            drawer: false,
            conn: Conn::Connecting,
            link: None,
            actions: channel(),
            snap: None,
            goal: String::new(),
            files: Vec::new(),
            focus: false,
            pending: None,
            starting: None,
            search: None,
            focus_search: false,
            search_last: String::new(),
            important_open: true,
            task_focus: None,
            run_from: None,
            await_new: None,
            sheet: None,
            sheet_last: None,
            sheet_drag: 0.0,
            busy: false,
            in_flight: 0,
            listening: false,
            writing: false,
            last_op: String::new(),
            last_run: String::new(),
            pool_answers: Default::default(),
            answering_job: None,
            conn_at: 0.0,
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
            verification: String::new(),
            halo: halo::Halo::default(),
            halo_idle: false,
            edit_host: String::new(),
            edit_port: String::new(),
            splash: None,
            nav_at: 0.0,
            entered: 0.0,
            still: false,
            scaled: false,
            shown: Screen::Home,
            nav: None,
            tabs: Vec::new(),
            last_tabs: Vec::new(),
            asked_alerts: false,
            changes: None,
            hold: None,
            share: None,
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
            drawer_at: 0.0,
            ambient: false,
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
            sheet_hide: (0.0, 0.0),
        }
    }

    fn new(cc: &eframe::CreationContext<'_>) -> Self {
        theme::style(&cc.egui_ctx);
        android::register(&cc.egui_ctx);
        #[cfg(target_os = "android")]
        let saved = android::remote_secret(None).and_then(|s| serde_json::from_str::<Saved>(&s).ok());
        #[cfg(not(target_os = "android"))]
        let saved: Option<Saved> = cc.storage.and_then(|s| eframe::get_value(s, eframe::APP_KEY));
        let mut app = Self::blank();
        app.fit_zoom = true;
        if let Some(s) = saved.filter(|s| s.token.contains('.') && api::pair_target(&s.host, &s.port, "AAAAAA").is_ok()) {
            (app.host, app.port, app.token) = (s.host, s.port, s.token);
        }
        // dev only, with devshot: MEDUSA_SCREEN=pair | pair-code | pair-new | pair-ok | home | new | tasks | search | outputs
        // | desktop | settings | runs | activity | history | about | drawer | <run id> | <run id>! (`!` = the cancel
        // sheet); MEDUSA_GOAL=<text> types into the composer, MEDUSA_SEARCH=<text> into the search; MEDUSA_DEMO=1
        // shows a made-up desktop (devshot.rs) instead of connecting.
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
                "tasks" => app.tab = Tab::Tasks,
                "search" => (app.tab, app.search) = (Tab::Tasks, Some(std::env::var("MEDUSA_SEARCH").unwrap_or_default())),
                "outputs" => app.tab = Tab::Outputs,
                "desktop" | "agents" | "more" => app.tab = Tab::Desktop,
                "settings" => (app.tab, app.page) = (Tab::Desktop, Some(Page::Settings)),
                "runs" => (app.tab, app.page) = (Tab::Tasks, Some(Page::Runs)),
                "activity" => (app.tab, app.page) = (Tab::Desktop, Some(Page::Activity)),
                "history" => (app.tab, app.page) = (Tab::Desktop, Some(Page::History)),
                "about" => (app.tab, app.page) = (Tab::Desktop, Some(Page::About)),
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
        (app.pair_host, app.pair_port) = (app.host.clone(), app.port.clone());
        if !app.host.is_empty() && !app.token.is_empty() {
            app.connect(&cc.egui_ctx);
        }
        #[cfg(debug_assertions)]
        if std::env::var("MEDUSA_DEMO").is_ok() && app.paired {
            let snap = demo::demo(now_ms());
            let snap = if std::env::var("MEDUSA_DEMO").as_deref() == Ok("long") { devshot::long(snap, now_ms()) } else { snap };
            (app.link, app.snap, app.conn) = (None, Some(snap), Conn::Live);
        }
        app
    }

    /// Deep links only prefill the invitation. Require the code from the trusted desktop.
    fn on_link(&mut self, _ctx: &egui::Context, uri: &str, now: f64) {
        // a tapped alert: its run opens (an id it no longer has shows the run's own "not found")
        if let Some(id) = run_link(uri) {
            if self.paired {
                self.open_run(&id);
            }
            return;
        }
        let Some(t) = api::parse_link(uri) else {
            self.say("That pairing link is not valid. Scan the QR code again.", ERR, now, 5.0);
            return;
        };
        self.cancel_pair(); // a newer link wins over an exchange still in flight
        self.close_scanner();
        (self.pair_host, self.pair_port, self.code) = (t.host.clone(), t.port.clone(), t.code.clone());
        (self.drawer, self.sheet) = (false, None);
        self.pair_token = uri.into();
        self.code.clear();
        (self.pair_open, self.pair_mode) = (self.paired, PairMode::Code);
    }

    /// Exchanges the code for the token. No bearer token is sent; a newer attempt drops the older result.
    fn begin_pair(&mut self, ctx: &egui::Context, t: api::Target) {
        let (tx, rx) = channel();
        let mut bytes = [0; 4];
        if getrandom::getrandom(&mut bytes).is_err() {
            self.pair = PairState::Error("Could not create a verification number.".into(), ctx.input(|i| i.time));
            return;
        }
        self.verification = format!("{:06}", u32::from_ne_bytes(bytes) % 1_000_000);
        api::spawn_pair(t.clone(), self.verification.clone(), tx, ctx.clone());
        (self.pair_to, self.pair_rx, self.pair) = (Some(t), Some(rx), PairState::Pairing);
    }

    fn on_pair(&mut self, ctx: &egui::Context, res: Result<String, String>, now: f64) {
        let Some(t) = self.pair_to.take() else { return }; // cancelled meanwhile
        match res {
            Ok(token) => {
                (self.host, self.port, self.token) = (t.host, t.port, token);
                self.remember_desktop(now);
                self.pair_token.clear();
                self.code.clear();
                (self.pair_open, self.tab, self.page, self.run) = (false, Tab::Chat, None, None);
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
        self.demo = false;
        (self.link, self.paired, self.page, self.run, self.tab, self.search) = (None, false, None, None, Tab::Chat, None);
        (self.snap, self.conn, self.sheet, self.drawer, self.busy) = (None, Conn::Connecting, None, false, false);
        (self.await_new, self.pending, self.starting, self.in_flight) = (None, None, None, 0); // a run started before unpairing must not open later
        self.pool_answers.clear();
        self.answering_job = None;
        self.host.clear();
        self.token.clear();
        #[cfg(target_os = "android")]
        android::remote_secret(Some(""));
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
            (Tab::Chat, _, Some(id)) => Screen::Run(id.clone()),
            (Tab::Chat, _, None) => Screen::Home,
            (t, Some(p), _) => Screen::Page(t, p),
            (Tab::Tasks, None, _) if self.search.is_some() => Screen::Search,
            (Tab::Tasks, None, _) => Screen::Tasks,
            (Tab::Outputs, None, _) => Screen::Outputs,
            (Tab::Desktop, None, _) => Screen::Desktop,
        }
    }

    /// Puts the state that decides what a screen shows to `s`, and returns what was there.
    fn show_as(&mut self, s: &Screen) -> Shown {
        let saved = (self.tab, self.page, self.run.clone(), self.scroll, self.pull, self.still, self.search.clone());
        // the overview under the results shows as it is; the results shrinking back keep the last words searched
        self.search = match s {
            Screen::Search => Some(self.search.clone().unwrap_or_else(|| self.search_last.clone())),
            _ => None,
        };
        match s {
            Screen::Home => (self.tab, self.run) = (Tab::Chat, None),
            Screen::Run(id) => (self.tab, self.run) = (Tab::Chat, Some(id.clone())),
            Screen::Page(t, p) => (self.tab, self.page) = (*t, Some(*p)),
            s => (self.tab, self.page) = (s.tab(), None),
        }
        self.still = true;
        saved
    }

    fn restore(&mut self, saved: Shown) {
        (self.tab, self.page, self.run, self.scroll, self.pull, self.still, self.search) = saved;
    }

    /// Remembers where `anchor` is drawn this frame (only for the screen as it really sits, not one being
    /// scaled inside a transition).
    fn anchor(&mut self, anchor: Anchor, rect: Rect, radius: f32, fill: Color32, time: f64) {
        // what was just pressed keeps its place: another drawing of the same thing (the run's card under the row
        // tapped, the tab button the header's avatar stands for) does not take it over
        if !self.still && !self.scaled && self.nav_hint.as_ref() != Some(&anchor) {
            self.anchors.insert(anchor, Spot { shape: morph::Shape::new(rect, radius), fill, at: time });
        }
    }

    /// The tap that changes the screen names what the next screen grows out of.
    fn hint(&mut self, anchor: Anchor, rect: Rect, radius: f32, fill: Color32, time: f64) {
        self.anchors.insert(anchor.clone(), Spot { shape: morph::Shape::new(rect, radius), fill, at: time });
        self.nav_hint = Some(anchor);
    }

    /// Where an anchor sat in the last moments, if it is still on screen.
    fn spot(&self, anchor: &Anchor, time: f64) -> Option<Spot> {
        self.anchors.get(anchor).filter(|s| time - s.at < 0.35 && s.shape.rect.is_positive()).copied()
    }

    /// The shape a transition grows out of: its hint, else the screen's own anchor, else a card-sized shape in
    /// the middle of `full`.
    fn origin(&self, hint: Option<&Anchor>, own: Anchor, full: Rect, time: f64) -> Spot {
        hint.and_then(|h| self.spot(h, time)).or_else(|| self.spot(&own, time)).unwrap_or(Spot {
            shape: morph::Shape::new(Rect::from_center_size(full.center(), full.size() * vec2(0.8, 0.4)), R_SHEET),
            fill: SURFACE,
            at: time,
        })
    }

    /// Follows the state with the main area's screen: a change starts a transition (out of the anchor that
    /// opened it, or back into it), a change back mid-way turns the transition around from where it is.
    /// The header control a tab was opened from (its avatar, its project capsule), if not its tab button: the
    /// tab bar's own buttons give no hint.
    fn pressed(&self, hint: Option<&Anchor>, time: f64) -> Option<Spot> {
        hint.filter(|h| matches!(h, Anchor::Tab(_))).and_then(|h| self.spot(h, time))
    }

    fn follow_nav(&mut self, time: f64) {
        let cur = self.screen();
        let hint = self.nav_hint.take();
        if self.tabs.is_empty() {
            let old = self.nav.as_ref().map_or(&self.shown, |n| n.heading()).clone();
            let turning = self.nav.as_ref().is_some_and(|n| cur == n.top || cur == n.base);
            if !turning && cur != old && tab_switch(&old, &cur, hint.as_ref()) {
                // the page left shrinks into its button (a grow in flight in it carries on), the tapped tab's
                // page grows out of its own
                let mut new = TabArea::new(cur.clone(), 0.0, 1.0, None);
                new.from = self.pressed(hint.as_ref(), time);
                self.tabs = vec![TabArea::new(old, 1.0, 0.0, self.nav.take()), new];
                self.shown = cur;
                // its entrances do not replay inside a shape that is still growing (they would show it half there)
                self.screen_changed(time, true);
            } else if let Some(back) = regrow(&mut self.shown, &mut self.nav, &cur, hint) {
                self.screen_changed(time, back);
            }
        } else {
            let last = self.tabs.len() - 1;
            let heading = self.tabs[last].heading().clone();
            let turning = self.tabs[last].nav.as_ref().is_some_and(|n| cur == n.top || cur == n.base);
            if cur != heading && !turning && tab_switch(&heading, &cur, hint.as_ref()) {
                // another tab mid-way: its page (still on its way out, or a new one) heads for the page, every
                // other one for its button, each from where it is
                let k = match self.tabs.iter().position(|a| a.tab() == cur.tab()) {
                    Some(k) => k,
                    None => {
                        let mut new = TabArea::new(cur.clone(), 0.0, 1.0, None);
                        new.from = self.pressed(hint.as_ref(), time);
                        self.tabs.push(new);
                        self.tabs.len() - 1
                    }
                };
                let mut area = self.tabs.remove(k);
                for a in &mut self.tabs {
                    a.open.set(0.0);
                }
                area.open.set(1.0);
                if *area.heading() != cur {
                    // a page changed while it was on its way out comes back as it is now
                    (area.screen, area.nav) = (cur.clone(), None);
                }
                self.tabs.push(area);
                self.shown = cur;
                self.screen_changed(time, true);
            } else {
                // within the page heading in (Back, a row): a grow inside its shape
                let area = &mut self.tabs[last];
                if let Some(back) = regrow(&mut area.screen, &mut area.nav, &cur, hint) {
                    self.shown = cur;
                    self.screen_changed(time, back);
                }
            }
        }
        step_nav(&mut self.shown, &mut self.nav, time);
        for a in &mut self.tabs {
            a.open.step(time);
            step_nav(&mut a.screen, &mut a.nav, time);
        }
        // a page back in its button is gone; once only the page heading in is left, and it has landed, the switch
        // is over and its page (and any grow still in flight in it) is the main area again
        let last = self.tabs.len().saturating_sub(1);
        let mut i = 0;
        self.tabs.retain(|a| {
            i += 1;
            i - 1 == last || a.open.moving() || a.open.value() > 0.0
        });
        if self.tabs.len() == 1 && !self.tabs[0].open.moving() && self.tabs[0].open.value() >= 1.0 {
            let a = self.tabs.remove(0);
            (self.shown, self.nav) = (a.screen, a.nav);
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
            self.root_nav = Some(Nav::new(self.root_shown, cur, back, Some(hint)));
            self.root_shown = cur;
            if let Some(nav) = self.nav.take() {
                self.shown = nav.heading().clone();
            }
            self.tabs.clear();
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
        (self.edit_host, self.edit_port) = (self.host.clone(), self.port.clone());
    }

    /// The background for the moment: each screen's own, blended through every transition in flight.
    fn backdrop(&self, time: f64, pairing: bool) -> backdrop::Backdrop {
        use backdrop::Backdrop as B;
        let ok = match self.pair {
            PairState::Success(t) => motion::tween(time, t, 0.5),
            _ => 0.0,
        };
        let pair = B::PAIR.lerp(&B::PAIRED, ok).lerp(&B::SCAN, self.scan.value());
        let of = |s: &Screen| s.backdrop();
        let main = if self.tabs.is_empty() {
            match &self.nav {
                Some(n) => of(&n.base).lerp(&of(&n.top), n.drive.value()),
                None => of(&self.shown),
            }
        } else {
            // every page in a tab switch, by how much of the screen it has
            let (mut acc, mut total) = (self.tabs[0].backdrop(), 0.0);
            for a in &self.tabs {
                let w = a.open.value();
                total += w;
                if total > 1e-4 {
                    acc = acc.lerp(&a.backdrop(), w / total);
                }
            }
            acc
        };
        let side = |r: Root| if r == Root::Pair { pair } else { main };
        match &self.root_nav {
            Some(n) => side(n.base).lerp(&side(n.top), n.drive.value()),
            None => side(if pairing { Root::Pair } else { Root::Main }),
        }
    }

    fn base(&self) -> String {
        #[cfg(test)]
        if self.host == "127.0.0.1" && !self.token.contains('.') {
            return format!("http://127.0.0.1:{}", self.port);
        }
        format!("https://{}:{}", self.host.trim(), self.port.trim())
    }

    fn connect(&mut self, ctx: &egui::Context) {
        self.demo = false; // a real desktop replaces the demo
        let (tx, rx) = channel();
        api::spawn_stream(self.base(), self.token.trim().into(), tx.clone(), ctx.clone());
        self.link = Some((tx, rx)); // dropping the old receiver stops the old stream thread
        self.conn = Conn::Connecting;
        self.conn_at = ctx.input(|i| i.time);
        self.snap = None;
        self.paired = true;
    }

    /// What the screen says while the first snapshot is on its way: nothing for the first 300 ms (a fast
    /// connection never shows it), then what is happening.
    fn connecting_line(&self, ctx: &egui::Context, time: f64) -> Option<&'static str> {
        if self.snap.is_some() || !matches!(self.conn, Conn::Connecting) || !self.paired {
            return None;
        }
        let at = self.conn_at + CONNECTING_AFTER;
        if time < at {
            ctx.request_repaint_after(Duration::from_secs_f64((at - time).max(0.016)));
            return None;
        }
        Some("Connecting to your desktop…")
    }

    /// Keep phone credentials out of eframe storage on Android.
    fn remember_desktop(&mut self, _time: f64) {
        #[cfg(target_os = "android")]
        {
            let saved = Saved { host: self.host.clone(), port: self.port.clone(), token: self.token.clone() };
            let text = serde_json::to_string(&saved).unwrap_or_default();
            if android::remote_secret(Some(&text)).as_deref() != Some("saved") {
                self.say("Could not securely save pairing. Pair again after restart.", WARN, _time, 5.0);
            }
        }
    }

    fn save_settings(&mut self, ctx: &egui::Context, time: f64) {
        if api::pair_target(self.edit_host.trim(), self.edit_port.trim(), "AAAAAA").is_err() {
            self.say("Use a local IPv4 address and port", ERR, time, 3.0);
            return;
        }
        (self.host, self.port) = (self.edit_host.trim().into(), self.edit_port.trim().into());
        (self.edit_host, self.edit_port) = (self.host.clone(), self.port.clone());
        self.connect(ctx);
        self.remember_desktop(time);
        self.say("Connecting to the new address", WARN, time, 2.5);
    }

    /// The selected repo's approval level (`ask`, `auto` or `full`); an older desktop sends none, which is `auto`.
    fn access(&self) -> &str {
        match self.snap.as_ref().map(|s| s.access.as_str()) {
            Some(a @ ("ask" | "full")) => a,
            _ => "auto",
        }
    }

    /// The selected repo's thinking power; an older desktop sends none, which is `high`.
    fn power(&self) -> &'static str {
        let now = self.snap.as_ref().map_or("", |s| s.power.as_str());
        POWER.iter().find(|p| p.0 == now).map_or("high", |p| p.0)
    }

    /// Try the demo: the app as it looks paired, on a made-up desktop. Nothing is saved, so the next launch opens
    /// the pair screen again, and every action only says that it needs a real PC.
    fn start_demo(&mut self, time: f64) {
        (self.link, self.paired, self.demo, self.conn) = (None, true, true, Conn::Live);
        (self.snap, self.tab, self.page, self.run) = (Some(demo::demo(now_ms())), Tab::Chat, None, None);
        self.say("A made-up desktop. Nothing you tap reaches a PC", OK, time, 3.5);
    }

    fn act(&mut self, ctx: &egui::Context, body: serde_json::Value) {
        if self.demo {
            self.say(DEMO_ONLY, WARN, ctx.input(|i| i.time), 3.5);
            return;
        }
        if self.link.is_some() {
            self.busy = true;
            self.in_flight += 1;
            self.last_op = body["op"].as_str().unwrap_or_default().into();
            self.last_run = body["run"].as_str().unwrap_or_default().into();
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
        let goal = match self.goal.trim() {
            "" => "Look at the attached files.".to_string(),
            g => g.to_string(),
        };
        let files: Vec<_> = self.files.drain(..).map(|(name, data)| serde_json::json!({ "name": name, "data": base64::encode(&data) })).collect();
        // optimistic: the goal is the user's message at once, and the composer is free again; sent from the Tasks
        // tab, the chat comes forward to show it
        self.pending = Some(goal.clone());
        self.starting = Some(goal.clone());
        self.goal.clear();
        if self.tab != Tab::Chat {
            self.nav_hint = Some(Anchor::Composer);
            (self.tab, self.run, self.page, self.search) = (Tab::Chat, None, None, None);
        }
        self.run_from = None;
        android::haptic(android::Haptic::Select);
        self.act(ctx, serde_json::json!({ "op": "start", "goal": goal, "files": files }));
        ctx.memory_mut(|m| m.surrender_focus(Id::unique(COMPOSER))); // closes the soft keyboard
    }

    /// A screen change of the main area is in flight (a grow, or a tab switch).
    #[cfg(test)]
    fn switching(&self) -> bool {
        self.nav.is_some() || !self.tabs.is_empty()
    }

    /// Whether run `id` is growing out of its card or row right now (or shrinking back into it): the card leaves its
    /// goal to the run's own, so the goal never shows twice.
    fn growing(&self, id: &str) -> bool {
        self.nav.as_ref().is_some_and(|n| matches!(&n.top, Screen::Run(r) if r == id))
    }

    /// Opens a run as the Home chat, from anywhere; closes whatever floats over it.
    fn open_run(&mut self, id: &str) {
        (self.tab, self.run, self.page, self.sheet, self.drawer, self.run_from) = (Tab::Chat, Some(id.into()), None, None, false, None);
    }

    /// Opens a run from a row or card on another tab (Tasks, Outputs, a page's list): it grows out of it, and Back
    /// shrinks it back there.
    fn open_run_from(&mut self, id: &str) {
        let from = (self.tab != Tab::Chat).then_some((self.tab, self.page));
        self.open_run(id);
        self.run_from = from;
    }

    /// Switches to `tab` as its button does: a tab opens at its top, and tapping the open tab goes back to its top.
    fn go_tab(&mut self, tab: Tab) {
        self.run_from = None;
        if self.tab == tab && tab == Tab::Chat {
            self.run = None;
        }
        if self.tab == tab {
            self.search = None;
        }
        (self.tab, self.page) = (tab, None);
    }

    /// A fresh Home with the composer focused.
    fn new_run(&mut self) {
        (self.tab, self.run, self.page, self.sheet, self.drawer, self.focus, self.run_from) = (Tab::Chat, None, None, None, false, true, None);
        self.pending = None; // a goal on its way still opens its run once it arrives (and comes back if it fails)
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
            Sheet::Unschedule(id) => {
                self.act(ctx, serde_json::json!({ "op": "unschedule", "id": id }));
                return;
            }
            Sheet::Unstone(id) => {
                self.release_stone(ctx, id);
                return;
            }
            Sheet::Pool { op, root, revision, id, answer } => {
                if self.live() && !self.busy {
                    if let Some(snap) = &self.snap {
                        let Some(pool) = &snap.pool else {
                            self.say("Team workspace changed. Review the latest pool first.", WARN, ctx.input(|i| i.time), 4.0);
                            return;
                        };
                        if snap.root != *root || pool.revision != *revision {
                            self.say("Team workspace changed. Review the latest pool first.", WARN, ctx.input(|i| i.time), 4.0);
                            return;
                        }
                        let job = pool.jobs.iter().find(|j| j.id == *id);
                        let allowed = match *op {
                            "poolPause" => pool.sharing,
                            "poolAccept" => job.is_some_and(|j| j.can_accept),
                            "poolApprove" => pool.can_approve && job.is_some_and(|j| j.can_approve),
                            "poolRelease" => job.is_some_and(|j| j.can_release),
                            "poolAnswer" => job.is_some_and(|j| j.can_answer),
                            _ => false,
                        };
                        if !allowed {
                            self.say("Team action unavailable.", ERR, ctx.input(|i| i.time), 4.0);
                            return;
                        }
                    }
                    let mut body = serde_json::json!({ "op": op, "root": root, "revision": revision, "id": id });
                    if let Some(answer) = answer {
                        let trimmed = answer.trim();
                        if trimmed.is_empty() || trimmed.len() > api::POOL_ANSWER_MAX_BYTES {
                            self.say("Enter a non-empty answer up to 24 KiB.", ERR, ctx.input(|i| i.time), 4.0);
                            return;
                        }
                        body["answer"] = serde_json::Value::String(trimmed.to_string());
                        if self.link.is_some() {
                            self.answering_job = Some(id.clone());
                        }
                    }
                    self.act(ctx, body);
                }
                return;
            }
            Sheet::Prompts | Sheet::Access | Sheet::Power | Sheet::Schedule | Sheet::Share => return,
        };
        self.act(ctx, serde_json::json!({ "op": op, "run": id }));
    }

    /// One step back: the drawer, else the sheet, else the Tasks search, else a page, else the open run, else to
    /// the Chat tab. Returns false on Home with nothing open: there Back belongs to Android, which puts the app in
    /// the background.
    fn back(&mut self) -> bool {
        if self.swipe.is_some() || self.drawer {
            (self.drawer, self.swipe) = (false, None);
        } else if self.sheet.is_some() {
            self.sheet = None;
        } else if self.tab == Tab::Tasks && self.page.is_none() && self.search.is_some() {
            self.search = None;
        } else if self.tab != Tab::Chat && self.page.is_some() {
            self.page = None;
        } else if self.tab == Tab::Chat && self.run.is_some() {
            if let Some((tab, page)) = self.run_from.take() {
                (self.tab, self.page) = (tab, page);
            }
            self.run = None;
        } else if self.tab != Tab::Chat {
            (self.tab, self.search) = (Tab::Chat, None);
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
        // Tasks, Outputs and Desktop at their top, and an open run, show "Can't reach the desktop" in place.
        let offline_screen = self.snap.is_none() && if self.tab == Tab::Chat { self.run.is_some() } else { self.page.is_none() };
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
                    if !self.asked_alerts {
                        self.asked_alerts = true; // once a launch; Android itself never asks twice
                        android::ask_alerts();
                    }
                }
                Msg::Down(why) => self.conn = Conn::Down(why),
                Msg::Ping => {}
                Msg::Heard(r) => {
                    self.writing = false;
                    match r {
                        Ok(words) if !words.trim().is_empty() => {
                            let sep = if self.goal.is_empty() || self.goal.ends_with(char::is_whitespace) { "" } else { " " };
                            self.goal = format!("{}{sep}{}", self.goal, words.trim());
                            self.focus = true;
                            self.toast = None; // clears "Writing it down…"
                        }
                        Ok(_) => toast = Some(("I didn't catch any words. Try again a little closer".into(), ERR, 2.5)),
                        Err(e) => toast = Some((e, ERR, 3.0)),
                    }
                }
                Msg::Diff(run, task, r) => {
                    // only the row still open takes it; a closed or since-changed one drops a late answer
                    if let Some((open_run, open_task, got)) = self.changes.as_mut()
                        && *open_run == run && *open_task == task
                    {
                        *got = Some(r);
                    }
                }
                Msg::Recap(run, show, r) => self.on_recap(&run, show, r, now),
                Msg::Done(op, r) => {
                    // each result is its own action's: a cancel confirmed while a start is on its way neither
                    // speaks for the start nor sends its goal back
                    self.in_flight = self.in_flight.saturating_sub(1);
                    self.busy = self.in_flight > 0;
                    if op == self.last_op {
                        self.last_run.clear(); // its run's button stops saying what is happening
                    }
                    if op == "poolAnswer" {
                        let job_id = self.answering_job.take();
                        if r.is_ok()
                            && let Some(id) = job_id
                        {
                            self.pool_answers.remove(&id);
                        }
                    }
                    let start = op == "start";
                    match r {
                        Ok(note) => {
                            android::haptic(android::Haptic::Confirm);
                            // a started run says so by opening; the others say what was done, or what the desktop
                            // says is left (a merge or schedule waits for a yes at the PC)
                            if start {
                                self.starting = None;
                            } else {
                                toast = Some((note.unwrap_or_else(|| done_message(&op).to_string()), OK, 3.5));
                            }
                        }
                        Err(e) if start => {
                            // the goal that did not start comes back into the composer; with something new typed
                            // there, the toast keeps it instead, so it is never lost
                            (self.pending, self.await_new) = (None, None);
                            android::haptic(android::Haptic::Reject);
                            let msg = match self.starting.take() {
                                Some(goal) if self.goal.trim().is_empty() => {
                                    self.goal = goal;
                                    e
                                }
                                Some(goal) => format!("{}. Not started: “{}”", e.trim_end_matches('.'), clip(&goal, 60)),
                                None => e,
                            };
                            toast = Some((msg, ERR, 6.0));
                        }
                        Err(e) => {
                            android::haptic(android::Haptic::Reject);
                            if op == "stone" {
                                self.stone_refused(now);
                            }
                            toast = Some((e, ERR, 6.0));
                        }
                    }
                }
            }
        }
        if let Some(id) = open {
            self.await_new = None;
            let here = self.pending.take().is_some() && self.nav.is_none() && self.shown == Screen::Home && self.screen() == Screen::Home;
            if here {
                // Home already shows the goal as the run's first message: it simply becomes the run
                (self.run, self.shown) = (Some(id.clone()), Screen::Run(id));
            } else {
                self.nav_hint = Some(Anchor::Composer);
                self.open_run(&id);
            }
        }
        if let Some((msg, color, secs)) = toast {
            self.say(&msg, color, now, secs);
        }
    }
}

/// The run a tapped alert opens: `medusa://run?id=<id>`, an id of letters, digits and dashes.
fn run_link(uri: &str) -> Option<String> {
    let id = uri.strip_prefix("medusa://run?id=")?;
    (!id.is_empty() && id.len() <= 40 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')).then(|| id.to_string())
}

/// `text` cut to `max` characters with an ellipsis, on one line.
fn clip(text: &str, max: usize) -> String {
    let one: String = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if one.chars().count() <= max {
        return one;
    }
    let cut: String = one.chars().take(max.saturating_sub(1)).collect();
    format!("{}…", cut.trim_end())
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
        "save" => "Goal saved",
        "unsave" => "Saved goal removed",
        "schedule" => "Scheduled",
        "unschedule" => "Schedule removed",
        "again" => "Starting again",
        "stone" => "Set in stone. No agent can change it",
        "unstone" => "Released. Agents can change it again",
        "poolPause" => "Pause requested",
        "poolAccept" => "Volunteer request sent",
        "poolApprove" => "Approval sent",
        "poolRelease" => "Release sent",
        "poolAnswer" => "Answer sent",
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
        let (mut push, mut recede) = (0.0, 0.0);
        if !covered && !pairing {
            push = self.drawer_ui(&ctx, top, bottom, time);
            recede = self.sheet_ui(&ctx, bottom, time);
        }
        // the app moves aside with the drawer (pushed, not covered) and settles back a little under a sheet
        let screen = ctx.content_rect();
        let scale = 1.0 - 0.04 * recede.clamp(0.0, 1.0);
        let shift = vec2(push * drawer_width(screen), 0.0) + screen.center().to_vec2() * (1.0 - scale);
        ctx.set_transform_layer(egui::LayerId::background(), egui::emath::TSTransform::new(shift, scale));
        let scan_wake = self.scanner_ui(&ctx, top, bottom, time);
        if !motion::reduced() && time < splash + SPLASH {
            self.splash_ui(&ctx, time - splash, &ground);
        }
        self.toast_ui(&ctx, top, time);

        // repaint only for new data (the stream thread wakes us), timers, toasts and animations; live status ticks
        // at ~30 fps (typing dots, a running task's arc) or ~11 fps (pulsing dots), the pair screen's field at
        // ~24 fps. A window nobody can see (minimised, covered, or on Android in the background) draws nothing
        // that moves: it only wakes for new data, and every loop picks up where it is once it shows again.
        let refreshing = self.snap.as_ref().is_some_and(|s| s.refreshing);
        let busy = motion::take_busy();
        if hidden(&ctx) {
            ctx.request_repaint_after(Duration::from_secs(30));
        } else if busy {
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

    #[cfg(debug_assertions)]
    fn raw_input_hook(&mut self, ctx: &egui::Context, raw: &mut egui::RawInput) {
        devshot::fixed_clock(raw);
        devshot::touch(ctx, raw);
    }

    fn save(&mut self, storage: &mut dyn eframe::Storage) {
        #[cfg(target_os = "android")]
        let s = Saved { host: String::new(), port: String::new(), token: String::new() };
        #[cfg(not(target_os = "android"))]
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
            let left = 1.0 - motion::ease(t / 0.8);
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
        let home = s.has_composer();
        let bar_bottom = full.top() + top + BAR_H;
        let tabs_top = if keyboard { full.bottom() - bottom } else { full.bottom() - bottom.max(10.0) - 10.0 - TAB_H };
        let composer_bottom = if keyboard { full.bottom() - bottom - 8.0 } else { tabs_top - 10.0 };
        let suggest = *s == Screen::Home && self.goal.is_empty() && self.pending.is_none() && !keyboard && full.height() > 560.0;
        let composer_top = composer_bottom - if home { self.composer_h } else { 0.0 };
        let content_bottom = composer_top - if suggest { SUGGEST_H + 10.0 } else { 0.0 };
        // on a tablet or an unfolded phone the composer and the tabs keep to a centred column instead of
        // stretching across the whole screen (on a phone the column is the screen)
        let half = full.width().min(CHROME_W) / 2.0;
        let (left, right) = (full.center().x - half, full.center().x + half);
        Lay {
            pad: Pad { top: bar_bottom - full.top() + 4.0 + 60.0 * banner, bottom: full.bottom() - content_bottom + 16.0 },
            bar: Rect::from_min_max(full.min, pos2(full.right(), bar_bottom)),
            tabs: Rect::from_min_max(pos2(left, tabs_top), pos2(right, tabs_top + TAB_H)),
            composer: Rect::from_min_max(pos2(left + 12.0, composer_top), pos2(right - 12.0, composer_bottom)),
            suggest: suggest.then(|| Rect::from_min_max(pos2(left, composer_top - 10.0 - SUGGEST_H), pos2(right, composer_top - 10.0))),
            fade_top: if home { content_bottom - 28.0 } else { tabs_top - 28.0 },
            keyboard,
        }
    }

    /// The paired app: the current screen scrolls under a top bar, a floating composer (Home) and a floating tab
    /// bar, all drawn over it in the same layer so they win the taps. A screen change draws both screens: the
    /// one underneath, then the other inside a container growing out of (or shrinking back into) the card, row
    /// or tab that opened it. A tab switch draws each tab's page as a shape morphing between its tab button and
    /// the whole page (the one heading in on top). `frozen`: drawn under the pair screen, as it was when that
    /// opened.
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
        let tabs = if frozen { Vec::new() } else { self.tabs.clone() };
        // the screens with a composer (Home, an open run, Tasks) share it: between two of them it stays put as
        // chrome; to or from another screen it belongs to its own side and moves with it
        let composer = |shown: &Screen, nav: Option<&Nav<Screen>>| match nav {
            Some(n) => n.base.has_composer() && n.top.has_composer(),
            None => shown.has_composer(),
        };
        let shared = if tabs.is_empty() { composer(&cur, nav.as_ref()) } else { tabs.iter().all(|a| composer(&a.screen, a.nav.as_ref())) };
        let mut timer = false;
        let lay = self.layout(&cur, full, top, bottom, banner);
        // the screen whose bar shows (one title at a time, never two overlapping or one half cut), how far the bar
        // has come from the other screen's to its own (0.5 to 1: it changes hands half way), and that other
        // screen: what both bars have morphs from one to the other, the old pieces leave before the bar changes
        // hands and the new ones come in after, never cut
        let (bar_screen, bar_k, bar_other);
        self.last_tabs.clear();
        if tabs.is_empty() {
            let shown = if nav.is_some() { self.shown.clone() } else { cur.clone() };
            let (t, bar) = self.draw_area(ui, ctx, &shown, nav.as_ref(), &cur, top, bottom, now, time, banner, shared, ground, None);
            timer |= t;
            (bar_screen, bar_k, bar_other) = bar;
        } else {
            // a tab switch: each page a shape between its tab button and the whole page, the one heading in drawn
            // last (on top); the tab bar, drawn after, covers each button, so a page leaves into its button and
            // comes out of it
            let cells = tab_cells(lay.tabs);
            let mut open: Vec<(f32, Screen)> = Vec::new();
            let target = tab_index(cur.tab());
            // the page coming in enters from the side of the tab it is to the one most on screen; the others leave
            // towards their own side, so a switch reads as the pages lying side by side in the tab bar's order
            let was = tabs.iter().rev().skip(1).max_by(|a, b| a.open.value().total_cmp(&b.open.value())).map_or(target, |a| a.index());
            for (k, a) in tabs.iter().enumerate() {
                let side = if k + 1 == tabs.len() { target - was } else { a.index() - target };
                let slide = if a.from.is_some() { 0.0 } else if side < 0.0 { -1.0 } else { 1.0 };
                // a page growing out of its button is wholly in it for the last few percent of its way there:
                // the spring's long, slow end is never shown as a sliver lingering over the bar
                let t = if slide != 0.0 { a.open.value() } else { ((a.open.value() - TAB_TUCK) / (1.0 - TAB_TUCK)).clamp(0.0, 1.0) };
                let at = cells[a.tab() as usize].1;
                let (button, fill) = a.from.map_or((morph::Shape::new(at, at.height() / 2.0), RAISED), |s| (s.shape, s.fill));
                let m = morph::TabMorph { tab: button, page: full, lead: self.layout(a.heading(), full, top, bottom, banner).pad.top, slide };
                self.last_tabs.push((a.heading().clone(), m, t));
                open.push((a.open.value(), a.heading().clone()));
                m.paint(ui.painter(), t, fill, |q| ground.at(full, q));
                let (dt, _) = self.draw_area(ui, ctx, &a.screen, a.nav.as_ref(), &cur, top, bottom, now, time, banner, shared, ground, Some((m, t, k)));
                timer |= dt;
            }
            // nothing in flight takes a tap (the chrome drawn after this does: another tab turns the switch)
            block(ui, full, "tabs-moving");
            // the bar of the page with the most of the screen, handing over to the next as they pass each other
            open.sort_by(|a, b| b.0.total_cmp(&a.0));
            let gap = open[0].0 - open.get(1).map_or(0.0, |o| o.0);
            bar_screen = open[0].1.clone();
            bar_other = open.get(1).map(|o| o.1.clone());
            bar_k = if tabs.len() == 1 { 1.0 } else { 0.5 + gap / 2.0 };
        }

        if !frozen {
            // toasts float just above the bottom chrome, clear of the bar and of the first rows under it
            self.toast_floor = Some(if lay.keyboard || cur.has_composer() { lay.composer.top() } else { lay.tabs.top() });
        }
        if shared && cur.has_composer() {
            self.composer(ui, ctx, lay.composer, time);
        }
        ui.scope_builder(UiBuilder::new().max_rect(full).id_salt("top-bar"), |ui| {
            self.top_bar(ui, ctx, lay.bar, top, &bar_screen, (bar_k, bar_other.as_ref()), time, ground);
        });
        if banner > 0.0 {
            self.banner(ui, ctx, Rect::from_min_size(pos2(full.left() + 16.0, lay.bar.bottom() + 4.0), vec2(full.width() - 32.0, 52.0)), banner);
        }
        if !lay.keyboard {
            let x = self.tab_x(frozen);
            self.tab_bar(ui, lay.tabs, x, time);
        }
        if let Some(saved) = saved {
            self.restore(saved);
        }
        timer
    }

    /// Where the tab bar's selected pill is (a tab's index, between two while it moves): in step with the pages,
    /// each tab's index weighted by how much of the screen its page has, so it slides as the pages morph and
    /// turns around with them.
    fn tab_x(&self, frozen: bool) -> f32 {
        if frozen {
            return tab_index(self.shown.tab());
        }
        if self.tabs.is_empty() {
            return match &self.nav {
                Some(n) => tab_index(n.base.tab()) + (tab_index(n.top.tab()) - tab_index(n.base.tab())) * n.drive.value(),
                None => tab_index(self.tab),
            };
        }
        let (sum, total) = self.tabs.iter().fold((0.0, 0.0), |(s, w), a| (s + a.index() * a.open.value(), w + a.open.value()));
        if total > 1e-4 { sum / total } else { tab_index(self.tab) }
    }

    /// One area of the main screen: `shown`, or the grow in flight in it (`nav`: the screen under, the other
    /// growing out of its card or row over it). `tab`: drawn as a tab's page morphing between its button and the
    /// whole page (its shape, its progress and its place in the switch). Returns whether a timer shows, and the
    /// bar it wants (its screen, how far it has come from the other's, and that other screen).
    #[allow(clippy::too_many_arguments)]
    fn draw_area(
        &mut self,
        ui: &mut Ui,
        ctx: &egui::Context,
        shown: &Screen,
        nav: Option<&Nav<Screen>>,
        cur: &Screen,
        top: f32,
        bottom: f32,
        now: f64,
        time: f64,
        banner: f32,
        shared: bool,
        ground: &backdrop::Backdrop,
        tab: Option<(morph::TabMorph, f32, usize)>,
    ) -> (bool, (Screen, f32, Option<Screen>)) {
        let full = ui.max_rect();
        let Some(n) = nav else {
            let t = self.draw_screen(ui, ctx, shown, shown == cur, top, bottom, now, time, banner, tab.map(|(m, t, _)| Mask::Morph(m, t)), !shared, ground);
            return (t, (shown.clone(), 1.0, None));
        };
        let mut out = (false, (shown.clone(), 1.0, None));
        let grow = |this: &mut Self, ui: &mut Ui, key: usize| {
            let from = this.origin(n.hint.as_ref(), n.top.anchor(), full, time);
            // out of (or back into) a button, the screen is wholly in it for the first (last) few percent of its
            // way: the spring's slow end is not shown as a blob lingering beside the button
            let button = from.shape.rect.width().max(from.shape.rect.height()) <= TAP + 8.0;
            let t = if button { ((n.drive.value() - TAB_TUCK) / (1.0 - TAB_TUCK)).clamp(0.0, 1.0) } else { n.drive.value() };
            let mut timer = this.draw_screen(ui, ctx, &n.base, n.base == *cur, top, bottom, now, time, banner, None, !shared, ground);
            if n.base != *cur {
                block(ui, full, &format!("nav-base-block-{key}"));
            }
            // the screen being left blends into the background as the new one grows over it, so none of it
            // (a large title, the card above) stays beside the container once that owns the screen
            sink(ui.painter(), ground, full, n.leave.base);
            // the page or run grows with its first rows (just under the bar) held at the container's top
            let lead = this.layout(&n.top, full, top, bottom, banner).pad.top;
            let g = morph::Grow::new(from.shape, morph::Shape::new(full, 0.0)).pinned(lead);
            this.last_grow = Some(g);
            // shrinking back with its content gone, the container lets the card it stands in for come through
            // as it lands
            let hole = n.leave.top * (1.0 - smooth(0.0, 0.12, t));
            g.fill_open(ui.painter(), t, from.fill, |q| ground.at(full, q), hole);
            let veil = Veil { k: n.leave.top, from: from.fill, ground: *ground, full };
            timer |= this.draw_screen(ui, ctx, &n.top, n.top == *cur, top, bottom, now, time, banner, Some(Mask::Grow(g, t, Some(veil))), !shared, ground);
            if n.top != *cur {
                block(ui, g.at(t).rect, &format!("nav-top-block-{key}"));
            } else if displaced(g.content(t), full) {
                // still growing: its controls are hit where they will land, not where they are drawn (the
                // chrome drawn after this stays tappable)
                block(ui, full, &format!("nav-top-moving-{key}"));
            }
            // the bar changes half way
            let (bar, other) = if t >= 0.5 { (n.top.clone(), Some(n.base.clone())) } else { (n.base.clone(), Some(n.top.clone())) };
            (timer, (bar, 0.5 + (t - 0.5).abs(), other))
        };
        match tab {
            None => out = grow(self, ui, 9),
            // a tab switch caught a grow mid-way: the grow carries on inside the tab's shape
            Some((m, t, key)) => layer(ui, ("tab-area", key), full, Some(Mask::Morph(m, t)), |ui| out = grow(self, ui, key)),
        }
        out
    }

    /// One screen of the paired app, with Home's own chrome (the suggestions, and the composer when `home_chrome`)
    /// when it is Home. `current`: the screen the state says; any other is drawn as it was, under or inside a
    /// transition. `grow`: drawn inside a container at that progress.
    #[allow(clippy::too_many_arguments)]
    fn draw_screen(&mut self, ui: &mut Ui, ctx: &egui::Context, s: &Screen, current: bool, top: f32, bottom: f32, now: f64, time: f64, banner: f32, mask: Option<Mask>, home_chrome: bool, ground: &backdrop::Backdrop) -> bool {
        let full = ui.max_rect();
        let saved = (!current).then(|| self.show_as(s));
        let scaled = self.scaled;
        self.scaled |= matches!(mask, Some(Mask::Grow(..) | Mask::Morph(..)));
        let lay = self.layout(s, full, top, bottom, banner);
        let content = Rect::from_min_max(pos2(full.left() + GUTTER, full.top()), pos2(full.right() - GUTTER, full.bottom()));
        let mut timer = false;
        layer(ui, ("screen", format!("{s:?}")), full, mask, |ui| {
            ui.scope_builder(UiBuilder::new().max_rect(content).id_salt("content"), |ui| {
                timer = match (self.tab, self.page) {
                    (Tab::Chat, _) => self.home(ui, ctx, now, time, lay.pad),
                    (_, Some(p)) => self.more_page(ui, ctx, now, p, time, lay.pad),
                    (Tab::Tasks, None) => self.tasks(ui, ctx, now, time, lay.pad),
                    (Tab::Outputs, None) => {
                        self.outputs(ui, ctx, now, time, lay.pad);
                        false
                    }
                    (Tab::Desktop, None) => {
                        self.desktop(ui, ctx, time, lay.pad);
                        false
                    }
                };
            });
            // the list dissolves into the bottom chrome through a fade painted over it, under this screen's own
            // suggestions and composer (painted after, they always sit on top of it)
            // (the ramp and the cover below it are two shapes: a mesh's colours only blend between its corners, so
            // one shape to the screen's bottom would ramp over all of that height and let rows show through
            // between the composer and the tab bar)
            let ramp = Rect::from_min_max(pos2(full.left(), lay.fade_top), pos2(full.right(), (lay.fade_top + BOTTOM_FADE).min(full.bottom())));
            paint::fill_outline(ui.painter(), &paint::rounded_outline(ramp, [0.0; 4]), |q| {
                let t = ((q.y - ramp.top()) / BOTTOM_FADE).clamp(0.0, 1.0);
                ground.at(full, q).gamma_multiply(0.97 * t)
            });
            let cover = Rect::from_min_max(ramp.left_bottom(), full.max);
            if cover.height() > 0.0 {
                paint::fill_outline(ui.painter(), &paint::rounded_outline(cover, [0.0; 4]), |q| ground.at(full, q).gamma_multiply(0.97));
            }
            if let Some(r) = lay.suggest {
                self.suggestions(ui, r, time);
            }
            if home_chrome && s.has_composer() {
                self.composer(ui, ctx, lay.composer, time);
            }
        });
        self.scaled = scaled;
        if let Some(saved) = saved {
            self.restore(saved);
        }
        timer
    }

    /// The floating header of screen `shown`: rounded capsules over the content, which scrolls under them (only
    /// the status bar's strip blends into the background). On the left a round menu button (back on a page); in
    /// the middle a capsule with the project's mark, its name and a live status line (the chat: tap it for the
    /// project's overview), the mark and name alone (Tasks; its search field while searching), or a page's title
    /// once its large title has scrolled away; on the right the chat's capsule with New run (in a run) and the
    /// desktop's avatar, or Tasks' round search button. During a screen change it shows one screen's header at a
    /// time: a piece both headers have stays put, one that changes shrinks away and the new one grows in (`hand`:
    /// how much of this header's own pieces show, and the screen it hands over to or takes over from).
    #[allow(clippy::too_many_arguments)]
    fn top_bar(&mut self, ui: &mut Ui, ctx: &egui::Context, rect: Rect, top: f32, shown: &Screen, hand: (f32, Option<&Screen>), time: f64, ground: &backdrop::Backdrop) {
        let p = ui.painter().clone();
        let full = ui.max_rect();
        // the status bar's strip and the capsules' row are solid ground, then a short fade down to the bar's edge:
        // the list never runs into the clock, and a scrolled row never peeks out as slivers of words between the
        // capsules (egui has no backdrop blur). The fade ends where the list starts at rest, so it dims nothing
        // there; the capsules themselves are opaque.
        let solid = Rect::from_min_max(rect.min, pos2(rect.right(), (rect.top() + top + BAR_H - BAR_FADE).max(rect.top())));
        if solid.height() > 0.0 {
            paint::fill_outline(&p, &paint::rounded_outline(solid, [0.0; 4]), |q| ground.at(full, q));
        }
        let fade = Rect::from_min_size(solid.left_bottom(), vec2(rect.width(), BAR_FADE));
        paint::fill_outline(&p, &paint::rounded_outline(fade, [0.0; 4]), |q| ground.at(full, q).gamma_multiply((1.0 - (q.y - fade.top()) / BAR_FADE).clamp(0.0, 1.0)));
        let _ = ui.interact(rect, Id::unique("top-bar-blocker"), Sense::click()); // taps never fall through to the list
        let row = Rect::from_min_size(pos2(rect.left() + 12.0, rect.top() + top + (BAR_H - CAPSULE_H) / 2.0), vec2(rect.width() - 24.0, CAPSULE_H));
        let left = Rect::from_min_size(row.min, Vec2::splat(CAPSULE_H));
        // `p`: how much of the way the header has come from `other`'s to `shown`'s (0.5 to 1: it changes hands
        // half way); `k`: how much of a piece only `shown` has is grown in (0 at the hand-over)
        let (p, other) = hand;
        let k = smooth(0.0, 0.4, 2.0 * p - 1.0);
        let right_kind = |s: &Screen| match s {
            Screen::Home => Right::Avatar,
            Screen::Run(_) => Right::ComposeAvatar,
            Screen::Search => Right::CloseSearch,
            Screen::Tasks => Right::Search,
            _ => Right::None,
        };
        let rk_kind = right_kind(shown);
        let ro_kind = other.map_or(rk_kind, right_kind);
        // a piece both headers have stays whole and morphs (its capsule changes shape, an icon that differs
        // shrinks away and the new one grows in its place); a piece only one has grows out of its middle or
        // shrinks into it. No piece fades.
        let changes = |f: &dyn Fn(&Screen) -> u8| other.is_some_and(|o| f(o) != f(shown));
        let lk = if changes(&|s| matches!(s, Screen::Page(..)) as u8) { k } else { 1.0 };
        let both_right = rk_kind != Right::None && ro_kind != Right::None;
        let rw = if both_right { ro_kind.width() + (rk_kind.width() - ro_kind.width()) * p } else { rk_kind.width() };
        let right = Rect::from_min_max(pos2(row.right() - rw, row.top()), row.max);
        let scaled = |ui: &mut Ui, at: Rect, s: f32, add: &mut dyn FnMut(&mut Ui, Rect)| {
            if s <= 0.01 {
                return;
            }
            let c = at.center().to_vec2();
            let tf = TSTransform::from_translation(c) * TSTransform::from_scaling(s) * TSTransform::from_translation(-c);
            ui.with_visual_transform(tf, |ui| add(ui, at));
        };

        // left: back on a page, the drawer elsewhere (the capsule stays, its icon turns into the other)
        let back = matches!(shown, Screen::Page(..));
        capsule(ui.painter(), left);
        scaled(ui, left, lk, &mut |ui, r| {
            let resp = widgets::icon_button(ui, r, if back { "back" } else { "menu" }, if back { Icon::Back } else { Icon::Menu }, MUTED); // the PC's round buttons are muted
            screens::spot("header-left", r);
            if tapped(&resp) {
                if back {
                    self.page = None;
                } else {
                    self.drawer = true;
                    ctx.memory_mut(|m| m.surrender_focus(Id::unique(COMPOSER)));
                }
            }
        });

        // right: a capsule both headers have changes its width; its contents turn into the other's
        if rk_kind != Right::None {
            let whole = if both_right { 1.0 } else { k };
            let inner = if rk_kind == ro_kind || !both_right { 1.0 } else { k };
            // the avatar is at the right end of both the chat's capsules: it stays as it is
            let avatar_stays = matches!((rk_kind, ro_kind), (Right::Avatar | Right::ComposeAvatar, Right::Avatar | Right::ComposeAvatar));
            scaled(ui, right, whole, &mut |ui, r| {
                capsule(ui.painter(), r);
                match rk_kind {
                    Right::None => {}
                    Right::Search | Right::CloseSearch => {
                        let close = rk_kind == Right::CloseSearch;
                        let b = Rect::from_min_size(pos2(r.right() - CAPSULE_H, r.top()), Vec2::splat(CAPSULE_H));
                        scaled(ui, b, inner, &mut |ui, b| {
                            let resp = widgets::icon_button(ui, b, "search", if close { Icon::Close } else { Icon::Search }, TEXT);
                            screens::spot("search", b);
                            // the results grow out of it and shrink back into it
                            self.anchor(Anchor::Search, b, CAPSULE_H / 2.0, RAISED, time);
                            if tapped(&resp) {
                                if close {
                                    self.search = None;
                                } else {
                                    (self.search, self.focus_search) = (Some(String::new()), true);
                                }
                            }
                        });
                    }
                    Right::Avatar | Right::ComposeAvatar => {
                        if rk_kind == Right::ComposeAvatar {
                            // a run has New run in its corner; Home is already a new run
                            let b = Rect::from_center_size(pos2(r.left() + 6.0 + TAP / 2.0, r.center().y), Vec2::splat(TAP));
                            scaled(ui, b, if ro_kind == Right::ComposeAvatar { 1.0 } else { k }, &mut |ui, b| {
                                screens::spot("compose", b);
                                if tapped(&widgets::icon_button(ui, b, "compose", Icon::Compose, TEXT)) {
                                    self.new_run();
                                }
                            });
                        }
                        // the desktop this phone drives: its avatar opens the Desktop tab
                        let a = Rect::from_center_size(pos2(r.right() - CAPSULE_H / 2.0, r.center().y), Vec2::splat(TAP));
                        scaled(ui, a, if avatar_stays { 1.0 } else { inner }, &mut |ui, a| {
                            screens::spot("avatar", a);
                            let resp = ui.interact(a, Id::unique("header-avatar"), Sense::click());
                            let s = widgets::press(&resp, a).width() / a.width();
                            paint::avatar(ui.painter(), a.center(), 18.0 * s);
                            if tapped(&resp) {
                                self.hint(Anchor::Tab(Tab::Desktop), a, a.width() / 2.0, MARK_GROUND, time);
                                self.go_tab(Tab::Desktop);
                            }
                        });
                    }
                }
            });
        }

        // the middle
        let band_for = |rk: Right| Rect::from_min_max(pos2(left.right() + 8.0, row.top()), pos2(if rk == Right::None { row.right() - CAPSULE_H - 8.0 } else { row.right() - rk.width() - 8.0 }, row.bottom()));
        let band = band_for(rk_kind);
        let (title, sub, always) = self.bar_text(shown);
        // the project's capsule: stretched between the buttons in the chat, hugging the mark and name on Tasks
        let hug = |ui: &Ui, title: &str| {
            let g = elided(ui, title, capsule_title(), TEXT, band.width() - CAPSULE_H - 18.0);
            let w = (CAPSULE_H + g.size().x + 20.0).min(band.width());
            Rect::from_center_size(row.center(), vec2(w, CAPSULE_H))
        };
        let project = |s: &Screen, rk: Right| match centre_kind(s) {
            Centre::Chat => Some((band_for(rk), 1.0)),
            Centre::Project => Some((hug(ui, &title), 0.0)),
            _ => None,
        };
        let this = project(shown, rk_kind);
        let that = other.and_then(|o| project(o, ro_kind));
        match (centre_kind(shown), this) {
            (_, Some((rect, chat))) => {
                // morphing between the chat's capsule and Tasks' (`c`: how much of the chat's it is), or growing
                // out of its middle when the other header has none
                let (cap, c, whole) = match that {
                    Some((from, oc)) => (morph::lerp_rect(from, rect, p), oc + (chat - oc) * p, 1.0),
                    None => (rect, chat, k),
                };
                scaled(ui, cap, whole, &mut |ui, cap| {
                    capsule(ui.painter(), cap);
                    let resp = ui.interact(cap, Id::unique("header-project"), Sense::click());
                    screens::spot("header-project", cap);
                    let painter = ui.painter().with_clip_rect(cap.shrink(1.0).intersect(ui.clip_rect()));
                    project_mark(&painter, pos2(cap.left() + CAPSULE_H / 2.0, cap.center().y), 18.0, &title);
                    let text = Rect::from_min_max(pos2(cap.left() + CAPSULE_H + 2.0, cap.top()), pos2(band.right() - 14.0, cap.bottom()));
                    self.bar_title(ui, &painter, shown, text, c);
                    if centre_kind(shown) == Centre::Chat && tapped(&resp) {
                        self.hint(Anchor::Tab(Tab::Tasks), cap, CAPSULE_H / 2.0, RAISED, time);
                        self.go_tab(Tab::Tasks); // the project's overview
                    }
                });
            }
            (Centre::Search, _) => {
                // Tasks' search field, in the stretched capsule: opening (or closing), it slides out of the search
                // button's side (or back in), its words showing as it opens; from another tab it grows from its
                // middle
                let (cap, whole) = if other == Some(&Screen::Tasks) {
                    let shut = Rect::from_min_max(pos2(band.right() - CAPSULE_H, band.top()), band.max);
                    (morph::lerp_rect(shut, band, smooth(0.0, 1.0, 2.0 * p - 1.0)), 1.0)
                } else {
                    (band, if other.is_some_and(|o| *o != Screen::Search) { k } else { 1.0 })
                };
                scaled(ui, cap, whole, &mut |ui, cap| {
                    capsule(ui.painter(), cap);
                    ui.set_clip_rect(cap.shrink(1.0).intersect(ui.clip_rect()));
                    // the magnifier rides the capsule's left end: shut, the capsule is a round button holding it
                    icon(ui.painter(), Icon::Search, pos2(cap.left() + 24.0, band.center().y), 18.0, MUTED);
                    let field = Rect::from_min_max(pos2(cap.left() + 40.0, band.top()), pos2(band.right() - 10.0, band.bottom()));
                    screens::spot("search-field", band);
                    let mut q = self.search.clone().unwrap_or_else(|| self.search_last.clone());
                    ui.scope_builder(UiBuilder::new().max_rect(field).layout(Layout::left_to_right(Align::Center)).id_salt("search-field"), |ui| {
                        let out = egui::TextEdit::singleline(&mut q)
                            .id(Id::unique("search"))
                            .frame(Frame::NONE.inner_margin(Margin::symmetric(4, 14)))
                            .hint_text(RichText::new("Search runs").color(FAINT))
                            .font(egui::FontId::proportional(16.0))
                            .desired_width(field.width() - 8.0)
                            .show(ui);
                        if ime::sync(ctx, &out.response, &mut q, ime::Field::Search).is_some() {
                            out.response.surrender_focus(); // its Search key puts the keyboard away: the results are there
                        }
                        if std::mem::take(&mut self.focus_search) {
                            out.response.request_focus();
                        }
                    });
                    if self.search.is_some() {
                        self.search_last.clone_from(&q);
                        self.search = Some(q);
                    }
                });
            }
            (Centre::Title, _) if !always => {
                // a page's own title takes over in a small capsule as its large title scrolls away
                let sk = if *shown == self.screen() { ((self.scroll - 26.0) / 18.0).clamp(0.0, 1.0) } else { 0.0 };
                let kk = sk * k;
                if kk > 0.0 {
                    let g = elided(ui, &title, headline(), TEXT, band.width() - 32.0);
                    let cap = Rect::from_center_size(pos2(row.center().x, row.center().y + (1.0 - sk) * 4.0), vec2(g.size().x + 36.0, CAPSULE_H - 8.0));
                    scaled(ui, cap, kk, &mut |ui, cap| {
                        capsule(ui.painter(), cap);
                        let painter = ui.painter().clone();
                        self.bar_title_centred(ui, &painter, shown, cap.shrink2(vec2(18.0, 0.0)));
                    });
                } else {
                    #[cfg(test)]
                    BAR_TITLES.with(|b| b.borrow_mut().push(format!("{shown:?}")));
                }
            }
            _ => {}
        }
        let _ = sub;
    }

    /// A screen's title in the header, its status line under it, and whether the title always shows (the chat and
    /// Tasks) or only once the screen's large title has scrolled away.
    fn bar_text(&self, s: &Screen) -> (String, String, bool) {
        let repo = repo_name(self.snap.as_ref());
        match s {
            Screen::Home | Screen::Run(_) => (repo, self.header_status(s).0, true),
            Screen::Tasks | Screen::Search => (repo, String::new(), true),
            Screen::Outputs => ("Outputs".into(), String::new(), false),
            Screen::Desktop => ("Desktop".into(), String::new(), false),
            Screen::Page(_, p) => (page_title(*p).into(), String::new(), false),
        }
    }

    /// The chat header's live line and its colour: what the open run is doing ("Planning the tasks…", "3 of 7
    /// done", "Ready to merge"), on Home how many runs work ("Idle" when none), and the link while it is not live.
    fn header_status(&self, s: &Screen) -> (String, Color32) {
        if self.demo {
            return ("Demo · made-up desktop".into(), WARN);
        }
        match self.conn {
            Conn::Connecting => return ("Connecting…".into(), WARN),
            Conn::Down(_) => return ("Offline".into(), ERR),
            Conn::Live => {}
        }
        let runs = self.snap.as_ref().map(|s| s.runs.as_slice()).unwrap_or_default();
        match s {
            Screen::Run(id) => match runs.iter().find(|r| &r.id == id) {
                Some(run) => (run_status(run), MUTED),
                None => ("Idle".into(), MUTED),
            },
            _ => match runs.iter().filter(|r| working(&r.status)).count() {
                0 => ("Idle".into(), MUTED),
                1 => ("1 run working".into(), MUTED),
                n => (format!("{n} runs working"), MUTED),
            },
        }
    }

    /// Draws `s`'s title (and its status line, for the chat) left-aligned in `text`. `c`: how much of the chat's
    /// layout it has (1: the title over the status line; 0: the title alone, in the middle; between, while the
    /// project's capsule morphs, the status line slides out under the capsule's edge, which cuts it).
    fn bar_title(&mut self, ui: &Ui, p: &egui::Painter, s: &Screen, text: Rect, c: f32) {
        #[cfg(test)]
        BAR_TITLES.with(|b| b.borrow_mut().push(format!("{s:?}")));
        let (title, _, _) = self.bar_text(s);
        let (sub, color) = if s.is_home() { self.header_status(s) } else { (String::new(), MUTED) };
        let time = ui.input(|i| i.time);
        let fit = |t: &str, font: egui::FontId, c: Color32| elided(ui, t, font, c, text.width().max(1.0));
        // new words (another screen's, or the run's status moving on: "3 of 7 done" to "4 of 7 done") cross-fade
        let titles = crossfade(ui.ctx(), "bar-title", &title, time);
        let subs = crossfade(ui.ctx(), "bar-sub", &sub, time);
        let g = fit(&title, capsule_title(), TEXT);
        let sh = fit("Ag", capsule_sub(), color).size().y;
        let c = c.clamp(0.0, 1.0);
        let y = text.center().y - (g.size().y + sh * c) / 2.0;
        let under = y + g.size().y;
        let sub_y = under + (text.bottom() + 1.0 - under).max(0.0) * motion::ease(1.0 - c); // over the whole morph, no one-frame drop
        for (t, o) in titles {
            let g = fit(&t, capsule_title(), TEXT);
            let mut tp = p.clone();
            tp.multiply_opacity(o);
            tp.galley(pos2(text.left(), y), g, TEXT);
        }
        for (t, o) in subs.into_iter().filter(|(t, _)| !t.is_empty()) {
            let sg = fit(&t, capsule_sub(), color);
            let mut sp = p.clone();
            sp.multiply_opacity(o);
            sp.galley(pos2(text.left(), sub_y), sg, color);
        }
    }

    /// A page's title, centred in `text` (its small capsule once its large title has scrolled away).
    fn bar_title_centred(&mut self, ui: &Ui, p: &egui::Painter, s: &Screen, text: Rect) {
        #[cfg(test)]
        BAR_TITLES.with(|b| b.borrow_mut().push(format!("{s:?}")));
        let (title, _, _) = self.bar_text(s);
        let time = ui.input(|i| i.time);
        for (t, o) in crossfade(ui.ctx(), "bar-title", &title, time) {
            let g = elided(ui, &t, semibold(17.0), TEXT, text.width().max(1.0));
            let mut tp = p.clone();
            tp.multiply_opacity(o);
            tp.galley(pos2(text.center().x - g.size().x / 2.0, text.center().y - g.size().y / 2.0), g, TEXT);
        }
    }

    /// Connection state for the bar: label and dot colour.
    fn conn_label(&self) -> (&'static str, Color32) {
        match self.conn {
            Conn::Live => ("Live", OK),
            Conn::Connecting => ("Connecting…", WARN),
            Conn::Down(_) => ("Offline", ERR),
        }
    }

    /// Connection lost: a banner under the bar with the reason and Reconnect. It grows out of its own icon (a dot
    /// that swells to a circle, then stretches into the banner) and shrinks back into it once the link is back.
    fn banner(&mut self, ui: &mut Ui, ctx: &egui::Context, rect: Rect, k: f32) {
        let why = self.banner_why.clone();
        let ic = pos2(rect.left() + 26.0, rect.center().y);
        let a = motion::ease(k / 0.35);
        let b = motion::ease((k - 0.25) / 0.75);
        let dot = Rect::from_center_size(ic, Vec2::splat(rect.height() * 0.8 * a));
        let shape = morph::Shape::new(dot, dot.height() / 2.0).lerp(&morph::Shape::new(rect, 16.0), b);
        let r = shape.rect;
        let p = ui.painter().clone();
        paint::shadow(&p, r, shape.radius, 14.0, 0.35 * b);
        paint::fill_outline(&p, &shape.outline(), |_| ERR_SURFACE);
        paint::stroke_outline(&p, &shape.outline(), 1.0, |_| ERR.gamma_multiply(0.35));
        let p = p.with_clip_rect(r.shrink(1.0).intersect(p.clip_rect()));
        icon(&p, Icon::WifiOff, ic, 20.0 * a, ERR);
        let btn = Rect::from_min_size(pos2(rect.right() - 112.0, rect.top() + 8.0), vec2(104.0, rect.height() - 16.0));
        let tw = btn.left() - rect.left() - 58.0;
        let t1 = elided(ui, "Connection lost", semibold(14.0), TEXT, tw);
        let t2 = elided(ui, &format!("Reconnecting · {why}"), caption(), MUTED, tw);
        let y = rect.center().y - (t1.size().y + t2.size().y) / 2.0;
        let h1 = t1.size().y;
        p.galley(pos2(rect.left() + 48.0, y), t1, TEXT);
        p.galley(pos2(rect.left() + 48.0, y + h1), t2, MUTED);
        let _ = ui.interact(r, Id::unique("banner-blocker"), Sense::click());
        if k < 0.9 {
            return; // Reconnect takes taps once the banner is out
        }
        // the button is drawn 36 tall inside the banner; the whole banner's height takes its taps (44 and more)
        let resp = ui.interact(Rect::from_x_y_ranges(btn.x_range(), rect.y_range()), Id::unique("banner-retry"), Sense::click());
        let bt = widgets::press(&resp, btn);
        // the banner's corners (16) less the button's inset (8)
        p.rect_filled(bt, 8.0, if resp.is_pointer_button_down_on() { HIGH } else { RAISED });
        p.text(bt.center(), Align2::CENTER_CENTER, "Reconnect", semibold(14.0), TEXT);
        if tapped(&resp) {
            self.connect(ctx);
        }
    }

    /// The floating tab bar: a capsule of icon-only tabs (Chat, Tasks, Outputs) whose selected one sits in a
    /// mint pill that springs between them, and the round Desktop button at its right end.
    fn tab_bar(&mut self, ui: &mut Ui, strip: Rect, x: f32, time: f64) {
        let (rect, round) = tab_capsules(strip);
        let p = ui.painter().clone();
        for r in [rect, round] {
            paint::shadow(&p, r, TAB_H / 2.0, 18.0, 0.5);
            p.rect(r, TAB_H / 2.0, RAISED, Stroke::new(1.0, LINE), egui::StrokeKind::Inside); // as the header's capsules
            let _ = ui.interact(r, Id::unique(("tabs-blocker", r.left() as i32)), Sense::click());
        }
        let inner = rect.shrink(5.0);
        let cw = inner.width() / 3.0;
        // the selected pill moves in step with the pages morphing between the tabs (`x`); past the capsule's last
        // tab it hands over to the round button, which darkens as it arrives
        let pill_k = (3.0 - x).clamp(0.0, 1.0);
        let pill_rect = Rect::from_center_size(pos2(inner.left() + cw * (x.min(2.0) + 0.5), inner.center().y), vec2(cw - 2.0, inner.height()));
        if pill_k > 0.0 {
            // the selected tab is a flat mint pill, as the PC's selected place
            p.rect_filled(pill_rect, pill_rect.height() / 2.0, ACCENT.gamma_multiply(pill_k));
        }
        let round_k = (x - 2.0).clamp(0.0, 1.0);
        if round_k > 0.0 {
            let r = round.shrink(5.0);
            p.rect_filled(r, r.height() / 2.0, ACCENT.gamma_multiply(round_k));
        }
        let cells = tab_cells(strip);
        for (i, tab) in Tab::ALL.into_iter().enumerate() {
            let (cell, at) = cells[i];
            // each tab's page grows out of its cell, shaped like the pill (unless the header's control for it
            // was just pressed: then it grows out of that, see `anchor`)
            self.anchor(Anchor::Tab(tab), at, at.height() / 2.0, RAISED, time);
            let resp = ui.interact(cell, Id::unique(("tab", i)), Sense::click());
            screens::spot(tab.spot(), cell);
            // the selection colour follows the pill, so icons cross-fade as it passes
            let near = (1.0 - (x - i as f32).abs()).clamp(0.0, 1.0);
            let color = MUTED.lerp_to_gamma(ON_ACCENT, near); // ink on mint
            let s = widgets::press(&resp, cell).height() / cell.height();
            if near > 0.5 {
                icon_filled(&p, tab.icon(), cell.center(), 24.0 * s, color, ACCENT);
            } else {
                icon(&p, tab.icon(), cell.center(), 24.0 * s, color);
            }
            if resp.clicked() {
                android::haptic(android::Haptic::Select);
                self.go_tab(tab);
            }
        }
    }

    /// The pill composer: + (goals to start from), the text, the mic and the round send button (a mint disc
    /// with a dark arrow once there is something to send, as on the PC). A sent goal leaves at once (it shows as the run's first
    /// message). Enter (the keyboard's Send key on a phone) sends, Shift+Enter breaks the line. The mic records
    /// (tap again to stop) and the speech model in the app (or, without one, the PC's) writes it into the composer.
    fn composer(&mut self, ui: &mut Ui, ctx: &egui::Context, rect: Rect, time: f64) {
        let id = Id::unique(COMPOSER);
        self.anchor(Anchor::Composer, rect, COMPOSER_R, SURFACE, time); // a run it starts grows out of it
        self.inbox(ctx, time);
        self.attachments(ui, rect);
        let focused = ctx.memory(|m| m.has_focus(id));
        let p = ui.painter().clone();
        let fk = ctx.animate_bool_with_time(id.with("focus"), focused, 0.2);
        paint::shadow(&p, rect, COMPOSER_R, 18.0, 0.45);
        p.rect(rect, COMPOSER_R, SURFACE, Stroke::new(1.0, LINE_STRONG), egui::StrokeKind::Inside);
        if fk > 0.0 {
            let mut fp = p.clone();
            fp.multiply_opacity(fk);
            widgets::focus_ring(&fp, rect, COMPOSER_R);
        }
        let _ = ui.interact(rect, Id::unique("composer-blocker"), Sense::click());
        let base_y = rect.bottom() - 26.0;

        let plus = Rect::from_center_size(pos2(rect.left() + 28.0, base_y), vec2(TAP, TAP));
        let plus_resp = widgets::icon_button(ui, plus, "plus", Icon::Plus, TEXT);
        screens::spot("plus", plus);
        if tapped(&plus_resp) {
            // a sheet of goals to start from grows out of the button; a pick fills the composer
            self.hint(Anchor::Sheet, plus, TAP / 2.0, RAISED, time);
            self.open_sheet(Sheet::Prompts);
        }
        // the approvals, beside +: a lock while agents ask or the lead checks for risk, the alert in the caution
        // colour once they have full access
        let full = self.access() == "full";
        let shield = Rect::from_min_size(pos2(plus.right(), base_y - TAP / 2.0), vec2(TAP, TAP));
        let shield_resp = widgets::icon_button(ui, shield, "access", if full { Icon::Alert } else { Icon::Lock }, if full { CAUTION } else { MUTED });
        screens::spot("access", shield);
        if tapped(&shield_resp) {
            self.hint(Anchor::Sheet, shield, TAP / 2.0, RAISED, time);
            self.open_sheet(Sheet::Access);
        }

        let can = (!self.goal.trim().is_empty() || !self.files.is_empty()) && !self.busy && self.live();
        let send = Rect::from_center_size(pos2(rect.right() - 27.0, base_y), vec2(TAP, TAP));
        let mic = Rect::from_center_size(pos2(send.left() - TAP / 2.0 + 2.0, base_y), vec2(TAP, TAP));
        screens::spot("send", send);
        screens::spot("mic", mic);
        screens::spot("composer", rect);
        let send_resp = ui.interact(send, Id::unique("send"), if can { Sense::click() } else { Sense::hover() });
        let ke = ctx.animate_bool_with_time_and_easing(id.with("can"), can, 0.2, motion::ease);
        let down = send_resp.is_pointer_button_down_on();
        let r = 18.0 * if down { 0.92 } else { 1.0 };
        p.circle_filled(send.center(), r, RAISED.lerp_to_gamma(if down { ACCENT_DOWN } else { ACCENT }, ke)); // flat mint, as the PC's send
        icon(&p, Icon::Send, send.center(), 18.0, FAINT.lerp_to_gamma(ON_ACCENT, ke));
        let mic_color = if self.listening { ACCENT } else if self.writing { FAINT } else { MUTED };
        // listening: a glow that grows with the voice (speech sits around 0.02 to 0.2 loudness, so the root spreads it)
        let loud = motion::follow(ctx, id.with("loud"), if self.listening { (android::level() * 8.0).sqrt().min(1.0) } else { 0.0 }, time);
        let on = ctx.animate_bool_with_time_and_easing(id.with("listening"), self.listening, 0.2, motion::ease);
        if on > 0.0 {
            p.circle_filled(mic.center(), 15.0 + 2.0 * on + 7.0 * loud, ACCENT.gamma_multiply(0.14 * on));
            p.circle_filled(mic.center(), 15.0 * on + 2.0 * loud, ACCENT.gamma_multiply(0.22 * on));
        }
        // writing it down: an arc turning round the mic until the words arrive
        if self.writing {
            let turn = if motion::reduced() { 0.0 } else { time as f32 * 5.0 };
            paint::round_line(&p, &paint::arc_points(mic.center(), 15.0, turn, std::f32::consts::TAU * 0.3), Stroke::new(2.0, ACCENT));
            if !motion::reduced() {
                ctx.request_repaint();
            }
        }
        let mic_resp = widgets::icon_button(ui, mic, "mic", Icon::Mic, mic_color);
        if tapped(&mic_resp) && !self.writing {
            android::haptic(android::Haptic::Tap);
            if !self.paired && !voice::ready() && !self.listening {
                self.say("Connect to your PC to use voice typing", ERR, time, 2.5);
            } else {
                android::listen(); // starts, or stops and hands the recording to inbox()
                self.listening = !self.listening;
                if self.listening {
                    voice::warm(); // the model loads while they talk
                    self.say("Listening… tap the mic again to stop", OK, time, 60.0);
                }
            }
        }

        // the text: grows to five lines, then scrolls
        // starts where the + ends, so the whole + takes its taps
        let text_rect = Rect::from_min_max(pos2(shield.right(), rect.top()), pos2(mic.left() - 2.0, rect.bottom()));
        let enter = focused && ui.input(|i| i.key_pressed(Key::Enter) && !i.modifiers.shift);
        if enter {
            ui.input_mut(|i| i.consume_key(Modifiers::NONE, Key::Enter));
        }
        // the hint stays on one line: the long one where it fits, a shorter one on a narrow phone
        let hints: &[&str] = if self.run.is_some() && self.tab == Tab::Chat { &["Start another run", "New run"] } else { &["Ask Medusa to build something", "What should Medusa build?", "Build something"] };
        let fits = |h: &str| ui.painter().layout_no_wrap(h.into(), egui::FontId::proportional(16.0), FAINT).size().x <= text_rect.width() - 12.0;
        let hint = hints.iter().copied().find(|h| fits(h)).unwrap_or(hints[hints.len() - 1]);
        let mut text_h = 20.0;
        let mut ime_action = None;
        ui.scope_builder(UiBuilder::new().max_rect(text_rect).layout(Layout::top_down(Align::Min)).id_salt("composer-text"), |ui| {
            ScrollArea::vertical().max_height(COMPOSER_MAX - 4.0).auto_shrink([false, true]).stick_to_bottom(true).show(ui, |ui| {
                let out = egui::TextEdit::multiline(&mut self.goal)
                    .id(id)
                    // a custom frame replaces the theme's, so the padding lives on the frame
                    .frame(Frame::NONE.inner_margin(Margin { left: 0, right: 4, top: 15, bottom: 13 }))
                    .hint_text(RichText::new(hint).color(MUTED))
                    .font(egui::FontId::proportional(16.0))
                    .desired_rows(1)
                    .desired_width(text_rect.width() - 4.0)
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
        // asked again after the keyboard's text came in: Android reports the final text right before its Send
        // key, so both land in the same frame, and `can` (from before) would still see the old, empty goal
        let can = (!self.goal.trim().is_empty() || !self.files.is_empty()) && !self.busy && self.live();
        if can && (tapped(&send_resp) || enter || ime_send) {
            self.start(ctx);
        } else if ime_action.is_some() && self.goal.trim().is_empty() {
            ctx.memory_mut(|m| m.surrender_focus(id)); // Send on an empty goal puts the keyboard away
        }
    }

    /// Picks and voice recordings that came back from Android since the last frame.
    fn inbox(&mut self, ctx: &egui::Context, time: f64) {
        for p in android::take_picked() {
            match p.data {
                Ok(_) if self.files.len() >= 3 => self.say("Attach up to 3 files", ERR, time, 2.5),
                Ok(data) => self.files.push((p.name, data)),
                Err(why) => self.say(format!("{} {why}", p.name).trim(), ERR, time, 3.0),
            }
        }
        if let Some(rec) = android::take_heard() {
            self.listening = false; // stopped by a tap, the one-minute limit or an error
            match rec {
                Ok(pcm) if voice::ready() => {
                    // on the phone itself, with the model in the APK
                    self.writing = true;
                    self.say("Writing it down…", OK, time, 180.0);
                    let (tx, ctx) = (self.actions.0.clone(), ctx.clone());
                    std::thread::spawn(move || {
                        let _ = tx.send(Msg::Heard(voice::hear(&pcm, &["Medusa", "Claude", "Codex"])));
                        ctx.request_repaint();
                    });
                }
                Ok(_) if self.demo => self.say(DEMO_ONLY, WARN, time, 3.5),
                Ok(pcm) if self.paired => {
                    // this build has no model of its own: the PC writes it down
                    self.writing = true;
                    self.say("Writing it down…", OK, time, 180.0);
                    api::spawn_hear(self.base(), self.token.trim().into(), pcm, self.actions.0.clone(), ctx.clone());
                }
                Ok(_) => self.say("Connect to your PC to use voice typing", ERR, time, 2.5),
                Err(why) => self.say(&why, ERR, time, 3.0),
            }
        }
    }

    /// The files going with the next goal, as small capsules just above the composer; × takes one off.
    fn attachments(&mut self, ui: &mut Ui, composer: Rect) {
        let mut x = composer.left();
        let mut gone = None;
        for (i, (name, _)) in self.files.iter().enumerate() {
            let g = elided(ui, name, medium(13.0), TEXT, 150.0);
            let r = Rect::from_min_size(pos2(x, composer.top() - 44.0), vec2(g.size().x + 74.0, 36.0));
            x = r.right() + 8.0;
            capsule(ui.painter(), r);
            icon(ui.painter(), Icon::Folder, pos2(r.left() + 20.0, r.center().y), 16.0, MUTED);
            ui.painter().galley(pos2(r.left() + 36.0, r.center().y - g.size().y / 2.0), g, TEXT);
            let close = Rect::from_center_size(pos2(r.right() - 18.0, r.center().y), Vec2::splat(TAP));
            screens::spot(["file-0", "file-1", "file-2"][i.min(2)], close);
            if tapped(&ui.interact(close, Id::unique(("file-x", i)), Sense::click())) {
                gone = Some(i);
            }
            icon(ui.painter(), Icon::Close, close.center(), 14.0, MUTED);
        }
        if let Some(i) = gone {
            self.files.remove(i);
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
                        let k = motion::stagger(time, at, i, motion::ENTER);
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
                motion::follow_set(ctx, id, (s.from + (s.last.x - s.origin.x) / w).clamp(0.0, 1.0), time);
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
                motion::follow_set(ctx, id, progress, time);
                motion::busy();
            } else {
                self.drawer = settle(progress, vel.x / w);
                if self.drawer {
                    android::haptic(android::Haptic::Tap);
                }
                motion::follow_set(ctx, id, progress, time);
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

    /// The drawer, and how far it is open (0..1, a little past 1 as its spring settles).
    fn drawer_ui(&mut self, ctx: &egui::Context, top: f32, bottom: f32, time: f64) -> f32 {
        // a spring, so a tap mid-way reverses smoothly; the scrim follows the same value
        let t = motion::follow(ctx, Id::unique("drawer"), if self.drawer { 1.0 } else { 0.0 }, time);
        if self.swipe.is_none() && t <= 0.001 {
            self.drawer_at = time; // rows stagger in from the next opening
            return 0.0;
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
                // Home, Agents and More are the tab bar's: the drawer holds what the tabs do not (the runs)
                ui.add_space(18.0);
                ui.horizontal(|ui| {
                    ui.add_space(14.0);
                    ui.label(RichText::new("Recent runs").font(caption()).color(FAINT));
                });
                ui.add_space(4.0);
                let runs = self.snap.as_ref().map(|s| s.runs.clone()).unwrap_or_default();
                if runs.is_empty() {
                    ui.horizontal(|ui| {
                        ui.add_space(14.0);
                        let text = if self.snap.is_none() { "Connecting to your desktop…" } else { "No runs yet. Start one above." };
                        ui.label(RichText::new(text).font(body()).color(MUTED));
                    });
                }
                ScrollArea::vertical().auto_shrink(false).id_salt("drawer-runs").show(ui, |ui| {
                    for (i, run) in runs.iter().enumerate() {
                        let open = self.tab == Tab::Chat && self.run.as_deref() == Some(run.id.as_str());
                        let k = motion::stagger(time, self.drawer_at + 0.06, i, 0.3);
                        let resp = widgets::rise(ui, k, |ui| run_row(ui, run, open, time));
                        self.anchor(Anchor::Run(run.id.clone()), resp.rect, 14.0, RAISED, time);
                        if resp.clicked() {
                            android::haptic(android::Haptic::Tap);
                            self.hint(Anchor::Run(run.id.clone()), resp.rect, 14.0, RAISED, time); // it grows out of this one, not another for the same run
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
                (self.tab, self.page, self.drawer) = (Tab::Desktop, Some(Page::Settings), false);
            }
        });
        t
    }

    /// Bottom sheet: grows out of the button that opened it (its outline, corners and fill morph into the sheet's,
    /// its content revealed through it) over a dimming scrim, and shrinks back into the button when it closes.
    /// It follows a finger pulling it down; let go past a third of its height or with a flick, it goes.
    /// The open sheet, and how far it is open (0..1).
    fn sheet_ui(&mut self, ctx: &egui::Context, bottom: f32, time: f64) -> f32 {
        // a list sheet (+ or the approvals) is as tall as its rows; a question is CONFIRM_H
        let rows = match self.sheet.as_ref().or(self.sheet_last.as_ref()) {
            Some(Sheet::Prompts) => self.add_rows().len(),
            Some(Sheet::Access) => ACCESS.len(),
            Some(Sheet::Power) => POWER.len(),
            Some(Sheet::Schedule) => presets(now_ms()).len(),
            _ => 0,
        };
        let prompts = rows > 0;
        let h = match self.sheet.as_ref().or(self.sheet_last.as_ref()) {
            Some(Sheet::Share) => recap::height(ctx.content_rect().height(), bottom),
            _ if prompts => 76.0 + STARTER_H * rows as f32 + 12.0,
            _ => CONFIRM_H,
        };
        self.sheet_m.set(self.sheet.is_some() as u8 as f32);
        let m = self.sheet_m.step(time);
        // the finger's pull: followed exactly while dragging, easing back once let go
        let off_id = Id::unique("sheet-off");
        let off = if self.sheet_drag > 0.0 {
            motion::follow_set(ctx, off_id, self.sheet_drag, time);
            self.sheet_drag
        } else {
            motion::follow(ctx, off_id, 0.0, time)
        };
        if self.sheet.is_some() {
            self.sheet_last = self.sheet.clone();
        } else {
            self.sheet_drag = 0.0;
        }
        if m <= 0.0 && !self.sheet_m.moving() {
            motion::follow_set(ctx, off_id, 0.0, time);
            self.share = None; // and its pictures
            return 0.0;
        }
        let Some(sheet) = self.sheet_last.clone() else { return 0.0 };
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
        let (title, text, yes, no, yes_kind) = match sheet {
            Sheet::Prompts => ("Add", String::new(), "", "", Kind::Primary),
            Sheet::Access => ("Approvals", String::new(), "", "", Kind::Primary),
            Sheet::Power => ("Thinking power", String::new(), "", "", Kind::Primary),
            Sheet::Schedule => ("Start it", String::new(), "", "", Kind::Primary),
            Sheet::Share => ("Share this run", String::new(), "", "", Kind::Primary),
            Sheet::Unschedule(ref id) => {
                let s = self.snap.as_ref().and_then(|s| s.schedules.iter().find(|x| &x.id == id));
                let what = s.map_or("This goal".to_string(), |x| format!("“{}”", clip(&x.goal, 60)));
                ("Remove this schedule?", format!("{what} no longer starts by itself. Runs it already started carry on."), "Remove", "Keep it", Kind::Danger)
            }
            Sheet::Unstone(ref id) => {
                let s = self.snap.as_ref().and_then(|s| s.stones.as_ref()).and_then(|s| s.iter().find(|x| &x.id == id));
                let what = s.map_or("This work".to_string(), |x| format!("“{}”", clip(&x.title, 60)));
                ("Release from stone?", format!("Agents will be able to change {what} again."), "Release", "Keep it", Kind::Primary)
            }
            Sheet::Pool { op: "poolPause", .. } => (
                "Pause sharing?", "Stop offering this desktop for new team tasks.".into(), "Pause", "Not now", Kind::Primary,
            ),
            Sheet::Pool { op: "poolAccept", .. } => (
                "Volunteer for this task?", "Request this assignment. Start work yourself on the desktop.".into(), "Volunteer", "Not now", Kind::Primary,
            ),
            Sheet::Pool { op: "poolRelease", .. } => (
                "Release this task?", "Return this task to the pool so another worker can take it.".into(), "Release task", "Not now", Kind::Primary,
            ),
            Sheet::Pool { op: "poolAnswer", .. } => (
                "Send this answer?", "Share this written answer with the team. Export patches from your desktop.".into(), "Send answer", "Not now", Kind::Primary,
            ),
            Sheet::Pool { .. } => (
                "Approve one call?", "Send task and context to the paid API at owner sync. The team sees the response.".into(), "Approve", "Not now", Kind::Primary,
            ),
            Sheet::Cancel(_) => (
                "Cancel this run?",
                format!("{goal} stops now. Finished work stays on {branch}; nothing is merged."),
                "Cancel run",
                "Keep running",
                Kind::Danger,
            ),
            Sheet::Merge(_) => (
                "Merge this run?",
                format!("{branch} merges into your working branch on the desktop. Review it there first if you like."),
                "Merge run",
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
        let grow = morph::Grow::new(from, morph::Shape::new(rest, R_SHEET));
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
                        if sheet == Sheet::Access {
                            let now = self.access().to_string();
                            for (i, (level, name, what)) in ACCESS.into_iter().enumerate() {
                                let full = level == "full";
                                let kind = [Icon::Lock, Icon::Sparkle, Icon::Alert][i];
                                let row = choice_row(ui, kind, name, what, if full { CAUTION } else { TEXT }, (level == now.as_str()).then_some(Icon::Check));
                                screens::spot(["access-ask", "access-auto", "access-full"][i], row.rect);
                                if tapped(&row) && self.sheet.is_some() {
                                    android::haptic(android::Haptic::Select);
                                    self.sheet = None;
                                    if full && now != "full" {
                                        // the desktop refuses it from here: say where instead of asking
                                        self.say("Turn on Full access on your PC", WARN, time, 3.5);
                                    } else if level != now.as_str() {
                                        // the tick and the button move at once; the desktop keeps it for this repo
                                        if let Some(s) = self.snap.as_mut() {
                                            s.access = level.into();
                                        }
                                        self.act(ctx, serde_json::json!({ "op": "access", "level": level }));
                                    }
                                }
                            }
                            return;
                        }
                        if sheet == Sheet::Power {
                            let now = self.power();
                            for (i, (level, name, what)) in POWER.into_iter().enumerate() {
                                let row = choice_row(ui, Icon::Sparkle, name, what, TEXT, (level == now).then_some(Icon::Check));
                                screens::spot(["power-low", "power-medium", "power-high", "power-max"][i], row.rect);
                                if tapped(&row) && self.sheet.is_some() {
                                    android::haptic(android::Haptic::Select);
                                    self.sheet = None;
                                    if level != now {
                                        // the tick moves at once; the desktop keeps the level for this repo and
                                        // the next run, started here or there, picks its models by it
                                        if let Some(s) = self.snap.as_mut() {
                                            s.power = level.into();
                                        }
                                        self.act(ctx, serde_json::json!({ "op": "power", "level": level }));
                                    }
                                }
                            }
                            return;
                        }
                        if sheet == Sheet::Schedule {
                            let goal = self.goal.trim().to_string();
                            for (i, (name, line, at, daily)) in presets(now_ms()).into_iter().enumerate() {
                                let row = choice_row(ui, if daily { Icon::Refresh } else { Icon::Clock }, name, &line, TEXT, None);
                                screens::spot(["when-0", "when-1", "when-2", "when-3"][i], row.rect);
                                if tapped(&row) && self.sheet.is_some() {
                                    android::haptic(android::Haptic::Select);
                                    self.sheet = None;
                                    self.goal.clear();
                                    self.act(ctx, serde_json::json!({ "op": "schedule", "goal": goal, "at": at, "daily": daily }));
                                }
                            }
                            return;
                        }
                        let power = POWER.iter().find(|p| p.0 == self.power()).map_or("High", |p| p.1);
                        let rows = self.add_rows();
                        let first_saved = rows.iter().position(|a| matches!(a, Add::Saved(_))).unwrap_or(0);
                        for (i, add) in rows.into_iter().enumerate() {
                            let (row, remove) = match &add {
                                Add::Attach => (starter_row(ui, Icon::Folder, "Attach a file", "A photo, PDF, text or any file, up to 10 MB"), false),
                                Add::Power => (starter_row(ui, Icon::Sparkle, &format!("Thinking power · {power}"), "How strong the next run's models are"), false),
                                Add::Save => (starter_row(ui, Icon::Plus, "Save this goal", "Start it again later in one tap"), false),
                                Add::Schedule => (starter_row(ui, Icon::Clock, "Schedule this goal", "The desktop starts it when you pick"), false),
                                Add::Saved(g) => saved_row(ui, g),
                                Add::Starter(k) => {
                                    let (kind, name, start) = STARTERS[*k];
                                    (starter_row(ui, kind, name, start), false)
                                }
                            };
                            let name = match &add {
                                Add::Attach => "attach",
                                Add::Power => "add-power",
                                Add::Save => "add-save",
                                Add::Schedule => "add-schedule",
                                Add::Saved(_) => ["saved-0", "saved-1", "saved-2"][(i - first_saved).min(2)],
                                Add::Starter(k) => ["starter-0", "starter-1", "starter-2", "starter-3", "starter-4"][*k],
                            };
                            screens::spot(name, row.rect);
                            if !tapped(&row) || self.sheet.is_none() {
                                continue;
                            }
                            match add {
                                Add::Attach => {
                                    self.sheet = None;
                                    android::pick_file();
                                }
                                Add::Save => {
                                    self.sheet = None;
                                    self.act(ctx, serde_json::json!({ "op": "save", "goal": self.goal.trim() }));
                                }
                                Add::Schedule => {
                                    android::haptic(android::Haptic::Select);
                                    self.sheet = Some(Sheet::Schedule);
                                }
                                Add::Power => {
                                    android::haptic(android::Haptic::Select);
                                    self.sheet = Some(Sheet::Power);
                                }
                                Add::Saved(g) if remove => self.act(ctx, serde_json::json!({ "op": "unsave", "goal": g })),
                                Add::Saved(g) => self.fill_goal(ctx, &g),
                                Add::Starter(k) => self.fill_goal(ctx, STARTERS[k].2),
                            }
                        }
                    });
                    return;
                }
                // the question, what it does, and the two answers: no icon (the title says it)
                widgets::text_at(&p, pos2(rest.center().x, rest.top() + 34.0), Align2::CENTER_TOP, title, title_font(), TEXT, -0.01);
                if sheet == Sheet::Share {
                    self.share_body(ui, ctx, rest, time);
                } else {
                    let inner = Rect::from_min_max(pos2(rest.left() + 24.0, rest.top() + 72.0), rest.max - vec2(24.0, 20.0));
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
                            let yes_btn = pill(ui, yes, None, yes_kind, bw);
                            screens::spot("sheet-yes", yes_btn.rect);
                            if tapped(&yes_btn) {
                                self.confirm_sheet(ctx);
                            }
                        });
                    });
                }
                if hide > 0.001 {
                    let k = motion::ease(m);
                    let fill = morph::blend(RAISED, SURFACE, k).gamma_multiply(hide.min(1.0));
                    paint::fill_outline(ui.painter(), &paint::rounded_outline(rest, [R_SHEET; 4]), |_| fill);
                }
            });
            if displaced(tf, rest) {
                // growing or shrinking: its buttons are hit where they rest, not where they are drawn
                ui.interact(rest, Id::unique("sheet-moving"), Sense::click_and_drag());
            }
        });
        m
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
        let draw = motion::ease(((s - 0.02) / 0.5) as f32);
        let out = motion::ease(((s - 0.55) / (SPLASH - 0.55)) as f32);
        let c = screen.center() - vec2(0.0, 36.0);
        let big = Rect::from_center_size(c, Vec2::splat(132.0));
        // where it lands: the tile's mark, else Home's mark, else a small mark in the middle
        let (target, mark) = match self.spot(&Anchor::Tile, time) {
            Some(t) => (t, t.shape.rect.shrink(t.shape.rect.width() * 0.17)),
            None => match self.spot(&Anchor::Mark, time) {
                Some(m) => (m, m.shape.rect),
                None => {
                    let r = Rect::from_center_size(c, Vec2::splat(40.0));
                    (Spot { shape: morph::Shape::new(r, 12.0), fill: SURFACE, at: time }, r)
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
        let rise = motion::ease(((s - 0.2) / 0.35) as f32);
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
            let size = vec2(g.size().x + 56.0, (g.size().y + 24.0).max(48.0)); // the PC's toast: 48 at least
            let (r, _) = ui.allocate_exact_size(size, Sense::hover());
            screens::spot("toast", r);
            let a = motion::ease(k / 0.4);
            let b = motion::ease((k - 0.3) / 0.7);
            let dot = Rect::from_center_size(r.center(), Vec2::splat(r.height() * a));
            let shape = morph::Shape::new(dot, dot.height() / 2.0).lerp(&morph::Shape::new(r, R_CARD), b); // the PC's toast corners (16)
            let p = ui.painter();
            paint::shadow(p, shape.rect, shape.radius, 18.0, 0.5 * a);
            paint::fill_outline(p, &shape.outline(), |_| SURFACE);
            paint::stroke_outline(p, &shape.outline(), 1.0, |_| LINE_STRONG);
            // the icon rides the left edge as the pill opens
            let ic = pos2((shape.rect.left() + 24.0).min(shape.rect.center().x), r.center().y);
            p.circle_filled(ic, 11.0 * a, color.gamma_multiply(0.18));
            icon(p, kind, ic, 16.0 * a, color);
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
        paint::round_line(&ip, &arc, Stroke::new(2.0, ACCENT));
        icons::refresh(&ip, c, 18.0, if k >= 1.0 { TEXT } else { MUTED }, spin);
    }
}

/// What sits on the right of the header.
#[derive(Clone, Copy, PartialEq, Debug)]
enum Right {
    None,
    /// Home: the desktop's avatar.
    Avatar,
    /// A run: New run and the avatar.
    ComposeAvatar,
    /// Tasks: search.
    Search,
    /// Tasks while searching: close the search.
    CloseSearch,
}

impl Right {
    fn width(self) -> f32 {
        match self {
            Right::None => 0.0,
            Right::ComposeAvatar => CAPSULE_H + TAP + 4.0,
            _ => CAPSULE_H,
        }
    }
}

/// What sits in the middle of the header.
#[derive(Clone, Copy, PartialEq, Debug)]
enum Centre {
    /// The chat: the project's mark, name and live status line, stretched between the buttons.
    Chat,
    /// Tasks: the project's mark and name.
    Project,
    /// Tasks' search field, stretched between the buttons.
    Search,
    /// A list page: its title, once its large title has scrolled away.
    Title,
}

fn centre_kind(s: &Screen) -> Centre {
    match s {
        Screen::Home | Screen::Run(_) => Centre::Chat,
        Screen::Tasks => Centre::Project,
        Screen::Search => Centre::Search,
        _ => Centre::Title,
    }
}

/// A floating capsule of the header: opaque, flat, with a hairline.
/// How long the header's words take to cross-fade when they change.
const CROSSFADE: f64 = 0.16;

/// The header's words under `key` as they show this frame: the words before a change fading out, then the new
/// ones fading in (at once with reduced motion), each with its opacity.
fn crossfade(ctx: &egui::Context, key: &'static str, text: &str, time: f64) -> Vec<(String, f32)> {
    let id = Id::unique(("crossfade", key));
    let (mut cur, mut prev, mut at) = ctx.data(|d| d.get_temp::<(String, String, f64)>(id)).unwrap_or((text.to_string(), String::new(), f64::NEG_INFINITY));
    if cur != text {
        (prev, cur, at) = (cur, text.to_string(), time);
    }
    ctx.data_mut(|d| d.insert_temp(id, (cur.clone(), prev.clone(), at)));
    let t = time - at;
    if motion::reduced() || t >= 2.0 * CROSSFADE {
        return vec![(cur, 1.0)];
    }
    motion::busy();
    let out = (1.0 - t / CROSSFADE).clamp(0.0, 1.0) as f32;
    let inn = ((t - CROSSFADE * 0.5) / CROSSFADE).clamp(0.0, 1.0) as f32;
    vec![(prev, out), (cur, inn)]
}

fn capsule(p: &egui::Painter, r: Rect) {
    paint::shadow(p, r, r.height() / 2.0, 14.0, 0.35);
    p.rect(r, r.height() / 2.0, RAISED, Stroke::new(1.0, LINE), egui::StrokeKind::Inside);
}

/// The project's own mark: its name's first letter on a dark disc.
fn project_mark(p: &egui::Painter, c: Pos2, r: f32, name: &str) {
    p.circle_filled(c, r, PROJECT_GROUND);
    let letter: String = name.chars().find(|c| c.is_alphanumeric()).map(|c| c.to_uppercase().collect()).unwrap_or_else(|| "M".into());
    p.text(c, Align2::CENTER_CENTER, letter, semibold(14.0), ACCENT); // the PC's initial: 14 / 600 in a 36 disc
}

/// The project's name in the header capsule: 14 / 600, as on the PC.
fn capsule_title() -> egui::FontId {
    semibold(14.0)
}
/// The live status line under it: 12 / 400, as on the PC.
fn capsule_sub() -> egui::FontId {
    egui::FontId::proportional(12.0)
}

/// The flat ground of the project's mark.
const PROJECT_GROUND: Color32 = HIGH;

fn sheet_run(s: &Sheet) -> Option<&String> {
    match s {
        Sheet::Cancel(id) | Sheet::Merge(id) => Some(id),
        Sheet::Prompts | Sheet::Access | Sheet::Power | Sheet::Schedule | Sheet::Share | Sheet::Unschedule(_) | Sheet::Unstone(_) | Sheet::Pool { .. } => None,
    }
}

impl App {
    /// The + sheet's rows: kept goals while the composer is empty, keeping or scheduling the goal once one is typed.
    fn add_rows(&self) -> Vec<Add> {
        let goal = self.goal.trim();
        let saved = self.snap.as_ref().map_or(&[][..], |s| &s.saved[..]);
        let mut rows = vec![Add::Attach];
        if self.live() {
            rows.push(Add::Power);
        }
        if goal.is_empty() {
            rows.extend(saved.iter().take(3).map(|g| Add::Saved(g.clone())));
        } else if self.live() {
            if !saved.iter().any(|g| g == goal) {
                rows.push(Add::Save);
            }
            rows.push(Add::Schedule);
        }
        rows.extend((0..STARTERS.len()).map(Add::Starter));
        rows
    }
}

/// A kept goal in the + sheet, with an × at its end; true when the × was tapped (it is removed, not filled in).
fn saved_row(ui: &mut Ui, goal: &str) -> (egui::Response, bool) {
    let row = choice_row(ui, Icon::Refresh, goal, "Saved goal", TEXT, Some(Icon::Close));
    let remove = row.interact_pointer_pos().is_some_and(|p| p.x > row.rect.right() - 52.0);
    (row, remove)
}

/// Local midnight before `ms`.
fn midnight(ms: f64) -> f64 {
    ms - (ms / 1000.0).fract() * 1000.0 - usage::since_midnight(ms) * 1000.0
}

/// When a schedule starts next, in the phone's local time: "Every day at 09:00", "Today at 21:00", "Thu at 09:00".
pub(crate) fn when(at: f64, daily: bool, now: f64) -> String {
    let secs = usage::since_midnight(at) as u32;
    let clock = format!("{:02}:{:02}", secs / 3600, secs / 60 % 60);
    if daily {
        return format!("Every day at {clock}");
    }
    // shortcut: a day is 24 hours here, so a clock change can put "Tomorrow" on a time 23 hours away
    match ((midnight(at) - midnight(now)) / DAY_MS).round() as i64 {
        0 => format!("Today at {clock}"),
        1 => format!("Tomorrow at {clock}"),
        _ => format!("{} at {clock}", ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][usage::weekday(at)]),
    }
}

const DAY_MS: f64 = 86_400_000.0;

/// The times the Schedule sheet offers from `now`: name, when in words, epoch ms, and whether it repeats daily.
fn presets(now: f64) -> Vec<(&'static str, String, f64, bool)> {
    let day = midnight(now);
    let hour = |h: f64| day + h * 3_600_000.0;
    let mut out = vec![("In an hour", when(now + 3_600_000.0, false, now), now + 3_600_000.0, false)];
    if now < hour(20.0) {
        out.push(("Tonight", when(hour(21.0), false, now), hour(21.0), false));
    }
    out.push(("Tomorrow morning", when(hour(33.0), false, now), hour(33.0), false));
    let nine = if now < hour(9.0) { hour(9.0) } else { hour(33.0) };
    out.push(("Every day", when(nine, true, now), nine, true));
    out
}

/// Height of one row in the + sheet.
const STARTER_H: f32 = 56.0;
/// A pressed starter row's corners: the sheet's (22) less the list's inset (12).
const STARTER_R: f32 = R_SHEET - 12.0;

/// One row of the + sheet: icon, name and the words it starts the goal with.
fn starter_row(ui: &mut Ui, kind: Icon, title: &str, start: &str) -> egui::Response {
    choice_row(ui, kind, title, start, TEXT, None)
}

/// A row of a list sheet: icon, name over a line of what it does, in `tone` (the caution colour for Full access),
/// and an icon at the end: a tick on the one in force, an × on one that can be removed.
fn choice_row(ui: &mut Ui, kind: Icon, title: &str, start: &str, tone: Color32, end: Option<Icon>) -> egui::Response {
    let (rect, resp) = ui.allocate_exact_size(vec2(ui.available_width(), STARTER_H), Sense::click());
    let r = widgets::press(&resp, rect);
    let p = ui.painter();
    if resp.is_pointer_button_down_on() {
        p.rect_filled(r, STARTER_R, RAISED);
    }
    let ic = pos2(r.left() + 22.0, r.center().y);
    let quiet = if tone == TEXT { MUTED } else { tone };
    icon(p, kind, ic, 20.0, quiet);
    let w = r.width() - if end.is_some() { 92.0 } else { 60.0 };
    let t = elided(ui, title, semibold(15.0), tone, w);
    let g = elided(ui, start.trim_end(), caption(), quiet, w);
    let top = r.center().y - (t.size().y + 2.0 + g.size().y) / 2.0;
    let gy = top + t.size().y + 2.0;
    p.galley(pos2(r.left() + 50.0, top), t, tone);
    p.galley(pos2(r.left() + 50.0, gy), g, quiet);
    if let Some(end) = end {
        let (size, color) = if end == Icon::Check { (20.0, TEXT) } else { (16.0, FAINT) };
        icon(p, end, pos2(r.right() - 24.0, r.center().y), size, color);
    }
    resp
}

fn title_font() -> egui::FontId {
    semibold(19.0)
}

const SUGGEST_H: f32 = 76.0;
/// A confirming sheet's height: handle, title, two lines of text and the two buttons.
const CONFIRM_H: f32 = 216.0;
/// The composer's corners: the send button's radius (17) plus its inset from the edge (9), so the two curves run
/// side by side.
const COMPOSER_R: f32 = 26.0;
/// The pair screen's idle halo repaints at about 24 fps: slow motion, half the frames of the live effects.
const HALO_MS: u64 = 42;
/// A connection that answers within this long (seconds) shows no "Connecting" line at all.
const CONNECTING_AFTER: f64 = 0.3;
/// The composer grows to five lines of text.
const COMPOSER_MAX: f32 = 5.0 * 20.0 + 32.0;

fn suggestion_card(ui: &mut Ui, kind: Icon, title: &str, goal: &str) -> egui::Response {
    let (rect, resp) = ui.allocate_exact_size(vec2(212.0, SUGGEST_H), Sense::click());
    let r = widgets::press(&resp, rect);
    let p = ui.painter();
    p.rect(r, R_CARD, if resp.is_pointer_button_down_on() { RAISED } else { SURFACE.gamma_multiply(0.94) }, Stroke::new(1.0, LINE), egui::StrokeKind::Inside);
    let ic = pos2(r.left() + 22.0, r.top() + 24.0);
    icon(p, kind, ic, 17.0, MUTED);
    let t = elided(ui, title, semibold(14.0), TEXT, r.width() - 56.0);
    p.galley(pos2(r.left() + 40.0, ic.y - t.size().y / 2.0), t, TEXT);
    let g = elided(ui, goal, caption(), MUTED, r.width() - 32.0);
    p.galley(pos2(r.left() + 14.0, r.bottom() - 14.0 - g.size().y), g, MUTED);
    resp
}

fn drawer_width(screen: Rect) -> f32 {
    (screen.width() * 0.84).min(330.0)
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
        Some(Mask::Morph(m, t)) => {
            // a tab's page in its shape: scaled to the shape's width, its first rows at the shape's top, cut to
            // the shape (clear of its round corners). The clip is given in layout space; the visual transform
            // moves it onto the shape.
            let tf = m.content(t);
            let mut clip = tf.inverse() * m.window(t).intersect(ui.clip_rect());
            clip.min.y = clip.min.y.max(m.first_row(t));
            ui.set_clip_rect(clip);
            ui.with_visual_transform(tf, add);
        }
        Some(Mask::Grow(g, t, veil)) => {
            let tf = g.content(t);
            // the clip is given in layout space; the visual transform moves it onto the container. The content
            // shows through the fill's opening from the first frame (held at its top), so it is never an empty
            // box, and never over the card it grows out of: that card shows only outside the opening. (The clip
            // around it is where the content lands, so it is cut before it is moved back: inside a tab's shape,
            // that clip is in the shape's own layout.)
            let mut clip = tf.inverse() * g.iris(t).rect.intersect(ui.clip_rect());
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
                    let k = motion::ease(t);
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
    /// A tab's page in its shape between its tab button and the whole page, at that progress.
    Morph(morph::TabMorph, f32),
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

// Tests: the lowest opacity any screen was drawn at (a screen is never faded, so it stays 1), and the screens
// whose bar titles were drawn.
#[cfg(test)]
thread_local! {
    static LAYER_OPACITY: std::cell::Cell<f32> = const { std::cell::Cell::new(1.0) };
    static BAR_TITLES: std::cell::RefCell<Vec<String>> = const { std::cell::RefCell::new(Vec::new()) };
}

/// The tab bar's capsule (Chat, Tasks, Outputs) and the round Desktop button beside it, in its strip.
fn tab_capsules(strip: Rect) -> (Rect, Rect) {
    let side = 16.0;
    let round = Rect::from_min_size(pos2(strip.right() - side - TAB_H, strip.top()), Vec2::splat(TAB_H));
    (Rect::from_min_max(pos2(strip.left() + side, strip.top()), pos2(round.left() - 10.0, strip.bottom())), round)
}

/// Each tab's cell (where a tap selects it) and its button, shaped like the selected pill (where its page grows
/// out of and shrinks back into), in [`Tab::ALL`] order.
fn tab_cells(strip: Rect) -> [(Rect, Rect); 4] {
    let (rect, round) = tab_capsules(strip);
    let inner = rect.shrink(5.0);
    let cw = inner.width() / 3.0;
    let cell = |i: usize| {
        let cell = Rect::from_min_size(pos2(inner.left() + cw * i as f32, inner.top()), vec2(cw, inner.height()));
        (cell, Rect::from_center_size(cell.center(), vec2(cw - 2.0, inner.height())))
    };
    [cell(0), cell(1), cell(2), (round, round.shrink(5.0))]
}

/// Nobody can see the window: minimised, covered, or (on Android, and in tests) not in front. Nothing that
/// moves is drawn then.
fn hidden(ctx: &egui::Context) -> bool {
    ctx.input(|i| {
        let v = i.viewport();
        v.minimized == Some(true) || v.occluded == Some(true) || (cfg!(any(target_os = "android", test)) && v.focused == Some(false))
    })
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
        // NativeActivity resizes its content view for the system bars and the keyboard, the surface stays full
        // screen; MedusaActivity also measures the bars themselves (with a notch or punch-hole), which every phone
        // sizes differently
        let (safe_top, safe_bottom) = android::safe_insets(ctx);
        let h = ctx.viewport_rect().height();
        let (mut top, mut bottom) = (f32::NAN, f32::NAN);
        if let Some(app) = ANDROID.get() {
            let r = app.content_rect();
            let ppp = ctx.pixels_per_point();
            if r.bottom > r.top {
                (top, bottom) = (r.top as f32 / ppp, r.bottom as f32 / ppp);
            }
        }
        if safe_top.is_none() && !top.is_finite() {
            return (32.0, 24.0);
        }
        bars(Safe { top: safe_top, bottom: safe_bottom }, top, bottom, h)
    }
    #[cfg(not(target_os = "android"))]
    {
        #[cfg(test)]
        if let Some(i) = ctx.data(|d| d.get_temp::<(f32, f32)>(Id::unique("test-insets"))) {
            return i; // a test's status bar and keyboard
        }
        #[cfg(debug_assertions)]
        if let Some(i) = devshot::insets() {
            return i; // a screenshot's phone
        }
        let _ = ctx;
        (0.0, 0.0)
    }
}

/// The system bars as the phone measured them (points), when it has.
#[derive(Clone, Copy, Default)]
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
struct Safe {
    top: Option<f32>,
    bottom: Option<f32>,
}

/// The top and bottom insets on a screen `h` points tall, from the measured system bars (`safe`) and where the
/// content view starts and ends (it ends above the soft keyboard). Every limit is a share of the screen, so a small
/// phone, a tall one and a tablet each keep their own status bar: the header sits right under it, never lower.
/// Never panics: the keyboard cap (60 % of the screen) is at least the 16 pt floor even on a tiny window, and a NaN
/// from a size Android has not reported yet falls back to the same insets as no content rect at all.
#[cfg_attr(not(target_os = "android"), allow(dead_code))] // only Android has system bars; tests call it everywhere
fn bars(safe: Safe, content_top: f32, content_bottom: f32, h: f32) -> (f32, f32) {
    let h = if h.is_finite() && h > 0.0 { h } else { 0.0 };
    let measured = |v: Option<f32>| v.filter(|v| v.is_finite() && *v >= 0.0);
    // the status bar the phone measured; without it, the content view's top (24 pt at least, for the clock)
    let top = match measured(safe.top) {
        Some(t) => t,
        None if content_top.is_finite() => content_top.max(24.0),
        None => 32.0,
    }
    .min((h * 0.2).max(24.0));
    // the navigation bar, or the keyboard when the content view ends above it, whichever is taller
    let gap = if content_bottom.is_finite() && h > 0.0 { h - content_bottom } else { f32::NAN };
    let bottom = match (measured(safe.bottom), gap.is_finite()) {
        (Some(b), true) => b.max(gap),
        (Some(b), false) => b,
        (None, true) => gap,
        (None, false) => 24.0,
    }
    .clamp(16.0, (h * 0.6).max(16.0));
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
        Page::Stones => "Set in stone",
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

/// How far the run's plan is: the desktop's own count when it sends one (`runs[].progress`), else the accepted
/// steps of the plan.
fn progress_of(run: &Run) -> (usize, usize) {
    match run.progress {
        Some(p) if p.total > 0 || run.tasks.is_empty() => (p.done as usize, p.total as usize),
        _ => (accepted(run), run.tasks.len()),
    }
}

/// "3 of 7 done": the checklist's summary.
fn done_line(run: &Run) -> String {
    let (done, total) = progress_of(run);
    format!("{done} of {total} done")
}

/// The run's live status in a few words, for the chat header and the Tasks rows: "Planning the tasks…",
/// "3 of 7 done", "Ready to merge".
fn run_status(run: &Run) -> String {
    let (_, total) = progress_of(run);
    match run.status.as_str() {
        "planning" => "Planning the tasks…".into(),
        "active" if total == 0 => "Starting…".into(),
        "active" => done_line(run),
        "testing" => "Running the tests…".into(),
        "paused" if run.awaiting == "plan" => "Plan ready for your approval".into(),
        "paused" if total == 0 => "Paused".into(),
        "paused" => format!("Paused · {}", done_line(run)),
        "blocked" => "Blocked".into(),
        "ready" => "Ready to merge".into(),
        "merged" => "Merged".into(),
        "cancelled" => "Cancelled".into(),
        s => widgets::sentence(s),
    }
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
        "paused" if run.awaiting == "plan" => format!("The plan has {total} {}. Approve it to start.", if total == 1 { "task" } else { "tasks" }),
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
        "planning" => LIME, // live, as the PC shows it
        "paused" => TEXT,   // full-strength text, with its word, as on the PC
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
