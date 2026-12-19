//! Voice typing on the phone itself: whisper.cpp with the speech model that ships inside the APK
//! (assets/voice.bin, copied out once by MedusaActivity.copyVoiceModel). Without it (a build without the
//! `voice` feature, or the copy hasn't finished) the recording goes to the paired PC instead (api::spawn_hear).

use std::sync::Mutex;

/// Where the model file is, once the activity has copied it out of the APK.
static MODEL: Mutex<Option<String>> = Mutex::new(None);

#[cfg_attr(not(target_os = "android"), allow(dead_code))] // only the activity (and the CI test) sets it
pub fn set_model(path: String) {
    *MODEL.lock().unwrap_or_else(|e| e.into_inner()) = Some(path);
}

/// Whether this phone can write a recording down itself.
pub fn ready() -> bool {
    cfg!(feature = "voice") && cpu_fits() && MODEL.lock().unwrap_or_else(|e| e.into_inner()).is_some()
}

/// whisper.cpp is built for armv8.2 dot products and half floats (android/build.sh); an older core would crash on them.
fn cpu_fits() -> bool {
    #[cfg(target_arch = "aarch64")]
    return std::arch::is_aarch64_feature_detected!("dotprod") && std::arch::is_aarch64_feature_detected!("fp16");
    #[cfg(not(target_arch = "aarch64"))]
    true // a desktop build (the CI test below) is built for its own processor
}

/// Loads the model in the background while the user is still talking, so the first recording is quick.
pub fn warm() {
    #[cfg(feature = "voice")]
    if ready() {
        std::thread::spawn(|| {
            let _ = engine::with(|_| Ok(String::new()));
        });
    }
}

/// What a recording (16 kHz mono 16-bit) says, tidied. `words` are spellings to prefer. Blocks: call off the UI thread.
#[cfg_attr(not(feature = "voice"), allow(unused_variables))]
pub fn hear(pcm: &[u8], words: &[&str]) -> Result<String, String> {
    let samples: Vec<f32> = pcm.as_chunks::<2>().0.iter().map(|&b| i16::from_le_bytes(b) as f32 / 32768.0).collect();
    if loudness(&samples) < 0.004 {
        return Ok(String::new()); // quieter than a whisper across the whole clip: nothing was said
    }
    #[cfg(feature = "voice")]
    return engine::with(|e| e.hear(&samples, words)).map(|t| spell(&tidy(&t), words));
    #[cfg(not(feature = "voice"))]
    Err("This phone app was built without voice typing".into())
}

#[cfg(feature = "voice")]
mod engine {
    use whisper_rs::{FullParams, SamplingStrategy, WhisperContext, WhisperContextParameters};

    pub struct Engine(WhisperContext);
    static ENGINE: std::sync::Mutex<Option<Engine>> = std::sync::Mutex::new(None);

    /// Runs `f` with the loaded model, loading it the first time. One recording at a time.
    pub fn with(f: impl FnOnce(&Engine) -> Result<String, String>) -> Result<String, String> {
        let mut slot = ENGINE.lock().unwrap_or_else(|e| e.into_inner());
        if slot.is_none() {
            let path = super::MODEL.lock().unwrap_or_else(|e| e.into_inner()).clone().ok_or("The voice model isn't ready yet")?;
            let ctx = WhisperContext::new_with_params(&path, WhisperContextParameters::default())
                .map_err(|e| format!("The voice model couldn't load ({e})"))?;
            *slot = Some(Engine(ctx));
        }
        f(slot.as_ref().expect("loaded above"))
    }

    impl Engine {
        pub fn hear(&self, samples: &[f32], words: &[&str]) -> Result<String, String> {
            let mut state = self.0.create_state().map_err(|e| e.to_string())?;
            let mut p = FullParams::new(SamplingStrategy::BeamSearch { beam_size: 3, patience: -1.0 });
            let threads = std::thread::available_parallelism().map_or(4, |n| n.get()).clamp(2, 6);
            p.set_n_threads(threads as i32);
            p.set_language(Some("en"));
            p.set_no_timestamps(true);
            p.set_single_segment(false);
            // the encoder reads 30 s windows; a shorter clip only needs its own length (50 positions a second) plus
            // a second of margin, like the PC's trimmed encoder (hear/src/lib.rs). Longer clips keep the full window.
            let secs = samples.len() as f32 / 16000.0;
            if secs <= 29.0 {
                p.set_audio_ctx((secs * 50.0).ceil() as i32 + 50);
            }
            p.set_print_progress(false);
            p.set_print_realtime(false);
            p.set_print_special(false);
            p.set_print_timestamps(false);
            // the names the user says most, so the model spells them right; also sets a punctuated style
            let prompt = format!("Medusa task for{}.", super::hint(words));
            p.set_initial_prompt(&prompt);
            state.full(p, samples).map_err(|e| e.to_string())?;
            let mut text = String::new();
            for i in 0..state.full_n_segments() {
                if let Some(s) = state.get_segment(i) {
                    text.push_str(&s.to_str_lossy().map_err(|e| e.to_string())?);
                }
            }
            Ok(text)
        }
    }
}

