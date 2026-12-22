import { clamp, lerp } from '../math.js';
import {
  createAllAction,
  Prop,
  spring,
  type Action,
  type TweenOptions,
} from '../reactive.js';
import { Node3D, type Node3DOptions } from '../stage.js';
import { fnv1a32 } from './utils.js';

export const PAPER_DISPLAY_FONT_STACK =
  '"Fredoka", "SF Pro Rounded", ui-rounded, "Avenir Next", -apple-system, BlinkMacSystemFont, sans-serif';
export const PAPER_HAND_FONT_STACK =
  '"Shantell Sans", "Marker Felt", "Chalkboard SE", "SF Pro Rounded", ui-rounded, sans-serif';

export type PaperSurfacePreset =
  | 'chalkboard'
  | 'cream'
  | 'craft'
  | 'sage'
  | 'lavender'
  | 'midnight';

export type PaperExpression =
  | 'neutral'
  | 'happy'
  | 'wince'
  | 'shock'
  | 'sweat'
  | 'relieved'
  | 'idea'
  | 'shiver';

export type PaperStickmanPosePreset =
  | 'idle'
  | 'walk'
  | 'shiver'
  | 'pointUp'
  | 'celebrate'
  | 'thinking'
  | 'wave';

export interface PaperSurfacePalette {
  base: string;
  grainLight: string;
  grainDark: string;
  creaseLight: string;
  creaseDark: string;
  vignette: string;
  defaultInk: string;
}

export const PAPER_SURFACE_PALETTES: Record<PaperSurfacePreset, PaperSurfacePalette> = {
  chalkboard: {
    base: '#23272B',
    grainLight: 'rgba(246, 241, 232, 0.075)',
    grainDark: 'rgba(8, 10, 12, 0.16)',
    creaseLight: 'rgba(255, 250, 240, 0.032)',
    creaseDark: 'rgba(0, 0, 0, 0.075)',
    vignette: 'rgba(8, 10, 14, 0.44)',
    defaultInk: '#F5F0E6',
  },
  cream: {
    base: '#F5EFE2',
    grainLight: 'rgba(255, 255, 255, 0.42)',
    grainDark: 'rgba(105, 86, 62, 0.075)',
    creaseLight: 'rgba(255, 255, 255, 0.32)',
    creaseDark: 'rgba(92, 74, 52, 0.06)',
    vignette: 'rgba(72, 54, 34, 0.14)',
    defaultInk: '#2B1A10',
  },
  craft: {
    base: '#D9C2A3',
    grainLight: 'rgba(255, 248, 235, 0.24)',
    grainDark: 'rgba(88, 60, 32, 0.11)',
    creaseLight: 'rgba(255, 248, 234, 0.18)',
    creaseDark: 'rgba(74, 48, 24, 0.09)',
    vignette: 'rgba(54, 34, 16, 0.22)',
    defaultInk: '#2B1A10',
  },
  sage: {
    base: '#D7E2D4',
    grainLight: 'rgba(255, 255, 255, 0.28)',
    grainDark: 'rgba(42, 62, 46, 0.085)',
    creaseLight: 'rgba(255, 255, 255, 0.22)',
    creaseDark: 'rgba(34, 52, 38, 0.07)',
    vignette: 'rgba(28, 44, 32, 0.16)',
    defaultInk: '#232B24',
  },
  lavender: {
    base: '#FAF3FC',
    grainLight: 'rgba(255, 255, 255, 0.48)',
    grainDark: 'rgba(108, 72, 128, 0.065)',
    creaseLight: 'rgba(255, 255, 255, 0.36)',
    creaseDark: 'rgba(96, 64, 118, 0.055)',
    vignette: 'rgba(78, 48, 96, 0.11)',
    defaultInk: '#2B1A10',
  },
  midnight: {
    base: '#171C28',
    grainLight: 'rgba(232, 238, 255, 0.055)',
    grainDark: 'rgba(4, 6, 12, 0.24)',
    creaseLight: 'rgba(215, 228, 255, 0.04)',
    creaseDark: 'rgba(2, 4, 10, 0.18)',
    vignette: 'rgba(3, 5, 12, 0.50)',
    defaultInk: '#F6F3EC',
  },
};

/** Quantizes continuous time `t` to a stop-motion frame rate (default `10 fps`). */
export function posterizeTime(t: number, fps = 10): number {
  const safeFps = Math.max(1, fps);
  const clampedT = Math.max(0, t);
  return Math.floor(clampedT * safeFps + 1e-6) / safeFps;
}

/** Returns deterministic stop-motion boil frame index at `fps` (default `8 fps`). */
export function boilFrame(t: number, fps = 8): number {
  const safeFps = Math.max(1, fps);
  return Math.floor(Math.max(0, t) * safeFps + 1e-6);
}

/** Fast deterministic `[0, 1)` scalar noise from an integer seed. */
export function paperNoise01(seed: number): number {
  let x = (seed | 0) + 0x9e3779b9;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  x = (x ^ (x >>> 16)) >>> 0;
  return x / 4294967296;
}

/** Deterministic signed jitter in `[-amp, +amp]`. */
function jitter(seed: number, amp: number): number {
  return (paperNoise01(seed) * 2 - 1) * amp;
}

export interface ScissorPolygonOptions {
  /** Boil frame index for subtle hand-cut edge life. */
  frame?: number;
  /** Deterministic base seed (default 1). */
  seed?: number;
  /** Edge perturbation amplitude in px (default 2.4). */
  roughness?: number;
  /** Approximate segment spacing in px along straight edges (default 24). */
  stepPx?: number;
  /** Keep vertices faceted like real scissor cuts rather than smooth curves (default true). */
  faceted?: boolean;
}

/**
 * Traces a closed polygon with hand-cut irregular scissor edges that subtly boil per frame.
 */
export function traceScissorPolygon(
  ctx: CanvasRenderingContext2D,
  points: ReadonlyArray<readonly [number, number]>,
  opts: ScissorPolygonOptions = {}
): void {
  if (points.length < 3) return;
  const frame = opts.frame ?? 0;
  const seed = opts.seed ?? 1;
  const roughness = opts.roughness ?? 2.4;
  const stepPx = Math.max(8, opts.stepPx ?? 24);
  const faceted = opts.faceted ?? true;

  const sampled: Array<[number, number]> = [];
  let idx = 0;

  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy);
    const steps = Math.max(1, Math.round(len / stepPx));
    const nx = len > 1e-4 ? -dy / len : 0;
    const ny = len > 1e-4 ? dx / len : 0;

    for (let s = 0; s < steps; s++) {
      const u = s / steps;
      const px = a[0] + dx * u;
      const py = a[1] + dy * u;
      // Blend static scissor cut imperfection (72%) + subtle stop-motion boil (28%)
      const staticSeed = seed * 1009 + idx * 37;
      const boilSeed = seed * 4099 + idx * 97 + frame * 7919;
      const nOff = jitter(staticSeed, roughness * 0.72) + jitter(boilSeed, roughness * 0.28);
      const tOff = jitter(staticSeed + 13, roughness * 0.22);
      sampled.push([
        px + nx * nOff + (dx / Math.max(1, len)) * tOff,
        py + ny * nOff + (dy / Math.max(1, len)) * tOff,
      ]);
      idx++;
    }
  }

  ctx.beginPath();
  ctx.moveTo(sampled[0][0], sampled[0][1]);
  if (faceted) {
    for (let i = 1; i < sampled.length; i++) {
      ctx.lineTo(sampled[i][0], sampled[i][1]);
    }
  } else {
    for (let i = 1; i < sampled.length; i++) {
      const prev = sampled[i - 1];
      const cur = sampled[i];
      ctx.quadraticCurveTo(prev[0], prev[1], (prev[0] + cur[0]) * 0.5, (prev[1] + cur[1]) * 0.5);
    }
  }
  ctx.closePath();
}

/** Builds a rounded rectangle point ring suitable for `traceScissorPolygon`. */
export function buildRoundedRectPoints(
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
  cornerSegments = 4
): Array<[number, number]> {
  const r = clamp(radius, 0, Math.min(w, h) * 0.48);
  if (r <= 1) {
    return [
      [x, y],
      [x + w, y],
      [x + w, y + h],
      [x, y + h],
    ];
  }
  const pts: Array<[number, number]> = [];
  const corners: Array<[number, number, number, number]> = [
    [x + w - r, y + r, -Math.PI * 0.5, 0],
    [x + w - r, y + h - r, 0, Math.PI * 0.5],
    [x + r, y + h - r, Math.PI * 0.5, Math.PI],
    [x + r, y + r, Math.PI, Math.PI * 1.5],
  ];
  for (const [cx, cy, a0, a1] of corners) {
    for (let i = 0; i <= cornerSegments; i++) {
      const a = lerp(a0, a1, i / cornerSegments);
      pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
    }
  }
  return pts;
}

