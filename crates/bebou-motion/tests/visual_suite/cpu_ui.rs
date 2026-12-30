//! CPU visual invariants for `ui::*` Flexbox layout, gradients, radial auras, borders,
//! RichLine, content_hash sensitivity, and `UiCard` auto-bleed (`compute_ui_bleed` &
//! `render_ui_tree_in_rect`).

use bebou_motion::prelude::*;
use bebou_motion::ui::{
    MAX_UI_SURFACE_BLEED, compute_ui_bleed, render_ui_tree, render_ui_tree_in_rect,
};

use crate::oracle::{ImageBuf, Roi, assert_visual};

fn render_ui(w: f32, h: f32, dpr: f32, tree: &UiNode) -> ImageBuf {
    let mut c = Canvas2D::new(w, h, dpr);
    render_ui_tree(tree, &mut c);
    ImageBuf::from_canvas(&c)
}

#[test]
fn flexbox_row_justify_space_between_exact_positions() {
    let tree = ui::row()
        .full_size()
        .padding_xy(20.0, 10.0)
        .justify(Justify::SpaceBetween)
        .align(Align::Center)
        .child(ui::box_().size_wh(40.0, 40.0).bg(Color::from_hex("#EF4444")))
        .child(ui::box_().size_wh(40.0, 40.0).bg(Color::from_hex("#3B82F6")));
    let img = render_ui(240.0, 80.0, 1.0, &tree);
    let left = img.centroid_and_bbox(|p| p[0] > 200 && p[2] < 80).unwrap();
    let right = img.centroid_and_bbox(|p| p[2] > 200 && p[0] < 80).unwrap();
    assert!((left.cx - 40.0).abs() <= 1.0, "left cx={}", left.cx);
    assert!((right.cx - 200.0).abs() <= 1.0, "right cx={}", right.cx);
    assert!((left.cy - 40.0).abs() <= 1.0 && (right.cy - 40.0).abs() <= 1.0);
}

#[test]
fn flexbox_col_gap_and_flex_grow_fill() {
    let tree = ui::col()
        .full_size()
        .gap(10.0)
        .child(ui::box_().full_width().height(30.0).bg(Color::from_hex("#EF4444")))
        .child(ui::box_().full_width().flex_grow(1.0).bg(Color::from_hex("#10B981")));
    let img = render_ui(120.0, 100.0, 1.0, &tree);
    let top = img.centroid_and_bbox(|p| p[0] > 200 && p[1] < 100).unwrap();
    let bot = img.centroid_and_bbox(|p| p[1] > 150 && p[0] < 100).unwrap();
    assert_eq!(top.height(), 30);
    assert_eq!(bot.min_y, 40);
    assert_eq!(bot.height(), 60);
}

#[test]
fn flexbox_stack_and_absolute_inset_positioning() {
    let tree = ui::stack()
        .full_size()
        .bg(Color::from_hex("#0F172A"))
        .child(
            ui::box_()
                .position_absolute()
                .top(12.0)
                .right(14.0)
                .size_wh(30.0, 20.0)
                .bg(Color::from_hex("#FBBF24")),
        );
    let img = render_ui(200.0, 100.0, 1.0, &tree);
    let badge = img.centroid_and_bbox(|p| p[0] > 220 && p[1] > 160).unwrap();
    assert!((badge.min_x as i32 - 156).abs() <= 1);
    assert!((badge.min_y as i32 - 12).abs() <= 1);
}

macro_rules! test_linear_gradient_angle {
    ($name:ident, $angle:expr, $dark_pt:expr, $bright_pt:expr) => {
        #[test]
        fn $name() {
            let tree = ui::box_().full_size().bg_linear_gradient(
                $angle,
                [(0.0, Color::BLACK), (1.0, Color::WHITE)],
            );
            let img = render_ui(120.0, 120.0, 1.0, &tree);
            let (dx, dy) = $dark_pt;
            let (bx, by) = $bright_pt;
            let ld = img.luma_at(dx, dy);
            let lb = img.luma_at(bx, by);
            assert!(lb > ld + 0.65, "angle={} expected bright({lb}) >> dark({ld})", $angle);
        }
    };
}

test_linear_gradient_angle!(gradient_angle_0deg_bottom_to_top, 0.0, (60, 112), (60, 8));
test_linear_gradient_angle!(gradient_angle_90deg_left_to_right, 90.0, (8, 60), (112, 60));
test_linear_gradient_angle!(gradient_angle_180deg_top_to_bottom, 180.0, (60, 8), (60, 112));
test_linear_gradient_angle!(gradient_angle_135deg_tl_to_br, 135.0, (10, 10), (110, 110));

