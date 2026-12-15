//! The in-app QR scanner: a full-screen camera view that reads the desktop's pairing QR code and starts pairing.
//!
//! Frames come from a `Camera`: on Android, MedusaActivity.java's Camera2 capture (back camera, YUV 4:2:0 at about
//! 1280x720) hands each frame's planes to `frame_from_yuv` over JNI (src/android.rs); on the desktop test build
//! there is no camera, except a debug-only still image (`MEDUSA_SCAN=<file.ppm|pgm>`) fed as frames. Only the newest
//! frame waits. The UI shows it as a texture (turned upright, cropped to fill the screen) and hands it to a decode
//! thread whenever that thread is idle, so a slow decode drops frames instead of queueing them. The decoder is the
//! pure-Rust `rqrr`; what it reads goes through `api::parse_scanned`, as strict as a deep link.
//!
//! Nothing here keeps egui busy: arriving frames ask for the repaints, so a scanner with no camera, or one waiting
//! for permission, sleeps like any other still screen.
use crate::icons::{Icon, icon};
use crate::theme::*;
use crate::widgets::{Kind, pill, tapped};
use crate::{App, android, api, motion, paint, widgets};
use eframe::egui::{
    self, Align2, Color32, Context, FontId, Galley, Id, Mesh, Painter, Pos2, Rect, Sense, Shape, Stroke, TextureHandle,
    TextureOptions, UiBuilder, Vec2, epaint::Vertex, pos2, text::LayoutJob, vec2,
};
use std::sync::Arc;
use std::f32::consts::{FRAC_PI_2, PI};
use std::sync::mpsc::{Receiver, Sender, TryRecvError, channel};

/// One camera frame: the full-resolution luma plane the decoder reads, the sensor's rotation (degrees clockwise to
/// turn it upright in portrait) and an optional colour preview, usually at half resolution.
#[derive(Clone)]
pub struct Frame {
    pub width: usize,
    pub height: usize,
    pub rotation: u32,
    pub luma: Vec<u8>,
    pub preview: Option<Preview>,
}

#[derive(Clone)]
pub struct Preview {
    pub width: usize,
    pub height: usize,
    pub rgba: Vec<u8>,
}

/// Where the camera is. The numbers match MedusaActivity.java's `CAM_*` constants.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum CamState {
    Off = 0,
    Starting = 1,
    Running = 2,
    /// The user said no; asking again shows the system prompt.
    Denied = 3,
    /// The user said no and Android will not ask again: only the app's settings page can turn it on.
    DeniedForever = 4,
    NoCamera = 5,
    /// The camera failed, was disconnected or is in use by another app.
    Failed = 6,
}

impl CamState {
    #[cfg_attr(not(target_os = "android"), allow(dead_code))] // only the JNI callback reports a state by number
    pub fn from_i32(n: i32) -> Self {
        match n {
            1 => Self::Starting,
            2 => Self::Running,
            3 => Self::Denied,
            4 => Self::DeniedForever,
            5 => Self::NoCamera,
            6 => Self::Failed,
            _ => Self::Off,
        }
    }
}

/// The platform camera, behind a seam so tests can record starts and stops and feed their own frames.
pub trait Camera {
    /// Turn the camera on (asking for permission first if needed). Called when the scanner opens and to retry.
    fn start(&mut self);
    /// Turn it off. Called when the scanner closes, however it closes.
    fn stop(&mut self);
    fn state(&self) -> CamState;
    /// The newest frame since the last call, if any.
    fn take_frame(&mut self) -> Option<Frame>;
    /// Opens the app's page in the system settings, where a permanently denied permission can be turned on.
    fn open_settings(&mut self) {}
}

pub fn platform_camera() -> Box<dyn Camera> {
    #[cfg(target_os = "android")]
    {
        Box::new(android_camera::AndroidCamera)
    }
    #[cfg(not(target_os = "android"))]
    {
        Box::new(DesktopCamera::default())
    }
}

/// The desktop test build has no camera. In debug builds `MEDUSA_SCAN=<file>` (binary PPM or PGM) plays a still
/// image as a camera at about 30 fps, so the scanner can be screenshot and tried under Xvfb.
#[cfg(not(target_os = "android"))]
#[derive(Default)]
struct DesktopCamera {
    state: Option<CamState>,
    /// The still image's newest frame and the feed thread's stop switch.
    feed: Option<(FrameSlot, std::sync::Arc<std::sync::atomic::AtomicBool>)>,
}

#[cfg(not(target_os = "android"))]
type FrameSlot = std::sync::Arc<std::sync::Mutex<Option<Frame>>>;

