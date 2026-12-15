# PC phone UI: build plan

Written by Astra (gpt-6.3-astra, high, read-only) from `docs/superpowers/specs/2026-12-15-pc-phone-ui-design.md`.
Builders do not commit; Claude reviews and integrates.

# 1. GAPS

The approved design is implementable without changing the engine, IPC, database, remote API or dependencies. The following decisions close the gaps between the design and the existing implementation.

| Gap | Recommended resolution |
|---|---|
| **OWNER — Second palette** | Ship Medusa alone. The spec leaves gunmetal/mustard/ghost white/powder blue optional, and neither existing palette implements it. Add it only if explicitly retained. This does not block implementation. |
| The spec still says “draft, waiting for approval”. | Treat it as approved. Its decisions supersede conflicting colour, navigation and motion rules in `DESIGN.md`. |
| Home currently doubles as Tasks and automatically opens the latest run. | Launch into Chat Home. Show up to three unfinished runs under “Pick up where you left off”. Opening a run is explicit. A successfully started run opens automatically. |
| New task currently cannot escape an active run because `current` wins over `focus === 'new'`. | Separate the displayed run from the running engine job. New run always opens Home and focuses the composer. Drafting remains available during work, sending remains disabled. |
| Review currently shows one implicitly selected run. Multiple ready runs can exist. | Outputs lists results with ready runs first. Selecting one opens its existing review details inline, including diffs, tests and actions. Default to the first ready run. |
| A run can be reached from several places. Back has no defined destination. | Remember the originating page, run row, scroll position and Tasks search. Return there. Direct openings without a visible source return to Chat Home. |
| The spec mentions failed runs, but `Run['status']` has no `failed` value. | Preserve the union. Use the existing `blocked` state for run failures. Apply the alert treatment to Team’s existing `Failed` stage too. |
| Mint against white is only **1.29:1**. A mint progress fill alone cannot meet the mark requirement. | In light mode use dark ink, dark focus rings and dark outlines on meaningful mint fills. Use a dark progress bar or mint fill with a dark boundary. Never use mint text on white. |
| The narrow sidebar currently replaces the content with `aside + main { display:none }`. | Make it a genuine overlay with a scrim. Keep the main content mounted and inert while the overlay is open. Preserve the existing 760 px breakpoint. |
| Ctrl+K currently includes Team workspace even when navigation excludes it. | Generate both destinations and commands from the same plan-filtered page list. |
| History normalizes repository paths while `App` and `engine.mine()` compare exact roots. | Use the engine’s exact-root rule for actionable runs. Never substitute another run when a History ID cannot be resolved. Explain the mismatch and offer repository selection. |
| The phone has colours outside `theme.rs`. | Recolour `backdrop.rs::DEEP`, `lib.rs::PROJECT_GROUND`, and the existing pairing landing page’s inline CSS. Preserve scanner geometry, pairing logic and animation. |
| Phone toast icons are chosen using colour equality. | Keep `ERR`, `WARN` and `OK` distinct. Otherwise an informational toast can become an alert. |
| The smoke test contains no working run. Persisted working runs become paused during `Store.load()`. | Inject synthetic renderer state after startup through Electron’s existing `state` event. Keep the current real temporary-repository smoke tests. |
| `verify.mjs` does not run either Electron smoke, produce an APK or capture screenshots. | Keep it unchanged and run those separately in the release sequence below. |

No other owner decision is necessary.

# 2. INVENTORY

This is the preservation checklist. Check off each row against the finished build.

## Navigation and workspace

| Current surface/action | Destination |
|---|---|
| Tasks greeting, empty workspace | Chat → Home |
| New task, header shortcut, Ctrl+K New task | New run → Chat Home |
| Recently opened runs, including their status | Sidebar → Recent runs |
| Current or older run | Chat → Run |
| Every repository run, previously accessible through Recent and History | Tasks → All runs |
| Review and its ready count | Outputs and its sidebar count |
| Agents | Desktop → Agents |
| Accounts | Desktop → Accounts |
| History | Desktop → History |
| Intelligence | Desktop → Intelligence |
| Team workspace | Desktop → Team workspace, gated by `currentPlan().team` |
| Settings sidebar and header gear | Desktop → Settings, existing header shortcut and sidebar footer |
| Show/hide sidebar; saved open/closed preference | Header toggle; narrow overlay close, Escape and scrim |
| Workspace name, Windows version, plan | Sidebar footer and Desktop heading |
| Select/change repository from composer, page or More | Project capsule, More and Ctrl+K |
| Lead-model shortcut | Run settings button, with current lead in its accessible description and tooltip |
| Ready-agent count and shortcut | Small Agents link beside or immediately above the composer |
| More menu | Header ellipsis, retaining repository, settings, account usage, phone and mode commands |
| Error notification and dismissal | Existing accessible toast, including inside dialogs |

## Composer and configuration

| Current action | Destination |
|---|---|
| Enter a goal of up to 8,000 characters | Shared floating composer on Chat and Tasks |
| Build a feature, Fix a bug, Write tests | Home starters |
| More suggestions → Refactor code, Investigate | Expanded Home starters |
| Insert a starter into an existing draft | Same append-with-newline behaviour |
| Copy task and open ChatGPT | Composer `+` menu |
| Open run settings | Composer sliders, `+`, More, Settings and Ctrl+K |
| Enter or Ctrl+Enter to review, Shift+Enter for newline, IME-safe typing | Same textarea keyboard handler |
| Choose repository when missing | Existing selection flow before confirmation |
| Review and start run | Composer send → Confirm run |
| Enable eligible profiles and see unavailable reasons | Run settings and Confirm run |
| Automatic or explicit lead | Same forms |
| Max workers up to plan limit, quota reserve, integration check | Same forms, existing options |
| Save as project default | Run settings |
| Use for next run | Run settings |
| Inspect goal, repository and trusted-repository warning | Confirm run |
| Start, busy label, eligibility validation, rejection handling | Confirm run |
| Dismiss without applying edits | Close, backdrop and Escape, retaining `Draft` semantics |

## Run, review and monitoring

