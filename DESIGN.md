# Medusa design language

The desktop and phone apps share a black, white and mint palette with phone alert colors. Calm, dark-first, generous
spacing, quiet motion. Original to Medusa; it borrows no other product's logo, colours or layout.

## Colour

The split is 60 / 30 / 10: background, then text, cards and lines (white on dark, near-black on white, and see-through
tints of it), then mint. Dark is the default. Settings offers **Medusa** as the theme, plus Light and Dark. Warm and
Grove are gone: a saved Warm or Grove becomes Medusa.

| Token | Dark | Light | Use |
|---|---|---|---|
| `bg` | `#080E0B` | `#FFFFFF` | window background |
| `panel` | `#121815` | `#F5F5F5` | sidebar |
| `surface` | `#171C1A` | `#F0F1F0` | cards, composer, sheets |
| `raised` | `#212624` | `#E6E7E6` | inputs, tracks, hover fills |
| `high` | `#303533` | `#D7D8D8` | pressed on raised, review fill |
| `text` | `#FFFFFF` | `#080E0B` | primary text |
| `muted` | `#C4C5C4` | `#393E3B` | secondary text |
| `faint` | `#AEB0AF` | `#535755` | hints, disabled |
| `line` / `line-strong` | white at 10 % / 20 % | `#080E0B` at 12 % / 24 % | hairlines, borders |
| `hover` / `press` | white at 5 % / 9 % | `#080E0B` at 5 % / 9 % | hover and pressed fills |
| `accent` | `#B2F0CB` | `#B2F0CB` | mint, as a fill only |
| `on-accent` | `#080E0B` | `#080E0B` | ink on mint, always |
| `accent-ink` / `focus` | `#B2F0CB` | `#080E0B` | mint on dark; near-black on white |
| `mark` | `#AEB0AF` | `#535755` | meaningful unfilled rings and control edges |
| `ok` | `#B2F0CB` | `#B2F0CB` | done |
| `warn`, `err` | `#FFFFFF` | `#080E0B` | paused, blocked, failed: full-strength text |

Secondary surfaces and text are opaque equivalents of white or near-black tints, so contrast is predictable.
Text holds at least 4.5:1 and marks 3:1 on every surface in both modes, and `tests/ui-contrast.test.ts` reads the
tokens from `src/ui.css` to keep it so.

- Mint is for the one main action, the selected tab, progress, live status and focus. The send button and Start run are
  flat mint with `on-accent` ink. Other primary buttons are `text` on `bg`.
- On white, mint is never text, a thin line or a focus ring: those use `#080E0B`. A mint fill on white gets a dark
  boundary (ticks, selected tabs, pills, switches), and progress fills are dark in light mode.
- Both apps show warnings, errors and destructive actions in full-strength text with their icon and word, not in
  amber or red. The phone's connection-lost banner is a `surface` card. Keep other surfaces neutral. The only gradients left are the select chevron and the
  neutral hatch that marks unknown usage.
- One exception: Full access in the composer's approvals (`--caution`, orange `#FFA463` on dark, `#A84300` on
  white), because it lifts the agents' safety limits. It always comes with its words and an alert or shield icon.
- State is never carried by colour alone. Done is a filled mint tick. Paused is a pause icon and the word. Blocked and
  failed are an alert icon and the word in full-strength text. Low quota keeps the normal progress fill and says
  "Low" in words once 20 % or less is left.
- Focus is a single 2 px ring in `focus`, with no halo; on a mint control it sits 3 px out so it stays apart from the
  fill.
- No glows, coloured shadows, ambient orbs or blurred decoration. Live state is a mint dot that pulses.
- The Medusa mark is white on black (`medusa.svg`, a black tile with white paths); there is no tile gradient. The window
  background is `#080E0B`, and the phone pairing page uses the same dark column with a mint button.

## Desktop structure

The desktop takes the phone's floating shell and shapes it for a wide window. It is not a stretched phone: there is no
bottom tab bar and no hidden drawer on a wide window.

