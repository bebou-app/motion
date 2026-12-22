import { DitherWaveCard, spatialGlassLook, Stage } from '../src/index.js';

/**
 * Shared dark hardware-craft CSS for the tactile bento cards.
 * High-contrast dark obsidian surfaces (#161619 -> #111113) with crisp 1px rims,
 * bold tabular monospace numerals, and mobile-feed-legible typography.
 */
const CARD_CSS = /* css */ `
.card {
  position: relative;
  width: 100%;
  height: 100%;
  border-radius: 24px;
  border: 1px solid rgba(255, 255, 255, 0.11);
  background: linear-gradient(180deg, #17171B 0%, #111114 100%);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08);
  color: #FAFAFA;
  padding: 26px 32px 24px 32px;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  overflow: hidden;
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "Inter", system-ui, sans-serif;
}

.card-wide {
  padding: 32px 40px;
  flex-direction: row;
  align-items: stretch;
  gap: 44px;
}

.dot-bg {
  position: absolute;
  inset: 0;
  pointer-events: none;
  opacity: 0.34;
  background-image: radial-gradient(rgba(255, 255, 255, 0.09) 1px, transparent 1px);
  background-size: 16px 16px;
}

.card-content {
  position: relative;
  z-index: 1;
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
}

.card-wide-inner {
  position: relative;
  z-index: 1;
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: row;
  align-items: stretch;
  justify-content: space-between;
  gap: 40px;
}

.header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
}

.kicker {
  display: inline-flex;
  align-items: center;
  gap: 11px;
  font-family: ui-monospace, "SF Mono", "JetBrains Mono", Menlo, monospace;
  font-size: 18px;
  font-weight: 700;
  letter-spacing: 0.10em;
  text-transform: uppercase;
  color: #D4D4D8;
}

.kicker-muted {
  font-family: ui-monospace, "SF Mono", "JetBrains Mono", Menlo, monospace;
  font-size: 17px;
  font-weight: 600;
  letter-spacing: 0.03em;
  color: #A1A1AA;
}

.dot {
  width: 11px;
  height: 11px;
  border-radius: 999px;
  display: inline-block;
  flex-shrink: 0;
}

.dot-amber {
  background: #F59E0B;
  box-shadow: 0 0 0 4px rgba(245, 158, 11, 0.22);
}

.dot-green {
  background: #22C55E;
  box-shadow: 0 0 0 4px rgba(34, 197, 94, 0.24), 0 0 12px rgba(34, 197, 94, 0.60);
}

.dot-zinc {
  background: #D4D4D8;
  box-shadow: 0 0 0 4px rgba(212, 212, 216, 0.16);
}

.badge-row {
  display: inline-flex;
  align-items: center;
  gap: 10px;
}

.pill-badge {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 6px 15px;
  border-radius: 999px;
  font-family: ui-monospace, "SF Mono", "JetBrains Mono", Menlo, monospace;
  font-size: 15.5px;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.pill-pass {
  color: #4ADE80;
  background: rgba(34, 197, 94, 0.16);
  border: 1px solid rgba(34, 197, 94, 0.42);
}

.pill-cyan {
  color: #38BDF8;
  background: rgba(56, 189, 248, 0.16);
  border: 1px solid rgba(56, 189, 248, 0.42);
}

.pill-amber {
  color: #FBBF24;
  background: rgba(245, 158, 11, 0.15);
  border: 1px solid rgba(245, 158, 11, 0.36);
}

.pill-neutral {
  color: #E4E4E7;
  background: rgba(255, 255, 255, 0.07);
  border: 1px solid rgba(255, 255, 255, 0.16);
}

.hero-block {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px;
}

.hero-num {
  font-family: ui-monospace, "SF Mono", "JetBrains Mono", Menlo, monospace;
  font-size: 84px;
  font-weight: 700;
  line-height: 0.94;
  letter-spacing: -0.045em;
  color: #FAFAFA;
  font-variant-numeric: tabular-nums;
}

.hero-num-dim {
  color: #71717A;
  font-weight: 600;
}

.hero-status {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 10px;
  padding-bottom: 4px;
}

.hero-label {
  font-size: 25px;
  font-weight: 600;
  letter-spacing: -0.02em;
  color: #D4D4D8;
}

.hero-label-green {
  color: #4ADE80;
}

.hero-label-cyan {
  color: #38BDF8;
}

.specs {
  display: flex;
  flex-direction: column;
  border-top: 1px solid rgba(255, 255, 255, 0.09);
  padding-top: 11px;
  gap: 8px;
}

.spec-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 19.5px;
  line-height: 1.25;
}

.spec-key {
  color: #A1A1AA;
  font-weight: 500;
}

.spec-val {
  font-family: ui-monospace, "SF Mono", "JetBrains Mono", Menlo, monospace;
  color: #F4F4F5;
  font-weight: 600;
  font-size: 18.5px;
  letter-spacing: -0.01em;
}

.cta {
  width: 100%;
  height: 56px;
  border-radius: 999px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  font-size: 21px;
  font-weight: 700;
  letter-spacing: -0.015em;
}

.cta-white {
  background: #F4F4F5;
  color: #09090B;
}

.cta-dark {
  background: #202026;
  color: #F4F4F5;
  border: 1px solid rgba(255, 255, 255, 0.16);
}

.wide-left {
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  min-width: 0;
}

.wide-title-group {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.wide-title {
  font-size: 64px;
  font-weight: 700;
  line-height: 1.00;
  letter-spacing: -0.04em;
  color: #FAFAFA;
}

.wide-sub {
  font-size: 25px;
  font-weight: 500;
  color: #D4D4D8;
  letter-spacing: -0.015em;
}

.wide-divider {
  width: 1px;
  background: rgba(255, 255, 255, 0.10);
  margin: 4px 0;
}

.wide-right {
  width: 416px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  align-items: flex-end;
}

.wide-hero-wrap {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 10px;
}

.wide-hero-num {
  font-family: ui-monospace, "SF Mono", "JetBrains Mono", Menlo, monospace;
  font-size: 92px;
  font-weight: 700;
  line-height: 0.94;
  letter-spacing: -0.05em;
  color: #FAFAFA;
  font-variant-numeric: tabular-nums;
}

.wide-hero-unit {
  font-size: 50px;
  font-weight: 600;
  color: #A1A1AA;
  letter-spacing: -0.02em;
}

.release-bar-wrap {
  display: flex;
  flex-direction: column;
  gap: 11px;
}

.release-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-family: ui-monospace, "SF Mono", "JetBrains Mono", Menlo, monospace;
  font-size: 16.5px;
  font-weight: 600;
  letter-spacing: 0.08em;
  color: #A1A1AA;
}

.release-bar {
  display: flex;
  align-items: center;
  gap: 10px;
}

.release-seg {
  height: 12px;
  flex: 1;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.14);
}

.release-seg-lit {
  background: #F4F4F5;
}

.telemetry-wrap {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.telemetry-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-family: ui-monospace, "SF Mono", "JetBrains Mono", Menlo, monospace;
  font-size: 16.5px;
  font-weight: 700;
  letter-spacing: 0.08em;
  color: #4ADE80;
}
`;

