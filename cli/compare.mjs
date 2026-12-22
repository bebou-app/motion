/**
 * Quantitative Appearance + Optics/Bokeh + Animation video comparison engine for bebou-motion.
 *
 * Computes frame-aligned visual, optical focus/bokeh, AND temporal motion fidelity:
 *  1. Appearance (50%):
 *     - SSIM (Structural Similarity Index, 0..1) via ffmpeg ssim filter
 *     - PSNR (Peak Signal-to-Noise Ratio, dB) via ffmpeg psnr filter
 *     - Spatial Color L1 (0..1) on 160x90 area-downsampled RGB
 *     - Sobel Edge Structural Similarity (0..1) on 160x90 luma (unbiased by black pixels)
 *  2. Optics & Bokeh (18%) at 640x360 (high-res so 2-14px DoF bokeh & bloom halos are preserved):
 *     - Spatial Focus / DoF Bokeh Map (16x9 tiles): compares per-tile high-frequency RMS Laplacian
 *       sharpness normalized by local contrast, detecting over-sharp (missing bokeh) vs over-blurred
 *       elements and locating mismatched vertical zones (top / mid / bot).
 *     - Highlight Halation / Optical Bloom Spread: 2D integral-image annular halo energy around
 *       localized bright peaks (dots, orbs, glowing bars, specular accents).
 *  3. Animation & Easing (32%):
 *     - Spatial correlation of frame-to-frame |I(t) - I(t-1)| motion maps
 *     - Block Optical-Flow Vector Alignment (16x9 blocks) comparing direction & speed
 *     - Temporal easing velocity curve agreement
 *  - Optional 3-column visual diff sheet (--sheet: Target | Candidate | 4x Diff)
 *  - Optional bokeh/focus heatmap sheet (--bokeh-sheet: Target | Candidate | Focus Diff [Red=Over-Sharp/Missing Bokeh, Cyan=Over-Blurred])
 *  - Optional stacked top/bottom comparison MP4 (--stack)
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

function runExec(cmd, args, opts = {}) {
  return execFileSync(cmd, args, {
    encoding: 'utf8',
    maxBuffer: 128 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
    ...opts,
  });
}

function probeDuration(videoPath) {
  const out = runExec('ffprobe', [
    '-v',
    'error',
    '-show_entries',
    'format=duration:stream=width,height,r_frame_rate',
    '-of',
    'json',
    videoPath,
  ]);
  const data = JSON.parse(out);
  const vStream = (data.streams || []).find((s) => s.width && s.height) || {};
  return {
    duration: Number(data.format?.duration || 0),
    width: Number(vStream.width || 1280),
    height: Number(vStream.height || 720),
    fps: vStream.r_frame_rate || '30/1',
  };
}

function parseSsimLog(text) {
  const values = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /All:([0-9.]+)/.exec(line);
    if (m) values.push(Number(m[1]));
  }
  return values;
}

function parsePsnrLog(text) {
  const values = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /psnr_avg:([0-9.]+|inf)/.exec(line);
    if (m) {
      values.push(m[1] === 'inf' ? 60.0 : Math.min(60.0, Number(m[1])));
    }
  }
  return values;
}

function extractRawRgb(videoPath, startSec, durationSec, fps, w, h) {
  const args = ['-v', 'error'];
  if (startSec > 0) args.push('-ss', String(startSec));
  args.push('-t', String(durationSec), '-i', videoPath);
  args.push(
    '-vf',
    `fps=${fps},scale=${w}:${h}:flags=area`,
    '-f',
    'rawvideo',
    '-pix_fmt',
    'rgb24',
    '-'
  );
  return execFileSync('ffmpeg', args, {
    maxBuffer: 512 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function computeLuma(rgb, offset, count) {
  const out = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const p = offset + i * 3;
    out[i] = 0.299 * rgb[p] + 0.587 * rgb[p + 1] + 0.114 * rgb[p + 2];
  }
  return out;
}

function computeSobelMag(luma, w, h, out) {
  out.fill(0);
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const i = row + x;
      const gx =
        -luma[i - w - 1] + luma[i - w + 1] - 2 * luma[i - 1] + 2 * luma[i + 1] - luma[i + w - 1] + luma[i + w + 1];
      const gy =
        -luma[i - w - 1] - 2 * luma[i - w] - luma[i - w + 1] + luma[i + w - 1] + 2 * luma[i + w] + luma[i + w + 1];
      out[i] = Math.hypot(gx, gy) * 0.25;
    }
  }
}

/**
 * Computes fast 2D block-matching optical flow vectors (vx, vy) on an NxM grid.
 * Returns Int8Array of length gridW * gridH * 2.
 */
function estimateBlockFlow(prevLuma, currLuma, w, h, blockSize, searchRadius) {
  const cols = Math.floor(w / blockSize);
  const rows = Math.floor(h / blockSize);
  const flow = new Float32Array(cols * rows * 2);

  for (let by = 0; by < rows; by++) {
    const y0 = by * blockSize;
    for (let bx = 0; bx < cols; bx++) {
      const x0 = bx * blockSize;
      // Check if block has enough temporal change to warrant displacement search
      let zeroSad = 0;
      let variance = 0;
      let meanVal = 0;
      for (let dy = 0; dy < blockSize; dy++) {
        const r = (y0 + dy) * w + x0;
        for (let dx = 0; dx < blockSize; dx++) {
          const p = prevLuma[r + dx];
          const c = currLuma[r + dx];
          zeroSad += Math.abs(c - p);
          meanVal += p;
        }
      }
      const nPix = blockSize * blockSize;
      meanVal /= nPix;
      // Skip completely static blocks (zero motion)
      if (zeroSad / nPix < 1.8) {
        continue;
      }
      for (let dy = 0; dy < blockSize; dy++) {
        const r = (y0 + dy) * w + x0;
        for (let dx = 0; dx < blockSize; dx++) {
          const d = prevLuma[r + dx] - meanVal;
          variance += d * d;
        }
      }
      // Low-texture uniform fade (e.g. glow flash) has no well-defined spatial flow
      if (variance / nPix < 12) {
        continue;
      }

      let bestSad = zeroSad * 0.96; // small zero-motion bias to reject noise
      let bestDx = 0;
      let bestDy = 0;

      for (let sy = -searchRadius; sy <= searchRadius; sy++) {
        const ty = y0 + sy;
        if (ty < 0 || ty + blockSize > h) continue;
        for (let sx = -searchRadius; sx <= searchRadius; sx++) {
          if (sx === 0 && sy === 0) continue;
          const tx = x0 + sx;
          if (tx < 0 || tx + blockSize > w) continue;
          let sad = 0;
          for (let dy = 0; dy < blockSize; dy++) {
            const rp = (y0 + dy) * w + x0;
            const rc = (ty + dy) * w + tx;
            for (let dx = 0; dx < blockSize; dx++) {
              sad += Math.abs(currLuma[rc + dx] - prevLuma[rp + dx]);
            }
            if (sad >= bestSad) break;
          }
          if (sad < bestSad) {
            bestSad = sad;
            bestDx = sx;
            bestDy = sy;
          }
        }
      }

      const idx = (by * cols + bx) * 2;
      flow[idx] = bestDx;
      flow[idx + 1] = bestDy;
    }
  }
  return flow;
}

