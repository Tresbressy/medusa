//! Medusa design tokens (DESIGN.md, dark palette), the bundled Inter type scale and the egui style built from them.
use eframe::egui::{self, Color32, FontFamily, FontId, Stroke, TextStyle, text::LayoutJob, vec2};

// ---------------------------------------------------------------- colour (DESIGN.md, dark)

pub const BG: Color32 = Color32::from_rgb(0x15, 0x14, 0x13);
pub const SURFACE: Color32 = Color32::from_rgb(0x1e, 0x1d, 0x1b);
pub const RAISED: Color32 = Color32::from_rgb(0x28, 0x27, 0x25);
/// One step above `raised`, for pressed controls sitting on a raised fill.
pub const HIGH: Color32 = Color32::from_rgb(0x33, 0x32, 0x2f);
/// `rgba(255,255,255,.08)` over the background.
pub const LINE: Color32 = Color32::from_rgba_premultiplied(20, 20, 20, 20);
pub const TEXT: Color32 = Color32::from_rgb(0xf4, 0xf2, 0xed);
pub const MUTED: Color32 = Color32::from_rgb(0xa3, 0x9f, 0x96);
pub const FAINT: Color32 = Color32::from_rgb(0x6f, 0x6b, 0x64);
pub const OK: Color32 = Color32::from_rgb(0x7c, 0xc3, 0x9a);
pub const WARN: Color32 = Color32::from_rgb(0xe9, 0xb2, 0x5e);
pub const ERR: Color32 = Color32::from_rgb(0xef, 0x7a, 0x6b);

/// The signature gradient `medusa`: apricot, coral rose, violet.
pub const APRICOT: Color32 = Color32::from_rgb(0xf4, 0xa2, 0x61);
pub const CORAL: Color32 = Color32::from_rgb(0xe5, 0x63, 0x6f);
pub const VIOLET: Color32 = Color32::from_rgb(0x9d, 0x6b, 0xf2);
/// Quiet accents for icon badges (never for text blocks).
pub const SKY: Color32 = Color32::from_rgb(0x7f, 0xb2, 0xd9);

/// Ink on a gradient or coloured fill.
pub const ON_ACCENT: Color32 = Color32::from_rgb(0x1a, 0x12, 0x10);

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
        v.hyperlink_color = APRICOT;
        v.selection.bg_fill = CORAL.gamma_multiply(0.35);
        v.selection.stroke = Stroke::new(1.5, CORAL.gamma_multiply(0.7)); // focused field outline
        v.text_cursor.stroke = Stroke::new(2.0, APRICOT);
        for (w, fill, stroke) in [
            (&mut v.widgets.noninteractive, SURFACE, LINE),
            (&mut v.widgets.inactive, RAISED, LINE),
            (&mut v.widgets.hovered, HIGH, Color32::from_white_alpha(28)),
            (&mut v.widgets.active, HIGH, CORAL.gamma_multiply(0.6)),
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
}
