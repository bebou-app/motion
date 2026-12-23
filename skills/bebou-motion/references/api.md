# Bebou Motion v2 API Reference

All symbols are exported from `'bebou-motion'`.

## Core Scene Graph (`Stage`, `Group3D`, `Node3D`, `Prop<T>`)

### `Stage`
- `new Stage({ width = 1920, height = 1080, fps = 60, duration?, background = '#09090b', look? })`
- Properties: `camera: Camera3D`, `background: Prop<string>`, `look?: BaseStageLook`, `pointer: { x, y, active }`, `scroll: Prop<number>`, `duration: number`, `currentTime: number`
- Methods:
  - `stage.add(...nodes)` / `stage.remove(...nodes)`
  - `stage.setSize(width, height)` — updates logical canvas dimensions dynamically (e.g. `1080, 1920` for vertical `9:16` Shorts; respected by `mountBebouStage`, `preview --open`, and `render`)
  - `stage.beats(bpm, { offsetSec?, beatsPerBar? })` — creates a deterministic `BeatGrid` (`at(beat)`, `dur(beats)`, `bar(n)`, `range(start, len)`, `on(beat, action)`, `sequence(items)`, `pulse(t, subdivision?)`)
  - `stage.act(({ at, chain, all, stagger, wait }) => ...)` — compiles deterministic timeline choreography
  - `stage.onFrame((t, dt) => ...)` — per-frame interactive hook (returns unsubscribe fn)
  - `stage.soundtrack(source, opts?)` — attaches external `.mp3`/`.wav` audio; returns `SoundtrackHandle` (`rms(t)`, `bass(t)`, `mid(t)`, `high(t)`, `bands(t)`)
  - `stage.useSoundtrack(handle)` — binds a pre-decoded `SoundtrackHandle` directly to the stage (used by `AudioOrb3D` and offline CLI `--soundtrack` export)
  - `stage.seek(t)` / `stage.stepLive(dt)` / `stage.resetLive()` / `stage.traverse(fn)`

### `Node3D` & `Group3D`
- `new Node3D({ id?, x?, y?, z?, rotX?, rotY?, rotZ?, scale?, width?, height?, opacity?, emissive?, blur?, renderOrder?, castShadow?, stylize = true, glass?, oled? })`
  - `oled?: { enabled, intensity, pitch }` — perspective-locked 3D RGB OLED phosphor subpixel matrix evaluated analytically with Nyquist AA and optical DoF bokeh melt.
- `Group3D` extends `Node3D` as a spatial transform container (`group.add(...children)`).
- Every numeric/color property is a reactive `Prop<T>`:
  - Timeline actions: `prop.to(target, { duration?, ease?, delay? })`, `prop.fromTo(from, to, opts?)`
  - Live interactive springs: `prop.springTo(target, spring.snappy | spring.gentle | spring.bouncy | { stiffness, damping, mass })`
  - Direct set: `prop.set(val)`, `prop.setInitial(val)`, `prop.at(t)`, `prop.value`
- Vector proxies: `node.position` (`[x, y, z]`), `node.rotation` (`[rotX, rotY, rotZ]`), `node.scale` (`number | [sx, sy, sz]`)
- `stylize: false` — bypasses stage-wide stylized Looks (`ditherLook`, `asciiLook`, `halftoneLook`, `pixelLook`) to keep a badge/CTA in crisp full-color HDR.
- Layout helpers: `row(nodes, { gap, align, x, y, z })`, `stack(nodes, opts)`, `alignTo(node, other, 'left'|'right'|'top'|'bottom'|'front'|'back'|'center', gap)`.
- Spring presets: `spring.default`, `spring.snappy`, `spring.gentle`, `spring.bouncy`.

### `Camera3D` (`stage.camera`)
- Reactive props: `position` (`x, y, z`), `lookAt`, `fov`, `roll`, `focusDistance`, `aperture`, `bokehCurvature`, `shutterAngle`.
- `camera.setBokeh({ blades?, bladeCurvature?, rotation?, anamorphic?, catsEye?, rim?, highlightGain?, highlightThreshold?, chromatic?, maxRadius?, scale? })` — configures the 5-pass analytical multi-scale cell-pyramid Cinema Bokeh engine (`0` = smooth circle, `3..12` = polygonal iris blades; `bladeCurvature`: `1.0` circle → `0.06` crisp polygon).
- `camera.flyTo({ x?, y?, z?, position?, lookAt?, fov?, roll?, focusDistance?, aperture?, shutterAngle? }, opts?)`
- `camera.orbitAround(nodeOrPoint, { yaw, pitch?, distance?, relative = true, duration?, ease? })`
- `camera.flyThrough(portalNode, nextTarget, { overshoot = 240, exitDistance = 900, duration?, ease? })`
- `camera.shake({ trauma, decay = 3.5, seed = 1, start = 0, maxOffsetPx = 24, maxRollDeg = 2.5 })`

