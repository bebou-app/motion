/**
 * Declarative, agent-first scene schema for bebou-motion.
 * Every property is deterministic as a function of time `t` (in seconds).
 */

export type EasingName =
  | 'linear'
  | 'easeInQuad'
  | 'easeOutQuad'
  | 'easeInOutQuad'
  | 'easeInCubic'
  | 'easeOutCubic'
  | 'easeInOutCubic'
  | 'easeInQuart'
  | 'easeOutQuart'
  | 'easeInOutQuart'
  | 'easeInQuint'
  | 'easeOutQuint'
  | 'easeInOutQuint'
  | 'easeInExpo'
  | 'easeOutExpo'
  | 'easeInOutExpo'
  | 'easeInSine'
  | 'easeOutSine'
  | 'easeInOutSine'
  | 'easeInBack'
  | 'easeOutBack'
  | 'easeInOutBack'
  | 'minimumJerk'
  | 'spring'
  | 'springSnappy'
  | 'springBouncy'
  | 'springGentle';

export interface SpringConfig {
  stiffness?: number;
  damping?: number;
  mass?: number;
}

export interface Keyframe<T = number> {
  /** Timestamp in seconds */
  t: number;
  value: T;
  easing?: EasingName;
  /** Optional custom CSS cubic-bezier control points [x1, y1, x2, y2] */
  bezier?: [number, number, number, number];
  spring?: SpringConfig;
}

export type Animatable<T = number> = T | Keyframe<T>[];

export type ShaderPreset = 'clean' | 'studio' | 'cinema' | 'crt16';

export interface SoundtrackConfig {
  /** URL, relative asset path, or data URI to an external .mp3 / .wav / .aac / .ogg audio file */
  src: string;
  /** Output playback & mux volume multiplier (0..2, default 1.0) */
  volume?: number;
  /** Start offset inside the audio file in seconds (default 0) */
  trimFrom?: number;
  /** 1D FFT band analysis rate in Hz (default 60; supports up to 120) */
  analysisFps?: number;
}

export type BokehShape = 'circle' | 'hex' | 'anamorphic' | 'tiltShift';
export type ColorGrade = 'neutral' | 'warm' | 'cool' | 'mono';
export type PixelPalette = 'none' | 'snes' | 'pico8' | 'gameboy' | 'amber';
export type HalationTint = 'warm' | 'crimson' | 'cyan' | 'vermilion';
export type ToneMapMode = 'none' | 'agx' | 'aces';
export type AuroraStyle = 'harmonic' | 'curl';

