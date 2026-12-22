import type {
  CameraKeyframe,
  CursorWaypoint,
  Layer,
  MotionScene,
  TakeManifest,
} from './types.js';

export interface AutoChoreographOptions {
  width?: number;
  height?: number;
  fps?: number;
  background?: string;
  title?: string;
  chromeTitle?: string;
  zoomOnClick?: number;
  shutterAngle?: number;
}

/**
 * Turns a raw `take/` manifest (captured cursor-less clips/keyframes + `events.json`)
 * into a Screen-Studio-style MotionScene with auto-zoom camera, synthetic cursor glides,
 * and floating callouts.
 */
export function autoChoreographTake(
  take: TakeManifest,
  opts: AutoChoreographOptions = {}
): MotionScene {
  const width = opts.width ?? 1280;
  const height = opts.height ?? 720;
  const fps = opts.fps ?? 60;
  const zoomOnClick = opts.zoomOnClick ?? 1.48;

  // Frame the captured app cleanly inside the 16:9 stage with generous breathing room
  const padX = 88;
  const padTop = 72;
  const padBottom = 56;
  const maxW = width - padX * 2;
  const maxH = height - padTop - padBottom;
  const aspect = take.width / Math.max(1, take.height);
  let frameW = maxW;
  let frameH = frameW / aspect;
  if (frameH > maxH) {
    frameH = maxH;
    frameW = frameH * aspect;
  }
  const frameX = Math.round((width - frameW) * 0.5);
  const frameY = Math.round(padTop + (maxH - frameH) * 0.5);

  const toStage = (x: number, y: number): { x: number; y: number } => ({
    x: frameX + (x / Math.max(1, take.width)) * frameW,
    y: frameY + (y / Math.max(1, take.height)) * frameH,
  });

  const camera: CameraKeyframe[] = [
    { t: 0, x: width * 0.5, y: height * 0.5, zoom: 1.0 },
  ];
  const waypoints: CursorWaypoint[] = [];
  const calloutLayers: Layer[] = [];

  for (let i = 0; i < take.events.length; i++) {
    const ev = take.events[i];
    if (ev.x !== undefined && ev.y !== undefined) {
      const pt = toStage(ev.x, ev.y);
      if (ev.type === 'click') {
        waypoints.push({ t: Math.max(0, ev.t - 0.42), x: pt.x, y: pt.y });
        waypoints.push({ t: ev.t, x: pt.x, y: pt.y, click: true });
        camera.push({
          t: Math.max(0.05, ev.t - 0.12),
          x: pt.x,
          y: pt.y,
          zoom: zoomOnClick,
          easing: 'springGentle',
        });
        camera.push({
          t: ev.t + 1.5,
          x: width * 0.5,
          y: height * 0.5,
          zoom: 1.0,
          easing: 'springGentle',
        });
      } else if (ev.type === 'dragStart') {
        waypoints.push({ t: Math.max(0, ev.t - 0.35), x: pt.x, y: pt.y });
        waypoints.push({ t: ev.t, x: pt.x, y: pt.y, click: true });
        camera.push({
          t: ev.t,
          x: pt.x,
          y: pt.y,
          zoom: zoomOnClick,
          easing: 'springGentle',
        });
      } else if (ev.type === 'dragMove' || ev.type === 'dragEnd') {
        waypoints.push({ t: ev.t, x: pt.x, y: pt.y, drag: true, arc: 0.02 });
        if (ev.type === 'dragEnd') {
          camera.push({
            t: ev.t + 0.15,
            x: pt.x,
            y: pt.y,
            zoom: zoomOnClick * 0.92,
            easing: 'springGentle',
          });
          camera.push({
            t: Math.min(take.duration, ev.t + 1.4),
            x: width * 0.5,
            y: height * 0.5,
            zoom: 1.0,
            easing: 'springGentle',
          });
        }
      }

      if (ev.label) {
        calloutLayers.push({
          id: `callout-${i}`,
          type: 'callout',
          from: Math.max(0, ev.t - 0.1),
          to: Math.min(take.duration, ev.t + 1.8),
          x: Math.min(width - 280, Math.max(40, pt.x + 28)),
          y: Math.max(48, pt.y - 54),
          text: ev.label,
          fill: '#18181B',
          color: '#FFFFFF',
          accent: '#FFD23F',
          pointer: 'left',
          opacity: [
            { t: Math.max(0, ev.t - 0.1), value: 0 },
            { t: ev.t + 0.18, value: 1, easing: 'springSnappy' },
            { t: Math.min(take.duration, ev.t + 1.55), value: 1 },
            { t: Math.min(take.duration, ev.t + 1.8), value: 0, easing: 'easeOutCubic' },
          ],
          scale: [
            { t: Math.max(0, ev.t - 0.1), value: 0.88 },
            { t: ev.t + 0.25, value: 1, easing: 'springSnappy' },
          ],
        });
      }
    }
  }

  const clipIds = Object.keys(take.clips);
  const keyframeIds = Object.keys(take.keyframes);
  const primaryAsset = clipIds[0] ?? keyframeIds[0] ?? 'main';

  const layers: Layer[] = [
    {
      id: 'bg-grid',
      type: 'grid',
      spacing: 32,
      color: '#E4E4E7',
      variant: 'dots',
      dotRadius: 1.25,
    },
    {
      id: 'stage-media',
      type: 'media',
      assetId: primaryAsset,
      x: frameX,
      y: frameY,
      width: Math.round(frameW),
      height: Math.round(frameH),
      radius: 16,
      stroke: '#E4E4E7',
      strokeWidth: 1.5,
      chromeTitle: opts.chromeTitle ?? take.app,
      chromeTheme: 'light',
      shadow: { color: 'rgba(15, 23, 42, 0.14)', blur: 44, offsetY: 22 },
    },
    ...calloutLayers,
  ];

  if (waypoints.length > 0) {
    layers.push({
      id: 'auto-cursor',
      type: 'cursor',
      waypoints,
      size: 26,
      fill: '#FFFFFF',
      stroke: '#18181B',
      rippleColor: '#D3336A',
    });
  }

  return {
    id: `take-${take.app}`,
    title: opts.title ?? `${take.app} showcase`,
    width,
    height,
    fps,
    duration: Math.max(2, take.duration),
    background: opts.background ?? '#F5F5F7',
    shutterAngle: opts.shutterAngle ?? 180,
    camera,
    layers,
    assets: { ...take.keyframes, ...take.clips },
  };
}
