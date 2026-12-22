import { clamp } from '../math.js';
import { Prop } from '../reactive.js';
import { Group3D, Node3D, type Node3DOptions } from '../stage.js';

export type TelemetryPreset = 'rust' | 'shader' | 'system';

export interface TelemetryConsole3DOptions extends Node3DOptions {
  /** Built-in log vocabulary preset (default `'rust'`). */
  preset?: TelemetryPreset;
  /** Optional custom log lines overriding preset. */
  lines?: readonly string[];
  /** Header tag printed above the console block (e.g. `'SYS // BORROWCK'`). */
  header?: string;
  /** Vivid accent color for sliding indicator bars & alert markers (default `'#EF4444'`). */
  accentColor?: string | Prop<string>;
  /** Monospace log text color (default `'rgba(226, 232, 240, 0.78)'`). */
  textColor?: string;
  /** Scroll speed in lines per second (default `2.6`). */
  scrollRate?: number;
  /** Deterministic seed for pseudo-random bar telemetry & hex counters (default `1`). */
  seed?: number;
  /** Show corner crosshair `+` & fine technical reticle hairlines (default `true`). */
  reticle?: boolean;
  /** Alignment of accent indicator bars (`'left' | 'right'`, default `'left'`). */
  align?: 'left' | 'right';
}

const PRESET_LINES: Record<TelemetryPreset, readonly string[]> = {
  rust: [
    'rustc::mir_borrowck  verify Pii<Iban>  [OK]',
    'trait_solve  Display for Pii<T>  impl=explicit',
    'trait_solve  Serialize for Pii<T>  bound=UNSATISFIED',
    'tracing::span  wire_tx_id=0x8A4F  iban=[REDACTED]',
    'cargo::check  target=fintech-core  0 warnings',
    'serde::derive  DbDump::iban  E0277 blocked',
    'mem_guard  zeroize_on_drop  stack=clean',
    'llvm::opt  inline_display_mask  cost=0ns',
    'audit::pii_boundary  leak_paths=0  status=SEALED',
    'typeck::newtype  unwrap_priv=denied  vis=module',
    'cargo::test  redaction_invariants  14/14 passed',
    'clippy::pedantic  unsafe_blocks=0  strict=true',
  ],
  shader: [
    'wgsl::coc_pass  z_focus=960.0  f_stop=1.4',
    'bokeh::cells  octaves=L1..L5  atlas=1860x540',
    'iris::solve  blades=6  area=3.14159  err<1e-6',
    'gather::coarse  half_res=960x540  taps=121',
    'hdr::tonemap  agx_linear  peak=4.82  dither=ign',
    'gpu::queue  frame_ms=4.18  webgpu=active',
    'lens::loca  r_shift=-0.021  b_shift=+0.021',
    'optics::catseye  vignette=0.42  squeeze=1.24',
    'pass::composite  near_cov=0.18  far_cov=0.94',
    'pipeline::sync  vsync=60Hz  drop=0',
  ],
  system: [
    'sys::kernel  alloc_pages=4096  faults=0',
    'net::tls13  cipher=chacha20_poly1305  rtt=1.4ms',
    'io::uring  sq_depth=64  cq_ready=64',
    'sec::sandbox  seccomp_bpf=enforced  uid=1000',
    'telemetry::stream  pkt_seq=0x4F2A  crc=valid',
    'sched::worker  core_0..9  load=0.24',
    'cache::l2  hit_ratio=99.4%  evict=12',
    'clock::mono  drift=+0.002ms  locked=true',
  ],
};