function computeVisualAndAnimationMetrics(bufA, bufB, w, h) {
  const nPix = w * h;
  const frameBytes = nPix * 3;
  const frameCount = Math.min(Math.floor(bufA.length / frameBytes), Math.floor(bufB.length / frameBytes));

  const spatialScores = [];
  const edgeScores = [];
  const motionSpatialScores = [];
  const motionEnergyTarget = [];
  const motionEnergyCand = [];
  const flowScores = [];

  const edgeA = new Float32Array(nPix);
  const edgeB = new Float32Array(nPix);
  let prevLumaA = null;
  let prevLumaB = null;

  const blockSize = 10; // 160x90 -> 16x9 motion blocks
  const searchRadius = 5;

  for (let f = 0; f < frameCount; f++) {
    const base = f * frameBytes;
    let absSum = 0;
    for (let i = 0; i < frameBytes; i++) {
      absSum += Math.abs(bufA[base + i] - bufB[base + i]);
    }
    const mae = absSum / (frameBytes * 255);
    spatialScores.push(Math.max(0, 1 - mae));

    const lumaA = computeLuma(bufA, base, nPix);
    const lumaB = computeLuma(bufB, base, nPix);

    // 1. Sobel edge structure comparison (immune to large black backgrounds)
    computeSobelMag(lumaA, w, h, edgeA);
    computeSobelMag(lumaB, w, h, edgeB);
    let dotE = 0;
    let normEA = 0;
    let normEB = 0;
    for (let i = 0; i < nPix; i++) {
      const a = edgeA[i];
      const b = edgeB[i];
      dotE += a * b;
      normEA += a * a;
      normEB += b * b;
    }
    const edgeCos = normEA < 100 && normEB < 100 ? 1 : dotE / (Math.sqrt(normEA * normEB) + 1e-6);
    const edgeMagRatio =
      normEA < 100 && normEB < 100
        ? 1
        : (2 * Math.sqrt(normEA) * Math.sqrt(normEB)) / (normEA + normEB + 1e-6);
    edgeScores.push(0.75 * edgeCos + 0.25 * edgeMagRatio);

    // 2. Temporal Animation & Motion Fidelity (between frame f-1 and f)
    if (prevLumaA && prevLumaB) {
      let dotM = 0;
      let normMA = 0;
      let normMB = 0;
      let energyA = 0;
      let energyB = 0;

      for (let i = 0; i < nPix; i++) {
        const dA = Math.abs(lumaA[i] - prevLumaA[i]);
        const dB = Math.abs(lumaB[i] - prevLumaB[i]);
        // Threshold tiny H.264 compression flicker (< 2.0/255)
        const mA = dA > 2.0 ? dA : 0;
        const mB = dB > 2.0 ? dB : 0;
        dotM += mA * mB;
        normMA += mA * mA;
        normMB += mB * mB;
        energyA += mA;
        energyB += mB;
      }

      const avgEA = energyA / (nPix * 255);
      const avgEB = energyB / (nPix * 255);
      motionEnergyTarget.push(avgEA);
      motionEnergyCand.push(avgEB);

      if (avgEA < 0.0012 && avgEB < 0.0012) {
        // Both frames genuinely static (e.g. calm hold)
        motionSpatialScores.push(1.0);
        flowScores.push(1.0);
      } else {
        const mCos = dotM / (Math.sqrt(normMA * normMB) + 1e-6);
        const mMag = (2 * avgEA * avgEB) / (avgEA * avgEA + avgEB * avgEB + 1e-9);
        motionSpatialScores.push(0.6 * mCos + 0.4 * mMag);

        // 3. Block Optical Flow Vector Alignment (direction + velocity)
        const flowA = estimateBlockFlow(prevLumaA, lumaA, w, h, blockSize, searchRadius);
        const flowB = estimateBlockFlow(prevLumaB, lumaB, w, h, blockSize, searchRadius);
        let fDot = 0;
        let fNormA = 0;
        let fNormB = 0;
        for (let k = 0; k < flowA.length; k++) {
          fDot += flowA[k] * flowB[k];
          fNormA += flowA[k] * flowA[k];
          fNormB += flowB[k] * flowB[k];
        }
        if (fNormA < 2 && fNormB < 2) {
          // Pure in-place luminance animation (glow/fade/karaoke), fall back to motion magnitude agreement
          flowScores.push(mMag);
        } else {
          const fCos = Math.max(0, fDot / (Math.sqrt(fNormA * fNormB) + 1e-6));
          const fMag = (2 * Math.sqrt(fNormA) * Math.sqrt(fNormB)) / (fNormA + fNormB + 1e-6);
          flowScores.push(0.65 * fCos + 0.35 * fMag);
        }
      }
    } else {
      motionEnergyTarget.push(0);
      motionEnergyCand.push(0);
      motionSpatialScores.push(1.0);
      flowScores.push(1.0);
    }

    prevLumaA = lumaA;
    prevLumaB = lumaB;
  }

  return {
    spatialScores,
    edgeScores,
    motionSpatialScores,
    motionEnergyTarget,
    motionEnergyCand,
    flowScores,
  };
}

/**
 * Computes Pearson/cosine easing-curve correlation between Target and Candidate motion energy over a window.
 */
function computeEasingCurveAgreement(arrA, arrB) {
  let dot = 0;
  let nA = 0;
  let nB = 0;
  let sumA = 0;
  let sumB = 0;
  for (let i = 0; i < arrA.length; i++) {
    const a = arrA[i];
    const b = arrB[i];
    dot += a * b;
    nA += a * a;
    nB += b * b;
    sumA += a;
    sumB += b;
  }
  if (sumA < 0.005 && sumB < 0.005) return 1.0;
  const cos = dot / (Math.sqrt(nA * nB) + 1e-9);
  const mag = (2 * sumA * sumB) / (sumA * sumA + sumB * sumB + 1e-9);
  return 0.65 * cos + 0.35 * mag;
}

