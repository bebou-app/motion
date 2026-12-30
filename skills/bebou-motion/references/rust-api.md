# Bebou Motion Rust DSL API Reference

All core symbols are exported from `use bebou_motion::prelude::*;`.

## Core Scene Graph (`Stage`, `Node3D`, `Group3D`, `Prop<T>`)

### Entry Points
- Spec-only `.rs` file (run via `bebou-motion render/inspect/info scene.rs`): expose `pub fn scene(s: &mut Stage) { ... }`.
- Standalone binary / Cargo example: add `fn main() -> anyhow::Result<()> { bebou_motion::run_scene("name", scene) }`.

### `Stage`
Consuming builder methods (use `*s = std::mem::take(s)...`):
- `.size(width: u32, height: u32)` (or mutating `s.set_size(w, h)`)
- `.fps(fps: f64)`
- `.duration_sec(secs: f64)`
- `.bg(color: impl Into<Color>)` (accepts hex `"#09090B"`, `Color::rgb(...)`, `Color::rgba(...)`)
- `.set_look(look: impl Into<Look>)`
- `.floor(opts: StudioFloorOptions)`
- `.tone_map(mode: ToneMapMode)` (`None`, `Agx`, `Aces`)

Mutating & query methods:
- `s.add(item)` — attaches any `IntoNode + Clone` handle and returns the typed handle back
- `s.add_node(&node)` / `s.remove_node(&node)` / `s.traverse()`
- `s.beats(bpm: f64) -> BeatGrid`
- `s.act(|a| { ... })` — compiles deterministic timeline choreography
- `s.use_soundtrack(Option<SoundtrackHandle>)` / `s.soundtrack()`
- `s.seek(t)` / `s.advance_time(t)` / `s.step_live(dt)` / `s.reset_live()` / `s.duration()`

### `Node3D` & `Group3D`
`Group3D` is a type alias for `Node3D`. Builder methods on nodes and typed block handles:
- `.id("name")`, `.size(w, h)`, `.pos(x, y, z)`, `.rot(rx, ry, rz)`, `.hidden()`
- `.opacity(v)`, `.emissive(v)`, `.bloom_boost(v)`, `.render_order(order)`
- `.cast_shadow(bool)`, `.dpr(f32)`, `.stylize(bool)` (`false` bypasses stylized Looks)
- `.glass(GlassOptions)`, `.oled(intensity, pitch)` / `.oled_opts(OledOptions)`
- Timeline helpers: `.show()`, `.hide()`, `.fade_in(tween)`, `.fade_out(tween)`
- Custom canvas node: `Node3D::custom(w, h, |canvas, t| { ... })`
- Hierarchy: `parent.add(&child)`, `parent.add_all(&children)`, `parent.remove(&child)`
- Layout helpers: `row(&nodes, gap, LayoutAlign, x, y, z)`, `stack(&nodes, gap, LayoutAlign, x, y, z)`, `align_to(&node, &other, AlignAnchor, gap)`

### `Prop<T>`, `DurationExt`, `Tween` & `Spring`
Every animatable property is a reactive `Prop<T>` (`f64`, `f32`, `Vec2`, `Vec3`, OKLab-interpolated `Color`, and discrete `bool`, `String`, `usize`, `i32`).
- Timeline actions:
  - `prop.to(target, tween)`
  - `prop.from_to(from, to, tween)`
  - `prop.snap(target)`
  - `prop.hold(duration_sec)`
- Live springs: `prop.spring_to(target, Spring::snappy())`, `prop.set_initial(v)`, `prop.at(t)`, `prop.value()`.
- Ergonomic durations (`DurationExt`): `3.9.s()`, `250.ms()`, chained with:
  - `.delay(secs)`, `.duration(secs)`, `.ease(Ease)`
  - `.linear()`, `.out_cubic()`, `.in_out_cubic()`, `.in_out_sine()`, `.out_expo()`, `.in_expo()`, `.minimum_jerk()`
  - `.snappy()`, `.gentle()`, `.bouncy()`
- `Spring` presets: `Spring::default()`, `Spring::snappy()`, `Spring::gentle()`, `Spring::bouncy()`, `Spring::custom(stiffness, damping, mass)`.

