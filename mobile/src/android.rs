//! Deep links, the system "remove animations" switch, the scanner's camera, the soft keyboard's text field, the
//! back gesture's edge and Back at the root, between Rust and android/MedusaActivity.java over JNI. Links land in one
//! slot that `App::ui` drains, so a link that arrives before egui starts is not lost. Camera frames and states go to
//! src/scanner.rs, the keyboard's edits to src/ime.rs.
use eframe::egui::Context;
#[cfg(target_os = "android")]
use std::sync::atomic::{AtomicI32, Ordering};
use std::sync::{Mutex, OnceLock};

#[cfg(target_os = "android")]
static VAULT: Mutex<Option<String>> = Mutex::new(None);

// Synchronous activity call on the UI thread. None reads, an empty string forgets.
#[cfg(target_os = "android")]
pub fn remote_secret(value: Option<&str>) -> Option<String> {
    VAULT.lock().ok()?.take();
    if let Some(text) = value {
        jni_exports::call_activity_text(c"remoteSecret", c"([B)V", text, |v| vec![v]);
    } else {
        jni_exports::call_activity(c"remoteSecret", c"([B)V", &[jni_sys::jvalue { l: std::ptr::null_mut() }]);
    }
    VAULT.lock().ok()?.take()
}

static LINK: Mutex<Option<String>> = Mutex::new(None);
static CTX: OnceLock<Context> = OnceLock::new();

/// Wakes egui when a link arrives. Also reads the debug-only MEDUSA_LINK / MEDUSA_REDUCED test switches.
pub fn register(ctx: &Context) {
    let _ = CTX.set(ctx.clone());
    #[cfg(all(debug_assertions, not(target_os = "android")))]
    {
        if let Ok(l) = std::env::var("MEDUSA_LINK") {
            deliver(l);
        }
        if std::env::var("MEDUSA_REDUCED").is_ok() {
            crate::motion::REDUCED.store(true, std::sync::atomic::Ordering::Relaxed);
        }
    }
}

/// A short system haptic, like a native app's: a light tick for taps, a firmer one for confirmations and a
/// double buzz for errors. Android only (MedusaActivity.haptic); a no-op on the desktop test build.
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Haptic {
    Tap = 0,
    Select = 1,
    Confirm = 2,
    Reject = 3,
}

pub fn haptic(kind: Haptic) {
    if crate::motion::REDUCED.load(std::sync::atomic::Ordering::Relaxed) && kind == Haptic::Tap {
        return; // "remove animations" users get the meaningful ones only
    }
    #[cfg(target_os = "android")]
    jni_exports::call_activity(c"haptic", c"(I)V", &[jni_sys::jvalue { i: kind as i32 }]);
    #[cfg(not(target_os = "android"))]
    let _ = kind;
}

/// Asks once, the first time the app is connected, to show alerts (Android 13+; earlier ones allow them).
pub fn ask_alerts() {
    #[cfg(target_os = "android")]
    jni_exports::call_activity(c"askAlerts", c"()V", &[]);
}

/// A system notification for run `id` while the app is not in front (MedusaActivity checks): tapping it opens
/// the run. Called on the stream thread, which keeps running while the app is in the background.
pub fn alert(id: &str, title: &str, text: &str) {
    #[cfg(target_os = "android")]
    {
        let msg = format!("{id}\u{1f}{}\u{1f}{}", title.replace('\u{1f}', " "), text.replace('\u{1f}', " "));
        jni_exports::call_activity_text(c"alert", c"([B)V", &msg, |a| vec![a]);
    }
    #[cfg(not(target_os = "android"))]
    let _ = (id, title, text);
}

/// Starts (asking for the camera permission first if needed) or stops MedusaActivity's Camera2 capture.
#[cfg(target_os = "android")]
pub fn camera(on: bool) {
    jni_exports::call_activity(if on { c"cameraStart" } else { c"cameraStop" }, c"()V", &[]);
}

/// Opens this app's page in Android settings, where a camera permission denied for good can be turned on.
#[cfg(target_os = "android")]
pub fn open_app_settings() {
    jni_exports::call_activity(c"openAppSettings", c"()V", &[]);
}

/// Hands the app to Android, as Back on an app's first screen does: the task goes to the background and stays
/// alive (finishing the activity would end winit's event loop, which cannot start again in the same process).
pub fn to_background() {
    #[cfg(target_os = "android")]
    jni_exports::call_activity(c"toBackground", c"()V", &[]);
}

