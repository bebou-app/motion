import { clamp } from '../math.js';
import { Group3D, Node3D, type Node3DOptions } from '../stage.js';

export type BokehFieldLayout = 'tidal' | 'orbital' | 'afterglow';

export interface BokehField3DOptions extends Node3DOptions {
  /** Spatial arrangement preset (`'tidal'` flowing dual-helix ribbon, `'orbital'` architectural constellation, `'afterglow'` rising fiber tips; default `'tidal'`). */
  layout?: BokehFieldLayout;
  /** Number of 3D depth slices spanning `[zMin, zMax]` (`4..14`, default `9`). */
  slices?: number;
  /** Particles per depth slice (`6..40`, default `18`). */
  pointsPerSlice?: number;
  /** Backmost depth in world units (default `-540`). */
  zMin?: number;
  /** Frontmost depth in world units (default `+340`). */
  zMax?: number;
  /** HDR color palette for luminous bokeh points. */
  colors?: readonly string[];
  /** HDR emissive intensity multiplier driving specular bokeh discs (default `4.2`). */
  emissive?: number;
  /** Motion speed multiplier (default `1.0`). */
  speed?: number;
  /** Deterministic random seed (default `7`). */
  seed?: number;
}

const DEFAULT_PALETTES: Record<BokehFieldLayout, readonly string[]> = {
  tidal: ['#FBBF24', '#F59E0B', '#A855F7', '#38BDF8', '#22D3EE', '#FDE68A'],
  orbital: ['#38BDF8', '#0EA5E9', '#7DD3FC', '#FB923C', '#F97316', '#FEF08A'],
  afterglow: ['#FDE68A', '#FBBF24', '#38BDF8', '#93C5FD', '#FB923C'],
};

function seededRand(seed: number): number {
  const x = Math.sin(seed * 91.3458 + 17.13) * 47453.5453;
  return x - Math.floor(x);
}

class BokehDepthSlice extends Node3D {
  public override readonly type = 'bokehDepthSlice';
  private readonly sliceIndex: number;
  private readonly totalSlices: number;
  private readonly layout: BokehFieldLayout;
  private readonly count: number;
  private readonly colors: readonly string[];
  private readonly speed: number;
  private readonly seed: number;

  constructor(opts: {
    id: string;
    sliceIndex: number;
    totalSlices: number;
    z: number;
    width: number;
    height: number;
    layout: BokehFieldLayout;
    count: number;
    colors: readonly string[];
    emissive: number;
    speed: number;
    seed: number;
    renderOrder: number;
  }) {
    super({
      id: opts.id,
      x: 0,
      y: 0,
      z: opts.z,
      width: opts.width,
      height: opts.height,
      emissive: opts.emissive,
      bloomBoost: 0.45,
      castShadow: false,
      dpr: 1,
      renderOrder: opts.renderOrder,
    });
    this.sliceIndex = opts.sliceIndex;
    this.totalSlices = opts.totalSlices;
    this.layout = opts.layout;
    this.count = opts.count;
    this.colors = opts.colors;
    this.speed = opts.speed;
    this.seed = opts.seed;
  }

  override getDirtyHash(t: number): string | null {
    const tick = Math.round(t * 60);
    return `bokehSlice:${this.seed}:${this.sliceIndex}:${this.layout}:${tick}`;
  }

