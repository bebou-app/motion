import { clamp, lerp } from '../math.js';
import { Prop } from '../reactive.js';
import type { SoundtrackHandle } from '../soundtrack.js';
import { Node3D, type Node3DOptions, type Stage } from '../stage.js';

export interface AudioOrbBands {
  rms: number;
  bass: number;
  mid: number;
  high: number;
}

export interface AudioOrb3DOptions extends Node3DOptions {
  /** Base visual sphere radius in local node pixels (default 150) */
  radius?: number;
  /** Vibrant electric color palette for ribbons, Fresnel rim, and pearls */
  palette?: string[];
  /** Number of 3D spherical-harmonic meridian ribbons (default 28; range 8..64) */
  ribbons?: number;
  /** Number of orbiting 3D audio pearls (default 48; range 0..160) */
  pearls?: number;
  /** Audio band reactivity multiplier (default 1.0) */
  reactivity?: number;
  /** Initial energy multiplier prop value (default 1.0) */
  energy?: number;
  /** Initial orbital rotation speed in rad/s (default 0.45) */
  spinSpeed?: number;
  /** Optional explicit soundtrack handle; falls back to the parent Stage soundtrack */
  soundtrack?: SoundtrackHandle | null;
}

export const DEFAULT_AUDIO_ORB_PALETTE: readonly string[] = [
  '#38BDF8',
  '#6366F1',
  '#A855F7',
  '#F472B6',
  '#FFD23F',
];

const TAU = Math.PI * 2;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.trim().replace(/^#/, '');
  if (clean.length === 3) {
    const r = Number.parseInt(clean[0] + clean[0], 16);
    const g = Number.parseInt(clean[1] + clean[1], 16);
    const b = Number.parseInt(clean[2] + clean[2], 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return [r, g, b];
    }
  } else if (clean.length >= 6) {
    const r = Number.parseInt(clean.slice(0, 2), 16);
    const g = Number.parseInt(clean.slice(2, 4), 16);
    const b = Number.parseInt(clean.slice(4, 6), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return [r, g, b];
    }
  }
  return [56, 189, 248];
}

function rgba(rgb: readonly [number, number, number], alpha: number): string {
  const a = clamp(alpha, 0, 1);
  return `rgba(${Math.round(rgb[0])}, ${Math.round(rgb[1])}, ${Math.round(rgb[2])}, ${a.toFixed(4)})`;
}

function samplePaletteRgb(
  paletteRgb: readonly [number, number, number][],
  u: number
): [number, number, number] {
  const count = paletteRgb.length;
  if (count === 0) return [56, 189, 248];
  if (count === 1) return paletteRgb[0];
  const wrapped = ((u % 1) + 1) % 1;
  const scaled = wrapped * count;
  const idx0 = Math.floor(scaled) % count;
  const idx1 = (idx0 + 1) % count;
  const frac = scaled - Math.floor(scaled);
  const c0 = paletteRgb[idx0];
  const c1 = paletteRgb[idx1];
  return [
    lerp(c0[0], c1[0], frac),
    lerp(c0[1], c1[1], frac),
    lerp(c0[2], c1[2], frac),
  ];
}

/**
 * Deterministic musical 124 BPM synthetic groove used when no soundtrack is attached yet
 * so the orb is immediately alive out of the box with 0.000-drift seek parity.
 */
function evaluateSyntheticPulse(t: number): AudioOrbBands {
  const time = Math.max(0, t);
  const bpm = 124;
  const beat = (time * bpm) / 60;
  const beatFrac = beat - Math.floor(beat);
  const halfFrac = (beat * 2) - Math.floor(beat * 2);

  // Punchy 4-on-the-floor kick envelope + warm sub swell
  const kick = Math.exp(-beatFrac * 7.5);
  const subSwell = 0.22 + 0.14 * Math.sin(time * 1.15);
  const bass = clamp(subSwell + 0.62 * kick, 0, 1);

  // Warm chordal mid-band breathing on bar phrases
  const phrase = 0.5 + 0.5 * Math.sin(beat * Math.PI * 0.5 - 0.6);
  const chordPulse = Math.exp(-Math.pow(beatFrac - 0.5, 2) * 28) * 0.32;
  const mid = clamp(0.24 + 0.36 * phrase + chordPulse, 0, 1);

  // Crisp off-beat hi-hat & air shimmer
  const hat = Math.exp(-halfFrac * 12) * 0.45;
  const shimmer = 0.16 + 0.18 * Math.pow(0.5 + 0.5 * Math.sin(time * 5.2 + 0.9), 2);
  const high = clamp(shimmer + hat, 0, 1);

  const rms = clamp(0.42 * bass + 0.36 * mid + 0.22 * high, 0, 1);
  return { rms, bass, mid, high };
}

