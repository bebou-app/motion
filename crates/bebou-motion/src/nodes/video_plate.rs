//! 3D video/media plate backed by [`crate::video_io::VideoFrameDecoder`], supporting
//! zero-copy straight-RGBA upload when `radius == 0 && border_width == 0`, deterministic
//! `trim_start`/`playback_rate`/`looping`, and rounded-corner clipping with borders.

use std::any::Any;
use std::path::Path;
use std::sync::Arc;

use anyhow::Result;
use parking_lot::RwLock;
use tiny_skia::{IntSize, Pixmap};

use crate::canvas::Canvas2D;
use crate::math::Color;
use crate::stage::{Node3D, NodeContent};
use crate::video_io::VideoFrameDecoder;

#[derive(Clone, Debug)]
struct VideoPlateConfig {
    trim_start: f64,
    playback_rate: f64,
    looping: bool,
    radius: f32,
    border_color: Color,
    border_width: f32,
}

impl Default for VideoPlateConfig {
    fn default() -> Self {
        Self {
            trim_start: 0.0,
            playback_rate: 1.0,
            looping: true,
            radius: 16.0,
            border_color: Color::rgba(24, 24, 27, 0.14),
            border_width: 0.0,
        }
    }
}

impl VideoPlateConfig {
    fn media_time(&self, t: f64, duration_sec: f64) -> f64 {
        let raw = (self.trim_start + t * self.playback_rate).max(0.0);
        if duration_sec.is_finite() && duration_sec > 0.0 {
            if self.looping {
                ((raw % duration_sec) + duration_sec) % duration_sec
            } else {
                raw.min(duration_sec)
            }
        } else {
            raw
        }
    }
}

fn straight_rgba_to_pixmap(width: u32, height: u32, rgba: &[u8]) -> Option<Pixmap> {
    let size = IntSize::from_wh(width, height)?;
    let expected = (width as usize).checked_mul(height as usize)?.checked_mul(4)?;
    if rgba.len() < expected {
        return None;
    }
    let mut premul = rgba[..expected].to_vec();
    for px in premul.chunks_exact_mut(4) {
        let a = px[3];
        if a == 255 {
            continue;
        }
        if a == 0 {
            px[0] = 0;
            px[1] = 0;
            px[2] = 0;
        } else {
            let af = a as u16;
            px[0] = ((px[0] as u16 * af + 127) / 255) as u8;
            px[1] = ((px[1] as u16 * af + 127) / 255) as u8;
            px[2] = ((px[2] as u16 * af + 127) / 255) as u8;
        }
    }
    Pixmap::from_vec(premul, size)
}

struct VideoPlateContent {
    decoder: Option<Arc<VideoFrameDecoder>>,
    cfg: Arc<RwLock<VideoPlateConfig>>,
}

impl NodeContent for VideoPlateContent {
    fn kind_name(&self) -> &'static str {
        "videoPlate"
    }

    fn dirty_hash(&self, _node: &Node3D, _t: f64, _use_live: bool) -> Option<u64> {
        // Re-evaluate per frame for video playback.
        None
    }

    fn direct_rgba(&self, _node: &Node3D, t: f64, _use_live: bool) -> Option<(u32, u32, Vec<u8>)> {
        let cfg = self.cfg.read();
        if cfg.radius != 0.0 || cfg.border_width != 0.0 {
            return None;
        }
        let dec = self.decoder.as_ref()?;
        let media_t = cfg.media_time(t, dec.duration_sec());
        dec.frame_at(media_t)
    }

    fn render_surface(&self, _node: &Node3D, canvas: &mut Canvas2D, t: f64, _use_live: bool) {
        let cfg = self.cfg.read();
        let w = canvas.width();
        let h = canvas.height();
        let half_border = cfg.border_width * 0.5;
        let inner_w = (w - cfg.border_width).max(0.0);
        let inner_h = (h - cfg.border_width).max(0.0);

        let frame = self.decoder.as_ref().and_then(|dec| {
            let media_t = cfg.media_time(t, dec.duration_sec());
            dec.frame_at(media_t)
        });

        canvas.save();
        canvas.clip_rounded_rect(half_border, half_border, inner_w, inner_h, cfg.radius);

        if let Some((fw, fh, rgba)) = frame
            && let Some(pm) = straight_rgba_to_pixmap(fw, fh, &rgba)
        {
            canvas.draw_pixmap(&pm, 0.0, 0.0, w, h, 1.0);
        } else {
            canvas.fill_rect(0.0, 0.0, w, h, Color::from_hex("#18181B"));
        }
        canvas.restore();

        if cfg.border_width > 0.0 {
            canvas.stroke_rounded_rect(
                half_border,
                half_border,
                inner_w,
                inner_h,
                cfg.radius,
                cfg.border_width,
                cfg.border_color,
            );
        }
    }

    fn as_any(&self) -> &dyn Any {
        self
    }
}

