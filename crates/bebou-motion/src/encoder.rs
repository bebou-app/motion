//! Pipelined multi-core VideoToolbox / libx264 MP4 exporter and contact-sheet inspector.

use std::io::{BufWriter, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Arc;
use std::thread;
use std::time::Instant;

use anyhow::{Context, Result, anyhow, bail};
use crossbeam_channel::{Receiver, bounded};
use image::imageops::FilterType;
use image::{RgbaImage, imageops};
use tiny_skia::Pixmap;

use crate::canvas::{Canvas2D, FontStyle, TextAlign, TextBaseline};
use crate::gpu::{GpuStage3D, RING_SLOTS};
use crate::math::Color;
use crate::soundtrack::{Soundtrack, SoundtrackOptions};
use crate::stage::Stage;
use crate::vt_encoder::{NativeVtEncoder, mux_soundtrack_stream_copy};

const FFMPEG_STDIN_BUF_BYTES: usize = 4 * 1024 * 1024;
const FRAME_CHANNEL_DEPTH: usize = 4;
const CONTACT_TILE_WIDTH: u32 = 426;

/// Hardware or software H.264/HEVC video encoder backend.
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq)]
pub enum VideoEncoder {
    /// Selects `h264_videotoolbox` on macOS and `libx264` elsewhere.
    #[default]
    Auto,
    H264VideoToolbox,
    HevcVideoToolbox,
    Libx264,
}

impl VideoEncoder {
    pub fn resolved(self) -> Self {
        match self {
            Self::Auto => {
                if cfg!(target_os = "macos") {
                    Self::H264VideoToolbox
                } else {
                    Self::Libx264
                }
            }
            other => other,
        }
    }

    pub fn ffmpeg_name(self) -> &'static str {
        match self.resolved() {
            Self::H264VideoToolbox => "h264_videotoolbox",
            Self::HevcVideoToolbox => "hevc_videotoolbox",
            Self::Libx264 => "libx264",
            Self::Auto => unreachable!(),
        }
    }
}

/// Output compression quality preset.
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq)]
pub enum RenderQuality {
    #[default]
    High,
    VeryHigh,
}

/// Configuration for [`render_stage_to_mp4`].
#[derive(Clone, Debug)]
pub struct RenderConfig {
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub resolution: Option<String>,
    pub scale: Option<f32>,
    pub fps: Option<f64>,
    pub from: Option<f64>,
    pub to: Option<f64>,
    pub soundtrack_path: Option<PathBuf>,
    pub out_path: PathBuf,
    pub encoder: VideoEncoder,
    pub quality: RenderQuality,
    pub bitrate_kbps: Option<u32>,
    pub shutter_angle: Option<f64>,
    pub quiet: bool,
}

impl RenderConfig {
    pub fn new(out_path: impl Into<PathBuf>) -> Self {
        Self {
            width: None,
            height: None,
            resolution: None,
            scale: None,
            fps: None,
            from: None,
            to: None,
            soundtrack_path: None,
            out_path: out_path.into(),
            encoder: VideoEncoder::Auto,
            quality: RenderQuality::High,
            bitrate_kbps: None,
            shutter_angle: None,
            quiet: false,
        }
    }
}

/// Performance and output summary returned by [`render_stage_to_mp4`].
#[derive(Clone, Debug)]
pub struct RenderMetrics {
    pub frames: usize,
    pub width: u32,
    pub height: u32,
    pub fps: f64,
    pub duration_sec: f64,
    pub elapsed_ms: f64,
    pub effective_fps: f64,
    pub bytes: u64,
    pub gpu_name: String,
    pub encoder_name: String,
    pub soundtrack_muxed: bool,
    pub cpu_raster_ms: f64,
    pub gpu_submit_ms: f64,
    pub encode_wait_ms: f64,
}

/// Configuration for [`inspect_stage_to_png`].
#[derive(Clone, Debug)]
pub struct InspectConfig {
    pub name: String,
    pub out_path: PathBuf,
    pub frames: usize,
    pub at: Vec<f64>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub resolution: Option<String>,
    pub scale: Option<f32>,
    pub from: Option<f64>,
    pub to: Option<f64>,
    pub tile_width: u32,
    pub quiet: bool,
}

