'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  exportStageToMp4,
  loadSoundtrack,
  type BebouStageController,
  type Soundtrack,
} from 'bebou-motion';
import BebouStage, { type BebouStageCompileInfo } from '@/components/BebouStage';
import CodeEditor, { type CodeEditorHandle } from '@/components/CodeEditor';
import { SoundtrackPlayer } from '@/lib/audioSync';
import { computeResolutionScale, type RenderResolution } from '@/lib/perfStats';
import { formatBytes, formatTime } from '@/lib/studioHelpers';
import type { V2Template } from '@/lib/v2Templates';

interface LiveDocSandboxProps {
  template: V2Template;
  showFpsHud: boolean;
  resolution: RenderResolution;
}

export default function LiveDocSandbox({
  template,
  showFpsHud,
  resolution,
}: LiveDocSandboxProps) {
  const [code, setCode] = useState(template.code);
  const [liveCode, setLiveCode] = useState(template.code);
  const [compileError, setCompileError] = useState<string | null>(null);
  const [compileMs, setCompileMs] = useState<number>(0);
  const [playing, setPlaying] = useState(true);
  const [timeSec, setTimeSec] = useState(0);
  const [durationSec, setDurationSec] = useState(template.duration);
  const [liveFps, setLiveFps] = useState(60);
  const [gpuActive, setGpuActive] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportNote, setExportNote] = useState<string | null>(null);
  const [soundtrack, setSoundtrack] = useState<Soundtrack | null>(null);
  const [soundtrackMeta, setSoundtrackMeta] = useState<{
    name: string;
    durationSec: number;
    analysisMs: number;
  } | null>(null);
  const [soundtrackLoading, setSoundtrackLoading] = useState(false);
  const [soundtrackError, setSoundtrackError] = useState<string | null>(null);
  const [audioMuted, setAudioMuted] = useState(false);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<CodeEditorHandle | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const controllerRef = useRef<BebouStageController | null>(null);
  const audioPlayerRef = useRef<SoundtrackPlayer | null>(null);
  const soundtrackReqIdRef = useRef<number>(0);
  const prevFrameTimeRef = useRef<number>(0);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastUiUpdateRef = useRef<number>(0);

  const getAudioPlayer = useCallback((): SoundtrackPlayer => {
    if (!audioPlayerRef.current) {
      audioPlayerRef.current = new SoundtrackPlayer();
    }
    return audioPlayerRef.current;
  }, []);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(document.fullscreenElement === stageRef.current);
    };
    document.addEventListener('fullscreenchange', onFsChange);
    // Pause WebAudio cleanly when scrolled off-screen (matching BebouStage pauseWhenHidden)
    let io: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== 'undefined' && stageRef.current) {
      io = new IntersectionObserver(
        (entries) => {
          const visible = entries[entries.length - 1]?.isIntersecting ?? true;
          if (!visible) {
            audioPlayerRef.current?.pause();
          } else if (controllerRef.current?.isPlaying() && audioPlayerRef.current?.hasTrack()) {
            audioPlayerRef.current.play(controllerRef.current.getTime());
          }
        },
        { threshold: 0.01 }
      );
      io.observe(stageRef.current);
    }
    return () => {
      soundtrackReqIdRef.current++;
      document.removeEventListener('fullscreenchange', onFsChange);
      io?.disconnect();
      if (debounceRef.current) clearTimeout(debounceRef.current);
      audioPlayerRef.current?.dispose();
      audioPlayerRef.current = null;
    };
  }, []);

  const toggleFullscreen = useCallback(async () => {
    const el = stageRef.current;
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

  const handleReady = useCallback((_handles: Record<string, unknown>, ctrl: BebouStageController) => {
    controllerRef.current = ctrl;
    setGpuActive(ctrl.usedWebGPU);
    setDurationSec(ctrl.getDuration());
  }, []);

  const handleFrame = useCallback(
    (info: { timeSec: number; fps: number; usedWebGPU: boolean }) => {
      if (info.timeSec < prevFrameTimeRef.current - 0.25 && audioPlayerRef.current?.hasTrack()) {
        audioPlayerRef.current.play(info.timeSec);
      }
      prevFrameTimeRef.current = info.timeSec;
      const now = performance.now();
      if (now - lastUiUpdateRef.current >= 60) {
        lastUiUpdateRef.current = now;
        setTimeSec(info.timeSec);
        setLiveFps(Math.round(info.fps));
        setGpuActive(info.usedWebGPU);
      }
    },
    []
  );

  const handleCompile = useCallback((info: BebouStageCompileInfo) => {
    const total = Number(((info.elapsedMs ?? 0) + (info.swapMs ?? 0)).toFixed(1));
    setCompileMs(total);
    if (info.ok) {
      setCompileError(null);
    } else {
      setCompileError(info.line ? `Line ${info.line}: ${info.error}` : info.error ?? 'Compile error');
    }
  }, []);

  const onEditCode = (next: string) => {
    setCode(next);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      setLiveCode(next);
    }, 10);
  };

  const handleReset = () => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    setCode(template.code);
    setLiveCode(template.code);
    controllerRef.current?.seek(0);
    controllerRef.current?.play();
    setTimeSec(0);
    setPlaying(true);
    audioPlayerRef.current?.seek(0, true);
  };

  const handleCopy = () => {
    navigator.clipboard?.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  const handleTogglePlay = () => {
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
  };

  const handleSoundtrackFile = async (file: File) => {
    const reqId = ++soundtrackReqIdRef.current;
    setSoundtrackLoading(true);
    setSoundtrackError(null);
    const t0 = performance.now();
    try {
      const track = await loadSoundtrack(file);
      if (reqId !== soundtrackReqIdRef.current) return;
      const analysisMs = Math.max(1, Math.round(performance.now() - t0));
      setSoundtrack(track);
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
      setSoundtrackError(err instanceof Error ? err.message : 'Could not decode audio file.');
    } finally {
      if (reqId === soundtrackReqIdRef.current) {
        setSoundtrackLoading(false);
      }
    }
  };

  const handleClearSoundtrack = () => {
    soundtrackReqIdRef.current++;
    setSoundtrack(null);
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
  };

  const handleToggleAudioMute = () => {
    setAudioMuted((prev) => {
      const next = !prev;
      audioPlayerRef.current?.setMuted(next);
      return next;
    });
  };

  const handleExport = async () => {
    const ctrl = controllerRef.current;
    if (!ctrl) return;
    const wasPlaying = ctrl.isPlaying();
    const resumeTime = ctrl.getTime();
    if (wasPlaying) {
      ctrl.pause();
      setPlaying(false);
      audioPlayerRef.current?.pause();
    }
    setExporting(true);
    setExportNote(null);
    try {
      const pixelScale = computeResolutionScale(720, resolution);
      const res = await exportStageToMp4(ctrl.stage, {
        fps: 60,
        pixelScale,
        preferWebGPU: true,
        soundtrack: soundtrack ?? undefined,
      });
      setExportNote(
        `${res.frames} frames (${resolution.toUpperCase()}) in ${(res.durationMs / 1000).toFixed(2)}s (${formatBytes(res.bytes)})`
      );
      const url = URL.createObjectURL(res.blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${template.id}-${resolution}.mp4`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (err) {
      setExportNote(err instanceof Error ? err.message : 'Export failed');
    } finally {
      ctrl.seek(resumeTime);
      if (wasPlaying) {
        ctrl.play();
        setPlaying(true);
        audioPlayerRef.current?.play(resumeTime);
      }
      setExporting(false);
    }
  };

  return (
    <article className="doc-example" id={template.id}>
      <div className="doc-ex-head">
        <div>
          <h3>{template.title}</h3>
          <p className="doc-ex-desc">{template.summary}</p>
        </div>
        <span className="doc-ex-preset">{template.badge}</span>
      </div>

      <div className="sandbox-grid">
        <div className="sandbox-stage-col">
          <div ref={stageRef} className="stage sandbox-stage is-interactive">
            <BebouStage
              code={liveCode}
              width={1280}
              height={720}
              duration={template.duration}
              background={template.background}
              soundtrack={soundtrack}
              autoplay
              loop
              interactive
              pauseWhenHidden
              onReady={handleReady}
              onFrame={handleFrame}
              onCompile={handleCompile}
            />
            {showFpsHud && (
              <div className="fps-hud" aria-live="off">
                {liveFps} fps · {gpuActive ? 'WebGPU' : 'Canvas 2D'} · swap {compileMs.toFixed(1)} ms
              </div>
            )}
            <button
              type="button"
              className="fs-icon-btn"
              onClick={toggleFullscreen}
              title={isFullscreen ? 'Exit fullscreen (Esc)' : 'Fullscreen'}
              aria-label={isFullscreen ? `Exit fullscreen ${template.title}` : `Fullscreen ${template.title}`}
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

          <div className="sandbox-bar">
            <div className="transport-group">
              <button type="button" className="btn" onClick={handleTogglePlay}>
                {playing ? 'Pause' : 'Play'}
              </button>
              <button
                type="button"
                className="btn primary"
                disabled={exporting}
                onClick={handleExport}
              >
                {exporting ? 'Exporting…' : `Export ${resolution.toUpperCase()} MP4`}
              </button>
              {template.supportsAudioDrop && (
                <>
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
                  <button
                    type="button"
                    className="btn"
                    disabled={soundtrackLoading}
                    onClick={() => audioInputRef.current?.click()}
                    title="Decode MP3 or WAV locally in your browser to drive AudioOrb3D"
                  >
                    {soundtrackLoading
                      ? 'Analyzing…'
                      : soundtrackMeta
                        ? 'Replace Audio'
                        : 'Drop MP3 / WAV'}
                  </button>
                  {soundtrackMeta && (
                    <>
                      <button
                        type="button"
                        className="btn"
                        aria-pressed={audioMuted}
                        onClick={handleToggleAudioMute}
                      >
                        {audioMuted ? 'Unmute' : 'Mute'}
                      </button>
                      <button
                        type="button"
                        className="btn"
                        onClick={handleClearSoundtrack}
                      >
                        Clear
                      </button>
                    </>
                  )}
                </>
              )}
              <span className="time-readout">
                {formatTime(timeSec)} / {formatTime(durationSec)}
              </span>
            </div>
            <span className={gpuActive ? 'ok' : 'hint'}>
              {gpuActive ? `WebGPU · ${liveFps} fps` : `Canvas 2D · ${liveFps} fps`}
            </span>
          </div>

          <input
            className="scrubber"
            type="range"
            min={0}
            max={durationSec}
            step={1 / 60}
            value={Math.min(durationSec, timeSec)}
            onChange={(e) => {
              const v = Number(e.target.value);
              setTimeSec(v);
              controllerRef.current?.seek(v);
              audioPlayerRef.current?.seek(v, controllerRef.current?.isPlaying() ?? false);
            }}
            aria-label={`Scrub ${template.title}`}
          />

          <p className="hint">
            {soundtrackError ? (
              <span className="bad">{soundtrackError}</span>
            ) : exportNote ? (
              <span className="ok">{exportNote}</span>
            ) : soundtrackMeta ? (
              <span className="ok">
                Audio: {soundtrackMeta.name} ({formatTime(soundtrackMeta.durationSec)} · {soundtrackMeta.analysisMs} ms FFT)
              </span>
            ) : (
              template.tryHint
            )}
          </p>
        </div>

        <div className="sandbox-code-col">
          <div className="row">
            <span className="hint">
              Live TypeScript ({compileError ? 'error' : `${compileMs.toFixed(1)} ms`})
            </span>
            <div className="transport-group">
              <button
                type="button"
                className="btn"
                onClick={() => editorRef.current?.toggleSearch()}
                title="Find and replace inside this TypeScript scene (Cmd/Ctrl+F)"
              >
                Find
              </button>
              <button type="button" className="btn" onClick={handleReset}>
                Reset
              </button>
              <button type="button" className="btn" onClick={handleCopy}>
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
          </div>
          <CodeEditor
            ref={editorRef}
            value={code}
            language="typescript"
            onChange={onEditCode}
            className="doc-editor"
            ariaLabel={`${template.title} TypeScript source`}
          />
          {compileError && <p className="bad">{compileError}</p>}
        </div>
      </div>
    </article>
  );
}
