//! Debug builds only: `MEDUSA_SHOT=<prefix>` saves `<prefix>_N.bmp` at 0.15, 0.4, 0.8, 1.6, 3 and 5 s after the
//! first frame (or at the seconds in `MEDUSA_SHOT_AT=0.2,1,4`), then quits. The early ones catch animations mid-way.
//! Lets a script check the layout even when the desktop is locked and screen capture is black.
//! `MEDUSA_TAP=x,y@s` (or several, `;`-separated) acts like a finger landing at x,y (points) s seconds after the
//! first frame, on the pair screen's halo only, so a shot can catch a reversed drop mid-way.
//! `MEDUSA_ACT=scan@1;close@2.2;run@3;cancel@3.5;back@4;agents@5;home@6;settings@7` changes the screen at those seconds as the
//! matching tap would (`run` opens the first run from its card, `send` sends a goal from Home), so shots can catch
//! transitions mid-way. `tick` accepts the demo's running step (its checklist row ticks off). `prompts` and `merge`
//! open those sheets, `toast` and `done` show an error and a success toast.
//! `MEDUSA_DT=0.0167` runs egui's clock at that many seconds per frame, however long a frame takes to draw, so shots
//! (`MEDUSA_SHOT_AT`) and scripted acts land on the same animation frames on any machine, even under a slow
//! software renderer.
//! `MEDUSA_DEMO=1` shows the made-up desktop in [`demo`] instead of connecting, for screenshots of every state.
use eframe::egui::{Context, Pos2, ViewportCommand, pos2};
use std::sync::OnceLock;
use std::sync::atomic::{AtomicUsize, Ordering};

static TAKEN: AtomicUsize = AtomicUsize::new(0);
static TAPPED: AtomicUsize = AtomicUsize::new(0);
static ACTED: AtomicUsize = AtomicUsize::new(0);
static START: OnceLock<f64> = OnceLock::new();
static FRAMES: AtomicUsize = AtomicUsize::new(0);

static TOUCHED: AtomicUsize = AtomicUsize::new(0);

/// `MEDUSA_TOUCH=x,y@s` (or several, `;`-separated): a real finger tap at x,y (screenshot pixels) s seconds after
/// the first frame: down on that frame, up on the next, so any control can be pressed for a shot.
pub fn touch(ctx: &Context, raw: &mut eframe::egui::RawInput) {
    use eframe::egui::{Event, Modifiers, PointerButton};
    let Ok(spec) = std::env::var("MEDUSA_TOUCH") else { return };
    let taps: Vec<(Pos2, f64)> = spec
        .split(';')
        .filter_map(|t| {
            let (xy, at) = t.split_once('@')?;
            let (x, y) = xy.split_once(',')?;
            Some((pos2(x.trim().parse().ok()?, y.trim().parse().ok()?), at.trim().parse().ok()?))
        })
        .collect();
    let n = TOUCHED.load(Ordering::SeqCst);
    let Some(&(px, at)) = taps.get(n / 2) else { return };
    let Some(now) = raw.time else { return };
    let start = *START.get_or_init(|| now);
    if now - start < at {
        return;
    }
    let pos = (px.to_vec2() / ctx.pixels_per_point()).to_pos2();
    let down = n.is_multiple_of(2);
    if down {
        raw.events.push(Event::PointerMoved(pos));
    }
    raw.events.push(Event::PointerButton { pos, button: PointerButton::Primary, pressed: down, modifiers: Modifiers::NONE });
    if !down {
        raw.events.push(Event::PointerGone);
    }
    TOUCHED.store(n + 1, Ordering::SeqCst);
}

/// With `MEDUSA_DT` set, the clock advances that much per frame (see the module's notes).
pub fn fixed_clock(raw: &mut eframe::egui::RawInput) {
    let Some(dt) = std::env::var("MEDUSA_DT").ok().and_then(|v| v.parse::<f64>().ok()).filter(|d| *d > 0.0) else { return };
    let n = FRAMES.fetch_add(1, Ordering::SeqCst);
    raw.time = Some(n as f64 * dt);
    raw.predicted_dt = dt as f32;
}

