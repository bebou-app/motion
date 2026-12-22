/**
 * Reference-video analyzer (`bebou-motion extract-ref`) for Bebou Motion v2.
 *
 * Extracts video metadata, detects scene cuts via ffmpeg (`select='gt(scene,0.18)'`),
 * fills evenly spaced key timestamps, renders a timestamped contact sheet PNG, and
 * emits a structured `ref-cuts.json` manifest with suggested act boundaries.
 */

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';

function round3(n) {
  return Math.round(n * 1000) / 1000;
}

function parseFrameRate(raw) {
  if (!raw || typeof raw !== 'string') return 30;
  const parts = raw.split('/');
  if (parts.length === 2) {
    const num = Number(parts[0]);
    const den = Number(parts[1]);
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0) {
      return round3(num / den);
    }
  }
  const v = Number(raw);
  return Number.isFinite(v) && v > 0 ? round3(v) : 30;
}

function runBin(bin, args) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => {
      stdout += d.toString('utf8');
    });
    child.stderr.on('data', (d) => {
      stderr += d.toString('utf8');
    });
    child.on('error', (err) => {
      if (err && err.code === 'ENOENT') {
        rejectPromise(
          new Error(
            `"${bin}" not found in PATH. Install ffmpeg/ffprobe first (macOS: "brew install ffmpeg", Ubuntu/Debian: "sudo apt install ffmpeg").`
          )
        );
        return;
      }
      rejectPromise(err);
    });
    child.on('close', (code) => {
      if (code === 0) {
        resolvePromise({ stdout, stderr });
      } else {
        rejectPromise(new Error(`${bin} exited with code ${code}: ${stderr.trim().slice(-400)}`));
      }
    });
  });
}

/**
 * Pure manifest builder (exported for unit tests).
 *
 * Deduplicates detected cut timestamps, fills evenly spaced key timestamps up to
 * `targetFrames`, and partitions `[0, durationSec]` into clean `suggestedActs`.
 */
