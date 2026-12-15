//! Medusa design tokens (DESIGN.md, Grove dark palette), the bundled Inter type scale and the egui style built from them.
use eframe::egui::{self, Color32, FontFamily, FontId, Stroke, TextStyle, text::LayoutJob, vec2};

// ---------------------------------------------------------------- colour (DESIGN.md, Grove dark)

// The desktop's Grove palette, dark (src/ui.css `:root[data-palette='grove'][data-theme='dark']`): green-tinted
// neutrals and a green signature gradient. Contrast against BG / SURFACE / RAISED is checked in the tests below.

pub const BG: Color32 = Color32::from_rgb(0x12, 0x18, 0x15);
/// Side panels (the drawer): a step between the background and a card.
pub const PANEL: Color32 = Color32::from_rgb(0x15, 0x1c, 0x18);
pub const SURFACE: Color32 = Color32::from_rgb(0x19, 0x21, 0x1d);
pub const RAISED: Color32 = Color32::from_rgb(0x22, 0x2c, 0x27);
/// One step above `raised`, for pressed controls sitting on a raised fill.
pub const HIGH: Color32 = Color32::from_rgb(0x2c, 0x38, 0x32);
/// `rgba(255,255,255,.08)` over the background.
pub const LINE: Color32 = Color32::from_rgba_premultiplied(20, 20, 20, 20);
/// A brighter hairline for hovered controls, `rgba(255,255,255,.11)`.
pub const LINE_STRONG: Color32 = Color32::from_rgba_premultiplied(28, 28, 28, 28);
pub const TEXT: Color32 = Color32::from_rgb(0xed, 0xf6, 0xe6);
pub const MUTED: Color32 = Color32::from_rgb(0xa5, 0xb9, 0xab);
/// Hints, meta and disabled text: 4.7:1 on a card, so it still reads as text.
pub const FAINT: Color32 = Color32::from_rgb(0x7b, 0x8e, 0x81);
pub const OK: Color32 = Color32::from_rgb(0x7c, 0xc3, 0x9a);
pub const WARN: Color32 = Color32::from_rgb(0xe9, 0xb2, 0x5e);
pub const ERR: Color32 = Color32::from_rgb(0xef, 0x7a, 0x6b);
/// The connection-lost banner: a card with a red cast.
pub const ERR_SURFACE: Color32 = Color32::from_rgb(0x2b, 0x1e, 0x1c);

/// The signature gradient `medusa` (Grove): lime, jade, teal, at 135 degrees.
pub const LIME: Color32 = Color32::from_rgb(0xb6, 0xd9, 0x8a);
pub const JADE: Color32 = Color32::from_rgb(0x6c, 0xbf, 0x90);
pub const TEAL: Color32 = Color32::from_rgb(0x4a, 0xa3, 0xb0);
/// The accent: the primary button, the send button, focus rings and single-colour marks (the gradient's middle stop).
pub const ACCENT: Color32 = JADE;
/// The accent while pressed (the primary button held down): ink still reads on it.
pub const ACCENT_DOWN: Color32 = Color32::from_rgb(0x5a, 0xa8, 0x7c);
/// Quiet accents for icon badges (never for text blocks).
pub const SKY: Color32 = Color32::from_rgb(0x7f, 0xb2, 0xd9);

/// Ink on a gradient or coloured fill: 6:1 or more on every gradient stop and on OK and ERR.
pub const ON_ACCENT: Color32 = Color32::from_rgb(0x0e, 0x1a, 0x13);
/// The Medusa mark in the app: neutral near-white, no hue and no glow (the launcher icon is the same mark in white
/// on black). Kept neutral so it reads as the brand on every screen's palette.
pub const MARK: Color32 = Color32::from_gray(0xf2);
/// The ground of the mark's own disc (the brand avatar): neutral near-black, like the launcher icon's.
pub const MARK_GROUND: Color32 = Color32::from_gray(0x0b);
/// A result's preview card (Made here, Outputs): a page of the run's words, light on the dark screen, flat.
pub const PAPER: Color32 = Color32::from_rgb(0xe9, 0xf0, 0xe4);
/// Text on `PAPER`.
pub const INK: Color32 = Color32::from_rgb(0x17, 0x20, 0x1b);
/// Quieter text on `PAPER` (a date, the run's branch).
pub const INK_MUTED: Color32 = Color32::from_rgb(0x4f, 0x5d, 0x54);
/// Scrims and shadows under sheets and the drawer (use with `gamma_multiply`).
pub const SCRIM: Color32 = Color32::from_rgb(0x03, 0x07, 0x05);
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
/// Caption 12.5 / 500.
pub fn caption() -> FontId {
    FontId::new(12.5, family(MEDIUM))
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
        v.selection.bg_fill = ACCENT.gamma_multiply(0.35);
        v.selection.stroke = Stroke::new(1.5, ACCENT.gamma_multiply(0.7)); // focused field outline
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
            w.corner_radius = egui::CornerRadius::same(R_CONTROL as u8 + 2);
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
    fn grove_colours_keep_their_contrast() {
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
        // ink on the gradient, every stop, and on the solid status fills
        for fill in [LIME, JADE, TEAL, OK, ERR, ACCENT_DOWN] {
            assert!(contrast(ON_ACCENT, fill) >= 4.5, "ink on {fill:?}: {:.2}", contrast(ON_ACCENT, fill));
        }
        // UI marks (rings, icons, the teal end of a gradient stroke): 3:1 against the background
        for mark in [TEAL, SKY, FAINT] {
            assert!(contrast(mark, BG) >= 3.0 && contrast(mark, RAISED) >= 3.0, "{mark:?}");
        }
        // the preview card's words, and the near-white send button's ink
        assert!(contrast(INK, PAPER) >= 7.0 && contrast(INK_MUTED, PAPER) >= 4.5, "{:.2} {:.2}", contrast(INK, PAPER), contrast(INK_MUTED, PAPER));
        assert!(contrast(ON_ACCENT, TEXT) >= 7.0);
        assert_eq!(contrast(TEXT, TEXT), 1.0);
    }
}