#[test]
fn radial_aura_peaks_and_stays_clipped_to_rounded_corners() {
    let tree = ui::box_()
        .full_size()
        .radius(32.0)
        .bg(Color::from_hex("#090D1A"))
        .add_radial_aura(RadialAura::new(
            0.25,
            0.50,
            60.0,
            50.0,
            Color::rgba(56, 189, 248, 0.9),
            1.0,
        ));
    let img = render_ui(200.0, 120.0, 1.0, &tree);
    assert!(img.luma_at(50, 60) > img.luma_at(160, 60) + 0.25);
    let corners = Roi::CornerTriangles {
        x: 0.0,
        y: 0.0,
        w: 200.0,
        h: 120.0,
        r: 32.0,
        margin: 2.0,
    };
    assert_eq!(img.stats(&corners).max_rgba[3], 0);
}

#[test]
fn uniform_border_symmetry_and_clip_containment() {
    let tree = ui::box_()
        .full_size()
        .radius(20.0)
        .clip(true)
        .bg(Color::from_hex("#111827"))
        .border(3.0, Color::from_hex("#38BDF8"))
        .child(ui::box_().full_size().bg(Color::from_hex("#111827")));
    let img = render_ui(160.0, 100.0, 1.0, &tree);
    // Midpoints of all 4 borders should be cyan-tinted
    for (x, y) in [(80, 1), (80, 98), (1, 50), (158, 50)] {
        let p = img.px(x, y);
        assert!(p[2] > 140, "missing border at ({x},{y}): {p:?}");
    }
    let corners = Roi::CornerTriangles {
        x: 0.0,
        y: 0.0,
        w: 160.0,
        h: 100.0,
        r: 20.0,
        margin: 2.0,
    };
    assert_eq!(img.stats(&corners).max_rgba[3], 0);
}

#[test]
fn side_borders_stay_inside_box() {
    let tree = ui::box_()
        .full_size()
        .padding(10.0)
        .child(
            ui::box_()
                .full_size()
                .bg(Color::from_hex("#0F172A"))
                .border_left(4.0, Color::from_hex("#10B981"))
                .border_top(2.0, Color::from_hex("#F8FAFC")),
        );
    let img = render_ui(140.0, 80.0, 1.0, &tree);
    assert!(img.px(12, 40)[1] > 150, "left green border expected");
    assert!(img.px(70, 10)[0] > 180, "top white border expected");
    assert_eq!(img.perimeter_max_alpha(2), 0);
}

#[test]
fn rich_line_inline_spans_advance_left_to_right() {
    let tree = ui::row()
        .full_size()
        .center()
        .bg(Color::from_hex("#09090B"))
        .child(
            ui::rich_line()
                .span(RichSpan::colored("fn ", "#C084FC").size(22.0))
                .span(
                    RichSpan::highlight("render")
                        .color("#F8FAFC")
                        .bg(Color::rgba(37, 99, 235, 0.4))
                        .border(1.5, Color::from_hex("#60A5FA"))
                        .radius(6.0)
                        .size(22.0),
                )
                .span(
                    RichSpan::badge("METAL")
                        .color("#6EE7B7")
                        .bg(Color::rgba(16, 185, 129, 0.25))
                        .border(1.0, Color::from_hex("#34D399")),
                ),
        );
    let img = render_ui(420.0, 80.0, 1.0, &tree);
    let blue = img.centroid_and_bbox(|p| p[2] > 170 && p[0] < 130).unwrap();
    let green = img.centroid_and_bbox(|p| p[1] > 150 && p[0] < 120 && p[2] < 190).unwrap();
    assert!(green.cx > blue.cx + 25.0, "badge should sit right of highlight");
}

#[test]
fn pill_divider_and_glow_dot_render() {
    let tree = ui::col()
        .full_size()
        .padding(18.0)
        .gap(12.0)
        .bg(Color::from_hex("#0B1120"))
        .child(
            ui::pill("READY")
                .bg(Color::rgba(16, 185, 129, 0.3))
                .border(1.5, Color::from_hex("#34D399"))
                .color("#A7F3D0")
                .size(16.0),
        )
        .child(ui::divider(2.0, Color::from_hex("#38BDF8")))
        .child(ui::dot(12.0, Color::from_hex("#F59E0B")).glow(Color::rgba(245, 158, 11, 0.7), 12.0));
    let img = render_ui(200.0, 130.0, 1.0, &tree);
    assert!(img.stats(&Roi::Full).mean_chroma > 0.02);
}

