import type { EasingName, SpringConfig } from './types.js';

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Analytical damped harmonic oscillator starting at x(0) = 0, v(0) = 0 -> target 1.
 * 100% deterministic at any real time `tSec` (60 Hz, 120 Hz, scrubbing backwards).
 */
export function solveSpring(tSec: number, cfg: SpringConfig = {}): number {
  if (tSec <= 0) return 0;
  const k = cfg.stiffness ?? 220;
  const c = cfg.damping ?? 24;
  const m = cfg.mass ?? 1;

  const w0 = Math.sqrt(k / m);
  const zeta = c / (2 * Math.sqrt(k * m));

  if (zeta < 1) {
    // Underdamped (smooth overshoot & settle)
    const wd = w0 * Math.sqrt(1 - zeta * zeta);
    const env = Math.exp(-zeta * w0 * tSec);
    const val = 1 - env * (Math.cos(wd * tSec) + ((zeta * w0) / wd) * Math.sin(wd * tSec));
    return Math.abs(1 - val) < 1e-4 && env < 1e-4 ? 1 : val;
  }
  if (Math.abs(zeta - 1) < 1e-4) {
    // Critically damped (fastest settle without overshoot)
    const env = Math.exp(-w0 * tSec);
    return 1 - env * (1 + w0 * tSec);
  }
  // Overdamped
  const sq = Math.sqrt(zeta * zeta - 1);
  const r1 = -w0 * (zeta - sq);
  const r2 = -w0 * (zeta + sq);
  const c2 = r1 / (r1 - r2);
  const c1 = 1 - c2;
  return 1 - (c1 * Math.exp(r1 * tSec) + c2 * Math.exp(r2 * tSec));
}

export const SPRING_PRESETS: Record<
  'spring' | 'springSnappy' | 'springBouncy' | 'springGentle',
  SpringConfig
> = {
  spring: { stiffness: 210, damping: 24, mass: 1 },
  springSnappy: { stiffness: 360, damping: 30, mass: 0.9 },
  springBouncy: { stiffness: 240, damping: 16, mass: 1 },
  springGentle: { stiffness: 130, damping: 22, mass: 1.1 },
};

/**
 * Evaluates a CSS cubic-bezier(x1, y1, x2, y2) easing curve via Newton-Raphson + bisection fallback.
 */
export function solveCubicBezier(u: number, x1: number, y1: number, x2: number, y2: number): number {
  const x = clamp(u, 0, 1);
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const ax = 3 * x1 - 3 * x2 + 1;
  const bx = 3 * x2 - 6 * x1;
  const cx = 3 * x1;
  const sampleX = (t: number) => ((ax * t + bx) * t + cx) * t;
  const sampleDerivX = (t: number) => (3 * ax * t + 2 * bx) * t + cx;

  let t = x;
  for (let i = 0; i < 6; i++) {
    const err = sampleX(t) - x;
    if (Math.abs(err) < 1e-5) break;
    const d = sampleDerivX(t);
    if (Math.abs(d) < 1e-6) break;
    t = clamp(t - err / d, 0, 1);
  }
  // Bisection polish if needed
  let lo = 0;
  let hi = 1;
  if (Math.abs(sampleX(t) - x) > 1e-4) {
    t = x;
    for (let i = 0; i < 12; i++) {
      const mid = (lo + hi) * 0.5;
      if (sampleX(mid) < x) lo = mid;
      else hi = mid;
      t = mid;
    }
  }
  const ay = 3 * y1 - 3 * y2 + 1;
  const by = 3 * y2 - 6 * y1;
  const cy = 3 * y1;
  return ((ay * t + by) * t + cy) * t;
}