#[cfg(not(target_os = "android"))]
impl Camera for DesktopCamera {
    fn start(&mut self) {
        self.stop();
        self.state = Some(CamState::NoCamera);
        #[cfg(debug_assertions)]
        if let Some(frame) = std::env::var("MEDUSA_SCAN").ok().and_then(|p| std::fs::read(p).ok()).and_then(|b| read_pnm(&b)) {
            use std::sync::{Arc, Mutex, atomic::AtomicBool, atomic::Ordering};
            let slot = Arc::new(Mutex::new(None));
            let stop = Arc::new(AtomicBool::new(false));
            let (s, st) = (slot.clone(), stop.clone());
            std::thread::spawn(move || {
                while !st.load(Ordering::Relaxed) {
                    if let Ok(mut f) = s.lock() {
                        *f = Some(frame.clone());
                    }
                    android::wake();
                    std::thread::sleep(std::time::Duration::from_millis(33));
                }
            });
            self.feed = Some((slot, stop));
            self.state = Some(CamState::Running);
        }
    }

    fn stop(&mut self) {
        if let Some((_, stop)) = self.feed.take() {
            stop.store(true, std::sync::atomic::Ordering::Relaxed);
        }
        self.state = Some(CamState::Off);
    }

    fn state(&self) -> CamState {
        self.state.unwrap_or(CamState::Off)
    }

    fn take_frame(&mut self) -> Option<Frame> {
        self.feed.as_ref()?.0.lock().ok()?.take()
    }
}

/// Debug only: a binary PPM (P6) or PGM (P5) with 8-bit samples, as the desktop's stand-in camera image.
#[cfg(all(debug_assertions, not(target_os = "android")))]
fn read_pnm(bytes: &[u8]) -> Option<Frame> {
    let mut fields = Vec::new();
    let mut i = 0;
    while fields.len() < 4 {
        while bytes.get(i)?.is_ascii_whitespace() {
            i += 1;
        }
        if bytes[i] == b'#' {
            while *bytes.get(i)? != b'\n' {
                i += 1;
            }
            continue;
        }
        let start = i;
        while !bytes.get(i)?.is_ascii_whitespace() {
            i += 1;
        }
        fields.push(std::str::from_utf8(&bytes[start..i]).ok()?);
    }
    let (w, h): (usize, usize) = (fields[1].parse().ok()?, fields[2].parse().ok()?);
    let data = bytes.get(i + 1..)?;
    if fields[3] != "255" || w == 0 || h == 0 || w > 4096 || h > 4096 {
        return None;
    }
    let rgba: Vec<u8> = match fields[0] {
        "P6" => data.get(..w * h * 3)?.chunks_exact(3).flat_map(|c| [c[0], c[1], c[2], 255]).collect(),
        "P5" => data.get(..w * h)?.iter().flat_map(|&g| [g, g, g, 255]).collect(),
        _ => return None,
    };
    let luma = rgba.chunks_exact(4).map(|c| ((c[0] as u32 * 77 + c[1] as u32 * 150 + c[2] as u32 * 29) >> 8) as u8).collect();
    Some(Frame { width: w, height: h, rotation: 0, luma, preview: Some(Preview { width: w, height: h, rgba }) })
}

#[cfg(target_os = "android")]
pub(crate) mod android_camera {
    //! The camera MedusaActivity.java runs. The JNI callbacks in src/android.rs write the state and the newest
    //! frame here; the frame callback does nothing while the scanner is closed.
    use super::{CamState, Frame};
    use std::sync::Mutex;
    use std::sync::atomic::{AtomicBool, AtomicI32, Ordering};

    static STATE: AtomicI32 = AtomicI32::new(0);
    static OPEN: AtomicBool = AtomicBool::new(false);
    static FRAME: Mutex<Option<Frame>> = Mutex::new(None);

    pub fn wants_frames() -> bool {
        OPEN.load(Ordering::Relaxed)
    }

    pub fn set_state(n: i32) {
        STATE.store(n, Ordering::Relaxed);
        crate::android::wake();
    }

    /// The newest frame replaces any frame the UI has not taken yet.
    pub fn submit(frame: Frame) {
        if !wants_frames() {
            return;
        }
        if let Ok(mut slot) = FRAME.lock() {
            *slot = Some(frame);
        }
        crate::android::wake();
    }

    pub struct AndroidCamera;

    impl super::Camera for AndroidCamera {
        fn start(&mut self) {
            // a frame that raced the last stop must not show (or pair) when the scanner opens again
            if let Ok(mut slot) = FRAME.lock() {
                *slot = None;
            }
            OPEN.store(true, Ordering::Relaxed);
            STATE.store(CamState::Starting as i32, Ordering::Relaxed);
            crate::android::camera(true);
        }

        fn stop(&mut self) {
            OPEN.store(false, Ordering::Relaxed);
            crate::android::camera(false);
            if let Ok(mut slot) = FRAME.lock() {
                *slot = None;
            }
        }

        fn state(&self) -> CamState {
            CamState::from_i32(STATE.load(Ordering::Relaxed))
        }

        fn take_frame(&mut self) -> Option<Frame> {
            FRAME.lock().ok()?.take()
        }

        fn open_settings(&mut self) {
            crate::android::open_app_settings();
        }
    }
}

