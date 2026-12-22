'use client';

import { useEffect, useRef, useState } from 'react';
import DocsShell from '@/components/DocsShell';
import LiveDocSandbox from '@/components/LiveDocSandbox';
import { parseFpsFlag, type RenderResolution } from '@/lib/perfStats';
import { V2_TEMPLATES } from '@/lib/v2Templates';

export default function DocsExamples() {
  const [showFpsHud, setShowFpsHud] = useState(false);
  const [resolution, setResolution] = useState<RenderResolution>('1080p');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const fabWrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (typeof window !== 'undefined' && parseFpsFlag(window.location.search)) {
      setShowFpsHud(true);
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSettingsOpen(false);
    };
    const onPointerDown = (e: MouseEvent) => {
      if (fabWrapRef.current && !fabWrapRef.current.contains(e.target as Node)) {
        setSettingsOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onPointerDown);
    };
  }, []);

  const toggleFpsHud = () => {
    setShowFpsHud((prev) => {
      const next = !prev;
      if (typeof window !== 'undefined') {
        const url = new URL(window.location.href);
        if (next) url.searchParams.set('fps', '1');
        else url.searchParams.delete('fps');
        window.history.replaceState({}, '', url.toString());
      }
      return next;
    });
  };

  return (
    <DocsShell
      wide
      prev={{ href: '/docs', label: 'Overview & Quickstart' }}
      next={{ href: '/docs/shaders', label: 'Signature Looks & WGSL' }}
    >
      <div className="docs-article docs-examples-page">
        <header className="docs-page-head">
          <h1>Live GPU Blocks &amp; Examples</h1>
          <p className="doc-lead">
            Every block below runs live at 120 Hz WebGPU in the browser from editable TypeScript and copies straight
            into a <code>&lt;BebouStage /&gt;</code> embed or 4K60 MP4 export — zero pre-recorded video files.
            Off-screen stages pause automatically via <code>IntersectionObserver</code>.
          </p>
        </header>

        <div className="docs-filter-bar">
          <nav className="shader-jump-bar" aria-label="Jump to example sandbox">
            {V2_TEMPLATES.map((tpl) => (
              <a key={tpl.id} className="shader-jump-chip" href={`#${tpl.id}`}>
                <span>{tpl.shortTitle}</span>
                <code className="shader-jump-preset">{tpl.duration.toFixed(1)}s</code>
              </a>
            ))}
          </nav>
        </div>

        <section className="docs-style-group">
          <div className="doc-examples">
            {V2_TEMPLATES.map((tpl) => (
              <LiveDocSandbox
                key={tpl.id}
                template={tpl}
                showFpsHud={showFpsHud}
                resolution={resolution}
              />
            ))}
          </div>
        </section>
      </div>

      <div ref={fabWrapRef} className="gpu-fab-wrap">
        {settingsOpen && (
          <section className="gpu-popover" aria-label="WebGPU render settings">
            <div className="gpu-pop-head">
              <h3>Embed &amp; Export Settings</h3>
              <button
                type="button"
                className="btn chip-btn"
                onClick={() => setSettingsOpen(false)}
                aria-label="Close WebGPU settings"
              >
                Close
              </button>
            </div>

            <div className="gpu-pop-row">
              <span className="gpu-row-lbl">MP4 Export Resolution</span>
              <div className="seg" role="group" aria-label="Output resolution">
                {(['720p', '1080p', '4k'] as const).map((res) => (
                  <button
                    key={res}
                    type="button"
                    aria-pressed={resolution === res}
                    onClick={() => setResolution(res)}
                  >
                    {res.toUpperCase()}
                  </button>
                ))}
              </div>
              <span className="gpu-row-hint">
                Live canvases share one singleton WebGPU device and pause automatically when scrolled off-screen.
              </span>
            </div>

            <label className="tg">
              <input type="checkbox" checked={showFpsHud} onChange={toggleFpsHud} />
              <span>Show FPS HUD overlay on canvases (?fps=1)</span>
            </label>
          </section>
        )}

        <button
          type="button"
          className="gpu-fab"
          aria-expanded={settingsOpen}
          aria-label="Open WebGPU render settings"
          onClick={() => setSettingsOpen((o) => !o)}
        >
          <span className="gpu-dot" aria-hidden="true" />
          <span>GPU Settings · {resolution.toUpperCase()}</span>
        </button>
      </div>
    </DocsShell>
  );
}
