//! Debug builds only: `MEDUSA_SHOT=<prefix>` saves `<prefix>_N.bmp` at 0.15, 0.4, 0.8, 1.6, 3 and 5 s after the
//! first frame (or at the seconds in `MEDUSA_SHOT_AT=0.2,1,4`), then quits. The early ones catch animations mid-way.
//! Lets a script check the layout even when the desktop is locked and screen capture is black.
//! `MEDUSA_TAP=x,y@s` (or several, `;`-separated) acts like a finger landing at x,y (points) s seconds after the
//! first frame, on the pair screen's halo only, so a shot can catch a reversed drop mid-way.
//! `MEDUSA_ACT=scan@1;close@2.2;run@3;cancel@3.5;back@4;agents@5;home@6;settings@7` changes the screen at those seconds as the
//! matching tap would (`run` opens the first run from its card, `send` sends a goal from Home), so shots can catch
//! transitions mid-way.
use eframe::egui::{Context, Pos2, ViewportCommand, pos2};
use std::sync::OnceLock;
use std::sync::atomic::{AtomicUsize, Ordering};

static TAKEN: AtomicUsize = AtomicUsize::new(0);
static TAPPED: AtomicUsize = AtomicUsize::new(0);
static ACTED: AtomicUsize = AtomicUsize::new(0);
static START: OnceLock<f64> = OnceLock::new();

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
    let tab = |app: &mut crate::App, tab: Tab| {
        app.nav_hint = Some(Anchor::Tab(tab));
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
        "home" => tab(app, Tab::Home),
        "agents" => tab(app, Tab::Agents),
        "more" => tab(app, Tab::More),
        "settings" => {
            app.nav_hint = Some(Anchor::Page(Page::Settings));
            app.page = Some(Page::Settings);
        }
        _ => {}
    }
}