/// Builds a frame from Camera2's YUV_420_888 planes: the luma plane copied row by row (rows are `y_stride` bytes
/// apart), and a half-resolution RGBA preview (BT.601 full range, as Camera2 delivers it). U and V may be planar
/// (pixel stride 1) or interleaved (2). Returns None when a plane is shorter than its strides say.
#[cfg_attr(not(target_os = "android"), allow(dead_code))] // the desktop has no camera; tests check it everywhere
#[allow(clippy::too_many_arguments)]
pub fn frame_from_yuv(y: &[u8], y_stride: usize, u: &[u8], v: &[u8], uv_stride: usize, uv_pixel: usize, w: usize, h: usize, rotation: u32) -> Option<Frame> {
    if w < 2 || h < 2 || w > 8192 || h > 8192 || y_stride < w || uv_pixel == 0 || uv_stride < (w / 2 - 1) * uv_pixel + 1 {
        return None;
    }
    let uv_need = (h / 2 - 1) * uv_stride + (w / 2 - 1) * uv_pixel + 1;
    if y.len() < (h - 1) * y_stride + w || u.len() < uv_need || v.len() < uv_need {
        return None;
    }
    let mut luma = Vec::with_capacity(w * h);
    for row in 0..h {
        luma.extend_from_slice(&y[row * y_stride..row * y_stride + w]);
    }
    let (pw, ph) = (w / 2, h / 2);
    let mut rgba = Vec::with_capacity(pw * ph * 4);
    for py in 0..ph {
        for px in 0..pw {
            let (x, yy) = (px * 2, py * 2);
            // the 2x2 block's mean luma: a softer, less aliased preview than one sample
            let l = (luma[yy * w + x] as i32 + luma[yy * w + x + 1] as i32 + luma[(yy + 1) * w + x] as i32 + luma[(yy + 1) * w + x + 1] as i32) / 4;
            let i = py * uv_stride + px * uv_pixel;
            let (cb, cr) = (u[i] as i32 - 128, v[i] as i32 - 128);
            let r = l + ((cr * 359) >> 8);
            let g = l - ((cb * 88 + cr * 183) >> 8);
            let b = l + ((cb * 454) >> 8);
            rgba.extend_from_slice(&[r.clamp(0, 255) as u8, g.clamp(0, 255) as u8, b.clamp(0, 255) as u8, 255]);
        }
    }
    Some(Frame { width: w, height: h, rotation: rotation % 360, luma, preview: Some(Preview { width: pw, height: ph, rgba }) })
}

/// Every QR code `rqrr` finds and decodes in a greyscale image, as text. Codes that fail to decode are skipped.
pub fn decode(luma: &[u8], w: usize, h: usize) -> Vec<String> {
    if w == 0 || h == 0 || luma.len() < w * h {
        return Vec::new();
    }
    let mut img = rqrr::PreparedImage::prepare_from_greyscale(w, h, |x, y| luma[y * w + x]);
    img.detect_grids().iter().filter_map(|g| g.decode().ok().map(|(_, text)| text)).collect()
}

/// The decode thread: takes one frame at a time and answers with what it read (possibly nothing). It ends once the
/// scanner, and with it the sender, is gone.
struct Worker {
    tx: Sender<Frame>,
    rx: Receiver<Vec<String>>,
    busy: bool,
}

impl Worker {
    fn spawn(ctx: &Context) -> Self {
        let (tx, frames) = channel::<Frame>();
        let (out, rx) = channel();
        let ctx = ctx.clone();
        std::thread::spawn(move || {
            for f in frames {
                // a decoder bug on one odd frame must not take the app down; that frame reads as nothing
                let texts = std::panic::catch_unwind(|| decode(&f.luma, f.width, f.height)).unwrap_or_default();
                if out.send(texts).is_err() {
                    return;
                }
                ctx.request_repaint();
            }
        });
        Worker { tx, rx, busy: false }
    }
}

/// The open scanner's own state. The camera itself lives on `App` so a test can swap it.
#[derive(Default)]
pub struct Scanner {
    opened: Option<f64>,
    texture: Option<TextureHandle>,
    /// Preview size and rotation of the texture.
    shape: (usize, usize, u32),
    worker: Option<Worker>,
    /// The inline message under the instructions, since when and until when it shows.
    message: Option<(&'static str, f64, f64)>,
    /// The last code that was not a usable pairing code: seen again, it keeps the message up without a new buzz.
    last_bad: Option<String>,
    /// When the last frame arrived: the scan line moves only while frames do.
    last_frame: Option<f64>,
}

/// How long the "not a Medusa code" message stays after the code leaves the view.
const MESSAGE_FOR: f64 = 3.5;

impl Scanner {
    /// Shows `frame` and hands it to the decoder if the decoder is free.
    fn feed(&mut self, ctx: &Context, frame: Frame, time: f64) {
        self.last_frame = Some(time);
        if let Some(p) = &frame.preview {
            let img = egui::ColorImage::from_rgba_unmultiplied([p.width, p.height], &p.rgba);
            match &mut self.texture {
                Some(t) => t.set(img, TextureOptions::LINEAR),
                None => self.texture = Some(ctx.load_texture("scanner-preview", img, TextureOptions::LINEAR)),
            }
            self.shape = (p.width, p.height, frame.rotation);
        }
        let worker = self.worker.get_or_insert_with(|| Worker::spawn(ctx));
        if !worker.busy {
            worker.busy = worker.tx.send(frame).is_ok();
        }
    }