| Current action/information | Destination |
|---|---|
| Goal, Medusa reply, status, note, branch, integration check | Chat reply and Outputs review |
| Inspect active assignments from Agents | Agents retains its existing run detail section |
| Read checklist progress, task states, agent, attempts, completion time | Plan |
| Expand a task | Existing `<details>` in Plan |
| Inspect acceptance check, files, dependencies, estimate, assignment, reason, feedback and diff | Expanded task |
| Open task in editor | Expanded task when `t.path` exists |
| Pin queued/blocked task to an enabled profile or restore automatic assignment | Expanded task selector |
| Read integration test output | Plan footer and Outputs review |
| See running/reviewing workers, quotas, timestamps and elapsed times | Activity |
| Read, scroll and keyboard-focus the event log | Activity, preserving sticky-to-bottom behaviour |
| Open run in editor when `base` exists | Run actions |
| Pause planning/active run | Run actions and Ctrl+K |
| Resume paused/blocked run | Run actions |
| Cancel eligible run | Run actions |
| Merge ready run, including native confirmation or Keep in review | Run actions and Outputs |
| Pending-action lock and busy labels | Shared run controls everywhere |
| Inspect merged and cancelled runs | Tasks, History, Recent and Chat |

## Desktop pages and system surfaces

| Current action/information | Destination |
|---|---|
| Four worker cards, CLI name, model, readiness, assignment and quota | Agents |
| Configure worker by clicking its card | Agents → Edit profile |
| Refresh usage | Agents, Accounts, tray and Ctrl+K |
| Inspect all profiles, masked identity, status, quota windows, reset and checked times | Accounts and tray |
| Open provider usage dashboard | Accounts and tray |
| Add/edit profile, provider, label, model suggestions, reasoning effort | Accounts → Profile sheet |
| Link native identity, allow unknown usage, monitor only, save | Same profile sheet, preserving provider restrictions |
| Completed runs, calls, average duration, provider acceptance, sortable-by-current-order run history | History, preserving existing newest-first ordering |
| Open History row by click, Enter or Space | Chat run, Back returns to History |
| Model outcomes and usage history | Intelligence |
| Create workspace, join with owner public key, copy public key | Team workspace |
| Sync, inspect revision, folder, daily usage and context | Team workspace |
| Save/clear local organization keys, edit shared policy/context and daily cap | Team owner controls |
| Sign and submit task; inspect request context, assessment, errors, response and alternatives | Team workspace |
| Assess with Astra Low, authorize premium call, keep baseline, choose answer, decline, archive | Same owner controls and native authorization dialogs |
| Open completed answer as local draft | Chat Home, prefilled composer |
| Add/edit members, public keys and daily limits, inspect routing policy | Team workspace |
| Enable/disable remote, scan QR, manual pairing code, countdown, network choice | Phone remote sheet |
| Regenerate expired/locked code, pair another phone | Same sheet |
| Expand manual token, reveal/hide, copy address and token, rotate token | Same sheet, preserving disconnect warning |
| Light/Dark, show recent runs, show suggestions, Enter preference | Settings |
| Warm/Grove | Replaced by Medusa through migration |
| Open Commands | Settings and Ctrl/Cmd+K |
| Palette search, arrows, Enter, Escape, focus restoration, recent eight run shortcuts | Existing `Palette` |
| Menu arrows, Home/End, Enter/Space, Escape, Tab, outside click | Existing `Menu` |
| Tray click, popup refresh, edit shortcut, Manage accounts | Same popup → Desktop Accounts |
| Tray Open Medusa, Quit Medusa, window close-to-tray, second-instance focus | Unchanged native behaviour |
| Windows notifications for ready/blocked/merged, click to show app, active-run quit protection | Unchanged native behaviour |

# 3. PLAN

## A. Renderer structure and state

Keep `src/ui.tsx` as the renderer entry point. Extract existing JSX before redesigning it.

| File | Implementation |
|---|---|
| `src/ui.tsx` | Keep `App`, bootstrap, IPC subscriptions, root-level state, navigation, modal orchestration, preference synchronization and error handling. Compose the extracted components. |
| `src/shell.tsx` | `Sidebar`, `Header`, `Composer`, `Preferences`. Move their existing JSX, local refs and navigation-pill effect here. |
| `src/run-view.tsx` | `RunView`, `RunPanel`, `RunControls`, `RunStatus`. Extract the current panel, controls and task-detail renderer. |
| `src/pages.tsx` | `Home`, `Tasks`, `Outputs`, `Desktop`, `Agents`, `Accounts`, `Intelligence`, `Tray`. Move the existing provider logos, meters, limits, worker grid and account cards here. |
| `src/dialogs.tsx` | `Layer`, `Modal`, `Draft`, `Toast`, `ProfileForm`, `RunForm`. Preserve native `<dialog>` and current form logic. |
| `src/navigation.ts` | Page types, destination metadata, pure run-list selectors and search. No React state or browser access. |
| `src/run-motion.ts` | Run-specific GSAP geometry and interruption handling. |
| `src/shell.css`, `src/run.css`, `src/pages.css` | Move feature-specific rules out of `ui.css`. Import once from their corresponding renderer modules. |

No router, global store, context provider, component library or new package.

### State ownership

**Keep in `App`**

- Latest `State`, IPC send/listen, errors and pending operations.
- Current page, explicitly opened run ID, origin and selected Outputs review ID.
- Goal, next-run settings override, modal identity, profile being edited.
- Theme, recent, suggestions, submit key and sidebar preference.
- Sidebar visibility, command palette, menu identity.
- Tasks query and Important expansion, so Back restores them.
- Composer and scrolling-element refs used across navigation.

**Move into components**

- Sidebar pill position and animation refs → `Sidebar`.
- Starter expansion → `Home`.
- Profile form's unsaved fields and native-login checkbox → `ProfileForm`.
- Run settings draft → existing `Draft` inside `RunForm`.
- Live clock → run view and existing Feed.
- Expanded steps → existing native `<details>`.
- Menu positioning, palette query, Team state and remote state remain in their current components.

Keep `current`, `all`, eligible profiles, ready count and review count derived from state. Never store a `Run` object as the selection because incoming broadcasts replace it.

### Navigation rules

Replace the current `focus` sentinel and fallback chain with explicit selection.

```ts
const all = s.runs.filter(r => r.root === s.root)
const current = all.find(isWorking)
const opened = all.find(r => r.id === runId)
const review = outputs.find(r => r.id === reviewId) ?? outputs[0]
const agentRun = opened ?? current ?? all[0]
```

- `Chat` with no `runId` renders Home.
- `openRun` selects an exact ID and navigates to Chat.
- Visiting Tasks, Outputs or Desktop retains the selected Chat run for returning through the tab.
- New run clears the displayed ID, writes the supplied draft or empty string, focuses the composer.
- Starting successfully uses the ID returned by `api.send('start', { goal, settings })`. The current boolean `send()` wrapper drops it, so call the existing API directly inside `start`, with equivalent error and pending handling.
- Failed starts retain goal and settings.
- Successful repository selection resets run IDs, origin, Tasks search and next-run override. Cancelled or rejected selection changes nothing.
- Keep the selected destination after repository changes, except an open Chat run becomes Home.
- Preserve the `page` IPC listener for tray-originated `Accounts` navigation.

