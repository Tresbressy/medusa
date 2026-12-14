# Medusa design language

One look for the desktop app and the phone remote: calm, dark-first, warm neutrals, one signature gradient used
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
Use it for: the primary action (send, start, pair), the brand mark, the active-run glow, the progress fill,
focus rings at 40 % alpha. Never for body text or large backgrounds. Ambient backdrops use the same three
colours as soft, low-alpha orbs.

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

## Motion

Ease out `cubic-bezier(.22,1,.36,1)`; 160 ms for presses, 240 ms for enters, 320 ms for sheets.
Press: scale to 0.97. Lists: 35 ms stagger, capped at 8 items, once per visit. Live state: gentle pulse, never
blinking. Everything snaps to its end state when the system asks for reduced motion.

## Icons

Line icons, 1.75 px stroke at 24 px, round caps and joins, drawn on a 24 grid. Filled variants only for the
selected tab.