---

## Raymarched 3D Liquid Glass & Composable Motion Blocks

| Block / Helper | Purpose & key options / methods |
|---|---|
| `LiquidGlass3D` | True WebGPU raymarched 3D optical glass & machined metal slab with 2-surface + TIR multi-bounce 3D Snell raytracing, 5-band Cauchy spectral dispersion, and stochastic GGX microfacet path tracing. Legacy presets: `'liquidGlass'\|'frostedCrystal'\|'obsidianGlass'\|'titaniumGlass'`. Curated studio presets (`LIQUID_GLASS_MATERIAL_PRESETS`, `01`–`10`): glass (`'clear'`, `'frosted'`, `'liquid'`, `'satin'`, `'smoked'`, `'amber'`, `'pearl'`, `'obsidian'`) and opaque metals (`'chrome'`, `'aluminium'`). Options: `opticsMode: 'fast'\|'raytrace'\|'pathtrace'` (default `'raytrace'` for curated materials, `'fast'` for legacy), `pathSamples` (`1..12`, default `6` in `'pathtrace'`), `rayBounces` (`1..4`, default `3` in `'pathtrace'`, `2` in `'raytrace'`), `refractDistance` (`20..1200`, default `240` world units), `cushion` (`0..1`, convex Liquid Glass lens dome height; defaults `0.78` `'liquid'`, `0.52` `'clear'`, `0.34` other curated glass, `0.25` metals/legacy), `depth`, `bevel`, `cornerRadius`, `ior`, `frost`, `dispersion`, `refractionStrength`, `saturation`, `tintStrength`, `tint`, `accent`, `layout: 'die'\|'card'\|'specimen'\|'none'`, `indexLabel`, `theme: 'dark'\|'light'`, `kicker`, `title`, `subtitle`, `pills`. Reactive props include `depth`, `ior`, `frost`, `dispersion`, `faceIndex`, and `materialIndex`. Methods: `reveal(opts)` (3D spring arrival) and `flipTo(target, opts)` (physically reshapes width/height/depth and 360° spins to a new etched face and optional `material`/`layout`/`indexLabel`/`theme` at the edge-on midpoint with zero dissolve). |
| `DitherWaveCard` | 3D-transformable dual-face HiDPI HTML/CSS card with localized WebGPU WGSL RGB chromatic + iridescent 4×4 Bayer dot-matrix dither wave & border-hugging rim sparkle (`beforeHtml`, `beforeCss`, `afterHtml`, `afterCss`, `dpr = 2`, `cornerRadius = 24`, `progress`, `waveWidth = 0.38`, `dotSize = 4.5`, `chromatic = 1`, `rimShimmer = 1`, `origin: 'bottom'\|'top'\|'left'\|'right'\|'center'\|[u,v]`, `palette: 'iridescent'\|'bebou'\|'cobalt'\|'nothing'\|string[]`). Supports modulo-2 ping-pong (`0 -> 1` before→after, `1 -> 2` after→before). Methods: `wave(opts)`, `waveTo(to, opts)`. |
| `LightRibbon3D` | 100% analytical, IGN-dithered banding-free WebGPU WGSL volumetric light ribbon & studio flare backdrop (`mode: 'silk'\|'flare'\|'aurora'`, `primaryColor = '#1D4ED8'`, `secondaryColor = '#091B4A'`, `accentColor = '#60A5FA'`, `phase`, `intensity`, `twist`, `spread`, `speed = 0.45`). |
| `KineticWord` + `kineticSequence` | Beat-locked Apple "Don't Blink" typography slams (`text`, `kicker`, `gradient`, `theme`, `accentIcon`, `fontSize`, `punchScale`). `kineticSequence(stage, beat, cues, opts)` auto-schedules high-contrast light/dark cuts on beat. |
| `LetterPortal` | Camera-driven fly-through letter zoom (`word`, `focusIndex`, `theme`, `fontSize`). Method: `dive(stage, { duration, holdRatio, nextBg })` pushes the 3D camera seamlessly through the counter of the target glyph into the next scene. |
| `EdgeGlowFrame` | Full-viewport HDR studio rim glow (`thickness`, `colors`, `intensity`). Methods: `ignite(opts)`, `extinguish(opts)`. |
| `ProductCard3D` | High-contrast 3D showcase card (`variant: 'silicon'\|'bento'\|'glass'`, `theme`, `kicker`, `title`, `subtitle`, `pills`). Method: `reveal(opts)`. |
| `SpecScrollWall` | Vertical spec-list conveyor with soft edge fade (`lines`, `highlightIndex`, `fontSize`, `progress`). Method: `scroll(opts)`. |
| `CommandPalette3D` | Linear/Raycast-style 3D `⌘K` spotlight (`query`, `items: Array<{ label, shortcut?, category? }>`, `theme`). Methods: `typeQuery(opts)`, `search(opts)`, `select(index, opts)`. |
| `MetricCounter` | Crisp rolling KPI / before→after telemetry card (`kicker`, `from`, `to`, `decimals`, `prefix`, `suffix`, `compareFrom`, `label`, `theme`). Method: `count(opts)`. |
| `BokehField3D` | Depth-stratified 3D HDR luminous bokeh point field (`layout: 'tidal'\|'orbital'\|'afterglow'`, `slices`, `pointsPerSlice`, `zMin`, `zMax`, `emissive`, `speed`, `seed`, `colors?`). |
| `TelemetryConsole3D` + `createTelemetryCluster` | Out-of-focus 3D dark-room telemetry console HUDs (`preset: 'rust'\|'shader'\|'system'`, `accentColor`, `header`, `lines`, `reticle`, `align`). `createTelemetryCluster(opts)` spawns foreground and background depth parallax clusters returning `{ group, consoles }`. |
| `MacroCursor` | 3D glowing pointer with perspective-locked OLED subpixel matrix enabled by default, animatable `fillOpacity`, and `clickDip()`. |
| `PaperBackdrop` / `PaperStickman` / `PaperCard` / `PaperCaption` | Stop-motion paper cut-out primitives with boiling grain, scissor-cut borders, directional elevation shadows, articulated poses/expressions, Polaroid diagram cards, and highlighter captions. Helpers: `posterizeTime`, `boilFrame`, `paperNoise01`, `traceScissorPolygon`, `drawHighlighterStroke`. |

