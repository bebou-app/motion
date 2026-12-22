import { describe, expect, it } from 'vitest';
// @ts-ignore - CLI ESM module has no .d.ts declaration
import { analyzeFrameOptics } from '../cli/compare.mjs';

function makeBoxBlurred(src: Uint8Array, w: number, h: number, radius: number): Uint8Array {
  const tmp = new Float32Array(w * h);
  const out = new Uint8Array(w * h);
  // 2-pass separable box blur approximates Gaussian optical bokeh
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0;
      let c = 0;
      for (let dx = -radius; dx <= radius; dx++) {
        const xx = x + dx;
        if (xx >= 0 && xx < w) {
          s += src[y * w + xx];
          c++;
        }
      }
      tmp[y * w + x] = s / c;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0;
      let c = 0;
      for (let dy = -radius; dy <= radius; dy++) {
        const yy = y + dy;
        if (yy >= 0 && yy < h) {
          s += tmp[yy * w + x];
          c++;
        }
      }
      out[y * w + x] = Math.round(s / c);
    }
  }
  return out;
}

function drawSharpCardLines(buf: Uint8Array, w: number, x0: number, y0: number, cw: number, ch: number) {
  for (let y = y0; y < y0 + ch; y++) {
    for (let x = x0; x < x0 + cw; x++) {
      buf[y * w + x] = 95;
    }
  }
  // High-contrast crisp text-like vertical strokes inside the card
  for (let y = y0 + 8; y < y0 + ch - 8; y++) {
    for (let x = x0 + 10; x < x0 + cw - 10; x += 4) {
      buf[y * w + x] = 220;
      buf[y * w + x + 1] = 220;
    }
  }
}

describe('bebou-motion compare optical bokeh & bloom analyzer', () => {
  it('scores identical frames at 1.0 with zero sharpness/bloom bias', () => {
    const w = 320;
    const h = 180;
    const frame = new Uint8Array(w * h);
    drawSharpCardLines(frame, w, 60, 60, 200, 50);
    const res = analyzeFrameOptics(frame, frame, w, h);
    expect(res.focusScore).toBeCloseTo(1.0, 4);
    expect(res.haloScore).toBeCloseTo(1.0, 4);
    expect(Math.abs(res.sharpBias)).toBeLessThan(0.01);
  });

  it('detects missing shallow-DoF bokeh on top/bottom cards (candidate OVER-SHARP)', () => {
    const w = 320;
    const h = 180;
    const sharpAll = new Uint8Array(w * h);
    drawSharpCardLines(sharpAll, w, 60, 8, 200, 44); // top card
    drawSharpCardLines(sharpAll, w, 60, 68, 200, 44); // center focused card
    drawSharpCardLines(sharpAll, w, 60, 128, 200, 44); // bottom card

    // Target has shallow DoF: center sharp, top & bottom blurred
    const blurredAll = makeBoxBlurred(sharpAll, w, h, 4);
    const target = new Uint8Array(blurredAll);
    for (let y = 60; y < 120; y++) {
      target.set(sharpAll.subarray(y * w, (y + 1) * w), y * w);
    }

    const res = analyzeFrameOptics(target, sharpAll, w, h);
    expect(res.focusScore).toBeLessThan(0.75);
    expect(res.sharpBias).toBeGreaterThan(0.35);
    expect(res.zoneBias[0]).toBeGreaterThan(0.5); // top over-sharp
    expect(Math.abs(res.zoneBias[1])).toBeLessThan(0.15); // mid in focus
    expect(res.zoneBias[2]).toBeGreaterThan(0.5); // bottom over-sharp

    // Reverse: over-blurred candidate yields negative sharpBias
    const rev = analyzeFrameOptics(sharpAll, target, w, h);
    expect(rev.sharpBias).toBeLessThan(-0.35);
  });

  it('detects missing highlight halation / bloom glow around a bright dot', () => {
    const w = 320;
    const h = 180;
    const flatDot = new Uint8Array(w * h);
    const glowDot = new Uint8Array(w * h);
    const cx = 160;
    const cy = 90;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const d = Math.hypot(x - cx, y - cy);
        flatDot[y * w + x] = d <= 5 ? 245 : 0;
        const core = d <= 5 ? 245 : 0;
        const halo = Math.round(165 * Math.exp(-(d * d) / 90));
        glowDot[y * w + x] = Math.min(255, Math.max(core, halo));
      }
    }
    const res = analyzeFrameOptics(glowDot, flatDot, w, h);
    expect(res.haloScore).toBeLessThan(0.8);
    expect(res.haloBias).toBeLessThan(-0.08);
  });
});
