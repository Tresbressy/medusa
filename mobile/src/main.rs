// Desktop entry for testing; Android starts from `android_main` in lib.rs.
fn main() -> eframe::Result {
    let viewport = eframe::egui::ViewportBuilder::default()
        .with_inner_size([440.0, 860.0])
        .with_min_inner_size([320.0, 480.0]);
    medusa_remote::run(eframe::NativeOptions { viewport, ..Default::default() })
}
