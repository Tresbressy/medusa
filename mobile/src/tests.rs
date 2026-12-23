use super::*;
use api::Task;

fn task(status: &str) -> Task {
    Task { status: status.into(), title: format!("{status} task"), ..Default::default() }
}

fn run_with(status: &str, tasks: &[&str]) -> Run {
    Run { id: "r9".into(), goal: "Add dark mode".into(), status: status.into(), tasks: tasks.iter().map(|s| task(s)).collect(), ..Default::default() }
}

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
    app.sheet = Some(Sheet::Cancel("r1".into()));
    app.on_link(&ctx, "medusa://pair?host=192.168.1.20:47821&code=K7MW3P", 0.0);
    assert!(app.pair_open && app.pair_to.is_none(), "waits for a tap, sends nothing yet");
    assert!(app.sheet.is_none(), "a sheet over the old desktop's run closes");
    assert_eq!((app.pair_host.as_str(), app.code.as_str()), ("192.168.1.20", ""));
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

#[test]
fn status_line_reads_naturally_without_tasks() {
    // a run the desktop has not planned yet has no tasks: "0 of 0 tasks accepted" reads like a glitch
    assert_eq!(status_line(&run_with("active", &[])), "Working on it.");
    assert_eq!(status_line(&run_with("paused", &[])), "Paused.");
    assert_eq!(status_line(&run_with("ready", &[])), "Ready to merge.");
    assert_eq!(status_line(&run_with("active", &["accepted", "running"])), "Working on it. 1 of 2 tasks accepted.");
    assert_eq!(status_line(&run_with("needs_review", &[])), "Needs review", "unknown statuses read as words");
}

#[test]
fn task_counts_and_the_thinking_line() {
    assert_eq!(task_count(&run_with("active", &[])), "No tasks yet");
    assert_eq!(task_count(&run_with("active", &["accepted"])), "1 of 1 task");
    assert_eq!(task_count(&run_with("active", &["accepted", "queued", "queued"])), "1 of 3 tasks");
    assert_eq!(doing(&run_with("active", &["accepted", "running"])).as_deref(), Some("Working on running task"));
    assert_eq!(doing(&run_with("active", &["running", "running", "running"])).as_deref(), Some("Working on running task and 2 more"));
    assert_eq!(doing(&run_with("active", &["reviewing"])).as_deref(), Some("Reviewing the work"));
    assert_eq!(doing(&run_with("planning", &[])).as_deref(), Some("Planning the tasks"));
    assert_eq!(doing(&run_with("ready", &["accepted"])), None, "a finished run is not thinking");
}

#[test]
fn drawer_settles_by_flick_then_halfway() {
    assert!(settle(0.2, 1.5), "a quick flick right opens even from 20 %");
    assert!(!settle(0.9, -1.5), "a quick flick left closes even from 90 %");
    assert!(settle(0.6, 0.0) && !settle(0.4, 0.0), "a slow release goes to the nearer side");
}

#[test]
fn navigation_closes_what_floats_over_it() {
    let mut app = App::blank();
    (app.tab, app.page, app.drawer) = (Tab::Desktop, Some(Page::Runs), true);
    app.sheet = Some(Sheet::Cancel("r1".into()));
    app.open_run("r2");
    assert_eq!((app.tab, app.run.as_deref(), app.page, app.drawer), (Tab::Chat, Some("r2"), None, false));
    assert!(app.sheet.is_none(), "a cancel sheet for one run never shows over another");
    app.sheet = Some(Sheet::Merge("r2".into()));
    app.new_run();
    assert!(app.run.is_none() && app.focus && app.sheet.is_none());
}

#[test]
fn confirming_a_sheet_closes_it() {
    let ctx = egui::Context::default();
    let mut app = App::blank();
    app.open_sheet(Sheet::Cancel("r1".into()));
    assert_eq!(app.sheet_last, Some(Sheet::Cancel("r1".into())), "kept for the slide-away");
    app.confirm_sheet(&ctx); // no live link: nothing is sent, the sheet still closes
    assert!(app.sheet.is_none() && !app.busy);
    app.confirm_sheet(&ctx); // a second tap during the slide-away does nothing
    assert!(app.sheet.is_none());
}

#[test]
fn a_started_run_opens_when_it_arrives() {
    let mut app = App::blank();
    let (tx, rx) = channel();
    app.link = Some((tx.clone(), rx));
    let snap = |ids: &[&str]| Snapshot { runs: ids.iter().map(|id| Run { id: (*id).into(), ..Default::default() }).collect(), ..Default::default() };
    tx.send(Msg::Live(Box::new(snap(&["r1"])))).unwrap();
    app.drain(0.0);
    (app.await_new, app.drawer) = (Some("r1".into()), true);
    tx.send(Msg::Live(Box::new(snap(&["r1"])))).unwrap();
    app.drain(1.0);
    assert!(app.run.is_none(), "the old newest run does not count");
    tx.send(Msg::Live(Box::new(snap(&["r3", "r1"])))).unwrap();
    app.drain(2.0);
    assert_eq!((app.run.as_deref(), app.await_new.as_ref(), app.drawer), (Some("r3"), None, false));
    // an error toast lasts longer than a success
    (app.last_op, app.busy) = ("merge".into(), true);
    app.actions.0.send(Msg::Done("merge".into(), Err("Merge conflict".into()))).unwrap();
    app.drain(3.0);
    let t = app.toast.as_ref().unwrap();
    assert_eq!((t.msg.as_str(), t.color, t.until), ("Merge conflict", ERR, 9.0));
    assert!(!app.busy);
}

#[test]
fn time_and_name_formatting() {
    assert_eq!(clock(65_000.0), "01:05");
    assert_eq!(clock(3_725_000.0), "1:02:05");
    assert_eq!(clock(-5.0), "00:00", "clock skew never shows negative time");
    assert_eq!(ago(5_000.0), "now");
    assert_eq!(ago(90_000.0), "1m");
    assert_eq!(ago(2.0 * 86_400_000.0), "2d");
    let snap = |root: &str| Snapshot { root: root.into(), ..Default::default() };
    assert_eq!(repo_name(Some(&snap("C:\\code\\medusa-demo\\"))), "medusa-demo");
    assert_eq!(repo_name(Some(&snap("/home/me/app/"))), "app");
    assert_eq!(repo_name(Some(&snap(""))), "Medusa");
    assert_eq!(repo_name(None), "Medusa");
}

#[test]
fn resume_cards_fit_the_space_left_by_the_greeting() {
    use crate::screens::resume_cards;
    assert_eq!(resume_cards(400.0, 5), 2, "a short phone shows two, not three cards under the suggestions");
    assert_eq!(resume_cards(1000.0, 5), 3, "never more than three");
    assert_eq!(resume_cards(1000.0, 2), 2);
    assert_eq!(resume_cards(100.0, 2), 1, "an open run is never hidden");
    assert_eq!(resume_cards(1000.0, 0), 0);
}

#[test]
fn connection_lost_shows_wherever_no_offline_screen_does() {
    let mut app = App::blank();
    app.conn = Conn::Down("Can't reach the desktop.".into());
    assert!(app.shows_banner(), "the empty Home greeting must say the desktop is offline");
    app.tab = Tab::Desktop;
    assert!(!app.shows_banner(), "Agents shows its own offline screen");
    app.tab = Tab::Tasks;
    assert!(!app.shows_banner(), "Tasks shows its own offline screen, so the banner would say it twice");
    app.tab = Tab::Outputs;
    assert!(!app.shows_banner(), "so does Outputs");
    app.tab = Tab::Chat;
    app.run = Some("r1".into());
    assert!(!app.shows_banner(), "a run with nothing loaded shows the offline screen");
    app.snap = Some(Snapshot::default());
    assert!(app.shows_banner(), "with something loaded the banner sits over it");
    app.conn = Conn::Live;
    assert!(!app.shows_banner());
}