pub fn tick(ctx: &Context) {
    let Ok(prefix) = std::env::var("MEDUSA_SHOT") else { return };
    let at: Vec<f64> = std::env::var("MEDUSA_SHOT_AT")
        .ok()
        .map(|s| s.split(',').filter_map(|v| v.trim().parse().ok()).collect())
        .unwrap_or_else(|| vec![0.15, 0.4, 0.8, 1.6, 3.0, 5.0]);
    ctx.request_repaint(); // keep frames coming so each shot lands on time
    let now = ctx.input(|i| i.time);
    let start = *START.get_or_init(|| now);
    let n = TAKEN.load(Ordering::SeqCst);
    if n >= at.len() {
        ctx.send_viewport_cmd(ViewportCommand::Close);
    } else if now - start >= at[n] {
        TAKEN.store(n + 1, Ordering::SeqCst);
        ctx.request_screenshot(move |img| {
            let [w, h] = img.resolution();
            let mut bmp = Vec::with_capacity(54 + w * h * 4);
            let size = (54 + w * h * 4) as u32;
            bmp.extend_from_slice(b"BM");
            for v in [size, 0, 54, 40, w as u32, (h as i32).wrapping_neg() as u32] {
                bmp.extend_from_slice(&v.to_le_bytes());
            }
            bmp.extend_from_slice(&[1, 0, 32, 0]); // 1 plane, 32 bpp
            bmp.extend_from_slice(&[0; 24]); // BI_RGB, no palette
            for p in img.pixels() {
                bmp.extend_from_slice(&[p.b(), p.g(), p.r(), 255]);
            }
            let _ = std::fs::write(format!("{prefix}_{n}.bmp"), bmp);
        });
    }
}

/// The next scripted tap that is due, once.
pub fn tap(ctx: &Context) -> Option<Pos2> {
    let spec = std::env::var("MEDUSA_TAP").ok()?;
    let taps: Vec<(Pos2, f64)> = spec
        .split(';')
        .filter_map(|t| {
            let (xy, at) = t.split_once('@')?;
            let (x, y) = xy.split_once(',')?;
            Some((pos2(x.trim().parse().ok()?, y.trim().parse().ok()?), at.trim().parse().ok()?))
        })
        .collect();
    let n = TAPPED.load(Ordering::SeqCst);
    let start = *START.get_or_init(|| ctx.input(|i| i.time));
    let (pos, at) = *taps.get(n)?;
    ctx.request_repaint();
    if ctx.input(|i| i.time) - start >= at {
        TAPPED.store(n + 1, Ordering::SeqCst);
        return Some(pos);
    }
    None
}

/// Runs the next scripted screen change that is due, once.
pub(crate) fn act(app: &mut crate::App, ctx: &Context) {
    use crate::{Anchor, Page, Tab};
    let Ok(spec) = std::env::var("MEDUSA_ACT") else { return };
    let acts: Vec<(&str, f64)> = spec.split(';').filter_map(|a| a.split_once('@')).filter_map(|(w, at)| Some((w.trim(), at.trim().parse().ok()?))).collect();
    let n = ACTED.load(Ordering::SeqCst);
    let start = *START.get_or_init(|| ctx.input(|i| i.time));
    let Some(&(what, at)) = acts.get(n) else { return };
    ctx.request_repaint();
    if ctx.input(|i| i.time) - start < at {
        return;
    }
    ACTED.store(n + 1, Ordering::SeqCst);
    // as a tap on the tab bar: no hint, so the pages slide
    let tab = |app: &mut crate::App, tab: Tab| {
        (app.tab, app.page, app.run) = (tab, None, None);
    };
    match what {
        "scan" => app.open_scanner(),
        "close" => app.close_scanner(),
        "back" => {
            app.back();
        }
        "run" => {
            if let Some(id) = app.snap.as_ref().and_then(|s| s.runs.first()).map(|r| r.id.clone()) {
                app.nav_hint = Some(Anchor::Run(id.clone()));
                app.open_run(&id);
            }
        }
        "cancel" => {
            if let Some(id) = app.run.clone() {
                app.open_sheet(crate::Sheet::Cancel(id));
            }
        }
        "send" => {
            // a goal sent from Home: the optimistic message, then the run it becomes
            app.goal = "Add an offline mode to the sync service".into();
            app.start(ctx);
        }
        "home" | "chat" => tab(app, Tab::Chat),
        "tasks" => tab(app, Tab::Tasks),
        "outputs" => tab(app, Tab::Outputs),
        "agents" | "more" | "desktop" => tab(app, Tab::Desktop),
        "search" => {
            // from Tasks the results grow out of the search button, as a tap on it does
            if app.tab != Tab::Tasks || app.page.is_some() {
                tab(app, Tab::Tasks);
            }
            app.search = Some("dark".into());
        }
        "tick" => {
            // the demo's running step is accepted: its checklist row ticks off
            if let Some(run) = app.snap.as_mut().and_then(|s| s.runs.first_mut())
                && let Some(t) = run.tasks.iter_mut().find(|t| t.status == "running")
            {
                t.status = "accepted".into();
                t.result = Some("Toggle wired to the system setting, with a test for each theme".into());
                t.finished = Some(crate::now_ms());
                run.progress = None;
            }
        }
        "prompts" => app.open_sheet(crate::Sheet::Prompts),
        "drawer" => app.drawer = true,
        "schedule" => {
            app.goal = "Update the dependencies and fix what breaks".into();
            app.open_sheet(crate::Sheet::Schedule);
        }
        "changes" => {
            // the demo's first finished step, opened with a made-up diff
            if let Some((r, t)) = app.snap.as_ref().and_then(|s| s.runs.first()).and_then(|r| r.tasks.iter().find(|t| t.status == "accepted").map(|t| (r.id.clone(), t.id.clone()))) {
                app.task_focus = Some((r.clone(), t.clone(), ctx.input(|i| i.time))); // scrolled to it
                app.changes = Some((r, t, Some(Ok((DIFF.into(), false)))));
            }
        }
        "merge" => app.open_sheet(crate::Sheet::Merge("r2".into())),
        "toast" => app.say("Can't reach the desktop at 192.168.1.20:47821. Check that Medusa is open.", crate::theme::ERR, ctx.input(|i| i.time), 30.0),
        "done" => app.say("Paused", crate::theme::OK, ctx.input(|i| i.time), 30.0),
        "settings" => {
            app.nav_hint = Some(Anchor::Page(Page::Settings));
            app.page = Some(Page::Settings);
        }
        "runs" => {
            app.nav_hint = Some(Anchor::Page(Page::Runs));
            (app.tab, app.page) = (Tab::Tasks, Some(Page::Runs));
        }
        _ => {}
    }
}

