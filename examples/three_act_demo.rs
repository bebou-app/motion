//! Concise showcase of the ergonomic `bebou-motion` Rust DSL.
//! Exercises `Window3D`, `CodeStream`, `Terminal3D`, `Cursor3D`, `ProductCard3D`
//! (`Silicon`/`Bento`/`Glass`), `CommandPalette3D`, `MetricCounter`, and `SpatialGlassLook`.

use bebou_motion::prelude::*;

pub fn scene(s: &mut Stage) {
    s.background.set_initial(Color::from_hex("#09090B"));
    s.look = Some(SpatialGlassLook::new().bloom(0.38, 0.92, 0.9).into());

    let win = Window3D::new("bebou-motion · scene.rs")
        .size(920.0, 560.0)
        .pos(-190.0, 50.0, 0.0)
        .theme(WindowTheme::Dark);
    let code = CodeStream::new("pub fn scene(s: &mut Stage) {\n  let hero = ProductCard3D::new(\"Metal\");\n  s.add(hero);\n}")
        .language(CodeLanguage::Rust)
        .theme(CodeTheme::Dark)
        .size(860.0, 260.0)
        .pos(0.0, 62.0, 6.0);
    let term = Terminal3D::new([
        TerminalLine::cmd("cargo run --release -- render"),
        TerminalLine::out("wgpu adapter: Apple M-series (Metal)"),
        TerminalLine::ok("Exported clip.mp4 · 1.2s"),
    ])
    .size(860.0, 180.0)
    .pos(0.0, -168.0, 6.0);
    win.add(&code.clone().into_node());
    win.add(&term.clone().into_node());

    let silicon = ProductCard3D::with_variant(ProductCardVariant::Silicon, "Metal")
        .kicker("GPU")
        .subtitle("Zero browser")
        .size(280.0, 210.0)
        .pos(450.0, 210.0, 30.0)
        .hidden();
    let bento = ProductCard3D::with_variant(ProductCardVariant::Bento, "Rayon")
        .kicker("CPU")
        .subtitle("Multi-core 2D")
        .size(280.0, 210.0)
        .pos(450.0, -25.0, 30.0)
        .hidden();
    let glass = ProductCard3D::with_variant(ProductCardVariant::Glass, "H.264")
        .kicker("VIDEO")
        .subtitle("VideoToolbox")
        .size(280.0, 210.0)
        .pos(450.0, -260.0, 30.0)
        .hidden();
    let metric = MetricCounter::new(0.0, 120.0)
        .suffix(" fps")
        .kicker("THROUGHPUT")
        .label("Live Metal viewport")
        .size(340.0, 180.0)
        .pos(-420.0, -290.0, 60.0);
    let palette = CommandPalette3D::new(
        "render",
        vec![
            CommandItem::new("Render 4K60 MP4").shortcut("⌘R"),
            CommandItem::new("Inspect Contact Sheet").shortcut("⌘I"),
            CommandItem::new("Switch SpatialGlass Look").shortcut("⌘L"),
        ],
    )
    .size(560.0, 280.0)
    .pos(0.0, 0.0, 120.0)
    .hidden();
    let cursor = Cursor3D::new().pos(-20.0, -10.0, 140.0);

    for node in [
        win.clone().into_node(), silicon.clone().into_node(), bento.clone().into_node(),
        glass.clone().into_node(), metric.clone().into_node(), palette.clone().into_node(),
        cursor.clone().into_node(),
    ] {
        s.add(node);
    }

    let cam = s.camera.clone();
    s.act(|a| {
        a.at(0.0, |g| {
            g.run(code.stream(1.8.s().linear()));
            g.run(term.run(1.6.s().linear().delay(0.6)));
            g.run(metric.count(0.0, 120.0, 2.0.s().out_cubic()));
            g.run(cam.fly_to(CameraPose::new().pos(-40.0, 20.0, 1180.0), 2.4.s().in_out_cubic()));
        });
        a.stagger(0.18, |st| {
            st.run(silicon.reveal());
            st.run(bento.reveal());
            st.run(glass.reveal());
        });
        a.at(2.4, |g| {
            g.run(palette.fade_in(0.28.s().snappy()));
            g.run(palette.type_query(0.8.s().linear()));
            g.run(cursor.click(Some(&palette), CursorClickOptions::default()));
            g.run(palette.select(0));
            g.run(cam.fly_to(CameraPose::new().pos(80.0, 0.0, 1020.0), 1.8.s().gentle()));
        });
    });
}

fn main() -> anyhow::Result<()> {
    bebou_motion::run_scene("three-act-demo", scene)
}