thread_local! {
    /// The test window is not in front (the app is in the background).
    static HIDDEN: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

/// Drives the whole app through egui the way a phone does: real pointer events, one frame every 16 ms.
struct Phone {
    ctx: egui::Context,
    app: App,
    time: f64,
    /// The window, in points.
    size: egui::Vec2,
}

impl Phone {
    fn paired() -> Self {
        let mut app = App::blank();
        (app.host, app.token, app.paired) = ("127.0.0.1".into(), "t".into(), true);
        app.snap = Some(Snapshot::default());
        app.conn = Conn::Live;
        let mut phone = Phone { ctx: egui::Context::default(), app, time: 0.0, size: vec2(400.0, 800.0) };
        phone.idle(1.5); // past the splash and the first screen's entrance
        phone
    }

    /// One frame; returns how soon the app asked to be painted again.
    fn frame(&mut self, events: Vec<egui::Event>) -> Duration {
        self.time += 1.0 / 60.0;
        let mut raw = egui::RawInput {
            screen_rect: Some(Rect::from_min_size(Pos2::ZERO, self.size)),
            time: Some(self.time),
            events,
            ..Default::default()
        };
        if HIDDEN.with(|h| h.get()) {
            // Android's app in the background: the window is there but not in front
            raw.viewports.entry(egui::ViewportId::ROOT).or_default().focused = Some(false);
        }
        let mut frame = eframe::Frame::_new_kittest();
        let app = &mut self.app;
        let out = self.ctx.run_ui(raw, |ui| eframe::App::ui(app, ui, &mut frame));
        let delay = out.viewport_output.get(&egui::ViewportId::ROOT).map_or(Duration::MAX, |v| v.repaint_delay);
        out.drop_without_applying_deltas();
        delay
    }

    fn idle(&mut self, secs: f64) {
        let end = self.time + secs;
        while self.time < end {
            self.frame(vec![]);
        }
    }

    fn button(pos: Pos2, pressed: bool) -> egui::Event {
        egui::Event::PointerButton { pos, button: egui::PointerButton::Primary, pressed, modifiers: Modifiers::NONE }
    }

    /// Finger down at `from` and moved in `steps` frames to `to`, still down.
    fn drag(&mut self, from: Pos2, to: Pos2, steps: usize) {
        self.frame(vec![egui::Event::PointerMoved(from), Self::button(from, true)]);
        for i in 1..=steps {
            self.frame(vec![egui::Event::PointerMoved(from + (to - from) * (i as f32 / steps as f32))]);
        }
    }

    /// The finger lifts at `at` and leaves the screen.
    fn lift(&mut self, at: Pos2) {
        self.frame(vec![Self::button(at, false)]);
        self.frame(vec![egui::Event::PointerGone]);
    }

    /// Finger down at `from`, moved in `steps` frames to `to`, lifted there.
    fn swipe(&mut self, from: Pos2, to: Pos2, steps: usize) {
        self.drag(from, to, steps);
        self.lift(to);
    }
}

#[test]
fn an_edge_swipe_opens_the_drawer_and_a_swipe_left_closes_it() {
    let mut phone = Phone::paired();
    assert!(!phone.app.drawer);
    phone.swipe(pos2(5.0, 400.0), pos2(300.0, 410.0), 12);
    assert!(phone.app.drawer, "released past halfway, the drawer stays open");
    phone.idle(1.0);
    assert!(phone.app.drawer);
    phone.swipe(pos2(300.0, 400.0), pos2(20.0, 405.0), 12);
    assert!(!phone.app.drawer, "a swipe left on the open drawer closes it");
    phone.idle(1.0);
    assert!(!phone.app.drawer && phone.app.swipe.is_none());
}

#[test]
fn the_sheet_follows_the_finger_down_and_dismisses_past_a_distance_or_on_a_flick() {
    // a 400 x 800 screen: the 216 pt sheet rests between y 568 and 784
    let mut phone = Phone::paired();
    phone.app.open_sheet(Sheet::Cancel("r1".into()));
    phone.idle(1.0);
    // a short, slow drag follows the finger, then springs back
    phone.drag(pos2(200.0, 600.0), pos2(200.0, 630.0), 30);
    assert!((phone.app.sheet_drag - 30.0).abs() < 1.0, "the sheet moved with the finger: {}", phone.app.sheet_drag);
    phone.lift(pos2(200.0, 630.0));
    assert!(phone.app.sheet.is_some(), "30 pt, slowly, is not a dismissal");
    phone.idle(1.0);
    assert_eq!(phone.app.sheet_drag, 0.0);
    // a slow drag well past a third of the sheet dismisses it, with no flick needed
    phone.swipe(pos2(200.0, 600.0), pos2(200.0, 720.0), 60);
    assert!(phone.app.sheet.is_none(), "dragged 120 pt down: dismissed");
    // a quick flick dismisses after a short distance
    phone.app.open_sheet(Sheet::Cancel("r1".into()));
    phone.idle(1.0);
    phone.swipe(pos2(200.0, 600.0), pos2(200.0, 650.0), 3);
    assert!(phone.app.sheet.is_none(), "a flick down dismisses");
}

#[test]
fn a_toast_waiting_to_fade_does_not_keep_the_app_repainting() {
    let mut phone = Phone::paired();
    phone.app.tab = Tab::Desktop; // a still screen: no ambient backdrop
    phone.idle(1.5);
    assert!(phone.frame(vec![]) > Duration::ZERO, "the still screen itself is idle");
    let now = phone.time;
    phone.app.say("Merged", OK, now, 5.0);
    phone.idle(0.5); // past the toast's 0.32 s entrance
    let delay = phone.frame(vec![]);
    assert!(delay > Duration::from_secs(1), "a resting toast only needs a frame when it starts to fade, not {delay:?}");
    phone.idle(4.6);
    assert_eq!(phone.frame(vec![]), Duration::ZERO, "the fade itself animates");
    phone.idle(1.0);
    assert!(phone.app.toast.is_none());
}

#[test]
fn system_bar_insets_survive_odd_screen_sizes() {
    let none = Safe::default();
    assert_eq!(bars(none, 30.0, 760.0, 800.0), (30.0, 40.0));
    assert_eq!(bars(none, 30.0, 300.0, 800.0).1.round(), 480.0, "a keyboard taller than 60 % of the screen is capped");
    // a window shrunk to almost nothing (split screen, a resize mid-way) leaves less than 16 pt for the cap
    let (top, bottom) = bars(none, 30.0, 10.0, 20.0);
    assert!(top.is_finite() && (0.0..=20.0).contains(&bottom), "{bottom}");
    let odd = [Safe::default(), Safe { top: Some(f32::NAN), bottom: Some(-3.0) }, Safe { top: Some(f32::INFINITY), bottom: None }];
    for safe in odd {
        for (t, b, h) in [(f32::NAN, f32::NAN, f32::NAN), (30.0, 700.0, f32::NAN), (f32::INFINITY, 0.0, 0.0), (30.0, f32::NAN, 800.0)] {
            let (top, bottom) = bars(safe, t, b, h);
            assert!(top.is_finite() && bottom.is_finite() && top >= 0.0 && bottom >= 0.0, "{t} {b} {h} gave {top} {bottom}");
        }
    }
}

#[test]
fn the_header_sits_right_under_each_phones_own_status_bar() {
    // (name, screen in points, status bar with any cutout, navigation bar, where the content view used to start
    // with the default theme's invisible action bar under the status bar)
    let phones = [
        ("small 16:9", vec2(360.0, 640.0), 24.0, 48.0),
        ("tall 20:9, punch-hole", vec2(412.0, 915.0), 52.0, 24.0),
        ("notch", vec2(393.0, 852.0), 47.0, 34.0),
        ("narrow 21:9", vec2(360.0, 840.0), 31.0, 16.0),
        ("tablet", vec2(800.0, 1280.0), 24.0, 48.0),
        ("foldable inner", vec2(673.0, 841.0), 40.0, 20.0),
    ];
    for (name, size, status, nav) in phones {
        let safe = Safe { top: Some(status), bottom: Some(nav) };
        let action_bar = status + 56.0;
        let (top, bottom) = bars(safe, action_bar, size.y - nav, size.y);
        assert_eq!(top, status, "{name}: the header starts under the status bar, not under a hidden action bar");
        assert_eq!(bottom, nav, "{name}: the tabs sit on the navigation bar");
        // no keyboard: the content view ends at the navigation bar; with one it ends above it
        let (_, kb) = bars(safe, status, size.y - 300.0, size.y);
        assert_eq!(kb, 300.0, "{name}: the keyboard is the bottom inset while it is up");
        // the phone hasn't measured its bars yet: the content view decides, the header still under the status bar
        assert_eq!(bars(Safe::default(), status, size.y - nav, size.y), (status.max(24.0), nav.max(16.0)), "{name}");

        // and on screen: the header's round button is the capsule row's first piece, right under the status bar
        let mut phone = Phone::paired();
        phone.size = size;
        phone.ctx.data_mut(|d| d.insert_temp(Id::unique("test-insets"), (top, bottom)));
        phone.idle(0.6);
        let left = Phone::spot("header-left");
        let want = status + (BAR_H - CAPSULE_H) / 2.0;
        assert!((left.top() - want).abs() < 0.5, "{name}: the header's button starts at {} (want {want})", left.top());
        assert!(left.top() < size.y * 0.1, "{name}: the header is in the top tenth of the screen, at {}", left.top());
        let composer = Phone::spot("composer");
        assert!(composer.bottom() <= size.y - nav - TAB_H, "{name}: the composer clears the tabs and the navigation bar");
        assert!(composer.left() >= 0.0 && composer.right() <= size.x, "{name}: the composer spans the screen inside its edges");
        let want_w = size.x.min(CHROME_W) - 24.0;
        assert!((composer.width() - want_w).abs() < 1.0 && (composer.center().x - size.x / 2.0).abs() < 1.0, "{name}: the composer is {} wide, centred (want {want_w})", composer.width());
    }
}

#[derive(Default)]
struct Store(std::collections::HashMap<String, String>);

impl eframe::Storage for Store {
    fn get_string(&self, key: &str) -> Option<String> {
        self.0.get(key).cloned()
    }
    fn set_string(&mut self, key: &str, value: String) {
        self.0.insert(key.into(), value);
    }
    fn remove_string(&mut self, key: &str) {
        self.0.remove(key);
    }
    fn flush(&mut self) {}
}

#[test]
fn unpairing_forgets_the_desktop_so_the_next_launch_does_not_reconnect() {
    let mut app = App::blank();
    (app.host, app.port, app.token, app.paired) = ("192.168.1.5".into(), "47821".into(), "secret-token-1".into(), true);
    (app.pair_host, app.pair_token) = (app.host.clone(), app.token.clone());
    app.link = Some(channel());
    app.unpair();
    assert!(!app.paired && app.link.is_none(), "the live link stops");
    let mut store = Store::default();
    eframe::App::save(&mut app, &mut store);
    let saved: Saved = eframe::get_value(&store, eframe::APP_KEY).expect("saved");
    assert!(saved.host.is_empty() && saved.token.is_empty(), "App::new only reconnects with a saved host and token");
    assert!(app.pair_token.is_empty(), "the token is not left in the pair screen's field either");
}

#[test]
fn reconnecting_never_loses_an_action_in_flight() {
    // a Retry, "Save and reconnect" or a new pairing while an action runs used to drop its result with the old
    // link, so `busy` stayed set and every action button stayed disabled until the app restarted
    let ctx = egui::Context::default();
    let mut app = App::blank();
    (app.host, app.port, app.token) = ("127.0.0.1".into(), "1".into(), "t".into()); // nothing listens: fails fast
    app.connect(&ctx);
    app.act(&ctx, serde_json::json!({ "op": "pause", "run": "r1" }));
    assert!(app.busy);
    app.connect(&ctx);
    let start = std::time::Instant::now();
    while app.busy && start.elapsed() < Duration::from_secs(10) {
        app.drain(start.elapsed().as_secs_f64());
        std::thread::sleep(Duration::from_millis(20));
    }
    assert!(!app.busy, "the action's result arrived after the reconnect");
    assert!(app.toast.as_ref().is_some_and(|t| t.color == ERR), "and its outcome still shows");
}

impl Phone {
    fn key(key: Key) -> Vec<egui::Event> {
        vec![egui::Event::Key { key, physical_key: None, pressed: true, repeat: false, modifiers: Modifiers::NONE }]
    }

    /// Android's Back button (winit reports it as BrowserBack), then a moment to settle.
    fn back(&mut self) {
        self.frame(Self::key(Key::BrowserBack));
        self.frame(vec![]);
    }
}

#[test]
fn android_back_steps_back_one_layer_at_a_time_then_leaves_the_app() {
    let mut phone = Phone::paired();
    phone.app.snap = Some(Snapshot { runs: vec![Run { id: "r2".into(), ..Default::default() }], ..Default::default() });
    phone.app.open_run("r2");
    (phone.app.drawer, phone.app.sheet) = (true, Some(Sheet::Cancel("r2".into())));
    phone.idle(0.2);
    phone.back();
    assert!(!phone.app.drawer && phone.app.sheet.is_some(), "the drawer closes first");
    phone.back();
    assert!(phone.app.sheet.is_none() && phone.app.run.is_some(), "then the sheet");
    phone.back();
    assert!(phone.app.run.is_none() && phone.app.tab == Tab::Chat, "then the open run");
    assert_eq!(phone.app.went_background, 0, "the app has not been left yet");
    phone.back();
    assert!(phone.app.paired && phone.app.tab == Tab::Chat, "Home with nothing open stays as it is");
    assert_eq!(phone.app.went_background, 1, "and Back there hands the app to Android");
    // a page on More goes back to More, then to Home
    (phone.app.tab, phone.app.page) = (Tab::Desktop, Some(Page::Settings));
    phone.idle(0.2);
    phone.back();
    assert_eq!((phone.app.tab, phone.app.page), (Tab::Desktop, None));
    phone.back();
    assert_eq!(phone.app.tab, Tab::Chat);
    // another tab goes to Home (not to a run left open behind it); Escape (a desktop keyboard) does the same
    (phone.app.tab, phone.app.run) = (Tab::Desktop, Some("r2".into()));
    phone.idle(0.2);
    phone.frame(Phone::key(Key::Escape));
    assert_eq!((phone.app.tab, phone.app.run.as_deref()), (Tab::Chat, Some("r2")));
    phone.app.run = None;
    phone.idle(0.2);
    phone.frame(Phone::key(Key::Escape));
    assert_eq!(phone.app.went_background, 1, "Escape on a desktop never leaves the app");
    // the pair screen opened over a paired app closes as its Cancel would
    phone.app.pair_open = true;
    phone.idle(0.2);
    phone.back();
    assert!(!phone.app.pair_open && phone.app.paired);
    assert_eq!(phone.app.went_background, 1);
    // the prompts sheet closes like any sheet
    phone.app.open_sheet(Sheet::Prompts);
    phone.idle(0.2);
    phone.back();
    assert!(phone.app.sheet.is_none() && phone.app.went_background == 1);
}

#[test]
fn back_on_an_unpaired_pair_screen_leaves_the_app_and_back_in_the_scanner_only_closes_it() {
    let mut phone = Phone::unpaired();
    phone.idle(1.5);
    phone.back();
    assert_eq!(phone.app.went_background, 1, "the first screen of the app: Back is Android's");
    phone.app.open_scanner();
    phone.idle(1.0);
    phone.back();
    assert!(phone.app.scanner.is_none() && phone.app.went_background == 1, "the scanner closes, the app stays");
}

impl Phone {
    /// Android's touch cancel, as egui-winit reports it: the touch ends without a release.
    fn cancel(&mut self, at: Pos2) {
        let touch = egui::Event::Touch { device_id: egui::TouchDeviceId(1), id: egui::TouchId(1), phase: egui::TouchPhase::Cancel, pos: at, force: None };
        self.frame(vec![touch, egui::Event::PointerGone]);
    }

    /// The drawer's spring (0 closed, 1 open) as it is drawn.
    fn drawer_shown(&self) -> f32 {
        self.ctx.data(|d| d.get_temp::<(f32, f32, f64)>(Id::unique("drawer"))).map_or(0.0, |s| s.0)
    }
}

#[test]
fn a_back_swipe_inside_androids_gesture_strip_never_drags_the_drawer() {
    let mut phone = Phone::paired();
    phone.app.gesture_left = 24.0; // gesture navigation: Android's back strip is 24 pt wide
    phone.app.snap = Some(Snapshot { runs: vec![Run { id: "r2".into(), ..Default::default() }], ..Default::default() });
    phone.app.open_run("r2");
    phone.idle(1.0);
    // Android's back gesture: the app sees the start of the swipe, then a touch cancel, then Back
    phone.drag(pos2(8.0, 400.0), pos2(140.0, 405.0), 10);
    assert!(phone.app.swipe.is_none() && !phone.app.drawer, "a swipe from inside Android's strip is not the drawer's");
    phone.cancel(pos2(140.0, 405.0));
    phone.back();
    for _ in 0..30 {
        phone.frame(vec![]);
        assert!(!phone.app.drawer && phone.drawer_shown() < 0.01, "the drawer never moved: {}", phone.drawer_shown());
    }
    assert!(phone.app.run.is_none(), "Back went back from the run instead of closing a drawer");
    // a swipe that starts just inside Android's strip opens it
    phone.swipe(pos2(30.0, 400.0), pos2(320.0, 410.0), 12);
    assert!(phone.app.drawer, "the drawer's own strip starts where Android's ends");
    phone.idle(1.0);
    phone.back();
    assert!(!phone.app.drawer && phone.app.went_background == 0, "Back closes the drawer, nothing else");
}

#[test]
fn a_drawer_swipe_that_android_takes_over_goes_back_where_it_started() {
    let mut phone = Phone::paired();
    phone.drag(pos2(5.0, 400.0), pos2(260.0, 405.0), 12);
    assert!(phone.app.swipe.is_some() && phone.drawer_shown() > 0.5, "the drawer follows the finger");
    phone.cancel(pos2(260.0, 405.0));
    assert!(phone.app.swipe.is_none() && !phone.app.drawer, "a cancelled touch does not settle as a release");
    phone.idle(1.0);
    assert!(phone.drawer_shown() < 0.01 && !phone.app.drawer, "it springs back closed");
    // egui still counts the cancelled press as down until the next touch: it must not start a swipe again
    phone.frame(vec![egui::Event::PointerMoved(pos2(280.0, 405.0))]);
    phone.idle(0.3);
    assert!(phone.app.swipe.is_none() && !phone.app.drawer);
    // the next real swipe works as usual
    phone.swipe(pos2(5.0, 400.0), pos2(300.0, 410.0), 12);
    assert!(phone.app.drawer);
}

#[test]
fn the_plus_button_offers_goals_to_start_from_that_fill_the_composer() {
    let mut phone = Phone::paired();
    phone.idle(0.5);
    phone.tap(Phone::spot("plus").center());
    assert_eq!(phone.app.sheet, Some(Sheet::Prompts), "+ opens the starters sheet");
    phone.idle(1.0);
    phone.tap(Phone::spot("starter-1").center());
    assert!(phone.app.sheet.is_none(), "a pick closes the sheet");
    assert_eq!(phone.app.goal, "Add tests for ");
    phone.idle(0.5);
    let id = Id::unique(COMPOSER);
    assert!(phone.ctx.memory(|m| m.has_focus(id)), "the composer takes the focus, so the keyboard comes up");
    let cursor = egui::text_edit::TextEditState::load(&phone.ctx, id).and_then(|s| s.cursor.char_range()).map(|r| r.primary.index.0);
    assert_eq!(cursor, Some(14), "with the cursor after the words, ready for the rest");
    // a pick goes in front of a goal already typed
    phone.app.goal = "the API client".into();
    phone.idle(0.5); // the sheet has shrunk away into the + (it takes no taps while it moves)
    phone.tap(Phone::spot("plus").center());
    assert_eq!(phone.app.sheet, Some(Sheet::Prompts));
    phone.idle(1.0);
    phone.tap(Phone::spot("starter-1").center());
    assert_eq!(phone.app.goal, "Add tests for the API client");
    // nothing is sent until Send
    assert!(!phone.app.busy && phone.app.await_new.is_none());
}

#[test]
fn the_composer_and_its_send_button_stay_above_the_keyboard() {
    for (w, h, kb) in [(400.0, 800.0, 320.0), (360.0, 640.0, 280.0), (440.0, 900.0, 380.0)] {
        let mut phone = Phone::paired();
        phone.size = vec2(w, h);
        phone.ctx.data_mut(|d| d.insert_temp(Id::unique("test-insets"), (28.0_f32, kb)));
        phone.app.focus = true;
        phone.idle(0.5);
        // five lines and more: the composer grows to its cap and must still clear the keyboard and the bar
        phone.frame(vec![egui::Event::Text("Fix the flaky login test, then add tests for the API client and the settings screen, then document all of it".into())]);
        for _ in 0..4 {
            phone.frame(vec![Phone::key(Key::Enter).remove(0)]);
            let shift = egui::Event::Key { key: Key::Enter, physical_key: None, pressed: true, repeat: false, modifiers: Modifiers::SHIFT };
            phone.frame(vec![shift, egui::Event::Text("more".into())]);
        }
        phone.idle(0.5);
        let (composer, send) = (Phone::spot("composer"), Phone::spot("send"));
        let keyboard_top = h - kb;
        assert!(composer.bottom() <= keyboard_top, "{w}x{h}: the composer ends at {} over a keyboard at {keyboard_top}", composer.bottom());
        assert!(send.bottom() <= keyboard_top && composer.contains_rect(send), "{w}x{h}: Send sits inside the composer, over the keyboard");
        assert!(composer.top() >= 28.0 + BAR_H, "{w}x{h}: and below the top bar: {}", composer.top());
    }
}

#[test]
fn utf16_offsets_and_characters_convert_both_ways() {
    let t = "a😀b"; // the emoji is two UTF-16 units
    assert_eq!((ime::utf16_at(t, 0), ime::utf16_at(t, 1), ime::utf16_at(t, 2), ime::utf16_at(t, 3)), (0, 1, 3, 4));
    assert_eq!((ime::char_at(t, 0), ime::char_at(t, 1), ime::char_at(t, 3), ime::char_at(t, 4), ime::char_at(t, 99)), (0, 1, 2, 3, 3));
    assert_eq!(ime::char_at(t, 2), 2, "inside a surrogate pair counts as after it");
}

#[test]
fn each_field_asks_android_for_the_right_keyboard() {
    use ime::Field;
    let multi = 0x20000;
    assert!(Field::Prose.input_type() & multi != 0 && Field::Prose.ime_options() & 0xff == 4, "the composer: lines, and Send");
    for f in [Field::Address, Field::Number, Field::Code, Field::Secret] {
        assert!(f.input_type() & multi == 0 && f.ime_options() & 0xff == 6, "{f:?}: one line, and Done");
    }
    assert_eq!(Field::Number.input_type() & 0xf, 2, "the port gets the number pad");
    assert!(Field::Code.input_type() & 0x1000 != 0 && Field::Secret.input_type() & 0x80000 != 0, "capitals for the code, no suggestions for the token");
    for f in [Field::Prose, Field::Address, Field::Number, Field::Code, Field::Secret] {
        assert!(f.ime_options() & 0x0200_0000 != 0, "{f:?}: never the full-screen editor");
    }
}

impl Phone {
    /// The commands the keyboard bridge has sent so far.
    fn ime(&self) -> Vec<ime::Cmd> {
        ime::log(&self.ctx)
    }

    /// The keyboard edits the EditText: its new text and cursor (UTF-16), as MedusaActivity reports them.
    fn keyboard(&mut self, version: u32, text: &str, cursor: usize) {
        let serial = ime::serial(&self.ctx);
        ime::deliver(&self.ctx, Some(ime::Edit { serial, version, text: text.into(), sel: (cursor, cursor) }), vec![]);
        self.frame(vec![]);
    }
}

#[test]
fn the_keyboard_types_into_the_composer_through_androids_text_field_and_send_clears_it() {
    let mut phone = Phone::paired();
    ime::enable(&phone.ctx);
    phone.app.focus = true;
    phone.idle(0.3);
    let open = phone.ime();
    let Some(ime::Cmd::Open { field, text, sel, rect, .. }) = open.first() else { panic!("the focused composer opens the keyboard: {open:?}") };
    assert_eq!((*field, text.as_str(), *sel), (ime::Field::Prose, "", (0, 0)));
    assert!(rect[2] > 100 && rect[3] > 10, "the EditText goes over the drawn field: {rect:?}");
    // voice typing, then a word swiped away: whole new states of the field arrive and replace the composer's
    phone.keyboard(1, "Fix the flaky login test 😀", 27);
    assert_eq!(phone.app.goal, "Fix the flaky login test 😀");
    phone.keyboard(2, "Fix the flaky test 😀", 21);
    assert_eq!(phone.app.goal, "Fix the flaky test 😀");
    let cursor = egui::text_edit::TextEditState::load(&phone.ctx, Id::unique(COMPOSER)).and_then(|s| s.cursor.char_range()).map(|r| r.primary.index.0);
    assert_eq!(cursor, Some(20), "the cursor follows the keyboard's (in characters, the emoji is one)");
    phone.idle(0.2);
    assert!(phone.ime().iter().all(|c| !matches!(c, ime::Cmd::Set { .. })), "the keyboard's own changes are not echoed back");
    // an older state that arrives late changes nothing
    phone.keyboard(1, "stale", 5);
    assert_eq!(phone.app.goal, "Fix the flaky test 😀");
    // a hardware key typed here goes to the EditText, based on the keyboard's last change
    phone.frame(vec![egui::Event::Text("!".into())]);
    phone.frame(vec![]);
    let set = phone.ime().into_iter().rev().find(|c| matches!(c, ime::Cmd::Set { .. }));
    assert!(matches!(&set, Some(ime::Cmd::Set { base: 2, text, sel: (22, 22), .. }) if text == "Fix the flaky test 😀!"), "{set:?}");
    // the keyboard's Send key sends the goal, and the keyboard goes away
    let serial = ime::serial(&phone.ctx);
    ime::deliver(&phone.ctx, None, vec![(serial, ime::Action::Send)]);
    phone.frame(vec![]);
    phone.frame(vec![]);
    // optimistic: the goal is the user's message at once, and the composer is already empty
    assert!(phone.app.pending.as_deref() == Some("Fix the flaky test 😀!") && phone.app.await_new.is_some(), "Send started the run");
    assert_eq!(phone.app.goal, "", "the composer empties as the goal is sent");
    assert!(!phone.ctx.memory(|m| m.has_focus(Id::unique(COMPOSER))));
    assert!(matches!(phone.ime().last(), Some(ime::Cmd::Close { .. })), "{:?}", phone.ime().last());
    // once the desktop says yes, the composer is still empty for the next goal, and a new focus opens the keyboard on it
    phone.app.actions.0.send(Msg::Done("start".into(), Ok(None))).unwrap();
    phone.idle(0.2);
    assert_eq!(phone.app.goal, "");
    phone.app.focus = true;
    phone.idle(0.2);
    assert!(matches!(phone.ime().last(), Some(ime::Cmd::Open { text, .. }) if text.is_empty()));
}

#[test]
fn the_keyboard_follows_the_focus_from_field_to_field_and_away() {
    let mut phone = Phone::unpaired();
    ime::enable(&phone.ctx);
    phone.app.pair_mode = PairMode::Code;
    phone.idle(1.5);
    phone.ctx.memory_mut(|m| m.request_focus(Id::unique("pair-code")));
    phone.idle(0.2);
    assert!(matches!(phone.ime().last(), Some(ime::Cmd::Open { field: ime::Field::Code, .. })));
    // the keyboard types lower case; the field keeps it upper case and tells the EditText so
    phone.keyboard(1, "k7m", 3);
    phone.idle(0.1);
    assert_eq!(phone.app.code, "K7M");
    assert!(phone.ime().iter().any(|c| matches!(c, ime::Cmd::Set { base: 1, text, .. } if text == "K7M")));
    // Done puts the keyboard away
    let serial = ime::serial(&phone.ctx);
    ime::deliver(&phone.ctx, None, vec![(serial, ime::Action::Done)]);
    phone.idle(0.1);
    assert!(phone.ctx.memory(|m| m.focused().is_none()));
    assert!(matches!(phone.ime().last(), Some(ime::Cmd::Close { serial: s }) if *s == serial));
    // the address field gets its own keyboard; an edit meant for the code field no longer lands anywhere
    phone.ctx.memory_mut(|m| m.request_focus(Id::unique("invite")));
    phone.idle(0.2);
    let host_serial = ime::serial(&phone.ctx);
    assert!(host_serial > serial && matches!(phone.ime().last(), Some(ime::Cmd::Open { field: ime::Field::Secret, .. })), "{:?}", phone.ime().last());
    ime::deliver(&phone.ctx, Some(ime::Edit { serial, version: 9, text: "zzz".into(), sel: (3, 3) }), vec![]);
    phone.idle(0.1);
    assert_eq!(phone.app.code, "K7M");
    assert!(!phone.app.pair_host.contains("zzz"));
    // a focused field whose screen goes away gives the keyboard up too
    phone.app.pair_mode = PairMode::Scan;
    phone.idle(1.0);
    assert!(matches!(phone.ime().last(), Some(ime::Cmd::Close { serial: s }) if *s == host_serial), "{:?}", phone.ime().last());
}

impl Phone {
    fn unpaired() -> Self {
        Phone { ctx: egui::Context::default(), app: App::blank(), time: 0.0, size: vec2(400.0, 800.0) }
    }

    /// Lets the app sleep the way the phone does: the next frame comes when the app asked for it (or after 16 ms,
    /// whichever is later). Returns how many frames were painted and the delay asked for last.
    fn sleep(&mut self, secs: f64) -> (usize, Duration) {
        let end = self.time + secs;
        let tick = 1.0 / 60.0;
        let (mut frames, mut delay) = (0, Duration::ZERO);
        while self.time < end {
            delay = self.frame(vec![]); // moves the clock on by one tick itself
            frames += 1;
            let wait = delay.as_secs_f64().clamp(tick, (end - self.time).max(0.0) + tick);
            self.time += wait - tick;
        }
        (frames, delay)
    }
}

#[test]
fn an_idle_home_lets_the_phone_sleep() {
    let mut phone = Phone::paired();
    let (frames, delay) = phone.sleep(3.0);
    // nothing decorative moves on Home (no drifting backdrop, no turning arcs): it is still once it has entered
    assert!(delay >= Duration::from_secs(1), "an idle Home sleeps, not {delay:?}");
    assert!(frames <= 3, "{frames} frames in 3 s on an idle Home");
    // something working keeps it moving
    phone.app.snap = Some(Snapshot { runs: vec![Run { id: "r1".into(), status: "active".into(), ..Default::default() }], ..Default::default() });
    let (_, delay) = phone.sleep(6.0);
    assert!(delay < Duration::from_millis(200), "{delay:?}");
}

#[test]
fn the_pair_screen_halo_idles_at_a_modest_rate_and_sleeps_while_typing() {
    let mut phone = Phone::unpaired();
    phone.idle(2.0); // past the entrance, which runs at the full rate
    let (frames, delay) = phone.sleep(6.0);
    // the halo turns and breathes while the pair screen shows: about 24 fps, not every 16 ms
    assert!(delay >= Duration::from_millis(30) && delay <= Duration::from_millis(60), "{delay:?}");
    assert!(frames < 6 * 30, "{frames} frames in 6 s");
    phone.app.pair_mode = PairMode::Code;
    phone.idle(0.5);
    phone.ctx.memory_mut(|m| m.request_focus(Id::unique("pair-code")));
    phone.frame(vec![]);
    assert!(phone.ctx.memory(|m| m.has_focus(Id::unique("pair-code"))));
    let (frames, _) = phone.sleep(5.0);
    // typing holds the halo still; the caret blinks about 3.6 times a second: a frame per change, not one every 16 ms
    assert!(frames <= 24, "{frames} frames in 5 s while the caret blinks");
}

#[test]
fn the_halo_stops_once_the_pair_screen_is_gone() {
    let mut phone = Phone::unpaired();
    phone.sleep(2.0);
    // paired: Home's backdrop settles after a few seconds and nothing of the halo keeps the app awake
    (phone.app.host, phone.app.token, phone.app.paired, phone.app.tab) = ("127.0.0.1".into(), "t".into(), true, Tab::Desktop);
    phone.app.snap = Some(Snapshot::default());
    phone.app.conn = Conn::Live;
    let (_, delay) = phone.sleep(6.0);
    assert!(delay >= Duration::from_secs(1), "{delay:?}");
    assert!(!phone.app.halo_idle);
}

impl Phone {
    /// A quick tap at `at`: finger down, up the next frame, gone.
    fn tap(&mut self, at: Pos2) -> Duration {
        let delay = self.frame(vec![egui::Event::PointerMoved(at), Self::button(at, true)]);
        self.lift(at);
        delay
    }

    fn spot(name: &str) -> Rect {
        crate::screens::SPOTS.with(|s| *s.borrow().get(name).unwrap_or_else(|| panic!("{name} is on screen")))
    }
}

#[test]
fn a_tap_anywhere_on_the_pair_screen_sends_a_drop_in_reverse() {
    let mut phone = Phone::unpaired();
    phone.idle(1.5);
    let field = Phone::spot("field");
    let delay = phone.tap(field.center() + vec2(60.0, 40.0));
    assert_eq!(phone.app.halo.ripples(), 1, "a tap on the halo starts one");
    assert_eq!(delay, Duration::ZERO, "and asks for the next frame straight away");
    assert!(phone.frame(vec![]) == Duration::ZERO, "every frame while it runs");
    // a tap on a real control starts one too, and the control still gets it
    let scan = Phone::spot("scan");
    assert!(phone.app.scanner.is_none());
    phone.tap(scan.center());
    assert_eq!(phone.app.halo.ripples(), 2);
    assert!(phone.app.scanner.is_some(), "Scan code still opens the scanner");
    phone.app.close_scanner();
    phone.idle(0.1);
    assert!(phone.app.halo_idle, "a tapped button does not count as typing: the halo keeps breathing");
    // many taps overlap, capped
    for i in 0..10 {
        phone.tap(pos2(40.0 + i as f32 * 30.0, 120.0));
    }
    assert_eq!(phone.app.halo.ripples(), halo::MAX_RIPPLES);
    phone.idle(1.0);
    assert_eq!(phone.app.halo.ripples(), 0, "each drop lasts {} s", halo::RIPPLE_SECS);
}

#[test]
fn with_animations_removed_the_pair_screen_makes_no_drops_and_sleeps() {
    motion::reduce_here(true);
    let mut phone = Phone::unpaired();
    phone.idle(1.0);
    phone.tap(Phone::spot("field").center());
    assert_eq!(phone.app.halo.ripples(), 0);
    let (_, delay) = phone.sleep(3.0);
    motion::reduce_here(false);
    assert!(delay >= Duration::from_secs(1), "nothing moves, so nothing asks for frames: {delay:?}");
    assert!(!phone.app.halo_idle);
}

#[test]
fn the_toggle_switches_between_scanning_and_typing_the_code() {
    let mut phone = Phone::unpaired();
    phone.idle(1.5);
    assert_eq!(phone.app.pair_mode, PairMode::Scan);
    let code = phone.ctx.read_response(Id::unique("pair-mode").with(1)).expect("the Enter code segment").rect;
    phone.tap(code.center());
    assert_eq!(phone.app.pair_mode, PairMode::Code);
    phone.idle(1.0); // the halo folds down, the code entry rises in
    assert!(Phone::spot("pair").width() > 100.0, "the Pair button shows");
    let scan = phone.ctx.read_response(Id::unique("pair-mode").with(0)).expect("the Scan QR segment").rect;
    phone.tap(scan.center());
    assert_eq!(phone.app.pair_mode, PairMode::Scan);
    phone.idle(0.1);
    assert!(phone.app.halo_idle, "nor does a tapped toggle");
    // a link that would replace a paired desktop opens on the code half, where "Replace and pair" is
    (phone.app.paired, phone.app.token) = (true, "old".into());
    let ctx = phone.ctx.clone();
    phone.app.on_link(&ctx, "medusa://pair?host=192.168.1.20:47821&code=K7MW3P", phone.time);
    assert_eq!(phone.app.pair_mode, PairMode::Code);
}

#[test]
fn typing_the_code_still_pairs() {
    let mut phone = Phone::unpaired();
    phone.app.pair_mode = PairMode::Code;
    phone.app.pair_token = format!("medusa://pair?host=192.168.1.20:47821&code=K7MW3P&cert={}", "A".repeat(300));
    phone.idle(1.5);
    phone.ctx.memory_mut(|m| m.request_focus(Id::unique("pair-code")));
    phone.frame(vec![]);
    phone.frame(vec![egui::Event::Text("k7mw3p".into())]);
    phone.idle(0.2);
    assert_eq!(phone.app.code, "K7MW3P", "typed in upper case");
    // Pair trades the code for the token; success shows the check, then Home
    phone.tap(Phone::spot("pair").center());
    assert_eq!(phone.app.pair, PairState::Pairing);
    let t = phone.app.pair_to.clone().expect("trading the code for a token");
    assert_eq!((t.host.as_str(), t.port.as_str(), t.code.as_str()), ("192.168.1.20", "47821", "K7MW3P"));
    phone.app.on_pair(&phone.ctx.clone(), Ok("new-token".into()), phone.time);
    phone.app.link = None; // no real desktop here
    assert!(matches!(phone.app.pair, PairState::Success(_)) && phone.app.token == "new-token");
    phone.idle(0.5);
    assert!(phone.app.pairing_screen(phone.time), "the check shows for a moment");
    phone.idle(1.0);
    assert!(!phone.app.pairing_screen(phone.time), "then Home");
    // an address that is not on the LAN is refused before anything is sent
    let mut phone = Phone::unpaired();
    (phone.app.pair_mode, phone.app.pair_host, phone.app.code) = (PairMode::Code, "8.8.8.8".into(), "K7MW3P".into());
    phone.idle(1.5);
    phone.tap(Phone::spot("pair").center());
    assert!(matches!(phone.app.pair, PairState::Error(..)) && phone.app.pair_to.is_none());
}

#[test]
fn a_working_run_on_the_runs_page_pulses_its_status_and_nothing_else() {
    let mut phone = Phone::paired();
    let snap = Snapshot { runs: vec![run_with("active", &["accepted", "running"])], ..Default::default() };
    (phone.app.snap, phone.app.tab, phone.app.page) = (Some(snap), Tab::Desktop, Some(Page::Runs));
    let (_, delay) = phone.sleep(3.0);
    // the live status dot pulses at the slow rate; no glint sweeps the progress bar (it was decoration)
    assert!(delay > Duration::from_millis(40) && delay <= Duration::from_millis(100), "the status pulses at about 11 fps, not {delay:?}");
    // offline, the run is not moving: the pulse stops and the page sleeps
    phone.app.conn = Conn::Down("gone".into());
    let (_, delay) = phone.sleep(3.0);
    assert!(delay >= Duration::from_secs(1), "{delay:?}");
}

#[test]
fn the_address_and_port_fields_fit_a_very_narrow_window() {
    // a split-screen sliver: the address field used to ask egui for a negative width (a debug assertion)
    for w in [120.0, 150.0, 170.0] {
        let mut phone = Phone::unpaired();
        phone.size = vec2(w, 700.0);
        phone.idle(1.5);
        let mut phone = Phone::paired();
        phone.size = vec2(w, 700.0);
        (phone.app.tab, phone.app.page) = (Tab::Desktop, Some(Page::Settings));
        phone.idle(1.0);
    }
}

#[test]
fn an_edge_swipe_over_the_suggestions_opens_only_the_drawer() {
    let mut phone = Phone::paired();
    // a touch screen, as on a phone: egui drag-scrolls only there
    let touch = egui::Event::Touch { device_id: egui::TouchDeviceId(1), id: egui::TouchId(1), phase: egui::TouchPhase::Cancel, pos: pos2(200.0, 300.0), force: None };
    phone.frame(vec![touch]);
    // on a 400 x 800 screen the suggestion row sits between y 568 and 644
    phone.swipe(pos2(300.0, 606.0), pos2(120.0, 608.0), 12);
    phone.idle(3.0); // past the fling
    let scrolled = phone.app.suggest_scroll;
    assert!(scrolled > 100.0, "a drag in the middle scrolls the row: {scrolled}");
    phone.swipe(pos2(5.0, 606.0), pos2(300.0, 610.0), 12);
    assert!(phone.app.drawer, "a swipe from the edge opens the drawer");
    phone.idle(1.0);
    assert_eq!(phone.app.suggest_scroll, scrolled, "and does not scroll the row under it");
}

#[test]
fn settings_edits_wait_for_save_and_reconnect() {
    let mut phone = Phone::paired();
    (phone.app.host, phone.app.port) = ("127.0.0.1".into(), "47821".into());
    (phone.app.tab, phone.app.page) = (Tab::Desktop, Some(Page::Settings));
    phone.idle(1.0);
    let host_field = Id::unique(("settings", "host"));
    phone.ctx.memory_mut(|m| m.request_focus(host_field));
    phone.frame(vec![]);
    phone.frame(vec![egui::Event::Key { key: Key::End, physical_key: None, pressed: true, repeat: false, modifiers: Modifiers::NONE }]);
    phone.frame(vec![egui::Event::Text("9".into())]);
    phone.idle(0.2);
    assert_eq!(phone.app.edit_host, "127.0.0.19", "the field shows the edit");
    assert_eq!(phone.app.host, "127.0.0.1", "but the desktop stays as it was until Save and reconnect");
    let mut store = Store::default();
    eframe::App::save(&mut phone.app, &mut store);
    let saved: Saved = eframe::get_value(&store, eframe::APP_KEY).expect("saved");
    assert_eq!(saved.host, "127.0.0.1", "an unsaved edit is not written to storage either");
    // leaving Settings discards the edit
    phone.app.tab = Tab::Chat;
    phone.idle(0.5);
    (phone.app.tab, phone.app.page) = (Tab::Desktop, Some(Page::Settings));
    phone.idle(0.5);
    assert_eq!(phone.app.edit_host, "127.0.0.1");
    // Save and reconnect commits it
    let original = phone.app.token.clone();
    phone.app.edit_host = " 192.168.1.9 ".into();
    let ctx = phone.ctx.clone();
    phone.app.save_settings(&ctx, phone.time);
    assert_eq!((phone.app.host.as_str(), phone.app.port.as_str(), phone.app.token.as_str()), ("192.168.1.9", "47821", original.as_str()));
}

#[test]
fn a_finished_pairing_moves_on_to_home_without_waiting_for_a_touch() {
    let mut phone = Phone::unpaired();
    phone.sleep(6.0);
    let t = api::pair_target("192.168.1.20", "47821", "K7MW3P").unwrap();
    phone.app.pair_to = Some(t);
    let now = phone.time;
    phone.app.on_pair(&phone.ctx.clone(), Ok("new-token".into()), now);
    phone.app.link = None; // no real desktop here; keep the stream thread out of the test
    phone.sleep(1.0); // the check mark draws and settles
    let delay = phone.frame(vec![]);
    assert!(phone.app.pairing_screen(phone.time));
    assert!(delay <= Duration::from_millis(400), "Home is due in 0.3 s, but the next frame is in {delay:?}");
}

#[test]
fn an_offline_run_on_home_or_in_the_drawer_lets_the_phone_sleep() {
    let mut phone = Phone::paired();
    phone.app.snap = Some(Snapshot { runs: vec![run_with("active", &["running"])], ..Default::default() });
    phone.app.conn = Conn::Down("gone".into()); // the PC slept while the run was active
    let (_, delay) = phone.sleep(6.0);
    assert!(delay >= Duration::from_secs(1), "Home with a stale active run, not {delay:?}");
    phone.app.drawer = true;
    let (_, delay) = phone.sleep(6.0);
    assert!(delay >= Duration::from_secs(1), "drawer with a stale active run, not {delay:?}");
}

#[test]
fn unpairing_drops_a_pending_run_and_its_sent_goal() {
    let mut phone = Phone::paired();
    (phone.app.await_new, phone.app.pending) = (Some("r1".into()), Some("Fix it".into()));
    phone.app.unpair();
    assert!(phone.app.await_new.is_none() && phone.app.pending.is_none());
}

// ---------------------------------------------------------------- the in-app QR scanner

/// A camera that records what the app asks of it, reports the state a test sets and plays the frames it is given.
#[derive(Clone)]
struct TestCam {
    log: std::sync::Arc<std::sync::Mutex<Vec<&'static str>>>,
    frames: std::sync::Arc<std::sync::Mutex<Vec<scanner::Frame>>>,
    /// The state the camera goes to on start.
    on_start: scanner::CamState,
    state: scanner::CamState,
}

impl TestCam {
    fn new(on_start: scanner::CamState) -> Self {
        TestCam { log: Default::default(), frames: Default::default(), on_start, state: scanner::CamState::Off }
    }

    fn calls(&self) -> Vec<&'static str> {
        self.log.lock().unwrap().clone()
    }
}

