import { clamp } from '../math.js';
import { Prop, spring, type Action, type TweenOptions } from '../reactive.js';
import { Node3D, type Node3DOptions } from '../stage.js';
import {
  fnv1a32,
  MONO_FONT_STACK,
  safeMeasureWidth,
  TEXT_FONT_STACK,
  traceRoundedRect,
} from './utils.js';

export type CommandPaletteTheme = 'dark' | 'light';

export interface CommandPaletteItem {
  label: string;
  shortcut?: string;
  category?: string;
  accent?: string;
}

export interface CommandPalette3DOptions extends Node3DOptions {
  /** Query string typed progressively via `progress` */
  query: string;
  placeholder?: string;
  items: CommandPaletteItem[];
  /** Highlighted item index (animates smoothly via `select()`) */
  activeIndex?: number;
  /** Initial typing progress `0..1` (default `0`) */
  progress?: number;
  theme?: CommandPaletteTheme;
  accent?: string;
  radius?: number;
}

/**
 * Iconic Linear / Raycast / Cursor `⌘K` spotlight command bar in 3D space.
 * Supports progressive query typing, smoothly gliding row selection, keycap badges,
 * and Spatial Glass refraction out of the box.
 */
export class CommandPalette3D extends Node3D {
  public override readonly type = 'commandPalette3d';

  public query: string;
  public placeholder: string;
  public items: CommandPaletteItem[];
  public readonly progress: Prop<number>;
  public readonly activeIndex: Prop<number>;
  public theme: CommandPaletteTheme;
  public accent: string;
  public radius: number;

  constructor(opts: CommandPalette3DOptions) {
    super({
      ...opts,
      width: opts.width ?? 780,
      height: opts.height ?? 410,
      castShadow: opts.castShadow ?? true,
      dpr: opts.dpr ?? 2,
      glass: opts.glass ?? { ior: 1.12, roughness: 0.25, rimSpecular: 0.7 },
    });
    this.query = opts.query;
    this.placeholder = opts.placeholder ?? 'Type a command or search...';
    this.items = opts.items;
    this.progress = new Prop<number>(opts.progress ?? 0, 'number');
    this.activeIndex = new Prop<number>(opts.activeIndex ?? 0, 'number');
    this.theme = opts.theme ?? 'dark';
    this.accent = opts.accent ?? '#FFD23F';
    this.radius = Math.max(0, opts.radius ?? 20);
  }

  /** Progressively types `query` from `0 -> 1`. */
  typeQuery(opts: TweenOptions = {}): Action {
    return this.progress.fromTo(0, 1, {
      duration: 0.9,
      ease: 'linear',
      ...opts,
    });
  }

  /** Alias for `typeQuery()` — progressively types `query` from `0 -> 1`. */
  search(opts: TweenOptions = {}): Action {
    return this.typeQuery(opts);
  }

