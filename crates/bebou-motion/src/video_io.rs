//! Native video I/O, frame decoding for `VideoPlate`, reference-cut extraction (`extract-ref`),
//! and 3-pillar video similarity comparison (`compare`) backed by `ffmpeg`/`ffprobe`, `rayon`,
//! `image`, and `Canvas2D`.

use std::collections::{HashMap, VecDeque};
use std::io::{ErrorKind, Read};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdout, Command, Stdio};

use anyhow::{Context, Result, anyhow, bail};
use image::RgbaImage;
use parking_lot::Mutex;
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use tiny_skia::{IntSize, Pixmap};

use crate::canvas::{Canvas2D, FontStyle, TextAlign, TextBaseline};
use crate::math::Color;
use crate::pixel_font::{draw_pixel_bitmap_text, measure_pixel_bitmap_text};

const MAX_DECODER_CACHE_FRAMES: usize = 64;
const SEQUENTIAL_SKIP_LIMIT: u64 = 16;
const ANALYSIS_WIDTH: u32 = 160;
const FLOW_BLOCK_SIZE: usize = 10;
const FLOW_SEARCH_RADIUS: isize = 5;
const OPTICS_COLS: usize = 16;
const OPTICS_ROWS: usize = 9;
const COMPARE_BATCH_SIZE: usize = 32;
const SHEET_PANEL_W: u32 = 426;
const SHEET_PANEL_H: u32 = 240;

const ACT_LABELS: &[&str] = &[
    "Opening Hook",
    "Core Demo",
    "Feature Focus",
    "Climax",
    "Proof",
    "Outro",
];

// ---------------------------------------------------------------------------
// Rounding & process helpers
// ---------------------------------------------------------------------------

#[inline]
fn round2(n: f64) -> f64 {
    (n * 100.0).round() / 100.0
}

#[inline]
fn round3(n: f64) -> f64 {
    (n * 1000.0).round() / 1000.0
}

#[inline]
fn round4(n: f64) -> f64 {
    (n * 10000.0).round() / 10000.0
}

fn missing_bin_error(bin: &str) -> anyhow::Error {
    anyhow!(
        "\"{bin}\" not found in PATH. Install ffmpeg/ffprobe first \
         (macOS: \"brew install ffmpeg\", Ubuntu/Debian: \"sudo apt install ffmpeg\")."
    )
}

fn run_bin_capture(bin: &str, args: &[String]) -> Result<(Vec<u8>, String)> {
    let output = Command::new(bin)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .map_err(|err| {
            if err.kind() == ErrorKind::NotFound {
                missing_bin_error(bin)
            } else {
                anyhow!(err).context(format!("failed to spawn {bin}"))
            }
        })?;

    let stderr = String::from_utf8_lossy(&output.stderr).into_owned();
    if !output.status.success() {
        let tail: String = stderr
            .trim()
            .chars()
            .rev()
            .take(400)
            .collect::<Vec<_>>()
            .into_iter()
            .rev()
            .collect();
        bail!("{bin} exited with status {}: {tail}", output.status);
    }
    Ok((output.stdout, stderr))
}

fn parse_frame_rate(raw: &str) -> f64 {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return 30.0;
    }
    if let Some((num_s, den_s)) = trimmed.split_once('/') {
        if let (Ok(num), Ok(den)) = (num_s.trim().parse::<f64>(), den_s.trim().parse::<f64>())
            && num.is_finite()
            && den.is_finite()
            && den > 0.0
            && num > 0.0
        {
            return round3(num / den);
        }
    }
    if let Ok(v) = trimmed.parse::<f64>()
        && v.is_finite()
        && v > 0.0
    {
        return round3(v);
    }
    30.0
}

fn json_number_as_f64(v: Option<&serde_json::Value>) -> Option<f64> {
    match v? {
        serde_json::Value::Number(n) => n.as_f64(),
        serde_json::Value::String(s) => s.trim().parse::<f64>().ok(),
        _ => None,
    }
    .filter(|x| x.is_finite())
}

fn json_number_as_u32(v: Option<&serde_json::Value>) -> Option<u32> {
    json_number_as_f64(v).and_then(|x| if x >= 0.0 { Some(x.round() as u32) } else { None })
}

fn ensure_parent_dir(path: &Path) -> Result<()> {
    if let Some(parent) = path.parent()
        && !parent.as_os_str().is_empty()
    {
        std::fs::create_dir_all(parent)
            .with_context(|| format!("failed to create directory {}", parent.display()))?;
    }
    Ok(())
}

fn fmt_sec(t: f64) -> String {
    format!("{t:.6}")
}

fn quantize_frame_index(t: f64, fps: f64, duration_sec: f64) -> u64 {
    let safe_fps = if fps.is_finite() && fps > 0.0 {
        fps
    } else {
        30.0
    };
    let max_t = (duration_sec - 1.0 / safe_fps).max(0.0);
    let clamped = t.clamp(0.0, max_t);
    (clamped * safe_fps).round().max(0.0) as u64
}

fn draw_badge(canvas: &mut Canvas2D, x: f32, y: f32, text: &str, font_size: f32) {
    let style = FontStyle::mono(font_size, 600);
    let (tw, th) = canvas.measure_text(text, &style);
    let pad_x = 8.0;
    let pad_y = 5.0;

    if tw > 0.0 && th > 0.0 {
        let bw = tw + pad_x * 2.0;
        let bh = th + pad_y * 2.0;
        canvas.fill_rounded_rect(x, y, bw, bh, 5.0, Color::rgba(0, 0, 0, 0.72));
        canvas.draw_text(
            text,
            x + pad_x,
            y + pad_y,
            &style,
            Color::rgba(255, 255, 255, 1.0),
            TextAlign::Left,
            TextBaseline::Top,
        );
    } else {
        // Fallback when running on a headless machine without system fonts.
        let psize = (font_size * 0.78).max(8.0);
        let (pw, ph) = measure_pixel_bitmap_text(text, psize, 0.5);
        let bw = pw + pad_x * 2.0;
        let bh = ph + pad_y * 2.0;
        canvas.fill_rounded_rect(x, y, bw, bh, 5.0, Color::rgba(0, 0, 0, 0.72));
        draw_pixel_bitmap_text(
            canvas,
            text,
            x + pad_x,
            y + pad_y,
            psize,
            Color::rgba(255, 255, 255, 1.0),
            TextAlign::Left,
            TextBaseline::Top,
            0.5,
        );
    }
}

fn rgba_to_pixmap(width: u32, height: u32, rgba: &[u8]) -> Option<Pixmap> {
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

fn rgb24_to_rgba(rgb: &[u8]) -> Vec<u8> {
    let mut rgba = Vec::with_capacity((rgb.len() / 3) * 4);
    for px in rgb.chunks_exact(3) {
        rgba.push(px[0]);
        rgba.push(px[1]);
        rgba.push(px[2]);
        rgba.push(255);
    }
    rgba
}

// ---------------------------------------------------------------------------
// 1. Video metadata probing (`ffprobe`)
// ---------------------------------------------------------------------------

/// Basic stream metadata returned by `ffprobe`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct VideoMeta {
    pub source: String,
    pub width: u32,
    pub height: u32,
    pub fps: f64,
    pub duration_sec: f64,
}

/// Probes primary video stream metadata using `ffprobe`.
pub fn probe_video(path: &Path) -> Result<VideoMeta> {
    if !path.exists() {
        bail!("video file not found: {}", path.display());
    }
    let args = vec![
        "-v".to_string(),
        "error".to_string(),
        "-select_streams".to_string(),
        "v:0".to_string(),
        "-show_entries".to_string(),
        "stream=width,height,avg_frame_rate,r_frame_rate,duration".to_string(),
        "-show_entries".to_string(),
        "format=duration".to_string(),
        "-of".to_string(),
        "json".to_string(),
        path.to_string_lossy().into_owned(),
    ];
    let (stdout, _) = run_bin_capture("ffprobe", &args)?;
    let parsed: serde_json::Value =
        serde_json::from_slice(&stdout).context("failed to parse ffprobe JSON output")?;

    let stream = parsed
        .get("streams")
        .and_then(|s| s.as_array())
        .and_then(|arr| arr.first())
        .ok_or_else(|| anyhow!("no video stream found in {}", path.display()))?;

    let width = json_number_as_u32(stream.get("width"))
        .filter(|&w| w > 0)
        .ok_or_else(|| anyhow!("invalid video width in {}", path.display()))?;
    let height = json_number_as_u32(stream.get("height"))
        .filter(|&h| h > 0)
        .ok_or_else(|| anyhow!("invalid video height in {}", path.display()))?;

    let avg_fr = stream
        .get("avg_frame_rate")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let r_fr = stream
        .get("r_frame_rate")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let fps_raw = if !avg_fr.is_empty() && avg_fr != "0/0" {
        avg_fr
    } else {
        r_fr
    };
    let fps = parse_frame_rate(fps_raw);

    let duration_sec = json_number_as_f64(parsed.get("format").and_then(|f| f.get("duration")))
        .or_else(|| json_number_as_f64(stream.get("duration")))
        .unwrap_or(0.0);

    let source = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("input.mp4")
        .to_string();

    Ok(VideoMeta {
        source,
        width,
        height,
        fps,
        duration_sec,
    })
}

// ---------------------------------------------------------------------------
// 2. VideoFrameDecoder (native zero-browser VideoPlate)
// ---------------------------------------------------------------------------

struct StreamPipe {
    child: Child,
    stdout: std::io::BufReader<ChildStdout>,
    next_frame_idx: u64,
}

impl StreamPipe {
    fn spawn(path: &Path, start_sec: Option<f64>, start_frame_idx: u64) -> Result<Self> {
        let mut cmd = Command::new("ffmpeg");
        cmd.arg("-v").arg("error");
        if let Some(ss) = start_sec
            && ss > 0.0
        {
            cmd.arg("-ss").arg(fmt_sec(ss));
        }
        cmd.arg("-i")
            .arg(path)
            .args(["-f", "rawvideo", "-pix_fmt", "rgba", "-"])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());

        let mut child = cmd.spawn().map_err(|err| {
            if err.kind() == ErrorKind::NotFound {
                missing_bin_error("ffmpeg")
            } else {
                anyhow!(err).context("failed to spawn ffmpeg sequential decoder")
            }
        })?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| anyhow!("failed to capture ffmpeg stdout pipe"))?;
        Ok(Self {
            child,
            stdout: std::io::BufReader::with_capacity(1024 * 1024, stdout),
            next_frame_idx: start_frame_idx,
        })
    }

    fn read_next(&mut self, frame_bytes: usize) -> Option<(u64, Vec<u8>)> {
        let mut buf = vec![0u8; frame_bytes];
        if self.stdout.read_exact(&mut buf).is_err() {
            return None;
        }
        let idx = self.next_frame_idx;
        self.next_frame_idx += 1;
        Some((idx, buf))
    }

    fn stop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

impl Drop for StreamPipe {
    fn drop(&mut self) {
        self.stop();
    }
}

struct LruFrameCache {
    cap: usize,
    map: HashMap<u64, Vec<u8>>,
    order: VecDeque<u64>,
}

impl LruFrameCache {
    fn new(cap: usize) -> Self {
        Self {
            cap: cap.max(1),
            map: HashMap::with_capacity(cap.max(1)),
            order: VecDeque::with_capacity(cap.max(1)),
        }
    }

    fn touch(&mut self, key: u64) {
        if let Some(pos) = self.order.iter().position(|&k| k == key) {
            self.order.remove(pos);
        }
        self.order.push_back(key);
    }

    fn get(&mut self, key: u64) -> Option<Vec<u8>> {
        let data = self.map.get(&key)?.clone();
        self.touch(key);
        Some(data)
    }

    fn insert(&mut self, key: u64, data: Vec<u8>) {
        if self.map.contains_key(&key) {
            self.map.insert(key, data);
            self.touch(key);
            return;
        }
        while self.map.len() >= self.cap {
            if let Some(evicted) = self.order.pop_front() {
                self.map.remove(&evicted);
            } else {
                break;
            }
        }
        self.map.insert(key, data);
        self.order.push_back(key);
    }
}

struct DecoderState {
    stream: Option<StreamPipe>,
    cache: LruFrameCache,
    last_target_idx: Option<u64>,
}

/// Thread-safe video frame decoder for native `VideoPlate` playback.
///
/// Uses a persistent `ffmpeg` rawvideo pipe when timestamps advance monotonically,
/// random-access frame-accurate seeks otherwise, and a bounded 64-frame LRU cache
/// keyed by quantized frame index `round(t * fps)`.
pub struct VideoFrameDecoder {
    path: PathBuf,
    meta: VideoMeta,
    frame_bytes: usize,
    state: Mutex<DecoderState>,
}

impl VideoFrameDecoder {
    /// Opens a video file (`.mp4`, `.webm`, `.mov`, etc.) and probes its metadata.
    pub fn open(path: impl AsRef<Path>) -> Result<Self> {
        let path = path.as_ref().to_path_buf();
        let meta = probe_video(&path)?;
        let frame_bytes = (meta.width as usize)
            .checked_mul(meta.height as usize)
            .and_then(|n| n.checked_mul(4))
            .ok_or_else(|| anyhow!("video frame dimensions overflow usize"))?;
        Ok(Self {
            path,
            meta,
            frame_bytes,
            state: Mutex::new(DecoderState {
                stream: None,
                cache: LruFrameCache::new(MAX_DECODER_CACHE_FRAMES),
                last_target_idx: None,
            }),
        })
    }