---

## Living UI & Audio 3D Nodes

| Node | Purpose & key options / methods |
|---|---|
| `VideoPlate` | Zero-copy 3D video surface (`source: HTMLVideoElement \| ImageBitmap \| VideoFrameProvider \| ((t) => ...)`, `trimStart`, `playbackRate`, `loop`, `radius`, `borderColor`, `borderWidth`). |
| `Window3D` | 3D macOS/browser window frame (`title`, `url`, `theme: 'light'\|'dark'`, `chrome: 'macos'\|'browser'\|'minimal'`, `radius`). Methods: `win.popOut(opts)`, `win.popIn(opts)`. |
| `CodeStream` | Syntax-highlighted animated code surface (`code`, `language: 'ts'\|'js'\|'wgsl'\|'toml'\|'diff'\|'plain'`, `theme`, `fontSize`, `lineNumbers`, `progress`, `focusLines`, `showCursor`). Method: `stream(opts)`. |
| `Terminal3D` | Animated command/log terminal (`lines: Array<string \| { text, kind?: 'cmd'\|'out'\|'ok'\|'err'\|'dim' }>`, `prompt`, `theme`, `progress`, `showCursor`). Method: `run(opts)`. |
| `Cursor3D` | 3D macOS-style vector cursor (`color`, `outlineColor`, `rippleColor`). Methods: `moveTo(target, { offsetX, offsetY, zOffset, duration, ease })`, `click(target, { offsetX, offsetY, targetDipScale, rippleDuration })`. |
| `AudioOrb3D` | Analytical 3D spherical-harmonic ribbon & orbiting bokeh pearl sphere reactive to real 1D soundtrack FFT bands (`rms`, `bass`, `mid`, `high`), `energy`, and `spinSpeed`. |
| `HtmlSurface` | HiDPI HTML/CSS card rasterized into 3D space with FNV-1a dirty hashing & 16-entry LRU cache (`html: string \| ((t) => string)`, `css?: string \| ((t) => string)`, `dpr = 2`). |

---

## WebGPU Looks (`stage.look = ...`)

Every Look exposes a reactive `mix: Prop<number>` (`0..1`) for smooth shader-peel transitions.