    /// What the decoder read since last time, if it finished a frame.
    fn poll(&mut self) -> Option<Vec<String>> {
        let w = self.worker.as_mut()?;
        match w.rx.try_recv() {
            Ok(texts) => {
                w.busy = false;
                Some(texts)
            }
            Err(TryRecvError::Empty) => None,
            Err(TryRecvError::Disconnected) => {
                self.worker = None; // the thread died: the next frame starts a fresh one
                None
            }
        }
    }

    /// Frames are arriving (within the last half second).
    fn live(&self, time: f64) -> bool {
        self.last_frame.is_some_and(|t| time - t < 0.5)
    }

    /// The scanner fully covers the screen under it.
    pub fn covers(&self, time: f64) -> bool {
        self.opened.is_some_and(|t| motion::linear(time, t, ENTER) >= 1.0)
    }

    #[cfg(test)]
    pub fn message(&self) -> Option<&'static str> {
        self.message.map(|(m, _, _)| m)
    }
}

/// The scanner's entrance, seconds.
const ENTER: f32 = 0.32;

impl App {
    /// Opens the full-screen scanner and turns the camera on. The pair screen's "Scan code" button calls this.
    pub(crate) fn open_scanner(&mut self) {
        if self.scanner.is_some() {
            return;
        }
        self.scanner = Some(Scanner::default());
        self.camera.start();
    }

    /// Closes the scanner and turns the camera off.
    pub(crate) fn close_scanner(&mut self) {
        if self.scanner.take().is_some() {
            self.camera.stop();
        }
    }

    /// Texts read from one frame. The first usable pairing code closes the scanner and starts pairing, the way a
    /// deep link does (the scanner is opened from the pair screen, so it pairs right away rather than asking
    /// first); otherwise the scanner says why and keeps looking.
    pub(crate) fn on_scanned(&mut self, ctx: &Context, texts: &[String], time: f64) {
        let mut why = None;
        for text in texts {
            match api::parse_scanned(text) {
                Ok(t) => {
                    android::haptic(android::Haptic::Confirm);
                    self.close_scanner();
                    self.cancel_pair(); // a scan wins over an exchange still in flight
                    (self.pair_host, self.pair_port, self.code) = (t.host.clone(), t.port.clone(), t.code.clone());
                    (self.advanced, self.drawer, self.sheet) = (false, false, None);
                    self.pair_open = self.paired; // keep the pair screen up over a paired app while it pairs
                    self.begin_pair(ctx, t);
                    return;
                }
                Err(e) => why = why.or(Some((e, text))),
            }
        }
        let (Some((msg, text)), Some(sc)) = (why, self.scanner.as_mut()) else { return };
        if sc.last_bad.as_deref() != Some(text.as_str()) {
            android::haptic(android::Haptic::Reject);
            sc.last_bad = Some(text.clone());
        }
        let since = match sc.message {
            Some((m, since, until)) if m == msg && time <= until => since, // the same message stays put
            _ => time,
        };
        sc.message = Some((msg, since, time + MESSAGE_FOR));
    }

