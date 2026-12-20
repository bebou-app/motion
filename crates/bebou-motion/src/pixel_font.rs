//! Built-in bold 7-row SNES/Arcade RPG bitmap pixel font (`fontFamily = "pixel"`).
//! Zero external font requests, 100% deterministic across platforms, with crisp proportional
//! glyph widths and classic 1-pixel RPG drop shadow.

use crate::canvas::{Canvas2D, TextAlign, TextBaseline};
use crate::math::Color;

fn glyph_for(ch: char) -> &'static [&'static str] {
    lookup_glyph(ch.to_ascii_uppercase())
        .or_else(|| lookup_glyph(ch))
        .unwrap_or(GLYPH_SPACE)
}

const GLYPH_SPACE: &[&str] = &[
    "....",
    "....",
    "....",
    "....",
    "....",
    "....",
    "....",
];

/// Exact 56-glyph table ported verbatim from `src/pixelFont.ts`.
fn lookup_glyph(ch: char) -> Option<&'static [&'static str]> {
    Some(match ch {
        'A' => &[
            "..###..",
            ".##.##.",
            "##...##",
            "#######",
            "##...##",
            "##...##",
            "##...##",
        ],
        'B' => &[
            "######.",
            "##...##",
            "##...##",
            "######.",
            "##...##",
            "##...##",
            "######.",
        ],
        'C' => &[
            ".#####.",
            "##...##",
            "##.....",
            "##.....",
            "##.....",
            "##...##",
            ".#####.",
        ],
        'D' => &[
            "#####..",
            "##..##.",
            "##...##",
            "##...##",
            "##...##",
            "##..##.",
            "#####..",
        ],
        'E' => &[
            "#######",
            "##.....",
            "##.....",
            "#####..",
            "##.....",
            "##.....",
            "#######",
        ],
        'F' => &[
            "#######",
            "##.....",
            "##.....",
            "#####..",
            "##.....",
            "##.....",
            "##.....",
        ],
        'G' => &[
            ".#####.",
            "##...##",
            "##.....",
            "##..###",
            "##...##",
            "##...##",
            ".#####.",
        ],
        'H' => &[
            "##...##",
            "##...##",
            "##...##",
            "#######",
            "##...##",
            "##...##",
            "##...##",
        ],
        'I' => &[
            "####",
            ".##.",
            ".##.",
            ".##.",
            ".##.",
            ".##.",
            "####",
        ],
        'J' => &[
            "..#####",
            "....##.",
            "....##.",
            "....##.",
            "##..##.",
            "##..##.",
            ".####..",
        ],
        'K' => &[
            "##...##",
            "##..##.",
            "##.##..",
            "####...",
            "##.##..",
            "##..##.",
            "##...##",
        ],
        'L' => &[
            "##....",
            "##....",
            "##....",
            "##....",
            "##....",
            "##....",
            "######",
        ],
        'M' => &[
            "##...##",
            "###.###",
            "#######",
            "##.#.##",
            "##...##",
            "##...##",
            "##...##",
        ],
        'N' => &[
            "##...##",
            "###..##",
            "####.##",
            "##.####",
            "##..###",
            "##...##",
            "##...##",
        ],
        'O' => &[
            ".#####.",
            "##...##",
            "##...##",
            "##...##",
            "##...##",
            "##...##",
            ".#####.",
        ],
        'P' => &[
            "######.",
            "##...##",
            "##...##",
            "######.",
            "##.....",
            "##.....",
            "##.....",
        ],
        'Q' => &[
            ".#####.",
            "##...##",
            "##...##",
            "##...##",
            "##.#.##",
            "##..##.",
            ".####.#",
        ],
        'R' => &[
            "######.",
            "##...##",
            "##...##",
            "######.",
            "##.##..",
            "##..##.",
            "##...##",
        ],
        'S' => &[
            ".#####.",
            "##...##",
            "##.....",
            ".#####.",
            ".....##",
            "##...##",
            ".#####.",
        ],
        'T' => &[
            "######",
            "..##..",
            "..##..",
            "..##..",
            "..##..",
            "..##..",
            "..##..",
        ],
        'U' => &[
            "##...##",
            "##...##",
            "##...##",
            "##...##",
            "##...##",
            "##...##",
            ".#####.",
        ],
        'V' => &[
            "##...##",
            "##...##",
            "##...##",
            "##...##",
            ".##.##.",
            "..###..",
            "...#...",
        ],
        'W' => &[
            "##...##",
            "##...##",
            "##...##",
            "##.#.##",
            "#######",
            "###.###",
            "##...##",
        ],
        'X' => &[
            "##...##",
            ".##.##.",
            "..###..",
            "..###..",
            ".##.##.",
            "##...##",
            "##...##",
        ],
        'Y' => &[
            "##..##",
            "##..##",
            ".####.",
            "..##..",
            "..##..",
            "..##..",
            "..##..",
        ],
        'Z' => &[
            "#######",
            "....##.",
            "...##..",
            "..##...",
            ".##....",
            "##.....",
            "#######",
        ],
        '0' => &[
            ".#####.",
            "##..###",
            "##.###.",
            "####.##",
            "###..##",
            "##...##",
            ".#####.",
        ],
        '1' => &[
            "..###.",
            ".####.",
            "...##.",
            "...##.",
            "...##.",
            "...##.",
            ".#####",
        ],
        '2' => &[
            ".#####.",
            "##...##",
            ".....##",
            "..####.",
            ".##....",
            "##.....",
            "#######",
        ],
        '3' => &[
            ".#####.",
            "##...##",
            ".....##",
            "..####.",
            ".....##",
            "##...##",
            ".#####.",
        ],
        '4' => &[
            "...###.",
            "..####.",
            ".##.##.",
            "##..##.",
            "#######",
            "....##.",
            "....##.",
        ],
        '5' => &[
            "#######",
            "##.....",
            "######.",
            ".....##",
            ".....##",
            "##...##",
            ".#####.",
        ],
        '6' => &[
            ".#####.",
            "##.....",
            "######.",
            "##...##",
            "##...##",
            "##...##",
            ".#####.",
        ],
        '7' => &[
            "#######",
            ".....##",
            "....##.",
            "...##..",
            "..##...",
            "..##...",
            "..##...",
        ],
        '8' => &[
            ".#####.",
            "##...##",
            "##...##",
            ".#####.",
            "##...##",
            "##...##",
            ".#####.",
        ],
        '9' => &[
            ".#####.",
            "##...##",
            "##...##",
            ".######",
            ".....##",
            "##...##",
            ".#####.",
        ],
        ' ' => GLYPH_SPACE,
        '.' => &[
            "..",
            "..",
            "..",
            "..",
            "..",
            "##",
            "##",
        ],
        ',' => &[
            "..",
            "..",
            "..",
            "..",
            "..",
            "##",
            "#.",
        ],
        ':' => &[
            "..",
            "##",
            "##",
            "..",
            "##",
            "##",
            "..",
        ],
        '!' => &[
            "##",
            "##",
            "##",
            "##",
            "..",
            "##",
            "##",
        ],
        '?' => &[
            ".####.",
            "##..##",
            "...##.",
            "..##..",
            "..##..",
            "......",
            "..##..",
        ],
        '-' => &[
            ".....",
            ".....",
            ".....",
            "#####",
            ".....",
            ".....",
            ".....",
        ],
        '+' => &[
            ".....",
            "..#..",
            "..#..",
            "#####",
            "..#..",
            "..#..",
            ".....",
        ],
        '&' => &[
            ".####..",
            "##..##.",
            ".####..",
            "##..##.",
            "##...##",
            "##..##.",
            ".####.#",
        ],
        '·' => &[
            "..",
            "..",
            "##",
            "##",
            "..",
            "..",
            "..",
        ],
        '•' => &[
            "..",
            "..",
            "##",
            "##",
            "..",
            "..",
            "..",
        ],
        '/' => &[
            ".....#",
            "....##",
            "...##.",
            "..##..",
            ".##...",
            "##....",
            "#.....",
        ],
        '=' => &[
            ".....",
            ".....",
            "#####",
            ".....",
            "#####",
            ".....",
            ".....",
        ],
        '"' => &[
            "##.##",
            "##.##",
            ".....",
            ".....",
            ".....",
            ".....",
            ".....",
        ],
        '\'' => &[
            "##",
            "##",
            "..",
            "..",
            "..",
            "..",
            "..",
        ],
        '[' => &[
            "###",
            "##.",
            "##.",
            "##.",
            "##.",
            "##.",
            "###",
        ],
        ']' => &[
            "###",
            ".##",
            ".##",
            ".##",
            ".##",
            ".##",
            "###",
        ],
        '(' => &[
            ".##",
            "##.",
            "##.",
            "##.",
            "##.",
            "##.",
            ".##",
        ],
        ')' => &[
            "##.",
            ".##",
            ".##",
            ".##",
            ".##",
            ".##",
            "##.",
        ],
        '_' => &[
            ".....",
            ".....",
            ".....",
            ".....",
            ".....",
            ".....",
            "#####",
        ],
        _ => return None,
    })
}

