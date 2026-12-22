import { clamp, lerp } from './math.js';

export interface SoundtrackPcmInput {
  left: Float32Array;
  right?: Float32Array;
  sampleRate: number;
}

export type SoundtrackSource =
  | string
  | URL
  | Blob
  | ArrayBuffer
  | Uint8Array
  | AudioBuffer
  | SoundtrackPcmInput;

export interface SoundtrackOptions {
  /** Linear gain multiplier (0..2, default 1.0) */
  volume?: number;
  /** Offset in seconds into source audio corresponding to timeline t = 0 (>= 0, default 0) */
  trimFrom?: number;
  /** 1D FFT envelope analysis rate in Hz (default 120; 60 or 120 recommended) */
  analysisRate?: number;
  /** Alias for analysisRate */
  analysisFps?: number;
  /** Radix-2 FFT window size (default 1024; power of 2 in [256, 4096]) */
  fftSize?: number;
}

export interface AudioBandEnvelopes {
  readonly sampleRate: number;
  readonly durationSec: number;
  readonly rms: Float32Array;
  readonly bass: Float32Array;
  readonly mid: Float32Array;
  readonly high: Float32Array;
}

export interface SoundtrackBands {
  rms: number;
  bass: number;
  mid: number;
  high: number;
}

export interface SoundtrackSlice {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  durationSec: number;
}

export interface AudioBandReader {
  rms(t: number): number;
  bass(t: number): number;
  mid(t: number): number;
  high(t: number): number;
  bands(t: number): SoundtrackBands;
  bandsAt(t: number): SoundtrackBands;
}

export interface SoundtrackHandle extends AudioBandReader {
  readonly source: SoundtrackSource;
  readonly options: SoundtrackOptions;
  readonly loaded: boolean;
  readonly track: Soundtrack | null;
  readonly ready: Promise<Soundtrack>;
}

/** In-place radix-2 Cooley-Tukey FFT on real/imag buffers of power-of-2 length. */
function fftRadix2(re: Float32Array, im: Float32Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    while (j & bit) {
      j ^= bit;
      bit >>= 1;
    }
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const ang = (-2 * Math.PI) / len;
    const wCos = Math.cos(ang);
    const wSin = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let curCos = 1;
      let curSin = 0;
      for (let j = 0; j < half; j++) {
        const u = i + j;
        const v = u + half;
        const tRe = re[v] * curCos - im[v] * curSin;
        const tIm = re[v] * curSin + im[v] * curCos;
        re[v] = re[u] - tRe;
        im[v] = im[u] - tIm;
        re[u] += tRe;
        im[u] += tIm;
        const nextCos = curCos * wCos - curSin * wSin;
        curSin = curCos * wSin + curSin * wCos;
        curCos = nextCos;
      }
    }
  }
}

function normalizeFftSize(raw?: number): number {
  const v = clamp(Math.round(raw ?? 1024), 256, 4096);
  let p = 256;
  while (p < v && p < 4096) p <<= 1;
  return p;
}

/**
 * Computes deterministic Parseval-consistent 1D FFT band envelopes (`rms`, `bass`, `mid`, `high`)
 * at `analysisRate` Hz (default 120 Hz). Pure function of PCM samples.
 */
