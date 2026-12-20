//! Macro OLED Cinema Clip — "Semantic Versioning is Dead" (34.0s, 1920x1080 @ 60fps).
//!
//! Ported 1:1 from `Bebou Studio/growth/clips/10-semver-is-dead-macro.ts`
//! Source: Mike Dalessio, "Semantic Versioning is Dead" (2026-12-18, mike.daless.io).
//!
//! Timeline (34.00s @ 60fps):
//! -  0.00 -  2.25s : Shot 0 — Extreme macro OLED RGB subpixel cursor pull-back + click -> glitch whip
//! -  2.25 -  9.75s : Shot 1 — `semver.lock` (CRIMSON): Nokogiri v1.19 stuck on libxml2 v2.13 + 2yr CSS rewrite held
//! -  9.75 - 18.25s : Shot 2 — `ai-shift.md` (AMBER): All 3 SemVer cost assumptions inverted in the Age of AI
//! - 18.25 - 24.00s : Shot 3 — `datever.rb` (EMERALD): Tab macro swoop -> Monotonic Versioning v2026.12.31 on main
//! - 24.00 - 29.50s : Shot 4 — `skill.md` (EMERALD/CYAN): Agent-facing release notes + rails-forensics-CVE-2026-66066
//! - 29.50 - 34.00s : Shot 5 — Pure-black finale: "Semantic Versioning is dead." -> burst -> "Long live Monotonic Versioning."

use bebou_motion::blocks::bokeh_field_3d::BokehField3DOptions;
use bebou_motion::blocks::macro_cursor::MacroCursorOptions;
use bebou_motion::prelude::*;

const SEMVER_TELEMETRY_LINES: &[&str] = &[
    "nokogiri::v1.19  bundled_libxml2=2.13  latest=2.15",
    "cve::advisory  zero_day_cadence=DAILY  risk=EXISTENTIAL",
    "libxml2::v2.15  security_fixes=MANY  blocked_by=SEMVER",
    "html4::edge_case  parser_delta=v2.14..v2.15  held=true",
    "css::query_parser  rewrite_age=2yr  status=UNSHIPPED",
    "semver::backport  branch_cost=EXPLODED  maint=OVERLOAD",
    "agent::upgrade  read_notes=OK  patch_code=OK  tests=PASS",
    "datever::policy  scheme=MONOTONIC  next=v2026.12.31",
    "release::branch  target=main  backport_branches=0",
    "gems::migrating  nokogiri sqlite3 loofah mechanize",
    "skill::forensics  rails-forensics-CVE-2026-66066  ready",
    "audit::active_exploit  scan_app=VERIFIED  agent=ATTACHED",
];

// Syntax & semantic palette matching the original Zed-style dark OLED IDE sheet.
const COL_KW: &str = "#C084FC";
const COL_TY: &str = "#7DD3FC";
const COL_MAC: &str = "#FDBA74";
const COL_STR: &str = "#6EE7B7";
const COL_STR_RED: &str = "#FDA4AF";
const COL_STR_AMBER: &str = "#FDE68A";
const COL_CM: &str = "#94A3B8";
const COL_PUNC: &str = "#64748B";
const COL_IDENT: &str = "#F8FAFC";
const COL_ARROW: &str = "#94A3B8";

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
enum Tone {
    Err,
    Warn,
    Ok,
}

fn ease_out_cubic(x: f64) -> f64 {
    let c = x.clamp(0.0, 1.0);
    1.0 - (1.0 - c).powi(3)
}

fn build_gem_svg(color: &str, size: u32) -> String {
    format!(
        r#"<svg xmlns="http://www.w3.org/2000/svg" width="{size}" height="{size}" viewBox="0 0 100 100">
  <polygon points="24,18 76,18 92,42 50,88 8,42" fill="none" stroke="{color}" stroke-width="7.5" stroke-linejoin="round" />
  <polyline points="8,42 92,42" fill="none" stroke="{color}" stroke-width="5.5" />
  <polyline points="24,18 36,42 50,88 64,42 76,18" fill="none" stroke="{color}" stroke-width="5.5" stroke-linejoin="round" />
</svg>"#
    )
}

fn build_squiggle_svg(fraction: f64) -> String {
    let f = fraction.clamp(0.0, 1.0);
    if f <= 0.0 {
        return String::new();
    }
    let total_len = 360.0;
    let dash_offset = total_len * (1.0 - f);
    format!(
        r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 18" preserveAspectRatio="none">
  <path d="M2 10 Q13 1 24 10 T46 10 T68 10 T90 10 T112 10 T134 10 T156 10 T178 10 T200 10 T222 10 T244 10 T266 10 T288 10 T318 10"
    fill="none" stroke="#FB7185" stroke-width="5.5" stroke-linecap="round"
    stroke-dasharray="{total_len}" stroke-dashoffset="{dash_offset:.2}" />
</svg>"##
    )
}

fn act_auras(act: u8) -> Vec<RadialAura> {
    match act {
        1 => vec![
            RadialAura::new(0.72, 0.24, 760.0, 440.0, Color::rgba(239, 68, 68, 0.28), 0.72),
            RadialAura::new(0.22, 0.80, 560.0, 360.0, Color::rgba(249, 115, 22, 0.14), 0.74),
        ],
        2 => vec![
            RadialAura::new(0.74, 0.22, 760.0, 440.0, Color::rgba(245, 158, 11, 0.24), 0.72),
            RadialAura::new(0.22, 0.80, 560.0, 360.0, Color::rgba(239, 68, 68, 0.14), 0.74),
        ],
        3 => vec![
            RadialAura::new(0.66, 0.74, 740.0, 440.0, Color::rgba(16, 185, 129, 0.24), 0.70),
            RadialAura::new(0.22, 0.18, 540.0, 340.0, Color::rgba(56, 189, 248, 0.14), 0.72),
        ],
        _ => vec![
            RadialAura::new(0.66, 0.70, 740.0, 440.0, Color::rgba(16, 185, 129, 0.22), 0.70),
            RadialAura::new(0.24, 0.20, 560.0, 360.0, Color::rgba(14, 165, 233, 0.20), 0.72),
        ],
    }
}

