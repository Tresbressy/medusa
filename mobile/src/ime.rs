//! The soft keyboard on Android.
//!
//! NativeActivity has no text editor: its content view returns no `InputConnection`, so the keyboard falls back to
//! sending bare key events. Voice typing, the word-by-word swipe on Backspace, held Backspace, autocorrect and
//! the clipboard chip all need an editor to talk to, so none of them worked. The view hierarchy cannot draw over
//! NativeActivity's surface either (the surface belongs to Rust), so a visible Android field over ours is not an
//! option.
//!
//! So each egui text field is mirrored into one real, never drawn `EditText` that MedusaActivity owns. While a field
//! has egui's focus, that EditText has Android's focus and the keyboard talks to it like to any app's field; every
//! change it makes (text, selection) comes back here and replaces the field's text and cursor. egui keeps drawing
//! the field and placing the cursor on a tap; a change made on this side (a tap, a hardware key, the app clearing
//! the composer) goes the other way. Both sides count the keyboard's changes, and a change from this side made
//! against an older count is dropped, so neither side ever overwrites the other's newer text.
//!
//! The bridge is only on in the Android build (and in tests, which read the commands it would send); elsewhere the
//! fields are plain egui `TextEdit`s.
use eframe::egui::{
    Context, Id, Response,
    text::{CCursor, CCursorRange},
    text_edit::TextEditState,
};

/// What a field holds, which picks the keyboard Android shows for it.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Field {
    /// The composer: sentences over several lines, autocorrect on, the Enter key reads Send.
    Prose,
    /// A desktop's address: an IP or a host name.
    Address,
    /// A port number.
    Number,
    /// The six-character pairing code: capitals, no suggestions.
    Code,
    /// The pairing token: no suggestions and nothing learned from it.
    Secret,
    /// Searching runs: one line, the Enter key reads Search (it puts the keyboard away; results show as you type).
    Search,
}

/// android.text.InputType and android.view.inputmethod.EditorInfo
#[cfg_attr(not(any(target_os = "android", test)), allow(dead_code))]
mod android_consts {
    pub const CLASS_TEXT: i32 = 0x1;
    pub const CLASS_NUMBER: i32 = 0x2;
    pub const VARIATION_URI: i32 = 0x10;
    pub const VARIATION_VISIBLE_PASSWORD: i32 = 0x90;
    pub const CAP_CHARACTERS: i32 = 0x1000;
    pub const CAP_SENTENCES: i32 = 0x4000;
    pub const AUTO_CORRECT: i32 = 0x8000;
    pub const MULTI_LINE: i32 = 0x20000;
    pub const NO_SUGGESTIONS: i32 = 0x80000;
    pub const ACTION_SEARCH: i32 = 3;
    pub const ACTION_SEND: i32 = 4;
    pub const ACTION_DONE: i32 = 6;
    pub const NO_PERSONALIZED_LEARNING: i32 = 0x0100_0000;
    pub const NO_FULLSCREEN: i32 = 0x0200_0000;
}
#[cfg_attr(not(any(target_os = "android", test)), allow(unused_imports))]
use android_consts::*;

#[cfg_attr(not(any(target_os = "android", test)), allow(dead_code))] // read by the JNI side and the tests
impl Field {
    /// The EditText's `inputType`.
    pub fn input_type(self) -> i32 {
        match self {
            Field::Prose => CLASS_TEXT | CAP_SENTENCES | AUTO_CORRECT | MULTI_LINE,
            Field::Address => CLASS_TEXT | VARIATION_URI,
            Field::Number => CLASS_NUMBER,
            Field::Code => CLASS_TEXT | VARIATION_VISIBLE_PASSWORD | CAP_CHARACTERS | NO_SUGGESTIONS,
            Field::Secret => CLASS_TEXT | VARIATION_VISIBLE_PASSWORD | NO_SUGGESTIONS,
            Field::Search => CLASS_TEXT | AUTO_CORRECT,
        }
    }