/// Width of the system back gesture's strip at the left edge, in pixels (0 with button navigation or before
/// MedusaActivity has measured it). Swipes that start there are Android's, never the drawer's.
#[cfg(target_os = "android")]
static GESTURE_LEFT: AtomicI32 = AtomicI32::new(0);

/// The back gesture's strip at the left edge, in points.
#[cfg(target_os = "android")]
pub fn back_gesture_left(ctx: &Context) -> f32 {
    GESTURE_LEFT.load(Ordering::Relaxed).max(0) as f32 / ctx.pixels_per_point()
}

/// The status bar (with any notch or punch-hole) and the navigation bar, in pixels, as MedusaActivity measured them
/// on this phone; -1 until it has.
#[cfg(target_os = "android")]
static SAFE_TOP: AtomicI32 = AtomicI32::new(-1);
#[cfg(target_os = "android")]
static SAFE_BOTTOM: AtomicI32 = AtomicI32::new(-1);

/// The system bars above and below the app (top, bottom), in points, once MedusaActivity has measured them.
#[cfg(target_os = "android")]
pub fn safe_insets(ctx: &Context) -> (Option<f32>, Option<f32>) {
    let ppp = ctx.pixels_per_point();
    let at = |v: &AtomicI32| Some(v.load(Ordering::Relaxed)).filter(|v| *v >= 0).map(|v| v as f32 / ppp);
    (at(&SAFE_TOP), at(&SAFE_BOTTOM))
}

/// Sends one of the keyboard bridge's commands to MedusaActivity's EditText (src/ime.rs).
#[cfg(target_os = "android")]
pub fn ime(cmd: crate::ime::Cmd) {
    use crate::ime::Cmd;
    use jni_sys::jvalue;
    let i = |v: i32| jvalue { i: v };
    let n = |v: usize| jvalue { i: i32::try_from(v).unwrap_or(i32::MAX) };
    match cmd {
        Cmd::Open { serial, field, text, sel, rect: [x, y, w, h] } => jni_exports::call_activity_text(c"imeOpen", c"(III[BIIIIIII)V", &text, |t| {
            vec![i(serial as i32), i(field.input_type()), i(field.ime_options()), t, n(sel.0), n(sel.1), i(x), i(y), i(w), i(h), i(field.max_len())]
        }),
        Cmd::Set { serial, base, text, sel } => {
            jni_exports::call_activity_text(c"imeSet", c"(II[BII)V", &text, |t| vec![i(serial as i32), i(base as i32), t, n(sel.0), n(sel.1)])
        }
        Cmd::Show { serial } => jni_exports::call_activity(c"imeShow", c"(I)V", &[i(serial as i32)]),
        Cmd::Move { serial, rect: [x, y, w, h] } => jni_exports::call_activity(c"imeMove", c"(IIIII)V", &[i(serial as i32), i(x), i(y), i(w), i(h)]),
        Cmd::Close { serial } => jni_exports::call_activity(c"imeClose", c"(I)V", &[i(serial as i32)]),
    }
}

/// A file the user picked with + (MedusaActivity.pickFile): its name and bytes, or why it can't be sent.
pub struct Picked {
    pub name: String,
    pub data: Result<Vec<u8>, String>,
}

/// Picked files, and a finished voice recording (16 kHz mono 16-bit, Ok) or why there is none (Err). Per thread in
/// tests, which run in parallel, so one test's phone never takes another's.
type Inbox = Mutex<(Vec<Picked>, Option<Result<Vec<u8>, String>>)>;
#[cfg(not(test))]
static INBOX: Inbox = Mutex::new((Vec::new(), None));
#[cfg(test)]
thread_local! { static INBOX: Inbox = const { Mutex::new((Vec::new(), None)) }; }

fn inbox<R>(f: impl FnOnce(&mut (Vec<Picked>, Option<Result<Vec<u8>, String>>)) -> R) -> R {
    #[cfg(not(test))]
    return f(&mut INBOX.lock().unwrap_or_else(|e| e.into_inner()));
    #[cfg(test)]
    INBOX.with(|m| f(&mut m.lock().unwrap_or_else(|e| e.into_inner())))
}