impl InspectConfig {
    pub fn new(out_path: impl Into<PathBuf>) -> Self {
        Self {
            name: "Stage".to_string(),
            out_path: out_path.into(),
            frames: 9,
            at: Vec::new(),
            width: None,
            height: None,
            resolution: None,
            scale: None,
            from: None,
            to: None,
            tile_width: CONTACT_TILE_WIDTH,
            quiet: false,
        }
    }
}

/// Summary returned by [`inspect_stage_to_png`].
#[derive(Clone, Debug)]
pub struct InspectMetrics {
    pub tiles: usize,
    pub sheet_width: u32,
    pub sheet_height: u32,
    pub bytes: u64,
    pub elapsed_ms: f64,
    pub gpu_name: String,
    pub timestamps: Vec<f64>,
}

/// Resolves even pixel dimensions honoring explicit width/height, named resolution preset, and scale.
pub fn resolve_output_dimensions(
    stage_w: u32,
    stage_h: u32,
    width: Option<u32>,
    height: Option<u32>,
    resolution: Option<&str>,
    scale: Option<f32>,
) -> (u32, u32) {
    let sw = stage_w.max(2) as f64;
    let sh = stage_h.max(2) as f64;
    let is_portrait = sh > sw;

    let (mut w, mut h) = if let (Some(ew), Some(eh)) = (width, height) {
        (ew as f64, eh as f64)
    } else if let Some(ew) = width {
        (ew as f64, (ew as f64) * (sh / sw))
    } else if let Some(eh) = height {
        ((eh as f64) * (sw / sh), eh as f64)
    } else if let Some(res) = resolution {
        let target_short: f64 = match res.trim().to_ascii_lowercase().as_str() {
            "720p" | "hd" => 720.0,
            "1080p" | "fhd" => 1080.0,
            "2k" | "1440p" | "qhd" => 1440.0,
            "4k" | "2160p" | "uhd" => 2160.0,
            _ => sh.min(sw),
        };
        if is_portrait {
            (target_short, target_short * (sh / sw))
        } else {
            (target_short * (sw / sh), target_short)
        }
    } else {
        (sw, sh)
    };

    if let Some(sc) = scale
        && sc.is_finite()
        && sc > 0.0
    {
        w *= sc as f64;
        h *= sc as f64;
    }

    let even_w = ((w.round() as u32).max(2) / 2) * 2;
    let even_h = ((h.round() as u32).max(2) / 2) * 2;
    (even_w.max(2), even_h.max(2))
}

/// Computes target VideoToolbox bitrate in kbps scaled by frame pixel count.
pub fn compute_bitrate_kbps(
    width: u32,
    height: u32,
    quality: RenderQuality,
    explicit_kbps: Option<u32>,
) -> u32 {
    if let Some(kbps) = explicit_kbps {
        return kbps.max(500);
    }
    let px = (width as f64) * (height as f64);
    let px_1080 = 1920.0 * 1080.0;
    let px_4k = 3840.0 * 2160.0;
    let (b_1080, b_4k) = match quality {
        RenderQuality::High => (14_000.0_f64, 35_000.0_f64),
        RenderQuality::VeryHigh => (24_000.0_f64, 55_000.0_f64),
    };
    let raw = if px <= px_1080 {
        b_1080 * (px / px_1080)
    } else {
        let u = ((px - px_1080) / (px_4k - px_1080)).max(0.0);
        b_1080 + (b_4k - b_1080) * u
    };
    raw.round().max(2_000.0) as u32
}