## B. Shell and destinations

### `src/shell.tsx`, `src/shell.css`

**Sidebar**

- 248 px wide, 12 px inset, 22 px radius, `--panel`, 1 px `--line`.
- Brand → New run → Chat → Tasks → Outputs → Desktop → Recent runs → existing footer.
- Use lucide `MessageSquare`, `ListChecks`, `GitPullRequest`, `Monitor`.
- Ready badge belongs solely to Outputs. Reuse `reviewCount()` for its screen-reader label.
- All Desktop subpages highlight Desktop.
- Recent rows show status marks and accessible status words. Blocked and paused receive visible words too.
- At `<760px`, overlay at `min(280px, 100vw - 24px)`, scrim, main inert, focus inside, Escape and close restore toggle focus. Do not overwrite the saved wide-window preference.
- Wide collapse continues to persist `sidebar=open|closed`.

**Header**

- Use 52 px high floating controls with 12 px outer spacing.
- Left sidebar toggle, Back when applicable, project capsule, right-side New run when sidebar hidden, Settings shortcut and More.
- Capsule shows the repository’s first alphanumeric character, folder name and live line. Use `M` when there is no suitable initial.
- Empty root reads “Select repository”.
- Open run shows planning, `progressLabel(progress(run))`, testing, paused, blocked, ready to merge, merged or cancelled as applicable. Outside a run show “1 run working” or “Idle”.
- Keep the project name ellipsized with its full path in `title`.
- At 390 px retain toggle, Back, project and More. Move secondary shortcuts into More if space is insufficient.

**Composer**

- One instance for Home, open Chat and Tasks.
- Bottom desktop grid row, 16 px bottom clearance, max-width 760 px, 8 px padding, 26 px radius, 36 px round controls.
- Single horizontal layout: `+`, textarea, settings, send.
- Reuse textarea `field-sizing:content`, cap at `30vh`, allow scrolling beyond that.
- Keep the existing keyboard handler, length limit and running-job guard.
- Keep `+` handoff and settings. Add the five starter prompts there using the existing suggestion objects so a run or Tasks can use them without returning Home.
- Keep the ready-agent shortcut outside the textarea row. Hide its long wording on narrow screens.
- No microphone or other inactive controls.

### `src/pages.tsx`, `src/pages.css`, `src/navigation.ts`

| Component | Behaviour |
|---|---|
| `Home` | Existing mark, time-based greeting using the phone’s 05:00/12:00/17:00 boundaries, existing question, up to three newest unfinished runs, existing three-plus-two starters. No empty pickup section. |
| `Tasks` | Search input, expandable Important group with count, All runs list. Use native buttons for run rows. Preserve query and expansion on Back. |
| `Outputs` | Ready-first result list and selected `RunPanel`. Show goal, branch, status and up to three accepted result lines per preview. One selected review at a time. Use the existing empty Review wording adapted to Outputs. |
| `Desktop` | Grouped rows with hairlines. Group one: Agents, Accounts. Group two: History, Intelligence, conditional Team workspace. Group three: Phone remote, Settings. Each row opens its destination directly. |
| `Agents` | Existing worker selection and assigned-profile fallback. Keep refresh, four cards and `RunPanel`. |
| `Accounts`, `Tray` | Reuse the same account cards and profile availability logic, including tray-specific navigation. |
| `Intelligence` | Preserve existing scores, history, unknown-usage handling and empty states. |

Match the phone’s pure selectors:

- Important includes blocked, ready, paused and working runs, ranked in that order and newest first within each rank.
- All runs includes every status, newest first.
- Search splits trimmed lowercase input on whitespace. Every word must occur somewhere in the goal, branch, status, step titles or results.
- Outputs includes ready, merged and non-cancelled runs with results. Also include non-cancelled runs with an existing diff or test log so desktop inspection is preserved.
- Sort ready first, newest within each group.
- Recent preference controls the sidebar only. Tasks remains available.

### `src/history.tsx`, `src/team-ui.tsx`

- Pass the actual History row element into the run-opening callback for both pointer and keyboard activation.
- Keep `summarize`, `runInfo`, duration calculations and all columns.
- Replace status-only decoration with the shared status mark and word.
- Team retains `key={s.root}`, all operations, permissions, credentials handling and `reloadsSettings`.
- Add an alert icon to failed job stages. Preserve the existing notice and busy messages.

## C. Run view

### `src/run-view.tsx`, `src/run.css`

Render one semantic structure in this order:

```tsx
<article className="run-view">
  <section className="run-chat">{/* goal and reply */}</section>
  <section className="run-plan">{/* Plan and test log */}</section>
  <section className="run-activity">{/* Activity and Feed */}</section>
  <div className="run-actions">{/* RunControls */}</div>
</article>
```

Use a named inline-size container on the content region.

- **At least 800 px of available content width:** two columns, `minmax(0, 1fr) minmax(340px, .9fr)`, 24 px gap. Chat and actions left. Plan and Activity right. Keep the right column present, with scroll access to both sections.
- **Below 800 px:** one column in DOM order. This covers a 760 px window with the sidebar open.
- The 1280 px window with sidebar open must show the two-column layout.
- No duplicated checklist, feed or action controls at either breakpoint.

**Reply content**

1. Existing goal as a right-aligned bubble.
2. Mark, Medusa and timer.
3. Plain status sentence plus `run.note` where informative.
4. Current step as an underlined button.
5. Branch, agents and integration check.
6. Live line while working.

Use `step(run, task)` and `progress()` from `checklist.ts`.

- Current step is the first running/reviewing task, otherwise the first blocked task.
- Agents are unique non-null `step(...).agent` values, in task order.
- Blocked status shows the readable reason and retains the engine note.
- Timer follows the phone’s `running_since`: earliest `started` timestamp of currently running tasks. Format with existing `elapsed()`. Hide when unavailable.
- Only run the interval while needed. Keep changing time outside the live announcement region.
- Clicking the step finds its scoped `[data-step]` using `CSS.escape`, opens its `<details>`, scrolls it into view, focuses its summary and briefly highlights it. Snap under reduced motion.

`RunPanel` remains the reusable review/inspection surface for Agents and Outputs. Share `RunControls` and the checklist detail renderer with Chat. Do not fork action eligibility.

### `src/checklist-view.tsx`, `src/feed.tsx`