export interface PaperHighlighterOptions {
  color?: string;
  frame?: number;
  seed?: number;
  tiltDeg?: number;
  alpha?: number;
}

/**
 * Draws an organic chisel-tip yellow highlighter swipe from left to right (`progress` in `[0, 1]`).
 */
export function drawHighlighterStroke(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  progress: number,
  opts: PaperHighlighterOptions = {}
): void {
  const p = clamp(progress, 0, 1);
  if (p <= 0.005 || w <= 1 || h <= 1) return;

  const color = opts.color ?? '#FFD23F';
  const frame = opts.frame ?? 0;
  const seed = opts.seed ?? 17;
  const tilt = ((opts.tiltDeg ?? -1.2) * Math.PI) / 180;
  const alpha = opts.alpha ?? 0.92;
  const drawW = w * p;

  ctx.save();
  ctx.translate(x, y + h * 0.5);
  ctx.rotate(tilt);
  ctx.globalAlpha *= alpha;

  const slant = Math.min(10, h * 0.22);
  const topY = -h * 0.5;
  const botY = h * 0.5;
  const pts: Array<[number, number]> = [
    [slant, topY],
    [drawW + slant, topY],
    [drawW, botY],
    [0, botY],
  ];
  traceScissorPolygon(ctx, pts, {
    frame,
    seed,
    roughness: 1.6,
    stepPx: 26,
    faceted: false,
  });
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

/** Renders subtle procedural paper speckles, cotton fibers, and soft fold creases inside a region. */
function drawPaperFibers(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  palette: PaperSurfacePalette,
  frame: number,
  seed: number,
  density = 1
): void {
  const areaScale = Math.max(0.4, (w * h) / (1080 * 1920));
  const speckleCount = Math.round(280 * areaScale * density);
  const fiberCount = Math.round(52 * areaScale * density);

  const creaseCount = Math.max(3, Math.round(6 * density));
  for (let i = 0; i < creaseCount; i++) {
    const s = seed * 313 + i * 71;
    const x0 = paperNoise01(s + 1) * w;
    const y0 = paperNoise01(s + 2) * h;
    const angle = paperNoise01(s + 3) * Math.PI;
    const span = Math.max(w, h) * (0.45 + paperNoise01(s + 4) * 0.45);
    const dx = Math.cos(angle) * span * 0.5;
    const dy = Math.sin(angle) * span * 0.5;
    const nx = -Math.sin(angle);
    const ny = Math.cos(angle);
    const shift = jitter(s + frame * 19, 1.5);

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(x0 - dx + shift, y0 - dy);
    ctx.lineTo(x0 + dx + shift, y0 + dy);
    ctx.strokeStyle = i % 2 === 0 ? palette.creaseLight : palette.creaseDark;
    ctx.lineWidth = 18 + paperNoise01(s + 5) * 44;
    ctx.lineCap = 'round';
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(x0 - dx + nx * 6 + shift, y0 - dy + ny * 6);
    ctx.lineTo(x0 + dx + nx * 6 + shift, y0 + dy + ny * 6);
    ctx.strokeStyle = palette.creaseLight;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();
  }

  for (let i = 0; i < speckleCount; i++) {
    const s = seed * 977 + i * 53 + frame * 4093;
    const px = paperNoise01(s + 1) * w;
    const py = paperNoise01(s + 2) * h;
    const r = 0.7 + paperNoise01(s + 3) * 1.9;
    ctx.fillStyle = i % 2 === 0 ? palette.grainLight : palette.grainDark;
    ctx.fillRect(px, py, r, r);
  }

  ctx.lineCap = 'round';
  for (let i = 0; i < fiberCount; i++) {
    const s = seed * 1543 + i * 89 + frame * 2053;
    const px = paperNoise01(s + 1) * w;
    const py = paperNoise01(s + 2) * h;
    const ang = paperNoise01(s + 3) * Math.PI * 2;
    const len = 5 + paperNoise01(s + 4) * 14;
    const bend = jitter(s + 5, 4);
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.quadraticCurveTo(
      px + Math.cos(ang) * len * 0.5 - Math.sin(ang) * bend,
      py + Math.sin(ang) * len * 0.5 + Math.cos(ang) * bend,
      px + Math.cos(ang) * len,
      py + Math.sin(ang) * len
    );
    ctx.strokeStyle = i % 3 === 0 ? palette.grainLight : palette.grainDark;
    ctx.lineWidth = 0.9 + paperNoise01(s + 6) * 0.8;
    ctx.stroke();
  }
}

/** Draws a hand-inked wobbly line segment between two points. */
function drawSketchSegment(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  frame: number,
  seed: number,
  bowAmp = 2.4
): void {
  const mx = (x0 + x1) * 0.5 + jitter(seed + frame * 131, bowAmp);
  const my = (y0 + y1) * 0.5 + jitter(seed + frame * 131 + 17, bowAmp);
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.quadraticCurveTo(mx, my, x1, y1);
  ctx.stroke();
}

/** Draws a physical cutout paper-strip limb: outer shadow -> cream scissor-cut strip -> inner ink stroke. */
function drawPaperLimbPiece(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  opts: {
    frame: number;
    seed: number;
    paperColor: string;
    inkColor: string;
    rimWidth: number;
    inkWidth: number;
    shadowOffsetX: number;
    shadowOffsetY: number;
    shadowBlur: number;
    shadowColor: string;
    edgeRoughness?: number;
  }
): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.max(1, Math.hypot(dx, dy));
  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy;
  const ny = ux;
  const halfW = opts.rimWidth;
  const pad = opts.rimWidth * 0.92;

  const pts: Array<[number, number]> = [
    [x0 - ux * pad + nx * halfW * 0.72, y0 - uy * pad + ny * halfW * 0.72],
    [x0 + nx * halfW, y0 + ny * halfW],
    [x1 + nx * halfW, y1 + ny * halfW],
    [x1 + ux * pad + nx * halfW * 0.72, y1 + uy * pad + ny * halfW * 0.72],
    [x1 + ux * pad - nx * halfW * 0.72, y1 + uy * pad - ny * halfW * 0.72],
    [x1 - nx * halfW, y1 - ny * halfW],
    [x0 - nx * halfW, y0 - ny * halfW],
    [x0 - ux * pad - nx * halfW * 0.72, y0 - uy * pad - ny * halfW * 0.72],
  ];

  ctx.save();
  ctx.shadowColor = opts.shadowColor;
  ctx.shadowBlur = opts.shadowBlur;
  ctx.shadowOffsetX = opts.shadowOffsetX;
  ctx.shadowOffsetY = opts.shadowOffsetY;

  traceScissorPolygon(ctx, pts, {
    frame: opts.frame,
    seed: opts.seed,
    roughness: opts.edgeRoughness ?? 1.8,
    stepPx: 18,
    faceted: true,
  });
  ctx.fillStyle = opts.paperColor;
  ctx.fill();
  ctx.restore();

  ctx.save();
  traceScissorPolygon(ctx, pts, {
    frame: opts.frame,
    seed: opts.seed,
    roughness: opts.edgeRoughness ?? 1.8,
    stepPx: 18,
    faceted: true,
  });
  ctx.strokeStyle = 'rgba(43, 26, 16, 0.14)';
  ctx.lineWidth = 1.1;
  ctx.stroke();

  ctx.strokeStyle = opts.inkColor;
  ctx.lineWidth = opts.inkWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  drawSketchSegment(ctx, x0, y0, x1, y1, opts.frame, opts.seed + 501, 2.2);
  ctx.restore();
}

// ============================================================================
// 1. PaperBackdrop
// ============================================================================

export interface PaperBackdropOptions extends Node3DOptions {
  /** Surface palette preset (default `'chalkboard'`). */
  surface?: PaperSurfacePreset;
  /** Optional custom base hex color overriding the surface preset base. */
  baseColor?: string;
  /** Stop-motion paper grain boil framerate in fps (default `8`). */
  boilFps?: number;
  /** Grain and fiber density multiplier (default `1`). */
  grainDensity?: number;
  /** Deterministic texture seed (default `11`). */
  seed?: number;
  /** Enable diagonal window-shadow sunlight gobo overlay (default `true`). */
  windowGobo?: boolean;
  /** Gobo light color (default `'rgba(255, 242, 208, 1)'`). */
  goboColor?: string;
  /** Initial window gobo intensity `[0..1]` (default `0.18`). */
  goboIntensity?: number;
  /** Initial window gobo diagonal slide offset in px (default `0`). */
  goboOffset?: number;
  /** Window gobo beam angle in degrees (default `-24`). */
  goboAngle?: number;
}