/// Opens Android's file picker; the pick arrives through `take_picked`.
pub fn pick_file() {
    #[cfg(target_os = "android")]
    jni_exports::call_activity(c"pickFile", c"()V", &[]);
}

/// Android's own share sheet, with a picture and the words that go with it (MedusaActivity.share).
pub fn share(png: &[u8], text: &str) {
    #[cfg(target_os = "android")]
    jni_exports::call_activity_bytes(c"share", c"([B[B)V", &[png, text.as_bytes()], |a| a);
    #[cfg(test)]
    SHARED.with(|s| s.borrow_mut().push((png.to_vec(), text.to_string())));
    #[cfg(not(any(target_os = "android", test)))]
    let _ = (png, text);
}

#[cfg(test)]
thread_local! {
    /// What was handed to Android's share sheet.
    pub static SHARED: std::cell::RefCell<Vec<(Vec<u8>, String)>> = const { std::cell::RefCell::new(Vec::new()) };
}

/// Starts recording for voice typing, or stops it; the recording arrives through `take_heard`. The phone writes it
/// down itself (voice.rs), or the paired PC does (POST /api/hear), so what is said never goes to Google.
pub fn listen() {
    #[cfg(target_os = "android")]
    jni_exports::call_activity(c"listen", c"()V", &[]);
}

/// How loud the recording is right now (0 to 1), for the mic's glow; 0 when not recording.
static LEVEL: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);

pub fn level() -> f32 {
    f32::from_bits(LEVEL.load(std::sync::atomic::Ordering::Relaxed))
}

#[cfg_attr(not(target_os = "android"), allow(dead_code))] // the activity is the only source
pub fn set_level(level: f32) {
    LEVEL.store(level.clamp(0.0, 1.0).to_bits(), std::sync::atomic::Ordering::Relaxed);
    wake();
}

pub fn take_picked() -> Vec<Picked> {
    inbox(|b| std::mem::take(&mut b.0))
}

pub fn take_heard() -> Option<Result<Vec<u8>, String>> {
    inbox(|b| b.1.take())
}

#[cfg_attr(not(any(target_os = "android", test)), allow(dead_code))] // the activity and tests are the sources
pub fn picked(p: Picked) {
    inbox(|b| b.0.push(p));
    wake();
}

#[cfg_attr(not(any(target_os = "android", test)), allow(dead_code))]
pub fn heard(h: Result<Vec<u8>, String>) {
    inbox(|b| b.1 = Some(h));
    wake();
}

/// Asks egui for a frame from any thread (a camera frame or state arrived). Does nothing before egui starts.
#[cfg_attr(not(any(target_os = "android", debug_assertions)), allow(dead_code))] // camera and keyboard sources only
pub fn wake() {
    if let Some(ctx) = CTX.get() {
        ctx.request_repaint();
    }
}

pub fn take_link() -> Option<String> {
    LINK.lock().ok()?.take()
}

#[cfg_attr(not(any(target_os = "android", debug_assertions)), allow(dead_code))] // desktop release has no link source
fn deliver(uri: String) {
    if uri.len() > 256 {
        return; // no valid pairing link is this long
    }
    if let Ok(mut slot) = LINK.lock() {
        *slot = Some(uri); // newest link wins
    }
    if let Some(ctx) = CTX.get() {
        ctx.request_repaint();
    }
}

#[cfg(target_os = "android")]
mod jni_exports {
    use jni_sys::{JNI_OK, JNIEnv, JavaVM, jboolean, jbyteArray, jclass, jint, jobject, jstring, jvalue};
    use std::ffi::CStr;

    /// Calls a void method of the activity that started the app (`haptic(int)`, `cameraStart()`, ...). Runs on
    /// egui's thread, which android-activity has already attached to the JVM; attaching again is a no-op. Any Java
    /// exception is cleared so a missing method can never crash the app.
    pub fn call_activity(name: &CStr, sig: &CStr, args: &[jvalue]) {
        with_activity(name, sig, |_, _| Some(args.to_vec()));
    }

    /// The same with a text argument, passed as a `byte[]` of UTF-8 (JNI's own strings are "modified UTF-8", which
    /// mangles emoji): `args` gets the array's value and builds the whole argument list around it.
    pub fn call_activity_text(name: &CStr, sig: &CStr, text: &str, args: impl FnOnce(jvalue) -> Vec<jvalue>) {
        call_activity_bytes(name, sig, &[text.as_bytes()], |a| args(a[0]));
    }

