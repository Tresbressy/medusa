//! medusa-hear: speech to text for the PC app and, through it, the phone.
//!
//!   medusa-hear serve <dir>        gets the model into <dir> if it is missing, then answers requests on stdin:
//!                                  a JSON line {"samples": n, "words": [..]} followed by n little-endian f32
//!                                  samples (16 kHz mono). Each answer is one JSON line on stdout: {"text", "ms"} or
//!                                  {"error"}. While it downloads it writes {"getting", "of"} lines, then {"ready"}.
//!   medusa-hear file <dir> <wav>   prints what a 16 kHz mono 16-bit WAV says, and how long that took.
use medusa_hear::{Ear, FILES, Result, SOURCE, from_i16, sha256};
use serde_json::json;
use std::io::{BufRead, Read, Write};
use std::path::Path;
use std::time::Instant;

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let run = match args.get(1).map(String::as_str) {
        Some("serve") if args.len() == 3 => serve(Path::new(&args[2])),
        Some("file") if args.len() == 4 => file(Path::new(&args[2]), Path::new(&args[3])),
        _ => Err("usage: medusa-hear serve <dir> | medusa-hear file <dir> <wav>".into()),
    };
    if let Err(e) = run {
        say(json!({ "error": e.to_string() }));
        std::process::exit(1);
    }
}

fn say(v: serde_json::Value) {
    let mut out = std::io::stdout().lock();
    let _ = writeln!(out, "{v}");
    let _ = out.flush();
}

/// Downloads whichever model files are missing or do not match their SHA-256, each to a temporary name first so a
/// cut or changed download never counts.
fn fetch(dir: &Path) -> Result<()> {
    std::fs::create_dir_all(dir)?;
    for (name, sum) in FILES {
        let path = dir.join(name);
        if std::fs::read(&path).is_ok_and(|b| sha256(&b) == sum) {
            continue;
        }
        let res = ureq::get(format!("{SOURCE}{name}")).call()?;
        let total: u64 = res.headers().get("content-length").and_then(|v| v.to_str().ok()?.parse().ok()).unwrap_or(0);
        let mut body = res.into_body().into_with_config().limit(200 << 20).reader();
        let part = dir.join(format!("{name}.part"));
        let mut out = std::fs::File::create(&part)?;
        let (mut done, mut told, mut buf) = (0u64, 0u64, vec![0u8; 1 << 16]);
        loop {
            let n = body.read(&mut buf)?;
            if n == 0 {
                break;
            }
            out.write_all(&buf[..n])?;
            done += n as u64;
            if total > 1 << 20 && done - told >= 1 << 20 {
                told = done;
                say(json!({ "getting": done, "of": total }));
            }
        }
        out.sync_all()?;
        drop(out);
        if sha256(&std::fs::read(&part)?) != sum {
            let _ = std::fs::remove_file(&part);
            return Err(format!("The speech model file {name} did not match its checksum. Try again").into());
        }
        std::fs::rename(part, path)?;
    }
    Ok(())
}

fn serve(dir: &Path) -> Result<()> {
    fetch(dir)?;
    let mut ear = Ear::load(dir)?;
    say(json!({ "ready": true }));
    let mut input = std::io::stdin().lock();
    let mut line = String::new();
    loop {
        line.clear();
        if input.read_line(&mut line)? == 0 {
            return Ok(()); // the app closed our stdin: it quit
        }
        let ask: serde_json::Value = serde_json::from_str(&line)?;
        let n = ask["samples"].as_u64().ok_or("no sample count")? as usize;
        let mut bytes = vec![0u8; n * 4];
        input.read_exact(&mut bytes)?;
        let pcm: Vec<f32> = bytes.as_chunks::<4>().0.iter().map(|&b| f32::from_le_bytes(b)).collect();
        let words: Vec<String> = serde_json::from_value(ask["words"].clone()).unwrap_or_default();
        let at = Instant::now();
        match ear.hear(&pcm, &words) {
            Ok(text) => say(json!({ "text": text, "ms": at.elapsed().as_millis() as u64 })),
            Err(e) => say(json!({ "error": e.to_string() })),
        }
    }
}

fn file(dir: &Path, wav: &Path) -> Result<()> {
    fetch(dir)?;
    let at = Instant::now();
    let mut ear = Ear::load(dir)?;
    let loaded = at.elapsed().as_millis() as u64;
    let data = std::fs::read(wav)?;
    // the samples follow the "data" chunk header; this reads plain PCM WAVs only
    let start = data.windows(4).position(|w| w == b"data").ok_or("not a WAV")? + 8;
    let pcm = from_i16(&data[start..]);
    for trim in [true, false] {
        ear.trim = trim;
        let at = Instant::now();
        let text = ear.hear(&pcm, &["Medusa".into(), "Codex".into()])?;
        let ms = at.elapsed().as_millis() as u64;
        say(json!({ "text": text, "ms": ms, "trim": trim, "load_ms": loaded, "audio_ms": pcm.len() / 16 }));
    }
    Ok(())
}
