# Medusa design language

One look for the desktop app and the phone app: calm, dark-first, warm neutrals, one signature gradient used
sparingly, generous spacing, quiet motion. Original to Medusa; it borrows no other product's logo, colours or layout.

## Colour

| Token | Dark | Light (desktop) | Use |
|---|---|---|---|
| `bg` | `#151413` | `#FAF9F6` | window background |
| `surface` | `#1E1D1B` | `#FFFFFF` | cards, composer, sheets |
| `raised` | `#282725` | `#F2F0EB` | pressed, hovered, inputs |
| `line` | `rgba(255,255,255,.08)` | `rgba(20,18,15,.09)` | hairlines, borders |
| `text` | `#F4F2ED` | `#1B1A17` | primary text |
| `muted` | `#A39F96` | `#6E6A62` | secondary text |
| `faint` | `#6F6B64` | `#A29E95` | hints, disabled |
| `ok` | `#7CC39A` | `#2E8F5A` | ready, accepted, merged |
| `warn` | `#E9B25E` | `#B5791E` | paused, quota low |
| `err` | `#EF7A6B` | `#C2412F` | blocked, failed |

**Signature gradient** `medusa`: `#F4A261 → #E5636F → #9D6BF2` (apricot, coral rose, violet), 135°.
Never for body text or large backgrounds.

**Desktop** uses the gradient only where it carries meaning: the **quota and progress fills** (an amount) and the
**brand mark** (`medusa.svg`). Everything else is flat:

- The one action that sets agents to work (the composer's send, Start run) is the rose stop as a solid `accent`
  fill with `on-grad` ink (4.5:1 or more in every theme, tested). Other primary buttons are `text` on `bg`.
- Focus is a single 2 px ring in `accent-ink` (3:1 or more on every surface, tested), with no halo. The composer
  shows it as its border plus one inset pixel.
- No glows, coloured shadows, ambient orbs or blurred decoration. Live state is a solid accent dot.
- Palette swatches are the palette's background and accent split on the diagonal (two flat colours).
- Status pills and the Review count are text, not bare dots.

The phone keeps its own gradient uses, listed under Phone below (primary action, active-run glow, focus at 40 %
alpha, the tab-switch front, the pairing halo).

## Phone (Grove, dark)

The phone app uses the desktop's **Grove** palette in its dark theme (`src/ui.css`,
`:root[data-palette='grove'][data-theme='dark']`), in `mobile/src/theme.rs`. Same roles as above:

| Token | Phone | Use |
|---|---|---|
| `bg` | `#121815` | screen background |
| `panel` | `#151C18` | the side drawer |
| `surface` | `#19211D` | cards, composer, sheets |
| `raised` | `#222C27` | pressed, inputs, the toggle track |
| `high` | `#2C3832` | pressed on raised, the toggle thumb |
| `line` | `rgba(255,255,255,.08)` | hairlines |
| `text` | `#EDF6E6` | primary text (16:1 on bg) |
| `muted` | `#A5B9AB` | secondary text (8.7:1) |
| `faint` | `#7B8E81` | hints, meta (5.2:1 on bg, 4.7:1 on surface) |
| `ok` / `warn` / `err` | `#7CC39A` / `#E9B25E` / `#EF7A6B` | as on the desktop |
| `accent` / `accent-down` | `#6CBF90` / `#5AA87C` | primary buttons, send, focus ring, pull arc / pressed |
| `on-accent` | `#0E1A13` | ink on accent and status fills (6:1 or more) |

**Signature gradient** (Grove): `#B6D98A → #6CBF90 → #4AA3B0` (lime, jade, teal), 135°. On the phone it belongs to
moments of change only: the tab sweep's front, the scanner's wavefront, the background blending between screens, and
the pair screen's dash field. A screen at rest is flat Grove colour: buttons, focus rings, the
selected tab, progress bars and the pairing tile are flat jade (`accent`) or a status colour, with no glow, shimmer or
glint, and a test holds every resting screen to it. A working run reads lime, a ready one `ok`. The Medusa mark itself is monochrome: a white
mark on a black squircle for the launcher icon (it stands out on light wallpapers and stays legible on dark ones), and
near-white `mark` (`#F2F2F2`) strokes with no gradient and no glow wherever the app draws it (splash, pairing tile,
Home, About, the drawer's avatar on a near-black disc). `theme.rs` tests the text and ink pairs above for 4.5:1 and the teal, sky and faint marks for 3:1.

The pair screen: a field of short dashes on rings around the mark's tile (tangential, brighter at the centre,
dissolving at the edges) turns and breathes slowly; a tap sends a drop in reverse, its rings closing in on the
finger over 0.9 s. Under reduced motion it holds still and taps start nothing, and while the app is in the background
(or the window is hidden) it draws nothing at all.

