import { Prop, type Action, type EaseSpec } from '../reactive.js';
import { Node3D, type Node3DOptions } from '../stage.js';
import {
  DISPLAY_FONT_STACK,
  drawTrackedText,
  fnv1a32,
  safeMeasureWidth,
  TEXT_FONT_STACK,
  traceRoundedRect,
} from './utils.js';

export type MetricCounterTheme = 'dark' | 'light';

export interface MetricCounterOptions extends Node3DOptions {
  /** Starting numeric value (default `0`) */
  from?: number;
  /** Target numeric value */
  to: number;
  /** Number of decimal places (default `0`) */
  decimals?: number;
  /** Optional prefix rendered before the number (e.g. `'$'`) */
  prefix?: string;
  /** Optional suffix rendered after the number (e.g. `' fps'`, `' KB'`) */
  suffix?: string;
  /** Small uppercase tracked label above the metric */
  kicker?: string;
  /** Clean descriptor caption below the metric */
  label?: string;
  /** Optional struck-through before-value comparison badge (e.g. `'18.4 MB MP4'`) */
  compareFrom?: string;
  theme?: MetricCounterTheme;
  accent?: string;
  radius?: number;
}

export interface MetricCountOptions {
  from?: number;
  to?: number;
  duration?: number;
  ease?: EaseSpec;
  delay?: number;
}

/**
 * High-taste Vercel / Stripe / Apple Bento rolling tabular-nums metric card.
 * Keeps digits locked to a fixed tabular cell advance so rolling numerals never jitter horizontally.
 */
export class MetricCounter extends Node3D {
  public override readonly type = 'metricCounter';

  public readonly value: Prop<number>;
  public readonly initialFrom: number;
  public readonly targetTo: number;
  public decimals: number;
  public prefix: string;
  public suffix: string;
  public kicker?: string;
  public label?: string;
  public compareFrom?: string;
  public theme: MetricCounterTheme;
  public accent: string;
  public radius: number;

  constructor(opts: MetricCounterOptions) {
    super({
      ...opts,
      width: opts.width ?? 620,
      height: opts.height ?? 300,
      castShadow: opts.castShadow ?? true,
      dpr: opts.dpr ?? 2,
    });
    this.initialFrom = opts.from ?? 0;
    this.targetTo = opts.to;
    this.value = new Prop<number>(this.initialFrom, 'number');
    this.decimals = Math.max(0, Math.floor(opts.decimals ?? 0));
    this.prefix = opts.prefix ?? '';
    this.suffix = opts.suffix ?? '';
    this.kicker = opts.kicker;
    this.label = opts.label;
    this.compareFrom = opts.compareFrom;
    this.theme = opts.theme ?? 'dark';
    this.accent = opts.accent ?? '#FFD23F';
    this.radius = Math.max(0, opts.radius ?? 24);
  }

  /** Animates `value` smoothly from `from` to `to` (defaults to constructor `from` and `to`). */
  count(opts: MetricCountOptions = {}): Action {
    const from = opts.from ?? this.initialFrom;
    const to = opts.to ?? this.targetTo;
    return this.value.fromTo(from, to, {
      duration: opts.duration ?? 0.9,
      ease: opts.ease ?? 'easeOutExpo',
      delay: opts.delay,
    });
  }

