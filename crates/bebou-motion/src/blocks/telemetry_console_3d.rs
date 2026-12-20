//! Frameless 3D floating telemetry / log HUD console and spatial cluster helper.

use std::any::Any;
use std::ops::Deref;
use std::sync::Arc;

use parking_lot::RwLock;

use crate::canvas::{Canvas2D, FontStyle, TextAlign, TextBaseline};
use crate::math::{Color, clamp, fnv1a64};
use crate::reactive::{AnyProp, Prop};
use crate::stage::{Group3D, IntoNode, Node3D, NodeContent};

/// Built-in telemetry log vocabulary preset.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash)]
pub enum TelemetryPreset {
    Rust,
    Shader,
    System,
}

impl TelemetryPreset {
    pub fn default_header(self) -> &'static str {
        match self {
            Self::Rust => "RUSTC // TELEMETRY",
            Self::Shader => "WGSL // PIPELINE",
            Self::System => "SYS // MONITOR",
        }
    }

    pub fn default_lines(self) -> Vec<String> {
        let lines: &[&str] = match self {
            Self::Rust => &[
                "rustc::mir_borrowck  verify Pii<Iban>  [OK]",
                "trait_solve  Display for Pii<T>  impl=explicit",
                "trait_solve  Serialize for Pii<T>  bound=UNSATISFIED",
                "tracing::span  wire_tx_id=0x8A4F  iban=[REDACTED]",
                "cargo::check  target=fintech-core  0 warnings",
                "serde::derive  DbDump::iban  E0277 blocked",
                "mem_guard  zeroize_on_drop  stack=clean",
                "llvm::opt  inline_display_mask  cost=0ns",
                "audit::pii_boundary  leak_paths=0  status=SEALED",
                "typeck::newtype  unwrap_priv=denied  vis=module",
                "cargo::test  redaction_invariants  14/14 passed",
                "clippy::pedantic  unsafe_blocks=0  strict=true",
            ],
            Self::Shader => &[
                "wgsl::coc_pass  z_focus=960.0  f_stop=1.4",
                "bokeh::cells  octaves=L1..L5  atlas=1860x540",
                "iris::solve  blades=6  area=3.14159  err<1e-6",
                "gather::coarse  half_res=960x540  taps=121",
                "hdr::tonemap  agx_linear  peak=4.82  dither=ign",
                "gpu::queue  frame_ms=4.18  webgpu=active",
                "lens::loca  r_shift=-0.021  b_shift=+0.021",
                "optics::catseye  vignette=0.42  squeeze=1.24",
                "pass::composite  near_cov=0.18  far_cov=0.94",
                "pipeline::sync  vsync=60Hz  drop=0",
            ],
            Self::System => &[
                "sys::kernel  alloc_pages=4096  faults=0",
                "net::tls13  cipher=chacha20_poly1305  rtt=1.4ms",
                "io::uring  sq_depth=64  cq_ready=64",
                "sec::sandbox  seccomp_bpf=enforced  uid=1000",
                "telemetry::stream  pkt_seq=0x4F2A  crc=valid",
                "sched::worker  core_0..9  load=0.24",
                "cache::l2  hit_ratio=99.4%  evict=12",
                "clock::mono  drift=+0.002ms  locked=true",
            ],
        };
        lines.iter().map(|s| (*s).to_string()).collect()
    }
}

/// Alignment of top pulsing indicator bar.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash)]
pub enum TelemetryAlign {
    Left,
    Right,
}

#[inline]
fn hash01(n: f64) -> f64 {
    let s = (n * 127.1 + 311.7).sin() * 43758.5453;
    s - s.floor()
}

/// Construction options for [`TelemetryConsole3D`].
#[derive(Clone, Debug)]
pub struct TelemetryConsole3DOptions {
    pub preset: TelemetryPreset,
    pub lines: Option<Vec<String>>,
    pub header: Option<String>,
    pub accent_color: Color,
    pub text_color: Color,
    pub scroll_rate: f64,
    pub seed: i32,
    pub reticle: bool,
    pub align: TelemetryAlign,
    pub width: f64,
    pub height: f64,
    pub emissive: f64,
    pub bloom_boost: f64,
}