export function analyzeAudioBands(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number,
  options: { trimFrom?: number; analysisRate?: number; fftSize?: number } = {}
): AudioBandEnvelopes {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
    throw new Error(`Invalid audio sampleRate: ${sampleRate}`);
  }
  const totalSamples = Math.min(left.length, right.length);
  const sourceDuration = totalSamples / sampleRate;
  const trimFrom = clamp(options.trimFrom ?? 0, 0, Math.max(0, sourceDuration));
  const durationSec = Math.max(0, sourceDuration - trimFrom);
  const analysisRate = clamp(Math.round(options.analysisRate ?? 120), 10, 120);
  const fftSize = normalizeFftSize(options.fftSize);
  const frameCount = Math.max(1, Math.ceil(durationSec * analysisRate) + 1);

  const rmsRaw = new Float32Array(frameCount);
  const bassRaw = new Float32Array(frameCount);
  const midRaw = new Float32Array(frameCount);
  const highRaw = new Float32Array(frameCount);

  if (totalSamples === 0 || durationSec <= 0) {
    return { sampleRate: analysisRate, durationSec, rms: rmsRaw, bass: bassRaw, mid: midRaw, high: highRaw };
  }

  const hann = new Float32Array(fftSize);
  let winPower = 0;
  for (let i = 0; i < fftSize; i++) {
    const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (fftSize - 1)));
    hann[i] = w;
    winPower += w * w;
  }

  const re = new Float32Array(fftSize);
  const im = new Float32Array(fftSize);
  const binHz = sampleRate / fftSize;
  const halfBins = fftSize >> 1;
  const bassStart = Math.max(1, Math.floor(20 / binHz));
  const bassEnd = Math.min(halfBins, Math.max(bassStart + 1, Math.ceil(250 / binHz)));
  const midEnd = Math.min(halfBins, Math.max(bassEnd + 1, Math.ceil(2000 / binHz)));
  const highEnd = Math.min(halfBins, Math.max(midEnd + 1, Math.ceil(12000 / binHz)));
  const binScale = 2 / (fftSize * winPower);

  let peakRms = 0;
  let peakBand = 0;

  for (let f = 0; f < frameCount; f++) {
    const center = Math.round((trimFrom + f / analysisRate) * sampleRate);
    const start = center - (fftSize >> 1);
    let sumSq = 0;
    for (let i = 0; i < fftSize; i++) {
      const idx = start + i;
      const s = idx >= 0 && idx < totalSamples ? 0.5 * (left[idx] + right[idx]) : 0;
      const clean = Number.isFinite(s) ? s : 0;
      sumSq += clean * clean;
      re[i] = clean * hann[i];
      im[i] = 0;
    }

    const rVal = Math.sqrt(sumSq / fftSize);
    rmsRaw[f] = rVal;
    if (rVal > peakRms) peakRms = rVal;

    fftRadix2(re, im);

    const bandRms = (lo: number, hi: number): number => {
      if (hi <= lo) return 0;
      let pwr = 0;
      for (let b = lo; b < hi; b++) {
        pwr += (re[b] * re[b] + im[b] * im[b]) * binScale;
      }
      return Math.sqrt(pwr);
    };

    const bVal = bandRms(bassStart, bassEnd);
    const mVal = bandRms(bassEnd, midEnd);
    const hVal = bandRms(midEnd, highEnd);
    bassRaw[f] = bVal;
    midRaw[f] = mVal;
    highRaw[f] = hVal;
    if (bVal > peakBand) peakBand = bVal;
    if (mVal > peakBand) peakBand = mVal;
    if (hVal > peakBand) peakBand = hVal;
  }

  const rmsNorm = Math.max(peakRms, 1e-3);
  const bandNorm = Math.max(peakBand, 1e-3);
  for (let f = 0; f < frameCount; f++) {
    rmsRaw[f] = clamp(rmsRaw[f] / rmsNorm, 0, 1);
    bassRaw[f] = clamp(bassRaw[f] / bandNorm, 0, 1);
    midRaw[f] = clamp(midRaw[f] / bandNorm, 0, 1);
    highRaw[f] = clamp(highRaw[f] / bandNorm, 0, 1);
  }

  return { sampleRate: analysisRate, durationSec, rms: rmsRaw, bass: bassRaw, mid: midRaw, high: highRaw };
}

/**
 * Extracts a sample-accurate stereo PCM slice for `[fromSec, toSec]` (scene timeline seconds),
 * honoring `trimFrom`, `volume`, and 10 ms raised-cosine cut-boundary de-clicks.
 */
export function sliceSoundtrackPcm(
  track: Pick<Soundtrack, 'left' | 'right' | 'sampleRate' | 'volume' | 'trimFrom'>,
  fromSec: number,
  toSec: number
): SoundtrackSlice {
  const safeFrom = Math.max(0, fromSec);
  const safeTo = Math.max(safeFrom, toSec);
  const durationSec = safeTo - safeFrom;
  const sampleCount = Math.max(1, Math.round(durationSec * track.sampleRate));
  const outL = new Float32Array(sampleCount);
  const outR = new Float32Array(sampleCount);
  const srcStart = Math.round((track.trimFrom + safeFrom) * track.sampleRate);
  const totalSrc = Math.min(track.left.length, track.right.length);

  for (let i = 0; i < sampleCount; i++) {
    const idx = srcStart + i;
    if (idx >= 0 && idx < totalSrc) {
      const l = track.left[idx] * track.volume;
      const r = track.right[idx] * track.volume;
      outL[i] = Number.isFinite(l) ? clamp(l, -1, 1) : 0;
      outR[i] = Number.isFinite(r) ? clamp(r, -1, 1) : 0;
    }
  }

  const fadeSamples = Math.min(Math.round(track.sampleRate * 0.01), Math.floor(sampleCount * 0.25));
  if (srcStart > 0 && fadeSamples > 0) {
    outL[0] = 0;
    outR[0] = 0;
    for (let k = 1; k < fadeSamples; k++) {
      const f = 0.5 - 0.5 * Math.cos((Math.PI * k) / fadeSamples);
      outL[k] *= f;
      outR[k] *= f;
    }
  }
  if (srcStart + sampleCount < totalSrc && fadeSamples > 0) {
    const last = sampleCount - 1;
    outL[last] = 0;
    outR[last] = 0;
    for (let rem = 1; rem < fadeSamples; rem++) {
      const idx = last - rem;
      const f = 0.5 - 0.5 * Math.cos((Math.PI * rem) / fadeSamples);
      outL[idx] *= f;
      outR[idx] *= f;
    }
  }

  return { left: outL, right: outR, sampleRate: track.sampleRate, durationSec };
}

