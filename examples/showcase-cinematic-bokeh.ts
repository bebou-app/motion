/**
 * Showcase — Analytical Multi-Scale Cinema Bokeh & Out-of-Focus 3D HUD Consoles (10.0s, 1920x1080 @ 60fps)
 * Demonstrates:
 *  - Act 1 (0.0 - 4.0s): "Tidal" flowing HDR bokeh ribbon with silky zero-stipple 100px circular bokeh discs
 *  - Act 2 (4.0 - 7.0s): "Orbital" razor-crisp 6-blade hexagonal cinema bokeh + foreground hexagon bleed
 *  - Act 3 (7.0 - 10.0s): "@pxlpshr" sharp hero centerpiece surrounded by out-of-focus 3D TelemetryConsole3D HUDs
 */
import {
  BokehField3D,
  HtmlSurface,
  Stage,
  createTelemetryCluster,
  spatialGlassLook,
} from 'bebou-motion';

export default function showcaseCinematicBokeh(stage: Stage) {
  stage.background.setInitial('#030407');
  stage.look = spatialGlassLook({
    bloomIntensity: 0.14,
    bloomThreshold: 1.15,
    bloomRadius: 0.75,
    edgeChromatic: 0.05,
    rimSpecular: 0,
  });

  stage.camera.fov.setInitial(40);
  stage.camera.z.setInitial(980);
  stage.camera.focusDistance.setInitial(980);
  stage.camera.aperture.setInitial(2.6);
  stage.camera.setBokeh({
    blades: 6,
    bladeCurvature: 1.0,
    rotation: 15,
    anamorphic: 1.0,
    catsEye: 0.35,
    rim: 0.28,
    highlightGain: 1.9,
    highlightThreshold: 0.5,
    chromatic: 0.22,
    maxRadius: 112,
    scale: 1.65,
  });

  // Act 1: Tidal flowing bokeh ribbon (0 - 4s)
  const tidal = new BokehField3D({
    id: 'tidal-field',
    layout: 'tidal',
    slices: 10,
    pointsPerSlice: 22,
    zMin: -540,
    zMax: 340,
    emissive: 4.5,
    speed: 1.15,
  });

  // Act 2: Orbital crisp 6-blade hexagonal bokeh constellation + razor-sharp centerpiece (4 - 7s)
  const orbital = new BokehField3D({
    id: 'orbital-field',
    layout: 'orbital',
    slices: 8,
    pointsPerSlice: 14,
    zMin: -560,
    zMax: 240,
    emissive: 4.8,
    speed: 0.8,
    seed: 19,
    visible: false,
    opacity: 0,
  });

  const heroOrbital = new HtmlSurface({
    id: 'hero-orbital',
    width: 680,
    height: 240,
    x: 0,
    y: 0,
    z: 0,
    visible: false,
    opacity: 0,
    renderOrder: 15,
    html: `<div class="card"><span>ANALYTICAL 6-BLADE IRIS · ZERO STIPPLE</span><h1>Cinematic DoF</h1></div>`,
    css: `.card{width:100%;height:100%;background:rgba(8,10,16,0.90);border:1.5px solid rgba(125,211,252,0.34);border-radius:26px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;font-family:-apple-system,Inter,sans-serif;color:#F8FAFC}span{font:700 17px ui-monospace,monospace;letter-spacing:.14em;color:#38BDF8}h1{margin:0;font-size:62px;letter-spacing:-.03em}`,
  });

  // Act 3: @pxlpshr out-of-focus 3D telemetry HUD consoles framing a sharp shader core (7 - 10s)
  const hudCluster = createTelemetryCluster({
    id: 'hud-cluster',
    preset: 'shader',
    accentColor: '#EF4444',
    count: 6,
    backZ: -440,
    frontZ: 280,
    includeForeground: true,
    opacity: 0.92,
  });
  hudCluster.group.visible.setInitial(false);
  hudCluster.group.opacity.setInitial(0);

  const heroHud = new HtmlSurface({
    id: 'hero-hud',
    width: 720,
    height: 260,
    x: 0,
    y: 0,
    z: 0,
    visible: false,
    opacity: 0,
    renderOrder: 15,
    html: `<div class="card"><span>3D TELEMETRY CLUSTER · WEBGPU</span><h1>Depth Layers</h1><p>Real foreground &amp; background parallax DoF</p></div>`,
    css: `.card{width:100%;height:100%;background:rgba(7,8,12,0.92);border:1.5px solid rgba(239,68,68,0.42);border-radius:24px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;font-family:-apple-system,Inter,sans-serif;color:#F8FAFC}span{font:700 16px ui-monospace,monospace;letter-spacing:.15em;color:#EF4444}h1{margin:0;font-size:58px;letter-spacing:-.03em}p{margin:0;font-size:21px;color:#94A3B8}`,
  });

  stage.add(tidal, orbital, heroOrbital, hudCluster.group, heroHud);

  stage.act(({ at, all }) => [
    // Act 1: Smooth rack-focus sweep through the Tidal bokeh ribbon
    at(0.0, all(
      stage.camera.focusDistance.fromTo(680, 1280, { duration: 3.9, ease: 'easeInOutSine' }),
      stage.camera.x.fromTo(-80, 80, { duration: 3.9, ease: 'easeInOutSine' }),
    )),

    // Act 2: Switch to razor-crisp 6-blade hexagonal bokeh (Orbital)
    at(4.0, all(
      tidal.visible.to(false, { duration: 0 }),
      orbital.visible.to(true, { duration: 0 }),
      orbital.opacity.to(1, { duration: 0 }),
      heroOrbital.visible.to(true, { duration: 0 }),
      heroOrbital.opacity.to(1, { duration: 0 }),
      stage.camera.bokehCurvature.to(0.06, { duration: 0 }),
      stage.camera.x.to(-90, { duration: 0 }),
      stage.camera.focusDistance.to(980, { duration: 0 }),
    )),
    at(4.02, all(
      stage.camera.x.to(90, { duration: 2.9, ease: 'easeInOutSine' }),
    )),
    at(5.35, stage.camera.focusDistance.fromTo(980, 1240, { duration: 1.55, ease: 'easeInOutCubic' })),

    // Act 3: @pxlpshr out-of-focus 3D HUD consoles
    at(7.0, all(
      orbital.visible.to(false, { duration: 0 }),
      heroOrbital.visible.to(false, { duration: 0 }),
      hudCluster.group.visible.to(true, { duration: 0 }),
      hudCluster.group.opacity.to(1, { duration: 0 }),
      heroHud.visible.to(true, { duration: 0 }),
      heroHud.opacity.to(1, { duration: 0 }),
      stage.camera.x.to(-180, { duration: 0 }),
      stage.camera.y.to(55, { duration: 0 }),
      stage.camera.focusDistance.to(980, { duration: 0 }),
      stage.camera.aperture.to(1.85, { duration: 0 }),
      stage.camera.bokehCurvature.to(0.32, { duration: 0 }),
    )),
    at(7.0, all(
      stage.camera.x.to(180, { duration: 3.0, ease: 'linear' }),
      stage.camera.y.to(-45, { duration: 3.0, ease: 'linear' }),
    )),
  ]);
}