    /// The most characters the EditText takes (0: no limit). The code field is held to six on Android's side
    /// too: trimmed only here, a fast typist would see a seventh character flash in and the keyboard's
    /// composition restart as this side cut it back.
    pub fn max_len(self) -> i32 {
        match self {
            Field::Code => 6,
            _ => 0,
        }
    }

    /// The EditText's `imeOptions`: the Enter key's action, never the full-screen editor.
    pub fn ime_options(self) -> i32 {
        match self {
            Field::Prose => ACTION_SEND | NO_FULLSCREEN,
            Field::Secret => ACTION_DONE | NO_FULLSCREEN | NO_PERSONALIZED_LEARNING,
            Field::Search => ACTION_SEARCH | NO_FULLSCREEN,
            _ => ACTION_DONE | NO_FULLSCREEN,
        }
    }
}

/// The keyboard's action key (or Enter on a field whose Enter does not break the line).
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Action {
    Send,
    Done,
}

impl Action {
    /// MedusaActivity's numbers: 1 Send, anything else Done.
    #[cfg_attr(not(target_os = "android"), allow(dead_code))] // only the JNI callback reads them
    pub fn from_code(code: i32) -> Self {
        if code == 1 { Action::Send } else { Action::Done }
    }
}

/// A field's place on screen in window pixels: x, y, width, height.
pub type PxRect = [i32; 4];

/// What the bridge asks MedusaActivity to do. Selections are UTF-16 offsets, as Android counts them.
#[derive(Clone, PartialEq, Debug)]
pub enum Cmd {
    /// A field took the focus: set the EditText up for it, give it the keyboard and show the keyboard.
    Open { serial: u32, field: Field, text: String, sel: (usize, usize), rect: PxRect },
    /// This side changed the text or selection, based on the keyboard's change number `base`.
    Set { serial: u32, base: u32, text: String, sel: (usize, usize) },
    /// The focused field was tapped again: show the keyboard if it was put away.
    Show { serial: u32 },
    /// The focused field moved (the keyboard came up, the composer grew).
    Move { serial: u32, rect: PxRect },
    /// The field lost the focus: hide the keyboard.
    Close { serial: u32 },
}

/// The EditText's state after the keyboard changed it: its change number, text and selection (UTF-16, the
/// selection's anchor first).
#[derive(Clone, PartialEq, Debug)]
pub struct Edit {
    pub serial: u32,
    pub version: u32,
    pub text: String,
    pub sel: (usize, usize),
}

/// Lives in egui's memory, so every field reaches it and each test's context has its own.
#[derive(Clone, Default)]
struct Bridge {
    on: bool,
    /// Counts the fields opened; MedusaActivity drops anything meant for an older one.
    serial: u32,
    active: Option<Id>,
    /// The keyboard's change number last taken in.
    version: u32,
    /// The text and selection (character indices) both sides agree on.
    text: String,
    sel: (usize, usize),
    rect: PxRect,
    /// From MedusaActivity, waiting for the field's next frame.
    edit: Option<Edit>,
    actions: Vec<(u32, Action)>,
    /// A field gave the keyboard up; the Close waits for the end of the frame, or of the next one when another
    /// widget took the focus, because a field that takes over sends Open instead (MedusaActivity restarts the
    /// input on it) and a Close first would drop the keyboard and bring it straight back up: a flicker.
    closing: Option<Closing>,
    out: Vec<Cmd>,
    /// Everything sent so far (tests only read it).
    #[cfg(test)]
    log: Vec<Cmd>,
}

#[derive(Clone, Copy)]
struct Closing {
    serial: u32,
    /// Frames still to wait for another field to take over.
    wait: u8,
}

fn key() -> Id {
    Id::unique("medusa-ime-bridge")
}

fn with<R>(ctx: &Context, f: impl FnOnce(&mut Bridge) -> R) -> R {
    ctx.data_mut(|d| f(d.get_temp_mut_or_default::<Bridge>(key())))
}