- **Sidebar**: a floating rounded panel (248 px, inset 12 px, 22 px radius, `panel` with a hairline): the mark, New run,
  Chat, Tasks, Outputs, Desktop, then recent runs. Hidden, it narrows (280 ms, `--ease`) to a 56 px rail of its icons; in a window narrower than 760 px it opens as an
  overlay with a scrim. The selected place gets a mint pill that slides.
- **Project capsule** on top: the repository's initial, its name and a live status line ("2 of 6 done", "Idle", "1 run
  working"). Clicking it changes the repository.
- **Composer pill** floats at the bottom of Chat and Tasks: +, the text, run settings and send. There is no mic: the PC
  has no speech input.
- **Ctrl+K** still jumps straight to every page.

| Place | Holds |
|---|---|
| Chat | Home (greeting, pick up where you left off, starters) or the open run |
| Tasks | Runs that need you, all runs, search |
| Outputs | What runs made, with the Review page: diffs, test results, merge. The count of runs to review sits here |
| Desktop | Grouped rows opening Agents, Accounts, History, Intelligence, Team workspace (when the plan has it), Phone remote, Settings |

**An open run.** Left: the goal as the user's bubble, Medusa's reply card (status sentence, current step as a link,
branch, agents, live line, timer), then the actions the run allows. Right, always visible: Plan (the checklist with its
expandable details) and Activity (the feed). Narrow windows use one column in the phone's order: reply, Plan, Activity,
actions.

A run's checklist is one grouped list inside the run card: a row per step, split by hairlines, led by a 20 px state
mark (an empty `mark` ring while queued; a ring with a live dot while working; a review mark with the words "In review";
a mint disc with a dark check once done; an alert icon and "Blocked" when blocked), then the title with one line under it
(the live progress line, the result, or the reason), and who has it on the right (under the lines in a column narrower
than 560 px). Above it, "3 of 7 done" and a progress track. A row opens into the step's details; there is no card per
step.

## Phone (Medusa, dark)

The phone uses the dark column of the same palette, in `mobile/src/theme.rs`. Only the colours change from Grove; layout
and motion stay.

| Token | Phone | Use |
|---|---|---|
| `bg` | `#080E0B` | screen background |
| `panel` | `#121815` | the side drawer |
| `surface` | `#171C1A` | cards, composer, sheets |
| `raised` | `#212624` | pressed, inputs, the header's capsules |
| `high` | `#303533` | pressed on raised, a segmented control's thumb |
| `line` / `line-strong` | white at 10 % / 20 % | hairlines |
| `text` / `muted` / `faint` | `#FFFFFF` / `#C4C5C4` / `#AEB0AF` | text, secondary, hints |
| `accent` | `#B2F0CB` | primary buttons, focus ring, single-colour marks, progress, pull arc |
| `accent-down` | `#95C9AA` | pressed accent |
| `on-accent` | `#080E0B` | ink on mint |
| `err` | `#FFFFFF` | errors and destructive actions, with the alert icon and the word |
| `err_surface` | `#171C1A` (`surface`) | connection-lost banner |
| `warn` | `#C4C5C4` (`muted`) | "Connecting" lines and notices; a paused run is full-strength `text`, as on the PC |
| `mark` (phone) | `#FFFFFF` | the Medusa mark itself. The PC's `mark` token (`#AEB0AF`) is the queued ring, which the phone draws in `faint`, the same colour |
| `sky` | `#C4C5C4` | secondary marks |
| `mark` | `#FFFFFF` | the Medusa mark; white on a black ground |

Every old gradient stop points at the same mint, so the tab sweep, the scanner's wavefront and the pair screen's dash
field keep their timing and geometry but are one colour. A screen at rest is flat: buttons, focus rings, the selected
tab, progress bars and the pairing tile are flat mint or a state's word and mark, with no glow, shimmer or glint, and a test
holds every resting screen to it. The Medusa mark is white on a black squircle for the launcher icon and white wherever
the app draws it. `theme.rs` tests the text and ink pairs for 4.5:1 and the marks for 3:1.

