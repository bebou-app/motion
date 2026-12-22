import { clamp } from '../math.js';
import {
  createAllAction,
  Prop,
  spring,
  type Action,
  type EaseSpec,
  type TweenOptions,
} from '../reactive.js';
import { Node3D, type Node3DOptions } from '../stage.js';

export type Window3DTheme = 'light' | 'dark';
export type Window3DChrome = 'macos' | 'browser' | 'minimal';

export interface Window3DOptions extends Node3DOptions {
  title?: string;
  url?: string;
  theme?: Window3DTheme;
  chrome?: Window3DChrome;
  radius?: number;
  fill?: string;
  borderColor?: string;
  titleBarHeight?: number;
}

export interface WindowPopOutOptions {
  z?: number;
  scale?: number;
  duration?: number;
  ease?: EaseSpec;
  delay?: number;
}

const FONT_STACK = '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", system-ui, sans-serif';

function traceRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rad = clamp(r, 0, Math.min(w, h) * 0.5);
  ctx.beginPath();
  if (rad <= 0) {
    ctx.rect(x, y, w, h);
    return;
  }
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

/**
 * Living 3D desktop/browser window frame with reactive `title`, GPU-cached surface hashing,
 * `popOut`/`popIn` Z-elevation helpers, and automatic soft cast shadows for elevated children.
 */
export class Window3D extends Node3D {
  public override readonly type = 'window3d';

  public readonly title: Prop<string>;
  public url: string;
  public theme: Window3DTheme;
  public chrome: Window3DChrome;
  public radius: number;
  public fill: string;
  public borderColor: string;
  public titleBarHeight: number;

  constructor(opts: Window3DOptions = {}) {
    super({
      ...opts,
      width: opts.width ?? 960,
      height: opts.height ?? 600,
      castShadow: opts.castShadow ?? true,
    });
    this.title = new Prop<string>(opts.title ?? '', 'discrete');
    this.url = opts.url ?? '';
    this.theme = opts.theme ?? 'light';
    this.chrome = opts.chrome ?? 'macos';
    this.radius = Math.max(0, opts.radius ?? 14);
    this.fill = opts.fill ?? (this.theme === 'dark' ? '#18181B' : '#FFFFFF');
    this.borderColor =
      opts.borderColor ??
      (this.theme === 'dark' ? 'rgba(255, 255, 255, 0.14)' : 'rgba(24, 24, 27, 0.12)');
    this.titleBarHeight =
      opts.titleBarHeight !== undefined
        ? Math.max(0, opts.titleBarHeight)
        : this.chrome === 'minimal'
          ? 0
          : 40;
  }

  /** Elevates a child card/panel off the window surface along +Z with a subtle scale lift. */
  popOut(child: Node3D, opts: WindowPopOutOptions = {}): Action {
    const z = opts.z ?? 64;
    const scale = opts.scale ?? 1.03;
    const tweenOpts: TweenOptions = {
      duration: opts.duration,
      ease: opts.ease ?? spring.snappy,
      delay: opts.delay,
    };
    return createAllAction([child.z.to(z, tweenOpts), child.scale.to(scale, tweenOpts)]);
  }

