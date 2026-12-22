import { clamp } from '../math.js';

export const DISPLAY_FONT_STACK =
  '-apple-system, BlinkMacSystemFont, "SF Pro Display", "Inter", system-ui, sans-serif';
export const TEXT_FONT_STACK =
  '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", system-ui, sans-serif';
export const MONO_FONT_STACK = 'ui-monospace, "SF Mono", Menlo, Monaco, Consolas, monospace';

export type AccentIconKind = 'bolt' | 'spark' | 'arrow' | 'check';

export function fnv1a32(str: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

export function traceRoundedRect(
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

export function safeMeasureWidth(
  ctx: CanvasRenderingContext2D,
  text: string,
  fontSize: number
): number {
  if (text.length === 0) return 0;
  if (typeof ctx.measureText === 'function') {
    const m = ctx.measureText(text);
    if (m && Number.isFinite(m.width)) return m.width;
  }
  return text.length * fontSize * 0.58;
}

export function measureTrackedTextWidth(
  ctx: CanvasRenderingContext2D,
  text: string,
  fontSize: number,
  letterSpacingPx: number
): number {
  if (text.length === 0) return 0;
  if (Math.abs(letterSpacingPx) < 0.05) {
    return safeMeasureWidth(ctx, text, fontSize);
  }
  const chars = Array.from(text);
  let total = 0;
  for (let i = 0; i < chars.length; i++) {
    total += safeMeasureWidth(ctx, chars[i], fontSize);
    if (i < chars.length - 1) total += letterSpacingPx;
  }
  return Math.max(0, total);
}

export function drawTrackedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  fontSize: number,
  letterSpacingPx: number,
  align: 'left' | 'center' | 'right' = 'center'
): number {
  if (text.length === 0) return 0;
  if (Math.abs(letterSpacingPx) < 0.05) {
    ctx.textAlign = align;
    ctx.fillText(text, x, y);
    return safeMeasureWidth(ctx, text, fontSize);
  }
  const chars = Array.from(text);
  const widths = chars.map((ch) => safeMeasureWidth(ctx, ch, fontSize));
  const total =
    widths.reduce((acc, cw) => acc + cw, 0) + letterSpacingPx * Math.max(0, chars.length - 1);

  let cursorX = x;
  if (align === 'center') cursorX = x - total * 0.5;
  else if (align === 'right') cursorX = x - total;

  ctx.textAlign = 'left';
  for (let i = 0; i < chars.length; i++) {
    ctx.fillText(chars[i], cursorX, y);
    cursorX += widths[i] + letterSpacingPx;
  }
  return total;
}

export function createHorizontalGradient(
  ctx: CanvasRenderingContext2D,
  x0: number,
  x1: number,
  stops: string[]
): CanvasGradient | string {
  if (stops.length === 0) return '#FFFFFF';
  if (stops.length === 1) return stops[0];
  const grad = ctx.createLinearGradient(x0, 0, Math.max(x0 + 1, x1), 0);
  const denom = Math.max(1, stops.length - 1);
  for (let i = 0; i < stops.length; i++) {
    grad.addColorStop(i / denom, stops[i]);
  }
  return grad;
}

/**
 * Draws crisp analytical Canvas2D vector icons (`bolt`, `spark`, `arrow`, `check`)
 * centered at `(cx, cy)` within a `size × size` optical box.
 */
export function drawAccentIcon(
  ctx: CanvasRenderingContext2D,
  kind: AccentIconKind,
  cx: number,
  cy: number,
  size: number,
  color: string
): void {
  const s = size * 0.5;
  ctx.save();
  ctx.translate(cx, cy);

  switch (kind) {
    case 'bolt': {
      ctx.beginPath();
      ctx.moveTo(s * 0.14, -s * 0.96);
      ctx.lineTo(-s * 0.68, s * 0.08);
      ctx.lineTo(-s * 0.06, s * 0.08);
      ctx.lineTo(-s * 0.18, s * 0.96);
      ctx.lineTo(s * 0.68, -s * 0.1);
      ctx.lineTo(s * 0.06, -s * 0.1);
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
      break;
    }
    case 'spark': {
      // 4-point optical star (Apple Intelligence style)
      const outer = s * 0.96;
      const inner = s * 0.24;
      ctx.beginPath();
      ctx.moveTo(0, -outer);
      ctx.quadraticCurveTo(inner * 0.5, -inner * 0.5, outer, 0);
      ctx.quadraticCurveTo(inner * 0.5, inner * 0.5, 0, outer);
      ctx.quadraticCurveTo(-inner * 0.5, inner * 0.5, -outer, 0);
      ctx.quadraticCurveTo(-inner * 0.5, -inner * 0.5, 0, -outer);
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
      break;
    }
    case 'arrow': {
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(2.5, size * 0.13);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(-s * 0.72, 0);
      ctx.lineTo(s * 0.66, 0);
      ctx.moveTo(s * 0.12, -s * 0.54);
      ctx.lineTo(s * 0.68, 0);
      ctx.lineTo(s * 0.12, s * 0.54);
      ctx.stroke();
      break;
    }
    case 'check': {
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(2.5, size * 0.14);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(-s * 0.66, s * 0.04);
      ctx.lineTo(-s * 0.16, s * 0.54);
      ctx.lineTo(s * 0.7, -s * 0.52);
      ctx.stroke();
      break;
    }
  }

  ctx.restore();
}