fn seg_tab(label: &str, active: bool, tone: Tone) -> UiNode {
    let mut tab = ui::row()
        .align(Align::Center)
        .gap(11.0)
        .padding_xy(22.0, 11.0)
        .radius(12.0)
        .flex_shrink(0.0);

    let (fg, weight) = if active {
        let (dot_col, glow_col, glow_rad, bg, border_col, fg) = match tone {
            Tone::Err => (
                "#FB7185",
                Color::rgba(251, 113, 133, 0.95),
                14.0,
                Color::rgba(239, 68, 68, 0.20),
                Color::rgba(248, 113, 113, 0.45),
                "#FEF2F2",
            ),
            Tone::Warn => (
                "#FBBF24",
                Color::rgba(251, 191, 36, 0.85),
                12.0,
                Color::rgba(245, 158, 11, 0.16),
                Color::rgba(251, 191, 36, 0.36),
                "#FFFBEB",
            ),
            Tone::Ok => (
                "#34D399",
                Color::rgba(52, 211, 153, 0.85),
                12.0,
                Color::rgba(16, 185, 129, 0.16),
                Color::rgba(52, 211, 153, 0.38),
                "#ECFDF5",
            ),
        };
        tab = tab
            .bg(bg)
            .border(1.0, border_col)
            .child(ui::dot(11.0, dot_col).glow(glow_col, glow_rad));
        (fg, 700)
    } else {
        ("#64748B", 600)
    };

    tab.child(
        ui::mono(label)
            .size(27.0)
            .weight(weight)
            .tracking_em(-0.02)
            .color(fg),
    )
}

fn phase_tag_node(label: &str, tone: Tone) -> UiNode {
    let (bg, fg) = match tone {
        Tone::Err => (Color::rgba(239, 68, 68, 0.22), "#FDA4AF"),
        Tone::Warn => (Color::rgba(245, 158, 11, 0.18), "#FDE68A"),
        Tone::Ok => (Color::rgba(16, 185, 129, 0.18), "#6EE7B7"),
    };
    ui::row()
        .center()
        .padding_xy(18.0, 9.0)
        .radius(12.0)
        .bg(bg)
        .flex_shrink(0.0)
        .child(
            ui::mono(label)
                .size(23.0)
                .weight(700)
                .tracking_em(0.08)
                .color(fg),
        )
}

fn code_line(
    num: &str,
    font_size: f32,
    line_height: f32,
    dimmed: bool,
    spans: Vec<RichSpan>,
) -> UiNode {
    ui::row()
        .align(Align::Center)
        .gap(26.0)
        .opacity(if dimmed { 0.28 } else { 1.0 })
        .child(
            ui::mono(num)
                .width(42.0)
                .size(31.0)
                .weight(600)
                .color(Color::rgba(148, 163, 184, 0.30))
                .text_align(TextAlign::Right)
                .flex_shrink(0.0),
        )
        .child(
            ui::rich_line()
                .font_family(FontFamily::Mono)
                .size(font_size)
                .weight(600)
                .tracking_em(-0.02)
                .line_height(line_height)
                .color(COL_IDENT)
                .spans(spans),
        )
}

fn tok_err(text: &str, lit: bool, squiggle_frac: f64) -> RichSpan {
    let mut sp = RichSpan::highlight(text)
        .color(COL_STR_RED)
        .weight(700)
        .radius(12.0)
        .pad(10.0, 4.0)
        .bg(if lit {
            Color::rgba(239, 68, 68, 0.24)
        } else {
            Color::TRANSPARENT
        });
    if lit {
        sp = sp.glow(Color::rgba(239, 68, 68, 0.40), 26.0);
    }
    if squiggle_frac > 0.0 {
        sp = sp
            .underline_svg(build_squiggle_svg(squiggle_frac))
            .underline_height(18.0);
    }
    sp
}

fn tok_amber(text: &str, lit: bool) -> RichSpan {
    let mut sp = RichSpan::highlight(text)
        .color(COL_STR_AMBER)
        .weight(700)
        .radius(12.0)
        .pad(if lit { 14.0 } else { 8.0 }, 2.0)
        .margin_right(if lit { 4.0 } else { 0.0 })
        .bg(if lit {
            Color::rgba(245, 158, 11, 0.22)
        } else {
            Color::TRANSPARENT
        });
    if lit {
        sp = sp
            .border(2.5, Color::rgba(251, 191, 36, 0.85))
            .glow(Color::rgba(245, 158, 11, 0.38), 26.0);
    }
    sp
}

fn tok_green(text: &str, lit: bool) -> RichSpan {
    let mut sp = RichSpan::highlight(text)
        .color(if lit { "#A7F3D0" } else { COL_STR })
        .weight(700)
        .radius(12.0)
        .pad(if lit { 14.0 } else { 8.0 }, 2.0)
        .margin_right(if lit { 6.0 } else { 0.0 })
        .bg(if lit {
            Color::rgba(16, 185, 129, 0.22)
        } else {
            Color::TRANSPARENT
        });
    if lit {
        sp = sp
            .border(2.5, Color::rgba(52, 211, 153, 0.88))
            .glow(Color::rgba(16, 185, 129, 0.42), 28.0);
    }
    sp
}

fn inline_badge(label: &str, tone: Tone) -> RichSpan {
    let (bg, border, fg) = match tone {
        Tone::Err => (
            Color::rgba(239, 68, 68, 0.18),
            Color::rgba(251, 113, 133, 0.78),
            "#FECDD3",
        ),
        Tone::Warn => (
            Color::rgba(245, 158, 11, 0.16),
            Color::rgba(251, 191, 36, 0.74),
            "#FDE68A",
        ),
        Tone::Ok => (
            Color::rgba(16, 185, 129, 0.16),
            Color::rgba(52, 211, 153, 0.74),
            "#A7F3D0",
        ),
    };
    RichSpan::badge(label)
        .font_family(FontFamily::Sans)
        .size(26.0)
        .weight(800)
        .tracking_em(0.03)
        .color(fg)
        .bg(bg)
        .border(1.5, border)
        .radius(999.0)
        .pad(20.0, 8.0)
        .margin_left(20.0)
}

