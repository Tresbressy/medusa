// Desktop entry for testing; Android starts from `android_main` in lib.rs.
fn main() -> eframe::Result {
    #[allow(unused_mut)]
    let (mut size, mut persist_window) = ([440.0, 860.0], true);
    // debug builds: MEDUSA_SIZE=360x740 opens that window size (layout checks at small and large phones);
    // the saved window size would win over it, so it is not restored then
    #[cfg(debug_assertions)]
    if let Some((Ok(w), Ok(h))) = std::env::var("MEDUSA_SIZE").ok().as_deref().and_then(|s| s.split_once('x')).map(|(w, h)| (w.parse(), h.parse())) {
        (size, persist_window) = ([w, h], false);
    }
    let viewport = eframe::egui::ViewportBuilder::default().with_inner_size(size).with_min_inner_size([320.0, 480.0]);
    medusa_remote::run(eframe::NativeOptions { viewport, persist_window, ..Default::default() })
}