function quantile(sorted, q) {
  if (!sorted.length) return 0;
  const idx = Math.max(0, Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * q)));
  return sorted[idx];
}

function mean(arr) {
  if (!arr.length) return 0;
  let s = 0;
  for (const v of arr) s += v;
  return s / arr.length;
}

/**
 * Streams raw 8-bit grayscale frames from ffmpeg with constant low RAM (< 2 MB).
 */
function createGrayFrameReader(videoPath, startSec, durationSec, fps, w, h) {
  const frameBytes = w * h;
  const args = ['-v', 'error'];
  if (startSec > 0) args.push('-ss', String(startSec));
  args.push('-t', String(durationSec), '-i', videoPath);
  args.push(
    '-vf',
    `fps=${fps},scale=${w}:${h}:flags=lanczos`,
    '-f',
    'rawvideo',
    '-pix_fmt',
    'gray',
    '-'
  );
  const proc = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
  const chunks = [];
  let buffered = 0;
  let ended = false;
  let err = null;
  let waiter = null;

  const wake = () => {
    if (waiter) {
      const fn = waiter;
      waiter = null;
      fn();
    }
  };

  proc.stdout.on('data', (chunk) => {
    chunks.push(chunk);
    buffered += chunk.length;
    if (buffered >= frameBytes * 4) proc.stdout.pause();
    wake();
  });
  proc.stdout.on('end', () => {
    ended = true;
    wake();
  });
  proc.on('error', (e) => {
    err = e;
    ended = true;
    wake();
  });

  async function next() {
    while (buffered < frameBytes && !ended) {
      await new Promise((resolveWait) => {
        waiter = resolveWait;
      });
    }
    if (err) throw err;
    if (buffered < frameBytes) return null;
    const out = new Uint8Array(frameBytes);
    let filled = 0;
    while (filled < frameBytes) {
      const head = chunks[0];
      const need = frameBytes - filled;
      if (head.length <= need) {
        out.set(head, filled);
        filled += head.length;
        chunks.shift();
      } else {
        out.set(head.subarray(0, need), filled);
        chunks[0] = head.subarray(need);
        filled += need;
      }
    }
    buffered -= frameBytes;
    if (buffered < frameBytes * 2 && !ended) proc.stdout.resume();
    return out;
  }

  function close() {
    try {
      proc.kill();
    } catch {
      // ignore
    }
  }

  return { next, close };
}

function buildIntegralImage(gray, w, h, out) {
  const stride = w + 1;
  out.fill(0, 0, stride);
  for (let y = 0; y < h; y++) {
    const srcRow = y * w;
    const dstRow = (y + 1) * stride;
    const prevRow = y * stride;
    out[dstRow] = 0;
    let rowSum = 0;
    for (let x = 0; x < w; x++) {
      rowSum += gray[srcRow + x];
      out[dstRow + x + 1] = out[prevRow + x + 1] + rowSum;
    }
  }
}

function rectSum(ii, stride, x0, y0, x1, y1) {
  return ii[y1 * stride + x1] - ii[y0 * stride + x1] - ii[y1 * stride + x0] + ii[y0 * stride + x0];
}

/**
 * Analyzes per-tile optical sharpness / DoF bokeh focus map and localized highlight bloom/halation
 * on a pair of high-resolution (e.g. 640x360) grayscale frames.
 */
