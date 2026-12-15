//! Deep links, the system "remove animations" switch and the scanner's camera, between Rust and
//! android/MedusaActivity.java over JNI. Links land in one slot that `App::ui` drains, so a link that arrives before
//! egui starts is not lost. Camera frames and states go to src/scanner.rs.
use eframe::egui::Context;
use std::sync::{Mutex, OnceLock};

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

/// Asks egui for a frame from any thread (a camera frame or state arrived). Does nothing before egui starts.
#[cfg_attr(not(any(target_os = "android", debug_assertions)), allow(dead_code))] // camera sources only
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
    use jni_sys::{JNI_OK, JNIEnv, JavaVM, jboolean, jclass, jint, jobject, jstring, jvalue};
    use std::ffi::CStr;

    /// Calls a void method of the activity that started the app (`haptic(int)`, `cameraStart()`, ...). Runs on
    /// egui's thread, which android-activity has already attached to the JVM; attaching again is a no-op. Any Java
    /// exception is cleared so a missing method can never crash the app.
    pub fn call_activity(name: &CStr, sig: &CStr, args: &[jvalue]) {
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
            if !id.is_null() {
                call(env, activity, id, args.as_ptr());
            }
            if check(env) != 0 {
                clear(env);
            }
            drop_ref(env, class);
        }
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

    /// The camera's state changed (MedusaActivity `CAM_*`, the same numbers as `scanner::CamState`).
    #[unsafe(no_mangle)]
    pub extern "system" fn Java_dev_medusa_remote_MedusaActivity_onCamera(_: *mut JNIEnv, _: jclass, state: jint) {
        crate::scanner::android_camera::set_state(state);
    }
}
