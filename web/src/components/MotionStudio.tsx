'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import CodeEditor, { type CodeEditorHandle } from '@/components/CodeEditor';
import {
  asciiLook,
  compileLiveSceneTs,
  ditherLook,
  exportStageToMp4,
  halftoneLook,
  loadSoundtrack,
  macroScreenLook,
  mountBebouStage,
  pixelLook,
  spatialGlassLook,
  spring,
  type BaseStageLook,
  type BebouStageController,
  type ExportStageToMp4Result,
  type Soundtrack,
} from 'bebou-motion';
import { SoundtrackPlayer } from '@/lib/audioSync';
import {
  computeResolutionScale,
  formatOutputDimensions,
  parseFpsFlag,
  type RenderResolution,
} from '@/lib/perfStats';
import {
  extractLiveHandles,
  formatBytes,
  formatRangeSeconds,
  formatTime,
  parseStudioTimeRange,
  type InspectedHandle,
} from '@/lib/studioHelpers';
import {
  V2_TEMPLATES,
  buildBebouStageEmbedSnippet,
  getV2TemplateById,
} from '@/lib/v2Templates';

type LookOverrideId =
  | 'scene'
  | 'spatialGlass'
  | 'macroScreen'
  | 'dither'
  | 'ascii'
  | 'halftone'
  | 'pixelCrt'
  | 'cleanHdr';

const LOOK_OVERRIDE_CHOICES: ReadonlyArray<readonly [LookOverrideId, string]> = [
  ['scene', 'Scene Default'],
  ['spatialGlass', 'Spatial Glass'],
  ['macroScreen', 'Macro OLED'],
  ['dither', 'Dither'],
  ['ascii', 'Edge-ASCII'],
  ['halftone', 'Halftone'],
  ['pixelCrt', 'Pixel CRT'],
  ['cleanHdr', 'Clean HDR'],
];

function createLookOverride(id: LookOverrideId): BaseStageLook | undefined {
  switch (id) {
    case 'spatialGlass':
      return spatialGlassLook({
        ior: 1.14,
        rimSpecular: 0.7,
        bloomIntensity: 0.42,
        edgeChromatic: 0.16,
      });
    case 'macroScreen':
      return macroScreenLook({
        bloomIntensity: 0.48,
        bloomThreshold: 0.65,
        anamorphicStreak: 0.28,
        chromaticAberration: 0.42,
        vignette: 0.62,
      });
    case 'dither':
      return ditherLook({ mode: 'bayer4', palette: 'nothingRed', cellSize: 3, mix: 1 });
    case 'ascii':
      return asciiLook({ cellSize: 10, colorMode: 'tinted', mix: 1 });
    case 'halftone':
      return halftoneLook({ cellSize: 8, mix: 1 });
    case 'pixelCrt':
      return pixelLook({ virtualHeight: 240, palette: 'amberP3', crt: true });
    case 'cleanHdr':
      return undefined;
    case 'scene':
    default:
      return undefined;
  }
}

declare global {
  interface Window {
    bebouStage?: BebouStageController;
    stage?: BebouStageController['stage'];
    handles?: Record<string, unknown>;
  }
}

const STAGE_WIDTH = 1280;
const STAGE_HEIGHT = 720;

