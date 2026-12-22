import { describe, expect, it } from 'vitest';
import {
  analyzeAudioBands,
  createSoundtrackFromPcm,
  loadSoundtrack,
  sliceSoundtrackPcm,
} from '../src/soundtrack.js';

function makeSine(freqHz: number, durationSec: number, sampleRate = 48000, amp = 0.8): Float32Array {
  const n = Math.round(durationSec * sampleRate);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = amp * Math.sin((2 * Math.PI * freqHz * i) / sampleRate);
  }
  return out;
}

describe('external soundtrack FFT band analysis & PCM slicing', () => {
  it('isolates bass (100 Hz), mid (1 kHz), and high (6 kHz) bands deterministically', () => {
    const bassTrack = createSoundtrackFromPcm(makeSine(100, 1.5), null, 48000);
    expect(bassTrack.bass(0.75)).toBeGreaterThan(0.85);
    expect(bassTrack.mid(0.75)).toBeLessThan(0.05);
    expect(bassTrack.high(0.75)).toBeLessThan(0.02);
    expect(bassTrack.rms(0.75)).toBeGreaterThan(0.85);

    const midTrack = createSoundtrackFromPcm(makeSine(1000, 1.5), null, 48000);
    expect(midTrack.mid(0.75)).toBeGreaterThan(0.85);
    expect(midTrack.bass(0.75)).toBeLessThan(0.05);
    expect(midTrack.high(0.75)).toBeLessThan(0.05);

    const highTrack = createSoundtrackFromPcm(makeSine(6000, 1.5), null, 48000);
    expect(highTrack.high(0.75)).toBeGreaterThan(0.85);
    expect(highTrack.bass(0.75)).toBeLessThan(0.02);
    expect(highTrack.mid(0.75)).toBeLessThan(0.05);
  });

  it('returns exact zeros on silence and out-of-range timestamps with bit-exact seek determinism', () => {
    const silent = createSoundtrackFromPcm(new Float32Array(48000), null, 48000);
    expect(silent.bands(0.5)).toEqual({ rms: 0, bass: 0, mid: 0, high: 0 });

    const tone = createSoundtrackFromPcm(makeSine(140, 2.0), null, 48000);
    expect(tone.rms(-0.5)).toBe(0);
    expect(tone.bass(2.5)).toBe(0);

    const a = tone.bands(0.73);
    void tone.bands(1.85);
    void tone.bands(0.12);
    const b = tone.bands(0.73);
    expect(b).toEqual(a);
  });

  it('honors trimFrom, volume, and 10 ms raised-cosine cut de-clicks in slicePcm', async () => {
    const sr = 48000;
    const pcm = new Float32Array(sr * 3);
    // Place a 120 Hz burst exclusively between 1.5s and 2.5s
    for (let i = Math.round(1.5 * sr); i < Math.round(2.5 * sr); i++) {
      pcm[i] = 0.8 * Math.sin((2 * Math.PI * 120 * i) / sr);
    }

    const track = await loadSoundtrack({ left: pcm, sampleRate: sr }, { trimFrom: 1.0, volume: 0.5 });
    expect(track.durationSec).toBeCloseTo(2.0, 4);
    // Burst starts at source 1.5s -> timeline 0.5s
    expect(track.bass(0.1)).toBeLessThan(0.02);
    expect(track.bass(1.0)).toBeGreaterThan(0.85);

    const slice = sliceSoundtrackPcm(track, 0.7, 1.3);
    expect(slice.left.length).toBe(Math.round(0.6 * sr));
    expect(slice.right.length).toBe(slice.left.length);
    // Mid-track cut boundaries are de-clicked to exact 0
    expect(slice.left[0]).toBe(0);
    expect(slice.left[slice.left.length - 1]).toBe(0);
    // Volume scaling applied cleanly (0.8 * 0.5 = 0.4 peak)
    let peak = 0;
    for (let i = 0; i < slice.left.length; i++) {
      if (Math.abs(slice.left[i]) > peak) peak = Math.abs(slice.left[i]);
    }
    expect(peak).toBeCloseTo(0.4, 2);

    // analyzeAudioBands works standalone
    const env = analyzeAudioBands(pcm, pcm, sr, { trimFrom: 1.0, analysisRate: 60 });
    expect(env.sampleRate).toBe(60);
    expect(env.durationSec).toBeCloseTo(2.0, 4);
  });
});
