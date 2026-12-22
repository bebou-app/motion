import { clamp } from './math.js';
import type {
  Animatable,
  FontSource,
  HtmlLayer,
  Layer,
  MotionScene,
  RenderAssets,
  RenderAssetSource,
} from './types.js';

const DEFAULT_FONT_STACK = '-apple-system, BlinkMacSystemFont, "SF Pro Display", "Inter", system-ui, sans-serif';

const BASE_HTML_CSS = `
*, *::before, *::after { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: transparent; }
.bm-root {
  width: 100%;
  height: 100%;
  font-family: ${DEFAULT_FONT_STACK};
  -webkit-font-smoothing: antialiased;
  font-variant-numeric: tabular-nums;
  color: #18181B;
}
`;

const loadedFontCache = new Map<string, string>();

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, Math.min(bytes.length, i + chunk)));
  }
  return btoa(bin);
}

function guessFontFormat(src: string): { mime: string; format: string } {
  const lower = src.toLowerCase();
  if (lower.includes('.woff2') || lower.startsWith('data:font/woff2')) {
    return { mime: 'font/woff2', format: 'woff2' };
  }
  if (lower.includes('.woff') || lower.startsWith('data:font/woff')) {
    return { mime: 'font/woff', format: 'woff' };
  }
  if (lower.includes('.otf') || lower.startsWith('data:font/otf')) {
    return { mime: 'font/otf', format: 'opentype' };
  }
  return { mime: 'font/ttf', format: 'truetype' };
}

/**
 * Loads `scene.fonts` into `document.fonts` (for Canvas 2D TextLayer) and returns an
 * inlined base64 `@font-face` CSS block (for sandboxed SVG `<foreignObject>` HtmlLayers).
 */
export async function prepareSceneFonts(scene: MotionScene): Promise<string> {
  if (!scene.fonts || scene.fonts.length === 0 || typeof document === 'undefined' || typeof fetch === 'undefined') {
    return '';
  }

  const cssBlocks: string[] = [];
  for (const font of scene.fonts as FontSource[]) {
    if (!font.family || !font.src) continue;
    const cacheKey = `${font.family}|${font.weight ?? ''}|${font.style ?? ''}|${font.src}`;
    const cached = loadedFontCache.get(cacheKey);
    if (cached !== undefined) {
      if (cached) cssBlocks.push(cached);
      continue;
    }

    try {
      const resp = await fetch(font.src);
      if (!resp.ok) {
        loadedFontCache.set(cacheKey, '');
        continue;
      }
      const buf = await resp.arrayBuffer();
      const { mime, format } = guessFontFormat(font.src);
      if (typeof FontFace !== 'undefined') {
        const face = new FontFace(font.family, buf, {
          weight: font.weight ?? '100 900',
          style: font.style ?? 'normal',
        });
        await face.load();
        document.fonts.add(face);
      }
      const b64 = arrayBufferToBase64(buf);
      const css = `@font-face {
  font-family: '${font.family.replace(/'/g, "\\'")}';
  font-style: ${font.style ?? 'normal'};
  font-weight: ${font.weight ?? '100 900'};
  src: url('data:${mime};base64,${b64}') format('${format}');
}`;
      loadedFontCache.set(cacheKey, css);
      cssBlocks.push(css);
    } catch {
      loadedFontCache.set(cacheKey, '');
    }
  }
  if (document.fonts && 'ready' in document.fonts) {
    await document.fonts.ready;
  }
  return cssBlocks.join('\n');
}

export function htmlLayerCacheKey(layer: HtmlLayer): string {
  const dpr = layer.dpr ?? 2;
  return `__html__:${layer.id}:${layer.width}x${layer.height}@${dpr}:${layer.html.length}:${layer.css?.length ?? 0}`;
}

const MAX_HTML_TEXTURE_DIM = 4096;

function peakAnimatableAbs(prop: Animatable<number> | undefined, fallback: number): number {
  if (prop === undefined) return Math.abs(fallback);
  if (typeof prop === 'number') return Number.isFinite(prop) ? Math.abs(prop) : Math.abs(fallback);
  if (prop.length === 0) return Math.abs(fallback);
  let peak = 0;
  for (let i = 0; i < prop.length; i++) {
    const v = Math.abs(prop[i].value);
    if (Number.isFinite(v) && v > peak) peak = v;
  }
  return peak > 0 ? peak : Math.abs(fallback);
}