export function applyEasing(
  u: number,
  easing: EasingName = 'easeOutCubic',
  elapsedSec?: number,
  springCfg?: SpringConfig,
  bezier?: [number, number, number, number]
): number {
  const t = clamp(u, 0, 1);
  if (bezier && bezier.length === 4) {
    return solveCubicBezier(t, bezier[0], bezier[1], bezier[2], bezier[3]);
  }
  switch (easing) {
    case 'linear':
      return t;
    case 'easeInQuad':
      return t * t;
    case 'easeOutQuad':
      return 1 - (1 - t) * (1 - t);
    case 'easeInOutQuad':
      return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    case 'easeInCubic':
      return t * t * t;
    case 'easeOutCubic': {
      const inv = 1 - t;
      return 1 - inv * inv * inv;
    }
    case 'easeInOutCubic':
      return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    case 'easeInQuart':
      return t * t * t * t;
    case 'easeOutQuart': {
      const inv = 1 - t;
      return 1 - inv * inv * inv * inv;
    }
    case 'easeInOutQuart':
      return t < 0.5 ? 8 * t * t * t * t : 1 - Math.pow(-2 * t + 2, 4) / 2;
    case 'easeInQuint':
      return t * t * t * t * t;
    case 'easeInExpo':
      return t === 0 ? 0 : Math.pow(2, 10 * t - 10);
    case 'easeOutExpo':
      return t === 1 ? 1 : 1 - Math.pow(2, -10 * t);
    case 'easeInOutExpo':
      if (t === 0 || t === 1) return t;
      return t < 0.5 ? Math.pow(2, 20 * t - 10) / 2 : (2 - Math.pow(2, -20 * t + 10)) / 2;
    case 'easeOutQuint': {
      const inv = 1 - t;
      return 1 - inv * inv * inv * inv * inv;
    }
    case 'easeInOutQuint':
      return t < 0.5 ? 16 * t * t * t * t * t : 1 - Math.pow(-2 * t + 2, 5) / 2;
    case 'easeInSine':
      return 1 - Math.cos((t * Math.PI) / 2);
    case 'easeOutSine':
      return Math.sin((t * Math.PI) / 2);
    case 'easeInOutSine':
      return -(Math.cos(Math.PI * t) - 1) / 2;
    case 'easeInBack': {
      const c1 = 1.70158;
      const c3 = c1 + 1;
      return c3 * t * t * t - c1 * t * t;
    }
    case 'easeOutBack': {
      const c1 = 1.70158;
      const c3 = c1 + 1;
      const d = t - 1;
      return 1 + c3 * d * d * d + c1 * d * d;
    }
    case 'easeInOutBack': {
      const c1 = 1.70158;
      const c2 = c1 * 1.525;
      return t < 0.5
        ? (Math.pow(2 * t, 2) * ((c2 + 1) * 2 * t - c2)) / 2
        : (Math.pow(2 * t - 2, 2) * ((c2 + 1) * (t * 2 - 2) + c2) + 2) / 2;
    }
    case 'minimumJerk':
      // Quintic minimum-jerk profile (zero velocity & acceleration at both ends)
      return t * t * t * (t * (6 * t - 15) + 10);
    case 'spring':
    case 'springSnappy':
    case 'springBouncy':
    case 'springGentle': {
      const cfg = { ...SPRING_PRESETS[easing], ...springCfg };
      // Normalize against real elapsed seconds so spring feel is invariant to keyframe span
      const sec = elapsedSec !== undefined ? elapsedSec : t * 0.85;
      return solveSpring(sec, cfg);
    }
    default:
      return t;
  }
}

export function interpolate(
  input: number,
  inRange: [number, number],
  outRange: [number, number],
  easing: EasingName = 'linear',
  springCfg?: SpringConfig
): number {
  const [i0, i1] = inRange;
  const [o0, o1] = outRange;
  if (i1 === i0) return input >= i1 ? o1 : o0;
  const raw = (input - i0) / (i1 - i0);
  if (raw <= 0) return o0;
  if (raw >= 1 && !easing.startsWith('spring')) return o1;
  const e = applyEasing(raw, easing, Math.max(0, input - i0), springCfg);
  return lerp(o0, o1, e);
}

/**
 * Quadratic arc point for human-like cursor glide between two waypoints.
 */
export function quadraticArcPoint(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  u: number,
  arcFactor = 0.08
): { x: number; y: number } {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const dist = Math.hypot(dx, dy);
  if (dist < 1e-3) return { x: x1, y: y1 };
  const bow = Math.min(44, dist * arcFactor) * (dx >= 0 ? -1 : 1);
  const nx = -dy / dist;
  const ny = dx / dist;
  const cx = (x0 + x1) * 0.5 + nx * bow;
  const cy = (y0 + y1) * 0.5 + ny * bow;
  const inv = 1 - u;
  return {
    x: inv * inv * x0 + 2 * inv * u * cx + u * u * x1,
    y: inv * inv * y0 + 2 * inv * u * cy + u * u * y1,
  };
}

/** Seeded PRNG (mulberry32) for deterministic procedural textures or particles. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Measure total length and sample a point/tangent along a polyline at progress `p` in [0, 1].
 */
export function samplePolyline(
  points: Array<[number, number]>,
  progress: number
): { x: number; y: number; angle: number; totalLength: number } {
  if (points.length === 0) return { x: 0, y: 0, angle: 0, totalLength: 0 };
  if (points.length === 1) return { x: points[0][0], y: points[0][1], angle: 0, totalLength: 0 };

  const segLengths: number[] = [];
  let totalLength = 0;
  for (let i = 1; i < points.length; i++) {
    const l = Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
    segLengths.push(l);
    totalLength += l;
  }
  if (totalLength === 0) return { x: points[0][0], y: points[0][1], angle: 0, totalLength: 0 };

  const target = clamp(progress, 0, 1) * totalLength;
  let acc = 0;
  for (let i = 0; i < segLengths.length; i++) {
    const seg = segLengths[i];
    if (acc + seg >= target || i === segLengths.length - 1) {
      const local = seg > 0 ? clamp((target - acc) / seg, 0, 1) : 1;
      const [x0, y0] = points[i];
      const [x1, y1] = points[i + 1];
      return {
        x: lerp(x0, x1, local),
        y: lerp(y0, y1, local),
        angle: Math.atan2(y1 - y0, x1 - x0),
        totalLength,
      };
    }
    acc += seg;
  }
  const last = points[points.length - 1];
  const prev = points[points.length - 2];
  return {
    x: last[0],
    y: last[1],
    angle: Math.atan2(last[1] - prev[1], last[0] - prev[0]),
    totalLength,
  };
}
