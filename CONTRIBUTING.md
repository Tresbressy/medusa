# Contributing to Medusa

Thanks for helping. This page covers how to set up, what we expect in a pull request, and how quickly you'll hear back.

## Before you start

- Look for an existing issue first. Issues labelled `good first issue` are scoped for newcomers and point to the files involved.
- For anything larger than a small fix, open an issue or a Discussion before you write code, so we can agree on the approach.
- [CODE_MAP.md](CODE_MAP.md) shows where each kind of change starts and which files it touches.

## Set up and check your work

You need Node 22, Rust (stable, with `clippy`) and Git.

```sh
npm ci --ignore-scripts
npm ci --prefix website --ignore-scripts
node verify.mjs            # everything: desktop, website and phone checks
node verify.mjs --only desktop
```

`verify.mjs` runs the type check, Rust lint and tests, every vitest suite, the desktop bundle, the website tests and the phone checks. A pull request needs a green `verify` run on both Windows and Linux in CI. See the [README](README.md#development) for the Windows build and Electron smoke tests.

## Pull requests

- Keep each pull request to one change. Small pull requests get reviewed faster.
- Start the title with what kind of change it is: `feat:` for something new, `fix:` for a bug, or `docs:`, `test:`, `ci:`, `refactor:` or `chore:` for the rest. We squash each pull request into one commit with its title, and [release-please](https://github.com/googleapis/release-please) reads those titles to pick the next version number.
- Add or update a test for any behaviour you change.
- Describe what a user sees before and after the change, and how you tested it.
- Don't commit secrets, tokens, pairing codes or private machine paths.
- If you add, remove or update a dependency, run `npm run notices` and commit the new `THIRD_PARTY_NOTICES.md`. The `licences` check fails when it is out of date, when a Rust crate's licence isn't in `deny.toml`, or when a desktop package's licence hasn't been reviewed.

### Sign off your commits (DCO)

We use the [Developer Certificate of Origin](https://developercertificate.org/) instead of a CLA. Add a sign-off line to every commit to confirm you wrote the change or have the right to submit it under the project's licence:

```sh
git commit -s -m "Fix the empty cart message"
```

This adds `Signed-off-by: Your Name <you@example.com>`. A check on each pull request looks for it.

### AI-assisted contributions

Medusa is a tool for working with coding agents, so AI-assisted contributions are welcome. We ask three things:

1. **Say so.** Add an `Assisted-by:` line to the commit naming the tool, for example `Assisted-by: Claude Code`.
2. **Understand it.** You ran the code, read every line and can explain it in review. You are responsible for it, not the tool.
3. **Keep it small.** Large generated pull requests that nobody has reviewed will be closed with a request to split them.

## How fast we respond

- We aim to give every new issue and pull request a first human reply within **48 hours**.
- One maintainer is on triage each day ([the rota](docs/TRIAGE.md)). They label new issues, ask for missing details and point questions to Discussions.
- If you've waited longer than 48 hours, a polite comment on the issue is welcome.

## Where to ask

- **Questions and ideas:** GitHub Discussions.
- **Bugs:** GitHub Issues, using the bug report form.
- **Security problems:** never in public. See [SECURITY.md](SECURITY.md).

By contributing you agree that your contributions are licensed under the project's licence and that you'll follow our [Code of Conduct](CODE_OF_CONDUCT.md).
