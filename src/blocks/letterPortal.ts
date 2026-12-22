import { clamp } from '../math.js';
import {
  createAllAction,
  createChainAction,
  createWaitAction,
  type Action,
} from '../reactive.js';
import { Node3D, type Node3DOptions, type Stage } from '../stage.js';
import {
  DISPLAY_FONT_STACK,
  fnv1a32,
  safeMeasureWidth,
} from './utils.js';

export type LetterPortalTheme = 'light' | 'dark';

export interface LetterPortalOptions extends Node3DOptions {
  /** Word to dive through (default `'Motion'`) */
  word?: string;
  /** Character index whose optical counter is centered at `(0, 0)` */
  focusIndex?: number;
  /** `'light'` renders bold `#09090B` type on `#FFFFFF`; `'dark'` renders `#FFFFFF` on `#09090B` */
  theme?: LetterPortalTheme;
  /** Optional subtle highlight color for the portal glyph */
  accentColor?: string;
  /** Display font size in world units (default `290`) */
  fontSize?: number;
}

export interface LetterPortalDiveOptions {
  /** Total dive transition duration in seconds (default `0.9`) */
  duration?: number;
  /** Fraction of duration spent holding the readable word before accelerating (default `0.32`) */
  holdRatio?: number;
  /** Stage background color snapped to once the glyph fills the frame (default `'#09090B'`) */
  nextBg?: string;
  /** Target zoom scale multiplier at the end of the dive (default `24`) */
  maxScale?: number;
}

const PORTAL_CANDIDATES = new Set(['o', 'O', 'e', 'E', 'a', 'A', '0']);

function pickFocusIndex(word: string, explicit?: number): number {
  const chars = Array.from(word);
  if (chars.length === 0) return 0;
  if (explicit !== undefined && Number.isFinite(explicit)) {
    return clamp(Math.floor(explicit), 0, chars.length - 1);
  }
  for (let i = 0; i < chars.length; i++) {
    if (PORTAL_CANDIDATES.has(chars[i])) return i;
  }
  return Math.floor(chars.length / 2);
}

/**
 * Iconic Apple *Don't Blink* zoom-through-letter portal transition.
 * Centers the target glyph's counter optically at `(0, 0)` so exponential `scale`
 * dives seamlessly through the letterform into the next scene.
 */
export class LetterPortal extends Node3D {
  public override readonly type = 'letterPortal';

  public word: string;
  public focusIndex: number;
  public theme: LetterPortalTheme;
  public accentColor?: string;
  public fontSize: number;

  constructor(opts: LetterPortalOptions = {}) {
    super({
      ...opts,
      width: opts.width ?? 2400,
      height: opts.height ?? 960,
      opacity: opts.opacity ?? 0,
      castShadow: opts.castShadow ?? false,
      dpr: opts.dpr ?? 2,
    });
    this.word = opts.word ?? 'Motion';
    this.focusIndex = pickFocusIndex(this.word, opts.focusIndex);
    this.theme = opts.theme ?? 'light';
    this.accentColor = opts.accentColor;
    this.fontSize = opts.fontSize ?? 290;
  }

  /** Measures exact optical offset `(dx, dy)` in world px from centered word origin to focus glyph counter. */
  private measureFocusOffset(): [number, number] {
    const chars = Array.from(this.word);
    if (chars.length === 0) return [0, 0];
    const focusIdx = clamp(this.focusIndex, 0, chars.length - 1);
    const fs = this.fontSize;
    const tracking = -fs * 0.04;
    const focusChar = chars[focusIdx];
    const isLowerCounter = focusChar >= 'a' && focusChar <= 'z';

    // Try real browser Canvas2D glyph measurement first for pixel-exact optical centering
    let ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null = null;
    if (typeof OffscreenCanvas !== 'undefined') {
      ctx = new OffscreenCanvas(16, 16).getContext('2d');
    } else if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
      ctx = document.createElement('canvas').getContext('2d');
    }

    if (ctx) {
      ctx.font = `800 ${fs}px ${DISPLAY_FONT_STACK}`;
      const widths = chars.map((ch) => safeMeasureWidth(ctx as CanvasRenderingContext2D, ch, fs));
      const totalW = widths.reduce((a, b) => a + b, 0) + tracking * Math.max(0, chars.length - 1);
      let focusCenter = 0;
      for (let i = 0; i < focusIdx; i++) {
        focusCenter += widths[i] + tracking;
      }
      focusCenter += widths[focusIdx] * 0.5;
      // In Stage +Y-up coordinates, lowercase counter sits slightly below baseline midline (negative Y in +Y-up)
      const dy = isLowerCounter ? -fs * 0.045 : 0;
      return [focusCenter - totalW * 0.5, dy];
    }

