'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import type { BebouStageController } from 'bebou-motion';
import BebouStage, { type BebouStageCompileInfo } from '@/components/BebouStage';
import CodeEditor, { type CodeEditorHandle } from '@/components/CodeEditor';
import DocsCodeBlock from '@/components/DocsCodeBlock';
import DocsShell, { type TocItem } from '@/components/DocsShell';

type QuickLookId = 'glass' | 'dither' | 'crt';

const LOOK_SNIPPETS: Record<QuickLookId, { label: string; line: string }> = {
  glass: {
    label: 'Spatial Glass',
    line: '  stage.look = spatialGlassLook({ ior: 1.14, rimSpecular: 0.72 });',
  },
  dither: {
    label: 'Bayer Dither',
    line: "  stage.look = ditherLook({ mode: 'bayer4', palette: 'nothingRed', cellSize: 2 });",
  },
  crt: {
    label: '240p CRT',
    line: "  stage.look = pixelLook({ virtualHeight: 240, palette: 'snes', crt: true });",
  },
};

function buildLiveHeroSnippet(lookId: QuickLookId): string {
  return `export default function (stage: Stage) {
  const beat = stage.beats(120);
  stage.background.set('#F5F5F7');
${LOOK_SNIPPETS[lookId].line}

  const win = new Window3D({ title: 'hero.ts', theme: 'light', width: 720, height: 380 });
  const code = new CodeStream({
    code: 'stage.look = spatialGlassLook();\\nconst slab = new LiquidGlass3D({ material: "obsidianGlass" });',
    language: 'ts', theme: 'light', width: 684, height: 280, y: -24, fontSize: 18,
  });
  const slab = new LiquidGlass3D({
    material: 'obsidianGlass', kicker: 'BEBOU MOTION V2', title: '0 KB <video>',
    subtitle: '120 Hz WebGPU · Raymarched 3D Liquid Glass', pills: ['Pointer reactive', 'MIT'],
    accent: '#FFD23F', width: 760, height: 340, depth: 64, bevel: 20, z: 36, opacity: 0,
  });
  win.add(code); stage.add(win, slab);

  stage.onFrame(() => {
    const on = stage.pointer.active.value;
    const yaw = on ? (stage.pointer.x.value - 0.5) * 26 : 0;
    const pitch = on ? (0.5 - stage.pointer.y.value) * 16 : 0;
    win.rotY.springTo(yaw, spring.snappy); win.rotX.springTo(pitch, spring.snappy);
    slab.rotY.springTo(yaw, spring.snappy); slab.rotX.springTo(pitch, spring.snappy);
  });

  stage.act(({ all }) => [
    beat.on(0, code.stream({ duration: beat.dur(3.2) })),
    beat.on(4, all(
      win.opacity.to(0, { duration: 0 }),
      slab.reveal({ duration: beat.dur(1.6), fromZ: -90, fromRotY: -22, fromRotX: 10 }),
      stage.camera.orbitAround(slab, { yaw: 12, pitch: 4, distance: 880, duration: beat.dur(4.4), ease: spring.gentle }),
    )),
  ]);
}`;
}

const DEFAULT_HERO_SNIPPET = buildLiveHeroSnippet('glass');

const CLI_SNIPPET = `# Install the open-source engine for live browser embeds
npm install github:bebou-app/motion

# Install the official Coding-Agent Skill (Claude Code, Antigravity, Cursor, Codex)
npx skills add bebou-app/motion

# Agent video loop: extract reference cues, then inspect GPU contact sheets (<300 ms)
npx bebou-motion extract-ref reference.mp4 --out ref-sheet.png --json ref-cuts.json
npx bebou-motion inspect scene.ts --out sheet.png`;

const PROOF_METRICS = [
  {
    value: '0 KB',
    label: '<video> files on static sites',
    detail: 'Live <BebouStage /> WebGPU embeds',
  },
  {
    value: '< 15 ms',
    label: 'TypeScript hot-swap',
    detail: 'Preserves GPUDevice & playhead t',
  },
  {
    value: '120 Hz',
    label: 'WebGPU native stage',
    detail: '3D Liquid Glass · 0% idle GPU',
  },
] as const;

const USE_CASES = [
  {
    title: 'True 3D Spatial Product Demos',
    description:
      'Compose living Window3D frames, syntax-highlighted CodeStream, Terminal3D, HtmlSurface cards, and minimum-jerk Cursor3D clicks around a full mat4 Camera3D.',
  },
  {
    title: '5 Art-Directed WebGPU Looks',
    description:
      'Switch between Spatial Glass HDR, screen-locked Bayer Dither, Edge-Aligned ASCII, CMYK Halftone, and Pre-Projected 240p Sony PVM CRT with unshaded stylize: false UI.',
  },
  {
    title: 'Coding Agents & Live Embeds',
    description:
      'Let agents iterate in pure TypeScript with extract-ref + inspect contact sheets, embed live <BebouStage /> canvases with 0 KB video, or export 4K60 H.264 MP4s via WebCodecs.',
  },
] as const;