interface ProjectedPoint {
  x: number;
  y: number;
  z: number;
  scale: number;
}

interface RibbonRenderItem {
  points: ProjectedPoint[];
  avgZ: number;
  color: [number, number, number];
  widthFactor: number;
  alphaFactor: number;
}

interface PearlRenderItem {
  x: number;
  y: number;
  z: number;
  radius: number;
  alpha: number;
  bokeh: number;
  color: [number, number, number];
}

/**
 * Analytical 3D audio-reactive luminous ribbon & orbital pearl sphere.
 *
 * Renders pure HiDPI 3D spherical-harmonic meridian ribbons, a hollow glowing cavity,
 * a Fresnel optical rim, and depth-sorted bokeh pearls driven by real 1D audio FFT bands
 * (`rms`, `bass`, `mid`, `high`) with zero low-resolution bitmap shortcuts.
 */
export class AudioOrb3D extends Node3D {
  public override readonly type = 'audioOrb3d';

  public readonly energy: Prop<number>;
  public readonly spinSpeed: Prop<number>;

  public radius: number;
  public palette: string[];
  public ribbons: number;
  public pearls: number;
  public reactivity: number;

  private soundtrack: SoundtrackHandle | null;

  constructor(opts: AudioOrb3DOptions = {}) {
    const radius = Math.max(24, opts.radius ?? 150);
    const defaultSize = Math.ceil(radius * 4.8);
    super({
      ...opts,
      width: opts.width ?? defaultSize,
      height: opts.height ?? defaultSize,
      bloomBoost: opts.bloomBoost ?? 0.65,
      castShadow: opts.castShadow ?? false,
    });
    this.radius = radius;
    this.palette =
      opts.palette && opts.palette.length > 0
        ? [...opts.palette]
        : [...DEFAULT_AUDIO_ORB_PALETTE];
    this.ribbons = clamp(Math.round(opts.ribbons ?? 28), 8, 64);
    this.pearls = clamp(Math.round(opts.pearls ?? 48), 0, 160);
    this.reactivity = Math.max(0, opts.reactivity ?? 1.0);
    this.energy = new Prop<number>(opts.energy ?? 1, 'number');
    this.spinSpeed = new Prop<number>(opts.spinSpeed ?? 0.45, 'number');
    this.soundtrack = opts.soundtrack ?? null;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  override getProps(): Prop<any>[] {
    return [...super.getProps(), this.energy, this.spinSpeed];
  }

  /** Explicitly attaches (or detaches) a soundtrack handle for audio-reactive animation. */
  setSoundtrack(handle: SoundtrackHandle | null): void {
    this.soundtrack = handle;
  }

  /** Convenience helper to bind this orb to a specific Stage's current soundtrack. */
  bindSoundtrack(stage: Stage): this {
    this.soundtrack = stage.getSoundtrack();
    return this;
  }

  private findStageSoundtrack(): SoundtrackHandle | null {
    return this.findStage()?.getSoundtrack() ?? null;
  }

  /**
   * Samples normalized `[0..1]` 1D audio bands (`rms`, `bass`, `mid`, `high`) at time `t`.
   * Uses the attached or parent-Stage `SoundtrackHandle` when loaded, falling back to a
   * deterministic musical pulse so the orb is immediately alive out of the box.
   */
  sampleBands(t: number): AudioOrbBands {
    const handle = this.soundtrack ?? this.findStageSoundtrack();
    const raw: AudioOrbBands =
      handle && handle.loaded
        ? {
            rms: clamp(handle.rms(t), 0, 1),
            bass: clamp(handle.bass(t), 0, 1),
            mid: clamp(handle.mid(t), 0, 1),
            high: clamp(handle.high(t), 0, 1),
          }
        : evaluateSyntheticPulse(t);

    const gain = clamp(this.reactivity * Math.max(0, this.energy.at(t)), 0, 2.5);
    if (Math.abs(gain - 1) < 1e-6) {
      return raw;
    }
    return {
      rms: clamp(raw.rms * gain, 0, 1),
      bass: clamp(raw.bass * gain, 0, 1),
      mid: clamp(raw.mid * gain, 0, 1),
      high: clamp(raw.high * gain, 0, 1),
    };
  }

  /** Live animated every frame at 60-120 Hz. */
  override getDirtyHash(_t: number): string | null {
    return null;
  }

  override renderSurface(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    t: number
  ): void {
    if (width <= 0 || height <= 0 || !Number.isFinite(t)) return;
    ctx.clearRect(0, 0, width, height);

    const bands = this.sampleBands(t);
    const energyVal = Math.max(0, this.energy.at(t));
    const spinVal = this.spinSpeed.at(t);

    const cx = width * 0.5;
    const cy = height * 0.5;
    const maxFitRadius = Math.min(width, height) * 0.3;
    const baseR = Math.min(this.radius, maxFitRadius) * (1 + 0.12 * bands.bass);
    const focal = baseR * 4.2;

    const paletteRgb = this.palette.map(parseHexRgb);
    const hueShift = t * 0.08 + bands.mid * 0.14;
    const primaryRgb = samplePaletteRgb(paletteRgb, hueShift);
    const accentRgb = samplePaletteRgb(paletteRgb, hueShift + 0.35);
    const warmRgb = samplePaletteRgb(paletteRgb, hueShift + 0.72);

    ctx.save();

    // 1. Soft radial outer halo (bloomBoost-ready)
    const haloRadius = baseR * (1.72 + 0.28 * bands.rms);
    if (typeof ctx.createRadialGradient === 'function') {
      const haloGrad = ctx.createRadialGradient(cx, cy, baseR * 0.35, cx, cy, haloRadius);
      haloGrad.addColorStop(0, rgba(primaryRgb, 0.24 + 0.22 * bands.rms));
      haloGrad.addColorStop(0.48, rgba(accentRgb, 0.14 + 0.14 * bands.mid));
      haloGrad.addColorStop(0.78, rgba(warmRgb, 0.04 + 0.05 * bands.high));
      haloGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = haloGrad;
    } else {
      ctx.fillStyle = rgba(primaryRgb, 0.18);
    }
    ctx.beginPath();
    ctx.arc(cx, cy, haloRadius, 0, TAU);
    ctx.fill();

    // 2. Hollow glowing interior cavity
    const cavityR = baseR * 0.94;
    if (typeof ctx.createRadialGradient === 'function') {
      const cavityGrad = ctx.createRadialGradient(
        cx - baseR * 0.16,
        cy - baseR * 0.18,
        baseR * 0.06,
        cx,
        cy,
        cavityR
      );
      cavityGrad.addColorStop(0, rgba(primaryRgb, 0.22 + 0.18 * bands.mid));
      cavityGrad.addColorStop(0.46, 'rgba(9, 11, 22, 0.84)');
      cavityGrad.addColorStop(0.84, rgba(accentRgb, 0.26 + 0.18 * bands.bass));
      cavityGrad.addColorStop(1, rgba(primaryRgb, 0.08));
      ctx.fillStyle = cavityGrad;
    } else {
      ctx.fillStyle = 'rgba(9, 11, 22, 0.82)';
    }
    ctx.beginPath();
    ctx.arc(cx, cy, cavityR, 0, TAU);
    ctx.fill();

    // Rotation angles for 3D projection
    const yaw = t * spinVal * 1.15;
    const pitch = 0.26 * Math.sin(t * spinVal * 0.65) + 0.16 * bands.mid;
    const roll = 0.12 * Math.cos(t * spinVal * 0.42);
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const cosX = Math.cos(pitch);
    const sinX = Math.sin(pitch);
    const cosZ = Math.cos(roll);
    const sinZ = Math.sin(roll);

    const project = (px: number, py: number, pz: number): ProjectedPoint => {
      // Yaw around Y
      const x1 = px * cosY + pz * sinY;
      const z1 = -px * sinY + pz * cosY;
      // Pitch around X
      const y2 = py * cosX - z1 * sinX;
      const z2 = py * sinX + z1 * cosX;
      // Roll around Z
      const x3 = x1 * cosZ - y2 * sinZ;
      const y3 = x1 * sinZ + y2 * cosZ;

      const persp = focal / Math.max(focal * 0.35, focal - z2);
      return {
        x: cx + x3 * persp,
        y: cy + y3 * persp,
        z: z2,
        scale: persp,
      };
    };

    // 3. Build depth-sorted 3D spherical-harmonic ribbon meridians
    const ribbonCount = this.ribbons;
    const samplesPerRibbon = 36;
    const backRibbons: RibbonRenderItem[] = [];
    const frontRibbons: RibbonRenderItem[] = [];

    for (let r = 0; r < ribbonCount; r++) {
      const u = r / ribbonCount;
      const phiBase = u * TAU;
      const twist = 0.75 + 0.45 * bands.mid;
      const ribbonColor = samplePaletteRgb(paletteRgb, u + hueShift);
      const pts: ProjectedPoint[] = [];
      let sumZ = 0;

      for (let s = 0; s <= samplesPerRibbon; s++) {
        const v = s / samplesPerRibbon;
        const theta = v * Math.PI;
        const sinT = Math.sin(theta);
        const cosT = Math.cos(theta);

        // Smooth analytical spherical harmonic deformation driven by bass / mid / high
        const hBass = Math.sin(2 * theta + phiBase * 2 + t * 2.1) * 0.13 * bands.bass;
        const hMid = Math.cos(3 * theta - phiBase * 3 + t * 3.4) * 0.095 * bands.mid;
        const hHigh = Math.sin(5 * theta + phiBase * 4 - t * 5.2) * 0.055 * bands.high;
        const harmonic = 1 + (hBass + hMid + hHigh) * sinT;

        const rad = baseR * harmonic;
        const phi = phiBase + twist * cosT + 0.25 * bands.mid * Math.sin(theta * 2 + t * 2.4);

        const sx = rad * sinT * Math.cos(phi);
        const sy = rad * cosT;
        const sz = rad * sinT * Math.sin(phi);

        const proj = project(sx, sy, sz);
        pts.push(proj);
        sumZ += proj.z;
      }

      const avgZ = sumZ / pts.length;
      const item: RibbonRenderItem = {
        points: pts,
        avgZ,
        color: ribbonColor,
        widthFactor: 1.35 + 1.45 * bands.rms + 0.65 * Math.sin(u * TAU * 2 + t * 2),
        alphaFactor: 0.42 + 0.45 * clamp(energyVal, 0, 1.4),
      };
      if (avgZ < 0) {
        backRibbons.push(item);
      } else {
        frontRibbons.push(item);
      }
    }

    backRibbons.sort((a, b) => a.avgZ - b.avgZ);
    frontRibbons.sort((a, b) => a.avgZ - b.avgZ);

    // 4. Build depth-sorted orbiting 3D audio pearls
    const backPearls: PearlRenderItem[] = [];
    const frontPearls: PearlRenderItem[] = [];
    for (let p = 0; p < this.pearls; p++) {
      const frac = this.pearls > 1 ? p / (this.pearls - 1) : 0.5;
      const yUnit = 1 - 2 * frac;
      const orbitTilt = Math.acos(clamp(yUnit, -1, 1));
      const baseAzimuth = p * GOLDEN_ANGLE;
      const orbitSpeed = (0.35 + 0.55 * (p % 5) / 4) * (p % 2 === 0 ? 1 : -0.82);
      const az = baseAzimuth + t * (spinVal * 0.85 + orbitSpeed * 0.45);

      const bandPulse =
        p % 3 === 0 ? bands.bass : p % 3 === 1 ? bands.mid : bands.high;
      const orbitR = baseR * (1.12 + 0.36 * ((p * 0.6180339) % 1) + 0.18 * bandPulse);

      const px = orbitR * Math.sin(orbitTilt) * Math.cos(az);
      const py = orbitR * Math.cos(orbitTilt) * 0.84 + Math.sin(t * 2.2 + p) * baseR * 0.04;
      const pz = orbitR * Math.sin(orbitTilt) * Math.sin(az);

      const proj = project(px, py, pz);
      const depthNorm = clamp((proj.z + orbitR) / (2 * orbitR), 0, 1);
      const pearlR = (2.2 + 3.4 * depthNorm + 2.4 * bandPulse) * proj.scale;
      const pearl: PearlRenderItem = {
        x: proj.x,
        y: proj.y,
        z: proj.z,
        radius: pearlR,
        alpha: lerp(0.18, 0.92, depthNorm) * clamp(0.65 + 0.45 * bands.rms, 0.25, 1),
        bokeh: lerp(1.9, 1.0, depthNorm),
        color: samplePaletteRgb(paletteRgb, frac + hueShift * 1.15),
      };
      if (proj.z < 0) {
        backPearls.push(pearl);
      } else {
        frontPearls.push(pearl);
      }
    }
    backPearls.sort((a, b) => a.z - b.z);
    frontPearls.sort((a, b) => a.z - b.z);

    const drawPearl = (pearl: PearlRenderItem) => {
      const outerR = pearl.radius * (1.6 + pearl.bokeh * 0.55);
      if (typeof ctx.createRadialGradient === 'function') {
        const g = ctx.createRadialGradient(
          pearl.x,
          pearl.y,
          pearl.radius * 0.12,
          pearl.x,
          pearl.y,
          outerR
        );
        g.addColorStop(0, `rgba(255, 255, 255, ${clamp(pearl.alpha, 0, 1).toFixed(4)})`);
        g.addColorStop(0.45, rgba(pearl.color, pearl.alpha * 0.85));
        g.addColorStop(1, rgba(pearl.color, 0));
        ctx.fillStyle = g;
      } else {
        ctx.fillStyle = rgba(pearl.color, pearl.alpha);
      }
      ctx.beginPath();
      ctx.arc(pearl.x, pearl.y, outerR, 0, TAU);
      ctx.fill();
    };

    const drawRibbon = (ribbon: RibbonRenderItem, isFront: boolean) => {
      const depthNorm = clamp((ribbon.avgZ + baseR) / (2 * baseR), 0, 1);
      const alpha =
        ribbon.alphaFactor * (isFront ? lerp(0.55, 0.95, depthNorm) : lerp(0.16, 0.42, depthNorm));
      const lw = Math.max(0.8, ribbon.widthFactor * (isFront ? 1.15 : 0.72));

      ctx.strokeStyle = rgba(ribbon.color, alpha);
      ctx.lineWidth = lw;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      const pts = ribbon.points;
      if (pts.length > 0) {
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i++) {
          ctx.lineTo(pts[i].x, pts[i].y);
        }
      }
      ctx.stroke();

      // Subtle hot luminous core stroke on front ribbons
      if (isFront) {
        ctx.strokeStyle = `rgba(255, 255, 255, ${(alpha * 0.34).toFixed(4)})`;
        ctx.lineWidth = Math.max(0.5, lw * 0.36);
        ctx.stroke();
      }
    };

    // Draw back pearls & back ribbons
    for (const pearl of backPearls) drawPearl(pearl);
    for (const ribbon of backRibbons) drawRibbon(ribbon, false);

    // Draw front ribbons with luminous additive blending
    const prevComp = ctx.globalCompositeOperation;
    ctx.globalCompositeOperation = 'lighter';
    for (const ribbon of frontRibbons) drawRibbon(ribbon, true);

    // 5. Crisp luminous Fresnel optical rim
    const rimOuter = baseR * 1.035;
    if (typeof ctx.createRadialGradient === 'function') {
      const fresnelGrad = ctx.createRadialGradient(cx, cy, baseR * 0.74, cx, cy, rimOuter);
      fresnelGrad.addColorStop(0, 'rgba(0, 0, 0, 0)');
      fresnelGrad.addColorStop(0.68, rgba(primaryRgb, 0.14 + 0.18 * bands.mid));
      fresnelGrad.addColorStop(0.9, rgba(accentRgb, 0.56 + 0.32 * bands.rms));
      fresnelGrad.addColorStop(0.97, `rgba(255, 255, 255, ${(0.55 + 0.35 * bands.high).toFixed(4)})`);
      fresnelGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = fresnelGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, rimOuter, 0, TAU);
      ctx.fill();
    }

    // Crisp rim specular arc rotating smoothly with the orb
    const specStart = -Math.PI * 0.72 + Math.sin(t * 0.7) * 0.25;
    const specEnd = specStart + Math.PI * (0.48 + 0.16 * bands.high);
    ctx.strokeStyle = `rgba(255, 255, 255, ${(0.45 + 0.35 * bands.high).toFixed(4)})`;
    ctx.lineWidth = 2.2 + 1.4 * bands.rms;
    ctx.beginPath();
    ctx.arc(cx, cy, baseR * 0.985, specStart, specEnd);
    ctx.stroke();

    // Draw front pearls on top
    for (const pearl of frontPearls) drawPearl(pearl);

    ctx.globalCompositeOperation = prevComp;
    ctx.restore();
  }
}
