import { clamp, lerp } from '../math.js';
import {
  createChainAction,
  createWaitAction,
  Prop,
  type Action,
  type EaseSpec,
} from '../reactive.js';
import { Node3D, type Node3DOptions } from '../stage.js';
import {
  DISPLAY_FONT_STACK,
  drawTrackedText,
  fnv1a32,
  measureTrackedTextWidth,
} from './utils.js';

export type SpecScrollTheme = 'dark' | 'light';

export interface SpecScrollWallOptions extends Node3DOptions {
  lines: string[];
  theme?: SpecScrollTheme;
  /** Optional 0-based line index highlighted in `accent` */
  highlightIndex?: number;
  accent?: string;
  fontSize?: number;
  lineHeight?: number;
  progress?: number;
}

export interface SpecScrollOptions {
  duration?: number;
  ease?: EaseSpec;
  fadeOut?: boolean;
  delay?: number;
}

/**
 * Iconic fast-scrolling spec wall from Apple *Don't Blink*.
 * Streams optically centered SF Pro display lines bottom-to-top with a smooth
 * `destination-in` top/bottom vignette alpha mask.
 */
export class SpecScrollWall extends Node3D {
  public override readonly type = 'specScrollWall';

  public lines: string[];
  public theme: SpecScrollTheme;
  public highlightIndex?: number;
  public accent: string;
  public fontSize: number;
  public lineHeight: number;
  public readonly progress: Prop<number>;

  constructor(opts: SpecScrollWallOptions) {
    super({
      ...opts,
      width: opts.width ?? 1380,
      height: opts.height ?? 820,
      castShadow: opts.castShadow ?? false,
      dpr: opts.dpr ?? 2,
    });
    this.lines = opts.lines;
    this.theme = opts.theme ?? 'dark';
    this.highlightIndex = opts.highlightIndex;
    this.accent = opts.accent ?? '#FFD23F';
    this.fontSize = opts.fontSize ?? 54;
    this.lineHeight = opts.lineHeight ?? 1.28;
    this.progress = new Prop<number>(opts.progress ?? 0, 'number');
  }

  /** Reveals the wall, scrolls `progress` from `0 -> 1`, and optionally snaps `opacity` to `0` at end. */
  scroll(opts: SpecScrollOptions = {}): Action {
    const duration = Math.max(0.05, opts.duration ?? 1.8);
    const ease: EaseSpec = opts.ease ?? 'easeInOutCubic';
    const fadeOut = opts.fadeOut ?? true;
    const steps: Action[] = [];
    if (opts.delay && opts.delay > 0) {
      steps.push(createWaitAction(opts.delay));
    }
    steps.push(this.opacity.to(1, { duration: 0 }));
    steps.push(this.progress.fromTo(0, 1, { duration, ease }));
    if (fadeOut) {
      steps.push(this.opacity.to(0, { duration: 0 }));
    }
    return createChainAction(steps);
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  override getProps(): Prop<any>[] {
    return [...super.getProps(), this.progress];
  }

  override getDirtyHash(t: number): string | null {
    const w = Math.round(this.width.at(t));
    const h = Math.round(this.height.at(t));
    const qProg = Math.round(clamp(this.progress.at(t), 0, 1) * 1000);
    const sig = `${this.theme}:${this.highlightIndex ?? -1}:${this.accent}:${this.fontSize}:${this.lineHeight}:${this.lines.join('\n')}`;
    return `specwall:${w}x${h}:${qProg}:${fnv1a32(sig)}`;
  }

  override renderSurface(ctx: CanvasRenderingContext2D, w: number, h: number, t: number): void {
    if (this.lines.length === 0) return;

    const isDark = this.theme === 'dark';
    const baseInk = isDark ? '#FFFFFF' : '#09090B';
    const p = clamp(this.progress.at(t), 0, 1);
    const fs = this.fontSize;
    const step = fs * this.lineHeight;
    const totalH = Math.max(0, (this.lines.length - 1) * step);

    // Sweep cleanly bottom-to-top so every line crosses optical center
    const startY = h * 0.82;
    const endY = h * 0.18 - totalH;
    const baseY = lerp(startY, endY, p);
    const maxLineW = w * 0.9;

    ctx.save();
    ctx.textBaseline = 'middle';

    for (let i = 0; i < this.lines.length; i++) {
      const y = baseY + i * step;
      if (y < -step || y > h + step) continue;

      const text = this.lines[i];
      const isHighlight = this.highlightIndex === i;

      let lineFs = fs;
      const tracking = -lineFs * 0.035;
      ctx.font = `800 ${lineFs}px ${DISPLAY_FONT_STACK}`;
      const measured = measureTrackedTextWidth(ctx, text, lineFs, tracking);
      if (measured > maxLineW && measured > 0) {
        lineFs = Math.max(22, Math.floor(lineFs * (maxLineW / measured)));
        ctx.font = `800 ${lineFs}px ${DISPLAY_FONT_STACK}`;
      }

      // Subtle center focus emphasis so the middle band pops crisply
      const distNorm = Math.abs(y - h * 0.5) / (h * 0.5);
      const focusAlpha = isHighlight ? 1 : clamp(1 - distNorm * 0.28, 0.58, 1);

      ctx.save();
      ctx.globalAlpha = focusAlpha;
      ctx.fillStyle = isHighlight ? this.accent : baseInk;
      drawTrackedText(ctx, text, w * 0.5, y, lineFs, -lineFs * 0.035, 'center');
      ctx.restore();
    }

    // Smooth top and bottom 16% vertical alpha-fade mask
    ctx.globalCompositeOperation = 'destination-in';
    const maskGrad = ctx.createLinearGradient(0, 0, 0, h);
    maskGrad.addColorStop(0, 'rgba(0, 0, 0, 0)');
    maskGrad.addColorStop(0.16, 'rgba(0, 0, 0, 1)');
    maskGrad.addColorStop(0.84, 'rgba(0, 0, 0, 1)');
    maskGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = maskGrad;
    ctx.fillRect(0, 0, w, h);

    ctx.restore();
  }
}
