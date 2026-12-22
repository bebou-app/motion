import type { BeatGrid } from '../beats.js';
import { createAllAction, type Action } from '../reactive.js';
import { Node3D, type Node3DOptions, type Stage } from '../stage.js';
import {
  createHorizontalGradient,
  DISPLAY_FONT_STACK,
  drawAccentIcon,
  drawTrackedText,
  fnv1a32,
  measureTrackedTextWidth,
  TEXT_FONT_STACK,
  type AccentIconKind,
} from './utils.js';

export type KineticTheme = 'dark' | 'light';

export type KineticWordSegment =
  | string
  | {
      text: string;
      color?: string;
      gradient?: string[];
      icon?: AccentIconKind;
      iconColor?: string;
    };

export interface KineticWordOptions extends Node3DOptions {
  text: string;
  segments?: KineticWordSegment[];
  theme?: KineticTheme;
  color?: string;
  gradient?: string[];
  kicker?: string;
  subtext?: string;
  /** Miniature digit or word optically tucked inside giant single-character countdown numbers. */
  nested?: string;
  fontSize?: number;
  accentIcon?: AccentIconKind;
  accentColor?: string;
}

export interface KineticCue {
  text: string;
  beats: number;
  theme?: KineticTheme;
  bg?: string;
  color?: string;
  gradient?: string[];
  kicker?: string;
  subtext?: string;
  nested?: string;
  fontSize?: number;
  scale?: number;
  segments?: KineticWordSegment[];
  accentIcon?: AccentIconKind;
  accentColor?: string;
  bloomBoost?: number;
}

export interface KineticSequenceOptions {
  startBeat?: number;
  punchScale?: number;
  darkBg?: string;
  lightBg?: string;
}

interface NormalizedSegment {
  text: string;
  color?: string;
  gradient?: string[];
  icon?: AccentIconKind;
  iconColor?: string;
}

function autoKineticFontSize(charCount: number): number {
  if (charCount <= 1) return 380;
  if (charCount <= 8) return 184;
  if (charCount <= 14) return 140;
  if (charCount <= 22) return 104;
  return 80;
}

/**
 * Full-impact Apple Keynote / *Don't Blink* kinetic typography node.
 * Renders razor-sharp HiDPI Canvas2D display type with tight optical tracking,
 * multi-color segments, inline analytical vector icons, and nested countdown accents.
 */
export class KineticWord extends Node3D {
  public override readonly type = 'kineticWord';

  public text: string;
  public segments?: KineticWordSegment[];
  public theme: KineticTheme;
  public color?: string;
  public gradient?: string[];
  public kicker?: string;
  public subtext?: string;
  public nested?: string;
  public fontSize?: number;
  public accentIcon?: AccentIconKind;
  public accentColor?: string;

  constructor(opts: KineticWordOptions) {
    super({
      ...opts,
      width: opts.width ?? 1380,
      height: opts.height ?? 520,
      castShadow: opts.castShadow ?? false,
      dpr: opts.dpr ?? 2,
    });
    this.text = opts.text;
    this.segments = opts.segments;
    this.theme = opts.theme ?? 'dark';
    this.color = opts.color;
    this.gradient = opts.gradient;
    this.kicker = opts.kicker;
    this.subtext = opts.subtext;
    this.nested = opts.nested;
    this.fontSize = opts.fontSize;
    this.accentIcon = opts.accentIcon;
    this.accentColor = opts.accentColor;
  }

  private getNormalizedSegments(): NormalizedSegment[] {
    if (this.segments && this.segments.length > 0) {
      return this.segments.map((seg) => (typeof seg === 'string' ? { text: seg } : seg));
    }
    return [
      {
        text: this.text,
        color: this.color,
        gradient: this.gradient,
      },
    ];
  }

  private getEffectiveFontSize(): number {
    if (this.fontSize !== undefined) return this.fontSize;
    const combined = this.segments
      ? this.segments.map((s) => (typeof s === 'string' ? s : s.text)).join('')
      : this.text;
    return autoKineticFontSize(Array.from(combined.trim()).length);
  }

