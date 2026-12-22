import { clamp } from '../math.js';
import { createAllAction, Prop, type Action, type TweenOptions } from '../reactive.js';
import { Node3D, type Node3DOptions } from '../stage.js';
import { fnv1a32, traceRoundedRect } from './utils.js';

export interface EdgeGlowFrameOptions extends Node3DOptions {
  /** Chromatic glow palette stops rotated smoothly around the viewport border */
  palette?: string[];
  /** Glow band thickness in world units (default `56`) */
  thickness?: number;
  /** Outer corner radius in world units (default `28`) */
  cornerRadius?: number;
  /** Chromatic rotation speed in radians/second (default `1.4`) */
  speed?: number;
  /** Reactive glow intensity `0..2` (default `1`) */
  intensity?: number;
}

const DEFAULT_PALETTE = ['#FF6B35', '#EC4899', '#A855F7', '#38BDF8', '#FFD23F'];

/**
 * Apple Intelligence / Spatial GPU animated chromatic edge aura.
 * Renders a hollow multi-layer luminous perimeter with zero center occlusion
 * so underlying 3D scenes stay crisp and undarkened.
 */
export class EdgeGlowFrame extends Node3D {
  public override readonly type = 'edgeGlowFrame';

  public palette: string[];
  public thickness: number;
  public cornerRadius: number;
  public speed: number;
  public readonly intensity: Prop<number>;

  constructor(opts: EdgeGlowFrameOptions = {}) {
    super({
      ...opts,
      width: opts.width ?? 1480,
      height: opts.height ?? 836,
      z: opts.z ?? 6,
      stylize: opts.stylize ?? false,
      bloomBoost: opts.bloomBoost ?? 0.65,
      renderOrder: opts.renderOrder ?? 50,
      castShadow: opts.castShadow ?? false,
      dpr: opts.dpr ?? 1,
    });
    this.palette = opts.palette && opts.palette.length > 0 ? [...opts.palette] : [...DEFAULT_PALETTE];
    this.thickness = Math.max(8, opts.thickness ?? 56);
    this.cornerRadius = Math.max(0, opts.cornerRadius ?? 28);
    this.speed = opts.speed ?? 1.4;
    this.intensity = new Prop<number>(opts.intensity ?? 1, 'number');
  }

  /** Smoothly illuminates the chromatic edge aura (`opacity -> 1`, `intensity -> 1`). */
  ignite(opts: TweenOptions = {}): Action {
    const tween: TweenOptions = {
      duration: 0.45,
      ease: 'easeOutCubic',
      ...opts,
    };
    return createAllAction([this.opacity.to(1, tween), this.intensity.to(1, tween)]);
  }

  /** Smoothly fades out the edge aura (`opacity -> 0`). */
  extinguish(opts: TweenOptions = {}): Action {
    return this.opacity.to(0, {
      duration: 0.35,
      ease: 'easeInCubic',
      ...opts,
    });
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  override getProps(): Prop<any>[] {
    return [...super.getProps(), this.intensity];
  }

  override getDirtyHash(t: number): string | null {
    const w = Math.round(this.width.at(t));
    const h = Math.round(this.height.at(t));
    const qTime = Math.round(t * 60);
    const qIntensity = Math.round(clamp(this.intensity.at(t), 0, 2) * 100);
    const palKey = fnv1a32(this.palette.join(','));
    return `eglow:${w}x${h}:${qTime}:${qIntensity}:${this.thickness}:${this.cornerRadius}:${this.speed}:${palKey}`;
  }

  override renderSurface(ctx: CanvasRenderingContext2D, w: number, h: number, t: number): void {
    const inten = clamp(this.intensity.at(t), 0, 2);
    if (inten <= 0.005) return;

    const pal = this.palette.length > 0 ? this.palette : DEFAULT_PALETTE;
    const cx = w * 0.5;
    const cy = h * 0.5;
    const diag = Math.hypot(w, h) * 0.52;
    const angle = t * this.speed;

    const buildRotatingGrad = (ang: number): CanvasGradient => {
      const dx = Math.cos(ang) * diag;
      const dy = Math.sin(ang) * diag;
      const grad = ctx.createLinearGradient(cx - dx, cy - dy, cx + dx, cy + dy);
      const count = pal.length;
      for (let i = 0; i <= count; i++) {
        grad.addColorStop(i / count, pal[i % count]);
      }
      return grad;
    };

    const primaryGrad = buildRotatingGrad(angle);
    const secondaryGrad = buildRotatingGrad(-angle * 0.72 + Math.PI * 0.5);
    const th = this.thickness;
    const r = this.cornerRadius;

    ctx.save();
    // Clip cleanly to the outer viewport bounds
    traceRoundedRect(ctx, 0, 0, w, h, r);
    ctx.clip();

    // Silky smooth multi-pass Gaussian perimeter glow with soft inner feather (zero 8-bit inner cutoff box)
    const hasFilter = typeof ctx.filter === 'string';
    const blurWide = Math.round(clamp(th * 1.15, 24, 72));
    const blurTight = Math.round(clamp(th * 0.35, 10, 26));

    if (hasFilter) {
      // Pass 1: Wide velvety inward-bleeding chromatic aura pushed slightly outside edge so tail tapers smoothly
      ctx.save();
      ctx.filter = `blur(${blurWide}px)`;
      ctx.globalAlpha = clamp(0.52 * inten, 0, 0.8);
      ctx.strokeStyle = primaryGrad;
      ctx.lineWidth = th * 1.15;
      traceRoundedRect(ctx, -th * 0.15, -th * 0.15, w + th * 0.3, h + th * 0.3, r);
      ctx.stroke();
      ctx.restore();

      // Pass 2: Counter-rotating secondary chromatic wash for living iridescent shift
      ctx.save();
      ctx.filter = `blur(${Math.round(blurWide * 0.72)}px)`;
      ctx.globalAlpha = clamp(0.42 * inten, 0, 0.72);
      ctx.strokeStyle = secondaryGrad;
      ctx.lineWidth = th * 0.75;
      traceRoundedRect(ctx, -th * 0.1, -th * 0.1, w + th * 0.2, h + th * 0.2, r);
      ctx.stroke();
      ctx.restore();

      // Pass 3: Tight luminous perimeter core hugging the viewport edge
      ctx.save();
      ctx.filter = `blur(${blurTight}px)`;
      ctx.globalAlpha = clamp(0.75 * inten, 0, 0.95);
      ctx.strokeStyle = primaryGrad;
      ctx.lineWidth = Math.max(8, th * 0.32);
      traceRoundedRect(ctx, 0, 0, w, h, r);
      ctx.stroke();
      ctx.restore();
    } else {
      // Headless Canvas fallback without CSS filter support: smooth continuous radial corner lobes + soft perimeter stroke
      ctx.save();
      ctx.globalAlpha = clamp(0.45 * inten, 0, 0.85);
      ctx.strokeStyle = primaryGrad;
      ctx.lineWidth = th * 0.9;
      traceRoundedRect(ctx, 0, 0, w, h, r);
      ctx.stroke();
      ctx.restore();
    }

    // Whisper-clean chromatic outer bezel gleam (no hard inner cut)
    ctx.save();
    ctx.globalAlpha = clamp(0.75 * inten, 0, 0.95);
    ctx.strokeStyle = primaryGrad;
    ctx.lineWidth = 4;
    traceRoundedRect(ctx, 1, 1, w - 2, h - 2, Math.max(0, r - 1));
    ctx.stroke();
    ctx.restore();

    ctx.restore();
  }
}
