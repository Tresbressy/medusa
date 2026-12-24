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
use crate::{App, android, api, backdrop, morph, motion, paint, widgets};
use eframe::egui::{
    self, Align2, Color32, Context, FontId, Galley, Id, Painter, Pos2, Rect, Sense, TextureHandle, TextureOptions,
    UiBuilder, Vec2, pos2, text::LayoutJob, vec2,
};
use std::sync::Arc;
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
        "P6" => data.get(..w * h * 3)?.as_chunks::<3>().0.iter().flat_map(|&[r, g, b]| [r, g, b, 255]).collect(),
        "P5" => data.get(..w * h)?.iter().flat_map(|&g| [g, g, g, 255]).collect(),
        _ => return None,
    };
    let luma = rgba.as_chunks::<4>().0.iter().map(|&[r, g, b, _]| ((r as u32 * 77 + g as u32 * 150 + b as u32 * 29) >> 8) as u8).collect();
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
    /// The camera's state as last seen while open (it keeps showing while the scanner shrinks away).
    seen: Option<CamState>,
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

    /// Whether a camera picture would show (a frame arrived and is still kept).
    #[cfg(test)]
    pub fn has_picture(&self) -> bool {
        self.texture.is_some()
    }

    #[cfg(test)]
    pub fn message(&self) -> Option<&'static str> {
        self.message.map(|(m, _, _)| m)
    }
}

/// The viewfinder on a screen whose content starts `top` points down: a rounded square a little above the middle.
/// The pairing tile grows into it.
pub fn viewfinder(screen: Rect, top: f32) -> Rect {
    let side = (screen.width() - 2.0 * 52.0).clamp(180.0, 300.0);
    Rect::from_center_size(pos2(screen.center().x, (screen.center().y - 36.0).max(top + 96.0 + side / 2.0)), Vec2::splat(side))
}

/// Darkens an opaque colour without making it see-through.
fn shade(c: Color32, k: f32) -> Color32 {
    let k = k.clamp(0.0, 1.0);
    Color32::from_rgb((c.r() as f32 * k) as u8, (c.g() as f32 * k) as u8, (c.b() as f32 * k) as u8)
}


impl App {
    /// Opens the full-screen scanner and turns the camera on: the pairing tile starts growing into it (or, if it
    /// is still shrinking back, turns around from where it is). The pair screen's "Scan code" button calls this.
    pub(crate) fn open_scanner(&mut self) {
        if self.scanner.is_some() {
            return;
        }
        let mut sc = self.scan_last.take().unwrap_or_default();
        (sc.message, sc.last_bad) = (None, None);
        self.scanner = Some(sc);
        self.camera.start();
        self.scan.set(1.0);
    }

