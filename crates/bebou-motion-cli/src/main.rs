//! Standalone `bebou-motion` Spec-as-Code CLI.
//!
//! Compiles and executes any `.rs` video spec natively on Metal via a cached
//! runner crate sharing the workspace `target/` directory so incremental spec
//! builds stay sub-second with zero browser or DOM dependency.

use std::ffi::OsStr;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::Instant;

use anyhow::{Context, Result, bail};
use bebou_motion::gpu::GpuStage3D;
use bebou_motion::runner::{CliEncoder, CliQuality};
use bebou_motion::video_io::{CompareOptions, ExtractRefOptions, compare_videos, extract_ref};
use clap::{Parser, Subcommand};

const RUNNER_CRATE_NAME: &str = "bebou-spec-runner";
const TOOLCHAIN_PATH_PREFIX: &str = "/opt/homebrew/opt/rustup/bin";

#[derive(Parser, Debug)]
#[command(
    name = "bebou-motion",
    version,
    about = "Native Metal + multi-core Rust programmatic 3D motion-graphics engine"
)]
struct Cli {
    #[command(subcommand)]
    command: Commands,
}

#[derive(Subcommand, Debug)]
enum Commands {
    /// Compile and render a Rust `.rs` video spec directly to MP4 on Metal
    Render {
        /// Path to the `.rs` video spec file
        spec: PathBuf,
        #[arg(long, default_value = "clip.mp4")]
        out: PathBuf,
        #[arg(long)]
        width: Option<u32>,
        #[arg(long)]
        height: Option<u32>,
        /// Named resolution preset: 720p, 1080p, 2k, 4k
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
        /// Compile spec in debug mode instead of release
        #[arg(long)]
        debug: bool,
        /// Show full cargo build output
        #[arg(long)]
        verbose: bool,
    },
    /// Render a timestamped Bento contact-sheet PNG directly on Metal
    Inspect {
        /// Path to the `.rs` video spec file
        spec: PathBuf,
        #[arg(long, default_value = "contact-sheet.png")]
        out: PathBuf,
        #[arg(long, default_value_t = 9)]
        frames: usize,
        #[arg(long, default_value_t = 3)]
        cols: usize,
        #[arg(long, value_delimiter = ',')]
        at: Option<Vec<f64>>,
        #[arg(long, allow_hyphen_values = true)]
        from: Option<f64>,
        #[arg(long, allow_hyphen_values = true)]
        to: Option<f64>,
        #[arg(long)]
        width: Option<u32>,
        #[arg(long)]
        height: Option<u32>,
        #[arg(long)]
        resolution: Option<String>,
        #[arg(long)]
        scale: Option<f32>,
        #[arg(long)]
        soundtrack: Option<PathBuf>,
        #[arg(long)]
        quiet: bool,
        #[arg(long)]
        json: bool,
        /// Compile spec in debug mode instead of release
        #[arg(long)]
        debug: bool,
        /// Show full cargo build output
        #[arg(long)]
        verbose: bool,
    },
    /// Print scene metadata JSON (dimensions, fps, duration, node count)
    Info {
        /// Path to the `.rs` video spec file
        spec: PathBuf,
        /// Compile spec in debug mode instead of release
        #[arg(long)]
        debug: bool,
        /// Show full cargo build output
        #[arg(long)]
        verbose: bool,
    },
    /// Detect cuts in a reference MP4 and emit a contact sheet + JSON manifest
    ExtractRef {
        /// Path to the reference video file
        input: PathBuf,
        #[arg(long, default_value_t = 12)]
        frames: usize,
        #[arg(long, default_value_t = 4)]
        cols: usize,
        #[arg(long, default_value_t = 0.18)]
        threshold: f64,
        #[arg(long, default_value = "ref-sheet.png")]
        out: PathBuf,
        #[arg(long, default_value = "ref-cuts.json")]
        json: PathBuf,
    },
    /// Compare target vs candidate MP4 across Appearance, Optics/Bokeh, and Animation
    Compare {
        /// Reference target MP4
        target: PathBuf,
        /// Candidate rendered MP4
        candidate: PathBuf,
        #[arg(long, allow_hyphen_values = true)]
        from: Option<f64>,
        #[arg(long, allow_hyphen_values = true)]
        to: Option<f64>,
        #[arg(long, default_value_t = 12.0)]
        fps: f64,
        #[arg(long, default_value_t = 640)]
        width: u32,
        #[arg(long, default_value_t = 3.0)]
        window: f64,
        #[arg(long, default_value_t = 10)]
        worst: usize,
        #[arg(long)]
        sheet: Option<PathBuf>,
        #[arg(long)]
        bokeh_sheet: Option<PathBuf>,
        #[arg(long)]
        json: Option<PathBuf>,
    },
    /// Generate a starter Rust video spec file
    Init {
        /// Output path for the new `.rs` spec file
        out: PathBuf,
        /// Overwrite existing file if present
        #[arg(long)]
        force: bool,
    },
    /// Check GPU backend, CPU threads, ffmpeg encoders, and rustc toolchain
    Doctor,
}