impl scanner::Camera for TestCam {
    fn start(&mut self) {
        self.log.lock().unwrap().push("start");
        self.state = self.on_start;
    }
    fn stop(&mut self) {
        self.log.lock().unwrap().push("stop");
        self.state = scanner::CamState::Off;
    }
    fn state(&self) -> scanner::CamState {
        self.state
    }
    fn take_frame(&mut self) -> Option<scanner::Frame> {
        self.frames.lock().unwrap().pop()
    }
    fn open_settings(&mut self) {
        self.log.lock().unwrap().push("settings");
    }
}

impl Phone {
    /// The pair screen with a test camera, past the splash.
    fn scanning(paired: bool, on_start: scanner::CamState) -> (Self, TestCam) {
        let mut phone = if paired { Phone::paired() } else { Phone::unpaired() };
        let cam = TestCam::new(on_start);
        phone.app.camera = Box::new(cam.clone());
        phone.app.pair_open = paired;
        phone.idle(1.5);
        phone.app.open_scanner();
        phone.idle(0.6); // past the scanner's entrance
        (phone, cam)
    }
}

fn qr_frame(text: &str) -> scanner::Frame {
    let (w, h) = (480, 360);
    let luma = scanner::tests::qr_image(text, w, h, (110.0, 50.0), 5.0, 0.2, 12);
    let rgba = luma.iter().flat_map(|&g| [g, g, g, 255]).collect();
    scanner::Frame { width: w, height: h, rotation: 90, luma, preview: Some(scanner::Preview { width: w, height: h, rgba }) }
}

#[test]
fn the_scanner_opens_over_the_pair_screen_and_back_closes_it_and_the_camera() {
    let (mut phone, cam) = Phone::scanning(false, scanner::CamState::Running);
    assert!(phone.app.scanner.is_some());
    assert_eq!(cam.calls(), ["start"]);
    phone.app.open_scanner(); // a second tap while it opens changes nothing
    assert_eq!(cam.calls(), ["start"]);
    phone.back();
    assert!(phone.app.scanner.is_none(), "Back closes the scanner");
    assert_eq!(cam.calls(), ["start", "stop"], "and turns the camera off");
    assert!(!phone.app.paired && phone.app.pair == PairState::Idle, "back on the pair screen");
    // over a paired app's "Pair a new desktop", Back closes only the scanner, then the pair screen as before
    let (mut phone, cam) = Phone::scanning(true, scanner::CamState::Running);
    phone.back();
    assert!(phone.app.scanner.is_none() && phone.app.pair_open, "the pair screen stays");
    phone.back();
    assert!(!phone.app.pair_open && phone.app.paired);
    assert_eq!(cam.calls(), ["start", "stop"]);
}

#[test]
fn a_scanned_pairing_code_closes_the_scanner_and_starts_pairing() {
    let (mut phone, cam) = Phone::scanning(false, scanner::CamState::Running);
    let at = phone.time;
    phone.app.on_scanned(&phone.ctx.clone(), &["WIFI:S:x;;".into(), "http://10.255.255.1:47821/pair?code=K7MW3P".into()], at);
    assert!(phone.app.scanner.is_none(), "a usable code closes the scanner");
    assert_eq!(cam.calls(), ["start", "stop"]);
    assert_eq!(phone.app.pair, PairState::Pairing);
    let t = phone.app.pair_to.clone().unwrap();
    assert_eq!((t.host.as_str(), t.port.as_str(), t.code.as_str()), ("10.255.255.1", "47821", "K7MW3P"));
    assert_eq!((phone.app.pair_host.as_str(), phone.app.code.as_str()), ("10.255.255.1", "K7MW3P"), "the form shows it too");
    // over a paired app it pairs right away too, and the pair screen stays up while it does
    let (mut phone, _) = Phone::scanning(true, scanner::CamState::Running);
    let at = phone.time;
    phone.app.on_scanned(&phone.ctx.clone(), &["medusa://pair?host=10.255.255.1:47821&code=ABCDEF".into()], at);
    assert!(phone.app.pair_open && phone.app.pair == PairState::Pairing && phone.app.token == "t", "the old token stays until it succeeds");
}

#[test]
fn a_real_qr_frame_from_the_camera_is_decoded_and_starts_pairing() {
    let (mut phone, cam) = Phone::scanning(false, scanner::CamState::Running);
    cam.frames.lock().unwrap().push(qr_frame("http://10.255.255.1:47821/pair?code=K7MW3P"));
    let started = std::time::Instant::now();
    while phone.app.scanner.is_some() && started.elapsed() < Duration::from_secs(20) {
        phone.frame(vec![]);
        std::thread::sleep(Duration::from_millis(10)); // the decoder runs on its own thread
    }
    assert!(phone.app.scanner.is_none(), "decoded within 20 s");
    assert_eq!(phone.app.pair, PairState::Pairing);
    assert_eq!(phone.app.pair_to.as_ref().map(|t| t.code.as_str()), Some("K7MW3P"));
    assert_eq!(cam.calls(), ["start", "stop"]);
}

#[test]
fn a_code_that_is_not_for_medusa_shows_a_message_and_keeps_scanning() {
    let (mut phone, cam) = Phone::scanning(false, scanner::CamState::Running);
    let at = phone.time;
    phone.app.on_scanned(&phone.ctx.clone(), &["https://example.com/menu".into()], at);
    let sc = phone.app.scanner.as_ref().expect("still scanning");
    assert_eq!(sc.message(), Some(api::SCAN_NOT_MEDUSA));
    assert_eq!(cam.calls(), ["start"], "the camera keeps running");
    assert_eq!(phone.app.pair, PairState::Idle, "nothing is sent");
    let at = phone.time;
    phone.app.on_scanned(&phone.ctx.clone(), &["http://8.8.8.8:47821/pair?code=K7MW3P".into()], at);
    assert_eq!(phone.app.scanner.as_ref().and_then(|s| s.message()), Some(api::SCAN_OUTSIDE), "says why this one can't be used");
    // the message goes away a few seconds after the code leaves the view, and the scanner stays open
    phone.idle(5.0);
    assert_eq!(phone.app.scanner.as_ref().map(|s| s.message()), Some(None));
}

#[test]
fn closing_the_scanner_any_way_stops_the_camera_once() {
    let (mut phone, cam) = Phone::scanning(false, scanner::CamState::Running);
    phone.app.close_scanner();
    phone.app.close_scanner();
    assert_eq!(cam.calls(), ["start", "stop"]);
    // "Enter the code instead" (the bottom pill on a 400 x 800 screen) closes it too
    phone.app.open_scanner();
    phone.idle(0.6);
    phone.tap(pos2(200.0, 748.0));
    assert!(phone.app.scanner.is_none(), "tapped Enter the code instead");
    assert_eq!(cam.calls(), ["start", "stop", "start", "stop"]);
    // a pairing link arriving while it is open wins
    phone.app.open_scanner();
    let ctx = phone.ctx.clone();
    phone.app.on_link(&ctx, "medusa://pair?host=10.255.255.1:47821&code=K7MW3P", phone.time);
    assert!(phone.app.scanner.is_none());
    assert_eq!(cam.calls().last(), Some(&"stop"));
}

#[test]
fn a_denied_camera_offers_to_ask_again_or_open_settings() {
    let (mut phone, cam) = Phone::scanning(false, scanner::CamState::Denied);
    // the main action sits above "Enter the code instead"
    phone.tap(pos2(200.0, 692.0));
    assert_eq!(cam.calls(), ["start", "stop", "start"], "Allow camera asks again");
    let (mut phone, cam) = Phone::scanning(false, scanner::CamState::DeniedForever);
    phone.tap(pos2(200.0, 692.0));
    assert_eq!(cam.calls(), ["start", "settings"], "Open settings once Android stops asking");
    assert!(phone.app.scanner.is_some(), "and stays open to pick up the camera on return");
}

#[test]
fn an_idle_scanner_without_frames_lets_the_phone_sleep() {
    for state in [scanner::CamState::Starting, scanner::CamState::NoCamera, scanner::CamState::Denied] {
        let (mut phone, _) = Phone::scanning(false, state);
        let (frames, delay) = phone.sleep(6.0);
        assert!(delay >= Duration::from_secs(1), "{state:?}: no busy loop, not {delay:?}");
        assert!(frames < 60, "{state:?}: {frames} frames in 6 s");
    }
    // a message waiting to fade only wakes the app when it is due
    let (mut phone, _) = Phone::scanning(false, scanner::CamState::Starting);
    phone.sleep(6.0);
    let at = phone.time;
    phone.app.on_scanned(&phone.ctx.clone(), &["hello".into()], at);
    phone.idle(0.5);
    let delay = phone.frame(vec![]);
    assert!(delay > Duration::from_secs(2), "{delay:?}");
}

// ---------------------------------------------------------------- shape morphs between screens

#[test]
fn the_scanner_grows_out_of_the_pairing_tile_and_shrinks_back_into_it() {
    let mut phone = Phone::unpaired();
    let cam = TestCam::new(scanner::CamState::NoCamera);
    phone.app.camera = Box::new(cam.clone());
    phone.idle(1.5);
    let tile = phone.app.tile.expect("the pair screen shows its tile");
    assert_eq!(phone.app.scan.value(), 0.0);
    phone.app.open_scanner();
    phone.frame(vec![]);
    let first = phone.app.scan.value();
    assert!((0.0..0.2).contains(&first), "it starts from the tile: {first}");
    let geo = morph::ScanMorph { tile, vf: scanner::viewfinder(Rect::from_min_size(Pos2::ZERO, phone.size), 0.0), screen: Rect::from_min_size(Pos2::ZERO, phone.size) };
    assert_eq!(geo.frame(0.0).rect, tile, "both screens draw from the same geometry");
    let mut last = first;
    for _ in 0..40 {
        phone.frame(vec![]);
        let v = phone.app.scan.value();
        assert!(v >= last - 1e-4, "it only grows on the way in: {last} -> {v}");
        last = v;
    }
    phone.idle(0.5);
    assert!(phone.app.scan.settled_at(1.0), "open: {}", phone.app.scan.value());
    phone.back();
    assert!(phone.app.scanner.is_none() && phone.app.scan_last.is_some(), "closed, still shrinking back");
    let v = phone.app.scan.value();
    assert!(v < 1.0 && v > 0.8, "from where it was: {v}");
    phone.idle(1.0);
    assert!(phone.app.scan.settled_at(0.0) && phone.app.scan_last.is_none(), "back in the tile");
    assert_eq!(cam.calls(), ["start", "stop"]);
}

#[test]
fn back_mid_way_turns_the_scanner_around_from_where_it_is() {
    let mut phone = Phone::unpaired();
    phone.app.camera = Box::new(TestCam::new(scanner::CamState::Running));
    phone.idle(1.5);
    phone.app.open_scanner();
    phone.idle(0.15);
    let mid = phone.app.scan.value();
    assert!(mid > 0.2 && mid < 0.95, "mid-way: {mid}");
    phone.frame(Phone::key(Key::BrowserBack));
    let after = phone.app.scan.value();
    assert!((after - mid).abs() < 0.08, "no jump: {mid} -> {after}");
    let mut prev = after;
    let mut turned = false;
    for _ in 0..60 {
        phone.frame(vec![]);
        let v = phone.app.scan.value();
        turned |= v < prev - 1e-4;
        // an ease-out heads back at its top speed at once: about 0.13 a frame over 0.2 s, never a leap
        assert!((v - prev).abs() < 0.15, "smooth: {prev} -> {v}");
        prev = v;
    }
    assert!(turned && prev < mid, "it heads back to the tile: {prev}");
    // and opening again mid-way turns it around once more, from where it is
    phone.app.open_scanner();
    phone.frame(vec![]);
    assert!((phone.app.scan.value() - prev).abs() < 0.1);
    phone.idle(1.0);
    assert!(phone.app.scan.settled_at(1.0));
}

#[test]
fn with_animations_off_screens_and_the_scanner_snap_and_ask_for_no_frames() {
    motion::reduce_here(true);
    let mut phone = Phone::unpaired();
    phone.app.camera = Box::new(TestCam::new(scanner::CamState::NoCamera));
    phone.idle(0.5);
    phone.app.open_scanner();
    phone.frame(vec![]);
    assert!(phone.app.scan.settled_at(1.0), "the scanner is simply there");
    phone.frame(vec![]); // (egui lays a new layer out once before it shows it)
    let delay = phone.frame(vec![]);
    assert!(delay > Duration::from_millis(100), "and asks for no frames: {delay:?}");
    phone.app.close_scanner();
    phone.frame(vec![]);
    assert!(phone.app.scan.settled_at(0.0) && phone.app.scan_last.is_none());
    // a screen change snaps too
    let mut phone = Phone::paired();
    phone.app.tab = Tab::Desktop;
    phone.idle(0.3);
    phone.app.page = Some(Page::About);
    phone.frame(vec![]);
    assert!(phone.app.nav.is_none() && phone.app.shown == Screen::Page(Tab::Desktop, Page::About), "no transition in flight");
    let delay = phone.frame(vec![]);
    assert!(delay > Duration::from_millis(100), "{delay:?}");
    motion::reduce_here(false);
}

#[test]
fn the_phone_sleeps_once_a_screen_change_has_landed() {
    let mut phone = Phone::paired();
    phone.app.tab = Tab::Desktop;
    phone.sleep(6.0);
    phone.app.page = Some(Page::About);
    let busy = phone.frame(vec![]);
    assert_eq!(busy, Duration::ZERO, "the transition itself animates");
    let (_, delay) = phone.sleep(8.0);
    assert!(phone.app.nav.is_none(), "landed");
    assert!(delay >= Duration::from_secs(1), "then the phone sleeps: {delay:?}");
}

#[test]
fn a_run_grows_out_of_its_card_and_shrinks_back_into_it() {
    let mut phone = Phone::paired();
    let run = Run { id: "r7".into(), goal: "Add dark mode".into(), status: "ready".into(), ..Default::default() };
    phone.app.snap = Some(Snapshot { runs: vec![run], ..Default::default() });
    phone.idle(1.5);
    let card = phone.app.anchors.get(&Anchor::Run("r7".into())).expect("Home shows the run's card").shape;
    LAYER_OPACITY.with(|o| o.set(1.0));
    phone.tap(card.rect.center());
    assert_eq!(phone.app.run.as_deref(), Some("r7"), "the card opens the run");
    let nav = phone.app.nav.clone().expect("a transition is in flight");
    let grow = phone.app.last_grow.expect("drawn in a growing container");
    assert_eq!(grow.from, card, "the container starts as the card");
    let t = nav.drive.value();
    assert!(t < 0.3, "it has only just started: {t}");
    assert!(grow.at(t).rect.contains_rect(card.rect) && grow.at(t).rect.width() < phone.size.x, "and grows from there");
    phone.idle(1.0);
    assert!(phone.app.nav.is_none() && phone.app.shown == Screen::Run("r7".into()));
    // back: the run shrinks into the card it came from
    phone.back();
    let grow = phone.app.last_grow.expect("shrinking back");
    assert_eq!(grow.from.rect, card.rect, "into the same card");
    assert!(phone.app.nav.as_ref().is_some_and(|n| n.drive.target() == 0.0));
    phone.idle(1.0);
    assert!(phone.app.nav.is_none() && phone.app.shown == Screen::Home);
    assert_eq!(LAYER_OPACITY.with(|o| o.get()), 1.0, "no screen was ever faded");
}

// ---------------------------------------------------------------- taps while things move

impl Phone {
    /// Runs one frame and returns every piece of text it painted, one per line.
    fn shown(&mut self) -> String {
        fn walk(s: &egui::Shape, out: &mut String) {
            match s {
                egui::Shape::Vec(v) => v.iter().for_each(|s| walk(s, out)),
                egui::Shape::Text(t) => {
                    out.push_str(t.galley.text());
                    out.push('\n');
                }
                _ => {}
            }
        }
        self.time += 1.0 / 60.0;
        let raw = egui::RawInput { screen_rect: Some(Rect::from_min_size(Pos2::ZERO, self.size)), time: Some(self.time), ..Default::default() };
        let mut frame = eframe::Frame::_new_kittest();
        let app = &mut self.app;
        let out = self.ctx.run_ui(raw, |ui| eframe::App::ui(app, ui, &mut frame));
        let mut text = String::new();
        out.shapes.iter().for_each(|c| walk(&c.shape, &mut text));
        out.drop_without_applying_deltas();
        text
    }

    /// Frames until `progress` (read after each frame) passes `at`.
    fn until(&mut self, at: f32, progress: impl Fn(&App) -> Option<f32>) {
        for _ in 0..120 {
            self.frame(vec![]);
            if progress(&self.app).is_some_and(|t| t >= at) {
                return;
            }
        }
        panic!("never got {at} of the way");
    }
}

#[test]
fn a_tap_mid_transition_never_lands_on_a_control_that_is_not_there_yet() {
    // a growing screen is only drawn smaller: its controls are laid out (and hit) where they will land. A tap
    // there mid-way used to reach a control drawn somewhere else, e.g. Unpair while Settings grew out of More.
    let mut phone = Phone::paired();
    phone.app.tab = Tab::Desktop;
    phone.idle(1.0);
    phone.app.page = Some(Page::Settings);
    phone.until(0.45, |a| a.nav.as_ref().map(|n| n.drive.value()));
    phone.tap(Phone::spot("unpair").center());
    assert!(phone.app.paired, "a tap where Unpair will land does nothing while it is drawn elsewhere");
    phone.idle(1.0);
    assert!(phone.app.nav.is_none(), "landed");
    phone.tap(Phone::spot("unpair").center());
    assert!(!phone.app.paired, "once it is there, the same tap unpairs");

    // the pair screen growing out of its row in Settings
    let mut phone = Phone::paired();
    (phone.app.tab, phone.app.page) = (Tab::Desktop, Some(Page::Settings));
    phone.idle(1.5);
    phone.app.pair_open = true;
    phone.until(0.8, |a| a.root_nav.as_ref().map(|n| n.drive.value()));
    phone.tap(Phone::spot("scan").center());
    assert!(phone.app.scanner.is_none(), "Scan code is not there yet");
    phone.idle(1.5);
    phone.tap(Phone::spot("scan").center());
    assert!(phone.app.scanner.is_some(), "and opens the scanner once it is");

    // Home growing out of the tile after a pairing
    let mut phone = Phone::unpaired();
    phone.idle(1.5);
    phone.app.pair_to = Some(api::pair_target("192.168.1.20", "47821", "K7MW3P").unwrap());
    let now = phone.time;
    phone.app.on_pair(&phone.ctx.clone(), Ok("new-token".into()), now);
    phone.app.link = None; // no real desktop here
    // late enough that the window it shows through already covers the tab bar's place
    phone.until(0.8, |a| a.root_nav.as_ref().filter(|n| n.top == Root::Main).map(|n| n.drive.value()));
    phone.tap(Phone::spot("tab-desktop").center());
    assert_eq!(phone.app.tab, Tab::Chat, "the tab bar is still growing in");
    phone.idle(1.5);
    phone.tap(Phone::spot("tab-desktop").center());
    assert_eq!(phone.app.tab, Tab::Desktop);
}

#[test]
fn a_growing_sheet_takes_no_taps_until_it_is_open() {
    let mut phone = Phone::paired();
    phone.app.open_sheet(Sheet::Cancel("r1".into()));
    phone.until(0.45, |a| Some(a.sheet_m.value()));
    phone.tap(Phone::spot("sheet-no").center());
    assert!(phone.app.sheet.is_some(), "Keep running is not under the finger yet");
    phone.idle(1.0);
    phone.tap(Phone::spot("sheet-no").center());
    assert!(phone.app.sheet.is_none(), "once open, it closes the sheet");
}

#[test]
fn content_rising_into_place_takes_no_taps_until_it_is_there() {
    let ctx = egui::Context::default();
    let mut time = 0.0;
    let mut run = |k: f32, events: Vec<egui::Event>| {
        time += 1.0 / 60.0;
        let raw = egui::RawInput { screen_rect: Some(Rect::from_min_size(Pos2::ZERO, vec2(400.0, 400.0))), time: Some(time), events, ..Default::default() };
        let mut got = (Rect::NOTHING, false);
        ctx.run_ui(raw, |ui| {
            let r = widgets::rise(ui, k, |ui| ui.add_sized([200.0, 40.0], egui::Button::new("Go")));
            got = (r.rect, r.clicked());
        })
        .drop_without_applying_deltas();
        got
    };
    let tap = |run: &mut dyn FnMut(f32, Vec<egui::Event>) -> (Rect, bool), k: f32| {
        let at = run(k, vec![]).0.center();
        run(k, vec![egui::Event::PointerMoved(at), Phone::button(at, true)]);
        let clicked = run(k, vec![Phone::button(at, false)]).1;
        run(k, vec![egui::Event::PointerGone]);
        clicked
    };
    assert!(!tap(&mut run, 0.5), "half way up it is drawn 6 pt below where it is hit");
    assert!(tap(&mut run, 1.0), "in place it takes the tap");
}

#[test]
fn scanning_over_a_paired_phone_says_it_replaces_the_desktop() {
    const PAIR: &str = "This replaces the desktop this phone is paired with now.";
    const SCAN: &str = "Scanning a code replaces the desktop this phone is paired with now.";
    let mut phone = Phone::paired();
    phone.app.pair_open = true;
    phone.idle(1.5);
    assert_eq!(phone.app.pair_mode, PairMode::Scan);
    assert!(phone.shown().contains(PAIR), "by Scan code, as by Replace and pair");
    let (mut phone, _) = Phone::scanning(true, scanner::CamState::Running);
    assert!(phone.shown().contains(SCAN), "and in the scanner opened from it");
    let (mut phone, _) = Phone::scanning(false, scanner::CamState::Running);
    let text = phone.shown();
    assert!(!text.contains(PAIR) && !text.contains(SCAN), "a phone paired with nothing replaces nothing");
}

// ---------------------------------------------------------------- glitches seen on a phone

/// One painted thing, in paint order: text (its string, where it sits, the clip it was cut to) or a filled mesh
/// (its bounds and clip).
#[derive(Debug)]
enum Painted {
    Text(String, Rect, Rect),
    Mesh(Rect, Rect),
}

impl Phone {
    /// Runs one frame and returns what it painted, in paint order (bar titles are recorded too).
    fn painted(&mut self) -> Vec<Painted> {
        fn walk(s: &egui::Shape, clip: Rect, out: &mut Vec<Painted>) {
            match s {
                egui::Shape::Vec(v) => v.iter().for_each(|s| walk(s, clip, out)),
                egui::Shape::Text(t) => out.push(Painted::Text(t.galley.text().to_string(), t.visual_bounding_rect(), clip)),
                egui::Shape::Mesh(m) => out.push(Painted::Mesh(m.calc_bounds(), clip)),
                _ => {}
            }
        }
        BAR_TITLES.with(|b| b.borrow_mut().clear());
        self.time += 1.0 / 60.0;
        let raw = egui::RawInput { screen_rect: Some(Rect::from_min_size(Pos2::ZERO, self.size)), time: Some(self.time), ..Default::default() };
        let mut frame = eframe::Frame::_new_kittest();
        let app = &mut self.app;
        let out = self.ctx.run_ui(raw, |ui| eframe::App::ui(app, ui, &mut frame));
        let mut got = Vec::new();
        out.shapes.iter().for_each(|c| walk(&c.shape, c.clip_rect, &mut got));
        out.drop_without_applying_deltas();
        got
    }

    /// The texts a settled frame shows, by string (the first place each is drawn).
    fn texts(&mut self) -> std::collections::HashMap<String, Rect> {
        let mut map = std::collections::HashMap::new();
        for p in self.painted() {
            if let Painted::Text(s, r, _) = p {
                map.entry(s).or_insert(r);
            }
        }
        map
    }

    fn bar_titles() -> Vec<String> {
        BAR_TITLES.with(|b| b.borrow().clone())
    }
}

impl Phone {
    /// The tab switch's pages as drawn last frame: (where it is heading, its shape, its progress).
    fn morphs(&self) -> Vec<(Screen, morph::Shape, f32)> {
        self.app.last_tabs.iter().map(|(s, m, t)| (s.clone(), m.at(*t), *t)).collect()
    }
}

/// How far apart two rectangles are, corner to corner.
fn rect_gap(a: Rect, b: Rect) -> f32 {
    (a.min - b.min).length().max((a.max - b.max).length())
}

#[test]
fn switching_tabs_slides_the_pages_side_by_side_in_the_tab_bars_order() {
    // the owner's recording: the tapped tab's page slides in whole from its side while the page left slides out
    // the other way, both with their real content, nothing faded and no gap between them
    let mut phone = with_project();
    let home = phone.texts();
    phone.app.go_tab(Tab::Desktop);
    phone.idle(1.5);
    let desk: std::collections::HashMap<String, Rect> = phone.texts().into_iter().filter(|(s, _)| !home.contains_key(s)).collect();
    assert!(!desk.is_empty(), "Desktop shows something Home does not");
    phone.app.go_tab(Tab::Chat);
    phone.idle(1.5);
    phone.app.last_grow = None;
    LAYER_OPACITY.with(|o| o.set(1.0));
    let full = Rect::from_min_size(Pos2::ZERO, phone.size);
    phone.tap(Phone::spot("tab-desktop").center());
    assert_eq!(phone.app.tab, Tab::Desktop);
    let (mut frames, mut last_x) = (0, f32::INFINITY);
    while phone.app.switching() {
        frames += 1;
        assert!(frames < 40, "the switch lands");
        assert!(phone.app.nav.is_none() && phone.app.last_grow.is_none(), "no card-style container");
        let painted = phone.painted();
        let morphs = phone.morphs();
        if phone.app.tabs.is_empty() {
            break; // this frame landed
        }
        let incoming = morphs.iter().find(|m| m.0 == Screen::Desktop).expect("the page heading in is drawn every frame").1;
        let outgoing = morphs.iter().find(|m| m.0 == Screen::Home).map(|m| m.1);
        // whole pages, the new one coming from the right (Desktop is right of Chat) and only ever moving left
        assert!((incoming.rect.size() - full.size()).length() < 0.5 && incoming.rect.top() == full.top(), "a whole page: {:?}", incoming.rect);
        assert!(incoming.rect.left() >= -0.5 && incoming.rect.left() <= last_x + 0.01, "it comes in from the right: {} then {}", last_x, incoming.rect.left());
        last_x = incoming.rect.left();
        if let Some(out) = outgoing {
            // the old page leaves to the left, edge to edge with the new one
            assert!((out.rect.right() - incoming.rect.left()).abs() < 2.0, "side by side: {:?} and {:?}", out.rect, incoming.rect);
        }
        // the new page's own words show inside it, and nowhere outside it
        let mut inside = 0;
        for p in &painted {
            if let Painted::Text(s, r, clip) = p
                && desk.contains_key(s)
                && clip.intersects(*r)
            {
                assert!(incoming.rect.expand(1.0).contains_rect(clip.intersect(*r)), "{s:?} shows only inside its page");
                inside += 1;
            }
        }
        if incoming.rect.left() < full.right() - 60.0 {
            assert!(inside > 0, "frame {frames}: the new page shows its content, not an empty box ({:?})", incoming.rect);
        }
    }
    assert!((8..=30).contains(&frames), "about a third of a second at 60 fps, not {frames} frames");
    assert_eq!(LAYER_OPACITY.with(|o| o.get()), 1.0, "no page was faded");
    assert_eq!(phone.app.shown, Screen::Desktop);
    // landed: the page is drawn as it rests, every word where it rests
    let settled = phone.texts();
    for (s, r) in &desk {
        if let Some(now) = settled.get(s) {
            assert!((now.min - r.min).length() < 0.75, "{s:?} rests where it did before");
        }
    }
    // and back: Chat is left of Desktop, so it comes in from the left
    phone.tap(Phone::spot("tab-chat").center());
    phone.frame(vec![]);
    phone.frame(vec![]);
    let back = phone.morphs().into_iter().find(|m| m.0 == Screen::Home).expect("Home slides back in").1;
    assert!(back.rect.left() < 0.0, "from the left: {:?}", back.rect);
}

