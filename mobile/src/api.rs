//! Medusa LAN API (see API.md): types, the SSE reader thread and actions.
use eframe::egui::Context;
use serde::Deserialize;
use std::io::BufRead;
use std::sync::mpsc::Sender;
use std::time::Duration;

/// Reads `null` as the field's empty value: the desktop is JavaScript, and one null must not drop a whole update.
fn nullable<'de, D: serde::Deserializer<'de>, T: Default + Deserialize<'de>>(d: D) -> Result<T, D::Error> {
    Ok(Option::<T>::deserialize(d)?.unwrap_or_default())
}

#[derive(Deserialize, Default, Clone, Debug)]
#[serde(default)]
pub struct Snapshot {
    #[serde(deserialize_with = "nullable")]
    pub app: String,
    #[serde(deserialize_with = "nullable")]
    pub version: u32,
    #[serde(deserialize_with = "nullable")]
    pub root: String,
    #[serde(deserialize_with = "nullable")]
    pub refreshing: bool,
    #[serde(deserialize_with = "nullable")]
    pub agents: Vec<Agent>,
    #[serde(deserialize_with = "nullable")]
    pub runs: Vec<Run>,
    #[serde(deserialize_with = "nullable")]
    pub events: Vec<Event>,
}

#[derive(Deserialize, Default, Clone, Debug)]
#[serde(default)]
pub struct Agent {
    #[serde(deserialize_with = "nullable")]
    pub id: String,
    #[serde(deserialize_with = "nullable")]
    pub provider: String,
    #[serde(deserialize_with = "nullable")]
    pub label: String,
    #[serde(deserialize_with = "nullable")]
    pub model: String,
    #[serde(deserialize_with = "nullable")]
    pub ready: bool,
    #[serde(deserialize_with = "nullable")]
    pub status: String,
    pub left: Option<f32>,
}

#[derive(Deserialize, Default, Clone, Debug)]
#[serde(default)]
pub struct Run {
    #[serde(deserialize_with = "nullable")]
    pub id: String,
    #[serde(deserialize_with = "nullable")]
    pub goal: String,
    #[serde(deserialize_with = "nullable")]
    pub status: String,
    #[serde(deserialize_with = "nullable")]
    pub created: f64,
    #[serde(deserialize_with = "nullable")]
    pub branch: String,
    #[serde(deserialize_with = "nullable")]
    pub tasks: Vec<Task>,
}

#[derive(Deserialize, Default, Clone, Debug)]
#[serde(default)]
pub struct Task {
    #[serde(deserialize_with = "nullable")]
    pub id: String,
    #[serde(deserialize_with = "nullable")]
    pub title: String,
    #[serde(deserialize_with = "nullable")]
    pub status: String,
    #[serde(deserialize_with = "nullable")]
    pub worker: String,
    #[serde(deserialize_with = "nullable")]
    pub skill: String,
    #[serde(deserialize_with = "nullable")]
    pub attempts: u32,
    pub started: Option<f64>,
}

#[derive(Deserialize, Default, Clone, Debug)]
#[serde(default)]
pub struct Event {
    #[serde(deserialize_with = "nullable")]
    pub at: f64,
    #[serde(deserialize_with = "nullable")]
    pub message: String,
    pub run: Option<String>,
}

pub enum Msg {
    Live(Box<Snapshot>),
    Down(String),
    Done(Result<(), String>),
}

/// Reads `/api/events` until the receiver is dropped, reconnecting with backoff.
pub fn spawn_stream(base: String, token: String, tx: Sender<Msg>, ctx: Context) {
    std::thread::spawn(move || {
        let agent: ureq::Agent = ureq::Agent::config_builder()
            .timeout_connect(Some(Duration::from_secs(5)))
            // server pings every 15 s, so a silent minute means the link is dead
            .timeout_per_read(Some(Duration::from_secs(40)))
            .build()
            .into();
        let mut backoff = 1;
        loop {
            let reason = match read_stream(&agent, &base, &token, &tx, &ctx, &mut backoff) {
                Some(r) => r,
                None => return, // UI dropped this connection
            };
            if tx.send(Msg::Down(reason)).is_err() {
                return;
            }
            ctx.request_repaint();
            std::thread::sleep(Duration::from_secs(backoff));
            backoff = (backoff * 2).min(30);
        }
    });
}