### `ActBuilder` (`s.act(|a| { ... })`)
- `a.run(action)` / `a.snap(action)`
- `a.at(t, |g| { ... })` / `a.at_action(t, action)`
- `a.all(|g| { ... })` / `a.chain(|g| { ... })` / `a.stagger(step_sec, |st| { ... })` / `a.wait(dur)`

### `BeatGrid` (`s.beats(bpm)`)
- `.with_offset(secs)` / `.with_beats_per_bar(n)`
- `.at(beat) -> f64` / `.dur(beats) -> f64` / `.dur_tween(beats) -> Tween`
- `.bar(bar_idx, sub_beat) -> f64` / `.range(start, end) -> (f64, f64, f64)`
- `.on(beat, action)` / `.on_all(beat, vec![...])`
- `.sequence(start_beat, step_beats, count, |t, dur, idx| action)`
- `.pulse(t, decay, subdivisions) -> f64`

---

## `Camera3D` & Cinema Bokeh (`s.camera`)

- Reactive props: `x`, `y`, `z`, `target_x`, `target_y`, `target_z`, `fov`, `roll`, `focus_distance`, `aperture`, `bokeh_curvature`, `shutter_angle`, plus `position`/`target` `Vec3Proxy`.
- Builders: `.set_pos(x, y, z)`, `.set_target(x, y, z)`, `.set_fov(fov)`, `.set_roll(roll)`, `.set_focus_distance(dist)`, `.set_aperture(ap)`, `.set_shutter_angle(deg)`, `.set_near_far(near, far)`, `.set_bokeh(CameraBokeh)`.
- Actions:
  - `.fly_to(CameraPose::new().pos(x, y, z).look_at(&node).fov(40.0), tween)`
  - `.orbit_around(target, ...)`
  - `.fly_through(portal_node, next_target, ...)`
- `CameraBokeh::cinema()` (Metal compute-shader multi-scale bokeh): `.blades(0 | 3..=12)`, `.curvature(0.0..=1.0)`, `.rotation(deg)`, `.anamorphic(f32)`, `.cats_eye(f32)`, `.rim(f32)`, `.highlights(gain, threshold)`, `.chromatic(f32)`, `.max_radius(f32)`, `.scale(f32)`.
- Tracking & shake: `.focus_on_node(&node)`, `.focus_on_point(pt)`, `.clear_focus()`, `.shake(CameraShakeSpec::new(trauma))`.

---

## Native Flexbox UI (`ui::*` + `UiCard`)

Powered by `taffy` + `tiny-skia` + `cosmic-text` + `resvg` with deterministic dirty hashing:
- Containers: `ui::col()`, `ui::row()`, `ui::stack()`, `ui::box_()`, `ui::spacer()`
- Elements: `ui::text(s)`, `ui::mono(s)`, `ui::display(s)`, `ui::rich_line()`, `ui::pill(label)`, `ui::dot(diameter, color)`, `ui::svg(svg_str, w, h)`, `ui::divider(thickness, color)`
- Common style builders: `.full_size()`, `.full_width()`, `.full_height()`, `.width(px)`, `.height(px)`, `.size_wh(w, h)`, `.center()`, `.justify(Justify)`, `.align(Align)`, `.gap(px)`, `.padding(all)`, `.padding_xy(x, y)`, `.margin_xy(x, y)`, `.bg(color)`, `.border(w, color)`, `.radius(r)`, `.size(px)`, `.bold()`, `.semibold()`, `.weight(u16)`, `.tracking_em(em)`, `.color(c)`, `.child(n)`, `.children([...])`.
- Attach with `UiCard::new(tree).size(w, h)` (or `UiCard::dynamic(|t| tree)` for time-reactive trees).
- Fonts: system fonts plus `.ttf`, `.otf`, `.ttc`, `.woff`, `.woff2` via `register_font_file(path)`, `register_font_dir(dir)`, or `register_font_bytes(bytes)`.

---

## Nodes & Blocks