fn terminal_drawer(
    tone: Tone,
    kicker: &str,
    level: &str,
    msg_spans: Vec<RichSpan>,
    status_icon: &str,
    status_text: &str,
) -> UiNode {
    let (border_col, glow_col, glow_blur, kicker_col, lvl_bg, lvl_border, lvl_fg, pill_bg, pill_fg) =
        match tone {
            Tone::Err => (
                Color::rgba(251, 113, 133, 0.50),
                Color::rgba(239, 68, 68, 0.22),
                46.0,
                "#FDA4AF",
                Color::rgba(239, 68, 68, 0.20),
                Color::rgba(251, 113, 133, 0.48),
                "#FDA4AF",
                "#EF4444",
                "#FFFFFF",
            ),
            Tone::Warn => (
                Color::rgba(251, 191, 36, 0.46),
                Color::rgba(245, 158, 11, 0.18),
                42.0,
                "#FDE68A",
                Color::rgba(245, 158, 11, 0.18),
                Color::rgba(251, 191, 36, 0.45),
                "#FDE68A",
                "#F59E0B",
                "#1C1917",
            ),
            Tone::Ok => (
                Color::rgba(52, 211, 153, 0.44),
                Color::rgba(16, 185, 129, 0.18),
                42.0,
                "#6EE7B7",
                Color::rgba(16, 185, 129, 0.18),
                Color::rgba(52, 211, 153, 0.45),
                "#6EE7B7",
                "#10B981",
                "#022C22",
            ),
        };

    ui::col()
        .height(192.0)
        .margin_trbl(0.0, 72.0, 24.0, 72.0)
        .padding_xy(36.0, 24.0)
        .radius(22.0)
        .bg(Color::rgba(4, 6, 10, 0.95))
        .border(1.5, border_col)
        .shadow(0.0, 0.0, glow_blur, glow_col)
        .justify(Justify::SpaceBetween)
        .flex_shrink(0.0)
        .child(
            ui::mono(kicker)
                .size(28.0)
                .weight(800)
                .tracking_em(0.07)
                .color(kicker_col),
        )
        .child(
            ui::row()
                .justify(Justify::SpaceBetween)
                .align(Align::Center)
                .gap(24.0)
                .child(
                    ui::row()
                        .align(Align::Center)
                        .gap(16.0)
                        .flex_shrink(0.0)
                        .child(
                            ui::row()
                                .center()
                                .padding_xy(15.0, 7.0)
                                .radius(10.0)
                                .bg(lvl_bg)
                                .border(1.5, lvl_border)
                                .flex_shrink(0.0)
                                .child(ui::mono(level).size(27.0).weight(800).color(lvl_fg)),
                        )
                        .child(
                            ui::rich_line()
                                .font_family(FontFamily::Mono)
                                .size(38.0)
                                .weight(600)
                                .tracking_em(0.0)
                                .line_height(1.2)
                                .color("#F8FAFC")
                                .spans(msg_spans),
                        ),
                )
                .child(
                    ui::row()
                        .center()
                        .gap(13.0)
                        .padding_xy(26.0, 13.0)
                        .radius(999.0)
                        .bg(pill_bg)
                        .flex_shrink(0.0)
                        .child(
                            ui::text(status_icon)
                                .size(26.0)
                                .weight(800)
                                .color(pill_fg),
                        )
                        .child(
                            ui::text(status_text)
                                .size(26.0)
                                .weight(800)
                                .tracking_em(0.04)
                                .color(pill_fg),
                        ),
                ),
        )
}