/// Returns why the stream ended, or None when the UI no longer listens.
fn read_stream(
    agent: &ureq::Agent,
    base: &str,
    token: &str,
    tx: &Sender<Msg>,
    ctx: &Context,
    backoff: &mut u64,
) -> Option<String> {
    // Bearer header instead of ?token= so the token never lands in URLs or logs.
    let resp = match agent
        .get(format!("{base}/api/events"))
        .header("Authorization", format!("Bearer {token}"))
        .call()
    {
        Ok(r) => r,
        Err(ureq::Error::StatusCode(401)) => return Some("Wrong token".into()),
        Err(e) => return Some(e.to_string()),
    };
    let mut data = String::new();
    for line in std::io::BufReader::new(resp.into_body().into_reader()).lines() {
        let line = match line {
            Ok(l) => l,
            Err(e) => return Some(e.to_string()),
        };
        if let Some(d) = line.strip_prefix("data:") {
            if !data.is_empty() {
                data.push('\n');
            }
            data.push_str(d.strip_prefix(' ').unwrap_or(d));
        } else if line.is_empty() && !data.is_empty() {
            match serde_json::from_str::<Snapshot>(&data) {
                Ok(s) => {
                    *backoff = 1;
                    tx.send(Msg::Live(Box::new(s))).ok()?;
                    ctx.request_repaint();
                }
                Err(e) => eprintln!("bad snapshot: {e}"),
            }
            data.clear();
        }
    }
    Some("Connection closed".into())
}

/// POST /api/action on a short-lived thread; the result comes back as Msg::Done.
pub fn spawn_action(base: String, token: String, body: serde_json::Value, tx: Sender<Msg>, ctx: Context) {
    std::thread::spawn(move || {
        let agent: ureq::Agent = ureq::Agent::config_builder()
            .timeout_global(Some(Duration::from_secs(15)))
            .http_status_as_error(false)
            .build()
            .into();
        let res = agent
            .post(format!("{base}/api/action"))
            .header("Authorization", format!("Bearer {token}"))
            .content_type("application/json")
            .send(body.to_string());
        let out = match res {
            Ok(mut r) => {
                let v: serde_json::Value =
                    serde_json::from_str(&r.body_mut().read_to_string().unwrap_or_default()).unwrap_or_default();
                if v["ok"] == true {
                    Ok(())
                } else if r.status() == 401 {
                    Err("Wrong token".into())
                } else {
                    Err(v["error"].as_str().map(String::from).unwrap_or_else(|| format!("HTTP {}", r.status())))
                }
            }
            Err(e) => Err(e.to_string()),
        };
        let _ = tx.send(Msg::Done(out));
        ctx.request_repaint();
    });
}

// ---------------------------------------------------------------- pairing (API.md "Pairing")

/// Where and how to pair: a private-LAN IPv4 literal, a port and a one-time code. Built only by `pair_target`.
#[derive(Clone, Debug, PartialEq)]
pub struct Target {
    pub host: String,
    pub port: String,
    pub code: String,
}

pub const CODE_CHARS: &str = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/// Validates host, port and code the same way for typed input and for deep links.
pub fn pair_target(host: &str, port: &str, code: &str) -> Result<Target, &'static str> {
    let ip: std::net::Ipv4Addr = host.parse().map_err(|_| "Enter the desktop's IP address, like 192.168.1.20")?;
    if !ip.is_private() || ip.to_string() != host {
        return Err("Use the desktop's Wi-Fi address (192.168.x.x, 10.x.x.x or 172.16-31.x.x)");
    }
    let port_ok = (1..=5).contains(&port.len()) && port.bytes().all(|b| b.is_ascii_digit()) && !port.starts_with('0');
    if !port_ok || port.parse::<u16>().is_err() {
        return Err("Port is a number like 47821");
    }
    if code.len() != 6 || !code.chars().all(|c| CODE_CHARS.contains(c)) {
        return Err("The code is 6 letters and digits, shown under the QR code");
    }
    Ok(Target { host: host.into(), port: port.into(), code: code.into() })
}

