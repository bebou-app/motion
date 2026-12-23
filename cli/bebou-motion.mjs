#!/usr/bin/env node
/**
 * bebou-motion CLI (v2.0)
 *
 * Commands:
 *   bebou-motion inspect     <scene.ts|scene.json> [options]  Sub-second WebGPU contact sheet PNG
 *   bebou-motion render      <scene.ts|scene.json> [options]  Hardware WebGPU + WebCodecs MP4 export
 *   bebou-motion preview     <scene.ts|scene.json> [--port]   Live 120Hz hot-swap WebGPU preview
 *   bebou-motion extract-ref <input.mp4> [options]            Scene-cut analysis + reference contact sheet
 *   bebou-motion compare     <target.mp4> <candidate.mp4>     3-pillar video similarity benchmark
 */
import { spawn } from 'node:child_process';
import {
  createReadStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  watch,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { autoChoreographTake } from '../dist/take.js';
import { resolveSceneTimeRange } from '../dist/timeline.js';
import { runCompare } from './compare.mjs';
import { runExtractRef } from './extract-ref.mjs';

const CLI_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(CLI_DIR, '..');
const BUNDLE_PATH = join(CLI_DIR, 'render-bundle.mjs');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.ts': 'text/plain; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
};

function isTsScenePath(scenePath) {
  const ext = extname(scenePath).toLowerCase();
  return ext === '.ts' || ext === '.js' || ext === '.mjs';
}

function findChrome() {
  const candidates = [
    process.env.BEBOU_CHROME,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ].filter(Boolean);
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  throw new Error('Google Chrome not found. Set BEBOU_CHROME=/path/to/chrome.');
}

function loadSceneFromPath(scenePath) {
  const raw = readFileSync(scenePath, 'utf8');
  return JSON.parse(raw);
}

function parseOptionalFiniteNumber(raw, flagName) {
  if (raw === undefined) return undefined;
  const trimmed = String(raw).trim();
  if (!trimmed) {
    throw new Error(`Invalid --${flagName} value: "${raw}". Expected seconds as a finite number.`);
  }
  const n = Number(trimmed);
  if (!Number.isFinite(n)) {
    throw new Error(`Invalid --${flagName} value: "${raw}". Expected seconds as a finite number.`);
  }
  return n;
}

