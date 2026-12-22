import { createAllAction, createAtAction, type Action } from './reactive.js';

export interface BeatGridOptions {
  /** Beat 0 timestamp offset in seconds (default 0) */
  offset?: number;
  /** Number of beats per musical bar (default 4) */
  beatsPerBar?: number;
}

export interface BeatRange {
  start: number;
  end: number;
  duration: number;
}

export interface BeatPulseOptions {
  /** Exponential decay constant controlling pulse sharpness (default 6) */
  decay?: number;
  /** Beat subdivisions per beat (1 = quarter notes, 2 = eighth notes, default 1) */
  subdivisions?: number;
}

export type BeatSequenceItem = Action | ((t: number, dur: number, index: number) => Action);

/**
 * Deterministic musical beat grid for frame-exact BPM choreography,
 * hard-cut sequencing, and analytical beat-pulse envelopes.
 */
export class BeatGrid {
  public readonly bpm: number;
  public readonly offset: number;
  public readonly beatsPerBar: number;
  public readonly secPerBeat: number;
  public readonly secPerBar: number;

  constructor(bpm: number, opts: BeatGridOptions = {}) {
    if (!Number.isFinite(bpm) || bpm <= 0) {
      throw new RangeError(`BeatGrid requires a positive finite BPM (received ${String(bpm)}).`);
    }
    const offset = opts.offset ?? 0;
    if (!Number.isFinite(offset)) {
      throw new RangeError(`BeatGrid offset must be a finite number (received ${String(offset)}).`);
    }
    const beatsPerBar = opts.beatsPerBar ?? 4;
    if (!Number.isFinite(beatsPerBar) || beatsPerBar <= 0) {
      throw new RangeError(
        `BeatGrid beatsPerBar must be a positive finite number (received ${String(beatsPerBar)}).`
      );
    }

    this.bpm = bpm;
    this.offset = offset;
    this.beatsPerBar = beatsPerBar;
    this.secPerBeat = 60 / bpm;
    this.secPerBar = this.secPerBeat * beatsPerBar;
  }

  /** Converts a beat index (supports fractional beats such as `2.5`) into seconds. */
  at(beat: number): number {
    return this.offset + beat * this.secPerBeat;
  }

  /** Converts a beat span into a non-negative duration in seconds. */
  dur(beats: number): number {
    return Math.max(0, beats) * this.secPerBeat;
  }

  /** Converts a 0-based musical bar index and optional sub-beat offset into seconds. */
  bar(barIndex: number, subBeat = 0): number {
    return this.at(barIndex * this.beatsPerBar + subBeat);
  }

  /** Returns start, end, and duration in seconds for `[startBeat, endBeat]`. */
  range(startBeat: number, endBeat: number): BeatRange {
    const start = this.at(startBeat);
    const end = this.at(endBeat);
    return {
      start,
      end,
      duration: Math.max(0, end - start),
    };
  }

  /** Schedules one or more actions at exact beat `beat`. */
  on(beat: number, ...actions: Action[]): Action {
    return createAtAction(this.at(beat), actions);
  }

  /**
   * Schedules a sequence of actions or action factories spaced evenly by `stepBeats`,
   * starting at `startBeat`.
   */
  sequence(startBeat: number, stepBeats: number, items: BeatSequenceItem[]): Action {
    const stepDur = this.dur(stepBeats);
    const scheduled: Action[] = [];
    for (let i = 0; i < items.length; i++) {
      const beat = startBeat + i * stepBeats;
      const t = this.at(beat);
      const item = items[i];
      const action = typeof item === 'function' ? item(t, stepDur, i) : item;
      scheduled.push(createAtAction(t, [action]));
    }
    return createAllAction(scheduled);
  }

  /**
   * Deterministic `[0..1]` exponential pulse peaking at `1.0` on every beat/subdivision.
   * Returns `0` for `t < offset`.
   */
  pulse(t: number, opts: BeatPulseOptions = {}): number {
    if (!Number.isFinite(t) || t < this.offset) return 0;
    const decay = opts.decay ?? 6;
    const subdivisions = Math.max(1, opts.subdivisions ?? 1);
    const subDur = this.secPerBeat / subdivisions;
    const rawPhase = ((t - this.offset) / subDur) % 1;
    let phase = rawPhase < 0 ? rawPhase + 1 : rawPhase;
    // Snap near-boundary floating-point drift (e.g. 0.9999999999999996) back to exact beat 0
    if (phase > 1 - 1e-9 || phase < 1e-12) {
      phase = 0;
    }
    return Math.exp(-decay * phase);
  }
}

export function createBeatGrid(bpm: number, opts?: BeatGridOptions): BeatGrid {
  return new BeatGrid(bpm, opts);
}