function peakAnimatableSigned(prop: Animatable<number> | undefined, fallback: number): number {
  if (prop === undefined) return fallback;
  if (typeof prop === 'number') return Number.isFinite(prop) ? prop : fallback;
  if (prop.length === 0) return fallback;
  let peak = prop[0].value;
  for (let i = 1; i < prop.length; i++) {
    const v = prop[i].value;
    if (Number.isFinite(v) && v > peak) peak = v;
  }
  return Number.isFinite(peak) ? peak : fallback;
}

function peakLayerScaleFactor(layer: Layer): number {
  const s = peakAnimatableAbs(layer.scale, 1);
  const sx = layer.scaleX !== undefined ? peakAnimatableAbs(layer.scaleX, 1) : s;
  const sy = layer.scaleY !== undefined ? peakAnimatableAbs(layer.scaleY, 1) : s;
  const peakZ = peakAnimatableSigned(layer.z, 0);
  const persp = Math.max(200, layer.perspective ?? 1200);
  const zBoost = peakZ > 0 ? persp / Math.max(200, persp - peakZ) : 1;
  return Math.max(0.1, Math.max(sx, sy) * zBoost);
}

function peakSceneCameraZoom(scene: MotionScene): number {
  const kfs = scene.camera;
  if (!kfs || kfs.length === 0) return 1;
  let peak = 1;
  for (let i = 0; i < kfs.length; i++) {
    const z = kfs[i].zoom;
    if (Number.isFinite(z) && z > peak) peak = z;
  }
  return peak;
}

/**
 * Computes the optimal HiDPI rasterization DPR for an HtmlLayer from its peak timeline scale,
 * ancestor group scales, and peak camera zoom, clamped to `[2, 4]` and a `4096px` texture cap
 * unless `layer.dpr` is explicitly pinned.
 */
export function computeHtmlPeakDpr(
  scene: MotionScene,
  layer: HtmlLayer,
  ancestorPeakScale = 1,
  minDpr?: number
): number {
  const maxDim = Math.max(1, Math.round(layer.width), Math.round(layer.height));
  const maxSafeDpr = Math.max(1, MAX_HTML_TEXTURE_DIM / maxDim);

  if (layer.dpr !== undefined && Number.isFinite(layer.dpr)) {
    const pinned = clamp(layer.dpr, 1, 4);
    return Math.max(1, Math.min(pinned, maxSafeDpr));
  }

  const camPeak = layer.fixed ? 1 : peakSceneCameraZoom(scene);
  const peakScale = peakLayerScaleFactor(layer) * Math.max(0.1, ancestorPeakScale) * camPeak;
  const baseDpr = clamp(Math.max(2, minDpr ?? 2), 2, 4);
  const dynamicDpr = clamp(Math.ceil(peakScale * baseDpr), baseDpr, 4);
  return Math.max(1, Math.min(dynamicDpr, maxSafeDpr));
}

interface HtmlRasterItem {
  key: string;
  layer: HtmlLayer;
  ancestorPeakScale: number;
  pinnedDpr?: number;
}

function collectHtmlRasterItems(
  layers: Layer[],
  ancestorPeakScale = 1,
  out: HtmlRasterItem[] = []
): HtmlRasterItem[] {
  for (const layer of layers) {
    if (layer.type === 'html') {
      out.push({ key: htmlLayerCacheKey(layer), layer, ancestorPeakScale });
    } else if (layer.type === 'group' || layer.type === 'stack') {
      const nextScale = ancestorPeakScale * peakLayerScaleFactor(layer);
      collectHtmlRasterItems(layer.children, nextScale, out);
    }
  }
  return out;
}

/**
 * Rasterizes an inline HTML + CSS block at HiDPI via SVG `<foreignObject>` into an
 * offscreen HTMLCanvasElement / ImageBitmap. Uses data-URI encoding with system fonts so
 * the canvas remains completely untainted for WebGPU & WebCodecs export.
 */