#[derive(Clone, Debug)]
struct SpecRunnerPaths {
    crate_dir: PathBuf,
    runner_dir: PathBuf,
    target_dir: PathBuf,
}

fn main() -> Result<()> {
    let cli = Cli::parse();
    match cli.command {
        Commands::Render {
            spec,
            out,
            width,
            height,
            resolution,
            scale,
            fps,
            from,
            to,
            soundtrack,
            encoder,
            quality,
            bitrate,
            shutter,
            quiet,
            json,
            debug,
            verbose,
        } => {
            let mut args = vec![
                "render".to_string(),
                "--out".to_string(),
                out.to_string_lossy().into_owned(),
            ];
            push_opt(&mut args, "--width", width);
            push_opt(&mut args, "--height", height);
            push_opt(&mut args, "--resolution", resolution);
            push_opt(&mut args, "--scale", scale);
            push_opt(&mut args, "--fps", fps);
            push_opt(&mut args, "--from", from);
            push_opt(&mut args, "--to", to);
            if let Some(p) = soundtrack {
                args.push("--soundtrack".to_string());
                args.push(p.to_string_lossy().into_owned());
            }
            args.push("--encoder".to_string());
            args.push(encoder_arg(encoder).to_string());
            args.push("--quality".to_string());
            args.push(quality_arg(quality).to_string());
            push_opt(&mut args, "--bitrate", bitrate);
            push_opt(&mut args, "--shutter", shutter);
            if quiet {
                args.push("--quiet".to_string());
            }
            if json {
                args.push("--json".to_string());
            }
            run_spec(&spec, &args, !debug, verbose, quiet || json, "render")
        }
        Commands::Inspect {
            spec,
            out,
            frames,
            cols,
            at,
            from,
            to,
            width,
            height,
            resolution,
            scale,
            soundtrack,
            quiet,
            json,
            debug,
            verbose,
        } => {
            let mut args = vec![
                "inspect".to_string(),
                "--out".to_string(),
                out.to_string_lossy().into_owned(),
                "--frames".to_string(),
                frames.to_string(),
                "--cols".to_string(),
                cols.to_string(),
            ];
            if let Some(ts) = at
                && !ts.is_empty()
            {
                let joined = ts
                    .iter()
                    .map(|v| v.to_string())
                    .collect::<Vec<_>>()
                    .join(",");
                args.push("--at".to_string());
                args.push(joined);
            }
            push_opt(&mut args, "--from", from);
            push_opt(&mut args, "--to", to);
            push_opt(&mut args, "--width", width);
            push_opt(&mut args, "--height", height);
            push_opt(&mut args, "--resolution", resolution);
            push_opt(&mut args, "--scale", scale);
            if let Some(p) = soundtrack {
                args.push("--soundtrack".to_string());
                args.push(p.to_string_lossy().into_owned());
            }
            if quiet {
                args.push("--quiet".to_string());
            }
            if json {
                args.push("--json".to_string());
            }
            run_spec(&spec, &args, !debug, verbose, quiet || json, "inspect")
        }
        Commands::Info {
            spec,
            debug,
            verbose,
        } => run_spec(&spec, &["info".to_string()], !debug, verbose, true, "info"),
        Commands::ExtractRef {
            input,
            frames,
            cols,
            threshold,
            out,
            json,
        } => {
            let opts = ExtractRefOptions {
                frames,
                cols,
                threshold,
                out_sheet: Some(out.clone()),
                out_json: Some(json.clone()),
                ..Default::default()
            };
            let manifest = extract_ref(&input, opts)?;
            eprintln!(
                "Extracted {} frames ({} cuts, {} suggested acts) -> {} / {}",
                manifest.sampled_timestamps.len(),
                manifest.cuts.len(),
                manifest.suggested_acts.len(),
                out.display(),
                json.display()
            );
            println!("{}", json.display());
            Ok(())
        }
        Commands::Compare {
            target,
            candidate,
            from,
            to,
            fps,
            width,
            window,
            worst,
            sheet,
            bokeh_sheet,
            json,
        } => {
            let opts = CompareOptions {
                from: from.unwrap_or(0.0).max(0.0),
                to,
                fps,
                width,
                window_sec: window,
                worst,
                sheet: sheet.clone(),
                bokeh_sheet: bokeh_sheet.clone(),
                json: json.clone(),
            };
            let report = compare_videos(&target, &candidate, opts)?;
            print!("{}", report.format_summary(window));
            if let Some(p) = sheet {
                eprintln!("Saved diff sheet: {}", p.display());
            }
            if let Some(p) = bokeh_sheet {
                eprintln!("Saved bokeh sheet: {}", p.display());
            }
            if let Some(p) = json {
                eprintln!("Saved JSON report: {}", p.display());
            }
            Ok(())
        }
        Commands::Init { out, force } => init_spec(&out, force),
        Commands::Doctor => run_doctor(),
    }
}