    #[inline]
    pub fn meta(&self) -> &VideoMeta {
        &self.meta
    }

    #[inline]
    pub fn width(&self) -> u32 {
        self.meta.width
    }

    #[inline]
    pub fn height(&self) -> u32 {
        self.meta.height
    }

    #[inline]
    pub fn fps(&self) -> f64 {
        self.meta.fps
    }

    #[inline]
    pub fn duration_sec(&self) -> f64 {
        self.meta.duration_sec
    }

    /// Returns straight RGBA8 pixels `(width, height, rgba)` for timestamp `t` (seconds).
    pub fn frame_at(&self, t: f64) -> Option<(u32, u32, Vec<u8>)> {
        if !t.is_finite() {
            return None;
        }
        let fps = if self.meta.fps > 0.0 {
            self.meta.fps
        } else {
            30.0
        };
        let target_idx = quantize_frame_index(t, fps, self.meta.duration_sec);
        let seek_sec = (target_idx as f64 / fps)
            .clamp(0.0, (self.meta.duration_sec - 1.0 / fps).max(0.0));

        let mut st = self.state.lock();
        if let Some(hit) = st.cache.get(target_idx) {
            st.last_target_idx = Some(target_idx);
            return Some((self.meta.width, self.meta.height, hit));
        }

        // Fast path 1: advance active sequential pipe on monotonic forward playback.
        let can_advance = st.stream.as_ref().is_some_and(|s| {
            target_idx >= s.next_frame_idx
                && target_idx.saturating_sub(s.next_frame_idx) <= SEQUENTIAL_SKIP_LIMIT
        });
        if can_advance {
            let mut result = None;
            let mut eof = false;
            loop {
                let Some(next) = st.stream.as_mut().and_then(|s| s.read_next(self.frame_bytes))
                else {
                    eof = true;
                    break;
                };
                let (idx, buf) = next;
                if idx == target_idx {
                    result = Some(buf.clone());
                }
                st.cache.insert(idx, buf);
                if idx >= target_idx {
                    break;
                }
            }
            if eof {
                if let Some(mut old) = st.stream.take() {
                    old.stop();
                }
            }
            if let Some(frame) = result {
                st.last_target_idx = Some(target_idx);
                return Some((self.meta.width, self.meta.height, frame));
            }
        }

        // Fast path 2: start persistent stream from t=0 or on consecutive forward step after seek.
        let should_start_stream = target_idx == 0
            || st
                .last_target_idx
                .is_some_and(|prev| target_idx > prev && target_idx.saturating_sub(prev) <= 2);

        if should_start_stream {
            if let Some(mut old) = st.stream.take() {
                old.stop();
            }
            let start_ss = if target_idx == 0 {
                None
            } else {
                Some(seek_sec)
            };
            if let Ok(mut pipe) = StreamPipe::spawn(&self.path, start_ss, target_idx) {
                if let Some((idx, buf)) = pipe.read_next(self.frame_bytes) {
                    st.cache.insert(idx, buf.clone());
                    st.stream = Some(pipe);
                    st.last_target_idx = Some(target_idx);
                    return Some((self.meta.width, self.meta.height, buf));
                }
                pipe.stop();
            }
        }

        // Fallback / random-access path: frame-accurate single-frame seek.
        let frame = self.seek_single_frame(seek_sec)?;
        st.cache.insert(target_idx, frame.clone());
        st.last_target_idx = Some(target_idx);
        Some((self.meta.width, self.meta.height, frame))
    }

    fn seek_single_frame(&self, seek_sec: f64) -> Option<Vec<u8>> {
        let mut args = vec!["-v".to_string(), "error".to_string()];
        if seek_sec > 0.0 {
            args.push("-ss".to_string());
            args.push(fmt_sec(seek_sec));
        }
        args.extend([
            "-i".to_string(),
            self.path.to_string_lossy().into_owned(),
            "-frames:v".to_string(),
            "1".to_string(),
            "-f".to_string(),
            "rawvideo".to_string(),
            "-pix_fmt".to_string(),
            "rgba".to_string(),
            "-".to_string(),
        ]);
        let (stdout, _) = run_bin_capture("ffmpeg", &args).ok()?;
        if stdout.len() < self.frame_bytes {
            return None;
        }
        Some(stdout[..self.frame_bytes].to_vec())
    }
}

// ---------------------------------------------------------------------------
// 3. Reference-video analyzer (`extract_ref`)
// ---------------------------------------------------------------------------

/// Options for [`extract_ref`].
#[derive(Debug, Clone)]
pub struct ExtractRefOptions {
    pub frames: usize,
    pub cols: usize,
    pub threshold: f64,
    pub out_sheet: Option<PathBuf>,
    pub out_json: Option<PathBuf>,
    pub tile_width: u32,
}

impl Default for ExtractRefOptions {
    fn default() -> Self {
        Self {
            frames: 12,
            cols: 4,
            threshold: 0.18,
            out_sheet: Some(PathBuf::from("ref-sheet.png")),
            out_json: Some(PathBuf::from("ref-cuts.json")),
            tile_width: 420,
        }
    }
}

/// Suggested editorial act boundary derived from detected scene cuts.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SuggestedAct {
    pub act: usize,
    pub from: f64,
    pub to: f64,
    pub duration_sec: f64,
    pub label: String,
}

/// Structured manifest written by `extract-ref`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RefCutsManifest {
    pub source: String,
    pub width: u32,
    pub height: u32,
    pub fps: f64,
    pub duration_sec: f64,
    pub cuts: Vec<f64>,
    pub sampled_timestamps: Vec<f64>,
    pub suggested_acts: Vec<SuggestedAct>,
}

/// Deduplicates detected cut timestamps, fills evenly spaced key timestamps up to
/// `target_frames`, and partitions `[0, duration_sec]` into clean `suggested_acts`.
pub fn build_ref_cuts_manifest(
    meta: &VideoMeta,
    cut_times: &[f64],
    target_frames: usize,
) -> Result<RefCutsManifest> {
    if !meta.duration_sec.is_finite() || meta.duration_sec <= 0.0 {
        bail!(
            "Invalid video durationSec: {}. Expected a positive number.",
            meta.duration_sec
        );
    }
    if meta.width == 0 || meta.height == 0 {
        bail!("Invalid video dimensions: {}x{}.", meta.width, meta.height);
    }

    let duration_sec = meta.duration_sec;
    let safe_fps = if meta.fps.is_finite() && meta.fps > 0.0 {
        round3(meta.fps)
    } else {
        30.0
    };
    let safe_target = if target_frames == 0 {
        12
    } else {
        target_frames.clamp(1, 60)
    };

    // 1. Clean, clamp, sort, and deduplicate detected cuts within 0.25s.
    let mut clean_raw_cuts: Vec<f64> = cut_times
        .iter()
        .copied()
        .filter(|t| t.is_finite() && *t >= 0.0 && *t <= duration_sec)
        .collect();
    clean_raw_cuts.sort_by(|a, b| a.total_cmp(b));

    let mut cuts: Vec<f64> = Vec::new();
    let cut_min_gap = 0.25;
    for t in clean_raw_cuts {
        if cuts.last().is_none_or(|&prev| t - prev >= cut_min_gap) {
            cuts.push(round3(t));
        }
    }

    // 2. Build sampled_timestamps of length `safe_target`.
    let mut chosen: Vec<f64> = Vec::with_capacity(safe_target);
    if cuts.len() > safe_target {
        let denom = (safe_target.saturating_sub(1)).max(1) as f64;
        for i in 0..safe_target {
            let idx = (((i * (cuts.len() - 1)) as f64) / denom).round() as usize;
            chosen.push(cuts[idx.min(cuts.len() - 1)]);
        }
    } else {
        chosen.extend_from_slice(&cuts);
    }

    let min_sample_gap = 0.15_f64.min(duration_sec / (safe_target * 4).max(2) as f64);
    let is_near_existing = |t: f64, list: &[f64]| list.iter().any(|&c| (c - t).abs() < min_sample_gap);

    // Fill remaining slots with evenly spaced candidates across [0, duration_sec].
    if chosen.len() < safe_target {
        let denom = (safe_target.saturating_sub(1)).max(1) as f64;
        for i in 0..safe_target {
            if chosen.len() >= safe_target {
                break;
            }
            let candidate = if safe_target == 1 {
                round3(duration_sec * 0.5)
            } else {
                round3((duration_sec * i as f64) / denom)
            };
            if !is_near_existing(candidate, &chosen) {
                chosen.push(candidate);
            }
        }
    }

    // If still short, repeatedly bisect the largest gap.
    while chosen.len() < safe_target {
        chosen.sort_by(|a, b| a.total_cmp(b));
        let mut bounds = Vec::with_capacity(chosen.len() + 2);
        bounds.push(0.0);
        bounds.extend_from_slice(&chosen);
        bounds.push(duration_sec);

        let mut best_mid = round3(duration_sec * 0.5);
        let mut best_span = -1.0_f64;
        for w in bounds.windows(2) {
            let span = w[1] - w[0];
            if span > best_span {
                best_span = span;
                best_mid = round3((w[0] + w[1]) * 0.5);
            }
        }
        if best_span <= 0.001 {
            break;
        }
        chosen.push(best_mid);
    }

    let mut sampled_timestamps: Vec<f64> = chosen
        .into_iter()
        .map(|t| round3(t.clamp(0.0, duration_sec)))
        .collect();
    sampled_timestamps.sort_by(|a, b| a.total_cmp(b));

    // 3. Build suggested_acts from significant interior cuts (or 3 balanced acts fallback).
    let min_act_span = 0.75_f64.min(duration_sec * 0.15);
    let interior_cuts: Vec<f64> = cuts
        .iter()
        .copied()
        .filter(|&t| t >= min_act_span && t <= duration_sec - min_act_span)
        .collect();

    let mut act_boundaries = vec![0.0];
    if !interior_cuts.is_empty() {
        let mut picked: Vec<f64> = Vec::new();
        if interior_cuts.len() <= 5 {
            picked.extend_from_slice(&interior_cuts);
        } else {
            for i in 0..5 {
                let idx = (((i + 1) * interior_cuts.len()) as f64 / 6.0).round() as usize;
                picked.push(interior_cuts[idx.min(interior_cuts.len() - 1)]);
            }
        }
        for c in picked {
            if c - *act_boundaries.last().unwrap() >= min_act_span {
                act_boundaries.push(c);
            }
        }
    } else if duration_sec >= 3.0 {
        act_boundaries.push(round3(duration_sec / 3.0));
        act_boundaries.push(round3((duration_sec * 2.0) / 3.0));
    }
    act_boundaries.push(round3(duration_sec));

    let mut suggested_acts = Vec::with_capacity(act_boundaries.len().saturating_sub(1));
    for (i, pair) in act_boundaries.windows(2).enumerate() {
        let from = round3(pair[0]);
        let to = round3(pair[1]);
        let label = ACT_LABELS
            .get(i)
            .map(|&s| s.to_string())
            .unwrap_or_else(|| format!("Act {}", i + 1));
        suggested_acts.push(SuggestedAct {
            act: i + 1,
            from,
            to,
            duration_sec: round3((to - from).max(0.0)),
            label,
        });
    }

    Ok(RefCutsManifest {
        source: meta.source.clone(),
        width: meta.width,
        height: meta.height,
        fps: safe_fps,
        duration_sec: round3(duration_sec),
        cuts,
        sampled_timestamps,
        suggested_acts,
    })
}

fn parse_pts_times(stderr: &str) -> Vec<f64> {
    let mut times = Vec::new();
    let needle = "pts_time:";
    let mut rest = stderr;
    while let Some(pos) = rest.find(needle) {
        let after = &rest[pos + needle.len()..];
        let end = after
            .find(|c: char| !(c.is_ascii_digit() || c == '.'))
            .unwrap_or(after.len());
        if end > 0
            && let Ok(t) = after[..end].parse::<f64>()
            && t.is_finite()
        {
            times.push(t);
        }
        rest = &after[end..];
    }
    times
}

fn extract_scaled_frame_rgba(
    input: &Path,
    seek_sec: f64,
    width: u32,
    height: u32,
) -> Result<Vec<u8>> {
    let mut args = vec![
        "-hide_banner".to_string(),
        "-loglevel".to_string(),
        "error".to_string(),
    ];
    if seek_sec > 0.0 {
        args.push("-ss".to_string());
        args.push(fmt_sec(seek_sec));
    }
    args.extend([
        "-i".to_string(),
        input.to_string_lossy().into_owned(),
        "-frames:v".to_string(),
        "1".to_string(),
        "-vf".to_string(),
        format!("scale={width}:{height}:flags=lanczos"),
        "-f".to_string(),
        "rawvideo".to_string(),
        "-pix_fmt".to_string(),
        "rgba".to_string(),
        "-".to_string(),
    ]);
    let (stdout, _) = run_bin_capture("ffmpeg", &args)?;
    let expected = (width as usize) * (height as usize) * 4;
    if stdout.len() < expected {
        bail!(
            "ffmpeg returned {} bytes for {width}x{height} RGBA frame at t={seek_sec:.3}s (expected {expected})",
            stdout.len()
        );
    }
    Ok(stdout[..expected].to_vec())
}

