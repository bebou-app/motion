import {
  DEFAULT_CAMERA_BOKEH,
  resolveCameraBokeh,
  type CameraBokehOptions,
  type ResolvedCameraBokeh,
} from './bokeh.js';
import { applyEasing, clamp, lerp, solveSpring, SPRING_PRESETS } from './math.js';
import {
  createDeferredAction,
  Prop,
  resolveEaseDuration,
  type Action,
  type EaseSpec,
  type TweenOptions,
  type Vec3,
} from './reactive.js';
import {
  createVec3Proxy,
  mat4Multiply,
  mat4TransformPoint,
  Node3D,
  unpackVec3,
  type Mat4,
  type Vec3PropProxy,
} from './stage.js';
import type { EasingName, SpringConfig } from './types.js';

export interface CameraFlyToTarget {
  x?: number;
  y?: number;
  z?: number;
  position?: Vec3;
  lookAt?: Vec3 | Node3D;
  fov?: number;
  roll?: number;
  focusDistance?: number;
  aperture?: number;
  shutterAngle?: number;
}

export interface ProjectedPoint {
  x: number;
  y: number;
  depth: number;
  ndcZ: number;
  visible: boolean;
}

export interface OrbitOptions extends TweenOptions {
  /** Azimuth angle in degrees (delta when relative !== false, else absolute) */
  yaw: number;
  /** Elevation angle in degrees, clamped to [-85, 85] */
  pitch?: number;
  /** Orbit radius from target (defaults to current distance) */
  distance?: number;
  /** Default true: adds yaw/pitch to current spherical coordinates */
  relative?: boolean;
}

export interface FlyThroughOptions extends TweenOptions {
  /** Distance past portal center along portal normal (default 240) */
  overshoot?: number;
  /** Settled camera distance in front of nextTarget (default 900) */
  exitDistance?: number;
}

export interface CameraShakeOptions {
  /** Shake intensity 0..1 (scales quadratically as trauma^2) */
  trauma: number;
  /** Exponential decay rate per second (default 3.5) */
  decay?: number;
  /** Deterministic seed (default 1) */
  seed?: number;
  /** Timeline start time in seconds (default 0) */
  start?: number;
  /** Maximum translational offset in world units (default 24) */
  maxOffsetPx?: number;
  /** Maximum roll offset in degrees (default 2.5) */
  maxRollDeg?: number;
}

function normalize3(x: number, y: number, z: number): [number, number, number] {
  const len = Math.hypot(x, y, z);
  if (len < 1e-6) return [0, 0, -1];
  return [x / len, y / len, z / len];
}