export interface ShaderConfig {
  /** Single shader preset (shorthand) */
  preset?: ShaderPreset;
  /** Combine multiple shader presets non-destructively in order (e.g. ["hd2d", "crt16"]) */
  presets?: ShaderPreset[];
  /** Enable linear rgba16float HDR stage & bloom pipeline on WebGPU (default true) */
  hdr?: boolean;
  /** Highlight rolloff tone-mapper ('none' | 'agx' | 'aces', default 'agx' when HDR is active) */
  toneMap?: ToneMapMode;
  /** Soft-knee linear brightness threshold for resolution-adaptive Dual-Kawase bloom (default 0.94) */
  bloomThreshold?: number;
  /** Spatial spread multiplier for Dual-Kawase bloom pyramid (0.2..2.5, default 1.0) */
  bloomRadius?: number;
  /** Optical bokeh aperture shape ('circle' | 'hex' | 'anamorphic' | 'tiltShift') */
  bokehShape?: BokehShape;
  /** Chromatic dispersion strength during fast whip-pans (0..1) */
  chromatic?: number;
  /** Peripheral optical depth-of-field strength (0..1) */
  dof?: number;
  /** Soft optical highlight bloom / halation (0..1) */
  bloom?: number;
  /** Organic 35mm monochrome film grain (0..1) */
  grain?: number;
  /** Subtle spherical barrel/pincushion lens distortion (-0.25..0.25) */
  lensDistortion?: number;
  /** Crisp hardware monitor micro-scanlines (0..1) */
  scanlines?: number;
  /** Studio color grade ('neutral' | 'warm' | 'cool' | 'mono') */
  grade?: ColorGrade;
  /** Subtle studio radial vignette strength (0..0.35) */
  vignette?: number;
  /** Micro-sharpening clarity for crisp zoomed typography (0..0.5) */
  clarity?: number;
  /** Automatic 3D inertial camera banking into fast pans (0..2, degrees multiplier) */
  inertialTilt?: number;
  /** Subtle glass specular sheen when stage is tilted in 3D (0..1) */
  specular?: number;
  /** Pixel Art virtual pixel block size in screen px (0 = off, 2..12 = retro pixel grid) */
  pixelSize?: number;
  /** Pixel Art color levels per channel when palette is 'none'/'snes' (3..32, default 10) */
  pixelColors?: number;
  /** Pixel Art 4x4 Bayer ordered dithering intensity (0..1) */
  pixelDither?: number;
  /** Pixel Art retro palette mapping ('none' | 'snes' | 'pico8' | 'gameboy' | 'amber') */
  pixelPalette?: PixelPalette;
  /** Pixel Art crisp dark sprite ink outline strength (0..1) */
  pixelOutline?: number;
  /** Anime / graphic-novel Sobel ink linework strength (0..1) */
  animeInk?: number;
  /** Anime cel-shading tone bands (0 = off, 3..8 = cel steps) */
  animeBands?: number;
  /** Atmospheric highlight halation / energy aura glow (0..1) */
  animeHalation?: number;
  /** Cel color vibrance & cool/warm shadow shift (0..1) */
  animeVibrance?: number;
  /** Volumetric diagonal screen-space god rays / light shafts (0..1, HD-2D & Gothic) */
  godRays?: number;
  /** Sony PVM / Trinitron RGB phosphor aperture grille mask (0..1) */
  crtMask?: number;
  /** Graphic-novel / dark-gothic black ink shadow crush (0..1) */
  shadowInk?: number;
  /** Halation color profile ('warm' | 'crimson' 90s film | 'cyan' manhwa aura | 'vermilion' underworld) */
  halationTint?: HalationTint;
}

export interface ShaderCue extends ShaderConfig {
  /** Timestamp in seconds when this shader config starts */
  start: number;
  /** Optional end timestamp in seconds (defaults to next cue start or scene duration) */
  end?: number;
  /** Optional smooth crossfade duration in seconds from the previous cue (0 = hard cut) */
  fade?: number;
  /** Optional studio backdrop hex override during this cue (used for 3D tilt background fill) */
  background?: string;
  /** Optional human-readable label for this shot/shader cue */
  label?: string;
}

export interface CameraKeyframe {
  /** Timestamp in seconds */
  t: number;
  /** Center of camera view in scene coordinates (default width/2) */
  x: number;
  /** Center of camera view in scene coordinates (default height/2) */
  y: number;
  /** Zoom factor (1 = 100%, 2 = 200%) */
  zoom: number;
  /** 2D roll rotation in degrees (default 0) */
  rotate?: number;
  /** 3D WebGPU perspective pitch in degrees (e.g. -10..10) */
  tiltX?: number;
  /** 3D WebGPU perspective yaw in degrees (e.g. -14..14) */
  tiltY?: number;
  /** Optical rack-focus blur radius (0 = tack-sharp, 1 = soft defocus) */
  focusBlur?: number;
  /** Peripheral depth-of-field bokeh intensity (0..1) */
  dof?: number;
  /** Normalized focal point X (0..1, default 0.5) for DoF */
  focusX?: number;
  /** Normalized focal point Y (0..1, default 0.5) for DoF */
  focusY?: number;
  /** Focal plane depth along world Z axis in scene px (default 0) for 2.5D/3D per-pixel DoF */
  focusDistance?: number;
  /** Lens aperture strength controlling depth-of-field Circle-of-Confusion (0..1.5, default 0) */
  aperture?: number;
  easing?: EasingName;
  bezier?: [number, number, number, number];
  spring?: SpringConfig;
}

export interface CameraState {
  x: number;
  y: number;
  zoom: number;
  rotate: number;
  tiltX: number;
  tiltY: number;
  focusBlur: number;
  dof: number;
  focusX: number;
  focusY: number;
  focusDistance: number;
  aperture: number;
  /** Instantaneous velocity in scene px/s, zoom/s, deg/s for WebGPU optical shaders */
  vx: number;
  vy: number;
  vZoom: number;
  vRotate: number;
}