  /** Formats a numeric value using fixed decimal places. */
  formatValue(v: number): string {
    const safe = Number.isFinite(v) ? v : 0;
    return safe.toFixed(this.decimals);
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  override getProps(): Prop<any>[] {
    return [...super.getProps(), this.value];
  }

  override getDirtyHash(t: number): string | null {
    const w = Math.round(this.width.at(t));
    const h = Math.round(this.height.at(t));
    const formatted = this.formatValue(this.value.at(t));
    const sig = [
      formatted,
      this.prefix,
      this.suffix,
      this.kicker ?? '',
      this.label ?? '',
      this.compareFrom ?? '',
      this.theme,
      this.accent,
      String(this.radius),
    ].join('::');
    return `metric:${w}x${h}:${fnv1a32(sig)}`;
  }

  override renderSurface(ctx: CanvasRenderingContext2D, w: number, h: number, t: number): void {
    const isDark = this.theme === 'dark';
    const r = this.radius;
    const pad = Math.round(Math.min(w, h) * 0.13);
    const bg = isDark ? '#18181B' : '#FFFFFF';
    const border = isDark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(24, 24, 27, 0.12)';
    const ink = isDark ? '#FFFFFF' : '#18181B';
    const muted = isDark ? 'rgba(244, 244, 245, 0.58)' : '#52525B';

    const numText = this.formatValue(this.value.at(t));

    ctx.save();
    traceRoundedRect(ctx, 0.5, 0.5, w - 1, h - 1, r);
    ctx.fillStyle = bg;
    ctx.fill();
    ctx.clip();

    // Crisp top hairline accent on dark Bento cards
    if (isDark) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.fillRect(0, 0, w, 1.5);
    }

    // Top metadata row: kicker (left) + optional struck-through compareFrom badge (right)
    const topY = pad + 8;
    ctx.textBaseline = 'middle';

    if (this.kicker) {
      const kFs = 15;
      ctx.font = `700 ${kFs}px ${TEXT_FONT_STACK}`;
      ctx.fillStyle = this.accent;
      drawTrackedText(ctx, this.kicker.toUpperCase(), pad, topY, kFs, kFs * 0.16, 'left');
    }

    if (this.compareFrom) {
      const cFs = 15;
      ctx.font = `600 ${cFs}px ${TEXT_FONT_STACK}`;
      const cTextW = safeMeasureWidth(ctx, this.compareFrom, cFs);
      const pillPadX = 12;
      const pillH = 28;
      const pillW = cTextW + pillPadX * 2;
      const pillX = w - pad - pillW;
      const pillY = topY - pillH * 0.5;

      traceRoundedRect(ctx, pillX, pillY, pillW, pillH, pillH * 0.5);
      ctx.fillStyle = isDark ? 'rgba(255, 255, 255, 0.07)' : '#F5F5F7';
      ctx.fill();

      ctx.fillStyle = muted;
      ctx.textAlign = 'center';
      ctx.fillText(this.compareFrom, pillX + pillW * 0.5, topY + 0.5);

      // Clean strikethrough bar across compareFrom
      ctx.strokeStyle = isDark ? 'rgba(244, 244, 245, 0.55)' : 'rgba(82, 82, 91, 0.58)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(pillX + pillPadX - 2, topY + 0.5);
      ctx.lineTo(pillX + pillW - pillPadX + 2, topY + 0.5);
      ctx.stroke();
    }

    // Center hero rolling tabular-nums readout
    const numFs = Math.min(104, Math.round(h * 0.34));
    const affFs = Math.round(numFs * 0.54);
    const metricY = h * 0.53;

    ctx.font = `800 ${numFs}px ${DISPLAY_FONT_STACK}`;
    const digitCellW = Math.max(safeMeasureWidth(ctx, '0', numFs), numFs * 0.58);
    const dotCellW = Math.max(safeMeasureWidth(ctx, '.', numFs), numFs * 0.28);

    let cursorX = pad;

    if (this.prefix) {
      ctx.font = `700 ${affFs}px ${DISPLAY_FONT_STACK}`;
      ctx.fillStyle = this.accent;
      ctx.textAlign = 'left';
      ctx.fillText(this.prefix, cursorX, metricY + numFs * 0.06);
      cursorX += safeMeasureWidth(ctx, this.prefix, affFs) + 4;
    }

    // Tabular character rendering so digits never shift sideways while rolling
    ctx.font = `800 ${numFs}px ${DISPLAY_FONT_STACK}`;
    ctx.fillStyle = ink;
    for (const ch of numText) {
      const isDigit = ch >= '0' && ch <= '9';
      const cellW = isDigit ? digitCellW : ch === '.' ? dotCellW : safeMeasureWidth(ctx, ch, numFs);
      ctx.textAlign = 'center';
      ctx.fillText(ch, cursorX + cellW * 0.5, metricY);
      cursorX += cellW;
    }

    if (this.suffix) {
      ctx.font = `700 ${affFs}px ${DISPLAY_FONT_STACK}`;
      ctx.fillStyle = this.accent;
      ctx.textAlign = 'left';
      ctx.fillText(this.suffix, cursorX + 6, metricY + numFs * 0.12);
    }

    // Bottom caption label
    if (this.label) {
      const lFs = 20;
      ctx.font = `500 ${lFs}px ${TEXT_FONT_STACK}`;
      ctx.fillStyle = muted;
      ctx.textAlign = 'left';
      ctx.fillText(this.label, pad, h - pad - 4, w - pad * 2);
    }

    ctx.restore();

    // Crisp 1px outer border
    ctx.save();
    traceRoundedRect(ctx, 0.5, 0.5, w - 1, h - 1, r);
    ctx.strokeStyle = border;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
  }
}