    /// Draws the open scanner over everything but toasts, takes the newest frame and the decoder's answers.
    /// Returns how soon it needs a frame for its own sake (the message timing out), if at all.
    pub(crate) fn scanner_ui(&mut self, ctx: &Context, top: f32, bottom: f32, time: f64) -> Option<f64> {
        let sc = self.scanner.as_mut()?;
        let opened = *sc.opened.get_or_insert(time);
        if let Some(frame) = self.camera.take_frame() {
            sc.feed(ctx, frame, time);
        }
        if let Some(texts) = sc.poll() {
            self.on_scanned(ctx, &texts, time);
        }
        let state = self.camera.state();
        let sc = self.scanner.as_mut()?; // a usable code closed it
        if sc.message.is_some_and(|(_, _, until)| time > until + 0.3) {
            sc.message = None;
        }
        let k = motion::tween(time, opened, ENTER);
        let live = sc.live(time) && state == CamState::Running && !motion::reduced();
        let screen = ctx.content_rect();
        let mut act = None;

        egui::Area::new(Id::unique("scanner")).order(egui::Order::Foreground).fixed_pos(screen.min).constrain(false).show(ctx, |ui| {
            ui.set_min_size(screen.size());
            // swallow every touch so nothing under the scanner reacts
            ui.interact(screen, Id::unique("scanner-block"), Sense::click_and_drag());
            ui.multiply_opacity(k);
            let p = ui.painter().with_clip_rect(screen);

            // the camera, upright and cropped to fill; a quiet backdrop until it shows
            p.rect_filled(screen, 0.0, BG);
            match (&sc.texture, state) {
                (Some(tex), CamState::Running) => preview(&p, screen, tex.id(), sc.shape),
                _ => {
                    motion::orb(&p, pos2(screen.left() + screen.width() * 0.2, screen.top() + 60.0), screen.width() * 0.8, APRICOT.gamma_multiply(0.06));
                    motion::orb(&p, pos2(screen.right(), screen.bottom() - 120.0), screen.width() * 0.8, VIOLET.gamma_multiply(0.06));
                }
            }

            // the viewfinder: a clear rounded square in a dimmed surround, gradient corner brackets that settle
            // in as it opens and breathe while the camera runs, and a scan line sweeping through it
            let side = (screen.width() - 2.0 * 52.0).clamp(180.0, 300.0);
            let vf = Rect::from_center_size(pos2(screen.center().x, (screen.center().y - 36.0).max(top + 96.0 + side / 2.0)), Vec2::splat(side));
            let radius = 28.0;
            dim_around(&p, screen, vf, radius, Color32::from_black_alpha(140));
            if sc.texture.is_some() && state == CamState::Running {
                // deeper shade where the title, the instructions and the buttons sit on the picture
                let top_band = Rect::from_min_max(screen.min, pos2(screen.right(), screen.top() + top + 120.0));
                vertical_fade(&p, top_band, |t| Color32::from_black_alpha((110.0 * (1.0 - t)) as u8));
                let low = Rect::from_min_max(pos2(screen.left(), vf.bottom() + 6.0), screen.max);
                vertical_fade(&p, low, |t| Color32::from_black_alpha((120.0 * (t * 4.0).min(1.0)) as u8));
            }
            p.rect_stroke(vf, radius, Stroke::new(1.0, Color32::from_white_alpha(40)), egui::StrokeKind::Middle);
            let breathe = if live { ((time * 2.4).sin() as f32 * 0.5 + 0.5) * 3.0 } else { 0.0 };
            let settle = motion::tween(time, opened + 0.08, 0.42);
            brackets(&p, vf.expand(22.0 * (1.0 - settle) + breathe - 2.0), radius + 2.0, settle);
            if live {
                scan_line(&p, vf, time);
            } else {
                let (ic, tint) = match state {
                    CamState::Off | CamState::Starting | CamState::Running => (Icon::Scan, MUTED),
                    CamState::Denied | CamState::DeniedForever => (Icon::Lock, WARN),
                    CamState::NoCamera | CamState::Failed => (Icon::Alert, WARN),
                };
                motion::orb(&p, vf.center(), side * 0.45, tint.gamma_multiply(0.10));
                icon(&p, ic, vf.center(), 40.0, tint);
            }

            // top bar: close on the left, the title centred
            let bar_y = screen.top() + top + 12.0 + TAP / 2.0;
            let close = Rect::from_center_size(pos2(screen.left() + 16.0 + TAP / 2.0, bar_y), Vec2::splat(TAP));
            p.circle_filled(close.center(), 20.0, Color32::from_black_alpha(110));
            if tapped(&widgets::icon_button(ui, close, "scanner-close", Icon::Close, TEXT)) {
                act = Some(Act::Close);
            }
            widgets::text_at(&p, pos2(screen.center().x, bar_y), Align2::CENTER_CENTER, "Scan QR code", semibold(17.0), TEXT, 0.0);

            // what to do, or why the camera is not showing
            let (title, help) = match state {
                CamState::Off | CamState::Starting | CamState::Running => {
                    ("Point at the QR code", "On your computer: Medusa › Settings › Phone remote.")
                }
                CamState::Denied => ("Camera access is off", "Medusa uses the camera only to read the pairing code. Allow it, or enter the code instead."),
                CamState::DeniedForever => ("Camera access is off", "Turn on Camera for Medusa Remote in Android settings, or enter the code instead."),
                CamState::NoCamera => ("No camera available", "This device has no camera Medusa can use. Enter the code shown under the QR code instead."),
                CamState::Failed => ("The camera stopped", "Another app may be using it. Try again, or enter the code instead."),
            };
            let text_w = (screen.width() - 2.0 * GUTTER).min(400.0);
            let mut y = vf.bottom() + 28.0;
            let t = centered_galley(ui, title, semibold(19.0), TEXT, text_w, 2);
            let b = centered_galley(ui, help, body(), MUTED, text_w, 3);
            p.galley(pos2(screen.center().x, y), t.clone(), TEXT);
            y += t.size().y + 4.0;
            p.galley(pos2(screen.center().x, y), b.clone(), MUTED);
            y += b.size().y + 14.0;

            // a code that is not a Medusa pairing code: say so under the instructions and keep scanning
            if let Some((msg, since, until)) = sc.message {
                let m = motion::tween(time, since, 0.24) * (1.0 - if time > until { motion::tween(time, until, 0.25) } else { 0.0 });
                let g = widgets::wrapped(ui, msg, medium(14.0), TEXT, text_w - 52.0, 3);
                let r = Rect::from_min_size(pos2(screen.center().x - (g.size().x + 52.0) / 2.0, y + (1.0 - m) * 8.0), vec2(g.size().x + 52.0, (g.size().y + 20.0).max(TAP)));
                let mut mp = p.clone();
                mp.multiply_opacity(m);
                mp.rect(r, 22.0, RAISED.gamma_multiply(0.94), Stroke::new(1.0, ERR.gamma_multiply(0.35)), egui::StrokeKind::Inside);
                let ic = pos2(r.left() + 24.0, r.center().y);
                mp.circle_filled(ic, 11.0, ERR.gamma_multiply(0.18));
                icon(&mp, Icon::Alert, ic, 14.0, ERR);
                mp.galley(pos2(r.left() + 42.0, r.center().y - g.size().y / 2.0), g, TEXT);
            }

            // bottom actions: the state's fix (if any), then the way out to typing the code
            let main = match state {
                CamState::Denied => Some(("Allow camera", Act::Retry)),
                CamState::DeniedForever => Some(("Open settings", Act::Settings)),
                CamState::Failed => Some(("Try again", Act::Retry)),
                _ => None,
            };
            let w = (screen.width() - 2.0 * GUTTER).min(400.0);
            let bottom_y = screen.bottom() - bottom.max(12.0) - 16.0;
            let rows = if main.is_some() { 2.0 } else { 1.0 };
            let area = Rect::from_min_max(pos2(screen.center().x - w / 2.0, bottom_y - rows * 48.0 - (rows - 1.0) * 8.0), pos2(screen.center().x + w / 2.0, bottom_y));
            ui.scope_builder(UiBuilder::new().max_rect(area).id_salt("scanner-actions"), |ui| {
                if let Some((label, a)) = main
                    && tapped(&pill(ui, label, None, Kind::Primary, w))
                {
                    act = Some(a);
                }
                if tapped(&pill(ui, "Enter the code instead", Some(Icon::Key), Kind::Secondary, w)) {
                    act = Some(Act::Close);
                }
            });
        });

        match act {
            Some(Act::Close) => self.close_scanner(),
            Some(Act::Retry) => {
                self.camera.stop();
                self.camera.start();
            }
            Some(Act::Settings) => self.camera.open_settings(),
            None => {}
        }
        let sc = self.scanner.as_ref()?;
        sc.message.map(|(_, _, until)| if time < until { until - time } else { 0.0 })
    }
}