- Rename the checklist heading to **Plan**.
- Preserve progressbar attributes, step metadata, retries, results, reasons, keyboard expansion and the current accepted-transition detection.
- Queued: visible empty ring. Running: ring and live dot. Reviewing: distinct review icon or ring with a visible “In review” label. Accepted: mint disc with dark check. Blocked: alert icon and visible “Blocked”.
- Keep the existing 560 px checklist container rule.
- Reuse Feed’s worker cards, quota readings, recent 40 events, duplicate-key handling, keyboard-accessible log and scroll-stick behaviour.
- Give the feed an Activity heading in its parent.
- Reset feed scroll state when `run.id` changes by keying `Feed` by run ID.

## D. Colour and preferences

### `src/ui.css`

Keep existing type, spacing, radii and easing variables. Replace the palette blocks with dark `:root` defaults and `:root[data-theme='light']` overrides.

These are implementation values for the approved palette. Secondary surfaces and text are opaque equivalents of black/white tints so contrast is predictable.

| Token | Dark | Light |
|---|---|---|
| `--bg` | `#080E0B` | `#FFFFFF` |
| `--panel` | `#121815` | `#F5F5F5` |
| `--surface` | `#171C1A` | `#F0F1F0` |
| `--raised` | `#212624` | `#E6E7E6` |
| `--high` | `#303533` | `#D7D8D8` |
| `--text` | `#FFFFFF` | `#080E0B` |
| `--muted` | `#C4C5C4` | `#393E3B` |
| `--faint` | `#AEB0AF` | `#535755` |
| `--line` | `rgb(255 255 255 / .10)` | `rgb(8 14 11 / .12)` |
| `--line-strong` | `rgb(255 255 255 / .20)` | `rgb(8 14 11 / .24)` |
| `--hover` | `rgb(255 255 255 / .05)` | `rgb(8 14 11 / .05)` |
| `--press` | `rgb(255 255 255 / .09)` | `rgb(8 14 11 / .09)` |
| `--accent` | `#B2F0CB` | `#B2F0CB` |
| `--on-accent` | `#080E0B` | `#080E0B` |
| `--accent-ink` | `#B2F0CB` | `#080E0B` |
| `--focus` | `#B2F0CB` | `#080E0B` |
| `--mark` | `#AEB0AF` | `#535755` |
| `--ok` | `#B2F0CB` | `#B2F0CB` |
| `--ok-ink` | `#B2F0CB` | `#080E0B` |
| `--warn`, `--warn-ink` | `#FFFFFF` | `#080E0B` |
| `--err`, `--err-ink` | `#FFFFFF` | `#080E0B` |
| `--scrim` | `rgb(0 0 0 / .56)` | `rgb(8 14 11 / .30)` |
| `--shadow` | `none` | `0 2px 12px rgb(8 14 11 / .06)` |
| `--shadow-raised` | `0 2px 8px rgb(0 0 0 / .24)` | `0 2px 8px rgb(8 14 11 / .08)` |
| `--shadow-sheet` | `0 20px 60px rgb(0 0 0 / .48)` | `0 20px 60px rgb(8 14 11 / .18)` |

Rules:

- Delete `--grad`, `--on-grad`, `--apricot`, `--rose`, `--violet`, `--violet-ink`, obsolete colour aliases and palette swatches.
- Use `--accent` with `--on-accent` for send, Start run and selected navigation.
- Other primary actions retain the existing inverted neutral treatment.
- Use `--mark` for meaningful unfilled rings. Hairline borders are decorative.
- Light-mode mint ticks and selected tabs get dark boundaries. Use dark progress fills in light mode.
- Replace red low-quota bars with the normal progress treatment plus visible “Low” wording when remaining quota is at most 20%.
- Preserve unknown usage and its neutral hatch.
- Keep 2 px focus outlines. Give mint controls a contrasting separated outline.
- Retain native-select chevron gradients and neutral unknown hatching. Remove signature gradients and decorative background fades.
- Change quota-width transitions from 600 ms to 240 ms. Keep existing 160 ms press feedback.

### `src/modules.css`, `src/remote.css`, `src/remote-settings.tsx`

- Remove every rose, violet and gradient reference from feed, quota and History rules.
- Use the same state vocabulary everywhere.
- Replace QR success green literals with mint fill and dark check/label.
- Set QR canvas colours to `#080e0bff` and `#ffffffff`. Keep width, margin and error correction.
- Use a dark checked switch thumb on mint. Preserve visible switch focus.
- Include QR opacity transitions in reduced-motion suppression.

### `src/ui.tsx` preference migration

Before `createRoot`, apply the saved appearance once for both main and tray renderers.

```ts
const mode = localStorage.getItem('theme') === 'light' ? 'light' : 'dark'
const saved = localStorage.getItem('palette')

if (saved !== null && saved !== 'medusa')
  localStorage.setItem('palette', 'medusa')

document.documentElement.dataset.theme = mode
document.documentElement.dataset.palette = 'medusa'
```

- Existing `theme=light` and `theme=dark` survive.
- Missing or invalid theme defaults to dark.
- Saved Warm/Grove becomes Medusa. Fresh installs need no palette write.
- Remove the two-option palette state and swatches. Settings displays Medusa as the current theme.
- Retain `usePreference` and its storage listener for mode and workspace settings. Normalize invalid incoming mode values.
- Preserve `recent`, `suggestions`, `submitKey` and `sidebar` unchanged.
- No SQLite migration.

### `src/main.ts`, `src/medusa.svg`, `src/remote.ts`, `DESIGN.md`

- `main.ts`: change the shared `windowFor()` background from `#fcf9f3` to `#080E0B`. Retain window dimensions, security settings and tray behaviour.
- `medusa.svg`: delete gradient definitions, set tile fill to `#000000`, retain white paths, crossing, viewBox and small-size outline rules.
- `build.mjs`: unchanged. It already regenerates ten ICO sizes from the SVG and feeds the tray, window, installer and notification icon paths.
- `remote.ts`: change only the landing HTML’s inline colour declarations to dark background, white text, muted neutral copy and mint button with dark ink. Leave request handling, URL generation and pairing unchanged.
- `DESIGN.md`: replace superseded theme rules and document the four-place desktop structure, run layout, motion and dark-only phone palette.

## E. Motion

### `src/run-motion.ts`

Use one reversible GSAP timeline for the visible run surface. Reuse `moving()`, `ease` and `ms` from `motion.ts`. No GSAP plugin or screenshot-based animation.

