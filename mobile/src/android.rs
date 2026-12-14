//! Deep links and the system "remove animations" switch, sent by android/MedusaActivity.java over JNI.
//! Links land in one slot that `App::ui` drains, so a link that arrives before egui starts is not lost.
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
    jni_exports::haptic(kind as i32);
    #[cfg(not(target_os = "android"))]
    let _ = kind;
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
    use jni_sys::{JNI_OK, JNIEnv, JavaVM, jboolean, jclass, jobject, jstring, jvalue};
    use std::ffi::CStr;

    /// Calls `MedusaActivity.haptic(int)` on the activity that started the app. Runs on egui's thread, which
    /// android-activity has already attached to the JVM; attaching again is a no-op. Any Java exception is
    /// cleared so a missing method can never crash the app.
    pub fn haptic(kind: i32) {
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
            let id = method(env, class, c"haptic".as_ptr(), c"(I)V".as_ptr());
            if !id.is_null() {
                let args = [jvalue { i: kind }];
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
}