fn spawn_ffmpeg(
    cfg: &RenderConfig,
    width: u32,
    height: u32,
    fps: f64,
    from_sec: f64,
    duration_sec: f64,
    encoder: VideoEncoder,
    soundtrack_muxed: bool,
) -> Result<Child> {
    if let Some(parent) = cfg.out_path.parent()
        && !parent.as_os_str().is_empty()
    {
        std::fs::create_dir_all(parent)
            .with_context(|| format!("Failed to create output dir {}", parent.display()))?;
    }

    let mut cmd = Command::new("ffmpeg");
    cmd.arg("-y")
        .arg("-hide_banner")
        .arg("-loglevel")
        .arg("error")
        .arg("-f")
        .arg("rawvideo")
        .arg("-pix_fmt")
        .arg("rgba")
        .arg("-s")
        .arg(format!("{width}x{height}"))
        .arg("-r")
        .arg(format!("{fps:.6}"))
        .arg("-i")
        .arg("-");

    if soundtrack_muxed && let Some(ref st_path) = cfg.soundtrack_path {
        cmd.arg("-ss")
            .arg(format!("{from_sec:.6}"))
            .arg("-t")
            .arg(format!("{duration_sec:.6}"))
            .arg("-i")
            .arg(st_path);
    }

    let gop = ((fps * 2.0).round() as u32).max(12);
    let bitrate_kbps = compute_bitrate_kbps(width, height, cfg.quality, cfg.bitrate_kbps);
    let bitrate_arg = format!("{bitrate_kbps}k");

    match encoder.resolved() {
        VideoEncoder::H264VideoToolbox => {
            cmd.args([
                "-c:v",
                "h264_videotoolbox",
                "-b:v",
                &bitrate_arg,
                "-profile:v",
                "high",
                "-allow_sw",
                "1",
                "-g",
                &gop.to_string(),
                "-pix_fmt",
                "yuv420p",
                "-movflags",
                "+faststart",
            ]);
        }
        VideoEncoder::HevcVideoToolbox => {
            cmd.args([
                "-c:v",
                "hevc_videotoolbox",
                "-tag:v",
                "hvc1",
                "-b:v",
                &bitrate_arg,
                "-allow_sw",
                "1",
                "-g",
                &gop.to_string(),
                "-pix_fmt",
                "yuv420p",
                "-movflags",
                "+faststart",
            ]);
        }
        VideoEncoder::Libx264 => {
            let crf = match cfg.quality {
                RenderQuality::High => "17",
                RenderQuality::VeryHigh => "14",
            };
            cmd.args([
                "-c:v",
                "libx264",
                "-preset",
                "fast",
                "-crf",
                crf,
                "-g",
                &gop.to_string(),
                "-pix_fmt",
                "yuv420p",
                "-movflags",
                "+faststart",
            ]);
        }
        VideoEncoder::Auto => unreachable!(),
    }

    if soundtrack_muxed {
        cmd.args(["-c:a", "aac", "-b:a", "192k", "-shortest"]);
    }

    cmd.arg(&cfg.out_path)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());

    cmd.spawn().context("Failed to spawn ffmpeg encoder process")
}

#[inline]
fn acquire_free_buf(free_rx: &Receiver<Vec<u8>>, frame_bytes: usize) -> Vec<u8> {
    if let Ok(mut buf) = free_rx.try_recv() {
        buf.resize(frame_bytes, 0);
        buf
    } else {
        vec![0_u8; frame_bytes]
    }
}