The pair screen: a field of short dashes on rings around the mark's tile (tangential, brighter at the centre,
dissolving at the edges) turns and breathes slowly; a tap sends a drop in reverse, its rings closing in on the
finger over 0.9 s. Under reduced motion it holds still and taps start nothing, and while the app is in the background
(or the window is hidden) it draws nothing at all.

Phone structure: one icon set (Medusa's line icons, plain, no tinted tiles or emoji), lists are grouped cards of rows
split by hairlines (the overview's Agents & usage / Settings / History; Desktop's Settings / Activity / History /
About; Settings: Desktop and Pairing), never cards inside cards. Inner corners follow the outer ones: inner radius =
outer radius − padding (the composer is 26 = the send button's 18 + its 8 inset; the banner's button 8 = 16 − 8; a
pressed row in a sheet 10 = 22 − 12). Confirmations are bottom sheets with a title, one line on what happens and two
answers named for the act ("Cancel run" / "Keep running", "Merge run" / "Not now"). A finished run's **Share a recap**
opens a sheet with the picture in its own 9:16 shape (as tall as the screen has room for), a switch row each for the goal
(off) and tokens and cost (on), the line on what is never in the picture, and one mint button, "Share picture", which
hands over to Android's own share sheet. A switch row is 52 pt and all of it is the target; the switch is a 46 × 26 pill,
`high` with a `muted` knob when off, mint with an `on-accent` knob at its right end when on. Button labels say what pressing
does: "Scan QR code", "Pair again", "Keep the current desktop", "Reconnect", "Restart camera", "Pause run".

**The shell.** Everything floats over the content in rounded capsules (`raised`, a hairline and a soft shadow; the
list scrolls under them and only the status bar's strip blends into the background):

- **Header** (52 pt capsules): a round menu button on the left (Back on a page; the drawer never opens from Android's
  back-gesture strip); in the middle the project's capsule, its mark (the repo's initial on a `high` disc), its name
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
with plain sentences, the step it is on as an inline underlined link that lights its row in the checklist, and
a short list with bold labels (Branch, Agents), then the live step beside typing dots. Under it the **plan as a
checklist**: "Plan" and "3 of 7 done" over a thin bar; each step has its mark (an empty circle while queued, an arc
that turns only while it runs or is reviewed, a mint tick once accepted, a stop mark when blocked), its title, the
agent's chip, and one line under it (the live step, the result once done, why it is blocked). A step the desktop ticks
off draws its tick in with a short pop (at once under reduced motion) and the header's line moves on with it.

**Tasks** (the overview): "Important · N" folds open and shut (runs that are blocked, ready, paused or working, each
with its mark, its goal on one line, the status word with what it is on, and how long ago); "All runs ›";
"Made here", a row of light result cards (`paper` white with `ink` text, the run's results ticked) that runs off
the screen's edge, each with its goal and "branch · ready to merge · 2h" under it; then the grouped list. Search opens
in the header's capsule and filters the runs as you type; Back closes it. A run opened from a row or card grows out of
it and Back shrinks it back there.

## Type

Inter on both apps: bundled on the phone (`mobile/assets/fonts`) and shipped with the desktop (`src/fonts.css`), with the system fonts only as a fallback.

| Role | Size / weight | Tracking |
|---|---|---|
| Large title | 30 / 600 (Inter Display) | −0.02 em |
| Title | 20 / 600 | −0.01 em |
| Headline | 16 / 600 | 0 |
| Body | 15 / 400, line 1.45 | 0 |
| Caption | 12 / 500 | +0.01 em |

Between these, only whole sizes: 13 (secondary rows, sidebar), 14 (list rows, buttons), 17 (sheet titles). No half
points, on either app, so a size in one reads the same in the other.

## Shape and space

4-pt grid. Radii: 10 (controls and fields), 16 (cards), 22 (sheets and dialogs), 26 (the composer), full pill for chips and primary buttons.
Touch targets at least 44 pt. Cards have no heavy borders: `surface` fill plus a 1 px `line`, and a soft shadow
on light only.

Desktop: every text button is 10 (primary and Start run included), so buttons in one row share a shape; pills are
for chips and status only, and the composer's icon buttons are circles. A shape inside a padded container takes
the container's radius minus the padding (menu rows 16 − 6, palette rows 22 − 8, the segmented control 10 − 3).
Related items share one card split by hairlines (History totals, working agents in a run) rather than a card per
item, and a card never sits inside another card or a sheet.

Desktop surfaces: centered dialogs only for decisions (Confirm run); forms and settings (Run settings, a profile,
Phone remote) open as a side sheet docked to the right edge, full height, so the page stays in view; menus (More,
the composer's +) are dropdowns anchored to their button with arrow keys, Home/End, Enter and Escape.

## Motion

One calm curve for every animation on both apps: an ease-out, `cubic-bezier(0.61, 1, 0.88, 1)` (`--ease` in CSS, `motion::ease` on the phone, a sine ease-out). Short and small: 160 ms for presses, 240 ms for enters, 260 ms for sheets, 320 ms for page morphs; slides of 16 px at most and scales no smaller than 0.97.
Press: scale to 0.97. Entrances settle in: a fade, a 4 to 6 pt rise and 98.5 % to full size, with no bounce or overshoot, the same on both apps. Lists: 35 ms stagger, capped at 8 items, once per visit. Live state: gentle pulse, never
blinking. Everything snaps to its end state when the system asks for reduced motion.

Desktop: the pulse on live status (a working run or agent, a running checklist step's dot) is the only loop, and it
stops when the work does. **Shape-shifting:** what is pressed turns into what it opens, and Back or Close turns it back
(`src/morph.ts`, the browser's view transitions): a run's card or row into the run, a Desktop row into its page, a button
into its sheet or menu, the confirm dialog into the run it starts. The shape stays a solid card with round corners and a
hairline edge on the way (360 to 420 ms, `cubic-bezier(.3,0,.1,1)`); its old face fades before the new one shows. From the
sidebar it comes out from behind the panel. The four places slide up or down the way they sit in the sidebar, the sidebar
slides in and out, and light or dark spreads from the button. The next click takes over at once. Judge motion by its
frames, not by whether it ran.
The selected-tab pill slides in the sidebar (240 ms). A step that is ticked off while it is on screen pops its mark from
0.4 to full size and fades its result line in (240 ms, ease out); steps already done when the list appears hold still.
Quota fills move over 240 ms. With reduced motion everything snaps to its end state. GSAP drives the small
parts; there is no other motion dependency.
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
Switching tabs uncovers the new screen whole and in place behind a thin mint front that
rises from the tab bar (brightest over the tapped tab) while the background blends to its palette. The phone's UI is
zoomed to a design width of about 392 points (between 0.9 and 1.3 times), so every phone shows the same proportions. Behind every screen one background blends between each screen's own palette target. The signature
move: opening the scanner turns the pairing tile into the viewfinder (the outline grows and splits into four
brackets, the Medusa mark becomes the QR code's finder squares, the camera opens through an iris and the dimmed
surround is uncovered behind a mint wavefront that sweeps the halo's dashes outward).

## Stone

Set in stone is the one place with a material. A finished step held under the finger (or the mouse button) turns to stone:
after 160 ms it spreads as a circle from the step's tick over 650 ms, and the mint tick turns grey as it lands, because the
colour leaves what is held. Let go early and it goes back in 240 ms. The phone gives a light tick when it starts and a firm
one when it is set. The words "Set in stone" always come with it, and the opened step has a button that does the same
without a hold.

Stone is a neutral grey (`#2C312F` on dark, `#D3D5D4` on white) with 1 px veins cut into it, a light edge beside each cut,
and a few grains: flat lines, no gradient, no texture image. Each stone's veins are drawn from its own seed, so no two look
alike and the same one looks the same on both apps (`veins` in `src/stone.ts` and `mobile/src/stone.rs`). Text on it is
white and `#DFE0DF` (`#080E0B` and `#1F2522` on white). Use it for nothing else.

## Icons

Line icons, 1.75 px stroke at 24 px, round caps and joins, drawn on a 24 grid. Filled variants only for the
selected tab. Desktop draws every icon from one set (lucide) in `muted` or `text`, never gradient-stroked, and uses
no emoji; provider marks are the only custom drawings.