/// Wrapped text whose rows are centred on x = 0 (paint it at the centre line), at most `rows` rows.
fn centered_galley(ui: &egui::Ui, text: &str, font: FontId, color: Color32, max_w: f32, rows: usize) -> Arc<Galley> {
    let mut job = LayoutJob::default();
    let line = font.size * 1.4;
    job.append(text, 0.0, egui::TextFormat { font_id: font, color, line_height: Some(line), ..Default::default() });
    job.wrap.max_width = max_w.max(1.0);
    job.wrap.max_rows = rows;
    job.halign = egui::Align::Center;
    ui.painter().layout_job(job)
}

#[derive(Clone, Copy)]
enum Act {
    Close,
    Retry,
    Settings,
}

/// The preview texture turned upright by `rotation` (degrees clockwise) and scaled to cover `screen`.
fn preview(p: &Painter, screen: Rect, tex: egui::TextureId, (w, h, rotation): (usize, usize, u32)) {
    if w == 0 || h == 0 {
        return;
    }
    let (rw, rh) = if rotation % 180 == 90 { (h as f32, w as f32) } else { (w as f32, h as f32) };
    let scale = (screen.width() / rw).max(screen.height() / rh);
    let shown = Rect::from_center_size(screen.center(), vec2(rw, rh) * scale);
    let mut m = Mesh::with_texture(tex);
    for (x, y) in [(0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0)] {
        let pos = pos2(shown.left() + shown.width() * x, shown.top() + shown.height() * y);
        m.vertices.push(Vertex { pos, uv: upright_uv(x, y, rotation), color: Color32::WHITE });
    }
    m.add_triangle(0, 1, 2);
    m.add_triangle(0, 2, 3);
    p.add(Shape::mesh(m));
}

/// Where the point (x, y) of the upright picture (0..1 each way) is in a texture that must turn `rotation` degrees
/// clockwise to be upright.
fn upright_uv(x: f32, y: f32, rotation: u32) -> Pos2 {
    match rotation % 360 {
        90 => pos2(y, 1.0 - x),
        180 => pos2(1.0 - x, 1.0 - y),
        270 => pos2(1.0 - y, x),
        _ => pos2(x, y),
    }
}

