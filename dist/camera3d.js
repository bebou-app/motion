import { DEFAULT_CAMERA_BOKEH, resolveCameraBokeh, } from './bokeh.js';
import { applyEasing, clamp, lerp, solveSpring, SPRING_PRESETS } from './math.js';
import { createDeferredAction, Prop, resolveEaseDuration, } from './reactive.js';
import { createVec3Proxy, mat4Multiply, mat4TransformPoint, Node3D, unpackVec3, } from './stage.js';
function normalize3(x, y, z) {
    const len = Math.hypot(x, y, z);
    if (len < 1e-6)
        return [0, 0, -1];
    return [x / len, y / len, z / len];
}
function cross3(ax, ay, az, bx, by, bz) {
    return [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
}
/** Right-handed lookAt view matrix (column-major, +Y up, camera looks down -Z). */
export function mat4LookAt(eye, target, up) {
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
        const altUp = Math.abs(zy) > 0.9 ? [0, 0, -1] : [0, 1, 0];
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
export function mat4PerspectiveWebGPU(fovDeg, aspect, near, far) {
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
function mat4ViewRollAndOffset(rollDeg, ox, oy) {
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
function evalEaseScalar(u, elapsed, ease) {
    if (!ease)
        return applyEasing(u, 'easeInOutCubic', elapsed);
    if (typeof ease === 'object' && !Array.isArray(ease) && ease.kind === 'spring') {
        return solveSpring(elapsed, ease);
    }
    if (Array.isArray(ease)) {
        return applyEasing(u, 'linear', elapsed, undefined, ease);
    }
    if (typeof ease === 'string' && ease.startsWith('spring')) {
        const preset = SPRING_PRESETS[ease] ?? SPRING_PRESETS.spring;
        return solveSpring(elapsed, preset);
    }
    return applyEasing(u, ease, elapsed);
}
/**
 * True 3D spatial camera with reactive `Prop<T>` pose, WebGPU `[0, 1]` `mat4` projection,
 * spherical `orbitAround`, `flyThrough`, auto-tracking `focusOn`, and deterministic `shake`.
 */
export class Camera3D {
    x = new Prop(0, 'number');
    y = new Prop(0, 'number');
    z = new Prop(1000, 'number');
    targetX = new Prop(0, 'number');
    targetY = new Prop(0, 'number');
    targetZ = new Prop(0, 'number');
    fov = new Prop(45, 'number');
    roll = new Prop(0, 'number');
    focusDistance = new Prop(1000, 'number');
    aperture = new Prop(0, 'number');
    bokehCurvature = new Prop(DEFAULT_CAMERA_BOKEH.bladeCurvature, 'number');
    shutterAngle = new Prop(180, 'number');
    position;
    target;
    up = [0, 1, 0];
    near = 10;
    far = 12000;
    /** Physical cinema-lens bokeh optics config (active whenever `aperture > 0`). */
    bokeh = { ...DEFAULT_CAMERA_BOKEH };
    focusTarget = null;
    shakeSpec = null;
    constructor() {
        this.position = createVec3Proxy(this.x, this.y, this.z);
        this.target = createVec3Proxy(this.targetX, this.targetY, this.targetZ);
    }
    evalProp(p, t) {
        return t !== undefined ? p.at(t) : p.value;
    }
    resolvePoint(nodeOrPoint, t) {
        return nodeOrPoint instanceof Node3D
            ? nodeOrPoint.getWorldPosition(t)
            : unpackVec3(nodeOrPoint);
    }
    /** Animates camera pose/lens smoothly to `pose` (`lookAt` resolves moving nodes at destination time). */
    flyTo(pose, opts = {}) {
        return createDeferredAction((startTime) => {
            const actions = [];
            if (pose.position !== undefined) {
                actions.push(this.position.to(pose.position, opts));
            }
            else {
                if (pose.x !== undefined)
                    actions.push(this.x.to(pose.x, opts));
                if (pose.y !== undefined)
                    actions.push(this.y.to(pose.y, opts));
                if (pose.z !== undefined)
                    actions.push(this.z.to(pose.z, opts));
            }
            if (pose.lookAt !== undefined) {
                const endTime = startTime + Math.max(0, opts.delay ?? 0) + resolveEaseDuration(opts.ease, opts.duration);
                const pt = this.resolvePoint(pose.lookAt, endTime);
                actions.push(this.target.to(pt, opts));
            }
            if (pose.fov !== undefined)
                actions.push(this.fov.to(pose.fov, opts));
            if (pose.roll !== undefined)
                actions.push(this.roll.to(pose.roll, opts));
            if (pose.focusDistance !== undefined)
                actions.push(this.focusDistance.to(pose.focusDistance, opts));
            if (pose.aperture !== undefined)
                actions.push(this.aperture.to(pose.aperture, opts));
            if (pose.shutterAngle !== undefined)
                actions.push(this.shutterAngle.to(pose.shutterAngle, opts));
            return { kind: 'all', actions };
        });
    }
    /**
     * Orbits smoothly along a constant-radius (or interpolated-radius) spherical arc around `nodeOrPoint`.
     * Compiles to deterministic piecewise segments on `x/y/z` so it composes cleanly with `flyTo()` and `seek(t)`.
     */
    orbitAround(nodeOrPoint, opts) {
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
            const targetPitch = clamp(opts.pitch !== undefined && Number.isFinite(opts.pitch)
                ? isRel
                    ? curPitch + opts.pitch
                    : opts.pitch
                : curPitch, -85, 85);
            const targetDist = Math.max(this.near + 10, opts.distance !== undefined && Number.isFinite(opts.distance) ? opts.distance : curDist);
            const steps = dur <= 0 ? 1 : clamp(Math.ceil(dur * 30), 12, 60);
            const stepDur = dur <= 0 ? 0 : dur / steps;
            const deg = Math.PI / 180;
            const xChain = [];
            const yChain = [];
            const zChain = [];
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
                const segOpts = {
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
    flyThrough(portalNode, nextTarget, opts = {}) {
        return createDeferredAction((startTime) => {
            const delay = Math.max(0, opts.delay ?? 0);
            const dur = resolveEaseDuration(opts.ease, opts.duration ?? 1.4);
            const tMid = startTime + delay + dur * 0.48;
            const tEnd = startTime + delay + dur;
            const wm = portalNode.getWorldMatrix(tMid);
            const portalPos = [wm[12], wm[13], wm[14]];
            // Portal world -Z normal
            const [nx, ny, nz] = normalize3(-wm[8], -wm[9], -wm[10]);
            const overshoot = opts.overshoot ?? 240;
            const midPos = [
                portalPos[0] + nx * overshoot,
                portalPos[1] + ny * overshoot,
                portalPos[2] + nz * overshoot,
            ];
            const destTarget = this.resolvePoint(nextTarget, tEnd);
            const exitDist = opts.exitDistance ?? 900;
            const endPos = [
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
    setBokeh(opts) {
        this.bokeh = resolveCameraBokeh({ ...this.bokeh, ...opts });
        if (opts.bladeCurvature !== undefined) {
            this.bokehCurvature.setInitial(this.bokeh.bladeCurvature);
        }
        return this;
    }
    /** Evaluates effective bokeh configuration at time `t` (incorporating animated `bokehCurvature`). */
    getEffectiveBokeh(t) {
        const curv = clamp(this.evalProp(this.bokehCurvature, t), 0.02, 1.0);
        if (Math.abs(curv - this.bokeh.bladeCurvature) < 1e-5)
            return this.bokeh;
        return { ...this.bokeh, bladeCurvature: curv };
    }
    /** Automatically tracks `focusDistance` to a static point or moving `Node3D` (pass `null` to disable). */
    focusOn(nodeOrPoint) {
        this.focusTarget = nodeOrPoint;
        return this;
    }
    /** Evaluates effective optical focus distance along camera forward axis at time `t`. */
    getEffectiveFocusDistance(t) {
        if (!this.focusTarget) {
            return clamp(this.evalProp(this.focusDistance, t), this.near, this.far);
        }
        const eye = [
            this.evalProp(this.x, t),
            this.evalProp(this.y, t),
            this.evalProp(this.z, t),
        ];
        const tgt = [
            this.evalProp(this.targetX, t),
            this.evalProp(this.targetY, t),
            this.evalProp(this.targetZ, t),
        ];
        const [fx, fy, fz] = normalize3(tgt[0] - eye[0], tgt[1] - eye[1], tgt[2] - eye[2]);
        const focusPt = this.resolvePoint(this.focusTarget, t);
        const proj = (focusPt[0] - eye[0]) * fx + (focusPt[1] - eye[1]) * fy + (focusPt[2] - eye[2]) * fz;
        return clamp(proj, this.near, this.far);
    }
    /** Adds a deterministic exponentially-decayed procedural camera shake starting at `opts.start`. */
    shake(opts) {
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
    clearShake() {
        this.shakeSpec = null;
        return this;
    }
    evalShake(t) {
        if (!this.shakeSpec || t === undefined)
            return [0, 0, 0];
        const dt = t - this.shakeSpec.start;
        if (dt < 0 || dt > 10 / this.shakeSpec.decay)
            return [0, 0, 0];
        const amp = this.shakeSpec.trauma * this.shakeSpec.trauma * Math.exp(-this.shakeSpec.decay * dt);
        if (amp < 1e-5)
            return [0, 0, 0];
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
    getViewMatrix(t) {
        const eye = [
            this.evalProp(this.x, t),
            this.evalProp(this.y, t),
            this.evalProp(this.z, t),
        ];
        const tgt = [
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
    getProjectionMatrix(aspect, t) {
        return mat4PerspectiveWebGPU(this.evalProp(this.fov, t), aspect, this.near, this.far);
    }
    /** Evaluates combined `P * V` matrix. */
    getViewProjectionMatrix(aspect, t) {
        return mat4Multiply(this.getProjectionMatrix(aspect, t), this.getViewMatrix(t));
    }
    /** Projects a 3D world point into 2D screen pixels (`+X` right, `+Y` down) + view depth + WebGPU `ndcZ`. */
    projectPoint(worldPos, width, height, t) {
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
    getProps() {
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
//# sourceMappingURL=camera3d.js.map