    /// The same with several `byte[]` arguments: `args` gets their values in order.
    pub fn call_activity_bytes(name: &CStr, sig: &CStr, bytes: &[&[u8]], args: impl FnOnce(Vec<jvalue>) -> Vec<jvalue>) {
        with_activity(name, sig, |env, keep| {
            let mut values = Vec::with_capacity(bytes.len());
            for b in bytes {
                let len = i32::try_from(b.len()).ok()?;
                // SAFETY: env is valid for this thread (with_activity attached it); the array is a local reference
                // that with_activity deletes after the call.
                unsafe {
                    let f = &**env;
                    let (new, set) = (f.NewByteArray?, f.SetByteArrayRegion?);
                    let arr = new(env, len);
                    if arr.is_null() {
                        return None;
                    }
                    keep.push(arr);
                    set(env, arr, 0, len, b.as_ptr() as *const i8);
                    values.push(jvalue { l: arr });
                }
            }
            Some(args(values))
        });
    }

    /// Finds `name` on the activity and calls it with the arguments `build` makes (None: no call). Local references
    /// `build` pushes to its list are deleted afterwards.
    fn with_activity(name: &CStr, sig: &CStr, build: impl FnOnce(*mut JNIEnv, &mut Vec<jobject>) -> Option<Vec<jvalue>>) {
        let Some(app) = crate::ANDROID.get() else { return };
        let (vm, activity) = (app.vm_as_ptr() as *mut JavaVM, app.activity_as_ptr() as jobject);
        if vm.is_null() || activity.is_null() {
            return;
        }
        // SAFETY: vm and activity come from android-activity and live as long as the process; every JNI
        // function pointer is checked before use and local references are deleted before returning.
        unsafe {
            let Some(attach) = (**vm).AttachCurrentThread else { return };
            let mut env: *mut JNIEnv = std::ptr::null_mut();
            if attach(vm, &mut env as *mut _ as *mut _, std::ptr::null_mut()) != JNI_OK || env.is_null() {
                return;
            }
            let f = &**env;
            let (Some(class_of), Some(method), Some(call), Some(check), Some(clear), Some(drop_ref)) = (
                f.GetObjectClass,
                f.GetMethodID,
                f.CallVoidMethodA,
                f.ExceptionCheck,
                f.ExceptionClear,
                f.DeleteLocalRef,
            ) else {
                return;
            };
            let class = class_of(env, activity);
            if class.is_null() {
                return;
            }
            let id = method(env, class, name.as_ptr(), sig.as_ptr());
            if check(env) != 0 {
                clear(env); // no such method: NoSuchMethodError
            }
            let mut locals = Vec::new();
            if !id.is_null()
                && let Some(args) = build(env, &mut locals)
            {
                call(env, activity, id, args.as_ptr());
            }
            if check(env) != 0 {
                clear(env);
            }
            for l in locals {
                drop_ref(env, l);
            }
            drop_ref(env, class);
        }
    }

    /// A Java string's text, read as UTF-16 (emoji included).
    ///
    /// SAFETY: `env` and `s` must be valid for the current native call.
    unsafe fn java_string(env: *mut JNIEnv, s: jstring) -> Option<String> {
        if s.is_null() {
            return None;
        }
        // SAFETY: as the caller promises; GetStringRegion copies exactly `len` units into the buffer.
        unsafe {
            let (length, region) = ((**env).GetStringLength?, (**env).GetStringRegion?);
            let len = length(env, s);
            let mut buf = vec![0u16; usize::try_from(len).ok()?];
            region(env, s, 0, len, buf.as_mut_ptr());
            Some(String::from_utf16_lossy(&buf))
        }
    }

    /// The keyboard changed the EditText (MedusaActivity coalesces a burst into one call): its change number, text
    /// and selection in UTF-16 offsets. UI thread.
    #[unsafe(no_mangle)]
    pub extern "system" fn Java_dev_medusa_remote_MedusaActivity_onImeState(
        env: *mut JNIEnv,
        _: jclass,
        serial: jint,
        version: jint,
        text: jstring,
        start: jint,
        end: jint,
    ) {
        // SAFETY: called by the JVM with a valid env and a live string.
        let Some(text) = (unsafe { java_string(env, text) }) else { return };
        let n = |x: jint| usize::try_from(x).unwrap_or(0);
        crate::ime::android_inbox::edit(crate::ime::Edit { serial: serial as u32, version: version as u32, text, sel: (n(start), n(end)) });
    }

