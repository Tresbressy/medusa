//! Speech to text on this computer: Whisper tiny.en (OpenAI's English model, 8-bit, about 42 MB), run by candle
//! (pure Rust, no GPU, no C++ toolchain). It writes punctuation and capitals itself; `tidy` takes out what it
//! hears but nobody meant to type (um, uh, [BLANK_AUDIO]), and a short hint primes the words this app uses so they
//! come out spelled right (Medusa, Codex, the repo's name).
use candle_core::{D, Device, IndexOp, Tensor};
use candle_transformers::models::whisper::{self as w, Config, audio, quantized_model};
use std::collections::HashMap;
use std::path::Path;

pub type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;

/// Where the model's three files come from: one fixed revision of the repository, so they never change under us.
pub const SOURCE: &str = "https://huggingface.co/lmz/candle-whisper/resolve/02d8350e5402f18725eadb6101b4963d181b0b5e/";
/// Each file with its SHA-256 at that revision. A file that does not match is never used.
pub const FILES: [(&str, &str); 3] = [
    ("config-tiny-en.json", "b5366317df280f79e6cc366f259f379674f81a8721d458acf2e00680ccb10b1d"),
    ("tokenizer-tiny-en.json", "5eb60cec1e77aeeb6869a2bb5a8e01a84c3fe5d072d75369343021fe6f5310d0"),
    ("model-tiny-en-q80.gguf", "07997efe0b8d3577fc45d9b307ef578a01346f4088a5da4bd92377aaa3f72986"),
];

/// The model files in `dir` that are missing or don't match their SHA-256, as (name, expected sum). Only these
/// are downloaded; a file that is present and matches is used as it is.
pub fn missing(dir: &Path) -> Vec<(&'static str, &'static str)> {
    FILES.into_iter().filter(|(name, sum)| !std::fs::read(dir.join(name)).is_ok_and(|b| sha256(&b) == *sum)).collect()
}

