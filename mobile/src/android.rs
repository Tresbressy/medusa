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
    use jni_sys::{JNIEnv, jboolean, jclass, jstring};
    use std::ffi::CStr;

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