/**
 * Full-bleed stop-motion tactile paper/chalkboard backdrop boiling at `8 fps`,
 * with procedural cotton fibers, crumpled paper creases, and an animatable angled window-shadow gobo.
 */
export class PaperBackdrop extends Node3D {
  public override readonly type = 'paperBackdrop';

  public surface: PaperSurfacePreset;
  public baseColor?: string;
  public boilFps: number;
  public grainDensity: number;
  public seed: number;
  public windowGobo: boolean;
  public goboColor: string;
  public goboAngle: number;
  public readonly goboIntensity: Prop<number>;
  public readonly goboOffset: Prop<number>;

  constructor(opts: PaperBackdropOptions = {}) {
    super({
      ...opts,
      width: opts.width ?? 1440,
      height: opts.height ?? 2400,
      z: opts.z ?? -220,
      castShadow: opts.castShadow ?? false,
      dpr: opts.dpr ?? 1,
    });
    this.surface = opts.surface ?? 'chalkboard';
    this.baseColor = opts.baseColor;
    this.boilFps = opts.boilFps ?? 8;
    this.grainDensity = opts.grainDensity ?? 1;
    this.seed = opts.seed ?? 11;
    this.windowGobo = opts.windowGobo ?? true;
    this.goboColor = opts.goboColor ?? 'rgba(255, 242, 208, 1)';
    this.goboAngle = opts.goboAngle ?? -24;
    this.goboIntensity = new Prop<number>(opts.goboIntensity ?? 0.18, 'number');
    this.goboOffset = new Prop<number>(opts.goboOffset ?? 0, 'number');
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  override getProps(): Prop<any>[] {
    return [...super.getProps(), this.goboIntensity, this.goboOffset];
  }

  override getDirtyHash(t: number): string | null {
    const f = boilFrame(t, this.boilFps);
    const w = Math.round(this.width.at(t));
    const h = Math.round(this.height.at(t));
    const qt = posterizeTime(t, this.boilFps);
    const gi = Math.round(this.goboIntensity.at(qt) * 100);
    const go = Math.round(this.goboOffset.at(qt) * 2);
    return `pbg:${w}x${h}:${this.surface}:${this.baseColor ?? ''}:${f}:${gi}:${go}:${this.seed}`;
  }

  override renderSurface(ctx: CanvasRenderingContext2D, w: number, h: number, t: number): void {
    const palette = PAPER_SURFACE_PALETTES[this.surface] ?? PAPER_SURFACE_PALETTES.chalkboard;
    const f = boilFrame(t, this.boilFps);
    const qt = posterizeTime(t, this.boilFps);

    ctx.fillStyle = this.baseColor ?? palette.base;
    ctx.fillRect(0, 0, w, h);

    drawPaperFibers(ctx, w, h, palette, f, this.seed, this.grainDensity);

    const gi = clamp(this.goboIntensity.at(qt), 0, 1);
    if (this.windowGobo && gi > 0.005) {
      const go = this.goboOffset.at(qt);
      ctx.save();
      ctx.translate(w * 0.5 + go, h * 0.44);
      ctx.rotate((this.goboAngle * Math.PI) / 180);
      ctx.globalAlpha = gi;
      ctx.filter = 'blur(18px)';

      const paneW = w * 0.34;
      const paneH = h * 0.24;
      const gap = 38;
      ctx.fillStyle = this.goboColor;
      for (let row = 0; row < 2; row++) {
        for (let col = 0; col < 2; col++) {
          const px = (col - 1) * (paneW + gap) + gap * 0.5;
          const py = (row - 1) * (paneH + gap) + gap * 0.5;
          ctx.fillRect(px, py, paneW, paneH);
        }
      }
      ctx.restore();
    }

    const grad = ctx.createRadialGradient(
      w * 0.5,
      h * 0.46,
      Math.min(w, h) * 0.24,
      w * 0.5,
      h * 0.5,
      Math.max(w, h) * 0.72
    );
    grad.addColorStop(0, 'rgba(0, 0, 0, 0)');
    grad.addColorStop(1, palette.vignette);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  }
}

// ============================================================================
// 2. PaperStickman (6-piece articulated stop-motion cutout puppet)
// ============================================================================

export interface PaperStickmanPoseValues {
  headTilt?: number;
  torsoLean?: number;
  leftArm?: number;
  leftForearm?: number;
  rightArm?: number;
  rightForearm?: number;
  leftLeg?: number;
  leftKnee?: number;
  rightLeg?: number;
  rightKnee?: number;
  bobY?: number;
  expression?: PaperExpression;
}

export const PAPER_STICKMAN_POSES: Record<PaperStickmanPosePreset, Required<PaperStickmanPoseValues>> = {
  idle: {
    headTilt: -3,
    torsoLean: 0,
    leftArm: -22,
    leftForearm: 12,
    rightArm: 24,
    rightForearm: -14,
    leftLeg: -10,
    leftKnee: 4,
    rightLeg: 10,
    rightKnee: -4,
    bobY: 0,
    expression: 'neutral',
  },
  walk: {
    headTilt: 5,
    torsoLean: 7,
    leftArm: -38,
    leftForearm: 24,
    rightArm: 42,
    rightForearm: 26,
    leftLeg: 26,
    leftKnee: -18,
    rightLeg: -28,
    rightKnee: -12,
    bobY: -8,
    expression: 'happy',
  },
  shiver: {
    headTilt: -9,
    torsoLean: 4,
    leftArm: 22,
    leftForearm: 92,
    rightArm: -22,
    rightForearm: -92,
    leftLeg: -8,
    leftKnee: 14,
    rightLeg: 8,
    rightKnee: -14,
    bobY: 8,
    expression: 'shiver',
  },
  pointUp: {
    headTilt: -10,
    torsoLean: -4,
    leftArm: -26,
    leftForearm: 18,
    rightArm: 132,
    rightForearm: 18,
    leftLeg: -12,
    leftKnee: 0,
    rightLeg: 14,
    rightKnee: -4,
    bobY: -4,
    expression: 'idea',
  },
  celebrate: {
    headTilt: 6,
    torsoLean: -2,
    leftArm: -138,
    leftForearm: -14,
    rightArm: 138,
    rightForearm: 14,
    leftLeg: -18,
    leftKnee: 10,
    rightLeg: 18,
    rightKnee: -10,
    bobY: -16,
    expression: 'relieved',
  },
  thinking: {
    headTilt: 11,
    torsoLean: 4,
    leftArm: -20,
    leftForearm: 10,
    rightArm: 36,
    rightForearm: 104,
    leftLeg: -9,
    leftKnee: 0,
    rightLeg: 9,
    rightKnee: 0,
    bobY: 0,
    expression: 'sweat',
  },
  wave: {
    headTilt: -8,
    torsoLean: -4,
    leftArm: -22,
    leftForearm: 12,
    rightArm: 132,
    rightForearm: 32,
    leftLeg: -12,
    leftKnee: 0,
    rightLeg: 12,
    rightKnee: -4,
    bobY: -4,
    expression: 'happy',
  },
};

export interface PaperStickmanOptions extends Node3DOptions {
  /** Initial pose preset (default `'idle'`). */
  initialPose?: PaperStickmanPosePreset;
  /** Initial facial expression override. */
  expression?: PaperExpression;
  /** Stop-motion posterized animation framerate (default `10`). */
  stopMotionFps?: number;
  /** Cream paper sticker fill color (default `'#F5F0E4'`). */
  paperColor?: string;
  /** Hand-drawn charcoal/ink stroke color (default `'#231F20'`). */
  inkColor?: string;
  /** Show subtle rosy Bebou cheek blush (default `true`). */
  blush?: boolean;
  /** Cheek blush color (default `'#F28AA8'`). */
  blushColor?: string;
  /** Flip horizontal facing (`1` right, `-1` left; default `1`). */
  facing?: number;
  /** Deterministic cutout seed (default `29`). */
  seed?: number;
  /** Optional subtle tremor/shiver amplitude in px (default `0`). */
  shiverAmount?: number;
}

/**
 * 6-piece articulated stop-motion paper cut-out puppet (`head`, `torso`, `left/right arms`, `left/right legs`).
 * Each piece has its own hand-cut cream paper rim and cast shadow, posterized at `10 fps`
 * while moving seamlessly inside 60/120 fps 3D camera space.
 */
export class PaperStickman extends Node3D {
  public override readonly type = 'paperStickman';