fn push_opt<T: ToString>(args: &mut Vec<String>, flag: &str, value: Option<T>) {
    if let Some(v) = value {
        args.push(flag.to_string());
        args.push(v.to_string());
    }
}

fn encoder_arg(encoder: CliEncoder) -> &'static str {
    match encoder {
        CliEncoder::Auto => "auto",
        CliEncoder::Videotoolbox => "videotoolbox",
        CliEncoder::Hevc => "hevc",
        CliEncoder::X264 => "x264",
    }
}

fn quality_arg(quality: CliQuality) -> &'static str {
    match quality {
        CliQuality::High => "high",
        CliQuality::VeryHigh => "very-high",
    }
}

fn is_crate_dir(path: &Path) -> bool {
    path.join("Cargo.toml").is_file()
}

fn locate_bebou_motion_crate() -> Result<PathBuf> {
    if let Ok(env_path) = std::env::var("BEBOU_MOTION_CRATE") {
        let p = PathBuf::from(env_path);
        if is_crate_dir(&p) {
            return std::fs::canonicalize(&p)
                .with_context(|| format!("Failed to resolve BEBOU_MOTION_CRATE {}", p.display()));
        }
        bail!(
            "BEBOU_MOTION_CRATE is set to {}, but Cargo.toml was not found there",
            p.display()
        );
    }

    let compile_time = Path::new(env!("CARGO_MANIFEST_DIR")).join("../bebou-motion");
    if is_crate_dir(&compile_time) {
        return std::fs::canonicalize(&compile_time).with_context(|| {
            format!(
                "Failed to resolve compile-time crate path {}",
                compile_time.display()
            )
        });
    }

    let mut roots = Vec::new();
    if let Ok(cwd) = std::env::current_dir() {
        roots.push(cwd);
    }
    if let Ok(exe) = std::env::current_exe()
        && let Some(dir) = exe.parent()
    {
        roots.push(dir.to_path_buf());
    }

    for root in roots {
        for ancestor in root.ancestors() {
            let candidate = ancestor.join("crates/bebou-motion");
            if is_crate_dir(&candidate) {
                return std::fs::canonicalize(&candidate).with_context(|| {
                    format!("Failed to resolve crate path {}", candidate.display())
                });
            }
        }
    }

    bail!(
        "Could not locate bebou-motion crate. Set BEBOU_MOTION_CRATE=/path/to/crates/bebou-motion."
    )
}

fn resolve_runner_paths(crate_dir: PathBuf) -> SpecRunnerPaths {
    let workspace_root = crate_dir
        .parent()
        .and_then(|p| p.parent())
        .filter(|ws| ws.join("Cargo.toml").is_file() && ws.join("crates/bebou-motion") == crate_dir);

    if let Some(ws) = workspace_root {
        let target_dir = ws.join("target");
        let runner_dir = target_dir.join("bebou-spec-runner");
        return SpecRunnerPaths {
            crate_dir,
            runner_dir,
            target_dir,
        };
    }

    let home = std::env::var_os("HOME")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir);
    let cache_root = home.join(".cache/bebou-motion/spec-runner");
    let target_dir = cache_root.join("target");
    SpecRunnerPaths {
        crate_dir,
        runner_dir: cache_root,
        target_dir,
    }
}