/// Measures `(width, height)` of pixel bitmap text in logical pixels.
pub fn measure_pixel_bitmap_text(text: &str, font_size: f32, letter_spacing: f32) -> (f32, f32) {
    if text.is_empty() {
        return (0.0, 0.0);
    }
    let cell = font_size / 7.0;
    let gap = cell + letter_spacing;
    let mut total = 0.0_f32;
    let mut iter = text.chars().peekable();
    while let Some(ch) = iter.next() {
        let g = glyph_for(ch);
        let cols = g.first().map_or(4, |row| row.len());
        total += cols as f32 * cell;
        if iter.peek().is_some() {
            total += gap;
        }
    }
    (total, font_size)
}

/// Renders bold 7-row SNES/Arcade bitmap text with horizontal run-length spans and a
/// classic two-pass drop shadow (`rgba(6, 5, 12, 0.88)` at `max(1.0, cell * 0.85)`).
/// Returns the rendered logical width.
#[allow(clippy::too_many_arguments)]
pub fn draw_pixel_bitmap_text(
    canvas: &mut Canvas2D,
    text: &str,
    x: f32,
    y: f32,
    font_size: f32,
    color: Color,
    align: TextAlign,
    baseline: TextBaseline,
    letter_spacing: f32,
) -> f32 {
    if text.is_empty() || font_size <= 0.0 {
        return 0.0;
    }
    let cell = font_size / 7.0;
    let gap = cell + letter_spacing;
    let (total_w, _) = measure_pixel_bitmap_text(text, font_size, letter_spacing);

    let start_x = match align {
        TextAlign::Left => x,
        TextAlign::Center => x - total_w * 0.5,
        TextAlign::Right => x - total_w,
    };

    let start_y = match baseline {
        TextBaseline::Top => y,
        TextBaseline::Middle => y - font_size * 0.5,
        TextBaseline::Alphabetic | TextBaseline::Bottom => y - font_size,
    };

    let shadow_off = (cell * 0.85).max(1.0);
    let shadow_color = Color::rgba(6, 5, 12, 0.88);

    let mut draw_pass = |ox: f32, oy: f32, fill: Color| {
        let mut cx = start_x + ox;
        for ch in text.chars() {
            let g = glyph_for(ch);
            let cols = g.first().map_or(4, |row| row.len());
            for (r, row) in g.iter().enumerate() {
                let bytes = row.as_bytes();
                let mut c = 0usize;
                while c < bytes.len() {
                    if bytes[c] == b'#' {
                        let mut run = 1usize;
                        while c + run < bytes.len() && bytes[c + run] == b'#' {
                            run += 1;
                        }
                        canvas.fill_rect(
                            cx + c as f32 * cell,
                            start_y + oy + r as f32 * cell,
                            run as f32 * cell + 0.15,
                            cell + 0.15,
                            fill,
                        );
                        c += run;
                    } else {
                        c += 1;
                    }
                }
            }
            cx += cols as f32 * cell + gap;
        }
    };

    draw_pass(shadow_off, shadow_off, shadow_color);
    draw_pass(0.0, 0.0, color);
    total_w
}

