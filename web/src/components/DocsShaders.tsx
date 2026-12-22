'use client';

import DocsCodeBlock from '@/components/DocsCodeBlock';
import DocsShell, { type TocItem } from '@/components/DocsShell';

const SPATIAL_GLASS_SNIPPET = `stage.look = spatialGlassLook({
  ior: 1.14,               // Subtle glass refraction & Fresnel rim
  roughness: 0.32,
  rimSpecular: 0.72,
  bloomIntensity: 0.44,    // Dual-Kawase Linear HDR bloom
  bloomThreshold: 0.94,
  bloomRadius: 1.0,
  edgeChromatic: 0.16,     // Radial edge chromatic dispersion
  anamorphicStreak: 0.0,   // Optional horizontal highlight streaks
  mix: 1,                  // Animatable Prop<number> (0..1)
});`;

const DITHER_AND_GLYPH_SNIPPET = `// 1. Resolution-locked Bayer / Blue-Noise Dither (peelable via look.mix)
const look = ditherLook({
  mode: 'bayer4',          // 'bayer2' | 'bayer4' | 'bayer8' | 'blueNoise'
  palette: 'nothingRed',   // 'mac1bit' | 'nothingRed' | 'blueprint' | 'paperInk' | string[]
  cellSize: 3,
  contrast: 1.15,
  mix: 1,
});
stage.look = look;

// Animate the peel cleanly in stage.act():
stage.act(({ at }) => [
  at(1.5, look.mix.to(0, { duration: 2.0, ease: 'easeInOutCubic' })),
]);

// 2. Edge-Aligned 5x7 ASCII glyph pass (Sobel directional /, \\, |, -)
stage.look = asciiLook({ cellSize: 10, colorMode: 'tinted', edgeThreshold: 0.18 });

// 3. CMYK / Print Dot-Screen Halftone pass
stage.look = halftoneLook({ cellSize: 8, mix: 1 });`;

const PIXEL_CRT_SNIPPET = `// Pre-projected 240p virtual framebuffer + palette quantization + Sony PVM CRT
stage.look = pixelLook({
  virtualHeight: 240,      // True low-res projection (e.g. 426x240 for 16:9)
  palette: 'amberP3',      // 'amberP3' | 'greenP1' | 'gameboy' | 'pico8' | 'snes' | 'none'
  outline: 0.35,           // Dark silhouette reinforcement
  dither: 0.42,            // Ordered Bayer dithering across palette stops
  crt: {
    scanlines: 0.48,       // 240p horizontal scanline modulation
    mask: 0.38,            // Sony PVM RGB vertical phosphor aperture grille
    curvature: 0.14,       // Subtle CRT barrel curvature
    bloom: 0.32,           // Phosphor highlight bloom
  },
});`;

const UNSHADED_UI_SNIPPET = `// Any Node3D with stylize: false composites AFTER the stylized look pass at native HiDPI
const badge = new HtmlSurface({
  width: 280,
  height: 64,
  z: 90,
  stylize: false,          // Stays razor sharp over dither, ASCII, halftone, or 240p CRT
  html: '<div class="pill">stylize: false · 100% crisp</div>',
});`;

const TOC: TocItem[] = [
  { id: 'overview', label: 'Linear HDR Pipeline' },
  { id: 'spatial-glass', label: 'spatialGlassLook' },
  { id: 'dither-glyph', label: 'dither / ascii / halftone' },
  { id: 'pixel-crt', label: 'pixelLook & Sony PVM CRT' },
  { id: 'stylize-false', label: 'Unshaded UI (stylize: false)' },
  { id: 'catalog', label: 'Looks Comparison Table' },
];