const DIRECTORY_CARDS = [
  {
    href: '/docs/examples',
    title: 'Live GPU Examples (5)',
    meta: 'Spatial Glass · Dither · 240p CRT · Studio IDE · Parallax',
    description:
      '5 interactive <BebouStage /> TypeScript sandboxes running live on a shared WebGPU device. Edit code inline with sub-15ms hot-swap and export MP4s.',
  },
  {
    href: '/docs/shaders',
    title: 'Signature Looks & WGSL',
    meta: '5 WebGPU Looks · Linear HDR · stylize: false',
    description:
      'Reference for spatialGlassLook, ditherLook, asciiLook, halftoneLook, and pixelLook (240p virtual framebuffer + Sony PVM CRT), plus Dual-Kawase bloom and AgX/ACES.',
  },
  {
    href: '/docs/reference',
    title: 'TypeScript Stage API',
    meta: 'Stage · Camera3D · LiquidGlass3D · Beats · <BebouStage />',
    description:
      'Complete API guide for dual-mode Prop<T>, stage.beats(bpm), Camera3D.orbitAround(), raymarched 3D Liquid Glass, composable motion blocks, living UI nodes, and MP4 export.',
  },
] as const;

const TOC: TocItem[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'live-stage', label: 'Live 25-Line Stage' },
  { id: 'quickstart', label: 'Install & Agent Loop' },
  { id: 'explore', label: 'Explore the Docs' },
];