export function analyzeFrameOptics(grayA, grayB, w, h, scratch = {}) {
  const cols = 16;
  const rows = 9;
  const tw = Math.floor(w / cols);
  const th = Math.floor(h / rows);
  const tileBias = new Float32Array(cols * rows);
  const sharpArrA = new Float32Array(cols * rows);
  const sharpArrB = new Float32Array(cols * rows);
  const tileWeights = new Float32Array(cols * rows);

  let wSum = 0;
  let simSum = 0;
  let biasSum = 0;
  let zoneSum = [0, 0, 0]; // top, mid, bot
  let zoneW = [0, 0, 0];

  for (let ty = 0; ty < rows; ty++) {
    const yStart = Math.max(1, ty * th);
    const yEnd = Math.min(h - 1, (ty + 1) * th);
    const zone = ty < 3 ? 0 : ty < 6 ? 1 : 2;
    for (let tx = 0; tx < cols; tx++) {
      const xStart = Math.max(1, tx * tw);
      const xEnd = Math.min(w - 1, (tx + 1) * tw);
      let sumA = 0;
      let sumSqA = 0;
      let lapSqA = 0;
      let sumB = 0;
      let sumSqB = 0;
      let lapSqB = 0;
      let count = 0;

      for (let y = yStart; y < yEnd; y++) {
        const rowOff = y * w;
        for (let x = xStart; x < xEnd; x++) {
          const idx = rowOff + x;
          const a = grayA[idx];
          const b = grayB[idx];
          sumA += a;
          sumSqA += a * a;
          sumB += b;
          sumSqB += b * b;
          const lapA = 4 * a - grayA[idx - 1] - grayA[idx + 1] - grayA[idx - w] - grayA[idx + w];
          const lapB = 4 * b - grayB[idx - 1] - grayB[idx + 1] - grayB[idx - w] - grayB[idx + w];
          lapSqA += lapA * lapA;
          lapSqB += lapB * lapB;
          count++;
        }
      }

      if (count === 0) continue;
      const meanA = sumA / count;
      const meanB = sumB / count;
      const stdA = Math.sqrt(Math.max(0, sumSqA / count - meanA * meanA));
      const stdB = Math.sqrt(Math.max(0, sumSqB / count - meanB * meanB));
      const rmsLapA = Math.sqrt(lapSqA / count);
      const rmsLapB = Math.sqrt(lapSqB / count);

      // Dimensionless tile sharpness ratio: high for crisp blur=0 edges/text/dots, low for optical bokeh
      const sharpA = rmsLapA / (stdA + 4.0);
      const sharpB = rmsLapB / (stdB + 4.0);
      const tIdx = ty * cols + tx;
      sharpArrA[tIdx] = sharpA;
      sharpArrB[tIdx] = sharpB;

      // Sub-linear capped contrast weight (0..1): once a tile has visible structure (std >= 20),
      // bright white focused elements cannot drown out blurred dim cards or glowing indicator dots!
      const maxStd = Math.max(stdA, stdB);
      const wt = Math.min(1.0, Math.max(0, maxStd - 4.0) / 16.0);
      tileWeights[tIdx] = wt;
      if (wt > 0.05) {
        // Positive logRatio => candidate is OVER-SHARP (missing bokeh blur); negative => candidate is OVER-BLURRED
        const logRatio = Math.log((sharpB + 0.08) / (sharpA + 0.08));
        const tileSim = Math.exp(-0.95 * Math.abs(logRatio));
        wSum += wt;
        simSum += tileSim * wt;
        biasSum += logRatio * wt;
        zoneSum[zone] += logRatio * wt;
        zoneW[zone] += wt;
        tileBias[tIdx] = logRatio * wt;
      }
    }
  }

  let focusScore = 1.0;
  let sharpBias = 0;
  if (wSum > 1e-3) {
    const magAgree = simSum / wSum;
    // Penalize localized bokeh failures (e.g. a single un-blurred dot or 2-4 blurred cards around 1 sharp card)
    const activeSims = [];
    let dotF = 0;
    let normFA = 0;
    let normFB = 0;
    for (let i = 0; i < cols * rows; i++) {
      const wt = tileWeights[i];
      if (wt <= 0.05) continue;
      const a = sharpArrA[i] * wt;
      const b = sharpArrB[i] * wt;
      dotF += a * b;
      normFA += a * a;
      normFB += b * b;
      const lr = Math.log((sharpArrB[i] + 0.08) / (sharpArrA[i] + 0.08));
      activeSims.push(Math.exp(-0.95 * Math.abs(lr)));
    }
    activeSims.sort((a, b) => a - b);
    const qCount = Math.max(1, Math.ceil(activeSims.length * 0.25));
    let worstQSum = 0;
    for (let i = 0; i < qCount; i++) worstQSum += activeSims[i];
    const worstQuartileSim = worstQSum / qCount;
    const patternCos = normFA < 1e-6 && normFB < 1e-6 ? 1 : dotF / (Math.sqrt(normFA * normFB) + 1e-6);
    focusScore = 0.5 * magAgree + 0.3 * worstQuartileSim + 0.2 * patternCos;
    sharpBias = Math.max(-1.5, Math.min(1.5, biasSum / wSum));
  }

  // Highlight Halation / Optical Bloom Spread — per-tile peak sampling so a small glowing bokeh dot
  // isn't drowned out by large crisp white headings on the same frame!
  const iiLen = (w + 1) * (h + 1);
  if (!scratch.iiA || scratch.iiA.length !== iiLen) {
    scratch.iiA = new Float64Array(iiLen);
    scratch.iiB = new Float64Array(iiLen);
  }
  const iiA = scratch.iiA;
  const iiB = scratch.iiB;
  buildIntegralImage(grayA, w, h, iiA);
  buildIntegralImage(grayB, w, h, iiB);

  const stride = w + 1;
  const rCore = 3;
  const rMid = 13;
  const rFar = 24;
  const coreArea = (2 * rCore + 1) * (2 * rCore + 1);
  const midRingArea = (2 * rMid + 1) * (2 * rMid + 1) - coreArea;
  const farRingArea = (2 * rFar + 1) * (2 * rFar + 1) - (2 * rMid + 1) * (2 * rMid + 1);

  const tileHaloSims = [];
  let haloW = 0;
  let haloAgreeSum = 0;
  let haloBiasSum = 0;

  for (let ty = 0; ty < rows; ty++) {
    const yStart = Math.max(rFar, ty * th);
    const yEnd = Math.min(h - rFar, (ty + 1) * th);
    for (let tx = 0; tx < cols; tx++) {
      const xStart = Math.max(rFar, tx * tw);
      const xEnd = Math.min(w - rFar, (tx + 1) * tw);
      let bestX = -1;
      let bestY = -1;
      let bestLuma = 110;
      for (let y = yStart; y < yEnd; y += 3) {
        const rowOff = y * w;
        for (let x = xStart; x < xEnd; x += 3) {
          const m = Math.max(grayA[rowOff + x], grayB[rowOff + x]);
          if (m > bestLuma) {
            bestLuma = m;
            bestX = x;
            bestY = y;
          }
        }
      }
      if (bestX < 0) continue;

      const cSumA = rectSum(iiA, stride, bestX - rCore, bestY - rCore, bestX + rCore + 1, bestY + rCore + 1);
      const mSumA = rectSum(iiA, stride, bestX - rMid, bestY - rMid, bestX + rMid + 1, bestY + rMid + 1);
      const fSumA = rectSum(iiA, stride, bestX - rFar, bestY - rFar, bestX + rFar + 1, bestY + rFar + 1);
      const coreA = cSumA / coreArea;
      const midA = (mSumA - cSumA) / midRingArea;
      const farA = (fSumA - mSumA) / farRingArea;
      const peakA = Math.max(0, coreA - farA);

      const cSumB = rectSum(iiB, stride, bestX - rCore, bestY - rCore, bestX + rCore + 1, bestY + rCore + 1);
      const mSumB = rectSum(iiB, stride, bestX - rMid, bestY - rMid, bestX + rMid + 1, bestY + rMid + 1);
      const fSumB = rectSum(iiB, stride, bestX - rFar, bestY - rFar, bestX + rFar + 1, bestY + rFar + 1);
      const coreB = cSumB / coreArea;
      const midB = (mSumB - cSumB) / midRingArea;
      const farB = (fSumB - mSumB) / farRingArea;
      const peakB = Math.max(0, coreB - farB);

      const maxPeak = Math.max(peakA, peakB);
      if (maxPeak < 24) continue;

      const haloA = Math.max(0, Math.min(1, (midA - farA) / Math.max(24, peakA)));
      const haloB = Math.max(0, Math.min(1, (midB - farB) / Math.max(24, peakB)));
      const sim = Math.exp(-3.0 * Math.abs(haloB - haloA));
      const weight = Math.min(1.0, maxPeak / 60);
      haloW += weight;
      haloAgreeSum += sim * weight;
      haloBiasSum += (haloB - haloA) * weight;
      tileHaloSims.push(sim);
    }
  }

  let haloScore = 1.0;
  let haloBias = 0;
  if (haloW > 1e-3) {
    tileHaloSims.sort((a, b) => a - b);
    const qh = Math.max(1, Math.ceil(tileHaloSims.length * 0.25));
    let wqH = 0;
    for (let i = 0; i < qh; i++) wqH += tileHaloSims[i];
    haloScore = 0.65 * (haloAgreeSum / haloW) + 0.35 * (wqH / qh);
    haloBias = haloBiasSum / haloW;
  }

  return {
    focusScore,
    haloScore,
    opticsScore: 0.65 * focusScore + 0.35 * haloScore,
    sharpBias,
    haloBias,
    zoneBias: [
      zoneW[0] > 1e-3 ? zoneSum[0] / zoneW[0] : 0,
      zoneW[1] > 1e-3 ? zoneSum[1] / zoneW[1] : 0,
      zoneW[2] > 1e-3 ? zoneSum[2] / zoneW[2] : 0,
    ],
    tileBias,
    cols,
    rows,
  };
}

