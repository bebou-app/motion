#!/usr/bin/env node
/**
 * Captures a real deterministic `take/` from a running diagrams.bebou.app build (?record=1).
 *
 * Uses `window.__bebouRecord` to step the Rust/WASM engine deterministically at 60 fps,
 * grabs raw cursor-less canvas frames via WebCodecs + Mediabunny, records Swiss & Sketch
 * keyframes, and writes `meta.json` with exact node drag coordinates for bebou-motion.
 *
 * Usage:
 *   node cli/capture-diagrams.mjs --site /path/to/apps/diagrams/out --out ./take-diagrams
 */
import { spawn } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const CLI_DIR = dirname(fileURLToPath(import.meta.url));
const BUNDLE_PATH = join(CLI_DIR, 'render-bundle.mjs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
  '.ico': 'image/x-icon',
};

const { values: args } = parseArgs({
  options: {
    site: { type: 'string' },
    out: { type: 'string', default: './take-diagrams' },
    fps: { type: 'string', default: '60' },
  },
});

if (!args.site) {
  console.error('Missing --site <path-to-diagrams-out-dir>');
  process.exit(2);
}

const siteDir = resolve(args.site);
const outDir = resolve(args.out);
const fps = Number(args.fps);
mkdirSync(join(outDir, 'keyframes'), { recursive: true });
mkdirSync(join(outDir, 'clips'), { recursive: true });

// Serve diagrams static export + mediabunny bundle + upload endpoints on one origin
const server = createServer((req, res) => {
  const urlPath = (req.url ?? '/').split('?')[0];
  if (urlPath === '/__bebou_bundle.mjs') {
    res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
    createReadStream(BUNDLE_PATH).pipe(res);
    return;
  }
  if (urlPath === '/__upload_clip' && req.method === 'POST') {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      writeFileSync(join(outDir, 'clips', 'topo-drag.mp4'), Buffer.concat(chunks));
      res.writeHead(200);
      res.end('OK');
    });
    return;
  }
  const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  let abs = join(siteDir, rel);
  if (!existsSync(abs) || !statSync(abs).isFile()) {
    abs = join(siteDir, 'index.html');
  }
  const ext = extname(abs).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME[ext] ?? 'application/octet-stream' });
  createReadStream(abs).pipe(res);
});

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const { port } = server.address();

const profile = mkdtempSync(join(tmpdir(), 'bebou-capture-'));
const cdpPort = 9400 + Math.floor(Math.random() * 400);
const chromeBin = process.env.BEBOU_CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const W = 1088;
const H = 640;

