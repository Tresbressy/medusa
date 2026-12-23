//! Medusa design tokens, the bundled Inter type scale and the egui style built from them.
use eframe::egui::{self, Color32, FontFamily, FontId, Stroke, TextStyle, text::LayoutJob, vec2};

// ---------------------------------------------------------------- colour (Medusa dark)

pub const BG: Color32 = Color32::from_rgb(0x08, 0x0e, 0x0b);
/// Side panels (the drawer): a step between the background and a card.
pub const PANEL: Color32 = Color32::from_rgb(0x12, 0x18, 0x15);
pub const SURFACE: Color32 = Color32::from_rgb(0x17, 0x1c, 0x1a);
pub const RAISED: Color32 = Color32::from_rgb(0x21, 0x26, 0x24);
/// One step above `raised`, for pressed controls sitting on a raised fill.
pub const HIGH: Color32 = Color32::from_rgb(0x30, 0x35, 0x33);
/// `rgba(255,255,255,.10)` over the background.
pub const LINE: Color32 = Color32::from_rgba_premultiplied(26, 26, 26, 26);
/// A brighter hairline for hovered controls, `rgba(255,255,255,.20)`.
pub const LINE_STRONG: Color32 = Color32::from_rgba_premultiplied(51, 51, 51, 51);
pub const TEXT: Color32 = Color32::WHITE;
pub const MUTED: Color32 = Color32::from_rgb(0xc4, 0xc5, 0xc4);
/// Hints, meta and disabled text.
pub const FAINT: Color32 = Color32::from_rgb(0xae, 0xb0, 0xaf);
// The toast renderer uses equality with ERR and OK to choose icons.
pub const OK: Color32 = ACCENT;
pub const WARN: Color32 = MUTED;
pub const ERR: Color32 = Color32::WHITE;
/// The one exception to black, white and mint: Full access, which lifts the agents' safety limits. Always shown
/// with its words and the alert icon, never colour alone.
pub const CAUTION: Color32 = Color32::from_rgb(0xff, 0xa4, 0x63);
/// The connection-lost banner fill.
pub const ERR_SURFACE: Color32 = SURFACE;

/// All three stops in the Medusa sweep use the same mint.
pub const LIME: Color32 = JADE;
pub const JADE: Color32 = Color32::from_rgb(0xb2, 0xf0, 0xcb);
pub const TEAL: Color32 = JADE;
/// The accent for primary buttons, focus rings and marks.
pub const ACCENT: Color32 = JADE;
/// The accent while pressed (the primary button held down): ink still reads on it.
pub const ACCENT_DOWN: Color32 = Color32::from_rgb(0x95, 0xc9, 0xaa);
/// Quiet accents for icon badges (never for text blocks).
pub const SKY: Color32 = MUTED;

/// Ink on mint and status fills.
pub const ON_ACCENT: Color32 = BG;
/// The same white mark as the launcher icon.
pub const MARK: Color32 = Color32::WHITE;
/// The black ground of the mark's own disc.
pub const MARK_GROUND: Color32 = Color32::BLACK;
/// A result's preview card (Made here, Outputs): a page of the run's words, light on the dark screen, flat.
pub const PAPER: Color32 = Color32::WHITE;
/// Text on `PAPER`.
pub const INK: Color32 = BG;
/// Quieter text on `PAPER` (a date, the run's branch).
pub const INK_MUTED: Color32 = Color32::from_rgb(0x53, 0x57, 0x55);
/// Scrims and shadows under sheets and the drawer (use with `gamma_multiply`).
pub const SCRIM: Color32 = BG;
/// Light washes: pressed cards, skeleton sweeps, the progress glint (use with `gamma_multiply`).
pub const SHEEN: Color32 = Color32::WHITE;

// Older names for the gradient stops (the warm palette's), kept so code written against them still builds.
#[allow(dead_code)]
pub const APRICOT: Color32 = LIME;
#[allow(dead_code)]
pub const CORAL: Color32 = JADE;
#[allow(dead_code)]
pub const VIOLET: Color32 = TEAL;

