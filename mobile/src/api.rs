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
    /// The repo's approval level, `ask`, `auto` or `full`; empty from an older desktop, read as `auto`.
    #[serde(deserialize_with = "nullable")]
    pub access: String,
    /// The repo's thinking power, `low`, `medium`, `high` or `max`: how strong the next run's models are. Empty
    /// from an older desktop, read as `high`.
    #[serde(deserialize_with = "nullable")]
    pub power: String,
    pub pool: Option<Pool>,
    #[serde(deserialize_with = "nullable")]
    pub refreshing: bool,
    #[serde(deserialize_with = "nullable")]
    pub agents: Vec<Agent>,
    /// Editors and agents on the PC that use Medusa (its Connections page). Empty while that is off or from an older
    /// desktop.
    #[serde(deserialize_with = "nullable")]
    pub connections: Vec<Connection>,
    #[serde(deserialize_with = "nullable")]
    pub runs: Vec<Run>,
    #[serde(deserialize_with = "nullable")]
    pub events: Vec<Event>,
    /// Goals kept to start again, newest first (desktops older than the field send none).
    #[serde(deserialize_with = "nullable")]
    pub saved: Vec<String>,
    /// Goals the desktop starts by itself at a time, soonest first.
    #[serde(deserialize_with = "nullable")]
    pub schedules: Vec<Schedule>,
    /// The PC's last benchmark of Medusa against one plain agent call; None before the first or from an older
    /// desktop.
    #[serde(deserialize_with = "nullable")]
    pub bench: Option<Bench>,
    /// Finished work the agents may not change, newest first; None from a desktop that can't set work in stone.
    #[serde(deserialize_with = "nullable")]
    pub stones: Option<Vec<Stone>>,
}

/// Work set in stone, in the desktop's own words; the lines it holds stay on the desktop.
#[derive(Deserialize, Default, Clone, Debug, PartialEq)]
#[serde(default)]
pub struct Stone {
    #[serde(deserialize_with = "nullable")]
    pub id: String,
    /// What its veins are drawn from (stone.rs).
    #[serde(deserialize_with = "nullable")]
    pub seed: String,
    #[serde(deserialize_with = "nullable")]
    pub title: String,
    /// "src/login.tsx · 42 lines".
    #[serde(deserialize_with = "nullable")]
    pub detail: String,
    /// "Held 2 times".
    #[serde(deserialize_with = "nullable")]
    pub note: String,
    /// How many times it stopped a change.
    #[serde(deserialize_with = "nullable")]
    pub held: u32,
    /// None of its lines are in the project any more.
    #[serde(deserialize_with = "nullable")]
    pub worn: bool,
}

/// A benchmark as the desktop words it: its lines are measured on the PC, never estimated (API.md).
#[derive(Deserialize, Default, Clone, Debug, PartialEq)]
#[serde(default)]
pub struct Bench {
    #[serde(deserialize_with = "nullable")]
    pub running: bool,
    #[serde(deserialize_with = "nullable")]
    pub power: String,
    #[serde(deserialize_with = "nullable")]
    pub agent: String,
    #[serde(deserialize_with = "nullable")]
    pub error: String,
    #[serde(deserialize_with = "nullable")]
    pub done: u32,
    #[serde(deserialize_with = "nullable")]
    pub tasks: u32,
    #[serde(deserialize_with = "nullable")]
    pub lines: Vec<BenchLine>,
}

#[derive(Deserialize, Default, Clone, Debug, PartialEq)]
#[serde(default)]
pub struct BenchLine {
    #[serde(deserialize_with = "nullable")]
    pub label: String,
    #[serde(deserialize_with = "nullable")]
    pub value: String,
    #[serde(deserialize_with = "nullable")]
    pub detail: String,
}

#[derive(Deserialize, Default, Clone, Debug, PartialEq)]
#[serde(default)]
pub struct Schedule {
    #[serde(deserialize_with = "nullable")]
    pub id: String,
    #[serde(deserialize_with = "nullable")]
    pub goal: String,
    /// When it next starts, in epoch milliseconds.
    #[serde(deserialize_with = "nullable")]
    pub at: f64,
    #[serde(deserialize_with = "nullable")]
    pub daily: bool,
}

pub const POOL_ANSWER_MAX_BYTES: usize = 24_576;

#[derive(Deserialize, Default, Clone, Debug)]
#[serde(default, rename_all = "camelCase")]
pub struct Pool {
    #[serde(deserialize_with = "nullable")]
    pub revision: u64,
    #[serde(deserialize_with = "nullable")]
    pub remaining: u32,
    #[serde(deserialize_with = "nullable")]
    pub volunteers: u32,
    #[serde(deserialize_with = "nullable")]
    pub compute: u32,
    #[serde(deserialize_with = "nullable")]
    pub sharing: bool,
    #[serde(deserialize_with = "nullable")]
    pub can_approve: bool,
    #[serde(deserialize_with = "line_200")]
    pub status: Option<String>,
    #[serde(alias = "handoff", deserialize_with = "line_200")]
    pub desktop_handoff: Option<String>,
    #[serde(deserialize_with = "nullable")]
    pub paused: bool,
    #[serde(alias = "pendingPool", deserialize_with = "nullable")]
    pub pending: bool,
    #[serde(deserialize_with = "nullable")]
    pub jobs: Vec<PoolJob>,
}

#[derive(Deserialize, Default, Clone, Debug)]
#[serde(default, rename_all = "camelCase")]
pub struct PoolJob {
    #[serde(deserialize_with = "nullable")]
    pub id: String,
    #[serde(deserialize_with = "nullable")]
    pub goal: String,
    #[serde(deserialize_with = "nullable")]
    pub stage: String,
    #[serde(deserialize_with = "line_200")]
    pub status: Option<String>,
    #[serde(alias = "handoff", deserialize_with = "line_200")]
    pub desktop_handoff: Option<String>,
    #[serde(deserialize_with = "nullable")]
    pub can_accept: bool,
    #[serde(deserialize_with = "nullable")]
    pub can_approve: bool,
    #[serde(deserialize_with = "nullable")]
    pub can_release: bool,
    #[serde(deserialize_with = "nullable")]
    pub can_answer: bool,
}

/// An app on the PC that was set up to use Medusa. The phone only shows it; connecting is done on the PC.
#[derive(Deserialize, Default, Clone, Debug, PartialEq)]
#[serde(default)]
pub struct Connection {
    #[serde(deserialize_with = "nullable")]
    pub app: String,
    /// The app is open now and has reached Medusa.
    #[serde(deserialize_with = "nullable")]
    pub live: bool,
    /// It has used Medusa at least once.
    #[serde(deserialize_with = "nullable")]
    pub used: bool,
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
    #[serde(deserialize_with = "number")]
    pub left: Option<f32>,
    /// Usage windows (5-hour, weekly, others), tightest per window. Empty from desktops older than the field.
    #[serde(deserialize_with = "windows")]
    pub limits: Vec<Window>,
}

impl Agent {
    /// The window named `kind` ("5h", "week"), if the desktop reported it.
    pub fn window(&self, kind: &str) -> Option<&Window> {
        self.limits.iter().find(|w| w.window == kind)
    }
}

/// One usage window of an agent (API.md, `agents[].limits`).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Window {
    /// "5h", "week" or a short name of another limit.
    pub window: String,
    /// What to call it: "5-hour", "Weekly", "Opus weekly".
    pub label: String,
    /// Percent left, 0-100, or None when unknown.
    pub left: Option<f32>,
    /// When it resets, in epoch milliseconds.
    pub reset: Option<f64>,
}

/// A finite number, or None for null, a missing field or anything else.
fn number<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<f32>, D::Error> {
    Ok(serde_json::Value::deserialize(d)?.as_f64().filter(|n| n.is_finite()).map(|n| n as f32))
}

/// A string, or empty for null or anything else.
fn text<'de, D: serde::Deserializer<'de>>(d: D) -> Result<String, D::Error> {
    Ok(match serde_json::Value::deserialize(d)? {
        serde_json::Value::String(s) => s,
        _ => String::new(),
    })
}

/// `limits` read leniently: a newer or older desktop, or one odd entry, must never drop the whole update.
/// Entries that are not objects or name no window are skipped; odd values inside one read as unknown.
fn windows<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Vec<Window>, D::Error> {
    let value = serde_json::Value::deserialize(d)?;
    let Some(items) = value.as_array() else { return Ok(Vec::new()) };
    let s = |v: &serde_json::Value, k: &str| v.get(k).and_then(|x| x.as_str()).map(|x| x.trim().chars().take(40).collect::<String>()).unwrap_or_default();
    Ok(items
        .iter()
        .filter(|v| v.is_object())
        .filter_map(|v| {
            let (window, label) = (s(v, "window"), s(v, "label"));
            if window.is_empty() && label.is_empty() {
                return None;
            }
            let left = v.get("left").and_then(|x| x.as_f64()).filter(|n| n.is_finite()).map(|n| n.clamp(0.0, 100.0) as f32);
            let reset = v.get("reset").and_then(|x| x.as_f64()).filter(|n| n.is_finite() && *n > 0.0);
            let label = if label.is_empty() { default_label(&window) } else { label };
            Some(Window { window: if window.is_empty() { label.to_lowercase() } else { window }, label, left, reset })
        })
        .take(8)
        .collect())
}