#[test]
fn content_hash_deterministic_and_sensitive_to_every_style_change() {
    let base = ui::box_()
        .full_size()
        .bg(Color::from_hex("#111827"))
        .radius(12.0)
        .child(ui::text("Hello").size(20.0).color("#F8FAFC"));
    assert_eq!(base.content_hash(), base.clone().content_hash());

    let diff_bg = ui::box_()
        .full_size()
        .bg(Color::from_hex("#1E293B"))
        .radius(12.0)
        .child(ui::text("Hello").size(20.0).color("#F8FAFC"));
    let diff_r = ui::box_()
        .full_size()
        .bg(Color::from_hex("#111827"))
        .radius(24.0)
        .child(ui::text("Hello").size(20.0).color("#F8FAFC"));
    let diff_sh = base.clone().shadow(0.0, 8.0, 20.0, Color::rgba(0, 0, 0, 0.5));
    let diff_txt = ui::box_()
        .full_size()
        .bg(Color::from_hex("#111827"))
        .radius(12.0)
        .child(ui::text("World").size(20.0).color("#F8FAFC"));

    assert_ne!(base.content_hash(), diff_bg.content_hash());
    assert_ne!(base.content_hash(), diff_r.content_hash());
    assert_ne!(base.content_hash(), diff_sh.content_hash());
    assert_ne!(base.content_hash(), diff_txt.content_hash());
}

// ============================================================================
// Auto-Bleed (`compute_ui_bleed` & `render_ui_tree_in_rect`) Invariants
// ============================================================================

#[test]
fn auto_bleed_zero_when_no_shadows_or_glows() {
    let tree = ui::col()
        .full_size()
        .bg(Color::from_hex("#18181B"))
        .radius(16.0)
        .child(ui::text("Plain card").size(24.0));
    assert_eq!(compute_ui_bleed(&tree), SurfaceBleed::ZERO);
}

#[test]
fn auto_bleed_root_shadow_leaves_zero_perimeter_clip_and_symmetric_corners() {
    let tree = ui::box_()
        .full_size()
        .radius(24.0)
        .bg(Color::WHITE)
        .shadow(0.0, 12.0, 28.0, Color::rgba(0, 0, 0, 0.55));
    let bleed = compute_ui_bleed(&tree);
    assert!(bleed.x >= 44.0 && bleed.y >= 56.0, "bleed={bleed:?}");

    let lw = 220.0_f32;
    let lh = 120.0_f32;
    let mut c = Canvas2D::new(lw + bleed.horizontal(), lh + bleed.vertical(), 1.0);
    render_ui_tree_in_rect(&tree, &mut c, bleed.x, bleed.y, lw, lh);
    let img = ImageBuf::from_canvas(&c);

    // 1. Outermost 2px ring of auto-bled canvas must have ZERO alpha (zero shadow clipping!)
    let perim = img.perimeter_max_alpha(2);
    assert_visual(
        "cpu_ui_auto_bleed_zero_perimeter_clip",
        perim <= 1,
        &img,
        None,
        format!("shadow clipped at expanded canvas edge: perimeter alpha={perim}"),
    );

    // 2. Shadow extends smoothly below logical card bottom (y > bleed.y + lh)
    let below_y = (bleed.y + lh + 10.0) as u32;
    let below_a = img.px((bleed.x + lw * 0.5) as u32, below_y)[3];
    assert!(below_a > 40, "expected visible drop shadow below logical card bottom, got alpha={below_a}");

    // 3. White card body stays centered at exact logical rect
    let white = img.centroid_and_bbox(|p| p[0] > 240 && p[1] > 240 && p[2] > 240).unwrap();
    assert!((white.cx - (bleed.x + lw * 0.5)).abs() <= 1.5);
    assert!((white.cy - (bleed.y + lh * 0.5)).abs() <= 1.5);
    assert!((white.width() as f32 - lw).abs() <= 2.0);
    assert!((white.height() as f32 - lh).abs() <= 2.0);
}

#[test]
fn auto_bleed_header_pill_never_clips_bottom_shadow() {
    // Reproduces Pierre's Image 2 scenario: 96px tall header with centered pill + shadow(0, 8, 28)
    let header = ui::row()
        .full_size()
        .padding_xy(40.0, 0.0)
        .justify(Justify::End)
        .align(Align::Center)
        .child(
            ui::row()
                .padding_xy(20.0, 12.0)
                .radius(999.0)
                .bg(Color::rgba(10, 16, 32, 0.9))
                .shadow(0.0, 8.0, 28.0, Color::rgba(0, 0, 0, 0.55))
                .child(ui::text("1 Terminal  2 Specs  3 Drivers").size(16.0)),
        );
    let bleed = compute_ui_bleed(&header);
    assert!(bleed.y >= 50.0, "expected vertical bleed >= 50px for shadow(0,8,28), got {bleed:?}");

    let lw = 520.0_f32;
    let lh = 96.0_f32;
    let mut c = Canvas2D::new(lw + bleed.horizontal(), lh + bleed.vertical(), 1.0);
    render_ui_tree_in_rect(&header, &mut c, bleed.x, bleed.y, lw, lh);
    let img = ImageBuf::from_canvas(&c);
    assert_visual(
        "cpu_ui_header_pill_unclipped",
        img.perimeter_max_alpha(2) <= 1,
        &img,
        None,
        format!("header pill shadow clipped at edge: alpha={}", img.perimeter_max_alpha(2)),
    );
}