// ---------------------------------------------------------------- shape, space, motion

/// Minimum touch target (pt).
pub const TAP: f32 = 44.0;
pub const R_CONTROL: f32 = 10.0;
pub const R_CARD: f32 = 16.0;
pub const R_SHEET: f32 = 22.0;
/// Height of a progress track (a run's checklist, usage bars), as on the PC.
pub const PROGRESS_H: f32 = 5.0;
/// Side margin of the screens.
pub const GUTTER: f32 = 20.0;

// ---------------------------------------------------------------- type (Inter)

const MEDIUM: &str = "medium";
const SEMIBOLD: &str = "semibold";
const DISPLAY: &str = "display";
const DISPLAY_BOLD: &str = "display-bold";

pub fn family(name: &str) -> FontFamily {
    FontFamily::Name(name.into())
}

/// Large title 30 / 650 (InterDisplay).
pub fn large_title() -> FontId {
    FontId::new(30.0, family(DISPLAY))
}
/// Wordmark and hero numbers (InterDisplay Bold).
pub fn display_bold(size: f32) -> FontId {
    FontId::new(size, family(DISPLAY_BOLD))
}
pub fn display(size: f32) -> FontId {
    FontId::new(size, family(DISPLAY))
}
/// Title 20 / 600.
pub fn title() -> FontId {
    FontId::new(20.0, family(SEMIBOLD))
}
/// Headline 16 / 600.
pub fn headline() -> FontId {
    FontId::new(16.0, family(SEMIBOLD))
}
pub fn semibold(size: f32) -> FontId {
    FontId::new(size, family(SEMIBOLD))
}
pub fn medium(size: f32) -> FontId {
    FontId::new(size, family(MEDIUM))
}
/// Body 15 / 400.
pub fn body() -> FontId {
    FontId::proportional(15.0)
}
/// Caption 12 / 500.
pub fn caption() -> FontId {
    FontId::new(12.0, family(MEDIUM))
}
pub fn mono(size: f32) -> FontId {
    FontId::monospace(size)
}

/// One run of text with the type scale's tracking (em): −0.02 for the large title, −0.01 for titles,
/// +0.01 for captions. `wrap` is the width to wrap at (`f32::INFINITY` for one line).
pub fn job(text: &str, font: FontId, color: Color32, tracking_em: f32, wrap: f32) -> LayoutJob {
    let mut job = LayoutJob::default();
    let format = egui::TextFormat { extra_letter_spacing: font.size * tracking_em, color, font_id: font, ..Default::default() };
    job.append(text, 0.0, format);
    job.wrap.max_width = wrap;
    job
}