  /** Smoothly glides the active selection highlight to `index`. */
  select(index: number, opts: TweenOptions = {}): Action {
    return this.activeIndex.to(index, {
      duration: 0.24,
      ease: spring.snappy,
      ...opts,
    });
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  override getProps(): Prop<any>[] {
    return [...super.getProps(), this.progress, this.activeIndex];
  }

  private getVisibleChars(t: number): number {
    return Math.round(clamp(this.progress.at(t), 0, 1) * this.query.length);
  }

  private isCaretOn(t: number, visChars: number): boolean {
    if (visChars < this.query.length) return true;
    return Math.floor(Math.max(0, t) * 2) % 2 === 0;
  }

  override getDirtyHash(t: number): string | null {
    const w = Math.round(this.width.at(t));
    const h = Math.round(this.height.at(t));
    const visChars = this.getVisibleChars(t);
    const caretOn = this.isCaretOn(t, visChars) ? 1 : 0;
    const qActive = Math.round(this.activeIndex.at(t) * 100);
    const itemsSig = this.items
      .map((it) => `${it.label}|${it.shortcut ?? ''}|${it.category ?? ''}|${it.accent ?? ''}`)
      .join(';');
    const sig = `${this.query}:${this.placeholder}:${this.theme}:${this.accent}:${this.radius}:${itemsSig}`;
    return `cmdp:${w}x${h}:${visChars}:${caretOn}:${qActive}:${fnv1a32(sig)}`;
  }

  override renderSurface(ctx: CanvasRenderingContext2D, w: number, h: number, t: number): void {
    const isDark = this.theme === 'dark';
    const r = this.radius;
    const bg = isDark ? '#141418' : '#FFFFFF';
    const border = isDark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(24, 24, 27, 0.12)';
    const divider = isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(24, 24, 27, 0.08)';
    const ink = isDark ? '#F4F4F5' : '#18181B';
    const muted = isDark ? '#71717A' : '#71717A';
    const rowHighlightBg = isDark ? 'rgba(255, 255, 255, 0.09)' : '#F5F5F7';
    const keycapBg = isDark ? 'rgba(255, 255, 255, 0.08)' : '#F5F5F7';
    const keycapBorder = isDark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(24, 24, 27, 0.12)';

    const headerH = 74;
    const footerH = 38;
    const padX = 24;
    const visChars = this.getVisibleChars(t);
    const typed = this.query.slice(0, visChars);

    ctx.save();
    traceRoundedRect(ctx, 0.5, 0.5, w - 1, h - 1, r);
    ctx.fillStyle = bg;
    ctx.fill();
    ctx.clip();

    // Top specular hairline
    if (isDark) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
      ctx.fillRect(0, 0, w, 1.25);
    }

    // Analytical search magnifier icon in header
    const iconCx = padX + 12;
    const iconCy = headerH * 0.5;
    ctx.save();
    ctx.strokeStyle = muted;
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(iconCx - 2, iconCy - 2, 8.5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(iconCx + 4.5, iconCy + 4.5);
    ctx.lineTo(iconCx + 10, iconCy + 10);
    ctx.stroke();
    ctx.restore();

    // Query input text + blinking accent caret
    const queryX = padX + 38;
    const queryFs = 23;
    ctx.font = `500 ${queryFs}px ${TEXT_FONT_STACK}`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';

    if (typed.length > 0) {
      ctx.fillStyle = ink;
      ctx.fillText(typed, queryX, headerH * 0.5);
    } else {
      ctx.fillStyle = muted;
      ctx.fillText(this.placeholder, queryX, headerH * 0.5);
    }

    if (this.isCaretOn(t, visChars)) {
      const typedW = typed.length > 0 ? safeMeasureWidth(ctx, typed, queryFs) : 0;
      ctx.fillStyle = this.accent;
      traceRoundedRect(ctx, queryX + typedW + 2, headerH * 0.5 - 13, 2.5, 26, 1.25);
      ctx.fill();
    }

    // Right-aligned ESC keycap
    const escW = 44;
    const escH = 26;
    const escX = w - padX - escW;
    const escY = (headerH - escH) * 0.5;
    traceRoundedRect(ctx, escX, escY, escW, escH, 6);
    ctx.fillStyle = keycapBg;
    ctx.fill();
    ctx.strokeStyle = keycapBorder;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.font = `600 11px ${MONO_FONT_STACK}`;
    ctx.fillStyle = muted;
    ctx.textAlign = 'center';
    ctx.fillText('ESC', escX + escW * 0.5, escY + escH * 0.5 + 0.5);

    // Header divider
    ctx.fillStyle = divider;
    ctx.fillRect(0, headerH, w, 1);

    // Command list rows
    const listTop = headerH + 12;
    const availH = Math.max(40, h - headerH - footerH - 24);
    const maxVisible = Math.max(1, Math.min(this.items.length, Math.floor(availH / 52)));
    const rowH = Math.min(56, Math.floor(availH / Math.max(1, maxVisible)));
    const activeFloat =
      this.items.length > 0 ? clamp(this.activeIndex.at(t), 0, this.items.length - 1) : 0;
    const nearestActive = Math.round(activeFloat);

    // Smoothly gliding active highlight pill
    if (this.items.length > 0 && activeFloat < maxVisible) {
      const pillY = listTop + activeFloat * rowH;
      const activeAccent = this.items[nearestActive]?.accent ?? this.accent;
      traceRoundedRect(ctx, 12, pillY, w - 24, rowH - 4, 12);
      ctx.fillStyle = rowHighlightBg;
      ctx.fill();

      // Precision left accent rail
      traceRoundedRect(ctx, 12, pillY + 10, 3.5, Math.max(12, rowH - 24), 2);
      ctx.fillStyle = activeAccent;
      ctx.fill();
    }

    for (let i = 0; i < maxVisible; i++) {
      const item = this.items[i];
      const ry = listTop + i * rowH;
      const cy = ry + (rowH - 4) * 0.5;
      const isSelected = i === nearestActive;
      const itemAccent = item.accent ?? this.accent;

      // Subtle bullet / dot indicator
      ctx.beginPath();
      ctx.arc(padX + 10, cy, isSelected ? 4.5 : 3, 0, Math.PI * 2);
      ctx.fillStyle = isSelected ? itemAccent : isDark ? 'rgba(255,255,255,0.22)' : 'rgba(24,24,27,0.2)';
      ctx.fill();

      // Label
      ctx.font = `${isSelected ? 600 : 500} 18px ${TEXT_FONT_STACK}`;
      ctx.fillStyle = isSelected ? ink : isDark ? '#D4D4D8' : '#3F3F46';
      ctx.textAlign = 'left';
      ctx.fillText(item.label, padX + 28, cy);

      // Right-aligned shortcut keycap + optional category tag
      let rightX = w - padX;
      if (item.shortcut) {
        const scFs = 13;
        ctx.font = `600 ${scFs}px ${MONO_FONT_STACK}`;
        const scW = safeMeasureWidth(ctx, item.shortcut, scFs) + 16;
        const scH = 26;
        rightX -= scW;
        traceRoundedRect(ctx, rightX, cy - scH * 0.5, scW, scH, 6);
        ctx.fillStyle = keycapBg;
        ctx.fill();
        ctx.strokeStyle = keycapBorder;
        ctx.lineWidth = 1;
        ctx.stroke();

        ctx.fillStyle = isSelected ? ink : muted;
        ctx.textAlign = 'center';
        ctx.fillText(item.shortcut, rightX + scW * 0.5, cy + 0.5);
        rightX -= 12;
      }

      if (item.category) {
        ctx.font = `500 13px ${TEXT_FONT_STACK}`;
        ctx.fillStyle = muted;
        ctx.textAlign = 'right';
        ctx.fillText(item.category, rightX, cy);
      }
    }

    // Bottom status bar
    const footerY = h - footerH;
    ctx.fillStyle = isDark ? 'rgba(255, 255, 255, 0.03)' : '#F5F5F7';
    ctx.fillRect(0, footerY, w, footerH);
    ctx.fillStyle = divider;
    ctx.fillRect(0, footerY, w, 1);

    ctx.font = `500 12px ${TEXT_FONT_STACK}`;
    ctx.fillStyle = muted;
    ctx.textAlign = 'left';
    ctx.fillText('↑↓ Navigate   ↵ Select', padX, footerY + footerH * 0.5);

    ctx.font = `600 12px ${MONO_FONT_STACK}`;
    ctx.textAlign = 'right';
    ctx.fillText('⌘K', w - padX, footerY + footerH * 0.5);

    ctx.restore();

    // Precision outer border
    ctx.save();
    traceRoundedRect(ctx, 0.5, 0.5, w - 1, h - 1, r);
    ctx.strokeStyle = border;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
  }
}