/// The SHA-256 of `bytes` as lower-case hex.
pub fn sha256(bytes: &[u8]) -> String {
    use sha2::Digest;
    sha2::Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

pub struct Ear {
    model: quantized_model::Whisper,
    config: Config,
    filters: Vec<f32>,
    vocab: Vocab,
    device: Device,
    /// Encode a short clip at its own length (the default) instead of a full 30 s window. `file` compares both.
    pub trim: bool,
}

impl Ear {
    /// Loads the model from `dir`, which holds `FILES`.
    pub fn load(dir: &Path) -> Result<Self> {
        let device = Device::Cpu;
        let config: Config = serde_json::from_slice(&std::fs::read(dir.join(FILES[0].0))?)?;
        let vocab = Vocab::read(&std::fs::read(dir.join(FILES[1].0))?)?;
        let vb = quantized_model::VarBuilder::from_gguf(dir.join(FILES[2].0), &device)?;
        let model = quantized_model::Whisper::load(&vb, config.clone())?;
        let filters = mel_filters(config.num_mel_bins);
        Ok(Ear { model, config, filters, vocab, device, trim: true })
    }

    /// What was said in `pcm` (16 kHz mono, -1..1), tidied. `words` are spellings to prefer (names, the repo).
    /// Silence and noise give "".
    pub fn hear(&mut self, pcm: &[f32], words: &[String]) -> Result<String> {
        if loudness(pcm) < 0.004 {
            return Ok(String::new()); // quieter than a whisper across the whole clip: nothing was said
        }
        let n_mels = self.config.num_mel_bins;
        let mel = audio::pcm_to_mel(&self.config, pcm, &self.filters);
        let frames = mel.len() / n_mels;
        let mel = Tensor::from_vec(mel, (1, n_mels, frames), &self.device)?;
        // the clip's own frames; the rest is the padding pcm_to_mel adds
        let content = pcm.len() / w::HOP_LENGTH;
        let hint = self.vocab.encode(&hint(words));
        let mut out = String::new();
        let mut seek = 0;
        while seek < content {
            let size = (content - seek).min(w::N_FRAMES);
            // A short clip is encoded at its own length plus a second of quiet, not padded to 30 s: the encoder's
            // cost grows with its input, and the model still sees the clip end in silence as it was trained to.
            let len = if self.trim { (size + 100).min(w::N_FRAMES) } else { w::N_FRAMES };
            let segment = mel.narrow(2, seek, len.min(frames - seek))?;
            seek += size;
            let audio = self.model.encoder.forward(&segment, true)?;
            if let Some(text) = self.decode(&audio, &hint)? {
                out.push_str(&text);
                out.push(' ');
            }
        }
        Ok(spell(&tidy(&out), words))
    }

    /// Greedy decoding of one 30 s window, or None when the model hears no speech in it.
    fn decode(&mut self, audio: &Tensor, hint: &[u32]) -> Result<Option<String>> {
        let v = &self.vocab;
        let mut tokens = Vec::new();
        if !hint.is_empty() {
            tokens.push(v.prev);
            tokens.extend(hint.iter().rev().take(100).rev()); // the model's limit for a prompt is half its context
        }
        tokens.extend([v.sot, v.no_timestamps]);
        let start = tokens.len();
        // never: timestamps, the special tokens, and what the model's config suppresses
        let mut mask = vec![0f32; self.config.vocab_size];
        for &t in &self.config.suppress_tokens {
            mask[t as usize] = f32::NEG_INFINITY;
        }
        for m in mask.iter_mut().skip(v.eot as usize + 1) {
            *m = f32::NEG_INFINITY;
        }
        let mask = Tensor::new(mask.as_slice(), &self.device)?;
        for i in 0..self.config.max_target_positions / 2 {
            let input = Tensor::new(tokens.as_slice(), &self.device)?.unsqueeze(0)?;
            let ys = self.model.decoder.forward(&input, audio, i == 0)?;
            let last = ys.dim(1)? - 1;
            let logits = self.model.decoder.final_linear(&ys.i((..1, last..))?)?.i(0)?.i(0)?;
            if i == 0 {
                let probs = candle_nn::ops::softmax(&logits, D::Minus1)?;
                if probs.i(v.no_speech as usize)?.to_scalar::<f32>()? > w::NO_SPEECH_THRESHOLD as f32 {
                    return Ok(None);
                }
            }
            let next = logits.broadcast_add(&mask)?.argmax(D::Minus1)?.to_scalar::<u32>()?;
            if next == v.eot || tokens.len() >= self.config.max_target_positions {
                break;
            }
            tokens.push(next);
        }
        Ok(Some(v.decode(&tokens[start..])))
    }
}

/// The hint the model reads as "what was said before": the words to spell right, in a sentence of their own.
fn hint(words: &[String]) -> String {
    let words: Vec<&str> = words.iter().map(|w| w.trim()).filter(|w| !w.is_empty()).collect();
    if words.is_empty() { String::new() } else { format!(" {}.", words.join(", ")) }
}

/// Root mean square of the clip.
fn loudness(pcm: &[f32]) -> f32 {
    if pcm.is_empty() {
        return 0.0;
    }
    (pcm.iter().map(|x| x * x).sum::<f32>() / pcm.len() as f32).sqrt()
}

/// Light clean-up of what the model wrote: no sound tags ([BLANK_AUDIO], (music)), no fillers (um, uh), one space
/// between words, a capital to start.
/// The hinted words in their own spelling ("codex" becomes "Codex"), wherever the model wrote them in another case.
pub fn spell(text: &str, words: &[String]) -> String {
    let mut out = String::with_capacity(text.len());
    for (i, token) in text.split(' ').enumerate() {
        if i > 0 {
            out.push(' ');
        }
        let core = token.trim_end_matches(|c: char| c.is_ascii_punctuation());
        match words.iter().find(|w| w.eq_ignore_ascii_case(core)) {
            Some(w) => out.extend([w.as_str(), &token[core.len()..]]),
            None => out.push_str(token),
        }
    }
    out
}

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

/// The model's tokens as text: its byte-level BPE vocabulary, read from the tokenizer file.
struct Vocab {
    to_id: HashMap<String, u32>,
    to_text: HashMap<u32, String>,
    eot: u32,
    sot: u32,
    prev: u32,
    no_timestamps: u32,
    no_speech: u32,
}

impl Vocab {
    fn read(json: &[u8]) -> Result<Self> {
        let v: serde_json::Value = serde_json::from_slice(json)?;
        let mut to_id: HashMap<String, u32> = HashMap::new();
        if let Some(map) = v["model"]["vocab"].as_object() {
            for (k, id) in map {
                to_id.insert(k.clone(), id.as_u64().ok_or("bad vocab")? as u32);
            }
        }
        for t in v["added_tokens"].as_array().into_iter().flatten() {
            if let (Some(k), Some(id)) = (t["content"].as_str(), t["id"].as_u64()) {
                to_id.insert(k.into(), id as u32);
            }
        }
        let id = |k: &str| to_id.get(k).copied().ok_or_else(|| format!("no {k} in the tokenizer"));
        let (eot, sot, prev, no_timestamps) = (id(w::EOT_TOKEN)?, id(w::SOT_TOKEN)?, id("<|startofprev|>")?, id(w::NO_TIMESTAMPS_TOKEN)?);
        let no_speech = w::NO_SPEECH_TOKENS.iter().find_map(|k| to_id.get(*k).copied()).ok_or("no no-speech token")?;
        let to_text = to_id.iter().map(|(k, &i)| (i, k.clone())).collect();
        Ok(Vocab { to_id, to_text, eot, sot, prev, no_timestamps, no_speech })
    }

    fn decode(&self, tokens: &[u32]) -> String {
        let back = &byte_map().1;
        let bytes: Vec<u8> = tokens
            .iter()
            .filter(|&&t| t < self.eot)
            .filter_map(|t| self.to_text.get(t))
            .flat_map(|s| s.chars().filter_map(|c| back.get(&c).copied()).collect::<Vec<_>>())
            .collect();
        String::from_utf8_lossy(&bytes).into_owned()
    }

    /// Text to tokens by longest match. Not always the model's own split, but every piece is a real token and the
    /// pieces spell the text exactly, which is all a hint needs.
    fn encode(&self, text: &str) -> Vec<u32> {
        let map = &byte_map().0;
        let chars: Vec<char> = text.bytes().map(|b| map[b as usize]).collect();
        let mut out = Vec::new();
        let mut i = 0;
        while i < chars.len() {
            let found = (i + 1..=chars.len().min(i + 24)).rev().find_map(|j| {
                let s: String = chars[i..j].iter().collect();
                self.to_id.get(&s).filter(|&&id| id < self.eot).map(|&id| (id, j))
            });
            match found {
                Some((id, j)) => {
                    out.push(id);
                    i = j;
                }
                None => i += 1,
            }
        }
        out
    }
}

/// GPT-2's byte-to-character table, both ways: printable bytes stand for themselves, the rest shift to 256 and up.
fn byte_map() -> &'static ([char; 256], HashMap<char, u8>) {
    static MAP: std::sync::OnceLock<([char; 256], HashMap<char, u8>)> = std::sync::OnceLock::new();
    MAP.get_or_init(|| {
        let mut to = ['\0'; 256];
        let mut n = 0;
        for b in 0..256u32 {
            let printable = (33..=126).contains(&b) || (161..=172).contains(&b) || (174..=255).contains(&b);
            to[b as usize] = if printable {
                char::from_u32(b).unwrap()
            } else {
                n += 1;
                char::from_u32(255 + n).unwrap()
            };
        }
        let back = to.iter().enumerate().map(|(b, &c)| (c, b as u8)).collect();
        (to, back)
    })
}