  override getDirtyHash(t: number): string | null {
    const w = Math.round(this.width.at(t));
    const h = Math.round(this.height.at(t));
    const segKey = this.segments
      ? this.segments
          .map((s) =>
            typeof s === 'string'
              ? s
              : `${s.text}|${s.color ?? ''}|${s.gradient?.join(',') ?? ''}|${s.icon ?? ''}|${s.iconColor ?? ''}`
          )
          .join(';')
      : '';
    const sig = [
      this.text,
      segKey,
      this.theme,
      this.color ?? '',
      this.gradient?.join(',') ?? '',
      this.kicker ?? '',
      this.subtext ?? '',
      this.nested ?? '',
      String(this.fontSize ?? 'auto'),
      this.accentIcon ?? '',
      this.accentColor ?? '',
    ].join('::');
    return `kword:${w}x${h}:${fnv1a32(sig)}`;
  }

  override renderSurface(ctx: CanvasRenderingContext2D, w: number, h: number, _t: number): void {
    const isDark = this.theme === 'dark';
    const defaultInk = isDark ? '#FFFFFF' : '#09090B';
    const mutedInk = isDark ? 'rgba(255, 255, 255, 0.56)' : 'rgba(9, 9, 11, 0.52)';
    const accentDefault = this.accentColor ?? '#FFD23F';

    const segs = this.getNormalizedSegments();
    let fontSize = this.getEffectiveFontSize();
    const maxLineW = w * 0.92;

    const measureTotalRow = (fs: number): { totalW: number; iconSize: number; iconGap: number } => {
      const tracking = -fs * 0.045;
      ctx.font = `800 ${fs}px ${DISPLAY_FONT_STACK}`;
      const iconSize = fs * 0.68;
      const iconGap = fs * 0.22;
      let totalW = 0;
      for (const seg of segs) {
        if (seg.icon) {
          totalW += iconSize + (seg.text.length > 0 ? iconGap : 0);
        }
        if (seg.text.length > 0) {
          totalW += measureTrackedTextWidth(ctx, seg.text, fs, tracking);
        }
      }
      if (this.accentIcon) {
        totalW += iconGap + iconSize;
      }
      return { totalW, iconSize, iconGap };
    };

    // Optically fit oversized text cleanly inside the viewport quad without clipping
    let metrics = measureTotalRow(fontSize);
    if (metrics.totalW > maxLineW && metrics.totalW > 0) {
      const ratio = maxLineW / metrics.totalW;
      fontSize = Math.max(28, Math.floor(fontSize * ratio));
      metrics = measureTotalRow(fontSize);
    }

    const tracking = -fontSize * 0.045;
    const hasKicker = Boolean(this.kicker && this.kicker.trim().length > 0);
    const hasSubtext = Boolean(this.subtext && this.subtext.trim().length > 0);

    // Center main display word with subtle optical vertical balance
    const mainY = h * 0.5 + (hasKicker && !hasSubtext ? 18 : !hasKicker && hasSubtext ? -16 : 0);

    ctx.save();
    ctx.textBaseline = 'middle';

    // Kicker label above word
    if (hasKicker && this.kicker) {
      const kickerSize = Math.max(16, Math.min(24, Math.round(fontSize * 0.16)));
      const kickerY = Math.max(kickerSize + 10, mainY - fontSize * 0.62 - 14);
      ctx.font = `700 ${kickerSize}px ${TEXT_FONT_STACK}`;
      ctx.fillStyle = this.accentColor ?? mutedInk;
      drawTrackedText(
        ctx,
        this.kicker.toUpperCase(),
        w * 0.5,
        kickerY,
        kickerSize,
        kickerSize * 0.18,
        'center'
      );
    }

    // Main display row (segments + inline icons)
    ctx.font = `800 ${fontSize}px ${DISPLAY_FONT_STACK}`;
    let cursorX = (w - metrics.totalW) * 0.5;

    for (const seg of segs) {
      if (seg.icon) {
        const iconCx = cursorX + metrics.iconSize * 0.5;
        drawAccentIcon(
          ctx,
          seg.icon,
          iconCx,
          mainY,
          metrics.iconSize,
          seg.iconColor ?? seg.color ?? accentDefault
        );
        cursorX += metrics.iconSize + (seg.text.length > 0 ? metrics.iconGap : 0);
      }
      if (seg.text.length > 0) {
        const segW = measureTrackedTextWidth(ctx, seg.text, fontSize, tracking);
        if (seg.gradient && seg.gradient.length > 0) {
          ctx.fillStyle = createHorizontalGradient(ctx, cursorX, cursorX + segW, seg.gradient);
        } else {
          ctx.fillStyle = seg.color ?? this.color ?? defaultInk;
        }
        drawTrackedText(ctx, seg.text, cursorX, mainY, fontSize, tracking, 'left');
        cursorX += segW;
      }
    }

    if (this.accentIcon) {
      cursorX += metrics.iconGap;
      drawAccentIcon(
        ctx,
        this.accentIcon,
        cursorX + metrics.iconSize * 0.5,
        mainY,
        metrics.iconSize,
        accentDefault
      );
    }

    // Optional miniature nested digit/word tucked optically inside giant single-char countdowns
    if (this.nested && this.nested.trim().length > 0) {
      const nestedSize = Math.max(20, Math.round(fontSize * 0.16));
      ctx.font = `800 ${nestedSize}px ${DISPLAY_FONT_STACK}`;
      ctx.fillStyle = this.accentColor ?? (isDark ? '#FFD23F' : '#D3336A');
      drawTrackedText(
        ctx,
        this.nested,
        w * 0.5 + fontSize * 0.03,
        mainY + fontSize * 0.11,
        nestedSize,
        -nestedSize * 0.03,
        'center'
      );
    }

    // Subtext caption below word
    if (hasSubtext && this.subtext) {
      const subSize = Math.max(20, Math.min(30, Math.round(fontSize * 0.22)));
      const subY = Math.min(h - subSize - 10, mainY + fontSize * 0.58 + 18);
      ctx.font = `500 ${subSize}px ${TEXT_FONT_STACK}`;
      ctx.fillStyle = mutedInk;
      drawTrackedText(ctx, this.subtext, w * 0.5, subY, subSize, -subSize * 0.015, 'center');
    }

    ctx.restore();
  }
}