1. On run-row activation, capture the element’s rectangle, computed radius, background, origin page and scroll position before changing route.
2. Keep the originating list mounted beneath the run during the transition. Mark it inert and inaccessible while covered.
3. Render the actual run at its final measured size with an opaque background. Animate a rounded `clip-path: inset(...)` from the source rectangle to the destination bounds. Use a temporary fixed-position shell when the source is outside the main content bounds, such as a sidebar row.
4. Animate the goal’s position from the source title to its final bubble. Keep text at readable size. Avoid scaling the whole text layout.
5. Duration **300 ms**, `power4.out`. The underlying page recedes into the background during the first 120 ms.
6. Back calls `.reverse()` on the same timeline, including halfway through opening. Clicking the same run during closing calls `.play()` from the existing progress.
7. At reverse completion, restore the origin, scroll and keyboard focus, then remove animation styles and the temporary layer.
8. If a different navigation request arrives, kill the old timeline, settle the newest requested route and discard stale callbacks. Use a ref holding the current timeline identity.
9. If the source disappeared, its repository changed, the window resized materially or geometry is invalid, settle immediately. No jump to a different card.
10. Under reduced motion bypass measurement and animation. Listen for a preference change during playback and immediately settle the requested endpoint.

Do not trigger the transition from engine broadcasts, elapsed-time updates or task progress.

**Other motion**

- Sidebar selected pill: reuse existing GSAP positioning, `offsetTop` and `overwrite:true`, 240 ms. Set immediately on first mount and reduced motion.
- Checklist accepted tick: retain existing 240 ms pop and result reveal. Previously accepted tasks remain still.
- Modal, toast and sheet entrances: retain existing helpers and 240/320 ms timing.
- Remove the generic whole-page fade for run transitions.
- Live status remains the only desktop loop.

## F. Phone recolour

### `mobile/src/theme.rs`

Keep existing constant names to avoid rewriting every caller.

| Rust token | Value |
|---|---|
| `BG`, `PANEL`, `SURFACE`, `RAISED`, `HIGH` | Corresponding dark desktop values |
| `TEXT`, `MUTED`, `FAINT` | Corresponding dark desktop values |
| `LINE`, `LINE_STRONG` | Premultiplied white `(26,26,26,26)` and `(51,51,51,51)` |
| `ACCENT`, `JADE`, `LIME`, `TEAL`, `OK` | `#B2F0CB` |
| `ACCENT_DOWN` | `#95C9AA` |
| `SKY` | `#C4C5C4` |
| `WARN` | `#C4C5C4` |
| `ERR` | `#FFFFFF` |
| `ERR_SURFACE` | `SURFACE` |
| `ON_ACCENT`, `INK`, `SCRIM` | `#080E0B` |
| `MARK`, `PAPER`, `SHEEN` | `#FFFFFF` |
| `MARK_GROUND` | `#000000` |
| `INK_MUTED` | `#535755` |

Keep the old gradient-stop aliases pointing to their existing constants. Identical mint stops remove the multicolour effect while preserving the timing, geometry and rendering path of the tab sweep, halo and scanner.

- `mobile/src/backdrop.rs`: `DEEP = BG`. Preserve pool locations, strengths, interpolation and meshes.
- `mobile/src/lib.rs`: `PROJECT_GROUND = HIGH`. Preserve project initial and toast selection logic.
- `mobile/src/paint.rs`: update the old gradient description and test wording to reflect the single-colour sweep.
- `mobile/src/tests.rs`: rename the Grove-specific resting-screen test while preserving its zero-gradient-call assertion.
- `screens.rs`, `morph.rs`, scanner, gestures, Android activity and launcher assets require no implementation changes.

# 4. SPLIT

## Step 0 — Sequential extraction · Tricky

**One builder. Complete and verify before parallel work.**

Owned during extraction:

```text
src/ui.tsx
src/shell.tsx
src/pages.tsx
src/run-view.tsx
src/dialogs.tsx
src/navigation.ts
src/ui.css
src/shell.css
src/pages.css
src/run.css
tests/ui-polish.test.ts
```

1. Move the existing functions and JSX into the named components.
2. Preserve the seven existing pages, old preference defaults, existing interaction behaviour and markup.
3. Pass callbacks and values explicitly. Do not create an application context.
4. Move CSS blocks with their components, preserving specificity, breakpoints and rule order. Keep global tokens and common controls in `ui.css`.
5. Update only source-location assumptions in `ui-polish.test.ts`, including the stylesheet list and moved modal source.
6. Export the shared types below. Add new destinations and selectors as pure definitions without switching the rendered navigation yet.
7. Run desktop verification and the unchanged functional smoke.

The extraction is a separate commit. Freeze the interfaces before handing ownership to the parallel builders.

## Interface contracts

Shared types belong in `src/navigation.ts`. Import `State`, `Settings`, `Profile`, `Run` and `Task` from `types.ts`.

```ts
export type Place = 'Chat' | 'Tasks' | 'Outputs' | 'Desktop'

export type DesktopPage =
  | 'Agents'
  | 'Accounts'
  | 'History'
  | 'Intelligence'
  | 'Team workspace'

export type Page = Place | DesktopPage

export type ModalName = '' | 'profile' | 'config' | 'start' | 'phone'
export type MenuName = '' | 'more' | 'tools'
export type PanelMode = '' | 'nav' | 'settings'

export type Send = (op: string, data?: unknown) => Promise<boolean>
export type Navigate = (page: Page) => void
export type OpenRun = (id: string, source?: HTMLElement) => void
export type DraftGoal = (text?: string) => void
export type EditProfile = (profile?: Profile) => void

export type RunOrigin = {
  page: Page
  id: string
  scrollTop: number
  source?: HTMLElement
}

export type RunProps = {
  run: Run
  state: State
  send: Send
  pending: string
  setPending: (value: string) => void
}
```

`navigation.ts` exports these pure functions:

```ts
isWorking(run: Run): boolean
placeFor(page: Page): Place
desktopPages(team: boolean): DesktopPage[]
importantRuns(runs: Run[]): Run[]
outputRuns(runs: Run[]): Run[]
matchesRun(run: Run, query: string): boolean
projectStatus(runs: Run[], opened?: Run): string
```

Use the existing `Command` and `MenuItem` types. Export destination metadata with `name`, `icon` and `blurb` using the current page-object shape. Keep starter definitions in `shell.tsx` and export the shared array.

### Shell

