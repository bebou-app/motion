//! In-process CLI execution entry point for compiled Rust video spec files and Cargo examples.
//!
//! Any standalone `.rs` video spec or Cargo example can expose:
//! ```ignore
//! fn main() -> anyhow::Result<()> {
//!     bebou_motion::run_scene("my-video", scene)
//! }
//! ```
//! and immediately support `render`, `inspect`, `--resolution`, `--fps`, `--soundtrack`, `--out`, etc.

use std::path::PathBuf;

use anyhow::{Result, bail};
use clap::{Parser, Subcommand, ValueEnum};

use crate::encoder::{
    InspectConfig, RenderConfig, RenderQuality, VideoEncoder, inspect_stage_to_png,
    render_stage_to_mp4,
};
use crate::stage::Stage;

#[derive(Copy, Clone, Debug, ValueEnum)]
pub enum CliEncoder {
    Auto,
    Videotoolbox,
    Hevc,
    X264,
}

impl From<CliEncoder> for VideoEncoder {
    fn from(v: CliEncoder) -> Self {
        match v {
            CliEncoder::Auto => VideoEncoder::Auto,
            CliEncoder::Videotoolbox => VideoEncoder::H264VideoToolbox,
            CliEncoder::Hevc => VideoEncoder::HevcVideoToolbox,
            CliEncoder::X264 => VideoEncoder::Libx264,
        }
    }
}

#[derive(Copy, Clone, Debug, ValueEnum)]
pub enum CliQuality {
    High,
    VeryHigh,
}

impl From<CliQuality> for RenderQuality {
    fn from(v: CliQuality) -> Self {
        match v {
            CliQuality::High => RenderQuality::High,
            CliQuality::VeryHigh => RenderQuality::VeryHigh,
        }
    }
}

#[derive(Parser, Debug)]
#[command(name = "bebou-scene", about = "Execute a compiled bebou-motion Rust scene")]
struct SceneCli {
    #[command(subcommand)]
    command: SceneCommand,
}

#[derive(Subcommand, Debug)]
enum SceneCommand {
    /// Render scene to hardware-accelerated MP4 using native Metal + multi-core CPU
    Render {
        #[arg(long)]
        width: Option<u32>,
        #[arg(long)]
        height: Option<u32>,
        #[arg(long)]
        resolution: Option<String>,
        #[arg(long)]
        scale: Option<f32>,
        #[arg(long)]
        fps: Option<f64>,
        #[arg(long, allow_hyphen_values = true)]
        from: Option<f64>,
        #[arg(long, allow_hyphen_values = true)]
        to: Option<f64>,
        #[arg(long)]
        soundtrack: Option<PathBuf>,
        #[arg(long, default_value = "clip.mp4")]
        out: PathBuf,
        #[arg(long, value_enum, default_value_t = CliEncoder::Auto)]
        encoder: CliEncoder,
        #[arg(long, value_enum, default_value_t = CliQuality::High)]
        quality: CliQuality,
        #[arg(long)]
        bitrate: Option<u32>,
        #[arg(long)]
        shutter: Option<f64>,
        #[arg(long)]
        quiet: bool,
        #[arg(long)]
        json: bool,
    },
    /// Render a timestamped Bento contact-sheet PNG directly on Metal
    Inspect {
        #[arg(long)]
        width: Option<u32>,
        #[arg(long)]
        height: Option<u32>,
        #[arg(long)]
        resolution: Option<String>,
        #[arg(long)]
        scale: Option<f32>,
        #[arg(long, default_value_t = 9)]
        frames: usize,
        #[arg(long, default_value_t = 3)]
        cols: usize,
        #[arg(long, allow_hyphen_values = true)]
        from: Option<f64>,
        #[arg(long, allow_hyphen_values = true)]
        to: Option<f64>,
        #[arg(long, value_delimiter = ',')]
        at: Option<Vec<f64>>,
        #[arg(long)]
        soundtrack: Option<PathBuf>,
        #[arg(long, default_value = "contact-sheet.png")]
        out: PathBuf,
        #[arg(long)]
        quiet: bool,
        #[arg(long)]
        json: bool,
    },
    /// Print scene metadata (dimensions, fps, duration, node count)
    Info,
}

/// Runs the scene builder with CLI arguments from `std::env::args()`.
pub fn run_scene<F>(scene_name: &str, build: F) -> Result<()>
where
    F: FnOnce(&mut Stage),
{
    let args: Vec<String> = std::env::args().collect();
    run_scene_with_args(scene_name, build, args)
}

