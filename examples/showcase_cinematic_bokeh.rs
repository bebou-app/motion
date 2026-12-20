//! Showcase — Analytical Multi-Scale Cinema Bokeh & Out-of-Focus 3D HUD Consoles (10.0s, 1920x1080 @ 60fps).
//!
//! Ported 1:1 from `examples/showcase-cinematic-bokeh.ts`:
//! - Act 1 (0.0 - 4.0s): "Tidal" flowing HDR bokeh ribbon with silky zero-stipple circular bokeh discs.
//! - Act 2 (4.0 - 7.0s): "Orbital" razor-crisp 6-blade hexagonal cinema bokeh + foreground hexagon bleed.
//! - Act 3 (7.0 - 10.0s): Sharp centerpiece framed by out-of-focus 3D `TelemetryConsole3D` HUDs.

use bebou_motion::blocks::bokeh_field_3d::BokehField3DOptions;
use bebou_motion::prelude::*;

fn build_hero_orbital_card() -> UiNode {
    ui::col()
        .full_size()
        .bg(Color::rgba(8, 10, 16, 0.90))
        .border(1.5, Color::rgba(125, 211, 252, 0.34))
        .radius(26.0)
        .center()
        .gap(12.0)
        .child(
            ui::mono("ANALYTICAL 6-BLADE IRIS · ZERO STIPPLE")
                .size(17.0)
                .weight(700)
                .tracking_em(0.14)
                .color("#38BDF8"),
        )
        .child(
            ui::text("Cinematic DoF")
                .size(62.0)
                .bold()
                .tracking_em(-0.03)
                .color("#F8FAFC"),
        )
}

fn build_hero_hud_card() -> UiNode {
    ui::col()
        .full_size()
        .bg(Color::rgba(7, 8, 12, 0.92))
        .border(1.5, Color::rgba(239, 68, 68, 0.42))
        .radius(24.0)
        .center()
        .gap(10.0)
        .child(
            ui::mono("3D TELEMETRY CLUSTER · WEBGPU")
                .size(16.0)
                .weight(700)
                .tracking_em(0.15)
                .color("#EF4444"),
        )
        .child(
            ui::text("Depth Layers")
                .size(58.0)
                .bold()
                .tracking_em(-0.03)
                .color("#F8FAFC"),
        )
        .child(
            ui::text("Real foreground & background parallax DoF")
                .size(21.0)
                .color("#94A3B8"),
        )
}

pub fn scene(s: &mut Stage) {
    let look = SpatialGlassLook::new()
        .bloom(0.14, 1.15, 0.75)
        .edge_chromatic(0.05)
        .rim_specular(0.0);

    *s = std::mem::take(s)
        .size(1920, 1080)
        .fps(60.0)
        .duration_sec(10.0)
        .bg("#030407")
        .set_look(look);

    s.camera
        .set_fov(40.0)
        .set_pos(0.0, 0.0, 980.0)
        .set_focus_distance(980.0)
        .set_aperture(2.6)
        .set_bokeh(CameraBokeh::cinema());

    // Act 1: Tidal flowing bokeh ribbon (0 - 4s)
    let tidal = BokehField3D::new(BokehField3DOptions {
        id: "tidal-field".into(),
        layout: BokehFieldLayout::Tidal,
        slices: 10,
        points_per_slice: 22,
        z_min: -540.0,
        z_max: 340.0,
        emissive: 4.5,
        speed: 1.15,
        ..Default::default()
    });

    // Act 2: Orbital crisp 6-blade hexagonal bokeh constellation + razor-sharp centerpiece (4 - 7s)
    let orbital = BokehField3D::new(BokehField3DOptions {
        id: "orbital-field".into(),
        layout: BokehFieldLayout::Orbital,
        slices: 8,
        points_per_slice: 14,
        z_min: -560.0,
        z_max: 240.0,
        emissive: 4.8,
        speed: 0.8,
        seed: 19,
        ..Default::default()
    })
    .hidden();

    let hero_orbital = UiCard::new(build_hero_orbital_card())
        .id("hero-orbital")
        .size(680.0, 240.0)
        .pos(0.0, 0.0, 0.0)
        .hidden()
        .cast_shadow(false)
        .render_order(15)
        .dpr(2.0);

    // Act 3: Out-of-focus 3D telemetry HUD consoles framing a sharp core (7 - 10s)
    let (hud_group, _) = create_telemetry_cluster(TelemetryClusterOptions {
        id: "hud-cluster".into(),
        preset: TelemetryPreset::Shader,
        accent_color: Color::from_hex("#EF4444"),
        count: 6,
        back_z: -440.0,
        front_z: 280.0,
        include_foreground: true,
        opacity: 0.92,
        ..Default::default()
    });
    let hud_group = hud_group.hidden();

    let hero_hud = UiCard::new(build_hero_hud_card())
        .id("hero-hud")
        .size(720.0, 260.0)
        .pos(0.0, 0.0, 0.0)
        .hidden()
        .cast_shadow(false)
        .render_order(15)
        .dpr(2.0);

    s.add(tidal.clone());
    s.add(orbital.clone());
    s.add(hero_orbital.clone());
    s.add(hud_group.clone());
    s.add(hero_hud.clone());

    let cam = s.camera.clone();
    s.act(|a| {
        // Act 1: Smooth rack-focus sweep through the Tidal bokeh ribbon
        a.at(0.0, |g| {
            g.run(cam.focus_distance.from_to(680.0, 1280.0, 3.9_f64.s().in_out_sine()));
            g.run(cam.x.from_to(-80.0, 80.0, 3.9_f64.s().in_out_sine()));
        });

        // Act 2: Switch to razor-crisp 6-blade hexagonal bokeh (Orbital)
        a.at(4.0, |g| {
            g.run(tidal.visible.snap(false));
            g.run(orbital.visible.snap(true));
            g.run(orbital.opacity.snap(1.0));
            g.run(hero_orbital.visible.snap(true));
            g.run(hero_orbital.opacity.snap(1.0));
            g.run(cam.bokeh_curvature.snap(0.06));
            g.run(cam.x.snap(-90.0));
            g.run(cam.focus_distance.snap(980.0));
        });
        a.at(4.02, |g| {
            g.run(cam.x.to(90.0, 2.9_f64.s().in_out_sine()));
        });
        a.at_action(
            5.35,
            cam.focus_distance.from_to(980.0, 1240.0, 1.55_f64.s().in_out_cubic()),
        );

        // Act 3: Out-of-focus 3D HUD consoles
        a.at(7.0, |g| {
            g.run(orbital.visible.snap(false));
            g.run(hero_orbital.visible.snap(false));
            g.run(hud_group.visible.snap(true));
            g.run(hud_group.opacity.snap(1.0));
            g.run(hero_hud.visible.snap(true));
            g.run(hero_hud.opacity.snap(1.0));
            g.run(cam.x.snap(-180.0));
            g.run(cam.y.snap(55.0));
            g.run(cam.focus_distance.snap(980.0));
            g.run(cam.aperture.snap(1.85));
            g.run(cam.bokeh_curvature.snap(0.32));
        });
        a.at(7.0, |g| {
            g.run(cam.x.to(180.0, 3.0_f64.s().linear()));
            g.run(cam.y.to(-45.0, 3.0_f64.s().linear()));
        });
    });
}

fn main() -> anyhow::Result<()> {
    bebou_motion::run_scene("showcase-cinematic-bokeh", scene)
}