  override renderSurface(ctx: CanvasRenderingContext2D, w: number, h: number, t: number): void {
    ctx.clearRect(0, 0, w, h);
    const depthFrac = this.totalSlices <= 1 ? 0.5 : this.sliceIndex / (this.totalSlices - 1);
    const time = t * this.speed;

    for (let i = 0; i < this.count; i++) {
      const id = this.seed * 1000 + this.sliceIndex * 97 + i * 13;
      const r1 = seededRand(id + 1);
      const r2 = seededRand(id + 2);
      const r3 = seededRand(id + 3);

      let px = 0;
      let py = 0;
      let radius = 4.5 + r3 * 6.5;
      let color = this.colors[Math.floor(r1 * this.colors.length) % this.colors.length];

      if (this.layout === 'tidal') {
        // Dual undulating 3D sine ribbons inspired by three-cinematic-dof "Tidal"
        const u = (i + r1 * 0.7) / this.count;
        const strand = i % 2 === 0 ? 1 : -1;
        const wavePhase = u * Math.PI * 2.4 - time * 0.85 + depthFrac * 2.2;
        px = (0.06 + u * 0.88) * w;
        const amp = h * (0.20 + 0.08 * Math.sin(depthFrac * Math.PI));
        py =
          h * 0.5 +
          strand * Math.sin(wavePhase) * amp +
          (r2 - 0.5) * h * 0.14 +
          Math.cos(wavePhase * 0.7 + depthFrac * 3.1) * h * 0.06;
        radius = 4.0 + r3 * 5.5;
        color =
          strand > 0
            ? this.colors[i % Math.min(3, this.colors.length)]
            : this.colors[(3 + (i % Math.max(1, this.colors.length - 3))) % this.colors.length];
      } else if (this.layout === 'orbital') {
        // Clean architectural bokeh lights: cool cyan in back, warm amber in front
        px = (0.06 + r1 * 0.88) * w;
        py = (0.08 + r2 * 0.84) * h + Math.sin(time * 0.55 + r1 * 6.28) * 18;
        radius = 5.0 + r3 * 6.0;
        const isFront = depthFrac > 0.62;
        color = isFront
          ? this.colors[Math.min(this.colors.length - 1, 3 + (i % 3))]
          : this.colors[i % Math.min(3, this.colors.length)];
      } else {
        // Rising fiber-optic stalks with luminous tips ("Afterglow")
        px = (0.04 + r1 * 0.92) * w + Math.sin(time * 0.7 + r2 * 6.28) * 14;
        const baseY = h * (0.28 + r2 * 0.64) + Math.cos(time * 0.45 + r1 * 5.0) * 16;
        py = baseY;
        radius = 3.5 + r3 * 5.0;

        // Delicate glowing stem descending from each light tip
        const stemGrad = ctx.createLinearGradient(px, py, px - 18, py + 190);
        stemGrad.addColorStop(0, color);
        stemGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.save();
        ctx.globalAlpha = 0.24;
        ctx.strokeStyle = stemGrad;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(px - 18 - r3 * 16, py + 185);
        ctx.stroke();
        ctx.restore();
      }

      // Crisp small HDR point source — the WebGPU analytical bokeh engine projects it into
      // razor-sharp hexagons or silky circular discs automatically!
      ctx.beginPath();
      ctx.arc(px, py, radius, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
    }
  }
}

/**
 * 3D depth-stratified HDR luminous bokeh field (`'tidal'`, `'orbital'`, `'afterglow'`).
 *
 * Emits crisp point-light sources across real 3D `z` depths so `GpuStage3D`'s analytical
 * multi-scale bokeh engine projects them into true razor-sharp polygonal hexagons or
 * buttery circular bokeh discs as they pass through the camera's focal plane.
 */
export class BokehField3D extends Group3D {
  public readonly layout: BokehFieldLayout;
  public readonly slices: BokehDepthSlice[] = [];

  constructor(opts: BokehField3DOptions = {}) {
    super({ ...opts });
    const layout = opts.layout ?? 'tidal';
    this.layout = layout;
    const sliceCount = clamp(Math.round(opts.slices ?? 9), 4, 14);
    const pointsPerSlice = clamp(Math.round(opts.pointsPerSlice ?? 18), 4, 48);
    const zMin = opts.zMin ?? -540;
    const zMax = opts.zMax ?? 340;
    const colors = opts.colors && opts.colors.length > 0 ? opts.colors : DEFAULT_PALETTES[layout];
    const emissive = opts.emissive ?? 4.2;
    const speed = opts.speed ?? 1.0;
    const seed = opts.seed ?? 7;
    const width = opts.width ?? 2200;
    const height = opts.height ?? 1240;

    for (let i = 0; i < sliceCount; i++) {
      const frac = sliceCount <= 1 ? 0.5 : i / (sliceCount - 1);
      const z = zMin + frac * (zMax - zMin);
      const slice = new BokehDepthSlice({
        id: `${this.id}-slice-${i}`,
        sliceIndex: i,
        totalSlices: sliceCount,
        z,
        width,
        height,
        layout,
        count: pointsPerSlice,
        colors,
        emissive,
        speed,
        seed,
        renderOrder: z < 0 ? 1 : 35,
      });
      this.add(slice);
      this.slices.push(slice);
    }
  }
}
