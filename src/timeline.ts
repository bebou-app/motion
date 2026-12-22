import { applyEasing, clamp, lerp } from './math.js';
import type {
  Animatable,
  CameraKeyframe,
  CameraState,
  CursorWaypoint,
  Keyframe,
  MotionScene,
} from './types.js';

export function evalAnimatable(prop: Animatable<number> | undefined, t: number, fallback = 0): number {
  if (prop === undefined) return fallback;
  if (typeof prop === 'number') return prop;
  if (prop.length === 0) return fallback;
  if (prop.length === 1) return prop[0].value;

  if (t <= prop[0].t) return prop[0].value;

  // Find active segment [k0, k1]
  for (let i = 0; i < prop.length - 1; i++) {
    const k0 = prop[i];
    const k1 = prop[i + 1];
    if (t <= k1.t) {
      const span = k1.t - k0.t;
      if (span <= 0) return k1.value;
      const u = (t - k0.t) / span;
      const easing = k1.easing ?? 'easeOutCubic';
      const e = applyEasing(u, easing, t - k0.t, k1.spring, k1.bezier);
      return lerp(k0.value, k1.value, e);
    }
  }

  // Past last keyframe: if last segment was a spring, allow natural settling tail
  const last = prop[prop.length - 1];
  const prev = prop[prop.length - 2];
  const easing = last.easing ?? 'easeOutCubic';
  if (easing.startsWith('spring')) {
    const elapsed = t - prev.t;
    const e = applyEasing(1, easing, elapsed, last.spring);
    return lerp(prev.value, last.value, e);
  }
  return last.value;
}

interface RawCameraPose {
  x: number;
  y: number;
  zoom: number;
  rotate: number;
  tiltX: number;
  tiltY: number;
  focusBlur: number;
  dof: number;
  focusX: number;
  focusY: number;
  focusDistance: number;
  aperture: number;
}

function fromKeyframe(k: CameraKeyframe): RawCameraPose {
  return {
    x: k.x,
    y: k.y,
    zoom: k.zoom,
    rotate: k.rotate ?? 0,
    tiltX: k.tiltX ?? 0,
    tiltY: k.tiltY ?? 0,
    focusBlur: k.focusBlur ?? 0,
    dof: k.dof ?? 0,
    focusX: k.focusX ?? 0.5,
    focusY: k.focusY ?? 0.5,
    focusDistance: k.focusDistance ?? 0,
    aperture: clamp(k.aperture ?? 0, 0, 1.5),
  };
}

function lerpCameraPose(a: RawCameraPose, b: RawCameraPose, e: number): RawCameraPose {
  return {
    x: lerp(a.x, b.x, e),
    y: lerp(a.y, b.y, e),
    zoom: lerp(a.zoom, b.zoom, e),
    rotate: lerp(a.rotate, b.rotate, e),
    tiltX: lerp(a.tiltX, b.tiltX, e),
    tiltY: lerp(a.tiltY, b.tiltY, e),
    focusBlur: lerp(a.focusBlur, b.focusBlur, e),
    dof: lerp(a.dof, b.dof, e),
    focusX: lerp(a.focusX, b.focusX, e),
    focusY: lerp(a.focusY, b.focusY, e),
    focusDistance: lerp(a.focusDistance, b.focusDistance, e),
    aperture: clamp(lerp(a.aperture, b.aperture, e), 0, 1.5),
  };
}