/**
 * External audio soundtrack with deterministic 1D FFT band envelopes (`rms`, `bass`, `mid`, `high`)
 * and sample-accurate `[from, to]` PCM slicing for WebCodecs/Mediabunny AAC muxing.
 */
export class Soundtrack implements AudioBandReader {
  public readonly left: Float32Array;
  public readonly right: Float32Array;
  public readonly sampleRate: number;
  public readonly sourceDurationSec: number;
  public readonly durationSec: number;
  public readonly volume: number;
  public readonly trimFrom: number;
  public readonly envelopes: AudioBandEnvelopes;

  constructor(pcm: SoundtrackPcmInput, opts: SoundtrackOptions = {}) {
    if (!Number.isFinite(pcm.sampleRate) || pcm.sampleRate <= 0) {
      throw new Error(`Invalid soundtrack sampleRate: ${pcm.sampleRate}`);
    }
    this.left = pcm.left;
    this.right = pcm.right ?? pcm.left;
    this.sampleRate = pcm.sampleRate;
    this.volume = clamp(opts.volume ?? 1.0, 0, 2);
    this.sourceDurationSec = Math.min(this.left.length, this.right.length) / pcm.sampleRate;
    this.trimFrom = clamp(opts.trimFrom ?? 0, 0, Math.max(0, this.sourceDurationSec));
    this.durationSec = Math.max(0, this.sourceDurationSec - this.trimFrom);
    this.envelopes = analyzeAudioBands(this.left, this.right, this.sampleRate, {
      trimFrom: this.trimFrom,
      analysisRate: opts.analysisRate ?? opts.analysisFps ?? 120,
      fftSize: opts.fftSize,
    });
  }

  private sample(arr: Float32Array, tSec: number): number {
    if (arr.length === 0 || !Number.isFinite(tSec) || tSec < 0 || tSec > this.durationSec) {
      return 0;
    }
    const pos = clamp(tSec * this.envelopes.sampleRate, 0, arr.length - 1);
    const i0 = Math.floor(pos);
    const i1 = Math.min(arr.length - 1, i0 + 1);
    return lerp(arr[i0], arr[i1], pos - i0);
  }

  rms(tSec: number): number {
    return this.sample(this.envelopes.rms, tSec);
  }

  bass(tSec: number): number {
    return this.sample(this.envelopes.bass, tSec);
  }

  mid(tSec: number): number {
    return this.sample(this.envelopes.mid, tSec);
  }

  high(tSec: number): number {
    return this.sample(this.envelopes.high, tSec);
  }

  bands(tSec: number): SoundtrackBands {
    return {
      rms: this.rms(tSec),
      bass: this.bass(tSec),
      mid: this.mid(tSec),
      high: this.high(tSec),
    };
  }

  bandsAt(tSec: number): SoundtrackBands {
    return this.bands(tSec);
  }

  slicePcm(fromSec = 0, toSec = this.durationSec): SoundtrackSlice {
    return sliceSoundtrackPcm(this, fromSec, toSec);
  }
}

export function createSoundtrackFromPcm(
  left: Float32Array,
  right: Float32Array | null,
  sampleRate: number,
  opts: SoundtrackOptions = {}
): Soundtrack {
  return new Soundtrack({ left, right: right ?? undefined, sampleRate }, opts);
}

function isPcmInput(src: SoundtrackSource): src is SoundtrackPcmInput {
  return (
    typeof src === 'object' &&
    src !== null &&
    'left' in src &&
    src.left instanceof Float32Array &&
    'sampleRate' in src
  );
}