fn build_cargo_path() -> String {
    let mut parts = Vec::new();
    parts.push(TOOLCHAIN_PATH_PREFIX.to_string());
    if let Ok(home) = std::env::var("HOME") {
        parts.push(format!("{home}/.cargo/bin"));
    }
    parts.push("/opt/homebrew/bin".to_string());
    if let Ok(existing) = std::env::var("PATH")
        && !existing.is_empty()
    {
        parts.push(existing);
    }
    parts.join(":")
}

fn escape_rust_string(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for ch in value.chars() {
        match ch {
            '\\' => out.push_str("\\\\"),
            '"' => out.push_str("\\\""),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c => out.push(c),
        }
    }
    out
}

fn write_if_changed(path: &Path, content: &str) -> Result<()> {
    if let Ok(existing) = std::fs::read_to_string(path)
        && existing == content
    {
        return Ok(());
    }
    if let Some(parent) = path.parent()
        && !parent.as_os_str().is_empty()
    {
        std::fs::create_dir_all(parent)
            .with_context(|| format!("Failed to create directory {}", parent.display()))?;
    }
    std::fs::write(path, content)
        .with_context(|| format!("Failed to write {}", path.display()))
}

fn generate_runner_cargo_toml(crate_dir: &Path, direct_bin_path: Option<&Path>) -> String {
    let crate_path = escape_rust_string(&crate_dir.to_string_lossy());
    let bin_path = direct_bin_path
        .map(|p| escape_rust_string(&p.to_string_lossy()))
        .unwrap_or_else(|| "src/main.rs".to_string());
    format!(
        r#"[package]
name = "{RUNNER_CRATE_NAME}"
version = "0.1.0"
edition = "2024"

[workspace]

[[bin]]
name = "{RUNNER_CRATE_NAME}"
path = "{bin_path}"

[dependencies]
anyhow = "1.0"
bebou-motion = {{ path = "{crate_path}" }}

[profile.release]
opt-level = 2
lto = false
codegen-units = 16

[profile.release.package."*"]
opt-level = 3
"#
    )
}

fn generate_runner_main(spec_abs: &Path) -> String {
    let abs_str = spec_abs.to_string_lossy();
    let stem = spec_abs
        .file_stem()
        .and_then(OsStr::to_str)
        .unwrap_or("scene");
    let escaped_path = escape_rust_string(&abs_str);
    let escaped_stem = escape_rust_string(stem);
    format!(
        r#"#[path = "{escaped_path}"]
mod spec;

fn main() -> anyhow::Result<()> {{
    bebou_motion::run_scene("{escaped_stem}", spec::scene)
}}
"#
    )
}

