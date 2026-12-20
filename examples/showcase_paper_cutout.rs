//! 8s 9:16 vertical (`1080x1920`) stop-motion paper cutout showcase.
//!
//! Exercises: `PaperBackdrop` (chalkboard + sunlight gobo), `PaperStickman`
//! (animated pose transitions + expressions), `PaperCard` (`slap_in` + custom diagram
//! illustration), and `PaperCaption` (animated yellow highlighter swipe).

use std::sync::Arc;

use bebou_motion::blocks::paper_cutout::PaperSlapInOptions;
use bebou_motion::prelude::*;

fn draw_diagram_well(
    canvas: &mut Canvas2D,
    rect: (f32, f32, f32, f32),
    boil: i32,
    t: f64,
) {
    let (x, y, w, h) = rect;
    let cx = x + w * 0.5;
    let cy = y + h * 0.52;
    let wobble = (paper_noise01(boil * 19 + 7) as f32 - 0.5) * 4.0;

    // Subtle drafting grid inside the Polaroid well
    let grid = Color::rgba(35, 39, 43, 0.12);
    let step = 36.0;
    let mut gx = x + step;
    while gx < x + w - 8.0 {
        canvas.draw_line(gx, y + 10.0, gx, y + h - 10.0, 1.0, grid);
        gx += step;
    }
    let mut gy = y + step;
    while gy < y + h - 8.0 {
        canvas.draw_line(x + 10.0, gy, x + w - 10.0, gy, 1.0, grid);
        gy += step;
    }

    // Minimal Bento pipeline diagram (Rust -> Metal -> MP4)
    let box_w = (w * 0.25).clamp(80.0, 130.0);
    let box_h = 68.0;
    let gap = 28.0;
    let start_x = cx - (box_w * 3.0 + gap * 2.0) * 0.5;
    let by = cy - box_h * 0.5;
    let stages = [
        ("SPEC", "#FFFFFF", "#1D1D1F", "#1D1D1F"),
        ("METAL", "#18181B", "#FFFFFF", "#F97316"),
        ("MP4", "#FFFFFF", "#1D1D1F", "#22C55E"),
    ];

    for (i, (label, fill, fg, accent)) in stages.iter().enumerate() {
        let bx = start_x + i as f32 * (box_w + gap);
        let bounce = ((t as f32 * 2.6 - i as f32 * 0.7).sin() * 3.0).round();
        canvas.fill_rounded_rect(
            bx + 4.0,
            by + 5.0 + bounce,
            box_w,
            box_h,
            12.0,
            Color::rgba(26, 21, 18, 0.22),
        );
        canvas.fill_rounded_rect(bx, by + bounce, box_w, box_h, 12.0, Color::from_hex(fill));
        canvas.stroke_rounded_rect(
            bx,
            by + bounce,
            box_w,
            box_h,
            12.0,
            2.5,
            Color::from_hex("#231F20"),
        );
        canvas.fill_circle(bx + 18.0, by + 18.0 + bounce, 5.0, Color::from_hex(accent));
        canvas.draw_text(
            label,
            bx + box_w * 0.5,
            by + box_h * 0.58 + bounce,
            &FontStyle::mono(22.0, 700),
            Color::from_hex(fg),
            TextAlign::Center,
            TextBaseline::Middle,
        );

        if i < 2 {
            let ax0 = bx + box_w + 4.0;
            let ax1 = bx + box_w + gap - 4.0;
            let ay = cy + wobble * 0.35;
            canvas.draw_line(ax0, ay, ax1, ay, 3.0, Color::from_hex("#231F20"));
            canvas.fill_polygon(
                &[(ax1, ay), (ax1 - 9.0, ay - 6.0), (ax1 - 9.0, ay + 6.0)],
                Color::from_hex("#231F20"),
            );
        }
    }
}