export async function rasterizeHtmlLayer(
  layer: HtmlLayer,
  minDpr?: number,
  extraCss = '',
  defaultFontFamily?: string
): Promise<RenderAssetSource> {
  const w = Math.max(1, Math.round(layer.width));
  const h = Math.max(1, Math.round(layer.height));
  const maxSafeDpr = Math.max(1, MAX_HTML_TEXTURE_DIM / Math.max(w, h));
  const desiredDpr =
    layer.dpr !== undefined && Number.isFinite(layer.dpr)
      ? clamp(layer.dpr, 1, 4)
      : clamp(Math.max(2, minDpr ?? 2), 1, 4);
  const dpr = Math.max(1, Math.min(maxSafeDpr, desiredDpr));
  const outW = Math.min(MAX_HTML_TEXTURE_DIM, Math.max(1, Math.round(w * dpr)));
  const outH = Math.min(MAX_HTML_TEXTURE_DIM, Math.max(1, Math.round(h * dpr)));
  const fontOverride = defaultFontFamily
    ? `.bm-root { font-family: ${defaultFontFamily}, ${DEFAULT_FONT_STACK}; }`
    : '';
  const css = `${extraCss}\n${BASE_HTML_CSS}\n${fontOverride}\n${layer.css ?? ''}`.replaceAll(']]>', ']]]]><![CDATA[>');

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${outW}" height="${outH}" viewBox="0 0 ${w} ${h}">
  <foreignObject x="0" y="0" width="${w}" height="${h}">
    <div xmlns="http://www.w3.org/1999/xhtml" class="bm-root">
      <style><![CDATA[${css}]]></style>
      ${layer.html}
    </div>
  </foreignObject>
</svg>`;

  const img = new Image();
  img.decoding = 'async';
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();

  // Blit once onto an offscreen canvas so repeated 60/120fps draws are zero-reparse GPU blits
  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  }
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(canvas);
    } catch {
      return canvas;
    }
  }
  return canvas;
}

/**
 * Pre-rasterizes every `type: 'html'` layer in a scene (including nested group/stack children)
 * into `assets.images` so playback and WebGPU/WebCodecs export run at full 120-180+ fps.
 * Dynamically scales DPR up to 4x (capped at 4096px) for zoomed HTML layers unless `layer.dpr` is pinned.
 */
export async function prepareSceneHtmlAssets(
  scene: MotionScene,
  assets?: RenderAssets,
  options?: { minDpr?: number }
): Promise<RenderAssets> {
  const resolved: RenderAssets = assets ?? { images: new Map() };
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return resolved;
  }

  const fontCss = await prepareSceneFonts(scene);
  const minDpr = options?.minDpr;
  const htmlItems = collectHtmlRasterItems(scene.layers);
  const unique = new Map<string, { layer: HtmlLayer; targetDpr: number }>();
  for (const item of htmlItems) {
    const l = item.layer;
    const key = item.key;
    const targetDpr =
      item.pinnedDpr !== undefined
        ? item.pinnedDpr
        : computeHtmlPeakDpr(scene, l, item.ancestorPeakScale, minDpr);
    const minNeededW = Math.min(MAX_HTML_TEXTURE_DIM, Math.round(Math.max(1, Math.round(l.width)) * targetDpr)) - 2;
    const existing = resolved.images.get(key);
    const existingW = existing && 'width' in existing ? existing.width : 0;
    const queued = unique.get(key);
    if (!existing || existingW < minNeededW) {
      if (!queued || targetDpr > queued.targetDpr) {
        unique.set(key, { layer: l, targetDpr });
      }
    }
  }

  if (unique.size === 0) return resolved;

  const entries = [...unique.entries()];
  const bitmaps = await Promise.all(
    entries.map(([, entry]) => rasterizeHtmlLayer(entry.layer, entry.targetDpr, fontCss, scene.fontFamily))
  );
  for (let i = 0; i < entries.length; i++) {
    const key = entries[i][0];
    const prev = resolved.images.get(key);
    resolved.images.set(key, bitmaps[i]);
    if (prev && typeof (prev as ImageBitmap).close === 'function') {
      try {
        (prev as ImageBitmap).close();
      } catch {
        // ignore if already closed
      }
    }
  }
  return resolved;
}
