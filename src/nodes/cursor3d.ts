import { clamp } from '../math.js';
import {
  createDeferredAction,
  Prop,
  resolveEaseDuration,
  spring,
  type Action,
  type EaseSpec,
  type Vec3,
} from '../reactive.js';
import { mat4TransformPoint, Node3D, unpackVec3, type Node3DOptions } from '../stage.js';

export interface Cursor3DOptions extends Node3DOptions {
  color?: string;
  outlineColor?: string;
  rippleColor?: string;
}

export interface CursorMoveOptions {
  offsetX?: number;
  offsetY?: number;
  zOffset?: number;
  duration?: number;
  ease?: EaseSpec;
  delay?: number;
}

export interface CursorClickOptions {
  offsetX?: number;
  offsetY?: number;
  zOffset?: number;
  duration?: number;
  pressDuration?: number;
  releaseDuration?: number;
  rippleDuration?: number;
  targetDipScale?: number;
  delay?: number;
}

/**
 * 3D macOS-style vector cursor that glides with minimum-jerk trajectories onto tilted/nested
 * 3D surfaces and triggers tactile press scale-dips + expanding click ripple rings.
 */
export class Cursor3D extends Node3D {
  public override readonly type = 'cursor3d';

  public readonly rippleProgress = new Prop<number>(0, 'number');
  public readonly pressed = new Prop<number>(0, 'number');

  public color: string;
  public outlineColor: string;
  public rippleColor: string;

  constructor(opts: Cursor3DOptions = {}) {
    super({
      ...opts,
      width: opts.width ?? 64,
      height: opts.height ?? 64,
      renderOrder: opts.renderOrder ?? 100,
      castShadow: opts.castShadow ?? false,
    });
    this.color = opts.color ?? '#18181B';
    this.outlineColor = opts.outlineColor ?? '#FFFFFF';
    this.rippleColor = opts.rippleColor ?? '#2563EB';
  }

  /**
   * Moves the cursor smoothly (default `ease: 'minimumJerk'`) to a 3D world point or `Node3D`.
   * When targeting a `Node3D`, transforms `(offsetX, offsetY, zOffset)` through `target.getWorldMatrix(arrivalTime)`.
   */
  moveTo(target: Vec3 | Node3D, opts: CursorMoveOptions = {}): Action {
    return createDeferredAction((startTime) => {
      const ease: EaseSpec = opts.ease ?? 'minimumJerk';
      const duration = opts.duration ?? 0.65;
      const delay = Math.max(0, opts.delay ?? 0);
      const offsetX = opts.offsetX ?? 0;
      const offsetY = opts.offsetY ?? 0;
      const zOffset = opts.zOffset ?? 2;

      if (target instanceof Node3D) {
        const arrivalTime = startTime + delay + resolveEaseDuration(ease, duration);
        const wm = target.getWorldMatrix(arrivalTime);
        const [wx, wy, wz] = mat4TransformPoint(wm, offsetX, offsetY, zOffset);
        return this.position.to([wx, wy, wz], { duration, ease, delay });
      }

      const [tx, ty, tz] = unpackVec3(target);
      return this.position.to([tx + offsetX, ty + offsetY, tz + zOffset], {
        duration,
        ease,
        delay,
      });
    });
  }

  /**
   * Optionally glides to `target`, then performs a tactile press (`pressed` 0->1->0,
   * cursor scale 1->0.86->1, `target.scale` 1->`targetDipScale`->1) + expanding click ripple.
   */
  click(target?: Node3D, opts: CursorClickOptions = {}): Action {
    return createDeferredAction(() => {
      const pressDuration = opts.pressDuration ?? 0.09;
      const releaseDuration = opts.releaseDuration ?? 0.16;
      const rippleDuration = opts.rippleDuration ?? 0.42;
      const targetDipScale = opts.targetDipScale ?? 0.94;
      const delay = Math.max(0, opts.delay ?? 0);

      const pressActions: Action[] = [
        this.pressed.to(1, { duration: pressDuration, ease: 'easeOutCubic' }),
        this.scale.to(0.86, { duration: pressDuration, ease: 'easeOutCubic' }),
      ];
      if (target) {
        pressActions.push(
          target.scale.to(targetDipScale, { duration: pressDuration, ease: spring.snappy })
        );
      }

      const releaseActions: Action[] = [
        this.pressed.to(0, { duration: releaseDuration, ease: 'easeOutCubic' }),
        this.scale.to(1, { duration: releaseDuration, ease: spring.snappy }),
        this.rippleProgress.fromTo(0, 1, { duration: rippleDuration, ease: 'easeOutCubic' }),
      ];
      if (target) {
        releaseActions.push(
          target.scale.to(1, { duration: releaseDuration, ease: spring.snappy })
        );
      }

      const sequence: Action[] = [];
      if (target) {
        sequence.push(
          this.moveTo(target, {
            offsetX: opts.offsetX,
            offsetY: opts.offsetY,
            zOffset: opts.zOffset,
            duration: opts.duration,
            delay,
          })
        );
      } else if (delay > 0) {
        sequence.push({ kind: 'wait', duration: delay });
      }

      sequence.push({ kind: 'all', actions: pressActions });
      sequence.push({ kind: 'all', actions: releaseActions });
      return { kind: 'chain', actions: sequence };
    });
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  override getProps(): Prop<any>[] {
    return [...super.getProps(), this.rippleProgress, this.pressed];
  }

  override getDirtyHash(t: number): string | null {
    const w = Math.round(this.width.at(t));
    const h = Math.round(this.height.at(t));
    const ripple = Math.round(clamp(this.rippleProgress.at(t), 0, 1) * 100);
    const press = Math.round(clamp(this.pressed.at(t), 0, 1) * 100);
    return `cursor:${w}x${h}:${ripple}:${press}:${this.color}:${this.outlineColor}:${this.rippleColor}`;
  }

  override renderSurface(ctx: CanvasRenderingContext2D, w: number, h: number, t: number): void {
    const cx = w * 0.5;
    const cy = h * 0.5;
    const ripple = clamp(this.rippleProgress.at(t), 0, 1);
    const press = clamp(this.pressed.at(t), 0, 1);

    // Expanding circular click ripple ring centered on pointer tip
    if (ripple > 0.001 && ripple < 0.999) {
      const maxR = Math.min(w, h) * 0.44;
      const radius = 3 + ripple * maxR;
      const alpha = (1 - ripple) * 0.7;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.strokeStyle = this.rippleColor;
      ctx.lineWidth = Math.max(1.2, 2.8 * (1 - ripple * 0.6));
      ctx.stroke();
      ctx.restore();
    }

    // Crisp vector macOS arrow pointer anchored with tip at (cx, cy)
    const s = (Math.min(w, h) / 64) * (1 - press * 0.08);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(s, s);

    ctx.shadowColor = 'rgba(0, 0, 0, 0.28)';
    ctx.shadowBlur = 4;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 2;

    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, 22);
    ctx.lineTo(5.6, 16.8);
    ctx.lineTo(9.4, 24.4);
    ctx.lineTo(12.8, 22.7);
    ctx.lineTo(9.1, 15.2);
    ctx.lineTo(16.2, 15.2);
    ctx.closePath();

    ctx.fillStyle = this.color;
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = this.outlineColor;
    ctx.lineWidth = 1.8;
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.restore();
  }
}