fn extract_scaled_frame_rgb24(
    input: &Path,
    seek_sec: f64,
    width: u32,
    height: u32,
) -> Result<Vec<u8>> {
    let mut args = vec![
        "-hide_banner".to_string(),
        "-loglevel".to_string(),
        "error".to_string(),
    ];
    if seek_sec > 0.0 {
        args.push("-ss".to_string());
        args.push(fmt_sec(seek_sec));
    }
    args.extend([
        "-i".to_string(),
        input.to_string_lossy().into_owned(),
        "-frames:v".to_string(),
        "1".to_string(),
        "-vf".to_string(),
        format!("scale={width}:{height}:flags=lanczos"),
        "-f".to_string(),
        "rawvideo".to_string(),
        "-pix_fmt".to_string(),
        "rgb24".to_string(),
        "-".to_string(),
    ]);
    let (stdout, _) = run_bin_capture("ffmpeg", &args)?;
    let expected = (width as usize) * (height as usize) * 3;
    if stdout.len() < expected {
        bail!(
            "ffmpeg returned {} bytes for {width}x{height} RGB24 frame at t={seek_sec:.3}s (expected {expected})",
            stdout.len()
        );
    }
    Ok(stdout[..expected].to_vec())
}

/// Probes `input`, detects scene cuts, builds a [`RefCutsManifest`], and optionally
/// renders a timestamped contact sheet PNG (via `Canvas2D` + `image`) and JSON manifest.
pub fn extract_ref(input: &Path, opts: ExtractRefOptions) -> Result<RefCutsManifest> {
    if !input.exists() {
        bail!("Reference video not found: {}", input.display());
    }

    let meta = probe_video(input)?;
    let threshold = if opts.threshold.is_finite() {
        opts.threshold.clamp(0.01, 0.99)
    } else {
        0.18
    };
    let cols = opts.cols.clamp(1, 8);
    let tile_w = opts.tile_width.max(64);
    let tile_h = ((((tile_w as f64) * (meta.height as f64) / (meta.width as f64)) / 2.0).round()
        as u32
        * 2)
    .max(2);

    // 1. Detect scene cuts via ffmpeg select='gt(scene,threshold)'.
    let detect_args = vec![
        "-hide_banner".to_string(),
        "-i".to_string(),
        input.to_string_lossy().into_owned(),
        "-vf".to_string(),
        format!("select='gt(scene,{threshold})',showinfo"),
        "-f".to_string(),
        "null".to_string(),
        "-".to_string(),
    ];
    let cut_times = match run_bin_capture("ffmpeg", &detect_args) {
        Ok((_, stderr)) => parse_pts_times(&stderr),
        Err(err) => {
            if err.to_string().contains("not found in PATH") {
                return Err(err);
            }
            // Match JS behavior: ignore non-fatal filter quirks.
            Vec::new()
        }
    };

    let manifest = build_ref_cuts_manifest(&meta, &cut_times, opts.frames)?;

    // 2. Render contact sheet PNG natively with Canvas2D timestamp badges (no drawtext dep).
    if let Some(sheet_path) = opts.out_sheet.as_deref() {
        ensure_parent_dir(sheet_path)?;
        let timestamps = &manifest.sampled_timestamps;
        let count = timestamps.len();
        let rows = count.div_ceil(cols).max(1);
        let pad = 8u32;
        let margin = 8u32;
        let sheet_w = margin * 2 + (cols as u32) * tile_w + (cols.saturating_sub(1) as u32) * pad;
        let sheet_h = margin * 2 + (rows as u32) * tile_h + (rows.saturating_sub(1) as u32) * pad;
        let max_seek = (manifest.duration_sec - (1.0 / manifest.fps.max(1.0)).max(0.05)).max(0.0);

        let frames: Vec<Result<Vec<u8>>> = timestamps
            .par_iter()
            .map(|&t| {
                let seek = t.clamp(0.0, max_seek);
                extract_scaled_frame_rgba(input, seek, tile_w, tile_h)
            })
            .collect();

        let mut canvas = Canvas2D::new(sheet_w as f32, sheet_h as f32, 1.0);
        canvas.clear(Color::rgba(0x18, 0x18, 0x1B, 1.0));

        for (i, frame_res) in frames.into_iter().enumerate() {
            let rgba = frame_res?;
            let col = (i % cols) as u32;
            let row = (i / cols) as u32;
            let x = (margin + col * (tile_w + pad)) as f32;
            let y = (margin + row * (tile_h + pad)) as f32;
            if let Some(pm) = rgba_to_pixmap(tile_w, tile_h, &rgba) {
                canvas.draw_pixmap(&pm, x, y, tile_w as f32, tile_h as f32, 1.0);
            }
            let label = format!("t={:.2}s", timestamps[i]);
            draw_badge(&mut canvas, x + 8.0, y + 8.0, &label, 14.0);
        }

        let out_rgba = canvas.as_straight_rgba();
        let img = RgbaImage::from_raw(sheet_w, sheet_h, out_rgba)
            .ok_or_else(|| anyhow!("failed to build contact sheet image buffer"))?;
        img.save(sheet_path)
            .with_context(|| format!("failed to save contact sheet {}", sheet_path.display()))?;
    }

    // 3. Emit JSON manifest if requested.
    if let Some(json_path) = opts.out_json.as_deref() {
        ensure_parent_dir(json_path)?;
        let json = format!(
            "{}\n",
            serde_json::to_string_pretty(&manifest).context("failed to serialize RefCutsManifest")?
        );
        std::fs::write(json_path, json)
            .with_context(|| format!("failed to write manifest {}", json_path.display()))?;
    }

    Ok(manifest)
}

// ---------------------------------------------------------------------------
// 4. Pure 3-pillar video similarity math
// ---------------------------------------------------------------------------

/// Box-area downsample an `rgb24` frame from `(src_w, src_h)` to `(dst_w, dst_h)`.
pub fn area_downsample_rgb24(
    src: &[u8],
    src_w: usize,
    src_h: usize,
    dst_w: usize,
    dst_h: usize,
) -> Vec<u8> {
    if src_w == dst_w && src_h == dst_h {
        return src[..src_w * src_h * 3].to_vec();
    }
    let mut dst = vec![0u8; dst_w * dst_h * 3];
    let sx_scale = src_w as f64 / dst_w as f64;
    let sy_scale = src_h as f64 / dst_h as f64;

    for dy in 0..dst_h {
        let y0 = dy as f64 * sy_scale;
        let y1 = (dy + 1) as f64 * sy_scale;
        let iy0 = y0.floor() as usize;
        let iy1 = (y1.ceil() as usize).min(src_h);
        for dx in 0..dst_w {
            let x0 = dx as f64 * sx_scale;
            let x1 = (dx + 1) as f64 * sx_scale;
            let ix0 = x0.floor() as usize;
            let ix1 = (x1.ceil() as usize).min(src_w);

            let mut r = 0.0;
            let mut g = 0.0;
            let mut b = 0.0;
            let mut w_sum = 0.0;

            for sy in iy0..iy1 {
                let wy = (y1.min((sy + 1) as f64) - y0.max(sy as f64)).max(0.0);
                let row_off = sy * src_w * 3;
                for sx in ix0..ix1 {
                    let wx = (x1.min((sx + 1) as f64) - x0.max(sx as f64)).max(0.0);
                    let w = wx * wy;
                    let p = row_off + sx * 3;
                    r += src[p] as f64 * w;
                    g += src[p + 1] as f64 * w;
                    b += src[p + 2] as f64 * w;
                    w_sum += w;
                }
            }
            let out_p = (dy * dst_w + dx) * 3;
            if w_sum > 0.0 {
                dst[out_p] = (r / w_sum).round().clamp(0.0, 255.0) as u8;
                dst[out_p + 1] = (g / w_sum).round().clamp(0.0, 255.0) as u8;
                dst[out_p + 2] = (b / w_sum).round().clamp(0.0, 255.0) as u8;
            }
        }
    }
    dst
}

fn compute_luma_f32(rgb: &[u8], n_pix: usize) -> Vec<f32> {
    let mut out = Vec::with_capacity(n_pix);
    for px in rgb[..n_pix * 3].chunks_exact(3) {
        out.push(0.299 * px[0] as f32 + 0.587 * px[1] as f32 + 0.114 * px[2] as f32);
    }
    out
}

fn compute_luma_u8(rgb: &[u8], n_pix: usize) -> Vec<u8> {
    let mut out = Vec::with_capacity(n_pix);
    for px in rgb[..n_pix * 3].chunks_exact(3) {
        let y = 0.299 * px[0] as f32 + 0.587 * px[1] as f32 + 0.114 * px[2] as f32;
        out.push(y.round().clamp(0.0, 255.0) as u8);
    }
    out
}

fn build_integral_image_u8(gray: &[u8], w: usize, h: usize, out: &mut [f64]) {
    let stride = w + 1;
    out[..stride].fill(0.0);
    for y in 0..h {
        let src_row = y * w;
        let dst_row = (y + 1) * stride;
        let prev_row = y * stride;
        out[dst_row] = 0.0;
        let mut row_sum = 0.0;
        for x in 0..w {
            row_sum += gray[src_row + x] as f64;
            out[dst_row + x + 1] = out[prev_row + x + 1] + row_sum;
        }
    }
}

#[inline]
fn rect_sum(ii: &[f64], stride: usize, x0: usize, y0: usize, x1: usize, y1: usize) -> f64 {
    ii[y1 * stride + x1] - ii[y0 * stride + x1] - ii[y1 * stride + x0] + ii[y0 * stride + x0]
}

fn ssim_plane_8x8(a: &[f32], b: &[f32], w: usize, h: usize) -> f64 {
    let n_pix = w * h;
    if n_pix == 0 {
        return 1.0;
    }
    let c1 = (0.01_f64 * 255.0).powi(2);
    let c2 = (0.03_f64 * 255.0).powi(2);

    if w < 8 || h < 8 {
        let n = n_pix as f64;
        let mut sa = 0.0;
        let mut sb = 0.0;
        let mut saa = 0.0;
        let mut sbb = 0.0;
        let mut sab = 0.0;
        for i in 0..n_pix {
            let va = a[i] as f64;
            let vb = b[i] as f64;
            sa += va;
            sb += vb;
            saa += va * va;
            sbb += vb * vb;
            sab += va * vb;
        }
        let mu_a = sa / n;
        let mu_b = sb / n;
        let var_a = (saa / n - mu_a * mu_a).max(0.0);
        let var_b = (sbb / n - mu_b * mu_b).max(0.0);
        let cov = sab / n - mu_a * mu_b;
        return ((2.0 * mu_a * mu_b + c1) * (2.0 * cov + c2))
            / ((mu_a * mu_a + mu_b * mu_b + c1) * (var_a + var_b + c2));
    }

    let stride = w + 1;
    let ii_len = stride * (h + 1);
    let mut ii_a = vec![0.0_f64; ii_len];
    let mut ii_b = vec![0.0_f64; ii_len];
    let mut ii_aa = vec![0.0_f64; ii_len];
    let mut ii_bb = vec![0.0_f64; ii_len];
    let mut ii_ab = vec![0.0_f64; ii_len];

    for y in 0..h {
        let src_row = y * w;
        let dst_row = (y + 1) * stride;
        let prev_row = y * stride;
        let (mut ra, mut rb, mut raa, mut rbb, mut rab) = (0.0, 0.0, 0.0, 0.0, 0.0);
        for x in 0..w {
            let va = a[src_row + x] as f64;
            let vb = b[src_row + x] as f64;
            ra += va;
            rb += vb;
            raa += va * va;
            rbb += vb * vb;
            rab += va * vb;
            let col = x + 1;
            ii_a[dst_row + col] = ii_a[prev_row + col] + ra;
            ii_b[dst_row + col] = ii_b[prev_row + col] + rb;
            ii_aa[dst_row + col] = ii_aa[prev_row + col] + raa;
            ii_bb[dst_row + col] = ii_bb[prev_row + col] + rbb;
            ii_ab[dst_row + col] = ii_ab[prev_row + col] + rab;
        }
    }

    const WIN: usize = 8;
    const INV_AREA: f64 = 1.0 / 64.0;
    let mut ssim_sum = 0.0;
    let mut count = 0usize;

    for y in 0..=(h - WIN) {
        let y1 = y + WIN;
        for x in 0..=(w - WIN) {
            let x1 = x + WIN;
            let mu_a = rect_sum(&ii_a, stride, x, y, x1, y1) * INV_AREA;
            let mu_b = rect_sum(&ii_b, stride, x, y, x1, y1) * INV_AREA;
            let var_a = (rect_sum(&ii_aa, stride, x, y, x1, y1) * INV_AREA - mu_a * mu_a).max(0.0);
            let var_b = (rect_sum(&ii_bb, stride, x, y, x1, y1) * INV_AREA - mu_b * mu_b).max(0.0);
            let cov = rect_sum(&ii_ab, stride, x, y, x1, y1) * INV_AREA - mu_a * mu_b;
            let num = (2.0 * mu_a * mu_b + c1) * (2.0 * cov + c2);
            let den = (mu_a * mu_a + mu_b * mu_b + c1) * (var_a + var_b + c2);
            ssim_sum += num / den;
            count += 1;
        }
    }
    if count == 0 {
        1.0
    } else {
        (ssim_sum / count as f64).clamp(-1.0, 1.0)
    }
}

