//! Debug builds only: `MEDUSA_SHOT=<prefix>` saves `<prefix>_N.bmp` at 0.15, 0.4, 0.8, 1.6, 3 and 5 s after the
//! first frame (or at the seconds in `MEDUSA_SHOT_AT=0.2,1,4`), then quits. The early ones catch animations mid-way.
//! Lets a script check the layout even when the desktop is locked and screen capture is black.
//! `MEDUSA_TAP=x,y@s` (or several, `;`-separated) acts like a finger landing at x,y (points) s seconds after the
//! first frame, on the pair screen's halo only, so a shot can catch a reversed drop mid-way.
//! `MEDUSA_ACT=scan@1;close@2.2;run@3;cancel@3.5;back@4;agents@5;home@6;settings@7` changes the screen at those seconds as the
//! matching tap would (`run` opens the first run from its card, `send` sends a goal from Home), so shots can catch
//! transitions mid-way. `tick` accepts the demo's running step (its checklist row ticks off). `prompts` and `merge`
//! open those sheets, `share` the finished run's recap (`goal` switches the goal in it), `toast` and `done` show an error and a success toast.
//! `MEDUSA_DT=0.0167` runs egui's clock at that many seconds per frame, however long a frame takes to draw, so shots
//! (`MEDUSA_SHOT_AT`) and scripted acts land on the same animation frames on any machine, even under a slow
//! software renderer.
//! `MEDUSA_INSETS=top,bottom` draws the screen under a phone's status bar and navigation bar of those heights (points),
//! as Android reports them, so shots show where the header and tabs sit on a given phone.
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
/// the first frame: down on that frame, up on the next, so any control can be pressed for a shot. `x,y@s+h` holds it for h
/// seconds instead.
pub fn touch(ctx: &Context, raw: &mut eframe::egui::RawInput) {
    use eframe::egui::{Event, Modifiers, PointerButton};
    let Ok(spec) = std::env::var("MEDUSA_TOUCH") else { return };
    let taps: Vec<(Pos2, f64, f64)> = spec
        .split(';')
        .filter_map(|t| {
            let (xy, at) = t.split_once('@')?;
            let (x, y) = xy.split_once(',')?;
            let (at, held) = at.split_once('+').unwrap_or((at, "0"));
            Some((pos2(x.trim().parse().ok()?, y.trim().parse().ok()?), at.trim().parse().ok()?, held.trim().parse().ok()?))
        })
        .collect();
    let n = TOUCHED.load(Ordering::SeqCst);
    let Some(&(px, at, held)) = taps.get(n / 2) else { return };
    let Some(now) = raw.time else { return };
    let start = *START.get_or_init(|| now);
    let down = n.is_multiple_of(2);
    if now - start < if down { at } else { at + held } {
        return;
    }
    let pos = (px.to_vec2() / ctx.pixels_per_point()).to_pos2();
    if down {
        raw.events.push(Event::PointerMoved(pos));
    }
    raw.events.push(Event::PointerButton { pos, button: PointerButton::Primary, pressed: down, modifiers: Modifiers::NONE });
    if !down {
        raw.events.push(Event::PointerGone);
    }
    TOUCHED.store(n + 1, Ordering::SeqCst);
}

/// `MEDUSA_INSETS=top,bottom`: a phone's system bars, in points (see the module's notes). Android measures its own.
#[cfg(not(target_os = "android"))]
pub fn insets() -> Option<(f32, f32)> {
    let spec = std::env::var("MEDUSA_INSETS").ok()?;
    let (t, b) = spec.split_once(',')?;
    Some((t.trim().parse().ok()?, b.trim().parse().ok()?))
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
                app.changes = Some((r, t, Some(Ok((crate::demo::DIFF.into(), false)))));
            }
        }
        "stones" => {
            app.nav_hint = Some(Anchor::Page(Page::Stones));
            (app.tab, app.page) = (Tab::Desktop, Some(Page::Stones));
        }
        "unstone" => {
            if let Some(id) = app.snap.as_ref().and_then(|s| s.stones.as_ref()).and_then(|s| s.first()).map(|s| s.id.clone()) {
                app.open_sheet(crate::Sheet::Unstone(id));
            }
        }
        "merge" => app.open_sheet(crate::Sheet::Merge("r2".into())),
        "share" => {
            // the first finished run's recap; from the mock server its picture is RECAP_PNG
            if let Some(id) = app.snap.as_ref().and_then(|s| s.runs.iter().find(|r| crate::recap::has_recap(r))).map(|r| r.id.clone()) {
                app.open_share(ctx, &id);
            }
        }
        "goal" => app.toggle_recap(ctx, true, false),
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
