import {
  CodeStream,
  Cursor3D,
  Group3D,
  HtmlSurface,
  LightRibbon3D,
  LiquidGlass3D,
  Node3D,
  spatialGlassLook,
  spring,
  Stage,
} from '../src/index.js';

const SANS = '-apple-system, BlinkMacSystemFont, "SF Pro Display", "Inter", sans-serif';
const MONO = 'ui-monospace, "SF Mono", Menlo, Monaco, Consolas, monospace';

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const cr = Math.max(0, Math.min(r, w * 0.5, h * 0.5));
  ctx.beginPath();
  ctx.moveTo(x + cr, y);
  ctx.arcTo(x + w, y, x + w, y + h, cr);
  ctx.arcTo(x + w, y + h, x, y + h, cr);
  ctx.arcTo(x, y + h, x, y, cr);
  ctx.arcTo(x, y, x + w, y, cr);
  ctx.closePath();
}

function drawTrackedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  cx: number,
  y: number,
  tracking: number
) {
  const chars = [...text];
  const widths = chars.map((ch) => ctx.measureText(ch).width);
  const total = widths.reduce((a, b) => a + b, 0) + Math.max(0, chars.length - 1) * tracking;
  let x = cx - total * 0.5;
  ctx.textAlign = 'left';
  for (let i = 0; i < chars.length; i++) {
    ctx.fillText(chars[i], x, y);
    x += widths[i] + tracking;
  }
}

function drawSelectionBox(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  color: string,
  pillLabel: string,
  pillBelow: boolean,
  alpha: number
) {
  if (alpha <= 0.01) return;
  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha));

  // Soft tint fill + crisp 2px vector outline
  ctx.fillStyle = color === '#EC4899' ? 'rgba(236, 72, 153, 0.07)' : 'rgba(34, 197, 94, 0.07)';
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.2;
  ctx.strokeRect(x, y, w, h);

  // 8px corner handle squares (white core + colored stroke)
  const hs = 9;
  const corners: Array<[number, number]> = [
    [x, y],
    [x + w, y],
    [x, y + h],
    [x + w, y + h],
  ];
  for (const [cx, cy] of corners) {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(cx - hs * 0.5, cy - hs * 0.5, hs, hs);
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.strokeRect(cx - hs * 0.5, cy - hs * 0.5, hs, hs);
  }

  // Crisp dimension badge pill
  ctx.font = `700 13px ${MONO}`;
  const tw = ctx.measureText(pillLabel).width;
  const pw = tw + 20;
  const ph = 24;
  const px = pillBelow ? x + w - pw : x;
  const py = pillBelow ? y + h + 10 : y - ph - 10;
  drawRoundedRect(ctx, px, py, pw, ph, 6);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.fillStyle = '#040814';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(pillLabel, px + pw * 0.5, py + ph * 0.5 + 0.5);

  ctx.restore();
}

/**
 * Macro-to-3D-Void Launch Film for bebou-motion v2 (23.23s, 48 beats @ 124 BPM).
 * Self-contained 120 Hz WebGPU showcase (zero external video assets required).
 */