fn is_ident_char(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

/// Returns `true` if `source` defines `fn main(` outside comments and string/char literals.
fn has_fn_main(source: &str) -> bool {
    let bytes = source.as_bytes();
    let len = bytes.len();
    let mut i = 0usize;
    let mut code = String::with_capacity(len);

    while i < len {
        // Line comment: // ... \n
        if bytes[i] == b'/' && i + 1 < len && bytes[i + 1] == b'/' {
            i += 2;
            while i < len && bytes[i] != b'\n' {
                i += 1;
            }
            code.push(' ');
            continue;
        }
        // Nested block comment: /* ... */
        if bytes[i] == b'/' && i + 1 < len && bytes[i + 1] == b'*' {
            i += 2;
            let mut depth = 1usize;
            while i < len && depth > 0 {
                if bytes[i] == b'/' && i + 1 < len && bytes[i + 1] == b'*' {
                    depth += 1;
                    i += 2;
                } else if bytes[i] == b'*' && i + 1 < len && bytes[i + 1] == b'/' {
                    depth -= 1;
                    i += 2;
                } else {
                    i += 1;
                }
            }
            code.push(' ');
            continue;
        }
        // Raw string literal: r#"..."# (or br#"..."#)
        if (bytes[i] == b'r' || (bytes[i] == b'b' && i + 1 < len && bytes[i + 1] == b'r'))
            && (i == 0 || !is_ident_char(bytes[i - 1]))
        {
            let start = if bytes[i] == b'b' { i + 2 } else { i + 1 };
            let mut hashes = 0usize;
            let mut j = start;
            while j < len && bytes[j] == b'#' {
                hashes += 1;
                j += 1;
            }
            if j < len && bytes[j] == b'"' {
                j += 1;
                while j < len {
                    if bytes[j] == b'"'
                        && j + hashes < len
                        && bytes[j + 1..j + 1 + hashes].iter().all(|&c| c == b'#')
                    {
                        j += 1 + hashes;
                        break;
                    }
                    j += 1;
                }
                i = j;
                code.push(' ');
                continue;
            }
        }
        // Normal string literal: "..."
        if bytes[i] == b'"' {
            i += 1;
            while i < len {
                if bytes[i] == b'\\' {
                    i += 2;
                    continue;
                }
                if bytes[i] == b'"' {
                    i += 1;
                    break;
                }
                i += 1;
            }
            code.push(' ');
            continue;
        }
        // Char literal: 'x' or '\n' (avoid skipping Rust lifetimes like `'a`).
        if bytes[i] == b'\'' {
            if i + 2 < len && bytes[i + 2] == b'\'' && bytes[i + 1] != b'\\' {
                i += 3;
                code.push(' ');
                continue;
            }
            if i + 3 < len && bytes[i + 1] == b'\\' {
                let mut j = i + 2;
                while j < len && j < i + 12 && bytes[j] != b'\'' && bytes[j] != b'\n' {
                    j += 1;
                }
                if j < len && bytes[j] == b'\'' {
                    i = j + 1;
                    code.push(' ');
                    continue;
                }
            }
        }

        code.push(bytes[i] as char);
        i += 1;
    }

    let cbytes = code.as_bytes();
    let clen = cbytes.len();
    let mut pos = 0usize;
    while pos + 2 <= clen {
        if &cbytes[pos..pos + 2] == b"fn"
            && (pos == 0 || !is_ident_char(cbytes[pos - 1]))
            && (pos + 2 < clen && cbytes[pos + 2].is_ascii_whitespace())
        {
            let mut k = pos + 2;
            while k < clen && cbytes[k].is_ascii_whitespace() {
                k += 1;
            }
            if k + 4 <= clen
                && &cbytes[k..k + 4] == b"main"
                && (k + 4 == clen || !is_ident_char(cbytes[k + 4]))
            {
                let mut p = k + 4;
                while p < clen && cbytes[p].is_ascii_whitespace() {
                    p += 1;
                }
                if p < clen && cbytes[p] == b'(' {
                    return true;
                }
            }
        }
        pos += 1;
    }
    false
}

fn format_duration_ms(ms: f64) -> String {
    if ms >= 1000.0 {
        format!("{:.2}s", ms / 1000.0)
    } else {
        format!("{ms:.0}ms")
    }
}

fn run_spec(
    spec: &Path,
    forwarded_args: &[String],
    release: bool,
    verbose: bool,
    suppress_timing: bool,
    phase_label: &str,
) -> Result<()> {
    if !spec.is_file() {
        bail!("Spec file not found: {}", spec.display());
    }
    let spec_abs = std::fs::canonicalize(spec)
        .with_context(|| format!("Failed to resolve spec path {}", spec.display()))?;
    let source = std::fs::read_to_string(&spec_abs)
        .with_context(|| format!("Failed to read spec file {}", spec_abs.display()))?;

    let crate_dir = locate_bebou_motion_crate()?;
    let paths = resolve_runner_paths(crate_dir);

    let cargo_toml_path = paths.runner_dir.join("Cargo.toml");
    let main_rs_path = paths.runner_dir.join("src/main.rs");

    let direct_bin = has_fn_main(&source);
    write_if_changed(
        &cargo_toml_path,
        &generate_runner_cargo_toml(&paths.crate_dir, direct_bin.then_some(spec_abs.as_path())),
    )?;
    if !direct_bin {
        write_if_changed(&main_rs_path, &generate_runner_main(&spec_abs))?;
    }

    let mut build_cmd = Command::new("cargo");
    build_cmd
        .arg("build")
        .arg("--manifest-path")
        .arg(&cargo_toml_path)
        .env("CARGO_TARGET_DIR", &paths.target_dir)
        .env("PATH", build_cargo_path());

    if release {
        build_cmd.arg("--release");
    }

    let t_compile = Instant::now();
    if verbose {
        let status = build_cmd
            .stdin(Stdio::null())
            .stdout(Stdio::inherit())
            .stderr(Stdio::inherit())
            .status()
            .context("Failed to execute cargo build for spec runner")?;
        if !status.success() {
            bail!("Failed to compile spec {} (exit status {status})", spec.display());
        }
    } else {
        let output = build_cmd
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .output()
            .context("Failed to execute cargo build for spec runner")?;
        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            let stdout = String::from_utf8_lossy(&output.stdout);
            if !stdout.trim().is_empty() {
                eprint!("{stdout}");
            }
            if !stderr.trim().is_empty() {
                eprint!("{stderr}");
            }
            bail!(
                "Failed to compile spec {} (exit status {})",
                spec.display(),
                output.status
            );
        }
    }
    let compile_ms = t_compile.elapsed().as_secs_f64() * 1000.0;

    let profile_dir = if release { "release" } else { "debug" };
    let bin_name = format!("{RUNNER_CRATE_NAME}{}", std::env::consts::EXE_SUFFIX);
    let bin_path = paths.target_dir.join(profile_dir).join(bin_name);
    if !bin_path.is_file() {
        bail!("Compiled spec binary missing at {}", bin_path.display());
    }

    let t_run = Instant::now();
    let status = Command::new(&bin_path)
        .args(forwarded_args)
        .env("PATH", build_cargo_path())
        .stdin(Stdio::inherit())
        .stdout(Stdio::inherit())
        .stderr(Stdio::inherit())
        .status()
        .with_context(|| format!("Failed to execute compiled spec {}", bin_path.display()))?;
    let run_ms = t_run.elapsed().as_secs_f64() * 1000.0;

    if !status.success() {
        bail!(
            "Spec {} failed during {phase_label} (exit status {status})",
            spec.display()
        );
    }

    if !suppress_timing {
        eprintln!(
            "[timing] compile {} · {phase_label} {} · total {}",
            format_duration_ms(compile_ms),
            format_duration_ms(run_ms),
            format_duration_ms(compile_ms + run_ms),
        );
    }
    Ok(())
}