/// Darkens `screen` except for a rounded hole: a strip from the hole's outline out to a rectangle far past the
/// screen's edges (so the strip's chords never cut a corner of the screen), clipped by the painter.
fn dim_around(p: &Painter, screen: Rect, hole: Rect, radius: f32, color: Color32) {
    let inner = paint::rounded_outline(hole, [radius; 4]);
    let c = hole.center();
    let far = screen.expand(screen.width().max(screen.height()) * 3.0);
    let mut m = Mesh::default();
    for q in &inner {
        let d = *q - c;
        let tx = if d.x > 0.0 { (far.right() - c.x) / d.x } else if d.x < 0.0 { (far.left() - c.x) / d.x } else { f32::INFINITY };
        let ty = if d.y > 0.0 { (far.bottom() - c.y) / d.y } else if d.y < 0.0 { (far.top() - c.y) / d.y } else { f32::INFINITY };
        m.colored_vertex(*q, color);
        m.colored_vertex(c + d * tx.min(ty), color);
    }
    let n = inner.len() as u32;
    for i in 0..n {
        let j = (i + 1) % n;
        m.add_triangle(2 * i, 2 * i + 1, 2 * j);
        m.add_triangle(2 * j, 2 * i + 1, 2 * j + 1);
    }
    p.add(Shape::mesh(m));
}

/// Fills `rect` with a colour that changes from top (t = 0) to bottom (t = 1).
fn vertical_fade(p: &Painter, rect: Rect, color: impl Fn(f32) -> Color32) {
    let mut m = Mesh::default();
    const ROWS: u32 = 12;
    for i in 0..=ROWS {
        let t = i as f32 / ROWS as f32;
        let y = rect.top() + rect.height() * t;
        m.colored_vertex(pos2(rect.left(), y), color(t));
        m.colored_vertex(pos2(rect.right(), y), color(t));
    }
    for i in 0..ROWS {
        let a = 2 * i;
        m.add_triangle(a, a + 1, a + 2);
        m.add_triangle(a + 1, a + 3, a + 2);
    }
    p.add(Shape::mesh(m));
}

/// Four gradient corner brackets around `rect`, each a rounded corner with short legs.
fn brackets(p: &Painter, rect: Rect, radius: f32, alpha: f32) {
    let leg = (rect.width() * 0.14).clamp(18.0, 40.0);
    let corners = [(rect.left_top(), vec2(1.0, 1.0)), (rect.right_top(), vec2(-1.0, 1.0)), (rect.right_bottom(), vec2(-1.0, -1.0)), (rect.left_bottom(), vec2(1.0, -1.0))];
    for (k, (corner, inward)) in corners.into_iter().enumerate() {
        let from = PI + k as f32 * FRAC_PI_2;
        let c = corner + inward * radius;
        let travel = |a: f32| vec2(-a.sin(), a.cos()); // direction of a clockwise arc at angle a
        let mut pts = paint::arc_points(c, radius, from, FRAC_PI_2);
        let (first, last) = (pts[0], pts[pts.len() - 1]);
        pts.insert(0, first - travel(from) * leg);
        pts.push(last + travel(from + FRAC_PI_2) * leg);
        paint::color_line(p, &pts, 4.0, |q| paint::medusa(paint::along(rect, 135.0, q)).gamma_multiply(alpha));
    }
}