/// The label for a window the desktop sent without one.
fn default_label(window: &str) -> String {
    match window {
        "5h" => "5-hour".into(),
        "week" => "Weekly".into(),
        w => w.into(),
    }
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
    /// What the run is doing or, when blocked, why it stopped (the desktop's own words).
    #[serde(deserialize_with = "text")]
    pub note: String,
    #[serde(deserialize_with = "nullable")]
    pub created: f64,
    #[serde(deserialize_with = "nullable")]
    pub branch: String,
    /// The lead that plans and reviews, with its model and effort ("Claude Code · opus · low"); empty from an older
    /// desktop or before planning.
    #[serde(deserialize_with = "nullable")]
    pub lead: String,
    /// "plan" while a run on Ask for approval waits for its plan to be approved; resume approves it. Empty otherwise
    /// and from an older desktop.
    #[serde(deserialize_with = "nullable")]
    pub awaiting: String,
    #[serde(deserialize_with = "nullable")]
    pub tasks: Vec<Task>,
    /// How far the plan is, when the desktop counts it itself (`runs[].progress`, newer desktops). Missing, null
    /// or malformed reads as None, and the phone counts the accepted tasks instead.
    #[serde(deserialize_with = "progress")]
    pub progress: Option<Progress>,
    /// What the run's agent calls cost so far, as the CLIs report it (`runs[].spent`). None from an older desktop,
    /// before the first call reports, or when malformed.
    #[serde(deserialize_with = "spent")]
    pub spent: Option<Spent>,
}

/// A run's cost: dollars (0 when the CLIs report none, as on a subscription) and tokens.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Spent {
    pub usd: f64,
    pub tokens: u64,
}

impl Spent {
    /// "$0.42 · 12,345 tokens", or "12,345 tokens" with no dollar figure: the PC's Cost line.
    pub fn line(&self) -> String {
        let mut digits = self.tokens.to_string();
        let mut grouped = String::new();
        while digits.len() > 3 {
            let tail = digits.split_off(digits.len() - 3);
            grouped = format!(",{tail}{grouped}");
        }
        let tokens = format!("{digits}{grouped} tokens");
        if self.usd > 0.0 { format!("${:.2} · {tokens}", self.usd) } else { tokens }
    }
}

/// `{usd, tokens}` with finite, non-negative numbers; anything else reads as None. A run with nothing spent yet
/// (0 tokens) has no cost line either.
fn spent<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<Spent>, D::Error> {
    let v = serde_json::Value::deserialize(d)?;
    let n = |k: &str| v.get(k).and_then(|x| x.as_f64()).filter(|n| n.is_finite() && *n >= 0.0 && *n < 1e15);
    Ok(match (n("usd"), n("tokens")) {
        (Some(usd), Some(tokens)) if tokens >= 1.0 => Some(Spent { usd, tokens: tokens as u64 }),
        _ => None,
    })
}

/// A run's plan counted by the desktop: `done` of `total` steps.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Progress {
    pub done: u32,
    pub total: u32,
}

/// `{done, total}` with whole numbers, `done` at most `total`; anything else reads as None.
fn progress<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<Progress>, D::Error> {
    let v = serde_json::Value::deserialize(d)?;
    let n = |k: &str| v.get(k).and_then(|x| x.as_f64()).filter(|n| n.is_finite() && *n >= 0.0 && n.fract() == 0.0 && *n < 1e6).map(|n| n as u32);
    Ok(match (n("done"), n("total")) {
        (Some(done), Some(total)) if done <= total => Some(Progress { done, total }),
        _ => None,
    })
}

/// A short line from the desktop (a step's result, why it is blocked, what it is doing): trimmed, one line, at
/// most `max` characters (cut with "…"), None when missing, null, empty or not a string.
fn line(v: serde_json::Value, max: usize) -> Option<String> {
    let s = v.as_str()?.split_whitespace().collect::<Vec<_>>().join(" ");
    if s.is_empty() {
        return None;
    }
    Some(if s.chars().count() > max { format!("{}…", s.chars().take(max - 1).collect::<String>().trim_end()) } else { s })
}

fn line_140<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<String>, D::Error> {
    Ok(line(serde_json::Value::deserialize(d)?, 140))
}

fn line_200<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<String>, D::Error> {
    Ok(line(serde_json::Value::deserialize(d)?, 200))
}

fn line_40<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<String>, D::Error> {
    Ok(line(serde_json::Value::deserialize(d)?, 40))
}

/// A time in epoch milliseconds: a positive finite number, else None.
fn epoch<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<f64>, D::Error> {
    Ok(serde_json::Value::deserialize(d)?.as_f64().filter(|n| n.is_finite() && *n > 0.0))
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
    #[serde(deserialize_with = "epoch")]
    pub started: Option<f64>,
    /// What the step came to, once it is done (at most 140 characters).
    #[serde(deserialize_with = "line_140")]
    pub result: Option<String>,
    /// Why it is blocked.
    #[serde(deserialize_with = "line_200")]
    pub reason: Option<String>,
    /// The live progress line while it runs or is reviewed ("Writing the theme tokens").
    #[serde(deserialize_with = "line_140")]
    pub step: Option<String>,
    /// When it was done, in epoch milliseconds.
    #[serde(deserialize_with = "epoch")]
    pub finished: Option<f64>,
    /// Who has it ("Codex"); older desktops only send `worker`.
    #[serde(deserialize_with = "line_40")]
    pub agent: Option<String>,
    /// The stone it is set in (`Snapshot::stones`).
    #[serde(deserialize_with = "nullable")]
    pub stone: Option<String>,
    /// Whether it can be set in stone.
    #[serde(deserialize_with = "nullable")]
    pub settable: bool,
    /// The stones its latest try ran into.
    #[serde(deserialize_with = "nullable")]
    pub stopped: Vec<String>,
}

