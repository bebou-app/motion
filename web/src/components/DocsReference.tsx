'use client';

import DocsCodeBlock from '@/components/DocsCodeBlock';
import DocsShell, { type TocItem } from '@/components/DocsShell';

const STAGE_SNIPPET = `export default function (stage: Stage) {
  stage.background.set('#F5F5F7');
  stage.look = spatialGlassLook({ ior: 1.12, rimSpecular: 0.65 });

  const win = new Window3D({ title: 'app.ts', theme: 'light', width: 720, height: 400 });
  const code = new CodeStream({ code: 'const x = 42;', language: 'ts', width: 680, height: 320, y: -20 });
  win.add(code);
  stage.add(win);

  stage.act(({ at, all }) => [
    at(0.1, code.stream({ duration: 1.4 })),
    at(0.2, stage.camera.orbitAround(win, { yaw: 16, pitch: 5, distance: 920, duration: 2.2, ease: spring.gentle })),
  ]);

  // Returned handles are exposed live in Studio & on window.handles
  return { win, code };
}`;

const CAMERA_SNIPPET = `// Smooth spherical orbit around any Node3D or [x, y, z] point
stage.camera.orbitAround(targetNode, {
  yaw: 20,              // Azimuth degrees (relative by default)
  pitch: 6,             // Elevation degrees, clamped [-85, 85]
  distance: 900,        // Orbit radius from target
  duration: 2.4,
  ease: spring.gentle,
});

// Direct flyTo with focusDistance / aperture rack-focus
stage.camera.flyTo({
  position: [180, 60, 880],
  lookAt: targetNode,
  fov: 45,
  focusDistance: 880,
  aperture: 0.4,
}, { duration: 1.6, ease: spring.snappy });`;

const LIQUID_GLASS_SNIPPET = `// Raymarched 3D Liquid Glass hardware slab with live Snell refraction + continuous 360° flipTo()
const beat = stage.beats(128);
const prism = new LiquidGlass3D({
  material: 'liquid',          // 10 curated presets: clear, frosted, liquid, satin, smoked, amber, pearl, obsidian, chrome, aluminium
  opticsMode: 'raytrace',      // 'fast' | 'raytrace' (2-surface + TIR Snell + Cauchy dispersion) | 'pathtrace'
  kicker: 'BEBOU MOTION V2',
  title: 'WebGPU',
  subtitle: '3D RAYMARCHED LIQUID GLASS',
  width: 540, height: 540, depth: 96, bevel: 26,
  ior: 1.54, dispersion: 0.52, frost: 0.30,
});

stage.act(({ all }) => [
  beat.on(0, prism.reveal({ duration: beat.dur(1.5), fromZ: -90, fromRotY: -26 })),
  beat.on(4, prism.flipTo({
    width: 1020, height: 420, depth: 56, turns: 1,
    kicker: 'OPEN SOURCE · TYPESCRIPT',
    title: 'motion.bebou.app',
    pills: ['3D Liquid Glass', '0 KB <video>', 'MIT'],
  }, { duration: beat.dur(3.0), ease: spring.gentle })),
]);`;

const EMBED_SNIPPET = `import BebouStage from '@/components/BebouStage';
import { exportStageToMp4 } from 'bebou-motion';

// Drop anywhere in React / Next.js — shares one GPUDevice and pauses off-screen automatically
<BebouStage
  code={tsSceneCode}
  width={1280}
  height={720}
  duration={7.5}
  autoplay
  loop
  interactive
  pauseWhenHidden
  onReady={(handles, controller) => {
    // Live 120 Hz spring mutation without resetting timeline:
    // (handles.win as Node3D).rotY.springTo(25, spring.snappy);
    // Deterministic WebCodecs MP4 export:
    // await exportStageToMp4(controller.stage, { fps: 60, pixelScale: 1.5 });
  }}
/>;`;

const TOC: TocItem[] = [
  { id: 'stage', label: 'Stage, Prop<T> & Beats' },
  { id: 'camera', label: 'Camera3D Choreography' },
  { id: 'nodes', label: 'Living 3D UI Nodes' },
  { id: 'liquid-glass', label: 'LiquidGlass3D & Blocks' },
  { id: 'embed', label: '<BebouStage /> & Export' },
];