/// Accepts exactly `medusa://pair?host=<LAN IPv4>:<port>&code=<code>` (parameters in any order, each once).
pub fn parse_link(uri: &str) -> Option<Target> {
    let query = uri.strip_prefix("medusa://pair?")?;
    if query.contains(['#', '@', '/', '\\', ' ', '+']) {
        return None;
    }
    let (mut host, mut code) = (None, None);
    for kv in query.split('&') {
        let (k, v) = kv.split_once('=')?;
        let slot = match k {
            "host" => &mut host,
            "code" => &mut code,
            _ => return None,
        };
        if slot.replace(v).is_some() {
            return None; // duplicate parameter
        }
    }
    // Chrome may escape the colon in the query; nothing else may be escaped
    let host = host?.replacen("%3A", ":", 1).replacen("%3a", ":", 1);
    let (h, p) = host.split_once(':')?;
    if host.contains('%') {
        return None;
    }
    pair_target(h, p, code?).ok()
}

/// What the user should do about a failed exchange (API.md status table).
pub fn pair_error(status: u16, error: &str) -> String {
    match (status, error) {
        (401, _) | (_, "invalid_code") => "Wrong code. Check the 6 characters on the desktop and try again.".into(),
        (410, _) | (_, "code_expired") => "This code expired or was already used. Tap New code on the desktop and scan again.".into(),
        (429, _) | (_, "too_many_attempts") => "Too many wrong tries, so the code was cancelled. Make a new code on the desktop.".into(),
        (400, _) => "The desktop did not accept that code. Check it and try again.".into(),
        (404, _) => "This desktop app has no QR pairing yet. Update Medusa, or use a token under Advanced.".into(),
        _ => format!("Pairing failed (HTTP {status}). Try a new code on the desktop."),
    }
}

/// POST /api/pair with no bearer token and no redirects; the result is the desktop's token or a message to show.
pub fn spawn_pair(t: Target, tx: Sender<Result<String, String>>, ctx: Context) {
    std::thread::spawn(move || {
        let agent: ureq::Agent = ureq::Agent::config_builder()
            .timeout_global(Some(Duration::from_secs(10)))
            .http_status_as_error(false)
            .max_redirects(0)
            .build()
            .into();
        let res = agent
            .post(format!("http://{}:{}/api/pair", t.host, t.port))
            .content_type("application/json")
            .send(serde_json::json!({ "code": t.code }).to_string());
        let out = match res {
            Ok(mut r) => {
                let body = r.body_mut().with_config().limit(4096).read_to_string().unwrap_or_default();
                let v: serde_json::Value = serde_json::from_str(&body).unwrap_or_default();
                let token = v["token"].as_str().unwrap_or_default();
                if r.status() == 200 && valid_token(token) {
                    Ok(token.to_string())
                } else {
                    Err(pair_error(r.status().as_u16(), v["error"].as_str().unwrap_or_default()))
                }
            }
            Err(_) => Err(format!("Can't reach {}:{}. Same Wi-Fi? Is Phone remote on in Medusa?", t.host, t.port)),
        };
        let _ = tx.send(out);
        ctx.request_repaint();
    });
}