/// Computes exact 8×8 sliding-window YCbCr SSIM weighted `(4*Y + Cb + Cr) / 6`
/// (matching `ffmpeg` `ssim` filter's `All` weighting).
pub fn compute_ssim_rgb24(a: &[u8], b: &[u8], w: usize, h: usize) -> f64 {
    let n_pix = w * h;
    let bytes = n_pix * 3;
    let a = &a[..bytes];
    let b = &b[..bytes];

    let mut ya = Vec::with_capacity(n_pix);
    let mut cba = Vec::with_capacity(n_pix);
    let mut cra = Vec::with_capacity(n_pix);
    let mut yb = Vec::with_capacity(n_pix);
    let mut cbb = Vec::with_capacity(n_pix);
    let mut crb = Vec::with_capacity(n_pix);

    for (pa, pb) in a.chunks_exact(3).zip(b.chunks_exact(3)) {
        let (ra, ga, ba) = (pa[0] as f32, pa[1] as f32, pa[2] as f32);
        let (rb, gb, bb) = (pb[0] as f32, pb[1] as f32, pb[2] as f32);
        ya.push(0.299 * ra + 0.587 * ga + 0.114 * ba);
        cba.push(128.0 - 0.168_736 * ra - 0.331_264 * ga + 0.5 * ba);
        cra.push(128.0 + 0.5 * ra - 0.418_688 * ga - 0.081_312 * ba);
        yb.push(0.299 * rb + 0.587 * gb + 0.114 * bb);
        cbb.push(128.0 - 0.168_736 * rb - 0.331_264 * gb + 0.5 * bb);
        crb.push(128.0 + 0.5 * rb - 0.418_688 * gb - 0.081_312 * bb);
    }

    let s_y = ssim_plane_8x8(&ya, &yb, w, h);
    let s_cb = ssim_plane_8x8(&cba, &cbb, w, h);
    let s_cr = ssim_plane_8x8(&cra, &crb, w, h);
    ((4.0 * s_y + s_cb + s_cr) / 6.0).clamp(0.0, 1.0)
}

/// Computes PSNR (dB, capped at `60.0`) on two equal-length `rgb24` buffers.
pub fn compute_psnr_rgb24(a: &[u8], b: &[u8]) -> f64 {
    let n = a.len().min(b.len());
    if n == 0 {
        return 60.0;
    }
    let sq_sum: f64 = a[..n]
        .iter()
        .zip(&b[..n])
        .map(|(&x, &y)| {
            let d = x as f64 - y as f64;
            d * d
        })
        .sum();
    let mse = sq_sum / n as f64;
    if mse <= 0.0 {
        60.0
    } else {
        (10.0 * ((255.0_f64 * 255.0) / mse).log10()).min(60.0)
    }
}

/// Computes 3×3 Sobel gradient magnitude scaled by `0.25` (zero on 1px border).
pub fn compute_sobel_mag(luma: &[f32], w: usize, h: usize, out: &mut [f32]) {
    out.fill(0.0);
    if w < 3 || h < 3 {
        return;
    }
    for y in 1..(h - 1) {
        let row = y * w;
        for x in 1..(w - 1) {
            let i = row + x;
            let gx = -luma[i - w - 1] + luma[i - w + 1] - 2.0 * luma[i - 1] + 2.0 * luma[i + 1]
                - luma[i + w - 1]
                + luma[i + w + 1];
            let gy = -luma[i - w - 1] - 2.0 * luma[i - w] - luma[i - w + 1]
                + luma[i + w - 1]
                + 2.0 * luma[i + w]
                + luma[i + w + 1];
            out[i] = gx.hypot(gy) * 0.25;
        }
    }
}

fn compute_edge_similarity(luma_a: &[f32], luma_b: &[f32], w: usize, h: usize) -> f64 {
    let n_pix = w * h;
    let mut edge_a = vec![0.0_f32; n_pix];
    let mut edge_b = vec![0.0_f32; n_pix];
    compute_sobel_mag(luma_a, w, h, &mut edge_a);
    compute_sobel_mag(luma_b, w, h, &mut edge_b);

    let mut dot_e = 0.0_f64;
    let mut norm_ea = 0.0_f64;
    let mut norm_eb = 0.0_f64;
    for i in 0..n_pix {
        let a = edge_a[i] as f64;
        let b = edge_b[i] as f64;
        dot_e += a * b;
        norm_ea += a * a;
        norm_eb += b * b;
    }
    let edge_cos = if norm_ea < 100.0 && norm_eb < 100.0 {
        1.0
    } else {
        dot_e / ((norm_ea * norm_eb).sqrt() + 1e-6)
    };
    let edge_mag_ratio = if norm_ea < 100.0 && norm_eb < 100.0 {
        1.0
    } else {
        (2.0 * norm_ea.sqrt() * norm_eb.sqrt()) / (norm_ea + norm_eb + 1e-6)
    };
    0.75 * edge_cos + 0.25 * edge_mag_ratio
}

/// Computes fast 2D block-matching optical flow vectors `(vx, vy)` on a grid.
///
/// Exact port of `estimateBlockFlow` in `cli/compare.mjs` (`zero_motion_bias = 0.96`).
pub fn estimate_block_flow(
    prev_luma: &[f32],
    curr_luma: &[f32],
    w: usize,
    h: usize,
    block_size: usize,
    search_radius: isize,
) -> Vec<f32> {
    let cols = w / block_size;
    let rows = h / block_size;
    let mut flow = vec![0.0_f32; cols * rows * 2];
    let n_pix = (block_size * block_size) as f32;

    for by in 0..rows {
        let y0 = by * block_size;
        for bx in 0..cols {
            let x0 = bx * block_size;

            let mut zero_sad = 0.0_f32;
            let mut mean_val = 0.0_f32;
            for dy in 0..block_size {
                let r = (y0 + dy) * w + x0;
                for dx in 0..block_size {
                    let p = prev_luma[r + dx];
                    let c = curr_luma[r + dx];
                    zero_sad += (c - p).abs();
                    mean_val += p;
                }
            }
            mean_val /= n_pix;
            if zero_sad / n_pix < 1.8 {
                continue;
            }

            let mut variance = 0.0_f32;
            for dy in 0..block_size {
                let r = (y0 + dy) * w + x0;
                for dx in 0..block_size {
                    let d = prev_luma[r + dx] - mean_val;
                    variance += d * d;
                }
            }
            if variance / n_pix < 12.0 {
                continue;
            }

            let mut best_sad = zero_sad * 0.96;
            let mut best_dx = 0isize;
            let mut best_dy = 0isize;

            for sy in -search_radius..=search_radius {
                let ty = y0 as isize + sy;
                if ty < 0 || (ty as usize) + block_size > h {
                    continue;
                }
                let ty = ty as usize;
                for sx in -search_radius..=search_radius {
                    if sx == 0 && sy == 0 {
                        continue;
                    }
                    let tx = x0 as isize + sx;
                    if tx < 0 || (tx as usize) + block_size > w {
                        continue;
                    }
                    let tx = tx as usize;
                    let mut sad = 0.0_f32;
                    for dy in 0..block_size {
                        let rp = (y0 + dy) * w + x0;
                        let rc = (ty + dy) * w + tx;
                        for dx in 0..block_size {
                            sad += (curr_luma[rc + dx] - prev_luma[rp + dx]).abs();
                        }
                        if sad >= best_sad {
                            break;
                        }
                    }
                    if sad < best_sad {
                        best_sad = sad;
                        best_dx = sx;
                        best_dy = sy;
                    }
                }
            }

            let idx = (by * cols + bx) * 2;
            flow[idx] = best_dx as f32;
            flow[idx + 1] = best_dy as f32;
        }
    }
    flow
}

/// Result of per-frame optical focus / DoF bokeh and highlight bloom halation analysis.
#[derive(Debug, Clone)]
pub struct FrameOpticsResult {
    pub focus_score: f64,
    pub halo_score: f64,
    pub optics_score: f64,
    pub sharp_bias: f64,
    pub halo_bias: f64,
    pub zone_bias: [f64; 3],
    pub tile_bias: Vec<f32>,
    pub cols: usize,
    pub rows: usize,
}