fn starter_spec_template() -> &'static str {
    r##"use bebou_motion::prelude::*;

pub fn scene(stage: &mut Stage) {
    let mut s = std::mem::take(stage)
        .size(1920, 1080)
        .fps(60.0)
        .bg(Color::from_hex("#09090B"))
        .set_look(SpatialGlassLook::default());
    s.camera.z.set_initial(1050.0);

    let slab = s.add(LiquidGlass3D::new(LiquidGlass3DOptions {
        material: LiquidGlassMaterial::LiquidGlass,
        width: 520.0,
        height: 320.0,
        depth: 64.0,
        corner_radius: 44.0,
        kicker: Some("BEBOU MOTION".into()),
        title: Some("Native Metal".into()),
        ..Default::default()
    }));

    let badge = s.add(
        UiCard::new(
            ui::row()
                .padding_xy(24.0, 14.0)
                .radius(999.0)
                .bg(Color::from_hex("#18181B"))
                .child(ui::text("60 fps · Zero Browser").size(22.0).color(Color::WHITE)),
        )
        .size(320.0, 64.0)
        .pos(0.0, -250.0, 40.0),
    );

    slab.opacity.set_initial(0.0);
    slab.rot_y.set_initial(-0.35);
    badge.opacity.set_initial(0.0);

    s.act(|a| {
        a.all(|a| {
            a.run(slab.opacity.to(1.0, 0.6.s().ease(Ease::OutCubic)));
            a.run(slab.rot_y.to(0.18, 2.4.s().ease(Ease::InOutCubic)));
            a.run(badge.opacity.to(1.0, 0.5.s().delay(0.25).ease(Ease::OutCubic)));
        });
        a.run(slab.rot_y.to(-0.12, 1.6.s().ease(Ease::InOutCubic)));
    });

    *stage = s;
}
"##
}