#[test]
fn a_tap_mid_switch_carries_every_page_on_from_where_it_is() {
    let mut phone = with_project();
    phone.tap(Phone::spot("tab-outputs").center());
    phone.until(0.3, |a| a.tabs.last().map(|t| t.open.value()));
    // a third tab: Outputs and Home both head for their buttons from where they are, Tasks grows out of its own
    let lift = phone.press(Phone::spot("tab-tasks").center());
    let before = phone.morphs();
    let out_was = before.iter().find(|m| m.0 == Screen::Outputs).expect("Outputs on its way").clone();
    let home_was = before.iter().find(|m| m.0 == Screen::Home).expect("Home on its way out").clone();
    phone.frame(lift); // (the tap lands as the finger lifts; the pages turn on the next frame)
    phone.frame(vec![]);
    let after = phone.morphs();
    let heading = phone.app.tabs.last().expect("still switching");
    assert_eq!(heading.screen, Screen::Tasks);
    assert_eq!(phone.app.tabs.len(), 3, "three pages in flight");
    for (was, name) in [(&out_was, "Outputs"), (&home_was, "Home")] {
        let now = after.iter().find(|m| m.0 == was.0).unwrap_or_else(|| panic!("{name} is still drawn"));
        assert!((now.2 - was.2).abs() < 0.35, "{name} carries on from where it was: {} then {}", was.2, now.2);
        assert!(rect_gap(now.1.rect, was.1.rect) < 300.0, "{name} carries on from where it was: {:?} then {:?}", was.1.rect, now.1.rect);
    }
    let tasks = after.iter().find(|m| m.0 == Screen::Tasks).expect("Tasks comes out of its button");
    assert!(tasks.2 < 0.15, "and starts at the side: {}", tasks.2);
    // back to the first tab: Home, still on its way into its button, turns round and grows back
    phone.frame(vec![]);
    let home_now = phone.app.tabs.iter().find(|a| a.screen == Screen::Home).map(|a| a.open.value());
    phone.tap(Phone::spot("tab-chat").center());
    let heading = phone.app.tabs.last().expect("still switching");
    assert_eq!(heading.screen, Screen::Home, "the same page comes back");
    if let Some(was) = home_now {
        assert!((heading.open.value() - was).abs() < 0.2, "from where it was: {was} then {}", heading.open.value());
    }
    phone.idle(1.0);
    assert!(!phone.app.switching() && phone.app.shown == Screen::Home);
    // with animations removed it is a plain swap
    motion::reduce_here(true);
    phone.tap(Phone::spot("tab-desktop").center());
    phone.frame(vec![]);
    assert!(!phone.app.switching() && phone.app.shown == Screen::Desktop, "snapped");
    motion::reduce_here(false);
}

#[test]
fn the_tab_bar_pill_moves_in_step_with_the_pages() {
    let mut phone = with_project();
    phone.tap(Phone::spot("tab-desktop").center());
    let mut last = 0.0;
    let mut seen_between = false;
    while phone.app.switching() {
        phone.frame(vec![]);
        let x = phone.app.tab_x(false);
        assert!(x >= last - 0.01, "the pill only moves one way: {last} then {x}");
        let heading = phone.app.tabs.last().map_or(1.0, |a| a.open.value());
        assert!((x / 3.0 - heading).abs() < 0.2, "in step with the page coming in: {x} at {heading}");
        seen_between |= x > 0.5 && x < 2.5;
        last = x;
    }
    assert!(seen_between, "it passes between the tabs");
    assert_eq!(phone.app.tab_x(false), 3.0);
}

#[test]
fn the_header_shows_one_screens_title_at_a_time() {
    // the bar slid two titles through a mask ("• Live" without its name, "hello" over "• Live") and showed a
    // run's goal on other tabs; the header now names the project with the run's live status, and nothing flies
    let mut phone = Phone::paired();
    let run = Run { id: "r7".into(), goal: "Add dark mode".into(), status: "ready".into(), ..Default::default() };
    phone.app.snap = Some(Snapshot { root: "C:/code/idea".into(), runs: vec![run], ..Default::default() });
    phone.idle(1.5);
    let card = phone.app.anchors.get(&Anchor::Run("r7".into())).expect("Home shows the run's card").shape;
    phone.tap(card.rect.center());
    while phone.app.switching() {
        phone.painted();
        let titles = Phone::bar_titles();
        assert!(titles.len() <= 1, "one title at a time: {titles:?}");
    }
    phone.painted();
    assert_eq!(Phone::bar_titles(), [format!("{:?}", Screen::Run("r7".into()))]);
    let texts = phone.texts();
    assert!(texts.contains_key("idea") && texts.contains_key("Ready to merge"), "the project's name and the run's status: {:?}", texts.keys());

    // the run, then other tabs: one title at a time, and the header changes once
    for tab in ["tab-desktop", "tab-tasks"] {
        phone.tap(Phone::spot(tab).center());
        let (mut seen, mut frames) = (Vec::new(), 0);
        while phone.app.switching() {
            frames += 1;
            assert!(frames < 40);
            phone.painted();
            let titles = Phone::bar_titles();
            assert!(titles.len() <= 1, "one title at a time: {titles:?}");
            if !titles.is_empty() && seen.last() != titles.first() {
                seen.extend(titles);
            }
        }
        assert!(seen.len() <= 2, "the bar changes once, from the old screen's to the new one's: {seen:?}");
    }
}

#[test]
fn the_suggestion_cards_sit_above_the_bottom_fade() {
    // a grey band (the list's fade under the bottom chrome) was painted over the suggestions
    let mut phone = Phone::paired();
    phone.idle(1.0);
    let painted = phone.painted();
    let at = painted.iter().position(|p| matches!(p, Painted::Text(s, _, _) if s == "Fix a bug")).expect("Home shows its suggestions");
    let Painted::Text(_, card_text, _) = &painted[at] else { unreachable!() };
    for p in &painted[at..] {
        if let Painted::Mesh(r, clip) = p {
            let shown = r.intersect(*clip);
            assert!(!shown.contains(card_text.center()), "nothing is painted over the suggestion after it: {r:?}");
        }
    }
    // and the fade is still there, under them
    let fade = painted[..at].iter().any(|p| matches!(p, Painted::Mesh(r, _) if r.top() < card_text.top() && r.bottom() >= phone.size.y - 1.0 && r.width() >= phone.size.x - 1.0));
    assert!(fade, "the list still dissolves under the bottom chrome");
}

#[test]
fn the_ui_zooms_so_any_phone_is_about_the_design_width() {
    assert!((design_zoom(DESIGN_W) - 1.0).abs() < 1e-6);
    assert!((design_zoom(411.0) * DESIGN_W - 411.0).abs() < 0.01, "a 411 pt phone lays out at the design width");
    assert_eq!(design_zoom(300.0), 0.9, "a very narrow phone keeps readable text");
    assert_eq!(design_zoom(800.0), 1.3, "a tablet or a sideways phone does not blow up");
    assert_eq!(design_zoom(f32::NAN), 1.0);
    // the app follows the screen as the platform reports it (its size in points at the current zoom)
    let ctx = egui::Context::default();
    let mut app = App::blank();
    app.fit_zoom = true;
    let mut time = 0.0;
    for (w, h) in [(412.0f32, 915.0f32), (360.0, 800.0), (915.0, 412.0), (440.0, 956.0)] {
        for _ in 0..4 {
            time += 1.0 / 60.0;
            let z = ctx.zoom_factor();
            let raw = egui::RawInput { screen_rect: Some(Rect::from_min_size(Pos2::ZERO, vec2(w, h) / z)), time: Some(time), ..Default::default() };
            let mut frame = eframe::Frame::_new_kittest();
            ctx.run_ui(raw, |ui| eframe::App::ui(&mut app, ui, &mut frame)).drop_without_applying_deltas();
        }
        let z = ctx.zoom_factor();
        assert!((z - design_zoom(w)).abs() < 0.005, "{w} wide: zoom {z}");
        let laid = w / z;
        assert!(w > 700.0 || (laid - DESIGN_W).abs() < 1.0, "{w} wide lays out {laid} wide");
    }
}

#[test]
fn a_good_scan_shrinks_back_without_the_last_camera_frame() {
    // the success morph showed the desktop's screen, caught by the camera, ghosting inside the circle
    let (mut phone, cam) = Phone::scanning(false, scanner::CamState::Running);
    cam.frames.lock().unwrap().push(qr_frame("WIFI:S:home;;"));
    phone.idle(0.1);
    assert!(phone.app.scanner.as_ref().is_some_and(|s| s.has_picture()), "the camera shows");
    let at = phone.time;
    phone.app.on_scanned(&phone.ctx.clone(), &["medusa://pair?host=10.255.255.1:47821&code=ABCDEF".into()], at);
    assert!(phone.app.scanner.is_none());
    assert!(phone.app.scan_last.as_ref().is_some_and(|s| !s.has_picture()), "the morph back carries no camera picture");
    // closed by hand, the scanner still shrinks away over its last frame
    let (mut phone, cam) = Phone::scanning(false, scanner::CamState::Running);
    cam.frames.lock().unwrap().push(qr_frame("WIFI:S:home;;"));
    phone.idle(0.1);
    phone.back();
    assert!(phone.app.scan_last.as_ref().is_some_and(|s| s.has_picture()));
}

#[test]
fn the_scanners_words_sit_on_a_scrim() {
    let (mut phone, _) = Phone::scanning(false, scanner::CamState::Running);
    phone.idle(0.5);
    let (top, low) = (Phone::spot("scan-scrim-top"), Phone::spot("scan-scrim-low"));
    assert!(top.contains_rect(Phone::spot("scan-title")), "the title reads over any picture");
    assert!(low.contains_rect(Phone::spot("scan-help")), "and so do the instructions");
}

#[test]
fn a_toast_floats_clear_of_a_runs_first_message() {
    // "Run started" sat on the same row as the run's own message under the bar
    let mut phone = Phone::paired();
    let run = Run { id: "r7".into(), goal: "hello".into(), status: "planning".into(), ..Default::default() };
    phone.app.snap = Some(Snapshot { runs: vec![run], ..Default::default() });
    phone.app.open_run("r7");
    phone.idle(1.0);
    let now = phone.time;
    phone.app.say("Run started", OK, now, 2.0);
    phone.idle(0.5);
    let (toast, bubble) = (Phone::spot("toast"), Phone::spot("goal-bubble"));
    assert!(!toast.intersects(bubble), "toast {toast:?} and the message {bubble:?} do not share a row");
    assert!(toast.bottom() <= phone.app.anchors.get(&Anchor::Composer).unwrap().shape.rect.top(), "it floats above the composer");
}

#[test]
fn a_run_opens_out_of_its_card_with_one_goal_and_shrinks_back_into_it() {
    // closing a run showed its goal twice (the flying one and the card's own) and the run's rows over the card's
    let mut phone = Phone::paired();
    let run = Run { id: "r7".into(), goal: "Add dark mode".into(), status: "ready".into(), ..Default::default() };
    phone.app.snap = Some(Snapshot { runs: vec![run], ..Default::default() });
    phone.idle(1.5);
    let card = phone.app.anchors.get(&Anchor::Run("r7".into())).expect("Home shows the run's card").shape;
    let goals = |p: &[Painted]| p.iter().filter(|p| matches!(p, Painted::Text(s, r, clip) if s == "Add dark mode" && r.intersects(*clip))).count();
    // settled on the run, the goal shows in the bar and as the chat's first message
    let shown_on_run = |phone: &mut Phone| {
        phone.tap(card.rect.center());
        let mut most = 0;
        let mut frames = 0;
        while phone.app.switching() {
            frames += 1;
            assert!(frames < 120);
            let p = phone.painted();
            most = most.max(goals(&p));
        }
        most
    };
    let opening = shown_on_run(&mut phone);
    let at_rest = goals(&phone.painted());
    assert!(opening <= at_rest, "opening, the goal shows no more often than on the run itself: {opening} > {at_rest}");
    phone.tap(Phone::spot("tab-chat").center());
    let mut most = 0;
    let mut frames = 0;
    while phone.app.switching() {
        frames += 1;
        assert!(frames < 120);
        most = most.max(goals(&phone.painted()));
    }
    assert!(frames > 5, "it shrinks back over a few frames");
    assert!(most <= at_rest, "closing, the card leaves its own goal to the flying one: {most} > {at_rest}");
    assert_eq!(goals(&phone.painted()), 1, "back on Home, the card shows its goal again");
}

// ---------------------------------------------------------------- Agents: usage windows

fn window(kind: &str, label: &str, left: Option<f32>, reset_in: Option<f64>) -> api::Window {
    api::Window { window: kind.into(), label: label.into(), left, reset: reset_in.map(|ms| now_ms() + ms) }
}

fn agent(id: &str, provider: &str, status: &str, limits: Vec<api::Window>) -> api::Agent {
    let left = limits.iter().filter_map(|w| w.left).reduce(f32::min);
    api::Agent { id: id.into(), provider: provider.into(), model: "m".into(), ready: status == "Ready", status: status.into(), left, limits, ..Default::default() }
}

const H: f64 = 3_600_000.0;

/// A phone on the Agents tab with these agents, settled.
fn agents_phone(agents: Vec<api::Agent>) -> Phone {
    let mut phone = Phone::paired();
    phone.size = vec2(360.0, 1400.0);
    phone.app.snap = Some(Snapshot { agents, ..Default::default() });
    phone.app.tab = Tab::Desktop;
    phone.idle(1.5);
    phone
}

#[test]
fn team_pool_hides_manager_actions_from_members() {
    let mut phone = agents_phone(vec![]);
    let snap: Snapshot = serde_json::from_str(r#"{"pool":{
        "revision":4,"remaining":8,"volunteers":1,"compute":2,"sharing":true,"canApprove":false,
        "jobs":[{"id":"a","goal":"Build search","stage":"Submitted","canAccept":true,"canApprove":true}]
    }}"#).unwrap();
    phone.app.snap = Some(snap);
    phone.idle(0.5);
    let text = phone.shown();
    for want in ["8 API calls left today", "Build search", "Pause sharing", "Volunteer"] {
        assert!(text.contains(want), "{text}");
    }
    assert!(!text.contains("Approve API call"));
    phone.app.snap.as_mut().unwrap().pool.as_mut().unwrap().can_approve = true;
    phone.idle(0.5);
    assert!(phone.shown().contains("Approve API call"));
}

#[test]
fn team_pool_shows_status_desktop_handoff_and_keeps_sharing_off_restricted() {
    let mut phone = agents_phone(vec![]);
    let snap: Snapshot = serde_json::from_str(r#"{"root":"C:/code/idea","pool":{
        "revision":5,"remaining":4,"volunteers":0,"compute":0,"sharing":false,"canApprove":false,
        "status":"Paused by owner","paused":true,
        "jobs":[
            {"id":"j1","goal":"Refactor cache","stage":"Premium review","canAccept":false,"canApprove":false,"canRelease":false,"canAnswer":false},
            {"id":"j2","goal":"Check logs","stage":"Queued","status":"Waiting for owner sync","desktopHandoff":"Owner sync assigns this task on desktop.","canAccept":false,"canApprove":false}
        ]
    }}"#).unwrap();
    phone.app.snap = Some(snap);
    phone.idle(0.5);
    let text = phone.shown();
    for want in [
        "Paused by owner",
        "4 API calls left today",
        "Enable sharing, lend calls, or submit tasks on your desktop.",
        "Refactor cache",
        "Desktop required: choose Astra Low or approve a premium call on the owner's PC.",
        "Check logs",
        "Queued · Waiting for owner sync",
        "Owner sync assigns this task on desktop.",
    ] {
        assert!(text.contains(want), "{want:?} missing from:\n{text}");
    }
    for forbidden in ["Pause sharing", "Enable sharing", "Resume sharing", "Volunteer", "Release task", "Send answer", "Approve API call"] {
        assert!(!text.lines().any(|line| line == forbidden), "{forbidden:?} must not show:\n{text}");
    }
}

/// One-shot HTTP server returning the captured POST body and responding with `status` + JSON `reply`.
fn one_action_server(status: &str, reply: &str) -> (String, std::sync::mpsc::Receiver<serde_json::Value>) {
    use std::io::{Read, Write};
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port().to_string();
    let (tx, rx) = channel();
    let (status, reply) = (status.to_string(), reply.to_string());
    std::thread::spawn(move || {
        let (mut sock, _) = listener.accept().unwrap();
        let mut raw = Vec::new();
        let mut buf = [0u8; 1024];
        let head_end = loop {
            let n = sock.read(&mut buf).unwrap();
            if n == 0 {
                break raw.len();
            }
            raw.extend_from_slice(&buf[..n]);
            if let Some(pos) = raw.windows(4).position(|w| w == b"\r\n\r\n") {
                break pos + 4;
            }
        };
        let head = String::from_utf8_lossy(&raw[..head_end]);
        let len: usize = head
            .lines()
            .find_map(|l| l.split_once(':').filter(|(k, _)| k.eq_ignore_ascii_case("content-length")).and_then(|(_, v)| v.trim().parse().ok()))
            .unwrap_or(0);
        while raw.len() < head_end + len {
            let n = sock.read(&mut buf).unwrap();
            if n == 0 {
                break;
            }
            raw.extend_from_slice(&buf[..n]);
        }
        let body: serde_json::Value = serde_json::from_slice(&raw[head_end..head_end + len]).unwrap();
        let _ = tx.send(body);
        let resp = format!("HTTP/1.1 {status}\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{reply}", reply.len());
        let _ = sock.write_all(resp.as_bytes());
        let _ = sock.flush();
    });
    (port, rx)
}