/// Analyzes per-tile optical sharpness / DoF bokeh focus map (16×9 tiles) and localized
/// highlight bloom/halation spread via 2D integral images (`rCore=3, rMid=13, rFar=24`).
///
/// Exact port of `analyzeFrameOptics` in `cli/compare.mjs`.
pub fn analyze_frame_optics(gray_a: &[u8], gray_b: &[u8], w: usize, h: usize) -> FrameOpticsResult {
    let cols = OPTICS_COLS;
    let rows = OPTICS_ROWS;
    let tw = w / cols;
    let th = h / rows;
    let tile_count = cols * rows;

    let mut tile_bias = vec![0.0_f32; tile_count];
    let mut sharp_a_arr = vec![0.0_f64; tile_count];
    let mut sharp_b_arr = vec![0.0_f64; tile_count];
    let mut tile_weights = vec![0.0_f64; tile_count];

    let mut w_sum = 0.0_f64;
    let mut sim_sum = 0.0_f64;
    let mut bias_sum = 0.0_f64;
    let mut zone_sum = [0.0_f64; 3];
    let mut zone_w = [0.0_f64; 3];

    for ty in 0..rows {
        let y_start = (ty * th).max(1);
        let y_end = ((ty + 1) * th).min(h.saturating_sub(1));
        let zone = if ty < 3 {
            0
        } else if ty < 6 {
            1
        } else {
            2
        };

        for tx in 0..cols {
            let x_start = (tx * tw).max(1);
            let x_end = ((tx + 1) * tw).min(w.saturating_sub(1));

            let mut sum_a = 0.0_f64;
            let mut sum_sq_a = 0.0_f64;
            let mut lap_sq_a = 0.0_f64;
            let mut sum_b = 0.0_f64;
            let mut sum_sq_b = 0.0_f64;
            let mut lap_sq_b = 0.0_f64;
            let mut count = 0usize;

            for y in y_start..y_end {
                let row_off = y * w;
                for x in x_start..x_end {
                    let idx = row_off + x;
                    let a = gray_a[idx] as f64;
                    let b = gray_b[idx] as f64;
                    sum_a += a;
                    sum_sq_a += a * a;
                    sum_b += b;
                    sum_sq_b += b * b;
                    let lap_a = 4.0 * a
                        - gray_a[idx - 1] as f64
                        - gray_a[idx + 1] as f64
                        - gray_a[idx - w] as f64
                        - gray_a[idx + w] as f64;
                    let lap_b = 4.0 * b
                        - gray_b[idx - 1] as f64
                        - gray_b[idx + 1] as f64
                        - gray_b[idx - w] as f64
                        - gray_b[idx + w] as f64;
                    lap_sq_a += lap_a * lap_a;
                    lap_sq_b += lap_b * lap_b;
                    count += 1;
                }
            }

            if count == 0 {
                continue;
            }
            let c_f = count as f64;
            let mean_a = sum_a / c_f;
            let mean_b = sum_b / c_f;
            let std_a = (sum_sq_a / c_f - mean_a * mean_a).max(0.0).sqrt();
            let std_b = (sum_sq_b / c_f - mean_b * mean_b).max(0.0).sqrt();
            let rms_lap_a = (lap_sq_a / c_f).sqrt();
            let rms_lap_b = (lap_sq_b / c_f).sqrt();

            let sharp_a = rms_lap_a / (std_a + 4.0);
            let sharp_b = rms_lap_b / (std_b + 4.0);
            let t_idx = ty * cols + tx;
            sharp_a_arr[t_idx] = sharp_a;
            sharp_b_arr[t_idx] = sharp_b;

            let max_std = std_a.max(std_b);
            let wt = ((max_std - 4.0) / 16.0).clamp(0.0, 1.0);
            tile_weights[t_idx] = wt;
            if wt > 0.05 {
                let log_ratio = ((sharp_b + 0.08) / (sharp_a + 0.08)).ln();
                let tile_sim = (-0.95 * log_ratio.abs()).exp();
                w_sum += wt;
                sim_sum += tile_sim * wt;
                bias_sum += log_ratio * wt;
                zone_sum[zone] += log_ratio * wt;
                zone_w[zone] += wt;
                tile_bias[t_idx] = (log_ratio * wt) as f32;
            }
        }
    }

    let mut focus_score = 1.0_f64;
    let mut sharp_bias = 0.0_f64;
    if w_sum > 1e-3 {
        let mag_agree = sim_sum / w_sum;
        let mut active_sims = Vec::with_capacity(tile_count);
        let mut dot_f = 0.0_f64;
        let mut norm_fa = 0.0_f64;
        let mut norm_fb = 0.0_f64;
        for i in 0..tile_count {
            let wt = tile_weights[i];
            if wt <= 0.05 {
                continue;
            }
            let a = sharp_a_arr[i] * wt;
            let b = sharp_b_arr[i] * wt;
            dot_f += a * b;
            norm_fa += a * a;
            norm_fb += b * b;
            let lr = ((sharp_b_arr[i] + 0.08) / (sharp_a_arr[i] + 0.08)).ln();
            active_sims.push((-0.95 * lr.abs()).exp());
        }
        active_sims.sort_by(|a, b| a.total_cmp(b));
        let q_count = ((active_sims.len() as f64) * 0.25).ceil().max(1.0) as usize;
        let worst_q_sum: f64 = active_sims.iter().take(q_count).sum();
        let worst_quartile_sim = worst_q_sum / q_count as f64;
        let pattern_cos = if norm_fa < 1e-6 && norm_fb < 1e-6 {
            1.0
        } else {
            dot_f / ((norm_fa * norm_fb).sqrt() + 1e-6)
        };
        focus_score = 0.5 * mag_agree + 0.3 * worst_quartile_sim + 0.2 * pattern_cos;
        sharp_bias = (bias_sum / w_sum).clamp(-1.5, 1.5);
    }

    // Highlight halation / optical bloom spread via 2D integral image.
    let stride = w + 1;
    let ii_len = stride * (h + 1);
    let mut ii_a = vec![0.0_f64; ii_len];
    let mut ii_b = vec![0.0_f64; ii_len];
    build_integral_image_u8(gray_a, w, h, &mut ii_a);
    build_integral_image_u8(gray_b, w, h, &mut ii_b);

    let r_core: usize = 3;
    let r_mid: usize = 13;
    let r_far: usize = 24;
    let core_area = ((2 * r_core + 1) * (2 * r_core + 1)) as f64;
    let mid_ring_area = ((2 * r_mid + 1) * (2 * r_mid + 1)) as f64 - core_area;
    let far_ring_area = ((2 * r_far + 1) * (2 * r_far + 1) - (2 * r_mid + 1) * (2 * r_mid + 1)) as f64;

    let mut tile_halo_sims = Vec::new();
    let mut halo_w = 0.0_f64;
    let mut halo_agree_sum = 0.0_f64;
    let mut halo_bias_sum = 0.0_f64;

    for ty in 0..rows {
        let y_start = (ty * th).max(r_far);
        let y_end = ((ty + 1) * th).min(h.saturating_sub(r_far));
        if y_start >= y_end {
            continue;
        }
        for tx in 0..cols {
            let x_start = (tx * tw).max(r_far);
            let x_end = ((tx + 1) * tw).min(w.saturating_sub(r_far));
            if x_start >= x_end {
                continue;
            }
            let mut best_x = None;
            let mut best_y = 0usize;
            let mut best_luma = 110u8;
            let mut y = y_start;
            while y < y_end {
                let row_off = y * w;
                let mut x = x_start;
                while x < x_end {
                    let m = gray_a[row_off + x].max(gray_b[row_off + x]);
                    if m > best_luma {
                        best_luma = m;
                        best_x = Some(x);
                        best_y = y;
                    }
                    x += 3;
                }
                y += 3;
            }
            let Some(bx) = best_x else {
                continue;
            };
            let by = best_y;

            let c_sum_a = rect_sum(&ii_a, stride, bx - r_core, by - r_core, bx + r_core + 1, by + r_core + 1);
            let m_sum_a = rect_sum(&ii_a, stride, bx - r_mid, by - r_mid, bx + r_mid + 1, by + r_mid + 1);
            let f_sum_a = rect_sum(&ii_a, stride, bx - r_far, by - r_far, bx + r_far + 1, by + r_far + 1);
            let core_a = c_sum_a / core_area;
            let mid_a = (m_sum_a - c_sum_a) / mid_ring_area;
            let far_a = (f_sum_a - m_sum_a) / far_ring_area;
            let peak_a = (core_a - far_a).max(0.0);

            let c_sum_b = rect_sum(&ii_b, stride, bx - r_core, by - r_core, bx + r_core + 1, by + r_core + 1);
            let m_sum_b = rect_sum(&ii_b, stride, bx - r_mid, by - r_mid, bx + r_mid + 1, by + r_mid + 1);
            let f_sum_b = rect_sum(&ii_b, stride, bx - r_far, by - r_far, bx + r_far + 1, by + r_far + 1);
            let core_b = c_sum_b / core_area;
            let mid_b = (m_sum_b - c_sum_b) / mid_ring_area;
            let far_b = (f_sum_b - m_sum_b) / far_ring_area;
            let peak_b = (core_b - far_b).max(0.0);

            let max_peak = peak_a.max(peak_b);
            if max_peak < 24.0 {
                continue;
            }
            let halo_a = ((mid_a - far_a) / peak_a.max(24.0)).clamp(0.0, 1.0);
            let halo_b = ((mid_b - far_b) / peak_b.max(24.0)).clamp(0.0, 1.0);
            let sim = (-3.0 * (halo_b - halo_a).abs()).exp();
            let weight = (max_peak / 60.0).min(1.0);
            halo_w += weight;
            halo_agree_sum += sim * weight;
            halo_bias_sum += (halo_b - halo_a) * weight;
            tile_halo_sims.push(sim);
        }
    }

    let mut halo_score = 1.0_f64;
    let mut halo_bias = 0.0_f64;
    if halo_w > 1e-3 {
        tile_halo_sims.sort_by(|a, b| a.total_cmp(b));
        let qh = ((tile_halo_sims.len() as f64) * 0.25).ceil().max(1.0) as usize;
        let wq_h: f64 = tile_halo_sims.iter().take(qh).sum();
        halo_score = 0.65 * (halo_agree_sum / halo_w) + 0.35 * (wq_h / qh as f64);
        halo_bias = halo_bias_sum / halo_w;
    }

    FrameOpticsResult {
        focus_score,
        halo_score,
        optics_score: 0.65 * focus_score + 0.35 * halo_score,
        sharp_bias,
        halo_bias,
        zone_bias: [
            if zone_w[0] > 1e-3 {
                zone_sum[0] / zone_w[0]
            } else {
                0.0
            },
            if zone_w[1] > 1e-3 {
                zone_sum[1] / zone_w[1]
            } else {
                0.0
            },
            if zone_w[2] > 1e-3 {
                zone_sum[2] / zone_w[2]
            } else {
                0.0
            },
        ],
        tile_bias,
        cols,
        rows,
    }
}

/// Computes cosine + magnitude easing-curve agreement between two motion energy series.
pub fn compute_easing_curve_agreement(a: &[f64], b: &[f64]) -> f64 {
    let n = a.len().min(b.len());
    let mut dot = 0.0_f64;
    let mut na = 0.0_f64;
    let mut nb = 0.0_f64;
    let mut sum_a = 0.0_f64;
    let mut sum_b = 0.0_f64;
    for i in 0..n {
        let va = a[i];
        let vb = b[i];
        dot += va * vb;
        na += va * va;
        nb += vb * vb;
        sum_a += va;
        sum_b += vb;
    }
    if sum_a < 0.005 && sum_b < 0.005 {
        return 1.0;
    }
    let cos = dot / ((na * nb).sqrt() + 1e-9);
    let mag = (2.0 * sum_a * sum_b) / (sum_a * sum_a + sum_b * sum_b + 1e-9);
    0.65 * cos + 0.35 * mag
}

/// Human-readable bokeh focus & bloom diagnosis string.
pub fn format_bokeh_diagnosis(sharp_bias: f64, halo_bias: f64, zone_bias: [f64; 3]) -> String {
    let mut parts = Vec::new();
    let mut over_zones = Vec::new();
    let mut under_zones = Vec::new();
    let names = ["top", "mid", "bot"];
    for i in 0..3 {
        if zone_bias[i] > 0.22 {
            over_zones.push(format!("{}+{:.2}", names[i], zone_bias[i]));
        } else if zone_bias[i] < -0.22 {
            under_zones.push(format!("{}{:.2}", names[i], zone_bias[i]));
        }
    }
    if sharp_bias > 0.14 || !over_zones.is_empty() {
        let tag = if sharp_bias > 0.14 {
            format!("OVER-SHARP +{sharp_bias:.2}")
        } else {
            "OVER-SHARP".to_string()
        };
        if over_zones.is_empty() {
            parts.push(tag);
        } else {
            parts.push(format!("{tag} [{}]", over_zones.join(",")));
        }
    } else if sharp_bias < -0.14 || !under_zones.is_empty() {
        let tag = if sharp_bias < -0.14 {
            format!("OVER-BLUR {sharp_bias:.2}")
        } else {
            "OVER-BLUR".to_string()
        };
        if under_zones.is_empty() {
            parts.push(tag);
        } else {
            parts.push(format!("{tag} [{}]", under_zones.join(",")));
        }
    }
    if halo_bias < -0.05 {
        parts.push(format!("low-bloom {halo_bias:.2}"));
    } else if halo_bias > 0.08 {
        parts.push(format!("high-bloom +{halo_bias:.2}"));
    }
    if parts.is_empty() {
        "balanced".to_string()
    } else {
        parts.join(", ")
    }
}

fn compute_motion_and_flow(
    prev_a: &[f32],
    curr_a: &[f32],
    prev_b: &[f32],
    curr_b: &[f32],
    w: usize,
    h: usize,
) -> (f64, f64, f64, f64) {
    let n_pix = w * h;
    let mut dot_m = 0.0_f64;
    let mut norm_ma = 0.0_f64;
    let mut norm_mb = 0.0_f64;
    let mut energy_a = 0.0_f64;
    let mut energy_b = 0.0_f64;

    for i in 0..n_pix {
        let da = (curr_a[i] - prev_a[i]).abs();
        let db = (curr_b[i] - prev_b[i]).abs();
        let ma = if da > 2.0 { da as f64 } else { 0.0 };
        let mb = if db > 2.0 { db as f64 } else { 0.0 };
        dot_m += ma * mb;
        norm_ma += ma * ma;
        norm_mb += mb * mb;
        energy_a += ma;
        energy_b += mb;
    }

    let avg_ea = energy_a / (n_pix as f64 * 255.0);
    let avg_eb = energy_b / (n_pix as f64 * 255.0);

    if avg_ea < 0.0012 && avg_eb < 0.0012 {
        return (1.0, 1.0, avg_ea, avg_eb);
    }

    let m_cos = dot_m / ((norm_ma * norm_mb).sqrt() + 1e-6);
    let m_mag = (2.0 * avg_ea * avg_eb) / (avg_ea * avg_ea + avg_eb * avg_eb + 1e-9);
    let motion_map = 0.6 * m_cos + 0.4 * m_mag;

    let flow_a = estimate_block_flow(prev_a, curr_a, w, h, FLOW_BLOCK_SIZE, FLOW_SEARCH_RADIUS);
    let flow_b = estimate_block_flow(prev_b, curr_b, w, h, FLOW_BLOCK_SIZE, FLOW_SEARCH_RADIUS);
    let mut f_dot = 0.0_f64;
    let mut f_norm_a = 0.0_f64;
    let mut f_norm_b = 0.0_f64;
    for (fa, fb) in flow_a.iter().zip(&flow_b) {
        let a = *fa as f64;
        let b = *fb as f64;
        f_dot += a * b;
        f_norm_a += a * a;
        f_norm_b += b * b;
    }
    let flow_score = if f_norm_a < 2.0 && f_norm_b < 2.0 {
        m_mag
    } else {
        let f_cos = (f_dot / ((f_norm_a * f_norm_b).sqrt() + 1e-6)).max(0.0);
        let f_mag = (2.0 * f_norm_a.sqrt() * f_norm_b.sqrt()) / (f_norm_a + f_norm_b + 1e-6);
        0.65 * f_cos + 0.35 * f_mag
    };

    (motion_map, flow_score, avg_ea, avg_eb)
}

fn quantile(sorted: &[f64], q: f64) -> f64 {
    if sorted.is_empty() {
        return 0.0;
    }
    let max_idx = sorted.len() - 1;
    let idx = ((max_idx as f64) * q).floor().clamp(0.0, max_idx as f64) as usize;
    sorted[idx]
}

fn mean(vals: &[f64]) -> f64 {
    if vals.is_empty() {
        return 0.0;
    }
    vals.iter().sum::<f64>() / vals.len() as f64
}

// ---------------------------------------------------------------------------
// 5. Video comparison engine (`compare_videos`)
// ---------------------------------------------------------------------------

/// Options for [`compare_videos`].
#[derive(Debug, Clone)]
pub struct CompareOptions {
    pub from: f64,
    pub to: Option<f64>,
    pub fps: f64,
    pub width: u32,
    pub window_sec: f64,
    pub worst: usize,
    pub sheet: Option<PathBuf>,
    pub bokeh_sheet: Option<PathBuf>,
    pub json: Option<PathBuf>,
}