/// Runs the scene builder with an explicit argument slice.
pub fn run_scene_with_args<F, I, T>(scene_name: &str, build: F, args: I) -> Result<()>
where
    F: FnOnce(&mut Stage),
    I: IntoIterator<Item = T>,
    T: Into<std::ffi::OsString> + Clone,
{
    let parsed = SceneCli::parse_from(args);
    let mut stage = Stage::new();
    build(&mut stage);

    match parsed.command {
        SceneCommand::Info => {
            let nodes = stage.traverse().len();
            println!(
                "{{\"scene\":{:?},\"width\":{},\"height\":{},\"fps\":{},\"durationSec\":{:.4},\"nodes\":{}}}",
                scene_name,
                stage.width,
                stage.height,
                stage.fps,
                stage.duration(),
                nodes
            );
            Ok(())
        }
        SceneCommand::Render {
            width,
            height,
            resolution,
            scale,
            fps,
            from,
            to,
            soundtrack,
            out,
            encoder,
            quality,
            bitrate,
            shutter,
            quiet,
            json,
        } => {
            if let Some(p) = &soundtrack {
                if !p.exists() {
                    bail!("Soundtrack file not found: {}", p.display());
                }
            }
            let cfg = RenderConfig {
                width,
                height,
                resolution,
                scale,
                fps,
                from,
                to,
                soundtrack_path: soundtrack,
                out_path: out.clone(),
                encoder: encoder.into(),
                quality: quality.into(),
                bitrate_kbps: bitrate,
                shutter_angle: shutter,
                quiet,
            };
            let metrics = render_stage_to_mp4(&mut stage, &cfg)?;
            if json {
                println!(
                    "{{\"out\":{:?},\"frames\":{},\"width\":{},\"height\":{},\"fps\":{},\"durationSec\":{:.3},\"elapsedMs\":{:.1},\"effectiveFps\":{:.2},\"bytes\":{},\"gpu\":{:?},\"encoder\":{:?},\"soundtrackMuxed\":{},\"cpuRasterMs\":{:.1},\"gpuSubmitMs\":{:.1},\"encodeWaitMs\":{:.1}}}",
                    out.display().to_string(),
                    metrics.frames,
                    metrics.width,
                    metrics.height,
                    metrics.fps,
                    metrics.duration_sec,
                    metrics.elapsed_ms,
                    metrics.effective_fps,
                    metrics.bytes,
                    metrics.gpu_name,
                    metrics.encoder_name,
                    metrics.soundtrack_muxed,
                    metrics.cpu_raster_ms,
                    metrics.gpu_submit_ms,
                    metrics.encode_wait_ms
                );
            } else {
                if !quiet {
                    let mb = metrics.bytes as f64 / (1024.0 * 1024.0);
                    eprintln!(
                        "Rendered {} ({} frames, {:.2}s, {}x{}, {:.2} MB) in {:.0} ms ({:.1} fps, GPU={}, encoder={}, audio={})",
                        out.display(),
                        metrics.frames,
                        metrics.duration_sec,
                        metrics.width,
                        metrics.height,
                        mb,
                        metrics.elapsed_ms,
                        metrics.effective_fps,
                        metrics.gpu_name,
                        metrics.encoder_name,
                        if metrics.soundtrack_muxed { "aac" } else { "none" },
                    );
                }
                println!("{}", out.display());
            }
            Ok(())
        }
        SceneCommand::Inspect {
            width,
            height,
            resolution,
            scale,
            frames,
            cols,
            from,
            to,
            at,
            soundtrack,
            out,
            quiet,
            json,
        } => {
            if let Some(p) = &soundtrack {
                if !p.exists() {
                    bail!("Soundtrack file not found: {}", p.display());
                }
                let st = crate::soundtrack::Soundtrack::from_file(
                    p,
                    crate::soundtrack::SoundtrackOptions::default(),
                )?;
                stage.use_soundtrack(Some(std::sync::Arc::new(st)));
            }
            let _ = cols;
            let cfg = InspectConfig {
                name: scene_name.to_string(),
                width,
                height,
                resolution,
                scale,
                frames,
                from,
                to,
                at: at.unwrap_or_default(),
                out_path: out.clone(),
                tile_width: 426,
                quiet,
            };
            let metrics = inspect_stage_to_png(&mut stage, &cfg)?;
            if json {
                println!(
                    "{{\"out\":{:?},\"tiles\":{},\"width\":{},\"height\":{},\"elapsedMs\":{:.1},\"bytes\":{},\"gpu\":{:?}}}",
                    out.display().to_string(),
                    metrics.tiles,
                    metrics.sheet_width,
                    metrics.sheet_height,
                    metrics.elapsed_ms,
                    metrics.bytes,
                    metrics.gpu_name,
                );
            } else {
                if !quiet {
                    eprintln!(
                        "Inspected {} ({} tiles, {}x{}) in {:.0} ms (GPU={})",
                        out.display(),
                        metrics.tiles,
                        metrics.sheet_width,
                        metrics.sheet_height,
                        metrics.elapsed_ms,
                        metrics.gpu_name,
                    );
                }
                println!("{}", out.display());
            }
            Ok(())
        }
    }
}