### Nodes
| Node | Key constructors & methods |
|---|---|
| `UiCard` / `UiSurface` | `UiCard::new(tree)`, `UiCard::dynamic(\|t\| tree)` |
| `Window3D` | `Window3D::new(title).url(...).theme(WindowTheme::Light\|Dark).chrome(WindowChrome::...).radius(r)`; `.pop_out(...)`, `.pop_in(...)` |
| `CodeStream` | `CodeStream::new(code).language(CodeLanguage::Rust\|...).theme(CodeTheme::...).font_size(px).focus_lines([...]).line_numbers(bool)`; `.stream(tween)` |
| `Terminal3D` | `Terminal3D::new([TerminalLine::cmd(...), TerminalLine::out(...), TerminalLine::ok(...), TerminalLine::err(...), TerminalLine::dim(...)])`; `.run(tween)` |
| `Cursor3D` | `Cursor3D::new().color(...).ripple_color(...)`; `.move_to(target, CursorMoveOptions)`, `.click(target, CursorClickOptions)` |
| `VideoPlate` | `VideoPlate::open(path)?` (native `ffmpeg` decoder) or `VideoPlate::empty(w, h)`; `.trim_start(s)`, `.playback_rate(r)`, `.looping(bool)`, `.radius(r)` |
| `AudioOrb3D` | `AudioOrb3D::new().radius(r).palette([...]).ribbons(n).pearls(n).reactivity(f).bind_soundtrack(s)` |
| `AmbientVfx` | `AmbientVfx::new(AmbientVfxPreset::Fire\|Smoke\|Embers\|Spores\|Aura\|Snow\|Rain)` |

### Composable Blocks (14)
| Block | Notes |
|---|---|
| `LiquidGlass3D` | `LiquidGlass3D::new(LiquidGlass3DOptions { ... })` (thick 3D specimen default `depth: 88, bevel: 24`) or **`LiquidGlass3D::ui_panel(w, h, r)`** / `LiquidGlass3DOptions::ui_panel(w, h, r)` (thin flush UI backing panel: `width + 2`, `depth: 16`, `bevel: 5`, `cushion: 0.18`, `ior: 1.48`) + **`.front_face_z()`** & **`.wrap_front(ui_card) -> Group3D`** to mount a `UiCard` flush on the glass front face with zero parallax drift. Materials: `LiquidGlass`, `FrostedCrystal`, `ObsidianGlass`, `TitaniumGlass`, `Clear`, `Frosted`, `Liquid`, `Satin`, `Smoked`, `Amber`, `Pearl`, `Obsidian`, `Chrome`, `Aluminium`. Methods: `.reveal(LiquidGlassRevealOptions)`, `.flip_to(LiquidGlassFlipTarget, tween)`. |
| `DitherWaveCard` | `DitherWaveCard::new(DitherWaveCardOptions::new(before, after))` or `DitherWaveCard::from_ui(before, after)` |
| `LightRibbon3D` | Analytical IGN-dithered ribbons (`LightRibbonMode`: `Silk`, `Flare`, `Aurora`) |
| `BokehField3D` | `BokehField3D::new(BokehField3DOptions { layout: BokehFieldLayout::Tidal\|Orbital\|Afterglow, slices, points_per_slice, z_min, z_max, emissive, speed, seed, ..Default::default() })` |
| `TelemetryConsole3D` + `create_telemetry_cluster` | `TelemetryPreset` (`Rust`, `Shader`, `System`), `TelemetryAlign`, `TelemetryClusterOptions` |
| `MacroCursor` | `MacroCursor::new(MacroCursorOptions)`; `.click_dip(press_dur, release_dur)`, `.fill_opacity_val(op)`, `.oled(intensity, pitch)` |
| `KineticWord` + `kinetic_sequence` | `KineticCue`, `KineticSequenceOptions`, `KineticTheme` |
| `LetterPortal` | `LetterPortal::new(word).focus_index(i).theme(LetterPortalTheme)`; `.dive(stage, dur, hold_ratio, next_bg, z)` |
| `EdgeGlowFrame` | `EdgeGlowFrame::new().thickness(px)`; `.ignite(tween)` |
| `ProductCard3D` | `ProductCard3D::with_variant(ProductCardVariant::Silicon\|Bento\|Glass, title)`; `.reveal()` |
| `SpecScrollWall` | `SpecScrollWall::new(lines).highlight_index(i)`; `.scroll(dur, ease, bool)` |
| `CommandPalette3D` | `CommandPalette3D::new(query, vec![CommandItem::new(label).shortcut("⌘R")])`; `.type_query(tween)`, `.select(idx)` |
| `MetricCounter` | `MetricCounter::new(from, to).suffix(" fps")`; `.count(from, to, tween)` |
| `PaperBackdrop` / `PaperStickman` / `PaperCard` / `PaperCaption` | Stop-motion paper cut-out system (`PaperSurface`, `PaperExpression`, `PaperPose`, `posterize_time`, `boil_frame`, `paper_noise01`, `trace_scissor_polygon`, `draw_highlighter_stroke`) |