async function computeOpticsSeries(targetPath, candidatePath, fromSec, durationSec, fps, w, h) {
  const readerA = createGrayFrameReader(targetPath, fromSec, durationSec, fps, w, h);
  const readerB = createGrayFrameReader(candidatePath, fromSec, durationSec, fps, w, h);
  const focusScores = [];
  const haloScores = [];
  const opticsScores = [];
  const sharpBiases = [];
  const haloBiases = [];
  const zoneBiases = [];
  const scratch = {};
  try {
    while (true) {
      const [gA, gB] = await Promise.all([readerA.next(), readerB.next()]);
      if (!gA || !gB) break;
      const res = analyzeFrameOptics(gA, gB, w, h, scratch);
      focusScores.push(res.focusScore);
      haloScores.push(res.haloScore);
      opticsScores.push(res.opticsScore);
      sharpBiases.push(res.sharpBias);
      haloBiases.push(res.haloBias);
      zoneBiases.push(res.zoneBias);
    }
  } finally {
    readerA.close();
    readerB.close();
  }
  return { focusScores, haloScores, opticsScores, sharpBiases, haloBiases, zoneBiases };
}

function formatBokehDiagnosis(sharpBias, haloBias, zoneBias) {
  const parts = [];
  const overZones = [];
  const underZones = [];
  const names = ['top', 'mid', 'bot'];
  for (let i = 0; i < 3; i++) {
    if (zoneBias[i] > 0.22) overZones.push(`${names[i]}+${zoneBias[i].toFixed(2)}`);
    else if (zoneBias[i] < -0.22) underZones.push(`${names[i]}${zoneBias[i].toFixed(2)}`);
  }
  if (sharpBias > 0.14 || overZones.length > 0) {
    const tag = sharpBias > 0.14 ? `OVER-SHARP +${sharpBias.toFixed(2)}` : 'OVER-SHARP';
    parts.push(`${tag}${overZones.length ? ` [${overZones.join(',')}]` : ''}`);
  } else if (sharpBias < -0.14 || underZones.length > 0) {
    const tag = sharpBias < -0.14 ? `OVER-BLUR ${sharpBias.toFixed(2)}` : 'OVER-BLUR';
    parts.push(`${tag}${underZones.length ? ` [${underZones.join(',')}]` : ''}`);
  }
  if (haloBias < -0.05) {
    parts.push(`low-bloom ${haloBias.toFixed(2)}`);
  } else if (haloBias > 0.08) {
    parts.push(`high-bloom +${haloBias.toFixed(2)}`);
  }
  return parts.length ? parts.join(', ') : 'balanced';
}