/// Whisper's mel filter bank (librosa's slaney mel scale and normalisation, 16 kHz, a 400-sample FFT): `n_mels`
/// rows of 201 weights.
pub fn mel_filters(n_mels: usize) -> Vec<f32> {
    let (sr, n_fft) = (16000.0f64, 400usize);
    let bins = n_fft / 2 + 1;
    // slaney: linear below 1 kHz, logarithmic above
    let (f_sp, min_log_hz) = (200.0 / 3.0, 1000.0);
    let min_log_mel = min_log_hz / f_sp;
    let logstep = 6.4f64.ln() / 27.0;
    let hz_to_mel = |f: f64| if f >= min_log_hz { min_log_mel + (f / min_log_hz).ln() / logstep } else { f / f_sp };
    let mel_to_hz = |m: f64| if m >= min_log_mel { min_log_hz * (logstep * (m - min_log_mel)).exp() } else { f_sp * m };
    let top = hz_to_mel(sr / 2.0);
    let points: Vec<f64> = (0..n_mels + 2).map(|i| mel_to_hz(top * i as f64 / (n_mels + 1) as f64)).collect();
    let fft: Vec<f64> = (0..bins).map(|i| i as f64 * sr / n_fft as f64).collect();
    let mut out = vec![0f32; n_mels * bins];
    for m in 0..n_mels {
        let (lo, mid, hi) = (points[m], points[m + 1], points[m + 2]);
        let norm = 2.0 / (hi - lo);
        for (k, &f) in fft.iter().enumerate() {
            let up = (f - lo) / (mid - lo);
            let down = (hi - f) / (hi - mid);
            out[m * bins + k] = (up.min(down).max(0.0) * norm) as f32;
        }
    }
    out
}