/// " Medusa, Claude, Codex." for the prompt.
#[cfg_attr(not(feature = "voice"), allow(dead_code))] // only the engine uses it
fn hint(words: &[&str]) -> String {
    let words: Vec<&str> = words.iter().map(|w| w.trim()).filter(|w| !w.is_empty()).collect();
    if words.is_empty() { String::new() } else { format!(" {}.", words.join(", ")) }
}

fn loudness(pcm: &[f32]) -> f32 {
    if pcm.is_empty() {
        return 0.0;
    }
    (pcm.iter().map(|s| s * s).sum::<f32>() / pcm.len() as f32).sqrt()
}

// tidy and spell match the PC's (hear/src/lib.rs), so both apps clean up a transcript the same way.

/// Drops sound tags like [BLANK_AUDIO] or (keyboard clicking) and fillers (um, uh), and starts with a capital.
#[cfg_attr(not(feature = "voice"), allow(dead_code))] // only the engine uses it
pub fn tidy(text: &str) -> String {
    let mut out = String::new();
    let mut depth = 0;
    for c in text.chars() {
        match c {
            '[' | '(' => depth += 1,
            ']' | ')' if depth > 0 => depth -= 1,
            _ if depth == 0 => out.push(c),
            _ => {}
        }
    }
    const FILLERS: [&str; 7] = ["um", "umm", "uh", "uhh", "uhm", "erm", "hmm"];
    let words: Vec<&str> = out
        .split_whitespace()
        .filter(|w| !FILLERS.contains(&w.trim_matches(|c: char| !c.is_alphanumeric()).to_lowercase().as_str()))
        .collect();
    let mut text = words.join(" ");
    if let Some(first) = text.chars().next() {
        text.replace_range(..first.len_utf8(), &first.to_uppercase().to_string());
    }
    text
}

/// The hinted words in their own spelling ("codex" becomes "Codex").
#[cfg_attr(not(feature = "voice"), allow(dead_code))] // only the engine uses it
pub fn spell(text: &str, words: &[&str]) -> String {
    let mut out = String::with_capacity(text.len());
    for (i, token) in text.split(' ').enumerate() {
        if i > 0 {
            out.push(' ');
        }
        let core = token.trim_end_matches(|c: char| c.is_ascii_punctuation());
        match words.iter().find(|w| w.eq_ignore_ascii_case(core)) {
            Some(w) => out.extend([*w, &token[core.len()..]]),
            None => out.push_str(token),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_transcript_is_tidied_and_names_keep_their_spelling() {
        let words = ["Medusa", "Codex"];
        assert_eq!(spell(&tidy(" [BLANK_AUDIO] um, ask codex to fix medusa. "), &words), "Ask Codex to fix Medusa.");
        assert_eq!(hint(&words), " Medusa, Codex.");
    }

    #[test]
    fn silence_is_no_words_without_the_model() {
        assert_eq!(hear(&[0; 3200], &[]), Ok(String::new()));
    }

    /// The real engine on the model the APK ships, on a recording of real speech. android-apk.yml runs it after
    /// downloading the model; elsewhere it is skipped (ignored), since it needs both files.
    #[cfg(feature = "voice")]
    #[test]
    #[ignore]
    fn the_bundled_model_writes_down_real_speech() {
        let wav = std::fs::read(std::env::var("MEDUSA_VOICE_WAV").expect("MEDUSA_VOICE_WAV: a 16 kHz mono 16-bit wav")).unwrap();
        set_model(concat!(env!("CARGO_MANIFEST_DIR"), "/assets/voice.bin").into());
        assert!(ready());
        let mut text = String::new();
        for round in ["first (loads the model)", "again"] {
            let start = std::time::Instant::now();
            text = hear(&wav[44..], &["Medusa"]).unwrap(); // after the canonical wav header
            println!("{round}: {:.1} s of speech in {:.2} s: {text}", (wav.len() - 44) as f32 / 32000.0, start.elapsed().as_secs_f32());
        }
        assert!(text.to_lowercase().contains("ask not what your country can do for you"), "{text}");
    }
}