impl Default for TelemetryConsole3DOptions {
    fn default() -> Self {
        Self {
            preset: TelemetryPreset::Rust,
            lines: None,
            header: None,
            accent_color: Color::from_hex("#EF4444"),
            text_color: Color::rgba(226, 232, 240, 0.80),
            scroll_rate: 2.6,
            seed: 1,
            reticle: true,
            align: TelemetryAlign::Left,
            width: 420.0,
            height: 210.0,
            emissive: 1.45,
            bloom_boost: 0.35,
        }
    }
}

struct TelemetryState {
    lines: Vec<String>,
    header: String,
    text_color: Color,
    scroll_rate: f64,
    seed: i32,
    reticle: bool,
    align: TelemetryAlign,
}

struct TelemetryContent {
    state: RwLock<TelemetryState>,
    accent_color: Prop<Color>,
}

impl NodeContent for TelemetryContent {
    fn kind_name(&self) -> &'static str {
        "telemetryConsole3d"
    }

    fn extra_props(&self) -> Vec<Arc<dyn AnyProp>> {
        vec![Arc::new(self.accent_color.clone())]
    }

    fn dirty_hash(&self, _node: &Node3D, t: f64, use_live: bool) -> Option<u64> {
        let tick = (t * 30.0).floor() as i64;
        let acc = if use_live {
            self.accent_color.value()
        } else {
            self.accent_color.at(t)
        };
        let st = self.state.read();
        let sig = format!(
            "tconsole:{}:{tick}:{}:{}:{}",
            st.seed,
            acc.to_hex(),
            st.align as u8,
            u8::from(st.reticle)
        );
        Some(fnv1a64(sig.as_bytes()))
    }

    fn render_surface(&self, _node: &Node3D, canvas: &mut Canvas2D, t: f64, use_live: bool) {
        canvas.clear(Color::TRANSPARENT);
        let w = canvas.width();
        let h = canvas.height();
        let accent = if use_live {
            self.accent_color.value()
        } else {
            self.accent_color.at(t)
        };
        let st = self.state.read();
        let pad_x = 20.0_f32;
        let pad_y = 18.0_f32;
        let right_aligned = st.align == TelemetryAlign::Right;

        // Frameless dark-glass telemetry wash behind text
        let (gx0, gx1) = if right_aligned { (w, 0.0) } else { (0.0, w) };
        canvas.fill_linear_gradient_rect(
            pad_x - 8.0,
            pad_y - 6.0,
            (w - pad_x * 2.0 + 16.0).max(1.0),
            (h - pad_y * 2.0 + 12.0).max(1.0),
            0.0,
            gx0,
            0.0,
            gx1,
            0.0,
            &[
                (0.0, Color::rgba(6, 8, 14, 0.42)),
                (1.0, Color::rgba(6, 8, 14, 0.04)),
            ],
        );

        // Pulsing glowing top accent bar
        let seed_f = st.seed as f64;
        let bar_w = (48.0 + (t * 2.1 + seed_f * 1.7).sin() * 22.0) as f32;
        let bar_x = if right_aligned { w - pad_x - bar_w } else { pad_x };
        canvas.fill_rounded_rect(bar_x - 6.0, pad_y - 4.0, bar_w + 12.0, 13.0, 6.0, accent.with_alpha(0.24));
        canvas.fill_rounded_rect(bar_x - 2.0, pad_y - 1.5, bar_w + 4.0, 8.0, 4.0, accent.with_alpha(0.45));
        canvas.fill_rect(bar_x, pad_y, bar_w, 5.0, accent);

        // Fine top hairline rule
        canvas.fill_rect(
            pad_x,
            pad_y + 12.0,
            (w - pad_x * 2.0).max(1.0),
            1.0,
            Color::rgba(226, 232, 240, 0.22),
        );

        // Header label + live hex/frame counter
        let frame_i = (t * 60.0).floor() as i64;
        let hex_id = ((frame_i * 17 + st.seed as i64 * 409) & 0xffff) as u16;
        let header_style = FontStyle::mono(11.0, 700);
        canvas.draw_text(
            &st.header,
            pad_x,
            pad_y + 18.0,
            &header_style,
            accent,
            TextAlign::Left,
            TextBaseline::Top,
        );
        let counter = format!("0x{hex_id:04X} · {:04.0}", t * 60.0);
        canvas.draw_text(
            &counter,
            w - pad_x,
            pad_y + 18.0,
            &header_style,
            Color::rgba(148, 163, 184, 0.65),
            TextAlign::Right,
            TextBaseline::Top,
        );

        // Streaming monospace log lines
        let line_h = 17.0_f32;
        let start_y = pad_y + 40.0;
        let max_lines = (((h - start_y - 34.0) / line_h).floor() as usize).max(3);
        let scroll_float = t * st.scroll_rate + seed_f * 3.1;
        let base_idx = scroll_float.floor() as isize;
        let total = st.lines.len();
        let log_style = FontStyle::mono(11.5, 500);
        let max_text_w = (w - pad_x * 2.0 - 12.0).max(20.0);

        if total > 0 {
            for i in 0..max_lines {
                let idx = (base_idx + i as isize).rem_euclid(total as isize) as usize;
                let y = start_y + i as f32 * line_h;
                let is_active = i == max_lines - 1;
                let fade = if i == 0 {
                    0.42
                } else if is_active {
                    0.96
                } else {
                    0.72
                };

                if is_active {
                    canvas.fill_rect(pad_x, y + 3.0, 5.0, 8.0, accent);
                }

                let text_x = if is_active { pad_x + 11.0 } else { pad_x };
                canvas.save();
                canvas.clip_rect(text_x, y - 2.0, max_text_w, line_h + 2.0);
                canvas.set_alpha(fade);
                canvas.draw_text(
                    &st.lines[idx],
                    text_x,
                    y,
                    &log_style,
                    st.text_color,
                    TextAlign::Left,
                    TextBaseline::Top,
                );
                canvas.restore();
            }
        }

        // Bottom 18-bar equalizer & live activity gauge
        let meter_y = h - pad_y - 14.0;
        for b in 0..18usize {
            let phase = (t * 4.2 + b as f64 * 0.65 + seed_f * 2.3).sin() * 0.5 + 0.5;
            let bh = 3.0 + (phase * 11.0).round() as f32;
            let bx = pad_x + b as f32 * 8.0;
            let hot = phase > 0.76 && hash01(b as f64 + seed_f * 13.0) > 0.35;
            let col = if hot {
                accent
            } else {
                Color::rgba(148, 163, 184, 0.34)
            };
            canvas.fill_rect(bx, meter_y + (14.0 - bh), 4.0, bh, col);
        }

        // Secondary sliding indicator bar bottom-right
        let prog_w = clamp(
            24.0 + ((t * 1.4 + seed_f).sin() * 0.5 + 0.5) * 76.0,
            18.0,
            110.0,
        ) as f32;
        canvas.fill_rect(w - pad_x - prog_w, meter_y + 9.0, prog_w, 4.0, accent);

        // Optional corner crosshair `+` reticles
        if st.reticle {
            let cross_col = Color::rgba(226, 232, 240, 0.42);
            for (cx, cy) in [(pad_x - 10.0, pad_y + 4.0), (w - pad_x + 10.0, h - pad_y - 4.0)] {
                canvas.draw_line(cx - 5.0, cy, cx + 5.0, cy, 1.0, cross_col);
                canvas.draw_line(cx, cy - 5.0, cx, cy + 5.0, 1.0, cross_col);
            }
        }
    }

    fn as_any(&self) -> &dyn Any {
        self
    }
}