export default function DocsOverview() {
  const [activeLook, setActiveLook] = useState<QuickLookId>('glass');
  const [code, setCode] = useState(DEFAULT_HERO_SNIPPET);
  const [liveCode, setLiveCode] = useState(DEFAULT_HERO_SNIPPET);
  const [playing, setPlaying] = useState(true);
  const [gpuActive, setGpuActive] = useState(false);
  const [liveFps, setLiveFps] = useState(60);
  const [swapMs, setSwapMs] = useState<number | null>(null);
  const [compileError, setCompileError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const editorRef = useRef<CodeEditorHandle | null>(null);
  const controllerRef = useRef<BebouStageController | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastFpsUpdateRef = useRef<number>(0);

  useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, []);

  const handleEdit = (next: string) => {
    setCode(next);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      setLiveCode(next);
    }, 10);
  };

  const handleSelectLook = (lookId: QuickLookId) => {
    setActiveLook(lookId);
    const next = buildLiveHeroSnippet(lookId);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    setCode(next);
    setLiveCode(next);
  };

  const handleReset = () => {
    handleSelectLook('glass');
    controllerRef.current?.seek(0);
    controllerRef.current?.play();
    setPlaying(true);
  };

  const handleTogglePlay = () => {
    const ctrl = controllerRef.current;
    if (!ctrl) return;
    if (playing) {
      ctrl.pause();
      setPlaying(false);
    } else {
      ctrl.play();
      setPlaying(true);
    }
  };

  const handleCopy = () => {
    navigator.clipboard?.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  const handleReady = useCallback((_handles: Record<string, unknown>, ctrl: BebouStageController) => {
    controllerRef.current = ctrl;
    setGpuActive(ctrl.usedWebGPU);
  }, []);

  const handleFrame = useCallback((info: { timeSec: number; fps: number; usedWebGPU: boolean }) => {
    const now = performance.now();
    if (now - lastFpsUpdateRef.current >= 200) {
      lastFpsUpdateRef.current = now;
      setLiveFps(Math.round(info.fps));
      setGpuActive(info.usedWebGPU);
    }
  }, []);

  const handleCompile = useCallback((info: BebouStageCompileInfo) => {
    const total = Number(((info.elapsedMs ?? 0) + (info.swapMs ?? 0)).toFixed(1));
    setSwapMs(total);
    if (info.ok) {
      setCompileError(null);
    } else {
      setCompileError(info.line ? `Line ${info.line}: ${info.error}` : info.error ?? 'Compile error');
    }
  }, []);

  return (
    <DocsShell toc={TOC} next={{ href: '/docs/examples', label: 'Live GPU Examples' }}>
      <article className="docs-article">
        <section className="doc-intro" id="overview">
          <div className="doc-opening">
            <div className="doc-opening-copy">
              <h1 className="doc-headline">
                TypeScript + WebGPU 3D motion engine for coding agents &amp; live 120Hz web embeds.
              </h1>
              <p className="doc-lead">
                Zero React scaffold, zero FFmpeg, zero <code>&lt;video&gt;</code> tags. Write one reactive TypeScript
                scene with true 3D <code>Camera3D</code> choreography, raymarched 3D <code>LiquidGlass3D</code>,
                beat-synced composable blocks, and 5 art-directed WebGPU Looks. Run it live at 120 Hz via{' '}
                <code>&lt;BebouStage /&gt;</code> or export deterministic 4K60 H.264 MP4s straight from the browser.
              </p>
              <div className="doc-actions">
                <Link className="btn primary doc-cta" href="/">
                  Open Studio
                </Link>
                <Link className="btn doc-cta" href="/docs/examples">
                  Browse Live Examples
                </Link>
                <a
                  className="author-link doc-gh-link"
                  href="https://github.com/bebou-app/motion"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  GitHub
                </a>
              </div>
            </div>

            <dl className="doc-proof" aria-label="Engine performance specifications">
              {PROOF_METRICS.map((item) => (
                <div key={item.value} className="doc-proof-cell">
                  <dt className="doc-proof-val">{item.value}</dt>
                  <dd className="doc-proof-meta">
                    <span className="doc-proof-lbl">{item.label}</span>
                    <span className="doc-proof-detail">{item.detail}</span>
                  </dd>
                </div>
              ))}
            </dl>
          </div>

          <div className="doc-usecases" aria-label="Primary workflows">
            {USE_CASES.map((item) => (
              <div key={item.title} className="doc-usecase">
                <h2>{item.title}</h2>
                <p>{item.description}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="doc-section" id="live-stage">
          <div className="doc-sec-hdr">
            <h2>Live 25-Line TypeScript Stage</h2>
            <p className="hint">
              Edit the TypeScript on the left for sub-15 ms hot-swap, switch WebGPU Looks, or move your pointer over
              the live <code>&lt;BebouStage /&gt;</code> canvas on the right.
            </p>
          </div>

          <div className="doc-live-split">
            <div className="doc-code-card">
              <div className="doc-code-head">
                <h3>hero.ts · Live Editable</h3>
                <div className="doc-code-tools">
                  {swapMs !== null && !compileError && (
                    <span className="doc-swap-pill">{swapMs} ms</span>
                  )}
                  <button
                    type="button"
                    className="btn chip-btn doc-copy-btn"
                    onClick={handleReset}
                  >
                    Reset
                  </button>
                  <button
                    type="button"
                    className={`btn chip-btn doc-copy-btn${copied ? ' is-copied' : ''}`}
                    onClick={handleCopy}
                  >
                    {copied ? 'Copied' : 'Copy'}
                  </button>
                </div>
              </div>
              <CodeEditor
                ref={editorRef}
                value={code}
                onChange={handleEdit}
                language="typescript"
                className="doc-code-editor doc-live-editor"
                ariaLabel="Live editable TypeScript scene"
              />
              {compileError && (
                <div className="doc-live-err" role="alert">
                  {compileError}
                </div>
              )}
            </div>

            <div className="doc-stage-card">
              <div className="doc-code-head">
                <h3>
                  Live <code>&lt;BebouStage /&gt;</code> · 0 KB MP4
                </h3>
                <div className="doc-code-tools">
                  <span className="doc-swap-pill">
                    {gpuActive ? 'WebGPU' : '2D'} · {liveFps} fps
                  </span>
                  <button
                    type="button"
                    className="btn chip-btn doc-copy-btn"
                    onClick={handleTogglePlay}
                  >
                    {playing ? 'Pause' : 'Play'}
                  </button>
                </div>
              </div>
              <div className="doc-stage-viewport">
                <BebouStage
                  code={liveCode}
                  width={960}
                  height={540}
                  duration={5.6}
                  background="#F5F5F7"
                  autoplay
                  loop
                  interactive
                  pauseWhenHidden
                  onReady={handleReady}
                  onFrame={handleFrame}
                  onCompile={handleCompile}
                />
              </div>
              <div className="doc-stage-bar">
                <span className="doc-stage-hint">Move pointer to tilt · Switch Look:</span>
                <div className="doc-look-chips" role="group" aria-label="Switch WebGPU Look">
                  {(['glass', 'dither', 'crt'] as const).map((id) => (
                    <button
                      key={id}
                      type="button"
                      className={`btn chip-btn doc-copy-btn${activeLook === id ? ' is-active-look' : ''}`}
                      onClick={() => handleSelectLook(id)}
                    >
                      {LOOK_SNIPPETS[id].label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="doc-section" id="quickstart">
          <div className="doc-sec-hdr">
            <h2>Install &amp; Coding-Agent Loop</h2>
            <p className="hint">
              Drop <code>mountBebouStage</code> into any static site or install the skill so your coding agent can
              inspect rendered contact sheets in under 300 ms.
            </p>
          </div>
          <DocsCodeBlock
            title="Install, Agent Skill & CLI"
            code={CLI_SNIPPET}
            language="shell"
            ariaLabel="Install and Agent Skill shell snippet"
          />
        </section>

        <section className="doc-section" id="explore">
          <div className="doc-sec-hdr">
            <h2>Explore the Docs</h2>
            <p className="hint">
              Inspect live sandboxes, the 5 WebGPU Looks, and the complete reactive TypeScript Stage API.
            </p>
          </div>
          <div className="docs-dir-grid">
            {DIRECTORY_CARDS.map((card) => (
              <Link key={card.href} href={card.href} className="docs-dir-card">
                <div className="docs-dir-head">
                  <h3>{card.title}</h3>
                  <span className="docs-dir-meta">{card.meta}</span>
                </div>
                <p>{card.description}</p>
              </Link>
            ))}
          </div>
        </section>
      </article>
    </DocsShell>
  );
}