pub fn scene(s: &mut Stage) {
    *s = std::mem::take(s)
        .size(1080, 1920)
        .fps(60.0)
        .duration_sec(8.0)
        .bg("#23272B");

    // 1. Tactile chalkboard backdrop with warm diagonal sunlight window gobo
    let backdrop = PaperBackdrop::new(PaperSurface::Chalkboard)
        .id("paper-backdrop")
        .size(1160.0, 2000.0)
        .pos(0.0, 0.0, -20.0)
        .window_gobo(true)
        .gobo_angle(28.0)
        .gobo_color(Color::rgba(255, 240, 205, 0.22))
        .initial_gobo_intensity(0.75)
        .boil_fps(8.0)
        .dpr(1.5);

    // 2. Polaroid / scissor-cut PaperCard with custom Bento pipeline diagram
    let card = PaperCard::new()
        .id("paper-diagram-card")
        .size(720.0, 560.0)
        .pos(0.0, 210.0, 10.0)
        .rot(0.0, 0.0, -2.0)
        .paper_color("#FAF7F0")
        .inner_bg("#F1ECE1")
        .badge("RUST + METAL")
        .badge_color("#F97316")
        .title("Zero browser.")
        .subtitle("Pure GPU frames straight to MP4")
        .highlight_color("#FFD23F")
        .initial_highlight_progress(0.0)
        .illustration(Arc::new(draw_diagram_well))
        .hidden();

    // 3. Articulated stop-motion PaperStickman puppet
    let stickman = PaperStickman::new(PaperPose::Idle)
        .id("paper-stickman")
        .size(460.0, 600.0)
        .pos(0.0, -340.0, 20.0)
        .stop_motion_fps(10.0)
        .blush(true);

    // 4. High-contrast PaperCaption with animated yellow highlighter swipe
    let caption = PaperCaption::new("Built in pure Rust.")
        .id("paper-caption")
        .size(920.0, 180.0)
        .pos(0.0, -690.0, 30.0)
        .font_size(74.0)
        .highlight_word("pure Rust.")
        .highlight_color("#FFD23F")
        .highlight_text_color("#2B1A10")
        .initial_highlight_progress(0.0);

    s.add(backdrop.clone());
    s.add(card.clone());
    s.add(stickman.clone());
    s.add(caption.clone());

    s.camera.position.set_initial(Vec3::new(0.0, 0.0, 2320.0));
    s.camera.target.set_initial(Vec3::ZERO);

    s.act(|a| {
        // Gentle sunlight gobo drift across the full 8s clip
        a.run(backdrop.gobo_offset.from_to(-0.22, 0.24, 8.0.s().in_out_sine()));

        // Act 1 (0.4s): Stickman thinks, card slaps onto the chalkboard
        a.at(0.35, |g| {
            g.run(stickman.pose(PaperPose::Thinking, 0.35.s().snappy()));
            g.run(stickman.expression.snap(PaperExpression::Idea));
        });
        a.at(0.85, |g| {
            g.run(card.slap_in(PaperSlapInOptions {
                duration: 0.36,
                from_y: -120.0,
                from_rot_z: Some(-8.0),
                to_rot_z: Some(-2.0),
                from_scale: 1.15,
                from_elevation: Some(1.6),
            }));
        });

        // Act 2 (2.2s): Stickman points up, card title highlighter swipes in
        a.at(2.1, |g| {
            g.run(stickman.pose(PaperPose::PointUp, 0.32.s().bouncy()));
            g.run(stickman.expression.snap(PaperExpression::Happy));
            g.run(card.highlight_progress.from_to(0.0, 1.0, 0.55.s().out_cubic()));
        });

        // Act 3 (3.6s): Caption highlighter swipe reveals the payoff phrase
        a.at(3.6, |g| {
            g.run(caption.highlight_progress.from_to(0.0, 1.0, 0.65.s().out_cubic()));
            g.run(stickman.pose(PaperPose::Wave, 0.36.s().snappy()));
        });

        // Act 4 (5.4s): Celebrate & gentle settle
        a.at(5.4, |g| {
            g.run(stickman.pose(PaperPose::Celebrate, 0.38.s().bouncy()));
            g.run(stickman.expression.snap(PaperExpression::Happy));
            g.run(card.rot_z.to(1.5, 1.8.s().in_out_sine()));
        });
    });
}

fn main() -> anyhow::Result<()> {
    bebou_motion::run_scene("showcase-paper-cutout", scene)
}