export interface ShadowSpec {
  color: string;
  blur: number;
  offsetX?: number;
  offsetY?: number;
}

export interface ClipRect {
  x: Animatable<number>;
  y: Animatable<number>;
  width: Animatable<number>;
  height: Animatable<number>;
  radius?: Animatable<number>;
}

export interface EdgeFade {
  top?: number;
  bottom?: number;
  left?: number;
  right?: number;
  /** Scrim color to fade toward (e.g. '#000000'); omit or pass 'transparent' for true alpha feathering */
  color?: string;
  /** 'mask' feathers the layer's own alpha cleanly over any background; 'solid' paints a color scrim */
  mode?: 'mask' | 'solid';
}

export interface BlurMask {
  left?: number;
  right?: number;
  top?: number;
  bottom?: number;
  /** Peak optical blur radius in px at the masked edges (default 10) */
  blur?: number;
}

export type BlendMode =
  | 'source-over'
  | 'screen'
  | 'lighter'
  | 'multiply'
  | 'overlay'
  | 'soft-light';

export interface BaseLayer {
  id: string;
  /** Layer becomes visible at `from` seconds (default 0) */
  from?: number;
  /** Layer disappears after `to` seconds (default scene.duration) */
  to?: number;
  /** Screen-space fixed (HUD/watermark/caption) ignores camera zoom/pan */
  fixed?: boolean;
  x?: Animatable<number>;
  y?: Animatable<number>;
  /** 2.5D/3D depth along world Z axis in scene px (+Z closer to camera, -Z farther; default 0) */
  z?: Animatable<number>;
  /** 2.5D/3D pitch rotation around X axis in degrees (default 0) */
  rotateX?: Animatable<number>;
  /** 2.5D/3D yaw rotation around Y axis in degrees (default 0) */
  rotateY?: Animatable<number>;
  /** Perspective camera focal distance in px for 2.5D/3D layer projection (default 1200) */
  perspective?: number;
  /** HDR linear emissive boost (0..8.0, default 0; values > 0 drive Dual-Kawase bloom & AgX highlight rolloff) */
  emissive?: Animatable<number>;
  /** Normalized transform pivot inside width/height (0..1, default 0 = top-left; 0.5 = center) */
  anchorX?: number;
  anchorY?: number;
  scale?: Animatable<number>;
  scaleX?: Animatable<number>;
  scaleY?: Animatable<number>;
  rotate?: Animatable<number>;
  opacity?: Animatable<number>;
  /** Optional Gaussian blur radius in px */
  blur?: Animatable<number>;
  /** Optional spatial directional optical blur mask along layer margins */
  blurMask?: BlurMask;
  /** Optional per-layer velocity-aware shutter motion blur (0..1.5; 0.5 = 180deg @ 60fps, 1.0 = 180deg @ 30fps) */
  motionBlur?: number;
  /** Optional canvas blend mode ('source-over' | 'screen' | 'lighter' | 'multiply' | 'overlay' | 'soft-light') */
  blendMode?: BlendMode;
  /** Optional rounded-rectangle viewport clip in layer local coordinates */
  clipRect?: ClipRect;
  /** Optional soft edge fade inside clipRect (or layer width/height) */
  edgeFade?: EdgeFade;
  /** Optional clip reveal progress 0..1 */
  reveal?: Animatable<number>;
  revealDirection?: 'up' | 'down' | 'left' | 'right';
}

export type LayerBase = BaseLayer;

export interface GridLayer extends BaseLayer {
  type: 'grid';
  spacing: number;
  color: string;
  variant?: 'dots' | 'lines';
  dotRadius?: number;
  lineWidth?: number;
}

export interface CardLayer extends BaseLayer {
  type: 'card';
  width: Animatable<number>;
  height: Animatable<number>;
  radius?: number;
  fill: string;
  stroke?: string;
  strokeWidth?: number;
  shadow?: ShadowSpec;
}

export interface RectLayer extends BaseLayer {
  type: 'rect';
  width: Animatable<number>;
  height: Animatable<number>;
  radius?: number;
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
  shadow?: ShadowSpec;
}