function cross3(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number
): [number, number, number] {
  return [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
}

/** Right-handed lookAt view matrix (column-major, +Y up, camera looks down -Z). */
export function mat4LookAt(
  eye: [number, number, number],
  target: [number, number, number],
  up: [number, number, number]
): Mat4 {
  const fx = target[0] - eye[0];
  const fy = target[1] - eye[1];
  const fz = target[2] - eye[2];
  const [fwdX, fwdY, fwdZ] = normalize3(fx, fy, fz);
  const zx = -fwdX;
  const zy = -fwdY;
  const zz = -fwdZ;

  let [rx, ry, rz] = cross3(up[0], up[1], up[2], zx, zy, zz);
  if (Math.hypot(rx, ry, rz) < 1e-5) {
    // Up vector collinear with forward — fall back cleanly
    const altUp: [number, number, number] = Math.abs(zy) > 0.9 ? [0, 0, -1] : [0, 1, 0];
    [rx, ry, rz] = cross3(altUp[0], altUp[1], altUp[2], zx, zy, zz);
  }
  [rx, ry, rz] = normalize3(rx, ry, rz);
  const [ux, uy, uz] = cross3(zx, zy, zz, rx, ry, rz);

  const m = new Float32Array(16);
  m[0] = rx;
  m[1] = ux;
  m[2] = zx;
  m[3] = 0;

  m[4] = ry;
  m[5] = uy;
  m[6] = zy;
  m[7] = 0;

  m[8] = rz;
  m[9] = uz;
  m[10] = zz;
  m[11] = 0;

  m[12] = -(rx * eye[0] + ry * eye[1] + rz * eye[2]);
  m[13] = -(ux * eye[0] + uy * eye[1] + uz * eye[2]);
  m[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
  m[15] = 1;
  return m;
}

/** Right-handed WebGPU perspective projection matrix (clip-space Z in [0, 1]). */
export function mat4PerspectiveWebGPU(
  fovDeg: number,
  aspect: number,
  near: number,
  far: number
): Mat4 {
  const safeAspect = Math.max(0.1, Number.isFinite(aspect) ? aspect : 16 / 9);
  const safeNear = Math.max(0.1, near);
  const safeFar = Math.max(safeNear + 1, far);
  const f = 1 / Math.tan((clamp(fovDeg, 5, 160) * Math.PI) / 360);
  const nf = 1 / (safeNear - safeFar);

  const m = new Float32Array(16);
  m[0] = f / safeAspect;
  m[5] = f;
  m[10] = safeFar * nf;
  m[11] = -1;
  m[14] = safeFar * safeNear * nf;
  m[15] = 0;
  return m;
}

function mat4ViewRollAndOffset(rollDeg: number, ox: number, oy: number): Mat4 {
  const rad = (rollDeg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const m = new Float32Array(16);
  m[0] = c;
  m[1] = s;
  m[4] = -s;
  m[5] = c;
  m[10] = 1;
  m[12] = ox;
  m[13] = oy;
  m[15] = 1;
  return m;
}

function evalEaseScalar(u: number, elapsed: number, ease?: EaseSpec): number {
  if (!ease) return applyEasing(u, 'easeInOutCubic', elapsed);
  if (typeof ease === 'object' && !Array.isArray(ease) && ease.kind === 'spring') {
    return solveSpring(elapsed, ease);
  }
  if (Array.isArray(ease)) {
    return applyEasing(u, 'linear', elapsed, undefined, ease);
  }
  if (typeof ease === 'string' && ease.startsWith('spring')) {
    const preset: SpringConfig =
      SPRING_PRESETS[ease as keyof typeof SPRING_PRESETS] ?? SPRING_PRESETS.spring;
    return solveSpring(elapsed, preset);
  }
  return applyEasing(u, ease as EasingName, elapsed);
}

/**
 * True 3D spatial camera with reactive `Prop<T>` pose, WebGPU `[0, 1]` `mat4` projection,
 * spherical `orbitAround`, `flyThrough`, auto-tracking `focusOn`, and deterministic `shake`.
 */
export class Camera3D {
  public readonly x = new Prop<number>(0, 'number');
  public readonly y = new Prop<number>(0, 'number');
  public readonly z = new Prop<number>(1000, 'number');
  public readonly targetX = new Prop<number>(0, 'number');
  public readonly targetY = new Prop<number>(0, 'number');
  public readonly targetZ = new Prop<number>(0, 'number');
  public readonly fov = new Prop<number>(45, 'number');
  public readonly roll = new Prop<number>(0, 'number');
  public readonly focusDistance = new Prop<number>(1000, 'number');
  public readonly aperture = new Prop<number>(0, 'number');
  public readonly bokehCurvature = new Prop<number>(DEFAULT_CAMERA_BOKEH.bladeCurvature, 'number');
  public readonly shutterAngle = new Prop<number>(180, 'number');

  public readonly position: Vec3PropProxy;
  public readonly target: Vec3PropProxy;

  public up: [number, number, number] = [0, 1, 0];
  public near = 10;
  public far = 12000;
  /** Physical cinema-lens bokeh optics config (active whenever `aperture > 0`). */
  public bokeh: ResolvedCameraBokeh = { ...DEFAULT_CAMERA_BOKEH };

  private focusTarget: Node3D | Vec3 | null = null;
  private shakeSpec: Required<CameraShakeOptions> | null = null;

  constructor() {
    this.position = createVec3Proxy(this.x, this.y, this.z);
    this.target = createVec3Proxy(this.targetX, this.targetY, this.targetZ);
  }

  private evalProp(p: Prop<number>, t?: number): number {
    return t !== undefined ? p.at(t) : p.value;
  }

  private resolvePoint(nodeOrPoint: Node3D | Vec3, t?: number): [number, number, number] {
    return nodeOrPoint instanceof Node3D
      ? nodeOrPoint.getWorldPosition(t)
      : unpackVec3(nodeOrPoint);
  }

  /** Animates camera pose/lens smoothly to `pose` (`lookAt` resolves moving nodes at destination time). */
  flyTo(pose: CameraFlyToTarget, opts: TweenOptions = {}): Action {
    return createDeferredAction((startTime) => {
      const actions: Action[] = [];
      if (pose.position !== undefined) {
        actions.push(this.position.to(pose.position, opts));
      } else {
        if (pose.x !== undefined) actions.push(this.x.to(pose.x, opts));
        if (pose.y !== undefined) actions.push(this.y.to(pose.y, opts));
        if (pose.z !== undefined) actions.push(this.z.to(pose.z, opts));
      }
      if (pose.lookAt !== undefined) {
        const endTime =
          startTime + Math.max(0, opts.delay ?? 0) + resolveEaseDuration(opts.ease, opts.duration);
        const pt = this.resolvePoint(pose.lookAt, endTime);
        actions.push(this.target.to(pt, opts));
      }
      if (pose.fov !== undefined) actions.push(this.fov.to(pose.fov, opts));
      if (pose.roll !== undefined) actions.push(this.roll.to(pose.roll, opts));
      if (pose.focusDistance !== undefined) actions.push(this.focusDistance.to(pose.focusDistance, opts));
      if (pose.aperture !== undefined) actions.push(this.aperture.to(pose.aperture, opts));
      if (pose.shutterAngle !== undefined) actions.push(this.shutterAngle.to(pose.shutterAngle, opts));
      return { kind: 'all', actions };
    });
  }

  /**
   * Orbits smoothly along a constant-radius (or interpolated-radius) spherical arc around `nodeOrPoint`.
   * Compiles to deterministic piecewise segments on `x/y/z` so it composes cleanly with `flyTo()` and `seek(t)`.
   */
  orbitAround(nodeOrPoint: Node3D | Vec3, opts: OrbitOptions): Action {
    return createDeferredAction((startTime) => {
      const delay = Math.max(0, opts.delay ?? 0);
      const t0 = startTime + delay;
      const dur = resolveEaseDuration(opts.ease, opts.duration);
      const center = this.resolvePoint(nodeOrPoint, t0 + dur);
      const curPos = this.position.at(t0);

      const dx = curPos[0] - center[0];
      const dy = curPos[1] - center[1];
      const dz = curPos[2] - center[2];
      const curDist = Math.max(1e-3, Math.hypot(dx, dy, dz));
      const curYaw = (Math.atan2(dx, dz) * 180) / Math.PI;
      const curPitch = (Math.asin(clamp(dy / curDist, -1, 1)) * 180) / Math.PI;

      const isRel = opts.relative !== false;
      const yawInput = Number.isFinite(opts.yaw) ? opts.yaw : 0;
      const targetYaw = isRel ? curYaw + yawInput : yawInput;
      const targetPitch = clamp(
        opts.pitch !== undefined && Number.isFinite(opts.pitch)
          ? isRel
            ? curPitch + opts.pitch
            : opts.pitch
          : curPitch,
        -85,
        85
      );
      const targetDist = Math.max(
        this.near + 10,
        opts.distance !== undefined && Number.isFinite(opts.distance) ? opts.distance : curDist
      );

      const steps = dur <= 0 ? 1 : clamp(Math.ceil(dur * 30), 12, 60);
      const stepDur = dur <= 0 ? 0 : dur / steps;
      const deg = Math.PI / 180;
      const xChain: Action[] = [];
      const yChain: Action[] = [];
      const zChain: Action[] = [];

      for (let i = 1; i <= steps; i++) {
        const u = i / steps;
        const e = i === steps ? 1 : evalEaseScalar(u, u * dur, opts.ease);
        const yawRad = lerp(curYaw, targetYaw, e) * deg;
        const pitchRad = clamp(lerp(curPitch, targetPitch, e), -85, 85) * deg;
        const dist = lerp(curDist, targetDist, e);
        const cosP = Math.cos(pitchRad);
        const px = center[0] + dist * cosP * Math.sin(yawRad);
        const py = center[1] + dist * Math.sin(pitchRad);
        const pz = center[2] + dist * cosP * Math.cos(yawRad);

        const segOpts: TweenOptions = {
          duration: stepDur,
          ease: 'linear',
          delay: i === 1 ? delay : 0,
        };
        xChain.push(this.x.to(px, segOpts));
        yChain.push(this.y.to(py, segOpts));
        zChain.push(this.z.to(pz, segOpts));
      }

      return {
        kind: 'all',
        actions: [
          { kind: 'chain', actions: xChain },
          { kind: 'chain', actions: yChain },
          { kind: 'chain', actions: zChain },
          this.target.to(center, { duration: dur, ease: opts.ease, delay }),
        ],
      };
    });
  }

  /**
   * Dives through a foreground `portalNode` along its world `-Z` normal and settles in front of `nextTarget`.
   */
  flyThrough(
    portalNode: Node3D,
    nextTarget: Node3D | Vec3,
    opts: FlyThroughOptions = {}
  ): Action {
    return createDeferredAction((startTime) => {
      const delay = Math.max(0, opts.delay ?? 0);
      const dur = resolveEaseDuration(opts.ease, opts.duration ?? 1.4);
      const tMid = startTime + delay + dur * 0.48;
      const tEnd = startTime + delay + dur;

      const wm = portalNode.getWorldMatrix(tMid);
      const portalPos: [number, number, number] = [wm[12], wm[13], wm[14]];
      // Portal world -Z normal
      const [nx, ny, nz] = normalize3(-wm[8], -wm[9], -wm[10]);
      const overshoot = opts.overshoot ?? 240;
      const midPos: [number, number, number] = [
        portalPos[0] + nx * overshoot,
        portalPos[1] + ny * overshoot,
        portalPos[2] + nz * overshoot,
      ];

      const destTarget = this.resolvePoint(nextTarget, tEnd);
      const exitDist = opts.exitDistance ?? 900;
      const endPos: [number, number, number] = [
        destTarget[0] - nx * exitDist,
        destTarget[1] - ny * exitDist,
        destTarget[2] - nz * exitDist,
      ];

      return {
        kind: 'chain',
        actions: [
          {
            kind: 'all',
            actions: [
              this.position.to(midPos, { duration: dur * 0.48, ease: 'easeInCubic', delay }),
              this.target.to(destTarget, { duration: dur * 0.48, ease: 'easeInOutCubic', delay }),
            ],
          },
          {
            kind: 'all',
            actions: [
              this.position.to(endPos, { duration: dur * 0.52, ease: opts.ease ?? 'easeOutCubic' }),
              this.target.to(destTarget, { duration: dur * 0.52, ease: opts.ease ?? 'easeOutCubic' }),
            ],
          },
        ],
      };
    });
  }

  /** Configures physical cinema-lens bokeh optics (polygonal iris blades, anamorphic oval squeeze, cat's-eye, rim, HDR highlight gain, LoCA). */
  setBokeh(opts: CameraBokehOptions): this {
    this.bokeh = resolveCameraBokeh({ ...this.bokeh, ...opts });
    if (opts.bladeCurvature !== undefined) {
      this.bokehCurvature.setInitial(this.bokeh.bladeCurvature);
    }
    return this;
  }

  /** Evaluates effective bokeh configuration at time `t` (incorporating animated `bokehCurvature`). */
  getEffectiveBokeh(t?: number): ResolvedCameraBokeh {
    const curv = clamp(this.evalProp(this.bokehCurvature, t), 0.02, 1.0);
    if (Math.abs(curv - this.bokeh.bladeCurvature) < 1e-5) return this.bokeh;
    return { ...this.bokeh, bladeCurvature: curv };
  }

  /** Automatically tracks `focusDistance` to a static point or moving `Node3D` (pass `null` to disable). */
  focusOn(nodeOrPoint: Node3D | Vec3 | null): this {
    this.focusTarget = nodeOrPoint;
    return this;
  }

  /** Evaluates effective optical focus distance along camera forward axis at time `t`. */
  getEffectiveFocusDistance(t?: number): number {
    if (!this.focusTarget) {
      return clamp(this.evalProp(this.focusDistance, t), this.near, this.far);
    }
    const eye: [number, number, number] = [
      this.evalProp(this.x, t),
      this.evalProp(this.y, t),
      this.evalProp(this.z, t),
    ];
    const tgt: [number, number, number] = [
      this.evalProp(this.targetX, t),
      this.evalProp(this.targetY, t),
      this.evalProp(this.targetZ, t),
    ];
    const [fx, fy, fz] = normalize3(tgt[0] - eye[0], tgt[1] - eye[1], tgt[2] - eye[2]);
    const focusPt = this.resolvePoint(this.focusTarget, t);
    const proj =
      (focusPt[0] - eye[0]) * fx + (focusPt[1] - eye[1]) * fy + (focusPt[2] - eye[2]) * fz;
    return clamp(proj, this.near, this.far);
  }

  /** Adds a deterministic exponentially-decayed procedural camera shake starting at `opts.start`. */
  shake(opts: CameraShakeOptions): this {
    this.shakeSpec = {
      trauma: clamp(opts.trauma, 0, 1),
      decay: Math.max(0.05, opts.decay ?? 3.5),
      seed: opts.seed ?? 1,
      start: opts.start ?? 0,
      maxOffsetPx: opts.maxOffsetPx ?? 24,
      maxRollDeg: opts.maxRollDeg ?? 2.5,
    };
    return this;
  }

  clearShake(): this {
    this.shakeSpec = null;
    return this;
  }

  private evalShake(t?: number): [number, number, number] {
    if (!this.shakeSpec || t === undefined) return [0, 0, 0];
    const dt = t - this.shakeSpec.start;
    if (dt < 0 || dt > 10 / this.shakeSpec.decay) return [0, 0, 0];
    const amp = this.shakeSpec.trauma * this.shakeSpec.trauma * Math.exp(-this.shakeSpec.decay * dt);
    if (amp < 1e-5) return [0, 0, 0];
    const s = this.shakeSpec.seed * 13.37;
    const nx = Math.sin(dt * 37.1 + s) * 0.65 + Math.cos(dt * 71.3 + s * 2.1) * 0.35;
    const ny = Math.cos(dt * 43.7 + s * 1.7) * 0.65 + Math.sin(dt * 83.9 + s * 3.3) * 0.35;
    const nr = Math.sin(dt * 29.3 + s * 2.9) * 0.7 + Math.cos(dt * 59.1 + s * 0.7) * 0.3;
    return [
      nx * this.shakeSpec.maxOffsetPx * amp,
      ny * this.shakeSpec.maxOffsetPx * amp,
      nr * this.shakeSpec.maxRollDeg * amp,
    ];
  }

  /** Evaluates the 4x4 column-major view matrix (lookAt + roll + deterministic shake). */
  getViewMatrix(t?: number): Mat4 {
    const eye: [number, number, number] = [
      this.evalProp(this.x, t),
      this.evalProp(this.y, t),
      this.evalProp(this.z, t),
    ];
    const tgt: [number, number, number] = [
      this.evalProp(this.targetX, t),
      this.evalProp(this.targetY, t),
      this.evalProp(this.targetZ, t),
    ];
    const baseView = mat4LookAt(eye, tgt, this.up);
    const rollDeg = this.evalProp(this.roll, t);
    const [sx, sy, sRoll] = this.evalShake(t);
    const totalRoll = rollDeg + sRoll;
    if (Math.abs(totalRoll) < 1e-5 && Math.abs(sx) < 1e-5 && Math.abs(sy) < 1e-5) {
      return baseView;
    }
    return mat4Multiply(mat4ViewRollAndOffset(totalRoll, sx, sy), baseView);
  }

  /** Evaluates the 4x4 column-major WebGPU perspective projection matrix (Z in [0, 1]). */
  getProjectionMatrix(aspect: number, t?: number): Mat4 {
    return mat4PerspectiveWebGPU(this.evalProp(this.fov, t), aspect, this.near, this.far);
  }

  /** Evaluates combined `P * V` matrix. */
  getViewProjectionMatrix(aspect: number, t?: number): Mat4 {
    return mat4Multiply(this.getProjectionMatrix(aspect, t), this.getViewMatrix(t));
  }

  /** Projects a 3D world point into 2D screen pixels (`+X` right, `+Y` down) + view depth + WebGPU `ndcZ`. */
  projectPoint(worldPos: Vec3, width: number, height: number, t?: number): ProjectedPoint {
    const [wx, wy, wz] = unpackVec3(worldPos);
    const aspect = width / Math.max(1, height);
    const V = this.getViewMatrix(t);
    const P = this.getProjectionMatrix(aspect, t);
    const [, , vz] = mat4TransformPoint(V, wx, wy, wz);
    const depth = -vz;
    const VP = mat4Multiply(P, V);
    const [cx, cy, cz, cw] = mat4TransformPoint(VP, wx, wy, wz);
    if (cw <= 1e-5) {
      return { x: width * 0.5, y: height * 0.5, depth, ndcZ: -1, visible: false };
    }
    const ndcX = cx / cw;
    const ndcY = cy / cw;
    const ndcZ = cz / cw;
    return {
      x: (ndcX * 0.5 + 0.5) * width,
      y: (0.5 - ndcY * 0.5) * height,
      depth,
      ndcZ,
      visible: depth >= this.near && depth <= this.far && ndcZ >= 0 && ndcZ <= 1,
    };
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  getProps(): Prop<any>[] {
    return [
      this.x,
      this.y,
      this.z,
      this.targetX,
      this.targetY,
      this.targetZ,
      this.fov,
      this.roll,
      this.focusDistance,
      this.aperture,
      this.bokehCurvature,
      this.shutterAngle,
    ];
  }
}
