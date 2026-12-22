# Demo videos

The demo loop and the walkthrough are recorded from the real app window. Medusa plans, makes worktrees, hands out work, reviews, runs the sample project's tests and merges as it always does. Only the agents are scripted ([agents.mjs](agents.mjs)), so a recording needs no account and looks the same each time. Every frame says so, and the times and costs in it are not results.

To record them again after the app changes, on Linux with Xvfb, ffmpeg and the Inter font:

```
npm run build
cargo build --locked --manifest-path mobile/Cargo.toml
xvfb-run -a -s "-screen 0 1600x900x24" node demo/record.mjs loop loop.mp4
xvfb-run -a -s "-screen 0 1600x900x24" node demo/record.mjs walkthrough walkthrough.mp4
```

[films.mjs](films.mjs) holds what each film does and its captions. `DEMO_FAST=1` runs a film at four times the speed to check a change.

The finished videos are not in the repository, to keep it small. Attach them to a release, or to the post that uses them.