/// Renders `stage` deterministically on Metal `GpuStage3D` and encodes to MP4.
/// On macOS, H.264/HEVC VideoToolbox uses the zero-copy `CVPixelBuffer` Metal path with
/// automatic fallback to the pipelined `ffmpeg` encoder for `libx264` or if init fails.
pub fn render_stage_to_mp4(stage: &mut Stage, cfg: &RenderConfig) -> Result<RenderMetrics> {
    let t_start = Instant::now();
    let (width, height) = resolve_output_dimensions(
        stage.width,
        stage.height,
        cfg.width,
        cfg.height,
        cfg.resolution.as_deref(),
        cfg.scale,
    );
    let fps = cfg.fps.unwrap_or(stage.fps).clamp(1.0, 240.0);
    let from_sec = cfg.from.unwrap_or(0.0).max(0.0);
    let stage_dur = stage.duration().max(1.0 / fps);
    let to_sec = cfg.to.unwrap_or(stage_dur).max(from_sec + 1.0 / fps);
    let duration_sec = (to_sec - from_sec).max(1.0 / fps);
    let total_frames = ((duration_sec * fps).round() as usize).max(1);

    let prev_soundtrack = stage.soundtrack();
    let mut soundtrack_muxed = false;
    if let Some(ref st_path) = cfg.soundtrack_path {
        let track = Soundtrack::from_file(
            st_path,
            SoundtrackOptions {
                trim_from: from_sec,
                ..Default::default()
            },
        )
        .with_context(|| format!("Failed to load soundtrack {}", st_path.display()))?;
        stage.use_soundtrack(Some(Arc::new(track)));
        soundtrack_muxed = true;
    }

    let encoder = cfg.encoder.resolved();
    let mut gpu = match GpuStage3D::new(width, height) {
        Ok(g) => g,
        Err(err) => {
            stage.use_soundtrack(prev_soundtrack);
            return Err(err);
        }
    };
    let gpu_name = gpu.gpu_name();

    let use_zerocopy = cfg!(target_os = "macos")
        && matches!(
            encoder,
            VideoEncoder::H264VideoToolbox | VideoEncoder::HevcVideoToolbox
        );

    let mut cpu_raster_ms = 0.0_f64;
    let mut gpu_submit_ms = 0.0_f64;
    let mut encode_wait_ms = 0.0_f64;
    let dt = 1.0 / fps;
    let mut encoder_name = encoder.ffmpeg_name().to_string();

    let mut encoded_with_vt = false;
    if use_zerocopy {
        let is_hevc = encoder == VideoEncoder::HevcVideoToolbox;
        let bitrate_kbps = compute_bitrate_kbps(width, height, cfg.quality, cfg.bitrate_kbps);
        let temp_video_path = if soundtrack_muxed {
            let parent = cfg
                .out_path
                .parent()
                .filter(|p| !p.as_os_str().is_empty())
                .unwrap_or_else(|| Path::new("."));
            let stem = cfg
                .out_path
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("output");
            let nanos = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0);
            Some(parent.join(format!(".{stem}.vt_{}_{}.mp4", std::process::id(), nanos)))
        } else {
            None
        };
        let video_out_path = temp_video_path.as_deref().unwrap_or(&cfg.out_path);

        match NativeVtEncoder::create(
            video_out_path,
            width,
            height,
            fps,
            bitrate_kbps,
            is_hevc,
            gpu.device(),
            gpu.queue(),
        ) {
            Ok(mut vt) => {
                let vt_res: Result<()> = (|| {
                    // Flush frame i-2 while rendering frame i into a separate ring slot so Metal
                    // executes continuously and the async blit + VideoToolbox append never race.
                    const VT_INFLIGHT_GAP: usize = RING_SLOTS - 1;
                    let mut pending: [Option<(wgpu::SubmissionIndex, i64)>; RING_SLOTS] =
                        [None, None, None];

                    for i in 0..total_frames {
                        let slot = i % RING_SLOTS;

                        if i >= VT_INFLIGHT_GAP {
                            let flush_idx = i - VT_INFLIGHT_GAP;
                            let flush_slot = flush_idx % RING_SLOTS;
                            if let Some((old_sub, old_frame)) = pending[flush_slot].take() {
                                encode_wait_ms += vt.wait_and_append_wgpu_texture_slot(
                                    gpu.device(),
                                    gpu.out_texture_slot(flush_slot),
                                    old_sub,
                                    old_frame,
                                    flush_slot,
                                )?;
                            }
                        }

                        vt.wait_slot_ready(slot);

                        let t = from_sec + (i as f64) * dt;
                        let prev_t_override = cfg.shutter_angle.map(|ang| {
                            let shutter_sec = (ang.clamp(0.0, 360.0) / 360.0) * dt;
                            (t - shutter_sec).max(0.0)
                        });
                        let (timing, sub_idx) = gpu.render_to_out_texture_slot(
                            slot,
                            stage,
                            t,
                            prev_t_override,
                            i as u32,
                        )?;
                        cpu_raster_ms += timing.cpu_raster_ms;
                        gpu_submit_ms += timing.gpu_submit_ms;
                        pending[slot] = Some((sub_idx, i as i64));
                    }

                    let drain_start = total_frames.saturating_sub(VT_INFLIGHT_GAP);
                    for frame_i in drain_start..total_frames {
                        let drain_slot = frame_i % RING_SLOTS;
                        if let Some((old_sub, old_frame)) = pending[drain_slot].take() {
                            encode_wait_ms += vt.wait_and_append_wgpu_texture_slot(
                                gpu.device(),
                                gpu.out_texture_slot(drain_slot),
                                old_sub,
                                old_frame,
                                drain_slot,
                            )?;
                        }
                    }

                    vt.finish()?;
                    Ok(())
                })();

                let mux_res = if vt_res.is_ok()
                    && let (Some(tmp_path), Some(st_path)) =
                        (temp_video_path.as_deref(), cfg.soundtrack_path.as_deref())
                {
                    mux_soundtrack_stream_copy(
                        tmp_path,
                        st_path,
                        from_sec,
                        duration_sec,
                        &cfg.out_path,
                    )
                } else {
                    Ok(())
                };

                if let Some(ref tmp_path) = temp_video_path {
                    let _ = std::fs::remove_file(tmp_path);
                }

                if let Err(err) = vt_res.and(mux_res) {
                    stage.use_soundtrack(prev_soundtrack);
                    return Err(err);
                }

                encoder_name = if is_hevc {
                    "videotoolbox-zerocopy (hevc)".to_string()
                } else {
                    "videotoolbox-zerocopy (h264)".to_string()
                };
                encoded_with_vt = true;
            }
            Err(err) => {
                if let Some(ref tmp_path) = temp_video_path {
                    let _ = std::fs::remove_file(tmp_path);
                }
                if !cfg.quiet {
                    eprintln!(
                        "[render] native VideoToolbox unavailable ({err}); falling back to ffmpeg {}",
                        encoder.ffmpeg_name()
                    );
                }
            }
        }
    }

    if !encoded_with_vt {
        let mut ffmpeg = match spawn_ffmpeg(
            cfg,
            width,
            height,
            fps,
            from_sec,
            duration_sec,
            encoder,
            soundtrack_muxed,
        ) {
            Ok(child) => child,
            Err(err) => {
                stage.use_soundtrack(prev_soundtrack);
                return Err(err);
            }
        };

        let stdin = match ffmpeg.stdin.take() {
            Some(s) => s,
            None => {
                let _ = ffmpeg.kill();
                stage.use_soundtrack(prev_soundtrack);
                bail!("ffmpeg stdin pipe unavailable");
            }
        };
        let mut stderr = ffmpeg.stderr.take();

        let frame_bytes = (width as usize) * (height as usize) * 4;
        let (frame_tx, frame_rx) = bounded::<Vec<u8>>(FRAME_CHANNEL_DEPTH);
        let (free_tx, free_rx) = bounded::<Vec<u8>>(FRAME_CHANNEL_DEPTH + 1);
        for _ in 0..(FRAME_CHANNEL_DEPTH + 1) {
            let _ = free_tx.send(vec![0_u8; frame_bytes]);
        }

        let writer_handle = thread::Builder::new()
            .name("bebou-ffmpeg-writer".to_string())
            .spawn(move || -> Result<()> {
                let mut writer = BufWriter::with_capacity(FFMPEG_STDIN_BUF_BYTES, stdin);
                while let Ok(buf) = frame_rx.recv() {
                    writer
                        .write_all(&buf)
                        .context("Failed writing RGBA frame to ffmpeg stdin")?;
                    let _ = free_tx.try_send(buf);
                }
                writer.flush().context("Failed flushing ffmpeg stdin")?;
                Ok(())
            })
            .context("Failed to spawn ffmpeg writer thread")?;

        let render_res: Result<()> = (|| {
            for i in 0..total_frames {
                let slot = i % RING_SLOTS;
                if i >= RING_SLOTS {
                    let mut buf = acquire_free_buf(&free_rx, frame_bytes);
                    encode_wait_ms += gpu.collect_slot(slot, &mut buf)?;
                    frame_tx
                        .send(buf)
                        .map_err(|_| anyhow!("ffmpeg writer thread exited early"))?;
                }
                let t = from_sec + (i as f64) * dt;
                let prev_t_override = cfg.shutter_angle.map(|ang| {
                    let shutter_sec = (ang.clamp(0.0, 360.0) / 360.0) * dt;
                    (t - shutter_sec).max(0.0)
                });
                let timing = gpu.submit_frame_to_slot(slot, stage, t, prev_t_override, i as u32)?;
                cpu_raster_ms += timing.cpu_raster_ms;
                gpu_submit_ms += timing.gpu_submit_ms;
            }

            // Drain remaining in-flight ring slots in exact chronological frame order.
            let drain_start = total_frames.saturating_sub(RING_SLOTS);
            for i in drain_start..total_frames {
                let slot = i % RING_SLOTS;
                let mut buf = acquire_free_buf(&free_rx, frame_bytes);
                encode_wait_ms += gpu.collect_slot(slot, &mut buf)?;
                frame_tx
                    .send(buf)
                    .map_err(|_| anyhow!("ffmpeg writer thread exited early"))?;
            }
            Ok(())
        })();

        // Drop senders/receivers so writer thread flushes and closes ffmpeg stdin cleanly without blocking.
        drop(frame_tx);
        drop(free_rx);
        let writer_res = writer_handle
            .join()
            .map_err(|_| anyhow!("ffmpeg writer thread panicked"))?;

        let status = ffmpeg.wait().context("Failed waiting for ffmpeg exit")?;
        let mut err_text = String::new();
        if let Some(ref mut se) = stderr {
            let _ = se.read_to_string(&mut err_text);
        }

        if let Err(err) = render_res.and(writer_res) {
            stage.use_soundtrack(prev_soundtrack);
            return Err(err);
        }
        if !status.success() {
            stage.use_soundtrack(prev_soundtrack);
            bail!(
                "ffmpeg ({}) exited with {status}: {}",
                encoder.ffmpeg_name(),
                err_text.trim()
            );
        }
    }

    // Restore original soundtrack attachment on stage.
    stage.use_soundtrack(prev_soundtrack);

    let bytes = std::fs::metadata(&cfg.out_path)
        .with_context(|| format!("Missing encoded MP4 at {}", cfg.out_path.display()))?
        .len();
    if bytes == 0 {
        bail!("Encoded MP4 is empty: {}", cfg.out_path.display());
    }

    let elapsed_ms = t_start.elapsed().as_secs_f64() * 1000.0;
    let effective_fps = if elapsed_ms > 0.0 {
        (total_frames as f64) / (elapsed_ms / 1000.0)
    } else {
        0.0
    };

    if !cfg.quiet {
        eprintln!(
            "[render] {} frames ({}x{} @ {:.2}fps) -> {} ({:.2} MB) in {:.2}s ({:.1} fps) via {} + {}",
            total_frames,
            width,
            height,
            fps,
            cfg.out_path.display(),
            bytes as f64 / (1024.0 * 1024.0),
            elapsed_ms / 1000.0,
            effective_fps,
            gpu_name,
            encoder_name
        );
    }

    Ok(RenderMetrics {
        frames: total_frames,
        width,
        height,
        fps,
        duration_sec,
        elapsed_ms,
        effective_fps,
        bytes,
        gpu_name,
        encoder_name,
        soundtrack_muxed,
        cpu_raster_ms,
        gpu_submit_ms,
        encode_wait_ms,
    })
}