export interface CircleLayer extends BaseLayer {
  type: 'circle';
  radius: Animatable<number>;
  fill?: string;
  /** Optional vertical 2-stop gradient fill [topColor, bottomColor] (e.g. luminous glowing dots) */
  fillGradient?: [string, string];
  /** Optional soft optical radial edge feathering (0..1, default 0 = crisp disc, 0.5-0.9 = creamy bokeh pearl) */
  softEdge?: number;
  /** Optional smooth radial bokeh bloom halo radius in px (Gaussian multi-stop falloff) */
  glow?: Animatable<number>;
  /** Halo tint color (defaults to fill or fillGradient[0]) */
  glowColor?: string;
  /** Halo opacity multiplier (0..1.5, default 0.78) */
  glowOpacity?: Animatable<number>;
  stroke?: string;
  strokeWidth?: number;
}

export interface TextSpan {
  text: string;
  color?: string;
  fontWeight?: number | string;
}

export interface TextLayer extends BaseLayer {
  type: 'text';
  text: string;
  /** Optional inline styled spans (overrides plain `text` when provided) */
  spans?: TextSpan[];
  fontSize: number;
  fontWeight?: number | string;
  fontFamily?: 'sans' | 'mono' | 'rounded' | 'pixel' | (string & {});
  color: string;
  align?: 'left' | 'center' | 'right';
  baseline?: 'top' | 'middle' | 'alphabetic';
  letterSpacing?: number;
  lineHeight?: number;
  maxWidth?: number;
  /** Kinetic stagger mode for multi-word/multi-line headlines */
  stagger?: 'none' | 'word' | 'line' | 'char';
  staggerDelay?: number;
  staggerDuration?: number;
  staggerOffsetY?: number;
  /** Optional live typing character count */
  visibleChars?: Animatable<number>;
  /** Show blinking typing caret at end of visibleChars */
  caret?: boolean;
  caretColor?: string;
  /** Optional karaoke / word-by-word highlight progress (0..1) from dimColor to color */
  highlightProgress?: Animatable<number>;
  /** Unhighlighted text color when highlightProgress is set (default rgba(255,255,255,0.28)) */
  dimColor?: string;
  /** Softness width of karaoke transition in characters (default 2.5) */
  highlightSoftness?: number;
  /** Subtle optical blur in px on unspoken/dim words (default 0) */
  highlightBlur?: number;
  /** Optional soft text glow blur radius in px */
  glow?: number;
  glowColor?: string;
  /** Optional animated strikethrough progress 0..1 */
  strikethrough?: Animatable<number>;
  strikethroughColor?: string;
}

export interface CounterLayer extends BaseLayer {
  type: 'counter';
  value: Animatable<number>;
  prefix?: string;
  suffix?: string;
  decimals?: number;
  fontSize: number;
  fontWeight?: number | string;
  fontFamily?: 'sans' | 'mono' | 'rounded' | 'pixel' | (string & {});
  color: string;
  align?: 'left' | 'center' | 'right';
  letterSpacing?: number;
}

export interface BadgeLayer extends BaseLayer {
  type: 'badge';
  text: string;
  fill: string;
  color: string;
  stroke?: string;
  fontSize?: number;
  fontWeight?: number | string;
  dotColor?: string;
  paddingX?: number;
  paddingY?: number;
  radius?: number;
}

export interface PathLayer extends BaseLayer {
  type: 'path';
  /** SVG path `d` string OR explicit polyline points */
  d?: string;
  points?: Array<[number, number]>;
  /** Smooth orthogonal 90-degree rounded corners when using points */
  cornerRadius?: number;
  stroke: string;
  strokeWidth?: number;
  fill?: string;
  lineCap?: CanvasLineCap;
  lineJoin?: CanvasLineJoin;
  dash?: number[];
  /** Animated path drawing progress 0..1 */
  draw?: Animatable<number>;
  /** Optional moving pulse dot along the path 0..1 */
  pulse?: Animatable<number>;
  pulseColor?: string;
  pulseRadius?: number;
  arrowEnd?: boolean;
  arrowSize?: number;
}

export interface SparklineLayer extends BaseLayer {
  type: 'sparkline';
  width: number;
  height: number;
  values: number[];
  stroke: string;
  strokeWidth?: number;
  fillTop?: string;
  fillBottom?: string;
  draw?: Animatable<number>;
  showEndDot?: boolean;
  gridLines?: number;
  gridColor?: string;
}