  public stopMotionFps: number;
  public paperColor: string;
  public inkColor: string;
  public blush: boolean;
  public blushColor: string;
  public seed: number;

  public readonly headTilt: Prop<number>;
  public readonly torsoLean: Prop<number>;
  public readonly leftArm: Prop<number>;
  public readonly leftForearm: Prop<number>;
  public readonly rightArm: Prop<number>;
  public readonly rightForearm: Prop<number>;
  public readonly leftLeg: Prop<number>;
  public readonly leftKnee: Prop<number>;
  public readonly rightLeg: Prop<number>;
  public readonly rightKnee: Prop<number>;
  public readonly bobY: Prop<number>;
  public readonly facing: Prop<number>;
  public readonly shiverAmount: Prop<number>;
  public readonly expression: Prop<PaperExpression>;

  constructor(opts: PaperStickmanOptions = {}) {
    super({
      ...opts,
      width: opts.width ?? 480,
      height: opts.height ?? 620,
      castShadow: opts.castShadow ?? false,
      dpr: opts.dpr ?? 2,
    });
    const base = PAPER_STICKMAN_POSES[opts.initialPose ?? 'idle'];
    this.stopMotionFps = opts.stopMotionFps ?? 10;
    this.paperColor = opts.paperColor ?? '#F5F0E4';
    this.inkColor = opts.inkColor ?? '#231F20';
    this.blush = opts.blush ?? true;
    this.blushColor = opts.blushColor ?? '#F28AA8';
    this.seed = opts.seed ?? 29;

    this.headTilt = new Prop<number>(base.headTilt, 'number');
    this.torsoLean = new Prop<number>(base.torsoLean, 'number');
    this.leftArm = new Prop<number>(base.leftArm, 'number');
    this.leftForearm = new Prop<number>(base.leftForearm, 'number');
    this.rightArm = new Prop<number>(base.rightArm, 'number');
    this.rightForearm = new Prop<number>(base.rightForearm, 'number');
    this.leftLeg = new Prop<number>(base.leftLeg, 'number');
    this.leftKnee = new Prop<number>(base.leftKnee, 'number');
    this.rightLeg = new Prop<number>(base.rightLeg, 'number');
    this.rightKnee = new Prop<number>(base.rightKnee, 'number');
    this.bobY = new Prop<number>(base.bobY, 'number');
    this.facing = new Prop<number>(opts.facing ?? 1, 'number');
    this.shiverAmount = new Prop<number>(opts.shiverAmount ?? 0, 'number');
    this.expression = new Prop<PaperExpression>(opts.expression ?? base.expression, 'discrete');
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  override getProps(): Prop<any>[] {
    return [
      ...super.getProps(),
      this.headTilt,
      this.torsoLean,
      this.leftArm,
      this.leftForearm,
      this.rightArm,
      this.rightForearm,
      this.leftLeg,
      this.leftKnee,
      this.rightLeg,
      this.rightKnee,
      this.bobY,
      this.facing,
      this.shiverAmount,
      this.expression,
    ];
  }

  /** Transitions the articulated rig into a named preset or custom joint pose. */
  pose(
    target: PaperStickmanPosePreset | PaperStickmanPoseValues,
    opts: TweenOptions = {}
  ): Action {
    const spec: PaperStickmanPoseValues =
      typeof target === 'string' ? PAPER_STICKMAN_POSES[target] : target;
    const tweenOpts: TweenOptions = {
      duration: opts.duration ?? 0.24,
      ease: opts.ease ?? 'easeOutCubic',
    };
    const actions: Action[] = [];
    const bindNum = (prop: Prop<number>, val?: number) => {
      if (val !== undefined) actions.push(prop.to(val, tweenOpts));
    };
    bindNum(this.headTilt, spec.headTilt);
    bindNum(this.torsoLean, spec.torsoLean);
    bindNum(this.leftArm, spec.leftArm);
    bindNum(this.leftForearm, spec.leftForearm);
    bindNum(this.rightArm, spec.rightArm);
    bindNum(this.rightForearm, spec.rightForearm);
    bindNum(this.leftLeg, spec.leftLeg);
    bindNum(this.leftKnee, spec.leftKnee);
    bindNum(this.rightLeg, spec.rightLeg);
    bindNum(this.rightKnee, spec.rightKnee);
    bindNum(this.bobY, spec.bobY);
    if (spec.expression !== undefined) {
      actions.push(this.expression.to(spec.expression, { duration: 0 }));
    }
    return createAllAction(actions);
  }

  override getDirtyHash(t: number): string | null {
    const f = boilFrame(t, this.stopMotionFps);
    const qt = posterizeTime(t, this.stopMotionFps);
    const sig = [
      f,
      Math.round(this.headTilt.at(qt)),
      Math.round(this.torsoLean.at(qt)),
      Math.round(this.leftArm.at(qt)),
      Math.round(this.leftForearm.at(qt)),
      Math.round(this.rightArm.at(qt)),
      Math.round(this.rightForearm.at(qt)),
      Math.round(this.leftLeg.at(qt)),
      Math.round(this.leftKnee.at(qt)),
      Math.round(this.rightLeg.at(qt)),
      Math.round(this.rightKnee.at(qt)),
      Math.round(this.bobY.at(qt)),
      Math.sign(this.facing.at(qt) || 1),
      Math.round(this.shiverAmount.at(qt) * 10),
      this.expression.at(qt),
      this.paperColor,
      this.inkColor,
    ].join(':');
    return `pstick:${fnv1a32(sig)}`;
  }

  override renderSurface(ctx: CanvasRenderingContext2D, w: number, h: number, t: number): void {
    const f = boilFrame(t, this.stopMotionFps);
    const qt = posterizeTime(t, this.stopMotionFps);
    const scale = Math.min(w / 480, h / 620);

    const headTilt = (this.headTilt.at(qt) * Math.PI) / 180;
    const torsoLean = (this.torsoLean.at(qt) * Math.PI) / 180;
    const leftArm = (this.leftArm.at(qt) * Math.PI) / 180;
    const leftForearm = (this.leftForearm.at(qt) * Math.PI) / 180;
    const rightArm = (this.rightArm.at(qt) * Math.PI) / 180;
    const rightForearm = (this.rightForearm.at(qt) * Math.PI) / 180;
    const leftLeg = (this.leftLeg.at(qt) * Math.PI) / 180;
    const leftKnee = (this.leftKnee.at(qt) * Math.PI) / 180;
    const rightLeg = (this.rightLeg.at(qt) * Math.PI) / 180;
    const rightKnee = (this.rightKnee.at(qt) * Math.PI) / 180;
    const bobY = this.bobY.at(qt);
    const facing = this.facing.at(qt) < 0 ? -1 : 1;
    const shiver = clamp(this.shiverAmount.at(qt), 0, 12);
    const expr = this.expression.at(qt);

    const shiverX = shiver > 0 ? (f % 2 === 0 ? shiver : -shiver) : 0;
    const shiverY = shiver > 0 ? jitter(this.seed + f * 31, shiver * 0.45) : 0;

    ctx.save();
    ctx.translate(w * 0.5 + shiverX * scale, h * 0.59 + (bobY + shiverY) * scale);
    ctx.scale(scale * facing, scale);

    const pelvisX = 0;
    const pelvisY = 26;
    const torsoLen = 114;
    const shoulderX = pelvisX + Math.sin(torsoLean) * torsoLen;
    const shoulderY = pelvisY - Math.cos(torsoLean) * torsoLen;
    const headRadius = 56;
    const headCx = shoulderX + Math.sin(torsoLean + headTilt * 0.5) * (headRadius + 16);
    const headCy = shoulderY - Math.cos(torsoLean + headTilt * 0.5) * (headRadius + 16);

    const limbStyle = {
      frame: f,
      paperColor: this.paperColor,
      inkColor: this.inkColor,
      rimWidth: 16,
      inkWidth: 9.5,
      shadowOffsetX: 5 * facing,
      shadowOffsetY: 8,
      shadowBlur: 11,
      shadowColor: 'rgba(10, 8, 6, 0.36)',
      edgeRoughness: 1.7,
    };

    const solveChain = (
      ox: number,
      oy: number,
      a1: number,
      l1: number,
      a2: number,
      l2: number
    ): [number, number, number, number] => {
      const mx = ox + Math.sin(a1) * l1;
      const my = oy + Math.cos(a1) * l1;
      const ex = mx + Math.sin(a1 + a2) * l2;
      const ey = my + Math.cos(a1 + a2) * l2;
      return [mx, my, ex, ey];
    };

    // 1. Back leg (left leg)
    const [lkx, lky, lfx, lfy] = solveChain(pelvisX - 10, pelvisY, leftLeg, 74, leftKnee, 72);
    drawPaperLimbPiece(ctx, pelvisX - 10, pelvisY, lkx, lky, { ...limbStyle, seed: this.seed + 1 });
    drawPaperLimbPiece(ctx, lkx, lky, lfx, lfy, { ...limbStyle, seed: this.seed + 2 });

    // 2. Back arm (left arm)
    const [lex, ley, lhx, lhy] = solveChain(shoulderX - 8, shoulderY + 14, leftArm, 62, leftForearm, 58);
    drawPaperLimbPiece(ctx, shoulderX - 8, shoulderY + 14, lex, ley, { ...limbStyle, seed: this.seed + 3 });
    drawPaperLimbPiece(ctx, lex, ley, lhx, lhy, { ...limbStyle, seed: this.seed + 4 });

    // 3. Front leg (right leg)
    const [rkx, rky, rfx, rfy] = solveChain(pelvisX + 10, pelvisY, rightLeg, 74, rightKnee, 72);
    drawPaperLimbPiece(ctx, pelvisX + 10, pelvisY, rkx, rky, { ...limbStyle, seed: this.seed + 5 });
    drawPaperLimbPiece(ctx, rkx, rky, rfx, rfy, { ...limbStyle, seed: this.seed + 6 });

    // 4. Torso cutout piece
    drawPaperLimbPiece(ctx, pelvisX, pelvisY + 4, shoulderX, shoulderY - 4, {
      ...limbStyle,
      rimWidth: 22,
      inkWidth: 11,
      seed: this.seed + 7,
      shadowOffsetX: 6 * facing,
      shadowOffsetY: 9,
    });

    // 5. Front arm (right arm)
    const [rex, rey, rhx, rhy] = solveChain(shoulderX + 8, shoulderY + 14, rightArm, 62, rightForearm, 58);
    drawPaperLimbPiece(ctx, shoulderX + 8, shoulderY + 14, rex, rey, {
      ...limbStyle,
      seed: this.seed + 8,
      shadowBlur: 9,
      shadowColor: 'rgba(10, 8, 6, 0.30)',
    });
    drawPaperLimbPiece(ctx, rex, rey, rhx, rhy, {
      ...limbStyle,
      seed: this.seed + 9,
      shadowBlur: 9,
      shadowColor: 'rgba(10, 8, 6, 0.30)',
    });

    // 6. Head paper cutout piece
    ctx.save();
    ctx.translate(headCx, headCy);
    ctx.rotate(headTilt);

    const headPts: Array<[number, number]> = [];
    const outerR = headRadius + 15;
    const segments = 18;
    for (let i = 0; i < segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      headPts.push([Math.cos(a) * outerR, Math.sin(a) * outerR]);
    }

    ctx.save();
    ctx.shadowColor = 'rgba(10, 8, 6, 0.40)';
    ctx.shadowBlur = 13;
    ctx.shadowOffsetX = 6 * facing;
    ctx.shadowOffsetY = 9;
    traceScissorPolygon(ctx, headPts, {
      frame: f,
      seed: this.seed + 11,
      roughness: 2.3,
      stepPx: 20,
      faceted: true,
    });
    ctx.fillStyle = this.paperColor;
    ctx.fill();
    ctx.restore();

    const inkPts: Array<[number, number]> = [];
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      inkPts.push([Math.cos(a) * headRadius, Math.sin(a) * headRadius]);
    }
    traceScissorPolygon(ctx, inkPts, {
      frame: f,
      seed: this.seed + 13,
      roughness: 1.5,
      stepPx: 18,
      faceted: false,
    });
    ctx.fillStyle = '#FDFBF7';
    ctx.fill();
    ctx.strokeStyle = this.inkColor;
    ctx.lineWidth = 7.5;
    ctx.stroke();

    if (this.blush) {
      ctx.fillStyle = this.blushColor;
      ctx.globalAlpha = 0.55;
      ctx.beginPath();
      ctx.ellipse(-26, 12, 9.5, 5.5, 0, 0, Math.PI * 2);
      ctx.ellipse(26, 12, 9.5, 5.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    this.drawFaceExpression(ctx, expr, f);

    ctx.restore();
    ctx.restore();
  }

  private drawFaceExpression(ctx: CanvasRenderingContext2D, expr: PaperExpression, frame: number): void {
    ctx.save();
    ctx.strokeStyle = this.inkColor;
    ctx.fillStyle = this.inkColor;
    ctx.lineWidth = 5.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const jx = jitter(this.seed + frame * 73, 1.1);
    const jy = jitter(this.seed + frame * 73 + 9, 1.1);
    ctx.translate(jx, jy);

    switch (expr) {
      case 'wince':
      case 'shiver': {
        ctx.beginPath();
        ctx.moveTo(-25, -14);
        ctx.lineTo(-10, -5);
        ctx.lineTo(-25, 4);
        ctx.moveTo(25, -14);
        ctx.lineTo(10, -5);
        ctx.lineTo(25, 4);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(-18, 22);
        ctx.lineTo(-9, 17);
        ctx.lineTo(0, 23);
        ctx.lineTo(9, 17);
        ctx.lineTo(18, 22);
        ctx.stroke();

        if (expr === 'shiver') {
          ctx.strokeStyle = '#60A5FA';
          ctx.lineWidth = 4;
          const phase = frame % 2 === 0 ? 0 : 4;
          ctx.beginPath();
          ctx.moveTo(-78, -24 + phase);
          ctx.lineTo(-84, -8 + phase);
          ctx.lineTo(-78, 8 + phase);
          ctx.moveTo(78, -24 - phase);
          ctx.lineTo(84, -8 - phase);
          ctx.lineTo(78, 8 - phase);
          ctx.stroke();
        }
        break;
      }

      case 'relieved':
      case 'happy': {
        ctx.beginPath();
        if (expr === 'relieved') {
          ctx.arc(-18, -8, 9, 0.15 * Math.PI, 0.85 * Math.PI);
          ctx.moveTo(27, -8);
          ctx.arc(18, -8, 9, 0.15 * Math.PI, 0.85 * Math.PI);
        } else {
          ctx.arc(-18, -2, 9, 1.15 * Math.PI, 1.85 * Math.PI);
          ctx.moveTo(9, -2);
          ctx.arc(18, -2, 9, 1.15 * Math.PI, 1.85 * Math.PI);
        }
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(0, 12, 16, 0.15 * Math.PI, 0.85 * Math.PI);
        ctx.stroke();
        break;
      }

      case 'shock': {
        ctx.beginPath();
        ctx.arc(-18, -8, 8, 0, Math.PI * 2);
        ctx.arc(18, -8, 8, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.arc(-20, -11, 2.8, 0, Math.PI * 2);
        ctx.arc(16, -11, 2.8, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = this.inkColor;
        ctx.beginPath();
        ctx.ellipse(0, 21, 9, 12, 0, 0, Math.PI * 2);
        ctx.stroke();
        break;
      }

      case 'sweat': {
        ctx.beginPath();
        ctx.arc(-17, -6, 5.5, 0, Math.PI * 2);
        ctx.arc(17, -6, 5.5, 0, Math.PI * 2);
        ctx.fill();

        ctx.beginPath();
        ctx.moveTo(-26, -22);
        ctx.lineTo(-10, -17);
        ctx.moveTo(26, -22);
        ctx.lineTo(10, -17);
        ctx.moveTo(-12, 20);
        ctx.quadraticCurveTo(0, 16, 12, 21);
        ctx.stroke();

        const dropY = -28 + (frame % 3) * 4;
        ctx.fillStyle = '#38BDF8';
        ctx.beginPath();
        ctx.moveTo(38, dropY - 12);
        ctx.quadraticCurveTo(47, dropY + 2, 38, dropY + 7);
        ctx.quadraticCurveTo(29, dropY + 2, 38, dropY - 12);
        ctx.fill();
        break;
      }

      case 'idea': {
        ctx.beginPath();
        ctx.arc(-17, -7, 6.5, 0, Math.PI * 2);
        ctx.arc(17, -7, 6.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.arc(-19, -9.5, 2.4, 0, Math.PI * 2);
        ctx.arc(15, -9.5, 2.4, 0, Math.PI * 2);
        ctx.fill();

        ctx.beginPath();
        ctx.arc(0, 11, 14, 0.1 * Math.PI, 0.9 * Math.PI);
        ctx.stroke();

        ctx.strokeStyle = '#FFD23F';
        ctx.lineWidth = 5;
        const pulse = frame % 2 === 0 ? 1 : 0.85;
        const rays: Array<[number, number, number, number]> = [
          [0, -76, 0, -96 * pulse],
          [-26, -70, -38 * pulse, -86 * pulse],
          [26, -70, 38 * pulse, -86 * pulse],
        ];
        for (const [x0, y0, x1, y1] of rays) {
          ctx.beginPath();
          ctx.moveTo(x0, y0);
          ctx.lineTo(x1, y1);
          ctx.stroke();
        }
        break;
      }

      case 'neutral':
      default: {
        ctx.beginPath();
        ctx.arc(-17, -6, 6, 0, Math.PI * 2);
        ctx.arc(17, -6, 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.arc(-19, -8.5, 2.2, 0, Math.PI * 2);
        ctx.arc(15, -8.5, 2.2, 0, Math.PI * 2);
        ctx.fill();

        ctx.beginPath();
        ctx.arc(0, 12, 11, 0.18 * Math.PI, 0.82 * Math.PI);
        ctx.stroke();
        break;
      }
    }

    ctx.restore();
  }
}

// ============================================================================
// 3. PaperCard (Polaroid / Archival Paper Cutout Diagram Card with Stacking Shadows)
// ============================================================================

export interface PaperIllustrationRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PaperCardOptions extends Node3DOptions {
  /** Card paper fill color (default `'#F7F2E7'`). */
  paperColor?: string;
  /** Inner frame well background color (default `'#FFFFFF'`). */
  innerBg?: string;
  /** Ink color (default `'#2B1A10'`). */
  inkColor?: string;
  /** Optional headline below/above illustration. */
  title?: string;
  /** Optional subtitle / handwritten caption. */
  subtitle?: string;
  /** Optional corner badge metric (e.g. `'-5°C'` or `'+5°C'`). */
  badge?: string;
  /** Badge fill color (default `'#FFD23F'`). */
  badgeColor?: string;
  /** Optional top masking/washi tape strip color (pass `false` to hide; default `'#FFD23F'`). */
  tapeColor?: string | false;
  /** Stop-motion boil framerate in fps (default `8`). */
  boilFps?: number;
  /** Initial yellow highlighter sweep progress `[0..1]` (default `0`). */
  highlightProgress?: number;
  /** Highlighter color (default `'#FFD23F'`). */
  highlightColor?: string;
  /**
   * Physical height above the surface / lower cards (`1` = resting on board, `2..3` = stacked on top of other cards).
   * Scales cast shadow offset, softness, and occlusion so stacked cards visibly light and shadow each other.
   */
  elevation?: number;
  /** Horizontal cast-shadow offset per unit elevation in px (default `-11`: light from top-right casting down-left, or positive for top-left light). */
  lightOffsetX?: number;
  /** Vertical cast-shadow offset per unit elevation in px (default `14`: overhead light casting downward). */
  lightOffsetY?: number;
  /** Shadow darkness multiplier (`0..2`, default `1`). */
  shadowStrength?: number;
  /** Deterministic cutout seed (default `41`). */
  seed?: number;
  /** Custom vector drawing callback rendered inside the card frame well. */
  drawIllustration?: (
    ctx: CanvasRenderingContext2D,
    rect: PaperIllustrationRect,
    frame: number,
    t: number
  ) => void;
}

export interface PaperSlapInOptions {
  duration?: number;
  fromY?: number;
  fromRotZ?: number;
  toRotZ?: number;
  fromScale?: number;
  /** Starting drop-shadow elevation before landing onto the board/stack (default `restElevation + 2.2`). */
  fromElevation?: number;
}

/**
 * Editorial Polaroid / cutout paper card with scissor-cut boiling borders,
 * multi-pass directional tabletop shadows (ambient occlusion + penumbra + umbra) for realistic card stacking,
 * angled masking tape, animated highlighter swipe, and a custom vector illustration slot.
 */
export class PaperCard extends Node3D {
  public override readonly type = 'paperCard';

  public paperColor: string;
  public innerBg: string;
  public inkColor: string;
  public title?: string;
  public subtitle?: string;
  public badge?: string;
  public badgeColor: string;
  public tapeColor: string | false;
  public boilFps: number;
  public highlightColor: string;
  public lightOffsetX: number;
  public lightOffsetY: number;
  public shadowStrength: number;
  public seed: number;
  public drawIllustration?: PaperCardOptions['drawIllustration'];
  public readonly highlightProgress: Prop<number>;
  public readonly elevation: Prop<number>;

  constructor(opts: PaperCardOptions = {}) {
    super({
      ...opts,
      width: opts.width ?? 740,
      height: opts.height ?? 620,
      castShadow: opts.castShadow ?? false,
      dpr: opts.dpr ?? 2,
    });
    this.paperColor = opts.paperColor ?? '#F7F2E7';
    this.innerBg = opts.innerBg ?? '#FFFFFF';
    this.inkColor = opts.inkColor ?? '#2B1A10';
    this.title = opts.title;
    this.subtitle = opts.subtitle;
    this.badge = opts.badge;
    this.badgeColor = opts.badgeColor ?? '#FFD23F';
    this.tapeColor = opts.tapeColor === undefined ? '#FFD23F' : opts.tapeColor;
    this.boilFps = opts.boilFps ?? 8;
    this.highlightColor = opts.highlightColor ?? '#FFD23F';
    this.lightOffsetX = opts.lightOffsetX ?? -11;
    this.lightOffsetY = opts.lightOffsetY ?? 14;
    this.shadowStrength = opts.shadowStrength ?? 1;
    this.seed = opts.seed ?? 41;
    this.drawIllustration = opts.drawIllustration;
    this.highlightProgress = new Prop<number>(opts.highlightProgress ?? 0, 'number');
    this.elevation = new Prop<number>(opts.elevation ?? 1, 'number');
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  override getProps(): Prop<any>[] {
    return [...super.getProps(), this.highlightProgress, this.elevation];
  }

  /** Tactile stop-motion slap-onto-stack entrance with physically tightening elevation shadow. */
  slapIn(opts: PaperSlapInOptions = {}): Action {
    const duration = opts.duration ?? 0.34;
    const targetY = this.y.initial;
    const fromY = targetY + (opts.fromY ?? -140);
    const fromRotZ = opts.fromRotZ ?? this.rotZ.initial - 8;
    const toRotZ = opts.toRotZ ?? this.rotZ.initial;
    const fromScale = opts.fromScale ?? 1.14;
    const targetScale = this.scaleX.initial || 1;
    const targetElev = this.elevation.initial;
    const fromElev = opts.fromElevation ?? targetElev + 2.2;

    return createAllAction([
      this.opacity.to(1, { duration: 0.04 }),
      this.y.fromTo(fromY, targetY, { duration, ease: spring.snappy }),
      this.rotZ.fromTo(fromRotZ, toRotZ, { duration, ease: spring.snappy }),
      this.scale.fromTo(fromScale, targetScale, { duration, ease: spring.snappy }),
      this.elevation.fromTo(fromElev, targetElev, { duration, ease: 'easeOutCubic' }),
    ]);
  }

  override getDirtyHash(t: number): string | null {
    const f = boilFrame(t, this.boilFps);
    const qt = posterizeTime(t, this.boilFps);
    const hp = Math.round(this.highlightProgress.at(qt) * 100);
    const el = Math.round(this.elevation.at(qt) * 20);
    const w = Math.round(this.width.at(t));
    const h = Math.round(this.height.at(t));
    const sig = `${w}x${h}:${f}:${hp}:${el}:${this.lightOffsetX}:${this.lightOffsetY}:${this.title ?? ''}:${this.subtitle ?? ''}:${this.badge ?? ''}:${this.seed}`;
    return `pcard:${fnv1a32(sig)}`;
  }

  override renderSurface(ctx: CanvasRenderingContext2D, w: number, h: number, t: number): void {
    const f = boilFrame(t, this.boilFps);
    const qt = posterizeTime(t, this.boilFps);
    const hp = clamp(this.highlightProgress.at(qt), 0, 1);
    const elev = clamp(this.elevation.at(qt), 0.2, 5);
    const strength = clamp(this.shadowStrength, 0, 2);

    // Symmetric generous transparent shadow bleed so wide elevated shadows never clip onto lower stacked cards
    const padX = clamp(Math.round(w * 0.115), 54, 88);
    const padTop = this.tapeColor ? Math.max(66, Math.round(h * 0.105)) : Math.max(52, Math.round(h * 0.085));
    const padBottom = clamp(Math.round(h * 0.14), 68, 102);
    const cardX = padX;
    const cardY = padTop;
    const cardW = Math.max(120, w - padX * 2);
    const cardH = Math.max(120, h - padTop - padBottom);

    const outerPts = buildRoundedRectPoints(cardX, cardY, cardW, cardH, 16, 3);

    // 1. Multi-pass physical tabletop shadow so stacked cards realistically shadow the cards underneath
    if (strength > 0.01) {
      // Pass A: Soft omni-directional ambient occlusion halo (grounds overlapping card edges on all sides)
      ctx.save();
      ctx.shadowColor = `rgba(8, 6, 4, ${clamp(0.26 * strength, 0, 0.55).toFixed(3)})`;
      ctx.shadowBlur = 14 + elev * 8;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 3 + elev * 2;
      traceScissorPolygon(ctx, outerPts, {
        frame: f,
        seed: this.seed,
        roughness: 2.2,
        stepPx: 28,
        faceted: true,
      });
      ctx.fillStyle = this.paperColor;
      ctx.fill();
      ctx.restore();

      // Pass B: Wide soft directional penumbra from overhead/window key light
      ctx.save();
      ctx.shadowColor = `rgba(8, 6, 4, ${clamp((0.28 + elev * 0.07) * strength, 0, 0.58).toFixed(3)})`;
      ctx.shadowBlur = 18 + elev * 15;
      ctx.shadowOffsetX = this.lightOffsetX * elev * 1.15;
      ctx.shadowOffsetY = this.lightOffsetY * elev * 1.15;
      traceScissorPolygon(ctx, outerPts, {
        frame: f,
        seed: this.seed,
        roughness: 2.2,
        stepPx: 28,
        faceted: true,
      });
      ctx.fillStyle = this.paperColor;
      ctx.fill();
      ctx.restore();

      // Pass C: Crisp directional umbra / edge cast shadow onto underlying cards
      ctx.save();
      ctx.shadowColor = `rgba(6, 5, 3, ${clamp((0.40 + elev * 0.06) * strength, 0, 0.68).toFixed(3)})`;
      ctx.shadowBlur = 7 + elev * 4.5;
      ctx.shadowOffsetX = this.lightOffsetX * (0.45 + elev * 0.45);
      ctx.shadowOffsetY = this.lightOffsetY * (0.45 + elev * 0.45);
      traceScissorPolygon(ctx, outerPts, {
        frame: f,
        seed: this.seed,
        roughness: 2.2,
        stepPx: 28,
        faceted: true,
      });
      ctx.fillStyle = this.paperColor;
      ctx.fill();
      ctx.restore();
    } else {
      ctx.save();
      traceScissorPolygon(ctx, outerPts, {
        frame: f,
        seed: this.seed,
        roughness: 2.2,
        stepPx: 28,
        faceted: true,
      });
      ctx.fillStyle = this.paperColor;
      ctx.fill();
      ctx.restore();
    }

    // Subtle directional paper surface shading + fiber grain clipped to card silhouette
    ctx.save();
    traceScissorPolygon(ctx, outerPts, {
      frame: f,
      seed: this.seed,
      roughness: 2.2,
      stepPx: 28,
      faceted: true,
    });
    ctx.clip();

    // Subtle studio lighting gradient matching key light direction (lit corner slightly brighter, opposite corner gently shaded)
    const litFromRight = this.lightOffsetX < 0;
    const shadeGrad = ctx.createLinearGradient(
      litFromRight ? cardX + cardW : cardX,
      cardY,
      litFromRight ? cardX : cardX + cardW,
      cardY + cardH
    );
    shadeGrad.addColorStop(0, 'rgba(255, 253, 246, 0.18)');
    shadeGrad.addColorStop(0.55, 'rgba(255, 255, 255, 0)');
    shadeGrad.addColorStop(1, 'rgba(38, 28, 18, 0.085)');
    ctx.fillStyle = shadeGrad;
    ctx.fillRect(cardX, cardY, cardW, cardH);

    drawPaperFibers(ctx, w, h, PAPER_SURFACE_PALETTES.cream, f, this.seed + 5, 0.45);
    ctx.restore();

    // Paper cardstock thickness rim (subtle lit bevel + dark underside edge)
    ctx.save();
    traceScissorPolygon(ctx, outerPts, {
      frame: f,
      seed: this.seed,
      roughness: 2.2,
      stepPx: 28,
      faceted: true,
    });
    ctx.strokeStyle = 'rgba(43, 26, 16, 0.24)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();

    // 2. Polaroid / diagram illustration well
    const hasTitle = Boolean(this.title);
    const hasSubtitle = Boolean(this.subtitle);
    const chinH = hasTitle || hasSubtitle ? (hasTitle && hasSubtitle ? 108 : 74) : 24;
    const wellPad = 22;
    const wellRect: PaperIllustrationRect = {
      x: cardX + wellPad,
      y: cardY + wellPad,
      w: cardW - wellPad * 2,
      h: Math.max(80, cardH - wellPad - chinH),
    };

    const wellPts = buildRoundedRectPoints(wellRect.x, wellRect.y, wellRect.w, wellRect.h, 10, 3);
    ctx.save();
    traceScissorPolygon(ctx, wellPts, {
      frame: f,
      seed: this.seed + 19,
      roughness: 1.2,
      stepPx: 30,
      faceted: true,
    });
    ctx.fillStyle = this.innerBg;
    ctx.fill();
    ctx.strokeStyle = 'rgba(43, 26, 16, 0.22)';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    if (this.drawIllustration) {
      ctx.save();
      ctx.clip();
      this.drawIllustration(ctx, wellRect, f, qt);
      ctx.restore();
    }
    ctx.restore();

    // 3. Optional top masking/washi tape strip (with subtle tape drop shadow)
    if (this.tapeColor) {
      const tapeW = Math.min(176, cardW * 0.34);
      const tapeH = 36;
      const tapeCx = w * 0.5;
      const tapeCy = cardY + 2;
      ctx.save();
      ctx.translate(tapeCx, tapeCy);
      ctx.rotate(-0.045 + jitter(this.seed + 71, 0.015));
      ctx.shadowColor = 'rgba(10, 8, 6, 0.22)';
      ctx.shadowBlur = 6;
      ctx.shadowOffsetX = Math.sign(this.lightOffsetX || 1) * 2;
      ctx.shadowOffsetY = 3;
      ctx.globalAlpha = 0.88;
      const tapePts: Array<[number, number]> = [
        [-tapeW * 0.5, -tapeH * 0.5],
        [tapeW * 0.5, -tapeH * 0.5],
        [tapeW * 0.5, tapeH * 0.5],
        [-tapeW * 0.5, tapeH * 0.5],
      ];
      traceScissorPolygon(ctx, tapePts, {
        frame: f,
        seed: this.seed + 73,
        roughness: 2.6,
        stepPx: 14,
        faceted: true,
      });
      ctx.fillStyle = this.tapeColor;
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.strokeStyle = 'rgba(43, 26, 16, 0.14)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.restore();
    }

    // 4. Optional top-right sticker badge
    if (this.badge) {
      ctx.save();
      ctx.font = `800 30px ${PAPER_DISPLAY_FONT_STACK}`;
      const bw = Math.max(88, ctx.measureText(this.badge).width + 36);
      const bh = 48;
      const bx = cardX + cardW - bw - 14;
      const by = cardY + 14;
      ctx.translate(bx + bw * 0.5, by + bh * 0.5);
      ctx.rotate(0.06);
      ctx.shadowColor = 'rgba(10, 8, 6, 0.30)';
      ctx.shadowBlur = 8;
      ctx.shadowOffsetX = Math.sign(this.lightOffsetX || 1) * 3;
      ctx.shadowOffsetY = 5;
      const badgePts = buildRoundedRectPoints(-bw * 0.5, -bh * 0.5, bw, bh, 12, 3);
      traceScissorPolygon(ctx, badgePts, {
        frame: f,
        seed: this.seed + 91,
        roughness: 1.4,
        stepPx: 18,
      });
      ctx.fillStyle = this.badgeColor;
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.strokeStyle = this.inkColor;
      ctx.lineWidth = 3;
      ctx.stroke();

      ctx.fillStyle = this.inkColor;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(this.badge, 0, 2);
      ctx.restore();
    }

    // 5. Polaroid chin title + animated yellow highlighter swipe + subtitle
    if (hasTitle && this.title) {
      const titleY = wellRect.y + wellRect.h + (hasSubtitle ? 42 : 40);
      ctx.save();
      ctx.font = `800 35px ${PAPER_DISPLAY_FONT_STACK}`;
      const tw = ctx.measureText(this.title).width;
      if (hp > 0.01) {
        drawHighlighterStroke(ctx, w * 0.5 - tw * 0.5 - 12, titleY - 21, tw + 24, 42, hp, {
          color: this.highlightColor,
          frame: f,
          seed: this.seed + 109,
        });
      }
      ctx.fillStyle = this.inkColor;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(this.title, w * 0.5, titleY);
      ctx.restore();
    }

    if (hasSubtitle && this.subtitle) {
      const subY = wellRect.y + wellRect.h + (hasTitle ? 82 : 40);
      ctx.save();
      ctx.font = `600 23px ${PAPER_HAND_FONT_STACK}`;
      ctx.fillStyle = 'rgba(43, 26, 16, 0.72)';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(this.subtitle, w * 0.5, subY);
      ctx.restore();
    }
  }
}

// ============================================================================
// 4. PaperCaption (Unboxed Viral-Safe Stop-Motion Caption)
// ============================================================================

export interface PaperCaptionOptions extends Node3DOptions {
  /** Short 2–4 word caption text. */
  text: string;
  /** Optional keyword substring to highlight with a yellow marker swipe or accent color. */
  highlightWord?: string;
  /** Font size in px (default `66`). */
  fontSize?: number;
  /** Main text color (default `'#F7F3EA'`). */
  color?: string;
  /** Thick comic/paper ink stroke behind text (default `'#1A1512'`). */
  strokeColor?: string;
  /** Highlighter swipe color (default `'#FFD23F'`). */
  highlightColor?: string;
  /** Highlighted word ink color when highlighter is active (default `'#2B1A10'`). */
  highlightTextColor?: string;
  /** Initial highlighter swipe progress `[0..1]` (default `1`). */
  highlightProgress?: number;
  /** Stop-motion boil framerate in fps (default `8`). */
  boilFps?: number;
  /** Deterministic boil seed (default `67`). */
  seed?: number;
}

/**
 * Unboxed, high-contrast stop-motion paper caption (`2–4` words) designed for
 * mobile 9:16 muted-first legibility with subtle `8 fps` hand-cut life and an animated highlighter swipe.
 */
export class PaperCaption extends Node3D {
  public override readonly type = 'paperCaption';

  public text: string;
  public highlightWord?: string;
  public fontSize: number;
  public color: string;
  public strokeColor: string;
  public highlightColor: string;
  public highlightTextColor: string;
  public boilFps: number;
  public seed: number;
  public readonly highlightProgress: Prop<number>;

  constructor(opts: PaperCaptionOptions) {
    super({
      ...opts,
      width: opts.width ?? 760,
      height: opts.height ?? 160,
      castShadow: opts.castShadow ?? false,
      dpr: opts.dpr ?? 2,
    });
    this.text = opts.text;
    this.highlightWord = opts.highlightWord;
    this.fontSize = opts.fontSize ?? 66;
    this.color = opts.color ?? '#F7F3EA';
    this.strokeColor = opts.strokeColor ?? '#1A1512';
    this.highlightColor = opts.highlightColor ?? '#FFD23F';
    this.highlightTextColor = opts.highlightTextColor ?? '#2B1A10';
    this.boilFps = opts.boilFps ?? 8;
    this.seed = opts.seed ?? 67;
    this.highlightProgress = new Prop<number>(opts.highlightProgress ?? 1, 'number');
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  override getProps(): Prop<any>[] {
    return [...super.getProps(), this.highlightProgress];
  }

  override getDirtyHash(t: number): string | null {
    const f = boilFrame(t, this.boilFps);
    const qt = posterizeTime(t, this.boilFps);
    const hp = Math.round(this.highlightProgress.at(qt) * 100);
    return `pcap:${f}:${hp}:${fnv1a32(`${this.text}|${this.highlightWord ?? ''}|${this.fontSize}`)}`;
  }

  override renderSurface(ctx: CanvasRenderingContext2D, w: number, h: number, t: number): void {
    const f = boilFrame(t, this.boilFps);
    const qt = posterizeTime(t, this.boilFps);
    const hp = clamp(this.highlightProgress.at(qt), 0, 1);

    let fs = this.fontSize;
    ctx.save();
    ctx.font = `800 ${fs}px ${PAPER_DISPLAY_FONT_STACK}`;
    let totalW = ctx.measureText(this.text).width;
    const maxW = w * 0.9;
    if (totalW > maxW && totalW > 0) {
      fs = Math.max(28, Math.floor((fs * maxW) / totalW));
      ctx.font = `800 ${fs}px ${PAPER_DISPLAY_FONT_STACK}`;
      totalW = ctx.measureText(this.text).width;
    }

    const baseX = (w - totalW) * 0.5 + jitter(this.seed + f * 37, 1.3);
    const baseY = h * 0.5 + jitter(this.seed + f * 37 + 11, 1.3);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    const hw = this.highlightWord?.trim();
    const matchIdx = hw ? this.text.toLowerCase().indexOf(hw.toLowerCase()) : -1;

    if (matchIdx >= 0 && hw) {
      const pre = this.text.slice(0, matchIdx);
      const mid = this.text.slice(matchIdx, matchIdx + hw.length);
      const post = this.text.slice(matchIdx + hw.length);
      const preW = ctx.measureText(pre).width;
      const midW = ctx.measureText(mid).width;

      if (hp > 0.01) {
        ctx.save();
        ctx.shadowColor = 'rgba(10, 8, 6, 0.36)';
        ctx.shadowBlur = 10;
        ctx.shadowOffsetX = 4;
        ctx.shadowOffsetY = 6;
        drawHighlighterStroke(ctx, baseX + preW - 14, baseY - fs * 0.54, midW + 28, fs * 1.12, hp, {
          color: this.highlightColor,
          frame: f,
          seed: this.seed + 19,
          tiltDeg: -1.6,
        });
        ctx.restore();
      }

      const drawOutlined = (str: string, x: number, fill: string, stroked: boolean) => {
        if (!str) return;
        ctx.save();
        if (stroked) {
          ctx.lineJoin = 'round';
          ctx.lineWidth = Math.max(8, fs * 0.16);
          ctx.strokeStyle = this.strokeColor;
          ctx.shadowColor = 'rgba(10, 8, 6, 0.45)';
          ctx.shadowBlur = 10;
          ctx.shadowOffsetX = 4;
          ctx.shadowOffsetY = 6;
          ctx.strokeText(str, x, baseY);
          ctx.shadowColor = 'transparent';
        }
        ctx.fillStyle = fill;
        ctx.fillText(str, x, baseY);
        ctx.restore();
      };

      drawOutlined(pre, baseX, this.color, true);
      if (hp <= 0.02) {
        drawOutlined(mid, baseX + preW, this.color, true);
      } else if (hp >= 0.98) {
        ctx.save();
        ctx.fillStyle = this.highlightTextColor;
        ctx.fillText(mid, baseX + preW, baseY);
        ctx.restore();
      } else {
        const splitX = baseX + preW - 14 + (midW + 28) * hp;
        ctx.save();
        ctx.beginPath();
        ctx.rect(splitX, 0, w - splitX, h);
        ctx.clip();
        drawOutlined(mid, baseX + preW, this.color, true);
        ctx.restore();
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, splitX, h);
        ctx.clip();
        ctx.fillStyle = this.highlightTextColor;
        ctx.fillText(mid, baseX + preW, baseY);
        ctx.restore();
      }
      drawOutlined(post, baseX + preW + midW, this.color, true);
    } else {
      ctx.lineJoin = 'round';
      ctx.lineWidth = Math.max(8, fs * 0.16);
      ctx.strokeStyle = this.strokeColor;
      ctx.shadowColor = 'rgba(10, 8, 6, 0.45)';
      ctx.shadowBlur = 10;
      ctx.shadowOffsetX = 4;
      ctx.shadowOffsetY = 6;
      ctx.strokeText(this.text, baseX, baseY);
      ctx.shadowColor = 'transparent';
      ctx.fillStyle = this.color;
      ctx.fillText(this.text, baseX, baseY);
    }

    ctx.restore();
  }
}
