import { describe, expect, it } from 'vitest';
import { applyEasing, interpolate, mulberry32, quadraticArcPoint, samplePolyline, solveSpring } from '../src/math.js';

describe('math primitives', () => {
  it('solves damped harmonic spring deterministically and converges to 1', () => {
    expect(solveSpring(0)).toBe(0);
    expect(solveSpring(-0.5)).toBe(0);
    const mid = solveSpring(0.18);
    expect(mid).toBeGreaterThan(0.5);
    expect(solveSpring(2.0)).toBeCloseTo(1, 3);
    // Identical repeated queries are strictly deterministic
    expect(solveSpring(0.314159)).toBe(solveSpring(0.314159));
  });

  it('evaluates minimumJerk with zero-slope endpoints and midpoint symmetry', () => {
    expect(applyEasing(0, 'minimumJerk')).toBe(0);
    expect(applyEasing(0.5, 'minimumJerk')).toBeCloseTo(0.5, 6);
    expect(applyEasing(1, 'minimumJerk')).toBe(1);
  });

  it('interpolates ranges cleanly with clamping', () => {
    expect(interpolate(0, [1, 3], [10, 20])).toBe(10);
    expect(interpolate(2, [1, 3], [10, 20])).toBe(15);
    expect(interpolate(5, [1, 3], [10, 20])).toBe(20);
  });

  it('generates smooth curved arc points between cursor endpoints', () => {
    const start = quadraticArcPoint(0, 0, 200, 0, 0, 0.1);
    const mid = quadraticArcPoint(0, 0, 200, 0, 0.5, 0.1);
    const end = quadraticArcPoint(0, 0, 200, 0, 1, 0.1);
    expect(start).toEqual({ x: 0, y: 0 });
    expect(end).toEqual({ x: 200, y: 0 });
    expect(mid.x).toBeCloseTo(100, 3);
    expect(Math.abs(mid.y)).toBeGreaterThan(5);
  });

  it('samples polyline length and position accurately', () => {
    const pts: Array<[number, number]> = [
      [0, 0],
      [100, 0],
      [100, 100],
    ];
    const half = samplePolyline(pts, 0.5);
    expect(half.totalLength).toBeCloseTo(200, 4);
    expect(half.x).toBeCloseTo(100, 4);
    expect(half.y).toBeCloseTo(0, 4);
    const threeQuarters = samplePolyline(pts, 0.75);
    expect(threeQuarters.x).toBeCloseTo(100, 4);
    expect(threeQuarters.y).toBeCloseTo(50, 4);
  });

  it('produces reproducible seeded random sequences', () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });
});