/// A gradient line sweeping down and up through the viewfinder, with a soft trail on the side it came from.
fn scan_line(p: &Painter, vf: Rect, time: f64) {
    let period = 2.6;
    let phase = (time % period) / period * 2.0;
    let (t, down) = if phase < 1.0 { (phase as f32, true) } else { (2.0 - phase as f32, false) };
    let y = vf.top() + 22.0 + (vf.height() - 44.0) * motion::ease_in_out(t);
    let (l, r) = (vf.left() + 22.0, vf.right() - 22.0);
    let trail = 34.0;
    let band = if down { Rect::from_min_max(pos2(l, y - trail), pos2(r, y)) } else { Rect::from_min_max(pos2(l, y), pos2(r, y + trail)) };
    let outline = paint::rounded_outline(band, [0.0; 4]);
    paint::fill_outline(p, &outline, |q| {
        let near = 1.0 - ((q.y - y).abs() / trail).clamp(0.0, 1.0);
        let edge = 1.0 - (((q.x - vf.center().x).abs() / (vf.width() / 2.0 - 22.0)).clamp(0.0, 1.0)).powi(3);
        paint::medusa((q.x - l) / (r - l)).gamma_multiply(0.22 * near * near * edge)
    });
    let pts: Vec<Pos2> = (0..=16).map(|i| pos2(l + (r - l) * i as f32 / 16.0, y)).collect();
    paint::color_line(p, &pts, 2.0, |q| {
        let edge = 1.0 - (((q.x - vf.center().x).abs() / (vf.width() / 2.0 - 22.0)).clamp(0.0, 1.0)).powi(4);
        paint::medusa((q.x - l) / (r - l)).gamma_multiply(edge)
    });
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// A real QR code of `text`, `scale` pixels per module with a quiet zone, drawn black on white into a `w` x `h`
    /// greyscale image at (`x`, `y`), turned `angle` radians about its centre, with a little sensor noise.
    pub fn qr_image(text: &str, w: usize, h: usize, (x, y): (f32, f32), scale: f32, angle: f32, noise: u8) -> Vec<u8> {
        let code = qrcode::QrCode::new(text.as_bytes()).unwrap();
        let n = code.width();
        let colors = code.to_colors();
        let size = (n + 8) as f32 * scale; // 4-module quiet zone each side
        let (cx, cy) = (x + size / 2.0, y + size / 2.0);
        let (s, c) = angle.sin_cos();
        let mut seed = 0x2545_f491_u32;
        let mut img = vec![0u8; w * h];
        for py in 0..h {
            for px in 0..w {
                // back-rotate the pixel into the code's own frame
                let (dx, dy) = (px as f32 - cx, py as f32 - cy);
                let (qx, qy) = (c * dx + s * dy + size / 2.0, -s * dx + c * dy + size / 2.0);
                let base = if qx >= 0.0 && qy >= 0.0 && qx < size && qy < size {
                    let (mx, my) = ((qx / scale) as i32 - 4, (qy / scale) as i32 - 4);
                    let dark = mx >= 0 && my >= 0 && (mx as usize) < n && (my as usize) < n && colors[my as usize * n + mx as usize] == qrcode::Color::Dark;
                    if dark { 30 } else { 225 }
                } else {
                    120 // a grey desk around the screen
                };
                seed ^= seed << 13;
                seed ^= seed >> 17;
                seed ^= seed << 5;
                let jitter = if noise == 0 { 0 } else { (seed % (2 * noise as u32 + 1)) as i32 - noise as i32 };
                img[py * w + px] = (base + jitter).clamp(0, 255) as u8;
            }
        }
        img
    }

    #[test]
    fn decodes_the_desktop_qr_into_a_pairing_target() {
        let url = "http://192.168.1.20:47821/pair?code=K7MW3P";
        let (w, h) = (640, 480);
        for (pos, scale, angle) in [((180.0, 100.0), 6.0, 0.0), ((150.0, 90.0), 5.0, 0.35), ((60.0, 40.0), 9.0, -0.6)] {
            let img = qr_image(url, w, h, pos, scale, angle, 18);
            let texts = decode(&img, w, h);
            assert_eq!(texts, vec![url.to_string()], "at {pos:?} x{scale} turned {angle}");
            let t = api::parse_scanned(&texts[0]).unwrap();
            assert_eq!((t.host.as_str(), t.port.as_str(), t.code.as_str()), ("192.168.1.20", "47821", "K7MW3P"));
        }
        assert!(decode(&vec![128u8; w * h], w, h).is_empty(), "a blank frame reads as nothing");
        assert!(decode(&[0u8; 10], w, h).is_empty(), "a short buffer reads as nothing");
    }

    #[test]
    fn yuv_frames_respect_row_and_pixel_strides() {
        // a 4x2 picture, luma rows padded to 8 bytes; chroma 2x1, interleaved (pixel stride 2) in a 6-byte row
        let y = [10, 20, 30, 40, 0, 0, 0, 0, 50, 60, 70, 80];
        let uv = [128u8, 128, 200, 128, 0, 0];
        let f = frame_from_yuv(&y, 8, &uv, &uv[1..], 6, 2, 4, 2, 90).unwrap();
        assert_eq!(f.luma, vec![10, 20, 30, 40, 50, 60, 70, 80], "padding dropped");
        let p = f.preview.unwrap();
        assert_eq!((p.width, p.height, f.rotation), (2, 1, 90));
        assert_eq!(&p.rgba[..4], &[35, 35, 35, 255], "neutral chroma is grey: the 2x2 block's mean");
        assert!(p.rgba[6] > p.rgba[4], "more Cb is bluer");
        // planes shorter than their strides say are refused, not read past their end
        assert!(frame_from_yuv(&y[..11], 8, &uv, &uv[1..], 6, 2, 4, 2, 0).is_none());
        assert!(frame_from_yuv(&y, 8, &uv[..2], &uv[1..], 6, 2, 4, 2, 0).is_none());
        assert!(frame_from_yuv(&y, 3, &uv, &uv[1..], 6, 2, 4, 2, 0).is_none(), "a row stride below the width");
    }

    #[test]
    fn the_preview_turns_upright_for_each_sensor_rotation() {
        // the upright picture's top-left corner comes from the texture corner the sensor put it in
        assert_eq!(upright_uv(0.0, 0.0, 0), pos2(0.0, 0.0));
        assert_eq!(upright_uv(0.0, 0.0, 90), pos2(0.0, 1.0));
        assert_eq!(upright_uv(0.0, 0.0, 180), pos2(1.0, 1.0));
        assert_eq!(upright_uv(0.0, 0.0, 270), pos2(1.0, 0.0));
        assert_eq!(upright_uv(1.0, 0.0, 90), pos2(0.0, 0.0));
    }
}