```ts
type SidebarProps = {
  page: Page
  runs: Run[]
  recent: boolean
  readyCount: number
  navigate: Navigate
  openRun: OpenRun
  draft: DraftGoal
  settings: () => void
  close: () => void
}

type HeaderProps = {
  root: string
  status: string
  panel: PanelMode
  toggle: () => void
  choose: () => Promise<boolean>
  back?: () => void
  draft: DraftGoal
  settings: () => void
  moreRef: React.RefObject<HTMLButtonElement | null>
  moreOpen: boolean
  toggleMore: () => void
}

type ComposerProps = {
  goal: string
  write: (goal: string) => void
  current?: Run
  ready: number
  lead: string
  submitKey: string
  input: React.RefObject<HTMLTextAreaElement | null>
  toolsRef: React.RefObject<HTMLButtonElement | null>
  toolsOpen: boolean
  toggleTools: () => void
  configure: () => void
  agents: () => void
  requestRun: () => Promise<void>
}

type PreferencesProps = {
  dark: boolean
  recent: boolean
  suggestions: boolean
  enter: boolean
  setTheme: (mode: 'light' | 'dark') => void
  setRecent: (show: boolean) => void
  setSuggestions: (show: boolean) => void
  setEnter: (enabled: boolean) => void
  config: () => void
  phone: () => void
  commands: () => void
  back: () => void
  close: () => void
}
```

`App` owns the outer `<aside>`, sidebar focus ref and toggle ref. `Sidebar` renders its contents.

### Pages

```ts
type HomeProps = {
  runs: Run[]
  suggestions: boolean
  openRun: OpenRun
  append: (prompt: string) => void
}

type TasksProps = {
  runs: Run[]
  query: string
  setQuery: (q: string) => void
  expanded: boolean
  setExpanded: (open: boolean) => void
  openRun: OpenRun
}

type OutputsProps = {
  runs: Run[]
  selected?: Run
  select: (id: string) => void
  openRun: OpenRun
  panel: React.ReactNode
}

type DesktopProps = {
  team: boolean
  navigate: Navigate
  phone: () => void
  settings: () => void
}

type AgentsProps = {
  state: State
  cfg: Settings
  current?: Run
  editProfile: EditProfile
  refresh: React.ReactNode
  panel: React.ReactNode
}

type AccountsProps = {
  state: State
  send: Send
  editProfile: EditProfile
  refresh: React.ReactNode
}

type TrayProps = {
  state: State
  send: Send
  refresh: React.ReactNode
  toast: React.ReactNode
}
```

`Intelligence({ state }: { state: State })` retains its existing data source.

`History({ state, open }: { state: State; open: OpenRun })` forwards `e.currentTarget`.

### Run and forms

```ts
RunView(props: RunProps): React.JSX.Element
RunPanel(props: RunProps): React.JSX.Element
RunControls(props: RunProps): React.JSX.Element

RunStatus(props: {
  status: Run['status']
}): React.JSX.Element

type ProfileFormProps = {
  state: State
  initial: Profile
  link: boolean
  send: Send
  close: () => void
}

type RunFormProps = {
  state: State
  cfg: Settings
  goal: string
  confirm: boolean
  pending: string
  send: Send
  configure: (settings?: Settings) => void
  start: (settings: Settings) => Promise<void>
  close: () => void
}
```

Keep `Layer`, `Modal`, `Toast`, `Checklist`, `Feed`, `Menu`, `Palette`, `TeamPage` and `RemoteSettings` signatures otherwise unchanged.

### Motion

```ts
export type RunTransition = {
  open: () => void
  back: () => void
  finish: (opened: boolean) => void
  kill: () => void
}

export function runTransition(args: {
  source: DOMRect
  radius: number
  color: string
  surface: HTMLElement
  underlay: HTMLElement
  opened: () => void
  closed: () => void
}): RunTransition
```

The shell owner handles route state and DOM lifetime. The motion owner handles geometry, GSAP, cleanup and reduced-motion endpoints.

Stable DOM contract:

```text
.body                        main scrolling region
[data-place]                 current destination
[data-run-id]                run-opening button or History row
.run-view                    actual run surface
.bubble                      goal
.run-plan                    Plan
.run-activity                Activity
.run-actions                 action group
[data-step]                  existing step row
.project                     project capsule
.nav-pill                    selected-tab background
.dock                        composer wrapper
```

## Parallel pieces after Step 0

Each file has one owner during this phase.

| Piece | Difficulty | Exclusive files | Work |
|---|---|---|---|
| **A — App and shell** | Tricky | `src/ui.tsx`, `src/shell.tsx`, `src/shell.css` | Routing, Back state, sidebar, header, composer, preferences migration, commands, integration of child components and motion |
| **B — Pages and selectors** | Routine | `src/pages.tsx`, `src/pages.css`, `src/navigation.ts`, `src/history.tsx`, `src/team-ui.tsx`, `tests/navigation.test.ts` | Home, Tasks, Outputs, Desktop, existing secondary pages, search and selectors |
| **C — Run and checklist** | Tricky | `src/run-view.tsx`, `src/run.css`, `src/checklist-view.tsx`, `src/feed.tsx`, `tests/checklist.test.ts`, `tests/run-view.test.ts` | Reply, Plan, Activity, controls, step linking, timer, state indicators |
| **D — Motion** | Tricky | `src/run-motion.ts`, `src/motion.ts`, `tests/motion.test.ts` | Reversible transition, interruption, cleanup and reduced motion. Preserve existing helper exports |
| **E — Shared visual system** | Routine | `src/ui.css`, `src/modules.css`, `src/remote.css`, `src/remote-settings.tsx`, `src/medusa.svg`, `src/main.ts`, `src/remote.ts`, `DESIGN.md`, `tests/ui-contrast.test.ts` | Common colours, shared controls, quota and status styling, QR appearance, window background, mark and documentation |
| **F — Regression and capture** | Tricky | `smoke.mjs`, `tests/ui-polish.test.ts`, `tests/ui-state.test.ts` | Navigation, migration, fixtures, screenshot matrix, integrated behaviour |
| **G — Phone recolour** | Routine | `mobile/src/theme.rs`, `mobile/src/backdrop.rs`, `mobile/src/lib.rs`, `mobile/src/paint.rs`, `mobile/src/tests.rs` | Colour constants, local colour exceptions, contrast tests and resting-screen tests |

`src/dialogs.tsx` is complete after extraction. No parallel builder needs to edit it.

**Dependencies**

```text
Step 0
  ├── A   B   C   D   E   F   G
  └── Integrated review and release verification
```

A consumes the frozen B/C/D interfaces. F can write tests against the frozen DOM contract while the UI is being implemented. Its final execution depends on A–E. G has no desktop build dependency.

Claude reviews all diffs and runs integrated verification. Do not introduce an additional integration owner editing other builders’ files. Return failures to the owning piece.

# 5. TESTS

## Existing tests