    /// Closes the scanner and turns the camera off; it shrinks back into the pairing tile, its last frame
    /// showing as it goes.
    pub(crate) fn close_scanner(&mut self) {
        if let Some(mut sc) = self.scanner.take() {
            self.camera.stop();
            sc.worker = None; // a frame still being decoded must not pair after the scanner closed
            sc.last_frame = None;
            self.scan_last = Some(sc);
            self.scan.set(0.0);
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
                    // the success morph shrinks back over the scanner's own dark ground: the last camera frame
                    // (the desktop's screen, caught at an angle) would ride the iris into the tile as a ghost
                    if let Some(sc) = self.scan_last.as_mut() {
                        sc.texture = None;
                    }
                    self.cancel_pair(); // a scan wins over an exchange still in flight
                    (self.pair_host, self.pair_port, self.code) = (t.host.clone(), t.port.clone(), t.code.clone());
                    (self.drawer, self.sheet) = (false, None);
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

    /// Draws the scanner over everything but toasts, takes the newest frame and the decoder's answers. Returns
    /// how soon it needs a frame for its own sake (the message timing out), if at all.
    ///
    /// The whole scanner is one morph out of the pair screen's tile, at the progress `self.scan`: the tile's
    /// outline grows into the viewfinder and splits into its brackets, the mark turns into the finder squares,
    /// the camera opens through an iris in the middle, and the dimmed camera around it is uncovered behind a
    /// gradient wavefront travelling out from the tile. The title, instructions and buttons are uncovered by the
    /// same front. Closing runs it backwards, from wherever it is.
    pub(crate) fn scanner_ui(&mut self, ctx: &Context, top: f32, bottom: f32, time: f64) -> Option<f64> {
        if let Some(sc) = self.scanner.as_mut() {
            if let Some(frame) = self.camera.take_frame() {
                sc.feed(ctx, frame, time);
            }
            if let Some(texts) = sc.poll() {
                self.on_scanned(ctx, &texts, time);
            }
        }
        if self.scanner.is_none() && self.scan.settled_at(0.0) {
            self.scan_last = None; // back in the tile
        }
        let open = self.scanner.is_some();
        let replaces = self.paired; // a code scanned here replaces the desktop this phone is paired with
        let state = if open { Some(self.camera.state()) } else { None };
        let sc = match self.scanner.as_mut() {
            Some(sc) => sc,
            None => self.scan_last.as_mut()?,
        };
        if let Some(st) = state {
            sc.seen = Some(st);
        }
        let state = sc.seen.unwrap_or(CamState::Starting);
        if sc.message.is_some_and(|(_, _, until)| time > until + 0.3) {
            sc.message = None;
        }
        let t = self.scan.value();
        let live = open && sc.live(time) && state == CamState::Running && !motion::reduced();
        let screen = ctx.content_rect();
        let vf = viewfinder(screen, top);
        let tile = self.tile.unwrap_or_else(|| Rect::from_center_size(vf.center(), Vec2::splat(96.0)));
        let geo = morph::ScanMorph { tile, vf, screen };
        let (fc, fr) = geo.front(t);
        let (_, b) = morph::phases(t);
        let mut act = None;
        let picture = match (&sc.texture, state) {
            (Some(tex), CamState::Running) => Some((tex.id(), sc.shape)),
            _ => None,
        };

        egui::Area::new(Id::unique("scanner")).fade_in(false).order(egui::Order::Foreground).fixed_pos(screen.min).constrain(false).show(ctx, |ui| {
            ui.set_min_size(screen.size());
            if open {
                // swallow every touch so nothing under the scanner reacts (while it shrinks away, the pair screen
                // takes taps again)
                ui.interact(screen, Id::unique("scanner-block"), Sense::click_and_drag());
            }
            let p = ui.painter().with_clip_rect(screen);
            let uv = |q: Pos2| match picture {
                Some((_, shape)) => cover_uv(screen, shape, q),
                None => pos2(0.0, 0.0),
            };
            let pic = picture.map(|(tex, _)| morph::Picture { tex, uv: &uv });
            let ground = |q: Pos2| backdrop::Backdrop::SCAN.at(screen, q);

            // the surround: the camera (or the scanner's deep backdrop) dimmed, between the frame and the front
            let frame = geo.frame(t);
            let inner = morph::resample(&frame.outline(), 240);
            let far = screen.expand(screen.width().max(screen.height()) * 3.0);
            let outer = morph::rays_to_circle(&inner, fc, fr, far);
            let top_band = screen.top() + top + 120.0;
            let low = vf.bottom() + 6.0;
            let dim = |q: Pos2| {
                let mut k = 0.45;
                if picture.is_some() {
                    // deeper where the title, the instructions and the buttons sit on the picture
                    if q.y < top_band {
                        k *= 1.0 - 0.43 * (1.0 - ((q.y - screen.top()) / (top_band - screen.top()).max(1.0)).clamp(0.0, 1.0));
                    }
                    if q.y > low {
                        k *= 1.0 - 0.47 * ((q.y - low) / (screen.bottom() - low).max(1.0) * 4.0).min(1.0);
                    }
                }
                k
            };
            match &pic {
                Some(pic) => morph::band(&p, &inner, &outer, 10, Some(pic), &|q| Color32::from_gray((255.0 * dim(q)) as u8)),
                None => morph::band(&p, &inner, &outer, 10, None, &|q| shade(ground(q), 0.55 + dim(q))),
            }
            // the front's light comes up as it leaves the tile and dies away as it closes back onto it, so no ring
            // of light is left hugging the tile while the morph lands
            morph::wavefront(&p, fc, fr, morph::FRONT_TRAIL, screen, 0.85 * motion::ease(t / 0.3));

            // the tile becoming the viewfinder, with the camera opening through its middle
            let look = morph::Look { ok: 0.0, mark: 1.0 };
            geo.paint_tile(&p, t, look, |p, iris| {
                let ring = morph::resample(&iris.outline(), 160);
                match &pic {
                    Some(pic) => morph::fan(p, &ring, Some(pic), &|_| Color32::WHITE),
                    None => {
                        morph::fan(p, &ring, None, &ground);
                        let (ic, tint) = match state {
                            CamState::Off | CamState::Starting | CamState::Running => (Icon::Scan, MUTED),
                            CamState::Denied | CamState::DeniedForever => (Icon::Lock, WARN),
                            CamState::NoCamera | CamState::Failed => (Icon::Alert, WARN),
                        };
                        let ip = p.with_clip_rect(iris.rect.intersect(screen));
                        icon(&ip, ic, iris.rect.center(), 40.0 * b, tint);
                    }
                }
            });
            if t >= 0.999 && live {
                scan_line(&p, vf, time);
            }

            // the chrome is uncovered by the front: each piece shows the part of it the front has passed
            let shown = |r: Rect| morph::circle_clip(fc, fr - 12.0, r.expand(2.0));
            let revealed = |r: Rect| shown(r).width() >= r.width() + 3.0;

            // scrims under the chrome: the title, the instructions and the buttons sit on a dark gradient, so they
            // read over any picture the camera shows (deepest at the screen's edges, clear over the viewfinder)
            let bar_y = screen.top() + top + 12.0 + TAP / 2.0;
            let deep = if picture.is_some() { 1.0 } else { 0.6 };
            let ink = |a: f32| Color32::from_black_alpha((255.0 * a * deep).clamp(0.0, 255.0) as u8);
            let top_scrim = Rect::from_min_max(screen.min, pos2(screen.right(), (bar_y + TAP / 2.0 + 34.0).min(vf.top() - 4.0)));
            let knee = vf.bottom() + 22.0;
            let low_scrim = Rect::from_min_max(pos2(screen.left(), vf.bottom() + 4.0), screen.max);
            for (r, f) in [
                (top_scrim, Box::new(|q: Pos2| ink(0.8 * (1.0 - ((q.y - top_scrim.top()) / top_scrim.height().max(1.0)).clamp(0.0, 1.0)).powf(0.8))) as Box<dyn Fn(Pos2) -> Color32>),
                (Rect::from_min_max(low_scrim.min, pos2(low_scrim.right(), knee)), Box::new(|q: Pos2| ink(0.78 * ((q.y - low_scrim.top()) / (knee - low_scrim.top()).max(1.0)).clamp(0.0, 1.0)))),
                (Rect::from_min_max(pos2(low_scrim.left(), knee), low_scrim.max), Box::new(|_| ink(0.78))),
            ] {
                if r.height() > 0.0 {
                    paint::fill_outline(&p.with_clip_rect(shown(r)), &paint::rounded_outline(r, [0.0; 4]), f);
                }
            }
            crate::screens::spot("scan-scrim-top", top_scrim);
            crate::screens::spot("scan-scrim-low", low_scrim);

            // top bar: close on the left, the title centred
            let close = Rect::from_center_size(pos2(screen.left() + 16.0 + TAP / 2.0, bar_y), Vec2::splat(TAP));
            ui.scope(|ui| {
                ui.set_clip_rect(shown(close));
                ui.painter().circle_filled(close.center(), 20.0, Color32::from_black_alpha(110));
                if tapped(&widgets::icon_button(ui, close, "scanner-close", Icon::Close, TEXT)) && open && revealed(close) {
                    act = Some(Act::Close);
                }
            });
            let title_rect = Rect::from_center_size(pos2(screen.center().x, bar_y), vec2(200.0, 28.0));
            widgets::text_at(&p.with_clip_rect(shown(title_rect)), pos2(screen.center().x, bar_y), Align2::CENTER_CENTER, "Scan QR code", semibold(17.0), TEXT, 0.0);

            // what to do, or why the camera is not showing
            let (title, help) = match state {
                CamState::Off | CamState::Starting | CamState::Running => {
                    ("Point at the QR code", "On your computer: Medusa › Settings › Phone remote.")
                }
                CamState::Denied => ("Camera access is off", "Medusa uses the camera only to read the pairing code. Allow it, or paste a secure invitation instead."),
                CamState::DeniedForever => ("Camera access is off", "Turn on Camera for Medusa in Android settings, or paste a secure invitation instead."),
                CamState::NoCamera => ("No camera available", "This device has no camera Medusa can use. Enter the code shown under the QR code instead."),
                CamState::Failed => ("The camera stopped", "Another app may be using it. Restart the camera, or paste a secure invitation instead."),
            };
            let text_w = (screen.width() - 2.0 * GUTTER).min(400.0);
            let mut y = vf.bottom() + 28.0;
            crate::screens::spot("scan-title", title_rect);
            let tg = centered_galley(ui, title, semibold(19.0), TEXT, text_w, 2);
            let bg = centered_galley(ui, help, body(), MUTED, text_w, 3);
            // only while the camera can read a code: the states with a fix of their own need the room for its button
            let reads = matches!(state, CamState::Off | CamState::Starting | CamState::Running);
            let wg = (replaces && reads).then(|| centered_galley(ui, REPLACES, medium(14.0), WARN, text_w, 2));
            let wh = wg.as_ref().map_or(0.0, |g| 8.0 + g.size().y);
            let text_rect = Rect::from_min_size(pos2(screen.center().x - text_w / 2.0, y), vec2(text_w, tg.size().y + 4.0 + bg.size().y + wh));
            crate::screens::spot("scan-help", text_rect);
            let tp = p.with_clip_rect(shown(text_rect));
            let th = tg.size().y;
            tp.galley(pos2(screen.center().x, y), tg, TEXT);
            y += th + 4.0;
            let bh = bg.size().y;
            tp.galley(pos2(screen.center().x, y), bg, MUTED);
            y += bh + 14.0;
            if let Some(g) = wg {
                tp.galley(pos2(screen.center().x, y - 6.0), g, WARN);
                y += wh;
            }

            // a code that is not a Medusa pairing code: a pill grows out of its icon under the instructions
            if let Some((msg, since, until)) = sc.message {
                let m = motion::tween(time, since, 0.28) * (1.0 - if time > until { motion::tween(time, until, 0.25) } else { 0.0 });
                let g = widgets::wrapped(ui, msg, medium(14.0), TEXT, text_w - 52.0, 3);
                let r = Rect::from_min_size(pos2(screen.center().x - (g.size().x + 52.0) / 2.0, y), vec2(g.size().x + 52.0, (g.size().y + 20.0).max(TAP)));
                let ic = pos2(r.left() + 24.0, r.center().y);
                let a = motion::ease(m / 0.4);
                let grow = motion::ease((m - 0.3) / 0.7);
                let dot = Rect::from_center_size(ic, Vec2::splat(r.height() * 0.8 * a));
                let shape = morph::Shape::new(dot, dot.height() / 2.0).lerp(&morph::Shape::new(r, 22.0), grow);
                let mp = p.with_clip_rect(shown(r));
                paint::fill_outline(&mp, &shape.outline(), |_| RAISED);
                paint::stroke_outline(&mp, &shape.outline(), 1.0, |_| ERR.gamma_multiply(0.35));
                mp.circle_filled(ic, 11.0 * a, ERR.gamma_multiply(0.18));
                icon(&mp, Icon::Alert, ic, 14.0 * a, ERR);
                mp.with_clip_rect(shape.rect.shrink(2.0).intersect(mp.clip_rect())).galley(pos2(r.left() + 42.0, r.center().y - g.size().y / 2.0), g, TEXT);
            }

            // bottom actions: the state's fix (if any), then the way out to typing the code
            let main = match state {
                CamState::Denied => Some(("Allow camera", Act::Retry)),
                CamState::DeniedForever => Some(("Open settings", Act::Settings)),
                CamState::Failed => Some(("Restart camera", Act::Retry)),
                _ => None,
            };
            let w = (screen.width() - 2.0 * GUTTER).min(400.0);
            let bottom_y = screen.bottom() - bottom.max(12.0) - 16.0;
            let rows = if main.is_some() { 2.0 } else { 1.0 };
            let area = Rect::from_min_max(pos2(screen.center().x - w / 2.0, bottom_y - rows * 48.0 - (rows - 1.0) * 8.0), pos2(screen.center().x + w / 2.0, bottom_y));
            ui.scope_builder(UiBuilder::new().max_rect(area).id_salt("scanner-actions"), |ui| {
                ui.set_clip_rect(shown(area.expand(6.0)));
                let ready = open && revealed(area);
                if let Some((label, a)) = main
                    && tapped(&pill(ui, label, None, Kind::Primary, w))
                    && ready
                {
                    act = Some(a);
                }
                if tapped(&pill(ui, "Paste an invitation", Some(Icon::Key), Kind::Secondary, w)) && ready {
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

/// Under the instructions when the phone is paired already: a code read here pairs straight away.
const REPLACES: &str = "Scanning a code replaces the desktop this phone is paired with now.";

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

/// Where screen point `q` falls on the preview texture, turned upright by `rotation` (degrees clockwise) and
/// scaled to cover `screen`.
fn cover_uv(screen: Rect, (w, h, rotation): (usize, usize, u32), q: Pos2) -> Pos2 {
    if w == 0 || h == 0 {
        return pos2(0.0, 0.0);
    }
    let (rw, rh) = if rotation % 180 == 90 { (h as f32, w as f32) } else { (w as f32, h as f32) };
    let scale = (screen.width() / rw).max(screen.height() / rh);
    let shown = Rect::from_center_size(screen.center(), vec2(rw, rh) * scale);
    upright_uv((q.x - shown.left()) / shown.width(), (q.y - shown.top()) / shown.height(), rotation)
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

/// A flat accent line sweeping down and up through the viewfinder while the camera runs (the scanner is working),
/// with a soft trail on the side it came from.
fn scan_line(p: &Painter, vf: Rect, time: f64) {
    let period = 2.6;
    let phase = (time % period) / period * 2.0;
    let (t, down) = if phase < 1.0 { (phase as f32, true) } else { (2.0 - phase as f32, false) };
    let y = vf.top() + 22.0 + (vf.height() - 44.0) * motion::ease(t);
    let (l, r) = (vf.left() + 22.0, vf.right() - 22.0);
    let trail = 34.0;
    let band = if down { Rect::from_min_max(pos2(l, y - trail), pos2(r, y)) } else { Rect::from_min_max(pos2(l, y), pos2(r, y + trail)) };
    let outline = paint::rounded_outline(band, [0.0; 4]);
    paint::fill_outline(p, &outline, |q| {
        let near = 1.0 - ((q.y - y).abs() / trail).clamp(0.0, 1.0);
        let edge = 1.0 - (((q.x - vf.center().x).abs() / (vf.width() / 2.0 - 22.0)).clamp(0.0, 1.0)).powi(3);
        ACCENT.gamma_multiply(0.22 * near * near * edge)
    });
    let pts: Vec<Pos2> = (0..=16).map(|i| pos2(l + (r - l) * i as f32 / 16.0, y)).collect();
    paint::color_line(p, &pts, 2.0, |q| {
        let edge = 1.0 - (((q.x - vf.center().x).abs() / (vf.width() / 2.0 - 22.0)).clamp(0.0, 1.0)).powi(4);
        ACCENT.gamma_multiply(edge)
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
    fn decodes_secure_invitation_with_certificate() {
        let cert = "aBcd09_-".repeat(78);
        let url = format!("medusa://pair?host=192.168.1.20:47821&code=K7MW3P&cert={cert}");
        let img = qr_image(&url, 640, 480, (100.0, 20.0), 4.0, 0.0, 8);
        let texts = decode(&img, 640, 480);
        assert_eq!(texts, vec![url]);
        assert_eq!(api::parse_scanned(&texts[0]).unwrap().cert, cert);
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