async function runGpuJob(mode, args, positionals) {
  if (!existsSync(BUNDLE_PATH)) {
    throw new Error(`Missing ${BUNDLE_PATH}. Run "npm run build" first.`);
  }

  const fromSec = parseOptionalFiniteNumber(args.from, 'from');
  const toSec = parseOptionalFiniteNumber(args.to, 'to');
  const framesCount = args.frames ? Math.max(1, Math.min(64, Math.round(Number(args.frames)))) : 9;
  const defaultOut = mode === 'inspect' ? 'contact-sheet.png' : 'clip.mp4';
  const outPath = resolve(args.out ?? defaultOut);

  let isTsScene = false;
  let sceneSource = null;
  let sceneName = 'scene';
  let sceneJson = null;
  let assetBaseDir = process.cwd();

  if (positionals[0]) {
    const scenePath = resolve(positionals[0]);
    if (!existsSync(scenePath)) {
      throw new Error(`Scene file not found: ${scenePath}`);
    }
    sceneName = basename(scenePath);
    assetBaseDir = dirname(scenePath);
    if (isTsScenePath(scenePath)) {
      isTsScene = true;
      sceneSource = readFileSync(scenePath, 'utf8');
    } else {
      sceneJson = loadSceneFromPath(scenePath);
    }
  }
  if (args.take) {
    assetBaseDir = resolve(args.take);
  }

  let takeManifest = null;
  if (args.take) {
    const manifestPath = join(assetBaseDir, 'meta.json');
    if (existsSync(manifestPath)) {
      takeManifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    }
  }

  if (!isTsScene) {
    const nodeScene = sceneJson ?? (takeManifest ? autoChoreographTake(takeManifest) : null);
    if (!nodeScene) {
      throw new Error('No scene (.ts / .json) or --take directory specified.');
    }
    if (mode === 'render') {
      resolveSceneTimeRange(nodeScene.duration, fromSec, toSec);
    }
  }

  const soundtrackPath = args.soundtrack ? resolve(args.soundtrack) : null;
  if (soundtrackPath && !existsSync(soundtrackPath)) {
    throw new Error(`Soundtrack file not found: ${soundtrackPath}`);
  }

  mkdirSync(dirname(outPath), { recursive: true });

  const jobPayload = {
    mode,
    isTsScene,
    sceneName,
    sceneSource,
    scene: sceneJson,
    takeManifest,
    fps: args.fps ? Number(args.fps) : undefined,
    fromSec,
    toSec,
    frames: framesCount,
    shutterAngle: args.shutter !== undefined ? Number(args.shutter) : undefined,
    shaderPreset: args.shader ?? undefined,
    soundtrackUrl: soundtrackPath ? '/soundtrack' : undefined,
    width: args.width ? Math.max(64, Math.round(Number(args.width))) : undefined,
    height: args.height ? Math.max(64, Math.round(Number(args.height))) : undefined,
    resolution: args.resolution ? String(args.resolution).toLowerCase() : undefined,
    scale: args.scale ? Number(args.scale) : undefined,
    quality: args.quality === 'very-high' ? 'very-high' : 'high',
    preferWebGPU: !args['no-webgpu'],
    timestamps: args.at
      ? args.at
          .split(',')
          .map((s) => Number(s.trim()))
          .filter((n) => Number.isFinite(n))
      : null,
    cols: args.cols ? Math.max(1, Math.round(Number(args.cols))) : 3,
  };

  let resolveDone;
  let rejectDone;
  const donePromise = new Promise((res, rej) => {
    resolveDone = res;
    rejectDone = rej;
  });

  const renderHtml = `<!doctype html>
<html>
<head><meta charset="utf-8"><title>bebou-motion GPU host</title></head>
<body style="margin:0;background:#111;color:#fff;font:13px monospace;padding:16px">
<div id="log">Starting bebou-motion WebGPU engine...</div>
<script type="module">
import {
  Stage,
  GpuStage3D,
  compileLiveSceneTs,
  exportStageToMp4,
  exportSceneToMp4,
  renderContactSheetPng,
  decodeVideoClip,
  autoChoreographTake,
  parseShaderPresetSpec,
  getSharedWebGPUDevice,
} from '/render-bundle.mjs';

const logEl = document.getElementById('log');
const log = (msg) => { logEl.textContent = msg; };

let fatalReported = false;
async function reportFatal(err) {
  if (fatalReported) return;
  fatalReported = true;
  const text = String(err?.stack ?? err);
  log('ERROR: ' + text);
  try {
    await fetch('/error', { method: 'POST', body: text });
  } catch {
    // Ignore secondary network failure
  }
}

let capturedWebGpuError = null;
async function attachWebGpuErrorGuard(preferWebGPU) {
  if (!preferWebGPU || typeof navigator === 'undefined' || !navigator.gpu) return null;
  const dev = await getSharedWebGPUDevice();
  if (!dev) return null;
  dev.addEventListener('uncapturederror', (ev) => {
    const msg = 'WebGPU uncapturederror: ' + (ev?.error?.message ?? String(ev?.error ?? ev));
    if (!capturedWebGpuError) capturedWebGpuError = new Error(msg);
    void reportFatal(capturedWebGpuError);
  });
  return dev;
}

function assertNoWebGpuError() {
  if (capturedWebGpuError) throw capturedWebGpuError;
}

async function loadImage(url) {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = url;
  await img.decode();
  return img;
}

function computeInspectTimes(duration, job) {
  if (job.timestamps && job.timestamps.length > 0) {
    return job.timestamps;
  }
  const n = Math.max(1, Number(job.frames) || 9);
  const start = Number.isFinite(job.fromSec) ? Math.max(0, job.fromSec) : 0;
  const end = Number.isFinite(job.toSec) ? Math.min(duration, job.toSec) : duration;
  const span = Math.max(0, end - start);
  if (n === 1) return [Number((start + span * 0.5).toFixed(2))];
  return Array.from({ length: n }, (_, i) => Number((start + (span * i) / (n - 1)).toFixed(2)));
}

function computePixelScale(baseHeight, job) {
  const targetH =
    job.resolution === '4k' || job.resolution === '2160p'
      ? 2160
      : job.resolution === '1080p'
        ? 1080
        : job.resolution === '720p'
          ? 720
          : null;
  if (Number.isFinite(job.scale) && job.scale > 0) {
    return Math.min(4, Math.max(0.5, job.scale));
  }
  if (targetH) {
    return Math.min(4, Math.max(0.5, targetH / Math.max(1, baseHeight)));
  }
  return 1;
}

async function runTsJob(job, gpuDevice) {
  log('Compiling ' + job.sceneName + '...');
  const compiled = compileLiveSceneTs(job.sceneSource);
  if (!compiled.ok) {
    const loc = compiled.line ? ' (line ' + compiled.line + ')' : '';
    throw new Error('Scene compile error' + loc + ': ' + compiled.error);
  }

  const stage = new Stage({
    width: job.width ?? 1280,
    height: job.height ?? 720,
    fps: job.fps ?? 60,
    background: '#F5F5F7',
  });
  compiled.sceneFn(stage);
  if (job.width && job.height) {
    stage.setSize(job.width, job.height);
  }

  const duration = stage.duration > 0 ? stage.duration : 5;

  if (job.mode === 'inspect') {
    const t0 = performance.now();
    const times = computeInspectTimes(duration, job);
    const cols = Math.max(1, Math.min(times.length, job.cols || 3));
    const rows = Math.ceil(times.length / cols);
    const tileW = 426;
    const tileH = Math.max(120, Math.round(tileW * (stage.height / Math.max(1, stage.width))));
    const pad = 12;
    const headerH = 38;
    const sheetW = cols * tileW + (cols + 1) * pad;
    const sheetH = headerH + rows * tileH + (rows + 1) * pad;

    const tileCanvas = document.createElement('canvas');
    tileCanvas.width = tileW;
    tileCanvas.height = tileH;
    const renderer = await GpuStage3D.create(tileCanvas, {
      width: tileW,
      height: tileH,
      dpr: 1,
      preferWebGPU: job.preferWebGPU,
    });

    const sheetCanvas = document.createElement('canvas');
    sheetCanvas.width = sheetW;
    sheetCanvas.height = sheetH;
    const ctx = sheetCanvas.getContext('2d');
    ctx.fillStyle = '#F5F5F7';
    ctx.fillRect(0, 0, sheetW, sheetH);

    // Header bar
    ctx.fillStyle = '#18181B';
    ctx.font = '600 14px -apple-system, BlinkMacSystemFont, system-ui, sans-serif';
    ctx.fillText(
      job.sceneName + '  ·  ' + times.length + ' frames  ·  ' + (renderer.usedWebGPU ? 'WebGPU' : 'Canvas2D'),
      pad,
      24
    );

    const fps = stage.fps || 60;
    try {
      for (let i = 0; i < times.length; i++) {
        const t = times[i];
        await renderer.prepareFrame(stage, t);
        renderer.render(stage, t, { dt: 1 / fps, frameIndex: Math.round(t * fps) });
        assertNoWebGpuError();

        const col = i % cols;
        const row = Math.floor(i / cols);
        const dx = pad + col * (tileW + pad);
        const dy = headerH + pad + row * (tileH + pad);
        ctx.drawImage(tileCanvas, dx, dy, tileW, tileH);

        // Tile border
        ctx.strokeStyle = 'rgba(24, 24, 27, 0.14)';
        ctx.lineWidth = 1;
        ctx.strokeRect(dx + 0.5, dy + 0.5, tileW - 1, tileH - 1);

        // Crisp timestamp badge
        const label = 't = ' + t.toFixed(2) + 's';
        ctx.font = '600 12px ui-monospace, SFMono-Regular, Menlo, monospace';
        const tw = ctx.measureText(label).width;
        ctx.fillStyle = 'rgba(24, 24, 27, 0.82)';
        ctx.fillRect(dx + 8, dy + 8, tw + 14, 22);
        ctx.fillStyle = '#FFFFFF';
        ctx.fillText(label, dx + 15, dy + 23);
      }
      if (gpuDevice?.queue?.onSubmittedWorkDone) {
        await gpuDevice.queue.onSubmittedWorkDone();
      }
      assertNoWebGpuError();
    } finally {
      renderer.dispose();
    }

    const blob = await new Promise((res, rej) =>
      sheetCanvas.toBlob((b) => (b ? res(b) : rej(new Error('PNG encode failed'))), 'image/png')
    );
    const buffer = await blob.arrayBuffer();
    const elapsedMs = Math.round(performance.now() - t0);

    const resp = await fetch('/upload', {
      method: 'POST',
      headers: {
        'Content-Type': 'image/png',
        'X-Metrics': JSON.stringify({
          tiles: times.length,
          width: sheetW,
          height: sheetH,
          elapsedMs,
          compileMs: Math.round(compiled.elapsedMs * 10) / 10,
          bytes: buffer.byteLength,
          usedWebGPU: renderer.usedWebGPU,
        }),
      },
      body: buffer,
    });
    if (!resp.ok) throw new Error('Upload failed: ' + resp.status);
    log('Contact sheet ready!');
    return;
  }

  // Render v2 .ts scene to MP4 via exportStageToMp4
  const pixelScale = computePixelScale(stage.height, job);
  const outW = Math.max(2, Math.round((stage.width * pixelScale) / 2) * 2);
  const outH = Math.max(2, Math.round((stage.height * pixelScale) / 2) * 2);
  log('Rendering ' + job.sceneName + ' (' + outW + 'x' + outH + ')...');

  const result = await exportStageToMp4(stage, {
    fps: job.fps,
    from: job.fromSec,
    to: job.toSec,
    pixelScale,
    quality: job.quality,
    preferWebGPU: job.preferWebGPU,
    soundtrack: job.soundtrackUrl,
    onProgress: (p, f, total) => log('Encoding frame ' + f + '/' + total + ' (' + Math.round(p * 100) + '%)'),
  });
  if (gpuDevice?.queue?.onSubmittedWorkDone) {
    await gpuDevice.queue.onSubmittedWorkDone();
  }
  assertNoWebGpuError();

  const buffer = await result.blob.arrayBuffer();
  const actualFps = job.fps ?? stage.fps ?? 60;
  const durationSec = Number((result.frames / Math.max(1, actualFps)).toFixed(2));
  const effectiveFps = Number((result.frames / Math.max(0.001, result.durationMs / 1000)).toFixed(1));

  const resp = await fetch('/upload', {
    method: 'POST',
    headers: {
      'Content-Type': 'video/mp4',
      'X-Metrics': JSON.stringify({
        frames: result.frames,
        durationSec,
        encodeMs: result.durationMs,
        effectiveFps,
        bytes: result.bytes,
        usedWebGPU: Boolean(result.usedWebGPU),
        soundtrackMuxed: Boolean(result.soundtrackMuxed),
        width: outW,
        height: outH,
      }),
    },
    body: buffer,
  });
  if (!resp.ok) throw new Error('Upload failed: ' + resp.status);
  log('Done!');
}

async function runJsonJob(job, gpuDevice) {
  let scene = job.scene ?? (job.takeManifest ? autoChoreographTake(job.takeManifest) : null);
  if (!scene) throw new Error('No scene specified');

  const shaderOverride = job.shaderPreset ? parseShaderPresetSpec(job.shaderPreset) : undefined;

  if (Array.isArray(scene.fonts) && scene.fonts.length > 0) {
    scene = {
      ...scene,
      fonts: scene.fonts.map((f) => ({
        ...f,
        src:
          f.src.startsWith('data:') || f.src.startsWith('http://') || f.src.startsWith('https://') || f.src.startsWith('/')
            ? f.src
            : '/assets/' + encodeURIComponent(f.src),
      })),
    };
  }

  const images = new Map();
  const videoMap = new Map();
  for (const [key, relPath] of Object.entries(scene.assets ?? {})) {
    const url = relPath.startsWith('data:') || relPath.startsWith('http')
      ? relPath
      : '/assets/' + encodeURIComponent(relPath);
    if (/\\.(mp4|webm)(\\?|$)/i.test(relPath)) {
      log('Decoding clip ' + key + ' via WebCodecs...');
      videoMap.set(key, await decodeVideoClip(url));
    } else if (/\\.(png|jpg|jpeg|webp|svg)(\\?|$)/i.test(relPath) || relPath.startsWith('data:image')) {
      images.set(key, await loadImage(url));
    }
  }

  const assets = {
    images,
    videoFrameAt: (assetId, timeSec) => videoMap.get(assetId)?.frameAt(timeSec) ?? null,
  };

  if (job.mode === 'inspect') {
    const t0 = performance.now();
    const times = computeInspectTimes(scene.duration, job);
    const sheet = await renderContactSheetPng(scene, times, {
      cols: job.cols,
      shutterAngle: job.shutterAngle,
      shader: shaderOverride,
      preferWebGPU: job.preferWebGPU,
      assets,
    });
    if (gpuDevice?.queue?.onSubmittedWorkDone) {
      await gpuDevice.queue.onSubmittedWorkDone();
    }
    assertNoWebGpuError();
    const elapsedMs = Math.round(performance.now() - t0);
    const resp = await fetch('/upload', {
      method: 'POST',
      headers: {
        'Content-Type': 'image/png',
        'X-Metrics': JSON.stringify({
          tiles: times.length,
          width: sheet.width,
          height: sheet.height,
          elapsedMs,
          bytes: sheet.buffer.byteLength,
          usedWebGPU: sheet.usedWebGPU,
        }),
      },
      body: sheet.buffer,
    });
    if (!resp.ok) throw new Error('Upload failed: ' + resp.status);
    log('Contact sheet ready!');
    return;
  }

  const pixelScale = computePixelScale(scene.height, job);
  const outW = Math.max(2, Math.round((scene.width * pixelScale) / 2) * 2);
  const outH = Math.max(2, Math.round((scene.height * pixelScale) / 2) * 2);

  log('Rendering ' + scene.id + ' (' + outW + 'x' + outH + ')...');
  const result = await exportSceneToMp4(scene, {
    fps: job.fps,
    from: job.fromSec,
    to: job.toSec,
    pixelScale,
    shutterAngle: job.shutterAngle,
    shader: shaderOverride,
    soundtrack: job.soundtrackUrl,
    quality: job.quality,
    preferWebGPU: job.preferWebGPU,
    assets,
    onProgress: (p, f, total) => log('Encoding frame ' + f + '/' + total + ' (' + Math.round(p * 100) + '%)'),
  });
  if (gpuDevice?.queue?.onSubmittedWorkDone) {
    await gpuDevice.queue.onSubmittedWorkDone();
  }
  assertNoWebGpuError();

  const resp = await fetch('/upload', {
    method: 'POST',
    headers: {
      'Content-Type': 'video/mp4',
      'X-Metrics': JSON.stringify({ ...result.metrics, width: outW, height: outH }),
    },
    body: result.buffer,
  });
  if (!resp.ok) throw new Error('Upload failed: ' + resp.status);
  log('Done!');
}

async function run() {
  const job = await (await fetch('/job.json')).json();
  const gpuDevice = await attachWebGpuErrorGuard(job.preferWebGPU);
  if (job.isTsScene) {
    await runTsJob(job, gpuDevice);
  } else {
    await runJsonJob(job, gpuDevice);
  }
}

run().catch((err) => reportFatal(err));
</script>
</body>
</html>`;

  const server = createServer((req, res) => {
    const urlPath = (req.url ?? '/').split('?')[0];
    if (urlPath === '/' || urlPath === '/render.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(renderHtml);
      return;
    }
    if (urlPath === '/render-bundle.mjs') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      createReadStream(BUNDLE_PATH).pipe(res);
      return;
    }
    if (urlPath === '/job.json') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(jobPayload));
      return;
    }
    if (urlPath === '/soundtrack' && soundtrackPath) {
      const ext = extname(soundtrackPath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream' });
      createReadStream(soundtrackPath).pipe(res);
      return;
    }
    if (urlPath.startsWith('/assets/')) {
      const rel = decodeURIComponent(urlPath.slice('/assets/'.length));
      const localAbs = resolve(assetBaseDir, rel);
      const builtinRoot = join(ROOT_DIR, 'assets');
      const builtinAbs = resolve(builtinRoot, rel);
      const abs =
        localAbs.startsWith(assetBaseDir) && existsSync(localAbs) && statSync(localAbs).isFile()
          ? localAbs
          : builtinAbs.startsWith(builtinRoot) && existsSync(builtinAbs) && statSync(builtinAbs).isFile()
            ? builtinAbs
            : null;
      if (!abs) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = extname(abs).toLowerCase();
      const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
      const fileSize = statSync(abs).size;
      const rangeHeader = req.headers.range;
      if (rangeHeader && /^bytes=\d*-\d*$/.test(rangeHeader)) {
        const [startStr, endStr] = rangeHeader.replace(/^bytes=/, '').split('-');
        const start = startStr ? Math.min(fileSize - 1, Number(startStr)) : 0;
        const end = endStr ? Math.min(fileSize - 1, Number(endStr)) : fileSize - 1;
        res.writeHead(206, {
          'Content-Type': contentType,
          'Content-Range': `bytes ${start}-${end}/${fileSize}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': end - start + 1,
        });
        createReadStream(abs, { start, end }).pipe(res);
      } else {
        res.writeHead(200, {
          'Content-Type': contentType,
          'Accept-Ranges': 'bytes',
          'Content-Length': fileSize,
        });
        createReadStream(abs).pipe(res);
      }
      return;
    }
    if (urlPath === '/upload' && req.method === 'POST') {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        writeFileSync(outPath, Buffer.concat(chunks));
        const metrics = JSON.parse(String(req.headers['x-metrics'] ?? '{}'));
        res.writeHead(200);
        res.end('OK');
        resolveDone({ outPath, metrics });
      });
      return;
    }
    if (urlPath === '/error' && req.method === 'POST') {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        res.writeHead(200);
        res.end('ACK');
        rejectDone(new Error(Buffer.concat(chunks).toString('utf8')));
      });
      return;
    }
    res.writeHead(404);
    res.end('Not found');
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  const profile = mkdtempSync(join(tmpdir(), 'bebou-motion-chrome-'));
  const chromeBin = findChrome();

  const chrome = spawn(
    chromeBin,
    [
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--enable-unsafe-webgpu',
      '--window-size=420,160',
      '--window-position=20,20',
      `http://127.0.0.1:${port}/render.html`,
    ],
    { stdio: 'ignore' }
  );

  const timeout = setTimeout(() => rejectDone(new Error('GPU job timed out after 120s')), 120_000);

  try {
    const result = await donePromise;
    clearTimeout(timeout);
    const m = result.metrics;
    if (mode === 'inspect') {
      const compileTag = m.compileMs !== undefined ? `, compile=${m.compileMs} ms` : '';
      console.error(
        `Inspected ${result.outPath} (${m.tiles} tiles, ${m.width}x${m.height}) in ${m.elapsedMs} ms (WebGPU=${m.usedWebGPU}${compileTag})`
      );
    } else {
      const mb = ((m.bytes ?? 0) / (1024 * 1024)).toFixed(2);
      const dims = m.width && m.height ? `, ${m.width}x${m.height}` : '';
      const audioTag = m.soundtrackMuxed ? ', soundtrack=aac' : ', soundtrack=none';
      console.error(
        `Rendered ${result.outPath} (${m.frames} frames, ${m.durationSec}s${dims}, ${mb} MB) in ${m.encodeMs} ms (${m.effectiveFps} fps, WebGPU=${m.usedWebGPU}${audioTag})`
      );
    }
    console.log(result.outPath);
  } finally {
    clearTimeout(timeout);
    chrome.kill();
    server.close();
    await new Promise((r) => setTimeout(r, 200));
    rmSync(profile, { recursive: true, force: true });
  }
}

function openBrowserUrl(url) {
  let bin;
  let cmdArgs;
  if (process.platform === 'darwin') {
    bin = 'open';
    cmdArgs = [url];
  } else if (process.platform === 'win32') {
    bin = 'cmd';
    cmdArgs = ['/c', 'start', '', url];
  } else {
    bin = 'xdg-open';
    cmdArgs = [url];
  }
  try {
    const child = spawn(bin, cmdArgs, { detached: true, stdio: 'ignore' });
    child.on('error', (err) => {
      console.error(`Could not open browser automatically (${err.message}). Open ${url} manually.`);
    });
    child.unref();
  } catch (err) {
    console.error(`Could not open browser automatically (${err?.message ?? err}). Open ${url} manually.`);
  }
}

async function runPreview(args, positionals) {
  if (!existsSync(BUNDLE_PATH)) {
    throw new Error(`Missing ${BUNDLE_PATH}. Run "npm run build" first.`);
  }
  const scenePath = positionals[0] ? resolve(positionals[0]) : null;
  if (!scenePath) {
    throw new Error('Usage: bebou-motion preview <scene.ts|scene.json> [--port 4410] [--open] [--width W] [--height H]');
  }
  if (!existsSync(scenePath)) {
    throw new Error(`Scene file not found: ${scenePath}`);
  }
  const tsMode = isTsScenePath(scenePath);
  const sceneLabel = basename(scenePath);
  const assetBaseDir = dirname(scenePath);
  const port = Number(args.port ?? 4410);
  const initialW = args.width ? Math.max(64, Math.round(Number(args.width))) : 1280;
  const initialH = args.height ? Math.max(64, Math.round(Number(args.height))) : 720;
  let revision = 1;

  watch(scenePath, () => {
    revision++;
  });

  const tsPreviewScript = `
import { compileLiveSceneTs, mountBebouStage } from '/render-bundle.mjs';
const canvas = document.getElementById('c');
const playBtn = document.getElementById('play');
const scrub = document.getElementById('scrub');
const timeEl = document.getElementById('time');
const meta = document.getElementById('meta');
let rev = 0;
let controller = null;

function formatSec(s) {
  return Number.isFinite(s) ? s.toFixed(2) + 's' : '0.00s';
}

function syncCanvasAspect() {
  const w = controller?.stage?.width || ${initialW};
  const h = controller?.stage?.height || ${initialH};
  canvas.style.aspectRatio = w + ' / ' + h;
  canvas.classList.toggle('portrait', h > w);
}

async function fetchSource() {
  return (await fetch('/scene.ts')).json();
}

function updateMeta(extra) {
  const mode = controller?.usedWebGPU ? 'WebGPU' : 'Canvas2D';
  const w = controller?.stage?.width || ${initialW};
  const h = controller?.stage?.height || ${initialH};
  meta.textContent = ${JSON.stringify(sceneLabel)} + ' · ' + w + 'x' + h + ' · ' + mode + (extra ? ' · ' + extra : ' · hot-swap active');
}

async function init() {
  const data = await fetchSource();
  rev = data.revision;
  if (data.error) { meta.textContent = 'Error: ' + data.error; return; }
  const compiled = compileLiveSceneTs(data.source);
  if (!compiled.ok) {
    meta.textContent = 'Compile error: ' + compiled.error;
    return;
  }
  controller = await mountBebouStage(canvas, compiled.sceneFn, {
    width: ${initialW},
    height: ${initialH},
    fps: 120,
    autoplay: true,
    loop: true,
    interactive: true,
    onFrame: ({ timeSec, fps }) => {
      const dur = controller?.getDuration() || 8;
      scrub.max = String(dur);
      scrub.value = String(timeSec);
      timeEl.textContent = formatSec(timeSec) + ' / ' + formatSec(dur);
      playBtn.textContent = controller?.isPlaying() ? 'Pause' : 'Play';
      if (Math.random() < 0.08) updateMeta(fps.toFixed(0) + ' fps');
    },
    onError: (err) => { meta.textContent = 'Runtime error: ' + err.message; },
  });
  syncCanvasAspect();
  scrub.max = String(controller.getDuration());
  timeEl.textContent = formatSec(controller.getTime()) + ' / ' + formatSec(controller.getDuration());
  updateMeta('hot-swap active');
}

async function hotReload() {
  const data = await fetchSource();
  rev = data.revision;
  if (data.error) { meta.textContent = 'Error: ' + data.error; return; }
  const compiled = compileLiveSceneTs(data.source);
  if (!compiled.ok) {
    meta.textContent = 'Compile error (line ' + (compiled.line ?? '?') + '): ' + compiled.error;
    return;
  }
  if (!controller) {
    await init();
    return;
  }
  const res = controller.hotSwap(compiled.sceneFn);
  if (!res.ok) {
    meta.textContent = 'Swap error: ' + res.error;
    return;
  }
  syncCanvasAspect();
  scrub.max = String(controller.getDuration());
  updateMeta('swapped in ' + res.swapMs.toFixed(1) + ' ms');
}

await init();
setInterval(async () => {
  const r = await (await fetch('/rev')).json();
  if (r.revision !== rev) await hotReload();
}, 250);

playBtn.onclick = () => {
  if (!controller) return;
  if (controller.isPlaying()) controller.pause();
  else controller.play();
  playBtn.textContent = controller.isPlaying() ? 'Pause' : 'Play';
};
document.getElementById('restart').onclick = () => { controller?.seek(0); };
scrub.oninput = () => {
  const t = Number(scrub.value);
  controller?.seek(t);
  timeEl.textContent = formatSec(t) + ' / ' + formatSec(controller?.getDuration() || 8);
};
`;

  const jsonPreviewScript = `
import { MotionCompositor, prepareSceneHtmlAssets } from '/render-bundle.mjs';
const canvas = document.getElementById('c');
const playBtn = document.getElementById('play');
const scrub = document.getElementById('scrub');
const timeEl = document.getElementById('time');
const meta = document.getElementById('meta');
const comp = await MotionCompositor.create(canvas, { preferWebGPU: true });
const assets = { images: new Map() };
let scene = null, rev = 0, playing = true, t = 0, last = 0;

function formatSec(s) {
  return Number.isFinite(s) ? s.toFixed(2) + 's' : '0.00s';
}

function syncCanvasAspect() {
  const w = scene?.width || ${initialW};
  const h = scene?.height || ${initialH};
  canvas.style.aspectRatio = w + ' / ' + h;
  canvas.classList.toggle('portrait', h > w);
}

async function reload() {
  const data = await (await fetch('/scene.json')).json();
  if (data.error) { meta.textContent = 'Error: ' + data.error; return; }
  rev = data.revision;
  scene = data.scene;
  syncCanvasAspect();
  scrub.max = String(scene.duration);
  timeEl.textContent = formatSec(t) + ' / ' + formatSec(scene.duration);
  await prepareSceneHtmlAssets(scene, assets);
  meta.textContent = scene.id + ' · ' + (scene.width || ${initialW}) + 'x' + (scene.height || ${initialH}) + ' · ' + (comp.usingWebGPU ? 'WebGPU' : 'Canvas2D') + ' · hot-reload active';
}
await reload();
setInterval(async () => {
  const r = await (await fetch('/rev')).json();
  if (r.revision !== rev) await reload();
}, 300);

playBtn.onclick = () => { playing = !playing; playBtn.textContent = playing ? 'Pause' : 'Play'; };
document.getElementById('restart').onclick = () => { t = 0; };
scrub.oninput = () => {
  t = Number(scrub.value);
  if (scene) timeEl.textContent = formatSec(t) + ' / ' + formatSec(scene.duration);
};

function loop(now) {
  if (!last) last = now;
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (scene) {
    if (playing) t = (t + dt) % scene.duration;
    comp.renderFrame(scene, t, assets);
    scrub.value = String(t);
    timeEl.textContent = formatSec(t) + ' / ' + formatSec(scene.duration);
  }
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
`;

  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>bebou-motion preview</title>
<style>
  body { margin:0; background:#F5F5F7; color:#18181B; font:14px -apple-system,Inter,system-ui,sans-serif; display:grid; place-items:center; min-height:100vh; padding:24px; box-sizing:border-box; }
  .shell { width:min(1160px,100%); display:grid; gap:12px; }
  canvas { width:100%; aspect-ratio:${initialW}/${initialH}; border-radius:16px; background:#FFFFFF; border:1px solid rgba(24,24,27,.08); box-shadow:0 18px 44px rgba(15,23,42,.10); display:block; }
  canvas.portrait { width:auto; max-width:100%; height:min(76vh,860px); margin:0 auto; }
  .bar { display:flex; align-items:center; justify-content:space-between; gap:12px; flex-wrap:wrap; background:#FFFFFF; border:1px solid rgba(24,24,27,.08); border-radius:14px; padding:10px 14px; box-shadow:0 4px 16px rgba(15,23,42,.06); }
  button { border:1px solid rgba(24,24,27,.10); background:#F5F5F7; color:#18181B; border-radius:9px; padding:7px 14px; font:600 13px inherit; cursor:pointer; }
  button.primary { background:#18181B; color:#FFFFFF; border-color:#18181B; }
  input[type=range] { flex:1; min-width:180px; accent-color:#18181B; }
  .time { font:600 12px ui-monospace,SFMono-Regular,Menlo,monospace; color:#18181B; font-variant-numeric:tabular-nums; }
  .meta { font:500 12px ui-monospace,SFMono-Regular,Menlo,monospace; color:#52525B; }
</style>
</head>
<body>
<div class="shell">
  <canvas id="c" width="${initialW}" height="${initialH}"></canvas>
  <div class="bar">
    <button id="play" class="primary">Pause</button>
    <button id="restart">Restart</button>
    <input id="scrub" type="range" min="0" max="10" step="0.016" value="0">
    <span class="time" id="time">0.00s / 0.00s</span>
    <span class="meta" id="meta">Loading...</span>
  </div>
</div>
<script type="module">
${tsMode ? tsPreviewScript : jsonPreviewScript}
</script>
</body>
</html>`;

  const server = createServer((req, res) => {
    const urlPath = (req.url ?? '/').split('?')[0];
    if (urlPath === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
      return;
    }
    if (urlPath === '/render-bundle.mjs') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      createReadStream(BUNDLE_PATH).pipe(res);
      return;
    }
    if (urlPath === '/rev') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ revision }));
      return;
    }
    if (urlPath === '/scene.ts') {
      try {
        const source = readFileSync(scenePath, 'utf8');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ revision, source }));
      } catch (err) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ revision, error: err?.message ?? String(err) }));
      }
      return;
    }
    if (urlPath === '/scene.json') {
      try {
        const scene = loadSceneFromPath(scenePath);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ revision, scene }));
      } catch (err) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ revision, error: err?.message ?? String(err) }));
      }
      return;
    }
    if (urlPath.startsWith('/assets/')) {
      const rel = decodeURIComponent(urlPath.slice('/assets/'.length));
      const localAbs = resolve(assetBaseDir, rel);
      const builtinRoot = join(ROOT_DIR, 'assets');
      const builtinAbs = resolve(builtinRoot, rel);
      const abs =
        localAbs.startsWith(assetBaseDir) && existsSync(localAbs) && statSync(localAbs).isFile()
          ? localAbs
          : builtinAbs.startsWith(builtinRoot) && existsSync(builtinAbs) && statSync(builtinAbs).isFile()
            ? builtinAbs
            : null;
      if (abs) {
        res.writeHead(200, { 'Content-Type': MIME_TYPES[extname(abs).toLowerCase()] ?? 'application/octet-stream' });
        createReadStream(abs).pipe(res);
        return;
      }
    }
    res.writeHead(404);
    res.end('Not found');
  });

  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  const previewUrl = `http://127.0.0.1:${port}`;
  console.log(`Live WebGPU preview running at ${previewUrl} (watching ${scenePath})`);
  if (args.open) {
    openBrowserUrl(previewUrl);
  }
}

function normalizeCliArgs(argv) {
  const out = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if ((arg === '--from' || arg === '--to') && i + 1 < argv.length && /^-(?:\d+(?:\.\d*)?|\.\d+)$/.test(argv[i + 1])) {
      out.push(`${arg}=${argv[i + 1]}`);
      i++;
    } else {
      out.push(arg);
    }
  }
  return out;
}

async function main() {
  const cmd = process.argv[2];
  if (!cmd || cmd === '--help' || cmd === '-h') {
    console.log(`bebou-motion v2.0.0-alpha.1 — TypeScript + WebGPU 3D motion CLI

Usage:
  bebou-motion inspect     <scene.ts|scene.json> [--frames 9] [--at 0,2,4,6] [--cols 3] [--from <sec>] [--to <sec>] [--out sheet.png]
  bebou-motion render      <scene.ts|scene.json> [--take <dir>] [--fps 60|120] [--from <sec>] [--to <sec>] [--resolution 720p|1080p|4k] [--soundtrack track.mp3] [--out clip.mp4]
  bebou-motion preview     <scene.ts|scene.json> [--port 4410] [--open] [--width W] [--height H]
  bebou-motion extract-ref <input.mp4> [--frames 12] [--cols 4] [--threshold 0.18] [--out ref-sheet.png] [--json ref-cuts.json]
  bebou-motion compare     <target.mp4> <candidate.mp4> [--from <sec>] [--to <sec>] [--fps 12] [--sheet diff.png] [--bokeh-sheet bokeh.png] [--stack stacked.mp4] [--json report.json]`);
    return;
  }

  if (cmd === 'render' || cmd === 'inspect') {
    const { values, positionals } = parseArgs({
      args: normalizeCliArgs(process.argv.slice(3)),
      allowPositionals: true,
      options: {
        take: { type: 'string' },
        fps: { type: 'string' },
        from: { type: 'string' },
        to: { type: 'string' },
        frames: { type: 'string' },
        width: { type: 'string' },
        height: { type: 'string' },
        resolution: { type: 'string' },
        scale: { type: 'string' },
        shutter: { type: 'string' },
        shader: { type: 'string' },
        soundtrack: { type: 'string' },
        quality: { type: 'string', default: 'high' },
        out: { type: 'string' },
        at: { type: 'string' },
        cols: { type: 'string' },
        'no-webgpu': { type: 'boolean', default: false },
      },
    });
    await runGpuJob(cmd, values, positionals);
    return;
  }

  if (cmd === 'preview') {
    const { values, positionals } = parseArgs({
      args: process.argv.slice(3),
      allowPositionals: true,
      options: {
        port: { type: 'string', default: '4410' },
        open: { type: 'boolean', default: false },
        width: { type: 'string' },
        height: { type: 'string' },
      },
    });
    await runPreview(values, positionals);
    return;
  }

  if (cmd === 'extract-ref') {
    const { values, positionals } = parseArgs({
      args: process.argv.slice(3),
      allowPositionals: true,
      options: {
        frames: { type: 'string' },
        cols: { type: 'string' },
        threshold: { type: 'string' },
        out: { type: 'string' },
        json: { type: 'string' },
      },
    });
    await runExtractRef(positionals[0], values);
    return;
  }

  if (cmd === 'compare') {
    const { values, positionals } = parseArgs({
      args: process.argv.slice(3),
      allowPositionals: true,
      options: {
        from: { type: 'string' },
        to: { type: 'string' },
        fps: { type: 'string' },
        width: { type: 'string' },
        window: { type: 'string' },
        worst: { type: 'string' },
        sheet: { type: 'string' },
        'bokeh-sheet': { type: 'string' },
        stack: { type: 'string' },
        json: { type: 'string' },
      },
    });
    await runCompare(values, positionals);
    return;
  }

  throw new Error(`Unknown command: ${cmd}`);
}

main().catch((err) => {
  console.error(err?.message ?? err);
  process.exit(1);
});