/** Crisp 5x5 dot-matrix check icon in green (#22C55E), Nothing OS hardware style. */
const DOT_MATRIX_CHECK_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 24 24" fill="none">
  <circle cx="4" cy="13" r="2.25" fill="#22C55E"/>
  <circle cx="8" cy="17" r="2.25" fill="#22C55E"/>
  <circle cx="12" cy="13" r="2.25" fill="#22C55E"/>
  <circle cx="16" cy="9" r="2.25" fill="#22C55E"/>
  <circle cx="20" cy="5" r="2.25" fill="#22C55E"/>
</svg>`;

/** 6-segment dot-matrix indicator for Card 1 State A (4 amber lit, 2 dim). */
const CI_DOT_PROGRESS_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="110" height="12" viewBox="0 0 110 12" fill="none">
  <circle cx="6" cy="6" r="4.6" fill="#F59E0B"/>
  <circle cx="25" cy="6" r="4.6" fill="#F59E0B"/>
  <circle cx="44" cy="6" r="4.6" fill="#F59E0B"/>
  <circle cx="63" cy="6" r="4.6" fill="#F59E0B"/>
  <circle cx="82" cy="6" r="4.6" fill="#3F3F46"/>
  <circle cx="101" cy="6" r="4.6" fill="#3F3F46"/>
</svg>`;

