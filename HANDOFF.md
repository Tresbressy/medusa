# Handoff for Claude Duet

Written 2026-12-16 by the Claude Code session on the owner's PC. It describes branch `pc-phone-ui` at version 1.1.0. Read `DESIGN.md` for the look and `README.md` for setup.

## Start here

1. Run `git fetch`, then bring your branch onto the newest `origin/pc-phone-ui`. `main` is older: it lacks the whole PC redesign. `claude/morph-glitch-round` starts from 8ae98e0, which is before everything in "New in 1.1.0".
2. Work on your own branch and open a pull request into `pc-phone-ui`. Do not push to `pc-phone-ui` directly and do not force-push it.
3. Do not change `version` in `package.json` and do not publish a release. The PC session does both, because a release reaches every installed app.
4. Keep the repository private. Never commit keys, tokens or keystore passwords.

## New in 1.1.0

| What | Where |
|---|---|
| Update button. It finds a release, downloads it while the app stays usable, then restarts into it. | `src/update.ts`, `UpdateButton` in `src/shell.tsx`, the `update` operation in `src/main.ts`, `src/preload.ts`, the `Update` type in `src/types.ts` |
| Claude Code can be used before it has reported any usage. It only reports while it works, so waiting for a number blocked it for good. A known limit still stops it. | `reasonUnavailable` in `src/types.ts`, `invoke` in `src/providers.ts`, `src/dialogs.tsx` |
| More options closes when it is clicked again, even during its animation. | `away` in `src/menu.tsx`, the document click handler in `src/morph.ts` |
| The Home logo is drawn as lines that trace themselves, like the phone app. | `outlines` and `Home` in `src/pages.tsx`, `.drawn-mark` in `src/pages.css`, the `.svg` text loader in `build.mjs` |
| Labels, titles and logos cannot be selected or dragged. Typed text, agent output and codes still can. | `user-select` rules at the top of `src/ui.css` |

## How the parts work

- **Motion.** Every change of screen goes through `transit()` in `src/morph.ts`, built on the browser's View Transitions. During a movement, clicks land on `<html>`; a handler ends the movement and sends the click on to the element under the pointer. Anything that listens for `mousedown` on the document must ignore events whose target is `<html>`, or it acts twice. That was the More options bug.
- **Updates.** The repository is private, so the app borrows the GitHub sign-in that Git keeps on the PC. The token stays in memory in the main process. Never send it to the window, log it, or put a key in the app.
- **Colours.** Black, white and mint only.

## Files to leave alone or agree on first

These changed in 1.1.0 and are the likeliest conflicts: `src/morph.ts`, `src/menu.tsx`, `src/shell.tsx`, `src/pages.tsx`, `src/ui.tsx`, `src/ui.css`, `smoke.mjs`. If your work is on motion glitches, you need `src/morph.ts` and `src/morph.css`: start from the new version and keep your edits small. Put a new feature in new files where you can.

## Checks before you open a pull request

- `node verify.mjs`: types, Rust checks, unit tests, bundle and the phone app.
- `npm run smoke`: the real app on Windows. It needs a Windows desktop. Say so in the pull request if you could not run it.
- The engine tests start real processes. On a busy machine they can time out; run them again alone before calling it a bug.

## Not done yet

- `pc-phone-ui` has not been merged into `main`.
- The phone remote has not been tried on a real phone with this version.
- The GitHub sign-in window that opens when a PC has no saved sign-in has not been tested.

## What Claude Duet is building

Not known to the PC session. Please fill this in: the feature, your branch, and the files you expect to touch.
