import {
  createAllAction,
  spring,
  type Action,
  type EaseSpec,
  type TweenOptions,
} from '../reactive.js';
import { Node3D, type Node3DOptions } from '../stage.js';
import {
  DISPLAY_FONT_STACK,
  drawTrackedText,
  fnv1a32,
  measureTrackedTextWidth,
  safeMeasureWidth,
  TEXT_FONT_STACK,
  traceRoundedRect,
} from './utils.js';

export type ProductCardVariant = 'silicon' | 'bento' | 'glass';
export type ProductCardTheme = 'dark' | 'light';

export interface ProductCard3DOptions extends Node3DOptions {
  variant?: ProductCardVariant;
  theme?: ProductCardTheme;
  kicker?: string;
  title: string;
  subtitle?: string;
  accent?: string;
  pills?: string[];
  radius?: number;
}

export interface ProductCardRevealOptions {
  duration?: number;
  fromZ?: number;
  fromRotY?: number;
  fromScale?: number;
  ease?: EaseSpec;
  delay?: number;
}

function defaultCardDimensions(variant: ProductCardVariant): [number, number, number] {
  switch (variant) {
    case 'silicon':
      return [520, 520, 36];
    case 'glass':
      return [680, 380, 28];
    case 'bento':
    default:
      return [780, 360, 28];
  }
}

/**
 * High-taste 3D hero card in three Apple / design-engineer variants:
 * - `'silicon'`: brushed anodized titanium/aluminum hardware chip die
 * - `'bento'`: crisp Apple Bento anchor card with pills and precision border
 * - `'glass'`: frosted Spatial Glass floating UI card with specular rim
 */
export class ProductCard3D extends Node3D {
  public override readonly type = 'productCard3d';

  public variant: ProductCardVariant;
  public theme: ProductCardTheme;
  public kicker?: string;
  public title: string;
  public subtitle?: string;
  public accent: string;
  public pills?: string[];
  public radius: number;

  constructor(opts: ProductCard3DOptions) {
    const variant = opts.variant ?? 'bento';
    const [defW, defH, defR] = defaultCardDimensions(variant);
    super({
      ...opts,
      width: opts.width ?? defW,
      height: opts.height ?? defH,
      castShadow: opts.castShadow ?? true,
      dpr: opts.dpr ?? 2,
      glass:
        opts.glass ??
        (variant === 'glass' ? { ior: 1.14, roughness: 0.24, rimSpecular: 0.78 } : undefined),
    });
    this.variant = variant;
    this.theme = opts.theme ?? 'dark';
    this.kicker = opts.kicker;
    this.title = opts.title;
    this.subtitle = opts.subtitle;
    this.accent = opts.accent ?? '#FFD23F';
    this.pills = opts.pills;
    this.radius = Math.max(0, opts.radius ?? defR);
  }

  /** Crisp 3D spring reveal (`opacity 0->1`, `scale 0.86->1`, `rotY -14->0`, `z -80->initial`). */
  reveal(opts: ProductCardRevealOptions = {}): Action {
    const fromZ = opts.fromZ ?? -80;
    const fromRotY = opts.fromRotY ?? -14;
    const fromScale = opts.fromScale ?? 0.86;
    const delay = opts.delay;
    const tween: TweenOptions = {
      duration: opts.duration,
      ease: opts.ease ?? spring.snappy,
      delay,
    };
    const fadeDur = opts.duration !== undefined ? Math.min(0.28, opts.duration * 0.55) : 0.24;
    return createAllAction([
      this.opacity.fromTo(0, 1, { duration: fadeDur, ease: 'easeOutCubic', delay }),
      this.scale.fromTo(fromScale, 1, tween),
      this.rotY.fromTo(fromRotY, 0, tween),
      this.z.fromTo(fromZ, this.z.initial, tween),
    ]);
  }

  override getDirtyHash(t: number): string | null {
    const w = Math.round(this.width.at(t));
    const h = Math.round(this.height.at(t));
    const sig = [
      this.variant,
      this.theme,
      this.kicker ?? '',
      this.title,
      this.subtitle ?? '',
      this.accent,
      this.pills?.join('|') ?? '',
      String(this.radius),
    ].join('::');
    return `pcard:${w}x${h}:${fnv1a32(sig)}`;
  }

  override renderSurface(ctx: CanvasRenderingContext2D, w: number, h: number, _t: number): void {
    if (this.variant === 'silicon') {
      this.renderSilicon(ctx, w, h);
    } else if (this.variant === 'glass') {
      this.renderGlass(ctx, w, h);
    } else {
      this.renderBento(ctx, w, h);
    }
  }