Phone structure: one icon set (Medusa's line icons, plain, no tinted tiles or emoji), lists are grouped cards of rows
split by hairlines (the overview's Agents & usage / Settings / History; Desktop's Settings / Activity / History /
About; Settings: Desktop and Pairing), never cards inside cards. Inner corners follow the outer ones: inner radius =
outer radius − padding (the composer is 26 = the send button's 18 + its 8 inset; the banner's button 8 = 16 − 8; a
pressed row in a sheet 16 = 28 − 12). Confirmations are bottom sheets with a title, one line on what happens and two
answers named for the act ("Cancel run" / "Keep running", "Merge run" / "Not now"). Button labels say what pressing
does: "Scan QR code", "Pair again", "Keep the current desktop", "Reconnect", "Restart camera", "Pause run".

**The shell.** Everything floats over the content in rounded capsules (`raised`, a hairline and a soft shadow; the
list scrolls under them and only the status bar's strip blends into the background):

- **Header** (52 pt capsules): a round menu button on the left (Back on a page; the drawer never opens from Android's
  back-gesture strip); in the middle the project's capsule, its mark (the repo's initial on a dark jade disc), its name
  and a live status line ("Planning the tasks…", "3 of 7 done", "1 run working", "Idle", "Offline"), which cross-fades
  when it changes; on the right the chat's capsule with New run (in a run) and the desktop's avatar (the Medusa mark,
  white on black), or the overview's round search button. Tap the project's capsule for the overview, the avatar for
  the desktop.
- **Tab bar**: a 60 pt capsule of three icon-only tabs, the selected one in a darker pill that springs between them,
  and a separate round button at its end. Chat (Home, a run as a chat), Tasks (the project's overview and every run),
  Outputs (what the runs made, ready to merge), and the round button for the Desktop (the paired desktop, its agents
  and their 5-hour and weekly usage, settings).
- **Composer** (Chat and Tasks): a pill with + (the starters sheet), the text, a mic and a round send button that turns
  near-white with a dark arrow once there is something to send. The mic focuses the composer and brings the keyboard
  up (or back up), so the keyboard's own voice key is one tap away; the app has no speech recogniser of its own.

**A run's chat**: the goal as the user's bubble on the right; Medusa's reply as a wide rounded panel (`surface`, 22)
with plain sentences, the step it is on as an inline link (lime, underlined) that lights its row in the checklist, and
a short list with bold labels (Branch, Agents), then the live step beside typing dots. Under it the **plan as a
checklist**: "Plan" and "3 of 7 done" over a thin bar; each step has its mark (an empty circle while queued, an arc
that turns only while it runs or is reviewed, a jade tick once accepted, a red stop mark when blocked), its title, the
agent's chip, and one line under it (the live step, the result once done, why it is blocked). A step the desktop ticks
off draws its tick in with a short pop (at once under reduced motion) and the header's line moves on with it.

**Tasks** (the overview): "Important · N" folds open and shut (runs that are blocked, ready, paused or working, each
with its mark, its goal on one line, the status word in its colour with what it is on, and how long ago); "All runs ›";
"Made here", a row of light result cards (`paper` `#E9F0E4` with `ink` text, the run's results ticked) that runs off
the screen's edge, each with its goal and "branch · ready to merge · 2h" under it; then the grouped list. Search opens
in the header's capsule and filters the runs as you type; Back closes it. A run opened from a row or card grows out of
it and Back shrinks it back there.

## Type

Inter (bundled on the phone, system stack first on desktop: `-apple-system, "SF Pro Text", "Segoe UI Variable", Inter`).

| Role | Size / weight | Tracking |
|---|---|---|
| Large title | 30 / 650 | −0.02 em |
| Title | 20 / 600 | −0.01 em |
| Headline | 16 / 600 | 0 |
| Body | 15 / 400, line 1.45 | 0 |
| Caption | 12.5 / 500 | +0.01 em |

## Shape and space

4-pt grid. Radii: 10 (controls), 16 (cards), 22 (sheets, composer), full pill for chips and primary buttons.
Touch targets at least 44 pt. Cards have no heavy borders: `surface` fill plus a 1 px `line`, and a soft shadow
on light only.

Desktop: every text button is 10 (primary and Start run included), so buttons in one row share a shape; pills are
for chips and status only, and the composer's icon buttons are circles. A shape inside a padded container takes
the container's radius minus the padding (menu rows 16 − 6, palette rows 22 − 8, the segmented control 10 − 3).
Related items share one card split by hairlines (History totals, working agents in a run) rather than a card per
item, and a card never sits inside another card or a sheet.

A run's checklist is one such grouped list inside the run card: a row per step, split by hairlines, led by a
20 px state mark (an empty `line-strong` ring to do; a ring with a dot while working, `accent` running and `violet`
in review; a solid `ok` disc with a check once done; lucide's alert circle in `err` when blocked), then the title
with one line under it (the live progress line, the result, or the reason in `err`; a retry's reason in `warn`), and
who has it on the right (under the lines in a column narrower than 560 px). Above it, "3 of 7 done" and a progress
track. A row opens into the step's details; there is no card per step.

Desktop surfaces: centered dialogs only for decisions (Confirm run); forms and settings (Run settings, a profile,
Phone remote) open as a side sheet docked to the right edge, full height, so the page stays in view; menus (More,
the composer's +) are dropdowns anchored to their button with arrow keys, Home/End, Enter and Escape.

## Motion

Ease out `cubic-bezier(.22,1,.36,1)`; 160 ms for presses, 240 ms for enters, 320 ms for sheets.
Press: scale to 0.97. Lists: 35 ms stagger, capped at 8 items, once per visit. Live state: gentle pulse, never
blinking. Everything snaps to its end state when the system asks for reduced motion.

Desktop: the pulse on live status (a working run or agent, a running checklist step's dot) is the only loop, and it
stops when the work does. A step that is ticked off while it is on screen pops its mark from 0.4 to full size and
fades its result line in (240 ms, ease out); steps already done when the list appears hold still, and with reduced
motion nothing moves.
No launch splash, typed placeholder, word reveal, 3D tilt or rolling numbers. Loaders wait 300 ms, so a fast load
shows none; past that the window shows its shape in flat blocks (no shimmer, no spinner), and progress is written
as what is happening ("Refreshing usage", "Starting the phone remote", "Syncing the workspace"), never "Loading".
A button that waits on the app says so in its label until it is done ("Pausing run", "Starting run").

The phone follows the same loading rules: 300 ms before anything says it is loading, then the screen's shape in
still blocks and "Connecting to your desktop…"; an action's button reads "Pausing run", "Cancelling run" and so on
until the desktop answers. A sent goal is optimistic: it leaves the composer at once and shows as the user's message
with "Starting the run on your desktop…", and Home becomes the run in place once the desktop has it (a refusal puts the
goal back). Live status is the only loop on a resting screen (a working run's pulsing dot, typing dots and turning
task arc), apart from the pair screen's field; Home holds still.

On the phone, screens never fade or slide into each other: they **morph**. A screen grows out of the shape that
opened it (a card, a row, the pairing tile, a button) as an opaque container with no outline, whose rectangle, corner
radius and colour (the origin's colour into the background) follow one spring; its content shows from the first frame
through an opening that spreads from the origin's middle (a page and a run are held at their first rows, a run's goal
rides the container's top as the card's title), never faded in, and going back runs the same geometry in reverse from
wherever it is. Whatever the old screen shows leaves promptly and never pops: growing, the screen underneath blends
into the background by about 40 % of the way; shrinking back, the outgoing content blends into its container by
about half way, before the container cuts it; bar titles, bar buttons, a sheet's words and hairline, the scanner's
wavefront and the halo's push thin or fade over a few frames; nothing of the old screen shows past about 65 % of a
transition, and every frame that is still moving at the end matches the screen it lands on. Grows run on a
slightly underdamped spring (about 0.33 s, its overshoot clamped away) instead of a long critically damped tail.
Switching tabs uncovers the new screen whole and in place behind a thin signature-gradient front that
rises from the tab bar (brightest over the tapped tab) while the background blends to its palette. The phone's UI is
zoomed to a design width of about 392 points (between 0.9 and 1.3 times), so every phone shows the same proportions. Behind every screen one gradient background blends between each screen's own palette target. The signature
move: opening the scanner turns the pairing tile into the viewfinder (the outline grows and splits into four
brackets, the Medusa mark becomes the QR code's finder squares, the camera opens through an iris and the dimmed
surround is uncovered behind a lime-to-teal wavefront that sweeps the halo's dashes outward).

## Icons

Line icons, 1.75 px stroke at 24 px, round caps and joins, drawn on a 24 grid. Filled variants only for the
selected tab. Desktop draws every icon from one set (lucide) in `muted` or `text`, never gradient-stroked, and uses
no emoji; provider marks are the only custom drawings.