export interface BarChartLayer extends BaseLayer {
  type: 'barChart';
  width: number;
  height: number;
  bars: Array<{
    label: string;
    value: number;
    max: number;
    color: string;
    valueLabel?: string;
  }>;
  progress?: Animatable<number>;
  stagger?: number;
  labelColor?: string;
  trackColor?: string;
  barHeight?: number;
  gap?: number;
}

export interface ProgressRingLayer extends BaseLayer {
  type: 'progressRing';
  radius: number;
  thickness: number;
  progress: Animatable<number>;
  color: string;
  trackColor: string;
  label?: string;
  labelColor?: string;
}

export interface CodeLayer extends BaseLayer {
  type: 'code';
  width: number;
  height: number;
  title?: string;
  lines: string[];
  /** Character count revealed (for typing animation) */
  visibleChars?: Animatable<number>;
  /** 1-based line index to highlight with an accent bar */
  highlightLine?: Animatable<number>;
  /** Optional range of 1-based lines to focus (dims other lines) */
  focusRange?: [number, number];
  theme?: 'dark' | 'light';
  fontSize?: number;
  radius?: number;
  showDots?: boolean;
  shadow?: ShadowSpec;
}

export interface CursorWaypoint {
  t: number;
  x: number;
  y: number;
  click?: boolean;
  drag?: boolean;
  arc?: number;
  easing?: EasingName;
}

export interface CursorLayer extends BaseLayer {
  type: 'cursor';
  waypoints: CursorWaypoint[];
  /** Pointer geometry preset ('classic' = macOS-style dark/white, 'modern' = sleek white/cobalt dart) */
  style?: 'classic' | 'modern';
  /** Show click ripples & spark bursts (default true) */
  showRipple?: boolean;
  /** Pointer orientation offset in degrees applied around the cursor tip (default 0) */
  pointerAngle?: Animatable<number>;
  size?: Animatable<number>;
  fill?: string;
  stroke?: string;
  rippleColor?: string;
}

export interface CalloutLayer extends BaseLayer {
  type: 'callout';
  text: string;
  subtext?: string;
  fill?: string;
  color?: string;
  subColor?: string;
  stroke?: string;
  accent?: string;
  pointer?: 'none' | 'left' | 'right' | 'top' | 'bottom';
  shadow?: ShadowSpec;
}

export interface KeycapLayer extends BaseLayer {
  type: 'keycap';
  keys: string[];
  pressed?: Animatable<number>;
  theme?: 'light' | 'dark';
}

export interface MediaLayer extends BaseLayer {
  type: 'media';
  /** Asset key resolved via RenderAssets (image or video frame) */
  assetId: string;
  width: number;
  height: number;
  radius?: number;
  stroke?: string;
  strokeWidth?: number;
  shadow?: ShadowSpec;
  fit?: 'cover' | 'contain';
  /** Start time offset into a video asset (seconds) */
  mediaStart?: number;
  /** Playback rate multiplier for video assets */
  playbackRate?: number;
  /** Optional browser window chrome bar */
  chromeTitle?: string;
  chromeTheme?: 'light' | 'dark';
}

export interface WipeLayer extends BaseLayer {
  type: 'wipe';
  beforeAssetId: string;
  afterAssetId: string;
  beforeLabel?: string;
  afterLabel?: string;
  width: number;
  height: number;
  /** Divider position 0..1 */
  split: Animatable<number>;
  radius?: number;
  stroke?: string;
  shadow?: ShadowSpec;
  dividerColor?: string;
}

export interface HtmlLayer extends BaseLayer {
  type: 'html';
  /** Arbitrary HTML markup (Flexbox, CSS Grid, tables, inline SVGs, typography) */
  html: string;
  /** Optional scoped CSS rules injected inside the SVG foreignObject */
  css?: string;
  width: number;
  height: number;
  radius?: number;
  shadow?: ShadowSpec;
  /** Rasterization DPI multiplier (default 2 for crisp Retina rendering & zoom) */
  dpr?: number;
}

export type ParticlePreset = 'fire' | 'smoke' | 'embers' | 'spores' | 'aura' | 'snow' | 'rain';