/// Turns the bridge on for this context (Android does at every frame; tests do it once).
#[cfg_attr(not(any(target_os = "android", test)), allow(dead_code))]
pub fn enable(ctx: &Context) {
    with(ctx, |b| b.on = true);
}

/// Start of a frame: takes in what the keyboard did since the last one.
pub fn begin_frame(ctx: &Context) {
    #[cfg(target_os = "android")]
    {
        enable(ctx);
        let (edit, actions) = android_inbox::take();
        if edit.is_some() || !actions.is_empty() {
            deliver(ctx, edit, actions);
        }
    }
    #[cfg(not(target_os = "android"))]
    let _ = ctx;
}

/// What MedusaActivity reported: the newest state, and any action keys pressed.
#[cfg_attr(not(any(target_os = "android", test)), allow(dead_code))]
pub fn deliver(ctx: &Context, edit: Option<Edit>, actions: Vec<(u32, Action)>) {
    with(ctx, |b| {
        if let Some(e) = edit
            && e.serial == b.serial
        {
            b.edit = Some(e);
        }
        b.actions.extend(actions.into_iter().filter(|(g, _)| *g == b.serial));
    });
    ctx.request_repaint();
}

/// Keeps a text field and the keyboard's EditText in step. Call it right after the field's `TextEdit` with its
/// response and text. Returns the keyboard's action key when it was pressed for this field.
pub fn sync(ctx: &Context, resp: &Response, text: &mut String, field: Field) -> Option<Action> {
    if !with(ctx, |b| b.on) {
        return None;
    }
    let id = resp.id;
    let active = with(ctx, |b| b.active);
    if !resp.has_focus() {
        if active == Some(id) {
            close(ctx);
        }
        return None;
    }
    let ppp = ctx.pixels_per_point();
    let r = resp.rect;
    let rect = [(r.left() * ppp).round() as i32, (r.top() * ppp).round() as i32, (r.width() * ppp).round() as i32, (r.height() * ppp).round() as i32];
    let mut state = TextEditState::load(ctx, id).unwrap_or_default();
    let sel = selection(&state, text);
    if active != Some(id) {
        with(ctx, |b| {
            // another field had it (or just gave it up): no Close, the Open below hands the keyboard over
            b.closing = None;
            b.serial += 1;
            (b.active, b.version, b.edit, b.rect) = (Some(id), 0, None, rect);
            b.actions.clear();
            (b.text, b.sel) = (text.clone(), sel);
            let sel = (utf16_at(text, sel.0), utf16_at(text, sel.1));
            b.out.push(Cmd::Open { serial: b.serial, field, text: text.clone(), sel, rect });
        });
        return None;
    }
    let edit = with(ctx, |b| b.edit.take().filter(|e| e.version > b.version));
    if let Some(e) = edit {
        // the keyboard's newer text and selection replace the field's
        *text = e.text;
        let sel = (char_at(text, e.sel.0), char_at(text, e.sel.1));
        state.cursor.set_char_range(Some(CCursorRange { primary: CCursor::new(sel.1), secondary: CCursor::new(sel.0), h_pos: None }));
        state.store(ctx, id);
        with(ctx, |b| (b.version, b.text, b.sel) = (e.version, text.clone(), sel));
        ctx.request_repaint();
    } else {
        with(ctx, |b| {
            if b.text != *text || b.sel != sel {
                let s16 = (utf16_at(text, sel.0), utf16_at(text, sel.1));
                b.out.push(Cmd::Set { serial: b.serial, base: b.version, text: text.clone(), sel: s16 });
                (b.text, b.sel) = (text.clone(), sel);
            }
        });
    }
    with(ctx, |b| {
        if resp.clicked() {
            b.out.push(Cmd::Show { serial: b.serial });
        }
        if b.rect != rect {
            b.rect = rect;
            b.out.push(Cmd::Move { serial: b.serial, rect });
        }
        let serial = b.serial;
        let mut action = None;
        for (g, a) in b.actions.drain(..) {
            if g == serial {
                action = Some(a);
            }
        }
        action
    })
}

