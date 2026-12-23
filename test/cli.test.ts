import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error ESM helper module without .d.ts
import { buildRefCutsManifest } from '../cli/extract-ref.mjs';

const CLI_PATH = resolve(process.cwd(), 'cli/bebou-motion.mjs');

describe('extract-ref buildRefCutsManifest', () => {
  it('deduplicates close cuts, filters invalid values, and suggests contiguous acts', () => {
    const manifest = buildRefCutsManifest(
      { source: 'launch.mp4', width: 1920, height: 1080, fps: 60, durationSec: 12 },
      [-1, Number.NaN, 2.5, 2.62, 6.0, 6.1, 9.25, 15],
      8
    );

    expect(manifest.source).toBe('launch.mp4');
    expect(manifest.width).toBe(1920);
    expect(manifest.height).toBe(1080);
    expect(manifest.fps).toBe(60);
    expect(manifest.durationSec).toBe(12);

    // 2.62 is within 0.25s of 2.5, 6.1 is within 0.25s of 6.0
    expect(manifest.cuts).toEqual([2.5, 6, 9.25]);

    // Fills remaining slots up to targetFrames=8 and sorts ascending
    expect(manifest.sampledTimestamps).toHaveLength(8);
    for (let i = 1; i < manifest.sampledTimestamps.length; i++) {
      expect(manifest.sampledTimestamps[i]).toBeGreaterThanOrEqual(manifest.sampledTimestamps[i - 1]);
    }
    expect(manifest.sampledTimestamps).toContain(2.5);
    expect(manifest.sampledTimestamps).toContain(6);
    expect(manifest.sampledTimestamps).toContain(9.25);

    // Suggested acts partition [0, 12] cleanly along the 3 interior cuts -> 4 acts
    expect(manifest.suggestedActs).toHaveLength(4);
    expect(manifest.suggestedActs[0]).toMatchObject({ act: 1, from: 0, to: 2.5, durationSec: 2.5 });
    expect(manifest.suggestedActs[1]).toMatchObject({ act: 2, from: 2.5, to: 6, durationSec: 3.5 });
    expect(manifest.suggestedActs[2]).toMatchObject({ act: 3, from: 6, to: 9.25, durationSec: 3.25 });
    expect(manifest.suggestedActs[3]).toMatchObject({ act: 4, from: 9.25, to: 12, durationSec: 2.75 });
  });

  it('fills evenly spaced timestamps and falls back to 3 acts when no cuts are detected', () => {
    const manifest = buildRefCutsManifest(
      { source: 'demo.mp4', width: 1280, height: 720, fps: 30, durationSec: 9 },
      [],
      5
    );

    expect(manifest.cuts).toEqual([]);
    expect(manifest.sampledTimestamps).toEqual([0, 2.25, 4.5, 6.75, 9]);
    expect(manifest.suggestedActs).toHaveLength(3);
    expect(manifest.suggestedActs[0]).toMatchObject({ act: 1, from: 0, to: 3, durationSec: 3 });
    expect(manifest.suggestedActs[1]).toMatchObject({ act: 2, from: 3, to: 6, durationSec: 3 });
    expect(manifest.suggestedActs[2]).toMatchObject({ act: 3, from: 6, to: 9, durationSec: 3 });
  });

  it('subsamples when detected cuts exceed targetFrames', () => {
    const manyCuts = Array.from({ length: 20 }, (_, i) => i + 0.5);
    const manifest = buildRefCutsManifest(
      { source: 'fast.mp4', width: 1280, height: 720, fps: 60, durationSec: 22 },
      manyCuts,
      6
    );

    expect(manifest.cuts).toHaveLength(20);
    expect(manifest.sampledTimestamps).toHaveLength(6);
    expect(manifest.suggestedActs.length).toBeLessThanOrEqual(6);
  });

  it('throws clear errors on invalid metadata', () => {
    expect(() =>
      buildRefCutsManifest({ source: 'bad.mp4', width: 1280, height: 720, fps: 30, durationSec: 0 }, [])
    ).toThrow(/Invalid video durationSec/);

    expect(() =>
      buildRefCutsManifest({ source: 'bad.mp4', width: 0, height: 720, fps: 30, durationSec: 5 }, [])
    ).toThrow(/Invalid video dimensions/);

    expect(() => buildRefCutsManifest(null, [])).toThrow(/requires a metadata object/);
  });
});

describe('bebou-motion CLI --help', () => {
  it('lists all v2 commands: inspect, render, preview, extract-ref, compare', () => {
    const out = execFileSync(process.execPath, [CLI_PATH, '--help'], { encoding: 'utf8' });
    expect(out).toContain('inspect');
    expect(out).toContain('render');
    expect(out).toContain('preview');
    expect(out).toContain('--open');
    expect(out).toContain('extract-ref');
    expect(out).toContain('compare');
  });
});
