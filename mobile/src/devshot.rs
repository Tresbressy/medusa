//! Debug builds only: `MEDUSA_SHOT=<prefix>` saves `<prefix>_N.bmp` every 4 s (5 shots), then quits.
//! Lets a script check the layout even when the desktop is locked and screen capture is black.
use eframe::egui::{Context, ViewportCommand};
use std::sync::atomic::{AtomicUsize, Ordering};

static TAKEN: AtomicUsize = AtomicUsize::new(0);

pub fn tick(ctx: &Context) {
    let Ok(prefix) = std::env::var("MEDUSA_SHOT") else { return };
    ctx.request_repaint_after(std::time::Duration::from_millis(200));
    let n = TAKEN.load(Ordering::SeqCst);
    if n >= 5 {
        ctx.send_viewport_cmd(ViewportCommand::Close);
    } else if ctx.input(|i| i.time) > 3.0 + 4.0 * n as f64 {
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