    /// The keyboard's action key (Send, Done) for field `serial`: 1 Send, 2 anything else.
    #[unsafe(no_mangle)]
    pub extern "system" fn Java_dev_medusa_remote_MedusaActivity_onImeAction(_: *mut JNIEnv, _: jclass, serial: jint, action: jint) {
        crate::ime::android_inbox::action(serial as u32, crate::ime::Action::from_code(action));
    }

    /// The system gesture insets changed (pixels): the left one is the back gesture's strip.
    #[unsafe(no_mangle)]
    pub extern "system" fn Java_dev_medusa_remote_MedusaActivity_onGestureInsets(_: *mut JNIEnv, _: jclass, left: jint, _right: jint) {
        super::GESTURE_LEFT.store(left, super::Ordering::Relaxed);
        super::wake();
    }

    /// The system bars changed (pixels): the status bar with any cutout, and the navigation bar.
    #[unsafe(no_mangle)]
    pub extern "system" fn Java_dev_medusa_remote_MedusaActivity_onSafeInsets(_: *mut JNIEnv, _: jclass, top: jint, bottom: jint) {
        super::SAFE_TOP.store(top, super::Ordering::Relaxed);
        super::SAFE_BOTTOM.store(bottom, super::Ordering::Relaxed);
        super::wake();
    }

    #[unsafe(no_mangle)]
    pub extern "system" fn Java_dev_medusa_remote_MedusaActivity_onLink(env: *mut JNIEnv, _: jclass, uri: jstring) {
        if uri.is_null() {
            return;
        }
        // SAFETY: called by the JVM with a valid env and a live jstring; the chars are released before returning.
        unsafe {
            let (Some(get), Some(release)) = ((**env).GetStringUTFChars, (**env).ReleaseStringUTFChars) else { return };
            let chars = get(env, uri, std::ptr::null_mut());
            if chars.is_null() {
                return;
            }
            let s = CStr::from_ptr(chars).to_string_lossy().into_owned();
            release(env, uri, chars);
            super::deliver(s);
        }
    }

    #[unsafe(no_mangle)]
    pub extern "system" fn Java_dev_medusa_remote_MedusaActivity_onRemoteSecret(env: *mut JNIEnv, _: jclass, value: jstring) {
        if let Ok(mut slot) = super::VAULT.lock() {
            // SAFETY: Java supplies a local reference for the duration of this native call.
            *slot = unsafe { java_string(env, value) };
        }
    }

    #[unsafe(no_mangle)]
    pub extern "system" fn Java_dev_medusa_remote_MedusaActivity_onMotion(_: *mut JNIEnv, _: jclass, enabled: jboolean) {
        crate::motion::REDUCED.store(enabled == 0, std::sync::atomic::Ordering::Relaxed);
        if let Some(ctx) = super::CTX.get() {
            ctx.request_repaint();
        }
    }

    /// A direct ByteBuffer's bytes, or None. The JVM keeps the buffer alive for the duration of the native call.
    ///
    /// SAFETY: `env` and `buf` must be valid for the current native call; the slice must not outlive it.
    unsafe fn direct<'a>(env: *mut JNIEnv, buf: jobject) -> Option<&'a [u8]> {
        if buf.is_null() {
            return None;
        }
        // SAFETY: as the caller promises; both functions only read the buffer object.
        unsafe {
            let (addr, cap) = ((**env).GetDirectBufferAddress?, (**env).GetDirectBufferCapacity?);
            let (ptr, len) = (addr(env, buf) as *const u8, cap(env, buf));
            if ptr.is_null() || len <= 0 {
                return None;
            }
            Some(std::slice::from_raw_parts(ptr, len as usize))
        }
    }