#[test]
fn team_pool_release_and_answer_validate_confirm_preserve_drafts_and_guard_revisions() {
    let mut phone = agents_phone(vec![]);
    let snap: Snapshot = serde_json::from_str(r#"{"root":"C:/code/idea","pool":{
        "revision":4,"remaining":8,"volunteers":1,"compute":0,"sharing":true,"canApprove":false,
        "jobs":[
            {"id":"j1","goal":"Add metrics","stage":"Offered","canAccept":true,"canApprove":false,"canRelease":true,"canAnswer":false},
            {"id":"j2","goal":"Review diff","stage":"Accepted","canAccept":false,"canApprove":false,"canRelease":true,"canAnswer":true}
        ]
    }}"#).unwrap();
    phone.app.snap = Some(snap);
    phone.idle(0.5);
    let text = phone.shown();
    for want in ["Release task", "Send answer", "Send a text answer here. Open a draft or export a Git patch on your desktop."] {
        assert!(text.contains(want), "{want:?} missing:\n{text}");
    }

    // Blank and oversized answers keep Send answer disabled and never open the confirmation sheet.
    let send_at = phone.placed_texts().into_iter().find(|(t, _)| t == "Send answer").unwrap().1.center();
    phone.tap(send_at);
    assert!(phone.app.sheet.is_none(), "empty answer cannot send");
    phone.app.pool_answers.insert("j2".into(), "a".repeat(api::POOL_ANSWER_MAX_BYTES + 1));
    phone.idle(0.2);
    assert!(phone.shown().contains("Answer must be 24 KiB or less."));
    let send_at = phone.placed_texts().into_iter().find(|(t, _)| t == "Send answer").unwrap().1.center();
    phone.tap(send_at);
    assert!(phone.app.sheet.is_none(), "oversized answer cannot send");

    // Draft survives snapshot refreshes while editing.
    phone.app.pool_answers.insert("j2".into(), "  Looks clean and tested.  ".into());
    phone.app.snap.as_mut().unwrap().pool.as_mut().unwrap().remaining = 7;
    phone.idle(0.2);
    assert_eq!(phone.app.pool_answers.get("j2").map(String::as_str), Some("  Looks clean and tested.  "));

    // Stale revision detected before sending if the workspace updated while the sheet was open.
    let send_at = phone.placed_texts().into_iter().find(|(t, _)| t == "Send answer").unwrap().1.center();
    phone.tap(send_at);
    assert_eq!(
        phone.app.sheet,
        Some(Sheet::Pool { op: "poolAnswer", root: "C:/code/idea".into(), revision: 4, id: "j2".into(), answer: Some("Looks clean and tested.".into()) })
    );
    phone.idle(1.0);
    phone.app.snap.as_mut().unwrap().pool.as_mut().unwrap().revision = 5;
    phone.tap(Phone::spot("sheet-yes").center());
    phone.idle(0.5);
    assert!(!phone.app.busy && phone.app.toast.as_ref().is_some_and(|t| t.msg.contains("Team workspace changed")));
    assert_eq!(phone.app.pool_answers.get("j2").map(String::as_str), Some("  Looks clean and tested.  "), "draft stays after stale guard");

    // Failed poolAnswer preserves the draft; successful poolAnswer sends the trimmed answer and clears it.
    let (port, rx) = one_action_server("400 Bad Request", r#"{"error":"Team action unavailable"}"#);
    (phone.app.host, phone.app.port, phone.app.link) = ("127.0.0.1".into(), port, Some(channel()));
    let send_at = phone.placed_texts().into_iter().find(|(t, _)| t == "Send answer").unwrap().1.center();
    phone.tap(send_at);
    phone.idle(1.0);
    phone.tap(Phone::spot("sheet-yes").center());
    let sent = rx.recv_timeout(Duration::from_secs(5)).unwrap();
    assert_eq!(sent, serde_json::json!({"op":"poolAnswer","root":"C:/code/idea","revision":5,"id":"j2","answer":"Looks clean and tested."}));
    let start = std::time::Instant::now();
    while phone.app.busy && start.elapsed() < Duration::from_secs(5) {
        phone.frame(vec![]);
        std::thread::sleep(Duration::from_millis(10));
    }
    phone.idle(0.5);
    assert_eq!(phone.app.pool_answers.get("j2").map(String::as_str), Some("  Looks clean and tested.  "), "failed send keeps draft");
    assert_eq!(phone.app.toast.as_ref().map(|t| t.msg.as_str()), Some("Team action unavailable"));

    let (port, rx) = one_action_server("200 OK", r#"{"ok":true}"#);
    phone.app.port = port;
    let send_at = phone.placed_texts().into_iter().find(|(t, _)| t == "Send answer").unwrap().1.center();
    phone.tap(send_at);
    phone.idle(1.0);
    phone.tap(Phone::spot("sheet-yes").center());
    let sent = rx.recv_timeout(Duration::from_secs(5)).unwrap();
    assert_eq!(sent["op"], "poolAnswer");
    let start = std::time::Instant::now();
    while phone.app.busy && start.elapsed() < Duration::from_secs(5) {
        phone.frame(vec![]);
        std::thread::sleep(Duration::from_millis(10));
    }
    phone.idle(0.5);
    assert!(!phone.app.pool_answers.contains_key("j2"), "succeeded send clears draft");
    assert_eq!(phone.app.toast.as_ref().map(|t| t.msg.as_str()), Some("Answer sent"));

    // poolRelease sends root, revision and job id after confirmation.
    let (port, rx) = one_action_server("200 OK", r#"{"ok":true}"#);
    phone.app.port = port;
    let release_at = phone.placed_texts().into_iter().find(|(t, _)| t == "Release task").unwrap().1.center();
    phone.tap(release_at);
    assert_eq!(phone.app.sheet, Some(Sheet::Pool { op: "poolRelease", root: "C:/code/idea".into(), revision: 5, id: "j1".into(), answer: None }));
    phone.idle(1.0);
    phone.tap(Phone::spot("sheet-yes").center());
    let sent = rx.recv_timeout(Duration::from_secs(5)).unwrap();
    assert_eq!(sent, serde_json::json!({"op":"poolRelease","root":"C:/code/idea","revision":5,"id":"j1"}));
    let start = std::time::Instant::now();
    while phone.app.busy && start.elapsed() < Duration::from_secs(5) {
        phone.frame(vec![]);
        std::thread::sleep(Duration::from_millis(10));
    }
    assert_eq!(phone.app.toast.as_ref().map(|t| t.msg.as_str()), Some("Release sent"));
}

#[test]
fn team_pool_answer_uses_android_ime_and_stays_in_narrow_phone_bounds() {
    let mut phone = agents_phone(vec![]);
    phone.size = vec2(360.0, 800.0);
    ime::enable(&phone.ctx);
    let snap: Snapshot = serde_json::from_str(r#"{"root":"C:/code/idea","pool":{
        "revision":2,"remaining":5,"volunteers":1,"compute":1,"sharing":true,"canApprove":true,
        "jobs":[{"id":"j2","goal":"Review the API contract and test boundary conditions across devices","stage":"Accepted","canRelease":true,"canAnswer":true}]
    }}"#).unwrap();
    phone.app.snap = Some(snap);
    phone.idle(1.0);
    phone.ctx.memory_mut(|m| m.request_focus(Id::unique(("pool-answer", "j2"))));
    phone.idle(0.2);
    let serial = ime::serial(&phone.ctx);
    phone.keyboard(1, "Verified edge cases", 19);
    assert_eq!(phone.app.pool_answers.get("j2").map(String::as_str), Some("Verified edge cases"));
    ime::deliver(&phone.ctx, None, vec![(serial, ime::Action::Send)]);
    phone.frame(vec![]);
    phone.frame(vec![]);
    assert_eq!(
        phone.app.sheet,
        Some(Sheet::Pool { op: "poolAnswer", root: "C:/code/idea".into(), revision: 2, id: "j2".into(), answer: Some("Verified edge cases".into()) })
    );
    phone.app.sheet = None;
    phone.idle(0.5);
    for (t, r) in phone.placed_texts() {
        assert!(r.left() >= -0.5 && r.right() <= phone.size.x + 0.5 || r.top() > phone.size.y, "{t:?} runs off narrow phone: {r:?}");
    }
}

#[test]
fn agents_show_each_five_hour_and_weekly_window_with_when_it_resets() {
    let codex = agent("codex", "Codex", "Ready", vec![
        window("5h", "5-hour", Some(64.0), Some(2.0 * H + 10.0 * 60_000.0)),
        window("week", "Weekly", Some(81.0), Some(9.0 * 24.0 * H)),
    ]);
    let claude = agent("claude", "Claude Code", "Ready", vec![
        window("5h", "5-hour", Some(18.0), Some(47.0 * 60_000.0)),
        window("week", "Weekly", Some(52.0), Some(3.0 * 24.0 * H)),
        window("opus weekly", "Opus weekly", Some(70.0), None),
    ]);
    let mut phone = agents_phone(vec![codex, claude]);
    let text = phone.shown();
    for want in ["Codex", "Claude Code", "64% left", "81% left", "18% left", "52% left", "resets in 2h 10m", "resets in 47m", "resets in 9d", "Opus weekly 70% left"] {
        assert!(text.contains(want), "{want:?} missing from the Agents screen:\n{text}");
    }
    assert_eq!(text.matches("5-hour").count(), 2, "one 5-hour window per card:\n{text}");
    assert_eq!(text.matches("Weekly").count(), 2, "one weekly window per card (Opus weekly is not one):\n{text}");
    // within the week the reset reads as a weekday
    let day = usage::resets(now_ms() + 3.0 * 24.0 * H, now_ms());
    assert!(["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].iter().any(|d| day == format!("resets {d}")), "{day}");
    assert!(text.contains(&day), "{day} missing:\n{text}");
}

#[test]
fn an_unknown_window_shows_a_quiet_dash_not_nothing() {
    // an old desktop without `limits`, an agent with only a 5-hour reading and one with nothing at all
    let old = api::Agent { id: "old".into(), provider: "Codex".into(), ready: true, status: "Ready".into(), left: Some(40.0), ..Default::default() };
    let half = agent("half", "Antigravity", "Ready", vec![window("5h", "5-hour", Some(90.0), None)]);
    let none = agent("none", "Cursor", "CLI unavailable", vec![]);
    let mut phone = agents_phone(vec![old, half, none]);
    let text = phone.shown();
    assert_eq!(text.matches("5-hour").count(), 3, "every card names both windows:\n{text}");
    assert_eq!(text.matches("Weekly").count(), 3, "{text}");
    assert_eq!(text.lines().filter(|l| *l == "—").count(), 5, "two dashes for the old desktop, one for Antigravity, two for Cursor:\n{text}");
    assert!(text.contains("90% left") && text.contains("CLI unavailable") && text.contains("Cursor"), "{text}");
}

#[test]
fn the_desktop_tab_shows_the_apps_that_use_medusa() {
    let mut phone = agents_phone(vec![]);
    assert!(!phone.shown().contains("Connected apps"), "nothing connected, no empty group");
    let list = r#"{"connections":[{"app":"OpenCode","live":true,"used":true},{"app":"VS Code","live":false,"used":true},{"app":"Zed","live":false,"used":false},{"app":null}]}"#;
    phone.app.snap = Some(serde_json::from_str(list).unwrap());
    let text = phone.shown();
    for want in ["Connected apps", "OpenCode", "Connected", "VS Code", "Not open", "Zed", "Not seen yet"] {
        assert!(text.contains(want), "{want:?} missing:\n{text}");
    }
}

#[test]
fn agent_cards_keep_their_contents_while_usage_refreshes() {
    let before = vec![
        agent("codex", "Codex", "Ready", vec![window("5h", "5-hour", Some(64.0), Some(H)), window("week", "Weekly", Some(81.0), Some(30.0 * H))]),
        agent("claude", "Claude Code", "Usage unknown", vec![]),
        agent("cursor", "Cursor", "CLI unavailable", vec![]),
    ];
    let mut phone = agents_phone(before.clone());
    let settled = phone.shown();
    // the desktop starts refreshing: a probe still running reports no usage for Codex yet
    let mut during = before.clone();
    (during[0].left, during[0].limits) = (None, vec![]);
    phone.app.snap = Some(Snapshot { agents: during.clone(), refreshing: true, ..Default::default() });
    for _ in 0..30 {
        let text = phone.shown();
        assert!(text.contains("Refreshing usage…"), "{text}");
        for want in ["Codex", "Claude Code", "Cursor", "Usage unknown", "CLI unavailable", "64% left", "81% left", "64"] {
            assert!(text.lines().any(|l| l == want || l.contains(want)), "{want:?} vanished mid-refresh:\n{text}");
        }
        // every line a row showed before still shows (the refresh only changes the subtitle, "1 of 3 ready")
        for line in settled.lines().filter(|l| !l.ends_with(" ready") && !l.starts_with("resets")) {
            assert!(text.lines().any(|l| l == line), "{line:?} vanished mid-refresh:\n{text}");
        }
    }
    // once the refresh is over, the new reading shows, even if it is "unknown"
    phone.app.snap = Some(Snapshot { agents: during, refreshing: false, ..Default::default() });
    phone.idle(0.2);
    let text = phone.shown();
    assert!(!text.contains("64% left"), "{text}");
    assert!(text.contains("Ready · usage unknown"), "{text}");
}

// ---------------------------------------------------------------- a blocked run says why

#[test]
fn a_blocked_run_shows_the_desktops_reason_as_its_main_line() {
    let mut phone = Phone::paired();
    phone.size = vec2(360.0, 800.0);
    let note = "No eligible lead. Check account links, usage and run settings.";
    let mut run = run_with("blocked", &[]);
    run.note = note.into();
    let events = vec![
        api::Event { at: now_ms(), message: "Preparing run".into(), run: Some("r9".into()) },
        api::Event { at: now_ms(), message: note.into(), run: Some("r9".into()) },
    ];
    phone.app.snap = Some(Snapshot { runs: vec![run.clone()], events, ..Default::default() });
    phone.app.open_run("r9");
    phone.idle(1.5);
    let text = phone.shown();
    assert!(!text.contains("Check the desktop app"), "{text}");
    assert_eq!(text.lines().filter(|l| l.contains("No eligible lead")).count(), 1, "said once, not again in the activity:\n{text}");
    assert!(text.contains("Fix this on the desktop, then tap Resume run to try again."), "{text}");
    assert!(text.contains("Preparing run"), "the rest of the activity stays:\n{text}");
    assert!(text.contains("Resume run") && text.contains("Cancel run"), "{text}");
    // the reason reads as a sentence; a desktop that sends no note still says something useful
    run.note = "codex · quota reserve".into();
    assert_eq!(screens::run_line(&run), "Codex · quota reserve.");
    run.note = "  ".into();
    assert_eq!(screens::run_line(&run), "Blocked. The desktop app shows why.");
    run.status = "active".into();
    assert_eq!(screens::run_line(&run), status_line(&run), "only a blocked run changes its line");
    assert_eq!(screens::blocked_hint(&run), None);
}

// ---------------------------------------------------------------- outgoing screens leave promptly and smoothly

/// A piece of text as the eye sees it in one frame. `k`: how much of it shows, its alpha times the part of it
/// not cut by its clip or covered by what is painted after it (0..1). `fade`: how faded the part of it that is
/// not wiped away shows (its alpha under any see-through veils), if any of it is: a front or a container
/// covering it wipes it away as it passes, which is motion; a piece going see-through is a fade, which must be
/// gradual.
#[derive(Clone, Copy, Debug)]
struct Look {
    k: f32,
    fade: Option<f32>,
    rect: Rect,
}

type Film = std::collections::HashMap<String, Look>;

/// What can cover text painted before it: filled triangles (plain meshes, rectangles, circles) and how opaque.
enum Cover {
    Tris(Vec<[(Pos2, f32); 3]>, Rect),
    Rect(Rect, f32),
    Circle(Pos2, f32, f32),
}

impl Cover {
    /// How much of the point this covers (0..1).
    fn at(&self, q: Pos2) -> f32 {
        fn inside(q: Pos2, [a, b, c]: [Pos2; 3]) -> bool {
            let s = |p: Pos2, r: Pos2| (r - p).x * (q - p).y - (r - p).y * (q - p).x;
            let (d1, d2, d3) = (s(a, b), s(b, c), s(c, a));
            !((d1 < 0.0 || d2 < 0.0 || d3 < 0.0) && (d1 > 0.0 || d2 > 0.0 || d3 > 0.0))
        }
        match self {
            Cover::Tris(t, bounds) => {
                if !bounds.contains(q) {
                    return 0.0;
                }
                t.iter().filter(|t| inside(q, [t[0].0, t[1].0, t[2].0])).map(|t| t[0].1.min(t[1].1).min(t[2].1)).fold(0.0, f32::max)
            }
            Cover::Rect(r, a) => if r.contains(q) { *a } else { 0.0 },
            Cover::Circle(c, r, a) => if c.distance(q) <= *r { *a } else { 0.0 },
        }
    }
}

impl Phone {
    /// Runs one frame and returns how each string in it shows (the place it shows most, if drawn twice).
    fn looks(&mut self) -> Film {
        self.looks_with(vec![])
    }

    fn looks_with(&mut self, events: Vec<egui::Event>) -> Film {
        enum Item {
            Text(String, Rect, f32, Rect),
            Cover(Cover, Rect),
        }
        fn text_alpha(t: &egui::epaint::TextShape) -> f32 {
            let mut a = 0u8;
            for row in &t.galley.rows {
                for (i, v) in row.visuals.mesh.vertices.iter().enumerate() {
                    let c = match t.override_text_color {
                        Some(o) if row.visuals.glyph_vertex_range.contains(&i) => o,
                        _ if v.color == Color32::PLACEHOLDER => t.fallback_color,
                        _ => v.color,
                    };
                    a = a.max(c.a());
                }
            }
            a as f32 / 255.0 * t.opacity_factor.min(1.0)
        }
        fn walk(s: &egui::Shape, clip: Rect, out: &mut Vec<Item>) {
            match s {
                egui::Shape::Vec(v) => v.iter().for_each(|s| walk(s, clip, out)),
                egui::Shape::Text(t) => out.push(Item::Text(t.galley.text().to_string(), t.visual_bounding_rect(), text_alpha(t), clip)),
                egui::Shape::Mesh(m) if m.texture_id == egui::TextureId::default() => {
                    let v = &m.vertices;
                    let tris = m.indices.as_chunks::<3>().0.iter().map(|i| [0, 1, 2].map(|k| (v[i[k] as usize].pos, v[i[k] as usize].color.a() as f32 / 255.0))).collect();
                    out.push(Item::Cover(Cover::Tris(tris, m.calc_bounds()), clip));
                }
                egui::Shape::Rect(r) if r.fill.a() > 0 => out.push(Item::Cover(Cover::Rect(r.rect, r.fill.a() as f32 / 255.0), clip)),
                egui::Shape::Circle(c) if c.fill.a() > 0 => out.push(Item::Cover(Cover::Circle(c.center, c.radius, c.fill.a() as f32 / 255.0), clip)),
                _ => {}
            }
        }
        self.time += 1.0 / 60.0;
        let raw = egui::RawInput { screen_rect: Some(Rect::from_min_size(Pos2::ZERO, self.size)), time: Some(self.time), events, ..Default::default() };
        let mut frame = eframe::Frame::_new_kittest();
        let app = &mut self.app;
        let out = self.ctx.run_ui(raw, |ui| eframe::App::ui(app, ui, &mut frame));
        let mut items = Vec::new();
        out.shapes.iter().for_each(|c| walk(&c.shape, c.clip_rect, &mut items));
        out.drop_without_applying_deltas();
        let screen = Rect::from_min_size(Pos2::ZERO, self.size);
        let mut film = Film::new();
        for (i, item) in items.iter().enumerate() {
            let Item::Text(text, rect, alpha, clip) = item else { continue };
            if text.trim().is_empty() {
                continue;
            }
            // a grid of points over the glyphs: each is wiped (cut off or under something opaque) or shows
            // through whatever see-through veils lie over it
            let (mut sum, mut open, mut n) = (0.0, 0, 0);
            for gy in 0..3 {
                for gx in 0..5 {
                    let q = rect.min + rect.size() * vec2((gx as f32 + 0.5) / 5.0, (gy as f32 + 0.5) / 3.0);
                    n += 1;
                    if !clip.contains(q) || !screen.contains(q) {
                        continue;
                    }
                    let mut show = 1.0;
                    for later in &items[i + 1..] {
                        if let Item::Cover(c, cclip) = later
                            && cclip.contains(q)
                        {
                            let a = c.at(q);
                            if a >= 0.99 {
                                show = 0.0;
                                break;
                            }
                            show *= 1.0 - a;
                        }
                    }
                    if show > 0.0 {
                        sum += show;
                        open += 1;
                    }
                }
            }
            let look = Look { k: alpha * sum / n as f32, fade: (open > 0).then(|| alpha * sum / open as f32), rect: *rect };
            let e = film.entry(text.clone()).or_insert(look);
            if look.k > e.k || e.fade.is_none() && look.fade.is_some() {
                *e = look;
            }
        }
        film
    }

    /// Frames from the one given `first` (what starts the transition) while `busy`, as `looks` sees them; then
    /// the first frame after.
    fn film(&mut self, first: Vec<egui::Event>, busy: impl Fn(&App) -> bool) -> (Vec<Film>, Film) {
        // (a tap takes effect as the finger lifts; the transition shows from the frame after)
        let mut frames = vec![self.looks_with(first)];
        if !busy(&self.app) {
            frames = vec![self.looks()];
        }
        assert!(busy(&self.app), "it started");
        loop {
            let f = self.looks();
            if !busy(&self.app) {
                return (frames, f);
            }
            frames.push(f);
            assert!(frames.len() < 200, "the transition lands");
        }
    }

    /// A tap at `at` up to the frame before the finger lifts; returns the events of the lift.
    fn press(&mut self, at: Pos2) -> Vec<egui::Event> {
        self.frame(vec![egui::Event::PointerMoved(at), Self::button(at, true)]);
        vec![Self::button(at, false), egui::Event::PointerGone]
    }
}

/// Checks one transition's frames. The outgoing screen's words (fully shown before, not shown after):
/// - are gone by 80 % of its frames (the one curve lands slowly, the old page tiny in its button by then);
/// - never fade by more than half in one frame, and are never dropped from one frame to the next while still
///   showing more than half (a front or a container wiping them away as it passes is fine).
///
/// And whatever the last moving frame shows is still there, in the same place, once it lands.
fn leaves_cleanly(what: &str, before: &Film, frames: &[Film], after: &Film) {
    let mut outgoing: Vec<&String> = before.iter().filter(|(s, l)| l.k > 0.9 && !after.contains_key(*s)).map(|(s, _)| s).collect();
    outgoing.sort();
    assert!(!outgoing.is_empty(), "{what}: the old screen shows something the new one does not");
    assert!(frames.len() >= 4, "{what}: it moves over a few frames, not {}", frames.len());
    let late = (frames.len() as f32 * 0.8).ceil() as usize;
    let k = |f: &Film, s: &String| f.get(s).map_or(0.0, |l| l.k);
    for s in &outgoing {
        for (i, f) in frames.iter().enumerate().skip(late) {
            assert!(k(f, s) < 0.03, "{what}: {s:?} from the old screen still shows ({:.2}) in frame {i} of {}", k(f, s), frames.len());
        }
        let mut last = before[*s];
        for (i, f) in frames.iter().enumerate() {
            match f.get(*s) {
                // (a piece that shrinks to nothing, like a header button, has left by the time it is tiny)
                None => assert!(last.k * (last.rect.height() / before[*s].rect.height().max(1.0)).min(1.0) <= 0.5, "{what}: {s:?} shows ({:.2}) and is gone the next frame ({i} of {})", last.k, frames.len()),
                Some(l) => {
                    if let (Some(a), Some(b)) = (last.fade, l.fade) {
                        assert!(a - b <= 0.5, "{what}: {s:?} fades from {a:.2} to {b:.2} in one frame ({i} of {})", frames.len());
                    }
                    last = *l;
                }
            }
            if f.get(*s).is_none() {
                last = Look { k: 0.0, fade: None, rect: last.rect };
            }
        }
    }
    let end = frames.last().unwrap();
    for (s, l) in end {
        if l.k < 0.5 {
            continue;
        }
        // (a line still typing itself out, like the greeting, shows as more of itself)
        let a = after.get(s).or_else(|| after.iter().find(|(a, _)| a.starts_with(s.as_str())).map(|(_, l)| l));
        let a = a.copied().unwrap_or(Look { k: 0.0, fade: None, rect: Rect::NOTHING });
        assert!(a.k > 0.5, "{what}: {s:?} shows ({:.2}) in the last moving frame and is gone ({:.2}) once it lands", l.k, a.k);
        assert!((l.rect.left_top() - a.rect.left_top()).length() < 12.0, "{what}: {s:?} jumps from {:?} to {:?} as it lands", l.rect.center(), a.rect.center());
    }
}

#[test]
fn every_transition_takes_the_old_screen_away_in_time_and_nothing_pops_as_it_lands() {
    let busy_nav = |a: &App| a.switching();
    // tab switches, both ways (each page morphing into and out of its button)
    let mut phone = Phone::paired();
    let home = phone.looks();
    let lift = phone.press(Phone::spot("tab-desktop").center());
    let (frames, agents) = phone.film(lift, busy_nav);
    leaves_cleanly("Home to Agents", &home, &frames, &agents);
    phone.idle(1.0);
    let agents = phone.looks();
    let lift = phone.press(Phone::spot("tab-chat").center());
    let (frames, home) = phone.film(lift, busy_nav);
    leaves_cleanly("Agents to Home", &agents, &frames, &home);

    // a More row growing into its page, and the page shrinking back
    let mut phone = Phone::paired();
    phone.app.tab = Tab::Desktop;
    phone.idle(1.5);
    let more = phone.looks();
    phone.app.page = Some(Page::Settings);
    let (frames, settings) = phone.film(vec![], busy_nav);
    leaves_cleanly("More to Settings", &more, &frames, &settings);
    phone.idle(1.0);
    let settings = phone.looks();
    let (frames, more) = phone.film(Phone::key(Key::BrowserBack), busy_nav);
    leaves_cleanly("Settings back to More", &settings, &frames, &more);

    // a run out of its card, and back into it
    let mut phone = Phone::paired();
    let run = Run { id: "r7".into(), goal: "Add dark mode".into(), status: "ready".into(), ..Default::default() };
    phone.app.snap = Some(Snapshot { runs: vec![run], ..Default::default() });
    phone.idle(1.5);
    let card = phone.app.anchors.get(&Anchor::Run("r7".into())).expect("Home shows the run's card").shape;
    let home = phone.looks();
    let lift = phone.press(card.rect.center());
    let (frames, run) = phone.film(lift, busy_nav);
    leaves_cleanly("card to run", &home, &frames, &run);
    phone.idle(1.0);
    let run = phone.looks();
    let (frames, home) = phone.film(Phone::key(Key::BrowserBack), busy_nav);
    leaves_cleanly("run back into its card", &run, &frames, &home);

    // Home growing out of the pairing tile once paired
    let mut phone = Phone::unpaired();
    phone.idle(1.5);
    phone.app.pair_to = Some(api::pair_target("192.168.1.20", "47821", "K7MW3P").unwrap());
    let now = phone.time;
    phone.app.on_pair(&phone.ctx.clone(), Ok("new-token".into()), now);
    phone.app.link = None; // no real desktop here
    let mut paired = phone.looks();
    while phone.app.root_nav.as_ref().is_none_or(|n| n.top != Root::Main) {
        paired = phone.looks();
    }
    let (frames, home) = phone.film(vec![], |a| a.root_nav.is_some());
    leaves_cleanly("paired to Home", &paired, &frames, &home);

    // a sheet sliding away
    let mut phone = Phone::paired();
    phone.app.open_sheet(Sheet::Cancel("r1".into()));
    phone.idle(1.0);
    let sheet = phone.looks();
    let lift = phone.press(Phone::spot("sheet-no").center());
    let (frames, home) = phone.film(lift, |a| a.sheet_last.is_some() && !a.sheet_m.settled_at(0.0));
    leaves_cleanly("the sheet closing", &sheet, &frames, &home);

    // the scanner shrinking back into its tile
    let (mut phone, _cam) = Phone::scanning(false, scanner::CamState::NoCamera);
    phone.idle(1.0);
    let scanner = phone.looks();
    let (frames, pair) = phone.film(Phone::key(Key::BrowserBack), |a| a.scan_last.is_some());
    leaves_cleanly("the scanner closing", &scanner, &frames, &pair);
}

#[test]
fn the_medusa_mark_paints_in_neutral_colours_only() {
    // the mark is monochrome everywhere, like the launcher icon
    let ctx = egui::Context::default();
    let screen = Rect::from_min_size(Pos2::ZERO, vec2(400.0, 800.0));
    let geo = morph::ScanMorph { tile: Rect::from_center_size(pos2(200.0, 200.0), vec2(96.0, 96.0)), vf: scanner::viewfinder(screen, 0.0), screen };
    let raw = egui::RawInput { screen_rect: Some(screen), ..Default::default() };
    let out = ctx.run_ui(raw, |ui| {
        let p = ui.painter();
        for t in [0.3, 0.7, 1.0] {
            paint::mark(p, Rect::from_center_size(pos2(200.0, 400.0), vec2(80.0, 80.0)), t, 1.6, 1.0);
        }
        paint::mark(p, Rect::from_center_size(pos2(100.0, 400.0), vec2(40.0, 40.0)), 1.0, 1.2, 0.5);
        paint::avatar(p, pos2(60.0, 60.0), 22.0);
        // the pairing tile's mark on its way to the finder squares and the QR
        for t in [0.0, 0.2, 0.4, 0.6, 0.8] {
            geo.paint_mark(p, t, morph::Look { ok: 0.0, mark: 1.0 });
        }
    });
    let (shapes, ppp) = (out.shapes.clone(), out.pixels_per_point);
    out.drop_without_applying_deltas();
    let mut vertices = 0;
    for prim in ctx.tessellate(shapes, ppp) {
        if let egui::epaint::Primitive::Mesh(m) = prim.primitive {
            for v in &m.vertices {
                let [r, g, b, _] = v.color.to_array();
                let spread = r.max(g).max(b) - r.min(g).min(b);
                assert!(spread <= 2, "the mark paints {:?}, which has a hue", v.color);
                vertices += 1;
            }
        }
    }
    assert!(vertices > 100, "it painted the marks: {vertices} vertices");
}

// ---------------------------------------------------------------- UX polish: flat colour, plain words, feel fast

/// Every resting screen of the paired app, set up directly (no taps), with what makes each one look its fullest.
fn resting_screens() -> Vec<(&'static str, Phone)> {
    let snap = || Snapshot {
        runs: vec![
            Run { id: "r1".into(), goal: "Add dark mode".into(), status: "active".into(), tasks: vec![task("accepted"), task("running"), task("reviewing"), task("queued")], ..Default::default() },
            Run { id: "r2".into(), goal: "Fix login".into(), status: "ready".into(), tasks: vec![task("accepted")], ..Default::default() },
        ],
        agents: vec![agent("codex", "Codex", "Ready", vec![window("5h", "5-hour", Some(64.0), Some(H)), window("week", "Weekly", Some(8.0), Some(30.0 * H))])],
        events: vec![api::Event { at: now_ms(), message: "Codex started".into(), run: Some("r1".into()) }],
        ..Default::default()
    };
    let mut out = vec![];
    let mut add = |name: &'static str, set: &dyn Fn(&mut App)| {
        let mut phone = Phone::paired();
        phone.app.snap = Some(snap());
        set(&mut phone.app);
        phone.idle(1.5);
        out.push((name, phone));
    };
    add("home", &|_| {});
    add("home typing", &|a| (a.goal, a.focus) = ("Add a dark theme".into(), true));
    add("home sending", &|a| a.pending = Some("Add a dark theme".into()));
    add("run working", &|a| a.run = Some("r1".into()));
    add("run ready", &|a| a.run = Some("r2".into()));
    add("tasks", &|a| a.tab = Tab::Tasks);
    add("search", &|a| (a.tab, a.search) = (Tab::Tasks, Some("dark".into())));
    add("outputs", &|a| a.tab = Tab::Outputs);
    add("desktop", &|a| a.tab = Tab::Desktop);
    for p in [Page::Runs, Page::Activity, Page::History, Page::Stones, Page::Settings, Page::About] {
        add("page", &move |a| (a.tab, a.page) = (Tab::Desktop, Some(p)));
    }
    add("drawer", &|a| a.drawer = true);
    add("cancel sheet", &|a| (a.run, a.sheet) = (Some("r1".into()), Some(Sheet::Cancel("r1".into()))));
    add("merge sheet", &|a| (a.run, a.sheet) = (Some("r2".into()), Some(Sheet::Merge("r2".into()))));
    add("starters sheet", &|a| a.sheet = Some(Sheet::Prompts));
    add("connecting", &|a| (a.snap, a.conn, a.tab) = (None, Conn::Connecting, Tab::Desktop));
    add("offline", &|a| (a.snap, a.conn, a.tab) = (None, Conn::Down("gone".into()), Tab::Desktop));
    add("connection lost", &|a| a.conn = Conn::Down("gone".into()));
    out
}

#[test]
fn resting_screens_paint_in_flat_medusa_colours() {
    // Only transitions and the pair screen's field sample the sweep. Resting screens use flat fills.
    for (name, mut phone) in resting_screens() {
        paint::GRADIENT.with(|g| g.set(0));
        phone.idle(0.5);
        let n = paint::GRADIENT.with(|g| g.get());
        assert_eq!(n, 0, "{name}: {n} gradient colours painted at rest");
    }
}

#[test]
fn buttons_say_what_pressing_them_does() {
    let mut phone = Phone::paired();
    phone.app.snap = Some(Snapshot { runs: vec![Run { id: "r2".into(), goal: "Fix login".into(), status: "ready".into(), ..Default::default() }], ..Default::default() });
    phone.app.run = Some("r2".into());
    phone.idle(1.5);
    let text = phone.shown();
    assert!(text.contains("Merge run") && text.contains("Cancel run"), "{text}");
    phone.app.sheet = Some(Sheet::Merge("r2".into()));
    phone.idle(1.0);
    let text = phone.shown();
    assert!(text.contains("Merge run") && text.contains("Not now"), "the sheet's answer names the act:\n{text}");
    phone.app.sheet = None;
    // while an action is on its way, its own button says what is happening, and only for its own run
    let mut phone = Phone::paired();
    phone.app.snap = Some(Snapshot { runs: vec![Run { id: "r1".into(), goal: "Add dark mode".into(), status: "active".into(), ..Default::default() }], ..Default::default() });
    phone.app.run = Some("r1".into());
    phone.idle(1.5);
    let text = phone.shown();
    assert!(text.contains("Pause run") && !text.contains("Pausing run"), "{text}");
    (phone.app.busy, phone.app.last_op, phone.app.last_run) = (true, "pause".into(), "r1".into());
    let text = phone.shown();
    assert!(text.contains("Pausing run") && !text.contains("Pause run\n"), "{text}");
    phone.app.last_run = "r7".into();
    assert!(!phone.shown().contains("Pausing run"), "another run's action does not relabel this run's button");
    // offline: Reconnect, not Retry or Try again
    phone.app.busy = false;
    (phone.app.snap, phone.app.conn, phone.app.tab) = (None, Conn::Down("gone".into()), Tab::Desktop);
    phone.idle(1.0);
    let text = phone.shown();
    assert!(text.contains("Reconnect") && !text.contains("Retry") && !text.contains("Try again"), "{text}");
    // the pair screen's main button names what it opens
    let mut phone = Phone::unpaired();
    phone.idle(1.5);
    assert!(phone.shown().contains("Scan QR code"));
}

#[test]
fn a_fast_connection_shows_no_loading_and_a_slow_one_a_still_skeleton() {
    let mut phone = Phone::paired();
    phone.app.tab = Tab::Desktop;
    phone.idle(1.0);
    // the link starts over (Settings saved a new address, say): for 300 ms nothing says loading
    let ctx = phone.ctx.clone();
    phone.app.connect(&ctx);
    phone.app.link = None; // no real desktop here
    phone.app.conn_at = phone.time;
    phone.frame(vec![]);
    let text = phone.shown();
    assert!(!text.contains("Connecting to your desktop"), "nothing for a fast load:\n{text}");
    // a snapshot that comes in time: the screen simply fills in, never having shown a loader
    phone.idle(0.1);
    assert!(!phone.shown().contains("Connecting"), "still nothing at 100 ms");
    phone.idle(0.3);
    let text = phone.shown();
    assert!(text.contains("Desktop") && text.contains("Connecting to your desktop…"), "then it says what is happening:\n{text}");
    // the skeleton stands still (no shimmer, no spinner), so a slow desktop does not keep the phone awake
    let (frames, delay) = phone.sleep(3.0);
    assert!(delay >= Duration::from_secs(1) && frames <= 3, "{frames} frames, then {delay:?}");
}

#[test]
fn a_sent_goal_shows_at_once_as_the_users_message_and_becomes_its_run() {
    let mut phone = Phone::paired();
    phone.app.snap = Some(Snapshot { runs: vec![Run { id: "r1".into(), goal: "Older".into(), status: "merged".into(), ..Default::default() }], ..Default::default() });
    phone.app.goal = "Add a dark theme".into();
    phone.idle(0.5);
    // (no link: nothing goes out over the network, and results come in as the action's would)
    let ctx = phone.ctx.clone();
    phone.app.start(&ctx);
    let text = phone.shown();
    // before the desktop says anything: the goal is the user's message, and the composer is free
    assert!(text.contains("Add a dark theme") && text.contains("Starting the run on your desktop…"), "{text}");
    assert_eq!(phone.app.goal, "");
    let bubble = Phone::spot("goal-bubble");
    // the run arrives: Home becomes it where it stands, the message staying put (no transition)
    let mut snap = phone.app.snap.clone().unwrap();
    snap.runs.insert(0, Run { id: "r2".into(), goal: "Add a dark theme".into(), status: "active".into(), ..Default::default() });
    phone.app.actions.0.send(Msg::Live(Box::new(snap))).unwrap();
    phone.frame(vec![]);
    assert_eq!(phone.app.run.as_deref(), Some("r2"));
    assert!(phone.app.nav.is_none() && phone.app.pending.is_none(), "no screen change plays");
    phone.frame(vec![]);
    let moved = Phone::spot("goal-bubble").center() - bubble.center();
    assert!(moved.length() < 2.0, "the goal stays where it was: moved {moved:?}");
    // a start the desktop refuses gives the goal back to the composer
    let mut phone = Phone::paired();
    phone.app.goal = "Add a dark theme".into();
    phone.app.last_op = "start".into();
    let ctx = phone.ctx.clone();
    phone.app.start(&ctx);
    phone.frame(vec![]);
    phone.app.actions.0.send(Msg::Done("start".into(), Err("The desktop said no".into()))).unwrap();
    phone.idle(0.2);
    assert_eq!(phone.app.goal, "Add a dark theme");
    assert!(phone.app.pending.is_none() && phone.app.await_new.is_none());
    assert!(phone.shown().contains("The desktop said no"));
}

#[test]
fn nothing_moves_while_the_app_is_in_the_background() {
    // the pair screen's field is the one loop that runs on a resting screen: not while nobody can see it
    let mut phone = Phone::unpaired();
    phone.idle(2.0);
    let (_, delay) = phone.sleep(2.0);
    assert!(delay <= Duration::from_millis(60), "in front, the field turns: {delay:?}");
    HIDDEN.with(|h| h.set(true));
    let (frames, delay) = phone.sleep(10.0);
    HIDDEN.with(|h| h.set(false));
    assert!(delay >= Duration::from_secs(10) && frames <= 2, "{frames} frames in 10 s in the background, then {delay:?}");
    // and a working run's live status rests too
    let mut phone = Phone::paired();
    phone.app.snap = Some(Snapshot { runs: vec![Run { id: "r1".into(), status: "active".into(), tasks: vec![task("running")], ..Default::default() }], ..Default::default() });
    phone.app.run = Some("r1".into());
    phone.idle(1.5);
    HIDDEN.with(|h| h.set(true));
    let (frames, _) = phone.sleep(10.0);
    HIDDEN.with(|h| h.set(false));
    assert!(frames <= 2, "{frames} frames in 10 s");
    // back in front, it carries on
    let (_, delay) = phone.sleep(1.0);
    assert!(delay <= Duration::from_millis(100), "{delay:?}");
}

#[test]
fn reduced_motion_holds_the_pair_field_still() {
    let mut phone = Phone::unpaired();
    phone.idle(2.0);
    motion::reduce_here(true);
    let (frames, delay) = phone.sleep(4.0);
    motion::reduce_here(false);
    assert!(delay >= Duration::from_secs(1) && frames <= 4, "{frames} frames, then {delay:?}");
}

// ---------------------------------------------------------------- the shell: header, tabs, overview, checklist

/// A step of a plan, as a desktop with the checklist fields sends it.
fn step(id: &str, title: &str, status: &str) -> Task {
    Task { id: id.into(), title: title.into(), status: status.into(), agent: Some("Codex".into()), ..Default::default() }
}

/// A project with a run in every state the overview sorts: a working run with a seven-step plan (three done, one
/// running, one under review, two queued), a blocked one, one ready to merge with results, a merged and a cancelled one.
fn project() -> Snapshot {
    let mut s1 = step("t1", "Theme tokens for dark", "accepted");
    s1.result = Some("Added 14 dark tokens".into());
    let mut s2 = step("t2", "Read the system setting", "accepted");
    s2.result = Some("Follows the system theme".into());
    let mut s3 = step("t3", "Settings toggle", "accepted");
    s3.result = Some("Toggle in Settings".into());
    let mut s4 = step("t4", "Switch themes without a reload", "running");
    s4.step = Some("Wiring the toggle to the theme store".into());
    let mut s5 = step("t5", "Review contrast", "reviewing");
    (s5.step, s5.agent) = (Some("Checking contrast on every screen".into()), Some("Claude Code".into()));
    let dark = Run {
        id: "r1".into(),
        goal: "Add a dark theme".into(),
        status: "active".into(),
        branch: "medusa/dark-theme".into(),
        lead: "Claude Code · opus · low".into(),
        created: 3_000.0,
        tasks: vec![s1, s2, s3, s4, s5, step("t6", "Screenshot tests", "queued"), step("t7", "Document the tokens", "queued")],
        ..Default::default()
    };
    let mut b = step("b1", "Switch to the new flow", "blocked");
    b.reason = Some("No agent with usage left".into());
    let blocked = Run { id: "r3".into(), goal: "Upgrade the API client".into(), status: "blocked".into(), created: 2_000.0, tasks: vec![b], ..Default::default() };
    let mut l = step("l1", "Find the race", "accepted");
    l.result = Some("The cookie was read too early".into());
    let ready = Run { id: "r2".into(), goal: "Fix the flaky login test".into(), status: "ready".into(), branch: "medusa/login-flake".into(), created: 1_000.0, tasks: vec![l], ..Default::default() };
    let merged = Run { id: "r4".into(), goal: "Write a README".into(), status: "merged".into(), created: 500.0, ..Default::default() };
    let cancelled = Run { id: "r5".into(), goal: "Try a new font".into(), status: "cancelled".into(), created: 400.0, ..Default::default() };
    Snapshot { root: "C:/code/idea".into(), runs: vec![dark, blocked, ready, merged, cancelled], ..Default::default() }
}

fn with_project() -> Phone {
    let mut phone = Phone::paired();
    phone.app.snap = Some(project());
    phone.idle(1.0);
    phone
}

#[test]
fn the_chat_header_names_the_project_and_says_what_is_happening() {
    let mut phone = with_project();
    let text = phone.shown();
    assert!(text.contains("idea\n") && text.contains("1 run working"), "Home: the project and how many runs work:\n{text}");
    for spot in ["header-left", "header-project", "avatar"] {
        assert!(Phone::spot(spot).is_positive(), "{spot} is in the header");
    }
    phone.app.open_run("r1");
    phone.idle(1.0);
    assert!(phone.shown().contains("3 of 7 done"), "in a run, its progress");
    assert!(Phone::spot("compose").is_positive(), "a run's header has New run");
    phone.app.open_run("r2");
    phone.idle(1.0);
    assert!(phone.shown().contains("Ready to merge"));
    // the link's state wins over the run's
    phone.app.conn = Conn::Down("gone".into());
    phone.idle(0.5);
    assert!(phone.shown().contains("Offline"));
    phone.app.conn = Conn::Live;
    phone.app.snap.as_mut().unwrap().runs.retain(|r| r.status != "active");
    phone.app.run = None;
    phone.idle(1.0);
    assert!(phone.shown().contains("Idle"), "nothing working");
    // the project's capsule opens its overview, the avatar the desktop
    phone.tap(Phone::spot("header-project").center());
    assert_eq!(phone.app.tab, Tab::Tasks);
    phone.idle(1.0);
    phone.app.go_tab(Tab::Chat);
    phone.idle(1.0);
    phone.tap(Phone::spot("avatar").center());
    assert_eq!(phone.app.tab, Tab::Desktop);
}

#[test]
fn the_tab_bar_holds_chat_tasks_outputs_and_the_desktop() {
    let mut phone = with_project();
    for (spot, tab, screen) in [("tab-tasks", Tab::Tasks, Screen::Tasks), ("tab-outputs", Tab::Outputs, Screen::Outputs), ("tab-desktop", Tab::Desktop, Screen::Desktop), ("tab-chat", Tab::Chat, Screen::Home)] {
        phone.tap(Phone::spot(spot).center());
        assert_eq!(phone.app.tab, tab, "{spot}");
        phone.idle(1.0);
        assert_eq!(phone.app.shown, screen);
        let text = phone.shown();
        let composer = ["Ask Medusa to build something", "What should Medusa build?", "Build something"].iter().any(|h| text.contains(h));
        assert_eq!(composer, screen.has_composer(), "{spot}: the composer shows on the chat and the overview only");
    }
    assert!(Phone::spot("tab-desktop").left() > Phone::spot("tab-outputs").right() + 4.0, "the desktop's button stands apart, at the end");
    // the chat's tab on an open run goes back to the chat's start
    phone.app.open_run("r1");
    phone.idle(1.0);
    phone.tap(Phone::spot("tab-chat").center());
    assert!(phone.app.run.is_none());
}

#[test]
fn the_overview_shows_what_needs_you_every_run_what_was_made_and_the_rest() {
    let snap = project();
    let ids: Vec<&str> = screens::important_runs(&snap).iter().map(|r| r.id.as_str()).collect();
    assert_eq!(ids, ["r3", "r2", "r1"], "blocked, then ready, then working; nothing finished");
    let made: Vec<&str> = screens::made_runs(&snap).iter().map(|r| r.id.as_str()).collect();
    assert_eq!(made, ["r2", "r1", "r4"], "ready first, then anything with results or merged; never a cancelled run");

    let mut phone = with_project();
    phone.app.go_tab(Tab::Tasks);
    phone.idle(1.0);
    let text = phone.shown();
    for want in ["Important · 3", "All runs", "Made here", "Agents & usage", "Settings", "History", "Blocked", "Ready", "Working", "Wiring the toggle to the theme store"] {
        assert!(text.contains(want), "{want:?} on the overview:\n{text}");
    }
    assert!(!text.contains("Try a new font"), "a cancelled run is neither important nor made");
    assert!(text.contains("The cookie was read too early"), "a result shows on its card");
    // Important folds away and back
    phone.tap(Phone::spot("important").center());
    phone.idle(0.6);
    assert!(!phone.app.important_open && !phone.shown().contains("Upgrade the API client"), "folded");
    phone.tap(Phone::spot("important").center());
    phone.idle(0.6);
    assert!(phone.shown().contains("Upgrade the API client"), "open again");
    // every run, one level in; Back comes out
    phone.tap(Phone::spot("all-runs").center());
    assert_eq!((phone.app.tab, phone.app.page), (Tab::Tasks, Some(Page::Runs)));
    phone.idle(1.0);
    assert!(phone.shown().contains("3 of 7 done"), "the runs list shows each run's progress");
    phone.back();
    assert_eq!((phone.app.tab, phone.app.page), (Tab::Tasks, None));
    phone.idle(1.0);
    phone.tap(Phone::spot("row-agents").center());
    assert_eq!(phone.app.tab, Tab::Desktop, "agents and usage live on the desktop's tab");
}

#[test]
fn a_run_opened_from_the_overview_grows_out_of_its_row_and_back_returns_there() {
    let mut phone = with_project();
    phone.app.go_tab(Tab::Tasks);
    phone.idle(1.0);
    let row = phone.app.anchors.get(&Anchor::Run("r3".into())).expect("the blocked run's row").shape.rect;
    phone.tap(row.center());
    assert_eq!((phone.app.tab, phone.app.run.as_deref()), (Tab::Chat, Some("r3")));
    phone.frame(vec![]);
    assert!(phone.app.nav.is_some() && phone.app.tabs.is_empty(), "it grows out of its row, not out of a tab button");
    phone.idle(1.0);
    phone.back();
    assert_eq!((phone.app.tab, phone.app.run.as_deref()), (Tab::Tasks, None), "Back goes to the overview it came from");
    phone.frame(vec![]);
    assert!(phone.app.nav.is_some() && phone.app.tabs.is_empty(), "and shrinks back into its row");
    phone.idle(1.0);
    phone.back();
    assert_eq!(phone.app.tab, Tab::Chat, "then to the chat, as any tab");
}

#[test]
fn the_checklist_marks_every_step_and_sums_up_the_progress() {
    let mut phone = with_project();
    phone.app.open_run("r1");
    phone.idle(1.5);
    let text = phone.shown();
    for want in ["Plan", "3 of 7 done", "Added 14 dark tokens", "Wiring the toggle to the theme store", "Reviewing · Checking contrast on every screen", "Codex", "Claude Code", "Document the tokens"] {
        assert!(text.contains(want), "{want:?} in the run's chat:\n{text}");
    }
    assert!(text.contains("Branch: ") && text.contains("medusa/dark-theme"), "the reply lists the branch with a bold label");
    assert!(text.contains("Lead: ") && text.contains("Claude Code · opus · low") && text.contains("Workers: "), "the lead apart from the workers");
    // a blocked step says why, in the desktop's words
    phone.app.open_run("r3");
    phone.idle(1.5);
    let text = phone.shown();
    assert!(text.contains("Blocked · No agent with usage left") && text.contains("0 of 1 done"), "{text}");
    // the desktop's own count wins when it sends one
    phone.app.snap.as_mut().unwrap().runs[0].progress = Some(api::Progress { done: 4, total: 7 });
    phone.app.open_run("r1");
    phone.idle(1.0);
    assert!(phone.shown().contains("4 of 7 done"));
}

#[test]
fn a_step_ticks_off_live_when_the_desktop_says_it_is_done() {
    let mut phone = with_project();
    screens::TICKED.with(|t| t.borrow_mut().clear());
    phone.app.open_run("r1");
    phone.idle(1.5);
    assert!(screens::TICKED.with(|t| t.borrow().is_empty()), "steps already done when the run opens do not tick again");
    // the desktop's next snapshot: the running step is accepted
    let mut snap = project();
    let t = &mut snap.runs[0].tasks[3];
    (t.status, t.result, t.step) = ("accepted".into(), Some("Themes switch at once".into()), None);
    phone.app.snap = Some(snap.clone());
    let delay = phone.frame(vec![]);
    assert_eq!(screens::TICKED.with(|t| t.borrow().clone()), ["t4"], "it ticks off as it arrives");
    assert_eq!(delay, Duration::ZERO, "and its tick draws in over the next frames");
    phone.idle(0.6);
    let text = phone.shown();
    assert!(text.contains("4 of 7 done") && text.contains("Themes switch at once"), "the header and the summary move on, the result shows:\n{text}");
    // with reduced motion the tick is simply there
    motion::reduce_here(true);
    snap.runs[0].tasks[4].status = "accepted".into();
    phone.app.snap = Some(snap);
    let delay = phone.frame(vec![]);
    assert_eq!(screens::TICKED.with(|t| t.borrow().len()), 2);
    assert!(delay > Duration::ZERO, "nothing animates");
    assert!(phone.shown().contains("5 of 7 done"));
    motion::reduce_here(false);
}

#[test]
fn the_replys_link_opens_its_step_in_the_checklist() {
    let mut phone = with_project();
    phone.size = vec2(400.0, 1400.0); // the whole chat in view (it opens scrolled to its end)
    phone.app.open_run("r1");
    phone.idle(1.5);
    let text = phone.shown();
    assert!(text.contains("Now on Switch themes without a reload."), "the step it is on, in the reply:\n{text}");
    phone.tap(Phone::spot("task-link").center());
    let focus = phone.app.task_focus.clone().map(|(r, t, _)| (r, t));
    assert_eq!(focus, Some(("r1".to_string(), "t4".to_string())));
}

#[test]
fn searching_the_runs_filters_them_as_you_type() {
    let r = &project().runs[0];
    assert!(screens::matches_query(r, "DARK theme") && screens::matches_query(r, "contrast") && screens::matches_query(r, "medusa/dark"));
    assert!(!screens::matches_query(r, "dark login"), "every word has to match");
    assert!(screens::matches_query(r, "  "), "nothing typed matches everything");

    let mut phone = with_project();
    phone.app.go_tab(Tab::Tasks);
    phone.idle(1.0);
    phone.tap(Phone::spot("search").center());
    assert_eq!(phone.app.search.as_deref(), Some(""));
    phone.idle(0.3);
    phone.frame(vec![egui::Event::Text("login".into())]);
    assert_eq!(phone.app.search.as_deref(), Some("login"), "typed into the header's search field");
    phone.idle(0.3);
    let text = phone.shown();
    assert!(text.contains("Fix the flaky login test") && !text.contains("Add a dark theme") && text.contains("1 of 5 runs"), "{text}");
    phone.app.search = Some("nothing like this".into());
    phone.idle(0.3);
    assert!(phone.shown().contains("No runs match"));
    phone.back();
    assert!(phone.app.search.is_none() && phone.app.tab == Tab::Tasks, "Back closes the search first");
}

#[test]
fn plus_attaches_files_and_the_mic_types_what_the_desktop_hears() {
    // (one test: both inboxes are process-wide, as Android's callbacks are)
    let mut phone = Phone::paired();
    phone.idle(0.5);
    phone.tap(Phone::spot("plus").center());
    phone.idle(1.0);
    phone.tap(Phone::spot("attach").center());
    assert!(phone.app.sheet.is_none(), "Attach a file closes the sheet for Android's picker");
    android::picked(android::Picked { name: "spec.pdf".into(), data: Ok(b"%PDF".to_vec()) });
    android::picked(android::Picked { name: "huge.mov".into(), data: Err("is over 10 MB".into()) });
    phone.idle(0.3);
    assert_eq!(phone.app.files.len(), 1);
    assert!(phone.shown().contains("spec.pdf") && phone.shown().contains("huge.mov is over 10 MB"), "the file shows, the refusal says why");
    phone.tap(Phone::spot("file-0").center());
    assert!(phone.app.files.is_empty(), "× takes it off");
    // a file alone can be sent, and goes with the goal, which says to look at it
    android::picked(android::Picked { name: "notes.txt".into(), data: Ok(b"hi".to_vec()) });
    phone.idle(0.3);
    phone.tap(Phone::spot("send").center());
    assert_eq!(phone.app.pending.as_deref(), Some("Look at the attached files."));
    assert!(phone.app.files.is_empty(), "the files went with it");
    phone.app.actions.0.send(Msg::Done("start".into(), Ok(None))).unwrap();
    phone.idle(0.5);
    // the mic records until tapped again; the desktop writes it down and the words follow what is there
    let server = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    phone.app.port = server.local_addr().unwrap().port().to_string();
    let desktop = std::thread::spawn(move || {
        use std::io::{BufRead, BufReader, Read, Write};
        let (mut sock, _) = server.accept().unwrap();
        let mut r = BufReader::new(sock.try_clone().unwrap());
        let (mut head, mut line) = (String::new(), String::new());
        while r.read_line(&mut line).unwrap() > 2 {
            head.push_str(&line);
            line.clear();
        }
        let len: usize = head.lines().find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length: ").map(|n| n.trim().parse().unwrap())).unwrap();
        let mut body = vec![0; len];
        r.read_exact(&mut body).unwrap();
        let reply = r#"{"text":"the login bug"}"#;
        write!(sock, "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\n\r\n{reply}", reply.len()).unwrap();
        (head, body)
    });
    phone.app.goal = "Fix".into();
    phone.tap(Phone::spot("mic").center());
    assert!(phone.app.listening && phone.shown().contains("Listening"), "the first tap starts listening");
    phone.tap(Phone::spot("mic").center());
    assert!(!phone.app.listening, "the second stops it");
    android::heard(Ok(vec![1, 0, 2, 0])); // the activity hands over the recording
    phone.frame(vec![]);
    assert!(phone.app.writing, "the desktop is writing it down");
    let (head, body) = desktop.join().unwrap();
    assert!(head.starts_with("POST /api/hear ") && head.contains("Bearer t"), "{head}");
    assert_eq!(body, [1, 0, 2, 0], "the recording goes as it is");
    for _ in 0..200 {
        phone.idle(0.05);
        if !phone.app.writing {
            break;
        }
    }
    assert_eq!(phone.app.goal, "Fix the login bug");
    assert!(phone.ctx.memory(|m| m.has_focus(Id::unique(COMPOSER))), "and the composer takes the focus to finish it");
    // no microphone: why, and the mic is ready again
    phone.tap(Phone::spot("mic").center());
    android::heard(Err("Allow the microphone in Settings to use voice typing".into()));
    phone.idle(0.3);
    assert!(!phone.app.listening && phone.shown().contains("Allow the microphone"));
}

#[test]
fn the_approvals_beside_plus_pick_a_level_the_desktop_keeps() {
    let mut phone = Phone::paired();
    phone.idle(0.5);
    assert_eq!(phone.app.access(), "auto", "an older desktop sends no level: Approve for me");
    phone.tap(Phone::spot("access").center());
    phone.idle(1.0);
    assert_eq!(phone.app.sheet, Some(Sheet::Access));
    let text = phone.shown();
    for name in ["Approvals", "Ask for approval", "Approve for me", "Full access", "Internet and any file"] {
        assert!(text.contains(name), "{name}:\n{text}");
    }
    // Full access is only turned on at the PC: the phone says so and sends nothing
    phone.tap(Phone::spot("access-full").center());
    assert!(phone.app.sheet.is_none(), "a pick closes the sheet");
    assert_eq!(phone.app.access(), "auto");
    phone.idle(0.3);
    assert!(phone.shown().contains("Turn on Full access on your PC"), "{}", phone.shown());
    assert_eq!(phone.app.in_flight, 0, "nothing was sent");
    phone.tap(Phone::spot("access").center());
    phone.idle(1.0);
    phone.tap(Phone::spot("access-ask").center());
    assert_eq!(phone.app.access(), "ask", "the button changes at once");
    phone.idle(0.5);
    // the composer still takes taps right of the button: it is not over the text
    phone.tap(Phone::spot("access").right_center() + vec2(12.0, 0.0));
    assert!(phone.app.sheet.is_none());
}

#[test]
fn thinking_power_in_the_plus_sheet_picks_a_level_the_desktop_keeps() {
    let mut phone = Phone::paired();
    phone.app.link = Some(channel());
    phone.idle(0.5);
    assert_eq!(phone.app.power(), "high", "an older desktop sends no level: High");
    phone.tap(Phone::spot("plus").center());
    phone.idle(1.0);
    assert!(phone.shown().contains("Thinking power · High"), "the row says the level it is at");
    phone.tap(Phone::spot("add-power").center());
    assert_eq!(phone.app.sheet, Some(Sheet::Power));
    phone.idle(1.0);
    let text = phone.shown();
    for name in ["Low", "Medium", "Max", "light, cheap workers", "The strongest models"] {
        assert!(text.contains(name), "{name}:\n{text}");
    }
    phone.tap(Phone::spot("power-low").center());
    assert!(phone.app.sheet.is_none(), "a pick closes the sheet");
    assert_eq!((phone.app.power(), phone.app.last_op.as_str()), ("low", "power"), "the level changes at once and goes to the desktop");
    // an unknown level from the desktop reads as High rather than as nothing picked
    phone.app.snap.as_mut().unwrap().power = "ultra".into();
    assert_eq!(phone.app.power(), "high");
}

#[test]
fn base64_matches_the_standard_both_ways() {
    assert_eq!([crate::base64::encode(b""), crate::base64::encode(b"M"), crate::base64::encode(b"Ma"), crate::base64::encode(b"Man"), crate::base64::encode(&[255, 0, 254, 1])], ["", "TQ==", "TWE=", "TWFu", "/wD+AQ=="]);
    for bytes in [&b""[..], b"M", b"Ma", b"Man", &[255, 0, 254, 1]] {
        assert_eq!(crate::base64::decode(&crate::base64::encode(bytes)).as_deref(), Some(bytes));
    }
    assert_eq!([crate::base64::decode("TQ="), crate::base64::decode("T Q=")], [None, None], "not whole, not base64");
}

#[test]
fn the_search_results_grow_out_of_the_search_button_and_shrink_back_into_it() {
    // they used to cut in on the frame after the tap, the header's field and all
    let mut phone = with_project();
    phone.app.go_tab(Tab::Tasks);
    phone.idle(1.0);
    let button = Phone::spot("search");
    phone.tap(button.center());
    assert_eq!(phone.app.screen(), Screen::Search);
    phone.frame(vec![]);
    let n = phone.app.nav.as_ref().expect("the results grow in");
    assert_eq!((&n.base, &n.top), (&Screen::Tasks, &Screen::Search));
    let g = phone.app.last_grow.expect("as a container");
    assert!(rect_gap(g.at(0.0).rect, button) < 4.0, "out of the search button: {:?} vs {button:?}", g.at(0.0).rect);
    phone.idle(1.0);
    assert!(phone.app.nav.is_none() && phone.app.shown == Screen::Search);
    let field = Phone::spot("search-field");
    assert!(field.width() > button.width() * 3.0, "the field has slid out of the button's side");

    phone.app.search = Some("login".into());
    phone.idle(0.2);
    phone.back();
    assert_eq!(phone.app.screen(), Screen::Tasks);
    phone.frame(vec![]);
    let n = phone.app.nav.as_ref().expect("the results shrink back");
    assert_eq!((&n.top, n.drive.target()), (&Screen::Search, 0.0));
    let g = phone.app.last_grow.expect("as a container");
    assert!(rect_gap(g.at(0.0).rect, Phone::spot("search")) < 4.0, "back into the button");
    // shrinking, the results keep the words searched (not every run, as an empty query would show)
    let text = phone.shown();
    assert!(text.contains("1 of 5 runs"), "{text}");
    phone.idle(1.0);
    assert!(phone.app.nav.is_none() && phone.app.shown == Screen::Tasks && phone.app.search.is_none());
}

#[test]
fn the_header_avatar_opens_the_desktop_out_of_itself() {
    let mut phone = with_project();
    let avatar = Phone::spot("avatar");
    phone.tap(avatar.center());
    assert_eq!(phone.app.tab, Tab::Desktop);
    phone.frame(vec![]);
    let area = phone.app.tabs.iter().find(|a| a.tab() == Tab::Desktop).expect("a tab switch");
    let from = area.from.expect("out of what was pressed, not the tab bar's button");
    assert!(rect_gap(from.shape.rect, avatar) < 4.0, "{:?} vs {avatar:?}", from.shape.rect);
    let desk = phone.morphs().into_iter().find(|m| m.0 == Screen::Desktop).expect("drawn").1;
    assert!(desk.rect.center().y < phone.size.y / 2.0, "it starts up at the avatar, not down at the tab bar: {:?}", desk.rect);
    // the tab bar's own button still opens its page out of itself
    phone.idle(1.5);
    phone.tap(Phone::spot("tab-chat").center());
    phone.frame(vec![]);
    let home = phone.app.tabs.iter().find(|a| a.tab() == Tab::Chat).expect("a tab switch");
    assert!(home.from.is_none());
}

#[test]
fn a_run_grows_out_of_the_row_tapped_even_where_another_card_stands_for_it() {
    // on Tasks the ready run is both a row under Important and a card under Made here, drawn after it
    let mut phone = with_project();
    phone.app.go_tab(Tab::Tasks);
    phone.idle(1.5);
    let mut rows: Vec<Rect> = phone.painted().into_iter().filter_map(|p| if let Painted::Text(s, r, _) = p && s == "Fix the flaky login test" { Some(r) } else { None }).collect();
    rows.sort_by(|a, b| a.top().total_cmp(&b.top()));
    assert!(rows.len() >= 2, "a row and a card: {rows:?}");
    let row = rows[0];
    phone.tap(row.center());
    assert_eq!(phone.app.run.as_deref(), Some("r2"));
    phone.frame(vec![]);
    let g = phone.app.last_grow.expect("the run grows");
    let from = g.at(0.0).rect;
    assert!(from.contains(row.center()) && !from.contains(rows[rows.len() - 1].center()), "out of the row, not the card: {from:?}");
}

#[test]
fn a_start_that_fails_after_new_run_still_gives_its_goal_back() {
    // Send, then New run before the desktop answers: the optimistic message is gone, but the goal must not be
    let mut phone = Phone::paired();
    phone.app.goal = "Add a dark theme".into();
    phone.idle(0.3);
    let ctx = phone.ctx.clone();
    phone.app.start(&ctx);
    phone.frame(vec![]);
    phone.app.new_run();
    phone.idle(0.3);
    assert_eq!(phone.app.goal, "", "New run opens an empty composer");
    phone.app.actions.0.send(Msg::Done("start".into(), Err("The desktop said no".into()))).unwrap();
    phone.idle(0.2);
    assert_eq!(phone.app.goal, "Add a dark theme", "the goal that did not start is back in the composer");
    assert!(phone.app.pending.is_none() && phone.app.await_new.is_none() && phone.app.starting.is_none());
    // with something new typed meanwhile, the composer keeps it and the toast keeps the goal that failed
    let mut phone = Phone::paired();
    phone.app.goal = "Add a dark theme".into();
    let ctx = phone.ctx.clone();
    phone.app.start(&ctx);
    phone.app.new_run();
    phone.app.goal = "Something else".into();
    phone.app.actions.0.send(Msg::Done("start".into(), Err("Can't reach the desktop.".into()))).unwrap();
    phone.idle(0.2);
    assert_eq!(phone.app.goal, "Something else");
    let t = phone.app.toast.as_ref().expect("a toast");
    assert_eq!(t.msg, "Can't reach the desktop. Not started: “Add a dark theme”");
}

#[test]
fn the_keyboards_send_in_the_same_frame_as_its_text_still_sends() {
    // MedusaActivity reports the final text right before onImeAction, so on an empty composer both arrive together
    let mut phone = Phone::paired();
    ime::enable(&phone.ctx);
    phone.app.focus = true;
    phone.idle(0.3);
    let serial = ime::serial(&phone.ctx);
    ime::deliver(&phone.ctx, Some(ime::Edit { serial, version: 1, text: "Fix it".into(), sel: (6, 6) }), vec![(serial, ime::Action::Send)]);
    phone.frame(vec![]);
    phone.frame(vec![]);
    assert_eq!(phone.app.pending.as_deref(), Some("Fix it"), "the press was not lost");
    assert_eq!(phone.app.goal, "");
}

#[test]
fn each_actions_result_is_its_own_actions() {
    // a cancel confirmed while a start is on its way: the cancel's failure must not undo the start, nor the
    // start's success show the cancel's toast
    let mut phone = Phone::paired();
    phone.app.snap = Some(Snapshot { runs: vec![Run { id: "r1".into(), goal: "Older".into(), status: "active".into(), ..Default::default() }], ..Default::default() });
    phone.app.goal = "Add a dark theme".into();
    phone.idle(0.3);
    let ctx = phone.ctx.clone();
    phone.app.start(&ctx);
    (phone.app.busy, phone.app.in_flight, phone.app.last_op) = (true, 1, "start".into()); // as act() would, with a link
    (phone.app.in_flight, phone.app.last_op, phone.app.last_run) = (2, "cancel".into(), "r1".into());
    phone.app.actions.0.send(Msg::Done("cancel".into(), Err("Already finished".into()))).unwrap();
    phone.idle(0.2);
    assert_eq!(phone.app.pending.as_deref(), Some("Add a dark theme"), "the start is still on its way");
    assert!(phone.app.await_new.is_some() && phone.app.goal.is_empty(), "its goal stays sent: {:?}", phone.app.goal);
    assert!(phone.app.busy, "the start is still in flight");
    assert!(phone.app.last_run.is_empty(), "the cancelled run's button no longer says Cancelling");
    phone.app.actions.0.send(Msg::Done("start".into(), Ok(None))).unwrap();
    phone.idle(0.2);
    assert!(!phone.app.busy);
    assert_eq!(phone.app.toast.as_ref().map(|t| t.msg.as_str()), Some("Already finished"), "no 'Cancelled' toast for the start");
    // and the new run still opens when it arrives
    let mut snap = phone.app.snap.clone().unwrap();
    snap.runs.insert(0, Run { id: "r2".into(), goal: "Add a dark theme".into(), status: "active".into(), ..Default::default() });
    phone.app.actions.0.send(Msg::Live(Box::new(snap))).unwrap();
    phone.idle(0.2);
    assert_eq!(phone.app.run.as_deref(), Some("r2"));
}

#[test]
fn moving_from_field_to_field_hands_the_keyboard_over_without_closing_it() {
    // a Close then an Open would drop the keyboard and bring it straight back: a flicker between Address and Port
    let mut phone = Phone::unpaired();
    ime::enable(&phone.ctx);
    phone.app.pair_mode = PairMode::Code;
    phone.idle(1.5);
    phone.ctx.memory_mut(|m| m.request_focus(Id::unique("invite")));
    phone.idle(0.2);
    assert!(matches!(phone.ime().last(), Some(ime::Cmd::Open { field: ime::Field::Secret, .. })));
    let before = phone.ime().len();
    // focus moves the way a tap does: between frames, while the address field still had it
    phone.ctx.memory_mut(|m| m.request_focus(Id::unique("pair-code")));
    phone.idle(0.2);
    let after: Vec<ime::Cmd> = phone.ime().split_off(before);
    assert!(matches!(after.first(), Some(ime::Cmd::Open { field: ime::Field::Code, .. })), "{after:?}");
    assert!(!after.iter().any(|c| matches!(c, ime::Cmd::Close { .. })), "no Close between the two fields: {after:?}");
    // and a field given up with nothing taking over still closes the keyboard
    phone.ctx.memory_mut(|m| m.surrender_focus(Id::unique("pair-code")));
    phone.idle(0.2);
    assert!(matches!(phone.ime().last(), Some(ime::Cmd::Close { .. })), "{:?}", phone.ime().last());
}

#[test]
fn the_code_field_is_held_to_six_characters_on_androids_side_too() {
    assert_eq!(ime::Field::Code.max_len(), 6);
    for f in [ime::Field::Prose, ime::Field::Address, ime::Field::Number, ime::Field::Secret, ime::Field::Search] {
        assert_eq!(f.max_len(), 0, "{f:?} has no limit");
    }
    // the JNI signature passes it, and MedusaActivity applies it as an input filter on the EditText
    let rust = include_str!("android.rs");
    let java = include_str!("../android/MedusaActivity.java");
    assert!(rust.contains("c\"(III[BIIIIIII)V\"") && rust.contains("i(field.max_len())"), "imeOpen gets the limit");
    let open = java.split("public void imeOpen(").nth(1).expect("imeOpen").split(')').next().unwrap();
    assert_eq!(open.split(',').count(), 11, "imeOpen takes 11 arguments: {open}");
    assert!(open.trim_end().ends_with("int maxLen") && java.contains("setFilters(maxLen > 0"), "and applies it");
}

#[test]
fn reset_times_round_to_the_next_unit_at_the_boundaries() {
    const MIN: f64 = 60_000.0;
    let now = 1_700_000_000_000.0;
    assert_eq!(usage::resets(now + 59.5 * MIN, now), "resets in 1h", "never 'in 60m'");
    assert_eq!(usage::resets(now + 59.0 * MIN, now), "resets in 59m");
    assert_eq!(usage::resets(now + 119.5 * MIN, now), "resets in 2h");
    let day = usage::resets(now + 24.0 * 60.0 * MIN - 20_000.0, now);
    assert!(!day.contains("24h") && !day.contains("in 23h 60m"), "a day away reads as a weekday: {day}");
    assert!(["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].iter().any(|d| day == format!("resets {d}")), "{day}");
    assert_eq!(usage::resets(now + 23.0 * 60.0 * MIN + 1.0, now), "resets in 23h 1m");
}

impl Phone {
    /// Runs one frame and returns every piece of text it painted with where it landed (in its clip).
    fn placed_texts(&mut self) -> Vec<(String, Rect)> {
        fn walk(s: &egui::Shape, clip: Rect, out: &mut Vec<(String, Rect)>) {
            match s {
                egui::Shape::Vec(v) => v.iter().for_each(|s| walk(s, clip, out)),
                egui::Shape::Text(t) => {
                    let r = t.galley.rect.translate(t.pos.to_vec2());
                    if !t.galley.text().trim().is_empty() && r.intersects(clip) && t.fallback_color.a() > 0 {
                        out.push((t.galley.text().to_string(), r));
                    }
                }
                _ => {}
            }
        }
        self.time += 1.0 / 60.0;
        let raw = egui::RawInput { screen_rect: Some(Rect::from_min_size(Pos2::ZERO, self.size)), time: Some(self.time), ..Default::default() };
        let mut frame = eframe::Frame::_new_kittest();
        let app = &mut self.app;
        let out = self.ctx.run_ui(raw, |ui| eframe::App::ui(app, ui, &mut frame));
        let mut texts = Vec::new();
        out.shapes.iter().for_each(|c| walk(&c.shape, c.clip_rect, &mut texts));
        out.drop_without_applying_deltas();
        texts
    }

    /// Scrolls the screen's list as far down as it goes.
    fn scroll_to_end(&mut self) {
        let at = pos2(self.size.x / 2.0, self.size.y * 0.45);
        for _ in 0..12 {
            let wheel = egui::Event::MouseWheel {
                unit: egui::MouseWheelUnit::Point,
                delta: vec2(0.0, -1500.0),
                phase: egui::TouchPhase::Move,
                source: egui::MouseWheelSource::Unknown,
                modifiers: Modifiers::NONE,
            };
            self.frame(vec![egui::Event::PointerMoved(at), wheel]);
        }
        self.frame(vec![egui::Event::PointerGone]);
        self.idle(1.5);
    }
}

/// Puts the app on one screen for a layout check.
type Setup = dyn Fn(&mut App);

#[test]
fn every_list_scrolls_clear_of_the_composer_and_the_tab_bar_and_no_text_runs_off_the_screen() {
    // with long words everywhere and many runs, at the smallest and a large phone: scrolled to its end, the last
    // row of every screen sits above the floating composer and tab bar, and nothing is drawn past the side edges
    let hints = ["Ask Medusa to build something", "What should Medusa build?", "Build something", "Start another run", "New run"];
    for size in [vec2(360.0, 800.0), vec2(412.0, 915.0)] {
        let screens: [(&str, &Setup); 11] = [
            ("run", &|a| a.run = Some("r1".into())),
            ("blocked run", &|a| a.run = Some("r3".into())),
            ("tasks", &|a| a.tab = Tab::Tasks),
            ("search", &|a| (a.tab, a.search) = (Tab::Tasks, Some("the".into()))),
            ("outputs", &|a| a.tab = Tab::Outputs),
            ("desktop", &|a| a.tab = Tab::Desktop),
            ("runs", &|a| (a.tab, a.page) = (Tab::Tasks, Some(Page::Runs))),
            ("activity", &|a| (a.tab, a.page) = (Tab::Desktop, Some(Page::Activity))),
            ("history", &|a| (a.tab, a.page) = (Tab::Desktop, Some(Page::History))),
            ("settings", &|a| (a.tab, a.page) = (Tab::Desktop, Some(Page::Settings))),
            ("about", &|a| (a.tab, a.page) = (Tab::Desktop, Some(Page::About))),
        ];
        for (name, set) in screens {
            crate::screens::SPOTS.with(|s| s.borrow_mut().clear());
            let mut phone = Phone::paired();
            phone.size = size;
            phone.app.snap = Some(devshot::long(crate::demo::demo(now_ms()), now_ms()));
            set(&mut phone.app);
            phone.idle(1.5);
            phone.scroll_to_end();
            if ["run", "tasks", "search", "outputs", "runs"].contains(&name) {
                assert!(phone.app.scroll > 100.0, "{name} at {size:?}: the long list scrolled ({})", phone.app.scroll);
            }
            let texts = phone.placed_texts();
            let tabs = Phone::spot("tab-chat");
            let chrome = if phone.app.screen().has_composer() { Phone::spot("composer").top().min(tabs.top()) } else { tabs.top() };
            let bar = 64.0;
            let list: Vec<&(String, Rect)> = texts.iter().filter(|(t, r)| r.bottom() > bar && !hints.contains(&t.as_str())).collect();
            let last = list.iter().max_by(|a, b| a.1.bottom().total_cmp(&b.1.bottom())).expect("a list");
            assert!(last.1.bottom() <= chrome - 4.0, "{name} at {size:?}: \"{}\" ends at {} under the floating bars at {chrome}", last.0, last.1.bottom());
            // the Made here row scrolls sideways and shows the next card's edge on purpose
            let made = crate::screens::SPOTS.with(|s| s.borrow().get("made-here").copied());
            for (t, r) in texts.iter().filter(|(_, r)| made.is_none_or(|m| r.bottom() < m.top() || r.top() > m.bottom())) {
                assert!(r.left() >= -0.5 && r.right() <= size.x + 0.5 || r.top() > size.y, "{name} at {size:?}: \"{t}\" runs off the side: {r:?}");
            }
        }
    }
}

/// How much of whatever was painted before shape `after` the shapes painted after it hide at `p` (0 to 1): the
/// meshes (fades, ground) and filled rectangles that cover the point, by their alpha there.
fn cover_after(shapes: &[egui::epaint::ClippedShape], after: usize, p: Pos2) -> f32 {
    fn walk(s: &egui::Shape, p: Pos2, through: &mut f32) {
        match s {
            egui::Shape::Vec(v) => v.iter().for_each(|s| walk(s, p, through)),
            egui::Shape::Mesh(m) => {
                for [a, b, c] in m.indices.as_chunks::<3>().0 {
                    let (a, b, c) = (&m.vertices[*a as usize], &m.vertices[*b as usize], &m.vertices[*c as usize]);
                    let d = (b.pos - a.pos).x * (c.pos - a.pos).y - (b.pos - a.pos).y * (c.pos - a.pos).x;
                    if d.abs() < 1e-6 {
                        continue;
                    }
                    let u = ((p - a.pos).x * (c.pos - a.pos).y - (p - a.pos).y * (c.pos - a.pos).x) / d;
                    let v = ((b.pos - a.pos).x * (p - a.pos).y - (b.pos - a.pos).y * (p - a.pos).x) / d;
                    if u >= 0.0 && v >= 0.0 && u + v <= 1.0 {
                        let alpha = (1.0 - u - v) * a.color.a() as f32 + u * b.color.a() as f32 + v * c.color.a() as f32;
                        *through *= 1.0 - alpha / 255.0;
                    }
                }
            }
            egui::Shape::Rect(r) if r.rect.contains(p) => *through *= 1.0 - r.fill.a() as f32 / 255.0,
            _ => {}
        }
    }
    let mut through = 1.0;
    for c in &shapes[after + 1..] {
        if c.clip_rect.contains(p) {
            walk(&c.shape, p, &mut through);
        }
    }
    1.0 - through
}

#[test]
fn rows_under_the_bottom_chrome_never_show_between_the_composer_and_the_tab_bar() {
    // the list dissolves into the composer and tab bar through a fade; below the fade it is covered all the way
    // down, so rows scrolled behind the bottom chrome never show in the gap between the two
    for size in [vec2(360.0, 800.0), vec2(412.0, 915.0)] {
        let mut phone = Phone::paired();
        phone.size = size;
        phone.app.snap = Some(devshot::long(crate::demo::demo(now_ms()), now_ms()));
        phone.app.tab = Tab::Tasks;
        phone.idle(1.5);
        let (composer, tab) = (Phone::spot("composer"), Phone::spot("tab-chat"));
        let gap = (composer.bottom() + tab.top()) / 2.0;
        phone.time += 1.0 / 60.0;
        let raw = egui::RawInput { screen_rect: Some(Rect::from_min_size(Pos2::ZERO, phone.size)), time: Some(phone.time), ..Default::default() };
        let mut frame = eframe::Frame::_new_kittest();
        let app = &mut phone.app;
        let out = phone.ctx.run_ui(raw, |ui| eframe::App::ui(app, ui, &mut frame));
        let mut seen = 0;
        for (i, c) in out.shapes.iter().enumerate() {
            let egui::Shape::Text(t) = &c.shape else { continue };
            let r = t.galley.rect.translate(t.pos.to_vec2());
            if r.top() <= gap && r.bottom() >= gap && !t.galley.text().trim().is_empty() {
                seen += 1;
                // along the whole line, its start near the screen's edge included
                for x in [r.left() + 2.0, r.center().x, r.right() - 2.0] {
                    let p = pos2(x.clamp(1.0, size.x - 1.0), gap);
                    let k = cover_after(&out.shapes, i, p);
                    assert!(k >= 0.9, "{size:?}: \"{}\" shows through at {p:?} ({k:.2} covered)", t.galley.text());
                }
            }
        }
        assert!(seen > 0, "{size:?}: a row sits behind the gap (the test checks something)");
        out.drop_without_applying_deltas();
    }
}

#[test]
fn rows_scrolled_under_the_header_never_peek_out_between_its_capsules() {
    // egui has no backdrop blur: the header's row is solid ground behind the capsules, so a row scrolled up under
    // it never shows as slivers of words in the gaps between them
    for size in [vec2(360.0, 800.0), vec2(412.0, 915.0)] {
        let mut phone = Phone::paired();
        phone.size = size;
        phone.app.snap = Some(devshot::long(crate::demo::demo(now_ms()), now_ms()));
        phone.app.run = Some("r1".into());
        phone.idle(1.5); // a run opens at its newest, so its checklist has scrolled up under the header
        // across the capsules' height, so some row of words always lies under them, whatever the type sizes
        let rows = [12.0, 18.0, 24.0, 30.0, 36.0, 42.0, 48.0];
        phone.time += 1.0 / 60.0;
        let raw = egui::RawInput { screen_rect: Some(Rect::from_min_size(Pos2::ZERO, phone.size)), time: Some(phone.time), ..Default::default() };
        let mut frame = eframe::Frame::_new_kittest();
        let app = &mut phone.app;
        let out = phone.ctx.run_ui(raw, |ui| eframe::App::ui(app, ui, &mut frame));
        // the header starts with the ground across the top of the screen; its own words come after it
        let header = out.shapes.iter().position(|c| matches!(&c.shape, egui::Shape::Mesh(m) if { let b = m.calc_bounds(); b.top() <= 0.5 && b.width() >= size.x - 1.0 && b.height() < 100.0 })).expect("the header's ground");
        let mut seen = 0;
        for (i, c) in out.shapes.iter().enumerate().take(header) {
            let egui::Shape::Text(t) = &c.shape else { continue };
            let r = t.galley.rect.translate(t.pos.to_vec2());
            for row in rows {
                if r.top() <= row && r.bottom() >= row && c.clip_rect.contains(pos2(r.center().x, row)) && !t.galley.text().trim().is_empty() {
                    seen += 1;
                    let k = (0..=8).map(|n| pos2(r.left() + r.width() * n as f32 / 8.0, row)).map(|p| cover_after(&out.shapes, i, p)).fold(1.0, f32::min);
                    assert!(k >= 0.9, "{size:?}: \"{}\" shows between the header's capsules at {row} ({k:.2} covered)", t.galley.text());
                }
            }
        }
        assert!(seen > 0, "{size:?}: a row lies under the header (the test checks something)");
        out.drop_without_applying_deltas();
    }
}

#[test]
fn a_disabled_main_button_reads_as_disabled_not_as_murky_mint() {
    // Settings' Save and reconnect waits for an edit: faded mint with its dark words was a dark green pill with
    // words nobody could read
    let mut phone = Phone::paired();
    (phone.app.tab, phone.app.page) = (Tab::Desktop, Some(Page::Settings));
    phone.idle(1.5);
    phone.app.token.clear(); // no token typed: nothing to save yet
    phone.idle(0.5);
    let texts = phone.placed_texts();
    let (_, at) = texts.iter().find(|(t, _)| t == "Save and reconnect").expect("the button");
    phone.time += 1.0 / 60.0;
    let raw = egui::RawInput { screen_rect: Some(Rect::from_min_size(Pos2::ZERO, phone.size)), time: Some(phone.time), ..Default::default() };
    let mut frame = eframe::Frame::_new_kittest();
    let app = &mut phone.app;
    let out = phone.ctx.run_ui(raw, |ui| eframe::App::ui(app, ui, &mut frame));
    let mut word = None;
    for c in &out.shapes {
        match &c.shape {
            egui::Shape::Rect(r) if r.rect.contains(at.center()) && r.fill.a() > 0 => {
                let f = r.fill.to_opaque();
                assert!(f.g() as i32 - f.r() as i32 <= 12, "the pill is not tinted green: {:?}", r.fill);
            }
            egui::Shape::Text(t) if t.galley.text() == "Save and reconnect" => word = Some(t.fallback_color),
            _ => {}
        }
    }
    out.drop_without_applying_deltas();
    let word = word.expect("its words");
    // light words, faded: never the dark ink of a mint button
    assert!(word.r() as f32 / word.a().max(1) as f32 > 0.6, "its words are light: {word:?}");
}

#[test]
fn no_hairline_runs_over_a_cards_rounded_corner() {
    // a row's separator drawn under the last row of a card cut straight across the card's round bottom corner
    fn walk(s: &egui::Shape, cards: &mut Vec<(Rect, f32)>, lines: &mut Vec<(f32, f32, f32)>) {
        match s {
            egui::Shape::Vec(v) => v.iter().for_each(|s| walk(s, cards, lines)),
            egui::Shape::Rect(r) if r.corner_radius.se >= 8 && r.rect.width() > 120.0 && r.rect.height() > 40.0 => cards.push((r.rect, r.corner_radius.se as f32)),
            egui::Shape::LineSegment { points: [a, b], .. } if (a.y - b.y).abs() < 0.01 => lines.push((a.x.min(b.x), a.x.max(b.x), a.y)),
            _ => {}
        }
    }
    let mut screens = resting_screens();
    for (name, set) in [("long desktop", Tab::Desktop), ("long tasks", Tab::Tasks), ("long outputs", Tab::Outputs)] {
        let mut phone = Phone::paired();
        phone.app.snap = Some(devshot::long(crate::demo::demo(now_ms()), now_ms()));
        phone.app.tab = set;
        phone.idle(1.5);
        screens.push((name, phone));
    }
    for (name, mut phone) in screens {
        phone.time += 1.0 / 60.0;
        let raw = egui::RawInput { screen_rect: Some(Rect::from_min_size(Pos2::ZERO, phone.size)), time: Some(phone.time), ..Default::default() };
        let mut frame = eframe::Frame::_new_kittest();
        let app = &mut phone.app;
        let out = phone.ctx.run_ui(raw, |ui| eframe::App::ui(app, ui, &mut frame));
        let (mut cards, mut lines) = (vec![], vec![]);
        out.shapes.iter().for_each(|c| walk(&c.shape, &mut cards, &mut lines));
        out.drop_without_applying_deltas();
        for (card, r) in &cards {
            for &(x0, x1, y) in &lines {
                let on_edge = (y - card.bottom()).abs() < 1.5 || (y - card.top()).abs() < 1.5;
                let into_corner = x1 > card.right() - r + 0.5 || x0 < card.left() + r - 0.5;
                let along = x1 > card.left() && x0 < card.right();
                assert!(!(on_edge && into_corner && along), "{name}: a hairline at y {y} from {x0} to {x1} crosses the round corner of the card {card:?}");
            }
        }
    }
}

#[test]
fn every_part_of_the_plus_button_opens_the_starters() {
    for dx in [-21.0_f32, 0.0, 12.0, 18.0, 21.0] {
        let mut phone = Phone::paired();
        phone.size = vec2(412.0, 915.0);
        phone.idle(0.5);
        phone.tap(Phone::spot("plus").center() + vec2(dx, 0.0));
        assert_eq!(phone.app.sheet, Some(Sheet::Prompts), "a tap {dx} px from the middle of + opens the starters");
    }
}

#[test]
fn icon_strokes_turn_smoothly_with_no_beads_on_arcs_or_corners() {
    // An arc is left as it is, fine enough that no step turns more than ~25 degrees (coarse arcs showed as bumpy polygons)
    let arc = paint::arc_points(pos2(0.0, 0.0), 3.0, 0.0, std::f32::consts::TAU);
    assert_eq!(paint::round_corners(&arc, 1.4, false), arc);
    let turns = |pts: &[Pos2], closed: bool| {
        let n = pts.len();
        let idx: Vec<usize> = if closed { (0..n).collect() } else { (1..n - 1).collect() };
        idx.into_iter().map(|i| ((pts[i] - pts[(i + n - 1) % n]).normalized()).dot((pts[(i + 1) % n] - pts[i]).normalized())).fold(1.0f32, f32::min)
    };
    assert!(turns(&arc, false) > 0.9, "arc steps are too coarse");
    // A square's corners become short curves: no single turn is sharp, so no mitred point or dot is needed
    let square = [pos2(0.0, 0.0), pos2(10.0, 0.0), pos2(10.0, 10.0), pos2(0.0, 10.0)];
    let round = paint::round_corners(&square, 1.4, true);
    assert_eq!(round.len(), 4 * 5);
    assert!(turns(&round, true) > 0.8, "a corner still turns sharply");
    // An open line keeps its ends exactly where they were
    let tick = paint::round_corners(&[pos2(0.0, 0.0), pos2(3.0, 3.0), pos2(9.0, -3.0)], 1.4, false);
    assert_eq!((tick[0], *tick.last().unwrap()), (pos2(0.0, 0.0), pos2(9.0, -3.0)));
}

#[test]
fn schedule_times_read_in_local_words() {
    let now = midnight(1_797_249_600_000.0) + 10.0 * 3_600_000.0; // 10:00 local
    assert_eq!(when(now + 3_600_000.0, false, now), "Today at 11:00");
    assert_eq!(when(midnight(now) + 33.0 * 3_600_000.0, false, now), "Tomorrow at 09:00");
    assert_eq!(when(midnight(now) + 9.0 * 3_600_000.0, true, now), "Every day at 09:00");
    let names: Vec<_> = presets(now).iter().map(|p| p.0).collect();
    assert_eq!(names, ["In an hour", "Tonight", "Tomorrow morning", "Every day"]);
    assert!(presets(now).iter().all(|p| p.2 > now), "every preset is ahead");
    // late in the evening "Tonight" has gone; before nine, every day starts today
    let late = midnight(now) + 22.0 * 3_600_000.0;
    assert!(!presets(late).iter().any(|p| p.0 == "Tonight"));
    let early = midnight(now) + 7.0 * 3_600_000.0;
    assert_eq!(presets(early).last().unwrap().2, midnight(now) + 9.0 * 3_600_000.0);
}

#[test]
fn add_sheet_offers_saved_goals_when_empty_and_keeping_once_typed() {
    let mut app = App::blank();
    app.snap = Some(Snapshot { saved: vec!["Ship it".into(), "a".into(), "b".into(), "c".into()], ..Default::default() });
    app.conn = Conn::Live;
    app.link = Some(channel());
    let rows = app.add_rows();
    assert_eq!(rows[..5], [Add::Attach, Add::Power, Add::Saved("Ship it".into()), Add::Saved("a".into()), Add::Saved("b".into())], "three kept goals at most");
    assert_eq!(rows.len(), 5 + STARTERS.len());
    app.goal = "Ship it".into();
    assert_eq!(app.add_rows()[..3], [Add::Attach, Add::Power, Add::Schedule], "a goal already kept is not offered again");
    app.goal = "New thing".into();
    assert_eq!(app.add_rows()[..4], [Add::Attach, Add::Power, Add::Save, Add::Schedule]);
}

#[test]
fn changes_answer_only_the_row_still_open() {
    let mut app = App::blank();
    app.changes = Some(("r1".into(), "t2".into(), None));
    let tx = app.actions.0.clone();
    tx.send(Msg::Diff("r1".into(), "t1".into(), Ok(("old".into(), false)))).unwrap();
    tx.send(Msg::Diff("r1".into(), "t2".into(), Ok(("+new".into(), true)))).unwrap();
    app.drain(0.0);
    assert_eq!(app.changes.unwrap().2, Some(Ok(("+new".to_string(), true))));
}

#[test]
fn saved_goals_and_schedules_work_from_the_plus_sheet_and_tasks() {
    let mut phone = Phone::paired();
    phone.app.snap = Some(Snapshot {
        saved: vec!["Update the dependencies".into()],
        schedules: vec![api::Schedule { id: "s1".into(), goal: "Nightly checks".into(), at: now_ms() + 3_600_000.0, daily: true }],
        ..Default::default()
    });
    phone.idle(0.5);
    phone.tap(Phone::spot("plus").center());
    phone.idle(1.0);
    phone.tap(Phone::spot("saved-0").center());
    assert_eq!(phone.app.goal, "Update the dependencies", "a kept goal fills the empty composer");
    phone.idle(0.6);
    phone.tap(Phone::spot("plus").center());
    phone.idle(1.0);
    phone.tap(Phone::spot("add-schedule").center());
    assert_eq!(phone.app.sheet, Some(Sheet::Schedule), "the typed goal asks when");
    phone.idle(1.0);
    phone.tap(Phone::spot("when-0").center());
    assert!(phone.app.sheet.is_none() && phone.app.goal.is_empty(), "picking a time sends it and clears the composer");
    phone.idle(0.6);
    phone.app.go_tab(Tab::Tasks);
    phone.idle(1.0);
    phone.tap(Phone::spot("schedule-0").center());
    assert_eq!(phone.app.sheet, Some(Sheet::Unschedule("s1".into())), "a schedule asks before it goes");
}

#[test]
fn the_app_moves_aside_with_the_drawer_and_settles_back_under_a_sheet() {
    let mut phone = Phone::paired();
    phone.idle(0.5);
    let moved = |p: &Phone| p.ctx.layer_transform_to_global(egui::LayerId::background()).unwrap_or_default();
    assert_eq!(moved(&phone), Default::default(), "at rest the app is where it is");
    phone.app.drawer = true;
    phone.idle(1.0);
    let w = drawer_width(phone.ctx.content_rect());
    assert!((moved(&phone).translation.x - w).abs() < 2.0, "pushed aside by the drawer's width: {:?}", moved(&phone));
    phone.app.drawer = false;
    phone.idle(1.5);
    assert_eq!(moved(&phone), Default::default());
    phone.app.open_sheet(Sheet::Prompts);
    phone.idle(1.0);
    assert!((moved(&phone).scaling - 0.96).abs() < 0.005, "a little smaller under a sheet: {:?}", moved(&phone));
    phone.app.sheet = None;
    phone.idle(1.5);
    assert_eq!(moved(&phone), Default::default());
}

#[test]
fn a_run_waiting_on_its_plan_asks_for_approval() {
    let mut phone = Phone::paired();
    phone.size = vec2(360.0, 800.0);
    let mut run = run_with("paused", &["queued", "queued"]);
    run.awaiting = "plan".into();
    run.note = "Plan ready for your approval".into();
    phone.app.snap = Some(Snapshot { runs: vec![run.clone()], ..Default::default() });
    phone.app.open_run("r9");
    phone.idle(1.5);
    let text = phone.shown();
    assert!(text.contains("Approve plan") && !text.contains("Resume run"), "{text}");
    // an ordinary pause still offers Resume run
    run.awaiting.clear();
    phone.app.snap = Some(Snapshot { runs: vec![run], ..Default::default() });
    phone.idle(1.5);
    assert!(phone.shown().contains("Resume run"));
    let api: api::Snapshot = serde_json::from_str(r#"{"runs":[{"id":"r1","status":"paused","awaiting":"plan"},{"id":"r2","awaiting":null}]}"#).unwrap();
    assert_eq!((api.runs[0].awaiting.as_str(), api.runs[1].awaiting.as_str()), ("plan", ""));
}

#[test]
fn try_the_demo_shows_a_made_up_desktop_that_never_reaches_a_pc() {
    let mut phone = Phone::unpaired();
    phone.idle(2.5); // past the splash and the pair screen's entrance
    phone.tap(Phone::spot("demo").center());
    assert!(phone.app.demo && phone.app.paired, "the pair screen's Try the demo opens the app");
    assert!(phone.app.link.is_none(), "no connection is opened");
    assert!(phone.app.host.is_empty() && phone.app.token.is_empty(), "nothing is saved, so the next launch pairs again");
    let runs = phone.app.snap.as_ref().map_or(0, |s| s.runs.len());
    assert!(runs > 0, "the made-up desktop has runs to look at");
    assert_eq!(phone.app.header_status(&Screen::Home).0, "Demo · made-up desktop");

    // a tap that would reach the PC only says that it needs one
    let ctx = phone.ctx.clone();
    phone.app.act(&ctx, serde_json::json!({ "op": "pause", "run": "r1" }));
    assert!(!phone.app.busy && phone.app.in_flight == 0 && phone.app.last_op.is_empty(), "nothing was sent");
    assert_eq!(phone.app.toast.as_ref().map(|t| t.msg.as_str()), Some(DEMO_ONLY));

    // leaving goes back to the pair screen, and a real pairing ends the demo too
    phone.app.unpair();
    assert!(!phone.app.demo && !phone.app.paired);
    phone.app.start_demo(phone.time);
    (phone.app.host, phone.app.token) = ("127.0.0.1".into(), "t".into());
    phone.app.connect(&ctx);
    assert!(!phone.app.demo && phone.app.link.is_some(), "a real desktop replaces the demo");
}

#[test]
fn a_paired_phone_offers_no_demo() {
    let mut phone = Phone::paired();
    phone.app.pair_open = true; // Settings › Pair again
    crate::screens::SPOTS.with(|s| s.borrow_mut().clear());
    phone.idle(2.0);
    assert!(crate::screens::SPOTS.with(|s| s.borrow().contains_key("scan")), "the pair screen is drawn");
    assert!(!crate::screens::SPOTS.with(|s| s.borrow().contains_key("demo")), "only an unpaired phone is offered the demo");
}

#[test]
fn a_merge_the_pc_must_confirm_says_so_instead_of_merged() {
    let mut phone = Phone::paired();
    phone.idle(0.5);
    phone.app.actions.0.send(Msg::Done("merge".into(), Ok(Some("Confirm on your PC".into())))).unwrap();
    phone.idle(0.3);
    let text = phone.shown();
    assert!(text.contains("Confirm on your PC") && !text.contains("Merged"), "{text}");
}

/// A desktop that answers `GET /api/recap`, one connection at a time, with `status` and `reply`; the receiver gets
/// each request's first line.
fn recap_server(status: &str, reply: String) -> (String, std::sync::mpsc::Receiver<String>) {
    use std::io::{BufRead, BufReader, Write};
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port().to_string();
    let (tx, rx) = channel();
    let status = status.to_string();
    std::thread::spawn(move || {
        for sock in listener.incoming() {
            let mut sock = sock.unwrap();
            let head: Vec<String> = BufReader::new(sock.try_clone().unwrap()).lines().map_while(Result::ok).take_while(|l| !l.is_empty()).collect();
            let resp = format!("HTTP/1.1 {status}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{reply}", reply.len());
            sock.write_all(resp.as_bytes()).unwrap();
            if tx.send(head[0].clone()).is_err() {
                return;
            }
        }
    });
    (port, rx)
}

impl Phone {
    /// The project's ready run open, and its recap asked for from a desktop on `port`.
    fn sharing(port: String) -> Self {
        let mut phone = with_project();
        phone.app.port = port;
        phone.app.run = Some("r2".into());
        phone.idle(1.5);
        phone.tap(Phone::spot("share-recap").center());
        phone
    }

    /// Frames until the picture asked for is there (or why not), then the sheet at rest.
    fn drawn(&mut self) {
        for _ in 0..500 {
            self.idle(0.05);
            if self.app.share.as_ref().is_some_and(|s| s.got.iter().any(|(k, _, r)| *k == s.show && r.is_some())) {
                return self.idle(1.0);
            }
            std::thread::sleep(Duration::from_millis(5));
        }
        panic!("the desktop's answer never arrived");
    }
}

#[test]
fn a_finished_runs_recap_goes_to_androids_share_sheet_without_the_goal_until_it_is_switched_on() {
    use eframe::icon_data::IconDataExt;
    let png = egui::IconData { rgba: [8, 14, 11, 255].repeat(9 * 16), width: 9, height: 16 }.to_png_bytes().unwrap();
    let reply = serde_json::json!({ "png": crate::base64::encode(&png), "text": "Codex finished 1 task." }).to_string();
    let (port, asked) = recap_server("200 OK", reply);
    let mut phone = Phone::sharing(port);
    assert_eq!(phone.app.sheet, Some(Sheet::Share));
    let ask = || asked.recv_timeout(Duration::from_secs(5)).unwrap();
    assert_eq!(ask(), "GET /api/recap?run=r2&goal=0&cost=1 HTTP/1.1", "the goal starts switched off");
    phone.drawn();
    let text = phone.shown();
    for words in ["Share this run", "Show the goal", "Show tokens and cost", "Repository, branch, file and account names are never in the picture.", "Share picture"] {
        assert!(text.contains(words), "{words}:\n{text}");
    }
    // the goal is asked for only once its switch is on; switching back shows the first picture without asking again
    phone.tap(Phone::spot("recap-goal").center());
    assert_eq!(ask(), "GET /api/recap?run=r2&goal=1&cost=1 HTTP/1.1");
    phone.drawn();
    phone.tap(Phone::spot("recap-goal").center());
    phone.idle(0.5);
    assert_eq!(phone.app.share.as_ref().unwrap().show, (false, true));
    assert!(asked.try_recv().is_err(), "that picture is already here");
    assert!(android::SHARED.with(|s| s.borrow().is_empty()), "nothing is shared before the button");
    phone.tap(Phone::spot("recap-share").center());
    assert_eq!(android::SHARED.with(|s| s.borrow().clone()), [(png, "Codex finished 1 task.".to_string())], "the PC's picture, byte for byte");
    phone.idle(1.0);
    assert!(phone.app.sheet.is_none() && phone.app.share.is_none(), "the sheet closes and lets its pictures go");
    // opened again, the goal is off again
    phone.tap(Phone::spot("share-recap").center());
    assert_eq!(ask(), "GET /api/recap?run=r2&goal=0&cost=1 HTTP/1.1");
}

#[test]
fn a_recap_the_pc_cannot_draw_says_why_and_can_be_tried_again() {
    let (port, asked) = recap_server("404 Not Found", r#"{"error":"Not found"}"#.into());
    let mut phone = Phone::sharing(port);
    phone.drawn();
    let text = phone.shown();
    assert!(text.contains("Update Medusa on your PC to share recaps") && text.contains("Try again"), "{text}");
    asked.recv_timeout(Duration::from_secs(5)).unwrap();
    phone.tap(Phone::spot("recap-share").center());
    asked.recv_timeout(Duration::from_secs(5)).expect("asked again");
    assert!(phone.app.sheet.is_some() && android::SHARED.with(|s| s.borrow().is_empty()));
}

#[test]
fn only_a_finished_run_with_work_done_offers_a_recap() {
    let has = |status: &str, tasks: &[&str]| recap::has_recap(&run_with(status, tasks));
    assert!(has("ready", &["accepted"]) && has("merged", &["accepted", "blocked"]));
    assert!(!has("active", &["accepted"]) && !has("cancelled", &["accepted"]) && !has("ready", &[]));
    // the demo has no PC to draw one
    let mut phone = with_project();
    (phone.app.demo, phone.app.run) = (true, Some("r2".into()));
    phone.idle(1.5);
    phone.tap(Phone::spot("share-recap").center());
    assert!(phone.app.sheet.is_none() && phone.app.toast.as_ref().is_some_and(|t| t.msg == DEMO_ONLY));
}

#[test]
fn the_share_sheet_fits_small_and_large_phones() {
    for size in [vec2(320.0, 568.0), vec2(360.0, 640.0), vec2(412.0, 915.0), vec2(800.0, 1280.0)] {
        let mut phone = with_project();
        phone.size = size;
        (phone.app.port, phone.app.run) = ("1".into(), Some("r2".into())); // nothing answers there
        phone.app.open_share(&phone.ctx.clone(), "r2");
        phone.idle(1.5);
        let (pic, goal, share) = (Phone::spot("recap-picture"), Phone::spot("recap-goal"), Phone::spot("recap-share"));
        assert!(pic.top() > 40.0 && pic.bottom() < goal.top() && share.bottom() < size.y - 16.0, "{size:?}: {pic:?} {goal:?} {share:?}");
        assert!((pic.width() / pic.height() - 9.0 / 16.0).abs() < 0.01, "the picture keeps its shape");
        for (t, r) in phone.placed_texts() {
            assert!(r.left() >= -0.5 && r.right() <= size.x + 0.5, "{size:?}: \"{t}\" runs off the side: {r:?}");
        }
    }
}

/// A finished run on a desktop that can set work in stone.
fn stone_phone() -> Phone {
    let mut phone = Phone::paired();
    let mut run = run_with("ready", &["accepted", "accepted"]);
    for (i, t) in run.tasks.iter_mut().enumerate() {
        (t.id, t.title, t.settable) = (format!("t{i}"), format!("Step {i}"), true);
    }
    phone.app.snap = Some(Snapshot { runs: vec![run], stones: Some(vec![]), ..Default::default() });
    phone.app.open_run("r9");
    phone.idle(1.5);
    phone
}

/// Finger down at `at` for `secs`, then lifted.
fn press(phone: &mut Phone, at: Pos2, secs: f64) {
    phone.drag(at, at, 1);
    phone.idle(secs);
    phone.lift(at);
}

#[test]
fn a_press_and_hold_on_a_finished_step_sets_it_in_stone() {
    let mut phone = stone_phone();
    phone.app.demo = true; // no desktop here: the demo sets it on the phone
    let row = Phone::spot("done-step-0");
    press(&mut phone, row.center(), 0.9);
    let snap = phone.app.snap.as_ref().unwrap();
    let stones = snap.stones.as_ref().unwrap();
    assert_eq!(stones.len(), 1);
    assert_eq!((stones[0].title.as_str(), stones[0].seed.as_str()), ("Step 0", "r9:t0"));
    assert_eq!(snap.runs[0].tasks[0].stone.as_ref(), Some(&stones[0].id));
    assert!(phone.app.changes.is_none(), "the hold does not also open the step");
    phone.idle(0.5);
    assert!(phone.app.hold.is_none());
    assert!(phone.frame(vec![]) > Duration::ZERO, "a stone at rest does not keep the phone painting");
    let row = Phone::spot("done-step-0");
    // a second hold on the same step does nothing more, and a tap still opens it
    press(&mut phone, row.center(), 0.9);
    assert_eq!(phone.app.snap.as_ref().unwrap().stones.as_ref().unwrap().len(), 1);
    phone.tap(row.center());
    assert!(phone.app.changes.is_some());
    phone.idle(0.5);
    phone.tap(Phone::spot("stone-button").center());
    assert!(matches!(phone.app.sheet, Some(Sheet::Unstone(_))), "releasing asks first");
    phone.idle(1.0);
    phone.tap(Phone::spot("sheet-yes").center());
    let snap = phone.app.snap.as_ref().unwrap();
    assert!(snap.stones.as_ref().unwrap().is_empty() && snap.runs[0].tasks[0].stone.is_none());
}

#[test]
fn letting_go_early_moving_or_a_slow_tap_sets_nothing() {
    let mut phone = stone_phone();
    phone.app.demo = true;
    let none = |p: &Phone| p.app.snap.as_ref().unwrap().stones.as_ref().unwrap().is_empty();
    let at = Phone::spot("done-step-0").center();
    press(&mut phone, at, 0.5);
    assert!(phone.app.hold.is_some(), "it goes back rather than vanishing");
    phone.idle(0.6);
    assert!(none(&phone) && phone.app.hold.is_none() && phone.app.changes.is_none());
    // the finger wanders off
    phone.drag(at, at, 1);
    phone.idle(0.3);
    phone.drag(at, at + vec2(60.0, 0.0), 4);
    phone.idle(1.0);
    phone.lift(at + vec2(60.0, 0.0));
    phone.idle(0.6);
    assert!(none(&phone) && phone.app.changes.is_none());
    // a slow tap is a tap
    press(&mut phone, at, 0.2);
    phone.idle(0.6);
    assert!(none(&phone));
    assert!(phone.app.changes.is_some(), "a slow tap opens the step");
}

#[test]
fn a_stone_the_desktop_refuses_goes_back_and_says_why() {
    let mut phone = stone_phone();
    let (tx, rx) = channel();
    phone.app.link = Some((tx, rx));
    let at = Phone::spot("done-step-1").center();
    press(&mut phone, at, 0.9);
    assert_eq!(phone.app.last_op, "stone", "the desktop was asked");
    // nothing listens at this address, so the answer is an error, as fast as the network gives it
    for _ in 0..200 {
        if phone.app.in_flight == 0 {
            break;
        }
        std::thread::sleep(Duration::from_millis(25));
        phone.idle(0.05);
    }
    phone.idle(0.6);
    assert!(phone.app.hold.is_none(), "the stone went back");
    assert!(phone.app.toast.is_some(), "and the reason shows");
    assert!(phone.app.snap.as_ref().unwrap().stones.as_ref().unwrap().is_empty());
}

#[test]
fn an_older_desktop_offers_no_stone() {
    let mut phone = stone_phone();
    phone.app.demo = true;
    let snap = phone.app.snap.as_mut().unwrap();
    snap.stones = None;
    for t in &mut snap.runs[0].tasks {
        t.settable = false; // it does not send the field
    }
    phone.idle(0.2);
    press(&mut phone, Phone::spot("done-step-0").center(), 0.9);
    assert!(phone.app.hold.is_none() && phone.app.snap.as_ref().unwrap().stones.is_none());
    let old: Snapshot = serde_json::from_str(r#"{"runs":[{"id":"r","tasks":[{"id":"t","status":"accepted","stone":null,"stopped":null}]}]}"#).unwrap();
    assert!(old.stones.is_none() && !old.runs[0].tasks[0].settable && old.runs[0].tasks[0].stopped.is_empty());
}

#[test]
fn a_run_stopped_by_a_stone_offers_to_release_it() {
    let mut phone = Phone::paired();
    let mut run = run_with("blocked", &["accepted", "blocked"]);
    run.tasks[1].stopped = vec!["gone".into(), "s1".into()];
    let stone = api::Stone { id: "s1".into(), seed: "r1:t1".into(), title: "Sign in".into(), detail: "src/login.ts · 4 lines".into(), note: "Held 2 times".into(), held: 2, worn: false };
    phone.app.snap = Some(Snapshot { runs: vec![run], stones: Some(vec![stone]), ..Default::default() });
    phone.app.open_run("r9");
    phone.idle(1.5);
    phone.tap(Phone::spot("release-stone").center());
    assert_eq!(phone.app.sheet, Some(Sheet::Unstone("s1".into())), "the one that is still held");
    phone.app.sheet = None;
    phone.idle(1.0);
    // and the page lists it
    phone.app.go_tab(Tab::Desktop);
    phone.app.page = Some(Page::Stones);
    phone.idle(1.5);
    phone.tap(Phone::spot("slab-0").center());
    assert_eq!(phone.app.sheet, Some(Sheet::Unstone("s1".into())));
}