export default function DocsShaders() {
  return (
    <DocsShell
      toc={TOC}
      prev={{ href: '/docs/examples', label: 'Live GPU Examples' }}
      next={{ href: '/docs/reference', label: 'TypeScript Stage API' }}
    >
      <article className="docs-article">
        <header className="docs-page-head">
          <h1>Signature Looks &amp; WGSL</h1>
          <p className="doc-lead">
            Bebou Motion v2 ships 6 art-directed WebGPU post-processing Looks built on a Linear{' '}
            <code>rgba16float</code> HDR pipeline with Dual-Kawase bloom, analytical multi-scale Cinema Bokeh,
            midtone-exact AgX/ACES tone mapping, and selective <code>stylize: false</code> native-resolution UI compositing.
          </p>
        </header>

        <section className="doc-section" id="overview">
          <div className="doc-sec-hdr">
            <h2>Linear rgba16float HDR Pipeline</h2>
            <p className="hint">
              Every 3D node, raymarched <code>LiquidGlass3D</code> slab, and lighting pass composites into a linear
              floating-point target before the active Look runs. Light-mode surfaces (<code>#FFFFFF</code>,{' '}
              <code>#F5F5F7</code>, <code>#18181B</code>) stay color-exact while emissive elements bloom physically
              above <code>1.0</code>.
            </p>
          </div>
        </section>

        <section className="doc-section" id="spatial-glass">
          <div className="doc-sec-hdr">
            <h2>spatialGlassLook</h2>
            <p className="hint">
              Physical HDR optics with Fresnel glass rim sheen, Dual-Kawase bloom, optional anamorphic streaks, and
              radial edge chromatic dispersion.
            </p>
          </div>
          <DocsCodeBlock
            title="spatialGlassLook options"
            code={SPATIAL_GLASS_SNIPPET}
            language="typescript"
            ariaLabel="spatialGlassLook TypeScript configuration"
          />
        </section>

        <section className="doc-section" id="dither-glyph">
          <div className="doc-sec-hdr">
            <h2>ditherLook, asciiLook &amp; halftoneLook</h2>
            <p className="hint">
              Screen-space cell snapping eliminates shimmering on slow 3D camera orbits, and every numeric option
              (including <code>mix</code>) is an animatable <code>Prop&lt;number&gt;</code>.
            </p>
          </div>
          <DocsCodeBlock
            title="Bayer Dither, Edge-Aligned ASCII & Halftone"
            code={DITHER_AND_GLYPH_SNIPPET}
            language="typescript"
            ariaLabel="Dither, ASCII, and Halftone looks TypeScript example"
          />
        </section>

        <section className="doc-section" id="pixel-crt">
          <div className="doc-sec-hdr">
            <h2>pixelLook &amp; Sony PVM CRT</h2>
            <p className="hint">
              Projects 3D scenes into a true low-resolution virtual framebuffer (e.g. <code>240p</code>) before
              quantizing to classic hardware palettes and applying optional Sony PVM CRT scanlines and phosphor grille.
            </p>
          </div>
          <DocsCodeBlock
            title="Pre-projected 240p Amber P3 CRT"
            code={PIXEL_CRT_SNIPPET}
            language="typescript"
            ariaLabel="pixelLook 240p Sony PVM CRT TypeScript example"
          />
        </section>

        <section className="doc-section" id="stylize-false">
          <div className="doc-sec-hdr">
            <h2>Unshaded UI Pass (stylize: false)</h2>
            <p className="hint">
              Mark any <code>Node3D</code> with <code>stylize: false</code> to composite it after the Look pass at full
              display DPR — ideal for floating callouts, badges, and crisp HUD labels over dither or 240p CRT worlds.
            </p>
          </div>
          <DocsCodeBlock
            title="Keep HUD badges crisp over stylized looks"
            code={UNSHADED_UI_SNIPPET}
            language="typescript"
            ariaLabel="stylize false unshaded UI node example"
          />
        </section>

        <section className="doc-section" id="catalog">
          <div className="doc-sec-hdr">
            <h2>Looks Summary</h2>
          </div>
          <div className="table-scroll">
            <table className="ref-table">
              <thead>
                <tr>
                  <th>Look</th>
                  <th>Key Parameters</th>
                  <th>Best For</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td><code>spatialGlassLook</code></td>
                  <td><code>ior</code>, <code>rimSpecular</code>, <code>bloomIntensity</code>, <code>edgeChromatic</code>, <code>anamorphicStreak</code></td>
                  <td>Spatial product launches, Bento telemetry, raymarched 3D Liquid Glass</td>
                </tr>
                <tr>
                  <td><code>macroScreenLook</code></td>
                  <td><code>bloomIntensity</code>, <code>anamorphicStreak</code>, <code>chromaticAberration</code>, <code>glitch</code>, <code>ambientTear</code>, <code>pulseGlitch()</code></td>
                  <td>Close-up OLED hardware demos, perspective subpixel triads (<code>Node3D.oled</code>), slit-scan transitions</td>
                </tr>
                <tr>
                  <td><code>ditherLook</code></td>
                  <td><code>mode</code> (<code>bayer2/4/8</code>, <code>blueNoise</code>), <code>palette</code>, <code>cellSize</code>, <code>mix</code></td>
                  <td>Editorial design-engineer reels, peel transitions, 1-bit &amp; Nothing-Red aesthetics</td>
                </tr>
                <tr>
                  <td><code>asciiLook</code></td>
                  <td><code>cellSize</code>, <code>edgeThreshold</code>, <code>colorMode</code>, <code>fgColor</code>, <code>bgColor</code></td>
                  <td>Developer tools, CLI &amp; agent demos, directional Sobel edge typography</td>
                </tr>
                <tr>
                  <td><code>halftoneLook</code></td>
                  <td><code>cellSize</code>, <code>mix</code></td>
                  <td>Print-inspired posters, zine title cards, kinetic typography</td>
                </tr>
                <tr>
                  <td><code>pixelLook</code></td>
                  <td><code>virtualHeight</code>, <code>palette</code>, <code>outline</code>, <code>dither</code>, <code>crt</code></td>
                  <td>Retro terminals, indie game trailers, 240p Sony PVM phosphor showcases</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </article>
    </DocsShell>
  );
}