function isAudioBufferLike(src: SoundtrackSource): src is AudioBuffer {
  return (
    typeof src === 'object' &&
    src !== null &&
    typeof (src as AudioBuffer).getChannelData === 'function' &&
    typeof (src as AudioBuffer).sampleRate === 'number'
  );
}

/**
 * Loads & decodes an external `.mp3` / `.wav` / `.aac` / `.ogg` soundtrack (or wraps raw PCM / AudioBuffer).
 */
export async function loadSoundtrack(
  source: SoundtrackSource,
  opts: SoundtrackOptions = {}
): Promise<Soundtrack> {
  if (isPcmInput(source)) {
    return new Soundtrack(source, opts);
  }
  if (isAudioBufferLike(source)) {
    const left = new Float32Array(source.getChannelData(0));
    const right =
      source.numberOfChannels > 1 ? new Float32Array(source.getChannelData(1)) : new Float32Array(left);
    return new Soundtrack({ left, right, sampleRate: source.sampleRate }, opts);
  }

  let raw: ArrayBuffer;
  if (typeof source === 'string' || source instanceof URL) {
    const resp = await fetch(String(source));
    if (!resp.ok) {
      throw new Error(`Failed to fetch soundtrack "${String(source)}": HTTP ${resp.status}`);
    }
    raw = await resp.arrayBuffer();
  } else if (source instanceof ArrayBuffer) {
    raw = source.slice(0);
  } else if (source instanceof Uint8Array) {
    raw = source.buffer.slice(source.byteOffset, source.byteOffset + source.byteLength) as ArrayBuffer;
  } else {
    raw = await source.arrayBuffer();
  }

  const g = globalThis as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
    OfflineAudioContext?: typeof OfflineAudioContext;
  };
  let decoded: AudioBuffer;
  if (g.OfflineAudioContext) {
    const ctx = new g.OfflineAudioContext(2, 1, 48000);
    decoded = await ctx.decodeAudioData(raw);
  } else if (g.AudioContext ?? g.webkitAudioContext) {
    const Ctor = (g.AudioContext ?? g.webkitAudioContext)!;
    const ctx = new Ctor();
    try {
      decoded = await ctx.decodeAudioData(raw);
    } finally {
      void ctx.close().catch(() => {});
    }
  } else {
    throw new Error('WebAudio AudioContext is unavailable in this environment.');
  }

  const left = new Float32Array(decoded.getChannelData(0));
  const right =
    decoded.numberOfChannels > 1 ? new Float32Array(decoded.getChannelData(1)) : new Float32Array(left);
  return new Soundtrack({ left, right, sampleRate: decoded.sampleRate }, opts);
}

export const decodeSoundtrack = loadSoundtrack;

/** Creates a synchronous handle for `stage.soundtrack(...)` that resolves asynchronously if needed. */
export function createSoundtrackHandle(
  source: SoundtrackSource,
  options: SoundtrackOptions = {}
): SoundtrackHandle {
  const hasOptionOverrides =
    options.volume !== undefined ||
    options.trimFrom !== undefined ||
    options.analysisRate !== undefined ||
    options.analysisFps !== undefined ||
    options.fftSize !== undefined;
  let track: Soundtrack | null =
    source instanceof Soundtrack && !hasOptionOverrides
      ? source
      : isPcmInput(source)
        ? new Soundtrack(source, options)
        : isAudioBufferLike(source)
          ? new Soundtrack(
              {
                left: new Float32Array(source.getChannelData(0)),
                right:
                  source.numberOfChannels > 1
                    ? new Float32Array(source.getChannelData(1))
                    : undefined,
                sampleRate: source.sampleRate,
              },
              options
            )
          : null;

  const ready = track
    ? Promise.resolve(track)
    : loadSoundtrack(source, options).then((t) => {
        track = t;
        return t;
      });

  return {
    source,
    options,
    get loaded() {
      return track !== null;
    },
    get track() {
      return track;
    },
    ready,
    rms: (t) => track?.rms(t) ?? 0,
    bass: (t) => track?.bass(t) ?? 0,
    mid: (t) => track?.mid(t) ?? 0,
    high: (t) => track?.high(t) ?? 0,
    bands: (t) => track?.bands(t) ?? { rms: 0, bass: 0, mid: 0, high: 0 },
    bandsAt: (t) => track?.bandsAt(t) ?? { rms: 0, bass: 0, mid: 0, high: 0 },
  };
}