export interface ParticlesLayer extends BaseLayer {
  type: 'particles';
  preset: ParticlePreset;
  /** Number of simultaneous deterministic particles (default 48) */
  count?: number;
  /** Horizontal emitter span in scene px (default 120) */
  spreadX?: number;
  /** Vertical emitter span in scene px (default 40) */
  spreadY?: number;
  /** Average travel speed in scene px/s */
  speed?: number;
  /** Horizontal wind drift in scene px/s */
  windX?: number;
  /** Base particle size in px */
  size?: number;
  /** Primary particle color */
  color?: string;
  /** Tip/secondary particle color */
  colorEnd?: string;
  /** Deterministic PRNG seed */
  seed?: number;
  /** Particle lifetime in seconds */
  lifetime?: number;
}

export interface PointerInteractionState {
  /** Normalized stage coordinates [0..1] (0,0 = top-left) */
  x: number;
  y: number;
  /** Pointer velocity in normalized units/sec */
  vx: number;
  vy: number;
  /** True while pointer is inside canvas */
  active: boolean;
  /** True while primary button / touch is held */
  down: boolean;
}

export interface RenderFrameOverrides {
  shutterAngle?: number;
  shader?: ShaderConfig;
  frameIndex?: number;
  /** Live interactive pointer state; strictly ignored when deterministic=true */
  pointer?: PointerInteractionState | null;
  /** Force pure deterministic simulation (always true in exporter & CLI inspect) */
  deterministic?: boolean;
}

export type LightKind = 'torch' | 'beam' | 'shadow';

export interface LightLayer extends BaseLayer {
  type: 'light';
  kind: LightKind;
  /** Light or shadow tint color */
  color?: string;
  /** Radius (torch/shadow) or beam width (beam) in scene px */
  radius?: number;
  /** Beam length in scene px (for kind='beam') */
  length?: number;
  /** Base angle in degrees (for kind='beam', default 125) */
  angle?: number;
  /** Angular sway in deg (beam) or horizontal travel px (shadow) */
  sway?: number;
  /** Flicker / sweep frequency multiplier (default 1) */
  speed?: number;
  /** Peak intensity 0..1 (default 0.55) */
  intensity?: number;
  /** Deterministic phase seed */
  seed?: number;
}

export interface GroupLayer extends BaseLayer {
  type: 'group';
  children: Layer[];
  /** Optional per-child stagger delay in seconds applied to child `from` times */
  staggerDelay?: number;
}

export interface StackLayer extends BaseLayer {
  type: 'stack';
  direction?: 'row' | 'column';
  gap?: number;
  padding?: number;
  /** Item sizes along the main axis (or inferred from child width/height) */
  children: Layer[];
  staggerDelay?: number;
}

export interface GradientStop {
  offset: number;
  color: string;
}

export interface GradientBlob {
  /** Optional active time window within parent layer (seconds) */
  from?: number;
  to?: number;
  x: Animatable<number>;
  y: Animatable<number>;
  /** Isotropic radius in px (fallback for radiusX / radiusY) */
  radius?: Animatable<number>;
  /** Optional horizontal semi-axis in px for elliptical horizon/aurora glows */
  radiusX?: Animatable<number>;
  /** Optional vertical semi-axis in px for elliptical vertical aurora curtains */
  radiusY?: Animatable<number>;
  /** Optional rotation angle in degrees for diagonal volumetric light washes */
  angle?: Animatable<number>;
  /** Analytical Gaussian falloff exponent (default 2.0: exp(-2.5 * d^falloff)) */
  falloff?: number;
  color: string;
  opacity?: Animatable<number>;
  /** Optional HDR emissive multiplier boost for this light lobe (0..4.0, default 0) */
  emissive?: Animatable<number>;
  /** Optional per-emitter blend override ('screen' | 'lighter' | 'source-over') */
  blend?: 'source-over' | 'screen' | 'lighter';
  driftX?: number;
  driftY?: number;
  speed?: number;
  phase?: number;
}

export type LightBlob = GradientBlob;

export interface MeshGridKeyframe {
  t: number;
  grid: string[][];
  /** If true, hold the previous keyframe until `t` then snap sharply (ideal for hard scene cuts) */
  step?: boolean;
}