/// Renders sampled frames on Metal `GpuStage3D` and composites a clean `#F5F5F7` / `#18181B`
/// Bento contact sheet PNG with `t = X.XXs` badges.
pub fn inspect_stage_to_png(stage: &mut Stage, cfg: &InspectConfig) -> Result<InspectMetrics> {
    let t_start = Instant::now();
    let (render_w, render_h) = resolve_output_dimensions(
        stage.width,
        stage.height,
        cfg.width,
        cfg.height,
        cfg.resolution.as_deref(),
        cfg.scale,
    );

    let from_sec = cfg.from.unwrap_or(0.0).max(0.0);
    let stage_dur = stage.duration().max(0.0);
    let to_sec = cfg.to.unwrap_or(stage_dur).max(from_sec);

    let timestamps: Vec<f64> = if !cfg.at.is_empty() {
        cfg.at.clone()
    } else {
        let n = cfg.frames.max(1);
        if n == 1 || (to_sec - from_sec) <= 1e-6 {
            vec![from_sec]
        } else {
            (0..n)
                .map(|i| from_sec + (to_sec - from_sec) * (i as f64) / ((n - 1) as f64))
                .collect()
        }
    };

    let mut gpu = GpuStage3D::new(render_w, render_h)?;
    let gpu_name = gpu.gpu_name();

    let tile_w = cfg.tile_width.max(120);
    let tile_h = ((tile_w as f64) * (render_h as f64 / render_w.max(1) as f64))
        .round()
        .max(68.0) as u32;
    let count = timestamps.len();
    let cols = if count <= 2 {
        count as u32
    } else if count <= 9 {
        3
    } else {
        4
    };
    let rows = (count as u32).div_ceil(cols);

    let pad = 20_u32;
    let gutter = 16_u32;
    let header_h = 56_u32;
    let card_pad = 6_u32;
    let cell_w = tile_w + card_pad * 2;
    let cell_h = tile_h + card_pad * 2;

    let sheet_w = pad * 2 + cols * cell_w + cols.saturating_sub(1) * gutter;
    let sheet_h = header_h + pad * 2 + rows * cell_h + rows.saturating_sub(1) * gutter;

    let mut sheet = Canvas2D::new(sheet_w as f32, sheet_h as f32, 1.0);
    // Light Apple Bento background (#F5F5F7) + solid dark anchor header (#18181B).
    sheet.clear(Color::from_hex("#F5F5F7"));
    sheet.fill_rect(0.0, 0.0, sheet_w as f32, header_h as f32, Color::from_hex("#18181B"));

    let header_text = format!(
        "{} · {} frames · Metal ({})",
        cfg.name, count, gpu_name
    );
    let header_style = FontStyle::sans(18.0, 600);
    sheet.draw_text(
        &header_text,
        pad as f32,
        header_h as f32 * 0.5,
        &header_style,
        Color::WHITE,
        TextAlign::Left,
        TextBaseline::Middle,
    );

    let badge_style = FontStyle::mono(13.0, 600);
    for (i, &t) in timestamps.iter().enumerate() {
        let rgba = gpu.render_frame_rgba(stage, t, None, i as u32)?;
        let src_img = RgbaImage::from_raw(render_w, render_h, rgba)
            .ok_or_else(|| anyhow!("Failed to construct RgbaImage for frame {i}"))?;
        let resized = if render_w == tile_w && render_h == tile_h {
            src_img
        } else {
            imageops::resize(&src_img, tile_w, tile_h, FilterType::CatmullRom)
        };

        let col = (i as u32) % cols;
        let row = (i as u32) / cols;
        let cx = pad + col * (cell_w + gutter);
        let cy = header_h + pad + row * (cell_h + gutter);

        // Crisp pure-white Bento frame around each tile.
        sheet.fill_rounded_rect(
            cx as f32,
            cy as f32,
            cell_w as f32,
            cell_h as f32,
            10.0,
            Color::WHITE,
        );
        sheet.stroke_rounded_rect(
            cx as f32,
            cy as f32,
            cell_w as f32,
            cell_h as f32,
            10.0,
            1.0,
            Color::rgba(24, 24, 27, 0.10),
        );

        let tile_x = cx + card_pad;
        let tile_y = cy + card_pad;
        let premul = straight_to_premul(resized.as_raw());
        if let Some(tile_pm) = Pixmap::from_vec(
            premul,
            tiny_skia::IntSize::from_wh(tile_w, tile_h)
                .ok_or_else(|| anyhow!("Invalid tile dimensions {tile_w}x{tile_h}"))?,
        ) {
            sheet.draw_pixmap(&tile_pm, tile_x as f32, tile_y as f32, tile_w as f32, tile_h as f32, 1.0);
        }

        // Timestamp pill badge (`t = X.XXs`).
        let label = format!("t = {t:.2}s");
        let (tw, _th) = sheet.measure_text(&label, &badge_style);
        let bw = (tw + 16.0).max(74.0);
        let bh = 24.0;
        let bx = (tile_x + 10) as f32;
        let by = (tile_y + tile_h).saturating_sub(34) as f32;
        sheet.fill_rounded_rect(bx, by, bw, bh, 6.0, Color::rgba(24, 24, 27, 0.86));
        sheet.draw_text(
            &label,
            bx + bw * 0.5,
            by + bh * 0.5,
            &badge_style,
            Color::WHITE,
            TextAlign::Center,
            TextBaseline::Middle,
        );
    }

    if let Some(parent) = cfg.out_path.parent()
        && !parent.as_os_str().is_empty()
    {
        std::fs::create_dir_all(parent)
            .with_context(|| format!("Failed to create inspect output dir {}", parent.display()))?;
    }

    let final_rgba = sheet.as_straight_rgba();
    let final_img = RgbaImage::from_raw(sheet_w, sheet_h, final_rgba)
        .ok_or_else(|| anyhow!("Failed to construct final contact sheet image"))?;
    final_img
        .save(&cfg.out_path)
        .with_context(|| format!("Failed to save contact sheet {}", cfg.out_path.display()))?;

    let bytes = std::fs::metadata(&cfg.out_path)?.len();
    let elapsed_ms = t_start.elapsed().as_secs_f64() * 1000.0;

    if !cfg.quiet {
        eprintln!(
            "[inspect] {} tiles ({}x{}) -> {} ({:.1} KB) in {:.0}ms via {}",
            count,
            sheet_w,
            sheet_h,
            cfg.out_path.display(),
            bytes as f64 / 1024.0,
            elapsed_ms,
            gpu_name
        );
    }

    Ok(InspectMetrics {
        tiles: count,
        sheet_width: sheet_w,
        sheet_height: sheet_h,
        bytes,
        elapsed_ms,
        gpu_name,
        timestamps,
    })
}