| File | Required changes |
|---|---|
| `tests/ui-contrast.test.ts` | Replace four Warm/Grove combinations with Medusa dark and light. Remove gradient interpolation assertions and replace them with explicit flat-fill, text, focus and mark contrast assertions. |
| `tests/ui-polish.test.ts` | Discover all renderer CSS files. Replace gradient-required assertions with no signature gradient, flat progress, neutral error colours and monochrome SVG assertions. Update `.model` to `.project` and moved modal source path. Retain keyboard, focus, radii, action wording, no-emoji, no-glow and live-only loop protections. |
| `tests/ui-state.test.ts` | Retain Team sync and unknown-usage tests. Add preference normalization coverage if implemented as a pure function. Otherwise test migration through smoke. |
| `tests/motion.test.ts` | Retain exit, eight-item stagger and clearProps tests. Add the run-transition endpoint, reversal and reduced-motion tests. |
| `tests/checklist.test.ts` | Preserve all existing step, progress, detail and empty-plan assertions. Replace the screen-reader-only blocked expectation with a visible alert and word. Assert Plan heading and distinguish reviewing from running. |
| `tests/modules.test.ts` | Keep existing Feed, History and command filtering coverage. No rewrite required. |
| `mobile/src/theme.rs` | Rename Grove contrast test. Assert the new exact role values, text and mark ratios, dark ink on mint, white error fill, neutral paper and distinct toast colours. |
| `mobile/src/tests.rs` | Rename `resting_screens_paint_in_flat_grove_colours` to `resting_screens_paint_in_flat_medusa_colours`. Keep the actual resting-frame instrumentation. |
| `mobile/src/paint.rs` | Assert the three existing sweep samples resolve to mint. Keep axis and geometry tests unchanged. |

### Contrast matrix

In `ui-contrast.test.ts`, retain the existing luminance and contrast helpers.

For each mode:

- `--text`, `--muted`, `--faint`, `--accent-ink`, `--warn-ink`, `--err-ink` against background, panel, surface, raised and high ≥ 4.5.
- `--on-accent` against `--accent` ≥ 4.5.
- `--focus` and `--mark` against each surface ≥ 3.
- Accepted tick ink against mint ≥ 3.
- Light progress boundary against its track ≥ 3.
- Assert exact approved background, text and mint values.
- Assert light focus and accent ink equal `#080E0B`.
- Reject removed palette selectors and signature gradient tokens.

## New small tests

### `tests/navigation.test.ts`

Use minimal existing-style fixtures.

1. Important ordering: blocked, ready, paused, working, with newest first within each.
2. Cancelled and merged excluded from Important.
3. Results include older ready runs, merged runs, partial results and desktop diffs.
4. Search matches multiple words across goal, branch, status and task results.
5. Blank search returns all repository runs.
6. Desktop subpages map to Desktop.
7. Team disappears from both navigation metadata and command generation when unavailable.
8. Project status handles no tasks, working progress, ready and idle.

### `tests/run-view.test.ts`

Use `renderToStaticMarkup` like `ui-polish.test.ts`.

- Working run renders goal, current-step button, branch, deduplicated agents, Plan and Activity.
- Blocked run renders reason, alert, Resume and Cancel.
- Ready run renders test log, diff and Merge changes.
- Merged/cancelled runs do not offer invalid operations.
- Queued/blocked tasks retain assignment selectors. Running tasks do not.
- A planning run without tasks never shows `0 of 0`.
- Assert one checklist, one feed and one action group.

### `tests/motion.test.ts`

Test the GSAP timeline with controlled progress and stubbed media preference.

- Reduced motion completes synchronously.
- Reverse at approximately 40% starts from the current geometry.
- Reopening while closing continues from the current progress.
- Interrupted transitions never execute stale completion callbacks.
- Cleanup removes temporary transforms, clipping and positioning.
- An invalid source settles safely.

Use Electron smoke for actual browser geometry.

## `smoke.mjs`

Keep the existing temporary Git repository, legacy SQLite migration, five accounts, Team workspace signing, encrypted credential checks and packaged executable path.

### Replace outdated assertions

| Existing assertion | Replacement |
|---|---|
| `.repo` contains `repo` | `.project` contains `repo` and Idle |
| Header colour `rgb(27, 26, 23)` | Fresh dark header `rgb(255, 255, 255)` |
| New task | New run |
| Initial Tasks greeting | Chat Home greeting and existing question |
| Direct sidebar Agents/Accounts/Intelligence/Team | Desktop → corresponding grouped row |
| Review sidebar item | Outputs with accessible ready count |
| Switch to dark mode on fresh launch | Switch to light, then dark |
| Warm/Grove buttons and swatches | Medusa visible, no Warm/Grove choices |
| Selected Grove hover fill | Selected mode retains its intended fill under hover |
| `data-palette="grove"` after reload | `data-palette="medusa"` and migrated localStorage |
| Old sidebar-only Settings path | Desktop Settings plus retained shortcut |
| `.body` and `.panel` overflow checks | Also check `.project`, `.dock`, `.run-view`, `.run-plan`, `.run-activity`, grouped rows and dialogs |

Retain the existing 320 px stress case, 390 px confirmation, Escape handling, More focus restoration, worker count, profile count, run override cancellation and Enter preference checks.

### Add renderer fixtures

After the real account and Team checks, obtain the existing state from the renderer, clone it, add synthetic runs and send it through the existing Electron channel.

```js
const state = await main.evaluate(() => window.medusa.send('state'))

await app.evaluate(({ BrowserWindow }, fixture) => {
  const win = BrowserWindow.getAllWindows().find(
    w => !w.webContents.getURL().endsWith('#tray'),
  )
  win.webContents.send('state', fixture)
}, fixture)
```

Use deterministic IDs, the temporary repository root and existing profile IDs.

- `r1`: active, seven tasks covering all five task states, live lines and quota.
- `r2`: ready, accepted tasks, diff and successful test log.
- `r3`: blocked, readable failure, retry and pinned assignment.
- `r4`: merged.
- `r5`: paused.
- `r6`: cancelled.
- Add another ready run and one foreign-root run to verify selection and counts.

Do not invoke live provider calls or destructive actions against the synthetic runs. Verify button eligibility and use the existing engine tests for real operations.

### Required interaction checks

1. Seed both `palette=warm` and `palette=grove` across reloads, preserving saved light/dark, recent, suggestions, sidebar and submit preferences.
2. Confirm main and tray mode synchronization.
3. Test Chat → Tasks → search → run → Back, preserving query, row position and focus.
4. Test History → run → Back using Enter.
5. Verify New run works while another run is active and send remains disabled.
6. Verify Outputs count, ready-first selection and access to each review.
7. Click the reply’s step link and verify the correct expanded and focused summary.
8. Inject a task acceptance update and verify the tick appears without remounting the run or restarting its transition.
9. Reverse the run animation mid-flight, then rapidly change destination.
10. Repeat under reduced motion. Assert no running animations or leftover animation styles.
11. Exercise Ctrl+K for every destination, settings, phone and run commands.
12. Check sidebar resize and overlay focus restoration.
13. Confirm More and `+` keyboard behaviour and all five starter prompts.
14. Assert no page errors and no horizontal overflow.

