//! Deterministic audio soundtrack loading, Parseval radix-2 FFT band envelopes,
//! and sample-accurate stereo PCM slicing with 10 ms raised-cosine cut de-clicks.

use std::f64::consts::PI;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Arc;

use anyhow::{Context, Result, bail};
use rustfft::FftPlanner;
use rustfft::num_complex::Complex;

/// Configuration for soundtrack decoding and FFT envelope extraction.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct SoundtrackOptions {
    /// Linear gain multiplier (clamped to `0.0..=2.0`, default `1.0`).
    pub volume: f32,
    /// Offset in seconds into source audio corresponding to timeline `t = 0` (default `0.0`).
    pub trim_from: f64,
    /// 1D FFT envelope analysis rate in Hz (clamped to `10..=120`, default `120.0`).
    pub analysis_rate: f64,
    /// Radix-2 FFT window size (rounded up to power of 2 in `256..=4096`, default `1024`).
    pub fft_size: usize,
}

impl Default for SoundtrackOptions {
    fn default() -> Self {
        Self {
            volume: 1.0,
            trim_from: 0.0,
            analysis_rate: 120.0,
            fft_size: 1024,
        }
    }
}

/// Normalized 1D FFT energy envelopes sampled at `sample_rate` Hz.
#[derive(Debug, Clone, PartialEq)]
pub struct AudioBandEnvelopes {
    pub sample_rate: f64,
    pub rms: Vec<f32>,
    pub bass: Vec<f32>,
    pub mid: Vec<f32>,
    pub high: Vec<f32>,
}

/// Instantaneous normalized audio band levels at a timeline timestamp.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct SoundtrackBands {
    pub rms: f32,
    pub bass: f32,
    pub mid: f32,
    pub high: f32,
}

/// Sample-accurate stereo PCM slice extracted for `[from_sec, to_sec]`.
#[derive(Debug, Clone, PartialEq)]
pub struct SoundtrackSlice {
    pub left: Vec<f32>,
    pub right: Vec<f32>,
    pub sample_rate: u32,
    pub duration_sec: f64,
}

/// Shared immutable handle to a decoded soundtrack.
pub type SoundtrackHandle = Arc<Soundtrack>;

/// Decoded external audio soundtrack with deterministic FFT band envelopes and PCM slicing.
#[derive(Debug, Clone)]
pub struct Soundtrack {
    left: Vec<f32>,
    right: Vec<f32>,
    sample_rate: u32,
    source_duration_sec: f64,
    duration_sec: f64,
    volume: f32,
    trim_from: f64,
    envelopes: AudioBandEnvelopes,
    source_path: Option<PathBuf>,
}

fn normalize_fft_size(raw: usize) -> usize {
    let v = raw.clamp(256, 4096);
    let mut p = 256usize;
    while p < v && p < 4096 {
        p <<= 1;
    }
    p
}

#[inline]
fn lerp_f32(a: f32, b: f32, t: f32) -> f32 {
    a + (b - a) * t
}