export interface GradientLayer extends BaseLayer {
  type: 'gradient';
  kind?: 'linear' | 'radial' | 'mesh' | 'shader' | 'bilinear';
  width: Animatable<number>;
  height: Animatable<number>;
  radius?: number;
  baseColor?: string;
  /** Optional 4-corner smooth bilinear mesh colors [topLeft, topRight, bottomLeft, bottomRight] */
  corners?: [string, string, string, string];
  /** Optional NxM color mesh grid (rows of hex colors) rendered with smooth GPU bilinear interpolation */
  meshGrid?: string[][];
  /** Optional target NxM color mesh grid morphed toward via `meshMix` (0..1) */
  meshGridTo?: string[][];
  /** Morph progress 0..1 between `meshGrid` and `meshGridTo` */
  meshMix?: Animatable<number>;
  /** Optional timeline keyframes of NxM color mesh grids smoothly interpolated across time */
  meshKeyframes?: MeshGridKeyframe[];
  angle?: Animatable<number>;
  cx?: Animatable<number>;
  cy?: Animatable<number>;
  innerRadius?: Animatable<number>;
  outerRadius?: Animatable<number>;
  stops?: GradientStop[];
  blobs?: GradientBlob[];
  blobBlend?: 'source-over' | 'screen' | 'lighter';
  /** Optional analytical domain-warp turbulence in the WebGPU lighting shader (0..1, default 0) */
  auroraNoise?: number;
  /** Analytical warp style ('harmonic' classic sine field | 'curl' 3-octave divergence-free curl-FBM) */
  auroraStyle?: AuroraStyle;
  /** Optional directional optical light-leak streak stretching along light lobe axes (0..1, default 0) */
  lightLeakStreak?: number;
  /** Spatial frequency scale of analytical aurora turbulence (default 1.0) */
  auroraScale?: number;
  /** Animation speed of analytical aurora turbulence (default 0.35) */
  auroraSpeed?: number;
  /** Optional animated gradient border stroke */
  borderWidth?: number;
  borderColors?: string[];
  borderAngle?: Animatable<number>;
  /** Optional outer soft aura glow */
  glow?: number;
  glowColor?: string;
}

export type FieldLayout = 'line' | 'grid' | 'ring' | 'sphere' | 'scatter';
export type FieldShape = 'pill' | 'bar' | 'circle' | 'square' | 'diamond' | 'ring';
export type FieldColorAxis = 'x' | 'y' | 'index' | 'depth' | 'amplitude';

export interface FieldLayer extends BaseLayer {
  type: 'field';
  layout: FieldLayout;
  shape?: FieldShape;
  count?: number;
  cols?: number;
  width?: Animatable<number>;
  height?: Animatable<number>;
  radius?: Animatable<number>;
  itemWidth?: number;
  itemHeight?: number;
  cornerRadius?: number;
  colors?: string[];
  colorAxis?: FieldColorAxis;
  glow?: number;
  /** Bright luminous inner core intensity (0..1) inside waveform bars/dots */
  innerGlow?: number;
  /** Crisp specular rim highlight intensity (0..1) around bar/pill edges */
  rimHighlight?: number;
  /** Progressive optical edge bokeh blur in px toward left/right outer edges */
  edgeBlur?: Animatable<number>;
  /** Depth-of-field optical bokeh strength for 3D sphere back/lower hemisphere (0..1.5, default 0.72 for 'ribbon') */
  depthBokeh?: number;
  rotX?: Animatable<number>;
  rotY?: Animatable<number>;
  rotZ?: Animatable<number>;
  perspective?: number;
  depthFade?: number;
  amplitude?: Animatable<number>;
  /** Optional deterministic audio-reactive amplitude envelope sampled at envelopeFps (0..1 values) */
  envelope?: number[];
  /** Optional deterministic multi-band audio spectrum (array of frames, each an array of 0..1 band energies) */
  bands?: number[][];
  /** If true (default when bands[0].length <= 12), mirror bands symmetrically from center; if false, map 0..1 left-to-right */
  bandsSymmetric?: boolean;
  /** Sample rate of `envelope` / `bands` array in Hz (default 20) */
  envelopeFps?: number;
  /** Scene timestamp corresponding to envelope[0] (default layer.from ?? 0) */
  envelopeStart?: number;
  frequency?: number;
  speed?: number;
  phase?: number;
  seed?: number;
  symmetry?: 'none' | 'center' | 'mirror';
  minScale?: number;
  maxScale?: number;
  displace?: number;
  meridianGrid?: boolean;
  /** Sphere rendering style: 'dots' (point lattice) or 'ribbon' (dense volumetric audio orb with organic cavity) */
  sphereStyle?: 'dots' | 'ribbon';
  /** Cavity threshold for 'ribbon' sphere style (0..1, default 0.42) */
  cavity?: number;
  /** Render standalone 3D sphere fields natively via WebGPU instanced SDF shader (default true on WebGPU) */
  gpu?: boolean;
}

