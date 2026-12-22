import type { Soundtrack, SoundtrackHandle } from 'bebou-motion';

export type PlayableSoundtrack = Soundtrack | SoundtrackHandle;

function unwrapTrack(input: PlayableSoundtrack | null): Soundtrack | null {
  if (!input) return null;
  if ('left' in input && 'sampleRate' in input) {
    return input;
  }
  return input.track;
}

function getAudioContextCtor(): typeof AudioContext | null {
  if (typeof globalThis === 'undefined') return null;
  const g = globalThis as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return g.AudioContext ?? g.webkitAudioContext ?? null;
}

/**
 * Lightweight, leak-free WebAudio playback helper synchronized with Studio / Sandbox playheads.
 * Lazily creates an `AudioContext` on Play, loops seamlessly via `AudioBufferSourceNode`,
 * and degrades to a safe no-op in SSR or headless test environments without WebAudio.
 */
export class SoundtrackPlayer {
  private ctx: AudioContext | null = null;
  private gainNode: GainNode | null = null;
  private sourceNode: AudioBufferSourceNode | null = null;
  private track: Soundtrack | null = null;
  private buffer: AudioBuffer | null = null;
  private muted = false;
  private disposed = false;

  setTrack(input: PlayableSoundtrack | null): void {
    this.stopSource();
    this.track = unwrapTrack(input);
    this.buffer = null;
  }

  getTrack(): Soundtrack | null {
    return this.track;
  }

  isMuted(): boolean {
    return this.muted;
  }

  setMuted(nextMuted: boolean): void {
    this.muted = nextMuted;
    if (this.gainNode) {
      this.gainNode.gain.value = this.muted ? 0 : 1;
    }
  }

  hasTrack(): boolean {
    return this.track !== null;
  }

  private ensureContext(): AudioContext | null {
    if (this.disposed) return null;
    if (this.ctx) return this.ctx;
    const Ctor = getAudioContextCtor();
    if (!Ctor) return null;
    try {
      const ctx = new Ctor();
      const gain = ctx.createGain();
      gain.gain.value = this.muted ? 0 : 1;
      gain.connect(ctx.destination);
      this.ctx = ctx;
      this.gainNode = gain;
      return ctx;
    } catch {
      return null;
    }
  }

  private ensureBuffer(ctx: AudioContext, track: Soundtrack): AudioBuffer | null {
    if (this.buffer) return this.buffer;
    const frameCount = Math.min(track.left.length, track.right.length);
    if (frameCount <= 0 || !Number.isFinite(track.sampleRate) || track.sampleRate <= 0) {
      return null;
    }
    const buf = ctx.createBuffer(2, frameCount, track.sampleRate);
    buf.getChannelData(0).set(track.left.subarray(0, frameCount));
    buf.getChannelData(1).set(track.right.subarray(0, frameCount));
    this.buffer = buf;
    return buf;
  }

  private stopSource(): void {
    if (!this.sourceNode) return;
    try {
      this.sourceNode.onended = null;
      this.sourceNode.stop();
    } catch {
      // Ignore if already stopped
    }
    try {
      this.sourceNode.disconnect();
    } catch {
      // Ignore disconnect errors
    }
    this.sourceNode = null;
  }

  play(offsetSec = 0): void {
    if (this.disposed || !this.track) return;
    const duration = this.track.durationSec;
    if (!Number.isFinite(duration) || duration <= 0) return;

    const ctx = this.ensureContext();
    if (!ctx || !this.gainNode) return;

    const buffer = this.ensureBuffer(ctx, this.track);
    if (!buffer) return;

    this.stopSource();

    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    const safeOffset = Number.isFinite(offsetSec) ? Math.max(0, offsetSec) : 0;
    const wrappedOffset = ((safeOffset % duration) + duration) % duration;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.connect(this.gainNode);
    src.start(0, wrappedOffset);
    this.sourceNode = src;
  }

  pause(): void {
    this.stopSource();
  }

  seek(offsetSec: number, isPlaying: boolean): void {
    if (isPlaying && this.track) {
      this.play(offsetSec);
    } else {
      this.stopSource();
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopSource();
    if (this.gainNode) {
      try {
        this.gainNode.disconnect();
      } catch {
        // Ignore disconnect errors
      }
      this.gainNode = null;
    }
    if (this.ctx) {
      const ctx = this.ctx;
      this.ctx = null;
      void ctx.close().catch(() => {});
    }
    this.track = null;
    this.buffer = null;
  }
}