impl Task {
    /// Who has the step: `agent`, else the older `worker`.
    pub fn who(&self) -> Option<&str> {
        self.agent.as_deref().or(Some(self.worker.trim()).filter(|w| !w.is_empty()))
    }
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

/// The newest snapshot from the stream, not yet shown. The stream thread overwrites it, so however long Android
/// keeps the app in the background, at most one snapshot waits in memory.
pub type Slot = std::sync::Arc<std::sync::Mutex<Option<Box<Snapshot>>>>;

pub enum Msg {
    Live(Box<Snapshot>),
    /// The stream has a new snapshot in this slot. Sent only when the slot was empty, so the queue never fills
    /// with snapshots nobody reads.
    Fresh(Slot),
    /// A keep-alive from the desktop, passed on only so the stream thread learns when the app stopped listening.
    /// Carries nothing and changes nothing in the UI.
    Ping,
    Down(String),
    /// An action's result, with the action's `op` ("start", "cancel", ...): two can be in flight at once (a sheet
    /// confirmed while a start is on its way), and each result is handled as its own action's.
    /// An action's result; Ok carries what the desktop asks the phone to say instead ("Confirm on your PC").
    Done(String, Result<Option<String>, String>),
    /// One task's changes (run id, task id): the diff and whether the desktop cut it short.
    Diff(String, String, Diff),
    /// A finished run's recap (run id, what it shows), as the PC drew it, or why it couldn't be.
    Recap(String, crate::recap::Show, Result<Recap, String>),
    /// What a voice recording says, written down by the desktop, or why it couldn't be.
    Heard(Result<String, String>),
}

// Every request goes straight to a LAN address. ureq would otherwise take HTTP_PROXY, HTTPS_PROXY or ALL_PROXY
// from the environment (even HTTPS_PROXY for plain http), sending the bearer token and pairing via that proxy.
// Each agent trusts only the desktop certificate from the out-of-band invitation.
fn pinned(cert: &str) -> ureq::tls::TlsConfig {
    use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
    use ureq::tls::{Certificate, RootCerts, TlsConfig};
    let roots = URL_SAFE_NO_PAD.decode(cert).ok().filter(|v| !v.is_empty())
        .map(|der| Certificate::from_der(&der).to_owned()).into_iter().collect();
    TlsConfig::builder().root_certs(RootCerts::Specific(std::sync::Arc::new(roots))).build()
}

fn credentials(value: &str) -> (&str, &str) {
    value.split_once('.').unwrap_or(("", value))
}

fn stream_agent(cert: &str) -> ureq::Agent {
    ureq::Agent::config_builder()
        .proxy(None)
        .tls_config(pinned(cert))
        .max_redirects(0)
        .https_only(!cfg!(test))
        .timeout_connect(Some(Duration::from_secs(5)))
        // server pings every 15 s, so a silent minute means the link is dead
        .timeout_per_read(Some(Duration::from_secs(40)))
        .build()
        .into()
}

fn action_agent(cert: &str) -> ureq::Agent {
    ureq::Agent::config_builder()
        .proxy(None)
        .tls_config(pinned(cert))
        .max_redirects(0)
        .https_only(!cfg!(test))
        .timeout_global(Some(Duration::from_secs(15)))
        .http_status_as_error(false)
        .build()
        .into()
}

fn pair_agent(cert: &str) -> ureq::Agent {
    ureq::Agent::config_builder()
        .proxy(None)
        .tls_config(pinned(cert))
        .max_redirects(0)
        .https_only(!cfg!(test))
        .timeout_global(Some(Duration::from_secs(60)))
        .http_status_as_error(false)
        .build()
        .into()
}

/// Reads `/api/events` until the receiver is dropped, reconnecting with backoff.
pub fn spawn_stream(base: String, token: String, tx: Sender<Msg>, ctx: Context) {
    std::thread::spawn(move || {
        let (cert, token) = credentials(&token);
        let agent = stream_agent(cert);
        let mut backoff = 1;
        // kept across reconnects, so a run that became ready while the link was down still says so once back
        let mut watch = Watch::default();
        loop {
            // a fresh slot per connection: a notice queued before a drop must not hand out a later snapshot
            let slot = Slot::default();
            let reason = match read_stream(&agent, &base, token, &tx, &slot, &ctx, &mut backoff, &mut watch) {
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

/// Which runs reached a state that needs the user or is news, since the last snapshot: what the phone alerts
/// for. Runs the stream thread, which keeps going while Android has the app in the background.
#[derive(Default)]
pub struct Watch {
    seen: std::collections::HashMap<String, String>,
    primed: bool,
}

impl Watch {
    /// (run id, title, text) for each run whose status turned ready, blocked or merged. The first snapshot only
    /// sets what was already so: opening the app never alerts for old news.
    pub fn changes(&mut self, snap: &Snapshot) -> Vec<(String, String, &'static str)> {
        let mut out = Vec::new();
        for r in &snap.runs {
            let was = self.seen.insert(r.id.clone(), r.status.clone());
            let text = match r.status.as_str() {
                "ready" => "Ready to review and merge",
                "blocked" => "Blocked and waiting for you",
                "merged" => "Merged",
                _ => continue,
            };
            if self.primed && was.as_deref() != Some(r.status.as_str()) {
                let goal = r.goal.lines().next().unwrap_or_default().trim();
                let title = if goal.chars().count() > 80 { format!("{}…", goal.chars().take(79).collect::<String>()) } else { goal.to_string() };
                out.push((r.id.clone(), title, text));
            }
        }
        self.primed = true;
        out
    }
}

/// Returns why the stream ended, or None when the UI no longer listens.
#[allow(clippy::too_many_arguments)]
fn read_stream(
    agent: &ureq::Agent,
    base: &str,
    token: &str,
    tx: &Sender<Msg>,
    slot: &Slot,
    ctx: &Context,
    backoff: &mut u64,
    watch: &mut Watch,
) -> Option<String> {
    // Bearer header instead of ?token= so the token never lands in URLs or logs.
    let resp = match agent
        .get(format!("{base}/api/events"))
        .header("Authorization", format!("Bearer {token}"))
        .call()
    {
        Ok(r) => r,
        Err(e) => return Some(reason(&e)),
    };
    read_sse(std::io::BufReader::new(resp.into_body().into_reader()), |event| match event {
        Some(snap) => {
            *backoff = 1;
            for (id, title, text) in watch.changes(&snap) {
                crate::android::alert(&id, &title, text);
            }
            let waiting = slot.lock().ok()?.replace(snap).is_some();
            if !waiting {
                tx.send(Msg::Fresh(slot.clone())).ok()?;
            } else if std::sync::Arc::strong_count(slot) == 1 {
                // A full slot always has its notice queued; when the receiver is dropped the queue is discarded with
                // it, so a lone reference means the app stopped listening.
                return None;
            }
            ctx.request_repaint();
            Some(())
        }
        // A ping: sending is the only way to learn that the UI dropped this connection. Without it an idle
        // desktop keeps an abandoned thread and socket alive forever. The message carries nothing, so the queue
        // stays small while a backgrounded app drains nothing, and it needs no repaint.
        None => tx.send(Msg::Ping).ok(),
    })
}

/// A 401: a wrong manual token, or a paired phone that was signed out on the PC or passed its 30 days.
pub const UNPAIRED: &str = "This phone isn't paired. Pair it again from Medusa settings on your PC";

/// What to tell the user about a request that failed, in their words rather than the HTTP library's.
fn reason(e: &ureq::Error) -> String {
    use ureq::Error::*;
    match e {
        Rustls(_) => "Desktop identity verification failed. Scan a fresh invitation from the PC.".into(),
        StatusCode(401) => UNPAIRED.into(),
        StatusCode(404) => "This desktop has no phone remote. Update Medusa".into(),
        StatusCode(s) => format!("The desktop answered HTTP {s}"),
        Io(io) => lost(io),
        Timeout(_) => "The desktop stopped answering".into(),
        BodyExceedsLimit(_) => "The desktop sent an update that is too large".into(),
        Http(_) | BadUri(_) => "Check the address and pair again".into(), // never sent
        _ => "Can't reach the desktop. Check Phone Remote approval, firewall and Wi-Fi isolation.".into(),
    }
}

/// Same for an I/O error before or during the stream.
fn lost(e: &std::io::Error) -> String {
    use std::io::ErrorKind::*;
    if let Some(inner) = e.get_ref().and_then(|x| x.downcast_ref::<ureq::Error>()) {
        return reason(inner); // the body reader wraps its own errors, a read timeout among them
    }
    match e.kind() {
        TimedOut | WouldBlock => "The desktop stopped answering".into(),
        ConnectionReset | ConnectionAborted | BrokenPipe | UnexpectedEof => "Connection lost".into(),
        _ => "Can't reach the desktop. Check Phone Remote approval, firewall and Wi-Fi isolation.".into(),
    }
}

/// The largest event we keep in memory. A snapshot is at most 20 runs and 40 events, a few hundred KiB at worst.
const MAX_EVENT: usize = 4 << 20;

/// Parses Server-Sent Events and hands each snapshot to `on`, and None for each `:` keep-alive comment.
/// Returns why the stream ended, or None as soon as `on` returns None (nobody listens any more).
fn read_sse(mut reader: impl BufRead, mut on: impl FnMut(Option<Box<Snapshot>>) -> Option<()>) -> Option<String> {
    let too_large = || Some("The desktop sent an update that is too large".to_string());
    let mut data = String::new();
    let mut raw = Vec::new();
    loop {
        raw.clear();
        // never buffer more than one capped event, even from a server that sends no newline
        let room = (MAX_EVENT - data.len() + 16) as u64;
        match std::io::Read::take(&mut reader, room).read_until(b'\n', &mut raw) {
            Ok(0) => return Some("Connection closed".into()),
            Ok(n) if n as u64 == room && raw.last() != Some(&b'\n') => return too_large(),
            Ok(_) => {}
            Err(e) => return Some(lost(&e)),
        }
        let Some(line) = raw.strip_suffix(b"\n") else {
            return Some("Connection closed".into()); // cut off mid-line
        };
        let line = line.strip_suffix(b"\r").unwrap_or(line);
        let Ok(line) = std::str::from_utf8(line) else {
            return Some("The desktop sent an unreadable update".into());
        };
        if let Some(d) = line.strip_prefix("data:") {
            if !data.is_empty() {
                data.push('\n');
            }
            data.push_str(d.strip_prefix(' ').unwrap_or(d));
            if data.len() > MAX_EVENT {
                return too_large();
            }
        } else if line.is_empty() && !data.is_empty() {
            match serde_json::from_str::<Snapshot>(&data) {
                Ok(s) => on(Some(Box::new(s)))?,
                Err(e) => eprintln!("bad snapshot: {e}"),
            }
            data.clear();
        } else if line.starts_with(':') {
            on(None)?;
        }
    }
}

/// POST /api/hear with a recording (16 kHz mono 16-bit) on a short-lived thread; the words come back as Msg::Heard.
/// The desktop may first get its speech model (about 42 MB, once), so this waits up to three minutes.
pub fn spawn_hear(base: String, token: String, pcm: Vec<u8>, tx: Sender<Msg>, ctx: Context) {
    std::thread::spawn(move || {
        let (cert, token) = credentials(&token);
        let agent: ureq::Agent = ureq::Agent::config_builder()
            .proxy(None)
        .tls_config(pinned(cert))
        .max_redirects(0)
        .https_only(!cfg!(test))
            .timeout_global(Some(Duration::from_secs(180)))
            .http_status_as_error(false)
            .build()
            .into();
        let res = agent
            .post(format!("{base}/api/hear"))
            .header("Authorization", format!("Bearer {token}"))
            .content_type("application/octet-stream")
            .send(&pcm[..]);
        let out = match res {
            Ok(mut r) => {
                let v: serde_json::Value =
                    serde_json::from_str(&r.body_mut().read_to_string().unwrap_or_default()).unwrap_or_default();
                match v["text"].as_str() {
                    Some(t) if r.status() == 200 => Ok(t.to_string()),
                    _ if r.status() == 404 => Err("Update Medusa on your PC to use voice typing".into()),
                    _ => Err(v["error"].as_str().map(String::from).unwrap_or_else(|| format!("HTTP {}", r.status()))),
                }
            }
            Err(e) => Err(reason(&e)),
        };
        let _ = tx.send(Msg::Heard(out));
        ctx.request_repaint();
    });
}

/// POST /api/action on a short-lived thread; the result comes back as Msg::Done.
pub fn spawn_action(base: String, token: String, body: serde_json::Value, tx: Sender<Msg>, ctx: Context) {
    let op = body["op"].as_str().unwrap_or_default().to_string();
    std::thread::spawn(move || {
        let (cert, token) = credentials(&token);
        let mut nonce = [0u8; 16];
        if getrandom::getrandom(&mut nonce).is_err() {
            let _ = tx.send(Msg::Done(op, Err("Could not create a request ID".into())));
            ctx.request_repaint();
            return;
        }
        let res = action_agent(cert)
            .post(format!("{base}/api/action"))
            .header("X-Medusa-Request", format!("{:032x}", u128::from_be_bytes(nonce)))
            .header("Authorization", format!("Bearer {token}"))
            .content_type("application/json")
            .send(body.to_string());
        let out = match res {
            Ok(mut r) => {
                let v: serde_json::Value =
                    serde_json::from_str(&r.body_mut().read_to_string().unwrap_or_default()).unwrap_or_default();
                if v["ok"] == true {
                    Ok(v["note"].as_str().map(String::from))
                } else if r.status() == 401 {
                    Err(UNPAIRED.into())
                } else {
                    Err(v["error"].as_str().map(String::from).unwrap_or_else(|| format!("HTTP {}", r.status())))
                }
            }
            Err(e) => Err(reason(&e)),
        };
        let _ = tx.send(Msg::Done(op, out));
        ctx.request_repaint();
    });
}

/// One task's changes: the diff and whether the desktop cut it short, or why it could not be had.
pub type Diff = Result<(String, bool), String>;

/// Fetches one task's changes (`GET /api/diff`); the snapshot leaves diffs out to stay small.
pub fn spawn_diff(base: String, token: String, run: String, task: String, tx: Sender<Msg>, ctx: Context) {
    std::thread::spawn(move || {
        let (cert, token) = credentials(&token);
        let res = action_agent(cert)
            .get(format!("{base}/api/diff"))
            .query("run", &run)
            .query("task", &task)
            .header("Authorization", format!("Bearer {token}"))
            .call();
        let out = match res {
            Ok(mut r) => {
                let v: serde_json::Value = serde_json::from_str(&r.body_mut().read_to_string().unwrap_or_default()).unwrap_or_default();
                match v["diff"].as_str() {
                    Some(d) => Ok((d.to_string(), v["cut"] == true)),
                    None if r.status() == 401 => Err(UNPAIRED.into()),
                    None => Err(v["error"].as_str().map_or_else(|| format!("HTTP {}", r.status()), String::from)),
                }
            }
            Err(e) => Err(reason(&e)),
        };
        let _ = tx.send(Msg::Diff(run, task, out));
        ctx.request_repaint();
    });
}

/// A finished run's recap: the PNG to share, the words that go with it (never the goal), and the picture on screen.
#[derive(Clone)]
pub struct Recap {
    pub png: std::sync::Arc<[u8]>,
    pub text: String,
    pub picture: eframe::egui::TextureHandle,
}

/// Has the desktop draw a run's recap (`GET /api/recap`) and decodes it, off the UI thread. The goal is asked for only
/// when the user switched it on.
pub fn spawn_recap(base: String, token: String, run: String, show: crate::recap::Show, tx: Sender<Msg>, ctx: Context) {
    std::thread::spawn(move || {
        let (cert, token) = credentials(&token);
        let res = action_agent(cert)
            .get(format!("{base}/api/recap"))
            .query("run", &run)
            .query("goal", if show.0 { "1" } else { "0" })
            .query("cost", if show.1 { "1" } else { "0" })
            .header("Authorization", format!("Bearer {token}"))
            .call();
        let out = match res {
            Ok(mut r) => {
                let v: serde_json::Value = serde_json::from_str(&r.body_mut().read_to_string().unwrap_or_default()).unwrap_or_default();
                match (r.status().as_u16(), v["error"].as_str()) {
                    (200, _) => crate::recap::decode(&ctx, &v).ok_or_else(|| "The picture couldn't be read".to_string()),
                    (401, _) => Err(UNPAIRED.into()),
                    // a desktop from before recaps knows no such page
                    (404, Some("Not found")) => Err("Update Medusa on your PC to share recaps".into()),
                    (_, Some(e)) => Err(e.into()),
                    (code, None) => Err(format!("HTTP {code}")),
                }
            }
            Err(e) => Err(reason(&e)),
        };
        let _ = tx.send(Msg::Recap(run, show, out));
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
    pub cert: String,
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
    Ok(Target { host: host.into(), port: port.into(), code: code.into(), cert: String::new() })
}

/// Accepts exactly `medusa://pair?host=<LAN IPv4>:<port>&code=<code>` (parameters in any order, each once).
pub fn parse_link(uri: &str) -> Option<Target> {
    let query = uri.strip_prefix("medusa://pair?")?;
    if query.contains(['#', '@', '/', '\\', ' ', '+']) {
        return None;
    }
    let (mut host, mut code, mut cert) = (None, None, None);
    for kv in query.split('&') {
        let (k, v) = kv.split_once('=')?;
        let slot = match k {
            "host" => &mut host,
            "code" => &mut code,
            "cert" => &mut cert,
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
    let mut target = pair_target(h, p, code?).ok()?;
    if let Some(value) = cert {
        if !(200..=1800).contains(&value.len()) || !value.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_') { return None; }
        target.cert = value.into();
    }
    Some(target)
}

/// Shown when a scanned QR code is something else (a web link, Wi-Fi details, another app's code).
pub const SCAN_NOT_MEDUSA: &str = "That QR code isn't a Medusa pairing code.";
/// A Medusa-shaped code whose address is not on a private network.
pub const SCAN_OUTSIDE: &str = "That code points outside your Wi-Fi network, so it can't be used for pairing.";
/// A Medusa-shaped code that breaks any other rule.
pub const SCAN_BAD: &str = "That Medusa code can't be used. Make a new code on the desktop and scan again.";

/// A QR code read by the in-app scanner. Accepts the desktop's QR, exactly `http://<LAN IPv4>:<port>/pair?code=<code>`
/// (API.md), and the deep link `medusa://pair?host=<LAN IPv4>:<port>&code=<code>`. Both go through `parse_link`, so a
/// scan is held to the deep link's rules: a private IPv4 literal with a port, a code from `CODE_CHARS`, nothing else.
pub fn parse_scanned(text: &str) -> Result<Target, &'static str> {
    let link = if text.starts_with("medusa://pair?") {
        text.to_string()
    } else if let Some(rest) = text.strip_prefix("http://") {
        // authority, then exactly "/pair?code=<code>": no userinfo, no other path, no other parameter
        let Some((authority, path)) = rest.split_once('/') else { return Err(SCAN_NOT_MEDUSA) };
        let Some(query) = path.strip_prefix("pair?") else { return Err(SCAN_NOT_MEDUSA) };
        let Some(code) = query.strip_prefix("code=") else { return Err(SCAN_BAD) };
        // '%' (an escaped colon is fine in a deep link's query, never in an address) and '&' (a second parameter)
        if authority.contains(['%', '&', '=']) || code.contains(['&', '=']) {
            return Err(SCAN_BAD);
        }
        format!("medusa://pair?host={authority}&code={code}")
    } else {
        return Err(SCAN_NOT_MEDUSA);
    };
    parse_link(&link).ok_or_else(|| {
        // say why when the only problem is where it points
        let host = link.split(['?', '&']).find_map(|kv| kv.strip_prefix("host=")).unwrap_or_default();
        let ip = host.split(':').next().unwrap_or_default().parse::<std::net::Ipv4Addr>();
        if ip.is_ok_and(|ip| !ip.is_private()) { SCAN_OUTSIDE } else { SCAN_BAD }
    })
}

/// What the user should do about a failed exchange (API.md status table).
pub fn pair_error(status: u16, error: &str) -> String {
    match (status, error) {
        (403, _) => "Pairing declined or network changed. Confirm on the desktop.".into(),
        (409, _) => "Another phone is waiting for approval.".into(),
        (401, _) | (_, "invalid_code") => "Wrong code. Check the 6 characters on the desktop and try again.".into(),
        (410, _) | (_, "code_expired") => "This code expired or was already used. Tap New code on the desktop and scan again.".into(),
        (429, _) | (_, "too_many_attempts") => "Too many wrong tries, so the code was cancelled. Make a new code on the desktop.".into(),
        (400, _) => "The desktop did not accept that code. Check it and try again.".into(),
        (404, _) => "This desktop app has no QR pairing yet. Update Medusa on both devices.".into(),
        _ => format!("Pairing failed (HTTP {status}). Try a new code on the desktop."),
    }
}

/// POST /api/pair with no bearer token and no redirects; the result is the desktop's token or a message to show.
pub fn spawn_pair(t: Target, verification: String, tx: Sender<Result<String, String>>, ctx: Context) {
    std::thread::spawn(move || {
        let scheme = if cfg!(test) && t.host == "127.0.0.1" && t.cert.is_empty() { "http" } else { "https" };
        if t.cert.is_empty() && scheme == "https" {
            let _ = tx.send(Err("Old invitation. Update the desktop and scan its secure QR code.".into()));
            ctx.request_repaint();
            return;
        }
        let res = pair_agent(&t.cert)
            .post(format!("{scheme}://{}:{}/api/pair", t.host, t.port))
            .content_type("application/json")
            .send(serde_json::json!({ "code": t.code, "verify": verification }).to_string());
        let out = match res {
            Ok(mut r) => {
                let body = r.body_mut().with_config().limit(4096).read_to_string().unwrap_or_default();
                let v: serde_json::Value = serde_json::from_str(&body).unwrap_or_default();
                let token = v["token"].as_str().unwrap_or_default();
                if r.status() == 200 && valid_token(token) {
                    Ok(format!("{}.{token}", t.cert))
                } else {
                    Err(pair_error(r.status().as_u16(), v["error"].as_str().unwrap_or_default()))
                }
            }
            Err(ureq::Error::Timeout(_)) => Err("Timed out. Check network access and approve the phone on the PC.".into()),
            Err(ureq::Error::Rustls(_)) => Err("Desktop identity mismatch. Scan a fresh invitation on your PC.".into()),
            Err(_) => Err(format!("Cannot connect securely to {}:{}. Check network approval, firewall and Wi-Fi isolation.", t.host, t.port)),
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
        let ok = Target { host: "192.168.1.20".into(), port: "47821".into(), code: "K7MW3P".into(), cert: String::new() };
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
    fn scanned_codes_accept_the_desktop_qr_and_the_deep_link_only() {
        let ok = Target { host: "192.168.1.20".into(), port: "47821".into(), code: "K7MW3P".into(), cert: String::new() };
        assert_eq!(parse_scanned("http://192.168.1.20:47821/pair?code=K7MW3P"), Ok(ok.clone()));
        assert_eq!(parse_scanned("medusa://pair?host=192.168.1.20:47821&code=K7MW3P"), Ok(ok.clone()));
        assert_eq!(parse_scanned("medusa://pair?code=K7MW3P&host=192.168.1.20%3A47821"), Ok(ok));
        assert!(parse_scanned("http://10.0.0.5:80/pair?code=ABCDEF").is_ok());
        assert!(parse_scanned("http://172.31.255.1:65535/pair?code=ABCDEF").is_ok());
        let not_ours = [
            "",
            "hello",
            "https://192.168.1.20:47821/pair?code=K7MW3P", // the desktop serves plain http only
            "HTTP://192.168.1.20:47821/pair?code=K7MW3P",
            "http://192.168.1.20:47821",
            "http://192.168.1.20:47821/",
            "http://192.168.1.20:47821/api/pair?code=K7MW3P",
            "http://192.168.1.20:47821/pairing?code=K7MW3P",
            "http://192.168.1.20:47821/pair/?code=K7MW3P",
            "http://192.168.1.20:47821/x/pair?code=K7MW3P",
            "medusa://evil?host=192.168.1.20:47821&code=K7MW3P",
            "WIFI:S:home;T:WPA;P:secret;;",
            " http://192.168.1.20:47821/pair?code=K7MW3P",
        ];
        for bad in not_ours {
            assert_eq!(parse_scanned(bad), Err(SCAN_NOT_MEDUSA), "{bad:?}");
        }
        let outside = [
            "http://8.8.8.8:47821/pair?code=K7MW3P",
            "http://127.0.0.1:47821/pair?code=K7MW3P",
            "http://172.32.0.1:47821/pair?code=K7MW3P",
            "medusa://pair?host=8.8.8.8:47821&code=K7MW3P",
        ];
        for bad in outside {
            assert_eq!(parse_scanned(bad), Err(SCAN_OUTSIDE), "{bad:?}");
        }
        let broken = [
            "http://192.168.1.20:47821/pair?code=K7MW3P&host=10.0.0.1:1", // extra parameter
            "http://192.168.1.20:47821/pair?code=K7MW3P&code=ABCDEF",
            "http://192.168.1.20:47821/pair?token=abc",
            "http://192.168.1.20:47821/pair?code=K7MW3P#x",
            "http://192.168.1.20:47821/pair?code=k7mw3p",
            "http://192.168.1.20:47821/pair?code=K7MW3O",
            "http://192.168.1.20:47821/pair?code=K7MW3",
            "http://192.168.1.20:47821/pair?code=K7MW3P/",
            "http://192.168.1.20:47821/pair?code=K7MW3P ",
            "http://192.168.1.20:47821/pair?code=K7MW3P\n",
            "http://user@192.168.1.20:47821/pair?code=K7MW3P", // userinfo
            "http://user:pw@192.168.1.20:47821/pair?code=K7MW3P",
            "http://192.168.1.20/pair?code=K7MW3P", // no port
            "http://192.168.1.20:0/pair?code=K7MW3P",
            "http://192.168.1.20:65536/pair?code=K7MW3P",
            "http://192.168.1.20:047821/pair?code=K7MW3P",
            "http://192.168.001.20:47821/pair?code=K7MW3P",
            "http://192.168.1.20%3A47821/pair?code=K7MW3P",
            "http://desktop.local:47821/pair?code=K7MW3P",
            "http://[fe80::1]:47821/pair?code=K7MW3P",
            "http://192.168.1.20:47821:1/pair?code=K7MW3P",
            "http://192.168.1.20:47821/pair?code=K7MW3P+",
            "medusa://pair?host=192.168.1.20:47821&code=K7MW3P&token=x",
            "medusa://pair?host=192.168.1.20&code=K7MW3P",
        ];
        for bad in broken {
            assert_eq!(parse_scanned(bad), Err(SCAN_BAD), "{bad:?}");
        }
        for msg in [SCAN_NOT_MEDUSA, SCAN_OUTSIDE, SCAN_BAD] {
            assert!(msg.ends_with('.') && msg.chars().next().is_some_and(char::is_uppercase), "a plain sentence: {msg}");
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
        assert!(pair_error(404, "").contains("Update Medusa"));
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
    fn the_benchmark_reads_as_sent_and_is_none_when_missing() {
        let json = r#"{"bench":{"running":false,"at":1797240000000,"power":"high","agent":"Claude Code","error":null,"done":3,"tasks":3,
            "lines":[{"label":"Cost","value":"40% more","detail":"$0.42 vs $0.30"},{"label":"Checks passed","value":"15 of 15","detail":null}]}}"#;
        let s: Snapshot = serde_json::from_str(json).unwrap();
        let b = s.bench.expect("a benchmark");
        assert_eq!((b.done, b.tasks, b.error.as_str()), (3, 3, ""));
        assert_eq!(b.lines[0], BenchLine { label: "Cost".into(), value: "40% more".into(), detail: "$0.42 vs $0.30".into() });
        assert_eq!(b.lines[1].detail, "");
        assert!(serde_json::from_str::<Snapshot>(r#"{"bench":null}"#).unwrap().bench.is_none());
        assert!(serde_json::from_str::<Snapshot>("{}").unwrap().bench.is_none());
    }

    #[test]
    fn usage_windows_parse_and_tolerate_old_odd_and_broken_desktops() {
        let json = r#"{"agents":[
            {"id":"codex","left":40,"limits":[
                {"window":"5h","label":"5-hour","left":40,"reset":1797250000000},
                {"window":"week","label":"Weekly","left":61.5,"reset":null},
                {"window":"opus weekly","label":"Opus weekly","left":null}]},
            {"id":"old","left":12},
            {"id":"nulls","left":null,"limits":null},
            {"id":"junk","left":"lots","limits":[7,"x",null,{},{"window":5},{"window":"5h","left":"half","reset":"soon"},
                {"window":"week","left":250,"reset":-4},{"label":"Credits","left":-3}]},
            {"id":"wrong","limits":{"window":"5h"}}],
            "runs":[{"id":"r1","status":"blocked","note":"No eligible lead."},{"id":"r2","note":17},{"id":"r3"}]}"#;
        let s: Snapshot = serde_json::from_str(json).expect("odd usage values never drop the update");
        let a = &s.agents[0];
        assert_eq!(a.window("5h"), Some(&Window { window: "5h".into(), label: "5-hour".into(), left: Some(40.0), reset: Some(1797250000000.0) }));
        assert_eq!(a.window("week").map(|w| (w.left, w.reset)), Some((Some(61.5), None)));
        assert_eq!(a.limits[2].label, "Opus weekly");
        assert_eq!(a.limits[2].left, None);
        // a desktop from before `limits`: the field is simply empty and `left` still works
        assert_eq!((s.agents[1].left, s.agents[1].limits.len()), (Some(12.0), 0));
        assert!(s.agents[2].limits.is_empty() && s.agents[2].left.is_none());
        // garbage: only entries that name a window survive, with what can be read of them
        let junk = &s.agents[3];
        assert_eq!(junk.left, None, "a string is not a percentage");
        assert_eq!(
            junk.limits,
            vec![
                Window { window: "5h".into(), label: "5-hour".into(), left: None, reset: None },
                Window { window: "week".into(), label: "Weekly".into(), left: Some(100.0), reset: None },
                Window { window: "credits".into(), label: "Credits".into(), left: Some(0.0), reset: None },
            ]
        );
        assert!(s.agents[4].limits.is_empty(), "an object instead of a list reads as none");
        // the run's note: the reason a blocked run stopped
        assert_eq!(s.runs[0].note, "No eligible lead.");
        assert_eq!((s.runs[1].note.as_str(), s.runs[2].note.as_str()), ("", ""));
    }

    #[test]
    fn a_runs_cost_parses_and_reads_like_the_pcs() {
        let json = r#"{"runs":[
            {"id":"a","spent":{"usd":0.4249,"tokens":1234567}},
            {"id":"b","spent":{"usd":0,"tokens":812}},
            {"id":"c","spent":null},
            {"id":"d","spent":{"usd":"x","tokens":5}},
            {"id":"e","spent":{"usd":-1,"tokens":5}},
            {"id":"f","spent":{"usd":0,"tokens":0}},
            {"id":"g"}]}"#;
        let s: Snapshot = serde_json::from_str(json).expect("a cost never drops the update");
        assert_eq!(s.runs[0].spent.map(|c| c.line()).as_deref(), Some("$0.42 · 1,234,567 tokens"));
        assert_eq!(s.runs[1].spent.map(|c| c.line()).as_deref(), Some("812 tokens"), "no dollars on a subscription");
        for r in &s.runs[2..] {
            assert_eq!(r.spent, None, "{}: missing, null, broken or nothing yet", r.id);
        }
    }

    #[test]
    fn checklist_fields_parse_and_tolerate_old_and_broken_desktops() {
        let long = "x".repeat(300);
        let json = format!(r#"{{"runs":[
            {{"id":"r1","status":"active","progress":{{"done":3,"total":7}},"tasks":[
                {{"id":"t1","title":"Theme tokens","status":"accepted","agent":"Codex","result":"  Added   12 tokens\nand a dark map ","finished":1797240200000,"step":null,"reason":null}},
                {{"id":"t2","title":"Switch","status":"running","agent":"Claude Code","step":"Wiring the toggle","started":1797240100000}},
                {{"id":"t3","title":"Docs","status":"blocked","reason":"No eligible lead","worker":"Codex"}},
                {{"id":"t4","title":"Tests","status":"queued","result":"{long}","agent":""}}]}},
            {{"id":"r2","progress":{{"done":9,"total":2}},"tasks":[{{"id":"a","result":17,"reason":["x"],"step":{{}},"finished":"soon","agent":42,"started":"now"}}]}},
            {{"id":"r3","progress":"half"}},
            {{"id":"r4","progress":null}},
            {{"id":"r5","progress":{{"done":1.5,"total":3}}}},
            {{"id":"r6","progress":{{"done":-1,"total":3}}}},
            {{"id":"r7"}}]}}"#);
        let s: Snapshot = serde_json::from_str(&json).expect("checklist fields never drop the update");
        let r1 = &s.runs[0];
        assert_eq!(r1.progress, Some(Progress { done: 3, total: 7 }));
        let t = &r1.tasks;
        assert_eq!(t[0].result.as_deref(), Some("Added 12 tokens and a dark map"), "one trimmed line");
        assert_eq!((t[0].finished, t[0].step.as_deref(), t[0].reason.as_deref()), (Some(1797240200000.0), None, None));
        assert_eq!((t[0].who(), t[1].who()), (Some("Codex"), Some("Claude Code")));
        assert_eq!(t[1].step.as_deref(), Some("Wiring the toggle"));
        assert_eq!(t[2].reason.as_deref(), Some("No eligible lead"));
        assert_eq!(t[2].who(), Some("Codex"), "an older desktop's worker stands in for the agent");
        let r = t[3].result.as_deref().unwrap();
        assert!(r.chars().count() == 140 && r.ends_with('…'), "a long result is cut to 140 characters: {}", r.chars().count());
        assert_eq!(t[3].who(), None, "an empty agent is nobody");
        // garbage reads as missing, and the run still arrives
        let junk = &s.runs[1];
        assert_eq!(junk.progress, None, "done past total is not a count");
        let a = &junk.tasks[0];
        assert_eq!((a.result.as_ref(), a.reason.as_ref(), a.step.as_ref(), a.finished, a.agent.as_ref(), a.started), (None, None, None, None, None, None));
        for r in &s.runs[2..] {
            assert_eq!(r.progress, None, "{}", r.id);
        }
        // a desktop from before the checklist: nothing new is set
        let old: Snapshot = serde_json::from_str(r#"{"runs":[{"id":"r1","tasks":[{"id":"t1","status":"running","worker":"Codex"}]}]}"#).unwrap();
        let t = &old.runs[0].tasks[0];
        assert_eq!((t.result.as_ref(), t.step.as_ref(), t.finished, t.agent.as_ref(), old.runs[0].progress), (None, None, None, None, None));
    }

    /// Runs `read_sse` over `bytes` fed `chunk` bytes at a time; returns the goals of the snapshots and the end reason.
    fn sse(bytes: &[u8], chunk: usize) -> (Vec<String>, Option<String>) {
        let mut goals = Vec::new();
        let end = read_sse(std::io::BufReader::with_capacity(chunk, bytes), |s| {
            match s {
                Some(s) => goals.push(s.runs.first().map(|r| r.goal.clone()).unwrap_or_default()),
                None => goals.push("ping".into()),
            }
            Some(())
        });
        (goals, end)
    }

    #[test]
    fn sse_reads_crlf_multi_line_data_comments_and_split_chunks() {
        let stream = concat!(
            ": ping\n\n",
            "data: {\"runs\":[{\"goal\":\"one\"}]}\n\n",
            "event: snapshot\r\nid: 7\r\ndata: {\"runs\":\r\ndata: [{\"goal\":\"two\"}]}\r\n\r\n",
            "data:{\"runs\":[{\"goal\":\"three\"}]}\n\n",
            "data: not json\n\n",
            "data: {\"runs\":[{\"goal\":\"four\"}]}\n\n",
            "data: {\"runs\":[{\"goal\":\"cut off\"}]}\n",
        );
        for chunk in [1, 3, 7, 8192] {
            let (goals, end) = sse(stream.as_bytes(), chunk);
            assert_eq!(goals, ["ping", "one", "two", "three", "four"], "chunk {chunk}");
            assert_eq!(end.as_deref(), Some("Connection closed"));
        }
    }

    #[test]
    fn sse_stops_when_nobody_listens() {
        let stream = "data: {}\n\ndata: {}\n\n";
        let mut seen = 0;
        let end = read_sse(stream.as_bytes(), |_| {
            seen += 1;
            None
        });
        assert_eq!((seen, end), (1, None));
    }

    #[test]
    fn sse_gives_up_on_an_event_larger_than_the_cap_without_buffering_it_all() {
        struct Counting<R>(R, usize);
        impl<R: std::io::Read> std::io::Read for Counting<R> {
            fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
                let n = self.0.read(buf)?;
                self.1 += n;
                Ok(n)
            }
        }
        use std::io::Read;
        let huge: usize = 64 << 20;
        // one endless line, then many lines that never end the event
        let one_line = (&b"data: "[..]).chain(std::io::repeat(b'a').take(huge as u64));
        let lines = b"data: aaaaaaaaaaaaaaaaaaaaaaaaa\n".repeat(huge / 32);
        for reader in [Box::new(one_line) as Box<dyn Read>, Box::new(std::io::Cursor::new(lines))] {
            let mut r = std::io::BufReader::new(Counting(reader, 0));
            let end = read_sse(&mut r, |_| panic!("no event expected"));
            assert!(end.as_deref().is_some_and(|e| e.contains("too large")), "{end:?}");
            assert!(r.get_ref().1 < 16 << 20, "read {} bytes before giving up", r.get_ref().1);
        }
    }

    /// A one-connection desktop on 127.0.0.1: returns its base URL and the accepted socket with the request read.
    fn fake_desktop() -> (String, impl FnOnce() -> (std::net::TcpStream, String)) {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        (base, move || {
            let (mut sock, _) = listener.accept().unwrap();
            let mut head = Vec::new();
            let mut byte = [0u8];
            while !head.ends_with(b"\r\n\r\n") {
                std::io::Read::read_exact(&mut sock, &mut byte).unwrap();
                head.push(byte[0]);
            }
            (sock, String::from_utf8(head).unwrap())
        })
    }

    #[test]
    fn stream_hangs_up_on_an_idle_desktop_once_the_app_stops_listening() {
        use std::io::Write;
        let (base, accept) = fake_desktop();
        let (tx, rx) = std::sync::mpsc::channel();
        spawn_stream(base, "secret-token-1".into(), tx, Context::default());
        let (mut sock, head) = accept();
        assert!(head.starts_with("GET /api/events HTTP/1.1\r\n"), "token stays out of the URL: {head}");
        assert!(head.to_ascii_lowercase().contains("authorization: bearer secret-token-1\r\n"));
        sock.write_all(b"HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\nconnection: close\r\n\r\ndata: {}\n\n").unwrap();
        assert!(matches!(rx.recv_timeout(Duration::from_secs(5)), Ok(Msg::Fresh(_))));
        drop(rx); // the app re-paired or unpaired; the desktop keeps pinging but has nothing new
        let deadline = std::time::Instant::now() + Duration::from_secs(3);
        while sock.write_all(b": ping\n\n").and_then(|_| sock.flush()).is_ok() {
            assert!(std::time::Instant::now() < deadline, "the old stream kept its connection open");
            std::thread::sleep(Duration::from_millis(50));
        }
    }

    #[test]
    fn pings_do_not_queue_copies_of_the_snapshot() {
        // while Android keeps the app in the background nothing drains the channel, so every ping must stay small
        use std::io::Write;
        let (base, accept) = fake_desktop();
        let (tx, rx) = std::sync::mpsc::channel();
        spawn_stream(base, "secret-token-1".into(), tx, Context::default());
        let (mut sock, _) = accept();
        sock.write_all(b"HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\nconnection: close\r\n\r\ndata: {}\n\n").unwrap();
        sock.write_all(b": ping\n\n: ping\n\n: ping\n\ndata: {\"root\":\"last\"}\n\n").unwrap();
        // Read the way the app does, at its own pace: whether the first snapshot was taken before the last one
        // arrived decides if they share a notice, so only count what can't vary.
        let (mut pings, mut notices, mut newest) = (0, 0, String::new());
        while pings < 3 || newest != "last" {
            match rx.recv_timeout(Duration::from_secs(5)).expect("the stream went quiet") {
                Msg::Fresh(slot) => {
                    notices += 1;
                    if let Some(s) = slot.lock().unwrap().take() {
                        newest = s.root;
                    }
                }
                Msg::Ping => pings += 1,
                Msg::Live(_) => panic!("the stream sends snapshots through its slot"),
                Msg::Down(why) => panic!("stream ended: {why}"),
                Msg::Done(..) | Msg::Recap(..) | Msg::Diff(..) | Msg::Heard(..) => panic!("no action was sent"),
            }
        }
        assert!(notices <= 2, "two snapshots, so at most two notices; the three pings carried none ({notices})");
    }

    #[test]
    fn a_backgrounded_app_keeps_only_the_newest_snapshot_waiting() {
        // Android stops drawing a backgrounded app, so nothing drains the channel while a run streams updates
        use std::io::Write;
        let (base, accept) = fake_desktop();
        let (tx, rx) = std::sync::mpsc::channel();
        spawn_stream(base, "secret-token-1".into(), tx, Context::default());
        let (mut sock, _) = accept();
        sock.write_all(b"HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\nconnection: close\r\n\r\n").unwrap();
        for i in 0..200 {
            write!(sock, "data: {{\"root\":\"update {i}\"}}\n\n").unwrap();
        }
        sock.write_all(b": ping\n\n").unwrap();
        sock.flush().unwrap();
        // the ping comes after every update, so once it is queued the reader has handled them all
        let mut queued = Vec::new();
        loop {
            let msg = rx.recv_timeout(Duration::from_secs(5)).expect("the stream went quiet");
            let ping = matches!(msg, Msg::Ping);
            queued.push(msg);
            if ping {
                break;
            }
        }
        let holding: Vec<String> = queued
            .iter()
            .filter_map(|m| match m {
                Msg::Fresh(slot) => slot.lock().unwrap().as_ref().map(|s| s.root.clone()),
                Msg::Live(s) => Some(s.root.clone()),
                _ => None,
            })
            .collect();
        assert_eq!(holding, ["update 199"], "one waiting snapshot, the newest");
    }

    #[test]
    fn a_reconnect_in_the_background_ends_live_not_offline() {
        // backgrounded: a snapshot waits, the Wi-Fi drops, the stream reconnects and sends a newer one,
        // all before the app reads anything. Replayed in order, the queue must leave the app connected.
        use std::io::Write;
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let (tx, rx) = std::sync::mpsc::channel();
        spawn_stream(base, "secret-token-1".into(), tx, Context::default());
        let ok = b"HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\nconnection: close\r\n\r\n";
        let (mut first, _) = listener.accept().unwrap();
        first.write_all(ok).unwrap();
        first.write_all(b"data: {\"root\":\"first\"}\n\n").unwrap();
        first.flush().unwrap();
        std::thread::sleep(Duration::from_millis(200));
        drop(first); // the connection drops; the stream retries after its backoff
        let (mut second, _) = listener.accept().unwrap();
        second.write_all(ok).unwrap();
        second.write_all(b"data: {\"root\":\"second\"}\n\n: ping\n\n").unwrap();
        second.flush().unwrap();
        let mut queued = Vec::new();
        loop {
            let msg = rx.recv_timeout(Duration::from_secs(10)).expect("the stream went quiet");
            let ping = matches!(msg, Msg::Ping);
            queued.push(msg);
            if ping {
                break;
            }
        }
        // what the app shows after reading the queue the way drain does
        let mut shown = Vec::new();
        for msg in queued {
            match msg {
                Msg::Fresh(slot) => {
                    if let Some(s) = slot.lock().unwrap().take() {
                        shown.push(format!("live {}", s.root));
                    }
                }
                Msg::Live(s) => shown.push(format!("live {}", s.root)),
                Msg::Down(_) => shown.push("offline".into()),
                _ => {}
            }
        }
        assert_eq!(shown.last().map(String::as_str), Some("live second"), "{shown:?}");
    }

    /// Every way the desktop can fail shows the user a plain sentence, never transport internals.
    fn assert_plain(msg: &str) {
        for internal in ["os error", "io:", "http status", "timeout:", "connection failed", "protocol:"] {
            assert!(!msg.to_lowercase().contains(internal), "{msg:?} shows {internal:?}");
        }
    }

    #[test]
    fn unreachable_or_failing_desktop_gives_plain_messages() {
        use std::io::Write;
        let closed = {
            let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            format!("http://{}", l.local_addr().unwrap())
        }; // nothing listens there any more
        let (tx, rx) = std::sync::mpsc::channel();
        spawn_stream(closed.clone(), "secret-token-1".into(), tx.clone(), Context::default());
        let Ok(Msg::Down(why)) = rx.recv_timeout(Duration::from_secs(10)) else { panic!("no Down") };
        assert_plain(&why);
        assert!(why.contains("Can't reach"), "{why}");
        spawn_action(closed, "secret-token-1".into(), serde_json::json!({"op": "refresh"}), tx, Context::default());
        let why = loop {
            if let Ok(Msg::Done(_, Err(e))) = rx.recv_timeout(Duration::from_secs(10)) {
                break e;
            }
        };
        assert_plain(&why);
        assert!(why.contains("Can't reach"), "{why}");

        // a desktop that answers 500 to the stream
        let (base, accept) = fake_desktop();
        let (tx, rx) = std::sync::mpsc::channel();
        spawn_stream(base, "secret-token-1".into(), tx, Context::default());
        let (mut sock, _) = accept();
        sock.write_all(b"HTTP/1.1 500 Internal Server Error\r\ncontent-length: 0\r\n\r\n").unwrap();
        let Ok(Msg::Down(why)) = rx.recv_timeout(Duration::from_secs(10)) else { panic!("no Down") };
        assert_plain(&why);
        assert!(why.contains("500"), "{why}");
        // errors that arrive mid-stream, wrapped by the body reader
        let timed_out = lost(&std::io::Error::other(ureq::Error::Timeout(ureq::Timeout::PerRead)));
        assert_eq!(timed_out, "The desktop stopped answering");
        assert_eq!(lost(&std::io::ErrorKind::ConnectionReset.into()), "Connection lost");
    }

    #[test]
    fn a_typed_token_or_address_that_cannot_be_sent_says_so() {
        // Advanced pairing takes any text; a control character can't go in a header, a space can't go in a URL
        for (base, token) in [("http://127.0.0.1:9", "bad\ntoken-123"), ("http://my desktop:47821", "token-12345")] {
            let (tx, rx) = std::sync::mpsc::channel();
            spawn_stream(base.into(), token.into(), tx, Context::default());
            let Ok(Msg::Down(why)) = rx.recv_timeout(Duration::from_secs(10)) else { panic!("no Down") };
            assert_plain(&why);
            assert!(why.contains("address and pair again"), "{base}: {why}");
        }
    }

    #[test]
    #[ignore = "run against the temporary TLS server using MEDUSA_TEST_INVITE"]
    fn secure_pairing_interop() {
        let link = std::env::var("MEDUSA_TEST_INVITE").unwrap();
        let mut target = parse_link(&link).unwrap();
        target.host = "127.0.0.1".into(); // fixture never opens a LAN port
        let addr = format!("https://{}:{}", target.host,target.port);
        let (tx, rx) = std::sync::mpsc::channel();
        spawn_pair(target, "123456".into(), tx, Context::default());
        let session = rx.recv_timeout(Duration::from_secs(12)).unwrap().unwrap();
        let (cert,token) = credentials(&session);
        let status = action_agent(cert).get(format!("{addr}/api/state")).header("Authorization", format!("Bearer {token}")).call().unwrap().status();
        assert_eq!(status, 200);
        assert!(action_agent("").get(format!("{addr}/api/state")).call().is_err());
    }

    #[test]
    fn pairing_posts_only_the_code_and_does_not_follow_a_redirect() {
        use std::io::Write;
        let (base, accept) = fake_desktop();
        let port = base.rsplit(':').next().unwrap().to_string();
        // pair_target only builds LAN targets; the exchange itself is tested against 127.0.0.1
        let t = Target { host: "127.0.0.1".into(), port, code: "K7MW3P".into(), cert: String::new() };
        let (tx, rx) = std::sync::mpsc::channel();
        spawn_pair(t, "123456".into(), tx, Context::default());
        let (mut sock, head) = accept();
        let lower = head.to_ascii_lowercase();
        assert!(head.starts_with("POST /api/pair HTTP/1.1\r\n"), "{head}");
        assert!(!lower.contains("authorization"), "no bearer token on pairing: {head}");
        assert!(lower.contains("content-type: application/json"), "{head}");
        let mut body = [0u8; 35];
        std::io::Read::read_exact(&mut sock, &mut body).unwrap();
        assert_eq!(&body, br#"{"code":"K7MW3P","verify":"123456"}"#);
        sock.write_all(b"HTTP/1.1 307 Temporary Redirect\r\nlocation: http://203.0.113.9/api/pair\r\ncontent-length: 0\r\n\r\n").unwrap();
        let res = rx.recv_timeout(Duration::from_secs(10)).unwrap();
        assert!(res.as_ref().is_err_and(|e| e.contains("HTTP 307")), "{res:?}");
    }

    #[test]
    fn lan_requests_never_go_through_an_environment_proxy() {
        // HTTP(S)_PROXY / ALL_PROXY on the PC would otherwise carry the bearer token and pairing to a proxy
        for agent in [stream_agent(""), action_agent(""), pair_agent("")] {
            assert!(agent.config().proxy().is_none(), "{:?}", agent.config().proxy());
        }
        assert_eq!(pair_agent("").config().max_redirects(), 0, "pairing follows no redirects");
    }

    #[test]
    fn alerts_only_for_news_that_needs_the_user() {
        let snap = |runs: &[(&str, &str)]| Snapshot {
            runs: runs.iter().map(|(id, status)| Run { id: (*id).into(), status: (*status).into(), goal: format!("Goal {id}\nmore"), ..Default::default() }).collect(),
            ..Default::default()
        };
        let mut w = Watch::default();
        assert!(w.changes(&snap(&[("a", "ready"), ("b", "active")])).is_empty(), "opening the app is not news");
        assert!(w.changes(&snap(&[("a", "ready"), ("b", "active")])).is_empty(), "the same state twice is said once");
        let news = w.changes(&snap(&[("a", "merged"), ("b", "blocked"), ("c", "ready")]));
        let ids: Vec<_> = news.iter().map(|(id, title, text)| (id.as_str(), title.as_str(), *text)).collect();
        assert_eq!(
            ids,
            [("a", "Goal a", "Merged"), ("b", "Goal b", "Blocked and waiting for you"), ("c", "Goal c", "Ready to review and merge")]
        );
        assert!(w.changes(&snap(&[("b", "active")])).is_empty(), "working again is no alert");
    }

    #[test]
    fn parses_api_md_example() {
        let md = include_str!("../API.md");
        let json = md.split("```json").nth(1).unwrap().split("```").next().unwrap();
        let s: super::Snapshot = serde_json::from_str(json).unwrap();
        assert_eq!(s.app, "Medusa");
        assert_eq!(s.agents[0].left, Some(64.0));
        assert_eq!(s.agents[0].window("5h").and_then(|w| w.left), Some(64.0));
        assert_eq!(s.agents[0].window("week").map(|w| w.label.as_str()), Some("Weekly"));
        assert_eq!(s.runs[0].tasks[0].status, "running");
        assert_eq!(s.runs[0].tasks[0].started, Some(1797240100000.0));
        assert_eq!(s.events[0].run.as_deref(), Some("r1"));
    }

    #[test]
    fn pool_snapshot_parses_release_answer_status_and_handoff_tolerantly() {
        let json = r#"{"pool":{
            "revision":7,"remaining":3,"volunteers":2,"compute":1,"sharing":false,"canApprove":true,
            "status":"Paused by owner","desktopHandoff":"Enable sharing on desktop.","paused":true,"pendingPool":true,
            "jobs":[
                {"id":"j1","goal":"Audit auth","stage":"Accepted","status":"Assigned to you","handoff":"Export patches on desktop.",
                 "canAccept":false,"canApprove":false,"canRelease":true,"canAnswer":true},
                {"id":"j2","goal":"Old shape","stage":"Offered","status":null,"desktopHandoff":null,"canRelease":null,"canAnswer":null}
            ]
        }}"#;
        let s: Snapshot = serde_json::from_str(json).expect("pool fields parse");
        let p = s.pool.expect("pool present");
        assert_eq!((p.revision, p.remaining, p.volunteers, p.compute, p.sharing, p.can_approve, p.paused, p.pending), (7, 3, 2, 1, false, true, true, true));
        assert_eq!(p.status.as_deref(), Some("Paused by owner"));
        assert_eq!(p.desktop_handoff.as_deref(), Some("Enable sharing on desktop."));
        assert_eq!(p.jobs.len(), 2);
        assert_eq!((p.jobs[0].can_release, p.jobs[0].can_answer), (true, true));
        assert_eq!(p.jobs[0].status.as_deref(), Some("Assigned to you"));
        assert_eq!(p.jobs[0].desktop_handoff.as_deref(), Some("Export patches on desktop."));
        assert_eq!((p.jobs[1].can_release, p.jobs[1].can_answer, p.jobs[1].status.as_ref(), p.jobs[1].desktop_handoff.as_ref()), (false, false, None, None));
    }
}