export default function DocsReference() {
  return (
    <DocsShell
      toc={TOC}
      prev={{ href: '/docs/shaders', label: 'Signature Looks & WGSL' }}
    >
      <article className="docs-article">
        <header className="docs-page-head">
          <h1>TypeScript Stage API</h1>
          <p className="doc-lead">
            Bebou Motion v2 uses a dual-mode reactive TypeScript scene graph: every <code>Prop&lt;T&gt;</code> evaluates
            deterministically at any timestamp <code>t</code> for 0.000-drift MP4 export and also supports live 120 Hz
            analytical springs via <code>springTo()</code> and <code>set()</code>.
          </p>
        </header>

        <section className="doc-section" id="stage">
          <div className="doc-sec-hdr">
            <h2>Stage, Prop&lt;T&gt; &amp; stage.act()</h2>
            <p className="hint">
              Author a default-exported function taking <code>(stage: Stage)</code>. Return any nodes or props as
              handles to inspect and drive them live at 120 Hz in Studio or via <code>window.handles</code>.
            </p>
          </div>
          <DocsCodeBlock
            title="Minimal v2 TypeScript scene"
            code={STAGE_SNIPPET}
            language="typescript"
            ariaLabel="Minimal v2 TypeScript scene example"
          />
          <div className="table-scroll">
            <table className="ref-table">
              <thead>
                <tr>
                  <th>Primitive</th>
                  <th>Role</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td><code>Stage</code></td>
                  <td>Root 3D scene graph with <code>stage.background</code>, <code>stage.look</code>, <code>stage.camera</code>, <code>stage.beats(bpm)</code>, <code>stage.pointer</code> (<code>x</code>, <code>y</code>, <code>active</code>), <code>stage.scroll</code>, <code>stage.add(...)</code>, and <code>stage.act(...)</code>.</td>
                </tr>
                <tr>
                  <td><code>Prop&lt;T&gt;</code></td>
                  <td>Dual-mode reactive value supporting deterministic timeline tweens (<code>.to()</code>, <code>.fromTo()</code>, <code>.hold()</code>) and live springs (<code>.springTo()</code>, <code>.set()</code>, <code>.resetLive()</code>).</td>
                </tr>
                <tr>
                  <td><code>spring</code></td>
                  <td>Analytical spring presets: <code>spring.default</code>, <code>spring.snappy</code>, <code>spring.gentle</code>, <code>spring.bouncy</code>, or custom <code>spring(&#123; stiffness, damping, mass &#125;)</code>.</td>
                </tr>
                <tr>
                  <td><code>row</code> / <code>stack</code> / <code>alignTo</code></td>
                  <td>Zero-math 3D layout helpers that arrange arrays of <code>Node3D</code> horizontally, vertically, or anchored relative to another node.</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <section className="doc-section" id="camera">
          <div className="doc-sec-hdr">
            <h2>Camera3D Choreography</h2>
            <p className="hint">
              True right-handed <code>mat4</code> perspective camera with spherical orbits, target fly-tos, and
              focal-plane depth of field.
            </p>
          </div>
          <DocsCodeBlock
            title="Camera3D.orbitAround() and flyTo()"
            code={CAMERA_SNIPPET}
            language="typescript"
            ariaLabel="Camera3D orbitAround and flyTo example"
          />
        </section>

        <section className="doc-section" id="nodes">
          <div className="doc-sec-hdr">
            <h2>Living 3D UI Nodes</h2>
          </div>
          <div className="table-scroll">
            <table className="ref-table">
              <thead>
                <tr>
                  <th>Node</th>
                  <th>Highlights</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td><code>Window3D</code></td>
                  <td>macOS / browser / minimal window chrome with <code>popOut()</code> / <code>popIn()</code> Z elevation and cast shadows. Add content as children via <code>win.add(child)</code>.</td>
                </tr>
                <tr>
                  <td><code>CodeStream</code></td>
                  <td>Syntax-highlighted TS / JS / WGSL / Diff code surface with <code>code.stream(&#123; duration &#125;)</code> typing reveal and <code>focusLines</code> dimming.</td>
                </tr>
                <tr>
                  <td><code>Terminal3D</code></td>
                  <td>Animated CLI terminal with typed line kinds (<code>cmd</code>, <code>out</code>, <code>ok</code>, <code>err</code>, <code>dim</code>) and <code>term.run()</code>.</td>
                </tr>
                <tr>
                  <td><code>HtmlSurface</code></td>
                  <td>HiDPI HTML/CSS 3D card with FNV-1a dirty caching and dynamic <code>html: (t) =&gt; string</code> reactive renderers.</td>
                </tr>
                <tr>
                  <td><code>Cursor3D</code> / <code>MacroCursor</code></td>
                  <td>3D vector cursor with minimum-jerk <code>moveTo()</code> trajectories and tactile <code>click()</code> ripples; <code>MacroCursor</code> adds perspective OLED phosphor detail and <code>clickDip()</code>.</td>
                </tr>
                <tr>
                  <td><code>BokehField3D</code></td>
                  <td>Depth-stratified 3D HDR light-point field (<code>tidal</code>, <code>orbital</code>, <code>afterglow</code>) rendered through the analytical multi-scale cell-pyramid bokeh engine.</td>
                </tr>
                <tr>
                  <td><code>TelemetryConsole3D</code></td>
                  <td>Dark-room 3D telemetry HUD console with streaming logs, reactive accent bars, and <code>createTelemetryCluster()</code> for foreground/background depth parallax.</td>
                </tr>
                <tr>
                  <td><code>VideoPlate</code></td>
                  <td>3D video quad surface synced deterministically to timeline time <code>t</code>.</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <section className="doc-section" id="liquid-glass">
          <div className="doc-sec-hdr">
            <h2>Raymarched 3D Liquid Glass &amp; Composable Beat-Synced Blocks</h2>
            <p className="hint">
              Prefer volumetric <code>LiquidGlass3D</code> slabs (10 curated glass/metal presets, real beveled depth,
              multi-bounce Snell refraction with <code>opticsMode</code>, hardware scissor culling, and continuous{' '}
              <code>flipTo()</code> transforms) plus beat-locked composable blocks (<code>stage.beats(bpm)</code>,{' '}
              <code>BokehField3D</code>, <code>TelemetryConsole3D</code>, <code>DitherWaveCard</code>,{' '}
              <code>LightRibbon3D</code>, <code>KineticWord</code>, <code>LetterPortal</code>,{' '}
              <code>EdgeGlowFrame</code>, <code>ProductCard3D</code>, <code>SpecScrollWall</code>,{' '}
              <code>CommandPalette3D</code>, <code>MetricCounter</code>, and paper cutout primitives) for crisp studio-grade transitions.
            </p>
          </div>
          <DocsCodeBlock
            title="Raymarched LiquidGlass3D reveal() and flipTo()"
            code={LIQUID_GLASS_SNIPPET}
            language="typescript"
            ariaLabel="LiquidGlass3D raymarched slab and flipTo example"
          />
        </section>

        <section className="doc-section" id="embed">
          <div className="doc-sec-hdr">
            <h2>&lt;BebouStage /&gt; Embed &amp; WebCodecs MP4 Export</h2>
            <p className="hint">
              Use <code>&lt;BebouStage /&gt;</code> (React) or <code>mountBebouStage()</code> (vanilla) for zero-video
              live embeds with display-fitted mobile resolution scaling, dynamic resolution scaling (DRS) during live
              playback, touch tilt, and <code>exportStageToMp4()</code> for full-resolution hardware H.264 MP4 output.
            </p>
          </div>
          <DocsCodeBlock
            title="React <BebouStage /> + exportStageToMp4()"
            code={EMBED_SNIPPET}
            language="typescript"
            ariaLabel="BebouStage React embed and MP4 export snippet"
          />
        </section>
      </article>
    </DocsShell>
  );
}