---

## Looks (6)

Pass any look into `s.set_look(...)` (or `s.look = Some(look.into())`). All expose reactive `.mix`:

| Look | Key builders |
|---|---|
| `SpatialGlassLook` | `.mix(...)`, `.ior(...)`, `.roughness(...)`, `.tint(...)`, `.rim_specular(...)`, `.bloom(intensity, threshold, radius)`, `.bloom_intensity(...)`, `.edge_chromatic(...)`, `.anamorphic_streak(...)` |
| `MacroScreenLook` | `.mix(...)`, `.glitch(...)`, `.ambient_tear(...)`, `.glitch_rgb_split(...)`, `.bloom(i, th, r)`, `.anamorphic_streak(...)`, `.chromatic_aberration(...)`, `.vignette(...)`, `.grain(...)`, `.halation_tint(...)`; action `.pulse_glitch(peak, attack, hold, decay)` / `.pulse_glitch_default()` |
| `DitherLook` | `.mode(DitherMode::Bayer2\|Bayer4\|Bayer8\|BlueNoise)`, `.palette(DitherPalette::Mac1Bit\|NothingRed\|Blueprint\|PaperInk\|Custom(vec))`, `.cell_size(...)`, `.contrast(...)`, `.mix(...)` |
| `AsciiLook` | `.color_mode(AsciiColorMode::Mono\|Tinted\|Source)`, `.cell_size(...)`, `.edge_threshold(...)`, `.fg_color(...)`, `.bg_color(...)`, `.mix(...)` |
| `HalftoneLook` | `.color_mode(HalftoneColorMode::Duotone\|Source)`, `.cell_size(...)`, `.angle(...)`, `.fg_color(...)`, `.bg_color(...)`, `.mix(...)` |
| `PixelLook` | `.virtual_height(u32)`, `.palette(PixelPalette::None\|Snes\|Pico8\|Gameboy\|AmberP3\|GreenP1)`, `.outline(...)`, `.dither(...)`, `.crt(CrtOptions::preset())` / `.crt_enabled(bool)`, `.mix(...)` |

---

## Rust CLI Commands (`bebou-motion`)

- `bebou-motion doctor` — checks GPU adapter, CPU threads, `rustc`, `ffmpeg`, and VideoToolbox/x264 encoders.
- `bebou-motion init <out.rs> [--force]` — scaffolds a starter Rust spec.
- `bebou-motion info <spec.rs> [--debug] [--verbose]` — prints scene dimensions, fps, duration, and node count JSON.
- `bebou-motion inspect <spec.rs> [--out sheet.png] [--frames 9] [--cols 3] [--at 0,2,4] [--from S] [--to S] [--width W] [--height H] [--resolution R] [--scale F] [--soundtrack path] [--json] [--quiet] [--debug]`
- `bebou-motion render <spec.rs> [--out clip.mp4] [--width W] [--height H] [--resolution 720p|1080p|2k|4k] [--scale F] [--fps F] [--from S] [--to S] [--soundtrack path] [--encoder auto|videotoolbox|hevc|x264] [--quality high|very-high] [--bitrate kbps] [--shutter deg] [--json] [--quiet] [--debug]`
- `bebou-motion extract-ref <input.mp4> [--frames 12] [--cols 4] [--threshold 0.18] [--out ref-sheet.png] [--json ref-cuts.json]`
- `bebou-motion compare <target.mp4> <candidate.mp4> [--from S] [--to S] [--fps 12] [--width 640] [--window 3] [--worst 10] [--sheet diff.png] [--bokeh-sheet bokeh.png] [--json report.json]`