/// A token we will put in an Authorization header: printable ASCII, no spaces, sane length.
fn valid_token(t: &str) -> bool {
    (8..=512).contains(&t.len()) && t.bytes().all(|b| b.is_ascii_graphic())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn links_accept_only_lan_pairing() {
        let ok = Target { host: "192.168.1.20".into(), port: "47821".into(), code: "K7MW3P".into() };
        assert_eq!(parse_link("medusa://pair?host=192.168.1.20:47821&code=K7MW3P"), Some(ok.clone()));
        assert_eq!(parse_link("medusa://pair?code=K7MW3P&host=192.168.1.20%3A47821"), Some(ok));
        assert!(parse_link("medusa://pair?host=10.0.0.5:80&code=ABCDEF").is_some());
        assert!(parse_link("medusa://pair?host=172.31.255.1:65535&code=ABCDEF").is_some());
        for bad in [
            "",
            "https://pair?host=192.168.1.20:47821&code=K7MW3P",
            "medusa://evil?host=192.168.1.20:47821&code=K7MW3P",
            "MEDUSA://pair?host=192.168.1.20:47821&code=K7MW3P",
            "medusa://pair?host=8.8.8.8:47821&code=K7MW3P",            // public address
            "medusa://pair?host=127.0.0.1:47821&code=K7MW3P",          // loopback
            "medusa://pair?host=172.32.0.1:47821&code=K7MW3P",         // outside 172.16/12
            "medusa://pair?host=evil.com:47821&code=K7MW3P",           // names
            "medusa://pair?host=192.168.001.20:47821&code=K7MW3P",     // non-canonical
            "medusa://pair?host=192.168.1.20&code=K7MW3P",             // no port
            "medusa://pair?host=192.168.1.20:0&code=K7MW3P",
            "medusa://pair?host=192.168.1.20:65536&code=K7MW3P",
            "medusa://pair?host=192.168.1.20:+80&code=K7MW3P",
            "medusa://pair?host=192.168.1.20:047821&code=K7MW3P",
            "medusa://pair?host=192.168.1.20:47821&code=k7mw3p",       // lower case
            "medusa://pair?host=192.168.1.20:47821&code=K7MW3O",       // O is not in the alphabet
            "medusa://pair?host=192.168.1.20:47821&code=K7MW3PX",
            "medusa://pair?host=192.168.1.20:47821&code=K7MW3P&code=ABCDEF", // duplicate
            "medusa://pair?host=192.168.1.20:47821&host=10.0.0.1:1&code=K7MW3P",
            "medusa://pair?host=192.168.1.20:47821&code=K7MW3P&token=x",  // unknown parameter
            "medusa://pair?host=192.168.1.20:47821&code=K7MW3P#frag",
            "medusa://pair?host=user@192.168.1.20:47821&code=K7MW3P",
            "medusa://pair?host=192.168.1.20:47821/x&code=K7MW3P",
            "medusa://pair?host=192.168.1.20%3A47821%3A1&code=K7MW3P",
            "medusa://pair?host=192.168.1.20:47821&code",
        ] {
            assert_eq!(parse_link(bad), None, "{bad}");
        }
    }

    #[test]
    fn typed_input_uses_the_same_rules() {
        assert!(pair_target("192.168.1.20", "47821", "K7MW3P").is_ok());
        assert!(pair_target(" 192.168.1.20", "47821", "K7MW3P").is_err());
        assert!(pair_target("192.168.1.20", "", "K7MW3P").is_err());
        assert!(pair_target("192.168.1.20", "47821", "").is_err());
    }

    #[test]
    fn pairing_errors_say_what_to_do() {
        assert!(pair_error(401, "invalid_code").starts_with("Wrong code"));
        assert!(pair_error(410, "code_expired").contains("New code"));
        assert!(pair_error(429, "too_many_attempts").contains("new code"));
        assert!(pair_error(404, "").contains("Advanced"));
        assert!(pair_error(500, "").contains("HTTP 500"));
        assert!(valid_token("0123456789abcdef"));
        assert!(!valid_token("has space inside"));
        assert!(!valid_token("short"));
    }

    #[test]
    fn snapshot_with_nulls_and_unknown_values_still_parses() {
        // JavaScript writes null for anything it has no value for; one null must not drop the whole update.
        let json = r#"{"app":"Medusa","version":1,"root":null,"refreshing":null,
            "agents":[{"id":"a","provider":"Codex","label":null,"model":null,"ready":null,"status":null,"left":null}],
            "runs":[{"id":"r1","goal":null,"status":"exploded","created":null,"branch":null,"extra":{"x":1},
                "tasks":[{"id":"t1","title":null,"status":"teleporting","worker":null,"skill":null,"attempts":null,"started":null}]},
                {"id":"r2","goal":"Ok","tasks":null}],
            "events":[{"at":null,"message":null,"run":null}]}"#;
        let s: Snapshot = serde_json::from_str(json).expect("nulls are read as empty values");
        assert_eq!(s.root, "");
        assert_eq!(s.runs[0].goal, "");
        assert_eq!(s.runs[0].status, "exploded");
        assert_eq!(s.runs[0].tasks[0].worker, "");
        assert_eq!(s.runs[0].tasks[0].attempts, 0);
        assert!(s.runs[1].tasks.is_empty());
        assert_eq!(s.events[0].message, "");
        let empty: Snapshot = serde_json::from_str("{}").unwrap();
        assert!(empty.runs.is_empty());
    }

    #[test]
    fn parses_api_md_example() {
        let md = include_str!("../API.md");
        let json = md.split("```json").nth(1).unwrap().split("```").next().unwrap();
        let s: super::Snapshot = serde_json::from_str(json).unwrap();
        assert_eq!(s.app, "Medusa");
        assert_eq!(s.agents[0].left, Some(64.0));
        assert_eq!(s.runs[0].tasks[0].status, "running");
        assert_eq!(s.runs[0].tasks[0].started, Some(1797240100000.0));
        assert_eq!(s.events[0].run.as_deref(), Some("r1"));
    }
}