/// The changes every finished step of the demo opens.
pub(crate) const DIFF: &str = "diff --git a/src/theme.ts b/src/theme.ts\n@@ -12,7 +12,9 @@ export const theme = {\n-  mode: 'light',\n+  mode: prefers('dark') ? 'dark' : 'light',\n+  follow: true,\n   accent: '#2f6b4f',\n";

/// A made-up desktop for screenshots (`MEDUSA_DEMO=1`) and for Try the demo on the pair screen: a working run with a checklist in every state, a ready
/// run and a merged one with results, a blocked one, agents with usage, and some activity.
pub(crate) fn demo(now: f64) -> crate::api::Snapshot {
    use crate::api::{Agent, Event, Progress, Run, Snapshot, Task, Window};
    const M: f64 = 60_000.0;
    let task = |id: &str, title: &str, status: &str, agent: &str| Task {
        id: id.into(),
        title: title.into(),
        status: status.into(),
        agent: Some(agent.into()).filter(|a: &String| !a.is_empty()),
        attempts: 1,
        ..Default::default()
    };
    let done = |mut t: Task, result: &str, ago: f64| {
        t.result = Some(result.into());
        t.finished = Some(now - ago * M);
        t
    };
    let r1 = Run {
        id: "r1".into(),
        goal: "Add a dark theme with a toggle in Settings".into(),
        status: "active".into(),
        note: "Working on 2 tasks".into(),
        created: now - 42.0 * M,
        branch: "medusa/dark-theme".into(),
        lead: "Claude Code · opus · high".into(),
        tasks: vec![
            done(task("t1", "Theme tokens for dark", "accepted", "Codex"), "Added 14 dark tokens and mapped every surface to them", 31.0),
            done(task("t2", "Read the system setting", "accepted", "Claude Code"), "Follows the system theme until the user picks one", 22.0),
            done(task("t3", "Settings toggle", "accepted", "Codex"), "Toggle in Settings › Appearance, saved per device", 9.0),
            Task { step: Some("Wiring the toggle to the theme store".into()), started: Some(now - 6.0 * M), ..task("t4", "Switch themes without a reload", "running", "Codex") },
            Task { step: Some("Checking contrast on every screen".into()), started: Some(now - 3.0 * M), ..task("t5", "Review contrast", "reviewing", "Claude Code") },
            task("t6", "Screenshot tests for both themes", "queued", ""),
            task("t7", "Document the theme tokens", "queued", ""),
        ],
        progress: Some(Progress { done: 3, total: 7 }),
    };
    let r2 = Run {
        id: "r2".into(),
        goal: "Fix the flaky login test".into(),
        status: "ready".into(),
        created: now - 3.0 * 60.0 * M,
        branch: "medusa/login-flake".into(),
        tasks: vec![
            done(task("a1", "Find the race", "accepted", "Claude Code"), "The session cookie was read before the redirect finished", 150.0),
            done(task("a2", "Fix and retest", "accepted", "Codex"), "Waits for the redirect; 200 runs in a row pass", 128.0),
        ],
        ..Default::default()
    };
    let r3 = Run {
        id: "r3".into(),
        goal: "Upgrade the API client to the new auth flow".into(),
        status: "blocked".into(),
        note: "No eligible lead. Check account links, usage and run settings.".into(),
        created: now - 25.0 * M,
        branch: "medusa/auth-flow".into(),
        tasks: vec![
            done(task("b1", "Map the old calls", "accepted", "Codex"), "11 calls use the old token; 3 refresh it", 20.0),
            Task { reason: Some("No agent with usage left for this step".into()), ..task("b2", "Switch to the new flow", "blocked", "Codex") },
        ],
        ..Default::default()
    };
    let r4 = Run {
        id: "r4".into(),
        goal: "Write a README for the sync service".into(),
        status: "merged".into(),
        created: now - 26.0 * 60.0 * M,
        branch: "medusa/sync-readme".into(),
        tasks: vec![done(task("c1", "Write the README", "accepted", "Claude Code"), "Setup, configuration and a troubleshooting section, checked against the code", 24.0 * 60.0)],
        ..Default::default()
    };
    let window = |w: &str, l: &str, left: f32, h: f64| Window { window: w.into(), label: l.into(), left: Some(left), reset: Some(now + h * 60.0 * M) };
    let agent = |id: &str, provider: &str, model: &str, limits: Vec<Window>| Agent {
        id: id.into(),
        provider: provider.into(),
        label: provider.into(),
        model: model.into(),
        ready: true,
        status: "Ready".into(),
        left: limits.iter().filter_map(|w| w.left).reduce(f32::min),
        limits,
    };
    let snap = Snapshot {
        app: "Medusa".into(),
        version: 1,
        root: "C:/code/idea".into(),
        access: "auto".into(),
        power: "high".into(),
        refreshing: false,
        agents: vec![
            agent("codex", "Codex", "gpt-6.3-astra", vec![window("5h", "5-hour", 64.0, 2.2), window("week", "Weekly", 81.0, 100.0)]),
            agent("claude", "Claude Code", "opus", vec![window("5h", "5-hour", 18.0, 0.8), window("week", "Weekly", 52.0, 60.0)]),
        ],
        runs: vec![r1, r3, r2, r4],
        events: vec![
            Event { at: now - 9.0 * M, message: "Codex finished Settings toggle".into(), run: Some("r1".into()) },
            Event { at: now - 6.0 * M, message: "Codex started Switch themes without a reload".into(), run: Some("r1".into()) },
            Event { at: now - 3.0 * M, message: "Claude Code is reviewing contrast".into(), run: Some("r1".into()) },
        ],
        saved: vec!["Review the latest changes and fix anything that looks wrong".into(), "Update the dependencies and fix what breaks".into()],
        schedules: vec![crate::api::Schedule { id: "s1".into(), goal: "Update the dependencies and fix what breaks".into(), at: now + 9.0 * 3_600_000.0, daily: true }],
        // screenshot sample only, not a measurement
        bench: Some(crate::api::Bench {
            running: false,
            power: "high".into(),
            agent: "Claude Code".into(),
            error: String::new(),
            done: 3,
            tasks: 3,
            lines: vec![
                crate::api::BenchLine { label: "Cost".into(), value: "40% more".into(), detail: "Medusa $0.42, plain call $0.30".into() },
                crate::api::BenchLine { label: "Time".into(), value: "25% slower".into(), detail: "Medusa 250 s, plain call 200 s".into() },
                crate::api::BenchLine { label: "Checks passed".into(), value: "15 of 15".into(), detail: "Medusa 15 of 15, plain call 11".into() },
            ],
        }),
    };
    if std::env::var("MEDUSA_DEMO").as_deref() == Ok("long") { long(snap, now) } else { snap }
}

