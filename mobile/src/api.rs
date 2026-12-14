//! Medusa LAN API (see API.md): types, the SSE reader thread and actions.
use eframe::egui::Context;
use serde::Deserialize;
use std::io::BufRead;
use std::sync::mpsc::Sender;
use std::time::Duration;

#[derive(Deserialize, Default, Clone, Debug)]
#[serde(default)]
pub struct Snapshot {
    pub app: String,
    pub version: u32,
    pub root: String,
    pub refreshing: bool,
    pub agents: Vec<Agent>,
    pub runs: Vec<Run>,
    pub events: Vec<Event>,
}

#[derive(Deserialize, Default, Clone, Debug)]
#[serde(default)]
pub struct Agent {
    pub id: String,
    pub provider: String,
    pub label: String,
    pub model: String,
    pub ready: bool,
    pub status: String,
    pub left: Option<f32>,
}

#[derive(Deserialize, Default, Clone, Debug)]
#[serde(default)]
pub struct Run {
    pub id: String,
    pub goal: String,
    pub status: String,
    pub created: f64,
    pub branch: String,
    pub tasks: Vec<Task>,
}

#[derive(Deserialize, Default, Clone, Debug)]
#[serde(default)]
pub struct Task {
    pub id: String,
    pub title: String,
    pub status: String,
    pub worker: String,
    pub skill: String,
    pub attempts: u32,
    pub started: Option<f64>,
}

#[derive(Deserialize, Default, Clone, Debug)]
#[serde(default)]
pub struct Event {
    pub at: f64,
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

#[cfg(test)]
mod tests {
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