#[cfg(test)]
mod tests {
    use super::*;

    const ALL_56: &str = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 .,:!?-+&·•/=\"'[]()_";

    #[test]
    fn all_56_glyphs_present_with_7_rows_and_uniform_widths() {
        assert_eq!(ALL_56.chars().count(), 56);
        for ch in ALL_56.chars() {
            let g = lookup_glyph(ch).unwrap_or_else(|| panic!("missing glyph for {ch:?}"));
            assert_eq!(g.len(), 7, "glyph {ch:?} must have 7 rows");
            let w = g[0].len();
            assert!(w >= 2, "glyph {ch:?} width too narrow");
            for row in g {
                assert_eq!(row.len(), w, "glyph {ch:?} has ragged row widths");
            }
        }
    }

    #[test]
    fn measure_matches_formula_and_case_folds() {
        let (w_upper, h) = measure_pixel_bitmap_text("HI!", 28.0, 0.0);
        let (w_lower, _) = measure_pixel_bitmap_text("hi!", 28.0, 0.0);
        assert_eq!(w_upper, w_lower);
        assert_eq!(h, 28.0);
        // cell = 4; H=7, I=4, !=2, 2 gaps of 1 cell => (7+4+2+2)*4 = 60
        assert!((w_upper - 60.0).abs() < 1e-4, "got {w_upper}");
        let (w_empty, h_empty) = measure_pixel_bitmap_text("", 28.0, 2.0);
        assert_eq!((w_empty, h_empty), (0.0, 0.0));
    }

    #[test]
    fn draw_renders_shadow_and_foreground_pixels() {
        let mut c = Canvas2D::new(160.0, 60.0, 1.0);
        let w = draw_pixel_bitmap_text(
            &mut c,
            "OK",
            80.0,
            30.0,
            28.0,
            Color::rgba(255, 220, 80, 1.0),
            TextAlign::Center,
            TextBaseline::Middle,
            0.0,
        );
        assert!(w > 0.0);
        let data = c.as_premul_rgba();
        let mut lit = 0usize;
        let mut dark_shadow = 0usize;
        for px in data.chunks_exact(4) {
            if px[3] > 200 {
                if px[0] > 200 && px[1] > 180 {
                    lit += 1;
                } else if px[0] < 30 && px[1] < 30 && px[2] < 30 {
                    dark_shadow += 1;
                }
            }
        }
        assert!(lit > 100, "expected foreground glyph pixels, got {lit}");
        assert!(dark_shadow > 20, "expected drop shadow pixels, got {dark_shadow}");
    }
}