fn build_ide_ui(t: f64) -> UiNode {
    let act: u8 = if t < 9.75 {
        1
    } else if t < 18.25 {
        2
    } else if t < 24.00 {
        3
    } else {
        4
    };

    let (gem_color, phase_tag, phase_tone) = match act {
        1 => ("#FB7185", "SEMVER TRAP", Tone::Err),
        2 => ("#FBBF24", "AI INVERSION", Tone::Warn),
        3 => ("#34D399", "DATEVER", Tone::Ok),
        _ => ("#34D399", "AGENT SKILL", Tone::Ok),
    };

    let (ws_top, ws_gap) = if act >= 3 {
        (52.0, 38.0)
    } else {
        (38.0, 28.0)
    };

    let mut workspace = ui::col()
        .flex_grow(1.0)
        .justify(Justify::Start)
        .padding_trbl(ws_top, 0.0, 0.0, 0.0)
        .gap(ws_gap);

    let mut editor = ui::col()
        .justify(Justify::Start)
        .padding_trbl(12.0, 66.0, 4.0, 66.0);

    let terminal: Option<UiNode> = match act {
        1 => {
            // Shot 1 (2.25 - 9.75s): Nokogiri v1.19 stuck on libxml2 v2.13 + 2yr CSS parser rewrite held
            let squig_frac = if t >= 2.80 {
                ease_out_cubic((t - 2.80) / 0.60)
            } else {
                0.0
            };
            let css_focus = t >= 5.75;
            let term_hit = t >= 7.35;
            let top_dim = css_focus && !term_hit;
            let css_dim = !css_focus;

            let mut line2_spans = vec![
                RichSpan::colored("libxml2", COL_IDENT),
                RichSpan::colored(" = ", COL_PUNC),
                tok_err("\"v2.13\"", squig_frac > 0.0, squig_frac),
                RichSpan::colored(" # latest: v2.15", COL_CM).weight(600),
            ];
            if squig_frac > 0.35 && !css_focus {
                line2_spans.push(inline_badge("2 MINORS BEHIND", Tone::Err));
            }

            let mut line4_spans = vec![
                RichSpan::colored("css_parser", COL_IDENT),
                RichSpan::colored(" = ", COL_PUNC),
                tok_amber(":legacy", css_focus),
                RichSpan::colored(" # 2yr rewrite", COL_CM).weight(600),
            ];
            if css_focus {
                line4_spans.push(inline_badge("HELD BY SEMVER", Tone::Warn));
            }

            editor = editor
                .child(code_line(
                    "1",
                    48.0,
                    1.48,
                    top_dim,
                    vec![
                        RichSpan::colored("gem", COL_KW).weight(700),
                        RichSpan::text(" "),
                        RichSpan::colored("\"nokogiri\"", COL_STR).weight(700),
                        RichSpan::colored(", ", COL_PUNC),
                        RichSpan::colored("\"v1.19\"", COL_STR_AMBER).weight(700),
                    ],
                ))
                .child(code_line("2", 48.0, 1.48, top_dim, line2_spans))
                .child(ui::box_().height(18.0))
                .child(code_line("4", 48.0, 1.48, css_dim, line4_spans));

            term_hit.then(|| {
                terminal_drawer(
                    Tone::Err,
                    "SEMVER · RELEASES STALLED",
                    "HELD",
                    vec![
                        RichSpan::text("libxml2 "),
                        RichSpan::colored("v2.15", "#FB7185").weight(800),
                        RichSpan::text(" + 2yr CSS rewrite"),
                    ],
                    "\u{2715}",
                    "BLOCKED AS BREAKING",
                )
            })
        }
        2 => {
            // Shot 2 (9.75 - 18.25s): All 3 SemVer cost assumptions inverted in the Age of AI
            let step = if t < 12.15 {
                1
            } else if t < 14.45 {
                2
            } else if t < 16.25 {
                3
            } else {
                4
            };
            let d1 = step == 2 || step == 3;
            let d2 = step == 1 || step == 3;
            let d3 = step < 3;
            let term_hit = t >= 16.25;

            editor = editor
                .child(code_line(
                    "1",
                    48.0,
                    1.48,
                    d1,
                    vec![
                        RichSpan::colored("delay_upgrade", COL_IDENT),
                        RichSpan::colored(" : ", COL_PUNC),
                        RichSpan::colored("Low", COL_CM).weight(600),
                        RichSpan::colored(" \u{2192} ", COL_ARROW).weight(700),
                        tok_err("Existential", step == 1 || step == 4, 0.0),
                        inline_badge("DAILY 0-DAYS", Tone::Err),
                    ],
                ))
                .child(ui::box_().height(18.0))
                .child(code_line(
                    "2",
                    48.0,
                    1.48,
                    d2,
                    vec![
                        RichSpan::colored("upgrade_apps ", COL_IDENT),
                        RichSpan::colored(" : ", COL_PUNC),
                        RichSpan::colored("High", COL_CM).weight(600),
                        RichSpan::colored(" \u{2192} ", COL_ARROW).weight(700),
                        tok_green("Cheap", step == 2 || step == 4),
                        inline_badge("AI AGENTS", Tone::Ok),
                    ],
                ))
                .child(ui::box_().height(18.0))
                .child(code_line(
                    "3",
                    48.0,
                    1.48,
                    d3,
                    vec![
                        RichSpan::colored("backport_cost", COL_IDENT),
                        RichSpan::colored(" : ", COL_PUNC),
                        RichSpan::colored("Low", COL_CM).weight(600),
                        RichSpan::colored(" \u{2192} ", COL_ARROW).weight(700),
                        tok_amber("Exploded", step == 3 || step == 4),
                        inline_badge("CVE FLOOD", Tone::Warn),
                    ],
                ));

            term_hit.then(|| {
                terminal_drawer(
                    Tone::Warn,
                    "COST MODEL · AGE OF AI (2026)",
                    "AUDIT",
                    vec![
                        RichSpan::colored("MAJOR.MINOR.PATCH", "#FBBF24").weight(800),
                        RichSpan::text(" broken"),
                    ],
                    "\u{2715}",
                    "3 ASSUMPTIONS INVERTED",
                )
            })
        }
        3 => {
            // Shot 3 (18.25 - 24.00s): Monotonic Versioning (DateVer) on main
            let ver_lit = t >= 20.10;
            let term_hit = t >= 21.25;

            let mut line1_spans = vec![
                RichSpan::colored("version", COL_IDENT),
                RichSpan::colored(" = ", COL_PUNC),
                tok_green("\"v2026.12.31\"", ver_lit),
            ];
            if ver_lit {
                line1_spans.push(inline_badge("DATEVER", Tone::Ok));
            }

            editor = editor
                .child(code_line("1", 56.0, 1.52, false, line1_spans))
                .child(ui::box_().height(26.0))
                .child(code_line(
                    "2",
                    52.0,
                    1.50,
                    ver_lit && !term_hit,
                    vec![
                        RichSpan::colored("ship_on", COL_KW).weight(700),
                        RichSpan::text(" "),
                        RichSpan::colored(":main", COL_TY).weight(700),
                        RichSpan::colored(", ", COL_PUNC),
                        RichSpan::colored("backports", COL_IDENT),
                        RichSpan::colored(": ", COL_PUNC),
                        RichSpan::colored("false", COL_KW).weight(700),
                    ],
                ));

            term_hit.then(|| {
                terminal_drawer(
                    Tone::Ok,
                    "NOKOGIRI · SQLITE3 · LOOFAH · MECHANIZE",
                    "MAIN",
                    vec![
                        RichSpan::text("release "),
                        RichSpan::colored("v2026.12.31", "#34D399").weight(800),
                        RichSpan::text(" shipped"),
                    ],
                    "\u{2713}",
                    "ZERO BACKPORTS",
                )
            })
        }
        _ => {
            // Shot 4 (24.00 - 29.50s): Agent-facing release notes + rails-forensics-CVE-2026-66066
            let skill_lit = t >= 24.85;
            let term_hit = t >= 26.75;

            editor = editor
                .child(code_line(
                    "1",
                    52.0,
                    1.50,
                    false,
                    vec![
                        RichSpan::colored("skill", COL_KW).weight(700),
                        RichSpan::text(" "),
                        tok_green("\"rails-forensics-CVE-2026-66066\"", skill_lit),
                    ],
                ))
                .child(ui::box_().height(26.0))
                .child(code_line(
                    "2",
                    52.0,
                    1.50,
                    skill_lit && !term_hit,
                    vec![
                        RichSpan::colored("agent", COL_IDENT),
                        RichSpan::colored(".", COL_PUNC),
                        RichSpan::colored("audit", COL_MAC).weight(700),
                        RichSpan::colored("(", COL_PUNC),
                        RichSpan::colored("app", COL_IDENT),
                        RichSpan::colored(")", COL_PUNC),
                        RichSpan::colored(" # check CVE + exploit trace", COL_CM).weight(600),
                    ],
                ));

            term_hit.then(|| {
                terminal_drawer(
                    Tone::Ok,
                    "AGENT RELEASE NOTES · FORENSICS",
                    "AGENT",
                    vec![
                        RichSpan::colored("CVE-2026-66066", "#34D399").weight(800),
                        RichSpan::text(" audited"),
                    ],
                    "\u{2713}",
                    "VULN & EXPLOIT CHECK",
                )
            })
        }
    };

    workspace = workspace.child(editor);
    if let Some(term) = terminal {
        workspace = workspace.child(term);
    }

    let topbar = ui::row()
        .height(108.0)
        .padding_xy(38.0, 0.0)
        .bg(Color::rgba(15, 17, 24, 0.92))
        .border_bottom(1.5, Color::rgba(255, 255, 255, 0.08))
        .justify(Justify::SpaceBetween)
        .align(Align::Center)
        .flex_shrink(0.0)
        .child(
            ui::row()
                .align(Align::Center)
                .gap(8.0)
                .padding(7.0)
                .radius(18.0)
                .bg(Color::rgba(255, 255, 255, 0.04))
                .border(1.5, Color::rgba(255, 255, 255, 0.09))
                .child(seg_tab("semver.lock", act == 1, Tone::Err))
                .child(seg_tab("ai-shift.md", act == 2, Tone::Warn))
                .child(seg_tab("datever.rb", act == 3, Tone::Ok))
                .child(seg_tab("skill.md", act == 4, Tone::Ok)),
        )
        .child(
            ui::row()
                .align(Align::Center)
                .gap(16.0)
                .child(
                    ui::row()
                        .align(Align::Center)
                        .gap(10.0)
                        .padding_trbl(9.0, 18.0, 9.0, 14.0)
                        .radius(999.0)
                        .bg(Color::rgba(255, 255, 255, 0.07))
                        .border(1.0, Color::rgba(255, 255, 255, 0.14))
                        .flex_shrink(0.0)
                        .child(ui::svg(build_gem_svg(gem_color, 26), 26.0, 26.0))
                        .child(
                            ui::text("NOKOGIRI")
                                .size(22.0)
                                .weight(800)
                                .tracking_em(0.09)
                                .color("#F8FAFC"),
                        ),
                )
                .child(phase_tag_node(phase_tag, phase_tone)),
        );

    ui::stack()
        .full_size()
        .bg("#08090D")
        .radius(30.0)
        .border(1.5, Color::rgba(255, 255, 255, 0.11))
        .clip(true)
        .child(ui::col().full_size().bg_radial_auras(act_auras(act)))
        .child(ui::col().full_size().child(topbar).child(workspace))
}

