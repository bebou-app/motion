//! Deterministic musical beat grid for BPM-synced choreography and pulse envelopes.

use crate::reactive::{Action, action_all, action_at};
use crate::units::Tween;

/// Musical timing grid converting BPM beat/bar indices into exact timestamps in seconds.
#[derive(Copy, Clone, Debug, PartialEq)]
pub struct BeatGrid {
    pub bpm: f64,
    pub offset: f64,
    pub beats_per_bar: f64,
    pub sec_per_beat: f64,
    pub sec_per_bar: f64,
}

impl BeatGrid {
    /// Creates a beat grid with `offset = 0.0` and `beats_per_bar = 4.0`.
    pub fn new(bpm: f64) -> Self {
        assert!(
            bpm.is_finite() && bpm > 0.0,
            "BeatGrid requires a positive finite BPM (received {bpm})"
        );
        let sec_per_beat = 60.0 / bpm;
        let beats_per_bar = 4.0;
        Self {
            bpm,
            offset: 0.0,
            beats_per_bar,
            sec_per_beat,
            sec_per_bar: sec_per_beat * beats_per_bar,
        }
    }

    pub fn with_offset(mut self, offset: f64) -> Self {
        assert!(
            offset.is_finite(),
            "BeatGrid offset must be a finite number (received {offset})"
        );
        self.offset = offset;
        self
    }

    pub fn with_beats_per_bar(mut self, beats_per_bar: f64) -> Self {
        assert!(
            beats_per_bar.is_finite() && beats_per_bar > 0.0,
            "BeatGrid beats_per_bar must be a positive finite number (received {beats_per_bar})"
        );
        self.beats_per_bar = beats_per_bar;
        self.sec_per_bar = self.sec_per_beat * beats_per_bar;
        self
    }

    /// Converts a beat index (fractional beats supported) into seconds.
    #[inline]
    pub fn at(&self, beat: f64) -> f64 {
        self.offset + beat * self.sec_per_beat
    }

    /// Converts a beat span into a non-negative duration in seconds.
    #[inline]
    pub fn dur(&self, beats: f64) -> f64 {
        beats.max(0.0) * self.sec_per_beat
    }

    /// Converts a beat span into a [`Tween`] with default `OutCubic` easing.
    #[inline]
    pub fn dur_tween(&self, beats: f64) -> Tween {
        Tween::dur(self.dur(beats))
    }

    /// Converts a 0-based musical bar index and optional sub-beat offset into seconds.
    #[inline]
    pub fn bar(&self, bar_idx: f64, sub_beat: f64) -> f64 {
        self.at(bar_idx * self.beats_per_bar + sub_beat)
    }

    /// Returns `(start, end, duration)` in seconds for `[start, end]`.
    #[inline]
    pub fn range(&self, start: f64, end: f64) -> (f64, f64, f64) {
        let s = self.at(start);
        let e = self.at(end);
        (s, e, (e - s).max(0.0))
    }

    /// Schedules an action at exact beat `beat`.
    #[inline]
    pub fn on(&self, beat: f64, action: Action) -> Action {
        action_at(self.at(beat), vec![action])
    }

    /// Schedules multiple actions concurrently at exact beat `beat`.
    #[inline]
    pub fn on_all(&self, beat: f64, actions: Vec<Action>) -> Action {
        action_at(self.at(beat), actions)
    }

    /// Schedules `count` actions produced by `f(t, step_dur, index)` spaced by `step_beats`.
    pub fn sequence<F>(&self, start_beat: f64, step_beats: f64, count: usize, mut f: F) -> Action
    where
        F: FnMut(f64, f64, usize) -> Action,
    {
        let step_dur = self.dur(step_beats);
        let mut scheduled = Vec::with_capacity(count);
        for i in 0..count {
            let t = self.at(start_beat + i as f64 * step_beats);
            let action = f(t, step_dur, i);
            scheduled.push(action_at(t, vec![action]));
        }
        action_all(scheduled)
    }

    /// Deterministic `[0..1]` exponential pulse peaking at `1.0` on every beat/subdivision.
    /// Returns `0.0` for `t < offset`.
    pub fn pulse(&self, t: f64, decay: f64, subdivisions: f64) -> f64 {
        if !t.is_finite() || t < self.offset {
            return 0.0;
        }
        let sub = subdivisions.max(1.0);
        let sub_dur = self.sec_per_beat / sub;
        let raw_phase = ((t - self.offset) / sub_dur) % 1.0;
        let mut phase = if raw_phase < 0.0 {
            raw_phase + 1.0
        } else {
            raw_phase
        };
        // Snap near-boundary floating-point drift (e.g. 0.9999999999999996) back to beat 0.
        if phase > 1.0 - 1e-9 || phase < 1e-12 {
            phase = 0.0;
        }
        (-decay * phase).exp()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::reactive::{Prop, compile_act};

    fn approx(a: f64, b: f64, eps: f64) -> bool {
        (a - b).abs() < eps
    }

    #[test]
    fn beat_grid_timing_and_bars() {
        let g = BeatGrid::new(120.0).with_offset(0.25).with_beats_per_bar(3.0);
        assert!(approx(g.sec_per_beat, 0.5, 1e-12));
        assert!(approx(g.sec_per_bar, 1.5, 1e-12));
        assert!(approx(g.at(0.0), 0.25, 1e-12));
        assert!(approx(g.at(2.5), 1.5, 1e-12));
        assert!(approx(g.dur(2.0), 1.0, 1e-12));
        assert_eq!(g.dur_tween(2.0).duration, Some(1.0));
        assert!(approx(g.bar(2.0, 1.0), 3.75, 1e-12));
        let (s, e, d) = g.range(1.0, 5.0);
        assert!(approx(s, 0.75, 1e-12));
        assert!(approx(e, 2.75, 1e-12));
        assert!(approx(d, 2.0, 1e-12));
    }

    #[test]
    fn pulse_boundary_snap_and_offset() {
        let g = BeatGrid::new(128.0).with_offset(0.5);
        assert_eq!(g.pulse(0.49, 6.0, 1.0), 0.0);
        assert_eq!(g.pulse(0.5, 6.0, 1.0), 1.0);
        // Simulate floating-point drift just shy of beat 1.
        let near_beat = g.at(1.0) - 1e-11;
        assert_eq!(g.pulse(near_beat, 6.0, 1.0), 1.0);
        // Eighth-note subdivision peaks at half-beat.
        assert!(approx(g.pulse(g.at(0.5), 6.0, 2.0), 1.0, 1e-9));
        // Quarter-note midpoint decays cleanly.
        assert!(approx(g.pulse(g.at(0.5), 6.0, 1.0), (-3.0_f64).exp(), 1e-9));
    }

    #[test]
    fn beat_grid_sequence_scheduling() {
        let g = BeatGrid::new(120.0);
        let p = Prop::new(0.0_f64);
        compile_act(
            |a| {
                a.run(g.sequence(0.0, 1.0, 4, |_t, _dur, idx| {
                    p.snap((idx + 1) as f64 * 10.0)
                }));
            },
            0.0,
        );
        assert!(approx(p.at(0.0), 10.0, 1e-9));
        assert!(approx(p.at(0.5), 20.0, 1e-9));
        assert!(approx(p.at(1.0), 30.0, 1e-9));
        assert!(approx(p.at(1.5), 40.0, 1e-9));
    }
}
