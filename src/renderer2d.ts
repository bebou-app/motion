import { htmlLayerCacheKey } from './htmlRaster.js';
import { applyEasing, clamp, lerp, samplePolyline } from './math.js';
import { drawPixelBitmapText } from './pixelFont.js';
import { applyEdgeFadeMask, drawEdgeFade, drawField, drawGradient, drawRichText } from './primitives.js';
import { evalAnimatable, evalCamera, evalCursor } from './timeline.js';
import type {
  BadgeLayer,
  BarChartLayer,
  CalloutLayer,
  CardLayer,
  CircleLayer,
  CodeLayer,
  CounterLayer,
  CursorLayer,
  GridLayer,
  GroupLayer,
  HtmlLayer,
  KeycapLayer,
  Layer,
  LightLayer,
  MediaLayer,
  MotionScene,
  ParticlesLayer,
  PathLayer,
  ProgressRingLayer,
  RectLayer,
  RenderAssets,
  RenderAssetSource,
  ShadowSpec,
  SparklineLayer,
  StackLayer,
  TextLayer,
  WipeLayer,
} from './types.js';

const FONT_STACKS: Record<'sans' | 'mono' | 'rounded', string> = {
  sans: '-apple-system, BlinkMacSystemFont, "SF Pro Display", "Inter", system-ui, sans-serif',
  rounded: 'ui-rounded, "SF Pro Rounded", -apple-system, BlinkMacSystemFont, system-ui, sans-serif',
  mono: 'ui-monospace, "SF Mono", Menlo, Monaco, Consolas, monospace',
};

function applyShadow(ctx: CanvasRenderingContext2D, shadow?: ShadowSpec): void {
  if (!shadow) return;
  ctx.shadowColor = shadow.color;
  ctx.shadowBlur = shadow.blur;
  ctx.shadowOffsetX = shadow.offsetX ?? 0;
  ctx.shadowOffsetY = shadow.offsetY ?? 0;
}

function clearShadow(ctx: CanvasRenderingContext2D): void {
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;
}

/**
 * Physically-layered 3-tier studio shadow (Apple/macOS depth recipe):
 *  1. Tight contact occlusion shadow (grounds the card)
 *  2. Medium directional key shadow (defines elevation)
 *  3. Wide soft ambient penumbra (smooth studio bounce)
 */
function drawLayeredRoundedShadow(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  r: number,
  shadow?: ShadowSpec
): void {
  if (!shadow || shadow.blur <= 0) return;
  const oy = shadow.offsetY ?? Math.round(shadow.blur * 0.42);
  const ox = shadow.offsetX ?? 0;

  ctx.save();
  // Tier 1: Wide soft ambient penumbra
  ctx.beginPath();
  ctx.roundRect(0, 0, w, h, r);
  ctx.shadowColor = 'rgba(15, 23, 42, 0.08)';
  ctx.shadowBlur = shadow.blur * 1.45;
  ctx.shadowOffsetX = ox;
  ctx.shadowOffsetY = oy * 1.35;
  ctx.fillStyle = 'rgba(0,0,0,0.01)';
  ctx.fill();

  // Tier 2: Directional key shadow (caller color)
  ctx.beginPath();
  ctx.roundRect(0, 0, w, h, r);
  ctx.shadowColor = shadow.color;
  ctx.shadowBlur = shadow.blur * 0.65;
  ctx.shadowOffsetX = ox;
  ctx.shadowOffsetY = oy * 0.62;
  ctx.fill();

  // Tier 3: Tight contact occlusion shadow
  ctx.beginPath();
  ctx.roundRect(0, 0, w, h, r);
  ctx.shadowColor = 'rgba(15, 23, 42, 0.10)';
  ctx.shadowBlur = Math.max(4, shadow.blur * 0.16);
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = Math.max(1.5, oy * 0.14);
  ctx.fill();
  ctx.restore();
}

let activeSceneFontFamily: string | null = null;
let edgeFadeScratchCanvas: HTMLCanvasElement | null = null;
let edgeFadeScratchCtx: CanvasRenderingContext2D | null = null;
let motionBlurScratchCanvas: HTMLCanvasElement | null = null;
let motionBlurScratchCtx: CanvasRenderingContext2D | null = null;

function fontString(
  size: number,
  weight: number | string = 500,
  family: string = 'sans'
): string {
  if (family === 'sans') {
    if (activeSceneFontFamily) {
      return `${weight} ${size}px ${activeSceneFontFamily}, ${FONT_STACKS.sans}`;
    }
    return `${weight} ${size}px ${FONT_STACKS.sans}`;
  }
  if (family === 'mono' || family === 'rounded') {
    return `${weight} ${size}px ${FONT_STACKS[family]}`;
  }
  if (family === 'pixel') {
    return `${weight} ${size}px ${FONT_STACKS.mono}`;
  }
  return `${weight} ${size}px ${family}`;
}

function drawTrackedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  letterSpacing = 0,
  align: CanvasTextAlign = 'left'
): number {
  if (!letterSpacing || Math.abs(letterSpacing) < 0.05) {
    ctx.textAlign = align;
    ctx.fillText(text, x, y);
    return ctx.measureText(text).width;
  }

  const chars = [...text];
  let totalW = 0;
  const widths = chars.map((ch) => {
    const w = ctx.measureText(ch).width;
    totalW += w;
    return w;
  });
  totalW += letterSpacing * Math.max(0, chars.length - 1);

  let cursor = x;
  if (align === 'center') cursor = x - totalW * 0.5;
  else if (align === 'right') cursor = x - totalW;

  ctx.textAlign = 'left';
  for (let i = 0; i < chars.length; i++) {
    ctx.fillText(chars[i], cursor, y);
    cursor += widths[i] + letterSpacing;
  }
  return totalW;
}

function measureTrackedText(ctx: CanvasRenderingContext2D, text: string, letterSpacing = 0): number {
  if (!letterSpacing || Math.abs(letterSpacing) < 0.05) {
    return ctx.measureText(text).width;
  }
  const chars = [...text];
  let w = 0;
  for (const ch of chars) w += ctx.measureText(ch).width;
  return w + letterSpacing * Math.max(0, chars.length - 1);
}