| Factory | Key options |
|---|---|
| `spatialGlassLook(opts?)` | `ior`, `roughness`, `tint`, `rimSpecular`, `bloomIntensity`, `bloomThreshold`, `bloomRadius`, `edgeChromatic`, `anamorphicStreak`, `mix` |
| `macroScreenLook(opts?)` | `glitch`, `ambientTear`, `glitchRgbSplit`, `bloomIntensity`, `bloomThreshold`, `bloomRadius`, `anamorphicStreak`, `chromaticAberration`, `vignette`, `grain`, `halationTint`, `mix`. Method: `pulseGlitch(opts?)` for horizontal slit-scan RGB tear transitions. |
| `ditherLook(opts?)` | `mode: 'bayer2'\|'bayer4'\|'bayer8'\|'blueNoise'`, `palette: 'mac1bit'\|'nothingRed'\|'blueprint'\|'paperInk' \| string[]`, `cellSize`, `contrast`, `mix` |
| `asciiLook(opts?)` | `cellSize`, `edgeThreshold`, `colorMode: 'mono'\|'tinted'\|'source'`, `fgColor`, `bgColor`, `mix` |
| `halftoneLook(opts?)` | `cellSize`, `angle`, `colorMode: 'duotone'\|'source'`, `fgColor`, `bgColor`, `mix` |
| `pixelLook(opts?)` | `virtualHeight` (e.g. `270`), `palette: 'amberP3'\|'greenP1'\|'gameboy'\|'pico8'\|'snes'\|'none'`, `outline`, `dither`, `crt: boolean \| { scanlines, mask, curvature, bloom }`, `mix` |

---

## Runtime, Embed & Export APIs

- **`mountBebouStage(target, sceneFn, opts?)`**
  - Mounts a `Stage` onto a `<canvas>` or container `HTMLElement` with automatic WebGPU → Canvas 2D fallback, `ResizeObserver`, `IntersectionObserver` off-screen pause (`pauseWhenHidden: true`), pointer/scroll bindings (`interactive: true`), and sub-15ms `controller.hotSwap(nextSceneFn, nextOpts?)`.
  - Returns `BebouStageController`: `{ canvas, stage, handles, usedWebGPU, play, pause, isPlaying, seek, renderNow, getTime, getDuration, hotSwap, dispose }`.
- **`compileLiveSceneTs(source: string)`**
  - Zero-dependency `<5 ms` TypeScript stripper + evaluator with the full `bebou-motion` runtime injected in scope. Returns `{ ok: true, sceneFn, elapsedMs, strippedJs }` or `{ ok: false, error, line?, elapsedMs }`.
- **`exportStageToMp4(stage, opts?)`**
  - Deterministic hardware H.264 MP4 export via `GpuStage3D` + WebCodecs + Mediabunny (`fastStart: 'in-memory'`).
  - Options: `{ fps?, from?, to?, pixelScale?, quality?: 'high'\|'very-high', bitrate?, soundtrack?: SoundtrackInput \| false, preferWebGPU?, floor?, toneMap?, onProgress?, signal? }`.
  - Returns `{ blob, bytes, frames, durationMs, usedWebGPU, soundtrackMuxed }`.
- **`Soundtrack` / `loadSoundtrack(source, opts?)`**
  - Decodes `.mp3` / `.wav` / `.aac` / `.ogg` (or raw PCM / `AudioBuffer`) into deterministic 1D FFT band envelopes (`rms`, `bass`, `mid`, `high`) at `120 Hz` and sample-accurate `[from, to]` PCM slices for AAC muxing.
- **CLI Commands (`bebou-motion`)**
  - `bebou-motion inspect <scene.ts|scene.json> [--frames 9] [--at 0,2,4,6] [--cols 3] [--from <sec>] [--to <sec>] [--width W] [--height H] [--out sheet.png]`
  - `bebou-motion render <scene.ts|scene.json> [--fps 60|120] [--from <sec>] [--to <sec>] [--resolution 720p|1080p|4k] [--width W] [--height H] [--soundtrack track.mp3] [--out clip.mp4]`
  - `bebou-motion preview <scene.ts|scene.json> [--port 4410] [--open] [--width W] [--height H]` — serves a live 120 Hz WebGPU preview page with play/pause, timeline scrub, auto portrait/landscape aspect ratio, pointer interactivity, and `<15 ms` hot-swap on file save.
  - `bebou-motion extract-ref <input.mp4> [--frames 12] [--cols 4] [--threshold 0.18] [--out ref-sheet.png] [--json ref-cuts.json]`
  - `bebou-motion compare <target.mp4> <candidate.mp4> [--from <sec>] [--to <sec>] [--fps 12] [--sheet diff.png] [--bokeh-sheet bokeh.png] [--json report.json]`