const chrome = spawn(
  chromeBin,
  [
    `--user-data-dir=${profile}`,
    `--remote-debugging-port=${cdpPort}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    `--window-size=${W},${H + 100}`,
    '--window-position=40,40',
    'about:blank',
  ],
  { stdio: 'ignore' }
);

let ws;
let nextId = 0;
const pending = new Map();
const send = (method, params = {}, sessionId) =>
  new Promise((res, rej) => {
    const id = ++nextId;
    pending.set(id, { res, rej });
    ws.send(JSON.stringify({ id, method, params, sessionId }));
  });

try {
  let ver;
  for (let i = 0; i < 100 && !ver; i++) {
    try {
      ver = await (await fetch(`http://127.0.0.1:${cdpPort}/json/version`)).json();
    } catch {
      await sleep(100);
    }
  }
  if (!ver) throw new Error('Chrome failed to start');
  ws = new WebSocket(ver.webSocketDebuggerUrl);
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    m.error ? p.rej(new Error(m.error.message)) : p.res(m.result);
  };
  await new Promise((r) => (ws.onopen = r));

  const { targetInfos } = await send('Target.getTargets');
  const page = targetInfos.find((t) => t.type === 'page');
  const { sessionId: s } = await send('Target.attachToTarget', { targetId: page.targetId, flatten: true });
  const S = (m, p) => send(m, p, s);
  const evaluate = async (expression) => {
    const r = await S('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) {
      throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    }
    return r.result.value;
  };

  const { windowId } = await send('Browser.getWindowForTarget', { targetId: page.targetId });
  for (let i = 0; i < 3; i++) {
    const [iw, ih] = await evaluate('[innerWidth, innerHeight]');
    const { bounds } = await send('Browser.getWindowBounds', { windowId });
    if (iw === W && ih === H) break;
    await send('Browser.setWindowBounds', {
      windowId,
      bounds: { width: bounds.width + W - iw, height: bounds.height + H - ih },
    });
    await sleep(250);
  }

  await S('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await S('Page.enable');
  await S('Page.navigate', { url: `http://127.0.0.1:${port}/?record=1` });

  // Wait for WASM engine & __bebouRecord bridge
  for (let i = 0; i < 80; i++) {
    const ready = await evaluate('Boolean(window.__bebouRecord?.ready && window.__bebouRecord.getNodes().length > 0)');
    if (ready) break;
    await sleep(100);
  }

  await sleep(400);

  // Run deterministic capture right inside Chrome using mediabunny CanvasSource (hardware H.264!)
  const result = await evaluate(`(async () => {
    const rec = window.__bebouRecord;
    rec.setManualClock(true);
    rec.setPanels(false, false);
    await new Promise((r) => setTimeout(r, 250));
    rec.fitView();
    // Warm up layout slightly so initial frame already looks crisp & moving
    for (let i = 0; i < 30; i++) rec.step(1 / 60);
    rec.fitView();

    const size = rec.getSize();
    const nodes = rec.getNodes();
    // Pick a central non-edge node to drag smoothly
    const cx = size.w * 0.5;
    const cy = size.h * 0.5;
    const target = [...nodes].sort((a, b) => Math.hypot(a.x - cx, a.y - cy) - Math.hypot(b.x - cx, b.y - cy))[0];

    const startX = target.x;
    const startY = target.y;
    // Move down-right into clear space so live 90° routing updates cleanly without colliding into Object Store
    const endX = Math.min(size.w - 160, startX + 96);
    const endY = Math.min(size.h - 110, startY + 92);

    const canvas = rec.getCanvas();
    // Normalize to even 1088x576 export canvas for crisp H.264 framing
    const outW = 1088;
    const outH = 576;
    const encCanvas = document.createElement('canvas');
    encCanvas.width = outW;
    encCanvas.height = outH;
    const encCtx = encCanvas.getContext('2d');

    const drawToEnc = () => {
      encCtx.clearRect(0, 0, outW, outH);
      const sRatio = canvas.width / canvas.height;
      const dRatio = outW / outH;
      let sx = 0, sy = 0, sw = canvas.width, sh = canvas.height;
      if (sRatio > dRatio) { sw = canvas.height * dRatio; sx = (canvas.width - sw) * 0.5; }
      else { sh = canvas.width / dRatio; sy = (canvas.height - sh) * 0.5; }
      encCtx.drawImage(canvas, sx, sy, sw, sh, 0, 0, outW, outH);
    };

    const fps = ${fps};
    const totalSec = 6.5;
    const totalFrames = Math.round(totalSec * fps);

    // Use WebCodecs + MediaRecorder-free muxer exported from bundle
    const bundle = await import('/__bebou_bundle.mjs');
    const clipRes = await bundle.encodeCanvasSequence(encCanvas, {
      fps,
      totalFrames,
      drawFrame: (frameIdx) => {
        const t = frameIdx / fps;
        if (frameIdx === Math.round(2.9 * fps)) {
          rec.beginDragNode(target.idx);
        }
        if (t >= 2.9 && t <= 4.5) {
          const u = (t - 2.9) / 1.6;
          // Exact easeInOutCubic + organic cubic Bézier matching evalCursor() drag arc so cursor stays glued to node
          const e = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
          const dx = endX - startX;
          const dy = endY - startY;
          const dist = Math.hypot(dx, dy);
          const nx = -dy / dist;
          const ny = dx / dist;
          const side = dx >= 0 ? -1 : 1;
          const bow = Math.min(76, dist * 0.08) * side;
          const c1x = startX + dx * 0.24 + nx * bow * 1.15;
          const c1y = startY + dy * 0.24 + ny * bow * 1.15;
          const c2x = startX + dx * 0.78 + nx * bow * 0.45;
          const c2y = startY + dy * 0.78 + ny * bow * 0.45;
          const inv = 1 - e;
          const inv2 = inv * inv;
          const e2 = e * e;
          const px = inv2 * inv * startX + 3 * inv2 * e * c1x + 3 * inv * e2 * c2x + e2 * e * endX;
          const py = inv2 * inv * startY + 3 * inv2 * e * c1y + 3 * inv * e2 * c2y + e2 * e * endY;
          rec.moveNodeScreen(target.idx, px, py);
        }
        if (frameIdx === Math.round(4.5 * fps)) {
          rec.endDragNode(target.idx, true);
        }
        rec.step(1 / fps);
        drawToEnc();
      },
    });

    await fetch('/__upload_clip', { method: 'POST', body: clipRes.buffer });

    // Capture perfectly aligned Swiss Clean & Sketch Mode keyframes at identical settled state
    for (let i = 0; i < 20; i++) rec.step(1 / 60);
    rec.setSketchMode(false);
    await new Promise((r) => setTimeout(r, 80));
    rec.renderNow();
    drawToEnc();
    const swissPng = encCanvas.toDataURL('image/png');

    rec.setSketchMode(true);
    await new Promise((r) => setTimeout(r, 120));
    rec.renderNow();
    drawToEnc();
    const sketchPng = encCanvas.toDataURL('image/png');

    return {
      width: outW,
      height: outH,
      fps,
      duration: totalSec,
      target: { id: target.id, label: target.label, startX, startY, endX, endY, stageW: size.w, stageH: size.h },
      swissPng,
      sketchPng,
      bytes: clipRes.buffer.byteLength,
    };
  })()`);

  writeFileSync(
    join(outDir, 'keyframes', 'topo-swiss.png'),
    Buffer.from(result.swissPng.split(',')[1], 'base64')
  );
  writeFileSync(
    join(outDir, 'keyframes', 'topo-sketch.png'),
    Buffer.from(result.sketchPng.split(',')[1], 'base64')
  );

  // Convert node coordinates from Topo canvas space to 1088x576 centered-crop space
  const sRatio = result.target.stageW / result.target.stageH;
  const dRatio = result.width / result.height;
  let cropX = 0;
  let cropY = 0;
  let cropW = result.target.stageW;
  let cropH = result.target.stageH;
  if (sRatio > dRatio) {
    cropW = result.target.stageH * dRatio;
    cropX = (result.target.stageW - cropW) * 0.5;
  } else {
    cropH = result.target.stageW / dRatio;
    cropY = (result.target.stageH - cropH) * 0.5;
  }
  const mapX = (x) => Math.round(((x - cropX) / cropW) * result.width);
  const mapY = (y) => Math.round(((y - cropY) / cropH) * result.height);
  const manifest = {
    version: 1,
    app: 'diagrams',
    url: 'https://diagrams.bebou.app',
    width: result.width,
    height: result.height,
    dpr: 1,
    fps: result.fps,
    duration: result.duration,
    keyframes: {
      'topo-swiss': 'keyframes/topo-swiss.png',
      'topo-sketch': 'keyframes/topo-sketch.png',
    },
    clips: {
      'topo-drag': 'clips/topo-drag.mp4',
    },
    events: [
      {
        t: 2.9,
        type: 'dragStart',
        x: mapX(result.target.startX),
        y: mapY(result.target.startY),
        label: `Drag ${result.target.label}`,
      },
      {
        t: 4.5,
        type: 'dragEnd',
        x: mapX(result.target.endX),
        y: mapY(result.target.endY),
        label: 'Live 90° re-route',
      },
    ],
  };

  writeFileSync(join(outDir, 'meta.json'), JSON.stringify(manifest, null, 2));
  console.log(
    `Captured take at ${outDir} (clip ${(result.bytes / 1024).toFixed(0)} KB, node "${result.target.label}")`
  );
} finally {
  try {
    await send('Browser.close');
  } catch {}
  chrome.kill();
  server.close();
  await sleep(200);
  rmSync(profile, { recursive: true, force: true });
}
