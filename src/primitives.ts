/**
 * Composable lower-level motion-graphics primitives for bebou-motion:
 *  - GradientLayer: multi-stop linear, radial, organic aurora mesh, and animated iridescent borders/glows
 *  - FieldLayer: 1D/2D/3D procedural instanced geometry (audio-reactive equalizers with edge bokeh,
 *    3D dotted & volumetric ribbon-cavity audio spheres, dot matrices, rings, twinkling starfields)
 *  - Rich Text helpers: inline colored spans, live typing + blinking caret, smooth karaoke with focus blur
 *  - Viewport edge fades for clipped groups/scroll containers
 */
import { clamp, lerp } from './math.js';
import { evalAnimatable } from './timeline.js';
import type { EdgeFade, FieldLayer, GradientLayer, TextLayer, TextSpan } from './types.js';

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / Math.max(1e-6, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

let bokehScratchCanvas: HTMLCanvasElement | null = null;
let bokehScratchCtx: CanvasRenderingContext2D | null = null;

/**
 * Draws an entire multi-primitive batch onto a reusable offscreen scratch canvas with filter='none',
 * then composites it once onto `ctx` with a single GPU-accelerated `ctx.filter = blur(px)` pass.
 * Eliminates N per-stroke filter passes (~500x faster while producing identical Gaussian optical bokeh).
 */
function drawBlurredBatch(
  ctx: CanvasRenderingContext2D,
  halfW: number,
  halfH: number,
  blurPx: number,
  drawFn: (target: CanvasRenderingContext2D) => void
): void {
  const supportsFilter = typeof ctx.filter === 'string';
  const prevFilter = supportsFilter ? ctx.filter : 'none';
  if (blurPx <= 0.25 || !supportsFilter) {
    drawFn(ctx);
    return;
  }
  const pad = Math.ceil(blurPx * 3 + 12);
  const w = Math.min(2048, Math.max(32, Math.ceil(halfW * 2 + pad * 2)));
  const h = Math.min(1024, Math.max(32, Math.ceil(halfH * 2 + pad * 2)));

  if (typeof document !== 'undefined') {
    if (!bokehScratchCanvas) {
      bokehScratchCanvas = document.createElement('canvas');
      bokehScratchCanvas.width = w;
      bokehScratchCanvas.height = h;
      bokehScratchCtx = bokehScratchCanvas.getContext('2d');
    } else if (bokehScratchCanvas.width < w || bokehScratchCanvas.height < h) {
      bokehScratchCanvas.width = Math.max(bokehScratchCanvas.width, w);
      bokehScratchCanvas.height = Math.max(bokehScratchCanvas.height, h);
      bokehScratchCtx = bokehScratchCanvas.getContext('2d');
    }
  }

  if (bokehScratchCanvas && bokehScratchCtx) {
    const sctx = bokehScratchCtx;
    const ox = w * 0.5;
    const oy = h * 0.5;
    sctx.save();
    sctx.setTransform(1, 0, 0, 1, 0, 0);
    sctx.clearRect(0, 0, w, h);
    sctx.translate(ox, oy);
    drawFn(sctx);
    sctx.restore();

    ctx.save();
    ctx.filter = prevFilter && prevFilter !== 'none' ? `${prevFilter} blur(${blurPx.toFixed(2)}px)` : `blur(${blurPx.toFixed(2)}px)`;
    ctx.drawImage(bokehScratchCanvas, 0, 0, w, h, -ox, -oy, w, h);
    ctx.restore();
  } else {
    drawFn(ctx);
  }
}

function parseColorRgba(str: string): [number, number, number, number] {
  const s = str.trim();
  const mRgba = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i.exec(s);
  if (mRgba) {
    return [Number(mRgba[1]), Number(mRgba[2]), Number(mRgba[3]), mRgba[4] !== undefined ? Number(mRgba[4]) : 1];
  }
  const clean = s.replace(/^#/, '');
  if (clean.length === 3) {
    return [
      parseInt(clean[0] + clean[0], 16),
      parseInt(clean[1] + clean[1], 16),
      parseInt(clean[2] + clean[2], 16),
      1,
    ];
  }
  if (clean.length >= 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    const a = clean.length === 8 ? parseInt(clean.slice(6, 8), 16) / 255 : 1;
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return [r, g, b, Number.isFinite(a) ? a : 1];
    }
  }
  return [255, 255, 255, 1];
}

function parseHexRgb(hex: string): [number, number, number] {
  const [r, g, b] = parseColorRgba(hex);
  return [r, g, b];
}

function rgbaStr(r: number, g: number, b: number, a: number): string {
  return `rgba(${Math.round(clamp(r, 0, 255))},${Math.round(clamp(g, 0, 255))},${Math.round(clamp(b, 0, 255))},${clamp(a, 0, 1).toFixed(4)})`;
}

function sampleColorStops(colors: string[], u: number): [number, number, number] {
  if (!colors || colors.length === 0) return [255, 255, 255];
  if (colors.length === 1) return parseHexRgb(colors[0]);
  const t = clamp(u, 0, 1) * (colors.length - 1);
  const i0 = Math.floor(t);
  const i1 = Math.min(colors.length - 1, i0 + 1);
  const frac = t - i0;
  const c0 = parseHexRgb(colors[i0]);
  const c1 = parseHexRgb(colors[i1]);
  return [lerp(c0[0], c1[0], frac), lerp(c0[1], c1[1], frac), lerp(c0[2], c1[2], frac)];
}

function hash1(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

/**
 * Deterministic smooth interpolation into an optional audio amplitude envelope array.
 */
function sampleEnvelope(layer: FieldLayer, t: number): number | null {
  const env = layer.envelope;
  if (!env || env.length === 0) return null;
  const fps = layer.envelopeFps ?? 20;
  const t0 = layer.envelopeStart ?? (layer.from ?? 0);
  const idx = (t - t0) * fps;
  if (idx <= 0) return clamp(env[0], 0, 2);
  if (idx >= env.length - 1) return clamp(env[env.length - 1], 0, 2);
  const i0 = Math.floor(idx);
  const i1 = Math.min(env.length - 1, i0 + 1);
  const frac = idx - i0;
  const sm = frac * frac * (3 - 2 * frac);
  return clamp(lerp(env[i0], env[i1], sm), 0, 2);
}

/**
 * Deterministic smooth interpolation into an optional multi-band FFT audio spectrum `bands[frame][bin]`.
 */
function sampleBand(layer: FieldLayer, t: number, normPos: number): number | null {
  const bands = layer.bands;
  if (!bands || bands.length === 0) return null;
  const fps = layer.envelopeFps ?? 20;
  const t0 = layer.envelopeStart ?? (layer.from ?? 0);
  const fIdx = clamp((t - t0) * fps, 0, bands.length - 1);
  const f0 = Math.floor(fIdx);
  const f1 = Math.min(bands.length - 1, f0 + 1);
  const ft = fIdx - f0;
  const sm = ft * ft * (3 - 2 * ft);

  const row0 = bands[f0];
  const row1 = bands[f1];
  if (!row0 || row0.length === 0) return null;
  const bPos = clamp(normPos, 0, 1) * (row0.length - 1);
  const b0 = Math.floor(bPos);
  const b1 = Math.min(row0.length - 1, b0 + 1);
  const bt = bPos - b0;

  const v0 = lerp(row0[b0] ?? 0, row0[b1] ?? 0, bt);
  const v1 = lerp(row1?.[b0] ?? v0, row1?.[b1] ?? v0, bt);
  return clamp(lerp(v0, v1, sm), 0, 2);
}

// Tiny reusable offscreen canvas for smooth bilinear gradients in Canvas 2D fallback
let meshCanvas: HTMLCanvasElement | null = null;
let meshCtx: CanvasRenderingContext2D | null = null;

function drawColorGridMesh(
  ctx: CanvasRenderingContext2D,
  gridA: string[][],
  gridB: string[][] | undefined,
  mix: number,
  w: number,
  h: number
): void {
  const rows = gridA.length;
  const cols = rows > 0 ? gridA[0].length : 0;
  if (rows < 2 || cols < 2) return;

  if (typeof document === 'undefined' || !ctx.drawImage) {
    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, gridA[0][0]);
    g.addColorStop(1, gridA[rows - 1][cols - 1]);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    return;
  }

  // Smooth bilinear upsample onto an adaptive smoothstep canvas, then GPU bilinear-filter to full output size
  const gw = Math.max(40, Math.min(144, cols * 3));
  const gh = Math.max(22, Math.min(81, rows * 3));
  if (!meshCanvas || meshCanvas.width !== gw || meshCanvas.height !== gh) {
    meshCanvas = document.createElement('canvas');
    meshCanvas.width = gw;
    meshCanvas.height = gh;
    meshCtx = meshCanvas.getContext('2d');
  }
  if (!meshCtx) return;

  const parsedA = gridA.map((row) => row.map(parseHexRgb));
  const parsedB = gridB && gridB.length === rows ? gridB.map((row) => row.map(parseHexRgb)) : null;
  const m = clamp(mix, 0, 1);

  const img = meshCtx.createImageData(gw, gh);
  const data = img.data;
  for (let y = 0; y < gh; y++) {
    const gy = (y / (gh - 1)) * (rows - 1);
    const r0 = Math.floor(gy);
    const r1 = Math.min(rows - 1, r0 + 1);
    const vf = gy - r0;
    const vs = vf * vf * (3 - 2 * vf); // smoothstep for silky aurora transitions
    for (let x = 0; x < gw; x++) {
      const gx = (x / (gw - 1)) * (cols - 1);
      const c0 = Math.floor(gx);
      const c1 = Math.min(cols - 1, c0 + 1);
      const uf = gx - c0;
      const us = uf * uf * (3 - 2 * uf);

      const sample = (g: [number, number, number][][], ch: number) => {
        const top = lerp(g[r0][c0][ch], g[r0][c1][ch], us);
        const bot = lerp(g[r1][c0][ch], g[r1][c1][ch], us);
        return lerp(top, bot, vs);
      };

      let r = sample(parsedA, 0);
      let gVal = sample(parsedA, 1);
      let b = sample(parsedA, 2);
      if (parsedB && m > 0.001) {
        r = lerp(r, sample(parsedB, 0), m);
        gVal = lerp(gVal, sample(parsedB, 1), m);
        b = lerp(b, sample(parsedB, 2), m);
      }
      const idx = (y * gw + x) * 4;
      data[idx] = Math.round(clamp(r, 0, 255));
      data[idx + 1] = Math.round(clamp(gVal, 0, 255));
      data[idx + 2] = Math.round(clamp(b, 0, 255));
      data[idx + 3] = 255;
    }
  }
  meshCtx.putImageData(img, 0, 0);
  const prevSmooth = ctx.imageSmoothingEnabled;
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(meshCanvas, 0, 0, w, h);
  ctx.imageSmoothingEnabled = prevSmooth;
}

function drawBilinearMesh(
  ctx: CanvasRenderingContext2D,
  corners: [string, string, string, string],
  w: number,
  h: number
): void {
  drawColorGridMesh(ctx, [[corners[0], corners[1]], [corners[2], corners[3]]], undefined, 0, w, h);
}

/**
 * Smooth multi-harmonic wave for organic equalizer / audio visualization motion.
 */
function harmonicWave(u: number, timeSec: number, freq: number, speed: number, phase: number, seed: number): number {
  const s = seed * 0.37;
  const t = timeSec * speed + phase;
  const w1 = Math.sin(u * Math.PI * 2 * freq + t * 2.4 + s);
  const w2 = Math.sin(u * Math.PI * 2 * (freq * 1.65) - t * 3.3 + s * 1.4);
  const w3 = Math.cos(u * Math.PI * 2 * (freq * 0.85) + t * 1.7 - s * 0.8);
  const raw = (0.55 * w1 + 0.28 * w2 + 0.17 * w3) * 0.5 + 0.5;
  return clamp(raw, 0, 1);
}

export function drawGradient(ctx: CanvasRenderingContext2D, layer: GradientLayer, t: number): void {
  const w = Math.max(0, evalAnimatable(layer.width, t, 1280));
  const h = Math.max(0, evalAnimatable(layer.height, t, 720));
  if (w <= 0 || h <= 0) return;

  const r = layer.radius ?? 0;
  const kind = layer.kind ?? (layer.blobs && layer.blobs.length > 0 ? 'mesh' : 'linear');

  // Optional outer aura glow (rendered outside clip path)
  if (layer.glow && layer.glow > 0.2) {
    ctx.save();
    ctx.shadowBlur = layer.glow;
    ctx.shadowColor = layer.glowColor ?? layer.borderColors?.[0] ?? layer.baseColor ?? '#60A5FA';
    ctx.fillStyle = layer.baseColor ?? 'rgba(0,0,0,0.9)';
    ctx.beginPath();
    if (r > 0) ctx.roundRect(0, 0, w, h, r);
    else ctx.rect(0, 0, w, h);
    ctx.fill();
    ctx.restore();
  }

  ctx.save();
  ctx.beginPath();
  if (r > 0) ctx.roundRect(0, 0, w, h, r);
  else ctx.rect(0, 0, w, h);
  ctx.clip();

  if (layer.baseColor) {
    ctx.fillStyle = layer.baseColor;
    ctx.fillRect(0, 0, w, h);
  }

  if (layer.meshKeyframes && layer.meshKeyframes.length > 0) {
    const kfs = layer.meshKeyframes;
    if (kfs.length === 1 || t <= kfs[0].t) {
      drawColorGridMesh(ctx, kfs[0].grid, undefined, 0, w, h);
    } else if (t >= kfs[kfs.length - 1].t) {
      drawColorGridMesh(ctx, kfs[kfs.length - 1].grid, undefined, 0, w, h);
    } else {
      let lo = 0;
      let hi = kfs.length - 1;
      while (lo + 1 < hi) {
        const mid = (lo + hi) >> 1;
        if (kfs[mid].t <= t) lo = mid;
        else hi = mid;
      }
      const k0 = kfs[lo];
      const k1 = kfs[hi];
      if (k1.step) {
        drawColorGridMesh(ctx, k0.grid, undefined, 0, w, h);
      } else {
        const span = Math.max(1e-5, k1.t - k0.t);
        const u = clamp((t - k0.t) / span, 0, 1);
        drawColorGridMesh(ctx, k0.grid, k1.grid, u, w, h);
      }
    }
  } else if (layer.meshGrid && layer.meshGrid.length >= 2) {
    const mix = evalAnimatable(layer.meshMix, t, 0);
    drawColorGridMesh(ctx, layer.meshGrid, layer.meshGridTo, mix, w, h);
  } else if (layer.corners && layer.corners.length === 4) {
    drawBilinearMesh(ctx, layer.corners, w, h);
  } else if (kind === 'linear' && layer.stops && layer.stops.length > 0) {
    const angleDeg = evalAnimatable(layer.angle, t, 135);
    const rad = ((angleDeg - 90) * Math.PI) / 180;
    const cx = w * 0.5;
    const cy = h * 0.5;
    const halfDiag = Math.hypot(w, h) * 0.5;
    const dx = Math.cos(rad) * halfDiag;
    const dy = Math.sin(rad) * halfDiag;
    const g = ctx.createLinearGradient(cx - dx, cy - dy, cx + dx, cy + dy);
    for (const st of layer.stops) {
      g.addColorStop(clamp(st.offset, 0, 1), st.color);
    }
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  } else if (kind === 'radial' && layer.stops && layer.stops.length > 0) {
    const cx = evalAnimatable(layer.cx, t, w * 0.5);
    const cy = evalAnimatable(layer.cy, t, h * 0.5);
    const r0 = Math.max(0, evalAnimatable(layer.innerRadius, t, 0));
    const r1 = Math.max(1, evalAnimatable(layer.outerRadius, t, Math.max(w, h) * 0.6));
    const g = ctx.createRadialGradient(cx, cy, r0, cx, cy, r1);
    for (const st of layer.stops) {
      g.addColorStop(clamp(st.offset, 0, 1), st.color);
    }
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }

  // Analytical elliptical Gaussian light lobes (Canvas 2D parity with GpuLightingEngine WGSL shader)
  if (layer.blobs && layer.blobs.length > 0) {
    const lFrom = layer.from ?? 0;
    const lTo = layer.to ?? Number.POSITIVE_INFINITY;
    const localT = t - lFrom;
    const defaultBlend = layer.blobBlend ?? 'screen';
    const isCurl = layer.auroraStyle === 'curl';
    const curlAmt = isCurl ? clamp(layer.auroraNoise ?? 0.25, 0, 1) : 0;
    const curlSpd = layer.auroraSpeed ?? 0.35;
    const streakAmt = clamp(layer.lightLeakStreak ?? 0, 0, 1);
    const layerEmissive = clamp(evalAnimatable(layer.emissive, t, 0), 0, 8);
    const prevComp = ctx.globalCompositeOperation;
    for (let i = 0; i < layer.blobs.length; i++) {
      const b = layer.blobs[i];
      const bFrom = b.from ?? lFrom;
      const bTo = b.to ?? lTo;
      if (t < bFrom || t > bTo) continue;

      const blobEmissive = clamp(evalAnimatable(b.emissive, t, 0), 0, 4);
      const bop = clamp(evalAnimatable(b.opacity, t, 0.85) * (1 + blobEmissive * 0.25 + layerEmissive * 0.15), 0, 1.5);
      if (bop <= 0.002) continue;

      const sp = b.speed ?? 0.6;
      const ph = b.phase ?? i * 1.9;
      const curlDx = curlAmt > 0.001 ? Math.sin(localT * curlSpd * 1.4 + ph * 1.3) * w * 0.045 * curlAmt : 0;
      const curlDy = curlAmt > 0.001 ? Math.cos(localT * curlSpd * 1.15 - ph) * h * 0.045 * curlAmt : 0;
      const bx = evalAnimatable(b.x, t, w * 0.5) + (b.driftX ? Math.sin(localT * sp + ph) * b.driftX : 0) + curlDx;
      const by = evalAnimatable(b.y, t, h * 0.5) + (b.driftY ? Math.cos(localT * sp * 0.85 + ph) * b.driftY : 0) + curlDy;
      const baseR = Math.max(1, evalAnimatable(b.radius, t, Math.max(w, h) * 0.45));
      const rx = Math.max(1, evalAnimatable(b.radiusX, t, baseR) * (1 + streakAmt * 0.45));
      const ry = Math.max(1, evalAnimatable(b.radiusY, t, baseR) * (1 - streakAmt * 0.25));
      const angRad = (evalAnimatable(b.angle, t, 0) * Math.PI) / 180;
      const falloff = clamp(b.falloff ?? 2.0, 0.6, 6.0);
      const maxExtent = 1.8;

      const [cr, cg, cb] = parseHexRgb(b.color);
      ctx.save();
      ctx.globalCompositeOperation = b.blend ?? defaultBlend;
      ctx.translate(bx, by);
      if (Math.abs(angRad) > 1e-4) ctx.rotate(angRad);
      ctx.scale(rx, ry);
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, maxExtent);
      const stops = [0, 0.16, 0.34, 0.54, 0.74, 0.9, 1.0];
      for (const s of stops) {
        const d = s * maxExtent;
        const atten = s >= 1.0 ? 0 : Math.exp(-2.5 * Math.pow(Math.max(d, 1e-4), falloff));
        g.addColorStop(s, rgbaStr(cr, cg, cb, clamp(bop * atten, 0, 1)));
      }
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(0, 0, maxExtent, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.globalCompositeOperation = prevComp;
  }

  ctx.restore();

  // Optional animated iridescent gradient border
  if (layer.borderWidth && layer.borderWidth > 0 && layer.borderColors && layer.borderColors.length > 0) {
    ctx.save();
    const angleDeg = evalAnimatable(layer.borderAngle, t, 90);
    const rad = ((angleDeg - 90) * Math.PI) / 180;
    const cx = w * 0.5;
    const cy = h * 0.5;
    const halfDiag = Math.hypot(w, h) * 0.5;
    const g = ctx.createLinearGradient(
      cx - Math.cos(rad) * halfDiag,
      cy - Math.sin(rad) * halfDiag,
      cx + Math.cos(rad) * halfDiag,
      cy + Math.sin(rad) * halfDiag
    );
    const cols = layer.borderColors;
    for (let i = 0; i < cols.length; i++) {
      g.addColorStop(cols.length > 1 ? i / (cols.length - 1) : 0, cols[i]);
    }
    ctx.strokeStyle = g;
    ctx.lineWidth = layer.borderWidth;
    const inset = layer.borderWidth * 0.5;
    ctx.beginPath();
    if (r > 0) ctx.roundRect(inset, inset, Math.max(0, w - layer.borderWidth), Math.max(0, h - layer.borderWidth), Math.max(0, r - inset));
    else ctx.rect(inset, inset, Math.max(0, w - layer.borderWidth), Math.max(0, h - layer.borderWidth));
    ctx.stroke();
    ctx.restore();
  }
}

function drawFieldShape(
  ctx: CanvasRenderingContext2D,
  shape: NonNullable<FieldLayer['shape']>,
  x: number,
  y: number,
  w: number,
  h: number,
  cornerRadius?: number
): void {
  if (shape === 'circle') {
    const rad = Math.max(0.5, Math.min(w, h) * 0.5);
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    ctx.fill();
  } else if (shape === 'ring') {
    const rad = Math.max(1, Math.min(w, h) * 0.5);
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    ctx.lineWidth = Math.max(1.2, rad * 0.25);
    ctx.stroke();
  } else if (shape === 'diamond') {
    const hw = w * 0.5;
    const hh = h * 0.5;
    ctx.beginPath();
    ctx.moveTo(x, y - hh);
    ctx.lineTo(x + hw, y);
    ctx.lineTo(x, y + hh);
    ctx.lineTo(x - hw, y);
    ctx.closePath();
    ctx.fill();
  } else if (shape === 'square') {
    const sz = Math.min(w, h);
    ctx.beginPath();
    ctx.roundRect(x - sz * 0.5, y - sz * 0.5, sz, sz, cornerRadius ?? 0);
    ctx.fill();
  } else {
    const cr = shape === 'pill' ? Math.min(w, h) * 0.5 : (cornerRadius ?? 2);
    ctx.beginPath();
    ctx.roundRect(x - w * 0.5, y - h * 0.5, w, h, cr);
    ctx.fill();
  }
}

export function drawField(ctx: CanvasRenderingContext2D, layer: FieldLayer, t: number): void {
  const localT = t - (layer.from ?? 0);
  const layout = layer.layout;
  const shape = layer.shape ?? (layout === 'line' ? 'pill' : 'circle');
  const colors = layer.colors && layer.colors.length > 0 ? layer.colors : ['#22C55E', '#A3E635', '#FACC15'];
  const colorAxis = layer.colorAxis ?? (layout === 'sphere' ? 'x' : 'index');
  const envAmp = sampleEnvelope(layer, t);
  const baseAmp = Math.max(0, evalAnimatable(layer.amplitude, t, 0.8));
  const amp = envAmp !== null ? baseAmp * (0.14 + 0.96 * envAmp) : baseAmp;
  const freq = layer.frequency ?? (layout === 'sphere' ? 2.0 : 1.35);
  const speed = layer.speed ?? 1.4;
  const phase = layer.phase ?? 0;
  const seed = layer.seed ?? 17;
  const symmetry = layer.symmetry ?? (layout === 'line' ? 'center' : 'none');
  const glow = layer.glow ?? 0;

  ctx.save();

  // Twinkling floating bokeh starfield / atmospheric dust specks
  if (layout === 'scatter') {
    const count = Math.max(4, Math.round(layer.count ?? 48));
    const width = Math.max(20, evalAnimatable(layer.width, t, 1280));
    const height = Math.max(20, evalAnimatable(layer.height, t, 720));
    const itemW = layer.itemWidth ?? 2.6;
    for (let i = 0; i < count; i++) {
      const h1 = hash1(i * 1.13 + seed);
      const h2 = hash1(i * 2.71 + seed + 31);
      const h3 = hash1(i * 4.19 + seed + 73);
      const driftX = Math.sin(localT * speed * (0.25 + h3 * 0.35) + h1 * 12) * 18;
      const driftY = Math.cos(localT * speed * (0.2 + h2 * 0.3) + h2 * 10) * 14 - localT * speed * 4;
      const px = ((h1 * width + driftX) % width + width) % width - width * 0.5;
      const py = ((h2 * height + driftY) % height + height) % height - height * 0.5;
      const twinkle = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(localT * speed * (1.5 + h3 * 2.5) + h1 * 20));
      const sz = itemW * (0.55 + h3 * 0.95);
      const [cr, cg, cb] = sampleColorStops(colors, h3);
      ctx.fillStyle = rgbaStr(cr, cg, cb, twinkle * clamp(amp, 0.2, 1));
      ctx.beginPath();
      ctx.arc(px, py, sz * 0.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    return;
  }

  if (layout === 'line') {
    const count = Math.max(1, Math.round(layer.count ?? 33));
    const width = Math.max(10, evalAnimatable(layer.width, t, 1180));
    const height = Math.max(8, evalAnimatable(layer.height, t, 145));
    const step = count > 1 ? width / (count - 1) : 0;
    const itemW = layer.itemWidth ?? Math.max(6, step * 0.52);
    const minS = layer.minScale ?? 0.14;
    const maxS = layer.maxScale ?? 1.0;
    const innerGlow = clamp(layer.innerGlow ?? 0, 0, 1);
    const rimHighlight = clamp(layer.rimHighlight ?? 0, 0, 1);
    const edgeBlur = Math.max(0, evalAnimatable(layer.edgeBlur, t, 0));

    // Precompute bar geometry so we can batch into 4 fast optical blur tiers (crisp center -> dreamy bokeh edges)
    type BarSpec = { px: number; barH: number; cr: number; cg: number; cb: number; alpha: number; tier: 0 | 1 | 2 | 3 };
    const bars: BarSpec[] = [];

    for (let i = 0; i < count; i++) {
      const u = count > 1 ? i / (count - 1) : 0.5;
      const distCenter = Math.abs(u - 0.5) * 2; // 0 at center, 1 at outer edges
      // Smooth Gaussian-like bell envelope so neighboring bars flow cohesively (zero choppy jitter)
      const bell = symmetry === 'center' ? Math.exp(-distCenter * distCenter * 2.4) : 1;
      const sampleU = symmetry === 'mirror' ? distCenter : u;
      let level: number;
      if (layer.bands && layer.bands.length > 0) {
        const binCount = layer.bands[0]?.length ?? 0;
        const mirrorBands = layer.bandsSymmetric ?? binCount <= 12;
        if (!mirrorBands) {
          // Direct 1:1 left-to-right per-bar amplitude profile (e.g. 31-35 equalizer bars)
          const bVal = sampleBand(layer, t, u) ?? 0;
          level = clamp(minS + (maxS - minS) * bVal * baseAmp, minS, 1.35);
        } else {
          const bandPos = symmetry === 'center' ? distCenter : u;
          const bVal = sampleBand(layer, t - distCenter * 0.04, bandPos) ?? 0.4;
          const ripple = 0.85 + 0.15 * harmonicWave(sampleU, localT, freq, speed, phase, seed);
          const levelWave = clamp(bVal * ripple * 1.15, 0, 1.35);
          level = clamp(minS + (maxS - minS) * levelWave * baseAmp * (0.18 + 0.82 * bell), minS, 1.32);
        }
      } else if (layer.envelope && layer.envelope.length > 0) {
        const delayedT = t - distCenter * 0.12;
        const eLocal = sampleEnvelope(layer, delayedT) ?? 0.5;
        const eSlow = sampleEnvelope(layer, t - 0.06) ?? eLocal;
        const lobe = 0.58 + 0.42 * Math.abs(Math.sin(u * Math.PI * 2.6 + localT * speed * 1.45 + seed));
        const ripple = 0.78 + 0.22 * harmonicWave(sampleU, localT, freq, speed, phase, seed);
        const levelWave = clamp((0.68 * eLocal + 0.32 * eSlow) * lobe * ripple * 1.18, 0, 1.3);
        level = clamp(minS + (maxS - minS) * levelWave * baseAmp * (0.18 + 0.82 * bell), minS, 1.32);
      } else {
        const levelWave = harmonicWave(sampleU, localT, freq, speed, phase, seed);
        level = clamp(minS + (maxS - minS) * levelWave * amp * (0.18 + 0.82 * bell), minS, 1.32);
      }
      const barH = Math.max(itemW * 1.15, height * level);
      const px = -width * 0.5 + i * step;

      const cU = colorAxis === 'amplitude' ? clamp(level, 0, 1) : u;
      const [cr, cg, cb] = sampleColorStops(colors, cU);
      const isDirectBands = Boolean(layer.bands && layer.bands.length > 0 && !(layer.bandsSymmetric ?? (layer.bands[0]?.length ?? 0) <= 12));
      const alpha =
        symmetry === 'center'
          ? isDirectBands
            ? clamp(0.44 + 0.56 * Math.pow(1 - distCenter * 0.6, 1.1), 0.38, 1)
            : clamp(0.14 + 0.86 * Math.pow(1 - distCenter * 0.82, 1.25), 0.12, 1)
          : 1;
      const tier: 0 | 1 | 2 | 3 =
        edgeBlur > 0.35
          ? distCenter > 0.82
            ? 3
            : distCenter > 0.64
              ? 2
              : distCenter > 0.46
                ? 1
                : 0
          : 0;
      bars.push({ px, barH, cr, cg, cb, alpha, tier });
    }

    // True batched optical depth-of-field tiers (crisp center + single-pass offscreen blurred outer bokeh bars)
    const tierBlurPx = [0, edgeBlur * 0.22, edgeBlur * 0.48, edgeBlur * 0.82];
    const tierOrder: Array<0 | 1 | 2 | 3> = edgeBlur > 0.35 ? [3, 2, 1, 0] : [0];
    const halfW = Math.min(920, width * 0.5 + itemW * 2 + glow);
    const halfH = Math.min(480, height * 0.75 + glow);

    for (const tierIdx of tierOrder) {
      const blurPx = tierBlurPx[tierIdx];
      let hasAny = false;
      for (let i = 0; i < bars.length; i++) {
        if (bars[i].tier === tierIdx && Math.abs(bars[i].px) <= 860) {
          hasAny = true;
          break;
        }
      }
      if (!hasAny) continue;

      const bokeh = tierIdx === 3 ? 1.0 : tierIdx === 2 ? 0.65 : tierIdx === 1 ? 0.3 : 0;
      const drawTier = (target: CanvasRenderingContext2D) => {
        for (let i = 0; i < bars.length; i++) {
          const b = bars[i];
          if (b.tier !== tierIdx || Math.abs(b.px) > 860) continue;

          if (glow > 0.2 || bokeh > 0) {
            const haloSpread = glow * 0.42 + bokeh * edgeBlur * 0.55;
            target.fillStyle = rgbaStr(b.cr, b.cg, b.cb, b.alpha * (0.16 + bokeh * 0.08));
            drawFieldShape(target, shape, b.px, 0, itemW + haloSpread * 1.55, b.barH + haloSpread * 1.15, layer.cornerRadius);
            target.fillStyle = rgbaStr(b.cr, b.cg, b.cb, b.alpha * (0.28 + bokeh * 0.08));
            drawFieldShape(target, shape, b.px, 0, itemW + haloSpread * 0.65, b.barH + haloSpread * 0.5, layer.cornerRadius);
          }

          const coreAlpha = bokeh > 0.8 ? b.alpha * 0.68 : bokeh > 0.4 ? b.alpha * 0.84 : b.alpha;
          const fill = rgbaStr(b.cr, b.cg, b.cb, coreAlpha);
          target.fillStyle = fill;
          target.strokeStyle = fill;
          drawFieldShape(target, shape, b.px, 0, itemW * (1 + bokeh * 0.1), b.barH, layer.cornerRadius);

          if (rimHighlight > 0.05 && bokeh < 0.75) {
            const rr = lerp(b.cr, 255, 0.72);
            const rg = lerp(b.cg, 255, 0.76);
            const rb = lerp(b.cb, 255, 0.62);
            const rimAlpha = rimHighlight * coreAlpha * (bokeh > 0.2 ? 0.52 : 0.92);
            const rw = itemW * (1 + bokeh * 0.1) - 1.4;
            const rh = Math.max(rw, b.barH - 1.4);
            const cr = shape === 'pill' ? Math.min(rw, rh) * 0.5 : (layer.cornerRadius ?? 2);
            target.strokeStyle = rgbaStr(rr, rg, rb, rimAlpha);
            target.lineWidth = 1.8;
            target.beginPath();
            target.roundRect(b.px - rw * 0.5, -rh * 0.5, rw, rh, cr);
            target.stroke();
          }

          if (innerGlow > 0.05) {
            const ir = lerp(b.cr, 255, 0.76);
            const ig = lerp(b.cg, 255, 0.8);
            const ib = lerp(b.cb, 255, 0.66);
            const innerFade = bokeh > 0.8 ? 0.48 : bokeh > 0.4 ? 0.72 : 0.94;
            target.fillStyle = rgbaStr(ir, ig, ib, innerGlow * coreAlpha * innerFade);
            drawFieldShape(target, shape, b.px, 0, itemW * 0.56, Math.max(itemW * 0.56, b.barH - itemW * 0.36), layer.cornerRadius);
          }
        }
      };

      drawBlurredBatch(ctx, halfW, halfH, blurPx, drawTier);
    }
    ctx.restore();
    return;
  }

  if (layout === 'grid') {
    const count = Math.max(1, Math.round(layer.count ?? 64));
    const cols = Math.max(1, Math.round(layer.cols ?? Math.ceil(Math.sqrt(count))));
    const rows = Math.max(1, Math.ceil(count / cols));
    const width = Math.max(10, evalAnimatable(layer.width, t, 480));
    const height = Math.max(10, evalAnimatable(layer.height, t, 280));
    const itemW = layer.itemWidth ?? 6;
    const itemH = layer.itemHeight ?? itemW;
    const minS = layer.minScale ?? 0.35;
    const maxS = layer.maxScale ?? 1.25;

    if (glow > 0.2) ctx.shadowBlur = glow;
    for (let idx = 0; idx < count; idx++) {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const ux = cols > 1 ? col / (cols - 1) : 0.5;
      const uy = rows > 1 ? row / (rows - 1) : 0.5;
      const px = (ux - 0.5) * width;
      const py = (uy - 0.5) * height;
      const wv = harmonicWave(ux * 0.7 + uy * 0.5, localT, freq, speed, phase, seed);
      const sc = lerp(minS, maxS, wv * amp);
      const cU = colorAxis === 'y' ? uy : colorAxis === 'amplitude' ? wv : ux;
      const [cr, cg, cb] = sampleColorStops(colors, cU);
      const fill = rgbaStr(cr, cg, cb, clamp(0.35 + 0.65 * wv, 0.2, 1));
      ctx.fillStyle = fill;
      ctx.strokeStyle = fill;
      if (glow > 0.2) ctx.shadowColor = fill;
      drawFieldShape(ctx, shape, px, py, itemW * sc, itemH * sc, layer.cornerRadius);
    }
    ctx.restore();
    return;
  }

  if (layout === 'ring') {
    const count = Math.max(3, Math.round(layer.count ?? 48));
    const radius = Math.max(8, evalAnimatable(layer.radius, t, 120));
    const itemW = layer.itemWidth ?? 6;
    const itemH = layer.itemHeight ?? 24;
    const rotZ = (evalAnimatable(layer.rotZ, t, 0) * Math.PI) / 180;
    const minS = layer.minScale ?? 0.25;
    const maxS = layer.maxScale ?? 1.35;
    const displace = layer.displace ?? 0.16;

    if (glow > 0.2) ctx.shadowBlur = glow;
    for (let i = 0; i < count; i++) {
      const u = i / count;
      const theta = u * Math.PI * 2 + rotZ;
      const wv = harmonicWave(u, localT, freq, speed, phase, seed);
      const rr = radius * (1 + (wv - 0.5) * 2 * displace * amp);
      const sc = lerp(minS, maxS, wv * amp);
      const px = Math.cos(theta) * rr;
      const py = Math.sin(theta) * rr;
      const cU = colorAxis === 'amplitude' ? wv : u;
      const [cr, cg, cb] = sampleColorStops(colors, cU);
      const fill = rgbaStr(cr, cg, cb, 0.92);
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(theta + Math.PI * 0.5);
      ctx.fillStyle = fill;
      ctx.strokeStyle = fill;
      if (glow > 0.2) ctx.shadowColor = fill;
      drawFieldShape(ctx, shape, 0, 0, itemW, itemH * sc, layer.cornerRadius);
      ctx.restore();
    }
    ctx.restore();
    return;
  }

  // 3D Dotted OR Volumetric Ribbon-Cavity Audio Sphere
  const radius = Math.max(10, evalAnimatable(layer.radius, t, 120));
  const rotX = (evalAnimatable(layer.rotX, t, 14) * Math.PI) / 180;
  const rotY = (evalAnimatable(layer.rotY, t, localT * 34) * Math.PI) / 180;
  const rotZ = (evalAnimatable(layer.rotZ, t, 0) * Math.PI) / 180;
  const persp = Math.max(120, layer.perspective ?? 460);
  const depthFade = clamp(layer.depthFade ?? 0.88, 0, 1);
  const displace = layer.displace ?? 0.12;
  const sphereStyle = layer.sphereStyle ?? 'dots';
  const cavityLevel = clamp(layer.cavity ?? 0.42, 0, 0.85);
  const itemW = layer.itemWidth ?? Math.max(2.6, radius * (sphereStyle === 'ribbon' ? 0.056 : 0.04));
  const meridian = layer.meridianGrid ?? true;

  const cosX = Math.cos(rotX);
  const sinX = Math.sin(rotX);
  const cosY = Math.cos(rotY);
  const sinY = Math.sin(rotY);
  const cosZ = Math.cos(rotZ);
  const sinZ = Math.sin(rotZ);

  // Sculpted 3D Vector Vertical-Column Hollow-Cavity Bokeh Sphere (pole-free, loop-free, crisp at any resolution)
  if (sphereStyle === 'ribbon') {
    const hasBands = Boolean(layer.bands && layer.bands.length > 0);
    const bandRowLen = hasBands ? (layer.bands![0]?.length ?? 0) : 0;
    const gridSide = hasBands ? Math.round(Math.sqrt(bandRowLen)) : 0;
    const is2dFieldBands = hasBands && gridSide >= 6 && gridSide * gridSide === bandRowLen;
    const isDualEdgeBands = !is2dFieldBands && hasBands && bandRowLen >= 40 && bandRowLen % 2 === 0;
    const dualK = isDualEdgeBands ? bandRowLen / 2 : 0;

    const depthBokeh = clamp(layer.depthBokeh ?? 0.8, 0, 1.5);
    const audioBoost = clamp(amp, 0.14, 1.35);

    // Soft outer volumetric bokeh halo around the orb silhouette (only when glow is explicitly elevated)
    if (glow > 10) {
      const [grTop, ggTop, gbTop] = sampleColorStops(colors, 0.72);
      const [grBot, ggBot, gbBot] = sampleColorStops(colors, 0.12);
      const haloR = radius * (1.22 + clamp((glow - 10) / 48, 0, 0.32));
      const hAlpha = clamp(((glow - 10) / 28) * (0.14 + 0.14 * depthBokeh) * clamp(amp, 0.45, 1.15), 0.02, 0.32);
      const halo = ctx.createRadialGradient(0, -radius * 0.06, radius * 0.42, 0, radius * 0.04, haloR);
      halo.addColorStop(0, rgbaStr(grTop, ggTop, gbTop, hAlpha * 0.78));
      halo.addColorStop(0.55, rgbaStr(grBot, ggBot, gbBot, hAlpha * 0.42));
      halo.addColorStop(1, rgbaStr(grBot, ggBot, gbBot, 0));
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(0, radius * 0.04, haloR, 0, Math.PI * 2);
      ctx.fill();
    }

    // Screen-aligned hemisphere vertical columns on the unit sphere:
    //  - ux = sin(tCol * 0.458*pi), ySpan = sqrt(1 - ux^2), uy = sin(v * 0.485*pi) * ySpan, uz = ±sqrt(1 - ux^2 - uy^2)
    //  - Mathematically eliminates left/right YZ-plane side poles & oval ear-loops!
    //  - Upper front arch forms crisp punchy vertical pills & curved bead rows above a pitch-black hollow cavity;
    //    curved glowing side rims & optically blurred lower-back vertical bokeh streaks frame the hollow bowl.
    const colCount = Math.max(20, Math.min(25, Math.round(Math.sqrt((layer.count ?? 720) * 0.72))));
    const frontSteps = 22;
    const backSteps = 15;
    const baseDotR = Math.max(1.45, Math.min(radius * 0.032, itemW * 0.52));
    const dynDisp = clamp(displace || 0.085, 0.04, 0.11);

    const sampleSliceBand = (colU: number, offset: number, count: number): number => {
      const bands = layer.bands!;
      const fps = layer.envelopeFps ?? 20;
      const t0 = layer.envelopeStart ?? (layer.from ?? 0);
      const fIdx = clamp((t - t0) * fps, 0, bands.length - 1);
      const f0 = Math.floor(fIdx);
      const f1 = Math.min(bands.length - 1, f0 + 1);
      const ft = fIdx - f0;
      const sm = ft * ft * (3 - 2 * ft);
      const bPos = clamp(colU, 0, 1) * (count - 1);
      const b0 = Math.floor(bPos);
      const b1 = Math.min(count - 1, b0 + 1);
      const bt = bPos - b0;
      const v0 = lerp(bands[f0][offset + b0] ?? 0, bands[f0][offset + b1] ?? 0, bt);
      const v1 = lerp(bands[f1][offset + b0] ?? v0, bands[f1][offset + b1] ?? v0, bt);
      return clamp(lerp(v0, v1, sm), 0, 1);
    };

    type ColNode = {
      sx: number;
      sy: number;
      z: number;
      alpha: number;
      r: number;
      crest: number;
      colorU: number;
      ny: number;
      sideLimb: number;
    };

    type RibbonPrim = {
      z: number;
      kind: 'dot' | 'seg' | 'rimSeg' | 'bokehSeg';
      x0: number;
      y0: number;
      x1: number;
      y1: number;
      w: number;
      alpha: number;
      colorU: number;
      spec: number;
    };

    const backPrims: RibbonPrim[] = [];
    const frontPrims: RibbonPrim[] = [];

    // Continuous 3D longitudinal column gliding driven by rotY (coherent optical flow with zero side-pole ear-loops!)
    const colPhase = (rotY / (Math.PI * 2)) * 1.1;
    const tiltY = Math.sin(rotY * 0.65) * 0.03;
    const cY = Math.cos(tiltY);
    const sY = Math.sin(tiltY);

    for (let s = 0; s < colCount; s++) {
      const rawU = (s / colCount + colPhase) % 1;
      const sliceU = rawU < 0 ? rawU + 1 : rawU;
      const tCol = sliceU * 2 - 1;
      const wrapFade = 1 - smoothstep(0.92, 1.0, Math.abs(tCol));
      if (wrapFade <= 0.01) continue;
      const ux = Math.sin(tCol * Math.PI * 0.465);
      const ySpan = Math.sqrt(Math.max(0.016, 1 - ux * ux));
      const edgeTaper = Math.pow(ySpan, 0.55);

      // Column-level 1D audio spectrum energy (pure analytical / 1D envelope, zero 2D bitmap shortcuts)
      let merEnergy = 0.54;
      if (isDualEdgeBands) {
        const tNorm = sampleSliceBand(sliceU, 0, dualK);
        const bNorm = sampleSliceBand(sliceU, dualK, dualK);
        merEnergy = clamp(bNorm - tNorm, 0.16, 1.05);
      } else if (hasBands && !is2dFieldBands) {
        const mirror = layer.bandsSymmetric ?? bandRowLen <= 12;
        const bandU = mirror ? Math.abs(ux) : sliceU;
        merEnergy = clamp((sampleBand(layer, t, bandU) ?? 0.5) * 0.96 + 0.14, 0.14, 1.28);
      } else {
        const h1 = Math.sin(ux * 3.2 + localT * speed * 2.15 + phase + seed * 0.17);
        const h2 = Math.cos(ux * 5.4 - localT * speed * 1.45 + seed * 0.29);
        merEnergy = clamp(0.52 + (0.34 * h1 + 0.2 * h2) * audioBoost, 0.14, 1.18);
      }

      // Smooth traveling wave choosing sleek vertical pill columns vs crisp dotted columns across the upper arch
      const pillWave =
        0.5 +
        0.48 * Math.sin(ux * 2.55 - localT * speed * 1.35 + phase * 1.15 + seed * 0.13) +
        (merEnergy - 0.5) * 0.65;
      const isPillCol = pillWave > 0.64;

      // Compact organic wave curve forming the lower boundary of the upper front ribbon (above a wide clean dark cavity)
      const frontCutY =
        -0.21 +
        0.17 * Math.sin(ux * 2.8 + localT * speed * 1.7 + phase) +
        0.09 * Math.cos(ux * 4.6 - localT * speed * 1.25 + seed * 0.37) +
        0.11 * ux * Math.cos(localT * speed * 0.48 + 0.4) +
        (merEnergy - 0.5) * 0.12;
      const lowerBowlStart = clamp(frontCutY + 0.42 + cavityLevel * 0.56, 0.3, 0.76);
      const sideLimb = smoothstep(0.75, 0.96, Math.abs(ux));

      for (const side of [-1, 1] as const) {
        const isBack = side < 0;
        const steps = isBack ? backSteps : frontSteps;
        const nodes: ColNode[] = [];

        for (let p = 0; p < steps; p++) {
          const latU = steps > 1 ? p / (steps - 1) : 0.5;
          const v = latU * 2 - 1;
          const uy = Math.sin(v * Math.PI * 0.485) * ySpan;
          const uzAbs = Math.sqrt(Math.max(0, 1 - ux * ux - uy * uy));
          const uz = side * uzAbs;

          // Smooth spherical cushion deformation (~1.06x wider than tall, gentle organic breathing — never pointy cones!)
          const w1 = Math.sin(ux * 2.7 + uy * 1.25 + localT * speed * 1.85 + phase);
          const w2 = Math.cos(ux * 4.1 - uy * 1.75 - localT * speed * 1.4 + seed * 0.23);
          const w3 = Math.sin((ux * 1.8 - uy * 1.5 + uz * 1.2) * 1.45 + localT * speed * 2.0);
          const topSculpt =
            uy < 0
              ? -uy * (0.045 * Math.sin(ux * 3.1 + localT * speed * 1.7 + phase) + 0.025 * Math.cos(ux * 5.2 - localT * speed * 1.3))
              : 0;
          const organic = 0.52 * w1 + 0.3 * w2 + 0.18 * w3;
          const r = radius * (1.0 + (organic * dynDisp * edgeTaper + topSculpt) * (0.48 + 0.62 * merEnergy));

          const x0 = ux * r * 1.06;
          const y0 = uy * r * 0.96;
          const z0 = uz * r;

          const x1 = x0 * cY + z0 * sY;
          const z1 = -x0 * sY + z0 * cY;
          const y2 = y0 * cosX - z1 * sinX;
          const z2 = y0 * sinX + z1 * cosX;
          const x3 = x1 * cosZ - y2 * sinZ;
          const y3 = x1 * sinZ + y2 * cosZ;

          const proj = persp / (persp - z2);
          const sx = x3 * proj;
          const sy = y3 * proj;
          const zNorm = clamp(z2 / (radius * 1.08), -1, 1);
          const depth01 = (zNorm + 1) * 0.5;
          const ny = clamp(y3 / (radius * 1.02), -1, 1);

          const upperBand = 1 - smoothstep(frontCutY - 0.05, frontCutY + 0.07, ny);
          const lowerBowl = smoothstep(lowerBowlStart - 0.12, lowerBowlStart + 0.26, ny);
          const rimArc = sideLimb * (1 - smoothstep(0.68, 0.94, ny)) * smoothstep(-0.72, -0.35, ny);

          let alpha = 0;
          let crest = 0;
          if (!isBack) {
            // Front hemisphere: crisp vibrant upper arch + glowing curved outer side crescents; CLEAN PITCH-BLACK CAVITY!
            const cavityMask = cavityLevel > 0.04 ? Math.max(upperBand, rimArc * 0.96) : 1.0;
            crest = upperBand * smoothstep(-0.08, 0.32, zNorm);
            const archAlpha = upperBand * (0.9 + 0.1 * merEnergy) * (0.78 + 0.22 * depth01);
            const rimAlpha = rimArc * (0.8 + 0.18 * merEnergy);
            alpha = clamp(Math.max(archAlpha, rimAlpha) * lerp(1, cavityMask, clamp(cavityLevel * 2.5, 0, 1)) * wrapFade, 0, 0.99);
          } else {
            // Rear/lower bowl: subtle translucent vertical bokeh streaks melting smoothly into the dark bottom edge
            const bowlAlpha = lowerBowl * (0.24 + 0.34 * sideLimb + 0.12 * merEnergy) * (1 - smoothstep(0.92, 1.04, ny));
            const backSideAlpha = sideLimb * smoothstep(-0.1, 0.72, ny) * 0.32;
            alpha = clamp(Math.max(bowlAlpha, backSideAlpha) * wrapFade, 0, 0.52);
          }

          const dotR = baseDotR * proj * lerp(0.72, 1.18, depth01) * (0.86 + 0.22 * crest + 0.12 * merEnergy);
          // Vibrant color gradient: warm olive/amber-green along lower bowl/rim -> bright emerald/lime across upper arch!
          const colorU =
            colorAxis === 'y'
              ? clamp(0.88 - (ny + 0.85) * 0.48, 0, 1)
              : colorAxis === 'depth'
                ? clamp(depth01 * 0.65 + crest * 0.35, 0, 1)
                : colorAxis === 'amplitude'
                  ? clamp(merEnergy * 0.62 + crest * 0.38, 0, 1)
                  : clamp(sliceU * 0.75 + (1 - (ny + 1) * 0.5) * 0.25, 0, 1);

          nodes.push({ sx, sy, z: z2, alpha, r: dotR, crest, colorU, ny, sideLimb });
        }

        for (let i = 0; i < nodes.length; i++) {
          const a = nodes[i];
          if (a.alpha <= 0.04) continue;
          const b = i + 1 < nodes.length ? nodes[i + 1] : null;
          const segAlpha = b ? Math.min(a.alpha, b.alpha) : 0;

          if (isBack) {
            if (b && segAlpha > 0.05) {
              backPrims.push({
                z: (a.z + b.z) * 0.5,
                kind: 'bokehSeg',
                x0: a.sx,
                y0: a.sy,
                x1: b.sx,
                y1: b.sy,
                w: (a.r + b.r) * (0.95 + depthBokeh * 0.55),
                alpha: clamp(segAlpha * (0.72 + 0.18 * a.sideLimb), 0.04, 0.68),
                colorU: (a.colorU + b.colorU) * 0.5,
                spec: 0.04,
              });
            }
          } else if (a.sideLimb > 0.42 && b && segAlpha > 0.14) {
            // Glowing continuous curved side crescent rim framing left & right edges
            frontPrims.push({
              z: (a.z + b.z) * 0.5,
              kind: 'rimSeg',
              x0: a.sx,
              y0: a.sy,
              x1: b.sx,
              y1: b.sy,
              w: (a.r + b.r) * (0.96 + 0.35 * a.sideLimb),
              alpha: clamp(segAlpha * 0.94, 0.1, 0.96),
              colorU: (a.colorU + b.colorU) * 0.5,
              spec: 0.14,
            });
          } else if (isPillCol && b && segAlpha > 0.35 && a.crest > 0.4 && b.crest > 0.32) {
            // Sleek glowing continuous vertical audio pill across active upper-arch columns
            frontPrims.push({
              z: (a.z + b.z) * 0.5,
              kind: 'seg',
              x0: a.sx,
              y0: a.sy,
              x1: b.sx,
              y1: b.sy,
              w: (a.r + b.r) * 0.94,
              alpha: clamp(segAlpha * 1.02, 0, 0.98),
              colorU: (a.colorU + b.colorU) * 0.5,
              spec: 0.16 * a.crest,
            });
          } else {
            // Crisp circular glowing dot along flanking upper-arch columns
            frontPrims.push({
              z: a.z,
              kind: 'dot',
              x0: a.sx,
              y0: a.sy,
              x1: a.sx,
              y1: a.sy,
              w: a.r * 1.06,
              alpha: a.alpha,
              colorU: a.colorU,
              spec: 0.16 * a.crest,
            });
          }
        }
      }
    }

    const bloomAmt = clamp(((glow - 10) / 22) * (0.35 + 0.65 * depthBokeh), 0, 0.95);
    const orbHalfSpan = radius * 1.45;

    // 1) Optically defocused lower/back bowl vertical bokeh streaks (SINGLE batched offscreen blur pass!)
    if (backPrims.length > 0) {
      backPrims.sort((a, b) => a.z - b.z);
      const backBlurPx = depthBokeh > 0.25 ? clamp(depthBokeh * 3.0, 0.7, 4.4) : 0;
      drawBlurredBatch(ctx, orbHalfSpan, orbHalfSpan, backBlurPx, (target) => {
        target.lineCap = 'round';
        for (let i = 0; i < backPrims.length; i++) {
          const pr = backPrims[i];
          const [cr, cg, cb] = sampleColorStops(colors, pr.colorU);
          if (depthBokeh > 0.3) {
            target.strokeStyle = rgbaStr(cr, cg, cb, pr.alpha * 0.35);
            target.lineWidth = Math.max(2.2, pr.w * 1.65);
            target.beginPath();
            target.moveTo(pr.x0, pr.y0);
            target.lineTo(pr.x1, pr.y1);
            target.stroke();
          }
          target.strokeStyle = rgbaStr(cr, cg, cb, pr.alpha * 0.85);
          target.lineWidth = Math.max(1.2, pr.w * 0.88);
          target.beginPath();
          target.moveTo(pr.x0, pr.y0);
          target.lineTo(pr.x1, pr.y1);
          target.stroke();
        }
      });
    }

    // 2) Deep dark interior occlusion right behind the front arch to preserve the pitch-black hollow center bowl
    if (cavityLevel > 0.04) {
      const coreAlpha = clamp(cavityLevel * 1.48, 0.35, 0.86);
      const core = ctx.createRadialGradient(0, radius * 0.14, radius * 0.06, 0, radius * 0.1, radius * 0.76);
      core.addColorStop(0, `rgba(0,0,0,${coreAlpha.toFixed(3)})`);
      core.addColorStop(0.68, `rgba(0,0,0,${(coreAlpha * 0.65).toFixed(3)})`);
      core.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = core;
      ctx.beginPath();
      ctx.arc(0, radius * 0.1, radius * 0.76, 0, Math.PI * 2);
      ctx.fill();
    }

    // 3) Tight emissive bloom under-pass ONLY when glow > 10 (keeps crisp neon orbs ultra-sharp while high-glow orbs halo!)
    frontPrims.sort((a, b) => a.z - b.z);
    if (bloomAmt > 0.12 && frontPrims.length > 0) {
      const bloomBlurPx = clamp(2.0 + depthBokeh * 3.0, 1.8, 5.4);
      drawBlurredBatch(ctx, orbHalfSpan, orbHalfSpan, bloomBlurPx, (target) => {
        target.lineCap = 'round';
        for (let i = 0; i < frontPrims.length; i++) {
          const pr = frontPrims[i];
          if (pr.alpha < 0.22) continue;
          const [cr, cg, cb] = sampleColorStops(colors, pr.colorU);
          const aBloom = clamp(pr.alpha * (pr.kind === 'rimSeg' ? 0.42 : 0.24) * bloomAmt, 0, 0.55);
          if (pr.kind === 'dot') {
            target.fillStyle = rgbaStr(cr, cg, cb, aBloom);
            target.beginPath();
            target.arc(pr.x0, pr.y0, Math.max(2.0, pr.w * 1.7), 0, Math.PI * 2);
            target.fill();
          } else {
            target.strokeStyle = rgbaStr(cr, cg, cb, aBloom);
            target.lineWidth = Math.max(2.6, pr.w * 1.85);
            target.beginPath();
            target.moveTo(pr.x0, pr.y0);
            target.lineTo(pr.x1, pr.y1);
            target.stroke();
          }
        }
      });
    }

    // 4) Crisp vibrant foreground pills, circular beads, and glowing side crescents
    ctx.lineCap = 'round';
    for (let i = 0; i < frontPrims.length; i++) {
      const pr = frontPrims[i];
      const [cr, cg, cb] = sampleColorStops(colors, pr.colorU);
      const rCol = lerp(cr, 255, pr.spec);
      const gCol = lerp(cg, 255, pr.spec);
      const bCol = lerp(cb, 255, pr.spec);

      if (pr.kind === 'dot') {
        ctx.fillStyle = rgbaStr(rCol, gCol, bCol, pr.alpha);
        ctx.beginPath();
        ctx.arc(pr.x0, pr.y0, Math.max(1.0, pr.w), 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.strokeStyle = rgbaStr(rCol, gCol, bCol, pr.alpha);
        ctx.lineWidth = Math.max(1.3, pr.w);
        ctx.beginPath();
        ctx.moveTo(pr.x0, pr.y0);
        ctx.lineTo(pr.x1, pr.y1);
        ctx.stroke();
      }
    }

    ctx.restore();
    return;
  }

  type ProjectedDot = {
    sx: number;
    sy: number;
    z: number;
    rx: number;
    ry: number;
    alpha: number;
    colorU: number;
  };

  const dots: ProjectedDot[] = [];

  // Classic crisp point-lattice sphere
  {
    const pushPoint = (ux: number, uy: number, uz: number, lonU: number, latU: number) => {
      const waveA = Math.sin(lonU * Math.PI * 2 * Math.max(1, Math.round(freq)) + localT * speed * 2.2 + phase);
      const waveB = Math.cos(latU * Math.PI * 2.0 - localT * speed * 1.8 + seed);
      const energy = clamp((waveA * 0.55 + waveB * 0.45) * 0.5 + 0.5, 0, 1);
      const disp = 1 + (energy - 0.5) * 2 * displace * amp;
      const x = ux * radius * disp;
      const y = uy * radius * disp;
      const z = uz * radius * disp;

      const x1 = x * cosY + z * sinY;
      const z1 = -x * sinY + z * cosY;
      const y2 = y * cosX - z1 * sinX;
      const z2 = y * sinX + z1 * cosX;
      const x3 = x1 * cosZ - y2 * sinZ;
      const y3 = x1 * sinZ + y2 * cosZ;

      const proj = persp / (persp - z2);
      const depthNorm = clamp((z2 / (radius * 1.1) + 1) * 0.5, 0, 1);
      const frontFactor = Math.pow(depthNorm, 1.5);
      const rimFactor = Math.pow(1 - Math.abs(z2 / (radius * 1.05)), 2.0) * 0.55;
      const upperMask = clamp(0.75 - uy * 0.72 + (energy - 0.5) * 0.35, 0.06, 1.0);
      const alpha = clamp(
        Math.max(lerp(1 - depthFade, 1.0, frontFactor) * Math.pow(upperMask, 1.25), rimFactor * (0.45 + 0.55 * upperMask)),
        0.04,
        1.0
      );
      const sz = itemW * proj * lerp(0.5, 1.22, depthNorm) * (0.78 + 0.34 * energy);
      const colorU =
        colorAxis === 'y'
          ? clamp((uy + 1) * 0.5, 0, 1)
          : colorAxis === 'depth'
            ? depthNorm
            : colorAxis === 'amplitude'
              ? energy
              : clamp((x3 / (radius * 1.1) + 1) * 0.5, 0, 1);

      dots.push({ sx: x3 * proj, sy: y3 * proj, z: z2, rx: sz, ry: sz, alpha, colorU });
    };

    if (meridian) {
      const total = Math.max(48, Math.round(layer.count ?? 420));
      const meridians = Math.max(12, Math.round(Math.sqrt(total * 1.35)));
      const parallels = Math.max(8, Math.round(total / meridians));
      for (let m = 0; m < meridians; m++) {
        const lonU = m / meridians;
        const lon = lonU * Math.PI * 2;
        for (let p = 1; p < parallels; p++) {
          const latU = p / parallels;
          const lat = (latU - 0.5) * Math.PI * 0.92;
          const cosLat = Math.cos(lat);
          pushPoint(cosLat * Math.cos(lon), Math.sin(lat), cosLat * Math.sin(lon), lonU, latU);
        }
      }
    } else {
      const total = Math.max(32, Math.round(layer.count ?? 360));
      const golden = Math.PI * (3 - Math.sqrt(5));
      for (let i = 0; i < total; i++) {
        const latU = (i + 0.5) / total;
        const uy = 1 - 2 * latU;
        const rRing = Math.sqrt(Math.max(0, 1 - uy * uy));
        const lon = golden * i;
        pushPoint(Math.cos(lon) * rRing, uy, Math.sin(lon) * rRing, ((lon % (Math.PI * 2)) + Math.PI * 2) / (Math.PI * 2), latU);
      }
    }
  }

  dots.sort((a, b) => a.z - b.z);

  // Fast zero-shadowBlur sphere rendering (100x faster than per-dot Canvas2D shadowBlur;
  // optical bloom is handled cleanly by the volumetric halo + WebGPU bloom pass!)
  for (let i = 0; i < dots.length; i++) {
    const d = dots[i];
    const [cr, cg, cb] = sampleColorStops(colors, d.colorU);
    const fill = rgbaStr(cr, cg, cb, d.alpha);
    ctx.fillStyle = fill;
    ctx.strokeStyle = fill;
    drawFieldShape(ctx, shape, d.sx, d.sy, d.rx, d.ry, layer.cornerRadius);
  }

  ctx.restore();
}

export function drawEdgeFade(
  ctx: CanvasRenderingContext2D,
  rect: { x: number; y: number; width: number; height: number },
  fade: EdgeFade
): void {
  const [cr, cg, cb] = parseHexRgb(fade.color ?? '#000000');
  const solid = rgbaStr(cr, cg, cb, 1);
  const clear = rgbaStr(cr, cg, cb, 0);

  ctx.save();
  if (fade.top && fade.top > 0) {
    const g = ctx.createLinearGradient(0, rect.y, 0, rect.y + fade.top);
    g.addColorStop(0, solid);
    g.addColorStop(1, clear);
    ctx.fillStyle = g;
    ctx.fillRect(rect.x, rect.y, rect.width, fade.top);
  }
  if (fade.bottom && fade.bottom > 0) {
    const y0 = rect.y + rect.height - fade.bottom;
    const g = ctx.createLinearGradient(0, y0, 0, rect.y + rect.height);
    g.addColorStop(0, clear);
    g.addColorStop(1, solid);
    ctx.fillStyle = g;
    ctx.fillRect(rect.x, y0, rect.width, fade.bottom);
  }
  if (fade.left && fade.left > 0) {
    const g = ctx.createLinearGradient(rect.x, 0, rect.x + fade.left, 0);
    g.addColorStop(0, solid);
    g.addColorStop(1, clear);
    ctx.fillStyle = g;
    ctx.fillRect(rect.x, rect.y, fade.left, rect.height);
  }
  if (fade.right && fade.right > 0) {
    const x0 = rect.x + rect.width - fade.right;
    const g = ctx.createLinearGradient(x0, 0, rect.x + rect.width, 0);
    g.addColorStop(0, clear);
    g.addColorStop(1, solid);
    ctx.fillStyle = g;
    ctx.fillRect(x0, rect.y, fade.right, rect.height);
  }
  ctx.restore();
}

/**
 * Feathers an offscreen layer's alpha smoothly to transparent at its edges via `destination-in`,
 * letting glowing ambient backgrounds show cleanly through faded marquees and scrolled lists.
 */
export function applyEdgeFadeMask(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  fade: EdgeFade
): void {
  ctx.save();
  ctx.globalCompositeOperation = 'destination-in';
  if ((fade.top && fade.top > 0) || (fade.bottom && fade.bottom > 0)) {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    const tStop = clamp((fade.top ?? 0) / Math.max(1, h), 0, 0.49);
    const bStop = clamp(1 - (fade.bottom ?? 0) / Math.max(1, h), 0.51, 1);
    g.addColorStop(0, fade.top && fade.top > 0 ? 'rgba(0,0,0,0)' : 'rgba(0,0,0,1)');
    if (tStop > 0) g.addColorStop(tStop, 'rgba(0,0,0,1)');
    if (bStop < 1) g.addColorStop(bStop, 'rgba(0,0,0,1)');
    g.addColorStop(1, fade.bottom && fade.bottom > 0 ? 'rgba(0,0,0,0)' : 'rgba(0,0,0,1)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }
  if ((fade.left && fade.left > 0) || (fade.right && fade.right > 0)) {
    const g = ctx.createLinearGradient(0, 0, w, 0);
    const lStop = clamp((fade.left ?? 0) / Math.max(1, w), 0, 0.49);
    const rStop = clamp(1 - (fade.right ?? 0) / Math.max(1, w), 0.51, 1);
    g.addColorStop(0, fade.left && fade.left > 0 ? 'rgba(0,0,0,0)' : 'rgba(0,0,0,1)');
    if (lStop > 0) g.addColorStop(lStop, 'rgba(0,0,0,1)');
    if (rStop < 1) g.addColorStop(rStop, 'rgba(0,0,0,1)');
    g.addColorStop(1, fade.right && fade.right > 0 ? 'rgba(0,0,0,0)' : 'rgba(0,0,0,1)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }
  ctx.restore();
}

export interface RichTextHelpers {
  fontString: (size: number, weight: number | string, family: NonNullable<TextLayer['fontFamily']>) => string;
  measureTrackedText: (ctx: CanvasRenderingContext2D, text: string, ls: number) => number;
  drawTrackedText: (
    ctx: CanvasRenderingContext2D,
    text: string,
    x: number,
    y: number,
    ls: number,
    align: CanvasTextAlign
  ) => number;
}

interface StyledToken {
  text: string;
  color: string;
  weight: number | string;
  isSpace: boolean;
  startChar: number;
  endChar: number;
}

export function drawRichText(
  ctx: CanvasRenderingContext2D,
  layer: TextLayer,
  t: number,
  helpers: RichTextHelpers
): void {
  const family = layer.fontFamily ?? 'sans';
  const baseWeight = layer.fontWeight ?? 600;
  const ls = layer.letterSpacing ?? 0;
  const align = layer.align ?? 'left';
  const baseline = layer.baseline ?? 'top';
  const lineH = (layer.lineHeight ?? 1.24) * layer.fontSize;
  const maxWidth = layer.maxWidth;

  const spans: TextSpan[] =
    layer.spans && layer.spans.length > 0
      ? layer.spans
      : [{ text: layer.text, color: layer.color, fontWeight: baseWeight }];

  const totalChars = spans.reduce((acc, s) => acc + s.text.length, 0);
  const visChars =
    layer.visibleChars !== undefined
      ? Math.max(0, Math.min(totalChars, Math.floor(evalAnimatable(layer.visibleChars, t, totalChars))))
      : totalChars;

  const hasHighlight = layer.highlightProgress !== undefined;
  const highlightProg = hasHighlight ? clamp(evalAnimatable(layer.highlightProgress, t, 0), 0, 1) : 1;
  const dimRgba = parseColorRgba(layer.dimColor ?? 'rgba(255,255,255,0.28)');
  const softness = Math.max(0.5, layer.highlightSoftness ?? 3.5);
  const highlightBlur = Math.max(0, layer.highlightBlur ?? 0);

  const linesOfTokens: StyledToken[][] = [[]];
  let charCursor = 0;

  for (const sp of spans) {
    if (charCursor >= visChars) break;
    const remaining = visChars - charCursor;
    const slice = sp.text.slice(0, remaining);
    const parts = slice.split('\n');
    for (let pi = 0; pi < parts.length; pi++) {
      if (pi > 0) {
        linesOfTokens.push([]);
        charCursor += 1;
      }
      const chunk = parts[pi];
      if (!chunk) continue;
      const tokens = chunk.split(/(\s+)/).filter((tok) => tok.length > 0);
      for (const tok of tokens) {
        linesOfTokens[linesOfTokens.length - 1].push({
          text: tok,
          color: sp.color ?? layer.color,
          weight: sp.fontWeight ?? baseWeight,
          isSpace: /^\s+$/.test(tok),
          startChar: charCursor,
          endChar: charCursor + tok.length,
        });
        charCursor += tok.length;
      }
    }
  }

  const wrappedLines: StyledToken[][] = [];
  for (const line of linesOfTokens) {
    if (!maxWidth || maxWidth <= 0 || line.length === 0) {
      wrappedLines.push(line);
      continue;
    }
    let current: StyledToken[] = [];
    let currentW = 0;
    for (const tok of line) {
      ctx.font = helpers.fontString(layer.fontSize, tok.weight, family);
      const tw = helpers.measureTrackedText(ctx, tok.text, ls);
      if (current.length > 0 && !tok.isSpace && currentW + tw > maxWidth) {
        while (current.length > 0 && current[current.length - 1].isSpace) current.pop();
        wrappedLines.push(current);
        current = [tok];
        currentW = tw;
      } else {
        if (current.length === 0 && tok.isSpace) continue;
        current.push(tok);
        currentW += tw;
      }
    }
    wrappedLines.push(current);
  }

  ctx.textBaseline = baseline;
  if (layer.glow && layer.glow > 0.2) {
    ctx.shadowBlur = layer.glow;
    ctx.shadowColor = layer.glowColor ?? layer.color;
  }

  const totalHighlightChars = Math.max(1, totalChars);
  const highlightCutoff = highlightProg * (totalHighlightChars + softness);

  // Measure line layouts once
  type LaidOutTok = { tok: StyledToken; x: number; y: number; lit: number };
  const laidOut: LaidOutTok[] = [];
  let lastCursorX = 0;
  let lastLineY = 0;

  for (let li = 0; li < wrappedLines.length; li++) {
    const toks = wrappedLines[li];
    const y = li * lineH;
    lastLineY = y;

    let lineW = 0;
    const widths: number[] = [];
    for (const tok of toks) {
      ctx.font = helpers.fontString(layer.fontSize, tok.weight, family);
      const w = helpers.measureTrackedText(ctx, tok.text, ls);
      widths.push(w);
      lineW += w;
    }

    let cx = align === 'center' ? -lineW * 0.5 : align === 'right' ? -lineW : 0;
    for (let ti = 0; ti < toks.length; ti++) {
      const tok = toks[ti];
      const mid = (tok.startChar + tok.endChar) * 0.5;
      const lit = hasHighlight ? clamp((highlightCutoff - mid) / softness, 0, 1) : 1;
      laidOut.push({ tok, x: cx, y, lit });
      cx += widths[ti];
    }
    lastCursorX = cx;
  }

  // Fast soft focus styling for unspoken words without full-surface ctx.filter stalls
  for (const item of laidOut) {
    if (item.tok.isSpace) continue;
    ctx.font = helpers.fontString(layer.fontSize, item.tok.weight, family);
    if (hasHighlight) {
      const bright = parseColorRgba(item.tok.color);
      const r = lerp(dimRgba[0], bright[0], item.lit);
      const g = lerp(dimRgba[1], bright[1], item.lit);
      const b = lerp(dimRgba[2], bright[2], item.lit);
      const a = lerp(dimRgba[3], bright[3], item.lit);
      if (highlightBlur > 0.2 && item.lit < 0.45) {
        // Lightweight multi-tap soft focus halo (zero full-canvas blur stall)
        const off = highlightBlur * 0.55;
        ctx.fillStyle = rgbaStr(r, g, b, a * 0.38);
        helpers.drawTrackedText(ctx, item.tok.text, item.x - off, item.y, ls, 'left');
        helpers.drawTrackedText(ctx, item.tok.text, item.x + off, item.y, ls, 'left');
        ctx.fillStyle = rgbaStr(r, g, b, a * 0.65);
        helpers.drawTrackedText(ctx, item.tok.text, item.x, item.y, ls, 'left');
      } else {
        ctx.fillStyle = rgbaStr(r, g, b, a);
        helpers.drawTrackedText(ctx, item.tok.text, item.x, item.y, ls, 'left');
      }
    } else {
      ctx.fillStyle = item.tok.color;
      helpers.drawTrackedText(ctx, item.tok.text, item.x, item.y, ls, 'left');
    }
  }

  if (layer.caret) {
    const blinkOn = Math.floor(t * 2.1) % 2 === 0 || (layer.visibleChars !== undefined && visChars < totalChars);
    if (blinkOn) {
      const caretY =
        baseline === 'middle'
          ? lastLineY - layer.fontSize * 0.5
          : baseline === 'alphabetic'
            ? lastLineY - layer.fontSize * 0.82
            : lastLineY + layer.fontSize * 0.05;
      ctx.save();
      ctx.shadowBlur = 0;
      ctx.fillStyle = layer.caretColor ?? layer.color;
      ctx.fillRect(lastCursorX + 2, caretY, Math.max(1.8, layer.fontSize * 0.08), layer.fontSize * 1.02);
      ctx.restore();
    }
  }
}