export function buildRefCutsManifest(meta, cutTimes = [], targetFrames = 12) {
  if (!meta || typeof meta !== 'object') {
    throw new Error('buildRefCutsManifest requires a metadata object.');
  }
  const width = Number(meta.width);
  const height = Number(meta.height);
  const fps = Number(meta.fps);
  const durationSec = Number(meta.durationSec);

  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    throw new Error(`Invalid video durationSec: ${meta.durationSec}. Expected a positive number.`);
  }
  if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0) {
    throw new Error(`Invalid video dimensions: ${meta.width}x${meta.height}.`);
  }
  const safeFps = Number.isFinite(fps) && fps > 0 ? round3(fps) : 30;
  const safeTarget = Math.max(1, Math.min(60, Math.round(Number(targetFrames) || 12)));

  // 1. Clean, clamp, sort, and deduplicate detected cuts within 0.25s
  const cleanRawCuts = (Array.isArray(cutTimes) ? cutTimes : [])
    .map((t) => Number(t))
    .filter((t) => Number.isFinite(t) && t >= 0 && t <= durationSec)
    .sort((a, b) => a - b);

  const cuts = [];
  const cutMinGap = 0.25;
  for (const t of cleanRawCuts) {
    if (cuts.length === 0 || t - cuts[cuts.length - 1] >= cutMinGap) {
      cuts.push(round3(t));
    }
  }

  // 2. Build sampledTimestamps of length `safeTarget`
  const chosen = [];
  if (cuts.length > safeTarget) {
    for (let i = 0; i < safeTarget; i++) {
      const idx = Math.min(cuts.length - 1, Math.round((i * (cuts.length - 1)) / Math.max(1, safeTarget - 1)));
      chosen.push(cuts[idx]);
    }
  } else {
    chosen.push(...cuts);
  }

  const minSampleGap = Math.min(0.15, durationSec / Math.max(2, safeTarget * 4));
  const isNearExisting = (t) => chosen.some((c) => Math.abs(c - t) < minSampleGap);

  // Fill remaining slots with evenly spaced candidates across [0, durationSec]
  if (chosen.length < safeTarget) {
    const denom = Math.max(1, safeTarget - 1);
    for (let i = 0; i < safeTarget && chosen.length < safeTarget; i++) {
      const candidate = safeTarget === 1 ? round3(durationSec * 0.5) : round3((durationSec * i) / denom);
      if (!isNearExisting(candidate)) {
        chosen.push(candidate);
      }
    }
  }

  // If still short (e.g. cuts clustered near even grid points), bisect the largest gaps
  while (chosen.length < safeTarget) {
    chosen.sort((a, b) => a - b);
    const bounds = [0, ...chosen, durationSec];
    let bestMid = round3(durationSec * 0.5);
    let bestSpan = -1;
    for (let i = 0; i < bounds.length - 1; i++) {
      const span = bounds[i + 1] - bounds[i];
      if (span > bestSpan) {
        bestSpan = span;
        bestMid = round3((bounds[i] + bounds[i + 1]) * 0.5);
      }
    }
    if (bestSpan <= 0.001) break;
    chosen.push(bestMid);
  }

  const sampledTimestamps = chosen
    .map((t) => round3(Math.max(0, Math.min(durationSec, t))))
    .sort((a, b) => a - b);

  // 3. Build suggestedActs from significant interior cuts (or 3 balanced acts fallback)
  const minActSpan = Math.min(0.75, durationSec * 0.15);
  const interiorCuts = cuts.filter((t) => t >= minActSpan && t <= durationSec - minActSpan);
  const actBoundaries = [0];

  if (interiorCuts.length > 0) {
    // Cap to at most 5 interior cuts (6 acts max) by keeping widest spacing
    const picked = [];
    if (interiorCuts.length <= 5) {
      picked.push(...interiorCuts);
    } else {
      for (let i = 0; i < 5; i++) {
        const idx = Math.round(((i + 1) * interiorCuts.length) / 6);
        picked.push(interiorCuts[Math.min(interiorCuts.length - 1, idx)]);
      }
    }
    for (const c of picked) {
      if (c - actBoundaries[actBoundaries.length - 1] >= minActSpan) {
        actBoundaries.push(c);
      }
    }
  } else if (durationSec >= 3) {
    actBoundaries.push(round3(durationSec / 3), round3((durationSec * 2) / 3));
  }
  actBoundaries.push(round3(durationSec));

  const ACT_LABELS = ['Opening Hook', 'Core Demo', 'Feature Focus', 'Climax', 'Proof', 'Outro'];
  const suggestedActs = [];
  for (let i = 0; i < actBoundaries.length - 1; i++) {
    const from = round3(actBoundaries[i]);
    const to = round3(actBoundaries[i + 1]);
    suggestedActs.push({
      act: i + 1,
      from,
      to,
      durationSec: round3(Math.max(0, to - from)),
      label: ACT_LABELS[i] ?? `Act ${i + 1}`,
    });
  }

  return {
    source: meta.source ?? 'input.mp4',
    width: Math.round(width),
    height: Math.round(height),
    fps: safeFps,
    durationSec: round3(durationSec),
    cuts,
    sampledTimestamps,
    suggestedActs,
  };
}