struct SharedTelemetryContent(Arc<TelemetryContent>);

impl NodeContent for SharedTelemetryContent {
    fn kind_name(&self) -> &'static str {
        self.0.kind_name()
    }
    fn extra_props(&self) -> Vec<Arc<dyn AnyProp>> {
        self.0.extra_props()
    }
    fn dirty_hash(&self, node: &Node3D, t: f64, use_live: bool) -> Option<u64> {
        self.0.dirty_hash(node, t, use_live)
    }
    fn render_surface(&self, node: &Node3D, canvas: &mut Canvas2D, t: f64, use_live: bool) {
        self.0.render_surface(node, canvas, t, use_live);
    }
    fn as_any(&self) -> &dyn Any {
        self.0.as_any()
    }
}

/// Frameless 3D floating telemetry / log HUD console handle.
#[derive(Clone)]
pub struct TelemetryConsole3D {
    node: Node3D,
    content: Arc<TelemetryContent>,
    pub accent_color: Prop<Color>,
}

impl Deref for TelemetryConsole3D {
    type Target = Node3D;
    #[inline]
    fn deref(&self) -> &Self::Target {
        &self.node
    }
}

impl IntoNode for TelemetryConsole3D {
    #[inline]
    fn into_node(self) -> Node3D {
        self.node
    }
}