function drawGrid(ctx: CanvasRenderingContext2D, layer: GridLayer, w: number, h: number): void {
  const sp = Math.max(8, layer.spacing);
  const pad = Math.max(w, h) * 0.5;
  const x0 = Math.floor(-pad / sp) * sp;
  const y0 = Math.floor(-pad / sp) * sp;
  const x1 = w + pad;
  const y1 = h + pad;

  if (layer.variant === 'lines') {
    ctx.strokeStyle = layer.color;
    ctx.lineWidth = layer.lineWidth ?? 1;
    ctx.beginPath();
    for (let x = x0; x <= x1; x += sp) {
      ctx.moveTo(x, y0);
      ctx.lineTo(x, y1);
    }
    for (let y = y0; y <= y1; y += sp) {
      ctx.moveTo(x0, y);
      ctx.lineTo(x1, y);
    }
    ctx.stroke();
    return;
  }

  ctx.fillStyle = layer.color;
  const r = layer.dotRadius ?? 1.25;
  for (let y = y0; y <= y1; y += sp) {
    for (let x = x0; x <= x1; x += sp) {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function drawCardOrRect(ctx: CanvasRenderingContext2D, layer: CardLayer | RectLayer, t: number): void {
  const w = Math.max(0, evalAnimatable(layer.width, t, 100));
  const h = Math.max(0, evalAnimatable(layer.height, t, 100));
  const r = layer.radius ?? 0;

  if (layer.fill) {
    drawLayeredRoundedShadow(ctx, w, h, r, layer.shadow);
    ctx.beginPath();
    ctx.roundRect(0, 0, w, h, r);
    ctx.fillStyle = layer.fill;
    ctx.fill();
  }
  if (layer.stroke) {
    ctx.beginPath();
    ctx.roundRect(0, 0, w, h, r);
    ctx.strokeStyle = layer.stroke;
    ctx.lineWidth = layer.strokeWidth ?? 1;
    ctx.stroke();
  }
}

function parseHexRgbFast(color: string): [number, number, number] {
  const s = color.trim();
  const m = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i.exec(s);
  if (m) return [Number(m[1]), Number(m[2]), Number(m[3])];
  const hex = s.replace(/^#/, '');
  if (hex.length === 3) {
    return [parseInt(hex[0] + hex[0], 16), parseInt(hex[1] + hex[1], 16), parseInt(hex[2] + hex[2], 16)];
  }
  if (hex.length >= 6) {
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return [r, g, b];
  }
  return [255, 255, 255];
}

function drawCircle(ctx: CanvasRenderingContext2D, layer: CircleLayer, t: number): void {
  const r = Math.max(0, evalAnimatable(layer.radius, t, 16));
  if (r <= 0.05) return;

  // 1. Smooth Gaussian optical bokeh halo behind the circle (zero harsh banding)
  const glowR = Math.max(0, evalAnimatable(layer.glow, t, 0));
  if (glowR > 0.5) {
    const haloOuter = r + glowR * 2.2;
    const glowOp = clamp(evalAnimatable(layer.glowOpacity, t, 0.78), 0, 1.5);
    const baseCol = layer.glowColor ?? layer.fillGradient?.[0] ?? layer.fill ?? '#FFFFFF';
    const [gr, gg, gb] = parseHexRgbFast(baseCol);
    const halo = ctx.createRadialGradient(0, 0, r * 0.2, 0, 0, haloOuter);
    const stops = [0.0, 0.22, 0.42, 0.62, 0.82, 1.0];
    for (const s of stops) {
      const a = Math.exp(-3.1 * s * s) * clamp(glowOp, 0, 1);
      halo.addColorStop(s, `rgba(${gr},${gg},${gb},${a.toFixed(4)})`);
    }
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(0, 0, haloOuter, 0, Math.PI * 2);
    ctx.fill();
  }

  // 2. Circle body (solid, 2-tone vertical gradient, or soft-feathered optical bokeh disc)
  const soft = clamp(layer.softEdge ?? 0, 0, 1);
  if (layer.fillGradient && layer.fillGradient.length >= 2) {
    if (soft > 0.02) {
      const [r0, g0, b0] = parseHexRgbFast(layer.fillGradient[0]);
      const [r1, g1, b1] = parseHexRgbFast(layer.fillGradient[1]);
      // Soft bokeh radial disc with upper-half & lower-half luminous vertical shift
      const outerR = r * (1 + soft * 0.55);
      const gTop = ctx.createRadialGradient(0, -r * 0.26, r * 0.05, 0, -r * 0.14, outerR);
      gTop.addColorStop(0, `rgba(${r0},${g0},${b0},0.96)`);
      gTop.addColorStop(lerp(0.75, 0.38, soft), `rgba(${r0},${g0},${b0},0.72)`);
      gTop.addColorStop(1, `rgba(${r0},${g0},${b0},0)`);
      ctx.fillStyle = gTop;
      ctx.beginPath();
      ctx.arc(0, 0, outerR, 0, Math.PI * 2);
      ctx.fill();

      const gBot = ctx.createRadialGradient(0, r * 0.28, r * 0.05, 0, r * 0.18, outerR * 0.96);
      gBot.addColorStop(0, `rgba(${r1},${g1},${b1},0.98)`);
      gBot.addColorStop(lerp(0.72, 0.36, soft), `rgba(${r1},${g1},${b1},0.76)`);
      gBot.addColorStop(1, `rgba(${r1},${g1},${b1},0)`);
      ctx.fillStyle = gBot;
      ctx.beginPath();
      ctx.arc(0, 0, outerR, 0, Math.PI * 2);
      ctx.fill();
    } else {
      const lg = ctx.createLinearGradient(0, -r, 0, r);
      lg.addColorStop(0, layer.fillGradient[0]);
      lg.addColorStop(1, layer.fillGradient[1]);
      ctx.fillStyle = lg;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (layer.fill) {
    if (soft > 0.02) {
      const [fr, fg, fb] = parseHexRgbFast(layer.fill);
      const outerR = r * (1 + soft * 0.55);
      const rg = ctx.createRadialGradient(0, 0, r * 0.08, 0, 0, outerR);
      rg.addColorStop(0, `rgba(${fr},${fg},${fb},0.98)`);
      rg.addColorStop(lerp(0.78, 0.42, soft), `rgba(${fr},${fg},${fb},0.8)`);
      rg.addColorStop(1, `rgba(${fr},${fg},${fb},0)`);
      ctx.fillStyle = rg;
      ctx.beginPath();
      ctx.arc(0, 0, outerR, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fillStyle = layer.fill;
      ctx.fill();
    }
  }
  if (layer.stroke) {
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.strokeStyle = layer.stroke;
    ctx.lineWidth = layer.strokeWidth ?? 1.5;
    ctx.stroke();
  }
}

function drawText(
  ctx: CanvasRenderingContext2D,
  layer: TextLayer,
  t: number,
  skipBlur = false
): void {
  const localT = t - (layer.from ?? 0);
  const family = layer.fontFamily ?? 'sans';
  const weight = layer.fontWeight ?? 600;
  const ls = layer.letterSpacing ?? 0;
  const align = layer.align ?? 'left';
  const baseline = layer.baseline ?? 'top';
  const lineH = (layer.lineHeight ?? 1.18) * layer.fontSize;
  const blur = skipBlur ? 0 : evalAnimatable(layer.blur, t, 0);
  const strike = evalAnimatable(layer.strikethrough, t, 0);

  ctx.font = fontString(layer.fontSize, weight, family);
  ctx.fillStyle = layer.color;
  ctx.textBaseline = baseline;
  if (blur > 0.15) {
    ctx.filter = `blur(${blur.toFixed(2)}px)`;
  }

  const useRich =
    family !== 'pixel' &&
    (layer.stagger ?? 'none') === 'none' &&
    (Boolean(layer.spans?.length) ||
      layer.visibleChars !== undefined ||
      layer.highlightProgress !== undefined ||
      Boolean(layer.caret) ||
      Boolean(layer.glow) ||
      Boolean(layer.maxWidth));

  if (useRich) {
    drawRichText(ctx, layer, t, { fontString, measureTrackedText, drawTrackedText });
    ctx.shadowBlur = 0;
    ctx.filter = 'none';
    return;
  }

  const rawLines = layer.text.split('\n');
  const stagger = layer.stagger ?? 'none';
  const staggerDelay = layer.staggerDelay ?? 0.065;
  const staggerDur = layer.staggerDuration ?? 0.48;
  const staggerOffsetY = layer.staggerOffsetY ?? layer.fontSize * 0.42;

  if (family === 'pixel') {
    for (let li = 0; li < rawLines.length; li++) {
      const y = li * lineH;
      const w = drawPixelBitmapText(
        ctx,
        rawLines[li],
        0,
        y,
        layer.fontSize,
        layer.color,
        align,
        baseline,
        ls
      );
      if (strike > 0.01) {
        const sx = align === 'center' ? -w * 0.5 : align === 'right' ? -w : 0;
        const sy = baseline === 'middle' ? y : y + layer.fontSize * 0.5;
        ctx.strokeStyle = layer.strikethroughColor ?? layer.color;
        ctx.lineWidth = Math.max(2, layer.fontSize * 0.08);
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx + w * clamp(strike, 0, 1), sy);
        ctx.stroke();
      }
    }
    ctx.filter = 'none';
    return;
  }

  if (stagger === 'none') {
    for (let li = 0; li < rawLines.length; li++) {
      const y = li * lineH;
      const w = drawTrackedText(ctx, rawLines[li], 0, y, ls, align);
      if (strike > 0.01) {
        drawStrikethrough(ctx, w, y, layer.fontSize, baseline, align, strike, layer.strikethroughColor ?? '#D3336A');
      }
    }
    ctx.filter = 'none';
    return;
  }

  if (stagger === 'line') {
    for (let li = 0; li < rawLines.length; li++) {
      const start = li * staggerDelay;
      const u = clamp((localT - start) / staggerDur, 0, 1);
      if (u <= 0) continue;
      const e = applyEasing(u, 'springSnappy', Math.max(0, localT - start));
      const alpha = clamp(u * 2.2, 0, 1);
      const yBase = li * lineH;
      ctx.save();
      ctx.globalAlpha *= alpha;
      // Mask clip for crisp "Mask Reveal Up" feel
      ctx.beginPath();
      ctx.rect(-2000, yBase - layer.fontSize * 0.25, 4000, lineH * 1.25);
      ctx.clip();
      const w = drawTrackedText(ctx, rawLines[li], 0, yBase + (1 - e) * staggerOffsetY, ls, align);
      if (strike > 0.01) {
        drawStrikethrough(ctx, w, yBase, layer.fontSize, baseline, align, strike, layer.strikethroughColor ?? '#D3336A');
      }
      ctx.restore();
    }
    ctx.filter = 'none';
    return;
  }

  // Word or char stagger
  let tokenIdx = 0;
  for (let li = 0; li < rawLines.length; li++) {
    const tokens = stagger === 'word' ? rawLines[li].split(/(\s+)/) : [...rawLines[li]];
    const totalW = measureTrackedText(ctx, rawLines[li], ls);
    let cursorX = align === 'center' ? -totalW * 0.5 : align === 'right' ? -totalW : 0;
    const yBase = li * lineH;

    for (const tok of tokens) {
      const tokW = measureTrackedText(ctx, tok, ls);
      if (tok.trim().length > 0) {
        const start = tokenIdx * staggerDelay;
        tokenIdx++;
        const elapsed = localT - start;
        if (elapsed > 0) {
          const u = clamp(elapsed / staggerDur, 0, 1);
          const e = applyEasing(u, 'springSnappy', elapsed);
          const alpha = clamp(u * 2.5, 0, 1);
          ctx.save();
          ctx.globalAlpha *= alpha;
          ctx.beginPath();
          ctx.rect(cursorX - 8, yBase - layer.fontSize * 0.3, tokW + 16, lineH * 1.3);
          ctx.clip();
          drawTrackedText(ctx, tok, cursorX, yBase + (1 - e) * staggerOffsetY, ls, 'left');
          ctx.restore();
        }
      }
      cursorX += tokW + (stagger === 'char' ? ls : 0);
    }
    if (strike > 0.01) {
      drawStrikethrough(ctx, totalW, yBase, layer.fontSize, baseline, align, strike, layer.strikethroughColor ?? '#D3336A');
    }
  }
  ctx.filter = 'none';
}

function drawStrikethrough(
  ctx: CanvasRenderingContext2D,
  width: number,
  y: number,
  fontSize: number,
  baseline: CanvasTextBaseline,
  align: CanvasTextAlign,
  progress: number,
  color: string
): void {
  const x0 = align === 'center' ? -width * 0.5 : align === 'right' ? -width : 0;
  const cy = baseline === 'middle' ? y : baseline === 'alphabetic' ? y - fontSize * 0.34 : y + fontSize * 0.54;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(2.5, fontSize * 0.075);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x0 - 4, cy);
  ctx.lineTo(x0 - 4 + (width + 8) * clamp(progress, 0, 1), cy);
  ctx.stroke();
  ctx.restore();
}

function drawCounter(ctx: CanvasRenderingContext2D, layer: CounterLayer, t: number): void {
  const val = evalAnimatable(layer.value, t, 0);
  const decimals = layer.decimals ?? 0;
  const formatted = val.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  const text = `${layer.prefix ?? ''}${formatted}${layer.suffix ?? ''}`;
  ctx.font = fontString(layer.fontSize, layer.fontWeight ?? 700, layer.fontFamily ?? 'sans');
  ctx.fillStyle = layer.color;
  ctx.textBaseline = 'top';
  drawTrackedText(ctx, text, 0, 0, layer.letterSpacing ?? -layer.fontSize * 0.03, layer.align ?? 'left');
}

function drawBadge(ctx: CanvasRenderingContext2D, layer: BadgeLayer): void {
  const fs = layer.fontSize ?? 13;
  const px = layer.paddingX ?? 12;
  const py = layer.paddingY ?? 6;
  const dotSpace = layer.dotColor ? 14 : 0;
  ctx.font = fontString(fs, layer.fontWeight ?? 600, 'sans');
  const tw = ctx.measureText(layer.text).width;
  const w = px * 2 + tw + dotSpace;
  const h = fs + py * 2;
  const r = layer.radius ?? h * 0.5;

  ctx.beginPath();
  ctx.roundRect(0, 0, w, h, r);
  ctx.fillStyle = layer.fill;
  ctx.fill();
  if (layer.stroke) {
    ctx.strokeStyle = layer.stroke;
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  if (layer.dotColor) {
    ctx.fillStyle = layer.dotColor;
    ctx.beginPath();
    ctx.arc(px + 4, h * 0.5, 4, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.fillStyle = layer.color;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(layer.text, px + dotSpace, h * 0.5 + 0.5);
}

function buildRoundedPolyline(
  ctx: CanvasRenderingContext2D,
  points: Array<[number, number]>,
  radius: number
): void {
  if (points.length < 2) return;
  ctx.beginPath();
  ctx.moveTo(points[0][0], points[0][1]);
  if (points.length === 2 || radius <= 0) {
    for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1]);
    return;
  }
  for (let i = 1; i < points.length - 1; i++) {
    const [x0, y0] = points[i - 1];
    const [x1, y1] = points[i];
    const [x2, y2] = points[i + 1];
    const l1 = Math.hypot(x1 - x0, y1 - y0);
    const l2 = Math.hypot(x2 - x1, y2 - y1);
    const r = Math.min(radius, l1 * 0.45, l2 * 0.45);
    ctx.arcTo(x1, y1, x2, y2, r);
  }
  const last = points[points.length - 1];
  ctx.lineTo(last[0], last[1]);
}

function drawPath(ctx: CanvasRenderingContext2D, layer: PathLayer, t: number): void {
  const drawProg = clamp(evalAnimatable(layer.draw, t, 1), 0, 1);
  if (drawProg <= 0.001) return;

  ctx.lineCap = layer.lineCap ?? 'round';
  ctx.lineJoin = layer.lineJoin ?? 'round';
  ctx.lineWidth = layer.strokeWidth ?? 2.5;
  ctx.strokeStyle = layer.stroke;

  if (layer.points && layer.points.length >= 2) {
    const sample = samplePolyline(layer.points, drawProg);
    const total = Math.max(1, sample.totalLength);
    buildRoundedPolyline(ctx, layer.points, layer.cornerRadius ?? 12);
    if (layer.fill) {
      ctx.fillStyle = layer.fill;
      ctx.fill();
    }
    if (layer.dash) {
      ctx.setLineDash(layer.dash);
    } else if (drawProg < 0.999) {
      ctx.setLineDash([total * drawProg, total]);
    }
    ctx.stroke();
    ctx.setLineDash([]);

    if (layer.arrowEnd && drawProg > 0.1) {
      const sz = layer.arrowSize ?? 8;
      ctx.save();
      ctx.translate(sample.x, sample.y);
      ctx.rotate(sample.angle);
      ctx.fillStyle = layer.stroke;
      ctx.beginPath();
      ctx.moveTo(2, 0);
      ctx.lineTo(-sz, -sz * 0.56);
      ctx.lineTo(-sz * 0.72, 0);
      ctx.lineTo(-sz, sz * 0.56);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    if (layer.pulse !== undefined) {
      const pulseP = evalAnimatable(layer.pulse, t, -1);
      if (pulseP >= 0 && pulseP <= 1) {
        const pt = samplePolyline(layer.points, pulseP);
        const pr = layer.pulseRadius ?? 5;
        ctx.save();
        ctx.fillStyle = layer.pulseColor ?? layer.stroke;
        ctx.globalAlpha *= 0.25;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, pr * 2.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, pr, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }
    return;
  }

  if (layer.d && typeof Path2D !== 'undefined') {
    const p2d = new Path2D(layer.d);
    if (layer.fill) {
      ctx.fillStyle = layer.fill;
      ctx.fill(p2d);
    }
    if (layer.dash) ctx.setLineDash(layer.dash);
    else if (drawProg < 0.999) ctx.setLineDash([2000 * drawProg, 2000]);
    ctx.stroke(p2d);
    ctx.setLineDash([]);
  }
}

function drawSparkline(ctx: CanvasRenderingContext2D, layer: SparklineLayer, t: number): void {
  const { width, height, values } = layer;
  if (values.length < 2) return;
  const drawProg = clamp(evalAnimatable(layer.draw, t, 1), 0, 1);

  if (layer.gridLines && layer.gridLines > 0) {
    ctx.strokeStyle = layer.gridColor ?? 'rgba(148, 163, 184, 0.22)';
    ctx.lineWidth = 1;
    for (let i = 0; i <= layer.gridLines; i++) {
      const y = (height * i) / layer.gridLines;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }
  }

  const minV = Math.min(...values);
  const maxV = Math.max(...values);
  const span = Math.max(1e-6, maxV - minV);
  const padY = height * 0.1;
  const pts: Array<[number, number]> = values.map((v, i) => [
    (i / (values.length - 1)) * width,
    height - padY - ((v - minV) / span) * (height - padY * 2),
  ]);

  if (drawProg <= 0.001) return;

  const clipW = width * drawProg;
  ctx.save();
  ctx.beginPath();
  ctx.rect(-6, -12, clipW + 6, height + 24);
  ctx.clip();

  // Smooth curve via quadratic midpoint interpolation
  const buildCurve = () => {
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length - 1; i++) {
      const xc = (pts[i][0] + pts[i + 1][0]) * 0.5;
      const yc = (pts[i][1] + pts[i + 1][1]) * 0.5;
      ctx.quadraticCurveTo(pts[i][0], pts[i][1], xc, yc);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last[0], last[1]);
  };

  if (layer.fillTop) {
    buildCurve();
    ctx.lineTo(width, height);
    ctx.lineTo(0, height);
    ctx.closePath();
    const grad = ctx.createLinearGradient(0, 0, 0, height);
    grad.addColorStop(0, layer.fillTop);
    grad.addColorStop(1, layer.fillBottom ?? 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.fill();
  }

  buildCurve();
  ctx.strokeStyle = layer.stroke;
  ctx.lineWidth = layer.strokeWidth ?? 3;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.restore();

  if (layer.showEndDot !== false && drawProg > 0.02) {
    const exactIdx = drawProg * (pts.length - 1);
    const i0 = Math.floor(exactIdx);
    const i1 = Math.min(pts.length - 1, i0 + 1);
    const frac = exactIdx - i0;
    const dx = lerp(pts[i0][0], pts[i1][0], frac);
    const dy = lerp(pts[i0][1], pts[i1][1], frac);
    ctx.fillStyle = layer.stroke;
    ctx.globalAlpha *= 0.22;
    ctx.beginPath();
    ctx.arc(dx, dy, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.arc(dx, dy, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(dx, dy, 2, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawBarChart(ctx: CanvasRenderingContext2D, layer: BarChartLayer, t: number): void {
  const localT = t - (layer.from ?? 0);
  const baseProg = evalAnimatable(layer.progress, t, 1);
  const barH = layer.barHeight ?? 14;
  const gap = layer.gap ?? 24;
  const stagger = layer.stagger ?? 0.08;
  const labelColor = layer.labelColor ?? '#52525B';
  const trackColor = layer.trackColor ?? '#EBEBF0';

  for (let i = 0; i < layer.bars.length; i++) {
    const bar = layer.bars[i];
    const y = i * (barH + gap + 18);
    const itemProg =
      layer.progress !== undefined
        ? clamp(baseProg, 0, 1)
        : clamp(applyEasing(clamp((localT - i * stagger) / 0.65, 0, 1), 'springSnappy', Math.max(0, localT - i * stagger)), 0, 1.04);

    ctx.font = fontString(13, 600, 'sans');
    ctx.fillStyle = labelColor;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(bar.label, 0, y);

    if (bar.valueLabel) {
      ctx.textAlign = 'right';
      ctx.font = fontString(13, 700, 'mono');
      ctx.fillText(bar.valueLabel, layer.width, y);
    }

    const trackY = y + 20;
    ctx.fillStyle = trackColor;
    ctx.beginPath();
    ctx.roundRect(0, trackY, layer.width, barH, barH * 0.5);
    ctx.fill();

    const ratio = clamp(bar.value / Math.max(1e-6, bar.max), 0, 1) * clamp(itemProg, 0, 1);
    const fillW = Math.max(barH * 0.5, layer.width * ratio);
    if (ratio > 0.005) {
      ctx.fillStyle = bar.color;
      ctx.beginPath();
      ctx.roundRect(0, trackY, fillW, barH, barH * 0.5);
      ctx.fill();
    }
  }
}

function drawProgressRing(ctx: CanvasRenderingContext2D, layer: ProgressRingLayer, t: number): void {
  const prog = clamp(evalAnimatable(layer.progress, t, 0), 0, 1);
  ctx.lineWidth = layer.thickness;
  ctx.lineCap = 'round';

  ctx.strokeStyle = layer.trackColor;
  ctx.beginPath();
  ctx.arc(0, 0, layer.radius, 0, Math.PI * 2);
  ctx.stroke();

  if (prog > 0.001) {
    ctx.strokeStyle = layer.color;
    ctx.beginPath();
    ctx.arc(0, 0, layer.radius, -Math.PI * 0.5, -Math.PI * 0.5 + Math.PI * 2 * prog);
    ctx.stroke();
  }

  if (layer.label) {
    ctx.fillStyle = layer.labelColor ?? '#18181B';
    ctx.font = fontString(Math.round(layer.radius * 0.42), 700, 'sans');
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(layer.label, 0, 1);
  }
}

interface CodeToken {
  text: string;
  color: string;
}

function tokenizeCodeLine(line: string, dark: boolean): CodeToken[] {
  const palette = dark
    ? {
        plain: '#E4E4E7',
        comment: '#71717A',
        string: '#86EFAC',
        key: '#93C5FD',
        keyword: '#F472B6',
        number: '#FDE047',
        punct: '#A1A1AA',
      }
    : {
        plain: '#18181B',
        comment: '#71717A',
        string: '#15803D',
        key: '#2563EB',
        keyword: '#C42C61',
        number: '#B45309',
        punct: '#52525B',
      };

  const trimmed = line.trimStart();
  if (trimmed.startsWith('//') || trimmed.startsWith('#')) {
    return [{ text: line, color: palette.comment }];
  }

  const tokens: CodeToken[] = [];
  const regex =
    /(\/\/.*$|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\b(?:const|let|export|import|from|return|async|await|true|false|null|type)\b|\b\d+(?:\.\d+)?\b|[A-Za-z_][\w-]*(?=\s*:)|[{}\[\](),:;=>]+|\s+|[^\s{}\[\](),:;=>"']+)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(line)) !== null) {
    const raw = match[0];
    let color = palette.plain;
    if (raw.startsWith('//')) color = palette.comment;
    else if (raw.startsWith('"') || raw.startsWith("'")) color = palette.string;
    else if (/^(const|let|export|import|from|return|async|await|true|false|null|type)$/.test(raw))
      color = palette.keyword;
    else if (/^\d/.test(raw)) color = palette.number;
    else if (/^[{}\[\](),:;=>]+$/.test(raw)) color = palette.punct;
    else if (line.slice(match.index + raw.length).trimStart().startsWith(':')) color = palette.key;
    tokens.push({ text: raw, color });
  }
  return tokens;
}

function drawCode(ctx: CanvasRenderingContext2D, layer: CodeLayer, t: number): void {
  const dark = (layer.theme ?? 'dark') === 'dark';
  const r = layer.radius ?? 14;
  const fs = layer.fontSize ?? 13.5;
  const lh = Math.round(fs * 1.62);
  const headerH = layer.title || layer.showDots !== false ? 38 : 12;

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(0, 0, layer.width, layer.height, r);
  applyShadow(ctx, layer.shadow);
  ctx.fillStyle = dark ? '#18181B' : '#FFFFFF';
  ctx.fill();
  clearShadow(ctx);

  ctx.strokeStyle = dark ? '#27272A' : '#E4E4E7';
  ctx.lineWidth = 1.25;
  ctx.stroke();
  ctx.clip();

  if (headerH > 12) {
    ctx.fillStyle = dark ? '#1F1F23' : '#F5F5F7';
    ctx.fillRect(0, 0, layer.width, headerH);
    ctx.strokeStyle = dark ? '#27272A' : '#E4E4E7';
    ctx.beginPath();
    ctx.moveTo(0, headerH);
    ctx.lineTo(layer.width, headerH);
    ctx.stroke();

    if (layer.showDots !== false) {
      const dots = ['#FF5F56', '#FFBD2E', '#27C93F'];
      for (let i = 0; i < 3; i++) {
        ctx.fillStyle = dots[i];
        ctx.beginPath();
        ctx.arc(18 + i * 16, headerH * 0.5, 5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    if (layer.title) {
      ctx.font = fontString(12, 600, 'mono');
      ctx.fillStyle = dark ? '#A1A1AA' : '#52525B';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(layer.title, layer.width * 0.5, headerH * 0.5 + 0.5);
    }
  }

  const padTop = headerH + 14;
  const gutterW = 42;
  const highlightLine = layer.highlightLine !== undefined ? evalAnimatable(layer.highlightLine, t, -1) : -1;

  if (highlightLine >= 1 && highlightLine <= layer.lines.length + 0.5) {
    const hy = padTop + (highlightLine - 1) * lh - 3;
    ctx.fillStyle = dark ? 'rgba(255, 210, 63, 0.12)' : 'rgba(211, 51, 106, 0.08)';
    ctx.fillRect(0, hy, layer.width, lh);
    ctx.fillStyle = dark ? '#FFD23F' : '#D3336A';
    ctx.fillRect(0, hy, 3, lh);
  }

  let charsLeft =
    layer.visibleChars !== undefined ? Math.max(0, Math.floor(evalAnimatable(layer.visibleChars, t, 1e9))) : 1e9;
  const totalChars = layer.lines.reduce((sum, l) => sum + l.length + 1, 0);
  const isTyping = layer.visibleChars !== undefined && charsLeft < totalChars;

  ctx.font = fontString(fs, 500, 'mono');
  ctx.textBaseline = 'top';

  for (let i = 0; i < layer.lines.length; i++) {
    if (charsLeft <= 0 && isTyping) break;
    const lineNum = i + 1;
    const y = padTop + i * lh;
    const dimmed =
      layer.focusRange && (lineNum < layer.focusRange[0] || lineNum > layer.focusRange[1]);

    ctx.save();
    if (dimmed) ctx.globalAlpha *= 0.34;

    ctx.fillStyle = dark ? '#52525B' : '#A1A1AA';
    ctx.textAlign = 'right';
    ctx.fillText(String(lineNum), gutterW - 12, y);

    const rawLine = layer.lines[i];
    const shownLine = isTyping ? rawLine.slice(0, charsLeft) : rawLine;
    charsLeft -= rawLine.length + 1;

    ctx.textAlign = 'left';
    const tokens = tokenizeCodeLine(shownLine, dark);
    let cx = gutterW;
    for (const tok of tokens) {
      ctx.fillStyle = tok.color;
      ctx.fillText(tok.text, cx, y);
      cx += ctx.measureText(tok.text).width;
    }

    // Typing caret at active line end
    if (isTyping && charsLeft <= 0 && Math.floor(t * 3) % 2 === 0) {
      ctx.fillStyle = dark ? '#FFD23F' : '#D3336A';
      ctx.fillRect(cx + 1, y + 1, 2, fs + 2);
    }

    ctx.restore();
  }
  ctx.restore();
}

function traceMacPointer(ctx: CanvasRenderingContext2D): void {
  // Authentic sleek macOS / Screen Studio rounded cursor silhouette (tip at 0,0)
  ctx.beginPath();
  ctx.moveTo(0.8, 1.0);
  ctx.lineTo(0.8, 18.6);
  ctx.quadraticCurveTo(0.8, 20.1, 2.0, 19.2);
  ctx.lineTo(5.9, 15.5);
  ctx.lineTo(9.1, 22.1);
  ctx.quadraticCurveTo(9.6, 23.0, 10.6, 22.6);
  ctx.lineTo(12.6, 21.7);
  ctx.quadraticCurveTo(13.5, 21.2, 13.0, 20.2);
  ctx.lineTo(9.9, 13.7);
  ctx.lineTo(15.4, 13.2);
  ctx.quadraticCurveTo(16.9, 13.0, 15.9, 11.9);
  ctx.lineTo(2.2, 0.5);
  ctx.quadraticCurveTo(0.8, -0.3, 0.8, 1.0);
  ctx.closePath();
}

function traceModernDartPointer(ctx: CanvasRenderingContext2D): void {
  // Balanced modern geometric dart arrowhead (tip at 0,0) with symmetric wings and curved notch
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(12.2, 19.6);
  ctx.quadraticCurveTo(2.4, 15.8, -6.2, 21.6);
  ctx.closePath();
}

function drawCursor(ctx: CanvasRenderingContext2D, layer: CursorLayer, t: number): void {
  const cur = evalCursor(layer.waypoints, t);
  const size = Math.max(4, evalAnimatable(layer.size, t, 28));
  const speed = Math.hypot(cur.vx, cur.vy);
  const accent = layer.rippleColor ?? '#D3336A';
  const showRipple = layer.showRipple ?? true;
  const isModern = layer.style === 'modern';

  // Expanding double-ring click ripple (Screen Studio style)
  if (showRipple && cur.clickAge !== null) {
    const p = clamp(cur.clickAge / 0.6, 0, 1);
    const e = applyEasing(p, 'easeOutExpo');
    ctx.save();
    ctx.fillStyle = accent;
    ctx.globalAlpha *= (1 - p) * 0.16;
    ctx.beginPath();
    ctx.arc(cur.clickX, cur.clickY, 6 + e * 24, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = accent;
    ctx.lineWidth = Math.max(1, 2.6 * (1 - p));
    ctx.globalAlpha = (1 - p) * 0.85;
    ctx.beginPath();
    ctx.arc(cur.clickX, cur.clickY, 7 + e * 30, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // Tactile grip halo while actively dragging a node/element
  if (cur.dragging) {
    ctx.save();
    ctx.fillStyle = accent;
    ctx.globalAlpha *= 0.15;
    ctx.beginPath();
    ctx.arc(cur.x + 2, cur.y + 2, 17, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = accent;
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(cur.x + 2, cur.y + 2, 13, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // Physical cursor Z-elevation: lifts slightly when sweeping fast, presses down tight on click
  const lift = cur.pressed ? 0.35 : clamp(1.0 + speed * 0.00045, 1.0, 1.45);
  const scale = (size / 23) * (cur.pressed ? 0.86 : 1 + (lift - 1) * 0.08);
  const baseAngleRad = (evalAnimatable(layer.pointerAngle, t, 0) * Math.PI) / 180;
  const tilt = baseAngleRad + clamp(cur.vx * 0.00014, -0.14, 0.14);
  const bodyFill = layer.stroke ?? '#111113';
  const haloStroke = layer.fill ?? '#FFFFFF';

  // Crisp micro click sparks radiating cleanly on press
  if (showRipple && cur.clickAge !== null && cur.clickAge < 0.38) {
    const sp = clamp(cur.clickAge / 0.38, 0, 1);
    const se = applyEasing(sp, 'easeOutExpo');
    ctx.save();
    ctx.strokeStyle = accent;
    ctx.lineCap = 'round';
    ctx.lineWidth = Math.max(1, 2.2 * (1 - sp));
    ctx.globalAlpha *= (1 - sp) * 0.9;
    for (let k = 0; k < 6; k++) {
      const ang = (k / 6) * Math.PI * 2 + 0.35;
      const r0 = 10 + se * 14;
      const r1 = 15 + se * 24;
      ctx.beginPath();
      ctx.moveTo(cur.clickX + Math.cos(ang) * r0, cur.clickY + Math.sin(ang) * r0);
      ctx.lineTo(cur.clickX + Math.cos(ang) * r1, cur.clickY + Math.sin(ang) * r1);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Subtle directional motion trail ghosts when sweeping rapidly
  if (!isModern && speed > 240) {
    const ux = cur.vx / speed;
    const uy = cur.vy / speed;
    const trailDist = Math.min(20, speed * 0.013);
    for (const [step, alpha] of [
      [1.0, 0.07],
      [0.5, 0.14],
    ] as const) {
      ctx.save();
      ctx.globalAlpha *= alpha;
      ctx.translate(cur.x - ux * trailDist * step, cur.y - uy * trailDist * step);
      ctx.rotate(tilt);
      ctx.scale(scale, scale);
      traceMacPointer(ctx);
      ctx.fillStyle = bodyFill;
      ctx.fill();
      ctx.restore();
    }
  }

  ctx.save();
  ctx.translate(cur.x, cur.y);
  ctx.rotate(tilt);
  ctx.scale(scale, scale);

  if (isModern) {
    // Sleek white dart with crisp cobalt-blue outer rim & tight ambient shadow
    const fillCol = layer.fill ?? '#FFFFFF';
    const rimCol = layer.stroke ?? '#3B82F6';
    applyShadow(ctx, {
      color: rimCol,
      blur: Math.round(3.5 * lift),
      offsetX: 0,
      offsetY: Math.round(1 * lift),
    });
    traceModernDartPointer(ctx);
    ctx.strokeStyle = rimCol;
    ctx.lineWidth = 4.0;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.stroke();
    clearShadow(ctx);

    traceModernDartPointer(ctx);
    ctx.fillStyle = fillCol;
    ctx.fill();
    ctx.restore();
    return;
  }

  // Elevation-coupled soft drop shadow (lifts & softens on sweep, snaps tight on click!)
  applyShadow(ctx, {
    color: `rgba(15, 23, 42, ${cur.pressed ? 0.28 : 0.34})`,
    blur: Math.round(12 * lift),
    offsetX: Math.round(1.5 * lift),
    offsetY: Math.round(5.5 * lift),
  });
  traceMacPointer(ctx);
  ctx.strokeStyle = haloStroke;
  ctx.lineWidth = 3.2;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.stroke();
  clearShadow(ctx);

  // Crisp dark obsidian fill
  traceMacPointer(ctx);
  ctx.fillStyle = bodyFill;
  ctx.fill();

  // Subtle top specular highlight edge for tactile depth
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
  ctx.lineWidth = 0.7;
  ctx.stroke();
  ctx.restore();
}

function drawCallout(ctx: CanvasRenderingContext2D, layer: CalloutLayer): void {
  const padX = 14;
  const padY = 10;
  const dotSpace = layer.accent ? 14 : 0;

  ctx.font = fontString(14, 600, 'sans');
  const titleW = ctx.measureText(layer.text).width;
  let subW = 0;
  if (layer.subtext) {
    ctx.font = fontString(12, 500, 'sans');
    subW = ctx.measureText(layer.subtext).width;
  }

  const w = Math.max(titleW, subW) + padX * 2 + dotSpace;
  const h = layer.subtext ? padY * 2 + 34 : padY * 2 + 18;

  ctx.save();
  applyShadow(ctx, layer.shadow ?? { color: 'rgba(15, 23, 42, 0.16)', blur: 20, offsetY: 8 });
  ctx.fillStyle = layer.fill ?? '#18181B';
  ctx.beginPath();
  ctx.roundRect(0, 0, w, h, 12);
  ctx.fill();
  clearShadow(ctx);

  if (layer.stroke) {
    ctx.strokeStyle = layer.stroke;
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  // Optional directional pointer triangle
  const ptr = layer.pointer ?? 'none';
  if (ptr !== 'none') {
    ctx.fillStyle = layer.fill ?? '#18181B';
    ctx.beginPath();
    if (ptr === 'left') {
      ctx.moveTo(0, h * 0.5 - 6);
      ctx.lineTo(-7, h * 0.5);
      ctx.lineTo(0, h * 0.5 + 6);
    } else if (ptr === 'right') {
      ctx.moveTo(w, h * 0.5 - 6);
      ctx.lineTo(w + 7, h * 0.5);
      ctx.lineTo(w, h * 0.5 + 6);
    } else if (ptr === 'top') {
      ctx.moveTo(w * 0.5 - 6, 0);
      ctx.lineTo(w * 0.5, -7);
      ctx.lineTo(w * 0.5 + 6, 0);
    } else if (ptr === 'bottom') {
      ctx.moveTo(w * 0.5 - 6, h);
      ctx.lineTo(w * 0.5, h + 7);
      ctx.lineTo(w * 0.5 + 6, h);
    }
    ctx.closePath();
    ctx.fill();
  }

  if (layer.accent) {
    ctx.fillStyle = layer.accent;
    ctx.beginPath();
    ctx.arc(padX + 4, padY + 9, 4, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.font = fontString(14, 600, 'sans');
  ctx.fillStyle = layer.color ?? '#FFFFFF';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(layer.text, padX + dotSpace, padY);

  if (layer.subtext) {
    ctx.font = fontString(12, 500, 'sans');
    ctx.fillStyle = layer.subColor ?? '#A1A1AA';
    ctx.fillText(layer.subtext, padX + dotSpace, padY + 19);
  }
  ctx.restore();
}

function drawKeycap(ctx: CanvasRenderingContext2D, layer: KeycapLayer, t: number): void {
  const pressed = clamp(evalAnimatable(layer.pressed, t, 0), 0, 1);
  const dark = (layer.theme ?? 'light') === 'dark';
  let cx = 0;

  for (const key of layer.keys) {
    ctx.font = fontString(14, 600, 'mono');
    const tw = ctx.measureText(key).width;
    const kw = Math.max(34, tw + 22);
    const kh = 34;
    const dy = pressed * 2.5;

    // 3D base lip
    ctx.fillStyle = dark ? '#09090B' : '#D4D4D8';
    ctx.beginPath();
    ctx.roundRect(cx, 3, kw, kh, 8);
    ctx.fill();

    // Key top
    ctx.fillStyle = dark ? '#27272A' : '#FFFFFF';
    ctx.strokeStyle = dark ? '#3F3F46' : '#E4E4E7';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(cx, dy, kw, kh, 8);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = dark ? '#FAFAFA' : '#18181B';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(key, cx + kw * 0.5, dy + kh * 0.5 + 0.5);

    cx += kw + 8;
  }
}

function drawSourceFit(
  ctx: CanvasRenderingContext2D,
  src: RenderAssetSource,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  fit: 'cover' | 'contain' = 'cover'
): void {
  const sw = 'videoWidth' in src && src.videoWidth ? src.videoWidth : src.width;
  const sh = 'videoHeight' in src && src.videoHeight ? src.videoHeight : src.height;
  if (!sw || !sh) return;

  const sRatio = sw / sh;
  const dRatio = dw / dh;
  let sx = 0;
  let sy = 0;
  let sWidth = sw;
  let sHeight = sh;

  if (fit === 'cover') {
    if (sRatio > dRatio) {
      sWidth = sh * dRatio;
      sx = (sw - sWidth) * 0.5;
    } else {
      sHeight = sw / dRatio;
      sy = (sh - sHeight) * 0.5;
    }
    ctx.drawImage(src, sx, sy, sWidth, sHeight, dx, dy, dw, dh);
  } else {
    let rw = dw;
    let rh = dh;
    if (sRatio > dRatio) {
      rh = dw / sRatio;
    } else {
      rw = dh * sRatio;
    }
    ctx.drawImage(src, dx + (dw - rw) * 0.5, dy + (dh - rh) * 0.5, rw, rh);
  }
}

function resolveAsset(
  assets: RenderAssets | undefined,
  assetId: string,
  mediaTimeSec: number
): RenderAssetSource | null {
  if (!assets) return null;
  if (assets.videoFrameAt) {
    const dyn = assets.videoFrameAt(assetId, mediaTimeSec);
    if (dyn) return dyn;
  }
  return assets.images.get(assetId) ?? null;
}

function drawMedia(
  ctx: CanvasRenderingContext2D,
  layer: MediaLayer,
  t: number,
  assets?: RenderAssets
): void {
  const r = layer.radius ?? 14;
  const chromeH = layer.chromeTitle ? 34 : 0;
  const totalH = layer.height + chromeH;

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(0, 0, layer.width, totalH, r);
  applyShadow(ctx, layer.shadow);
  ctx.fillStyle = layer.chromeTheme === 'dark' ? '#18181B' : '#FFFFFF';
  ctx.fill();
  clearShadow(ctx);
  ctx.clip();

  if (chromeH > 0) {
    const dark = layer.chromeTheme === 'dark';
    ctx.fillStyle = dark ? '#1F1F23' : '#F5F5F7';
    ctx.fillRect(0, 0, layer.width, chromeH);
    const dots = ['#FF5F56', '#FFBD2E', '#27C93F'];
    for (let i = 0; i < 3; i++) {
      ctx.fillStyle = dots[i];
      ctx.beginPath();
      ctx.arc(16 + i * 14, chromeH * 0.5, 4.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.font = fontString(12, 600, 'sans');
    ctx.fillStyle = dark ? '#A1A1AA' : '#52525B';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(layer.chromeTitle ?? '', layer.width * 0.5, chromeH * 0.5 + 0.5);

    ctx.strokeStyle = dark ? '#27272A' : '#E4E4E7';
    ctx.beginPath();
    ctx.moveTo(0, chromeH);
    ctx.lineTo(layer.width, chromeH);
    ctx.stroke();
  }

  const localT = Math.max(0, t - (layer.from ?? 0));
  const mediaT = (layer.mediaStart ?? 0) + localT * (layer.playbackRate ?? 1);
  const src = resolveAsset(assets, layer.assetId, mediaT);
  if (src) {
    drawSourceFit(ctx, src, 0, chromeH, layer.width, layer.height, layer.fit ?? 'cover');
  } else {
    ctx.fillStyle = '#F5F5F7';
    ctx.fillRect(0, chromeH, layer.width, layer.height);
    ctx.fillStyle = '#71717A';
    ctx.font = fontString(14, 600, 'mono');
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`Asset: ${layer.assetId}`, layer.width * 0.5, chromeH + layer.height * 0.5);
  }
  ctx.restore();

  if (layer.stroke) {
    ctx.beginPath();
    ctx.roundRect(0, 0, layer.width, totalH, r);
    ctx.strokeStyle = layer.stroke;
    ctx.lineWidth = layer.strokeWidth ?? 1.25;
    ctx.stroke();
  }
}

function drawWipe(
  ctx: CanvasRenderingContext2D,
  layer: WipeLayer,
  t: number,
  assets?: RenderAssets
): void {
  const r = layer.radius ?? 16;
  const split = clamp(evalAnimatable(layer.split, t, 0.5), 0, 1);
  const divX = layer.width * split;
  const localT = Math.max(0, t - (layer.from ?? 0));
  const before = resolveAsset(assets, layer.beforeAssetId, localT);
  const after = resolveAsset(assets, layer.afterAssetId, localT);

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(0, 0, layer.width, layer.height, r);
  applyShadow(ctx, layer.shadow);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  clearShadow(ctx);
  ctx.clip();

  // After (right side / base)
  if (after) drawSourceFit(ctx, after, 0, 0, layer.width, layer.height, 'cover');

  // Before (left side clipped at divX)
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, divX, layer.height);
  ctx.clip();
  if (before) drawSourceFit(ctx, before, 0, 0, layer.width, layer.height, 'cover');
  ctx.restore();

  // Divider line & handle
  const divColor = layer.dividerColor ?? '#18181B';
  ctx.strokeStyle = divColor;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(divX, 0);
  ctx.lineTo(divX, layer.height);
  ctx.stroke();

  ctx.fillStyle = divColor;
  ctx.beginPath();
  ctx.arc(divX, layer.height * 0.5, 16, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(divX - 5, layer.height * 0.5 - 4);
  ctx.lineTo(divX - 9, layer.height * 0.5);
  ctx.lineTo(divX - 5, layer.height * 0.5 + 4);
  ctx.moveTo(divX + 5, layer.height * 0.5 - 4);
  ctx.lineTo(divX + 9, layer.height * 0.5);
  ctx.lineTo(divX + 5, layer.height * 0.5 + 4);
  ctx.stroke();

  // Optional corner pills
  if (layer.beforeLabel && split > 0.16) {
    drawCornerPill(ctx, 16, 16, layer.beforeLabel, '#18181B', '#FFFFFF');
  }
  if (layer.afterLabel && split < 0.84) {
    ctx.font = fontString(12, 600, 'sans');
    const pw = ctx.measureText(layer.afterLabel).width + 22;
    drawCornerPill(ctx, layer.width - pw - 16, 16, layer.afterLabel, '#FFD23F', '#2B1A10');
  }
  ctx.restore();

  if (layer.stroke) {
    ctx.beginPath();
    ctx.roundRect(0, 0, layer.width, layer.height, r);
    ctx.strokeStyle = layer.stroke;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
}

function drawCornerPill(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  text: string,
  fill: string,
  color: string
): void {
  ctx.save();
  ctx.font = fontString(12, 600, 'sans');
  const w = ctx.measureText(text).width + 22;
  const h = 26;
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 8);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + w * 0.5, y + h * 0.5 + 0.5);
  ctx.restore();
}

function drawHtml(
  ctx: CanvasRenderingContext2D,
  layer: HtmlLayer,
  assets?: RenderAssets
): void {
  const key = htmlLayerCacheKey(layer);
  const src = assets?.images.get(key) ?? null;
  const r = layer.radius ?? 0;

  ctx.save();
  drawLayeredRoundedShadow(ctx, layer.width, layer.height, r, layer.shadow);
  if (r > 0) {
    ctx.beginPath();
    ctx.roundRect(0, 0, layer.width, layer.height, r);
    ctx.clip();
  }
  if (src) {
    ctx.drawImage(src, 0, 0, layer.width, layer.height);
  } else {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, layer.width, layer.height);
  }
  ctx.restore();
}

function measureChildExtent(layer: Layer, t: number): { w: number; h: number } {
  if ('width' in layer && 'height' in layer) {
    return {
      w: evalAnimatable(layer.width, t, 0),
      h: evalAnimatable(layer.height, t, 0),
    };
  }
  if (layer.type === 'circle') {
    const d = evalAnimatable(layer.radius, t, 16) * 2;
    return { w: d, h: d };
  }
  if (layer.type === 'text') {
    return { w: 220, h: layer.fontSize * (layer.lineHeight ?? 1.2) };
  }
  return { w: 120, h: 48 };
}

function hash01(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function hexToRgba(hex: string, alpha: number): string {
  const a = clamp(alpha, 0, 1).toFixed(3);
  if (!hex.startsWith('#')) return hex;
  const clean = hex.slice(1).trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    return `rgba(${r},${g},${b},${a})`;
  }
  if (clean.length >= 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return `rgba(${r},${g},${b},${a})`;
  }
  return `rgba(255,210,63,${a})`;
}

/**
 * Deterministic procedural particle emitter (pure function of time `t`, scrub-safe & 180 fps ready).
 * Renders flickering fire, billowing smoke, streaked embers, drifting spores, electric aura, snow, and rain.
 */
function drawParticles(ctx: CanvasRenderingContext2D, layer: ParticlesLayer, t: number): void {
  const count = clamp(Math.round(layer.count ?? 48), 1, 260);
  const spreadX = layer.spreadX ?? 120;
  const spreadY = layer.spreadY ?? 40;
  const seed = (layer.seed ?? 1) * 97.31;
  const preset = layer.preset;
  const baseAlpha = ctx.globalAlpha;

  ctx.save();
  if (preset === 'fire' || preset === 'embers' || preset === 'aura' || preset === 'spores') {
    ctx.globalCompositeOperation = 'lighter';
  }

  for (let i = 0; i < count; i++) {
    const h0 = hash01(seed + i * 13.7);
    const h1 = hash01(seed + i * 29.3 + 5.1);
    const h2 = hash01(seed + i * 47.9 + 11.7);
    const h3 = hash01(seed + i * 71.1 + 19.3);

    if (preset === 'fire') {
      const lifeDur = (layer.lifetime ?? 0.95) * (0.65 + h2 * 0.7);
      const life = ((t / lifeDur + h0) % 1 + 1) % 1;
      const spd = (layer.speed ?? 125) * (0.75 + h1 * 0.55);
      const wind = layer.windX ?? 8;
      const sway = Math.sin(t * (7 + h3 * 6) + i * 2.1) * (6 + life * 16);
      const px = (h1 - 0.5) * spreadX * (1 - life * 0.55) + sway + wind * life * lifeDur;
      const py = (h2 - 0.5) * spreadY * 0.4 - life * spd * lifeDur;
      const sz = (layer.size ?? 12) * (0.65 + h3 * 0.75) * (1 - life * 0.72);
      const alpha = Math.sin(Math.min(1, life * 4.5) * Math.PI * 0.5) * (1 - life) * (1 - life * 0.35);
      if (sz < 0.8 || alpha < 0.01) continue;

      const coreCol = life < 0.28 ? '#FFF7C4' : life < 0.62 ? (layer.color ?? '#FF9B26') : (layer.colorEnd ?? '#DC2626');
      const g = ctx.createRadialGradient(px, py, 0, px, py, sz * 1.45);
      g.addColorStop(0, hexToRgba(coreCol, alpha * 0.92));
      g.addColorStop(0.55, hexToRgba(layer.color ?? '#FF7B1A', alpha * 0.48));
      g.addColorStop(1, 'rgba(220,38,38,0)');
      ctx.globalAlpha = baseAlpha;
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(px, py, sz * 1.05, sz * 1.65, sway * 0.012, 0, Math.PI * 2);
      ctx.fill();
    } else if (preset === 'smoke') {
      const lifeDur = (layer.lifetime ?? 2.8) * (0.7 + h2 * 0.6);
      const life = ((t / lifeDur + h0) % 1 + 1) % 1;
      const spd = (layer.speed ?? 58) * (0.7 + h1 * 0.6);
      const wind = layer.windX ?? 26;
      const curl = Math.sin(t * (1.8 + h3 * 1.6) + i * 1.7) * (10 + life * 24);
      const px = (h1 - 0.5) * spreadX + curl + wind * life * lifeDur;
      const py = (h2 - 0.5) * spreadY - life * spd * lifeDur;
      const sz = (layer.size ?? 20) * (0.7 + h3 * 0.7) * (0.65 + life * 2.1);
      const fadeIn = clamp(life * 4.0, 0, 1);
      const fadeOut = clamp((1 - life) * 1.4, 0, 1);
      const alpha = fadeIn * fadeOut * 0.28;
      if (alpha < 0.006) continue;

      const col = layer.color ?? '#2D242E';
      const g = ctx.createRadialGradient(px, py, 0, px, py, sz);
      g.addColorStop(0, hexToRgba(col, alpha));
      g.addColorStop(0.6, hexToRgba(col, alpha * 0.45));
      g.addColorStop(1, hexToRgba(col, 0));
      ctx.globalAlpha = baseAlpha;
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(px, py, sz, 0, Math.PI * 2);
      ctx.fill();
    } else if (preset === 'embers') {
      const lifeDur = (layer.lifetime ?? 2.2) * (0.6 + h2 * 0.85);
      const life = ((t / lifeDur + h0) % 1 + 1) % 1;
      const spd = (layer.speed ?? 155) * (0.65 + h1 * 0.85);
      const wind = (layer.windX ?? 42) * (0.5 + h3);
      const swirl = Math.sin(t * (3.5 + h3 * 4.5) + i * 2.9) * (18 + life * 34);
      const px = (h1 - 0.5) * spreadX + swirl + wind * life * lifeDur;
      const py = (h2 - 0.5) * spreadY - life * spd * lifeDur;
      const prevLife = Math.max(0, life - 0.032);
      const prevSwirl = Math.sin((t - 0.032 * lifeDur) * (3.5 + h3 * 4.5) + i * 2.9) * (18 + prevLife * 34);
      const ppx = (h1 - 0.5) * spreadX + prevSwirl + wind * prevLife * lifeDur;
      const ppy = (h2 - 0.5) * spreadY - prevLife * spd * lifeDur;

      const flicker = 0.65 + 0.35 * Math.sin(t * (16 + h2 * 14) + i);
      const alpha = clamp(life * 6, 0, 1) * (1 - life) * flicker;
      if (alpha < 0.02) continue;

      const r = (layer.size ?? 3.6) * (0.55 + h3 * 0.85) * (1 - life * 0.45);
      ctx.globalAlpha = baseAlpha * alpha;
      ctx.strokeStyle = h3 > 0.55 ? (layer.color ?? '#FFD23F') : (layer.colorEnd ?? '#FF6B2B');
      ctx.lineWidth = Math.max(1.2, r * 0.9);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(ppx, ppy);
      ctx.lineTo(px, py);
      ctx.stroke();

      ctx.fillStyle = '#FFF8DC';
      ctx.beginPath();
      ctx.arc(px, py, Math.max(1, r * 0.62), 0, Math.PI * 2);
      ctx.fill();
    } else if (preset === 'spores') {
      const lifeDur = (layer.lifetime ?? 4.8) * (0.7 + h2 * 0.7);
      const life = ((t / lifeDur + h0) % 1 + 1) % 1;
      const spd = (layer.speed ?? 38) * (0.5 + h1 * 0.9);
      const wind = layer.windX ?? 24;
      const drift = Math.sin(t * (1.2 + h3 * 1.4) + i * 3.1) * 28;
      const px = (h1 - 0.5) * spreadX + drift + wind * life * lifeDur;
      const py = (h2 - 0.5) * spreadY - life * spd * lifeDur;
      const twinkle = 0.4 + 0.6 * Math.pow(0.5 + 0.5 * Math.sin(t * (2.6 + h2 * 3.4) + i * 1.9), 2);
      const env = Math.sin(life * Math.PI);
      const alpha = env * twinkle * 0.92;
      if (alpha < 0.02) continue;

      const r = (layer.size ?? 3.8) * (0.55 + h3 * 0.9);
      const col = h3 > 0.45 ? (layer.color ?? '#FFE8A3') : (layer.colorEnd ?? '#FFD23F');
      const g = ctx.createRadialGradient(px, py, 0, px, py, r * 2.6);
      g.addColorStop(0, hexToRgba('#FFFFFF', alpha));
      g.addColorStop(0.35, hexToRgba(col, alpha * 0.85));
      g.addColorStop(1, hexToRgba(col, 0));
      ctx.globalAlpha = baseAlpha;
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(px, py, r * 2.6, 0, Math.PI * 2);
      ctx.fill();
    } else if (preset === 'aura') {
      const lifeDur = (layer.lifetime ?? 1.1) * (0.55 + h2 * 0.75);
      const life = ((t / lifeDur + h0) % 1 + 1) % 1;
      const spd = (layer.speed ?? 340) * (0.7 + h1 * 0.7);
      const sway = Math.sin(t * (9 + h3 * 8) + i * 2.3) * 14;
      const px = (h1 - 0.5) * spreadX + sway;
      const py = (h2 - 0.5) * spreadY - life * spd * lifeDur;
      const len = (layer.size ?? 24) * (0.7 + h3 * 1.4) * (1 - life * 0.4);
      const alpha = clamp(life * 5, 0, 1) * (1 - life) * 0.9;
      if (alpha < 0.02) continue;

      const col = h3 > 0.42 ? (layer.color ?? '#38BDF8') : (layer.colorEnd ?? '#818CF8');
      ctx.globalAlpha = baseAlpha * alpha;
      ctx.strokeStyle = col;
      ctx.lineWidth = Math.max(1.6, 1.5 + h2 * 2.8);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(px, py + len);
      ctx.lineTo(px + sway * 0.14, py - len * 0.35);
      ctx.stroke();

      ctx.fillStyle = '#E0F2FE';
      ctx.beginPath();
      ctx.arc(px + sway * 0.14, py - len * 0.35, 2.0 + h2 * 1.8, 0, Math.PI * 2);
      ctx.fill();
    } else if (preset === 'snow') {
      const lifeDur = (layer.lifetime ?? 4.2) * (0.65 + h2 * 0.75);
      const life = ((t / lifeDur + h0) % 1 + 1) % 1;
      const spd = (layer.speed ?? 125) * (0.6 + h1 * 0.9);
      const wind = layer.windX ?? -72;
      const flutter = Math.sin(t * (2.2 + h3 * 2.4) + i * 2.7) * 18;
      const px = (h1 - 0.5) * spreadX + flutter + wind * life * lifeDur;
      const py = (h2 - 0.5) * spreadY + life * spd * lifeDur;
      const r = (layer.size ?? 3.2) * (0.45 + h3 * 0.95);
      const alpha = Math.sin(life * Math.PI) * (0.45 + h2 * 0.5);
      if (alpha < 0.02) continue;

      ctx.globalAlpha = baseAlpha * alpha;
      ctx.fillStyle = layer.color ?? '#F1F5F9';
      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.fill();
    } else if (preset === 'rain') {
      const lifeDur = (layer.lifetime ?? 0.75) * (0.65 + h2 * 0.65);
      const life = ((t / lifeDur + h0) % 1 + 1) % 1;
      const spd = (layer.speed ?? 680) * (0.8 + h1 * 0.4);
      const wind = layer.windX ?? -160;
      const px = (h1 - 0.5) * spreadX + wind * life * lifeDur;
      const py = (h2 - 0.5) * spreadY + life * spd * lifeDur;
      const len = (layer.size ?? 26) * (0.7 + h3 * 0.7);
      const alpha = Math.sin(life * Math.PI) * 0.55;
      if (alpha < 0.02) continue;

      ctx.globalAlpha = baseAlpha * alpha;
      ctx.strokeStyle = layer.color ?? '#BAE6FD';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(px + (wind / Math.max(1, spd)) * len, py + len);
      ctx.stroke();
    }
  }

  ctx.restore();
}

/**
 * Dynamic time-animated volumetric lights & moving shadows (torch flicker, sweeping sunbeams, drifting shadow clouds).
 */
function drawLight(ctx: CanvasRenderingContext2D, layer: LightLayer, t: number): void {
  const kind = layer.kind;
  const intensity = clamp(layer.intensity ?? 0.55, 0, 1);
  const speed = layer.speed ?? 1;
  const seed = (layer.seed ?? 1) * 3.7;
  const baseAlpha = ctx.globalAlpha;

  ctx.save();
  if (kind === 'torch') {
    // Organic multi-harmonic flame flicker so surrounding stone/armor visibly dances with light
    const flicker =
      0.82 +
      0.13 * Math.sin(t * 10.5 * speed + seed) +
      0.07 * Math.sin(t * 23.1 * speed + seed * 2.3) +
      0.05 * Math.cos(t * 15.7 * speed - seed);
    const r = (layer.radius ?? 190) * (0.92 + 0.12 * flicker);
    const col = layer.color ?? '#FF9A2E';
    ctx.globalCompositeOperation = 'lighter';
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
    g.addColorStop(0, hexToRgba('#FFF4C4', intensity * flicker * 0.55));
    g.addColorStop(0.32, hexToRgba(col, intensity * flicker * 0.34));
    g.addColorStop(0.7, hexToRgba(col, intensity * flicker * 0.1));
    g.addColorStop(1, hexToRgba(col, 0));
    ctx.globalAlpha = baseAlpha;
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
  } else if (kind === 'beam') {
    const baseAngle = ((layer.angle ?? 125) * Math.PI) / 180;
    const swayRad = (((layer.sway ?? 8) * Math.PI) / 180) * Math.sin(t * 0.85 * speed + seed);
    const pulse = 0.84 + 0.16 * Math.sin(t * 1.45 * speed + seed * 1.7);
    const halfW = (layer.radius ?? 260) * 0.5;
    const len = layer.length ?? 720;
    const col = layer.color ?? '#FFE8A3';

    ctx.globalCompositeOperation = 'lighter';
    ctx.rotate(baseAngle + swayRad);
    const g = ctx.createLinearGradient(0, 0, len, 0);
    g.addColorStop(0, hexToRgba('#FFFFFF', intensity * pulse * 0.45));
    g.addColorStop(0.22, hexToRgba(col, intensity * pulse * 0.34));
    g.addColorStop(0.75, hexToRgba(col, intensity * pulse * 0.1));
    g.addColorStop(1, hexToRgba(col, 0));
    ctx.globalAlpha = baseAlpha;
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(0, -halfW * 0.28);
    ctx.lineTo(len, -halfW);
    ctx.lineTo(len, halfW);
    ctx.lineTo(0, halfW * 0.28);
    ctx.closePath();
    ctx.fill();
  } else if (kind === 'shadow') {
    // Drifting atmospheric cloud/smoke shadow band moving smoothly across surfaces
    const travel = (layer.sway ?? 280) * Math.sin(t * 0.55 * speed + seed);
    const driftY = Math.cos(t * 0.35 * speed + seed) * 28;
    const rx = layer.radius ?? 380;
    const ry = rx * 0.58;
    const col = layer.color ?? '#05040A';

    ctx.translate(travel, driftY);
    const g = ctx.createRadialGradient(0, 0, rx * 0.12, 0, 0, rx);
    g.addColorStop(0, hexToRgba(col, intensity * 0.62));
    g.addColorStop(0.55, hexToRgba(col, intensity * 0.3));
    g.addColorStop(1, hexToRgba(col, 0));
    ctx.globalAlpha = baseAlpha;
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, -0.22, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawGroup(
  ctx: CanvasRenderingContext2D,
  layer: GroupLayer,
  t: number,
  sceneW: number,
  sceneH: number,
  assets?: RenderAssets
): void {
  const stagger = layer.staggerDelay ?? 0;
  for (let i = 0; i < layer.children.length; i++) {
    const child = layer.children[i];
    const shiftedT = stagger > 0 ? t - i * stagger : t;
    drawSingleLayer(ctx, child, shiftedT, sceneW, sceneH, assets);
  }
}

function drawStack(
  ctx: CanvasRenderingContext2D,
  layer: StackLayer,
  t: number,
  sceneW: number,
  sceneH: number,
  assets?: RenderAssets
): void {
  const dir = layer.direction ?? 'column';
  const gap = layer.gap ?? 16;
  const pad = layer.padding ?? 0;
  const stagger = layer.staggerDelay ?? 0;
  let offset = pad;

  for (let i = 0; i < layer.children.length; i++) {
    const child = layer.children[i];
    const shiftedT = stagger > 0 ? t - i * stagger : t;
    const ext = measureChildExtent(child, shiftedT);
    ctx.save();
    if (dir === 'row') ctx.translate(offset, pad);
    else ctx.translate(pad, offset);
    drawSingleLayer(ctx, child, shiftedT, sceneW, sceneH, assets);
    ctx.restore();
    offset += (dir === 'row' ? ext.w : ext.h) + gap;
  }
}

let blurMaskScratchCanvas: HTMLCanvasElement | null = null;
let blurMaskScratchCtx: CanvasRenderingContext2D | null = null;
let sharpMaskScratchCanvas: HTMLCanvasElement | null = null;
let sharpMaskScratchCtx: CanvasRenderingContext2D | null = null;
let alphaMaskScratchCanvas: HTMLCanvasElement | null = null;
let alphaMaskScratchCtx: CanvasRenderingContext2D | null = null;

function ensureScratchCanvas(
  canvas: HTMLCanvasElement | null,
  ctx: CanvasRenderingContext2D | null,
  w: number,
  h: number
): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D | null } {
  if (!canvas) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return { canvas: c, ctx: c.getContext('2d') };
  }
  if (canvas.width < w || canvas.height < h) {
    canvas.width = Math.max(canvas.width, w);
    canvas.height = Math.max(canvas.height, h);
    return { canvas, ctx: canvas.getContext('2d') };
  }
  return { canvas, ctx };
}

interface CameraDepthInfo {
  focusDistance: number;
  aperture: number;
}

function drawLayerContentBody(
  targetCtx: CanvasRenderingContext2D,
  layer: Layer,
  t: number,
  sceneW: number,
  sceneH: number,
  assets?: RenderAssets,
  skipTextBlur = false
): void {
  switch (layer.type) {
    case 'grid':
      drawGrid(targetCtx, layer, sceneW, sceneH);
      break;
    case 'card':
    case 'rect':
      drawCardOrRect(targetCtx, layer, t);
      break;
    case 'circle':
      drawCircle(targetCtx, layer, t);
      break;
    case 'gradient':
      drawGradient(targetCtx, layer, t);
      break;
    case 'field':
      drawField(targetCtx, layer, t);
      break;
    case 'text':
      drawText(targetCtx, layer, t, skipTextBlur);
      break;
    case 'counter':
      drawCounter(targetCtx, layer, t);
      break;
    case 'badge':
      drawBadge(targetCtx, layer);
      break;
    case 'path':
      drawPath(targetCtx, layer, t);
      break;
    case 'sparkline':
      drawSparkline(targetCtx, layer, t);
      break;
    case 'barChart':
      drawBarChart(targetCtx, layer, t);
      break;
    case 'progressRing':
      drawProgressRing(targetCtx, layer, t);
      break;
    case 'code':
      drawCode(targetCtx, layer, t);
      break;
    case 'cursor':
      drawCursor(targetCtx, layer, t);
      break;
    case 'callout':
      drawCallout(targetCtx, layer);
      break;
    case 'keycap':
      drawKeycap(targetCtx, layer, t);
      break;
    case 'media':
      drawMedia(targetCtx, layer, t, assets);
      break;
    case 'wipe':
      drawWipe(targetCtx, layer, t, assets);
      break;
    case 'html':
      drawHtml(targetCtx, layer, assets);
      break;
    case 'particles':
      drawParticles(targetCtx, layer, t);
      break;
    case 'light':
      drawLight(targetCtx, layer, t);
      break;
    case 'group':
      drawGroup(targetCtx, layer, t, sceneW, sceneH, assets);
      break;
    case 'stack':
      drawStack(targetCtx, layer, t, sceneW, sceneH, assets);
      break;
  }
}

function applyLayerClipAndFade(
  ctx: CanvasRenderingContext2D,
  layer: Layer,
  t: number,
  sceneW: number,
  sceneH: number,
  drawBody: (targetCtx: CanvasRenderingContext2D) => void
): void {
  // Optional animatable rounded-rectangle viewport clip in local coordinates
  const evalClip = layer.clipRect
    ? {
        x: evalAnimatable(layer.clipRect.x, t, 0),
        y: evalAnimatable(layer.clipRect.y, t, 0),
        width: Math.max(0, evalAnimatable(layer.clipRect.width, t, 0)),
        height: Math.max(0, evalAnimatable(layer.clipRect.height, t, 0)),
        radius: Math.max(0, evalAnimatable(layer.clipRect.radius, t, 0)),
      }
    : null;
  if (evalClip) {
    ctx.beginPath();
    if (evalClip.radius > 0) ctx.roundRect(evalClip.x, evalClip.y, evalClip.width, evalClip.height, evalClip.radius);
    else ctx.rect(evalClip.x, evalClip.y, evalClip.width, evalClip.height);
    ctx.clip();
  }

  // Optional directional clip reveal
  if (layer.reveal !== undefined) {
    const rev = clamp(evalAnimatable(layer.reveal, t, 1), 0, 1);
    if (rev <= 0.001) {
      return;
    }
    if (rev < 0.999) {
      const rw = 'width' in layer && typeof layer.width === 'number' ? layer.width : sceneW;
      const rh = 'height' in layer && typeof layer.height === 'number' ? layer.height : sceneH;
      const dir = layer.revealDirection ?? 'up';
      ctx.beginPath();
      if (dir === 'up') ctx.rect(-100, rh * (1 - rev), rw + 200, rh * rev + 100);
      else if (dir === 'down') ctx.rect(-100, -100, rw + 200, rh * rev + 100);
      else if (dir === 'left') ctx.rect(rw * (1 - rev), -100, rw * rev + 100, rh + 200);
      else ctx.rect(-100, -100, rw * rev + 100, rh + 200);
      ctx.clip();
    }
  }

  const useAlphaMaskFade =
    Boolean(layer.edgeFade) &&
    (layer.edgeFade!.mode === 'mask' || !layer.edgeFade!.color || layer.edgeFade!.color === 'transparent') &&
    typeof document !== 'undefined';

  const fadeRect = layer.edgeFade
    ? evalClip
      ? { x: evalClip.x, y: evalClip.y, width: evalClip.width, height: evalClip.height }
      : {
          x: 0,
          y: 0,
          width: 'width' in layer && typeof layer.width === 'number' ? layer.width : sceneW,
          height: 'height' in layer && typeof layer.height === 'number' ? layer.height : sceneH,
        }
    : null;

  if (useAlphaMaskFade && fadeRect && fadeRect.width > 0 && fadeRect.height > 0) {
    const fw = Math.max(1, Math.ceil(fadeRect.width));
    const fh = Math.max(1, Math.ceil(fadeRect.height));
    if (!edgeFadeScratchCanvas) {
      edgeFadeScratchCanvas = document.createElement('canvas');
      edgeFadeScratchCanvas.width = fw;
      edgeFadeScratchCanvas.height = fh;
      edgeFadeScratchCtx = edgeFadeScratchCanvas.getContext('2d');
    } else if (edgeFadeScratchCanvas.width < fw || edgeFadeScratchCanvas.height < fh) {
      edgeFadeScratchCanvas.width = Math.max(edgeFadeScratchCanvas.width, fw);
      edgeFadeScratchCanvas.height = Math.max(edgeFadeScratchCanvas.height, fh);
      edgeFadeScratchCtx = edgeFadeScratchCanvas.getContext('2d');
    }
    if (edgeFadeScratchCtx) {
      edgeFadeScratchCtx.save();
      edgeFadeScratchCtx.setTransform(1, 0, 0, 1, 0, 0);
      edgeFadeScratchCtx.globalAlpha = 1;
      edgeFadeScratchCtx.globalCompositeOperation = 'source-over';
      edgeFadeScratchCtx.clearRect(0, 0, fw, fh);
      edgeFadeScratchCtx.beginPath();
      edgeFadeScratchCtx.rect(0, 0, fw, fh);
      edgeFadeScratchCtx.clip();
      edgeFadeScratchCtx.translate(-fadeRect.x, -fadeRect.y);
      drawBody(edgeFadeScratchCtx);
      edgeFadeScratchCtx.restore();

      edgeFadeScratchCtx.save();
      edgeFadeScratchCtx.setTransform(1, 0, 0, 1, 0, 0);
      applyEdgeFadeMask(edgeFadeScratchCtx, fw, fh, layer.edgeFade!);
      edgeFadeScratchCtx.restore();

      ctx.drawImage(edgeFadeScratchCanvas, 0, 0, fw, fh, fadeRect.x, fadeRect.y, fadeRect.width, fadeRect.height);
    } else {
      drawBody(ctx);
    }
  } else {
    drawBody(ctx);
    if (layer.edgeFade && fadeRect) {
      drawEdgeFade(ctx, fadeRect, layer.edgeFade);
    }
  }
}

function drawSingleLayer(
  ctx: CanvasRenderingContext2D,
  layer: Layer,
  t: number,
  sceneW: number,
  sceneH: number,
  assets?: RenderAssets,
  subSampled = false,
  skipMotionBlur = false,
  cameraDepth?: CameraDepthInfo
): void {
  const from = layer.from ?? 0;
  const to = layer.to ?? Number.POSITIVE_INFINITY;
  if (t < from || t > to) return;

  // Optional per-layer velocity-aware multi-sample shutter motion blur using exact premultiplied
  // additive integration on an offscreen scratch buffer (Canvas 2D fallback when GPU quad blur is inactive).
  if (
    !subSampled &&
    !skipMotionBlur &&
    layer.motionBlur &&
    layer.motionBlur > 0.01 &&
    typeof document !== 'undefined' &&
    ctx.canvas
  ) {
    const halfSpan = clamp(layer.motionBlur, 0, 1.5) / 60;
    const dtProbe = Math.min(halfSpan, 1 / 120);
    const t0 = Math.max(from, t - dtProbe);
    const t1 = Math.min(to, t + dtProbe);
    const span = Math.max(1e-4, t1 - t0);
    const vx = (evalAnimatable(layer.x, t1, 0) - evalAnimatable(layer.x, t0, 0)) / span;
    const vy = (evalAnimatable(layer.y, t1, 0) - evalAnimatable(layer.y, t0, 0)) / span;
    const vs = (evalAnimatable(layer.scale, t1, 1) - evalAnimatable(layer.scale, t0, 1)) / span;
    const speedPx = (Math.hypot(vx, vy) + Math.abs(vs) * 320) * halfSpan * 2;
    if (speedPx > 5.0) {
      const cw = ctx.canvas.width;
      const ch = ctx.canvas.height;
      if (!motionBlurScratchCanvas || motionBlurScratchCanvas.width !== cw || motionBlurScratchCanvas.height !== ch) {
        motionBlurScratchCanvas = document.createElement('canvas');
        motionBlurScratchCanvas.width = cw;
        motionBlurScratchCanvas.height = ch;
        motionBlurScratchCtx = motionBlurScratchCanvas.getContext('2d');
      }
      if (motionBlurScratchCtx) {
        const mb = motionBlurScratchCtx;
        const taps = speedPx > 24 ? 5 : 3;
        const weights = taps === 5 ? [0.14, 0.22, 0.28, 0.22, 0.14] : [0.25, 0.5, 0.25];
        const halfIdx = (taps - 1) * 0.5;
        const curMatrix = ctx.getTransform();

        mb.save();
        mb.setTransform(1, 0, 0, 1, 0, 0);
        mb.globalAlpha = 1;
        mb.globalCompositeOperation = 'source-over';
        mb.clearRect(0, 0, cw, ch);
        mb.setTransform(curMatrix);
        mb.globalCompositeOperation = 'lighter';
        for (let k = 0; k < taps; k++) {
          const frac = (k - halfIdx) / halfIdx;
          const tk = clamp(t + frac * halfSpan, from, to);
          mb.save();
          mb.globalAlpha = weights[k];
          drawSingleLayer(mb, layer, tk, sceneW, sceneH, assets, true, true, cameraDepth);
          mb.restore();
        }
        mb.restore();

        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.drawImage(motionBlurScratchCanvas, 0, 0);
        ctx.restore();
        return;
      }
    }
  }

  const opacity = clamp(evalAnimatable(layer.opacity, t, 1), 0, 1);
  if (opacity <= 0.002) return;

  const x = evalAnimatable(layer.x, t, 0);
  const y = evalAnimatable(layer.y, t, 0);
  const z = evalAnimatable(layer.z, t, 0);
  const rxDeg = evalAnimatable(layer.rotateX, t, 0);
  const ryDeg = evalAnimatable(layer.rotateY, t, 0);
  const persp = Math.max(200, layer.perspective ?? 1200);
  const s = evalAnimatable(layer.scale, t, 1);
  const sx = layer.scaleX !== undefined ? evalAnimatable(layer.scaleX, t, 1) : s;
  const sy = layer.scaleY !== undefined ? evalAnimatable(layer.scaleY, t, 1) : s;
  const rot = evalAnimatable(layer.rotate, t, 0);

  ctx.save();
  ctx.globalAlpha *= opacity;
  if (layer.blendMode && layer.blendMode !== 'source-over') {
    ctx.globalCompositeOperation = layer.blendMode;
  }

  // Optional transform pivot (anchorX/anchorY in 0..1 inside width/height)
  const ax = layer.anchorX ?? 0;
  const ay = layer.anchorY ?? 0;
  let pivotX = 0;
  let pivotY = 0;
  const lw = 'width' in layer ? evalAnimatable(layer.width as number, t, 0) : evalAnimatable(layer.clipRect?.width, t, 0);
  const lh = 'height' in layer ? evalAnimatable(layer.height as number, t, 0) : evalAnimatable(layer.clipRect?.height, t, 0);
  if ((ax !== 0 || ay !== 0) && (rot !== 0 || sx !== 1 || sy !== 1)) {
    pivotX = lw * ax;
    pivotY = lh * ay;
  }
  ctx.translate(x + pivotX, y + pivotY);
  if (rot !== 0) ctx.rotate((rot * Math.PI) / 180);
  if (sx !== 1 || sy !== 1) ctx.scale(sx, sy);
  if (pivotX !== 0 || pivotY !== 0) ctx.translate(-pivotX, -pivotY);

  // Deterministic Canvas 2D 2.5D/3D fallback (perspective scale + cosine foreshortening around tilt pivot)
  if (Math.abs(z) > 0.01 || Math.abs(rxDeg) > 0.01 || Math.abs(ryDeg) > 0.01) {
    const zScale = persp / Math.max(40, persp - z);
    const cosY = Math.max(0.02, Math.abs(Math.cos((ryDeg * Math.PI) / 180)));
    const cosX = Math.max(0.02, Math.abs(Math.cos((rxDeg * Math.PI) / 180)));
    const tiltCx = lw * (layer.anchorX ?? 0.5);
    const tiltCy = lh * (layer.anchorY ?? 0.5);
    if (tiltCx !== 0 || tiltCy !== 0) ctx.translate(tiltCx, tiltCy);
    ctx.scale(zScale * cosY, zScale * cosX);
    if (tiltCx !== 0 || tiltCy !== 0) ctx.translate(-tiltCx, -tiltCy);
  }

  // Layer-level Gaussian blur + Canvas 2D focal-plane DoF fallback (average Z Circle-of-Confusion)
  const canFastBlur = layer.type !== 'text' && layer.type !== 'field' && layer.type !== 'group' && layer.type !== 'stack';
  const depthCoc =
    cameraDepth && cameraDepth.aperture > 0.001
      ? Math.abs(z - cameraDepth.focusDistance) * cameraDepth.aperture * 0.015
      : 0;
  const layerBlur = canFastBlur
    ? (layer.blur !== undefined ? evalAnimatable(layer.blur, t, 0) : 0) + depthCoc
    : 0;
  if (layerBlur > 0.15) {
    ctx.filter = `blur(${layerBlur.toFixed(2)}px)`;
  }

  const drawBody = (targetCtx: CanvasRenderingContext2D) =>
    drawLayerContentBody(targetCtx, layer, t, sceneW, sceneH, assets, false);

  // Canvas 2D fallback for spatial blurMask (blends blurred edge strips cleanly when DOM canvas is available)
  const bm = layer.blurMask;
  const hasBlurMask =
    Boolean(bm) &&
    ((bm!.left ?? 0) > 0.5 || (bm!.right ?? 0) > 0.5 || (bm!.top ?? 0) > 0.5 || (bm!.bottom ?? 0) > 0.5);
  const canOffscreenBlurMask =
    hasBlurMask &&
    lw > 2 &&
    lh > 2 &&
    typeof document !== 'undefined' &&
    typeof ctx.drawImage === 'function' &&
    typeof ctx.filter === 'string';

  if (canOffscreenBlurMask && bm) {
    const bmBlur = clamp(bm.blur ?? 10, 0.5, 32);
    const bw = Math.min(2048, Math.ceil(lw));
    const bh = Math.min(2048, Math.ceil(lh));
    const bBuf = ensureScratchCanvas(blurMaskScratchCanvas, blurMaskScratchCtx, bw, bh);
    blurMaskScratchCanvas = bBuf.canvas;
    blurMaskScratchCtx = bBuf.ctx;
    const sBuf = ensureScratchCanvas(sharpMaskScratchCanvas, sharpMaskScratchCtx, bw, bh);
    sharpMaskScratchCanvas = sBuf.canvas;
    sharpMaskScratchCtx = sBuf.ctx;
    const mBuf = ensureScratchCanvas(alphaMaskScratchCanvas, alphaMaskScratchCtx, bw, bh);
    alphaMaskScratchCanvas = mBuf.canvas;
    alphaMaskScratchCtx = mBuf.ctx;

    if (blurMaskScratchCtx && sharpMaskScratchCtx && alphaMaskScratchCtx) {
      const bctx = blurMaskScratchCtx;
      const sctx = sharpMaskScratchCtx;
      const mctx = alphaMaskScratchCtx;

      // 1. Build smooth interior opacity mask I(x,y) in [0, 1] (1 = crisp center, 0 = blurred outer edges)
      mctx.save();
      mctx.setTransform(1, 0, 0, 1, 0, 0);
      mctx.globalAlpha = 1;
      mctx.globalCompositeOperation = 'source-over';
      mctx.clearRect(0, 0, bw, bh);
      mctx.fillStyle = '#000000';
      mctx.fillRect(0, 0, bw, bh);
      mctx.globalCompositeOperation = 'destination-in';

      const mLeft = clamp(bm.left ?? 0, 0, bw * 0.49);
      const mRight = clamp(bm.right ?? 0, 0, bw * 0.49);
      const mTop = clamp(bm.top ?? 0, 0, bh * 0.49);
      const mBottom = clamp(bm.bottom ?? 0, 0, bh * 0.49);

      if (mLeft > 0.5) {
        const g = mctx.createLinearGradient(0, 0, mLeft, 0);
        g.addColorStop(0, 'rgba(0,0,0,0)');
        g.addColorStop(1, 'rgba(0,0,0,1)');
        mctx.fillStyle = g;
        mctx.fillRect(0, 0, mLeft, bh);
      }
      if (mRight > 0.5) {
        const g = mctx.createLinearGradient(bw, 0, bw - mRight, 0);
        g.addColorStop(0, 'rgba(0,0,0,0)');
        g.addColorStop(1, 'rgba(0,0,0,1)');
        mctx.fillStyle = g;
        mctx.fillRect(bw - mRight, 0, mRight, bh);
      }
      if (mTop > 0.5) {
        const g = mctx.createLinearGradient(0, 0, 0, mTop);
        g.addColorStop(0, 'rgba(0,0,0,0)');
        g.addColorStop(1, 'rgba(0,0,0,1)');
        mctx.fillStyle = g;
        mctx.fillRect(0, 0, bw, mTop);
      }
      if (mBottom > 0.5) {
        const g = mctx.createLinearGradient(0, bh, 0, bh - mBottom);
        g.addColorStop(0, 'rgba(0,0,0,0)');
        g.addColorStop(1, 'rgba(0,0,0,1)');
        mctx.fillStyle = g;
        mctx.fillRect(0, bh - mBottom, bw, mBottom);
      }
      mctx.restore();

      // 2. Render crisp copy masked strictly to interior (S * I) so sharp edges never bleed under margins
      sctx.save();
      sctx.setTransform(1, 0, 0, 1, 0, 0);
      sctx.globalAlpha = 1;
      sctx.globalCompositeOperation = 'source-over';
      sctx.clearRect(0, 0, bw, bh);
      applyLayerClipAndFade(sctx, layer, t, sceneW, sceneH, drawBody);
      sctx.globalCompositeOperation = 'destination-in';
      sctx.drawImage(alphaMaskScratchCanvas, 0, 0, bw, bh, 0, 0, bw, bh);
      sctx.restore();

      // 3. Render blurred copy masked strictly to outer margins (B * (1 - I))
      bctx.save();
      bctx.setTransform(1, 0, 0, 1, 0, 0);
      bctx.globalAlpha = 1;
      bctx.globalCompositeOperation = 'source-over';
      bctx.clearRect(0, 0, bw, bh);
      bctx.filter = `blur(${bmBlur.toFixed(2)}px)`;
      applyLayerClipAndFade(bctx, layer, t, sceneW, sceneH, drawBody);
      bctx.filter = 'none';
      bctx.globalCompositeOperation = 'destination-out';
      bctx.drawImage(alphaMaskScratchCanvas, 0, 0, bw, bh, 0, 0, bw, bh);
      bctx.restore();

      // 4. Exact partition-of-unity sum S * I + B * (1 - I) with zero seam darkening, then single blit
      sctx.save();
      sctx.setTransform(1, 0, 0, 1, 0, 0);
      sctx.globalAlpha = 1;
      sctx.globalCompositeOperation = 'lighter';
      sctx.drawImage(blurMaskScratchCanvas, 0, 0, bw, bh, 0, 0, bw, bh);
      sctx.restore();

      ctx.drawImage(sharpMaskScratchCanvas, 0, 0, bw, bh, 0, 0, lw, lh);
    } else {
      applyLayerClipAndFade(ctx, layer, t, sceneW, sceneH, drawBody);
    }
  } else {
    applyLayerClipAndFade(ctx, layer, t, sceneW, sceneH, drawBody);
  }

  if (layerBlur > 0.15) {
    ctx.filter = 'none';
  }
  ctx.restore();
}

/**
 * Rasterizes a single layer in its local coordinate space onto an offscreen transparent canvas
 * for hardware WebGPU 2.5D/3D quad projection (`GpuLayerEngine`). Top-level transforms, opacity,
 * blur, motionBlur, blurMask, emissive, and blendMode are applied natively on the GPU.
 */
export function renderLayerLocalToCanvas(
  ctx: CanvasRenderingContext2D,
  scene: MotionScene,
  layer: Layer,
  tSec: number,
  assets: RenderAssets | undefined,
  originX: number,
  originY: number,
  scale: number
): void {
  const t = clamp(tSec, 0, scene.duration);
  const prevFontFamily = activeSceneFontFamily;
  activeSceneFontFamily = scene.fontFamily ?? null;

  ctx.save();
  try {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.filter = 'none';
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.setTransform(scale, 0, 0, scale, -originX * scale, -originY * scale);
    applyLayerClipAndFade(ctx, layer, t, scene.width, scene.height, (targetCtx) =>
      drawLayerContentBody(targetCtx, layer, t, scene.width, scene.height, assets, true)
    );
  } finally {
    activeSceneFontFamily = prevFontFamily;
    ctx.restore();
  }
}

/**
 * Returns true if any screen-space `fixed` HUD/title layer is active at `tSec`.
 */
export function hasVisibleFixedLayers(scene: MotionScene, tSec: number): boolean {
  const t = clamp(tSec, 0, scene.duration);
  for (const layer of scene.layers) {
    if (!layer.fixed) continue;
    const from = layer.from ?? 0;
    const to = layer.to ?? Number.POSITIVE_INFINITY;
    if (t >= from && t <= to) return true;
  }
  return false;
}

export interface RenderScene2DOptions {
  /** Optional slice `[startIdx, endIdxExclusive]` of `scene.layers` to draw */
  layerRange?: [number, number];
  /** Clear transparent instead of filling `scene.background` (used for foreground overlay pass) */
  clearTransparent?: boolean;
  /** Optional active background color override (e.g. interpolated from `shaderCues`) */
  backgroundOverride?: string;
  /** Skip Canvas 2D multi-stamp motionBlur loop (when GPU velocity blur handles the layer) */
  skipMotionBlur?: boolean;
}

/**
 * Renders a MotionScene deterministically at exact time `tSec` onto a Canvas 2D context.
 * `layerFilter`:
 *  - `'all'` (default): renders world + fixed HUD layers onto one surface
 *  - `'world'`: renders background + camera-transformed world layers only (fed into WebGPU pixel/blur shaders)
 *  - `'fixed'`: clears transparent + renders `fixed: true` screen-space HUD/title layers at native 4K resolution
 */
export function renderScene2D(
  ctx: CanvasRenderingContext2D,
  scene: MotionScene,
  tSec: number,
  assets?: RenderAssets,
  pixelScale = 1,
  layerFilter: 'all' | 'world' | 'fixed' = 'all',
  options?: RenderScene2DOptions
) {
  const t = clamp(tSec, 0, scene.duration);
  const cam = evalCamera(scene, t);
  const skipMb = options?.skipMotionBlur ?? false;
  const startIdx = options?.layerRange ? Math.max(0, options.layerRange[0]) : 0;
  const endIdx = options?.layerRange
    ? Math.min(scene.layers.length, options.layerRange[1])
    : scene.layers.length;
  const camDepth: CameraDepthInfo | undefined =
    cam.aperture > 0.001 ? { focusDistance: cam.focusDistance, aperture: cam.aperture } : undefined;

  const prevFontFamily = activeSceneFontFamily;
  activeSceneFontFamily = scene.fontFamily ?? null;

  ctx.save();
  ctx.setTransform(pixelScale, 0, 0, pixelScale, 0, 0);

  try {
    if (layerFilter === 'fixed') {
      ctx.clearRect(0, 0, scene.width, scene.height);
      for (let i = startIdx; i < endIdx; i++) {
        const layer = scene.layers[i];
        if (layer.fixed) {
          drawSingleLayer(ctx, layer, t, scene.width, scene.height, assets, false, skipMb);
        }
      }
      return cam;
    }

    // Backdrop (or transparent clear for foreground world layers composited after GPU passes)
    if (options?.clearTransparent) {
      ctx.clearRect(0, 0, scene.width, scene.height);
    } else {
      ctx.fillStyle = options?.backgroundOverride ?? scene.background;
      ctx.fillRect(0, 0, scene.width, scene.height);
    }

    // World-space layers (affected by virtual camera)
    ctx.save();
    ctx.translate(scene.width * 0.5, scene.height * 0.5);
    ctx.scale(cam.zoom, cam.zoom);
    if (cam.rotate !== 0) ctx.rotate((cam.rotate * Math.PI) / 180);
    ctx.translate(-cam.x, -cam.y);

    for (let i = startIdx; i < endIdx; i++) {
      const layer = scene.layers[i];
      if (!layer.fixed) {
        drawSingleLayer(ctx, layer, t, scene.width, scene.height, assets, false, skipMb, camDepth);
      }
    }
    ctx.restore();

    if (layerFilter === 'all') {
      // Fixed HUD/watermark layers (screen space)
      for (let i = startIdx; i < endIdx; i++) {
        const layer = scene.layers[i];
        if (layer.fixed) {
          drawSingleLayer(ctx, layer, t, scene.width, scene.height, assets, false, skipMb);
        }
      }
    }

    return cam;
  } finally {
    activeSceneFontFamily = prevFontFamily;
    ctx.restore();
  }
}