#[inline]
fn straight_to_premul(src: &[u8]) -> Vec<u8> {
    let mut out = vec![0_u8; src.len()];
    for (s, d) in src.chunks_exact(4).zip(out.chunks_exact_mut(4)) {
        let a = s[3] as u32;
        if a == 255 {
            d.copy_from_slice(s);
        } else if a == 0 {
            d.copy_from_slice(&[0, 0, 0, 0]);
        } else {
            d[0] = ((s[0] as u32 * a + 127) / 255) as u8;
            d[1] = ((s[1] as u32 * a + 127) / 255) as u8;
            d[2] = ((s[2] as u32 * a + 127) / 255) as u8;
            d[3] = a as u8;
        }
    }
    out
}

/// Convenience helper checking whether `ffmpeg` is available on `PATH`.
pub fn is_ffmpeg_available() -> bool {
    Command::new("ffmpeg")
        .arg("-version")
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

#[allow(dead_code)]
fn _assert_send(_p: &Path) {}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::stage::Node3D;
    use crate::units::DurationExt;

    #[test]
    fn dimension_and_bitrate_helpers() {
        assert_eq!(
            resolve_output_dimensions(1920, 1080, None, None, Some("720p"), None),
            (1280, 720)
        );
        assert_eq!(
            resolve_output_dimensions(1080, 1920, None, None, Some("1080p"), None),
            (1080, 1920)
        );
        assert_eq!(
            resolve_output_dimensions(1920, 1080, None, None, Some("4k"), None),
            (3840, 2160)
        );
        assert_eq!(
            resolve_output_dimensions(1921, 1079, None, None, None, None),
            (1920, 1078)
        );
        assert_eq!(
            compute_bitrate_kbps(1920, 1080, RenderQuality::High, None),
            14_000
        );
        assert_eq!(
            compute_bitrate_kbps(3840, 2160, RenderQuality::VeryHigh, None),
            55_000
        );
    }

    #[test]
    fn inspect_and_encode_real_metal_short_clip() {
        let mut stage = Stage::new().size(320, 180).fps(30.0).bg("#09090B");
        let card = stage.add(
            Node3D::custom(160.0, 90.0, |c, _t| {
                c.fill_rounded_rect(0.0, 0.0, 160.0, 90.0, 14.0, Color::from_hex("#38BDF8"));
            })
            .id("card")
            .dpr(1.0),
        );
        stage.act(|a| {
            a.run(card.x.from_to(-60.0, 60.0, 0.25.s().linear()));
        });

        let tmp = std::env::temp_dir();
        let sheet_path = tmp.join("bebou_motion_rust_inspect_test.png");
        let inspect_cfg = InspectConfig {
            name: "Smoke".to_string(),
            out_path: sheet_path.clone(),
            frames: 4,
            tile_width: 240,
            quiet: true,
            ..InspectConfig::new(&sheet_path)
        };
        let im = inspect_stage_to_png(&mut stage, &inspect_cfg).expect("inspect contact sheet");
        assert_eq!(im.tiles, 4);
        assert!(im.bytes > 1000);
        let _ = std::fs::remove_file(&sheet_path);

        if is_ffmpeg_available() {
            let mp4_path = tmp.join("bebou_motion_rust_encode_test.mp4");
            let mut rcfg = RenderConfig::new(&mp4_path);
            rcfg.fps = Some(30.0);
            rcfg.to = Some(0.25);
            rcfg.quiet = true;
            let rm = render_stage_to_mp4(&mut stage, &rcfg).expect("render mp4 via Metal + ffmpeg");
            assert!(rm.frames >= 7);
            assert!(rm.bytes > 1000);
            eprintln!(
                "[test] encoded {} frames in {:.1}ms ({:.1} fps) using {} + {}",
                rm.frames, rm.elapsed_ms, rm.effective_fps, rm.gpu_name, rm.encoder_name
            );
            let _ = std::fs::remove_file(&mp4_path);
        }
    }
}