function renderBokehHeatmapRow(targetPath, candidatePath, ts, tmpDir, idx) {
  const pw = 426;
  const ph = 240;
  const rawA = execFileSync(
    'ffmpeg',
    ['-v', 'error', '-ss', String(ts), '-i', targetPath, '-vf', `scale=${pw}:${ph}:flags=lanczos`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'],
    { maxBuffer: 16 * 1024 * 1024 }
  );
  const rawB = execFileSync(
    'ffmpeg',
    ['-v', 'error', '-ss', String(ts), '-i', candidatePath, '-vf', `scale=${pw}:${ph}:flags=lanczos`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'],
    { maxBuffer: 16 * 1024 * 1024 }
  );
  const nPix = pw * ph;
  const grayA = new Uint8Array(nPix);
  const grayB = new Uint8Array(nPix);
  for (let i = 0; i < nPix; i++) {
    const p = i * 3;
    grayA[i] = Math.round(0.299 * rawA[p] + 0.587 * rawA[p + 1] + 0.114 * rawA[p + 2]);
    grayB[i] = Math.round(0.299 * rawB[p] + 0.587 * rawB[p + 1] + 0.114 * rawB[p + 2]);
  }
  const opt = analyzeFrameOptics(grayA, grayB, pw, ph);
  const rowW = pw * 3;
  const outRgb = Buffer.alloc(rowW * ph * 3);
  const tw = pw / opt.cols;
  const th = ph / opt.rows;

  for (let y = 0; y < ph; y++) {
    const ty = Math.min(opt.rows - 1, Math.floor(y / th));
    for (let x = 0; x < pw; x++) {
      const srcP = (y * pw + x) * 3;
      const dst0 = (y * rowW + x) * 3;
      const dst1 = (y * rowW + pw + x) * 3;
      const dst2 = (y * rowW + pw * 2 + x) * 3;
      // Panel 0: Target
      outRgb[dst0] = rawA[srcP];
      outRgb[dst0 + 1] = rawA[srcP + 1];
      outRgb[dst0 + 2] = rawA[srcP + 2];
      // Panel 1: Candidate
      outRgb[dst1] = rawB[srcP];
      outRgb[dst1 + 1] = rawB[srcP + 1];
      outRgb[dst1 + 2] = rawB[srcP + 2];
      // Panel 2: Bokeh/Focus Diff Heatmap over Candidate luma (Red=OVER-SHARP/missing bokeh, Cyan=OVER-BLURRED)
      const tx = Math.min(opt.cols - 1, Math.floor(x / tw));
      const bias = opt.tileBias[ty * opt.cols + tx];
      const base = Math.round(grayB[y * pw + x] * 0.45);
      if (bias > 0.08) {
        const amt = Math.min(1, (bias - 0.08) / 0.85);
        outRgb[dst2] = Math.min(255, Math.round(base + amt * 240));
        outRgb[dst2 + 1] = Math.min(255, Math.round(base * (1 - amt * 0.65) + amt * 45));
        outRgb[dst2 + 2] = Math.min(255, Math.round(base * (1 - amt * 0.85)));
      } else if (bias < -0.08) {
        const amt = Math.min(1, (-bias - 0.08) / 0.85);
        outRgb[dst2] = Math.min(255, Math.round(base * (1 - amt * 0.85)));
        outRgb[dst2 + 1] = Math.min(255, Math.round(base + amt * 215));
        outRgb[dst2 + 2] = Math.min(255, Math.round(base + amt * 245));
      } else {
        outRgb[dst2] = base;
        outRgb[dst2 + 1] = base;
        outRgb[dst2 + 2] = base;
      }
    }
  }
  const rowOut = join(tmpDir, `bokeh_row_${idx}.png`);
  execFileSync(
    'ffmpeg',
    ['-y', '-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${rowW}x${ph}`, '-i', '-', '-frames:v', '1', rowOut],
    { input: outRgb }
  );
  return rowOut;
}

export async function runCompare(values, positionals) {
  if (positionals.length < 2) {
    throw new Error(
      'Usage: bebou-motion compare <target.mp4> <candidate.mp4> [--from 0] [--to 92] [--fps 12] [--width 640] [--window 3] [--worst 10] [--sheet diff.png] [--bokeh-sheet bokeh.png] [--stack stacked.mp4] [--json report.json]'
    );
  }

  const targetPath = resolve(positionals[0]);
  const candidatePath = resolve(positionals[1]);
  if (!existsSync(targetPath)) throw new Error(`Target video not found: ${targetPath}`);
  if (!existsSync(candidatePath)) throw new Error(`Candidate video not found: ${candidatePath}`);

  const fps = Math.max(1, Math.min(60, Number(values.fps || 12)));
  const cmpWidth = Math.max(160, Math.min(1920, Number(values.width || 640)));
  const windowSec = Math.max(0.5, Number(values.window || 3));
  const worstCount = Math.max(1, Number(values.worst || 10));

  const targetMeta = probeDuration(targetPath);
  const candMeta = probeDuration(candidatePath);

  const fromSec = Math.max(0, Number(values.from ?? 0));
  const maxCommon = Math.min(targetMeta.duration, candMeta.duration);
  const toSec = values.to !== undefined ? Math.min(maxCommon, Number(values.to)) : maxCommon;
  const durationSec = Math.max(0.1, toSec - fromSec);

  const cmpHeight = Math.round((cmpWidth * targetMeta.height) / targetMeta.width / 2) * 2;
  const tmpDir = mkdtempSync(join(tmpdir(), 'bebou-compare-'));

  try {
    const ssimLog = join(tmpDir, 'ssim.log');
    const psnrLog = join(tmpDir, 'psnr.log');

    const filterComplex = [
      `[0:v]fps=${fps},scale=${cmpWidth}:${cmpHeight}:flags=lanczos,setpts=PTS-STARTPTS,split=2[a1][a2]`,
      `[1:v]fps=${fps},scale=${cmpWidth}:${cmpHeight}:flags=lanczos,setpts=PTS-STARTPTS,split=2[b1][b2]`,
      `[a1][b1]ssim=stats_file=${ssimLog}[out1]`,
      `[a2][b2]psnr=stats_file=${psnrLog}[out2]`,
    ].join(';');

    const ffArgs = ['-v', 'error'];
    if (fromSec > 0) ffArgs.push('-ss', String(fromSec));
    ffArgs.push('-t', String(durationSec), '-i', targetPath);
    if (fromSec > 0) ffArgs.push('-ss', String(fromSec));
    ffArgs.push('-t', String(durationSec), '-i', candidatePath);
    ffArgs.push('-filter_complex', filterComplex, '-map', '[out1]', '-f', 'null', '-', '-map', '[out2]', '-f', 'null', '-');

    runExec('ffmpeg', ffArgs);

    const ssimVals = parseSsimLog(readFileSync(ssimLog, 'utf8'));
    const psnrVals = parsePsnrLog(readFileSync(psnrLog, 'utf8'));

    // 160x90 analysis for spatial color, Sobel edges, temporal motion maps, and 16x9 block optical flow
    const anW = 160;
    const anH = Math.max(40, Math.round((anW * targetMeta.height) / targetMeta.width / 2) * 2);
    const rgbA = extractRawRgb(targetPath, fromSec, durationSec, fps, anW, anH);
    const rgbB = extractRawRgb(candidatePath, fromSec, durationSec, fps, anW, anH);
    const {
      spatialScores,
      edgeScores,
      motionSpatialScores,
      motionEnergyTarget,
      motionEnergyCand,
      flowScores,
    } = computeVisualAndAnimationMetrics(rgbA, rgbB, anW, anH);

    // High-resolution (cmpWidth x cmpHeight, default 640x360) spatial bokeh / focus-map & highlight halation pass
    const {
      focusScores,
      haloScores,
      opticsScores,
      sharpBiases,
      haloBiases,
      zoneBiases,
    } = await computeOpticsSeries(targetPath, candidatePath, fromSec, durationSec, fps, cmpWidth, cmpHeight);

    const n = Math.min(
      ssimVals.length,
      psnrVals.length,
      spatialScores.length,
      edgeScores.length,
      motionSpatialScores.length,
      flowScores.length,
      opticsScores.length
    );
    if (n === 0) {
      throw new Error('No comparable frames were extracted. Check --from/--to bounds.');
    }

    const frames = [];
    for (let i = 0; i < n; i++) {
      const t = fromSec + i / fps;
      const ssim = ssimVals[i];
      const psnr = psnrVals[i];
      const spatial = spatialScores[i];
      const edge = edgeScores[i];
      const focus = focusScores[i];
      const halo = haloScores[i];
      const optics = opticsScores[i] * 100;
      const motionMap = motionSpatialScores[i];
      const flow = flowScores[i];
      const appearance = (0.45 * ssim + 0.3 * spatial + 0.25 * edge) * 100;
      const animation = (0.55 * motionMap + 0.45 * flow) * 100;
      const score = 0.5 * appearance + 0.18 * optics + 0.32 * animation;
      frames.push({
        t,
        ssim,
        psnr,
        spatial,
        edge,
        focus,
        halo,
        optics,
        sharpBias: sharpBiases[i],
        haloBias: haloBiases[i],
        zoneBias: zoneBiases[i],
        motionMap,
        flow,
        motionEnergyTarget: motionEnergyTarget[i],
        motionEnergyCand: motionEnergyCand[i],
        appearance,
        animation,
        score,
      });
    }

    // Aggregate into temporal windows (also computing window-level easing velocity & bokeh focus diagnostics!)
    const windows = [];
    const framesPerWindow = Math.max(2, Math.round(windowSec * fps));
    for (let i = 0; i < frames.length; i += framesPerWindow) {
      const slice = frames.slice(i, i + framesPerWindow);
      const startT = slice[0].t;
      const endT = slice[slice.length - 1].t + 1 / fps;
      const easingCorr = computeEasingCurveAgreement(
        slice.map((f) => f.motionEnergyTarget),
        slice.map((f) => f.motionEnergyCand)
      );
      const appMean = mean(slice.map((f) => f.appearance));
      const opticsMean = mean(slice.map((f) => f.optics));
      const animMean =
        (0.4 * mean(slice.map((f) => f.motionMap)) +
          0.3 * mean(slice.map((f) => f.flow)) +
          0.3 * easingCorr) *
        100;
      const winScore = 0.5 * appMean + 0.18 * opticsMean + 0.32 * animMean;
      const wSharpBias = mean(slice.map((f) => f.sharpBias));
      const wHaloBias = mean(slice.map((f) => f.haloBias));
      const wZoneBias = [
        mean(slice.map((f) => f.zoneBias[0])),
        mean(slice.map((f) => f.zoneBias[1])),
        mean(slice.map((f) => f.zoneBias[2])),
      ];

      windows.push({
        start: Number(startT.toFixed(2)),
        end: Number(endT.toFixed(2)),
        mid: Number(((startT + endT) / 2).toFixed(2)),
        ssim: Number(mean(slice.map((f) => f.ssim)).toFixed(4)),
        psnr: Number(mean(slice.map((f) => f.psnr)).toFixed(2)),
        spatial: Number(mean(slice.map((f) => f.spatial)).toFixed(4)),
        edge: Number(mean(slice.map((f) => f.edge)).toFixed(4)),
        focus: Number(mean(slice.map((f) => f.focus)).toFixed(4)),
        halo: Number(mean(slice.map((f) => f.halo)).toFixed(4)),
        optics: Number(opticsMean.toFixed(2)),
        sharpBias: Number(wSharpBias.toFixed(3)),
        haloBias: Number(wHaloBias.toFixed(3)),
        zoneBias: wZoneBias.map((v) => Number(v.toFixed(3))),
        bokehDiagnosis: formatBokehDiagnosis(wSharpBias, wHaloBias, wZoneBias),
        motionMap: Number(mean(slice.map((f) => f.motionMap)).toFixed(4)),
        flow: Number(mean(slice.map((f) => f.flow)).toFixed(4)),
        easingCorr: Number(easingCorr.toFixed(4)),
        appearance: Number(appMean.toFixed(2)),
        animation: Number(animMean.toFixed(2)),
        score: Number(winScore.toFixed(2)),
      });
    }

    const overallEasingCorr = computeEasingCurveAgreement(
      frames.map((f) => f.motionEnergyTarget),
      frames.map((f) => f.motionEnergyCand)
    );
    const overallAppearance = mean(frames.map((f) => f.appearance));
    const overallOptics = mean(frames.map((f) => f.optics));
    const overallAnimation =
      (0.4 * mean(frames.map((f) => f.motionMap)) +
        0.3 * mean(frames.map((f) => f.flow)) +
        0.3 * overallEasingCorr) *
      100;
    const overallScore = 0.5 * overallAppearance + 0.18 * overallOptics + 0.32 * overallAnimation;
    const overallSharpBias = mean(frames.map((f) => f.sharpBias));
    const overallHaloBias = mean(frames.map((f) => f.haloBias));
    const overallZoneBias = [
      mean(frames.map((f) => f.zoneBias[0])),
      mean(frames.map((f) => f.zoneBias[1])),
      mean(frames.map((f) => f.zoneBias[2])),
    ];

    const sortedWinScores = windows.map((w) => w.score).sort((a, b) => a - b);
    const sortedSsim = frames.map((f) => f.ssim).sort((a, b) => a - b);
    const worstWindows = [...windows].sort((a, b) => a.score - b.score).slice(0, worstCount);
    const worstBokehWindows = [...windows].sort((a, b) => a.optics - b.optics).slice(0, Math.min(8, windows.length));

    const summary = {
      target: targetPath,
      candidate: candidatePath,
      range: { from: fromSec, to: Number((fromSec + durationSec).toFixed(2)), duration: Number(durationSec.toFixed(2)) },
      sampledFrames: n,
      fps,
      resolution: `${cmpWidth}x${cmpHeight}`,
      metrics: {
        compositeScore: Number(overallScore.toFixed(2)),
        compositeP10: Number(quantile(sortedWinScores, 0.1).toFixed(2)),
        appearanceScore: Number(overallAppearance.toFixed(2)),
        opticsScore: Number(overallOptics.toFixed(2)),
        animationScore: Number(overallAnimation.toFixed(2)),
        ssimMean: Number(mean(frames.map((f) => f.ssim)).toFixed(4)),
        ssimP10: Number(quantile(sortedSsim, 0.1).toFixed(4)),
        psnrMeanDb: Number(mean(frames.map((f) => f.psnr)).toFixed(2)),
        spatialColorMean: Number((mean(frames.map((f) => f.spatial)) * 100).toFixed(2)),
        edgeStructMean: Number((mean(frames.map((f) => f.edge)) * 100).toFixed(2)),
        bokehFocusMean: Number((mean(frames.map((f) => f.focus)) * 100).toFixed(2)),
        bloomHaloMean: Number((mean(frames.map((f) => f.halo)) * 100).toFixed(2)),
        sharpBiasMean: Number(overallSharpBias.toFixed(3)),
        haloBiasMean: Number(overallHaloBias.toFixed(3)),
        bokehDiagnosis: formatBokehDiagnosis(overallSharpBias, overallHaloBias, overallZoneBias),
        motionMapMean: Number((mean(frames.map((f) => f.motionMap)) * 100).toFixed(2)),
        opticalFlowMean: Number((mean(frames.map((f) => f.flow)) * 100).toFixed(2)),
        easingCurveCorr: Number((overallEasingCorr * 100).toFixed(2)),
      },
      worstWindows,
      worstBokehWindows,
      windows,
    };

    console.log(`\nVideo + Optics + Animation Comparison (${summary.range.from}s -> ${summary.range.to}s, ${n} frames @ ${fps} fps, ${summary.resolution})`);
    console.log(`  TOTAL SCORE (App+Opt+Anim): ${summary.metrics.compositeScore}%  (window p10: ${summary.metrics.compositeP10}%)`);
    console.log(`  ├─ Appearance     (50%)   : ${summary.metrics.appearanceScore}%  [SSIM ${summary.metrics.ssimMean} | Color ${summary.metrics.spatialColorMean}% | Edges ${summary.metrics.edgeStructMean}% | PSNR ${summary.metrics.psnrMeanDb}dB]`);
    console.log(`  ├─ Optics / Bokeh (18%)   : ${summary.metrics.opticsScore}%  [FocusMap ${summary.metrics.bokehFocusMean}% | BloomHalo ${summary.metrics.bloomHaloMean}% | ${summary.metrics.bokehDiagnosis}]`);
    console.log(`  └─ Animation      (32%)   : ${summary.metrics.animationScore}%  [MotionMap ${summary.metrics.motionMapMean}% | Flow ${summary.metrics.opticalFlowMean}% | Easing ${summary.metrics.easingCurveCorr}%]`);
    console.log(`\nWorst ${worstWindows.length} windows (${windowSec}s buckets):`);
    for (const w of worstWindows) {
      console.log(
        `  ${String(w.start.toFixed(1)).padStart(5)}s - ${String(w.end.toFixed(1)).padStart(5)}s | total ${String(w.score.toFixed(1)).padStart(5)}% | app ${String(w.appearance.toFixed(1)).padStart(5)}% | bokeh ${String(w.optics.toFixed(1)).padStart(5)}% (${w.bokehDiagnosis}) | anim ${String(w.animation.toFixed(1)).padStart(5)}% (flow ${(w.flow * 100).toFixed(0)}%)`
      );
    }
    console.log(`\nWorst ${worstBokehWindows.length} Bokeh / Optics windows:`);
    for (const w of worstBokehWindows) {
      console.log(
        `  ${String(w.start.toFixed(1)).padStart(5)}s - ${String(w.end.toFixed(1)).padStart(5)}s | optics ${String(w.optics.toFixed(1)).padStart(5)}% [focus ${(w.focus * 100).toFixed(0)}% bloom ${(w.halo * 100).toFixed(0)}%] | ${w.bokehDiagnosis}`
      );
    }

    if (values.json) {
      const jsonPath = resolve(values.json);
      writeFileSync(jsonPath, JSON.stringify(summary, null, 2));
      console.log(`\nSaved JSON report -> ${jsonPath}`);
    }

    if (values.sheet) {
      const sheetPath = resolve(values.sheet);
      const pick = [...worstWindows].slice(0, Math.min(8, worstWindows.length)).sort((a, b) => a.mid - b.mid);
      const rowPaths = [];
      for (let idx = 0; idx < pick.length; idx++) {
        const ts = pick[idx].mid;
        const rowOut = join(tmpDir, `row_${idx}.png`);
        const fc = [
          `[0:v]scale=426:240:flags=lanczos,split=2[t1][t2]`,
          `[1:v]scale=426:240:flags=lanczos,split=2[c1][c2]`,
          `[t2][c2]blend=all_mode=difference,lutrgb=r='clip(val*4,0,255)':g='clip(val*4,0,255)':b='clip(val*4,0,255)'[d]`,
          `[t1][c1][d]hstack=inputs=3[row]`,
        ].join(';');
        runExec('ffmpeg', [
          '-y',
          '-v',
          'error',
          '-ss',
          String(ts),
          '-i',
          targetPath,
          '-ss',
          String(ts),
          '-i',
          candidatePath,
          '-filter_complex',
          fc,
          '-map',
          '[row]',
          '-frames:v',
          '1',
          rowOut,
        ]);
        rowPaths.push(rowOut);
      }
      if (rowPaths.length === 1) {
        writeFileSync(sheetPath, readFileSync(rowPaths[0]));
      } else {
        const stackArgs = ['-y', '-v', 'error'];
        for (const p of rowPaths) stackArgs.push('-i', p);
        stackArgs.push('-filter_complex', `vstack=inputs=${rowPaths.length}`, '-frames:v', '1', sheetPath);
        runExec('ffmpeg', stackArgs);
      }
      console.log(`Saved visual diff sheet (${pick.length} worst windows: Target | Candidate | 4x Diff) -> ${sheetPath}`);
    }

    const bokehSheetFlag = values['bokeh-sheet'];
    if (bokehSheetFlag) {
      const bokehSheetPath = resolve(bokehSheetFlag);
      const pick = [...worstBokehWindows].slice(0, Math.min(8, worstBokehWindows.length)).sort((a, b) => a.mid - b.mid);
      const rowPaths = pick.map((w, idx) => renderBokehHeatmapRow(targetPath, candidatePath, w.mid, tmpDir, idx));
      if (rowPaths.length === 1) {
        writeFileSync(bokehSheetPath, readFileSync(rowPaths[0]));
      } else {
        const stackArgs = ['-y', '-v', 'error'];
        for (const p of rowPaths) stackArgs.push('-i', p);
        stackArgs.push('-filter_complex', `vstack=inputs=${rowPaths.length}`, '-frames:v', '1', bokehSheetPath);
        runExec('ffmpeg', stackArgs);
      }
      console.log(
        `Saved bokeh/focus diff sheet (${pick.length} worst optics windows: Target | Candidate | Focus Diff [Red=Over-Sharp/Missing Bokeh, Cyan=Over-Blurred]) -> ${bokehSheetPath}`
      );
    }

    if (values.stack) {
      const stackPath = resolve(values.stack);
      const stackArgs = ['-y', '-v', 'error'];
      if (fromSec > 0) stackArgs.push('-ss', String(fromSec));
      stackArgs.push('-t', String(durationSec), '-i', targetPath);
      if (fromSec > 0) stackArgs.push('-ss', String(fromSec));
      stackArgs.push('-t', String(durationSec), '-i', candidatePath);
      stackArgs.push(
        '-filter_complex',
        `[0:v]scale=1280:720:flags=lanczos[t];[1:v]scale=1280:720:flags=lanczos[c];[t][c]vstack=inputs=2[v]`,
        '-map',
        '[v]',
        '-map',
        '0:a?',
        '-c:v',
        'libx264',
        '-crf',
        '18',
        '-preset',
        'fast',
        '-c:a',
        'aac',
        stackPath
      );
      runExec('ffmpeg', stackArgs);
      console.log(`Saved stacked comparison MP4 -> ${stackPath}`);
    }

    return summary;
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}
