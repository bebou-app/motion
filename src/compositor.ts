import { GpuFieldEngine, isGpuFieldLayer } from './gpuFieldEngine.js';
import { GpuLayerEngine, needsGpuLayerPass, type PreparedGpuQuad } from './gpuLayerEngine.js';
import { countLeadingGpuLightingLayers, GpuLightingEngine } from './gpuLightingEngine.js';
import { clamp } from './math.js';
import { hasVisibleFixedLayers, renderLayerLocalToCanvas, renderScene2D } from './renderer2d.js';
import { evalCamera } from './timeline.js';
import type {
  CameraState,
  FieldLayer,
  Layer,
  MotionScene,
  RenderAssets,
  RenderFrameOverrides,
} from './types.js';
import {
  BOKEH_SHAPE_INDEX,
  COLOR_GRADE_INDEX,
  HALATION_TINT_INDEX,
  PIXEL_PALETTE_INDEX,
  TONE_MAP_INDEX,
  parseHexRgb01,
  resolveSceneShaderAtTime,
  WebGPUPostProcessor,
  type WebGpuOverlayHooks,
} from './webgpu.js';

export type { RenderFrameOverrides } from './types.js';

function isLayerActiveAt(from: number | undefined, to: number | undefined, t: number): boolean {
  const f = from ?? 0;
  const e = to ?? Number.POSITIVE_INFINITY;
  return t >= f && t <= e;
}

type OrderedStageOp =
  | { kind: '2d'; startIdx: number; endIdx: number; overlaySlot: number; clearFirst: boolean }
  | { kind: 'gpuField'; layer: FieldLayer; fieldSlot: number }
  | { kind: 'gpuQuad'; layer: Layer; prepared: PreparedGpuQuad };

interface PooledCanvas {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
}

/**
 * Unified Ordered HDR Compositor:
 *  - Batches contiguous standard 2D layers onto minimal Canvas 2D surfaces (zero overhead on pure 2D scenes)
 *  - Interleaves native WebGPU analytical lighting (with Curl-FBM & light leaks), native 3D instanced
 *    FieldLayer spheres (continuous bokeh + Fresnel rim), and hardware 2.5D/3D quads (per-pixel focal-plane DoF,
 *    13-tap GPU velocity motion blur, blurMask, emissive, blend modes) in strict scene painter order directly on
 *    a linear `rgba16float` HDR stage
 *  - Runs the 5-level Dual-Kawase bloom pyramid + midtone-preserving AgX/ACES highlight rolloff + optical pipeline.
 */
export class MotionCompositor {
  public readonly outputCanvas: HTMLCanvasElement;
  private readonly stageCanvas: HTMLCanvasElement;
  private readonly stageCtx: CanvasRenderingContext2D;
  private chunkCanvases: PooledCanvas[] = [];
  private hudCanvas: HTMLCanvasElement | null = null;
  private hudCtx: CanvasRenderingContext2D | null = null;
  private readonly outCtx: CanvasRenderingContext2D | null;
  private gpu: WebGPUPostProcessor | null = null;
  private gpuLighting: GpuLightingEngine | null = null;
  private gpuField: GpuFieldEngine | null = null;
  private gpuLayer: GpuLayerEngine | null = null;
  private pixelScale: number;
  private frameCounter = 0;

  private constructor(
    outputCanvas: HTMLCanvasElement,
    stageCanvas: HTMLCanvasElement,
    stageCtx: CanvasRenderingContext2D,
    gpu: WebGPUPostProcessor | null,
    pixelScale: number
  ) {
    this.outputCanvas = outputCanvas;
    this.stageCanvas = stageCanvas;
    this.stageCtx = stageCtx;
    this.gpu = gpu;
    this.outCtx = gpu ? null : outputCanvas.getContext('2d');
    this.pixelScale = pixelScale;
  }

  static async create(
    outputCanvas: HTMLCanvasElement,
    options: { preferWebGPU?: boolean; pixelScale?: number } = {}
  ): Promise<MotionCompositor> {
    const preferWebGPU = options.preferWebGPU ?? true;
    const pixelScale = options.pixelScale ?? 1;
    const stageCanvas = document.createElement('canvas');
    // Opaque 2D surface lets Chromium/Metal use a zero-copy GPU blit in copyExternalImageToTexture
    const stageCtx = stageCanvas.getContext('2d', { alpha: false });
    if (!stageCtx) throw new Error('Canvas 2D context unavailable');

    let gpu: WebGPUPostProcessor | null = null;
    if (preferWebGPU) {
      gpu = await WebGPUPostProcessor.create(outputCanvas);
    }
    return new MotionCompositor(outputCanvas, stageCanvas, stageCtx, gpu, pixelScale);
  }