/**
 * Orchestrates a rhythmic *Don't Blink* kinetic word sequence locked to a `BeatGrid`.
 * Performs zero-frame hard background flips, crisp opacity handoffs, micro-scale punches,
 * and cleanly hides the final word at the end of its beat span.
 */
export function kineticSequence(
  stage: Stage,
  beat: BeatGrid,
  cues: KineticCue[],
  opts: KineticSequenceOptions = {}
): Action {
  const startBeat = opts.startBeat ?? 0;
  const punchScale = opts.punchScale ?? 1.07;
  const darkBg = opts.darkBg ?? '#09090B';
  const lightBg = opts.lightBg ?? '#FFFFFF';

  const words: KineticWord[] = cues.map((cue, idx) => {
    const word = new KineticWord({
      id: `kinetic-word-${idx}`,
      text: cue.text,
      segments: cue.segments,
      theme: cue.theme ?? 'dark',
      color: cue.color,
      gradient: cue.gradient,
      kicker: cue.kicker,
      subtext: cue.subtext,
      nested: cue.nested,
      fontSize: cue.fontSize,
      accentIcon: cue.accentIcon,
      accentColor: cue.accentColor,
      scale: cue.scale ?? 1,
      bloomBoost: cue.bloomBoost ?? 0,
      opacity: 0,
    });
    stage.add(word);
    return word;
  });

  const scheduled: Action[] = [];
  let cursorBeat = startBeat;

  for (let i = 0; i < cues.length; i++) {
    const cue = cues[i];
    const word = words[i];
    const cueDur = beat.dur(cue.beats);
    const theme = cue.theme ?? 'dark';
    const bg = cue.bg ?? (theme === 'light' ? lightBg : darkBg);
    const baseScale = cue.scale ?? 1;
    const punchDur = Math.min(0.14, cueDur * 0.45);

    const beatActions: Action[] = [
      stage.background.to(bg, { duration: 0 }),
      word.opacity.to(1, { duration: 0 }),
      word.scale.fromTo(punchScale * baseScale, baseScale, {
        duration: punchDur,
        ease: 'easeOutCubic',
      }),
    ];
    if (i > 0) {
      beatActions.push(words[i - 1].opacity.to(0, { duration: 0 }));
    }

    scheduled.push(beat.on(cursorBeat, ...beatActions));
    cursorBeat += cue.beats;
  }

  if (words.length > 0) {
    scheduled.push(beat.on(cursorBeat, words[words.length - 1].opacity.to(0, { duration: 0 })));
  }

  return createAllAction(scheduled);
}