    // Deterministic fallback in headless Node without Canvas
    const charW = (ch: string): number => {
      if (ch === 'i' || ch === 'l' || ch === 'I' || ch === '!' || ch === '.') return fs * 0.28;
      if (ch === 't' || ch === 'f' || ch === 'r' || ch === 'j') return fs * 0.38;
      if (ch === 'm' || ch === 'w' || ch === 'M' || ch === 'W') return fs * 0.86;
      return ch >= 'A' && ch <= 'Z' ? fs * 0.72 : fs * 0.58;
    };
    const widths = chars.map(charW);
    const totalW = widths.reduce((a, b) => a + b, 0) + tracking * Math.max(0, chars.length - 1);
    let focusCenter = 0;
    for (let i = 0; i < focusIdx; i++) {
      focusCenter += widths[i] + tracking;
    }
    focusCenter += widths[focusIdx] * 0.5;
    return [focusCenter - totalW * 0.5, isLowerCounter ? -fs * 0.045 : 0];
  }

  /**
   * Executes the full typographic portal dive: holds the centered word briefly,
   * accelerates `scale` exponentially (`1 -> 26`) while gliding the target glyph's counter
   * straight into `(0, 0)`, flips `stage.background` to `nextBg`, and fades seamlessly at exit.
   */
  dive(stage: Stage, opts: LetterPortalDiveOptions = {}): Action {
    const duration = Math.max(0.05, opts.duration ?? 0.9);
    const holdRatio = clamp(opts.holdRatio ?? 0.18, 0, 0.85);
    const holdDur = duration * holdRatio;
    const zoomDur = Math.max(0.01, duration - holdDur);
    const bgFlipAt = duration * 0.92;
    const maxScale = opts.maxScale ?? 26;
    const portalBg = this.theme === 'light' ? '#FFFFFF' : '#09090B';
    const nextBg = opts.nextBg ?? '#09090B';
    const [offsetX, offsetY] = this.measureFocusOffset();
    const targetShiftX = -offsetX * maxScale;
    const targetShiftY = -offsetY * maxScale;

    return createAllAction([
      stage.background.to(portalBg, { duration: 0 }),
      createChainAction([
        this.opacity.to(1, { duration: 0 }),
        createWaitAction(Math.max(0, duration - 0.08)),
        this.opacity.to(0, { duration: 0.08, ease: 'easeInCubic' }),
      ]),
      createChainAction([
        this.x.to(0, { duration: 0 }),
        createWaitAction(holdDur),
        this.x.fromTo(0, targetShiftX, { duration: zoomDur, ease: 'easeInExpo' }),
      ]),
      createChainAction([
        this.y.to(0, { duration: 0 }),
        createWaitAction(holdDur),
        this.y.fromTo(0, targetShiftY, { duration: zoomDur, ease: 'easeInExpo' }),
      ]),
      createChainAction([
        this.scale.to(1, { duration: 0 }),
        createWaitAction(holdDur),
        this.scale.fromTo(1, maxScale, { duration: zoomDur, ease: 'easeInExpo' }),
      ]),
      createChainAction([
        createWaitAction(bgFlipAt),
        stage.background.to(nextBg, { duration: 0 }),
      ]),
    ]);
  }

  override getDirtyHash(t: number): string | null {
    const w = Math.round(this.width.at(t));
    const h = Math.round(this.height.at(t));
    const sig = `${this.word}:${this.focusIndex}:${this.theme}:${this.accentColor ?? ''}:${this.fontSize}`;
    return `lportal:${w}x${h}:${fnv1a32(sig)}`;
  }

  override renderSurface(ctx: CanvasRenderingContext2D, w: number, h: number, _t: number): void {
    const chars = Array.from(this.word);
    if (chars.length === 0) return;

    const focusIdx = clamp(this.focusIndex, 0, chars.length - 1);
    const ink = this.theme === 'light' ? '#09090B' : '#FFFFFF';
    const fs = this.fontSize;
    const tracking = -fs * 0.04;

    ctx.save();
    ctx.font = `800 ${fs}px ${DISPLAY_FONT_STACK}`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';

    const widths = chars.map((ch) => safeMeasureWidth(ctx, ch, fs));
    const totalW = widths.reduce((a, b) => a + b, 0) + tracking * Math.max(0, chars.length - 1);

    // Center the full word optically at (w / 2, h / 2) so the hold frame never clips
    const startX = (w - totalW) * 0.5;
    const focusChar = chars[focusIdx];
    const isLowerCounter = focusChar >= 'a' && focusChar <= 'z';
    const baselineY = h * 0.5 - (isLowerCounter ? fs * 0.04 : 0);

    let cursorX = startX;
    for (let i = 0; i < chars.length; i++) {
      ctx.fillStyle = i === focusIdx && this.accentColor ? this.accentColor : ink;
      ctx.fillText(chars[i], cursorX, baselineY);
      cursorX += widths[i] + tracking;
    }

    ctx.restore();
  }
}