/// `MEDUSA_DEMO=long`: the same desktop with long words everywhere (goals, steps, results, the repository, an
/// agent's model) and many runs, to catch text running off and rows that do not grow.
pub(crate) fn long(mut s: crate::api::Snapshot, now: f64) -> crate::api::Snapshot {
    const LONG: &str = "Rewrite the synchronisation service so that conflicting offline edits from several devices merge without losing anything, and document every edge case";
    s.root = "C:/Users/someone/source/repos/an-unusually-long-repository-name-for-the-monorepo".into();
    if let Some(r) = s.runs.first_mut() {
        r.goal = LONG.into();
        r.branch = "medusa/rewrite-the-synchronisation-service-for-offline-edits".into();
        r.note = "Working on 2 tasks while a third waits for an agent with usage left this week".into();
        for t in &mut r.tasks {
            t.title = format!("{} across every screen, setting and platform the app supports today", t.title);
            if let Some(res) = &mut t.result {
                res.push_str(", then checked again on the smallest phone and the widest desktop window with the longest translations");
            }
        }
    }
    s.agents[0].model = "gpt-6.3-astra-extended-reasoning-preview".into();
    s.agents[1].label = "Claude Code (work account, second seat)".into();
    let base = s.runs.clone();
    for i in 0..14 {
        let mut r = base[i % base.len()].clone();
        r.id = format!("x{i}");
        r.goal = format!("{} (variant {i} with a much longer description than usual)", r.goal);
        r.created = now - (i as f64 + 2.0) * 3_600_000.0;
        s.runs.push(r);
    }
    s
}