export type Layer =
  | GridLayer
  | CardLayer
  | RectLayer
  | CircleLayer
  | GradientLayer
  | FieldLayer
  | TextLayer
  | CounterLayer
  | BadgeLayer
  | PathLayer
  | SparklineLayer
  | BarChartLayer
  | ProgressRingLayer
  | CodeLayer
  | CursorLayer
  | CalloutLayer
  | KeycapLayer
  | MediaLayer
  | WipeLayer
  | HtmlLayer
  | ParticlesLayer
  | LightLayer
  | GroupLayer
  | StackLayer;

export interface FontSource {
  /** Font family name referenced by `scene.fontFamily`, `TextLayer.fontFamily`, or HTML/CSS */
  family: string;
  /** URL (https://, data:, or relative asset path) to a .woff2/.woff/.ttf/.otf font file */
  src: string;
  /** Optional CSS font-weight descriptor (e.g. '400', '500', '100 900') */
  weight?: string;
  /** Optional CSS font-style descriptor ('normal' | 'italic') */
  style?: string;
}

export interface MotionScene {
  id: string;
  title: string;
  description?: string;
  width: number;
  height: number;
  fps: number;
  duration: number;
  background: string;
  /** Optional custom fonts loaded for both Canvas2D TextLayers and inline HTML/SVG layers */
  fonts?: FontSource[];
  /** Optional default sans font family applied across TextLayers and HtmlLayers */
  fontFamily?: string;
  /** Shutter angle in degrees for WebGPU directional motion blur (0 = off, 180 = cinematic) */
  shutterAngle?: number;
  /** WebGPU optical post-processing configuration (single preset, combined presets, + fine controls) */
  shader?: ShaderConfig;
  /** Optional timeline shader cues so multi-scene trailers can switch or combine shaders per act */
  shaderCues?: ShaderCue[];
  /** Optional external soundtrack (.mp3 / .wav) muxed on MP4 export and analyzed for reactive bands */
  soundtrack?: SoundtrackConfig;
  camera?: CameraKeyframe[];
  layers: Layer[];
  /** Asset manifest for standalone JSON portability (assetId -> relative URL or data URL) */
  assets?: Record<string, string>;
}

/**
 * Standardized capture artifact (`take/`) emitted by `bebou-motion capture` or `?record=1`.
 */
export interface TakeEvent {
  t: number;
  type: 'click' | 'dragStart' | 'dragMove' | 'dragEnd' | 'keyframe' | 'label';
  x?: number;
  y?: number;
  label?: string;
  keyframe?: string;
  targetBox?: { x: number; y: number; w: number; h: number };
}

export interface TakeManifest {
  version: 1;
  app: string;
  url: string;
  width: number;
  height: number;
  dpr: number;
  fps: number;
  duration: number;
  keyframes: Record<string, string>;
  clips: Record<string, string>;
  events: TakeEvent[];
}

export type RenderAssetSource =
  | HTMLImageElement
  | ImageBitmap
  | HTMLCanvasElement
  | HTMLVideoElement
  | OffscreenCanvas;

export interface RenderAssets {
  images: Map<string, RenderAssetSource>;
  /** Optional frame lookup for pre-decoded video frames or procedural clips */
  videoFrameAt?: (assetId: string, timeSec: number) => RenderAssetSource | null;
}

export interface ExportMetrics {
  frames: number;
  durationSec: number;
  encodeMs: number;
  effectiveFps: number;
  bytes: number;
  usedWebGPU: boolean;
  soundtrackMuxed?: boolean;
}