  get usingWebGPU(): boolean {
    return this.gpu !== null;
  }

  getPixelScale(): number {
    return this.pixelScale;
  }

  setPixelScale(scale: number): void {
    this.pixelScale = clamp(scale, 0.5, 4);
  }

  private getPooledChunkCanvas(idx: number, w: number, h: number): PooledCanvas | null {
    while (this.chunkCanvases.length <= idx) {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      this.chunkCanvases.push({ canvas, ctx });
    }
    const entry = this.chunkCanvases[idx];
    if (entry.canvas.width !== w || entry.canvas.height !== h) {
      entry.canvas.width = w;
      entry.canvas.height = h;
    }
    return entry;
  }

  renderFrame(
    scene: MotionScene,
    tSec: number,
    assets?: RenderAssets,
    shutterOrOpts?: number | RenderFrameOverrides
  ): CameraState {
    const tClamped = clamp(tSec, 0, scene.duration);
    const outW = Math.max(2, Math.round((scene.width * this.pixelScale) / 2) * 2);
    const outH = Math.max(2, Math.round((scene.height * this.pixelScale) / 2) * 2);

    const opts: RenderFrameOverrides =
      typeof shutterOrOpts === 'number' ? { shutterAngle: shutterOrOpts } : shutterOrOpts ?? {};
    const shutter = opts.shutterAngle ?? scene.shutterAngle ?? 180;
    const { shader, background: activeBg } = resolveSceneShaderAtTime(scene, tClamped, opts.shader);

    // In Pixel Art / HD-2D / CRT modes, virtual pixels are much coarser than 4K — cap the intermediate
    // Canvas 2D upload to 1080p (4x less upload bandwidth) while keeping the WebGPU output native 4K!
    const maxStageH = this.gpu && shader.pixelSize >= 1.5 ? 1080 : outH;
    const stageScale = Math.min(outH, maxStageH) / Math.max(1, scene.height);
    const stageW = Math.max(2, Math.round((scene.width * stageScale) / 2) * 2);
    const stageH = Math.max(2, Math.round((scene.height * stageScale) / 2) * 2);
    const effectiveStageScale = stageW / Math.max(1, scene.width);

    if (this.stageCanvas.width !== stageW || this.stageCanvas.height !== stageH) {
      this.stageCanvas.width = stageW;
      this.stageCanvas.height = stageH;
    }

    if (!this.gpu) {
      const cam = renderScene2D(this.stageCtx, scene, tClamped, assets, effectiveStageScale, 'all', {
        backgroundOverride: activeBg,
      });
      if (this.outCtx) {
        if (this.outputCanvas.width !== outW || this.outputCanvas.height !== outH) {
          this.outputCanvas.width = outW;
          this.outputCanvas.height = outH;
        }
        this.outCtx.clearRect(0, 0, outW, outH);
        this.outCtx.drawImage(this.stageCanvas, 0, 0, outW, outH);
      }
      return cam;
    }

    const cam = evalCamera(scene, tClamped);
    const frameIndex = opts.frameIndex ?? Math.round(tClamped * scene.fps);
    this.frameCounter = frameIndex;

    const stageFormat = this.gpu.getStageFormat();
    const hdrLinear = stageFormat === 'rgba16float' && shader.hdr;
    const lightingEndIdx = countLeadingGpuLightingLayers(scene);
    const useGpuLighting = lightingEndIdx > 0;
    const hasHud = hasVisibleFixedLayers(scene, tClamped);
    const [bgR, bgG, bgB] = parseHexRgb01(activeBg);

    // Plan strictly ordered GPU + 2D layer passes (coalescing consecutive standard 2D layers)
    const rawOps: Array<
      | { kind: '2d'; startIdx: number; endIdx: number }
      | { kind: 'gpuField'; layer: FieldLayer }
      | { kind: 'gpuQuad'; layer: Layer }
    > = [];
    let hasGpuWorldOps = false;

    for (let i = lightingEndIdx; i < scene.layers.length; i++) {
      const layer = scene.layers[i];
      if (layer.fixed || !isLayerActiveAt(layer.from, layer.to, tClamped)) continue;

      if (isGpuFieldLayer(layer)) {
        rawOps.push({ kind: 'gpuField', layer });
        hasGpuWorldOps = true;
      } else if (needsGpuLayerPass(layer, tClamped, cam)) {
        rawOps.push({ kind: 'gpuQuad', layer });
        hasGpuWorldOps = true;
      } else {
        const last = rawOps[rawOps.length - 1];
        if (last && last.kind === '2d') {
          last.endIdx = i + 1;
        } else {
          rawOps.push({ kind: '2d', startIdx: i, endIdx: i + 1 });
        }
      }
    }

    let gpuOverlay: WebGpuOverlayHooks | undefined;

    if (!useGpuLighting && !hasGpuWorldOps) {
      // Zero-overhead fast path for pure 2D scenes: single opaque Canvas 2D pass
      renderScene2D(this.stageCtx, scene, tClamped, assets, effectiveStageScale, 'world', {
        backgroundOverride: activeBg,
      });
    } else {
      // Unified ordered GPU/2D path: prepare & upload all 2D chunks and 3D quads before encoding
      const preparedOps: OrderedStageOp[] = [];
      let overlaySlot = 0;
      let fieldSlot = 0;
      let quadSlot = 0;
      let stageHasBackdrop = useGpuLighting;

      for (const op of rawOps) {
        if (op.kind === '2d') {
          const isOpaqueBase = !stageHasBackdrop && preparedOps.length === 0;
          const chunk = this.getPooledChunkCanvas(overlaySlot, stageW, stageH);
          if (chunk) {
            renderScene2D(chunk.ctx, scene, tClamped, assets, effectiveStageScale, 'world', {
              layerRange: [op.startIdx, op.endIdx],
              clearTransparent: !isOpaqueBase,
              backgroundOverride: isOpaqueBase ? activeBg : undefined,
              skipMotionBlur: false,
            });
            this.gpu.uploadOverlayCanvas(overlaySlot, chunk.canvas, !isOpaqueBase);
            preparedOps.push({
              kind: '2d',
              startIdx: op.startIdx,
              endIdx: op.endIdx,
              overlaySlot,
              clearFirst: isOpaqueBase,
            });
            if (isOpaqueBase) stageHasBackdrop = true;
            overlaySlot++;
          }
        } else if (op.kind === 'gpuField') {
          if (!this.gpuField) {
            this.gpuField = new GpuFieldEngine(this.gpu.getDevice());
          }
          preparedOps.push({ kind: 'gpuField', layer: op.layer, fieldSlot });
          stageHasBackdrop = true;
          fieldSlot++;
        } else if (op.kind === 'gpuQuad') {
          if (!this.gpuLayer) {
            this.gpuLayer = new GpuLayerEngine(this.gpu.getDevice());
          }
          const prepared = this.gpuLayer.prepareQuad(
            quadSlot,
            scene,
            op.layer,
            tClamped,
            cam,
            effectiveStageScale,
            frameIndex,
            hdrLinear,
            (qCtx, ox, oy, sc) => {
              renderLayerLocalToCanvas(qCtx, scene, op.layer, tClamped, assets, ox, oy, sc);
            }
          );
          if (prepared) {
            preparedOps.push({ kind: 'gpuQuad', layer: op.layer, prepared });
            stageHasBackdrop = true;
            quadSlot++;
          }
        }
      }

      if (useGpuLighting && !this.gpuLighting) {
        this.gpuLighting = new GpuLightingEngine(this.gpu.getDevice());
      }

      const lightingEngine = this.gpuLighting;
      const fieldEngine = this.gpuField;
      const layerEngine = this.gpuLayer;
      const needInitialClear = !useGpuLighting && !(preparedOps[0]?.kind === '2d' && preparedOps[0].clearFirst);

      gpuOverlay = {
        encodeStage: (stage) => {
          if (useGpuLighting && lightingEngine) {
            lightingEngine.encodeBackdrop(
              stage.encoder,
              stage.srcView,
              scene,
              lightingEndIdx,
              tClamped,
              cam,
              activeBg,
              frameIndex,
              stage.stageFormat,
              stage.hdrLinear
            );
          } else if (needInitialClear) {
            stage.clearStage(bgR, bgG, bgB);
          }

          for (const op of preparedOps) {
            if (op.kind === '2d') {
              stage.blitOverlaySlot(op.overlaySlot, 0, op.clearFirst);
            } else if (op.kind === 'gpuField' && fieldEngine) {
              fieldEngine.encodeLayer(
                op.fieldSlot,
                stage.encoder,
                stage.srcView,
                stage.stageFormat,
                stage.hdrLinear,
                scene,
                op.layer,
                tClamped,
                cam,
                stage.srcW,
                stage.srcH
              );
            } else if (op.kind === 'gpuQuad' && layerEngine) {
              layerEngine.encodeQuad(stage.encoder, stage.srcView, stage.stageFormat, op.prepared);
            }
          }
        },
      };
    }

    let activeHudCanvas: HTMLCanvasElement | null = null;
    if (hasHud) {
      if (!this.hudCanvas) {
        this.hudCanvas = document.createElement('canvas');
        this.hudCtx = this.hudCanvas.getContext('2d');
      }
      if (this.hudCanvas && this.hudCtx) {
        if (this.hudCanvas.width !== outW || this.hudCanvas.height !== outH) {
          this.hudCanvas.width = outW;
          this.hudCanvas.height = outH;
        }
        renderScene2D(
          this.hudCtx,
          scene,
          tClamped,
          assets,
          outW / Math.max(1, scene.width),
          'fixed'
        );
        activeHudCanvas = this.hudCanvas;
      }
    }

    const shutterSec = (shutter / 360) / Math.max(24, scene.fps);
    const blurX = (cam.vx * cam.zoom * shutterSec) / scene.width;
    const blurY = (cam.vy * cam.zoom * shutterSec) / scene.height;
    const blurZoom = (cam.vZoom / Math.max(0.1, cam.zoom)) * shutterSec * 1.45;
    const blurRot = ((cam.vRotate * Math.PI) / 180) * shutterSec;

    // Inertial 3D camera banking proportional to pan velocity (physical gimbal feel)
    const degToRad = Math.PI / 180;
    const inertialYawDeg = clamp((-cam.vx / Math.max(1, scene.width)) * 2.6 * shader.inertialTilt, -4.5, 4.5);
    const inertialPitchDeg = clamp((cam.vy / Math.max(1, scene.height)) * 2.2 * shader.inertialTilt, -3.5, 3.5);
    const tiltX = (cam.tiltX + inertialPitchDeg) * degToRad;
    const tiltY = (cam.tiltY + inertialYawDeg) * degToRad;

    // Subtle automatic peripheral DoF boost when camera zooms deep or when tiltShift/anamorphic is chosen
    const alwaysBand = shader.bokehShape === 'tiltShift' || shader.bokehShape === 'anamorphic';
    const zoomDofBoost = alwaysBand
      ? shader.dof
      : clamp((cam.zoom - 1.16) * 0.75, 0, 1) * shader.dof;
    const effectiveDof = Math.max(cam.dof, zoomDofBoost);

    this.gpu.render(
      this.stageCanvas,
      {
        blurX,
        blurY,
        blurZoom,
        blurRot,
        tiltX,
        tiltY,
        focusBlur: cam.focusBlur,
        dof: effectiveDof,
        focusX: cam.focusX,
        focusY: cam.focusY,
        chromatic: shader.chromatic,
        vignette: shader.vignette,
        clarity: shader.clarity,
        specular: shader.specular,
        frameIndex: this.frameCounter,
        aspect: scene.width / Math.max(1, scene.height),
        bgR,
        bgG,
        bgB,
        bokehShape: BOKEH_SHAPE_INDEX[shader.bokehShape] ?? 0,
        texelW: 1 / Math.max(1, outW),
        texelH: 1 / Math.max(1, outH),
        bloom: shader.bloom,
        grain: shader.grain,
        lensDistortion: shader.lensDistortion,
        scanlines: shader.scanlines,
        gradeMode: COLOR_GRADE_INDEX[shader.grade] ?? 0,
        pixelSize: shader.pixelSize,
        pixelColors: shader.pixelColors,
        pixelDither: shader.pixelDither,
        pixelPalette: PIXEL_PALETTE_INDEX[shader.pixelPalette] ?? 0,
        pixelOutline: shader.pixelOutline,
        animeInk: shader.animeInk,
        animeBands: shader.animeBands,
        animeHalation: shader.animeHalation,
        animeVibrance: shader.animeVibrance,
        godRays: shader.godRays,
        crtMask: shader.crtMask,
        shadowInk: shader.shadowInk,
        halationTint: HALATION_TINT_INDEX[shader.halationTint] ?? 0,
        hdr: shader.hdr ? 1 : 0,
        toneMap: TONE_MAP_INDEX[shader.toneMap] ?? 1,
        bloomThreshold: shader.bloomThreshold,
        bloomRadius: shader.bloomRadius,
      },
      outW,
      outH,
      activeHudCanvas,
      gpuOverlay
    );

    return cam;
  }

  dispose(): void {
    this.gpuLighting?.dispose();
    this.gpuLighting = null;
    this.gpuField?.dispose();
    this.gpuField = null;
    this.gpuLayer?.dispose();
    this.gpuLayer = null;
    this.chunkCanvases.length = 0;
    this.gpu?.dispose();
    this.gpu = null;
  }
}