function escapeDrawtext(text) {
  return String(text).replace(/\\/g, '\\\\').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

/**
 * Runs `ffprobe` + `ffmpeg` on `inputPath`, renders a timestamped contact sheet PNG,
 * and writes `ref-cuts.json`.
 */
export async function runExtractRef(inputPath, opts = {}) {
  if (!inputPath) {
    throw new Error(
      'Usage: bebou-motion extract-ref <input.mp4> [--frames 12] [--cols 4] [--out ref-sheet.png] [--json ref-cuts.json]'
    );
  }
  const absInput = resolve(inputPath);
  if (!existsSync(absInput)) {
    throw new Error(`Reference video not found: ${absInput}`);
  }

  const rawFrames = opts.frames !== undefined ? Number(opts.frames) : 12;
  const targetFrames = Number.isFinite(rawFrames) ? rawFrames : 12;
  const rawThreshold = opts.threshold !== undefined ? Number(opts.threshold) : 0.18;
  const threshold = Number.isFinite(rawThreshold) ? Math.max(0.01, Math.min(0.99, rawThreshold)) : 0.18;
  const rawCols = opts.cols !== undefined ? Number(opts.cols) : 4;
  const cols = Math.max(1, Math.min(8, Number.isFinite(rawCols) ? Math.round(rawCols) : 4));
  const outSheetPath = resolve(opts.out ?? 'ref-sheet.png');
  const outJsonPath = resolve(opts.json ?? 'ref-cuts.json');

  // 1. Probe metadata via ffprobe
  const probe = await runBin('ffprobe', [
    '-v',
    'error',
    '-select_streams',
    'v:0',
    '-show_entries',
    'stream=width,height,r_frame_rate,avg_frame_rate',
    '-show_entries',
    'format=duration',
    '-of',
    'json',
    absInput,
  ]);
  const probeJson = JSON.parse(probe.stdout);
  const stream = probeJson.streams?.[0];
  if (!stream) {
    throw new Error(`No video stream found in ${absInput}`);
  }
  const meta = {
    source: basename(absInput),
    width: Number(stream.width),
    height: Number(stream.height),
    fps: parseFrameRate(stream.avg_frame_rate !== '0/0' ? stream.avg_frame_rate : stream.r_frame_rate),
    durationSec: Number(probeJson.format?.duration ?? stream.duration ?? 0),
  };

  // 2. Detect scene cuts via ffmpeg select='gt(scene,threshold)'
  const cutTimes = [];
  try {
    const detect = await runBin('ffmpeg', [
      '-hide_banner',
      '-i',
      absInput,
      '-vf',
      `select='gt(scene,${threshold})',showinfo`,
      '-f',
      'null',
      '-',
    ]);
    const regex = /pts_time:([0-9]+(?:\.[0-9]+)?)/g;
    let match;
    while ((match = regex.exec(detect.stderr)) !== null) {
      const t = Number(match[1]);
      if (Number.isFinite(t)) cutTimes.push(t);
    }
  } catch (err) {
    // Re-throw missing ffmpeg binary errors; ignore non-fatal filter quirks
    if (String(err?.message ?? '').includes('not found in PATH')) {
      throw err;
    }
  }

  const manifest = buildRefCutsManifest(meta, cutTimes, targetFrames);

  // 3. Extract sampled frames and composite into a crisp timestamped contact sheet PNG
  mkdirSync(dirname(outSheetPath), { recursive: true });
  mkdirSync(dirname(outJsonPath), { recursive: true });

  const workDir = mkdtempSync(join(tmpdir(), 'bebou-extract-ref-'));
  try {
    const timestamps = manifest.sampledTimestamps;
    const tileW = 420;
    const rows = Math.max(1, Math.ceil(timestamps.length / cols));

    const maxSeekSec = Math.max(0, manifest.durationSec - Math.max(0.05, 1 / Math.max(1, manifest.fps)));
    for (let i = 0; i < timestamps.length; i++) {
      const t = timestamps[i];
      const seekSec = Math.max(0, Math.min(t, maxSeekSec));
      const frameFile = join(workDir, `frame_${String(i).padStart(3, '0')}.png`);
      const label = escapeDrawtext(`t=${t.toFixed(2)}s`);
      const filterWithText = `scale=${tileW}:-2,drawbox=x=8:y=8:w=116:h=26:color=black@0.72:t=fill,drawtext=text='${label}':x=14:y=14:fontsize=15:fontcolor=white`;
      const filterFallback = `scale=${tileW}:-2`;

      try {
        await runBin('ffmpeg', [
          '-hide_banner',
          '-loglevel',
          'error',
          '-y',
          '-ss',
          String(seekSec),
          '-i',
          absInput,
          '-frames:v',
          '1',
          '-vf',
          filterWithText,
          frameFile,
        ]);
      } catch {
        await runBin('ffmpeg', [
          '-hide_banner',
          '-loglevel',
          'error',
          '-y',
          '-ss',
          String(seekSec),
          '-i',
          absInput,
          '-frames:v',
          '1',
          '-vf',
          filterFallback,
          frameFile,
        ]);
      }
    }

    await runBin('ffmpeg', [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-framerate',
      '1',
      '-i',
      join(workDir, 'frame_%03d.png'),
      '-vf',
      `tile=${cols}x${rows}:padding=8:margin=8:color=#18181B`,
      '-frames:v',
      '1',
      outSheetPath,
    ]);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }

  writeFileSync(outJsonPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

  console.error(
    `Extracted ${manifest.sampledTimestamps.length} frames (${manifest.cuts.length} cuts, ${manifest.suggestedActs.length} acts) from ${manifest.source} (${manifest.width}x${manifest.height} @ ${manifest.fps} fps, ${manifest.durationSec}s)`
  );
  console.error(`  sheet: ${outSheetPath}`);
  console.error(`  json:  ${outJsonPath}`);
  console.log(outSheetPath);

  return { manifest, outSheetPath, outJsonPath };
}