  private renderSilicon(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    const isDark = this.theme === 'dark';
    const r = this.radius;

    ctx.save();
    traceRoundedRect(ctx, 1, 1, w - 2, h - 2, r);
    const bodyGrad = ctx.createLinearGradient(0, 0, w, h);
    if (isDark) {
      bodyGrad.addColorStop(0, '#2B2B31');
      bodyGrad.addColorStop(0.32, '#1A1A1F');
      bodyGrad.addColorStop(0.68, '#26262C');
      bodyGrad.addColorStop(1, '#121216');
    } else {
      bodyGrad.addColorStop(0, '#F6F6F9');
      bodyGrad.addColorStop(0.35, '#E4E4EA');
      bodyGrad.addColorStop(0.7, '#F2F2F6');
      bodyGrad.addColorStop(1, '#D7D7E0');
    }
    ctx.fillStyle = bodyGrad;
    ctx.fill();
    ctx.clip();

    // Subtle diagonal machined specular sheen
    const sheen = ctx.createLinearGradient(0, 0, w * 0.85, h * 0.85);
    sheen.addColorStop(0, isDark ? 'rgba(255,255,255,0.09)' : 'rgba(255,255,255,0.65)');
    sheen.addColorStop(0.45, 'rgba(255,255,255,0)');
    sheen.addColorStop(1, isDark ? 'rgba(0,0,0,0.28)' : 'rgba(0,0,0,0.06)');
    ctx.fillStyle = sheen;
    ctx.fillRect(0, 0, w, h);

    // Inner chamfered hardware die recess
    const inset = Math.round(Math.min(w, h) * 0.055);
    traceRoundedRect(ctx, inset, inset, w - inset * 2, h - inset * 2, Math.max(8, r - inset * 0.45));
    ctx.strokeStyle = isDark ? 'rgba(255,255,255,0.1)' : 'rgba(24,24,27,0.12)';
    ctx.lineWidth = 1.25;
    ctx.stroke();

    // Precision corner registration marks
    const dotOffset = inset + 16;
    const dotColor = isDark ? 'rgba(255,255,255,0.22)' : 'rgba(24,24,27,0.22)';
    const corners: Array<[number, number]> = [
      [dotOffset, dotOffset],
      [w - dotOffset, dotOffset],
      [dotOffset, h - dotOffset],
      [w - dotOffset, h - dotOffset],
    ];
    for (const [dx, dy] of corners) {
      ctx.beginPath();
      ctx.arc(dx, dy, 2.5, 0, Math.PI * 2);
      ctx.fillStyle = dotColor;
      ctx.fill();
    }

    // Geometric silicon emblem above title
    const emblemSize = Math.min(w, h) * 0.14;
    const emblemCx = w * 0.5;
    const emblemCy = h * 0.29;
    traceRoundedRect(
      ctx,
      emblemCx - emblemSize * 0.5,
      emblemCy - emblemSize * 0.5,
      emblemSize,
      emblemSize,
      emblemSize * 0.24
    );
    ctx.strokeStyle = isDark ? 'rgba(255,255,255,0.34)' : 'rgba(24,24,27,0.34)';
    ctx.lineWidth = 2;
    ctx.stroke();

    const coreSize = emblemSize * 0.46;
    traceRoundedRect(
      ctx,
      emblemCx - coreSize * 0.5,
      emblemCy - coreSize * 0.5,
      coreSize,
      coreSize,
      coreSize * 0.24
    );
    ctx.fillStyle = this.accent;
    ctx.fill();

    // Micro die pins around emblem
    ctx.strokeStyle = isDark ? 'rgba(255,255,255,0.24)' : 'rgba(24,24,27,0.24)';
    ctx.lineWidth = 1.6;
    for (let i = -1; i <= 1; i++) {
      const offset = i * emblemSize * 0.24;
      // Top & bottom pins
      ctx.beginPath();
      ctx.moveTo(emblemCx + offset, emblemCy - emblemSize * 0.5);
      ctx.lineTo(emblemCx + offset, emblemCy - emblemSize * 0.5 - 9);
      ctx.moveTo(emblemCx + offset, emblemCy + emblemSize * 0.5);
      ctx.lineTo(emblemCx + offset, emblemCy + emblemSize * 0.5 + 9);
      // Left & right pins
      ctx.moveTo(emblemCx - emblemSize * 0.5, emblemCy + offset);
      ctx.lineTo(emblemCx - emblemSize * 0.5 - 9, emblemCy + offset);
      ctx.moveTo(emblemCx + emblemSize * 0.5, emblemCy + offset);
      ctx.lineTo(emblemCx + emblemSize * 0.5 + 9, emblemCy + offset);
      ctx.stroke();
    }

    ctx.textBaseline = 'middle';

    // Kicker
    if (this.kicker) {
      const kSize = 18;
      ctx.font = `700 ${kSize}px ${TEXT_FONT_STACK}`;
      ctx.fillStyle = isDark ? this.accent : '#18181B';
      drawTrackedText(ctx, this.kicker.toUpperCase(), w * 0.5, h * 0.44, kSize, kSize * 0.18, 'center');
    }

    // Hero title (auto-fit)
    let titleFs = Math.min(86, Math.round(w * 0.165));
    ctx.font = `800 ${titleFs}px ${DISPLAY_FONT_STACK}`;
    const measured = measureTrackedTextWidth(ctx, this.title, titleFs, -titleFs * 0.04);
    if (measured > w * 0.8 && measured > 0) {
      titleFs = Math.max(30, Math.floor(titleFs * ((w * 0.8) / measured)));
      ctx.font = `800 ${titleFs}px ${DISPLAY_FONT_STACK}`;
    }
    ctx.fillStyle = isDark ? '#FFFFFF' : '#09090B';
    drawTrackedText(ctx, this.title, w * 0.5, h * 0.57, titleFs, -titleFs * 0.04, 'center');

    // Subtitle
    if (this.subtitle) {
      const subFs = 23;
      ctx.font = `600 ${subFs}px ${TEXT_FONT_STACK}`;
      ctx.fillStyle = isDark ? 'rgba(255,255,255,0.72)' : 'rgba(9,9,11,0.72)';
      drawTrackedText(ctx, this.subtitle, w * 0.5, h * 0.72, subFs, 0.2, 'center');
    }

    // Accent luminous power strip along bottom
    const stripW = w * 0.34;
    const stripH = 4;
    traceRoundedRect(ctx, (w - stripW) * 0.5, h - inset - 22, stripW, stripH, 2);
    ctx.fillStyle = this.accent;
    ctx.fill();

    ctx.restore();

    // Precision outer metallic bevel stroke
    ctx.save();
    traceRoundedRect(ctx, 1, 1, w - 2, h - 2, r);
    const bevelGrad = ctx.createLinearGradient(0, 0, w, h);
    bevelGrad.addColorStop(0, isDark ? 'rgba(255,255,255,0.34)' : 'rgba(255,255,255,0.9)');
    bevelGrad.addColorStop(0.5, isDark ? 'rgba(255,255,255,0.1)' : 'rgba(24,24,27,0.14)');
    bevelGrad.addColorStop(1, isDark ? 'rgba(255,255,255,0.18)' : 'rgba(24,24,27,0.22)');
    ctx.strokeStyle = bevelGrad;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();
  }