function evalCameraRaw(
  keyframes: CameraKeyframe[] | undefined,
  t: number,
  defaultX: number,
  defaultY: number
): RawCameraPose {
  if (!keyframes || keyframes.length === 0) {
    return {
      x: defaultX,
      y: defaultY,
      zoom: 1,
      rotate: 0,
      tiltX: 0,
      tiltY: 0,
      focusBlur: 0,
      dof: 0,
      focusX: 0.5,
      focusY: 0.5,
      focusDistance: 0,
      aperture: 0,
    };
  }
  if (keyframes.length === 1 || t <= keyframes[0].t) {
    return fromKeyframe(keyframes[0]);
  }

  for (let i = 0; i < keyframes.length - 1; i++) {
    const k0 = keyframes[i];
    const k1 = keyframes[i + 1];
    if (t <= k1.t) {
      const span = k1.t - k0.t;
      if (span <= 0) return fromKeyframe(k1);
      const u = (t - k0.t) / span;
      const easing = k1.easing ?? 'spring';
      const e = applyEasing(u, easing, t - k0.t, k1.spring, k1.bezier);
      return lerpCameraPose(fromKeyframe(k0), fromKeyframe(k1), e);
    }
  }

  const last = keyframes[keyframes.length - 1];
  const prev = keyframes[keyframes.length - 2];
  const easing = last.easing ?? 'spring';
  if (easing.startsWith('spring')) {
    const e = applyEasing(1, easing, t - prev.t, last.spring);
    return lerpCameraPose(fromKeyframe(prev), fromKeyframe(last), e);
  }
  return fromKeyframe(last);
}

/**
 * Evaluates camera pose, 3D perspective tilt, optical DoF, and instantaneous velocity
 * used by the WebGPU optical post-processing pipeline.
 */
export function evalCamera(scene: MotionScene, t: number): CameraState {
  const cx = scene.width * 0.5;
  const cy = scene.height * 0.5;
  const cur = evalCameraRaw(scene.camera, t, cx, cy);
  const dt = 1 / Math.max(60, scene.fps * 2);
  const prev = evalCameraRaw(scene.camera, Math.max(0, t - dt), cx, cy);
  const invDt = t > 0 ? 1 / Math.min(t, dt) : 0;

  return {
    ...cur,
    vx: (cur.x - prev.x) * invDt,
    vy: (cur.y - prev.y) * invDt,
    vZoom: (cur.zoom - prev.zoom) * invDt,
    vRotate: (cur.rotate - prev.rotate) * invDt,
  };
}

export interface EvaluatedCursor {
  x: number;
  y: number;
  vx: number;
  vy: number;
  pressed: boolean;
  dragging: boolean;
  /** Seconds elapsed since the most recent click, or null if none recently */
  clickAge: number | null;
  clickX: number;
  clickY: number;
}

/**
 * Asymmetric cubic Bézier point with organic wrist sweep (snappier launch, silky settle).
 */
function organicCursorArc(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  u: number,
  arcFactor: number
): { x: number; y: number } {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const dist = Math.hypot(dx, dy);
  if (dist < 1e-3) return { x: x1, y: y1 };
  const nx = -dy / dist;
  const ny = dx / dist;
  const side = dx >= 0 ? -1 : 1;
  const bow = Math.min(76, dist * arcFactor) * side;
  // Asymmetric control points create a natural S/wrist curve rather than a rigid straight line
  const c1x = x0 + dx * 0.24 + nx * bow * 1.15;
  const c1y = y0 + dy * 0.24 + ny * bow * 1.15;
  const c2x = x0 + dx * 0.78 + nx * bow * 0.45;
  const c2y = y0 + dy * 0.78 + ny * bow * 0.45;
  const inv = 1 - u;
  const inv2 = inv * inv;
  const u2 = u * u;
  return {
    x: inv2 * inv * x0 + 3 * inv2 * u * c1x + 3 * inv * u2 * c2x + u2 * u * x1,
    y: inv2 * inv * y0 + 3 * inv2 * u * c1y + 3 * inv * u2 * c2y + u2 * u * y1,
  };
}