fn build_outro_dead_ui() -> UiNode {
    ui::col()
        .full_size()
        .center()
        .gap(26.0)
        .child(
            ui::mono("MAJOR.MINOR.PATCH")
                .size(38.0)
                .weight(700)
                .tracking_em(0.14)
                .color("#FB7185")
                .strikethrough("#EF4444", 4.5),
        )
        .child(
            ui::text("Semantic Versioning is dead.")
                .size(72.0)
                .weight(600)
                .tracking_em(-0.025)
                .line_height(1.14)
                .color("#F8FAFC"),
        )
}

fn build_outro_live_ui() -> UiNode {
    ui::col()
        .full_size()
        .center()
        .gap(26.0)
        .child(
            ui::text("Long live Monotonic Versioning.")
                .size(72.0)
                .weight(600)
                .tracking_em(-0.025)
                .line_height(1.14)
                .color("#F8FAFC"),
        )
        .child(
            ui::rich_line()
                .font_family(FontFamily::Mono)
                .size(36.0)
                .weight(700)
                .tracking_em(0.09)
                .line_height(1.2)
                .color("#94A3B8")
                .span(RichSpan::colored("v2026.12.31", "#34D399").weight(700))
                .span(RichSpan::text(" · mike.daless.io")),
        )
}

pub fn scene(s: &mut Stage) {
    let look = MacroScreenLook::new()
        .mix(1.0)
        .glitch(0.0)
        .ambient_tear(0.11)
        .glitch_rgb_split(0.95)
        .bloom(0.52, 0.48, 1.30)
        .anamorphic_streak(0.24)
        .chromatic_aberration(0.40)
        .vignette(0.78)
        .grain(0.038)
        .halation_tint(Color::from_hex("#FB7185"));

    *s = std::mem::take(s)
        .size(1920, 1080)
        .fps(60.0)
        .duration_sec(34.0)
        .bg("#000000")
        .set_look(look.clone());

    let focus_beacon = Node3D::group()
        .id("focus-beacon")
        .pos(18.0, -12.0, 0.0);

    // Physical cinema-lens iris config: Analytical Multi-Scale 6-blade subtle anamorphic oval
    s.camera.set_bokeh(
        CameraBokeh::default()
            .blades(6)
            .curvature(0.22)
            .rotation(16.0)
            .anamorphic(1.22)
            .cats_eye(0.44)
            .rim(0.38)
            .highlights(1.82, 0.54)
            .chromatic(0.24)
            .max_radius(86.0)
            .scale(1.24),
    );

    // Subtle deep-background BokehField3D strictly far behind IDE & HUD (z: -1080..-840, renderOrder: 1)
    let bg_bokeh = BokehField3D::new(BokehField3DOptions {
        id: "bg-bokeh".into(),
        layout: BokehFieldLayout::Orbital,
        slices: 4,
        points_per_slice: 7,
        z_min: -1080.0,
        z_max: -840.0,
        colors: Some(vec![
            Color::from_hex("#FB7185"),
            Color::from_hex("#F59E0B"),
            Color::from_hex("#34D399"),
            Color::from_hex("#38BDF8"),
        ]),
        emissive: 2.2,
        speed: 0.45,
        seed: 19,
        ..Default::default()
    })
    .hidden();

    // Deep background out-of-focus 3D TelemetryConsole3D cluster (all z <= -640, zero IDE occlusion)
    let hud_group = Node3D::group().id("semver-hud").hidden();
    let telemetry_lines: Vec<String> = SEMVER_TELEMETRY_LINES
        .iter()
        .map(|l| (*l).to_string())
        .collect();
    let console_specs: [(f64, f64, f64, f64, f64, f64, f64, TelemetryAlign, &str, i32); 6] = [
        (-1020.0, 585.0, -720.0, 16.0, -4.0, 460.0, 215.0, TelemetryAlign::Left, "NOKOGIRI // LIBXML2", 2),
        (1015.0, -565.0, -800.0, -18.0, 5.0, 470.0, 220.0, TelemetryAlign::Right, "CVE // ZERO_DAY_FEED", 2),
        (1050.0, 555.0, -665.0, -14.0, -5.0, 430.0, 195.0, TelemetryAlign::Right, "SEMVER // BACKPORT_Q", 3),
        (-1035.0, -575.0, -755.0, 15.0, 4.0, 440.0, 200.0, TelemetryAlign::Left, "CSS // PARSER_HOLD", 3),
        (-1260.0, -40.0, -640.0, 22.0, 2.0, 360.0, 175.0, TelemetryAlign::Left, "DATEVER // MAIN_REL", 2),
        (1260.0, 45.0, -660.0, -22.0, -3.0, 360.0, 175.0, TelemetryAlign::Right, "AGENT // FORENSICS", 2),
    ];

    let mut hud_consoles = Vec::with_capacity(console_specs.len());
    for (i, sp) in console_specs.iter().enumerate() {
        let console = TelemetryConsole3D::new(TelemetryConsole3DOptions {
            lines: Some(telemetry_lines.clone()),
            header: Some(sp.8.to_string()),
            accent_color: Color::from_hex("#EF4444"),
            align: sp.7,
            seed: i as i32 + 11,
            width: sp.5,
            height: sp.6,
            emissive: 1.12,
            ..Default::default()
        })
        .id(format!("semver-hud-{i}"))
        .pos(sp.0, sp.1, sp.2)
        .rot(sp.4, sp.3, 0.0)
        .opacity(0.48)
        .render_order(sp.9);
        hud_group.add(&console);
        hud_consoles.push(console);
    }

    // Shot 0: Extreme macro OLED cursor pull-back
    let intro_cursor = MacroCursor::new(MacroCursorOptions {
        width: 380.0,
        height: 380.0,
        fill_opacity: 0.08,
        oled_matrix: true,
        oled_pitch: 6.2,
        oled_intensity: 0.98,
        emissive: 0.36,
        bloom_boost: 0.44,
        ..Default::default()
    })
    .id("intro-cursor")
    .pos(0.0, 0.0, 0.0)
    .rot(22.0, -40.0, -46.0)
    .opacity(1.0);

    // Main Dark OLED IDE Plane (Shots 1 - 4, z = 0, renderOrder = 10)
    let ide_panel = UiCard::dynamic(build_ide_ui)
        .id("dark-ide")
        .size(1760.0, 820.0)
        .pos(0.0, 0.0, 0.0)
        .hidden()
        .dpr(2.0)
        .cast_shadow(false)
        .render_order(10)
        .oled(0.56, 2.5);

    // Shot 5a: Pure-black centered "Semantic Versioning is dead."
    let outro_dead = UiCard::new(build_outro_dead_ui())
        .id("outro-dead")
        .size(1500.0, 420.0)
        .pos(0.0, 0.0, 0.0)
        .hidden()
        .dpr(2.0)
        .emissive(0.20)
        .bloom_boost(0.22)
        .cast_shadow(false)
        .render_order(20);

    // Shot 5b: Pure-black centered closing thesis
    let outro_live = UiCard::new(build_outro_live_ui())
        .id("outro-live")
        .size(1560.0, 420.0)
        .pos(0.0, 0.0, 0.0)
        .hidden()
        .dpr(2.0)
        .emissive(0.18)
        .bloom_boost(0.20)
        .cast_shadow(false)
        .render_order(20);

    s.add(focus_beacon.clone());
    s.add(bg_bokeh.clone());
    s.add(intro_cursor.clone());
    s.add(hud_group.clone());
    s.add(ide_panel.clone());
    s.add(outro_dead.clone());
    s.add(outro_live.clone());

    // Initial extreme-macro optical setup for Shot 0
    s.camera
        .set_fov(38.0)
        .set_pos(76.0, -24.0, 275.0)
        .set_target(26.0, -8.0, 0.0)
        .set_roll(-8.0)
        .set_aperture(2.35)
        .focus_on_node(&focus_beacon);
    s.camera.bokeh_curvature.set_initial(0.22);

    let cam = s.camera.clone();
    let shift_hud_accent = |g: &mut ActBuilder, hex: &str, tw: Tween| {
        let col = Color::from_hex(hex);
        for c in &hud_consoles {
            g.run(c.accent_color.to(col, tw));
        }
    };

    s.act(|a| {
        // ================= SHOT 0 (0.00 - 2.25s): Extreme Macro OLED Cursor Pull-Back =================
        a.at(0.0, |g| {
            g.run(cam.position.to(Vec3::new(-10.0, 6.0, 680.0), 1.85_f64.s().in_out_cubic()));
            g.run(cam.target.to(Vec3::new(0.0, 0.0, 0.0), 1.75_f64.s().out_cubic()));
            g.run(cam.roll.to(-2.0, 1.75_f64.s().out_cubic()));
            g.run(cam.aperture.to(0.42, 1.70_f64.s().out_cubic()));
            g.run(focus_beacon.position.to(Vec3::new(0.0, 0.0, 0.0), 1.60_f64.s().out_cubic()));
            g.run(intro_cursor.rot_y.to(-8.0, 1.85_f64.s().out_cubic()));
            g.run(intro_cursor.rot_x.to(6.0, 1.85_f64.s().out_cubic()));
            g.run(intro_cursor.rot_z.to(-10.0, 1.85_f64.s().out_cubic()));
            g.run(intro_cursor.fill_opacity.to(0.95, 1.65_f64.s().in_out_cubic()));
        });
        a.at_action(1.85, intro_cursor.click_dip(0.08, 0.14));
        // Heavy horizontal chromatic glitch whip into Shot 1
        a.at_action(2.05, look.pulse_glitch(1.0, 0.08, 0.08, 0.24));

        // ================= SHOT 1 (2.25 - 9.75s): semver.lock — Nokogiri v1.19 Stuck =================
        a.at(2.20, |g| {
            g.run(intro_cursor.opacity.snap(0.0));
            g.run(intro_cursor.visible.snap(false));
            g.run(bg_bokeh.visible.snap(true));
            g.run(bg_bokeh.opacity.snap(0.32));
            g.run(hud_group.visible.snap(true));
            g.run(hud_group.opacity.snap(1.0));
            shift_hud_accent(g, "#EF4444", Tween::instant());
            g.run(ide_panel.visible.snap(true));
            g.run(ide_panel.opacity.snap(1.0));
            g.run(cam.fov.snap(38.0));
            g.run(cam.position.snap(Vec3::new(-310.0, 92.0, 1730.0)));
            g.run(cam.target.snap(Vec3::new(-18.0, 16.0, 0.0)));
            g.run(cam.roll.snap(-3.1));
            g.run(cam.aperture.snap(0.62));
            g.run(cam.bokeh_curvature.snap(0.22));
            g.run(focus_beacon.position.snap(Vec3::new(-35.0, 85.0, 0.0)));
        });
        a.at(2.22, |g| {
            g.run(cam.position.to(Vec3::new(-15.0, 22.0, 1555.0), 7.35_f64.s().linear()));
            g.run(cam.target.to(Vec3::new(12.0, -16.0, 0.0), 7.35_f64.s().linear()));
            g.run(cam.roll.to(-0.8, 7.35_f64.s().linear()));
            g.run(focus_beacon.position.to(Vec3::new(12.0, -28.0, 0.0), 7.20_f64.s().linear()));
        });
        a.at_action(5.72, look.pulse_glitch(0.22, 0.04, 0.02, 0.12));
        a.at_action(7.32, look.pulse_glitch(0.42, 0.05, 0.03, 0.16));
        a.at_action(9.52, look.pulse_glitch(0.94, 0.08, 0.08, 0.24));

        // ================= SHOT 2 (9.75 - 18.25s): ai-shift.md — 3 Cost Assumptions Inverted =================
        a.at(9.70, |g| {
            g.run(cam.position.snap(Vec3::new(300.0, -14.0, 1735.0)));
            g.run(cam.target.snap(Vec3::new(10.0, -4.0, 0.0)));
            g.run(cam.roll.snap(2.9));
            g.run(cam.aperture.snap(0.62));
            g.run(cam.bokeh_curvature.to(0.42, 0.4_f64.s()));
            g.run(focus_beacon.position.snap(Vec3::new(0.0, 22.0, 0.0)));
            g.run(look.halation_tint.to(Color::from_hex("#FBBF24"), 0.22_f64.s()));
            shift_hud_accent(g, "#F59E0B", 0.22_f64.s());
        });
        a.at(9.72, |g| {
            g.run(cam.position.to(Vec3::new(-15.0, -42.0, 1560.0), 8.35_f64.s().linear()));
            g.run(cam.target.to(Vec3::new(-8.0, -26.0, 0.0), 8.35_f64.s().linear()));
            g.run(cam.roll.to(0.7, 8.35_f64.s().linear()));
            g.run(focus_beacon.position.to(Vec3::new(0.0, -38.0, 0.0), 8.20_f64.s().linear()));
        });
        a.at_action(12.12, look.pulse_glitch(0.18, 0.04, 0.02, 0.10));
        a.at_action(14.42, look.pulse_glitch(0.18, 0.04, 0.02, 0.10));
        a.at_action(16.22, look.pulse_glitch(0.38, 0.05, 0.03, 0.15));
        a.at_action(18.02, look.pulse_glitch(0.96, 0.08, 0.08, 0.24));

        // ================= SHOT 3 (18.25 - 24.00s): datever.rb — Tab Macro Swoop + Monotonic v2026.12.31 =================
        a.at(18.20, |g| {
            g.run(cam.position.snap(Vec3::new(-235.0, 385.0, 560.0)));
            g.run(cam.target.snap(Vec3::new(-145.0, 345.0, 0.0)));
            g.run(cam.roll.snap(-5.8));
            g.run(cam.aperture.snap(1.15));
            g.run(cam.bokeh_curvature.to(0.18, 0.3_f64.s()));
            g.run(focus_beacon.position.snap(Vec3::new(-145.0, 345.0, 0.0)));
            g.run(look.halation_tint.to(Color::from_hex("#6EE7B7"), 0.22_f64.s()));
            shift_hud_accent(g, "#10B981", 0.22_f64.s());
        });
        a.at(18.22, |g| {
            g.run(cam.position.to(Vec3::new(-195.0, 378.0, 590.0), 0.62_f64.s().linear()));
            g.run(cam.target.to(Vec3::new(-120.0, 345.0, 0.0), 0.62_f64.s().linear()));
        });
        a.at(18.85, |g| {
            g.run(cam.position.to(Vec3::new(-255.0, -8.0, 1690.0), 1.45_f64.s().gentle()));
            g.run(cam.target.to(Vec3::new(-6.0, -20.0, 0.0), 1.45_f64.s().gentle()));
            g.run(cam.roll.to(-2.4, 1.45_f64.s().gentle()));
            g.run(cam.aperture.to(0.60, 1.35_f64.s().out_cubic()));
            g.run(focus_beacon.position.to(Vec3::new(0.0, -28.0, 0.0), 1.35_f64.s().out_cubic()));
        });
        a.at(20.30, |g| {
            g.run(cam.position.to(Vec3::new(-55.0, -32.0, 1560.0), 3.55_f64.s().linear()));
            g.run(cam.target.to(Vec3::new(8.0, -38.0, 0.0), 3.55_f64.s().linear()));
            g.run(cam.roll.to(-0.8, 3.55_f64.s().linear()));
            g.run(focus_beacon.position.to(Vec3::new(0.0, -48.0, 0.0), 3.40_f64.s().linear()));
        });
        a.at_action(21.22, look.pulse_glitch(0.36, 0.05, 0.03, 0.15));
        a.at_action(23.78, look.pulse_glitch(0.98, 0.08, 0.08, 0.24));

        // ================= SHOT 4 (24.00 - 29.50s): skill.md — Agent-Facing Release Notes & Forensics =================
        a.at(23.95, |g| {
            g.run(cam.position.snap(Vec3::new(255.0, 18.0, 1720.0)));
            g.run(cam.target.snap(Vec3::new(6.0, -8.0, 0.0)));
            g.run(cam.roll.snap(2.6));
            g.run(cam.aperture.snap(0.60));
            g.run(cam.bokeh_curvature.to(0.32, 0.35_f64.s()));
            g.run(focus_beacon.position.snap(Vec3::new(0.0, 30.0, 0.0)));
            g.run(look.halation_tint.to(Color::from_hex("#38BDF8"), 0.25_f64.s()));
            shift_hud_accent(g, "#10B981", 0.25_f64.s());
        });
        a.at(23.98, |g| {
            g.run(cam.position.to(Vec3::new(15.0, -28.0, 1560.0), 5.35_f64.s().linear()));
            g.run(cam.target.to(Vec3::new(-8.0, -26.0, 0.0), 5.35_f64.s().linear()));
            g.run(cam.roll.to(0.8, 5.35_f64.s().linear()));
            g.run(focus_beacon.position.to(Vec3::new(0.0, -42.0, 0.0), 5.10_f64.s().linear()));
        });
        a.at_action(26.72, look.pulse_glitch(0.38, 0.05, 0.03, 0.16));
        a.at(29.26, |g| {
            g.run(look.halation_tint.to(Color::from_hex("#60A5FA"), 0.14_f64.s()));
            g.run(look.pulse_glitch(1.0, 0.10, 0.12, 0.24));
        });

        // ================= SHOT 5 (29.50 - 34.00s): Pure-Black Finale =================
        a.at(29.46, |g| {
            g.run(bg_bokeh.opacity.snap(0.0));
            g.run(bg_bokeh.visible.snap(false));
            g.run(hud_group.opacity.snap(0.0));
            g.run(hud_group.visible.snap(false));
            g.run(ide_panel.opacity.snap(0.0));
            g.run(ide_panel.visible.snap(false));
            // Reset camera flat & razor-clean on pure #000000 void
            g.run(cam.fov.snap(45.0));
            g.run(cam.position.snap(Vec3::new(0.0, 0.0, 1303.62)));
            g.run(cam.target.snap(Vec3::new(0.0, 0.0, 0.0)));
            g.run(cam.roll.snap(0.0));
            g.run(cam.aperture.snap(0.0));
            g.run(focus_beacon.position.snap(Vec3::new(0.0, 0.0, 0.0)));
            g.run(look.ambient_tear.to(0.0, 0.08_f64.s()));
            g.run(look.vignette.to(0.14, 0.08_f64.s()));
            g.run(look.grain.to(0.022, 0.08_f64.s()));
            g.run(look.chromatic_aberration.to(0.08, 0.08_f64.s()));
            g.run(look.anamorphic_streak.to(0.06, 0.08_f64.s()));
            g.run(look.bloom_intensity.to(0.24, 0.08_f64.s()));
            // Reveal "Semantic Versioning is dead."
            g.run(outro_dead.visible.snap(true));
            g.run(outro_dead.opacity.from_to(0.0, 1.0, 0.16_f64.s().out_cubic()));
            g.run(outro_dead.scale.from_to(0.94, 1.03, 1.92_f64.s().linear()));
        });
        // Signature horizontal chromatic glitch burst flipping to Monotonic Versioning thesis
        a.at(31.26, |g| {
            g.run(look.halation_tint.to(Color::from_hex("#34D399"), 0.06_f64.s()));
            g.run(look.pulse_glitch(0.92, 0.06, 0.06, 0.20));
        });
        a.at(31.40, |g| {
            g.run(outro_dead.opacity.snap(0.0));
            g.run(outro_dead.visible.snap(false));
            g.run(outro_live.visible.snap(true));
            g.run(outro_live.opacity.to(1.0, 0.06_f64.s()));
            g.run(outro_live.scale.from_to(0.95, 1.03, 2.55_f64.s().linear()));
        });
        // Gentle cinema fade to pure black at the very end
        a.at_action(33.52, outro_live.opacity.to(0.0, 0.46_f64.s().in_out_cubic()));
        a.at_action(33.99, outro_live.opacity.to(0.0, 0.01_f64.s()));
    });
}

fn main() -> anyhow::Result<()> {
    bebou_motion::run_scene("semver-is-dead-macro", scene)
}