impl Default for CompareOptions {
    fn default() -> Self {
        Self {
            from: 0.0,
            to: None,
            fps: 12.0,
            width: 640,
            window_sec: 3.0,
            worst: 10,
            sheet: None,
            bokeh_sheet: None,
            json: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TimeRange {
    pub from: f64,
    pub to: f64,
    pub duration: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CompareMetrics {
    pub composite_score: f64,
    pub composite_p10: f64,
    pub appearance_score: f64,
    pub optics_score: f64,
    pub animation_score: f64,
    pub ssim_mean: f64,
    pub ssim_p10: f64,
    pub psnr_mean_db: f64,
    pub spatial_color_mean: f64,
    pub edge_struct_mean: f64,
    pub bokeh_focus_mean: f64,
    pub bloom_halo_mean: f64,
    pub sharp_bias_mean: f64,
    pub halo_bias_mean: f64,
    pub bokeh_diagnosis: String,
    pub motion_map_mean: f64,
    pub optical_flow_mean: f64,
    pub easing_curve_corr: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WindowReport {
    pub start: f64,
    pub end: f64,
    pub mid: f64,
    pub ssim: f64,
    pub psnr: f64,
    pub spatial: f64,
    pub edge: f64,
    pub focus: f64,
    pub halo: f64,
    pub optics: f64,
    pub sharp_bias: f64,
    pub halo_bias: f64,
    pub zone_bias: [f64; 3],
    pub bokeh_diagnosis: String,
    pub motion_map: f64,
    pub flow: f64,
    pub easing_corr: f64,
    pub appearance: f64,
    pub animation: f64,
    pub score: f64,
}

/// Complete 3-pillar video comparison report matching `cli/compare.mjs` JSON schema.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CompareReport {
    pub target: String,
    pub candidate: String,
    pub range: TimeRange,
    pub sampled_frames: usize,
    pub fps: f64,
    pub resolution: String,
    pub metrics: CompareMetrics,
    pub worst_windows: Vec<WindowReport>,
    pub worst_bokeh_windows: Vec<WindowReport>,
    pub windows: Vec<WindowReport>,
}

impl CompareReport {
    /// Formats a human-readable CLI summary matching `cli/compare.mjs`.
    pub fn format_summary(&self, window_sec: f64) -> String {
        let m = &self.metrics;
        let mut out = String::new();
        out.push_str(&format!(
            "\nVideo + Optics + Animation Comparison ({}s -> {}s, {} frames @ {} fps, {})\n",
            self.range.from, self.range.to, self.sampled_frames, self.fps, self.resolution
        ));
        out.push_str(&format!(
            "  TOTAL SCORE (App+Opt+Anim): {}%  (window p10: {}%)\n",
            m.composite_score, m.composite_p10
        ));
        out.push_str(&format!(
            "  |- Appearance     (50%)   : {}%  [SSIM {} | Color {}% | Edges {}% | PSNR {}dB]\n",
            m.appearance_score,
            m.ssim_mean,
            m.spatial_color_mean,
            m.edge_struct_mean,
            m.psnr_mean_db
        ));
        out.push_str(&format!(
            "  |- Optics / Bokeh (18%)   : {}%  [FocusMap {}% | BloomHalo {}% | {}]\n",
            m.optics_score, m.bokeh_focus_mean, m.bloom_halo_mean, m.bokeh_diagnosis
        ));
        out.push_str(&format!(
            "  `- Animation      (32%)   : {}%  [MotionMap {}% | Flow {}% | Easing {}%]\n",
            m.animation_score, m.motion_map_mean, m.optical_flow_mean, m.easing_curve_corr
        ));
        out.push_str(&format!(
            "\nWorst {} windows ({}s buckets):\n",
            self.worst_windows.len(),
            window_sec
        ));
        for w in &self.worst_windows {
            out.push_str(&format!(
                "  {:5.1}s - {:5.1}s | total {:5.1}% | app {:5.1}% | bokeh {:5.1}% ({}) | anim {:5.1}% (flow {:.0}%)\n",
                w.start,
                w.end,
                w.score,
                w.appearance,
                w.optics,
                w.bokeh_diagnosis,
                w.animation,
                w.flow * 100.0
            ));
        }
        out.push_str(&format!(
            "\nWorst {} Bokeh / Optics windows:\n",
            self.worst_bokeh_windows.len()
        ));
        for w in &self.worst_bokeh_windows {
            out.push_str(&format!(
                "  {:5.1}s - {:5.1}s | optics {:5.1}% [focus {:.0}% bloom {:.0}%] | {}\n",
                w.start,
                w.end,
                w.optics,
                w.focus * 100.0,
                w.halo * 100.0,
                w.bokeh_diagnosis
            ));
        }
        out
    }
}

struct RgbPipe {
    child: Child,
    stdout: std::io::BufReader<ChildStdout>,
    frame_bytes: usize,
}

impl RgbPipe {
    fn spawn(
        path: &Path,
        from_sec: f64,
        duration_sec: f64,
        fps: f64,
        w: u32,
        h: u32,
    ) -> Result<Self> {
        let mut cmd = Command::new("ffmpeg");
        cmd.arg("-v").arg("error");
        if from_sec > 0.0 {
            cmd.arg("-ss").arg(fmt_sec(from_sec));
        }
        cmd.arg("-t")
            .arg(fmt_sec(duration_sec))
            .arg("-i")
            .arg(path)
            .arg("-vf")
            .arg(format!(
                "fps={fps},scale={w}:{h}:flags=lanczos,setpts=PTS-STARTPTS"
            ))
            .args(["-f", "rawvideo", "-pix_fmt", "rgb24", "-"])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());

        let mut child = cmd.spawn().map_err(|err| {
            if err.kind() == ErrorKind::NotFound {
                missing_bin_error("ffmpeg")
            } else {
                anyhow!(err).context("failed to spawn ffmpeg comparison stream")
            }
        })?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| anyhow!("failed to capture ffmpeg stdout pipe"))?;
        Ok(Self {
            child,
            stdout: std::io::BufReader::with_capacity(2 * 1024 * 1024, stdout),
            frame_bytes: (w as usize) * (h as usize) * 3,
        })
    }

    fn read_frame(&mut self) -> Option<Vec<u8>> {
        let mut buf = vec![0u8; self.frame_bytes];
        if self.stdout.read_exact(&mut buf).is_err() {
            return None;
        }
        Some(buf)
    }
}

impl Drop for RgbPipe {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[derive(Clone)]
struct FrameMetrics {
    t: f64,
    ssim: f64,
    psnr: f64,
    spatial: f64,
    edge: f64,
    focus: f64,
    halo: f64,
    optics: f64,
    sharp_bias: f64,
    halo_bias: f64,
    zone_bias: [f64; 3],
    motion_map: f64,
    flow: f64,
    motion_energy_target: f64,
    motion_energy_cand: f64,
    appearance: f64,
}

/// Runs the full 3-pillar Appearance (50%) + Optics/Bokeh (18%) + Animation (32%)
/// similarity comparison between `target` and `candidate`, parallelized with `rayon`.
pub fn compare_videos(
    target: &Path,
    candidate: &Path,
    opts: CompareOptions,
) -> Result<CompareReport> {
    if !target.exists() {
        bail!("Target video not found: {}", target.display());
    }
    if !candidate.exists() {
        bail!("Candidate video not found: {}", candidate.display());
    }

    let fps = opts.fps.clamp(1.0, 60.0);
    let cmp_w = opts.width.clamp(160, 1920);
    let window_sec = opts.window_sec.max(0.5);
    let worst_count = opts.worst.max(1);

    let target_meta = probe_video(target)?;
    let cand_meta = probe_video(candidate)?;

    let from_sec = opts.from.max(0.0);
    let max_common = target_meta.duration_sec.min(cand_meta.duration_sec);
    let to_sec = opts.to.map_or(max_common, |t| t.min(max_common));
    let duration_sec = (to_sec - from_sec).max(0.1);

    let cmp_h = ((((cmp_w as f64) * (target_meta.height as f64) / (target_meta.width as f64))
        / 2.0)
        .round() as u32
        * 2)
    .max(2);

    let an_w = ANALYSIS_WIDTH;
    let an_h = ((((an_w as f64) * (target_meta.height as f64) / (target_meta.width as f64)) / 2.0)
        .round() as u32
        * 2)
    .max(40);

    let mut pipe_a = RgbPipe::spawn(target, from_sec, duration_sec, fps, cmp_w, cmp_h)?;
    let mut pipe_b = RgbPipe::spawn(candidate, from_sec, duration_sec, fps, cmp_w, cmp_h)?;

    let mut frames: Vec<FrameMetrics> = Vec::new();
    let mut prev_luma_a: Option<Vec<f32>> = None;
    let mut prev_luma_b: Option<Vec<f32>> = None;
    let mut global_idx: usize = 0;

    let cmp_wu = cmp_w as usize;
    let cmp_hu = cmp_h as usize;
    let cmp_pix = cmp_wu * cmp_hu;
    let an_wu = an_w as usize;
    let an_hu = an_h as usize;
    let an_pix = an_wu * an_hu;
    let an_bytes = an_pix * 3;

    loop {
        let mut batch: Vec<(Vec<u8>, Vec<u8>)> = Vec::with_capacity(COMPARE_BATCH_SIZE);
        for _ in 0..COMPARE_BATCH_SIZE {
            match (pipe_a.read_frame(), pipe_b.read_frame()) {
                (Some(fa), Some(fb)) => batch.push((fa, fb)),
                _ => break,
            }
        }
        if batch.is_empty() {
            break;
        }

        // Phase 1 (parallel): Appearance (SSIM, PSNR, Spatial L1, Edges), Optics, and small luma.
        let per_frame: Vec<(f64, f64, f64, f64, FrameOpticsResult, Vec<f32>, Vec<f32>)> = batch
            .par_iter()
            .map(|(rgb_a, rgb_b)| {
                let ssim = compute_ssim_rgb24(rgb_a, rgb_b, cmp_wu, cmp_hu);
                let psnr = compute_psnr_rgb24(rgb_a, rgb_b);

                let gray_a = compute_luma_u8(rgb_a, cmp_pix);
                let gray_b = compute_luma_u8(rgb_b, cmp_pix);
                let optics = analyze_frame_optics(&gray_a, &gray_b, cmp_wu, cmp_hu);

                let small_a = area_downsample_rgb24(rgb_a, cmp_wu, cmp_hu, an_wu, an_hu);
                let small_b = area_downsample_rgb24(rgb_b, cmp_wu, cmp_hu, an_wu, an_hu);

                let abs_sum: u64 = small_a
                    .iter()
                    .zip(&small_b)
                    .map(|(&x, &y)| x.abs_diff(y) as u64)
                    .sum();
                let mae = abs_sum as f64 / (an_bytes as f64 * 255.0);
                let spatial = (1.0 - mae).max(0.0);

                let luma_a = compute_luma_f32(&small_a, an_pix);
                let luma_b = compute_luma_f32(&small_b, an_pix);
                let edge = compute_edge_similarity(&luma_a, &luma_b, an_wu, an_hu);

                (ssim, psnr, spatial, edge, optics, luma_a, luma_b)
            })
            .collect();

        // Phase 2 (parallel): Animation (motion map + 16x9 block optical flow).
        let motion: Vec<(f64, f64, f64, f64)> = (0..per_frame.len())
            .into_par_iter()
            .map(|i| {
                let (pa, pb) = if i == 0 {
                    match (prev_luma_a.as_deref(), prev_luma_b.as_deref()) {
                        (Some(a), Some(b)) => (a, b),
                        _ => return (1.0, 1.0, 0.0, 0.0),
                    }
                } else {
                    (per_frame[i - 1].5.as_slice(), per_frame[i - 1].6.as_slice())
                };
                let ca = per_frame[i].5.as_slice();
                let cb = per_frame[i].6.as_slice();
                compute_motion_and_flow(pa, ca, pb, cb, an_wu, an_hu)
            })
            .collect();

        if let Some(last) = per_frame.last() {
            prev_luma_a = Some(last.5.clone());
            prev_luma_b = Some(last.6.clone());
        }

        for (i, ((ssim, psnr, spatial, edge, optics_res, _, _), (motion_map, flow, ea, eb))) in
            per_frame.into_iter().zip(motion).enumerate()
        {
            let t = from_sec + (global_idx + i) as f64 / fps;
            let optics = optics_res.optics_score * 100.0;
            let appearance = (0.45 * ssim + 0.30 * spatial + 0.25 * edge) * 100.0;
            frames.push(FrameMetrics {
                t,
                ssim,
                psnr,
                spatial,
                edge,
                focus: optics_res.focus_score,
                halo: optics_res.halo_score,
                optics,
                sharp_bias: optics_res.sharp_bias,
                halo_bias: optics_res.halo_bias,
                zone_bias: optics_res.zone_bias,
                motion_map,
                flow,
                motion_energy_target: ea,
                motion_energy_cand: eb,
                appearance,
            });
        }
        global_idx += batch.len();
    }

    if frames.is_empty() {
        bail!("No comparable frames were extracted. Check --from/--to bounds.");
    }

    // Aggregate into temporal windows.
    let frames_per_window = ((window_sec * fps).round() as usize).max(2);
    let mut windows = Vec::new();
    for slice in frames.chunks(frames_per_window) {
        let start_t = slice[0].t;
        let end_t = slice[slice.len() - 1].t + 1.0 / fps;
        let e_t: Vec<f64> = slice.iter().map(|f| f.motion_energy_target).collect();
        let e_c: Vec<f64> = slice.iter().map(|f| f.motion_energy_cand).collect();
        let easing_corr = compute_easing_curve_agreement(&e_t, &e_c);

        let app_mean = mean(&slice.iter().map(|f| f.appearance).collect::<Vec<_>>());
        let optics_mean = mean(&slice.iter().map(|f| f.optics).collect::<Vec<_>>());
        let motion_mean = mean(&slice.iter().map(|f| f.motion_map).collect::<Vec<_>>());
        let flow_mean = mean(&slice.iter().map(|f| f.flow).collect::<Vec<_>>());
        let anim_mean = (0.40 * motion_mean + 0.30 * flow_mean + 0.30 * easing_corr) * 100.0;
        let win_score = 0.50 * app_mean + 0.18 * optics_mean + 0.32 * anim_mean;

        let w_sharp_bias = mean(&slice.iter().map(|f| f.sharp_bias).collect::<Vec<_>>());
        let w_halo_bias = mean(&slice.iter().map(|f| f.halo_bias).collect::<Vec<_>>());
        let w_zone_bias = [
            mean(&slice.iter().map(|f| f.zone_bias[0]).collect::<Vec<_>>()),
            mean(&slice.iter().map(|f| f.zone_bias[1]).collect::<Vec<_>>()),
            mean(&slice.iter().map(|f| f.zone_bias[2]).collect::<Vec<_>>()),
        ];

        windows.push(WindowReport {
            start: round2(start_t),
            end: round2(end_t),
            mid: round2((start_t + end_t) * 0.5),
            ssim: round4(mean(&slice.iter().map(|f| f.ssim).collect::<Vec<_>>())),
            psnr: round2(mean(&slice.iter().map(|f| f.psnr).collect::<Vec<_>>())),
            spatial: round4(mean(&slice.iter().map(|f| f.spatial).collect::<Vec<_>>())),
            edge: round4(mean(&slice.iter().map(|f| f.edge).collect::<Vec<_>>())),
            focus: round4(mean(&slice.iter().map(|f| f.focus).collect::<Vec<_>>())),
            halo: round4(mean(&slice.iter().map(|f| f.halo).collect::<Vec<_>>())),
            optics: round2(optics_mean),
            sharp_bias: round3(w_sharp_bias),
            halo_bias: round3(w_halo_bias),
            zone_bias: [
                round3(w_zone_bias[0]),
                round3(w_zone_bias[1]),
                round3(w_zone_bias[2]),
            ],
            bokeh_diagnosis: format_bokeh_diagnosis(w_sharp_bias, w_halo_bias, w_zone_bias),
            motion_map: round4(motion_mean),
            flow: round4(flow_mean),
            easing_corr: round4(easing_corr),
            appearance: round2(app_mean),
            animation: round2(anim_mean),
            score: round2(win_score),
        });
    }

    let all_et: Vec<f64> = frames.iter().map(|f| f.motion_energy_target).collect();
    let all_ec: Vec<f64> = frames.iter().map(|f| f.motion_energy_cand).collect();
    let overall_easing_corr = compute_easing_curve_agreement(&all_et, &all_ec);
    let overall_appearance = mean(&frames.iter().map(|f| f.appearance).collect::<Vec<_>>());
    let overall_optics = mean(&frames.iter().map(|f| f.optics).collect::<Vec<_>>());
    let overall_motion = mean(&frames.iter().map(|f| f.motion_map).collect::<Vec<_>>());
    let overall_flow = mean(&frames.iter().map(|f| f.flow).collect::<Vec<_>>());
    let overall_animation =
        (0.40 * overall_motion + 0.30 * overall_flow + 0.30 * overall_easing_corr) * 100.0;
    let overall_score = 0.50 * overall_appearance + 0.18 * overall_optics + 0.32 * overall_animation;

    let overall_sharp_bias = mean(&frames.iter().map(|f| f.sharp_bias).collect::<Vec<_>>());
    let overall_halo_bias = mean(&frames.iter().map(|f| f.halo_bias).collect::<Vec<_>>());
    let overall_zone_bias = [
        mean(&frames.iter().map(|f| f.zone_bias[0]).collect::<Vec<_>>()),
        mean(&frames.iter().map(|f| f.zone_bias[1]).collect::<Vec<_>>()),
        mean(&frames.iter().map(|f| f.zone_bias[2]).collect::<Vec<_>>()),
    ];

    let mut sorted_win_scores: Vec<f64> = windows.iter().map(|w| w.score).collect();
    sorted_win_scores.sort_by(|a, b| a.total_cmp(b));
    let mut sorted_ssim: Vec<f64> = frames.iter().map(|f| f.ssim).collect();
    sorted_ssim.sort_by(|a, b| a.total_cmp(b));

    let mut worst_windows = windows.clone();
    worst_windows.sort_by(|a, b| a.score.total_cmp(&b.score));
    worst_windows.truncate(worst_count);

    let mut worst_bokeh_windows = windows.clone();
    worst_bokeh_windows.sort_by(|a, b| a.optics.total_cmp(&b.optics));
    worst_bokeh_windows.truncate(8.min(windows.len()));

    let report = CompareReport {
        target: target.to_string_lossy().into_owned(),
        candidate: candidate.to_string_lossy().into_owned(),
        range: TimeRange {
            from: from_sec,
            to: round2(from_sec + duration_sec),
            duration: round2(duration_sec),
        },
        sampled_frames: frames.len(),
        fps,
        resolution: format!("{cmp_w}x{cmp_h}"),
        metrics: CompareMetrics {
            composite_score: round2(overall_score),
            composite_p10: round2(quantile(&sorted_win_scores, 0.1)),
            appearance_score: round2(overall_appearance),
            optics_score: round2(overall_optics),
            animation_score: round2(overall_animation),
            ssim_mean: round4(mean(&frames.iter().map(|f| f.ssim).collect::<Vec<_>>())),
            ssim_p10: round4(quantile(&sorted_ssim, 0.1)),
            psnr_mean_db: round2(mean(&frames.iter().map(|f| f.psnr).collect::<Vec<_>>())),
            spatial_color_mean: round2(
                mean(&frames.iter().map(|f| f.spatial).collect::<Vec<_>>()) * 100.0,
            ),
            edge_struct_mean: round2(
                mean(&frames.iter().map(|f| f.edge).collect::<Vec<_>>()) * 100.0,
            ),
            bokeh_focus_mean: round2(
                mean(&frames.iter().map(|f| f.focus).collect::<Vec<_>>()) * 100.0,
            ),
            bloom_halo_mean: round2(
                mean(&frames.iter().map(|f| f.halo).collect::<Vec<_>>()) * 100.0,
            ),
            sharp_bias_mean: round3(overall_sharp_bias),
            halo_bias_mean: round3(overall_halo_bias),
            bokeh_diagnosis: format_bokeh_diagnosis(
                overall_sharp_bias,
                overall_halo_bias,
                overall_zone_bias,
            ),
            motion_map_mean: round2(overall_motion * 100.0),
            optical_flow_mean: round2(overall_flow * 100.0),
            easing_curve_corr: round2(overall_easing_corr * 100.0),
        },
        worst_windows,
        worst_bokeh_windows,
        windows,
    };

    if let Some(json_path) = opts.json.as_deref() {
        ensure_parent_dir(json_path)?;
        let text = serde_json::to_string_pretty(&report)
            .context("failed to serialize CompareReport")?;
        std::fs::write(json_path, text)
            .with_context(|| format!("failed to write report {}", json_path.display()))?;
    }

    if let Some(sheet_path) = opts.sheet.as_deref() {
        render_diff_sheet(target, candidate, &report.worst_windows, sheet_path)?;
    }

    if let Some(bokeh_path) = opts.bokeh_sheet.as_deref() {
        render_bokeh_sheet(target, candidate, &report.worst_bokeh_windows, bokeh_path)?;
    }

    Ok(report)
}

fn render_diff_sheet(
    target: &Path,
    candidate: &Path,
    worst_windows: &[WindowReport],
    out_path: &Path,
) -> Result<()> {
    ensure_parent_dir(out_path)?;
    let mut pick: Vec<&WindowReport> = worst_windows.iter().take(8).collect();
    if pick.is_empty() {
        return Ok(());
    }
    pick.sort_by(|a, b| a.mid.total_cmp(&b.mid));

    let pw = SHEET_PANEL_W;
    let ph = SHEET_PANEL_H;
    let sheet_w = pw * 3;
    let sheet_h = ph * pick.len() as u32;

    let rows: Vec<Result<(Vec<u8>, Vec<u8>, Vec<u8>)>> = pick
        .par_iter()
        .map(|w| {
            let ra = extract_scaled_frame_rgb24(target, w.mid, pw, ph)?;
            let rb = extract_scaled_frame_rgb24(candidate, w.mid, pw, ph)?;
            let mut diff = Vec::with_capacity(ra.len());
            for (pa, pb) in ra.iter().zip(&rb) {
                let d = (pa.abs_diff(*pb) as u16 * 4).min(255) as u8;
                diff.push(d);
            }
            Ok((ra, rb, diff))
        })
        .collect();

    let mut canvas = Canvas2D::new(sheet_w as f32, sheet_h as f32, 1.0);
    canvas.clear(Color::rgba(0x18, 0x18, 0x1B, 1.0));

    for (row_idx, row_res) in rows.into_iter().enumerate() {
        let (ra, rb, diff) = row_res?;
        let y = (row_idx as u32 * ph) as f32;
        if let Some(pm) = rgba_to_pixmap(pw, ph, &rgb24_to_rgba(&ra)) {
            canvas.draw_pixmap(&pm, 0.0, y, pw as f32, ph as f32, 1.0);
        }
        if let Some(pm) = rgba_to_pixmap(pw, ph, &rgb24_to_rgba(&rb)) {
            canvas.draw_pixmap(&pm, pw as f32, y, pw as f32, ph as f32, 1.0);
        }
        if let Some(pm) = rgba_to_pixmap(pw, ph, &rgb24_to_rgba(&diff)) {
            canvas.draw_pixmap(&pm, (pw * 2) as f32, y, pw as f32, ph as f32, 1.0);
        }
        let w = pick[row_idx];
        draw_badge(
            &mut canvas,
            8.0,
            y + 8.0,
            &format!("TARGET {:.1}s", w.mid),
            12.0,
        );
        draw_badge(
            &mut canvas,
            pw as f32 + 8.0,
            y + 8.0,
            &format!("CAND {:.1}%", w.score),
            12.0,
        );
        draw_badge(
            &mut canvas,
            (pw * 2) as f32 + 8.0,
            y + 8.0,
            "4x DIFF",
            12.0,
        );
    }

    let img = RgbaImage::from_raw(sheet_w, sheet_h, canvas.as_straight_rgba())
        .ok_or_else(|| anyhow!("failed to construct diff sheet image"))?;
    img.save(out_path)
        .with_context(|| format!("failed to save diff sheet {}", out_path.display()))
}

fn render_bokeh_sheet(
    target: &Path,
    candidate: &Path,
    worst_bokeh_windows: &[WindowReport],
    out_path: &Path,
) -> Result<()> {
    ensure_parent_dir(out_path)?;
    let mut pick: Vec<&WindowReport> = worst_bokeh_windows.iter().take(8).collect();
    if pick.is_empty() {
        return Ok(());
    }
    pick.sort_by(|a, b| a.mid.total_cmp(&b.mid));

    let pw = SHEET_PANEL_W;
    let ph = SHEET_PANEL_H;
    let pwu = pw as usize;
    let phu = ph as usize;
    let sheet_w = pw * 3;
    let sheet_h = ph * pick.len() as u32;

    let rows: Vec<Result<(Vec<u8>, Vec<u8>, Vec<u8>)>> = pick
        .par_iter()
        .map(|w| {
            let ra = extract_scaled_frame_rgb24(target, w.mid, pw, ph)?;
            let rb = extract_scaled_frame_rgb24(candidate, w.mid, pw, ph)?;
            let n_pix = pwu * phu;
            let gray_a = compute_luma_u8(&ra, n_pix);
            let gray_b = compute_luma_u8(&rb, n_pix);
            let opt = analyze_frame_optics(&gray_a, &gray_b, pwu, phu);

            let tw = pwu as f64 / opt.cols as f64;
            let th = phu as f64 / opt.rows as f64;
            let mut heat = vec![0u8; n_pix * 3];

            for y in 0..phu {
                let ty = ((y as f64 / th).floor() as usize).min(opt.rows - 1);
                for x in 0..pwu {
                    let tx = ((x as f64 / tw).floor() as usize).min(opt.cols - 1);
                    let bias = opt.tile_bias[ty * opt.cols + tx] as f64;
                    let base = gray_b[y * pwu + x] as f64 * 0.45;
                    let p = (y * pwu + x) * 3;
                    if bias > 0.08 {
                        let amt = ((bias - 0.08) / 0.85).min(1.0);
                        heat[p] = (base + amt * 240.0).round().min(255.0) as u8;
                        heat[p + 1] =
                            (base * (1.0 - amt * 0.65) + amt * 45.0).round().min(255.0) as u8;
                        heat[p + 2] = (base * (1.0 - amt * 0.85)).round().min(255.0) as u8;
                    } else if bias < -0.08 {
                        let amt = ((-bias - 0.08) / 0.85).min(1.0);
                        heat[p] = (base * (1.0 - amt * 0.85)).round().min(255.0) as u8;
                        heat[p + 1] = (base + amt * 215.0).round().min(255.0) as u8;
                        heat[p + 2] = (base + amt * 245.0).round().min(255.0) as u8;
                    } else {
                        let b = base.round().clamp(0.0, 255.0) as u8;
                        heat[p] = b;
                        heat[p + 1] = b;
                        heat[p + 2] = b;
                    }
                }
            }
            Ok((ra, rb, heat))
        })
        .collect();

    let mut canvas = Canvas2D::new(sheet_w as f32, sheet_h as f32, 1.0);
    canvas.clear(Color::rgba(0x18, 0x18, 0x1B, 1.0));

    for (row_idx, row_res) in rows.into_iter().enumerate() {
        let (ra, rb, heat) = row_res?;
        let y = (row_idx as u32 * ph) as f32;
        if let Some(pm) = rgba_to_pixmap(pw, ph, &rgb24_to_rgba(&ra)) {
            canvas.draw_pixmap(&pm, 0.0, y, pw as f32, ph as f32, 1.0);
        }
        if let Some(pm) = rgba_to_pixmap(pw, ph, &rgb24_to_rgba(&rb)) {
            canvas.draw_pixmap(&pm, pw as f32, y, pw as f32, ph as f32, 1.0);
        }
        if let Some(pm) = rgba_to_pixmap(pw, ph, &rgb24_to_rgba(&heat)) {
            canvas.draw_pixmap(&pm, (pw * 2) as f32, y, pw as f32, ph as f32, 1.0);
        }
        let w = pick[row_idx];
        draw_badge(
            &mut canvas,
            8.0,
            y + 8.0,
            &format!("TARGET {:.1}s", w.mid),
            12.0,
        );
        draw_badge(
            &mut canvas,
            pw as f32 + 8.0,
            y + 8.0,
            &format!("OPTICS {:.1}%", w.optics),
            12.0,
        );
        draw_badge(
            &mut canvas,
            (pw * 2) as f32 + 8.0,
            y + 8.0,
            "RED=SHARP CYAN=BLUR",
            12.0,
        );
    }

    let img = RgbaImage::from_raw(sheet_w, sheet_h, canvas.as_straight_rgba())
        .ok_or_else(|| anyhow!("failed to construct bokeh diff sheet image"))?;
    img.save(out_path)
        .with_context(|| format!("failed to save bokeh diff sheet {}", out_path.display()))
}

// ---------------------------------------------------------------------------
// Unit tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    fn make_checkerboard_rgb(w: usize, h: usize, cell: usize, shift_x: isize, shift_y: isize) -> Vec<u8> {
        let mut rgb = vec![0u8; w * h * 3];
        for y in 0..h {
            for x in 0..w {
                let sx = (x as isize - shift_x).rem_euclid(w as isize) as usize;
                let sy = (y as isize - shift_y).rem_euclid(h as isize) as usize;
                let v = if ((sx / cell) + (sy / cell)) % 2 == 0 {
                    220u8
                } else {
                    28u8
                };
                let p = (y * w + x) * 3;
                rgb[p] = v;
                rgb[p + 1] = v;
                rgb[p + 2] = v;
            }
        }
        rgb
    }

    fn box_blur_u8(src: &[u8], w: usize, h: usize, radius: isize) -> Vec<u8> {
        let mut out = vec![0u8; w * h];
        for y in 0..h {
            for x in 0..w {
                let mut sum = 0u32;
                let mut cnt = 0u32;
                for dy in -radius..=radius {
                    let ny = y as isize + dy;
                    if ny < 0 || ny >= h as isize {
                        continue;
                    }
                    for dx in -radius..=radius {
                        let nx = x as isize + dx;
                        if nx < 0 || nx >= w as isize {
                            continue;
                        }
                        sum += src[ny as usize * w + nx as usize] as u32;
                        cnt += 1;
                    }
                }
                out[y * w + x] = (sum / cnt) as u8;
            }
        }
        out
    }

    #[test]
    fn parse_frame_rate_handles_ratios_and_fallbacks() {
        assert_eq!(parse_frame_rate("60/1"), 60.0);
        assert_eq!(parse_frame_rate("30000/1001"), 29.97);
        assert_eq!(parse_frame_rate("24.5"), 24.5);
        assert_eq!(parse_frame_rate("0/0"), 30.0);
        assert_eq!(parse_frame_rate(""), 30.0);
    }

    #[test]
    fn build_ref_cuts_manifest_dedups_and_suggests_acts() {
        let meta = VideoMeta {
            source: "demo.mp4".into(),
            width: 1920,
            height: 1080,
            fps: 60.0,
            duration_sec: 12.0,
        };
        let raw_cuts = vec![-1.0, 2.0, 2.1, 2.24, 5.5, 5.6, 8.9, 11.8, 14.0];
        let manifest = build_ref_cuts_manifest(&meta, &raw_cuts, 8).unwrap();

        assert_eq!(manifest.cuts, vec![2.0, 5.5, 8.9, 11.8]);
        assert_eq!(manifest.sampled_timestamps.len(), 8);
        assert!(manifest.sampled_timestamps.windows(2).all(|w| w[0] <= w[1]));
        // Interior cuts: 2.0, 5.5, 8.9 (11.8 is within 0.75s of end).
        assert_eq!(manifest.suggested_acts.len(), 4);
        assert_eq!(manifest.suggested_acts[0].label, "Opening Hook");
        assert_eq!(manifest.suggested_acts[1].label, "Core Demo");
        assert_eq!(manifest.suggested_acts[2].label, "Feature Focus");
        assert_eq!(manifest.suggested_acts[3].label, "Climax");
        assert_eq!(manifest.suggested_acts[0].from, 0.0);
        assert_eq!(manifest.suggested_acts[3].to, 12.0);
    }

    #[test]
    fn build_ref_cuts_manifest_subsamples_and_bisects() {
        let meta = VideoMeta {
            source: "dense.mp4".into(),
            width: 1280,
            height: 720,
            fps: 30.0,
            duration_sec: 10.0,
        };
        let many_cuts: Vec<f64> = (1..20).map(|i| i as f64 * 0.5).collect();
        let m_sub = build_ref_cuts_manifest(&meta, &many_cuts, 6).unwrap();
        assert_eq!(m_sub.sampled_timestamps.len(), 6);
        assert_eq!(m_sub.suggested_acts.len(), 6);
        assert_eq!(m_sub.suggested_acts[5].label, "Outro");

        // No cuts -> 3 balanced acts fallback for duration >= 3s.
        let m_empty = build_ref_cuts_manifest(&meta, &[], 5).unwrap();
        assert_eq!(m_empty.cuts.len(), 0);
        assert_eq!(m_empty.sampled_timestamps.len(), 5);
        assert_eq!(m_empty.suggested_acts.len(), 3);
        assert_eq!(m_empty.suggested_acts[0].to, 3.333);
        assert_eq!(m_empty.suggested_acts[1].to, 6.667);
    }

    #[test]
    fn identical_frames_score_100_percent() {
        let w = 160;
        let h = 90;
        let frame = make_checkerboard_rgb(w, h, 8, 0, 0);
        let ssim = compute_ssim_rgb24(&frame, &frame, w, h);
        let psnr = compute_psnr_rgb24(&frame, &frame);
        let luma = compute_luma_f32(&frame, w * h);
        let edge = compute_edge_similarity(&luma, &luma, w, h);
        let gray = compute_luma_u8(&frame, w * h);
        let optics = analyze_frame_optics(&gray, &gray, w, h);
        let easing = compute_easing_curve_agreement(&[0.01, 0.05, 0.02], &[0.01, 0.05, 0.02]);

        assert!((ssim - 1.0).abs() < 1e-6, "ssim={ssim}");
        assert_eq!(psnr, 60.0);
        assert!((edge - 1.0).abs() < 1e-5, "edge={edge}");
        assert!((optics.focus_score - 1.0).abs() < 1e-5);
        assert!((optics.halo_score - 1.0).abs() < 1e-5);
        assert!((optics.optics_score - 1.0).abs() < 1e-5);
        assert!(optics.sharp_bias.abs() < 1e-6);
        assert!((easing - 1.0).abs() < 1e-5);

        let appearance = (0.45 * ssim + 0.30 * 1.0 + 0.25 * edge) * 100.0;
        let composite = 0.50 * appearance + 0.18 * (optics.optics_score * 100.0) + 0.32 * 100.0;
        assert!(composite > 99.9, "composite={composite}");
    }

    #[test]
    fn blurred_candidate_produces_negative_sharp_bias() {
        let w = 320;
        let h = 180;
        let sharp_rgb = make_checkerboard_rgb(w, h, 8, 0, 0);
        let sharp_gray = compute_luma_u8(&sharp_rgb, w * h);
        let blurred_gray = box_blur_u8(&sharp_gray, w, h, 2);

        let res = analyze_frame_optics(&sharp_gray, &blurred_gray, w, h);
        assert!(
            res.sharp_bias < -0.3,
            "expected strongly negative sharp_bias for blurred candidate, got {}",
            res.sharp_bias
        );
        assert!(res.focus_score < 0.8, "focus_score={}", res.focus_score);
        let diag = format_bokeh_diagnosis(res.sharp_bias, res.halo_bias, res.zone_bias);
        assert!(diag.contains("OVER-BLUR"), "diag={diag}");

        // Reversed: sharp candidate against blurred target => positive sharp_bias.
        let rev = analyze_frame_optics(&blurred_gray, &sharp_gray, w, h);
        assert!(rev.sharp_bias > 0.3, "rev.sharp_bias={}", rev.sharp_bias);
        let rev_diag = format_bokeh_diagnosis(rev.sharp_bias, rev.halo_bias, rev.zone_bias);
        assert!(rev_diag.contains("OVER-SHARP"), "rev_diag={rev_diag}");
    }

    #[test]
    fn optical_flow_recovers_known_shift() {
        let w = 160;
        let h = 90;
        // Use a non-periodic, high-contrast pattern so every 10x10 block has unique texture.
        let sample = |x: usize, y: usize| -> f32 {
            let xf = x as f32;
            let yf = y as f32;
            let v = 128.0
                + 55.0 * (xf * 0.27 + yf * 0.13).sin()
                + 45.0 * (yf * 0.31 - xf * 0.09).cos()
                + 25.0 * ((xf * 0.07) * (yf * 0.05)).sin();
            v.clamp(0.0, 255.0)
        };
        let mut prev_luma = vec![0.0_f32; w * h];
        let mut curr_luma = vec![0.0_f32; w * h];
        for y in 0..h {
            for x in 0..w {
                prev_luma[y * w + x] = sample(x, y);
                let sx = (x as isize - 3).rem_euclid(w as isize) as usize;
                let sy = (y as isize + 2).rem_euclid(h as isize) as usize;
                curr_luma[y * w + x] = sample(sx, sy);
            }
        }

        let flow =
            estimate_block_flow(&prev_luma, &curr_luma, w, h, FLOW_BLOCK_SIZE, FLOW_SEARCH_RADIUS);
        let cols = w / FLOW_BLOCK_SIZE;
        let rows = h / FLOW_BLOCK_SIZE;

        // Interior blocks must cleanly recover (+3, -2) displacement.
        let mut matched = 0usize;
        let mut checked = 0usize;
        for by in 1..(rows - 1) {
            for bx in 1..(cols - 1) {
                let idx = (by * cols + bx) * 2;
                let vx = flow[idx];
                let vy = flow[idx + 1];
                checked += 1;
                if (vx - 3.0).abs() < 0.01 && (vy + 2.0).abs() < 0.01 {
                    matched += 1;
                }
            }
        }
        assert!(checked > 0);
        assert!(
            matched * 10 >= checked * 9,
            "expected >=90% of interior blocks to match (+3, -2), got {matched}/{checked}"
        );
    }

    #[test]
    fn area_downsample_preserves_uniform_color() {
        let src = vec![42u8, 128u8, 200u8].repeat(320 * 180);
        let dst = area_downsample_rgb24(&src, 320, 180, 160, 90);
        assert_eq!(dst.len(), 160 * 90 * 3);
        for px in dst.chunks_exact(3) {
            assert_eq!(px, &[42, 128, 200]);
        }
    }

    #[test]
    fn lru_cache_evicts_least_recently_used() {
        let mut cache = LruFrameCache::new(2);
        cache.insert(1, vec![1]);
        cache.insert(2, vec![2]);
        // Touch key 1 so key 2 becomes LRU.
        assert_eq!(cache.get(1), Some(vec![1]));
        cache.insert(3, vec![3]);
        assert_eq!(cache.get(2), None);
        assert_eq!(cache.get(1), Some(vec![1]));
        assert_eq!(cache.get(3), Some(vec![3]));
    }
}