    /// One camera frame from MedusaActivity's ImageReader thread: the three YUV_420_888 planes as direct buffers,
    /// their strides, the size and the sensor rotation. Copied into a `scanner::Frame` before returning (Java closes
    /// the Image right after), and only while the scanner is open.
    #[unsafe(no_mangle)]
    #[allow(clippy::too_many_arguments)]
    pub extern "system" fn Java_dev_medusa_remote_MedusaActivity_onFrame(
        env: *mut JNIEnv,
        _: jclass,
        y: jobject,
        y_stride: jint,
        u: jobject,
        v: jobject,
        uv_stride: jint,
        uv_pixel: jint,
        width: jint,
        height: jint,
        rotation: jint,
    ) {
        use crate::scanner::{android_camera, frame_from_yuv};
        if !android_camera::wants_frames() {
            return;
        }
        let n = |x: jint| usize::try_from(x).ok();
        let (Some(ys), Some(uvs), Some(uvp), Some(w), Some(h), Some(rot)) = (n(y_stride), n(uv_stride), n(uv_pixel), n(width), n(height), n(rotation)) else {
            return;
        };
        // SAFETY: called by the JVM with a valid env and live buffers that stay valid until this call returns.
        let planes = unsafe { (direct(env, y), direct(env, u), direct(env, v)) };
        let (Some(y), Some(u), Some(v)) = planes else { return };
        if let Some(frame) = frame_from_yuv(y, ys, u, v, uvs, uvp, w, h, rot as u32) {
            android_camera::submit(frame);
        }
    }

    /// A file picked with +, or why it can't be sent (`data` null). Any thread.
    #[unsafe(no_mangle)]
    pub extern "system" fn Java_dev_medusa_remote_MedusaActivity_onPicked(env: *mut JNIEnv, _: jclass, name: jstring, data: jbyteArray, error: jstring) {
        // SAFETY: called by the JVM with a valid env and live (or null) references; the bytes are copied out.
        let (name, bytes, error) = unsafe {
            let bytes = (|| {
                if data.is_null() {
                    return None;
                }
                let (len, region) = ((**env).GetArrayLength?, (**env).GetByteArrayRegion?);
                let n = len(env, data);
                let mut buf = vec![0u8; usize::try_from(n).ok()?];
                region(env, data, 0, n, buf.as_mut_ptr() as *mut i8);
                Some(buf)
            })();
            (java_string(env, name).unwrap_or_default(), bytes, java_string(env, error))
        };
        let data = match (bytes, error) {
            (Some(b), None) => Ok(b),
            (_, e) => Err(e.unwrap_or_else(|| "could not be read".into())),
        };
        super::picked(super::Picked { name, data });
    }

    /// The recording's loudness, ten times a second. Any thread.
    #[unsafe(no_mangle)]
    pub extern "system" fn Java_dev_medusa_remote_MedusaActivity_onLevel(_: *mut JNIEnv, _: jclass, level: f32) {
        super::set_level(level);
    }

    /// A finished recording (16 kHz mono 16-bit), or why there is none (`pcm` null). Any thread.
    #[unsafe(no_mangle)]
    pub extern "system" fn Java_dev_medusa_remote_MedusaActivity_onHeard(env: *mut JNIEnv, _: jclass, pcm: jbyteArray, error: jstring) {
        // SAFETY: called by the JVM with a valid env and live (or null) references; the bytes are copied out.
        let (bytes, error) = unsafe {
            let bytes = (|| {
                if pcm.is_null() {
                    return None;
                }
                let (len, region) = ((**env).GetArrayLength?, (**env).GetByteArrayRegion?);
                let n = len(env, pcm);
                let mut buf = vec![0u8; usize::try_from(n).ok()?];
                region(env, pcm, 0, n, buf.as_mut_ptr() as *mut i8);
                Some(buf)
            })();
            (bytes, java_string(env, error))
        };
        super::heard(match (bytes, error) {
            (Some(b), None) => Ok(b),
            (_, e) => Err(e.unwrap_or_else(|| "The recording couldn't be read".into())),
        });
    }

    /// The speech model is out of the APK and at `path` (MedusaActivity.copyVoiceModel). Any thread.
    #[unsafe(no_mangle)]
    pub extern "system" fn Java_dev_medusa_remote_MedusaActivity_onVoiceModel(env: *mut JNIEnv, _: jclass, path: jstring) {
        // SAFETY: called by the JVM with a valid env and a live string.
        if let Some(path) = unsafe { java_string(env, path) } {
            crate::voice::set_model(path);
        }
    }

    /// The camera's state changed (MedusaActivity `CAM_*`, the same numbers as `scanner::CamState`).
    #[unsafe(no_mangle)]
    pub extern "system" fn Java_dev_medusa_remote_MedusaActivity_onCamera(_: *mut JNIEnv, _: jclass, state: jint) {
        crate::scanner::android_camera::set_state(state);
    }
}