/// End of a frame: a field that lost the focus without being drawn again (its screen went away) gives the
/// keyboard up too. Returns the commands to send to MedusaActivity, in order.
pub fn end_frame(ctx: &Context) -> Vec<Cmd> {
    if !with(ctx, |b| b.on) {
        return Vec::new();
    }
    let focused = ctx.memory(|m| m.focused());
    let active = with(ctx, |b| b.active);
    if active.is_some() && active != focused {
        close(ctx);
    }
    with(ctx, |b| {
        if let Some(c) = b.closing {
            // a widget that has the focus now may be a field that opens next frame: give it that frame
            if c.wait > 0 && focused.is_some() {
                b.closing = Some(Closing { wait: c.wait - 1, ..c });
            } else {
                b.closing = None;
                b.out.push(Cmd::Close { serial: c.serial });
            }
        }
    });
    // the keyboard is MedusaActivity's: egui must never also ask NativeActivity for one (it would hide ours)
    ctx.output_mut(|o| o.ime = None);
    with(ctx, |b| {
        let out = std::mem::take(&mut b.out);
        #[cfg(test)]
        b.log.extend(out.iter().cloned());
        out
    })
}

/// Brings the keyboard back up for the field that has it (the user put it away and asks again, say with the
/// composer's mic). Nothing when no field has it.
pub fn show(ctx: &Context) {
    with(ctx, |b| {
        if b.on && b.active.is_some() {
            b.out.push(Cmd::Show { serial: b.serial });
        }
    });
}

fn close(ctx: &Context) {
    with(ctx, |b| {
        b.closing = Some(Closing { serial: b.serial, wait: 1 });
        (b.active, b.edit) = (None, None);
        b.actions.clear();
    });
}

/// Everything the bridge has sent in this context.
#[cfg(test)]
pub fn log(ctx: &Context) -> Vec<Cmd> {
    with(ctx, |b| b.log.clone())
}

/// The current field's number, as MedusaActivity would echo it.
#[cfg(test)]
pub fn serial(ctx: &Context) -> u32 {
    with(ctx, |b| b.serial)
}

/// The selection in character indices, anchor first; a field without a cursor yet has it at the end.
fn selection(state: &TextEditState, text: &str) -> (usize, usize) {
    let n = text.chars().count();
    match state.cursor.char_range() {
        Some(r) => (r.secondary.index.0.min(n), r.primary.index.0.min(n)),
        None => (n, n),
    }
}

/// The UTF-16 offset of character `ch` in `text`.
pub fn utf16_at(text: &str, ch: usize) -> usize {
    text.chars().take(ch).map(char::len_utf16).sum()
}

/// The character index at UTF-16 offset `u` (inside a surrogate pair: the character after it).
pub fn char_at(text: &str, u: usize) -> usize {
    let mut units = 0;
    for (i, c) in text.chars().enumerate() {
        if units >= u {
            return i;
        }
        units += c.len_utf16();
    }
    text.chars().count()
}

/// MedusaActivity's callbacks land here (any thread) until the next frame takes them.
#[cfg(target_os = "android")]
pub mod android_inbox {
    use super::{Action, Edit};
    use std::sync::Mutex;

    /// The newest state and the action keys pressed since the last frame.
    type Inbox = (Option<Edit>, Vec<(u32, Action)>);

    static INBOX: Mutex<Inbox> = Mutex::new((None, Vec::new()));

    pub fn edit(e: Edit) {
        if let Ok(mut i) = INBOX.lock() {
            i.0 = Some(e); // the newest state wins
        }
        crate::android::wake();
    }

    pub fn action(serial: u32, a: Action) {
        if let Ok(mut i) = INBOX.lock() {
            i.1.push((serial, a));
        }
        crate::android::wake();
    }

    pub fn take() -> Inbox {
        INBOX.lock().map(|mut i| (i.0.take(), std::mem::take(&mut i.1))).unwrap_or_default()
    }
}
