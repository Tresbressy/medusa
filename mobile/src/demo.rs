//! The made-up desktop behind Try the demo (checklist #16). Release builds ship it, so nothing here reads the
//! environment or reaches the network.

/// The changes every finished step of the demo opens.
pub(crate) const DIFF: &str = "diff --git a/src/theme.ts b/src/theme.ts\n@@ -12,7 +12,9 @@ export const theme = {\n-  mode: 'light',\n+  mode: prefers('dark') ? 'dark' : 'light',\n+  follow: true,\n   accent: '#2f6b4f',\n";

/// A made-up desktop for Try the demo on the pair screen and for screenshots (`MEDUSA_DEMO=1`): a working run with a
/// checklist in every state, a ready run and a merged one with results, a blocked one, agents with usage, and activity.
pub(crate) fn demo(now: f64) -> crate::api::Snapshot {
    use crate::api::{Agent, Event, Progress, Run, Snapshot, Task, Window};
    const M: f64 = 60_000.0;
    let task = |id: &str, title: &str, status: &str, agent: &str| Task {
        id: id.into(),
        title: title.into(),
        status: status.into(),
        agent: Some(agent.into()).filter(|a: &String| !a.is_empty()),
        attempts: 1,
        ..Default::default()
    };
    let done = |mut t: Task, result: &str, ago: f64| {
        t.result = Some(result.into());
        t.finished = Some(now - ago * M);
        t.settable = true;
        t
    };
    let set = |mut t: Task| {
        t.stone = Some("s1".into());
        t
    };
    let r1 = Run {
        id: "r1".into(),
        goal: "Add a dark theme with a toggle in Settings".into(),
        status: "active".into(),
        note: "Working on 2 tasks".into(),
        created: now - 42.0 * M,
        branch: "medusa/dark-theme".into(),
        lead: "Claude Code · opus · high".into(),
        awaiting: String::new(),
        tasks: vec![
            set(done(task("t1", "Theme tokens for dark", "accepted", "Codex"), "Added 14 dark tokens and mapped every surface to them", 31.0)),
            done(task("t2", "Read the system setting", "accepted", "Claude Code"), "Follows the system theme until the user picks one", 22.0),
            done(task("t3", "Settings toggle", "accepted", "Codex"), "Toggle in Settings › Appearance, saved per device", 9.0),
            Task { step: Some("Wiring the toggle to the theme store".into()), started: Some(now - 6.0 * M), ..task("t4", "Switch themes without a reload", "running", "Codex") },
            Task { step: Some("Checking contrast on every screen".into()), started: Some(now - 3.0 * M), ..task("t5", "Review contrast", "reviewing", "Claude Code") },
            task("t6", "Screenshot tests for both themes", "queued", ""),
            task("t7", "Document the theme tokens", "queued", ""),
        ],
        progress: Some(Progress { done: 3, total: 7 }),
        spent: Some(crate::api::Spent { usd: 0.42, tokens: 184_230 }),
    };
    let r2 = Run {
        id: "r2".into(),
        goal: "Fix the flaky login test".into(),
        status: "ready".into(),
        created: now - 3.0 * 60.0 * M,
        branch: "medusa/login-flake".into(),
        tasks: vec![
            done(task("a1", "Find the race", "accepted", "Claude Code"), "The session cookie was read before the redirect finished", 150.0),
            done(task("a2", "Fix and retest", "accepted", "Codex"), "Waits for the redirect; 200 runs in a row pass", 128.0),
        ],
        ..Default::default()
    };
    let r3 = Run {
        id: "r3".into(),
        goal: "Upgrade the API client to the new auth flow".into(),
        status: "blocked".into(),
        note: "No eligible lead. Check account links, usage and run settings.".into(),
        created: now - 25.0 * M,
        branch: "medusa/auth-flow".into(),
        tasks: vec![
            done(task("b1", "Map the old calls", "accepted", "Codex"), "11 calls use the old token; 3 refresh it", 20.0),
            Task { reason: Some("No agent with usage left for this step".into()), ..task("b2", "Switch to the new flow", "blocked", "Codex") },
        ],
        ..Default::default()
    };
    let r4 = Run {
        id: "r4".into(),
        goal: "Write a README for the sync service".into(),
        status: "merged".into(),
        created: now - 26.0 * 60.0 * M,
        branch: "medusa/sync-readme".into(),
        tasks: vec![done(task("c1", "Write the README", "accepted", "Claude Code"), "Setup, configuration and a troubleshooting section, checked against the code", 24.0 * 60.0)],
        ..Default::default()
    };
    let window = |w: &str, l: &str, left: f32, h: f64| Window { window: w.into(), label: l.into(), left: Some(left), reset: Some(now + h * 60.0 * M) };
    let agent = |id: &str, provider: &str, model: &str, limits: Vec<Window>| Agent {
        id: id.into(),
        provider: provider.into(),
        label: provider.into(),
        model: model.into(),
        ready: true,
        status: "Ready".into(),
        left: limits.iter().filter_map(|w| w.left).reduce(f32::min),
        limits,
    };
    Snapshot {
        connections: vec![],
        app: "Medusa".into(),
        version: 1,
        root: "C:/code/idea".into(),
        access: "auto".into(),
        power: "high".into(),
        refreshing: false,
        agents: vec![
            agent("codex", "Codex", "gpt-6.3-astra", vec![window("5h", "5-hour", 64.0, 2.2), window("week", "Weekly", 81.0, 100.0)]),
            agent("claude", "Claude Code", "opus", vec![window("5h", "5-hour", 18.0, 0.8), window("week", "Weekly", 52.0, 60.0)]),
        ],
        runs: vec![r1, r3, r2, r4],
        events: vec![
            Event { at: now - 9.0 * M, message: "Codex finished Settings toggle".into(), run: Some("r1".into()) },
            Event { at: now - 6.0 * M, message: "Codex started Switch themes without a reload".into(), run: Some("r1".into()) },
            Event { at: now - 3.0 * M, message: "Claude Code is reviewing contrast".into(), run: Some("r1".into()) },
        ],
        saved: vec!["Review the latest changes and fix anything that looks wrong".into(), "Update the dependencies and fix what breaks".into()],
        schedules: vec![crate::api::Schedule { id: "s1".into(), goal: "Update the dependencies and fix what breaks".into(), at: now + 9.0 * 3_600_000.0, daily: true }],
        stones: Some(vec![crate::api::Stone {
            id: "s1".into(),
            seed: "r1:t1".into(),
            title: "Theme tokens for dark".into(),
            detail: "src/theme.ts · 38 lines".into(),
            note: "Held 2 times".into(),
            held: 2,
            worn: false,
        }]),
        // screenshot sample only, not a measurement
        pool: None,
        bench: Some(crate::api::Bench {
            running: false,
            power: "high".into(),
            agent: "Claude Code".into(),
            error: String::new(),
            done: 3,
            tasks: 3,
            lines: vec![
                crate::api::BenchLine { label: "Cost".into(), value: "40% more".into(), detail: "Medusa $0.42, plain call $0.30".into() },
                crate::api::BenchLine { label: "Time".into(), value: "25% slower".into(), detail: "Medusa 250 s, plain call 200 s".into() },
                crate::api::BenchLine { label: "Checks passed".into(), value: "15 of 15".into(), detail: "Medusa 15 of 15, plain call 11".into() },
            ],
        }),
    }
}