#[test]
fn auto_bleed_respects_clip_and_ancestor_padding() {
    // Clipped container suppresses child shadow bleed
    let clipped = ui::box_()
        .full_size()
        .clip(true)
        .child(ui::box_().size_wh(60.0, 40.0).shadow(0.0, 12.0, 30.0, Color::BLACK));
    assert_eq!(compute_ui_bleed(&clipped), SurfaceBleed::ZERO);

    // Clipped container's OWN shadow still bleeds
    let clipped_own = clipped.shadow(0.0, 10.0, 20.0, Color::BLACK);
    assert!(compute_ui_bleed(&clipped_own).y >= 40.0);

    // Generous ancestor padding absorbs small inner shadow (zero unnecessary bleed)
    let padded = ui::box_()
        .full_size()
        .padding(50.0)
        .child(ui::box_().size_wh(40.0, 40.0).shadow(0.0, 0.0, 12.0, Color::BLACK));
    assert_eq!(compute_ui_bleed(&padded), SurfaceBleed::ZERO);

    // position_absolute child ignores ancestor padding conservatively
    let abs_child = ui::box_()
        .full_size()
        .padding(50.0)
        .child(
            ui::box_()
                .position_absolute()
                .top(0.0)
                .size_wh(40.0, 40.0)
                .shadow(0.0, 0.0, 16.0, Color::BLACK),
        );
    assert!(compute_ui_bleed(&abs_child).y >= 24.0);
}

#[test]
fn auto_bleed_handles_dot_glow_rich_glow_and_cap() {
    let dot_tree = ui::row()
        .full_size()
        .child(ui::dot(10.0, Color::WHITE).glow(Color::from_hex("#38BDF8"), 22.0));
    assert!(compute_ui_bleed(&dot_tree).x >= 22.0);

    let rich_tree = ui::row().full_size().child(
        ui::rich_line().span(
            RichSpan::badge("LIVE").glow(Color::from_hex("#EF4444"), 20.0),
        ),
    );
    assert!(compute_ui_bleed(&rich_tree).y >= 30.0);

    let huge = ui::box_()
        .full_size()
        .shadow(0.0, 500.0, 500.0, Color::BLACK);
    let b = compute_ui_bleed(&huge);
    assert_eq!(b.x, MAX_UI_SURFACE_BLEED);
    assert_eq!(b.y, MAX_UI_SURFACE_BLEED);
}

#[test]
fn ui_card_dynamic_bleed_updates_and_caches_single_eval() {
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering};

    let calls = Arc::new(AtomicUsize::new(0));
    let calls_cl = Arc::clone(&calls);
    let card = UiCard::dynamic(move |t| {
        calls_cl.fetch_add(1, Ordering::Relaxed);
        let mut b = ui::box_().full_size().radius(16.0).bg(Color::WHITE);
        if t >= 1.0 {
            b = b.shadow(0.0, 10.0, 24.0, Color::rgba(0, 0, 0, 0.5));
        }
        b
    })
    .size(200.0, 100.0);

    let content = card.node.content();
    assert_eq!(content.surface_bleed(&card.node, 0.0, false), SurfaceBleed::ZERO);
    let h0 = content.dirty_hash(&card.node, 0.0, false);
    let mut c0 = Canvas2D::new(200.0, 100.0, 1.0);
    content.render_surface(&card.node, &mut c0, 0.0, false);
    assert_eq!(calls.load(Ordering::Relaxed), 1, "expected single eval at t=0.0");

    let b1 = content.surface_bleed(&card.node, 1.0, false);
    assert!(b1.y >= 46.0);
    let h1 = content.dirty_hash(&card.node, 1.0, false);
    assert_ne!(h0, h1);
    let mut c1 = Canvas2D::new(200.0 + b1.horizontal(), 100.0 + b1.vertical(), 1.0);
    content.render_surface(&card.node, &mut c1, 1.0, false);
    assert_eq!(calls.load(Ordering::Relaxed), 2, "expected single eval at t=1.0");
    assert!(ImageBuf::from_canvas(&c1).perimeter_max_alpha(2) <= 1);
}