/// Computes deterministic Parseval-consistent 1D FFT band envelopes (`rms`, `bass`, `mid`, `high`)
/// matching the TypeScript `analyzeAudioBands` implementation verbatim.
pub fn analyze_audio_bands(
    left: &[f32],
    right: &[f32],
    sample_rate: u32,
    opts: SoundtrackOptions,
) -> AudioBandEnvelopes {
    assert!(sample_rate > 0, "Invalid audio sample_rate: {sample_rate}");

    let total_samples = left.len().min(right.len());
    let sr = sample_rate as f64;
    let source_duration = total_samples as f64 / sr;
    let trim_from = opts.trim_from.clamp(0.0, source_duration.max(0.0));
    let duration_sec = (source_duration - trim_from).max(0.0);
    let analysis_rate = opts.analysis_rate.round().clamp(10.0, 120.0);
    let fft_size = normalize_fft_size(opts.fft_size);
    let frame_count = ((duration_sec * analysis_rate).ceil() as usize + 1).max(1);

    let mut rms_raw = vec![0.0_f32; frame_count];
    let mut bass_raw = vec![0.0_f32; frame_count];
    let mut mid_raw = vec![0.0_f32; frame_count];
    let mut high_raw = vec![0.0_f32; frame_count];

    if total_samples == 0 || duration_sec <= 0.0 {
        return AudioBandEnvelopes {
            sample_rate: analysis_rate,
            rms: rms_raw,
            bass: bass_raw,
            mid: mid_raw,
            high: high_raw,
        };
    }

    let mut hann = vec![0.0_f64; fft_size];
    let mut win_power = 0.0_f64;
    let denom = (fft_size - 1) as f64;
    for (i, w_slot) in hann.iter_mut().enumerate() {
        let w = 0.5 * (1.0 - ((2.0 * PI * i as f64) / denom).cos());
        *w_slot = w;
        win_power += w * w;
    }

    let mut planner = FftPlanner::<f32>::new();
    let fft = planner.plan_fft_forward(fft_size);
    let mut buf = vec![Complex::new(0.0_f32, 0.0_f32); fft_size];

    let bin_hz = sr / fft_size as f64;
    let half_bins = fft_size >> 1;
    let bass_start = (20.0 / bin_hz).floor().max(1.0) as usize;
    let bass_end = ((250.0 / bin_hz).ceil() as usize)
        .max(bass_start + 1)
        .min(half_bins);
    let mid_end = ((2000.0 / bin_hz).ceil() as usize)
        .max(bass_end + 1)
        .min(half_bins);
    let high_end = ((12000.0 / bin_hz).ceil() as usize)
        .max(mid_end + 1)
        .min(half_bins);
    let bin_scale = 2.0 / (fft_size as f64 * win_power);

    let half_win = (fft_size >> 1) as isize;
    let total_isize = total_samples as isize;

    let mut peak_rms = 0.0_f32;
    let mut peak_band = 0.0_f32;

    for f in 0..frame_count {
        let center = ((trim_from + f as f64 / analysis_rate) * sr).round() as isize;
        let start = center - half_win;
        let mut sum_sq = 0.0_f64;

        for (i, (slot, &w)) in buf.iter_mut().zip(hann.iter()).enumerate() {
            let idx = start + i as isize;
            let s = if idx >= 0 && idx < total_isize {
                let u = idx as usize;
                0.5 * (left[u] + right[u])
            } else {
                0.0
            };
            let clean = if s.is_finite() { s as f64 } else { 0.0 };
            sum_sq += clean * clean;
            slot.re = (clean * w) as f32;
            slot.im = 0.0;
        }

        let r_val = (sum_sq / fft_size as f64).sqrt() as f32;
        rms_raw[f] = r_val;
        if r_val > peak_rms {
            peak_rms = r_val;
        }

        fft.process(&mut buf);

        let band_rms = |lo: usize, hi: usize| -> f32 {
            if hi <= lo {
                return 0.0;
            }
            let mut pwr = 0.0_f64;
            for c in &buf[lo..hi] {
                let re = c.re as f64;
                let im = c.im as f64;
                pwr += (re * re + im * im) * bin_scale;
            }
            pwr.sqrt() as f32
        };

        let b_val = band_rms(bass_start, bass_end);
        let m_val = band_rms(bass_end, mid_end);
        let h_val = band_rms(mid_end, high_end);
        bass_raw[f] = b_val;
        mid_raw[f] = m_val;
        high_raw[f] = h_val;
        if b_val > peak_band {
            peak_band = b_val;
        }
        if m_val > peak_band {
            peak_band = m_val;
        }
        if h_val > peak_band {
            peak_band = h_val;
        }
    }

    let rms_norm = peak_rms.max(1e-3);
    let band_norm = peak_band.max(1e-3);
    for f in 0..frame_count {
        rms_raw[f] = (rms_raw[f] / rms_norm).clamp(0.0, 1.0);
        bass_raw[f] = (bass_raw[f] / band_norm).clamp(0.0, 1.0);
        mid_raw[f] = (mid_raw[f] / band_norm).clamp(0.0, 1.0);
        high_raw[f] = (high_raw[f] / band_norm).clamp(0.0, 1.0);
    }

    AudioBandEnvelopes {
        sample_rate: analysis_rate,
        rms: rms_raw,
        bass: bass_raw,
        mid: mid_raw,
        high: high_raw,
    }
}

impl Soundtrack {
    /// Builds a soundtrack from raw mono or stereo PCM samples.
    pub fn from_pcm(
        left: Vec<f32>,
        right: Option<Vec<f32>>,
        sample_rate: u32,
        opts: SoundtrackOptions,
    ) -> Self {
        assert!(sample_rate > 0, "Invalid soundtrack sample_rate: {sample_rate}");
        let right = right.unwrap_or_else(|| left.clone());
        let volume = opts.volume.clamp(0.0, 2.0);
        let source_duration_sec = left.len().min(right.len()) as f64 / sample_rate as f64;
        let trim_from = opts.trim_from.clamp(0.0, source_duration_sec.max(0.0));
        let duration_sec = (source_duration_sec - trim_from).max(0.0);
        let envelopes = analyze_audio_bands(&left, &right, sample_rate, opts);
        Self {
            left,
            right,
            sample_rate,
            source_duration_sec,
            duration_sec,
            volume,
            trim_from,
            envelopes,
            source_path: None,
        }
    }