fn init_spec(out: &Path, force: bool) -> Result<()> {
    if out.exists() && !force {
        bail!(
            "File already exists: {} (pass --force to overwrite)",
            out.display()
        );
    }
    if let Some(parent) = out.parent()
        && !parent.as_os_str().is_empty()
    {
        std::fs::create_dir_all(parent)
            .with_context(|| format!("Failed to create directory {}", parent.display()))?;
    }
    std::fs::write(out, starter_spec_template())
        .with_context(|| format!("Failed to write starter spec {}", out.display()))?;
    eprintln!(
        "Created {} — inspect with: bebou-motion inspect {}",
        out.display(),
        out.display()
    );
    println!("{}", out.display());
    Ok(())
}

fn run_command_stdout(bin: &str, args: &[&str]) -> Option<String> {
    let out = Command::new(bin)
        .args(args)
        .env("PATH", build_cargo_path())
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    Some(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

fn run_doctor() -> Result<()> {
    let gpu_status = match GpuStage3D::new(32, 32) {
        Ok(gpu) => gpu.gpu_name(),
        Err(err) => format!("UNAVAILABLE ({err})"),
    };

    let cpu_threads = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(1);

    let rustc_ver = run_command_stdout("rustc", &["--version"]).unwrap_or_else(|| "MISSING".into());

    let ffmpeg_ver = run_command_stdout("ffmpeg", &["-version"])
        .and_then(|s| s.lines().next().map(str::to_string));

    let encoders_out = run_command_stdout("ffmpeg", &["-hide_banner", "-encoders"]).unwrap_or_default();
    let has_h264_vt = encoders_out.contains("h264_videotoolbox");
    let has_hevc_vt = encoders_out.contains("hevc_videotoolbox");
    let has_x264 = encoders_out.contains("libx264");

    println!("bebou-motion doctor");
    println!("  GPU adapter       : {gpu_status}");
    println!("  CPU threads       : {cpu_threads}");
    println!("  rustc             : {rustc_ver}");
    match ffmpeg_ver {
        Some(v) => println!("  ffmpeg            : {v}"),
        None => println!("  ffmpeg            : MISSING"),
    }
    println!(
        "  Video encoders    : h264_videotoolbox={} hevc_videotoolbox={} libx264={}",
        if has_h264_vt { "yes" } else { "no" },
        if has_hevc_vt { "yes" } else { "no" },
        if has_x264 { "yes" } else { "no" },
    );

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_fn_main_outside_comments_and_strings() {
        assert!(!has_fn_main("pub fn scene(s: &mut Stage) {}"));
        assert!(!has_fn_main("// fn main() {}\npub fn scene(s: &mut Stage) {}"));
        assert!(!has_fn_main("/* fn main() {} */ pub fn scene(s: &mut Stage) {}"));
        assert!(!has_fn_main("/* /* nested */ fn main() {} */ pub fn scene(s: &mut Stage) {}"));
        assert!(!has_fn_main("let s = \"fn main() {}\"; pub fn scene(s: &mut Stage) {}"));
        assert!(!has_fn_main("let s = r#\"fn main() {}\"#; pub fn scene(s: &mut Stage) {}"));
        assert!(!has_fn_main("pub fn my_fn main() {}"));

        assert!(has_fn_main("fn main() {}"));
        assert!(has_fn_main("pub fn main() -> anyhow::Result<()> { Ok(()) }"));
        assert!(has_fn_main("fn   main  () {}"));
        assert!(has_fn_main("// header\nfn main() -> Result<()> { Ok(()) }"));
    }

    #[test]
    fn generated_runner_main_modes() {
        let p = Path::new("/tmp/my_clip.rs");
        let spec_only = generate_runner_main(p);
        assert!(spec_only.contains("#[path = \"/tmp/my_clip.rs\"]"));
        assert!(spec_only.contains("bebou_motion::run_scene(\"my_clip\", spec::scene)"));

        let direct_toml = generate_runner_cargo_toml(Path::new("/tmp/crate"), Some(p));
        assert!(direct_toml.contains("path = \"/tmp/my_clip.rs\""));
        let wrapped_toml = generate_runner_cargo_toml(Path::new("/tmp/crate"), None);
        assert!(wrapped_toml.contains("path = \"src/main.rs\""));
    }
}