/// Inter as the app font, its display cuts as named families, egui's built-in fonts as the fallback for
/// glyphs Inter lacks (emoji, symbols). Inter is the OFL-licensed set in assets/fonts.
pub fn fonts(ctx: &egui::Context) {
    let mut defs = egui::FontDefinitions::default();
    let faces: [(&str, &'static [u8]); 5] = [
        ("inter", include_bytes!("../assets/fonts/Inter-Regular.otf")),
        ("inter-medium", include_bytes!("../assets/fonts/Inter-Medium.otf")),
        ("inter-semibold", include_bytes!("../assets/fonts/Inter-SemiBold.otf")),
        ("inter-display", include_bytes!("../assets/fonts/InterDisplay-SemiBold.otf")),
        ("inter-display-bold", include_bytes!("../assets/fonts/InterDisplay-Bold.otf")),
    ];
    for (name, bytes) in faces {
        defs.font_data.insert(name.into(), egui::FontData::from_static(bytes).into());
    }
    let fallback = defs.families.get(&FontFamily::Proportional).cloned().unwrap_or_default();
    let with = |first: &str| std::iter::once(first.to_string()).chain(fallback.iter().cloned()).collect::<Vec<_>>();
    defs.families.insert(FontFamily::Proportional, with("inter"));
    defs.families.insert(family(MEDIUM), with("inter-medium"));
    defs.families.insert(family(SEMIBOLD), with("inter-semibold"));
    defs.families.insert(family(DISPLAY), with("inter-display"));
    defs.families.insert(family(DISPLAY_BOLD), with("inter-display-bold"));
    ctx.set_fonts(defs);
}

pub fn style(ctx: &egui::Context) {
    fonts(ctx);
    ctx.all_styles_mut(|s| {
        s.text_styles = [
            (TextStyle::Heading, title()),
            (TextStyle::Body, body()),
            (TextStyle::Button, medium(15.0)),
            (TextStyle::Small, caption()),
            (TextStyle::Monospace, mono(13.0)),
        ]
        .into();
        s.interaction.selectable_labels = false; // taps go to cards, not text selection
        s.spacing.item_spacing = vec2(8.0, 8.0);
        s.spacing.button_padding = vec2(16.0, 10.0);
        s.spacing.scroll.floating = true;
        s.spacing.scroll.bar_width = 4.0;
        s.spacing.scroll.floating_allocated_width = 0.0;
        let v = &mut s.visuals;
        v.dark_mode = true;
        v.override_text_color = Some(TEXT);
        v.panel_fill = BG;
        v.window_fill = SURFACE;
        v.window_stroke = Stroke::new(1.0, LINE);
        v.extreme_bg_color = RAISED; // text fields
        v.faint_bg_color = SURFACE;
        v.hyperlink_color = LIME;
        v.selection.bg_fill = ACCENT.gamma_multiply(0.4); // the PC's selection: mint at 40 %
        v.selection.stroke = Stroke::new(2.0, ACCENT); // focused field outline: one solid 2 pt ring, as on the PC
        v.text_cursor.stroke = Stroke::new(2.0, LIME);
        for (w, fill, stroke) in [
            (&mut v.widgets.noninteractive, SURFACE, LINE),
            (&mut v.widgets.inactive, RAISED, LINE),
            (&mut v.widgets.hovered, HIGH, LINE_STRONG),
            (&mut v.widgets.active, HIGH, ACCENT.gamma_multiply(0.6)),
            (&mut v.widgets.open, RAISED, LINE),
        ] {
            w.bg_fill = fill;
            w.weak_bg_fill = fill;
            w.bg_stroke = Stroke::new(1.0, stroke);
            w.fg_stroke = Stroke::new(1.0, TEXT);
            w.corner_radius = egui::CornerRadius::same(R_CONTROL as u8); // 10, the PC's control radius
            w.expansion = 0.0;
        }
        v.widgets.noninteractive.fg_stroke = Stroke::new(1.0, MUTED);
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn inter_is_the_app_font_with_a_fallback() {
        let ctx = egui::Context::default();
        style(&ctx);
        ctx.run_ui(Default::default(), |_| {}).textures_delta.clear();
        // Inter has "→" and "…"; a glyph only the fallback has (an emoji) must still lay out with width
        let g = ctx.fonts_mut(|f| f.layout_no_wrap("Medusa…🐍".into(), body(), TEXT));
        assert!(g.size().x > 40.0);
        for font in [large_title(), title(), headline(), caption(), display_bold(30.0), medium(15.0)] {
            let g = ctx.fonts_mut(|f| f.layout_no_wrap("Medusa".into(), font.clone(), TEXT));
            assert!(g.size().x > 20.0, "{font:?} lays out");
        }
        ctx.run_ui(Default::default(), |_| {}).textures_delta.clear();
    }

    /// WCAG contrast ratio of two opaque colours.
    pub(crate) fn contrast(a: Color32, b: Color32) -> f32 {
        let lum = |c: Color32| {
            let ch = |v: u8| {
                let v = v as f32 / 255.0;
                if v <= 0.04045 { v / 12.92 } else { ((v + 0.055) / 1.055).powf(2.4) }
            };
            0.2126 * ch(c.r()) + 0.7152 * ch(c.g()) + 0.0722 * ch(c.b())
        };
        let (x, y) = (lum(a), lum(b));
        (x.max(y) + 0.05) / (x.min(y) + 0.05)
    }

    #[test]
    fn medusa_colours_keep_their_contrast() {
        assert_eq!(BG, Color32::from_rgb(0x08, 0x0e, 0x0b));
        assert_eq!(PANEL, Color32::from_rgb(0x12, 0x18, 0x15));
        assert_eq!(SURFACE, Color32::from_rgb(0x17, 0x1c, 0x1a));
        assert_eq!(RAISED, Color32::from_rgb(0x21, 0x26, 0x24));
        assert_eq!(HIGH, Color32::from_rgb(0x30, 0x35, 0x33));
        assert_eq!(MUTED, Color32::from_rgb(0xc4, 0xc5, 0xc4));
        assert_eq!(FAINT, Color32::from_rgb(0xae, 0xb0, 0xaf));
        assert_eq!(LINE, Color32::from_rgba_premultiplied(26, 26, 26, 26));
        assert_eq!(LINE_STRONG, Color32::from_rgba_premultiplied(51, 51, 51, 51));
        assert_eq!([ACCENT, JADE, LIME, TEAL, OK], [Color32::from_rgb(0xb2, 0xf0, 0xcb); 5]);
        assert_eq!(ACCENT_DOWN, Color32::from_rgb(0x95, 0xc9, 0xaa));
        assert_eq!([SKY, WARN], [MUTED; 2]);
        assert_eq!([TEXT, ERR, MARK, PAPER, SHEEN], [Color32::WHITE; 5]);
        assert_eq!(ERR_SURFACE, SURFACE);
        assert_eq!([ON_ACCENT, INK, SCRIM], [BG; 3]);
        assert_eq!(MARK_GROUND, Color32::BLACK);
        assert_eq!(INK_MUTED, Color32::from_rgb(0x53, 0x57, 0x55));
        assert!(ERR != WARN && ERR != OK && WARN != OK);

        // text: 4.5:1 or more on every fill it sits on
        for bg in [BG, PANEL, SURFACE, RAISED] {
            for (name, fg) in [("text", TEXT), ("muted", MUTED), ("ok", OK), ("warn", WARN), ("err", ERR), ("lime", LIME), ("jade", JADE)] {
                assert!(contrast(fg, bg) >= 4.5, "{name} on {bg:?}: {:.2}", contrast(fg, bg));
            }
        }
        for bg in [BG, SURFACE] {
            assert!(contrast(FAINT, bg) >= 4.5, "faint text on {bg:?}: {:.2}", contrast(FAINT, bg));
        }
        assert!(contrast(TEXT, HIGH) >= 4.5 && contrast(ERR, ERR_SURFACE) >= 4.5);
        // ink on the mint sweep, pressed accent and status fills
        for fill in [LIME, JADE, TEAL, OK, WARN, ERR, ACCENT_DOWN] {
            assert!(contrast(ON_ACCENT, fill) >= 4.5, "ink on {fill:?}: {:.2}", contrast(ON_ACCENT, fill));
        }
        // UI marks: 3:1 against the background
        for mark in [TEAL, SKY, FAINT, MARK] {
            assert!(contrast(mark, BG) >= 3.0 && contrast(mark, RAISED) >= 3.0, "{mark:?}");
        }
        // the preview card's words and the white send button's ink
        assert!(contrast(INK, PAPER) >= 7.0 && contrast(INK_MUTED, PAPER) >= 4.5, "{:.2} {:.2}", contrast(INK, PAPER), contrast(INK_MUTED, PAPER));
        assert!(contrast(ON_ACCENT, TEXT) >= 7.0);
        assert_eq!(contrast(TEXT, TEXT), 1.0);
    }
}