  /** Returns an elevated child back onto the window surface (`z = 0`, `scale = 1`). */
  popIn(child: Node3D, opts: TweenOptions = {}): Action {
    const tweenOpts: TweenOptions = {
      duration: opts.duration,
      ease: opts.ease ?? spring.snappy,
      delay: opts.delay,
    };
    return createAllAction([child.z.to(0, tweenOpts), child.scale.to(1, tweenOpts)]);
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  override getProps(): Prop<any>[] {
    return [...super.getProps(), this.title];
  }

  override getDirtyHash(t: number): string | null {
    const w = Math.round(this.width.at(t));
    const h = Math.round(this.height.at(t));
    const titleStr = this.title.at(t);
    let shadowKey = '';
    for (const child of this.children) {
      if (!child.visible.at(t)) continue;
      const cz = child.z.at(t);
      if (cz <= 0.5) continue;
      const cop = child.opacity.at(t);
      if (cop <= 0.01) continue;
      const cx = Math.round(child.x.at(t) * 2);
      const cy = Math.round(child.y.at(t) * 2);
      const qz = Math.round(cz * 2);
      const qop = Math.round(cop * 100);
      const cw = Math.round(child.width.at(t) * child.scaleX.at(t));
      const ch = Math.round(child.height.at(t) * child.scaleY.at(t));
      shadowKey += `|${child.id}:${cx},${cy},${qz},${qop},${cw}x${ch}`;
    }
    return `win:${w}x${h}:${this.theme}:${this.chrome}:${this.radius}:${this.titleBarHeight}:${this.fill}:${this.borderColor}:${titleStr}:${this.url}${shadowKey}`;
  }

  override renderSurface(ctx: CanvasRenderingContext2D, w: number, h: number, t: number): void {
    const isDark = this.theme === 'dark';
    const titleStr = this.title.at(t);

    ctx.save();
    traceRoundedRect(ctx, 0.5, 0.5, w - 1, h - 1, this.radius);
    ctx.fillStyle = this.fill;
    ctx.fill();
    ctx.clip();

    // Title bar / browser chrome
    if (this.chrome !== 'minimal' && this.titleBarHeight > 0) {
      const tbH = this.titleBarHeight;
      ctx.fillStyle = isDark ? '#202024' : '#F5F5F7';
      ctx.fillRect(0, 0, w, tbH);

      // Divider line
      ctx.fillStyle = isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(24, 24, 27, 0.08)';
      ctx.fillRect(0, tbH - 1, w, 1);

      // macOS traffic lights
      const dotY = tbH * 0.5;
      const dotColors = ['#FF5F56', '#FFBD2E', '#27C93F'];
      for (let i = 0; i < 3; i++) {
        ctx.beginPath();
        ctx.arc(20 + i * 20, dotY, 6, 0, Math.PI * 2);
        ctx.fillStyle = dotColors[i];
        ctx.fill();
      }

      if (this.chrome === 'browser') {
        const barW = clamp(w * 0.46, 160, 480);
        const barH = Math.min(26, tbH - 12);
        const barX = (w - barW) * 0.5;
        const barY = (tbH - barH) * 0.5;
        traceRoundedRect(ctx, barX, barY, barW, barH, 7);
        ctx.fillStyle = isDark ? '#27272A' : '#FFFFFF';
        ctx.fill();
        ctx.strokeStyle = isDark ? 'rgba(255, 255, 255, 0.1)' : 'rgba(24, 24, 27, 0.1)';
        ctx.lineWidth = 1;
        ctx.stroke();

        const label = this.url || titleStr;
        if (label) {
          ctx.fillStyle = isDark ? '#A1A1AA' : '#52525B';
          ctx.font = `500 12px ${FONT_STACK}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(label, w * 0.5, tbH * 0.5 + 0.5, barW - 20);
        }
      } else if (titleStr) {
        ctx.fillStyle = isDark ? '#E4E4E7' : '#18181B';
        ctx.font = `600 13px ${FONT_STACK}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(titleStr, w * 0.5, tbH * 0.5 + 0.5, w - 160);
      }
    }

    // Automatic soft cast shadows for elevated direct children (child.z > 0.5)
    for (const child of this.children) {
      if (!child.visible.at(t)) continue;
      const cz = child.z.at(t);
      if (cz <= 0.5) continue;
      const cop = clamp(child.opacity.at(t), 0, 1);
      if (cop <= 0.01) continue;

      const cw = Math.max(16, child.width.at(t) * Math.abs(child.scaleX.at(t)));
      const ch = Math.max(16, child.height.at(t) * Math.abs(child.scaleY.at(t)));
      const cx = w * 0.5 + child.x.at(t);
      const cy = h * 0.5 - child.y.at(t);

      const atten = 1 / (1 + cz / 120);
      const shadowAlpha = clamp((isDark ? 0.44 : 0.24) * atten * cop, 0, 0.48);
      const blur = clamp(8 + cz * 0.52, 4, 72);
      const offsetY = clamp(cz * 0.26, 2, 48);

      ctx.save();
      ctx.shadowColor = `rgba(0, 0, 0, ${shadowAlpha.toFixed(3)})`;
      ctx.shadowBlur = blur;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = offsetY;
      ctx.fillStyle = `rgba(0, 0, 0, ${(shadowAlpha * 0.4).toFixed(3)})`;
      traceRoundedRect(ctx, cx - cw * 0.5, cy - ch * 0.5, cw, ch, Math.min(12, cw * 0.1, ch * 0.1));
      ctx.fill();
      ctx.restore();
    }

    ctx.restore();

    // Crisp 1px outer border
    ctx.save();
    traceRoundedRect(ctx, 0.5, 0.5, w - 1, h - 1, this.radius);
    ctx.strokeStyle = this.borderColor;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
  }
}