/// 16-bit little-endian samples to -1..1.
pub fn from_i16(bytes: &[u8]) -> Vec<f32> {
    bytes.as_chunks::<2>().0.iter().map(|&b| i16::from_le_bytes(b) as f32 / 32768.0).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_model_is_pinned_to_one_revision_and_checked_by_sha256() {
        assert_eq!(sha256(b"abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        assert!(!SOURCE.contains("/main/"), "a branch can move; a commit cannot");
        for (name, sum) in FILES {
            assert!(sum.len() == 64 && sum.bytes().all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase()), "{name}");
        }
    }

    #[test]
    fn only_files_that_match_their_checksum_count_as_downloaded() {
        let dir = std::env::temp_dir().join(format!("medusa-hear-missing-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(missing(&dir).len(), 3, "an empty folder needs every file");
        // A file with the right name but the wrong bytes (a cut download, a swapped file) is still missing.
        std::fs::write(dir.join(FILES[0].0), b"not the model config").unwrap();
        assert_eq!(missing(&dir).len(), 3);
        // A leftover partial download is never mistaken for the file.
        std::fs::write(dir.join(format!("{}.part", FILES[1].0)), b"half").unwrap();
        assert!(missing(&dir).iter().any(|(n, _)| *n == FILES[1].0));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn tidy_drops_sound_tags_and_fillers_and_starts_with_a_capital() {
        assert_eq!(tidy(" [BLANK_AUDIO] um, add a dark mode toggle (keyboard clicking) uh to settings. "), "Add a dark mode toggle to settings.");
        assert_eq!(tidy("  "), "");
        assert_eq!(tidy("hmm. Fix the build."), "Fix the build.");
    }

    #[test]
    fn mel_filters_are_triangles_that_tile_the_spectrum() {
        let f = mel_filters(80);
        assert_eq!(f.len(), 80 * 201);
        assert!(f.iter().all(|&x| x >= 0.0));
        // every filter has some weight, and the first starts at 0 Hz
        assert!((0..80).all(|m| f[m * 201..(m + 1) * 201].iter().any(|&x| x > 0.0)));
        assert_eq!(f[0], 0.0);
        // slaney normalisation: a filter's weights sum to about 2 / its width in Hz times the bin spacing (40 Hz)
        let first: f32 = f[..201].iter().sum();
        assert!(first > 0.02 && first < 0.04, "{first}");
    }

    #[test]
    fn bytes_round_trip_through_the_character_table() {
        let (to, back) = byte_map();
        assert_eq!(to[b'a' as usize], 'a');
        assert_eq!(to[b' ' as usize], 'Ġ');
        assert!((0..=255u8).all(|b| back[&to[b as usize]] == b));
    }

    #[test]
    fn sixteen_bit_samples_scale_to_one() {
        assert_eq!(from_i16(&[0, 0x80, 0xff, 0x7f, 0, 0]), vec![-1.0, 32767.0 / 32768.0, 0.0]);
    }

    #[test]
    fn hinted_words_keep_their_spelling() {
        let words = ["Codex".to_string(), "Medusa".into()];
        assert_eq!(spell("Ask, codex to fix MEDUSA's medusa. Codexes stay.", &words), "Ask, Codex to fix MEDUSA's Medusa. Codexes stay.");
    }

    #[test]
    fn a_hint_reads_as_one_sentence() {
        assert_eq!(hint(&["Medusa".into(), " ".into(), "Codex".into()]), " Medusa, Codex.");
        assert_eq!(hint(&[]), "");
    }
}