function hash01(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

/**
 * Frameless 3D floating telemetry / log HUD console inspired by `@pxlpshr`'s dark-room shader reels.
 *
 * Place at real 3D foreground/background `z` depths (`z = -550..-280` or `z = +220..+380`)
 * around a sharp hero subject so the physical bokeh engine naturally softens it with real 3D parallax
 * while vivid crimson/accent telemetry bars and monospace streams pulse cleanly in HDR.
 */
export class TelemetryConsole3D extends Node3D {
  public override readonly type = 'telemetryConsole3d';

  public readonly accentColor: Prop<string>;
  public readonly lines: readonly string[];
  public readonly header: string;
  public readonly textColor: string;
  public readonly scrollRate: number;
  public readonly seed: number;
  public readonly reticle: boolean;
  public readonly align: 'left' | 'right';

  constructor(opts: TelemetryConsole3DOptions = {}) {
    super({
      ...opts,
      width: opts.width ?? 420,
      height: opts.height ?? 210,
      emissive: opts.emissive ?? 1.45,
      bloomBoost: opts.bloomBoost ?? 0.35,
      castShadow: opts.castShadow ?? false,
      dpr: opts.dpr ?? 2,
    });

    const preset = opts.preset ?? 'rust';
    this.lines = opts.lines && opts.lines.length > 0 ? opts.lines : PRESET_LINES[preset];
    this.header = opts.header ?? (preset === 'rust' ? 'RUSTC // TELEMETRY' : preset === 'shader' ? 'WGSL // PIPELINE' : 'SYS // MONITOR');
    this.accentColor =
      opts.accentColor instanceof Prop
        ? opts.accentColor
        : new Prop<string>(opts.accentColor ?? '#EF4444', 'color');
    this.textColor = opts.textColor ?? 'rgba(226, 232, 240, 0.80)';
    this.scrollRate = Math.max(0.1, opts.scrollRate ?? 2.6);
    this.seed = opts.seed ?? 1;
    this.reticle = opts.reticle ?? true;
    this.align = opts.align ?? 'left';
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  override getProps(): Prop<any>[] {
    return [...super.getProps(), this.accentColor];
  }

  override getDirtyHash(t: number): string | null {
    // Quantize at 30 Hz for smooth telemetry bars & streaming logs without redundant redraws
    const tick = Math.floor(t * 30);
    const acc = this.accentColor.at(t);
    return `tconsole:${this.seed}:${tick}:${acc}:${this.align}:${this.reticle ? 1 : 0}`;
  }

  override renderSurface(ctx: CanvasRenderingContext2D, w: number, h: number, t: number): void {
    const accent = this.accentColor.at(t);
    const padX = 20;
    const padY = 18;
    const rightAligned = this.align === 'right';

    ctx.clearRect(0, 0, w, h);

    // Subtle dark-glass telemetry wash behind text (frameless, zero bulky border)
    const grad = ctx.createLinearGradient(0, 0, rightAligned ? 0 : w, 0);
    grad.addColorStop(0, 'rgba(6, 8, 14, 0.42)');
    grad.addColorStop(1, 'rgba(6, 8, 14, 0.04)');
    ctx.fillStyle = grad;
    ctx.fillRect(padX - 8, padY - 6, w - padX * 2 + 16, h - padY * 2 + 12);

    // Signature @pxlpshr vivid horizontal accent bar + subtle vertical micro-ticks
    const barW = 48 + Math.sin(t * 2.1 + this.seed * 1.7) * 22;
    const barX = rightAligned ? w - padX - barW : padX;
    ctx.fillStyle = accent;
    ctx.shadowColor = accent;
    ctx.shadowBlur = 12;
    ctx.fillRect(barX, padY, barW, 5);
    ctx.shadowBlur = 0;

    // Fine top hairline rule
    ctx.fillStyle = 'rgba(226, 232, 240, 0.22)';
    ctx.fillRect(padX, padY + 12, w - padX * 2, 1);

    // Header label + live hex frame counter
    const hexId = ((Math.floor(t * 60) * 17 + this.seed * 409) & 0xffff)
      .toString(16)
      .toUpperCase()
      .padStart(4, '0');
    ctx.font = '700 11px "SF Mono", ui-monospace, Menlo, monospace';
    ctx.textBaseline = 'top';
    ctx.fillStyle = accent;
    ctx.textAlign = 'left';
    ctx.fillText(this.header, padX, padY + 18);
    ctx.fillStyle = 'rgba(148, 163, 184, 0.65)';
    ctx.textAlign = 'right';
    ctx.fillText(`0x${hexId} · ${(t * 60).toFixed(0).padStart(4, '0')}`, w - padX, padY + 18);

    // Streaming monospace log lines
    const lineH = 17;
    const startY = padY + 40;
    const maxLines = Math.max(3, Math.floor((h - startY - 34) / lineH));
    const scrollFloat = t * this.scrollRate + this.seed * 3.1;
    const baseIdx = Math.floor(scrollFloat);
    const total = this.lines.length;

    ctx.font = '500 11.5px "SF Mono", ui-monospace, Menlo, monospace';
    ctx.textAlign = 'left';
    for (let i = 0; i < maxLines; i++) {
      const idx = ((baseIdx + i) % total + total) % total;
      const y = startY + i * lineH;
      const isActive = i === maxLines - 1;
      const fade = i === 0 ? 0.42 : isActive ? 0.96 : 0.72;

      // Tiny prefix dot or bar on active line
      if (isActive) {
        ctx.fillStyle = accent;
        ctx.fillRect(padX, y + 3, 5, 8);
      }

      ctx.fillStyle = this.textColor;
      ctx.globalAlpha = fade;
      const textX = isActive ? padX + 11 : padX;
      ctx.fillText(this.lines[idx], textX, y, w - padX * 2 - 12);
    }
    ctx.globalAlpha = 1;

    // Bottom signal bars & live activity gauge (exact @pxlpshr crimson micro-bars)
    const meterY = h - padY - 14;
    const bars = 18;
    for (let b = 0; b < bars; b++) {
      const phase = Math.sin(t * 4.2 + b * 0.65 + this.seed * 2.3) * 0.5 + 0.5;
      const bh = 3 + Math.round(phase * 11);
      const bx = padX + b * 8;
      const hot = phase > 0.76 && hash01(b + this.seed * 13) > 0.35;
      ctx.fillStyle = hot ? accent : 'rgba(148, 163, 184, 0.34)';
      ctx.fillRect(bx, meterY + (14 - bh), 4, bh);
    }

    // Secondary sliding crimson indicator bar at bottom-right
    const progW = clamp(24 + (Math.sin(t * 1.4 + this.seed) * 0.5 + 0.5) * 76, 18, 110);
    ctx.fillStyle = accent;
    ctx.fillRect(w - padX - progW, meterY + 9, progW, 4);

    // Optional fine technical crosshairs (+) at opposite corners
    if (this.reticle) {
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.42)';
      ctx.lineWidth = 1;
      const drawCross = (cx: number, cy: number) => {
        ctx.beginPath();
        ctx.moveTo(cx - 5, cy);
        ctx.lineTo(cx + 5, cy);
        ctx.moveTo(cx, cy - 5);
        ctx.lineTo(cx, cy + 5);
        ctx.stroke();
      };
      drawCross(padX - 10, padY + 4);
      drawCross(w - padX + 10, h - padY - 4);
    }
  }
}

export interface TelemetryClusterOptions {
  id?: string;
  preset?: TelemetryPreset;
  lines?: readonly string[];
  accentColor?: string | Prop<string>;
  /** Number of floating consoles (`2..6`, default `4`). */
  count?: number;
  /** Depth of background consoles (negative Z, default `-440`). */
  backZ?: number;
  /** Depth of optional foreground edge consoles (positive Z, default `+280`). */
  frontZ?: number;
  /** Include subtle foreground periphery consoles (default `true`). */
  includeForeground?: boolean;
  /** Horizontal spread multiplier from center (default `1.0`). */
  spreadX?: number;
  /** Vertical spread multiplier from center (default `1.0`). */
  spreadY?: number;
  /** Base opacity of consoles (default `0.82`). */
  opacity?: number;
}

/**
 * Creates a ready-to-use 3D spatial cloud of out-of-focus `@pxlpshr`-style telemetry consoles
 * arranged cleanly around a center hero subject (zero center clutter, genuine 3D parallax & bokeh).
 */
export function createTelemetryCluster(opts: TelemetryClusterOptions = {}): {
  group: Group3D;
  consoles: TelemetryConsole3D[];
} {
  const id = opts.id ?? 'telemetry-cluster';
  const count = clamp(Math.round(opts.count ?? 4), 2, 6);
  const backZ = opts.backZ ?? -440;
  const frontZ = opts.frontZ ?? 280;
  const includeFg = opts.includeForeground ?? true;
  const sx = opts.spreadX ?? 1.0;
  const sy = opts.spreadY ?? 1.0;
  const baseOpacity = opts.opacity ?? 0.82;
  const group = new Group3D({ id });

  const specs: Array<{
    x: number;
    y: number;
    z: number;
    rotY: number;
    rotX: number;
    w: number;
    h: number;
    align: 'left' | 'right';
    header: string;
    renderOrder: number;
    emissive: number;
  }> = [
    // Upper-left deep background telemetry
    { x: -690 * sx, y: 295 * sy, z: backZ, rotY: 16, rotX: -4, w: 460, h: 215, align: 'left', header: 'MIR // BORROWCK', renderOrder: 2, emissive: 1.55 },
    // Lower-right deep background telemetry
    { x: 685 * sx, y: -285 * sy, z: backZ - 80, rotY: -18, rotX: 5, w: 470, h: 220, align: 'right', header: 'SERDE // BOUND_GUARD', renderOrder: 2, emissive: 1.6 },
    // Upper-right mid-background telemetry
    { x: 710 * sx, y: 280 * sy, z: backZ + 55, rotY: -14, rotX: -5, w: 430, h: 195, align: 'right', header: 'TRACING // SPAN_IO', renderOrder: 3, emissive: 1.45 },
    // Lower-left mid-background telemetry
    { x: -700 * sx, y: -290 * sy, z: backZ - 35, rotY: 15, rotX: 4, w: 440, h: 200, align: 'left', header: 'CARGO // CHECK_STREAM', renderOrder: 3, emissive: 1.45 },
    // Optional foreground periphery consoles (strong near-field bokeh + parallax!)
    { x: -610 * sx, y: 35 * sy, z: includeFg ? frontZ : backZ - 140, rotY: 22, rotX: 2, w: 360, h: 175, align: 'left', header: 'MEM // ZEROIZE', renderOrder: includeFg ? 40 : 2, emissive: 1.65 },
    { x: 620 * sx, y: -40 * sy, z: includeFg ? frontZ + 35 : backZ - 180, rotY: -20, rotX: -3, w: 360, h: 175, align: 'right', header: 'AUDIT // SEALED', renderOrder: includeFg ? 40 : 2, emissive: 1.65 },
  ];

  const consoles: TelemetryConsole3D[] = [];
  for (let i = 0; i < count; i++) {
    const s = specs[i];
    const consoleNode = new TelemetryConsole3D({
      id: `${id}-${i}`,
      preset: opts.preset ?? 'rust',
      lines: opts.lines,
      accentColor: opts.accentColor,
      header: s.header,
      x: s.x,
      y: s.y,
      z: s.z,
      rotY: s.rotY,
      rotX: s.rotX,
      width: s.w,
      height: s.h,
      align: s.align,
      seed: i + 1,
      opacity: baseOpacity,
      emissive: s.emissive,
      renderOrder: s.renderOrder,
    });
    group.add(consoleNode);
    consoles.push(consoleNode);
  }

  return { group, consoles };
}