impl IntoNode for &TelemetryConsole3D {
    #[inline]
    fn into_node(self) -> Node3D {
        self.node.clone()
    }
}

impl TelemetryConsole3D {
    pub fn new(opts: TelemetryConsole3DOptions) -> Self {
        let lines = match opts.lines {
            Some(l) if !l.is_empty() => l,
            _ => opts.preset.default_lines(),
        };
        let header = opts
            .header
            .unwrap_or_else(|| opts.preset.default_header().to_string());
        let accent_color = Prop::new(opts.accent_color);

        let content = Arc::new(TelemetryContent {
            state: RwLock::new(TelemetryState {
                lines,
                header,
                text_color: opts.text_color,
                scroll_rate: opts.scroll_rate.max(0.1),
                seed: opts.seed,
                reticle: opts.reticle,
                align: opts.align,
            }),
            accent_color: accent_color.clone(),
        });

        let node = Node3D::new(SharedTelemetryContent(Arc::clone(&content)))
            .size(opts.width, opts.height)
            .emissive(opts.emissive)
            .bloom_boost(opts.bloom_boost)
            .cast_shadow(false)
            .dpr(2.0);

        Self {
            node,
            content,
            accent_color,
        }
    }

    pub fn preset(preset: TelemetryPreset) -> Self {
        Self::new(TelemetryConsole3DOptions {
            preset,
            ..Default::default()
        })
    }

    pub fn header_text(&self) -> String {
        self.content.state.read().header.clone()
    }

    pub fn lines(&self) -> Vec<String> {
        self.content.state.read().lines.clone()
    }

    // --- Fluent builder methods ---

    pub fn pos(self, x: f64, y: f64, z: f64) -> Self {
        let _ = self.node.clone().pos(x, y, z);
        self
    }

    pub fn rot(self, rx: f64, ry: f64, rz: f64) -> Self {
        let _ = self.node.clone().rot(rx, ry, rz);
        self
    }

    pub fn size(self, w: f64, h: f64) -> Self {
        let _ = self.node.clone().size(w, h);
        self
    }

    pub fn hidden(self) -> Self {
        let _ = self.node.clone().hidden();
        self
    }

    pub fn opacity(self, v: f64) -> Self {
        let _ = self.node.clone().opacity(v);
        self
    }

    pub fn emissive(self, v: f64) -> Self {
        let _ = self.node.clone().emissive(v);
        self
    }

    pub fn bloom_boost(self, v: f64) -> Self {
        let _ = self.node.clone().bloom_boost(v);
        self
    }

    pub fn render_order(self, order: i32) -> Self {
        let _ = self.node.clone().render_order(order);
        self
    }

    pub fn oled(self, intensity: f32, pitch: f32) -> Self {
        let _ = self.node.clone().oled(intensity, pitch);
        self
    }

    pub fn cast_shadow(self, cast: bool) -> Self {
        let _ = self.node.clone().cast_shadow(cast);
        self
    }

    pub fn dpr(self, dpr: f32) -> Self {
        let _ = self.node.clone().dpr(dpr);
        self
    }

    pub fn id(self, id: impl Into<String>) -> Self {
        let _ = self.node.clone().id(id);
        self
    }

    pub fn accent(self, color: impl Into<Color>) -> Self {
        self.accent_color.set_initial(color.into());
        self
    }

    pub fn align(self, align: TelemetryAlign) -> Self {
        self.content.state.write().align = align;
        self
    }

    pub fn reticle(self, enabled: bool) -> Self {
        self.content.state.write().reticle = enabled;
        self
    }

    pub fn header(self, header: impl Into<String>) -> Self {
        self.content.state.write().header = header.into();
        self
    }
}

/// Options for [`create_telemetry_cluster`].
#[derive(Clone, Debug)]
pub struct TelemetryClusterOptions {
    pub id: String,
    pub preset: TelemetryPreset,
    pub lines: Option<Vec<String>>,
    pub accent_color: Color,
    /// Number of floating consoles (`2..=6`, default `4`).
    pub count: usize,
    pub back_z: f64,
    pub front_z: f64,
    pub include_foreground: bool,
    pub spread_x: f64,
    pub spread_y: f64,
    pub opacity: f64,
}