/** 6-segment dot-matrix indicator for Card 1 State B (all 6 emerald lit). */
const CI_DOT_DONE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="110" height="12" viewBox="0 0 110 12" fill="none">
  <circle cx="6" cy="6" r="4.6" fill="#22C55E"/>
  <circle cx="25" cy="6" r="4.6" fill="#22C55E"/>
  <circle cx="44" cy="6" r="4.6" fill="#22C55E"/>
  <circle cx="63" cy="6" r="4.6" fill="#22C55E"/>
  <circle cx="82" cy="6" r="4.6" fill="#22C55E"/>
  <circle cx="101" cy="6" r="4.6" fill="#22C55E"/>
</svg>`;

/** 10-column dot-matrix progress meter for Card 2 State A (42%). */
const RENDER_DOT_PROGRESS_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="144" height="12" viewBox="0 0 144 12" fill="none">
  <circle cx="6" cy="6" r="4.2" fill="#FAFAFA"/>
  <circle cx="21" cy="6" r="4.2" fill="#FAFAFA"/>
  <circle cx="36" cy="6" r="4.2" fill="#FAFAFA"/>
  <circle cx="51" cy="6" r="4.2" fill="#FAFAFA"/>
  <circle cx="66" cy="6" r="4.2" fill="#71717A"/>
  <circle cx="81" cy="6" r="4.2" fill="#3F3F46"/>
  <circle cx="96" cy="6" r="4.2" fill="#3F3F46"/>
  <circle cx="111" cy="6" r="4.2" fill="#3F3F46"/>
  <circle cx="126" cy="6" r="4.2" fill="#3F3F46"/>
  <circle cx="138" cy="6" r="4.2" fill="#3F3F46"/>
</svg>`;

/** 10-column dot-matrix cadence meter for Card 2 State B (Exported 4K60). */
const RENDER_DOT_DONE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="144" height="12" viewBox="0 0 144 12" fill="none">
  <circle cx="6" cy="6" r="4.2" fill="#38BDF8"/>
  <circle cx="21" cy="6" r="4.2" fill="#38BDF8"/>
  <circle cx="36" cy="6" r="4.2" fill="#38BDF8"/>
  <circle cx="51" cy="6" r="4.2" fill="#38BDF8"/>
  <circle cx="66" cy="6" r="4.2" fill="#38BDF8"/>
  <circle cx="81" cy="6" r="4.2" fill="#38BDF8"/>
  <circle cx="96" cy="6" r="4.2" fill="#38BDF8"/>
  <circle cx="111" cy="6" r="4.2" fill="#38BDF8"/>
  <circle cx="126" cy="6" r="4.2" fill="#38BDF8"/>
  <circle cx="138" cy="6" r="4.2" fill="#38BDF8"/>
