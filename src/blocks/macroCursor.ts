import { clamp } from '../math.js';
import { createChainAction, Prop, spring, type Action } from '../reactive.js';
import { Node3D, type Node3DOptions } from '../stage.js';

export interface MacroCursorOptions extends Node3DOptions {
  /** Core arrow fill color (default '#F1F5FF'). */
  fillColor?: string;
  /** Luminous rim stroke color (default '#D8E8FF'). */
  strokeColor?: string;
  /** Soft optical halation glow color (default '#60A5FA'). */
  glowColor?: string;
  /** Initial arrow interior opacity 0..1 (default 0.22 — frosted outline at macro close-up, animate to 0.96 as camera pulls back). */
  fillOpacity?: number;
  /** Stroke width in reference 360px space (default 10). */
  strokeWidth?: number;
  /** Enable 3D perspective OLED RGB subpixel matrix on the cursor plane (default true). */
  oledMatrix?: boolean;
  /** OLED subpixel pitch in local units (default 5.2). */
  oledPitch?: number;
  /** OLED subpixel intensity 0..1 (default 0.92). */
  oledIntensity?: number;
}

/**
 * High-resolution luminous 3D macro pointer cursor with optional perspective-locked
 * OLED RGB subpixel matrix and animatable interior `fillOpacity` (translucent glowing
 * wireframe outline at extreme macro close-up -> solid bright cursor as the lens pulls back).
 */
export class MacroCursor extends Node3D {
  public override readonly type = 'macroCursor';

  public readonly fillOpacity: Prop<number>;
  public readonly pressed: Prop<number>;

  public fillColor: string;
  public strokeColor: string;
  public glowColor: string;
  public strokeWidth: number;

  constructor(opts: MacroCursorOptions = {}) {
    const useOled = opts.oledMatrix ?? true;
    super({
      ...opts,
      width: opts.width ?? 360,
      height: opts.height ?? 360,
      emissive: opts.emissive ?? 0.35,
      bloomBoost: opts.bloomBoost ?? 0.45,
      renderOrder: opts.renderOrder ?? 90,
      castShadow: opts.castShadow ?? false,
      dpr: opts.dpr ?? 2,
      oled: opts.oled ?? (useOled
        ? {
            enabled: true,
            intensity: opts.oledIntensity ?? 0.92,
            pitch: opts.oledPitch ?? 5.2,
          }
        : undefined),
    });

    this.fillColor = opts.fillColor ?? '#F1F5FF';
    this.strokeColor = opts.strokeColor ?? '#DCEAFF';
    this.glowColor = opts.glowColor ?? '#60A5FA';
    this.strokeWidth = opts.strokeWidth ?? 10;
    this.fillOpacity = new Prop<number>(clamp(opts.fillOpacity ?? 0.22, 0, 1), 'number');
    this.pressed = new Prop<number>(0, 'number');
  }

  /** Crisp tactile press-and-release scale dip (`1 -> 0.84 -> 1`). */
  clickDip(opts: { pressDuration?: number; releaseDuration?: number; delay?: number } = {}): Action {
    const press = opts.pressDuration ?? 0.08;
    const release = opts.releaseDuration ?? 0.16;
    const delay = Math.max(0, opts.delay ?? 0);
    const steps: Action[] = [];
    if (delay > 0) {
      steps.push({ kind: 'wait', duration: delay });
    }
    steps.push(this.pressed.to(1, { duration: press, ease: 'easeOutCubic' }));
    steps.push(this.pressed.to(0, { duration: release, ease: spring.snappy }));
    return createChainAction(steps);
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  override getProps(): Prop<any>[] {
    return [...super.getProps(), this.fillOpacity, this.pressed];
  }

  override getDirtyHash(t: number): string | null {
    const w = Math.round(this.width.at(t));
    const h = Math.round(this.height.at(t));
    const fill = Math.round(clamp(this.fillOpacity.at(t), 0, 1) * 100);
    const press = Math.round(clamp(this.pressed.at(t), 0, 1) * 100);
    return `macroCursor:${w}x${h}:${fill}:${press}:${this.fillColor}:${this.strokeColor}:${this.glowColor}:${this.strokeWidth}`;
  }

  override renderSurface(ctx: CanvasRenderingContext2D, w: number, h: number, t: number): void {
    const fillOp = clamp(this.fillOpacity.at(t), 0, 1);
    const press = clamp(this.pressed.at(t), 0, 1);
    const s = (Math.min(w, h) / 360) * (1 - press * 0.12);

    ctx.save();
    ctx.translate(w * 0.5, h * 0.5);
    ctx.scale(s, s);

    // Clean sharp pointer arrow centered optically around (0, 0)
    const buildPath = () => {
      ctx.beginPath();
      ctx.moveTo(-76, -118); // tip
      ctx.lineTo(-10, 114); // bottom-left wing
      ctx.lineTo(32, 34); // inner notch
      ctx.lineTo(116, -2); // right wing
      ctx.closePath();
    };

    // Soft internal blue/white gradient sheen (matches translucent macro OLED cursor)
    buildPath();
    const grad = ctx.createLinearGradient(-76, -118, 100, 90);
    grad.addColorStop(0, `rgba(241, 245, 255, ${0.14 + fillOp * 0.86})`);
    grad.addColorStop(0.55, `rgba(219, 234, 254, ${0.10 + fillOp * 0.84})`);
    grad.addColorStop(1, `rgba(147, 197, 253, ${0.22 + fillOp * 0.72})`);
    ctx.fillStyle = grad;
    ctx.fill();

    // Outer optical halation rim pass
    ctx.save();
    buildPath();
    ctx.strokeStyle = this.glowColor;
    ctx.lineWidth = this.strokeWidth * 2.1;
    ctx.lineJoin = 'round';
    ctx.shadowColor = this.glowColor;
    ctx.shadowBlur = 24;
    ctx.globalAlpha = 0.58;
    ctx.stroke();
    ctx.restore();

    // Razor-sharp inner glowing rim stroke
    buildPath();
    ctx.strokeStyle = this.strokeColor;
    ctx.lineWidth = this.strokeWidth;
    ctx.lineJoin = 'round';
    ctx.shadowColor = this.strokeColor;
    ctx.shadowBlur = 10;
    ctx.stroke();

    ctx.restore();
  }
}