impl Default for TelemetryClusterOptions {
    fn default() -> Self {
        Self {
            id: "telemetry-cluster".to_string(),
            preset: TelemetryPreset::Rust,
            lines: None,
            accent_color: Color::from_hex("#EF4444"),
            count: 4,
            back_z: -440.0,
            front_z: 280.0,
            include_foreground: true,
            spread_x: 1.0,
            spread_y: 1.0,
            opacity: 0.82,
        }
    }
}

/// Creates a 3D spatial cloud of out-of-focus telemetry consoles arranged around a hero subject.
pub fn create_telemetry_cluster(
    opts: TelemetryClusterOptions,
) -> (Group3D, Vec<TelemetryConsole3D>) {
    let count = clamp(opts.count as f64, 2.0, 6.0).round() as usize;
    let sx = opts.spread_x;
    let sy = opts.spread_y;
    let back_z = opts.back_z;
    let front_z = opts.front_z;
    let include_fg = opts.include_foreground;
    let group = Node3D::group().id(opts.id.clone());

    let specs: [(f64, f64, f64, f64, f64, f64, f64, TelemetryAlign, &str, i32, f64); 6] = [
        (-690.0 * sx, 295.0 * sy, back_z, 16.0, -4.0, 460.0, 215.0, TelemetryAlign::Left, "MIR // BORROWCK", 2, 1.55),
        (685.0 * sx, -285.0 * sy, back_z - 80.0, -18.0, 5.0, 470.0, 220.0, TelemetryAlign::Right, "SERDE // BOUND_GUARD", 2, 1.6),
        (710.0 * sx, 280.0 * sy, back_z + 55.0, -14.0, -5.0, 430.0, 195.0, TelemetryAlign::Right, "TRACING // SPAN_IO", 3, 1.45),
        (-700.0 * sx, -290.0 * sy, back_z - 35.0, 15.0, 4.0, 440.0, 200.0, TelemetryAlign::Left, "CARGO // CHECK_STREAM", 3, 1.45),
        (-610.0 * sx, 35.0 * sy, if include_fg { front_z } else { back_z - 140.0 }, 22.0, 2.0, 360.0, 175.0, TelemetryAlign::Left, "MEM // ZEROIZE", if include_fg { 40 } else { 2 }, 1.65),
        (620.0 * sx, -40.0 * sy, if include_fg { front_z + 35.0 } else { back_z - 180.0 }, -20.0, -3.0, 360.0, 175.0, TelemetryAlign::Right, "AUDIT // SEALED", if include_fg { 40 } else { 2 }, 1.65),
    ];

    let mut consoles = Vec::with_capacity(count);
    for (i, s) in specs.iter().take(count).enumerate() {
        let console = TelemetryConsole3D::new(TelemetryConsole3DOptions {
            preset: opts.preset,
            lines: opts.lines.clone(),
            header: Some(s.8.to_string()),
            accent_color: opts.accent_color,
            align: s.7,
            seed: i as i32 + 1,
            width: s.5,
            height: s.6,
            emissive: s.10,
            ..Default::default()
        })
        .id(format!("{}-{i}", opts.id))
        .pos(s.0, s.1, s.2)
        .rot(s.4, s.3, 0.0)
        .opacity(opts.opacity)
        .render_order(s.9);
        group.add(&console);
        consoles.push(console);
    }

    (group, consoles)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn presets_and_6_console_cluster() {
        assert_eq!(TelemetryPreset::Rust.default_lines().len(), 12);
        assert_eq!(TelemetryPreset::Shader.default_lines().len(), 10);
        assert_eq!(TelemetryPreset::System.default_lines().len(), 8);

        let (group, consoles) = create_telemetry_cluster(TelemetryClusterOptions {
            count: 6,
            ..Default::default()
        });
        assert_eq!(consoles.len(), 6);
        assert_eq!(group.children().len(), 6);
        assert_eq!(consoles[0].header_text(), "MIR // BORROWCK");
        assert_eq!(consoles[1].header_text(), "SERDE // BOUND_GUARD");
        assert_eq!(consoles[2].header_text(), "TRACING // SPAN_IO");
        assert_eq!(consoles[3].header_text(), "CARGO // CHECK_STREAM");
        assert_eq!(consoles[4].header_text(), "MEM // ZEROIZE");
        assert_eq!(consoles[5].header_text(), "AUDIT // SEALED");
        assert_eq!(consoles[4].render_order_value(), 40);

        let mut c = Canvas2D::new(420.0, 210.0, 1.0);
        consoles[0].content().render_surface(&consoles[0], &mut c, 1.25, false);
    }
}