### Screenshot acceptance

Use the existing Playwright screenshot helper, extending its settling check to include run transitions.

| Width | Height | Modes |
|---:|---:|---|
| 1280 | 800 | Dark and light |
| 760 | 810 | Dark and light |
| 390 | 810 | Dark and light |

Capture every combination of these seven screens:

```text
chat-home
chat-working
chat-blocked
chat-ready
tasks
outputs
desktop
```

That is **42 mandatory desktop captures**, plus the existing Agents, Settings, Team, confirmation and tray checks. Capture Desktop subpages and Phone remote in both modes at the three widths as a secondary visual review.

Write captures under `dist/` using names such as `medusa-dark-1280-chat-working.png`. Keep actual motion enabled for interruption tests. Use reduced motion for deterministic resting screenshots.

## Verification commands

Run from `C:\IDEA` in PowerShell. Stop on the first failure.

**After sequential extraction**

```powershell
node verify.mjs --only desktop
node smoke.mjs
```

**After the parallel pieces are integrated**

```powershell
git diff --check
npm run verify
node smoke.mjs
npm run package
node smoke.mjs --packaged
```

`npm run verify` already covers strict TypeScript, Team lint/build/tests, Vitest, renderer bundling, phone lint/tests, installed Android target checking, phone API contract and release build.

**Phone screenshot pass**

The existing `devshot` hook requires a debug build.

```powershell
cargo build --locked --manifest-path mobile/Cargo.toml --bin medusa-desktop

$env:MEDUSA_DEMO = '1'
$env:MEDUSA_SIZE = '390x810'
$env:MEDUSA_SHOT_AT = '1.5'
$env:MEDUSA_SEARCH = 'theme'

foreach ($screen in @(
  'home','new','r1','r2','r3','r4','tasks','search','outputs',
  'desktop','settings','runs','activity','history','about',
  'drawer','r1!','pair','pair-code','pair-new','pair-ok','scan'
)) {
  $env:MEDUSA_SCREEN = $screen
  $name = $screen.Replace('!', '-cancel')
  $env:MEDUSA_SHOT = "$PWD\dist\phone-$name"
  .\mobile\target\debug\medusa-desktop.exe
  if ($LASTEXITCODE) { throw "Capture failed for $screen" }
}

Remove-Item Env:MEDUSA_DEMO, Env:MEDUSA_SIZE, Env:MEDUSA_SHOT_AT,
  Env:MEDUSA_SEARCH, Env:MEDUSA_SCREEN, Env:MEDUSA_SHOT
```

**Signed release APK**

```powershell
powershell -ExecutionPolicy Bypass -File mobile\android\build.ps1
```

Expected artifact:

```text
mobile\target\release\apk\medusa-remote.apk
```

Use the existing Android build script because it includes the Java activity, DEX packaging, alignment and signing. A real-phone installation and visual check remain the owner’s acceptance step.

# 6. RISKS

| Rank | Risk | Detection |
|---|---|---|
| 1 | **Wrong run receives an operation.** Automatic fallback, repository changes or stale review selection can redirect an action. | Two ready runs, one active run and a foreign-root fixture. Assert selected ID, displayed goal, action eligibility and repository isolation after every navigation. |
| 2 | **Interrupted morph leaves invisible or unclickable UI.** GSAP callbacks, stale refs or overlay state can survive navigation. | Reverse at 40%, reopen during closing, switch tabs, resize and enable reduced motion mid-transition. Assert one active page, restored focus, no stale inert elements or clip styles. |
| 3 | **Responsive layout hides controls.** The floating composer, long goals, expanded diffs and two-column grid compete for height and width. | Inspect all screenshot sizes plus 320 px stress case with long branches, long unbroken text, expanded task details and multiline drafts. Check scroll reachability and overflow. |
| 4 | **Contrast or status meaning regresses after colour removal.** Mint on white and identical phone colour constants are the main traps. | Run the complete contrast matrix, inspect all task/run states without relying on colour, verify toast colour distinction and phone resting-frame tests. |
| 5 | **Extraction loses existing behaviour or packaging retains old branding.** Profile forms, tray routing, Team authorization, preference synchronization and generated icons are the most exposed. | Require unchanged functional smoke immediately after extraction, then integrated and packaged smoke. Inspect the regenerated ICO, popup, notification icon, installer and signed APK. |

# 7. Contract addendum after Step 0 (overrides section 4 where they differ)

Decided by Claude after reading the split code. Nobody changes these without asking.

- **`navigation.ts` (B)**: delete `CurrentPage` and `pages`. Keep `places` and export
  `destinations: { name: Page; icon: LucideIcon; blurb: string }[]` with all nine pages (four places, five Desktop pages).
  `desktopPages(team)` stays the only plan filter. Everything else keeps today's names and signatures.
- **`run-view.tsx` (C)** exports `RunMark({ status }: { status: Run['status'] })`, the shared 20 px state mark (icon only,
  `aria-hidden`). A and B use it in run rows and add the word themselves, visible or `.sr-only`. `RunStatus` is mark plus
  word. Its CSS lives in `run.css`. `statusWords` (lowercase keys to display words) is exported from `navigation.ts` by B.
- **`RunView(props: RunProps)`** renders `.run-view` only: no composer, no Back button. `RunPanel(props: RunProps)` loses
  `inChat`. `Title({ page, children })` takes `Page`.
- **`Home`** is exactly the planned `HomeProps`: no `expanded`, `expand` or `composer`. `Agents` loses `repo`.
  `Review` is deleted; `Outputs` replaces it.
- **Composer**: one instance, rendered by `App` as the last grid row of `main` (`.dock`), never inside `Home` or `RunView`.
  Planned `ComposerProps` plus `root: string`. `suggestions` stays exported from `shell.tsx`.
- **`HeaderProps`**: as planned plus `toggleRef: React.RefObject<HTMLButtonElement | null>`.
- **CSS**: each builder edits only its own sheet. `.meter`, `.logo` and page rows are B; checklist, run and mark rules are C;
  tokens, `.dot`, `.pill`, `.track`, `.card`, `.panel`, buttons, dialogs and menus are E. Use section 3D's token names now,
  even while E is still landing them. Never re-sort the imports in `ui.tsx`: they set the cascade order.
- **Shared working tree**: five builders work at once. Type or test errors in files you don't own are expected while they
  work: ignore them, never fix them, and report any that look like a contract mismatch.