export function evalCursor(waypoints: CursorWaypoint[], t: number): EvaluatedCursor {
  if (waypoints.length === 0) {
    return {
      x: -100,
      y: -100,
      vx: 0,
      vy: 0,
      pressed: false,
      dragging: false,
      clickAge: null,
      clickX: 0,
      clickY: 0,
    };
  }

  const samplePos = (time: number): { x: number; y: number } => {
    if (time <= waypoints[0].t) return { x: waypoints[0].x, y: waypoints[0].y };
    for (let i = 0; i < waypoints.length - 1; i++) {
      const a = waypoints[i];
      const b = waypoints[i + 1];
      if (time <= b.t) {
        const span = b.t - a.t;
        if (span <= 0) return { x: b.x, y: b.y };
        const raw = (time - a.t) / span;
        const u = b.easing
          ? applyEasing(raw, b.easing)
          : b.drag
            ? applyEasing(raw, 'easeInOutCubic')
            : applyEasing(raw, 'easeOutQuint');
        const arc = b.arc !== undefined ? Math.max(0, b.arc) : b.drag ? 0.08 : 0.19;
        if (arc <= 1e-4) {
          return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u };
        }
        return organicCursorArc(a.x, a.y, b.x, b.y, u, arc);
      }
    }
    const last = waypoints[waypoints.length - 1];
    return { x: last.x, y: last.y };
  };

  const pos = samplePos(t);
  const dt = 0.008;
  const prevPos = samplePos(Math.max(0, t - dt));
  const vx = t > 0 ? (pos.x - prevPos.x) / Math.min(t, dt) : 0;
  const vy = t > 0 ? (pos.y - prevPos.y) / Math.min(t, dt) : 0;

  let pressed = false;
  let dragging = false;
  let clickAge: number | null = null;
  let clickX = pos.x;
  let clickY = pos.y;

  for (let i = 0; i < waypoints.length; i++) {
    const wp = waypoints[i];
    if (wp.click) {
      const age = t - wp.t;
      if (age >= -0.04 && age <= 0.11) pressed = true;
      if (age >= 0 && age <= 0.6) {
        if (clickAge === null || age < clickAge) {
          clickAge = age;
          clickX = wp.x;
          clickY = wp.y;
        }
      }
    }
    if (wp.drag && i > 0) {
      const prevWp = waypoints[i - 1];
      if (t >= prevWp.t && t <= wp.t) {
        pressed = true;
        dragging = true;
      }
    }
  }

  return { x: pos.x, y: pos.y, vx, vy, pressed, dragging, clickAge, clickX, clickY };
}

/**
 * Helper to create concise 2-keyframe spring transitions for agents/scripts.
 */
export function springTo(
  fromT: number,
  fromVal: number,
  toVal: number,
  opts: {
    duration?: number;
    easing?: Keyframe['easing'];
    spring?: Keyframe['spring'];
  } = {}
): Keyframe<number>[] {
  return [
    { t: fromT, value: fromVal },
    {
      t: fromT + (opts.duration ?? 0.65),
      value: toVal,
      easing: opts.easing ?? 'spring',
      spring: opts.spring,
    },
  ];
}

export interface SceneTimeRange {
  fromSec: number;
  toSec: number;
  durationSec: number;
  isSliced: boolean;
}

/**
 * Validates, clamps, and normalizes an optional `[from, to]` seconds slice against `duration`.
 */
export function resolveSceneTimeRange(
  duration: number,
  from?: number,
  to?: number
): SceneTimeRange {
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new Error(`Invalid scene duration: expected a finite positive number, got ${duration}.`);
  }
  if (from !== undefined && !Number.isFinite(from)) {
    throw new Error(`Invalid time range: "from" (${from}) must be a finite number.`);
  }
  if (to !== undefined && !Number.isFinite(to)) {
    throw new Error(`Invalid time range: "to" (${to}) must be a finite number.`);
  }

  const rawFrom = from ?? 0;
  const rawTo = to ?? duration;
  const fromSec = clamp(rawFrom, 0, duration) || 0;
  const toSec = clamp(rawTo, 0, duration) || 0;

  if (toSec <= fromSec) {
    throw new Error(
      `Invalid time range: clamped "to" (${toSec}s) must be greater than "from" (${fromSec}s).`
    );
  }

  return {
    fromSec,
    toSec,
    durationSec: toSec - fromSec,
    isSliced: fromSec > 0 || toSec < duration,
  };
}