</svg>`;

/** Crisp hardware-style SVG barcode / edge telemetry strip for Card 3 State B. */
function buildBarcodeSvg(): string {
  const widths = [
    4, 2, 7, 3, 2, 5, 3, 8, 2, 4, 2, 6, 3, 2, 9, 2, 4, 3, 6, 2,
    5, 2, 3, 8, 2, 4, 2, 5, 3, 7, 2, 4, 6, 2, 3, 5, 2, 8, 3, 4,
    2, 6, 3, 2, 5, 4, 2, 7, 3, 2, 4, 6, 2, 5, 3, 4,
  ];
  let x = 0;
  const rects: string[] = [];
  for (let i = 0; i < widths.length; i++) {
    const w = widths[i];
    const isAccent = i % 9 === 2 || i % 13 === 5;
    const fill = isAccent ? '#22C55E' : i % 3 === 0 ? '#E4E4E7' : '#52525B';
    const h = isAccent ? 38 : i % 2 === 0 ? 32 : 24;
    const y = 38 - h;
    rects.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="1.2" fill="${fill}"/>`);
    x += w + 5;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="40" viewBox="0 0 ${x} 40" preserveAspectRatio="none">${rects.join('')}</svg>`;
}

const TELEMETRY_BARCODE_SVG = buildBarcodeSvg();

/**
 * Video A ("Dither Waves" Tactile Bento Loop)
 *
 * 5.625s (12 beats @ 128 BPM) 100% seamless loop showcasing WebGPU DitherWaveCard
 * staggered ping-pong transitions across a precision 1440 x 820 dark bento grid.
 */
export default function showcaseDitherWaves(stage: Stage) {
  const beat = stage.beats(128);
  stage.background.setInitial('#09090B');
  stage.look = spatialGlassLook({
    bloomIntensity: 0.16,
    bloomThreshold: 0.94,
    bloomRadius: 0.55,
    edgeChromatic: 0.0,
    rimSpecular: 0.0,
  });

  // Camera framing: fov=45 at z=1222 puts visible height at 1012wu and width at 1800wu,
  // so the 1440 x 820 bento fills ~80% x 81% of the 16:9 frame with generous balanced margins.
  stage.camera.position.setInitial([-14, 0, 1222]);
  stage.camera.target.setInitial([0, 0, 0]);

  const sharedWave = {
    cornerRadius: 24,
    dpr: 2,
    origin: 'bottom' as const,
    waveWidth: 0.40,
    dotSize: 4.5,
    chromatic: 1.15,
    rimShimmer: 1.1,
    palette: 'iridescent' as const,
    castShadow: false,
  };

  // Card 1: Top-Left (711 x 390) — CI / PR Gate
  const card1 = new DitherWaveCard({
    id: 'card-ci',
    ...sharedWave,
    width: 711,
    height: 390,
    x: -364.5,
    y: 215,
    z: 0,
    beforeCss: CARD_CSS,
    afterCss: CARD_CSS,
    beforeHtml: `
      <div class="card">
        <div class="dot-bg"></div>
        <div class="card-content">
          <div class="header">
            <div class="kicker"><span class="dot dot-amber"></span><span>MAIN · #418</span></div>
            <div class="pill-badge pill-amber">CI RUNNING</div>
          </div>
          <div class="hero-block">
            <div class="hero-num">04<span class="hero-num-dim"> / 06</span></div>
            <div class="hero-status">
              <div class="hero-label">Building</div>
              ${CI_DOT_PROGRESS_SVG}
            </div>
          </div>
          <div class="specs">
            <div class="spec-row"><span class="spec-key">Branch</span><span class="spec-val">feat/dither-wave</span></div>
            <div class="spec-row"><span class="spec-key">Checks</span><span class="spec-val">4 of 6 running</span></div>
          </div>
          <div class="cta cta-white">Merge PR</div>
        </div>
      </div>
    `,
    afterHtml: `
      <div class="card">
        <div class="dot-bg"></div>
        <div class="card-content">
          <div class="header">
            <div class="kicker"><span>MAIN · #418</span></div>
            <div class="badge-row">
              ${DOT_MATRIX_CHECK_SVG}
              <div class="pill-badge pill-pass">PASS</div>
            </div>
          </div>
          <div class="hero-block">
            <div class="hero-num">06<span class="hero-num-dim"> / 06</span></div>
            <div class="hero-status">
              <div class="hero-label hero-label-green">Merged</div>
              ${CI_DOT_DONE_SVG}
            </div>
          </div>
          <div class="specs">
            <div class="spec-row"><span class="spec-key">Build time</span><span class="spec-val">142 ms</span></div>
            <div class="spec-row"><span class="spec-key">Deploy</span><span class="spec-val">Queued</span></div>
          </div>
          <div class="cta cta-dark">View commit</div>
        </div>
      </div>
    `,
  });

  // Card 2: Top-Right (711 x 390) — Render Export
  const card2 = new DitherWaveCard({
    id: 'card-render',
    ...sharedWave,
    width: 711,
    height: 390,
    x: 364.5,
    y: 215,
    z: 0,
    beforeCss: CARD_CSS,
    afterCss: CARD_CSS,
    beforeHtml: `
      <div class="card">
        <div class="dot-bg"></div>
        <div class="card-content">
          <div class="header">
            <div class="kicker"><span class="dot dot-zinc"></span><span>SCENE.TS</span></div>
            <div class="kicker-muted">WebCodecs H.264</div>
          </div>
          <div class="hero-block">
            <div class="hero-num">42<span class="hero-num-dim">%</span></div>
            <div class="hero-status">
              <div class="hero-label">Rendering</div>
              ${RENDER_DOT_PROGRESS_SVG}
            </div>
          </div>
          <div class="specs">
            <div class="spec-row"><span class="spec-key">Resolution</span><span class="spec-val">3840 × 2160</span></div>
            <div class="spec-row"><span class="spec-key">Pipeline</span><span class="spec-val">WebGPU HDR</span></div>
          </div>
          <div class="cta cta-white">Export 4K60</div>
        </div>
      </div>
    `,
    afterHtml: `
      <div class="card">
        <div class="dot-bg"></div>
        <div class="card-content">
          <div class="header">
            <div class="kicker"><span>SCENE.TS</span></div>
            <div class="pill-badge pill-cyan">4K HDR</div>
          </div>
          <div class="hero-block">
            <div class="hero-num">4K60</div>
            <div class="hero-status">
              <div class="hero-label hero-label-cyan">Exported</div>
              ${RENDER_DOT_DONE_SVG}
            </div>
          </div>
          <div class="specs">
            <div class="spec-row"><span class="spec-key">Render time</span><span class="spec-val">1.8 s</span></div>
            <div class="spec-row"><span class="spec-key">Size</span><span class="spec-val">9.4 MB · H.264</span></div>
          </div>
          <div class="cta cta-dark">Open MP4</div>
        </div>
      </div>
    `,
  });

  // Card 3: Bottom Span (1440 x 412) — Production Ship
  const card3 = new DitherWaveCard({
    id: 'card-prod',
    ...sharedWave,
    width: 1440,
    height: 412,
    x: 0,
    y: -204,
    z: 0,
    beforeCss: CARD_CSS,
    afterCss: CARD_CSS,
    beforeHtml: `
      <div class="card card-wide">
        <div class="dot-bg"></div>
        <div class="card-wide-inner">
          <div class="wide-left">
            <div class="kicker"><span class="dot dot-amber"></span><span>BEBOU.APP · STAGED</span></div>
            <div class="wide-title-group">
              <div class="wide-title">Ready to ship</div>
              <div class="wide-sub">3 edge regions · 0 warnings</div>
            </div>
            <div class="release-bar-wrap">
              <div class="release-meta">
                <span>SFO · FRA · NRT</span>
                <span>STAGE 3 / 4</span>
              </div>
              <div class="release-bar">
                <div class="release-seg release-seg-lit"></div>
                <div class="release-seg release-seg-lit"></div>
                <div class="release-seg release-seg-lit"></div>
                <div class="release-seg"></div>
              </div>
            </div>
          </div>
          <div class="wide-divider"></div>
          <div class="wide-right">
            <div class="pill-badge pill-neutral">RELEASE CANDIDATE</div>
            <div class="wide-hero-wrap">
              <div class="wide-hero-num">v2.0.4</div>
            </div>
            <div class="cta cta-white">Deploy to prod</div>
          </div>
        </div>
      </div>
    `,
    afterHtml: `
      <div class="card card-wide">
        <div class="dot-bg"></div>
        <div class="card-wide-inner">
          <div class="wide-left">
            <div class="kicker" style="color: #4ADE80;"><span class="dot dot-green"></span><span>LIVE · EDGE</span></div>
            <div class="wide-title-group">
              <div class="wide-title">Shipped to prod</div>
              <div class="wide-sub">Global edge live · Rollback ready</div>
            </div>
            <div class="telemetry-wrap">
              <div class="telemetry-meta">
                <span>EDGE TELEMETRY · 3 REGIONS NOMINAL</span>
                <span>99.99%</span>
              </div>
              ${TELEMETRY_BARCODE_SVG}
            </div>
          </div>
          <div class="wide-divider"></div>
          <div class="wide-right">
            <div class="pill-badge pill-pass">200 OK</div>
            <div class="wide-hero-wrap">
              <div class="wide-hero-num">12<span class="wide-hero-unit"> ms</span></div>
            </div>
            <div class="cta cta-dark">Open site</div>
          </div>
        </div>
      </div>
    `,
  });

  stage.add(card1, card2, card3);

  const waveDur = beat.dur(1.45);

  stage.act(({ all, chain }) => {
    const recoil = (card: DitherWaveCard, rotSign = 1) =>
      all(
        chain(
          card.z.to(-12, { duration: beat.dur(0.24), ease: 'easeOutQuad' }),
          card.z.to(6, { duration: beat.dur(0.56), ease: 'easeInOutCubic' }),
          card.z.to(0, { duration: beat.dur(0.65), ease: 'easeOutCubic' }),
        ),
        chain(
          card.rotX.to(2.0 * rotSign, { duration: beat.dur(0.32), ease: 'easeOutQuad' }),
          card.rotX.to(0, { duration: beat.dur(1.13), ease: 'easeInOutCubic' }),
        ),
      );

    return [
      // Wave 1 Launch (A -> B, beats 0.00 -> 2.05)
      beat.on(0.0, all(
        card1.wave({ from: 0, to: 1, duration: waveDur, ease: 'easeInOutCubic' }),
        recoil(card1, 1),
      )),
      beat.on(0.3, all(
        card2.wave({ from: 0, to: 1, duration: waveDur, ease: 'easeInOutCubic' }),
        recoil(card2, 1),
      )),
      beat.on(0.6, all(
        card3.wave({ from: 0, to: 1, duration: waveDur, ease: 'easeInOutCubic' }),
        recoil(card3, 1),
      )),

      // Continuous C1-smooth camera breathing across full 12-beat loop (exact 0-px wrap at beat 12)
      beat.on(0.0, chain(
        stage.camera.flyTo(
          { x: 16, y: 0, z: 1196 },
          { duration: beat.dur(6.0), ease: 'easeInOutSine' },
        ),
        stage.camera.flyTo(
          { x: -14, y: 0, z: 1222 },
          { duration: beat.dur(6.0), ease: 'easeInOutSine' },
        ),
      )),

      // Reverse Wave (B -> A, beats 6.50 -> 8.55, ping-pong reverse stagger)
      beat.on(6.5, all(
        card3.wave({ from: 1, to: 2, duration: waveDur, ease: 'easeInOutCubic' }),
        recoil(card3, -1),
      )),
      beat.on(6.8, all(
        card2.wave({ from: 1, to: 2, duration: waveDur, ease: 'easeInOutCubic' }),
        recoil(card2, -1),
      )),
      beat.on(7.1, all(
        card1.wave({ from: 1, to: 2, duration: waveDur, ease: 'easeInOutCubic' }),
        recoil(card1, -1),
      )),
    ];
  });
}