  private renderBento(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    const isDark = this.theme === 'dark';
    const r = this.radius;
    const pad = Math.round(Math.min(w, h) * 0.125);

    ctx.save();
    traceRoundedRect(ctx, 0.5, 0.5, w - 1, h - 1, r);
    ctx.fillStyle = isDark ? '#18181B' : '#FFFFFF';
    ctx.fill();
    ctx.clip();

    // Subtle top edge highlight for dark anchor cards
    if (isDark) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.fillRect(0, 0, w, 1.5);
    }

    this.renderCardCopyAndPills(ctx, w, h, pad, isDark);
    ctx.restore();

    ctx.save();
    traceRoundedRect(ctx, 0.5, 0.5, w - 1, h - 1, r);
    ctx.strokeStyle = isDark ? 'rgba(255, 255, 255, 0.22)' : 'rgba(24, 24, 27, 0.14)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();
  }

  private renderGlass(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    const isDark = this.theme === 'dark';
    const r = this.radius;
    const pad = Math.round(Math.min(w, h) * 0.12);

    ctx.save();
    traceRoundedRect(ctx, 0.5, 0.5, w - 1, h - 1, r);
    const glassGrad = ctx.createLinearGradient(0, 0, w * 0.4, h);
    if (isDark) {
      glassGrad.addColorStop(0, 'rgba(38, 38, 44, 0.78)');
      glassGrad.addColorStop(1, 'rgba(20, 20, 24, 0.66)');
    } else {
      glassGrad.addColorStop(0, 'rgba(255, 255, 255, 0.84)');
      glassGrad.addColorStop(1, 'rgba(244, 244, 248, 0.68)');
    }
    ctx.fillStyle = glassGrad;
    ctx.fill();
    ctx.clip();

    // Specular diagonal glass sheen
    const sheen = ctx.createLinearGradient(0, 0, w, h * 0.7);
    sheen.addColorStop(0, isDark ? 'rgba(255,255,255,0.14)' : 'rgba(255,255,255,0.55)');
    sheen.addColorStop(0.45, 'rgba(255,255,255,0)');
    ctx.fillStyle = sheen;
    ctx.fillRect(0, 0, w, h);

    // Top rim luminous highlight
    ctx.fillStyle = isDark ? 'rgba(255,255,255,0.28)' : 'rgba(255,255,255,0.92)';
    ctx.fillRect(r * 0.6, 0.75, w - r * 1.2, 1.5);

    this.renderCardCopyAndPills(ctx, w, h, pad, isDark);
    ctx.restore();

    ctx.save();
    traceRoundedRect(ctx, 0.5, 0.5, w - 1, h - 1, r);
    ctx.strokeStyle = isDark ? 'rgba(255, 255, 255, 0.24)' : 'rgba(24, 24, 27, 0.14)';
    ctx.lineWidth = 1.25;
    ctx.stroke();
    ctx.restore();
  }

  private renderCardCopyAndPills(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    pad: number,
    isDark: boolean
  ): void {
    const contentW = w - pad * 2;
    ctx.textBaseline = 'top';
    let cursorY = pad;

    if (this.kicker) {
      const kSize = 19;
      ctx.font = `700 ${kSize}px ${TEXT_FONT_STACK}`;
      ctx.fillStyle = this.accent;
      drawTrackedText(ctx, this.kicker.toUpperCase(), pad, cursorY, kSize, kSize * 0.15, 'left');
      cursorY += kSize + 18;
    }

    let titleFs = Math.min(82, Math.round(h * 0.21));
    ctx.font = `800 ${titleFs}px ${DISPLAY_FONT_STACK}`;
    const measuredTitle = measureTrackedTextWidth(ctx, this.title, titleFs, -titleFs * 0.04);
    if (measuredTitle > contentW && measuredTitle > 0) {
      titleFs = Math.max(28, Math.floor(titleFs * (contentW / measuredTitle)));
      ctx.font = `800 ${titleFs}px ${DISPLAY_FONT_STACK}`;
    }
    ctx.fillStyle = isDark ? '#FFFFFF' : '#18181B';
    drawTrackedText(ctx, this.title, pad, cursorY, titleFs, -titleFs * 0.04, 'left');
    cursorY += titleFs + 16;

    if (this.subtitle) {
      const subFs = 26;
      ctx.font = `500 ${subFs}px ${TEXT_FONT_STACK}`;
      ctx.fillStyle = isDark ? 'rgba(244, 244, 245, 0.78)' : '#52525B';
      ctx.textAlign = 'left';
      ctx.fillText(this.subtitle, pad, cursorY, contentW);
    }

    if (this.pills && this.pills.length > 0) {
      const pillFs = 18;
      const pillH = 42;
      const pillPadX = 20;
      const pillGap = 12;
      const pillY = h - pad - pillH;
      let px = pad;

      ctx.font = `600 ${pillFs}px ${TEXT_FONT_STACK}`;
      ctx.textBaseline = 'middle';

      for (const label of this.pills) {
        const textW = safeMeasureWidth(ctx, label, pillFs);
        const pillW = textW + pillPadX * 2;
        if (px + pillW > w - pad + 4) break;

        traceRoundedRect(ctx, px, pillY, pillW, pillH, pillH * 0.5);
        ctx.fillStyle = isDark ? 'rgba(255, 255, 255, 0.11)' : '#F5F5F7';
        ctx.fill();
        ctx.strokeStyle = isDark ? 'rgba(255, 255, 255, 0.2)' : 'rgba(24, 24, 27, 0.12)';
        ctx.lineWidth = 1.25;
        ctx.stroke();

        ctx.fillStyle = isDark ? '#FFFFFF' : '#18181B';
        ctx.textAlign = 'center';
        ctx.fillText(label, px + pillW * 0.5, pillY + pillH * 0.5 + 0.5);
        px += pillW + pillGap;
      }
    }
  }
}