export default function showcaseMacroLaunch(stage: Stage) {
  const beat = stage.beats(124);
  stage.background.setInitial('#000000');
  stage.look = spatialGlassLook({
    bloomIntensity: 0.34,
    bloomThreshold: 0.9,
    bloomRadius: 0.85,
    edgeChromatic: 0.04,
    rimSpecular: 0,
  });

  // ---------------------------------------------------------------------------
  // Oversized analytical LightRibbon3D (4400x2500) so quad borders NEVER show
  // as a rectangular seam against pure #000000 pitch black from any camera z.
  // ---------------------------------------------------------------------------
  const silkRibbon = new LightRibbon3D({
    id: 'cobalt-silk-ribbon',
    mode: 'silk',
    primaryColor: '#1D4ED8',
    secondaryColor: '#02081C',
    accentColor: '#60A5FA',
    width: 4400,
    height: 2500,
    z: -320,
    intensity: 0.72,
    spread: 0.84,
    twist: 1.08,
    speed: 0.72,
    opacity: 1,
    castShadow: false,
  });

  // ---------------------------------------------------------------------------
  // ACT 1 (Beats 0..4, 0.00..1.94s): Silky Cobalt Ribbon -> Geometric Emblem
  // ---------------------------------------------------------------------------
  const emblem = new Node3D({
    id: 'act1-emblem',
    x: 0,
    y: 0,
    z: 24,
    width: 960,
    height: 440,
    dpr: 2,
    scale: 0.9,
    opacity: 0.12,
    castShadow: false,
  });
  emblem.getDirtyHash = () => 'act1-emblem-v2';
  emblem.renderSurface = (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    const cx = w * 0.5;

    // Soft elliptical obsidian contrast feather so white lockup stays crisp over silky cobalt
    ctx.save();
    ctx.translate(cx, h * 0.54);
    ctx.scale(1, 0.55);
    const feather = ctx.createRadialGradient(0, 0, 30, 0, 0, 340);
    feather.addColorStop(0, 'rgba(2, 6, 20, 0.72)');
    feather.addColorStop(0.6, 'rgba(2, 6, 20, 0.34)');
    feather.addColorStop(1, 'rgba(2, 6, 20, 0)');
    ctx.fillStyle = feather;
    ctx.fillRect(-360, -360, 720, 720);
    ctx.restore();

    // Clapper / M geometric obsidian badge with glowing electric-cobalt top edge
    const bw = 132;
    const bh = 132;
    const bx = cx - bw * 0.5;
    const by = 52;

    // Subtle cobalt ambient halo behind badge
    const halo = ctx.createRadialGradient(cx, by + bh * 0.5, 18, cx, by + bh * 0.5, 148);
    halo.addColorStop(0, 'rgba(59, 130, 246, 0.34)');
    halo.addColorStop(0.55, 'rgba(29, 78, 216, 0.12)');
    halo.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = halo;
    ctx.fillRect(cx - 160, by - 40, 320, 220);

    drawRoundedRect(ctx, bx, by, bw, bh, 30);
    const bodyGrad = ctx.createLinearGradient(bx, by, bx, by + bh);
    bodyGrad.addColorStop(0, '#0C1A3D');
    bodyGrad.addColorStop(0.45, '#060C1D');
    bodyGrad.addColorStop(1, '#030610');
    ctx.fillStyle = bodyGrad;
    ctx.fill();

    // Crisp cobalt rim + specular top highlight
    const rimGrad = ctx.createLinearGradient(bx, by, bx, by + bh);
    rimGrad.addColorStop(0, '#93C5FD');
    rimGrad.addColorStop(0.28, '#3B82F6');
    rimGrad.addColorStop(1, 'rgba(29, 78, 216, 0.45)');
    ctx.strokeStyle = rimGrad;
    ctx.lineWidth = 2.5;
    ctx.stroke();

    // Top clapper stripe bar
    ctx.save();
    drawRoundedRect(ctx, bx + 2, by + 2, bw - 4, 28, 26);
    ctx.clip();
    ctx.fillStyle = 'rgba(59, 130, 246, 0.22)';
    ctx.fillRect(bx, by, bw, 30);
    ctx.strokeStyle = 'rgba(147, 197, 253, 0.7)';
    ctx.lineWidth = 4;
    for (let sx = bx + 16; sx < bx + bw; sx += 26) {
      ctx.beginPath();
      ctx.moveTo(sx, by + 28);
      ctx.lineTo(sx + 12, by + 2);
      ctx.stroke();
    }
    ctx.restore();

    // Crisp geometric M mark in pure white
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 10;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(cx - 32, by + 102);
    ctx.lineTo(cx - 32, by + 56);
    ctx.lineTo(cx, by + 84);
    ctx.lineTo(cx + 32, by + 56);
    ctx.lineTo(cx + 32, by + 102);
    ctx.stroke();

    // Small glowing cobalt dot accent at the apex valley
    ctx.fillStyle = '#60A5FA';
    ctx.beginPath();
    ctx.arc(cx, by + 53, 4.5, 0, Math.PI * 2);
    ctx.fill();

    // Tracked crisp wordmark
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `800 44px ${SANS}`;
    ctx.textBaseline = 'middle';
    drawTrackedText(ctx, 'BEBOU MOTION V2', cx, 248, 7);

    // Subtle secondary spec line
    ctx.fillStyle = '#93C5FD';
    ctx.font = `600 18px ${MONO}`;
    drawTrackedText(ctx, 'TYPESCRIPT  ·  WEBGPU  ·  120 HZ', cx, 302, 3.5);
  };

  // ---------------------------------------------------------------------------
  // ACT 2 (Beats 4..8, 1.94..3.87s): Extreme 220% Macro UI Controls
  // ---------------------------------------------------------------------------
  const macroToolbar = new HtmlSurface({
    id: 'act2-macro-toolbar',
    width: 960,
    height: 224,
    dpr: 4, // 3840x896 tack-sharp bitmap even at tight 220% macro zoom
    x: 0,
    y: 0,
    z: 0,
    rotX: 10,
    rotY: -14,
    opacity: 0,
    castShadow: false,
    html: `
      <div class="bar">
        <div class="top-rim"></div>
        <div class="row row-top">
          <div class="left-group">
            <span class="dot"></span>
            <span class="file">scene.ts</span>
            <span class="meta">Live · 1.1 ms</span>
          </div>
          <div class="right-group">
            <span class="fps">WebGPU · 120 fps</span>
            <span class="cta">Export 1080P</span>
          </div>
        </div>
        <div class="divider"></div>
        <div class="row row-bot">
          <span class="lbl">LOOK OVERRIDE</span>
          <div class="pills">
            <span class="pill active">Spatial Glass</span>
            <span class="pill">Dither</span>
            <span class="pill">Pixel CRT</span>
            <span class="pill">Edge-ASCII</span>
          </div>
        </div>
      </div>
    `,
    css: `
      * { box-sizing: border-box; margin: 0; padding: 0; }
      .bar {
        position: relative;
        width: 960px;
        height: 224px;
        border-radius: 28px;
        background: linear-gradient(180deg, #0B152E 0%, #050914 48%, #03060E 100%);
        border: 1.5px solid rgba(59, 130, 246, 0.55);
        box-shadow: inset 0 1px 0 rgba(147, 197, 253, 0.85), inset 0 14px 36px rgba(37, 99, 235, 0.24);
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        padding: 30px 36px;
        font-family: ${SANS};
        overflow: hidden;
      }
      .top-rim {
        position: absolute;
        top: 0; left: 48px; right: 48px; height: 2px;
        background: linear-gradient(90deg, rgba(59,130,246,0), #60A5FA 28%, #DBEAFE 50%, #60A5FA 72%, rgba(59,130,246,0));
      }
      .row { display: flex; align-items: center; justify-content: space-between; gap: 20px; }
      .left-group, .right-group, .pills { display: flex; align-items: center; gap: 14px; }
      .dot {
        width: 12px; height: 12px; border-radius: 99px;
        background: #60A5FA;
        box-shadow: 0 0 12px #3B82F6;
      }
      .file { color: #FFFFFF; font-size: 28px; font-weight: 700; letter-spacing: -0.02em; font-family: ${MONO}; }
      .meta {
        color: #93C5FD; font-size: 18px; font-weight: 600; font-family: ${MONO};
        padding: 6px 14px; border-radius: 99px;
        background: rgba(29, 78, 216, 0.28);
        border: 1px solid rgba(96, 165, 250, 0.45);
      }
      .fps { color: #CBD5E1; font-size: 17px; font-weight: 600; font-family: ${MONO}; }
      .cta {
        color: #FFFFFF; font-size: 20px; font-weight: 700;
        padding: 12px 24px; border-radius: 14px;
        background: linear-gradient(180deg, #2563EB 0%, #1D4ED8 100%);
        border: 1px solid #93C5FD;
        box-shadow: inset 0 1px 0 rgba(255,255,255,0.4);
      }
      .divider { height: 1px; background: rgba(59, 130, 246, 0.22); }
      .lbl { color: #64748B; font-size: 14px; font-weight: 700; letter-spacing: 0.14em; font-family: ${MONO}; }
      .pill {
        color: #94A3B8; font-size: 19px; font-weight: 600;
        padding: 10px 20px; border-radius: 12px;
        background: rgba(15, 23, 42, 0.85);
        border: 1px solid rgba(51, 65, 85, 0.75);
      }
      .pill.active {
        color: #FFFFFF;
        background: linear-gradient(180deg, rgba(37, 99, 235, 0.55) 0%, rgba(29, 78, 216, 0.35) 100%);
        border: 1.5px solid #93C5FD;
        box-shadow: inset 0 1px 0 rgba(219, 234, 254, 0.7);
      }
    `,
  });

  // ---------------------------------------------------------------------------
  // ACT 3 (Beats 8..14, 3.87..6.77s): Glowing Artboard + Cursor3D + CodeStream
  // ---------------------------------------------------------------------------
  const artboardRig = new Group3D({
    id: 'act3-artboard-rig',
    x: 0,
    y: 0,
    z: 0,
    rotY: -7,
    rotX: 3,
    opacity: 0,
  });

  const clickTime = beat.at(9.6);
  const artboardChrome = new HtmlSurface({
    id: 'act3-artboard-chrome',
    width: 1120,
    height: 600,
    dpr: 2,
    z: 0,
    castShadow: false,
    html: (t) => {
      const active = t >= clickTime;
      return `
        <div class="board ${active ? 'ignited' : ''}">
          <div class="rim-top"></div>
          <div class="head">
            <div class="head-l">
              <span class="dots"><i></i><i></i><i></i></span>
              <span class="title">scene.ts</span>
              <span class="dim">1920 × 1080 · 120 Hz</span>
            </div>
            <div class="head-r">
              <span class="chip ${active ? '' : 'on'}">Clean HDR</span>
              <span class="chip ${active ? 'on cobalt' : ''}">Spatial Glass</span>
              <span class="chip">Dither</span>
            </div>
          </div>
          <div class="body">
            <div class="pane pane-code">
              <div class="pane-lbl">TYPESCRIPT SCENE GRAPH</div>
            </div>
            <div class="pane pane-preview ${active ? 'lit' : ''}">
              <div class="pane-lbl">${active ? 'LIVE WEBGPU · SPATIAL GLASS' : 'PREVIEW · STANDBY'}</div>
              <div class="orb-glow"></div>
              <div class="grid-lines"></div>
              <div class="preview-foot">
                <span>${active ? 'bloom 0.44 · ior 1.54' : 'Click a Look to ignite'}</span>
                <span class="badge">${active ? '0.8 ms GPU' : 'READY'}</span>
              </div>
            </div>
          </div>
        </div>
      `;
    },
    css: `
      * { box-sizing: border-box; margin: 0; padding: 0; }
      .board {
        position: relative; width: 1120px; height: 600px; border-radius: 22px;
        background: #050814;
        border: 1.5px solid rgba(59, 130, 246, 0.48);
        box-shadow: inset 0 1px 0 rgba(147, 197, 253, 0.72);
        display: flex; flex-direction: column; overflow: hidden;
        font-family: ${SANS};
      }
      .board.ignited {
        border-color: rgba(96, 165, 250, 0.85);
        box-shadow: inset 0 1px 0 #DBEAFE, inset 0 0 42px rgba(29, 78, 216, 0.25);
      }
      .rim-top {
        position: absolute; top: 0; left: 80px; right: 80px; height: 2px;
        background: linear-gradient(90deg, transparent, #3B82F6 25%, #BFDBFE 50%, #3B82F6 75%, transparent);
      }
      .head {
        height: 58px; padding: 0 22px;
        border-bottom: 1px solid rgba(59, 130, 246, 0.22);
        background: rgba(8, 15, 36, 0.9);
        display: flex; align-items: center; justify-content: space-between;
      }
      .head-l, .head-r { display: flex; align-items: center; gap: 12px; }
      .dots { display: flex; gap: 7px; margin-right: 6px; }
      .dots i { width: 10px; height: 10px; border-radius: 99px; background: rgba(148, 163, 184, 0.35); display: block; }
      .title { color: #FFFFFF; font-family: ${MONO}; font-size: 16px; font-weight: 700; }
      .dim { color: #64748B; font-family: ${MONO}; font-size: 13px; }
      .chip {
        color: #94A3B8; font-size: 13px; font-weight: 600;
        padding: 6px 14px; border-radius: 9px;
        background: rgba(15, 23, 42, 0.85);
        border: 1px solid rgba(51, 65, 85, 0.75);
      }
      .chip.on { color: #FFFFFF; border-color: rgba(148, 163, 184, 0.75); }
      .chip.cobalt {
        background: linear-gradient(180deg, #2563EB 0%, #1D4ED8 100%);
        border-color: #93C5FD;
        box-shadow: 0 0 18px rgba(59, 130, 246, 0.55);
      }
      .body { flex: 1; display: grid; grid-template-columns: 560px 1fr; gap: 18px; padding: 18px; }
      .pane {
        position: relative; border-radius: 14px;
        background: #070D1F;
        border: 1px solid rgba(59, 130, 246, 0.22);
        padding: 14px 16px; overflow: hidden;
      }
      .pane-lbl {
        color: #60A5FA; font-family: ${MONO}; font-size: 11px; font-weight: 700; letter-spacing: 0.12em;
      }
      .pane-preview {
        display: flex; flex-direction: column; justify-content: space-between;
        background: radial-gradient(circle at 50% 48%, rgba(29, 78, 216, 0.14), #040814 70%);
      }
      .pane-preview.lit {
        border-color: rgba(96, 165, 250, 0.65);
        background: radial-gradient(circle at 50% 48%, rgba(59, 130, 246, 0.34), rgba(13, 37, 105, 0.32) 45%, #040814 78%);
      }
      .grid-lines {
        position: absolute; inset: 40px 16px 46px 16px;
        background-image:
          linear-gradient(rgba(59, 130, 246, 0.08) 1px, transparent 1px),
          linear-gradient(90deg, rgba(59, 130, 246, 0.08) 1px, transparent 1px);
        background-size: 32px 32px;
        border-radius: 10px;
      }
      .preview-foot {
        position: relative; z-index: 2;
        display: flex; align-items: center; justify-content: space-between;
        color: #94A3B8; font-family: ${MONO}; font-size: 12px;
      }
      .badge {
        color: #93C5FD; padding: 3px 9px; border-radius: 99px;
        background: rgba(29, 78, 216, 0.32); border: 1px solid rgba(96, 165, 250, 0.4);
      }
    `,
  });

  const codeStream = new CodeStream({
    id: 'act3-code-stream',
    code: [
      'export default function launch(stage: Stage) {',
      '  const beat = stage.beats(124);',
      '  stage.look = spatialGlassLook({',
      '    bloomIntensity: 0.44,',
      '    edgeChromatic: 0.05,',
      '  });',
      '',
      '  const slab = new LiquidGlass3D({',
      '    material: "obsidianGlass",',
      '    title: "Spatial Glass",',
      '    ior: 1.54,',
      '    depth: 72,',
      '  });',
      '',
      '  stage.add(slab);',
      '}',
    ].join('\n'),
    language: 'ts',
    theme: 'dark',
    width: 534,
    height: 438,
    x: -260,
    y: -46,
    z: 8,
    fontSize: 15,
    lineHeight: 1.62,
    padding: 18,
    lineNumbers: true,
    progress: 0.28,
    radius: 10,
    castShadow: false,
  });

  const previewSlab = new LiquidGlass3D({
    id: 'act3-preview-slab',
    material: 'obsidianGlass',
    kicker: 'BEBOU MOTION V2',
    title: '120 Hz',
    subtitle: 'Raymarched Liquid Glass',
    accent: '#60A5FA',
    tint: '#1D4ED8',
    width: 344,
    height: 280,
    depth: 64,
    bevel: 18,
    ior: 1.54,
    dispersion: 0.42,
    frost: 0.22,
    x: 284,
    y: -26,
    z: 48,
    rotY: -22,
    rotX: 10,
    opacity: 0,
    castShadow: false,
  });

  const artboardCursor = new Cursor3D({
    id: 'act3-cursor',
    color: '#0B1224',
    outlineColor: '#FFFFFF',
    rippleColor: '#60A5FA',
    x: -40,
    y: -120,
    z: 64,
    opacity: 0,
  });

  artboardRig.add(artboardChrome, codeStream, previewSlab);

  // ---------------------------------------------------------------------------
  // ACT 4 (Beats 14..20, 6.77..9.68s): Oversized Electric-Cobalt Prompt Pill
  // ---------------------------------------------------------------------------
  const promptText = 'Orbit camera. Export 4K60.';
  const promptStart = beat.at(14.1);
  const promptTypeDur = 0.72;
  const promptPulseStart = beat.at(19.15);

  const promptPill = new Node3D({
    id: 'act4-prompt-pill',
    x: 0,
    y: 20,
    z: 24,
    width: 1120,
    height: 260,
    dpr: 3,
    opacity: 0,
    castShadow: false,
  });
  promptPill.getDirtyHash = (t) => {
    const chars = Math.max(
      0,
      Math.min(promptText.length, Math.floor(((t - promptStart) / promptTypeDur) * promptText.length))
    );
    const caret = t < promptStart + promptTypeDur ? 1 : Math.floor((t - promptStart) * 2.2) % 2;
    const pulse = t >= promptPulseStart ? 1 : 0;
    return `prompt2-${chars}-${caret}-${pulse}`;
  };
  promptPill.renderSurface = (ctx, w, h, t) => {
    ctx.clearRect(0, 0, w, h);
    const rw = 940;
    const rh = 132;
    const px = (w - rw) * 0.5;
    const py = (h - rh) * 0.5;
    const radius = rh * 0.5;
    const pulsed = t >= promptPulseStart;

    // Soft elliptical electric-cobalt ambient spill on pure #000000
    ctx.save();
    ctx.translate(w * 0.5, h * 0.5);
    ctx.scale(1, 0.24);
    const glow = ctx.createRadialGradient(0, 0, 60, 0, 0, 540);
    glow.addColorStop(0, pulsed ? 'rgba(59, 130, 246, 0.55)' : 'rgba(29, 78, 216, 0.42)');
    glow.addColorStop(0.55, 'rgba(29, 78, 216, 0.14)');
    glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(-560, -560, 1120, 1120);
    ctx.restore();

    // Electric-cobalt pill body gradient (#061437 -> #1D4ED8)
    drawRoundedRect(ctx, px, py, rw, rh, radius);
    const fillGrad = ctx.createLinearGradient(0, py, 0, py + rh);
    fillGrad.addColorStop(0, pulsed ? '#2563EB' : '#1E40AF');
    fillGrad.addColorStop(0.55, '#0F2A75');
    fillGrad.addColorStop(1, '#061437');
    ctx.fillStyle = fillGrad;
    ctx.fill();

    // Crisp specular top-rim highlight
    const borderGrad = ctx.createLinearGradient(0, py, 0, py + rh);
    borderGrad.addColorStop(0, pulsed ? '#DBEAFE' : '#93C5FD');
    borderGrad.addColorStop(0.35, '#60A5FA');
    borderGrad.addColorStop(1, 'rgba(37, 99, 235, 0.55)');
    ctx.strokeStyle = borderGrad;
    ctx.lineWidth = pulsed ? 3.0 : 2.2;
    ctx.stroke();

    // Inner luminous top hairline
    ctx.save();
    drawRoundedRect(ctx, px + 3, py + 3, rw - 6, rh - 6, radius - 3);
    ctx.clip();
    const topGlow = ctx.createLinearGradient(0, py, 0, py + 34);
    topGlow.addColorStop(0, 'rgba(147, 197, 253, 0.34)');
    topGlow.addColorStop(1, 'rgba(147, 197, 253, 0)');
    ctx.fillStyle = topGlow;
    ctx.fillRect(px, py, rw, 34);
    ctx.restore();

    // Left cobalt spark glyph circle
    const gx = px + 56;
    const gy = h * 0.5;
    ctx.fillStyle = 'rgba(147, 197, 253, 0.22)';
    ctx.beginPath();
    ctx.arc(gx, gy, 24, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#93C5FD';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Minimal 4-point spark star
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.moveTo(gx, gy - 11);
    ctx.quadraticCurveTo(gx, gy, gx + 11, gy);
    ctx.quadraticCurveTo(gx, gy, gx, gy + 11);
    ctx.quadraticCurveTo(gx, gy, gx - 11, gy);
    ctx.quadraticCurveTo(gx, gy, gx, gy - 11);
    ctx.closePath();
    ctx.fill();

    // Typed headline text + crisp caret
    const chars = Math.max(
      0,
      Math.min(promptText.length, Math.floor(((t - promptStart) / promptTypeDur) * promptText.length))
    );
    const shown = promptText.slice(0, chars);
    ctx.font = `700 42px ${SANS}`;
    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const textX = px + 104;
    ctx.fillText(shown, textX, gy + 1);

    const caretVisible = t < promptStart + promptTypeDur || Math.floor((t - promptStart) * 2.2) % 2 === 0;
    if (caretVisible && !pulsed) {
      const tw = ctx.measureText(shown).width;
      ctx.fillStyle = '#93C5FD';
      ctx.fillRect(textX + tw + 5, gy - 22, 3.5, 44);
    }

    // Right-side ⌘↵ submit keycap pill (crisp cobalt glow on pulse, zero white bloom blowout)
    const kw = 94;
    const kh = 54;
    const kx = px + rw - kw - 34;
    const ky = gy - kh * 0.5;
    drawRoundedRect(ctx, kx, ky, kw, kh, 16);
    ctx.fillStyle = pulsed ? '#2563EB' : 'rgba(5, 13, 34, 0.72)';
    ctx.fill();
    ctx.strokeStyle = pulsed ? '#DBEAFE' : 'rgba(147, 197, 253, 0.65)';
    ctx.lineWidth = pulsed ? 2.6 : 1.8;
    ctx.stroke();

    ctx.fillStyle = '#FFFFFF';
    ctx.font = `700 24px ${MONO}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('⌘↵', kx + kw * 0.5, ky + kh * 0.5 + 1);
  };

  const promptCursor = new Cursor3D({
    id: 'act4-cursor',
    color: '#0B1224',
    outlineColor: '#FFFFFF',
    rippleColor: '#60A5FA',
    x: 60,
    y: -112,
    z: 56,
    opacity: 0,
  });

  // ---------------------------------------------------------------------------
  // ACT 5 (Beats 20..28, 9.68..13.55s): Self-contained 3-Column Dark Studio Proof
  // ---------------------------------------------------------------------------
  const studioRig = new Group3D({
    id: 'act5-studio-rig',
    x: 0,
    y: 18,
    z: 0,
    rotY: 5,
    rotX: 2,
    opacity: 0,
  });

  const studioLookFlipTime = beat.at(24.0);
  const studioWorkbench = new HtmlSurface({
    id: 'act5-studio-workbench',
    width: 1128,
    height: 635,
    dpr: 2,
    z: 0,
    castShadow: false,
    html: (t) => {
      const glassOn = t >= studioLookFlipTime;
      return `
        <div class="ws">
          <div class="top">
            <div class="brand"><span class="logo">M</span><strong>Motion</strong><span class="lnk">Docs</span><span class="lnk">bebou.app</span></div>
            <div class="top-r"><span class="pill-sm">Code</span><span class="pill-sm">FPS HUD</span><span class="pill-cta">Export 1080P</span><span class="pill-sm on">Inspector</span></div>
          </div>
          <div class="cols">
            <div class="col-l">
              <div class="phead"><strong>scene.ts</strong><span class="ok">Live · 1.1 ms</span></div>
              <pre class="code"><span class="kw">export default function</span>(stage: Stage) {
  stage.look = <span class="fn">spatialGlassLook</span>({
    bloomIntensity: <span class="num">0.44</span>,
    edgeChromatic: <span class="num">0.05</span>,
  });

  <span class="kw">const</span> slab = <span class="kw">new</span> <span class="ty">LiquidGlass3D</span>({
    material: <span class="str">"obsidianGlass"</span>,
    title: <span class="str">"0 KB &lt;video&gt;"</span>,
    ior: <span class="num">1.54</span>, depth: <span class="num">72</span>,
  });
  stage.<span class="fn">add</span>(slab);
}</pre>
              <div class="tpl-head">TEMPLATES (9)</div>
              <div class="tpl-grid">
                <div class="tpl">Don't Blink 3D</div>
                <div class="tpl active">Spatial Glass + 3D</div>
                <div class="tpl">Audio-Reactive Orb</div>
                <div class="tpl">Dither Peel</div>
              </div>
            </div>
            <div class="col-c">
              <div class="stage-box">
                <div class="stage-grid"></div>
              </div>
              <div class="dock">
                <div class="scrub"><div class="scrub-fill" style="width:${glassOn ? '68%' : '36%'}"></div></div>
                <div class="dock-row">
                  <span>Pause · 0.0s · ${glassOn ? 'Override · Spatial Glass' : 'Override · Cobalt HDR'}</span>
                  <span class="gpu-ok">WebGPU · 120 fps</span>
                </div>
              </div>
            </div>
            <div class="col-r">
              <div class="phead"><strong>Inspector</strong></div>
              <div class="sec-t">LOOK OVERRIDE</div>
              <div class="chips">
                <span class="ch">Scene Default</span>
                <span class="ch ${glassOn ? 'ch-on' : ''}">Spatial Glass</span>
                <span class="ch ${!glassOn ? 'ch-on' : ''}">Cobalt HDR</span>
                <span class="ch">Dither</span>
                <span class="ch">Edge-ASCII</span>
                <span class="ch">Pixel CRT</span>
              </div>
              <div class="sec-t" style="margin-top:14px">LIVE HANDLES (3)</div>
              <div class="hrow"><code>slab</code><span class="hbtn">rotY +25°</span><span class="hbtn">Pop +Z</span></div>
              <div class="hrow"><code>rig</code><span class="hbtn">rotY +25°</span><span class="hbtn">Pop +Z</span></div>
              <div class="sec-t" style="margin-top:14px">EXPORT MP4 · 1920×1080</div>
              <div class="exp-btn">Export 1080P · 60 fps MP4</div>
            </div>
          </div>
        </div>
      `;
    },
    css: `
      * { box-sizing: border-box; margin: 0; padding: 0; }
      .ws {
        width: 1128px; height: 635px; border-radius: 16px;
        background: #060913;
        border: 1.5px solid rgba(59, 130, 246, 0.55);
        box-shadow: inset 0 1px 0 rgba(147, 197, 253, 0.6);
        display: flex; flex-direction: column; overflow: hidden;
        color: #E2E8F0; font-family: ${SANS};
      }
      .top {
        height: 44px; padding: 0 16px; background: #0A0F1F;
        border-bottom: 1px solid rgba(59, 130, 246, 0.22);
        display: flex; align-items: center; justify-content: space-between;
      }
      .brand, .top-r { display: flex; align-items: center; gap: 10px; font-size: 13px; }
      .logo {
        width: 22px; height: 22px; border-radius: 6px;
        background: linear-gradient(135deg, #2563EB, #60A5FA);
        color: #FFF; font-weight: 800; font-size: 12px;
        display: flex; align-items: center; justify-content: center;
      }
      .lnk { color: #64748B; font-size: 12px; }
      .pill-sm { padding: 4px 10px; border-radius: 7px; background: #0F172A; border: 1px solid #1E293B; color: #94A3B8; font-size: 11px; font-weight: 600; }
      .pill-sm.on { color: #FFF; border-color: #3B82F6; }
      .pill-cta { padding: 4px 11px; border-radius: 7px; background: #1D4ED8; border: 1px solid #60A5FA; color: #FFF; font-size: 11px; font-weight: 700; }
      .cols { flex: 1; display: grid; grid-template-columns: 318px 1fr 244px; }
      .col-l, .col-r { background: #080D1B; padding: 12px; display: flex; flex-direction: column; gap: 8px; }
      .col-l { border-right: 1px solid rgba(59, 130, 246, 0.18); }
      .col-r { border-left: 1px solid rgba(59, 130, 246, 0.18); }
      .phead { display: flex; align-items: center; justify-content: space-between; font-size: 12px; color: #FFF; }
      .ok { color: #60A5FA; font-family: ${MONO}; font-size: 11px; }
      .code {
        flex: 1; background: #040711; border: 1px solid rgba(59, 130, 246, 0.16); border-radius: 10px;
        padding: 12px; font-family: ${MONO}; font-size: 11px; line-height: 1.55; color: #CBD5E1; white-space: pre;
      }
      .kw { color: #60A5FA; } .fn { color: #93C5FD; } .ty { color: #38BDF8; } .str { color: #A5F3FC; } .num { color: #FDE047; }
      .tpl-head, .sec-t { font-size: 10px; font-weight: 700; letter-spacing: 0.1em; color: #64748B; font-family: ${MONO}; }
      .tpl-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
      .tpl { padding: 7px 8px; border-radius: 8px; background: #0D1426; border: 1px solid #1E293B; font-size: 11px; color: #94A3B8; font-weight: 600; }
      .tpl.active { background: rgba(29, 78, 216, 0.32); border-color: #60A5FA; color: #FFFFFF; }
      .col-c { padding: 14px; display: flex; flex-direction: column; gap: 10px; background: #040710; }
      .stage-box {
        flex: 1; position: relative; border-radius: 12px; overflow: hidden;
        background: radial-gradient(circle at 50% 48%, rgba(29, 78, 216, 0.28), #03060E 72%);
        border: 1px solid rgba(59, 130, 246, 0.32);
      }
      .stage-grid {
        position: absolute; inset: 0;
        background-image: linear-gradient(rgba(59, 130, 246, 0.08) 1px, transparent 1px),
          linear-gradient(90deg, rgba(59, 130, 246, 0.08) 1px, transparent 1px);
        background-size: 28px 28px;
      }
      .dock { display: flex; flex-direction: column; gap: 6px; }
      .scrub { height: 5px; border-radius: 99px; background: #0F172A; overflow: hidden; }
      .scrub-fill { height: 100%; background: linear-gradient(90deg, #1D4ED8, #60A5FA); }
      .dock-row { display: flex; justify-content: space-between; font-family: ${MONO}; font-size: 11px; color: #94A3B8; }
      .gpu-ok { color: #4ADE80; font-weight: 700; }
      .chips { display: flex; flex-wrap: wrap; gap: 5px; }
      .ch { padding: 5px 8px; border-radius: 7px; background: #0F172A; border: 1px solid #1E293B; font-size: 10.5px; color: #94A3B8; font-weight: 600; }
      .ch-on { background: rgba(37, 99, 235, 0.42); border-color: #93C5FD; color: #FFFFFF; }
      .hrow { display: flex; align-items: center; gap: 6px; font-size: 11px; }
      .hrow code { color: #93C5FD; font-family: ${MONO}; width: 38px; }
      .hbtn { padding: 4px 7px; border-radius: 6px; background: #0F172A; border: 1px solid #1E293B; color: #CBD5E1; font-size: 10px; font-family: ${MONO}; }
      .exp-btn {
        margin-top: auto; padding: 10px; border-radius: 10px; text-align: center;
        background: linear-gradient(180deg, #2563EB, #1D4ED8); border: 1px solid #93C5FD;
        color: #FFFFFF; font-size: 12px; font-weight: 700;
      }
    `,
  });

  const studioLiveSlab = new LiquidGlass3D({
    id: 'act5-live-slab',
    material: 'obsidianGlass',
    kicker: 'BEBOU MOTION V2',
    title: '0 KB <video>',
    subtitle: 'Live 120 Hz WebGPU',
    accent: '#60A5FA',
    tint: '#1D4ED8',
    width: 390,
    height: 240,
    depth: 62,
    bevel: 18,
    ior: 1.54,
    dispersion: 0.44,
    frost: 0.22,
    x: 36,
    y: 4,
    z: 36,
    rotY: -18,
    rotX: 8,
    castShadow: false,
  });

  studioRig.add(studioWorkbench, studioLiveSlab);

  const studioCaption = new Node3D({
    id: 'act5-caption',
    x: 0,
    y: -328,
    z: 32,
    width: 440,
    height: 44,
    dpr: 2,
    opacity: 0,
    castShadow: false,
  });
  studioCaption.getDirtyHash = () => 'act5-caption-v1';
  studioCaption.renderSurface = (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    drawRoundedRect(ctx, 2, 2, w - 4, h - 4, 22);
    ctx.fillStyle = 'rgba(6, 13, 30, 0.92)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(96, 165, 250, 0.55)';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    ctx.fillStyle = '#60A5FA';
    ctx.beginPath();
    ctx.arc(28, h * 0.5, 5.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#E2E8F0';
    ctx.font = `600 18px ${MONO}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('motion.bebou.app · Live 120 Hz', w * 0.5 + 10, h * 0.5 + 0.5);
  };

  // ---------------------------------------------------------------------------
  // ACT 6 (Beats 28..37, 13.55..17.90s): 3D Black-Void Plane Flyover
  // ---------------------------------------------------------------------------
  const corridorRig = new Group3D({
    id: 'act6-corridor-rig',
    x: 0,
    y: -40,
    z: -160,
    opacity: 0,
  });

  const planeSpecs = [
    { id: 'p0', x: -390, y: -155, z: 140, title: '01 · STAGE GRAPH', code: 'stage.beats(124)\ncamera.flyTo({ z: 720 })' },
    { id: 'p1', x: 370, y: -185, z: -20, title: '02 · WGSL LOOKS', code: 'spatialGlassLook({\n  bloomIntensity: 0.44\n})' },
    { id: 'p2', x: -320, y: -200, z: -210, title: '03 · RAYMARCH SDF', code: 'new LiquidGlass3D({\n  ior: 1.54, depth: 84\n})' },
    { id: 'p3', x: 330, y: -165, z: -380, title: '04 · 120 HZ EMBED', code: 'mountBebouStage(el, scene)\n// 0 KB &lt;video&gt; tags' },
    { id: 'p4', x: -20, y: -230, z: -560, title: '05 · WEBCODECS MP4', code: 'exportStageToMp4(stage, {\n  fps: 60, quality: "4k"\n})' },
  ];

  const corridorPlanes = planeSpecs.map((sp) => {
    const plane = new HtmlSurface({
      id: `act6-plane-${sp.id}`,
      width: 520,
      height: 310,
      dpr: 2,
      x: sp.x,
      y: sp.y,
      z: sp.z,
      rotX: 48,
      rotY: -18,
      rotZ: 6,
      opacity: 0.72,
      castShadow: false,
      html: `
        <div class="pl">
          <div class="pl-top">${sp.title}</div>
          <pre class="pl-code">${sp.code}</pre>
          <div class="pl-bars"><span></span><span></span><span></span></div>
        </div>
      `,
      css: `
        * { box-sizing: border-box; margin: 0; padding: 0; }
        .pl {
          width: 520px; height: 310px; border-radius: 20px;
          background: linear-gradient(180deg, rgba(10, 22, 54, 0.92) 0%, rgba(4, 8, 20, 0.95) 100%);
          border: 1.8px solid rgba(59, 130, 246, 0.78);
          box-shadow: inset 0 1.5px 0 rgba(147, 197, 253, 0.85), inset 0 16px 36px rgba(29, 78, 216, 0.22);
          padding: 24px 28px; display: flex; flex-direction: column; justify-content: space-between;
          font-family: ${MONO};
        }
        .pl-top { color: #60A5FA; font-size: 13px; font-weight: 700; letter-spacing: 0.14em; }
        .pl-code { color: #CBD5E1; font-size: 19px; line-height: 1.55; white-space: pre; opacity: 0.86; }
        .pl-bars { display: flex; gap: 10px; }
        .pl-bars span { height: 6px; border-radius: 99px; background: rgba(59, 130, 246, 0.35); flex: 1; }
        .pl-bars span:first-child { background: #3B82F6; flex: 1.6; }
      `,
    });
    corridorRig.add(plane);
    return plane;
  });

  const makeAct6Headline = (id: string, kicker: string, headline: string) => {
    const node = new Node3D({
      id,
      x: 0,
      y: 44,
      z: 180,
      width: 1180,
      height: 240,
      dpr: 2,
      opacity: 0,
      castShadow: false,
    });
    node.getDirtyHash = () => `${id}-v2`;
    node.renderSurface = (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      const cx = w * 0.5;

      ctx.fillStyle = '#93C5FD';
      ctx.font = `700 17px ${MONO}`;
      ctx.textBaseline = 'middle';
      drawTrackedText(ctx, kicker, cx, 64, 4.5);

      ctx.fillStyle = '#FFFFFF';
      ctx.font = `800 84px ${SANS}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(headline, cx, 146);
    };
    return node;
  };

  const flyHeadline1 = makeAct6Headline('act6-h1', 'TYPESCRIPT SCENE GRAPH', 'Code to 3D video.');
  const flyHeadline2 = makeAct6Headline('act6-h2', 'LIVE WEBGPU EMBED', '120 Hz · 0 KB <video>');

  // ---------------------------------------------------------------------------
  // ACT 7 (Beats 37..42, 17.90..20.32s): Multi-Frame Canvas + Magenta/Emerald Handles
  // ---------------------------------------------------------------------------
  const canvasRig = new Group3D({
    id: 'act7-canvas-rig',
    x: 0,
    y: 0,
    z: 0,
    opacity: 0,
  });

  const surroundingFrames = [
    { id: 'f1', x: -695, y: 300, label: '01 · MACRO CHROME', sub: '3840 × 896 · 4x DPR' },
    { id: 'f2', x: 695, y: 300, label: '02 · LIVE CODESTREAM', sub: 'Spatial Glass · 124 BPM' },
    { id: 'f3', x: -695, y: -300, label: '03 · STUDIO 120 HZ', sub: 'WebGPU · 1.1 ms swap' },
    { id: 'f4', x: 695, y: -300, label: '04 · 3D VOID FLYOVER', sub: 'WebCodecs · 4K60 MP4' },
  ].map((fr) => {
    const node = new Node3D({
      id: `act7-${fr.id}`,
      x: fr.x,
      y: fr.y,
      z: -30,
      width: 420,
      height: 236,
      dpr: 2,
      opacity: 0.42,
      castShadow: false,
    });
    node.getDirtyHash = () => `act7-${fr.id}-v1`;
    node.renderSurface = (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      drawRoundedRect(ctx, 2, 2, w - 4, h - 4, 16);
      ctx.fillStyle = '#040814';
      ctx.fill();
      ctx.strokeStyle = 'rgba(59, 130, 246, 0.48)';
      ctx.lineWidth = 1.6;
      ctx.stroke();

      ctx.fillStyle = '#60A5FA';
      ctx.font = `700 13px ${MONO}`;
      ctx.textAlign = 'left';
      ctx.fillText(fr.label, 22, 34);

      ctx.fillStyle = 'rgba(148, 163, 184, 0.72)';
      ctx.font = `500 12px ${MONO}`;
      ctx.fillText(fr.sub, 22, 56);

      // Minimal wireframe bars inside dimmed artboard
      drawRoundedRect(ctx, 22, 82, w - 44, 72, 10);
      ctx.fillStyle = 'rgba(29, 78, 216, 0.14)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(59, 130, 246, 0.25)';
      ctx.lineWidth = 1;
      ctx.stroke();

      drawRoundedRect(ctx, 22, 170, 148, 12, 6);
      ctx.fillStyle = 'rgba(96, 165, 250, 0.25)';
      ctx.fill();
      drawRoundedRect(ctx, 22, 192, 220, 10, 5);
      ctx.fillStyle = 'rgba(148, 163, 184, 0.18)';
      ctx.fill();
    };
    canvasRig.add(node);
    return node;
  });

  const selDriver = new Node3D({ id: 'act7-sel-driver', x: 0, y: 0, opacity: 0 });
  const heroArtboard = new Node3D({
    id: 'act7-hero-artboard',
    x: 0,
    y: 0,
    z: 18,
    width: 820,
    height: 430,
    dpr: 2,
    castShadow: false,
  });
  heroArtboard.getDirtyHash = () => null;
  heroArtboard.renderSurface = (ctx, w, h, t) => {
    ctx.clearRect(0, 0, w, h);
    const magAlpha = selDriver.x.at(t);
    const emAlpha = selDriver.y.at(t);

    // Subtle canvas frame label above top-left
    ctx.fillStyle = '#60A5FA';
    ctx.font = `700 13px ${MONO}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText('Hero Frame · 1920 × 1080', 14, 22);

    // Main hero artboard card
    const ay = 34;
    const ah = h - 42;
    drawRoundedRect(ctx, 4, ay, w - 8, ah, 20);
    const bg = ctx.createLinearGradient(0, ay, 0, ay + ah);
    bg.addColorStop(0, '#071129');
    bg.addColorStop(1, '#040814');
    ctx.fillStyle = bg;
    ctx.fill();
    ctx.strokeStyle = 'rgba(59, 130, 246, 0.72)';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Subtle architectural dot grid inside hero frame
    ctx.fillStyle = 'rgba(96, 165, 250, 0.14)';
    for (let gx = 32; gx < w - 24; gx += 32) {
      for (let gy = ay + 28; gy < ay + ah - 20; gy += 32) {
        ctx.fillRect(gx, gy, 2, 2);
      }
    }

    // Crisp hero typography lockup
    const cx = w * 0.5;
    const line1Y = ay + ah * 0.37;
    const line2Y = ay + ah * 0.65;
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `800 68px ${SANS}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Design in code.', cx, line1Y);
    ctx.fillText('Ship 3D video.', cx, line2Y);

    // Live vector selection boxes snapping onto key lines (Magenta #EC4899 + Emerald #22C55E)
    const w1 = ctx.measureText('Design in code.').width + 36;
    const w2 = ctx.measureText('Ship 3D video.').width + 36;
    drawSelectionBox(ctx, cx - w1 * 0.5, line1Y - 42, w1, 82, '#EC4899', '548 × 82 · Heading', false, magAlpha);
    drawSelectionBox(ctx, cx - w2 * 0.5, line2Y - 42, w2, 82, '#22C55E', '512 × 82 · 120 Hz', true, emAlpha);
  };

  const canvasCursor = new Cursor3D({
    id: 'act7-cursor',
    color: '#0B1224',
    outlineColor: '#FFFFFF',
    rippleColor: '#22C55E',
    x: -180,
    y: 44,
    z: 64,
    opacity: 0,
  });

  canvasRig.add(heroArtboard);

  // ---------------------------------------------------------------------------
  // ACT 8 (Beats 42..48, 20.32..23.23s): "Made in Bebou Motion" Silky Ribbon Outro
  // ---------------------------------------------------------------------------
  const outroLockup = new Node3D({
    id: 'act8-outro-lockup',
    x: 0,
    y: 0,
    z: 28,
    width: 1120,
    height: 440,
    dpr: 2,
    opacity: 0,
    scale: 0.94,
    castShadow: false,
  });
  outroLockup.getDirtyHash = () => 'act8-outro-lockup-v2';
  outroLockup.renderSurface = (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    const cx = w * 0.5;

    // Soft elliptical obsidian feather for crisp contrast over silky cobalt ribbon
    ctx.save();
    ctx.translate(cx, h * 0.5);
    ctx.scale(1, 0.44);
    const feather = ctx.createRadialGradient(0, 0, 60, 0, 0, 480);
    feather.addColorStop(0, 'rgba(2, 6, 20, 0.72)');
    feather.addColorStop(0.6, 'rgba(2, 6, 20, 0.34)');
    feather.addColorStop(1, 'rgba(2, 6, 20, 0)');
    ctx.fillStyle = feather;
    ctx.fillRect(-500, -500, 1000, 1000);
    ctx.restore();

    ctx.fillStyle = '#93C5FD';
    ctx.font = `700 18px ${MONO}`;
    ctx.textBaseline = 'middle';
    drawTrackedText(ctx, 'MADE IN BEBOU MOTION', cx, 124, 5.5);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = `800 88px ${SANS}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('motion.bebou.app', cx, 224);

    ctx.fillStyle = '#CBD5E1';
    ctx.font = `500 28px ${SANS}`;
    ctx.fillText('Open source · MIT', cx, 314);
  };

  stage.add(
    silkRibbon,
    emblem,
    macroToolbar,
    artboardRig,
    artboardCursor,
    promptPill,
    promptCursor,
    studioRig,
    studioCaption,
    corridorRig,
    flyHeadline1,
    flyHeadline2,
    selDriver,
    canvasRig,
    canvasCursor,
    outroLockup
  );

  stage.camera.position.setInitial([0, 0, 960]);
  stage.camera.target.setInitial([0, 0, 0]);

  stage.act(({ all }) => [
    // =========================================================================
    // ACT 1 (Beats 0..4, 0.00..1.94s): Silky Cobalt Ribbon -> Emblem
    // =========================================================================
    beat.on(0, all(
      silkRibbon.phase.fromTo(0.2, 2.2, { duration: beat.dur(4.0), ease: 'linear' }),
      emblem.opacity.fromTo(0.12, 1, { duration: 0.35, ease: 'easeOutCubic' }),
      emblem.scale.fromTo(0.9, 1.0, { duration: 0.42, ease: spring.snappy }),
      stage.camera.flyTo({ x: 0, y: 0, z: 880, lookAt: [0, 0, 0] }, { duration: beat.dur(4.0), ease: 'easeInOutSine' }),
    )),

    // =========================================================================
    // ACT 2 (Beats 4..8, 1.94..3.87s): Extreme 220% Macro UI Controls
    // =========================================================================
    beat.on(4.0, all(
      emblem.opacity.to(0, { duration: 0 }),
      silkRibbon.opacity.to(0, { duration: 0 }),
      macroToolbar.opacity.to(1, { duration: 0 }),
      macroToolbar.rotY.fromTo(-14, -5, { duration: beat.dur(4.0), ease: 'easeInOutSine' }),
      macroToolbar.rotX.fromTo(11, 7, { duration: beat.dur(4.0), ease: 'easeInOutSine' }),
      stage.camera.flyTo({ x: -145, y: 10, z: 560, lookAt: [-125, 0, 0] }, { duration: 0 }),
    )),
    beat.on(4.02,
      stage.camera.flyTo({ x: 155, y: -6, z: 575, lookAt: [135, 0, 0] }, { duration: beat.dur(3.98), ease: 'easeInOutSine' })
    ),

    // =========================================================================
    // ACT 3 (Beats 8..14, 3.87..6.77s): Glowing Artboard + Cursor3D + CodeStream
    // =========================================================================
    beat.on(8.0, all(
      macroToolbar.opacity.to(0, { duration: 0 }),
      artboardRig.opacity.to(1, { duration: 0 }),
      artboardRig.rotY.fromTo(-7, 4, { duration: beat.dur(6.0), ease: 'easeInOutSine' }),
      artboardRig.rotX.fromTo(3, 0, { duration: beat.dur(6.0), ease: 'easeInOutSine' }),
      artboardCursor.opacity.to(1, { duration: 0.15 }),
      codeStream.progress.fromTo(0.28, 0.54, { duration: beat.dur(1.5), ease: 'linear' }),
      stage.camera.flyTo({ x: -95, y: 18, z: 790, lookAt: [-20, 0, 0] }, { duration: 0 }),
    )),
    beat.on(8.05,
      stage.camera.flyTo({ x: 0, y: 0, z: 950, lookAt: [0, 0, 0] }, { duration: beat.dur(5.9), ease: 'easeInOutCubic' })
    ),
    beat.on(8.4,
      artboardCursor.moveTo(artboardChrome, { offsetX: 348, offsetY: 271, zOffset: 24, duration: beat.dur(1.0) })
    ),
    beat.on(9.5, artboardCursor.click(undefined, { pressDuration: 0.08, releaseDuration: 0.14, rippleDuration: 0.45 })),
    beat.on(9.6, all(
      codeStream.progress.fromTo(0.54, 1.0, { duration: beat.dur(2.8), ease: 'easeOutQuad' }),
      previewSlab.reveal({ duration: beat.dur(1.1), fromZ: -40, fromRotY: -34, fromRotX: 16 }),
      previewSlab.rotY.fromTo(-22, 18, { duration: beat.dur(4.3), ease: 'easeInOutSine' }),
      previewSlab.rotX.fromTo(10, -4, { duration: beat.dur(4.3), ease: 'easeInOutSine' }),
    )),
    beat.on(10.6,
      artboardCursor.moveTo([330, -150, 72], { duration: beat.dur(1.2) })
    ),

    // =========================================================================
    // ACT 4 (Beats 14..20, 6.77..9.68s): Oversized Electric-Cobalt Prompt Pill
    // =========================================================================
    beat.on(14.0, all(
      artboardRig.opacity.to(0, { duration: 0 }),
      artboardCursor.opacity.to(0, { duration: 0 }),
      promptPill.opacity.to(1, { duration: 0 }),
      promptPill.scale.fromTo(0.94, 1.0, { duration: 0.34, ease: spring.snappy }),
      promptCursor.opacity.to(1, { duration: 0.2 }),
      promptCursor.position.to([70, -108, 56], { duration: 0 }),
      stage.camera.flyTo({ x: 0, y: 0, z: 900, lookAt: [0, 0, 0] }, { duration: 0 }),
    )),
    beat.on(14.05,
      stage.camera.flyTo({ x: 0, y: 0, z: 855, lookAt: [0, 0, 0] }, { duration: beat.dur(5.8), ease: 'easeInOutSine' })
    ),
    beat.on(17.8,
      promptCursor.moveTo([390, 16, 60], { duration: beat.dur(1.2) })
    ),
    beat.on(19.15, all(
      promptCursor.click(undefined, { pressDuration: 0.08, releaseDuration: 0.14, rippleDuration: 0.38 }),
      promptPill.scale.fromTo(1.0, 1.03, { duration: 0.14, ease: spring.snappy }),
    )),
    beat.on(19.45, promptPill.scale.to(0.99, { duration: 0.18, ease: 'easeOutQuad' })),

    // =========================================================================
    // ACT 5 (Beats 20..28, 9.68..13.55s): Full motion.bebou.app Studio Proof
    // =========================================================================
    beat.on(20.0, all(
      promptPill.opacity.to(0, { duration: 0 }),
      promptCursor.opacity.to(0, { duration: 0 }),
      studioRig.opacity.to(1, { duration: 0 }),
      studioCaption.opacity.to(1, { duration: 0.25 }),
      studioRig.rotY.fromTo(5, -5, { duration: beat.dur(8.0), ease: 'easeInOutSine' }),
      studioRig.rotX.fromTo(2, -1, { duration: beat.dur(8.0), ease: 'easeInOutSine' }),
      studioLiveSlab.rotY.fromTo(-22, 24, { duration: beat.dur(8.0), ease: 'easeInOutSine' }),
      studioLiveSlab.rotX.fromTo(10, -8, { duration: beat.dur(8.0), ease: 'easeInOutSine' }),
      stage.camera.flyTo({ x: 0, y: 0, z: 945, lookAt: [0, 0, 0] }, { duration: 0 }),
    )),
    beat.on(20.05,
      stage.camera.flyTo({ x: 0, y: 0, z: 910, lookAt: [0, 0, 0] }, { duration: beat.dur(7.9), ease: 'linear' })
    ),

    // =========================================================================
    // ACT 6 (Beats 28..37, 13.55..17.90s): 3D Black-Void Plane Flyover
    // =========================================================================
    beat.on(28.0, all(
      studioRig.opacity.to(0, { duration: 0 }),
      studioCaption.opacity.to(0, { duration: 0 }),
      corridorRig.opacity.to(1, { duration: 0 }),
      corridorRig.z.fromTo(-220, 420, { duration: beat.dur(9.0), ease: 'linear' }),
      corridorRig.x.fromTo(40, -60, { duration: beat.dur(9.0), ease: 'linear' }),
      flyHeadline1.opacity.to(1, { duration: 0.16 }),
      flyHeadline1.scale.fromTo(0.93, 1.0, { duration: 0.32, ease: spring.snappy }),
      stage.camera.flyTo({ x: 0, y: 24, z: 900, lookAt: [0, 12, 0], roll: -2.2 }, { duration: 0 }),
    )),
    beat.on(28.05,
      stage.camera.flyTo({ x: 0, y: 8, z: 810, lookAt: [0, 12, 0], roll: 2.0 }, { duration: beat.dur(8.9), ease: 'linear' })
    ),
    beat.on(32.5, all(
      flyHeadline1.opacity.to(0, { duration: 0 }),
      flyHeadline2.opacity.to(1, { duration: 0.12 }),
      flyHeadline2.scale.fromTo(0.93, 1.0, { duration: 0.3, ease: spring.snappy }),
    )),

    // =========================================================================
    // ACT 7 (Beats 37..42, 17.90..20.32s): Multi-Frame Canvas & Selection Handles
    // =========================================================================
    beat.on(37.0, all(
      corridorRig.opacity.to(0, { duration: 0 }),
      flyHeadline2.opacity.to(0, { duration: 0 }),
      canvasRig.opacity.to(1, { duration: 0 }),
      canvasCursor.opacity.to(1, { duration: 0.16 }),
      stage.camera.flyTo({ x: 0, y: -8, z: 780, lookAt: [0, 0, 0], roll: 0 }, { duration: 0 }),
    )),
    beat.on(37.02,
      stage.camera.flyTo({ x: 0, y: 10, z: 1280, lookAt: [0, 0, 0], roll: 0 }, { duration: beat.dur(4.98), ease: 'linear' })
    ),
    beat.on(37.6, all(
      selDriver.x.fromTo(0, 1, { duration: 0.18, ease: 'easeOutCubic' }),
      canvasCursor.moveTo([210, 42, 64], { duration: beat.dur(0.9) }),
    )),
    beat.on(38.7,
      canvasCursor.moveTo([274, -104, 64], { duration: beat.dur(0.8) })
    ),
    beat.on(38.9, all(
      selDriver.y.fromTo(0, 1, { duration: 0.18, ease: 'easeOutCubic' }),
      canvasCursor.click(undefined, { pressDuration: 0.08, releaseDuration: 0.14, rippleDuration: 0.4 }),
    )),

    // =========================================================================
    // ACT 8 (Beats 42..48, 20.32..23.23s): "Made in Bebou Motion" Silky Ribbon Outro
    // =========================================================================
    beat.on(42.0, all(
      canvasRig.opacity.to(0, { duration: 0 }),
      canvasCursor.opacity.to(0, { duration: 0 }),
      silkRibbon.opacity.to(1, { duration: 0 }),
      silkRibbon.phase.fromTo(2.4, 4.8, { duration: beat.dur(6.0), ease: 'linear' }),
      outroLockup.opacity.fromTo(0, 1, { duration: 0.36, ease: 'easeOutCubic' }),
      outroLockup.scale.fromTo(0.94, 1.0, { duration: 0.44, ease: spring.snappy }),
      stage.camera.flyTo({ x: 0, y: 0, z: 950, lookAt: [0, 0, 0], roll: 0 }, { duration: 0 }),
    )),
    beat.on(42.05,
      stage.camera.flyTo({ x: 0, y: 0, z: 890, lookAt: [0, 0, 0], roll: 0 }, { duration: beat.dur(5.95), ease: 'easeInOutSine' })
    ),
    beat.on(48.0, outroLockup.opacity.to(1, { duration: 0.01 })),
  ]);

  return {
    silkRibbon,
    emblem,
    macroToolbar,
    artboardRig,
    previewSlab,
    promptPill,
    studioRig,
    corridorRig,
    corridorPlanes,
    canvasRig,
    surroundingFrames,
    outroLockup,
  };
}