    /// Loads an 8/16/24/32-bit integer or 32-bit float mono/stereo WAV file via `hound`.
    pub fn from_wav_file(path: impl AsRef<Path>, opts: SoundtrackOptions) -> Result<Self> {
        let path_ref = path.as_ref();
        let mut reader = hound::WavReader::open(path_ref)
            .with_context(|| format!("failed to open WAV file {}", path_ref.display()))?;
        let spec = reader.spec();
        let channels = spec.channels as usize;
        if channels == 0 {
            bail!("WAV file {} has 0 channels", path_ref.display());
        }
        let sample_rate = spec.sample_rate;
        if sample_rate == 0 {
            bail!("WAV file {} has sample rate 0", path_ref.display());
        }

        let mut left = Vec::new();
        let mut right = Vec::new();

        match spec.sample_format {
            hound::SampleFormat::Float => {
                if spec.bits_per_sample != 32 {
                    bail!(
                        "unsupported float WAV bit depth {} in {}",
                        spec.bits_per_sample,
                        path_ref.display()
                    );
                }
                let mut iter = reader.samples::<f32>();
                while let Some(first) = iter.next() {
                    let l = first?;
                    let r = if channels > 1 {
                        iter.next().transpose()?.unwrap_or(l)
                    } else {
                        l
                    };
                    for _ in 2..channels {
                        let _ = iter.next().transpose()?;
                    }
                    left.push(if l.is_finite() { l } else { 0.0 });
                    right.push(if r.is_finite() { r } else { 0.0 });
                }
            }
            hound::SampleFormat::Int => {
                let bits = spec.bits_per_sample;
                if !matches!(bits, 8 | 16 | 24 | 32) {
                    bail!(
                        "unsupported integer WAV bit depth {bits} in {}",
                        path_ref.display()
                    );
                }
                let scale = (1_i64 << (bits - 1)) as f32;
                let mut iter = reader.samples::<i32>();
                while let Some(first) = iter.next() {
                    let l = first? as f32 / scale;
                    let r = if channels > 1 {
                        match iter.next() {
                            Some(v) => v? as f32 / scale,
                            None => l,
                        }
                    } else {
                        l
                    };
                    for _ in 2..channels {
                        let _ = iter.next().transpose()?;
                    }
                    left.push(l);
                    right.push(r);
                }
            }
        }

        let right_opt = if channels > 1 { Some(right) } else { None };
        let mut track = Self::from_pcm(left, right_opt, sample_rate, opts);
        track.source_path = Some(path_ref.to_path_buf());
        Ok(track)
    }

    /// Loads a soundtrack from disk: uses `hound` fast-path for `.wav` and falls back to
    /// `ffmpeg` (`-f f32le -ac 2 -ar 48000 -`) for `.mp3`, `.aac`, `.m4a`, `.ogg`, `.flac`, etc.
    pub fn from_file(path: impl AsRef<Path>, opts: SoundtrackOptions) -> Result<Self> {
        let path_ref = path.as_ref();
        let is_wav = path_ref
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|e| e.eq_ignore_ascii_case("wav"));

        if is_wav {
            return Self::from_wav_file(path_ref, opts);
        }