/// Typed handle for a 3D video/media plate backed by [`VideoFrameDecoder`].
#[derive(Clone)]
pub struct VideoPlate {
    pub node: Node3D,
    decoder: Option<Arc<VideoFrameDecoder>>,
    cfg: Arc<RwLock<VideoPlateConfig>>,
}

impl_node_builders!(VideoPlate);

impl VideoPlate {
    /// Creates a `VideoPlate` backed by an existing [`VideoFrameDecoder`].
    pub fn new(decoder: Arc<VideoFrameDecoder>) -> Self {
        let w = (decoder.width().max(1)) as f64;
        let h = (decoder.height().max(1)) as f64;
        let cfg = Arc::new(RwLock::new(VideoPlateConfig::default()));
        let content = VideoPlateContent {
            decoder: Some(Arc::clone(&decoder)),
            cfg: Arc::clone(&cfg),
        };
        let node = Node3D::new(content).size(w, h).cast_shadow(true);
        Self {
            node,
            decoder: Some(decoder),
            cfg,
        }
    }

    /// Opens a video file from disk via [`VideoFrameDecoder::open`] and wraps it in a `VideoPlate`.
    pub fn open(path: impl AsRef<Path>) -> Result<Self> {
        let decoder = Arc::new(VideoFrameDecoder::open(path)?);
        Ok(Self::new(decoder))
    }

    /// Creates a placeholder `VideoPlate` with no decoder (renders solid `#18181B` fallback).
    pub fn empty(width: f64, height: f64) -> Self {
        let cfg = Arc::new(RwLock::new(VideoPlateConfig::default()));
        let content = VideoPlateContent {
            decoder: None,
            cfg: Arc::clone(&cfg),
        };
        let node = Node3D::new(content).size(width, height).cast_shadow(true);
        Self {
            node,
            decoder: None,
            cfg,
        }
    }

    pub fn trim_start(self, secs: f64) -> Self {
        self.cfg.write().trim_start = secs;
        self
    }

    pub fn playback_rate(self, rate: f64) -> Self {
        self.cfg.write().playback_rate = rate;
        self
    }

    pub fn looping(self, looping: bool) -> Self {
        self.cfg.write().looping = looping;
        self
    }

    pub fn radius(self, radius: f32) -> Self {
        self.cfg.write().radius = radius.max(0.0);
        self
    }

    pub fn border(self, width: f32, color: impl Into<Color>) -> Self {
        {
            let mut cfg = self.cfg.write();
            cfg.border_width = width.max(0.0);
            cfg.border_color = color.into();
        }
        self
    }

    pub fn border_width(self, width: f32) -> Self {
        self.cfg.write().border_width = width.max(0.0);
        self
    }

    pub fn border_color(self, color: impl Into<Color>) -> Self {
        self.cfg.write().border_color = color.into();
        self
    }

    /// Computes mapped media timestamp for scene time `t` with `trim_start`, `playback_rate`, and `looping`.
    pub fn media_time(&self, t: f64) -> f64 {
        let dur = self.decoder.as_ref().map_or(0.0, |d| d.duration_sec());
        self.cfg.read().media_time(t, dur)
    }

    /// Returns `true` when this plate qualifies for the zero-copy `direct_rgba` GPU upload path.
    pub fn uses_direct_rgba(&self) -> bool {
        let cfg = self.cfg.read();
        cfg.radius == 0.0 && cfg.border_width == 0.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn media_time_trim_rate_and_looping() {
        let cfg = VideoPlateConfig {
            trim_start: 1.5,
            playback_rate: 2.0,
            looping: true,
            ..Default::default()
        };
        assert!((cfg.media_time(0.5, 10.0) - 2.5).abs() < 1e-9);
        assert!((cfg.media_time(5.0, 10.0) - 1.5).abs() < 1e-9);

        let clamped = VideoPlateConfig {
            looping: false,
            ..cfg
        };
        assert!((clamped.media_time(10.0, 10.0) - 10.0).abs() < 1e-9);
    }

    #[test]
    fn fallback_plate_renders_with_border_and_flags_direct_rgba() {
        let unrounded = VideoPlate::empty(320.0, 180.0).radius(0.0).border_width(0.0);
        assert!(unrounded.uses_direct_rgba());

        let framed = VideoPlate::empty(320.0, 180.0)
            .radius(12.0)
            .border(4.0, Color::from_hex("#2563EB"));
        assert!(!framed.uses_direct_rgba());

        let mut canvas = Canvas2D::new(320.0, 180.0, 1.0);
        framed.content().render_surface(&framed, &mut canvas, 0.0, false);
        let center_idx = ((90 * 320 + 160) * 4) as usize;
        let center = &canvas.as_premul_rgba()[center_idx..center_idx + 4];
        assert_eq!(center, &[0x18, 0x18, 0x1B, 0xFF]);
    }
}