export default function MotionStudio() {
  const defaultTemplate = V2_TEMPLATES[0];

  const [activeId, setActiveId] = useState<string>(defaultTemplate.id);
  const [sourceText, setSourceText] = useState<string>(defaultTemplate.code);
  const [sourceDirty, setSourceDirty] = useState<boolean>(false);
  const [compileError, setCompileError] = useState<string | null>(null);
  const [compileMs, setCompileMs] = useState<number>(0);
  const [copiedSource, setCopiedSource] = useState<boolean>(false);
  const [copiedEmbed, setCopiedEmbed] = useState<boolean>(false);

  const [playing, setPlaying] = useState<boolean>(true);
  const [timeSec, setTimeSec] = useState<number>(0);
  const [durationSec, setDurationSec] = useState<number>(defaultTemplate.duration);
  const [liveFps, setLiveFps] = useState<number>(60);
  const [backingRes, setBackingRes] = useState<string>('');
  const [gpuActive, setGpuActive] = useState<boolean>(false);
  const [showFpsHud, setShowFpsHud] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);

  const [lookOverride, setLookOverride] = useState<LookOverrideId>('scene');
  const [inspectedHandles, setInspectedHandles] = useState<InspectedHandle[]>([]);

  const [soundtrackMeta, setSoundtrackMeta] = useState<{
    name: string;
    durationSec: number;
    analysisMs: number;
  } | null>(null);
  const [soundtrackLoading, setSoundtrackLoading] = useState<boolean>(false);
  const [soundtrackError, setSoundtrackError] = useState<string | null>(null);
  const [audioMuted, setAudioMuted] = useState<boolean>(false);
  const [audioDragging, setAudioDragging] = useState<boolean>(false);

  const [resolution, setResolution] = useState<RenderResolution>('1080p');
  const [exportFps, setExportFps] = useState<60 | 120>(60);
  const [rangeFromInput, setRangeFromInput] = useState<string>('0');
  const [rangeToInput, setRangeToInput] = useState<string>(() =>
    formatRangeSeconds(defaultTemplate.duration)
  );
  const [exporting, setExporting] = useState<boolean>(false);
  const [exportProgress, setExportProgress] = useState<number>(0);
  const [exportError, setExportError] = useState<string | null>(null);
  const [lastExport, setLastExport] = useState<ExportStageToMp4Result | null>(null);

  const [codeOpen, setCodeOpen] = useState<boolean>(true);
  const [panelOpen, setPanelOpen] = useState<boolean>(true);
  const [templatesOpen, setTemplatesOpen] = useState<boolean>(true);

  const stageWrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const editorRef = useRef<CodeEditorHandle | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const controllerRef = useRef<BebouStageController | null>(null);
  const soundtrackRef = useRef<Soundtrack | null>(null);
  const soundtrackReqIdRef = useRef<number>(0);
  const audioPlayerRef = useRef<SoundtrackPlayer | null>(null);
  const prevFrameTimeRef = useRef<number>(0);
  const sceneLookBackupRef = useRef<BebouStageController['stage']['look']>(undefined);
  const lookOverrideRef = useRef<LookOverrideId>('scene');
  const compileTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastUiFrameMsRef = useRef<number>(0);

  const getAudioPlayer = useCallback((): SoundtrackPlayer => {
    if (!audioPlayerRef.current) {
      audioPlayerRef.current = new SoundtrackPlayer();
    }
    return audioPlayerRef.current;
  }, []);

  lookOverrideRef.current = lookOverride;

  const activeTemplate = useMemo(
    () => getV2TemplateById(activeId) ?? defaultTemplate,
    [activeId, defaultTemplate]
  );

  const syncWindowGlobals = useCallback((ctrl: BebouStageController | null) => {
    if (typeof window === 'undefined') return;
    if (ctrl) {
      window.bebouStage = ctrl;
      window.stage = ctrl.stage;
      window.handles = ctrl.handles;
    } else {
      delete window.bebouStage;
      delete window.stage;
      delete window.handles;
    }
  }, []);

  const applyLookToController = useCallback(
    (ctrl: BebouStageController, nextLook: LookOverrideId) => {
      if (nextLook === 'scene') {
        ctrl.stage.look = sceneLookBackupRef.current;
      } else if (nextLook === 'cleanHdr') {
        ctrl.stage.look = undefined;
      } else {
        ctrl.stage.look = createLookOverride(nextLook);
      }
      if (!ctrl.isPlaying()) {
        ctrl.seek(ctrl.getTime());
      }
    },
    []
  );

  // Sync mobile drawer defaults + ?fps=1 flag + fullscreen listener
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (window.innerWidth < 1024) {
      setCodeOpen(false);
      setPanelOpen(false);
    }
    if (parseFpsFlag(window.location.search)) {
      setShowFpsHud(true);
    }
    const onFsChange = () => {
      setIsFullscreen(document.fullscreenElement === stageWrapRef.current);
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Mount live 120Hz WebGPU stage once
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cancelled = false;

    const compiled = compileLiveSceneTs(defaultTemplate.code);
    setCompileMs(Number(compiled.elapsedMs.toFixed(1)));
    const initialFn = compiled.ok ? compiled.sceneFn : () => ({});
    if (!compiled.ok) {
      setCompileError(compiled.error);
    }

    void mountBebouStage(canvas, initialFn, {
      width: STAGE_WIDTH,
      height: STAGE_HEIGHT,
      fps: 60,
      duration: defaultTemplate.duration,
      background: defaultTemplate.background,
      autoplay: true,
      loop: true,
      interactive: true,
      pauseWhenHidden: false,
      onReady: (handles, ctrl) => {
        if (cancelled) return;
        sceneLookBackupRef.current = ctrl.stage.look;
        if (soundtrackRef.current) {
          ctrl.stage.useSoundtrack(soundtrackRef.current);
        }
        setGpuActive(ctrl.usedWebGPU);
        setDurationSec(ctrl.getDuration());
        setInspectedHandles(extractLiveHandles(handles));
        syncWindowGlobals(ctrl);
      },
      onFrame: (info) => {
        if (cancelled) return;
        // Re-sync WebAudio when the visual stage wraps back to t = 0
        if (info.timeSec < prevFrameTimeRef.current - 0.25 && soundtrackRef.current) {
          audioPlayerRef.current?.play(info.timeSec);
        }
        prevFrameTimeRef.current = info.timeSec;
        const now = performance.now();
        if (now - lastUiFrameMsRef.current >= 100) {
          lastUiFrameMsRef.current = now;
          setTimeSec(info.timeSec);
          setLiveFps(Math.round(info.fps));
          setGpuActive(info.usedWebGPU);
          if (info.backingWidth && info.backingHeight) {
            const tier = info.qualityTier === 'mobile' ? ' · mobile' : '';
            setBackingRes(`${info.backingWidth}×${info.backingHeight}${tier}`);
          }
        }
      },
      onError: (err) => {
        if (!cancelled) {
          setCompileError(err.message);
        }
      },
    }).then((ctrl) => {
      if (cancelled) {
        ctrl.dispose();
        return;
      }
      controllerRef.current = ctrl;
      syncWindowGlobals(ctrl);
    });

    return () => {
      cancelled = true;
      soundtrackReqIdRef.current++;
      if (compileTimerRef.current) clearTimeout(compileTimerRef.current);
      audioPlayerRef.current?.dispose();
      audioPlayerRef.current = null;
      controllerRef.current?.dispose();
      controllerRef.current = null;
      syncWindowGlobals(null);
    };
  }, [defaultTemplate, syncWindowGlobals]);

  const hotSwapCode = useCallback(
    (code: string, opts?: { duration?: number; background?: string; resetPlayhead?: boolean }) => {
      const ctrl = controllerRef.current;
      const compiled = compileLiveSceneTs(code);
      if (!compiled.ok) {
        setCompileMs(Number(compiled.elapsedMs.toFixed(1)));
        setCompileError(
          compiled.line ? `Line ${compiled.line}: ${compiled.error}` : compiled.error
        );
        return;
      }

      if (!ctrl) {
        setCompileMs(Number(compiled.elapsedMs.toFixed(1)));
        setCompileError(null);
        return;
      }

      const swap = ctrl.hotSwap(compiled.sceneFn, {
        ...(opts?.duration !== undefined ? { duration: opts.duration } : {}),
        ...(opts?.background !== undefined ? { background: opts.background } : {}),
        beforeRender: (nextStage) => {
          sceneLookBackupRef.current = nextStage.look;
          const ov = lookOverrideRef.current;
          if (ov === 'cleanHdr') {
            nextStage.look = undefined;
          } else if (ov !== 'scene') {
            nextStage.look = createLookOverride(ov);
          }
          if (soundtrackRef.current) {
            nextStage.useSoundtrack(soundtrackRef.current);
          }
        },
      });

      const totalMs = Number((compiled.elapsedMs + swap.swapMs).toFixed(1));
      setCompileMs(totalMs);

      if (!swap.ok) {
        setCompileError(swap.error ?? 'Scene execution failed.');
        return;
      }

      setCompileError(null);

      const nextDur = ctrl.getDuration();
      setDurationSec(nextDur);
      setInspectedHandles(extractLiveHandles(swap.handles));
      syncWindowGlobals(ctrl);

      if (opts?.resetPlayhead) {
        ctrl.seek(0);
        setTimeSec(0);
        setRangeFromInput('0');
        setRangeToInput(formatRangeSeconds(nextDur));
        audioPlayerRef.current?.seek(0, ctrl.isPlaying());
      }
    },
    [applyLookToController, syncWindowGlobals]
  );

  const handleSourceEdit = useCallback(
    (next: string) => {
      setSourceText(next);
      setSourceDirty(true);
      if (compileTimerRef.current) clearTimeout(compileTimerRef.current);
      compileTimerRef.current = setTimeout(() => {
        hotSwapCode(next);
      }, 10);
    },
    [hotSwapCode]
  );

  const selectTemplate = useCallback(
    (id: string) => {
      const tpl = getV2TemplateById(id);
      if (!tpl) return;
      if (compileTimerRef.current) clearTimeout(compileTimerRef.current);
      setActiveId(tpl.id);
      setSourceText(tpl.code);
      setSourceDirty(false);
      setLookOverride('scene');
      lookOverrideRef.current = 'scene';
      setLastExport(null);
      setExportError(null);
      hotSwapCode(tpl.code, {
        duration: tpl.duration,
        background: tpl.background,
        resetPlayhead: true,
      });
    },
    [hotSwapCode]
  );

  const resetActiveSource = useCallback(() => {
    setSourceText(activeTemplate.code);
    setSourceDirty(false);
    hotSwapCode(activeTemplate.code, {
      duration: activeTemplate.duration,
      background: activeTemplate.background,
    });
  }, [activeTemplate, hotSwapCode]);

  const handleLookChange = useCallback(
    (next: LookOverrideId) => {
      setLookOverride(next);
      lookOverrideRef.current = next;
      const ctrl = controllerRef.current;
      if (ctrl) {
        applyLookToController(ctrl, next);
      }
    },
    [applyLookToController]
  );

  const togglePlay = useCallback(() => {
    const ctrl = controllerRef.current;
    if (!ctrl) return;
    if (ctrl.isPlaying()) {
      ctrl.pause();
      setPlaying(false);
      audioPlayerRef.current?.pause();
    } else {
      ctrl.play();
      setPlaying(true);
      audioPlayerRef.current?.play(ctrl.getTime());
    }
  }, []);

  const handleScrub = useCallback((t: number) => {
    const ctrl = controllerRef.current;
    setTimeSec(t);
    ctrl?.seek(t);
    audioPlayerRef.current?.seek(t, ctrl?.isPlaying() ?? false);
  }, []);

  const handleSoundtrackFile = useCallback(async (file: File) => {
    const reqId = ++soundtrackReqIdRef.current;
    setSoundtrackLoading(true);
    setSoundtrackError(null);
    const t0 = performance.now();
    try {
      const track = await loadSoundtrack(file);
      if (reqId !== soundtrackReqIdRef.current) return;
      const analysisMs = Math.max(1, Math.round(performance.now() - t0));
      soundtrackRef.current = track;
      setSoundtrackMeta({
        name: file.name,
        durationSec: track.durationSec,
        analysisMs,
      });
      const player = getAudioPlayer();
      player.setTrack(track);
      const ctrl = controllerRef.current;
      if (ctrl) {
        ctrl.stage.useSoundtrack(track);
        if (ctrl.isPlaying()) {
          player.play(ctrl.getTime());
        } else {
          ctrl.renderNow();
        }
      }
    } catch (err) {
      if (reqId !== soundtrackReqIdRef.current) return;
      setSoundtrackError(
        err instanceof Error ? err.message : 'Could not decode audio file.'
      );
    } finally {
      if (reqId === soundtrackReqIdRef.current) {
        setSoundtrackLoading(false);
      }
    }
  }, [getAudioPlayer]);

  const clearSoundtrack = useCallback(() => {
    soundtrackReqIdRef.current++;
    soundtrackRef.current = null;
    setSoundtrackMeta(null);
    setSoundtrackError(null);
    setSoundtrackLoading(false);
    audioPlayerRef.current?.setTrack(null);
    const ctrl = controllerRef.current;
    if (ctrl) {
      ctrl.stage.useSoundtrack(null);
      if (!ctrl.isPlaying()) {
        ctrl.renderNow();
      }
    }
  }, []);

  const toggleAudioMute = useCallback(() => {
    setAudioMuted((prev) => {
      const next = !prev;
      audioPlayerRef.current?.setMuted(next);
      return next;
    });
  }, []);

  const toggleFullscreen = useCallback(async () => {
    const el = stageWrapRef.current;
    if (!el) return;
    try {
      if (document.fullscreenElement === el) {
        await document.exitFullscreen();
      } else {
        await el.requestFullscreen();
      }
    } catch {
      // Ignore if fullscreen is blocked
    }
  }, []);

  const toggleFpsHud = useCallback(() => {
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
  }, []);

  const toggleCodePane = useCallback(() => {
    setCodeOpen((open) => {
      const next = !open;
      if (next && typeof window !== 'undefined' && window.innerWidth < 1024) {
        setPanelOpen(false);
      }
      return next;
    });
  }, []);

  const toggleRenderPane = useCallback(() => {
    setPanelOpen((open) => {
      const next = !open;
      if (next && typeof window !== 'undefined' && window.innerWidth < 1024) {
        setCodeOpen(false);
      }
      return next;
    });
  }, []);

  // Keyboard shortcuts when focus is outside inputs/editor
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable ||
          target.closest('.cm-editor'))
      ) {
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === '0') {
        handleScrub(0);
      } else if (e.key === 'f' || e.key === 'F') {
        void toggleFullscreen();
      } else if (e.key === 'c' || e.key === 'C') {
        toggleCodePane();
      } else if (e.key === 'e' || e.key === 'E') {
        toggleRenderPane();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleScrub, toggleCodePane, toggleFullscreen, togglePlay, toggleRenderPane]);

  const rangeCheck = useMemo(
    () => parseStudioTimeRange(durationSec, rangeFromInput, rangeToInput),
    [durationSec, rangeFromInput, rangeToInput]
  );

  const defaultRangeToInput = useMemo(() => formatRangeSeconds(durationSec), [durationSec]);
  const isRangeDefault =
    rangeCheck.ok && !rangeCheck.isSliced;
  const rangeSummary = rangeCheck.ok
    ? `${formatRangeSeconds(rangeCheck.durationSec)}s`
    : 'Invalid';

  const handleExport = useCallback(async () => {
    const ctrl = controllerRef.current;
    if (!ctrl || !rangeCheck.ok) return;
    const wasPlaying = ctrl.isPlaying();
    const resumeTime = ctrl.getTime();
    if (wasPlaying) {
      ctrl.pause();
      setPlaying(false);
      audioPlayerRef.current?.pause();
    }
    setExporting(true);
    setExportProgress(0);
    setExportError(null);
    try {
      const pixelScale = computeResolutionScale(STAGE_HEIGHT, resolution);
      const res = await exportStageToMp4(ctrl.stage, {
        fps: exportFps,
        from: rangeCheck.fromSec,
        to: rangeCheck.toSec,
        pixelScale,
        preferWebGPU: true,
        soundtrack: soundtrackRef.current ?? undefined,
        onProgress: (p) => setExportProgress(p),
      });
      setLastExport(res);
      const url = URL.createObjectURL(res.blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${activeId}-${resolution}-${exportFps}fps.mp4`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'MP4 export failed.');
    } finally {
      ctrl.seek(resumeTime);
      if (wasPlaying) {
        ctrl.play();
        setPlaying(true);
        audioPlayerRef.current?.play(resumeTime);
      }
      setExporting(false);
    }
  }, [activeId, exportFps, rangeCheck, resolution]);

  const copySource = useCallback(() => {
    navigator.clipboard?.writeText(sourceText);
    setCopiedSource(true);
    setTimeout(() => setCopiedSource(false), 1400);
  }, [sourceText]);

  const copyEmbedSnippet = useCallback(() => {
    const snippet = buildBebouStageEmbedSnippet(sourceText, {
      width: STAGE_WIDTH,
      height: STAGE_HEIGHT,
      duration: durationSec,
      background: activeTemplate.background,
    });
    navigator.clipboard?.writeText(snippet);
    setCopiedEmbed(true);
    setTimeout(() => setCopiedEmbed(false), 1600);
  }, [activeTemplate.background, durationSec, sourceText]);

  const resetAllLiveHandles = useCallback(() => {
    const ctrl = controllerRef.current;
    if (!ctrl) return;
    ctrl.stage.resetLive();
    if (!ctrl.isPlaying()) {
      ctrl.seek(ctrl.getTime());
    }
  }, []);

  return (
    <div className="studio-shell">
      <header className="studio-topbar">
        <div className="studio-group">
          <div className="studio-brand">
            <img src="/favicon.svg" alt="" width={28} height={28} />
            <h1>Motion</h1>
            <nav className="studio-brand-links" aria-label="Links">
              <Link className="author-link" href="/docs">
                Docs
              </Link>
              <a className="author-link" href="https://bebou.app">
                bebou.app
              </a>
              <a
                className="author-link"
                href="https://x.com/pierre_paci"
                target="_blank"
                rel="noopener noreferrer"
              >
                @pierre_paci
              </a>
            </nav>
          </div>
          <span className="studio-sep" aria-hidden="true" />
          <button
            type="button"
            className="btn studio-btn"
            aria-pressed={codeOpen}
            title="Toggle Code pane (C)"
            onClick={toggleCodePane}
          >
            Code
          </button>
        </div>

        <div className="studio-group">
          <button
            type="button"
            className="btn studio-btn"
            aria-pressed={showFpsHud}
            title="Toggle FPS HUD overlay (?fps=1)"
            onClick={toggleFpsHud}
          >
            FPS HUD
          </button>
          <span className="studio-sep" aria-hidden="true" />
          <button
            type="button"
            className={`btn studio-btn${!panelOpen ? ' primary' : ''}`}
            disabled={exporting || !rangeCheck.ok}
            title={!rangeCheck.ok ? rangeCheck.error : undefined}
            onClick={handleExport}
          >
            {exporting ? `${Math.round(exportProgress * 100)}%` : `Export ${resolution.toUpperCase()}`}
          </button>
          <button
            type="button"
            className="btn studio-btn"
            aria-pressed={panelOpen}
            title="Toggle Inspector pane (E)"
            onClick={toggleRenderPane}
          >
            Inspector
          </button>
        </div>
      </header>

      <div className="studio-workspace">
        {codeOpen && (
          <aside className="studio-pane studio-pane-left" aria-label="TypeScript scene editor and templates">
            <div className="studio-editor-sec">
              <div className="studio-pane-head">
                <div className="studio-head-left">
                  <strong style={{ fontSize: 12 }}>scene.ts</strong>
                  <span className={compileError ? 'bad studio-status' : 'ok studio-status'}>
                    {compileError
                      ? 'Compile error'
                      : `${sourceDirty ? 'Live · Edited' : 'Live'} · ${compileMs.toFixed(1)} ms`}
                  </span>
                </div>
                <div className="studio-head-actions">
                  <button
                    type="button"
                    className="btn chip-btn"
                    title="Find and replace (Cmd/Ctrl+F)"
                    onClick={() => editorRef.current?.toggleSearch()}
                  >
                    Find
                  </button>
                  {sourceDirty && (
                    <button
                      type="button"
                      className="btn chip-btn"
                      title="Reset edits to selected template"
                      onClick={resetActiveSource}
                    >
                      Reset
                    </button>
                  )}
                  <button type="button" className="btn chip-btn" onClick={copySource}>
                    {copiedSource ? 'Copied' : 'Copy'}
                  </button>
                  <button
                    type="button"
                    className="btn chip-btn studio-mobile-close"
                    aria-label="Close code pane"
                    onClick={() => setCodeOpen(false)}
                  >
                    ×
                  </button>
                </div>
              </div>

              <CodeEditor
                ref={editorRef}
                value={sourceText}
                language="typescript"
                onChange={handleSourceEdit}
                className="studio-cm"
                ariaLabel="TypeScript scene source code"
              />

              {compileError && <div className="studio-editor-err">{compileError}</div>}

              <div className="studio-editor-foot">
                <span>Ref:</span>
                <Link href="/docs/reference#stage">Stage</Link>
                <Link href="/docs/reference#camera">Camera3D</Link>
                <Link href="/docs/shaders">Looks</Link>
                <Link href="/docs/reference#liquid-glass">LiquidGlass3D</Link>
                <Link href="/docs/examples">Examples</Link>
              </div>
            </div>

            <div className="studio-examples-sec">
              <div className="studio-sec-title">
                <span>Templates ({V2_TEMPLATES.length})</span>
                <button
                  type="button"
                  className="btn studio-tiny-btn"
                  aria-expanded={templatesOpen}
                  onClick={() => setTemplatesOpen((v) => !v)}
                >
                  {templatesOpen ? 'Hide' : 'Show'}
                </button>
              </div>

              {templatesOpen && (
                <div className="studio-examples-grid" role="list" aria-label="Curated v2 TypeScript templates">
                  {V2_TEMPLATES.map((tpl) => (
                    <button
                      key={tpl.id}
                      type="button"
                      className="btn studio-example-btn"
                      aria-pressed={activeId === tpl.id}
                      onClick={() => selectTemplate(tpl.id)}
                    >
                      <span className="studio-ex-row">
                        <span>{tpl.shortTitle}</span>
                        <span className="studio-ex-dur">{tpl.duration.toFixed(1)}s</span>
                      </span>
                      <small>{tpl.badge}</small>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </aside>
        )}

        <main className="studio-main">
          <div className="studio-stage-viewport">
            <div ref={stageWrapRef} className="stage studio-stage is-interactive">
              <canvas ref={canvasRef} width={STAGE_WIDTH} height={STAGE_HEIGHT} />
              {showFpsHud && (
                <div className="fps-hud" aria-live="off">
                  {liveFps} fps · {gpuActive ? 'WebGPU' : 'Canvas 2D'}
                  {backingRes ? ` · ${backingRes}` : ''} · swap {compileMs.toFixed(1)} ms
                </div>
              )}
              <button
                type="button"
                className="fs-icon-btn"
                onClick={toggleFullscreen}
                title={isFullscreen ? 'Exit fullscreen (Esc)' : 'Fullscreen (F)'}
                aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen preview'}
              >
                {isFullscreen ? (
                  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M6 2v4H2M10 2v4h4M6 14v-4H2M10 14v-4h4" />
                  </svg>
                ) : (
                  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M2 6V2h4M14 6V2h-4M2 10v4h4M14 10v4h-4" />
                  </svg>
                )}
              </button>
            </div>
          </div>

          <section className="studio-transport-dock" aria-label="Playback timeline and telemetry">
            <div className="scrubber-wrap">
              <input
                className="scrubber"
                type="range"
                min={0}
                max={durationSec}
                step={1 / 60}
                value={Math.min(durationSec, timeSec)}
                onChange={(e) => handleScrub(Number(e.target.value))}
                aria-label="Timeline scrubber"
              />
            </div>

            <div className="studio-transport-row">
              <div className="transport-group">
                <button
                  type="button"
                  className="btn studio-btn"
                  onClick={togglePlay}
                  title="Play / Pause (Space)"
                >
                  {playing ? 'Pause' : 'Play'}
                </button>
                <button
                  type="button"
                  className="btn studio-btn"
                  onClick={() => handleScrub(0)}
                  title="Restart (0)"
                >
                  0.0s
                </button>
                <span className="time-readout">
                  {formatTime(timeSec)} / {formatTime(durationSec)}
                </span>
                <button
                  type="button"
                  className="studio-cue-pill"
                  title="Click to inspect or override active WebGPU Look"
                  onClick={toggleRenderPane}
                >
                  {lookOverride === 'scene'
                    ? `Look · ${activeTemplate.shortTitle}`
                    : `Override · ${LOOK_OVERRIDE_CHOICES.find(([id]) => id === lookOverride)?.[1] ?? lookOverride}`}
                </button>
              </div>

              <div className="studio-transport-meta">
                <span className={gpuActive ? 'ok' : 'warn'}>
                  {gpuActive ? `WebGPU · ${liveFps} fps` : `Canvas 2D · ${liveFps} fps`}
                </span>
                <button
                  type="button"
                  className="btn studio-btn"
                  onClick={toggleFullscreen}
                  title="Fullscreen (F)"
                >
                  Fullscreen
                </button>
              </div>
            </div>

            {exporting && (
              <div
                className="progress-track"
                role="progressbar"
                aria-valuenow={Math.round(exportProgress * 100)}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <div className="progress-fill" style={{ width: `${Math.round(exportProgress * 100)}%` }} />
              </div>
            )}

            {exportError && <p className="bad studio-dock-note">{exportError}</p>}

            {lastExport && !exporting && (
              <p className="ok studio-dock-note">
                Exported {lastExport.frames} frames ({formatOutputDimensions(STAGE_WIDTH, STAGE_HEIGHT, resolution)} @ {exportFps} fps) in{' '}
                {(lastExport.durationMs / 1000).toFixed(2)}s ({formatBytes(lastExport.bytes)})
              </p>
            )}
          </section>
        </main>

        {panelOpen && (
          <aside className="studio-pane studio-pane-right" aria-label="Look override, live handles, and MP4 export">
            <div className="studio-pane-head">
              <strong>Inspector</strong>
              <button
                type="button"
                className="btn chip-btn studio-mobile-close"
                aria-label="Close inspector"
                onClick={() => setPanelOpen(false)}
              >
                ×
              </button>
            </div>

            <div className="studio-right-scroll">
              <section className="studio-sec">
                <div className="studio-sec-title">
                  <span>Soundtrack</span>
                  <span className="studio-sec-val">
                    {soundtrackMeta ? `${soundtrackMeta.analysisMs} ms FFT` : 'Local · 0 uploads'}
                  </span>
                </div>
                <input
                  ref={audioInputRef}
                  type="file"
                  accept=".mp3,.wav,.ogg,.m4a,audio/*"
                  hidden
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) {
                      void handleSoundtrackFile(file);
                    }
                    e.currentTarget.value = '';
                  }}
                />
                <div
                  className={`studio-audio-drop${audioDragging ? ' is-dragging' : ''}`}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setAudioDragging(true);
                  }}
                  onDragLeave={() => setAudioDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setAudioDragging(false);
                    const file = e.dataTransfer.files?.[0];
                    if (file) {
                      void handleSoundtrackFile(file);
                    }
                  }}
                >
                  {soundtrackMeta ? (
                    <>
                      <div className="studio-audio-meta">
                        <strong className="studio-audio-name" title={soundtrackMeta.name}>
                          {soundtrackMeta.name}
                        </strong>
                        <span className="studio-sec-val">
                          {formatTime(soundtrackMeta.durationSec)} · {soundtrackMeta.analysisMs} ms
                        </span>
                      </div>
                      <div className="transport-group" style={{ gap: 6 }}>
                        <button
                          type="button"
                          className="btn studio-tiny-btn"
                          aria-pressed={audioMuted}
                          onClick={toggleAudioMute}
                        >
                          {audioMuted ? 'Unmute' : 'Mute'}
                        </button>
                        <button
                          type="button"
                          className="btn studio-tiny-btn"
                          disabled={soundtrackLoading}
                          onClick={() => audioInputRef.current?.click()}
                        >
                          Replace
                        </button>
                        <button
                          type="button"
                          className="btn studio-tiny-btn"
                          onClick={clearSoundtrack}
                        >
                          Clear
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      <p className="hint" style={{ margin: 0, fontSize: 11.5 }}>
                        Drop MP3, WAV, OGG, or M4A to drive audio-reactive nodes and mux into MP4.
                      </p>
                      <button
                        type="button"
                        className="btn studio-tiny-btn"
                        disabled={soundtrackLoading}
                        onClick={() => audioInputRef.current?.click()}
                      >
                        {soundtrackLoading ? 'Analyzing…' : 'Choose Audio File'}
                      </button>
                    </>
                  )}
                </div>
                {soundtrackError && <p className="bad studio-range-err">{soundtrackError}</p>}
              </section>

              <section className="studio-sec">
                <div className="studio-sec-title">
                  <span>Look Override</span>
                  {lookOverride !== 'scene' && (
                    <button
                      type="button"
                      className="btn studio-tiny-btn"
                      onClick={() => handleLookChange('scene')}
                    >
                      Reset
                    </button>
                  )}
                </div>
                <div className="chips" role="group" aria-label="WebGPU look override">
                  {LOOK_OVERRIDE_CHOICES.map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      className="btn chip-btn"
                      aria-pressed={lookOverride === id}
                      onClick={() => handleLookChange(id)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </section>

              <section className="studio-sec">
                <div className="studio-sec-title">
                  <span>Live Handles ({inspectedHandles.length})</span>
                  <button
                    type="button"
                    className="btn studio-tiny-btn"
                    title="Clear live spring overrides back to deterministic timeline"
                    onClick={resetAllLiveHandles}
                  >
                    Reset Live
                  </button>
                </div>

                {inspectedHandles.length === 0 ? (
                  <p className="hint" style={{ margin: 0 }}>
                    Return nodes or numeric props from your default function to control them live at 120 Hz.
                  </p>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {inspectedHandles.map((item) => (
                      <div
                        key={item.key}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 6,
                          flexWrap: 'wrap',
                        }}
                      >
                        <code className="studio-inline-code">{item.key}</code>
                        {item.kind === 'node' ? (
                          <div className="transport-group" style={{ gap: 4 }}>
                            <button
                              type="button"
                              className="btn studio-tiny-btn"
                              onClick={() => {
                                item.node.rotY.springTo(item.node.rotY.value + 25, spring.snappy);
                                controllerRef.current?.renderNow();
                              }}
                            >
                              rotY +25°
                            </button>
                            <button
                              type="button"
                              className="btn studio-tiny-btn"
                              onClick={() => {
                                item.node.z.springTo(item.node.z.value + 80, spring.snappy);
                                controllerRef.current?.renderNow();
                              }}
                            >
                              Pop +Z
                            </button>
                            <button
                              type="button"
                              className="btn studio-tiny-btn"
                              onClick={() => {
                                item.node.rotY.resetLive();
                                item.node.rotX.resetLive();
                                item.node.z.resetLive();
                                controllerRef.current?.renderNow();
                              }}
                            >
                              Reset
                            </button>
                          </div>
                        ) : (
                          <div className="transport-group" style={{ gap: 4 }}>
                            {[0, 0.5, 1].map((v) => (
                              <button
                                key={v}
                                type="button"
                                className="btn studio-tiny-btn"
                                onClick={() => {
                                  item.prop.springTo(v, spring.snappy);
                                  controllerRef.current?.renderNow();
                                }}
                              >
                                {v}
                              </button>
                            ))}
                            <button
                              type="button"
                              className="btn studio-tiny-btn"
                              onClick={() => item.prop.resetLive()}
                            >
                              Reset
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                <p className="hint" style={{ margin: '6px 0 0', fontSize: 11 }}>
                  Console / Agent API: <code>window.bebouStage</code>, <code>window.stage</code>,{' '}
                  <code>window.handles</code>
                </p>
              </section>

              <section className="studio-sec">
                <div className="studio-sec-title">
                  <span>Embed</span>
                  <span className="studio-sec-val">0 KB video</span>
                </div>
                <button
                  type="button"
                  className="btn studio-export-cta"
                  onClick={copyEmbedSnippet}
                >
                  {copiedEmbed ? 'Copied <BebouStage /> Snippet' : 'Copy <BebouStage /> Embed'}
                </button>
              </section>

              <section className="studio-sec">
                <div className="studio-sec-title">
                  <span>Export MP4</span>
                  <span className="studio-sec-val">
                    {formatOutputDimensions(STAGE_WIDTH, STAGE_HEIGHT, resolution)}
                  </span>
                </div>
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

                <div className="studio-field-row">
                  <span>Export FPS</span>
                  <div className="seg seg-xs" role="group" aria-label="Export frame rate">
                    <button type="button" aria-pressed={exportFps === 60} onClick={() => setExportFps(60)}>
                      60
                    </button>
                    <button type="button" aria-pressed={exportFps === 120} onClick={() => setExportFps(120)}>
                      120
                    </button>
                  </div>
                </div>

                <div className="studio-range-block">
                  <div className="studio-range-head">
                    <span>Range</span>
                    <div className="studio-range-meta">
                      <span className={`studio-range-summary${!rangeCheck.ok ? ' bad' : ''}`}>
                        {rangeSummary}
                      </span>
                      {!isRangeDefault && (
                        <button
                          type="button"
                          className="btn studio-tiny-btn"
                          onClick={() => {
                            setRangeFromInput('0');
                            setRangeToInput(defaultRangeToInput);
                          }}
                        >
                          Full
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="studio-range-grid">
                    <label className="studio-range-field">
                      <span>From (s)</span>
                      <input
                        type="number"
                        min={0}
                        max={durationSec}
                        step={0.1}
                        placeholder="0"
                        value={rangeFromInput}
                        onChange={(e) => setRangeFromInput(e.target.value)}
                        aria-label="Export start time in seconds"
                        aria-invalid={!rangeCheck.ok}
                      />
                    </label>
                    <label className="studio-range-field">
                      <span>To (s)</span>
                      <input
                        type="number"
                        min={0}
                        max={durationSec}
                        step={0.1}
                        placeholder={defaultRangeToInput}
                        value={rangeToInput}
                        onChange={(e) => setRangeToInput(e.target.value)}
                        aria-label="Export end time in seconds"
                        aria-invalid={!rangeCheck.ok}
                      />
                    </label>
                  </div>
                  {!rangeCheck.ok && <p className="bad studio-range-err">{rangeCheck.error}</p>}
                </div>
              </section>
            </div>

            <div className="studio-export-foot">
              <button
                type="button"
                className="btn primary studio-export-cta"
                disabled={exporting || !rangeCheck.ok}
                title={!rangeCheck.ok ? rangeCheck.error : undefined}
                onClick={handleExport}
              >
                {exporting
                  ? `Exporting ${Math.round(exportProgress * 100)}%…`
                  : `Export ${resolution.toUpperCase()} · ${exportFps} fps MP4`}
              </button>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