        let output = Command::new("ffmpeg")
            .args(["-v", "error", "-i"])
            .arg(path_ref)
            .args(["-f", "f32le", "-ac", "2", "-ar", "48000", "-"])
            .output()
            .with_context(|| format!("failed to spawn ffmpeg for {}", path_ref.display()))?;

        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            bail!(
                "ffmpeg failed decoding {} ({}): {}",
                path_ref.display(),
                output.status,
                stderr.trim()
            );
        }

        let bytes = &output.stdout;
        let frame_bytes = 8usize; // stereo f32le
        let frame_count = bytes.len() / frame_bytes;
        let mut left = Vec::with_capacity(frame_count);
        let mut right = Vec::with_capacity(frame_count);
        for chunk in bytes.chunks_exact(frame_bytes) {
            let l = f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]);
            let r = f32::from_le_bytes([chunk[4], chunk[5], chunk[6], chunk[7]]);
            left.push(if l.is_finite() { l } else { 0.0 });
            right.push(if r.is_finite() { r } else { 0.0 });
        }

        let mut track = Self::from_pcm(left, Some(right), 48_000, opts);
        track.source_path = Some(path_ref.to_path_buf());
        Ok(track)
    }

    /// Trimmed timeline duration in seconds.
    #[inline]
    pub fn duration_sec(&self) -> f64 {
        self.duration_sec
    }

    /// Untrimmed source audio duration in seconds.
    #[inline]
    pub fn source_duration_sec(&self) -> f64 {
        self.source_duration_sec
    }

    /// Audio sample rate in Hz.
    #[inline]
    pub fn sample_rate(&self) -> u32 {
        self.sample_rate
    }

    /// Clamped linear gain multiplier (`0.0..=2.0`).
    #[inline]
    pub fn volume(&self) -> f32 {
        self.volume
    }

    /// Offset in seconds into the source audio mapped to `t = 0`.
    #[inline]
    pub fn trim_from(&self) -> f64 {
        self.trim_from
    }

    /// Original source path if loaded from disk.
    #[inline]
    pub fn source_path(&self) -> Option<&Path> {
        self.source_path.as_deref()
    }

    /// Left channel PCM samples.
    #[inline]
    pub fn left(&self) -> &[f32] {
        &self.left
    }

    /// Right channel PCM samples.
    #[inline]
    pub fn right(&self) -> &[f32] {
        &self.right
    }

    /// Precomputed normalized FFT envelopes.
    #[inline]
    pub fn envelopes(&self) -> &AudioBandEnvelopes {
        &self.envelopes
    }

    fn sample(&self, arr: &[f32], t_sec: f64) -> f32 {
        if arr.is_empty() || !t_sec.is_finite() || t_sec < 0.0 || t_sec > self.duration_sec {
            return 0.0;
        }
        let max_idx = (arr.len() - 1) as f64;
        let pos = (t_sec * self.envelopes.sample_rate).clamp(0.0, max_idx);
        let i0 = pos.floor() as usize;
        let i1 = (i0 + 1).min(arr.len() - 1);
        lerp_f32(arr[i0], arr[i1], (pos - i0 as f64) as f32)
    }

    /// Normalized overall RMS level at `t_sec` (`0.0..=1.0`).
    #[inline]
    pub fn rms(&self, t_sec: f64) -> f32 {
        self.sample(&self.envelopes.rms, t_sec)
    }

    /// Normalized bass (20–250 Hz) level at `t_sec` (`0.0..=1.0`).
    #[inline]
    pub fn bass(&self, t_sec: f64) -> f32 {
        self.sample(&self.envelopes.bass, t_sec)
    }

    /// Normalized mid (250–2000 Hz) level at `t_sec` (`0.0..=1.0`).
    #[inline]
    pub fn mid(&self, t_sec: f64) -> f32 {
        self.sample(&self.envelopes.mid, t_sec)
    }

    /// Normalized high (2000–12000 Hz) level at `t_sec` (`0.0..=1.0`).
    #[inline]
    pub fn high(&self, t_sec: f64) -> f32 {
        self.sample(&self.envelopes.high, t_sec)
    }

    /// All normalized audio bands at `t_sec`.
    #[inline]
    pub fn bands(&self, t_sec: f64) -> SoundtrackBands {
        SoundtrackBands {
            rms: self.rms(t_sec),
            bass: self.bass(t_sec),
            mid: self.mid(t_sec),
            high: self.high(t_sec),
        }
    }

    /// Alias for [`Self::bands`].
    #[inline]
    pub fn bands_at(&self, t_sec: f64) -> SoundtrackBands {
        self.bands(t_sec)
    }

    /// Extracts a sample-accurate stereo PCM slice for `[from_sec, to_sec]` (scene timeline seconds),
    /// honoring `trim_from`, `volume`, and 10 ms raised-cosine cut-boundary de-clicks.
    pub fn slice_pcm(&self, from_sec: f64, to_sec: f64) -> SoundtrackSlice {
        let safe_from = from_sec.max(0.0);
        let safe_to = to_sec.max(safe_from);
        let duration_sec = safe_to - safe_from;
        let sr = self.sample_rate as f64;
        let sample_count = ((duration_sec * sr).round() as usize).max(1);
        let mut out_l = vec![0.0_f32; sample_count];
        let mut out_r = vec![0.0_f32; sample_count];
        let src_start = ((self.trim_from + safe_from) * sr).round() as isize;
        let total_src = self.left.len().min(self.right.len()) as isize;

        for i in 0..sample_count {
            let idx = src_start + i as isize;
            if idx >= 0 && idx < total_src {
                let u = idx as usize;
                let l = self.left[u] * self.volume;
                let r = self.right[u] * self.volume;
                out_l[i] = if l.is_finite() { l.clamp(-1.0, 1.0) } else { 0.0 };
                out_r[i] = if r.is_finite() { r.clamp(-1.0, 1.0) } else { 0.0 };
            }
        }

        let fade_samples = ((sr * 0.01).round() as usize).min(sample_count / 4);
        if src_start > 0 && fade_samples > 0 {
            out_l[0] = 0.0;
            out_r[0] = 0.0;
            for k in 1..fade_samples {
                let f = (0.5 - 0.5 * ((PI * k as f64) / fade_samples as f64).cos()) as f32;
                out_l[k] *= f;
                out_r[k] *= f;
            }
        }
        if (src_start + sample_count as isize) < total_src && fade_samples > 0 {
            let last = sample_count - 1;
            out_l[last] = 0.0;
            out_r[last] = 0.0;
            for rem in 1..fade_samples {
                let idx = last - rem;
                let f = (0.5 - 0.5 * ((PI * rem as f64) / fade_samples as f64).cos()) as f32;
                out_l[idx] *= f;
                out_r[idx] *= f;
            }
        }

        SoundtrackSlice {
            left: out_l,
            right: out_r,
            sample_rate: self.sample_rate,
            duration_sec,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sine_wave(freq_hz: f64, sample_rate: u32, duration_sec: f64, amp: f32) -> Vec<f32> {
        let n = (duration_sec * sample_rate as f64).round() as usize;
        (0..n)
            .map(|i| ((2.0 * PI * freq_hz * i as f64) / sample_rate as f64).sin() as f32 * amp)
            .collect()
    }

    #[test]
    fn fft_separates_bass_mid_high_bands() {
        let sr = 48_000;
        let opts = SoundtrackOptions::default();

        let bass_track = Soundtrack::from_pcm(sine_wave(80.0, sr, 0.5, 0.8), None, sr, opts);
        let b = bass_track.bands(0.25);
        assert!(b.bass > 0.8, "expected dominant bass, got {b:?}");
        assert!(b.mid < 0.1, "expected minimal mid bleed, got {b:?}");
        assert!(b.high < 0.1, "expected minimal high bleed, got {b:?}");
        assert!(b.rms > 0.8, "expected high rms, got {b:?}");

        let mid_track = Soundtrack::from_pcm(sine_wave(1000.0, sr, 0.5, 0.8), None, sr, opts);
        let m = mid_track.bands(0.25);
        assert!(m.mid > 0.8, "expected dominant mid, got {m:?}");
        assert!(m.bass < 0.1, "expected minimal bass bleed, got {m:?}");
        assert!(m.high < 0.1, "expected minimal high bleed, got {m:?}");

        let high_track = Soundtrack::from_pcm(sine_wave(6000.0, sr, 0.5, 0.8), None, sr, opts);
        let h = high_track.bands(0.25);
        assert!(h.high > 0.8, "expected dominant high, got {h:?}");
        assert!(h.bass < 0.1, "expected minimal bass bleed, got {h:?}");
        assert!(h.mid < 0.1, "expected minimal mid bleed, got {h:?}");
    }

    #[test]
    fn out_of_range_and_trim_behave_deterministically() {
        let sr = 48_000;
        let pcm = sine_wave(120.0, sr, 1.0, 0.5);
        let track = Soundtrack::from_pcm(
            pcm,
            None,
            sr,
            SoundtrackOptions {
                trim_from: 0.4,
                ..Default::default()
            },
        );
        assert!((track.duration_sec() - 0.6).abs() < 1e-6);
        assert_eq!(track.rms(-0.1), 0.0);
        assert_eq!(track.rms(0.61), 0.0);
        assert!(track.rms(0.3) > 0.5);
    }

    #[test]
    fn slice_pcm_applies_raised_cosine_declicks_and_volume() {
        let sr = 48_000;
        let pcm = vec![0.5_f32; sr as usize]; // 1 second DC
        let track = Soundtrack::from_pcm(
            pcm,
            None,
            sr,
            SoundtrackOptions {
                volume: 1.5,
                ..Default::default()
            },
        );
        let slice = track.slice_pcm(0.2, 0.5);
        assert_eq!(slice.left.len(), 14_400);
        assert_eq!(slice.left[0], 0.0);
        assert_eq!(slice.left[slice.left.len() - 1], 0.0);
        assert!((slice.left[7_200] - 0.75).abs() < 1e-6);
        // Full slice from 0 to end has no cut fades
        let full = track.slice_pcm(0.0, 1.0);
        assert!((full.left[0] - 0.75).abs() < 1e-6);
        assert!((full.left[full.left.len() - 1] - 0.75).abs() < 1e-6);
    }

    #[test]
    fn wav_roundtrip_int_and_float_formats() {
        let dir = std::env::temp_dir().join(format!("bebou_motion_wav_test_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let src = sine_wave(440.0, 48_000, 0.25, 0.75);

        for (name, spec, is_float) in [
            (
                "i16_stereo.wav",
                hound::WavSpec {
                    channels: 2,
                    sample_rate: 48_000,
                    bits_per_sample: 16,
                    sample_format: hound::SampleFormat::Int,
                },
                false,
            ),
            (
                "i24_mono.wav",
                hound::WavSpec {
                    channels: 1,
                    sample_rate: 48_000,
                    bits_per_sample: 24,
                    sample_format: hound::SampleFormat::Int,
                },
                false,
            ),
            (
                "i32_mono.wav",
                hound::WavSpec {
                    channels: 1,
                    sample_rate: 48_000,
                    bits_per_sample: 32,
                    sample_format: hound::SampleFormat::Int,
                },
                false,
            ),
            (
                "f32_stereo.wav",
                hound::WavSpec {
                    channels: 2,
                    sample_rate: 48_000,
                    bits_per_sample: 32,
                    sample_format: hound::SampleFormat::Float,
                },
                true,
            ),
        ] {
            let path = dir.join(name);
            let mut writer = hound::WavWriter::create(&path, spec).unwrap();
            for &s in &src {
                for ch in 0..spec.channels {
                    let v = if ch == 1 { -s } else { s };
                    if is_float {
                        writer.write_sample(v).unwrap();
                    } else if spec.bits_per_sample == 16 {
                        writer.write_sample((v * 32767.0) as i16).unwrap();
                    } else if spec.bits_per_sample == 24 {
                        writer.write_sample((v * 8_388_607.0) as i32).unwrap();
                    } else {
                        writer.write_sample((v * 2_147_483_520.0) as i32).unwrap();
                    }
                }
            }
            writer.finalize().unwrap();

            let loaded = Soundtrack::from_file(&path, SoundtrackOptions::default()).unwrap();
            assert_eq!(loaded.source_path(), Some(path.as_path()));
            assert_eq!(loaded.left().len(), src.len());
            assert_eq!(loaded.sample_rate(), 48_000);
            let max_err = src
                .iter()
                .zip(loaded.left().iter())
                .map(|(a, b)| (a - b).abs())
                .fold(0.0_f32, f32::max);
            assert!(max_err < 1e-3, "{name} max_err={max_err}");
        }

        // 8-bit int mono WAV
        let p8 = dir.join("i8_mono.wav");
        let spec8 = hound::WavSpec {
            channels: 1,
            sample_rate: 48_000,
            bits_per_sample: 8,
            sample_format: hound::SampleFormat::Int,
        };
        let mut w8 = hound::WavWriter::create(&p8, spec8).unwrap();
        for &s in &src {
            w8.write_sample((s * 127.0).round() as i8).unwrap();
        }
        w8.finalize().unwrap();
        let l8 = Soundtrack::from_wav_file(&p8, SoundtrackOptions::default()).unwrap();
        assert_eq!(l8.left().len(), src.len());
        let max_err8 = src
            .iter()
            .zip(l8.left().iter())
            .map(|(a, b)| (a - b).abs())
            .fold(0.0_f32, f32::max);
        assert!(max_err8 < 0.02, "i8 max_err={max_err8}");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn silence_never_produces_nan() {
        let track = Soundtrack::from_pcm(vec![0.0; 4800], None, 48_000, SoundtrackOptions::default());
        let b = track.bands(0.05);
        assert_eq!(b, SoundtrackBands::default());
        let empty = Soundtrack::from_pcm(Vec::new(), None, 48_000, SoundtrackOptions::default());
        assert_eq!(empty.rms(0.0), 0.0);
        assert_eq!(empty.duration_sec(), 0.0);
    }
}
