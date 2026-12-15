# Phone UI on the PC, in black, white and green

Status: approved by the owner 2026-12-15. Items marked (call) are the builder's proposals, not the owner's words.

## Why

The phone app looks and works the way the owner wants; the PC app looks like a different product. Bring the phone's
look, structure and motion to the PC, shaped for a wide window, in one set of Medusa colours.

## Goals

- The PC has the phone's floating shell, four places, chat-style run and motion.
- Both apps are black, white and green and nothing else.
- Everything the PC can do today is still there.

## Not doing

- Copying the website. The screenshot was a colour reference only: no hero, orbit lines, particles or coral.
- A stretched phone: no bottom tab bar or hidden drawer on a wide window.
- Changes to the engine, the remote API, pairing or stored run data.

## Colour

| Role | Dark (default) | Light |
|---|---|---|
| Background, 60 % | `#080E0B` | `#FFFFFF` |
| Text, cards and lines, 30 % | `#FFFFFF`, and see-through tints of it | `#080E0B`, and see-through tints of it |
| Accent, 10 % | `#B2F0CB` | `#B2F0CB` as a fill only |

- Mint is for the one main action, the selected tab, progress, live status and focus.
- Text on mint is always `#080E0B`. On white, mint is never text, a thin line or a focus ring: those use `#080E0B`.
- No coral and no red. Blocked and failed show an alert icon and the word in full-strength text; done is a filled mint
  tick; paused is a pause icon and the word. State is never carried by colour alone. (call)
- The Medusa mark is white on black. The orange to violet tile and the signature gradient go. (call)
- Themes in Settings: "Medusa" (above) is the default. Warm and Grove are removed, and a saved Warm or Grove becomes
  Medusa. Light and Dark stay. (call) Whether the gunmetal, mustard, ghost white and powder blue palette stays as a
  second theme is the owner's decision.
- Text contrast is at least 4.5:1 and marks 3:1 in both modes, held by `tests/ui-contrast.test.ts`.

## Shell

- **Sidebar**: a floating rounded panel, inset from the window edge: the mark, New run, Chat, Tasks, Outputs, Desktop,
  then recent runs. It can still be hidden, and becomes an overlay in a narrow window, as today.
- **Project capsule** on top: the repository's initial, its name, and a live status line ("2 of 6 done", "Idle").
  Clicking it changes the repository.
- **Composer pill** floats at the bottom of Chat and Tasks: +, text, run settings, send. No mic: the PC has no speech
  input, and a button that does nothing is worse than none. (call)

## Where things go

| Place | Holds |
|---|---|
| Chat | Home (greeting, pick up where you left off, starters) or the open run |
| Tasks | Runs that need you, all runs, search |
| Outputs | What runs made, with the current Review page: diffs, test results, merge |
| Desktop | Grouped rows opening Agents, Accounts, History, Intelligence, Team workspace (when the plan has it), Phone remote, Settings |

Ctrl+K still jumps straight to every page. The count of runs to review moves to Outputs.

## An open run

- Left: the goal as the user's bubble, Medusa's reply card (status sentence, current step as a link, branch, agents,
  live line, timer), then the actions the run allows today.
- Right, always visible: Plan (the existing checklist with its expandable details) and Activity (the existing feed).
- Narrow windows use one column in the phone's order: reply, Plan, Activity, actions.

## Motion

- A run card grows into the run and Back shrinks it. The selected-tab pill slides. A finished step pops its tick.
- Transitions take 240 to 320 ms and can be interrupted by the next click. Only live status loops.
- With reduced motion everything snaps to its end state. GSAP is already installed; no new dependency.

## Phone

Recolour only: the tokens in `mobile/src/theme.rs` change from Grove jade and lime to the dark column above. Layout and
motion stay. This needs a new APK. (call)

## Approaches considered

1. **Floating sidebar, chat plus side plan, four places** (picked by the owner): the phone's look, using the width.
2. Exact phone shell, centred: the closest copy, but empty sides and an extra click to reach a run.
3. Restyle only: least risk, but the two apps stay organised differently.

## Who builds

Astra plans and reviews. Sonnet and GPT-6.2 Sol split the routine pieces, with no file shared between two builders.
Claude reads every diff and runs the checks. `src/ui.tsx` is 1,490 lines, so the plan must split it into shell, run
view and pages first, or the builders would collide in it.

## Done means

- Unit tests, type check, smoke and packaged smoke pass. Tests that assert Warm, Grove or the gradient are rewritten to
  hold the new rules, not deleted.
- Screenshots of every place, dark and light, at 1280, 760 and 390 px, with a run that is working, blocked and ready.
- Every action available before is still reachable, checked against a list made before the work starts.
- The phone's tests pass and its screens are captured again. A real phone is the owner's check.
