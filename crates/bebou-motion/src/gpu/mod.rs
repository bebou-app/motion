//! Native Apple Metal (`wgpu 24`) 3D scene-graph renderer with multi-core `rayon`
//! surface rasterization, 5-pass analytical bokeh, 6 HDR/stylized Looks, and
//! triple-buffered async GPU readback.

pub mod lighting_field;
pub mod pipelines;

pub use lighting_field::{
    AuroraStyle, FIELD_INSTANCE_BYTES, FIELD_UNIFORM_BYTES, FieldBlendMode, FieldInstance,
    FieldUniforms, GpuFieldEngine, GpuLightingEngine, LIGHTING_UNIFORM_BYTES, LightBlendMode,
    LightLobe, LightingBackdropParams, MAX_GPU_LIGHT_LOBES,
};
pub use pipelines::{ALL_WGSL_SHADERS, MAX_MIP_LEVELS, OUT_FORMAT, STAGE_FORMAT, StagePipelines};

use std::time::Instant;

use anyhow::{Context, Result, anyhow};
use crossbeam_channel::{Receiver, bounded};
use rayon::prelude::*;
use rustc_hash::{FxHashMap, FxHashSet};
use wgpu::{
    AdapterInfo, Backends, BindGroup, BindGroupDescriptor, BindGroupEntry, BindingResource, Buffer,
    BufferDescriptor, BufferUsages, COPY_BYTES_PER_ROW_ALIGNMENT, Color as WgpuColor,
    CommandEncoder, CommandEncoderDescriptor, ComputePassDescriptor, Device, DeviceDescriptor,
    Extent3d, Features, Instance, InstanceDescriptor, Limits, LoadOp, Maintain, MapMode, Operations,
    Origin3d, PowerPreference, Queue, RenderPassColorAttachment, RenderPassDescriptor,
    RequestAdapterOptions, StoreOp, SubmissionIndex, TexelCopyBufferInfo, TexelCopyBufferLayout,
    TexelCopyTextureInfo, Texture, TextureAspect, TextureDescriptor, TextureDimension,
    TextureUsages, TextureView, TextureViewDescriptor,
};

use crate::bokeh::{
    BOKEH_UNIFORM_BYTES, compute_bokeh_pyramid_layout, pack_bokeh_uniforms_with_bounds,
};
use crate::canvas::Canvas2D;
use crate::gpu::pipelines::MAX_SHADOW_CASTERS;
use crate::looks::Look;
use crate::math::{Color, Mat4, Vec3, srgb_to_linear};
use crate::stage::{Node3D, SpecialGpuKind, Stage, SurfaceBleed};

/// Number of in-flight async GPU readback staging buffers.
pub const RING_SLOTS: usize = 3;

const FLOOR_UNIFORM_BYTES: u64 = 640; // 160 floats
const QUAD_UNIFORM_BYTES: u64 = 256; // 64 floats
const TONE_UNIFORM_BYTES: u64 = 16; // 4 floats
const GLASS_UNIFORM_BYTES: u64 = 384; // 96 floats
const DITHER_WAVE_UNIFORM_BYTES: u64 = 208; // 52 floats
const LIGHT_RIBBON_UNIFORM_BYTES: u64 = 160; // 40 floats

const SPATIAL_GLASS_UNIFORM_BYTES: u64 = 64;
const MACRO_SCREEN_UNIFORM_BYTES: u64 = 80;
const DITHER_LOOK_UNIFORM_BYTES: u64 = 112;
const ASCII_UNIFORM_BYTES: u64 = 64;
const HALFTONE_UNIFORM_BYTES: u64 = 64;
const PIXEL_UNIFORM_BYTES: u64 = 64;

/// Per-frame CPU rasterization and GPU command-submission timings.
#[derive(Copy, Clone, Debug, Default)]
pub struct FrameTiming {
    pub cpu_raster_ms: f64,
    pub gpu_submit_ms: f64,
}

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
enum ActiveLookKind {
    None,
    SpatialGlass,
    MacroScreen,
    Dither,
    Ascii,
    Halftone,
    Pixel,
}

/// Initializes a native hardware `wgpu` device (`Backends::METAL` on macOS).
pub fn create_native_device() -> Result<(AdapterInfo, Device, Queue)> {
    let backends = if cfg!(target_os = "macos") {
        Backends::METAL
    } else {
        Backends::PRIMARY
    };
    let instance = Instance::new(&InstanceDescriptor {
        backends,
        ..Default::default()
    });
    let adapter = pollster::block_on(instance.request_adapter(&RequestAdapterOptions {
        power_preference: PowerPreference::HighPerformance,
        compatible_surface: None,
        force_fallback_adapter: false,
    }))
    .ok_or_else(|| anyhow!("No compatible hardware GPU adapter found for backends {backends:?}"))?;

    let info = adapter.get_info();
    let (device, queue) = pollster::block_on(adapter.request_device(
        &DeviceDescriptor {
            label: Some("bebou-motion-device"),
            required_features: Features::empty(),
            required_limits: Limits::default(),
            memory_hints: wgpu::MemoryHints::Performance,
        },
        None,
    ))
    .context("Failed to create wgpu hardware device")?;

    Ok((info, device, queue))
}

#[inline]
fn align_up(value: u32, alignment: u32) -> u32 {
    let rem = value % alignment;
    if rem == 0 {
        value
    } else {
        value + (alignment - rem)
    }
}

#[inline]
fn calc_mip_levels(w: u32, h: u32) -> u32 {
    let max_dim = w.max(h).max(1);
    let full = 32 - max_dim.leading_zeros();
    full.clamp(1, MAX_MIP_LEVELS)
}

#[inline]
fn fmt_gpu_name(info: &AdapterInfo) -> String {
    format!("{} ({:?})", info.name, info.backend)
}

struct FlattenedNode {
    node: Node3D,
    uid: u64,
    kind: SpecialGpuKind,
    world_matrix: Mat4,
    prev_world_matrix: Mat4,
    world_opacity: f32,
    view_depth: f32,
    width: f32,
    height: f32,
    bleed: SurfaceBleed,
    emissive: f32,
    bloom_boost: f32,
    render_order: i32,
    order_index: usize,
    stylize: bool,
    cast_shadow: bool,
    dpr: f32,
    glass_rim_specular: f32,
    oled_intensity: f32,
    oled_pitch: f32,
}

impl FlattenedNode {
    #[inline]
    fn surf_w(&self) -> f32 {
        self.width + self.bleed.horizontal()
    }

    #[inline]
    fn surf_h(&self) -> f32 {
        self.height + self.bleed.vertical()
    }
}

struct NodeGpuCacheEntry {
    hash: Option<u64>,
    tex_w: u32,
    tex_h: u32,
    mip_levels: u32,
    rgba_tex: Texture,
    // Kept alive so `convert_bg` and `mip_level_views` remain valid.
    #[allow(dead_code)]
    rgba_view: TextureView,
    #[allow(dead_code)]
    mip_tex: Texture,
    mip_view: TextureView,
    mip_level_views: Vec<TextureView>,
    uniform_buf: Buffer,
    quad_bg: BindGroup,
    swap_quad_bg: BindGroup,
    coc_bg: BindGroup,
    convert_bg: BindGroup,
    down_bgs: Vec<BindGroup>,
    glass_uniform_buf: Option<Buffer>,
    glass_bg: Option<BindGroup>,
    glass_coc_bg: Option<BindGroup>,
    glass_refract_gen: u64,
}

struct DitherWaveGpuCacheEntry {
    before_hash: Option<u64>,
    after_hash: Option<u64>,
    before_w: u32,
    before_h: u32,
    after_w: u32,
    after_h: u32,
    before_tex: Texture,
    before_view: TextureView,
    after_tex: Texture,
    after_view: TextureView,
    uniform_buf: Buffer,
    bind_group: BindGroup,
    coc_bg: BindGroup,
}

struct LightRibbonGpuCacheEntry {
    uniform_buf: Buffer,
    bind_group: BindGroup,
}

#[allow(dead_code)]
struct BokehTargets {
    w: u32,
    h: u32,
    coarse_w: u32,
    coarse_h: u32,
    l5_w: u32,
    l5_h: u32,
    coc_tex: Texture,
    coc_view: TextureView,
    tile_mask_tex: Texture,
    tile_mask_view: TextureView,
    pyramid_light_tex: Texture,
    pyramid_light_view: TextureView,
    pyramid_moment_tex: Texture,
    pyramid_moment_view: TextureView,
    coarse_far_tex: Texture,
    coarse_far_view: TextureView,
    coarse_near_tex: Texture,
    coarse_near_view: TextureView,
    out_tex: Texture,
    out_view: TextureView,
    pyramid_l1_l4_bg: BindGroup,
    pyramid_l5_bg: BindGroup,
    gather_cs_bg: BindGroup,
    composite_cs_bg: BindGroup,
}

struct ReadbackSlot {
    buf: Buffer,
    width: u32,
    height: u32,
    unpadded_bpr: u32,
    padded_bpr: u32,
    submission: Option<SubmissionIndex>,
    rx: Option<Receiver<Result<(), wgpu::BufferAsyncError>>>,
}

impl ReadbackSlot {
    fn new(device: &Device, width: u32, height: u32) -> Self {
        let w = width.max(2);
        let h = height.max(2);
        let unpadded_bpr = w * 4;
        let padded_bpr = align_up(unpadded_bpr, COPY_BYTES_PER_ROW_ALIGNMENT);
        let size = (padded_bpr as u64) * (h as u64);
        let buf = device.create_buffer(&BufferDescriptor {
            label: Some("bebou-readback-slot"),
            size,
            usage: BufferUsages::MAP_READ | BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        Self {
            buf,
            width: w,
            height: h,
            unpadded_bpr,
            padded_bpr,
            submission: None,
            rx: None,
        }
    }
}

struct SurfaceRasterJob {
    uid: u64,
    node: Node3D,
    width: f32,
    height: f32,
    tex_w: u32,
    hash: Option<u64>,
    is_direct: bool,
}

struct SurfaceRasterResult {
    uid: u64,
    tex_w: u32,
    tex_h: u32,
    hash: Option<u64>,
    rgba: Vec<u8>,
}

struct DitherRasterJob {
    uid: u64,
    node: Node3D,
    is_after: bool,
    width: f32,
    height: f32,
    tex_w: u32,
    hash: Option<u64>,
}

struct DitherRasterResult {
    uid: u64,
    is_after: bool,
    tex_w: u32,
    tex_h: u32,
    hash: Option<u64>,
    rgba: Vec<u8>,
}

/// Native offscreen 3D scene-graph renderer powered by Apple Metal (`wgpu 24`).
pub struct GpuStage3D {
    adapter_info: AdapterInfo,
    device: Device,
    queue: Queue,
    pipes: std::sync::Arc<StagePipelines>,

    out_w: u32,
    out_h: u32,
    max_texture_dim: u32,

    out_textures: [Texture; RING_SLOTS],
    out_views: [TextureView; RING_SLOTS],

    hdr_w: u32,
    hdr_h: u32,
    hdr_tex: Texture,
    hdr_view: TextureView,

    refract_w: u32,
    refract_h: u32,
    refract_gen: u64,
    refract_tex: Option<Texture>,
    refract_view: Option<TextureView>,

    floor_buf: Buffer,
    floor_bg: BindGroup,
    tone_buf: Buffer,
    tone_bg: BindGroup,
    bokeh_far_buf: Buffer,
    bokeh_near_buf: Buffer,
    bokeh: Option<BokehTargets>,

    look_spatial_glass_buf: Buffer,
    look_spatial_glass_bg: BindGroup,
    look_macro_screen_buf: Buffer,
    look_macro_screen_bg: BindGroup,
    look_dither_buf: Buffer,
    look_dither_bg: BindGroup,
    look_ascii_buf: Buffer,
    look_ascii_bg: BindGroup,
    look_halftone_buf: Buffer,
    look_halftone_bg: BindGroup,
    look_pixel_buf: Buffer,
    look_pixel_bg: BindGroup,

    node_cache: FxHashMap<u64, NodeGpuCacheEntry>,
    dither_cache: FxHashMap<u64, DitherWaveGpuCacheEntry>,
    ribbon_cache: FxHashMap<u64, LightRibbonGpuCacheEntry>,

    readback_slots: [ReadbackSlot; RING_SLOTS],
    frame_counter: u32,
    last_bokeh_ran: bool,
    last_bokeh_bounds: (f32, f32),
}

/// Direct multi-buffer GPU readback snapshot for deterministic visual oracle tests.
#[doc(hidden)]
pub struct GpuFrameOracle {
    pub width: u32,
    pub height: u32,
    pub hdr_width: u32,
    pub hdr_height: u32,
    pub rgba8: Vec<u8>,
    pub hdr_f32: Vec<[f32; 4]>,
    pub coc_f32: Option<Vec<[f32; 4]>>,
    pub bokeh_ran: bool,
    pub bokeh_bounds: (f32, f32),
}

impl GpuStage3D {
    /// Creates a new headless Metal-backed `GpuStage3D` at `(width, height)`.
    pub fn new(width: u32, height: u32) -> Result<Self> {
        let (adapter_info, device, queue) = create_native_device()?;
        Self::from_device(adapter_info, device, queue, width, height)
    }

    /// Creates a `GpuStage3D` from an existing `wgpu` device and queue.
    pub fn from_device(
        adapter_info: AdapterInfo,
        device: Device,
        queue: Queue,
        width: u32,
        height: u32,
    ) -> Result<Self> {
        let pipes = std::sync::Arc::new(StagePipelines::new(&device));
        Self::from_shared(adapter_info, device, queue, pipes, width, height)
    }

    /// Creates a `GpuStage3D` reusing an already-compiled `Arc<StagePipelines>` (amortizes
    /// WGSL->Metal pipeline compilation across pooled test renderers).
    #[doc(hidden)]
    pub fn from_shared(
        adapter_info: AdapterInfo,
        device: Device,
        queue: Queue,
        pipes: std::sync::Arc<StagePipelines>,
        width: u32,
        height: u32,
    ) -> Result<Self> {
        let out_w = width.max(2);
        let out_h = height.max(2);
        let max_texture_dim = device.limits().max_texture_dimension_2d.min(4096).max(256);

        let (out_t0, out_v0) = create_out_target(&device, out_w, out_h);
        let (out_t1, out_v1) = create_out_target(&device, out_w, out_h);
        let (out_t2, out_v2) = create_out_target(&device, out_w, out_h);
        let out_textures = [out_t0, out_t1, out_t2];
        let out_views = [out_v0, out_v1, out_v2];
        let (hdr_tex, hdr_view) = create_hdr_target(&device, out_w, out_h);

        let floor_buf = make_uniform_buf(&device, "studio_floor.u", FLOOR_UNIFORM_BYTES);
        let floor_bg = device.create_bind_group(&BindGroupDescriptor {
            label: Some("studio_floor.bg"),
            layout: &pipes.floor_bgl,
            entries: &[BindGroupEntry {
                binding: 0,
                resource: floor_buf.as_entire_binding(),
            }],
        });

        let tone_buf = make_uniform_buf(&device, "tonemap.u", TONE_UNIFORM_BYTES);
        let tone_bg = make_post_bg(&device, &pipes.tone_bgl, &pipes.sampler, &hdr_view, &tone_buf);

        let bokeh_far_buf =
            make_uniform_buf(&device, "bokeh.far_u", BOKEH_UNIFORM_BYTES as u64);
        let bokeh_near_buf =
            make_uniform_buf(&device, "bokeh.near_u", BOKEH_UNIFORM_BYTES as u64);

        let look_spatial_glass_buf =
            make_uniform_buf(&device, "look.spatial_glass.u", SPATIAL_GLASS_UNIFORM_BYTES);
        let look_macro_screen_buf =
            make_uniform_buf(&device, "look.macro_screen.u", MACRO_SCREEN_UNIFORM_BYTES);
        let look_dither_buf =
            make_uniform_buf(&device, "look.dither.u", DITHER_LOOK_UNIFORM_BYTES);
        let look_ascii_buf = make_uniform_buf(&device, "look.ascii.u", ASCII_UNIFORM_BYTES);
        let look_halftone_buf =
            make_uniform_buf(&device, "look.halftone.u", HALFTONE_UNIFORM_BYTES);
        let look_pixel_buf = make_uniform_buf(&device, "look.pixel.u", PIXEL_UNIFORM_BYTES);

        let look_spatial_glass_bg = make_post_bg(
            &device,
            &pipes.look_spatial_glass_bgl,
            &pipes.sampler,
            &hdr_view,
            &look_spatial_glass_buf,
        );
        let look_macro_screen_bg = make_post_bg(
            &device,
            &pipes.look_macro_screen_bgl,
            &pipes.sampler,
            &hdr_view,
            &look_macro_screen_buf,
        );
        let look_dither_bg = make_post_bg(
            &device,
            &pipes.look_dither_bgl,
            &pipes.sampler,
            &hdr_view,
            &look_dither_buf,
        );
        let look_ascii_bg = make_post_bg(
            &device,
            &pipes.look_ascii_bgl,
            &pipes.sampler,
            &hdr_view,
            &look_ascii_buf,
        );
        let look_halftone_bg = make_post_bg(
            &device,
            &pipes.look_halftone_bgl,
            &pipes.sampler,
            &hdr_view,
            &look_halftone_buf,
        );
        let look_pixel_bg = make_post_bg(
            &device,
            &pipes.look_pixel_bgl,
            &pipes.sampler,
            &hdr_view,
            &look_pixel_buf,
        );

        let readback_slots = [
            ReadbackSlot::new(&device, out_w, out_h),
            ReadbackSlot::new(&device, out_w, out_h),
            ReadbackSlot::new(&device, out_w, out_h),
        ];

        Ok(Self {
            adapter_info,
            device,
            queue,
            pipes,
            out_w,
            out_h,
            max_texture_dim,
            out_textures,
            out_views,
            hdr_w: out_w,
            hdr_h: out_h,
            hdr_tex,
            hdr_view,
            refract_w: 0,
            refract_h: 0,
            refract_gen: 0,
            refract_tex: None,
            refract_view: None,
            floor_buf,
            floor_bg,
            tone_buf,
            tone_bg,
            bokeh_far_buf,
            bokeh_near_buf,
            bokeh: None,
            look_spatial_glass_buf,
            look_spatial_glass_bg,
            look_macro_screen_buf,
            look_macro_screen_bg,
            look_dither_buf,
            look_dither_bg,
            look_ascii_buf,
            look_ascii_bg,
            look_halftone_buf,
            look_halftone_bg,
            look_pixel_buf,
            look_pixel_bg,
            node_cache: FxHashMap::default(),
            dither_cache: FxHashMap::default(),
            ribbon_cache: FxHashMap::default(),
            readback_slots,
            frame_counter: 0,
            last_bokeh_ran: false,
            last_bokeh_bounds: (0.0, 0.0),
        })
    }

    /// Clears per-node GPU texture/uniform caches and resets the frame counter while keeping
    /// compiled Metal pipelines and render targets warm (used by pooled visual tests).
    #[doc(hidden)]
    pub fn clear_node_caches(&mut self) {
        self.flush_all_slots();
        self.node_cache.clear();
        self.dither_cache.clear();
        self.ribbon_cache.clear();
        self.frame_counter = 0;
        self.last_bokeh_ran = false;
        self.last_bokeh_bounds = (0.0, 0.0);
    }

    #[doc(hidden)]
    pub fn shared_pipelines(&self) -> std::sync::Arc<StagePipelines> {
        std::sync::Arc::clone(&self.pipes)
    }

    #[inline]
    pub fn adapter_info(&self) -> &AdapterInfo {
        &self.adapter_info
    }

    #[inline]
    pub fn gpu_name(&self) -> String {
        fmt_gpu_name(&self.adapter_info)
    }

    #[inline]
    pub fn output_size(&self) -> (u32, u32) {
        (self.out_w, self.out_h)
    }

    #[inline]
    pub fn device(&self) -> &Device {
        &self.device
    }

    #[inline]
    pub fn queue(&self) -> &Queue {
        &self.queue
    }

    /// Returns the final `Rgba8Unorm` output texture at slot 0 (`COPY_SRC | RENDER_ATTACHMENT | TEXTURE_BINDING`)
    /// for zero-copy Metal blitting into an `IOSurface` / `CVPixelBuffer`.
    #[inline]
    pub fn out_texture(&self) -> &Texture {
        &self.out_textures[0]
    }

    /// Returns the `Rgba8Unorm` output texture at ring slot `slot % RING_SLOTS`
    /// for overlapped zero-copy Metal blitting into an `IOSurface` / `CVPixelBuffer`.
    #[inline]
    pub fn out_texture_slot(&self, slot: usize) -> &Texture {
        &self.out_textures[slot % RING_SLOTS]
    }

    /// Resizes the final `Rgba8Unorm` output texture and triple-buffered readback ring.
    pub fn resize(&mut self, width: u32, height: u32) {
        let w = width.max(2);
        let h = height.max(2);
        if self.out_w == w && self.out_h == h {
            return;
        }
        self.flush_all_slots();
        let (out_t0, out_v0) = create_out_target(&self.device, w, h);
        let (out_t1, out_v1) = create_out_target(&self.device, w, h);
        let (out_t2, out_v2) = create_out_target(&self.device, w, h);
        self.out_textures = [out_t0, out_t1, out_t2];
        self.out_views = [out_v0, out_v1, out_v2];
        self.out_w = w;
        self.out_h = h;
        self.readback_slots = [
            ReadbackSlot::new(&self.device, w, h),
            ReadbackSlot::new(&self.device, w, h),
            ReadbackSlot::new(&self.device, w, h),
        ];
        self.ensure_hdr_target(w, h);
    }

    fn flush_all_slots(&mut self) {
        for slot in &mut self.readback_slots {
            if let Some(sub) = slot.submission.take() {
                self.device
                    .poll(Maintain::WaitForSubmissionIndex(sub));
            }
            if let Some(rx) = slot.rx.take() {
                let _ = rx.recv();
                slot.buf.unmap();
            }
        }
    }

    fn ensure_hdr_target(&mut self, w: u32, h: u32) {
        let w = w.max(2);
        let h = h.max(2);
        if self.hdr_w == w && self.hdr_h == h {
            return;
        }
        let (hdr_tex, hdr_view) = create_hdr_target(&self.device, w, h);
        self.hdr_tex = hdr_tex;
        self.hdr_view = hdr_view;
        self.hdr_w = w;
        self.hdr_h = h;

        if self.refract_w != w || self.refract_h != h {
            self.refract_tex = None;
            self.refract_view = None;
            self.refract_w = 0;
            self.refract_h = 0;
        }
        self.bokeh = None;

        self.tone_bg = make_post_bg(
            &self.device,
            &self.pipes.tone_bgl,
            &self.pipes.sampler,
            &self.hdr_view,
            &self.tone_buf,
        );
        self.look_spatial_glass_bg = make_post_bg(
            &self.device,
            &self.pipes.look_spatial_glass_bgl,
            &self.pipes.sampler,
            &self.hdr_view,
            &self.look_spatial_glass_buf,
        );
        self.look_macro_screen_bg = make_post_bg(
            &self.device,
            &self.pipes.look_macro_screen_bgl,
            &self.pipes.sampler,
            &self.hdr_view,
            &self.look_macro_screen_buf,
        );
        self.look_dither_bg = make_post_bg(
            &self.device,
            &self.pipes.look_dither_bgl,
            &self.pipes.sampler,
            &self.hdr_view,
            &self.look_dither_buf,
        );
        self.look_ascii_bg = make_post_bg(
            &self.device,
            &self.pipes.look_ascii_bgl,
            &self.pipes.sampler,
            &self.hdr_view,
            &self.look_ascii_buf,
        );
        self.look_halftone_bg = make_post_bg(
            &self.device,
            &self.pipes.look_halftone_bgl,
            &self.pipes.sampler,
            &self.hdr_view,
            &self.look_halftone_buf,
        );
        self.look_pixel_bg = make_post_bg(
            &self.device,
            &self.pipes.look_pixel_bgl,
            &self.pipes.sampler,
            &self.hdr_view,
            &self.look_pixel_buf,
        );
    }

    fn ensure_refract_target(&mut self, w: u32, h: u32) {
        if self.refract_tex.is_some() && self.refract_w == w && self.refract_h == h {
            return;
        }
        let tex = self.device.create_texture(&TextureDescriptor {
            label: Some("bebou-refract"),
            size: Extent3d {
                width: w,
                height: h,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: TextureDimension::D2,
            format: STAGE_FORMAT,
            usage: TextureUsages::TEXTURE_BINDING | TextureUsages::COPY_DST,
            view_formats: &[],
        });
        let view = tex.create_view(&TextureViewDescriptor::default());
        self.refract_tex = Some(tex);
        self.refract_view = Some(view);
        self.refract_w = w;
        self.refract_h = h;
        self.refract_gen = self.refract_gen.wrapping_add(1);
    }

    fn ensure_bokeh_targets(&mut self, w: u32, h: u32) {
        if let Some(b) = &self.bokeh
            && b.w == w
            && b.h == h
        {
            return;
        }
        let layout = compute_bokeh_pyramid_layout(w, h);
        let dev = &self.device;

        let make_rt = |label: &str, tw: u32, th: u32, usage: TextureUsages| {
            let tex = dev.create_texture(&TextureDescriptor {
                label: Some(label),
                size: Extent3d {
                    width: tw,
                    height: th,
                    depth_or_array_layers: 1,
                },
                mip_level_count: 1,
                sample_count: 1,
                dimension: TextureDimension::D2,
                format: STAGE_FORMAT,
                usage,
                view_formats: &[],
            });
            let view = tex.create_view(&TextureViewDescriptor::default());
            (tex, view)
        };

        let cs_rw = TextureUsages::STORAGE_BINDING | TextureUsages::TEXTURE_BINDING;
        let tile16_w = w.div_ceil(16).max(1);
        let tile16_h = h.div_ceil(16).max(1);
        // Near side in rows [0, atlas_h), far side in rows [atlas_h, 2 * atlas_h).
        // Keeps storage texture count <= 3 per shader (within WebGPU default limit of 4).
        let packed_atlas_h = layout.atlas_h * 2;

        let (coc_tex, coc_view) = make_rt(
            "bokeh.coc",
            w,
            h,
            TextureUsages::RENDER_ATTACHMENT
                | TextureUsages::TEXTURE_BINDING
                | TextureUsages::COPY_SRC,
        );
        let (tile_mask_tex, tile_mask_view) =
            make_rt("bokeh.tile_mask16", tile16_w, tile16_h, cs_rw);
        let (pyramid_light_tex, pyramid_light_view) = make_rt(
            "bokeh.pyramid_light",
            layout.atlas_w,
            packed_atlas_h,
            cs_rw,
        );
        let (pyramid_moment_tex, pyramid_moment_view) = make_rt(
            "bokeh.pyramid_moment",
            layout.atlas_w,
            packed_atlas_h,
            cs_rw,
        );
        let (coarse_far_tex, coarse_far_view) =
            make_rt("bokeh.coarse_far", layout.coarse_w, layout.coarse_h, cs_rw);
        let (coarse_near_tex, coarse_near_view) =
            make_rt("bokeh.coarse_near", layout.coarse_w, layout.coarse_h, cs_rw);
        let (out_tex, out_view) =
            make_rt("bokeh.out", w, h, cs_rw | TextureUsages::COPY_SRC);

        let pyramid_l1_l4_bg = dev.create_bind_group(&BindGroupDescriptor {
            label: Some("bokeh.pyramid_l1_l4.bg"),
            layout: &self.pipes.bokeh_pyramid_l1_l4_cs_bgl,
            entries: &[
                BindGroupEntry {
                    binding: 0,
                    resource: BindingResource::TextureView(&self.hdr_view),
                },
                BindGroupEntry {
                    binding: 1,
                    resource: BindingResource::TextureView(&coc_view),
                },
                BindGroupEntry {
                    binding: 2,
                    resource: BindingResource::TextureView(&pyramid_light_view),
                },
                BindGroupEntry {
                    binding: 3,
                    resource: BindingResource::TextureView(&pyramid_moment_view),
                },
                BindGroupEntry {
                    binding: 4,
                    resource: BindingResource::TextureView(&tile_mask_view),
                },
                BindGroupEntry {
                    binding: 5,
                    resource: self.bokeh_far_buf.as_entire_binding(),
                },
            ],
        });

        let pyramid_l5_bg = dev.create_bind_group(&BindGroupDescriptor {
            label: Some("bokeh.pyramid_l5.bg"),
            layout: &self.pipes.bokeh_pyramid_l5_cs_bgl,
            entries: &[
                BindGroupEntry {
                    binding: 0,
                    resource: BindingResource::TextureView(&self.hdr_view),
                },
                BindGroupEntry {
                    binding: 1,
                    resource: BindingResource::TextureView(&coc_view),
                },
                BindGroupEntry {
                    binding: 2,
                    resource: BindingResource::TextureView(&pyramid_light_view),
                },
                BindGroupEntry {
                    binding: 3,
                    resource: BindingResource::TextureView(&pyramid_moment_view),
                },
                BindGroupEntry {
                    binding: 5,
                    resource: self.bokeh_far_buf.as_entire_binding(),
                },
            ],
        });

        let gather_cs_bg = dev.create_bind_group(&BindGroupDescriptor {
            label: Some("bokeh.gather_cs.bg"),
            layout: &self.pipes.bokeh_gather_cs_bgl,
            entries: &[
                BindGroupEntry {
                    binding: 0,
                    resource: BindingResource::TextureView(&pyramid_light_view),
                },
                BindGroupEntry {
                    binding: 1,
                    resource: BindingResource::TextureView(&pyramid_moment_view),
                },
                BindGroupEntry {
                    binding: 2,
                    resource: BindingResource::TextureView(&coarse_far_view),
                },
                BindGroupEntry {
                    binding: 3,
                    resource: BindingResource::TextureView(&coarse_near_view),
                },
                BindGroupEntry {
                    binding: 4,
                    resource: self.bokeh_far_buf.as_entire_binding(),
                },
            ],
        });

        let composite_cs_bg = dev.create_bind_group(&BindGroupDescriptor {
            label: Some("bokeh.composite_cs.bg"),
            layout: &self.pipes.bokeh_composite_cs_bgl,
            entries: &[
                BindGroupEntry {
                    binding: 0,
                    resource: BindingResource::Sampler(&self.pipes.sampler),
                },
                BindGroupEntry {
                    binding: 1,
                    resource: BindingResource::TextureView(&self.hdr_view),
                },
                BindGroupEntry {
                    binding: 2,
                    resource: BindingResource::TextureView(&coc_view),
                },
                BindGroupEntry {
                    binding: 3,
                    resource: BindingResource::TextureView(&pyramid_light_view),
                },
                BindGroupEntry {
                    binding: 4,
                    resource: BindingResource::TextureView(&pyramid_moment_view),
                },
                BindGroupEntry {
                    binding: 5,
                    resource: BindingResource::TextureView(&coarse_far_view),
                },
                BindGroupEntry {
                    binding: 6,
                    resource: BindingResource::TextureView(&coarse_near_view),
                },
                BindGroupEntry {
                    binding: 7,
                    resource: BindingResource::TextureView(&tile_mask_view),
                },
                BindGroupEntry {
                    binding: 8,
                    resource: BindingResource::TextureView(&out_view),
                },
                BindGroupEntry {
                    binding: 9,
                    resource: self.bokeh_far_buf.as_entire_binding(),
                },
            ],
        });

        self.bokeh = Some(BokehTargets {
            w,
            h,
            coarse_w: layout.coarse_w,
            coarse_h: layout.coarse_h,
            l5_w: layout.w[4],
            l5_h: layout.h[4],
            coc_tex,
            coc_view,
            tile_mask_tex,
            tile_mask_view,
            pyramid_light_tex,
            pyramid_light_view,
            pyramid_moment_tex,
            pyramid_moment_view,
            coarse_far_tex,
            coarse_far_view,
            coarse_near_tex,
            coarse_near_view,
            out_tex,
            out_view,
            pyramid_l1_l4_bg,
            pyramid_l5_bg,
            gather_cs_bg,
            composite_cs_bg,
        });
    }

    /// Synchronous convenience render returning tight straight RGBA8 bytes (`out_w * out_h * 4`).
    pub fn render_frame_rgba(
        &mut self,
        stage: &mut Stage,
        t: f64,
        prev_t: Option<f64>,
        frame_idx: u32,
    ) -> Result<Vec<u8>> {
        self.submit_frame_to_slot(0, stage, t, prev_t, frame_idx)?;
        let mut out = Vec::with_capacity((self.out_w as usize) * (self.out_h as usize) * 4);
        self.collect_slot(0, &mut out)?;
        Ok(out)
    }

    /// Renders `stage` and reads back `out_textures[0]` (RGBA8), `hdr_tex` (`Rgba16Float` -> f32),
    /// and (when bokeh ran) `bokeh.coc_tex` (`Rgba16Float` -> f32) in a single GPU submission.
    #[doc(hidden)]
    pub fn render_frame_oracle(
        &mut self,
        stage: &mut Stage,
        t: f64,
        prev_t: Option<f64>,
        frame_idx: u32,
    ) -> Result<GpuFrameOracle> {
        self.flush_all_slots();
        let (mut encoder, _cpu_ms, _t0) = self.encode_frame(0, stage, t, prev_t, frame_idx)?;

        let out_w = self.out_w;
        let out_h = self.out_h;
        let hdr_w = self.hdr_w;
        let hdr_h = self.hdr_h;
        let bokeh_ran = self.last_bokeh_ran;
        let bokeh_bounds = self.last_bokeh_bounds;

        let out_unpadded = out_w * 4;
        let out_padded = align_up(out_unpadded, COPY_BYTES_PER_ROW_ALIGNMENT);
        let out_buf = self.device.create_buffer(&BufferDescriptor {
            label: Some("oracle.out.readback"),
            size: (out_padded as u64) * (out_h as u64),
            usage: BufferUsages::COPY_DST | BufferUsages::MAP_READ,
            mapped_at_creation: false,
        });
        encoder.copy_texture_to_buffer(
            TexelCopyTextureInfo {
                texture: &self.out_textures[0],
                mip_level: 0,
                origin: Origin3d::ZERO,
                aspect: TextureAspect::All,
            },
            TexelCopyBufferInfo {
                buffer: &out_buf,
                layout: TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(out_padded),
                    rows_per_image: Some(out_h),
                },
            },
            Extent3d {
                width: out_w,
                height: out_h,
                depth_or_array_layers: 1,
            },
        );

        let f16_unpadded = hdr_w * 8;
        let f16_padded = align_up(f16_unpadded, COPY_BYTES_PER_ROW_ALIGNMENT);
        let hdr_buf = self.device.create_buffer(&BufferDescriptor {
            label: Some("oracle.hdr.readback"),
            size: (f16_padded as u64) * (hdr_h as u64),
            usage: BufferUsages::COPY_DST | BufferUsages::MAP_READ,
            mapped_at_creation: false,
        });
        encoder.copy_texture_to_buffer(
            TexelCopyTextureInfo {
                texture: &self.hdr_tex,
                mip_level: 0,
                origin: Origin3d::ZERO,
                aspect: TextureAspect::All,
            },
            TexelCopyBufferInfo {
                buffer: &hdr_buf,
                layout: TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(f16_padded),
                    rows_per_image: Some(hdr_h),
                },
            },
            Extent3d {
                width: hdr_w,
                height: hdr_h,
                depth_or_array_layers: 1,
            },
        );

        let coc_buf = if bokeh_ran
            && let Some(b) = self.bokeh.as_ref()
            && b.w == hdr_w
            && b.h == hdr_h
        {
            let buf = self.device.create_buffer(&BufferDescriptor {
                label: Some("oracle.coc.readback"),
                size: (f16_padded as u64) * (hdr_h as u64),
                usage: BufferUsages::COPY_DST | BufferUsages::MAP_READ,
                mapped_at_creation: false,
            });
            encoder.copy_texture_to_buffer(
                TexelCopyTextureInfo {
                    texture: &b.coc_tex,
                    mip_level: 0,
                    origin: Origin3d::ZERO,
                    aspect: TextureAspect::All,
                },
                TexelCopyBufferInfo {
                    buffer: &buf,
                    layout: TexelCopyBufferLayout {
                        offset: 0,
                        bytes_per_row: Some(f16_padded),
                        rows_per_image: Some(hdr_h),
                    },
                },
                Extent3d {
                    width: hdr_w,
                    height: hdr_h,
                    depth_or_array_layers: 1,
                },
            );
            Some(buf)
        } else {
            None
        };

        let sub = self.queue.submit(std::iter::once(encoder.finish()));
        let (tx_out, rx_out) = crossbeam_channel::bounded(1);
        out_buf.slice(..).map_async(MapMode::Read, move |r| {
            let _ = tx_out.send(r);
        });
        let (tx_hdr, rx_hdr) = crossbeam_channel::bounded(1);
        hdr_buf.slice(..).map_async(MapMode::Read, move |r| {
            let _ = tx_hdr.send(r);
        });
        let rx_coc = coc_buf.as_ref().map(|buf| {
            let (tx, rx) = crossbeam_channel::bounded(1);
            buf.slice(..).map_async(MapMode::Read, move |r| {
                let _ = tx.send(r);
            });
            rx
        });

        self.device
            .poll(Maintain::WaitForSubmissionIndex(sub));
        rx_out
            .recv()
            .context("oracle out map recv")?
            .context("oracle out map")?;
        rx_hdr
            .recv()
            .context("oracle hdr map recv")?
            .context("oracle hdr map")?;
        if let Some(rx) = rx_coc {
            rx.recv()
                .context("oracle coc map recv")?
                .context("oracle coc map")?;
        }

        let rgba8 = {
            let mapped = out_buf.slice(..).get_mapped_range();
            let mut out = vec![0_u8; (out_unpadded as usize) * (out_h as usize)];
            for row in 0..(out_h as usize) {
                let src = row * (out_padded as usize);
                let dst = row * (out_unpadded as usize);
                out[dst..dst + (out_unpadded as usize)]
                    .copy_from_slice(&mapped[src..src + (out_unpadded as usize)]);
            }
            out
        };
        out_buf.unmap();

        let unpack_f16 = |buf: &Buffer| -> Vec<[f32; 4]> {
            let mapped = buf.slice(..).get_mapped_range();
            let mut out = Vec::with_capacity((hdr_w as usize) * (hdr_h as usize));
            for row in 0..(hdr_h as usize) {
                let row_off = row * (f16_padded as usize);
                for x in 0..(hdr_w as usize) {
                    let p = row_off + x * 8;
                    let r = f16_to_f32(u16::from_le_bytes([mapped[p], mapped[p + 1]]));
                    let g = f16_to_f32(u16::from_le_bytes([mapped[p + 2], mapped[p + 3]]));
                    let b = f16_to_f32(u16::from_le_bytes([mapped[p + 4], mapped[p + 5]]));
                    let a = f16_to_f32(u16::from_le_bytes([mapped[p + 6], mapped[p + 7]]));
                    out.push([r, g, b, a]);
                }
            }
            out
        };

        let hdr_f32 = unpack_f16(&hdr_buf);
        hdr_buf.unmap();

        let coc_f32 = coc_buf.map(|buf| {
            let v = unpack_f16(&buf);
            buf.unmap();
            v
        });

        Ok(GpuFrameOracle {
            width: out_w,
            height: out_h,
            hdr_width: hdr_w,
            hdr_height: hdr_h,
            rgba8,
            hdr_f32,
            coc_f32,
            bokeh_ran,
            bokeh_bounds,
        })
    }

    /// Renders `stage` at time `t` directly into `out_textures[0]` and submits the command buffer
    /// without staging readback or `MAP_READ` (zero-copy path for VideoToolbox / `IOSurface`).
    pub fn render_to_out_texture(
        &mut self,
        stage: &mut Stage,
        t: f64,
        prev_t_override: Option<f64>,
        frame_idx: u32,
    ) -> Result<(FrameTiming, SubmissionIndex)> {
        self.render_to_out_texture_slot(0, stage, t, prev_t_override, frame_idx)
    }

    /// Renders `stage` at time `t` directly into `out_textures[slot % RING_SLOTS]` and submits
    /// the command buffer without staging readback or `MAP_READ` (overlapped zero-copy path).
    pub fn render_to_out_texture_slot(
        &mut self,
        slot: usize,
        stage: &mut Stage,
        t: f64,
        prev_t_override: Option<f64>,
        frame_idx: u32,
    ) -> Result<(FrameTiming, SubmissionIndex)> {
        let out_slot = slot % RING_SLOTS;
        let (encoder, cpu_raster_ms, t_gpu0) =
            self.encode_frame(out_slot, stage, t, prev_t_override, frame_idx)?;
        let sub_idx = self.queue.submit(std::iter::once(encoder.finish()));
        self.device.poll(Maintain::Poll);
        let gpu_submit_ms = t_gpu0.elapsed().as_secs_f64() * 1000.0;
        Ok((
            FrameTiming {
                cpu_raster_ms,
                gpu_submit_ms,
            },
            sub_idx,
        ))
    }

    /// Submits a full multi-pass render of `stage` at time `t` into async readback `slot_idx`
    /// without blocking for readback completion.
    pub fn submit_frame_to_slot(
        &mut self,
        slot_idx: usize,
        stage: &mut Stage,
        t: f64,
        prev_t_override: Option<f64>,
        frame_idx: u32,
    ) -> Result<FrameTiming> {
        let slot_idx = slot_idx % RING_SLOTS;
        // Ensure this slot isn't still mapped or pending from an older lap.
        if self.readback_slots[slot_idx].submission.is_some()
            || self.readback_slots[slot_idx].rx.is_some()
        {
            let mut discard = Vec::new();
            let _ = self.collect_slot(slot_idx, &mut discard)?;
        }

        let (mut encoder, cpu_raster_ms, t_gpu0) =
            self.encode_frame(slot_idx, stage, t, prev_t_override, frame_idx)?;

        // Copy out_textures[slot_idx] -> staging_buf[slot_idx] for async readback.
        let slot = &mut self.readback_slots[slot_idx];
        encoder.copy_texture_to_buffer(
            TexelCopyTextureInfo {
                texture: &self.out_textures[slot_idx],
                mip_level: 0,
                origin: Origin3d::ZERO,
                aspect: TextureAspect::All,
            },
            TexelCopyBufferInfo {
                buffer: &slot.buf,
                layout: TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(slot.padded_bpr),
                    rows_per_image: Some(slot.height),
                },
            },
            Extent3d {
                width: slot.width,
                height: slot.height,
                depth_or_array_layers: 1,
            },
        );

        let sub_idx = self.queue.submit(std::iter::once(encoder.finish()));
        let (tx, rx) = bounded(1);
        slot.buf.slice(..).map_async(MapMode::Read, move |res| {
            let _ = tx.send(res);
        });
        // Non-blocking kick so Metal begins executing immediately while CPU prepares next frame.
        self.device.poll(Maintain::Poll);
        slot.submission = Some(sub_idx);
        slot.rx = Some(rx);

        let gpu_submit_ms = t_gpu0.elapsed().as_secs_f64() * 1000.0;
        Ok(FrameTiming {
            cpu_raster_ms,
            gpu_submit_ms,
        })
    }

    /// Encodes all render & compute passes for `stage` at time `t` into a command encoder
    /// targeting `self.out_textures[out_slot % RING_SLOTS]`.
    fn encode_frame(
        &mut self,
        out_slot: usize,
        stage: &mut Stage,
        t: f64,
        prev_t_override: Option<f64>,
        frame_idx: u32,
    ) -> Result<(CommandEncoder, f64, Instant)> {

        stage.seek(t);
        self.frame_counter = frame_idx.wrapping_add(1);

        let dt = 1.0 / stage.fps.max(24.0);
        let shutter = stage.camera.shutter_angle.at(t).clamp(0.0, 360.0);
        let shutter_sec = (shutter / 360.0) * dt;
        let prev_t = prev_t_override.unwrap_or_else(|| (t - shutter_sec).max(0.0));
        let vel_scale = if shutter_sec > 0.0 { 1.0_f32 } else { 0.0_f32 };

        let aspect = self.out_w as f32 / self.out_h.max(1) as f32;
        let view = stage.camera.view_matrix(Some(t));
        let proj = stage.camera.projection_matrix(aspect, Some(t));
        let vp = proj.multiply(&view);
        let prev_vp = stage.camera.view_projection_matrix(aspect, Some(prev_t));

        let items = collect_renderables(stage, t, prev_t, &view, false);

        // Determine active Look and HDR target dimensions (PixelLook pre-projected virtual res).
        let (active_look, look_mix, target_w, target_h) = match &stage.look {
            Some(look) => {
                let mix = look.mix_at(t, false).clamp(0.0, 1.0);
                if mix <= 0.001 {
                    (ActiveLookKind::None, 0.0, self.out_w, self.out_h)
                } else {
                    match look {
                        Look::SpatialGlass(_) => {
                            (ActiveLookKind::SpatialGlass, mix, self.out_w, self.out_h)
                        }
                        Look::MacroScreen(_) => {
                            (ActiveLookKind::MacroScreen, mix, self.out_w, self.out_h)
                        }
                        Look::Dither(_) => (ActiveLookKind::Dither, mix, self.out_w, self.out_h),
                        Look::Ascii(_) => (ActiveLookKind::Ascii, mix, self.out_w, self.out_h),
                        Look::Halftone(_) => {
                            (ActiveLookKind::Halftone, mix, self.out_w, self.out_h)
                        }
                        Look::Pixel(p) => {
                            let (tw, th) = if mix >= 0.999 {
                                p.virtual_size(self.out_w, self.out_h)
                            } else {
                                (self.out_w, self.out_h)
                            };
                            (ActiveLookKind::Pixel, mix, tw.max(2), th.max(2))
                        }
                    }
                }
            }
            None => (ActiveLookKind::None, 0.0, self.out_w, self.out_h),
        };
        let is_stylized = matches!(
            active_look,
            ActiveLookKind::Dither
                | ActiveLookKind::Ascii
                | ActiveLookKind::Halftone
                | ActiveLookKind::Pixel
        ) && look_mix > 0.001;

        self.ensure_hdr_target(target_w, target_h);

        // Pass Group 0: parallel CPU rasterization of dirty surfaces & dither-wave faces.
        let t_raster0 = Instant::now();
        let mip_uids = self.upload_dirty_nodes(&items, t);
        let cpu_raster_ms = t_raster0.elapsed().as_secs_f64() * 1000.0;

        let t_gpu0 = Instant::now();
        let mut encoder = self
            .device
            .create_command_encoder(&CommandEncoderDescriptor {
                label: Some("bebou-stage3d-frame"),
            });

        // Encode 6-level linear premultiplied mipmap pyramids for newly uploaded surfaces.
        for uid in &mip_uids {
            if let Some(cache) = self.node_cache.get(uid) {
                encode_mip_chain(&mut encoder, &self.pipes, cache);
            }
        }

        // Split stylized stage items vs unshaded `stylize: false` StandardQuad overlay items.
        // Special GPU nodes (LiquidGlass, DitherWave, LightRibbon) remain in `stage_indices`
        // so setting `stylize: false` on them never silently drops them in the sRGB overlay pass.
        let stage_indices: Vec<usize> = items
            .iter()
            .enumerate()
            .filter(|(_, it)| {
                !is_stylized || it.stylize || it.kind != SpecialGpuKind::StandardQuad
            })
            .map(|(i, _)| i)
            .collect();
        let overlay_indices: Vec<usize> = if is_stylized {
            items
                .iter()
                .enumerate()
                .filter(|(_, it)| !it.stylize && it.kind == SpecialGpuKind::StandardQuad)
                .map(|(i, _)| i)
                .collect()
        } else {
            Vec::new()
        };

        // Pass Group 1: Linear HDR stage pass.
        let bg_srgb = stage.background.at(t);
        let bg_lin = [
            srgb_to_linear(bg_srgb.r),
            srgb_to_linear(bg_srgb.g),
            srgb_to_linear(bg_srgb.b),
        ];

        let focus_dist = stage.camera.effective_focus_distance(Some(t));
        let aperture = stage.camera.aperture.at(t).max(0.0) as f32;
        let near_plane = stage.camera.near().max(0.1);
        let cam_pos = Vec3::new(
            stage.camera.x.at(t) as f32,
            stage.camera.y.at(t) as f32,
            stage.camera.z.at(t) as f32,
        );
        let inv_vp = vp.invert();
        let viewport_aspect = target_w as f32 / target_h.max(1) as f32;

        // Pre-write uniform buffers for all stage items, floor, and overlays before encoding passes.
        // Because each node owns its own uniform buffer, writes never alias within the frame.
        let has_floor = stage.floor.is_some();
        if let Some(floor_opts) = &stage.floor {
            write_floor_uniforms(
                &self.queue,
                &self.floor_buf,
                floor_opts,
                &items,
                &stage_indices,
                &vp,
                bg_lin,
                cam_pos,
                t,
            );
        }

        // Write uniforms for LightRibbon, DitherWave, StandardQuad, and LiquidGlass.
        let mut glass_nodes_needing_refract = false;
        for &idx in &stage_indices {
            let item = &items[idx];
            match item.kind {
                SpecialGpuKind::LightRibbon => {
                    if let Some(rc) = self.ribbon_cache.get(&item.uid) {
                        let mvp = vp.multiply(&item.world_matrix);
                        let em_gain = 1.0 + item.emissive + item.bloom_boost * 0.85;
                        if let Some(data) = item.node.content().pack_light_ribbon(
                            &item.node,
                            &mvp,
                            item.world_opacity,
                            em_gain,
                            t,
                            frame_idx,
                            false,
                        ) {
                            self.queue.write_buffer(
                                &rc.uniform_buf,
                                0,
                                bytemuck::cast_slice(&data),
                            );
                        }
                    }
                }
                SpecialGpuKind::DitherWave => {
                    if let Some(dw) = self.dither_cache.get(&item.uid) {
                        let mvp = vp.multiply(&item.world_matrix);
                        let em_gain = 1.0 + item.emissive + item.bloom_boost * 0.85;
                        if let Some(data) = item.node.content().pack_dither_wave(
                            &item.node,
                            &mvp,
                            item.world_opacity,
                            em_gain,
                            t,
                            frame_idx,
                            false,
                        ) {
                            self.queue.write_buffer(
                                &dw.uniform_buf,
                                0,
                                bytemuck::cast_slice(&data),
                            );
                        }
                    }
                }
                SpecialGpuKind::LiquidGlass => {
                    glass_nodes_needing_refract = true;
                }
                SpecialGpuKind::StandardQuad => {
                    if let Some(cache) = self.node_cache.get(&item.uid) {
                        write_quad_uniforms(
                            &self.queue,
                            &cache.uniform_buf,
                            item,
                            cache.tex_w,
                            cache.tex_h,
                            cache.mip_levels,
                            &vp,
                            &prev_vp,
                            &view,
                            focus_dist,
                            aperture,
                            frame_idx,
                            target_w,
                            target_h,
                            near_plane,
                            vel_scale,
                        );
                    }
                }
                SpecialGpuKind::Group => {}
            }
        }

        for &idx in &overlay_indices {
            let item = &items[idx];
            if item.kind == SpecialGpuKind::StandardQuad
                && let Some(cache) = self.node_cache.get(&item.uid)
            {
                write_quad_uniforms(
                    &self.queue,
                    &cache.uniform_buf,
                    item,
                    cache.tex_w,
                    cache.tex_h,
                    cache.mip_levels,
                    &vp,
                    &prev_vp,
                    &view,
                    focus_dist,
                    aperture,
                    frame_idx,
                    self.out_w,
                    self.out_h,
                    near_plane,
                    vel_scale,
                );
            }
        }

        // Ensure refract target & LiquidGlass bind groups exist before borrowing encoder passes.
        if glass_nodes_needing_refract {
            self.ensure_refract_target(target_w, target_h);
            let refract_view = self.refract_view.as_ref().unwrap();
            let refract_gen = self.refract_gen;
            for &idx in &stage_indices {
                let item = &items[idx];
                if item.kind != SpecialGpuKind::LiquidGlass {
                    continue;
                }
                if let Some(cache) = self.node_cache.get_mut(&item.uid) {
                    let glass_buf = cache.glass_uniform_buf.get_or_insert_with(|| {
                        make_uniform_buf(&self.device, "liquid_glass.u", GLASS_UNIFORM_BYTES)
                    });
                    if cache.glass_bg.is_none() || cache.glass_refract_gen != refract_gen {
                        cache.glass_bg = Some(self.device.create_bind_group(&BindGroupDescriptor {
                            label: Some("liquid_glass.bg"),
                            layout: &self.pipes.liquid_glass_bgl,
                            entries: &[
                                BindGroupEntry {
                                    binding: 0,
                                    resource: BindingResource::Sampler(&self.pipes.sampler),
                                },
                                BindGroupEntry {
                                    binding: 1,
                                    resource: BindingResource::TextureView(refract_view),
                                },
                                BindGroupEntry {
                                    binding: 2,
                                    resource: BindingResource::TextureView(&cache.mip_view),
                                },
                                BindGroupEntry {
                                    binding: 3,
                                    resource: glass_buf.as_entire_binding(),
                                },
                            ],
                        }));
                        cache.glass_refract_gen = refract_gen;
                    }
                    if cache.glass_coc_bg.is_none() {
                        cache.glass_coc_bg =
                            Some(self.device.create_bind_group(&BindGroupDescriptor {
                                label: Some("liquid_glass.coc.bg"),
                                layout: &self.pipes.bokeh_coc_glass_bgl,
                                entries: &[
                                    BindGroupEntry {
                                        binding: 0,
                                        resource: glass_buf.as_entire_binding(),
                                    },
                                    BindGroupEntry {
                                        binding: 1,
                                        resource: self.bokeh_far_buf.as_entire_binding(),
                                    },
                                ],
                            }));
                    }
                    let inv_model = item.world_matrix.invert();
                    let em_gain = 1.0 + item.emissive + item.bloom_boost * 0.85;
                    if let Some(mut data) = item.node.content().pack_liquid_glass(
                        &item.node,
                        &inv_vp,
                        &vp,
                        &inv_model,
                        &item.world_matrix,
                        cam_pos,
                        viewport_aspect,
                        t,
                        frame_idx,
                        false,
                    ) {
                        let _ = em_gain; // NodeContent::pack_liquid_glass embeds node emissive/gain.
                        // Inherit parent Group3D world opacity.
                        data[61] = item.world_opacity;
                        self.queue
                            .write_buffer(glass_buf, 0, bytemuck::cast_slice(&data));
                    }
                }
            }
        }

        // Encode Pass Group 1 (splitting render pass around LiquidGlass refraction copies).
        {
            let mut load_op = LoadOp::Clear(WgpuColor {
                r: bg_lin[0] as f64,
                g: bg_lin[1] as f64,
                b: bg_lin[2] as f64,
                a: 1.0,
            });
            let mut pass = begin_hdr_pass(&mut encoder, &self.hdr_view, load_op);
            let mut quad_bound = false;

            if has_floor {
                pass.set_pipeline(&self.pipes.floor);
                pass.set_bind_group(0, &self.floor_bg, &[]);
                pass.draw(0..6, 0..1);
            }

            for &idx in &stage_indices {
                let item = &items[idx];
                match item.kind {
                    SpecialGpuKind::LightRibbon => {
                        if let Some(rc) = self.ribbon_cache.get(&item.uid) {
                            pass.set_pipeline(&self.pipes.light_ribbon);
                            pass.set_bind_group(0, &rc.bind_group, &[]);
                            pass.draw(0..6, 0..1);
                            quad_bound = false;
                        }
                    }
                    SpecialGpuKind::DitherWave => {
                        if let Some(dw) = self.dither_cache.get(&item.uid) {
                            pass.set_pipeline(&self.pipes.dither_wave);
                            pass.set_bind_group(0, &dw.bind_group, &[]);
                            pass.draw(0..6, 0..1);
                            quad_bound = false;
                        }
                    }
                    SpecialGpuKind::LiquidGlass => {
                        if let Some(cache) = self.node_cache.get(&item.uid)
                            && let Some(glass_bg) = &cache.glass_bg
                            && let Some(refract_tex) = &self.refract_tex
                        {
                            let half_d =
                                item.node.content().liquid_glass_depth(t, false).max(0.0) * 0.5;
                            let Some((sx, sy, sw, sh)) =
                                compute_glass_scissor_rect(item, &vp, half_d, target_w, target_h)
                            else {
                                continue;
                            };
                            drop(pass);
                            encoder.copy_texture_to_texture(
                                TexelCopyTextureInfo {
                                    texture: &self.hdr_tex,
                                    mip_level: 0,
                                    origin: Origin3d::ZERO,
                                    aspect: TextureAspect::All,
                                },
                                TexelCopyTextureInfo {
                                    texture: refract_tex,
                                    mip_level: 0,
                                    origin: Origin3d::ZERO,
                                    aspect: TextureAspect::All,
                                },
                                Extent3d {
                                    width: target_w,
                                    height: target_h,
                                    depth_or_array_layers: 1,
                                },
                            );
                            load_op = LoadOp::Load;
                            pass = begin_hdr_pass(&mut encoder, &self.hdr_view, load_op);
                            pass.set_pipeline(&self.pipes.liquid_glass);
                            pass.set_bind_group(0, glass_bg, &[]);
                            pass.set_scissor_rect(sx, sy, sw, sh);
                            pass.draw(0..3, 0..1);
                            pass.set_scissor_rect(0, 0, target_w, target_h);
                            quad_bound = false;
                        }
                    }
                    SpecialGpuKind::StandardQuad => {
                        if let Some(cache) = self.node_cache.get(&item.uid) {
                            if !quad_bound {
                                pass.set_pipeline(&self.pipes.quad);
                                quad_bound = true;
                            }
                            pass.set_bind_group(0, &cache.quad_bg, &[]);
                            pass.draw(0..6, 0..1);
                        }
                    }
                    SpecialGpuKind::Group => {}
                }
            }
            drop(pass);
        }

        // Pass Group 2: Analytical Multi-Scale Cell-Pyramid Bokeh with exact depth bounds
        // and 16x16 tile occupancy mask for zero-approximation pass & gather culling.
        self.last_bokeh_ran = false;
        self.last_bokeh_bounds = (0.0, 0.0);
        if aperture > 0.001 {
            let effective_bokeh = stage.camera.effective_bokeh(Some(t));
            let resolved_bokeh = effective_bokeh.resolved();
            let (max_near_coc, max_far_coc) = compute_active_coc_bounds(
                &items,
                &stage_indices,
                &view,
                focus_dist,
                aperture,
                near_plane,
                resolved_bokeh.scale,
                resolved_bokeh.max_radius,
                target_h,
                t,
            );
            self.last_bokeh_bounds = (max_near_coc, max_far_coc);
            let run_near = max_near_coc > 0.75;
            let run_far = max_far_coc > 0.75;
            let run_coarse = max_near_coc >= 17.0 || max_far_coc >= 17.0;

            if run_near || run_far {
                self.last_bokeh_ran = true;
                self.ensure_bokeh_targets(target_w, target_h);
                let u_far = pack_bokeh_uniforms_with_bounds(
                    &effective_bokeh,
                    target_w,
                    target_h,
                    frame_idx,
                    1.0,
                    max_near_coc,
                    max_far_coc,
                )
                .with_scene_context(bg_lin, focus_dist, aperture, near_plane);
                let u_near = pack_bokeh_uniforms_with_bounds(
                    &effective_bokeh,
                    target_w,
                    target_h,
                    frame_idx,
                    0.0,
                    max_near_coc,
                    max_far_coc,
                )
                .with_scene_context(bg_lin, focus_dist, aperture, near_plane);
                self.queue
                    .write_buffer(&self.bokeh_far_buf, 0, bytemuck::bytes_of(&u_far));
                self.queue
                    .write_buffer(&self.bokeh_near_buf, 0, bytemuck::bytes_of(&u_near));

                let b = self.bokeh.as_ref().unwrap();
                // 2a: CoC pass (StandardQuad + LiquidGlass + DitherWave in exact painter's order)
                {
                    let mut coc_pass = encoder.begin_render_pass(&RenderPassDescriptor {
                        label: Some("bokeh.coc"),
                        color_attachments: &[Some(RenderPassColorAttachment {
                            view: &b.coc_view,
                            resolve_target: None,
                            ops: Operations {
                                load: LoadOp::Clear(WgpuColor {
                                    r: 0.0,
                                    g: 16000.0,
                                    b: 0.0,
                                    a: 0.0,
                                }),
                                store: StoreOp::Store,
                            },
                        })],
                        depth_stencil_attachment: None,
                        timestamp_writes: None,
                        occlusion_query_set: None,
                    });
                    let mut active_coc_pipe: u8 = 0; // 1=quad, 2=glass, 3=dither_wave
                    for &idx in &stage_indices {
                        let item = &items[idx];
                        match item.kind {
                            SpecialGpuKind::StandardQuad => {
                                if let Some(cache) = self.node_cache.get(&item.uid) {
                                    if active_coc_pipe != 1 {
                                        coc_pass.set_pipeline(&self.pipes.bokeh_coc);
                                        coc_pass.set_scissor_rect(0, 0, target_w, target_h);
                                        active_coc_pipe = 1;
                                    }
                                    coc_pass.set_bind_group(0, &cache.coc_bg, &[]);
                                    coc_pass.draw(0..6, 0..1);
                                }
                            }
                            SpecialGpuKind::LiquidGlass => {
                                if let Some(cache) = self.node_cache.get(&item.uid)
                                    && let Some(glass_coc_bg) = &cache.glass_coc_bg
                                {
                                    let half_d = item
                                        .node
                                        .content()
                                        .liquid_glass_depth(t, false)
                                        .max(0.0)
                                        * 0.5;
                                    let Some((sx, sy, sw, sh)) = compute_glass_scissor_rect(
                                        item, &vp, half_d, target_w, target_h,
                                    ) else {
                                        continue;
                                    };
                                    if active_coc_pipe != 2 {
                                        coc_pass.set_pipeline(&self.pipes.bokeh_coc_glass);
                                        active_coc_pipe = 2;
                                    }
                                    coc_pass.set_scissor_rect(sx, sy, sw, sh);
                                    coc_pass.set_bind_group(0, glass_coc_bg, &[]);
                                    coc_pass.draw(0..3, 0..1);
                                }
                            }
                            SpecialGpuKind::DitherWave => {
                                if let Some(dw) = self.dither_cache.get(&item.uid) {
                                    if active_coc_pipe != 3 {
                                        coc_pass.set_pipeline(&self.pipes.bokeh_coc_dither_wave);
                                        coc_pass.set_scissor_rect(0, 0, target_w, target_h);
                                        active_coc_pipe = 3;
                                    }
                                    coc_pass.set_bind_group(0, &dw.coc_bg, &[]);
                                    coc_pass.draw(0..6, 0..1);
                                }
                            }
                            SpecialGpuKind::LightRibbon | SpecialGpuKind::Group => {}
                        }
                    }
                }

                // 2b: Unified threadgroup shared-memory compute pyramid (L1..L4 + 16x16 tile mask)
                // plus conditional L5 dispatch when blur radii reach >= 68 px.
                let run_l5 = max_near_coc >= 68.0 || max_far_coc >= 68.0;
                {
                    let mut pyr_pass = encoder.begin_compute_pass(&ComputePassDescriptor {
                        label: Some("bokeh.pyramid.cs"),
                        timestamp_writes: None,
                    });
                    pyr_pass.set_pipeline(&self.pipes.bokeh_pyramid_l1_l4_cs);
                    pyr_pass.set_bind_group(0, &b.pyramid_l1_l4_bg, &[]);
                    pyr_pass.dispatch_workgroups(target_w.div_ceil(16), target_h.div_ceil(16), 1);

                    if run_l5 {
                        pyr_pass.set_pipeline(&self.pipes.bokeh_pyramid_l5_cs);
                        pyr_pass.set_bind_group(0, &b.pyramid_l5_bg, &[]);
                        pyr_pass.dispatch_workgroups(b.l5_w.div_ceil(8), b.l5_h.div_ceil(8), 1);
                    }
                }
                // 2c: Coarse gather L3..L5 with cooperatively loaded SRAM cell windows
                if run_coarse {
                    let mut gather_pass = encoder.begin_compute_pass(&ComputePassDescriptor {
                        label: Some("bokeh.gather.cs"),
                        timestamp_writes: None,
                    });
                    gather_pass.set_pipeline(&self.pipes.bokeh_gather_cs);
                    gather_pass.set_bind_group(0, &b.gather_cs_bg, &[]);
                    gather_pass.dispatch_workgroups(
                        b.coarse_w.div_ceil(8),
                        b.coarse_h.div_ceil(8),
                        1,
                    );
                }
                // 2d: Full-res compute composite with workgroup-uniform tile culling & SRAM L0/L1/L2
                {
                    let mut comp_pass = encoder.begin_compute_pass(&ComputePassDescriptor {
                        label: Some("bokeh.composite.cs"),
                        timestamp_writes: None,
                    });
                    comp_pass.set_pipeline(&self.pipes.bokeh_composite_cs);
                    comp_pass.set_bind_group(0, &b.composite_cs_bg, &[]);
                    comp_pass.dispatch_workgroups(target_w.div_ceil(8), target_h.div_ceil(8), 1);
                }
                encoder.copy_texture_to_texture(
                    TexelCopyTextureInfo {
                        texture: &b.out_tex,
                        mip_level: 0,
                        origin: Origin3d::ZERO,
                        aspect: TextureAspect::All,
                    },
                    TexelCopyTextureInfo {
                        texture: &self.hdr_tex,
                        mip_level: 0,
                        origin: Origin3d::ZERO,
                        aspect: TextureAspect::All,
                    },
                    Extent3d {
                        width: target_w,
                        height: target_h,
                        depth_or_array_layers: 1,
                    },
                );
            }
        }

        // Pass Group 3 + 4: Post-process Look (or AgX/ACES tonemap) + unshaded overlay quads -> out_textures[out_slot] (Rgba8Unorm).
        let out_view = &self.out_views[out_slot % RING_SLOTS];
        {
            let mut out_pass = encoder.begin_render_pass(&RenderPassDescriptor {
                label: Some("bebou-out-pass"),
                color_attachments: &[Some(RenderPassColorAttachment {
                    view: out_view,
                    resolve_target: None,
                    ops: Operations {
                        load: LoadOp::Clear(WgpuColor {
                            r: 0.0,
                            g: 0.0,
                            b: 0.0,
                            a: 1.0,
                        }),
                        store: StoreOp::Store,
                    },
                })],
                depth_stencil_attachment: None,
                timestamp_writes: None,
                occlusion_query_set: None,
            });

            match (active_look, &stage.look) {
                (ActiveLookKind::SpatialGlass, Some(Look::SpatialGlass(l))) => {
                    let u = l.pack(t, false, frame_idx, stage.tone_map);
                    self.queue
                        .write_buffer(&self.look_spatial_glass_buf, 0, bytemuck::bytes_of(&u));
                    out_pass.set_pipeline(&self.pipes.look_spatial_glass);
                    out_pass.set_bind_group(0, &self.look_spatial_glass_bg, &[]);
                }
                (ActiveLookKind::MacroScreen, Some(Look::MacroScreen(l))) => {
                    let u = l.pack(self.out_w, self.out_h, t, false, frame_idx, stage.tone_map);
                    self.queue
                        .write_buffer(&self.look_macro_screen_buf, 0, bytemuck::bytes_of(&u));
                    out_pass.set_pipeline(&self.pipes.look_macro_screen);
                    out_pass.set_bind_group(0, &self.look_macro_screen_bg, &[]);
                }
                (ActiveLookKind::Dither, Some(Look::Dither(l))) => {
                    let u = l.pack(self.out_w, self.out_h, t, false, frame_idx);
                    self.queue
                        .write_buffer(&self.look_dither_buf, 0, bytemuck::bytes_of(&u));
                    out_pass.set_pipeline(&self.pipes.look_dither);
                    out_pass.set_bind_group(0, &self.look_dither_bg, &[]);
                }
                (ActiveLookKind::Ascii, Some(Look::Ascii(l))) => {
                    let u = l.pack(self.out_w, self.out_h, t, false, frame_idx);
                    self.queue
                        .write_buffer(&self.look_ascii_buf, 0, bytemuck::bytes_of(&u));
                    out_pass.set_pipeline(&self.pipes.look_ascii);
                    out_pass.set_bind_group(0, &self.look_ascii_bg, &[]);
                }
                (ActiveLookKind::Halftone, Some(Look::Halftone(l))) => {
                    let u = l.pack(self.out_w, self.out_h, t, false, frame_idx);
                    self.queue
                        .write_buffer(&self.look_halftone_buf, 0, bytemuck::bytes_of(&u));
                    out_pass.set_pipeline(&self.pipes.look_halftone);
                    out_pass.set_bind_group(0, &self.look_halftone_bg, &[]);
                }
                (ActiveLookKind::Pixel, Some(Look::Pixel(l))) => {
                    let u = l.pack(self.out_w, self.out_h, t, false, frame_idx);
                    self.queue
                        .write_buffer(&self.look_pixel_buf, 0, bytemuck::bytes_of(&u));
                    out_pass.set_pipeline(&self.pipes.look_pixel);
                    out_pass.set_bind_group(0, &self.look_pixel_bg, &[]);
                }
                _ => {
                    let tone: [f32; 4] = [stage.tone_map.as_f32(), frame_idx as f32, 0.0, 0.0];
                    self.queue
                        .write_buffer(&self.tone_buf, 0, bytemuck::cast_slice(&tone));
                    out_pass.set_pipeline(&self.pipes.tone);
                    out_pass.set_bind_group(0, &self.tone_bg, &[]);
                }
            }
            out_pass.draw(0..3, 0..1);

            if !overlay_indices.is_empty() {
                out_pass.set_pipeline(&self.pipes.swap_quad);
                for &idx in &overlay_indices {
                    let item = &items[idx];
                    if item.kind != SpecialGpuKind::StandardQuad {
                        continue;
                    }
                    if let Some(cache) = self.node_cache.get(&item.uid) {
                        out_pass.set_bind_group(0, &cache.swap_quad_bg, &[]);
                        out_pass.draw(0..6, 0..1);
                    }
                }
            }
        }

        Ok((encoder, cpu_raster_ms, t_gpu0))
    }

    /// Waits for `slot_idx` to finish GPU execution & mapping, copies unpadded RGBA8 rows
    /// into `out_buf`, unmaps the staging buffer, and returns the wait duration in ms.
    pub fn collect_slot(&mut self, slot_idx: usize, out_buf: &mut Vec<u8>) -> Result<f64> {
        let slot_idx = slot_idx % RING_SLOTS;
        let slot = &mut self.readback_slots[slot_idx];
        let Some(rx) = slot.rx.take() else {
            return Ok(0.0);
        };
        let t0 = Instant::now();
        if let Some(sub_idx) = slot.submission.take() {
            self.device
                .poll(Maintain::WaitForSubmissionIndex(sub_idx));
        }
        // Fallback wait if callback hasn't fired yet on a busy GPU queue.
        let map_res = match rx.try_recv() {
            Ok(res) => res,
            Err(_) => {
                self.device.poll(Maintain::Wait);
                rx.recv()
                    .context("GPU readback channel closed unexpectedly")?
            }
        };
        map_res.context("Failed to map GPU staging buffer for readback")?;

        let unpadded = slot.unpadded_bpr as usize;
        let padded = slot.padded_bpr as usize;
        let h = slot.height as usize;
        let total = unpadded * h;
        out_buf.resize(total, 0);

        {
            let mapped = slot.buf.slice(..).get_mapped_range();
            if padded == unpadded {
                out_buf.copy_from_slice(&mapped[..total]);
            } else {
                for row in 0..h {
                    let src_off = row * padded;
                    let dst_off = row * unpadded;
                    out_buf[dst_off..dst_off + unpadded]
                        .copy_from_slice(&mapped[src_off..src_off + unpadded]);
                }
            }
        }
        slot.buf.unmap();
        Ok(t0.elapsed().as_secs_f64() * 1000.0)
    }

    /// Parallelizes dirty CPU surface rasterization via `rayon`, uploads straight RGBA8 to GPU,
    /// and returns the UIDs requiring mipmap regeneration.
    fn upload_dirty_nodes(&mut self, items: &[FlattenedNode], t: f64) -> Vec<u64> {
        let mut surface_jobs: Vec<SurfaceRasterJob> = Vec::new();
        let mut dither_jobs: Vec<DitherRasterJob> = Vec::new();
        let mut seen_uids: FxHashSet<u64> = FxHashSet::default();

        for item in items {
            if !seen_uids.insert(item.uid) {
                continue;
            }
            match item.kind {
                SpecialGpuKind::LightRibbon => {
                    self.ensure_ribbon_cache(item.uid);
                }
                SpecialGpuKind::DitherWave => {
                    let content = item.node.content();
                    let (bh, ah) = match content.dither_face_hashes(&item.node, t, false) {
                        Some((b, a)) => (Some(b), Some(a)),
                        None => (None, None),
                    };
                    let node_dpr = item.dpr.clamp(1.0, 4.0);
                    let tex_w = (item.width * node_dpr)
                        .round()
                        .clamp(2.0, self.max_texture_dim as f32) as u32;
                    let tex_h = (item.height * node_dpr)
                        .round()
                        .clamp(2.0, self.max_texture_dim as f32) as u32;
                    let existing = self.dither_cache.get(&item.uid);
                    let before_dirty = match (existing, bh) {
                        (Some(c), Some(h))
                            if c.before_hash == Some(h)
                                && c.before_w == tex_w
                                && c.before_h == tex_h =>
                        {
                            false
                        }
                        _ => true,
                    };
                    let after_dirty = match (existing, ah) {
                        (Some(c), Some(h))
                            if c.after_hash == Some(h)
                                && c.after_w == tex_w
                                && c.after_h == tex_h =>
                        {
                            false
                        }
                        _ => true,
                    };
                    if before_dirty {
                        dither_jobs.push(DitherRasterJob {
                            uid: item.uid,
                            node: item.node.clone(),
                            is_after: false,
                            width: item.width,
                            height: item.height,
                            tex_w,
                            hash: bh,
                        });
                    }
                    if after_dirty {
                        dither_jobs.push(DitherRasterJob {
                            uid: item.uid,
                            node: item.node.clone(),
                            is_after: true,
                            width: item.width,
                            height: item.height,
                            tex_w,
                            hash: ah,
                        });
                    }
                }
                SpecialGpuKind::StandardQuad | SpecialGpuKind::LiquidGlass => {
                    let content = item.node.content();
                    let hash = content.dirty_hash(&item.node, t, false);
                    let surf_w = item.surf_w();
                    let surf_h = item.surf_h();
                    let node_dpr = item.dpr.clamp(1.0, 4.0);
                    let max_dim = self.max_texture_dim as f32;
                    let eff_dpr = node_dpr
                        .min(max_dim / surf_w.max(1.0))
                        .min(max_dim / surf_h.max(1.0))
                        .max(0.25);
                    let tex_w = (surf_w * eff_dpr).round().clamp(2.0, max_dim) as u32;
                    let tex_h = (surf_h * eff_dpr).round().clamp(2.0, max_dim) as u32;

                    let cache_hit = match (self.node_cache.get(&item.uid), hash) {
                        (Some(c), Some(h))
                            if c.hash == Some(h) && c.tex_w == tex_w && c.tex_h == tex_h =>
                        {
                            true
                        }
                        _ => false,
                    };
                    if !cache_hit {
                        // Prefer direct straight-RGBA upload when node supplies pixels (e.g. VideoPlate).
                        surface_jobs.push(SurfaceRasterJob {
                            uid: item.uid,
                            node: item.node.clone(),
                            width: surf_w,
                            height: surf_h,
                            tex_w,
                            hash,
                            is_direct: item.bleed.is_zero(),
                        });
                    }
                }
                SpecialGpuKind::Group => {}
            }
        }

        // Execute all dirty rasterizations in parallel across CPU cores via rayon.
        let surface_results: Vec<SurfaceRasterResult> = surface_jobs
            .into_par_iter()
            .map(|job| {
                if job.is_direct
                    && let Some((dw, dh, bytes)) = job.node.content().direct_rgba(&job.node, t, false)
                    && dw >= 2
                    && dh >= 2
                    && bytes.len() >= (dw as usize) * (dh as usize) * 4
                {
                    let cw = dw.min(self.max_texture_dim);
                    let ch = dh.min(self.max_texture_dim);
                    if cw == dw && ch == dh {
                        return SurfaceRasterResult {
                            uid: job.uid,
                            tex_w: dw,
                            tex_h: dh,
                            hash: job.hash,
                            rgba: bytes,
                        };
                    }
                }
                let eff_dpr = (job.tex_w as f32 / job.width.max(1.0)).max(0.25);
                let mut canvas = Canvas2D::new(job.width, job.height, eff_dpr);
                job.node
                    .content()
                    .render_surface(&job.node, &mut canvas, t, false);
                let cw = canvas.pixel_width();
                let ch = canvas.pixel_height();
                let rw = cw.max(2);
                let rh = ch.max(2);
                let rgba = if rw == cw && rh == ch {
                    canvas.into_straight_rgba()
                } else {
                    // Pad 1px thin surfaces (e.g. horizontal/vertical dividers) instead of blanking them.
                    let src = canvas.into_straight_rgba();
                    let mut dst = vec![0_u8; (rw as usize) * (rh as usize) * 4];
                    for y in 0..(ch as usize) {
                        let s_off = y * (cw as usize) * 4;
                        let d_off = y * (rw as usize) * 4;
                        dst[d_off..d_off + (cw as usize) * 4]
                            .copy_from_slice(&src[s_off..s_off + (cw as usize) * 4]);
                    }
                    dst
                };
                SurfaceRasterResult {
                    uid: job.uid,
                    tex_w: rw,
                    tex_h: rh,
                    hash: job.hash,
                    rgba,
                }
            })
            .collect();

        let dither_results: Vec<DitherRasterResult> = dither_jobs
            .into_par_iter()
            .map(|job| {
                let eff_dpr = (job.tex_w as f32 / job.width.max(1.0)).max(0.25);
                let mut canvas = Canvas2D::new(job.width, job.height, eff_dpr);
                job.node
                    .content()
                    .render_dither_face(&job.node, job.is_after, &mut canvas, t, false);
                let rw = canvas.pixel_width().max(2);
                let rh = canvas.pixel_height().max(2);
                let rgba = if rw == canvas.pixel_width() && rh == canvas.pixel_height() {
                    canvas.into_straight_rgba()
                } else {
                    vec![0_u8; (rw as usize) * (rh as usize) * 4]
                };
                DitherRasterResult {
                    uid: job.uid,
                    is_after: job.is_after,
                    tex_w: rw,
                    tex_h: rh,
                    hash: job.hash,
                    rgba,
                }
            })
            .collect();

        // Sequential GPU uploads.
        let mut mip_uids = Vec::with_capacity(surface_results.len());
        for res in surface_results {
            self.ensure_node_cache_entry(res.uid, res.tex_w, res.tex_h);
            let entry = self.node_cache.get_mut(&res.uid).unwrap();
            entry.hash = res.hash;
            upload_rgba8(&self.queue, &entry.rgba_tex, res.tex_w, res.tex_h, &res.rgba);
            mip_uids.push(res.uid);
        }

        for res in dither_results {
            self.upload_dither_face(
                res.uid,
                res.is_after,
                res.tex_w,
                res.tex_h,
                res.hash,
                &res.rgba,
            );
        }

        mip_uids
    }

    fn ensure_ribbon_cache(&mut self, uid: u64) {
        if self.ribbon_cache.contains_key(&uid) {
            return;
        }
        let uniform_buf =
            make_uniform_buf(&self.device, "light_ribbon.u", LIGHT_RIBBON_UNIFORM_BYTES);
        let bind_group = self.device.create_bind_group(&BindGroupDescriptor {
            label: Some("light_ribbon.bg"),
            layout: &self.pipes.light_ribbon_bgl,
            entries: &[BindGroupEntry {
                binding: 0,
                resource: uniform_buf.as_entire_binding(),
            }],
        });
        self.ribbon_cache.insert(
            uid,
            LightRibbonGpuCacheEntry {
                uniform_buf,
                bind_group,
            },
        );
    }

    fn ensure_node_cache_entry(&mut self, uid: u64, tex_w: u32, tex_h: u32) {
        if let Some(existing) = self.node_cache.get(&uid)
            && existing.tex_w == tex_w
            && existing.tex_h == tex_h
        {
            return;
        }
        let old = self.node_cache.remove(&uid);
        let uniform_buf = old
            .as_ref()
            .map(|o| o.uniform_buf.clone())
            .unwrap_or_else(|| make_uniform_buf(&self.device, "quad.u", QUAD_UNIFORM_BYTES));
        let glass_uniform_buf = old.and_then(|o| o.glass_uniform_buf);

        let dev = &self.device;
        let rgba_tex = dev.create_texture(&TextureDescriptor {
            label: Some("node.rgba"),
            size: Extent3d {
                width: tex_w,
                height: tex_h,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: TextureDimension::D2,
            format: OUT_FORMAT,
            usage: TextureUsages::TEXTURE_BINDING
                | TextureUsages::COPY_DST
                | TextureUsages::RENDER_ATTACHMENT,
            view_formats: &[],
        });
        let rgba_view = rgba_tex.create_view(&TextureViewDescriptor::default());

        let mip_levels = calc_mip_levels(tex_w, tex_h);
        let mip_tex = dev.create_texture(&TextureDescriptor {
            label: Some("node.mip"),
            size: Extent3d {
                width: tex_w,
                height: tex_h,
                depth_or_array_layers: 1,
            },
            mip_level_count: mip_levels,
            sample_count: 1,
            dimension: TextureDimension::D2,
            format: STAGE_FORMAT,
            usage: TextureUsages::TEXTURE_BINDING | TextureUsages::RENDER_ATTACHMENT,
            view_formats: &[],
        });
        let mip_view = mip_tex.create_view(&TextureViewDescriptor::default());
        let mip_level_views: Vec<TextureView> = (0..mip_levels)
            .map(|lvl| {
                mip_tex.create_view(&TextureViewDescriptor {
                    base_mip_level: lvl,
                    mip_level_count: Some(1),
                    ..Default::default()
                })
            })
            .collect();

        let convert_bg = dev.create_bind_group(&BindGroupDescriptor {
            label: Some("node.convert.bg"),
            layout: &self.pipes.convert_bgl,
            entries: &[
                BindGroupEntry {
                    binding: 0,
                    resource: BindingResource::Sampler(&self.pipes.sampler),
                },
                BindGroupEntry {
                    binding: 1,
                    resource: BindingResource::TextureView(&rgba_view),
                },
            ],
        });
        let down_bgs: Vec<BindGroup> = (1..mip_levels)
            .map(|lvl| {
                dev.create_bind_group(&BindGroupDescriptor {
                    label: Some("node.down.bg"),
                    layout: &self.pipes.down_bgl,
                    entries: &[
                        BindGroupEntry {
                            binding: 0,
                            resource: BindingResource::Sampler(&self.pipes.sampler),
                        },
                        BindGroupEntry {
                            binding: 1,
                            resource: BindingResource::TextureView(
                                &mip_level_views[(lvl - 1) as usize],
                            ),
                        },
                    ],
                })
            })
            .collect();

        let quad_bg = dev.create_bind_group(&BindGroupDescriptor {
            label: Some("node.quad.bg"),
            layout: &self.pipes.quad_bgl,
            entries: &[
                BindGroupEntry {
                    binding: 0,
                    resource: BindingResource::Sampler(&self.pipes.sampler),
                },
                BindGroupEntry {
                    binding: 1,
                    resource: BindingResource::TextureView(&mip_view),
                },
                BindGroupEntry {
                    binding: 2,
                    resource: uniform_buf.as_entire_binding(),
                },
            ],
        });
        let swap_quad_bg = dev.create_bind_group(&BindGroupDescriptor {
            label: Some("node.swap_quad.bg"),
            layout: &self.pipes.swap_quad_bgl,
            entries: &[
                BindGroupEntry {
                    binding: 0,
                    resource: BindingResource::Sampler(&self.pipes.sampler),
                },
                BindGroupEntry {
                    binding: 1,
                    resource: BindingResource::TextureView(&mip_view),
                },
                BindGroupEntry {
                    binding: 2,
                    resource: uniform_buf.as_entire_binding(),
                },
            ],
        });
        let coc_bg = dev.create_bind_group(&BindGroupDescriptor {
            label: Some("node.coc.bg"),
            layout: &self.pipes.bokeh_coc_bgl,
            entries: &[
                BindGroupEntry {
                    binding: 0,
                    resource: BindingResource::Sampler(&self.pipes.sampler),
                },
                BindGroupEntry {
                    binding: 1,
                    resource: BindingResource::TextureView(&mip_view),
                },
                BindGroupEntry {
                    binding: 2,
                    resource: uniform_buf.as_entire_binding(),
                },
                BindGroupEntry {
                    binding: 3,
                    resource: self.bokeh_far_buf.as_entire_binding(),
                },
            ],
        });

        self.node_cache.insert(
            uid,
            NodeGpuCacheEntry {
                hash: None,
                tex_w,
                tex_h,
                mip_levels,
                rgba_tex,
                rgba_view,
                mip_tex,
                mip_view,
                mip_level_views,
                uniform_buf,
                quad_bg,
                swap_quad_bg,
                coc_bg,
                convert_bg,
                down_bgs,
                glass_uniform_buf,
                glass_bg: None,
                glass_coc_bg: None,
                glass_refract_gen: 0,
            },
        );
    }

    fn upload_dither_face(
        &mut self,
        uid: u64,
        is_after: bool,
        tex_w: u32,
        tex_h: u32,
        hash: Option<u64>,
        rgba: &[u8],
    ) {
        let dev = &self.device;
        let make_face = |label: &str, w: u32, h: u32| {
            let tex = dev.create_texture(&TextureDescriptor {
                label: Some(label),
                size: Extent3d {
                    width: w,
                    height: h,
                    depth_or_array_layers: 1,
                },
                mip_level_count: 1,
                sample_count: 1,
                dimension: TextureDimension::D2,
                format: OUT_FORMAT,
                usage: TextureUsages::TEXTURE_BINDING
                    | TextureUsages::COPY_DST
                    | TextureUsages::RENDER_ATTACHMENT,
                view_formats: &[],
            });
            let view = tex.create_view(&TextureViewDescriptor::default());
            (tex, view)
        };

        let mut recreate_bg = false;
        let entry = self.dither_cache.entry(uid).or_insert_with(|| {
            let (before_tex, before_view) = make_face("dither.before", tex_w, tex_h);
            let (after_tex, after_view) = make_face("dither.after", tex_w, tex_h);
            let uniform_buf =
                make_uniform_buf(dev, "dither_wave.u", DITHER_WAVE_UNIFORM_BYTES);
            let bind_group = dev.create_bind_group(&BindGroupDescriptor {
                label: Some("dither_wave.bg"),
                layout: &self.pipes.dither_wave_bgl,
                entries: &[
                    BindGroupEntry {
                        binding: 0,
                        resource: BindingResource::Sampler(&self.pipes.sampler),
                    },
                    BindGroupEntry {
                        binding: 1,
                        resource: BindingResource::TextureView(&before_view),
                    },
                    BindGroupEntry {
                        binding: 2,
                        resource: BindingResource::TextureView(&after_view),
                    },
                    BindGroupEntry {
                        binding: 3,
                        resource: uniform_buf.as_entire_binding(),
                    },
                ],
            });
            let coc_bg = dev.create_bind_group(&BindGroupDescriptor {
                label: Some("dither_wave.coc.bg"),
                layout: &self.pipes.bokeh_coc_dither_wave_bgl,
                entries: &[
                    BindGroupEntry {
                        binding: 1,
                        resource: self.bokeh_far_buf.as_entire_binding(),
                    },
                    BindGroupEntry {
                        binding: 2,
                        resource: uniform_buf.as_entire_binding(),
                    },
                ],
            });
            DitherWaveGpuCacheEntry {
                before_hash: None,
                after_hash: None,
                before_w: tex_w,
                before_h: tex_h,
                after_w: tex_w,
                after_h: tex_h,
                before_tex,
                before_view,
                after_tex,
                after_view,
                uniform_buf,
                bind_group,
                coc_bg,
            }
        });

        if is_after {
            if entry.after_w != tex_w || entry.after_h != tex_h {
                let (t, v) = make_face("dither.after", tex_w, tex_h);
                entry.after_tex = t;
                entry.after_view = v;
                entry.after_w = tex_w;
                entry.after_h = tex_h;
                recreate_bg = true;
            }
            upload_rgba8(&self.queue, &entry.after_tex, tex_w, tex_h, rgba);
            entry.after_hash = hash;
        } else {
            if entry.before_w != tex_w || entry.before_h != tex_h {
                let (t, v) = make_face("dither.before", tex_w, tex_h);
                entry.before_tex = t;
                entry.before_view = v;
                entry.before_w = tex_w;
                entry.before_h = tex_h;
                recreate_bg = true;
            }
            upload_rgba8(&self.queue, &entry.before_tex, tex_w, tex_h, rgba);
            entry.before_hash = hash;
        }

        if recreate_bg {
            entry.bind_group = dev.create_bind_group(&BindGroupDescriptor {
                label: Some("dither_wave.bg"),
                layout: &self.pipes.dither_wave_bgl,
                entries: &[
                    BindGroupEntry {
                        binding: 0,
                        resource: BindingResource::Sampler(&self.pipes.sampler),
                    },
                    BindGroupEntry {
                        binding: 1,
                        resource: BindingResource::TextureView(&entry.before_view),
                    },
                    BindGroupEntry {
                        binding: 2,
                        resource: BindingResource::TextureView(&entry.after_view),
                    },
                    BindGroupEntry {
                        binding: 3,
                        resource: entry.uniform_buf.as_entire_binding(),
                    },
                ],
            });
        }
    }
}

impl Drop for GpuStage3D {
    fn drop(&mut self) {
        self.flush_all_slots();
    }
}

fn create_out_target(device: &Device, w: u32, h: u32) -> (Texture, TextureView) {
    let tex = device.create_texture(&TextureDescriptor {
        label: Some("bebou-out-rgba8"),
        size: Extent3d {
            width: w,
            height: h,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: TextureDimension::D2,
        format: OUT_FORMAT,
        usage: TextureUsages::RENDER_ATTACHMENT
            | TextureUsages::TEXTURE_BINDING
            | TextureUsages::COPY_SRC,
        view_formats: &[],
    });
    let view = tex.create_view(&TextureViewDescriptor::default());
    (tex, view)
}

fn create_hdr_target(device: &Device, w: u32, h: u32) -> (Texture, TextureView) {
    let tex = device.create_texture(&TextureDescriptor {
        label: Some("bebou-hdr-f16"),
        size: Extent3d {
            width: w,
            height: h,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: TextureDimension::D2,
        format: STAGE_FORMAT,
        usage: TextureUsages::RENDER_ATTACHMENT
            | TextureUsages::TEXTURE_BINDING
            | TextureUsages::COPY_SRC
            | TextureUsages::COPY_DST,
        view_formats: &[],
    });
    let view = tex.create_view(&TextureViewDescriptor::default());
    (tex, view)
}

fn make_uniform_buf(device: &Device, label: &str, size: u64) -> Buffer {
    device.create_buffer(&BufferDescriptor {
        label: Some(label),
        size,
        usage: BufferUsages::UNIFORM | BufferUsages::COPY_DST,
        mapped_at_creation: false,
    })
}

fn make_post_bg(
    device: &Device,
    layout: &wgpu::BindGroupLayout,
    sampler: &wgpu::Sampler,
    hdr_view: &TextureView,
    uniform_buf: &Buffer,
) -> BindGroup {
    device.create_bind_group(&BindGroupDescriptor {
        label: Some("post.bg"),
        layout,
        entries: &[
            BindGroupEntry {
                binding: 0,
                resource: BindingResource::Sampler(sampler),
            },
            BindGroupEntry {
                binding: 1,
                resource: BindingResource::TextureView(hdr_view),
            },
            BindGroupEntry {
                binding: 2,
                resource: uniform_buf.as_entire_binding(),
            },
        ],
    })
}

fn upload_rgba8(queue: &Queue, texture: &Texture, w: u32, h: u32, rgba: &[u8]) {
    queue.write_texture(
        TexelCopyTextureInfo {
            texture,
            mip_level: 0,
            origin: Origin3d::ZERO,
            aspect: TextureAspect::All,
        },
        &rgba[..(w as usize) * (h as usize) * 4],
        TexelCopyBufferLayout {
            offset: 0,
            bytes_per_row: Some(w * 4),
            rows_per_image: Some(h),
        },
        Extent3d {
            width: w,
            height: h,
            depth_or_array_layers: 1,
        },
    );
}

fn encode_mip_chain(encoder: &mut CommandEncoder, pipes: &StagePipelines, cache: &NodeGpuCacheEntry) {
    // Level 0: straight sRGB RGBA8 -> linear premultiplied Rgba16Float
    {
        let mut p0 = encoder.begin_render_pass(&RenderPassDescriptor {
            label: Some("mip.convert"),
            color_attachments: &[Some(RenderPassColorAttachment {
                view: &cache.mip_level_views[0],
                resolve_target: None,
                ops: Operations {
                    load: LoadOp::Clear(WgpuColor::TRANSPARENT),
                    store: StoreOp::Store,
                },
            })],
            depth_stencil_attachment: None,
            timestamp_writes: None,
            occlusion_query_set: None,
        });
        p0.set_pipeline(&pipes.convert);
        p0.set_bind_group(0, &cache.convert_bg, &[]);
        p0.draw(0..3, 0..1);
    }

    for (i, down_bg) in cache.down_bgs.iter().enumerate() {
        let dst_view = &cache.mip_level_views[i + 1];
        let mut pass = encoder.begin_render_pass(&RenderPassDescriptor {
            label: Some("mip.down"),
            color_attachments: &[Some(RenderPassColorAttachment {
                view: dst_view,
                resolve_target: None,
                ops: Operations {
                    load: LoadOp::Clear(WgpuColor::TRANSPARENT),
                    store: StoreOp::Store,
                },
            })],
            depth_stencil_attachment: None,
            timestamp_writes: None,
            occlusion_query_set: None,
        });
        pass.set_pipeline(&pipes.down);
        pass.set_bind_group(0, down_bg, &[]);
        pass.draw(0..3, 0..1);
    }
}

fn begin_hdr_pass<'a>(
    encoder: &'a mut CommandEncoder,
    hdr_view: &'a TextureView,
    load: LoadOp<WgpuColor>,
) -> wgpu::RenderPass<'a> {
    encoder.begin_render_pass(&RenderPassDescriptor {
        label: Some("bebou-hdr-pass"),
        color_attachments: &[Some(RenderPassColorAttachment {
            view: hdr_view,
            resolve_target: None,
            ops: Operations {
                load,
                store: StoreOp::Store,
            },
        })],
        depth_stencil_attachment: None,
        timestamp_writes: None,
        occlusion_query_set: None,
    })
}

/// Computes a conservative screen-space scissor rect `(x, y, w, h)` for a `LiquidGlass3D` slab.
///
/// Transforms the 8 corners of the local AABB padded by `32.0` (and the full convex cushion dome
/// bound along `z`) into clip space. Returns `Some((0, 0, target_w, target_h))` if any corner
/// crosses the near plane (`w <= 0.1`), and `None` when the padded slab lies completely outside
/// the viewport.
fn compute_glass_scissor_rect(
    item: &FlattenedNode,
    vp: &Mat4,
    half_d: f32,
    target_w: u32,
    target_h: u32,
) -> Option<(u32, u32, u32, u32)> {
    let half_w = item.width * 0.5;
    let half_h = item.height * 0.5;
    let pad_local = 32.0_f32;
    let pad_xy = pad_local;
    let pad_z = pad_local.max((half_d * 0.48).min(half_w.min(half_h) * 0.11) + 16.0);
    let mvp = vp.multiply(&item.world_matrix);

    let ex = half_w + pad_xy;
    let ey = half_h + pad_xy;
    let ez = half_d + pad_z;
    let tw = target_w as f32;
    let th = target_h as f32;

    let mut min_x = f32::INFINITY;
    let mut min_y = f32::INFINITY;
    let mut max_x = f32::NEG_INFINITY;
    let mut max_y = f32::NEG_INFINITY;

    for sx in [-1.0_f32, 1.0_f32] {
        for sy in [-1.0_f32, 1.0_f32] {
            for sz in [-1.0_f32, 1.0_f32] {
                let clip = mvp.transform_point(Vec3::new(sx * ex, sy * ey, sz * ez));
                if !clip[3].is_finite() || clip[3] <= 0.1 {
                    return Some((0, 0, target_w, target_h));
                }
                let inv_w = 1.0 / clip[3];
                let ndc_x = clip[0] * inv_w;
                let ndc_y = clip[1] * inv_w;
                let px = (ndc_x * 0.5 + 0.5) * tw;
                let py = (0.5 - ndc_y * 0.5) * th;
                min_x = min_x.min(px);
                max_x = max_x.max(px);
                min_y = min_y.min(py);
                max_y = max_y.max(py);
            }
        }
    }

    if !min_x.is_finite() || !min_y.is_finite() || !max_x.is_finite() || !max_y.is_finite() {
        return Some((0, 0, target_w, target_h));
    }

    let pad_px = 16.0_f32;
    let x0 = (min_x - pad_px).floor().clamp(0.0, tw) as u32;
    let y0 = (min_y - pad_px).floor().clamp(0.0, th) as u32;
    let x1 = (max_x + pad_px).ceil().clamp(0.0, tw) as u32;
    let y1 = (max_y + pad_px).ceil().clamp(0.0, th) as u32;

    let sw = x1.saturating_sub(x0);
    let sh = y1.saturating_sub(y0);
    if sw == 0 || sh == 0 {
        None
    } else {
        Some((x0, y0, sw, sh))
    }
}

/// Computes exact conservative active-depth CoC bounds `(max_near_coc, max_far_coc)` in pixels
/// across all visible `StandardQuad` items in `stage_indices`.
#[allow(clippy::too_many_arguments)]
fn compute_active_coc_bounds(
    items: &[FlattenedNode],
    stage_indices: &[usize],
    view: &Mat4,
    focus_dist: f32,
    aperture: f32,
    near_plane: f32,
    bokeh_scale: f32,
    max_radius_1080: f32,
    target_h: u32,
    t: f64,
) -> (f32, f32) {
    let near_p = near_plane.max(1.0);
    let zf = focus_dist.max(near_p);
    let res_scale = (target_h.max(1) as f32) / 1080.0;
    let max_r = (max_radius_1080 * res_scale).clamp(4.0, 240.0);
    let coc_scale = bokeh_scale.max(0.1);
    let k = aperture * 64.0 * coc_scale * res_scale;

    let mut raw_near = 0.0_f32;
    let mut raw_far = 0.0_f32;

    let mut sample_pt = |mv: &Mat4, pt: Vec3| {
        let vp = mv.transform_point(pt);
        let z = (-vp[2]).max(near_p);
        let signed_coc = (((z - zf) / z) * k).clamp(-max_r, max_r);
        if signed_coc < 0.0 {
            raw_near = raw_near.max(-signed_coc);
        } else {
            raw_far = raw_far.max(signed_coc);
        }
    };

    for &idx in stage_indices {
        let item = &items[idx];
        if item.world_opacity < 0.08 {
            continue;
        }
        match item.kind {
            SpecialGpuKind::StandardQuad | SpecialGpuKind::DitherWave => {
                let mv = view.multiply(&item.world_matrix);
                let hw = item.surf_w() * 0.5;
                let hh = item.surf_h() * 0.5;
                for (sx, sy) in [(-1.0_f32, -1.0_f32), (1.0, -1.0), (1.0, 1.0), (-1.0, 1.0)] {
                    sample_pt(&mv, Vec3::new(sx * hw, sy * hh, 0.0));
                }
            }
            SpecialGpuKind::LiquidGlass => {
                let mv = view.multiply(&item.world_matrix);
                let hw = item.width * 0.5;
                let hh = item.height * 0.5;
                let hd = item.node.content().liquid_glass_depth(t, false).max(0.0) * 0.5;
                let dome = (hd * 0.48).min(hw.min(hh) * 0.11);
                let hz = hd + dome;
                for sx in [-1.0_f32, 1.0] {
                    for sy in [-1.0_f32, 1.0] {
                        for sz in [-1.0_f32, 1.0] {
                            sample_pt(&mv, Vec3::new(sx * hw, sy * hh, sz * hz));
                        }
                    }
                }
            }
            SpecialGpuKind::LightRibbon | SpecialGpuKind::Group => {}
        }
    }

    let max_near = if raw_near > 0.70 { raw_near + 2.0 } else { 0.0 };
    let max_far = if raw_far > 0.70 { raw_far + 2.0 } else { 0.0 };
    (max_near, max_far)
}

#[allow(clippy::too_many_arguments)]
fn write_floor_uniforms(
    queue: &Queue,
    buf: &Buffer,
    floor: &crate::stage::StudioFloorOptions,
    items: &[FlattenedNode],
    stage_indices: &[usize],
    vp: &Mat4,
    bg_lin: [f32; 3],
    cam_pos: Vec3,
    t: f64,
) {
    let is_light_bg = bg_lin[0] * 0.2126 + bg_lin[1] * 0.7152 + bg_lin[2] * 0.0722 > 0.35;
    let floor_lin = match floor.color {
        Some(c) => c.to_linear_rgb(),
        None => bg_lin,
    };
    let grid_lin = match floor.grid_color {
        Some(c) => c.to_linear_rgb(),
        None => {
            if is_light_bg {
                Color::rgb(0xCB, 0xD5, 0xE1).to_linear_rgb()
            } else {
                Color::rgb(0x27, 0x27, 0x2A).to_linear_rgb()
            }
        }
    };

    let mut data = [0.0_f32; 160];
    data[0..16].copy_from_slice(&vp.0);
    data[16] = floor.y;
    data[17] = floor.grid_spacing;
    data[18] = floor.fade_radius;
    data[19] = floor.shadow_opacity;
    data[20] = floor_lin[0];
    data[21] = floor_lin[1];
    data[22] = floor_lin[2];

    let mut caster_count = 0_usize;
    for &idx in stage_indices {
        if caster_count >= MAX_SHADOW_CASTERS {
            break;
        }
        let item = &items[idx];
        if !item.cast_shadow {
            continue;
        }
        let m = &item.world_matrix.0;
        let elev = (m[13] - item.height * 0.5 - floor.y).max(0.0);
        let half_d = if item.kind == SpecialGpuKind::LiquidGlass {
            (item.node.content().liquid_glass_depth(t, false) * 0.5).max(40.0)
        } else {
            (item.height * 0.25).max(40.0)
        };
        let off = 32 + caster_count * 8;
        data[off] = m[12];
        data[off + 1] = elev;
        data[off + 2] = m[14];
        data[off + 3] = item.width * 0.5;
        data[off + 4] = half_d;
        data[off + 5] = item.world_opacity;
        caster_count += 1;
    }

    data[23] = caster_count as f32;
    data[24] = grid_lin[0];
    data[25] = grid_lin[1];
    data[26] = grid_lin[2];
    data[27] = bg_lin[0];
    data[28] = bg_lin[1];
    data[29] = bg_lin[2];
    data[30] = cam_pos.x;
    data[31] = cam_pos.z;

    queue.write_buffer(buf, 0, bytemuck::cast_slice(&data));
}

#[allow(clippy::too_many_arguments)]
fn write_quad_uniforms(
    queue: &Queue,
    buf: &Buffer,
    item: &FlattenedNode,
    tex_w: u32,
    tex_h: u32,
    mip_levels: u32,
    vp: &Mat4,
    prev_vp: &Mat4,
    view: &Mat4,
    focus_dist: f32,
    aperture: f32,
    frame_idx: u32,
    out_w: u32,
    out_h: u32,
    near: f32,
    vel_scale: f32,
) {
    let curr_mvp = vp.multiply(&item.world_matrix);
    let prev_mvp = prev_vp.multiply(&item.prev_world_matrix);
    let model_view = view.multiply(&item.world_matrix);
    let glass_boost = item.glass_rim_specular * 0.2;
    let emissive_gain = 1.0 + item.emissive + item.bloom_boost * 0.85 + glass_boost;

    let mut data = [0.0_f32; 64];
    data[0..16].copy_from_slice(&curr_mvp.0);
    data[16..32].copy_from_slice(&prev_mvp.0);
    data[32..48].copy_from_slice(&model_view.0);
    data[48] = item.surf_w() * 0.5;
    data[49] = item.surf_h() * 0.5;
    data[50] = item.world_opacity;
    data[51] = emissive_gain;
    data[52] = focus_dist;
    data[53] = aperture;
    data[54] = frame_idx as f32;
    data[55] = mip_levels.saturating_sub(1) as f32;
    data[56] = out_w as f32;
    data[57] = out_h as f32;
    data[58] = tex_w as f32;
    data[59] = tex_h as f32;
    data[60] = near.max(0.1);
    data[61] = vel_scale;
    data[62] = item.oled_intensity;
    data[63] = item.oled_pitch;

    queue.write_buffer(buf, 0, bytemuck::cast_slice(&data));
}

fn collect_renderables(
    stage: &Stage,
    t: f64,
    prev_t: f64,
    view: &Mat4,
    use_live: bool,
) -> Vec<FlattenedNode> {
    let mut list = Vec::new();
    let near = stage.camera.near();
    let mut order_index = 0_usize;

    fn walk(
        node: &Node3D,
        parent_opacity: f32,
        parent_visible: bool,
        t: f64,
        prev_t: f64,
        view: &Mat4,
        near: f32,
        use_live: bool,
        order_index: &mut usize,
        list: &mut Vec<FlattenedNode>,
    ) {
        let local_vis = if use_live {
            node.visible.value()
        } else {
            node.visible.at(t)
        };
        let vis = parent_visible && local_vis;
        if !vis {
            return;
        }
        let local_op = if use_live {
            node.opacity.value()
        } else {
            node.opacity.at(t)
        } as f32;
        let op = parent_opacity * local_op;
        if op <= 1e-4 {
            return;
        }

        let content = node.content();
        let kind = content.special_gpu();
        if kind != SpecialGpuKind::Group {
            let w = if use_live {
                node.width.value()
            } else {
                node.width.at(t)
            } as f32;
            let h = if use_live {
                node.height.value()
            } else {
                node.height.at(t)
            } as f32;

            if w > 0.0 && h > 0.0 {
                let eval_t = if use_live { None } else { Some(t) };
                let world_matrix = node.world_matrix(eval_t);
                let prev_world_matrix = if use_live {
                    world_matrix
                } else {
                    node.world_matrix(Some(prev_t))
                };
                let bleed = if kind == SpecialGpuKind::StandardQuad {
                    content.surface_bleed(node, t, use_live)
                } else {
                    SurfaceBleed::ZERO
                };
                let mv = view.multiply(&world_matrix);
                let hw = (w + bleed.horizontal()) * 0.5;
                let hh = (h + bleed.vertical()) * 0.5;
                let c0 = mv.transform_point(Vec3::new(-hw, hh, 0.0));
                let c1 = mv.transform_point(Vec3::new(hw, hh, 0.0));
                let c2 = mv.transform_point(Vec3::new(hw, -hh, 0.0));
                let c3 = mv.transform_point(Vec3::new(-hw, -hh, 0.0));
                let mut in_front =
                    c0[2] <= -near || c1[2] <= -near || c2[2] <= -near || c3[2] <= -near;
                if !in_front && kind == SpecialGpuKind::LiquidGlass {
                    let hd = content.liquid_glass_depth(t, use_live) * 0.5;
                    let fp = mv.transform_point(Vec3::new(0.0, 0.0, hd));
                    let bp = mv.transform_point(Vec3::new(0.0, 0.0, -hd));
                    in_front = fp[2] <= -near || bp[2] <= -near;
                }
                if in_front {
                    let center = mv.transform_point(Vec3::new(0.0, 0.0, 0.0));
                    let meta = node.meta();
                    let glass_rim_specular = meta
                        .glass
                        .as_ref()
                        .filter(|g| g.enabled)
                        .map(|g| g.rim_specular)
                        .unwrap_or(0.0);
                    let (oled_intensity, oled_pitch) = match meta.oled {
                        Some(ref o) if o.enabled => {
                            (o.intensity.clamp(0.0, 1.0), o.pitch.max(0.5))
                        }
                        _ => (0.0, 0.0),
                    };
                    let em = if use_live {
                        node.emissive.value()
                    } else {
                        node.emissive.at(t)
                    }
                    .max(0.0) as f32;
                    let bb = if use_live {
                        node.bloom_boost.value()
                    } else {
                        node.bloom_boost.at(t)
                    }
                    .max(0.0) as f32;

                    list.push(FlattenedNode {
                        node: node.clone(),
                        uid: node.uid(),
                        kind,
                        world_matrix,
                        prev_world_matrix,
                        world_opacity: op.clamp(0.0, 1.0),
                        view_depth: -center[2],
                        width: w,
                        height: h,
                        bleed,
                        emissive: em,
                        bloom_boost: bb,
                        render_order: meta.render_order,
                        order_index: *order_index,
                        stylize: meta.stylize,
                        cast_shadow: meta.cast_shadow,
                        dpr: meta.dpr,
                        glass_rim_specular,
                        oled_intensity,
                        oled_pitch,
                    });
                    *order_index += 1;
                }
            }
        }

        for child in node.children() {
            walk(
                &child,
                op,
                vis,
                t,
                prev_t,
                view,
                near,
                use_live,
                order_index,
                list,
            );
        }
    }

    walk(
        &stage.root,
        1.0,
        true,
        t,
        prev_t,
        view,
        near,
        use_live,
        &mut order_index,
        &mut list,
    );

    list.sort_by(|a, b| {
        if a.render_order != b.render_order {
            return a.render_order.cmp(&b.render_order);
        }
        if (b.view_depth - a.view_depth).abs() > 1e-3 {
            return b
                .view_depth
                .partial_cmp(&a.view_depth)
                .unwrap_or(std::cmp::Ordering::Equal);
        }
        a.order_index.cmp(&b.order_index)
    });

    list
}

/// Pure-Rust IEEE-754 binary16 -> binary32 decoder preserving subnormals, `±Inf`, and `NaN`
/// (used by `GpuStage3D::render_frame_oracle` for `Rgba16Float` HDR and CoC readbacks).
#[inline]
fn f16_to_f32(bits: u16) -> f32 {
    let sign = ((bits & 0x8000) as u32) << 16;
    let exp = ((bits >> 10) & 0x1F) as u32;
    let frac = (bits & 0x03FF) as u32;
    let out_bits = if exp == 0 {
        if frac == 0 {
            sign
        } else {
            let mut m = frac;
            let mut e: i32 = -14;
            while (m & 0x0400) == 0 {
                m <<= 1;
                e -= 1;
            }
            m &= 0x03FF;
            sign | (((e + 127) as u32) << 23) | (m << 13)
        }
    } else if exp == 31 {
        sign | 0x7F80_0000 | (frac << 13)
    } else {
        sign | ((exp + 112) << 23) | (frac << 13)
    };
    f32::from_bits(out_bits)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::bokeh::CameraBokeh;
    use crate::looks::{
        AsciiLook, DitherLook, HalftoneLook, MacroScreenLook, PixelLook, SpatialGlassLook,
    };
    use crate::stage::{NodeContent, StudioFloorOptions};
    use std::any::Any;

    struct DummyLiquidGlass;

    impl NodeContent for DummyLiquidGlass {
        fn kind_name(&self) -> &'static str {
            "liquid-glass-test"
        }

        fn special_gpu(&self) -> SpecialGpuKind {
            SpecialGpuKind::LiquidGlass
        }

        fn render_surface(&self, _node: &Node3D, canvas: &mut Canvas2D, _t: f64, _use_live: bool) {
            canvas.clear(Color::TRANSPARENT);
            canvas.fill_rounded_rect(
                10.0,
                10.0,
                canvas.width() - 20.0,
                canvas.height() - 20.0,
                20.0,
                Color::rgba(255, 255, 255, 0.78),
            );
        }

        fn pack_liquid_glass(
            &self,
            node: &Node3D,
            inv_vp: &Mat4,
            vp: &Mat4,
            inv_model: &Mat4,
            model: &Mat4,
            cam_pos: Vec3,
            aspect: f32,
            t: f64,
            frame_idx: u32,
            _use_live: bool,
        ) -> Option<[f32; 96]> {
            let mut u = [0.0_f32; 96];
            u[0..16].copy_from_slice(&inv_vp.0);
            u[16..32].copy_from_slice(&vp.0);
            u[32..48].copy_from_slice(&inv_model.0);
            u[48..64].copy_from_slice(&model.0);
            u[64] = node.width.at(t) as f32 * 0.5;
            u[65] = node.height.at(t) as f32 * 0.5;
            u[66] = 28.0; // halfDepth
            u[67] = 24.0; // cornerRadius
            u[68] = 1.48; // ior
            u[69] = 0.08; // roughness
            u[70] = 0.14; // absorption
            u[71] = 1.0; // opacity
            u[72] = 0.92; // tint r
            u[73] = 0.95; // tint g
            u[74] = 1.0; // tint b
            u[75] = 0.025; // dispersion
            u[76] = cam_pos.x;
            u[77] = cam_pos.y;
            u[78] = cam_pos.z;
            u[79] = 1.0; // emissiveGain
            u[80] = t as f32;
            u[81] = frame_idx as f32;
            u[82] = aspect;
            u[83] = 1.0; // morph shape rounded rect
            u[84] = 0.5;
            u[85] = 0.0;
            u[86] = 0.0;
            u[87] = 0.0;
            u[88] = 1.0; // label opacity
            u[89] = 1.0; // specular
            u[90] = 0.5; // fresnel
            u[91] = 0.0; // mat mode glass
            Some(u)
        }

        fn liquid_glass_depth(&self, _t: f64, _use_live: bool) -> f32 {
            56.0
        }

        fn as_any(&self) -> &dyn Any {
            self
        }
    }

    fn make_test_stage() -> Stage {
        let mut stage = Stage::new()
            .size(320, 180)
            .fps(60.0)
            .bg("#101420")
            .floor(StudioFloorOptions::default());
        stage.camera.set_pos(0.0, 40.0, 620.0);
        stage.camera.set_target(0.0, 0.0, 0.0);
        stage.camera.set_focus_distance(620.0);
        stage.camera.set_aperture(0.5);
        stage.camera.set_bokeh(CameraBokeh::cinema());

        let bg_card = Node3D::custom(240.0, 140.0, |c, _t| {
            c.fill_rounded_rect(0.0, 0.0, 240.0, 140.0, 16.0, Color::from_hex("#2563EB"));
            c.fill_rounded_rect(20.0, 20.0, 200.0, 40.0, 8.0, Color::from_hex("#F8FAFC"));
        })
        .id("bg-card")
        .pos(-40.0, 10.0, -180.0)
        .cast_shadow(true)
        .dpr(1.0);
        stage.add(bg_card);

        let glass = Node3D::new(DummyLiquidGlass)
            .id("hero-glass")
            .size(160.0, 100.0)
            .pos(30.0, 0.0, 40.0)
            .rot(8.0, -18.0, 0.0)
            .cast_shadow(true)
            .dpr(1.0);
        stage.add(glass);

        stage
    }

    #[test]
    fn metal_compiles_all_19_wgsl_shaders_and_renders_looks() {
        let mut renderer = GpuStage3D::new(320, 180).expect("native Metal GpuStage3D init");
        eprintln!("[test] GPU adapter: {}", renderer.gpu_name());

        // Validate standalone GPU engines compile cleanly on Metal too.
        let _lighting = GpuLightingEngine::new(renderer.device());
        let _field = GpuFieldEngine::new(renderer.device());

        // Explicitly parse/compile every single embedded WGSL shader module.
        assert_eq!(ALL_WGSL_SHADERS.len(), 24);
        for &(name, code) in ALL_WGSL_SHADERS {
            let normalized = pipelines::sanitize_wgsl_for_naga(code);
            let _ = renderer.device().create_shader_module(wgpu::ShaderModuleDescriptor {
                label: Some(name),
                source: wgpu::ShaderSource::Wgsl(normalized),
            });
        }

        let mut stage = make_test_stage();
        let looks: Vec<(&str, Option<Look>)> = vec![
            ("none", None),
            ("spatial_glass", Some(SpatialGlassLook::new().into())),
            ("macro_screen", Some(MacroScreenLook::new().into())),
            ("dither", Some(DitherLook::new().into())),
            ("ascii", Some(AsciiLook::new().into())),
            ("halftone", Some(HalftoneLook::new().into())),
            ("pixel", Some(PixelLook::new().virtual_height(90).into())),
        ];

        for (i, (label, look)) in looks.into_iter().enumerate() {
            stage.look = look;
            let rgba = renderer
                .render_frame_rgba(&mut stage, 0.5, None, i as u32)
                .unwrap_or_else(|e| panic!("render failed for look={label}: {e}"));
            assert_eq!(rgba.len(), 320 * 180 * 4);
            let non_black = rgba
                .chunks_exact(4)
                .filter(|p| p[0] > 20 || p[1] > 20 || p[2] > 20)
                .count();
            assert!(
                non_black > 500,
                "look={label} produced too few lit pixels ({non_black})"
            );
        }
    }

    #[test]
    fn glass_scissor_rect_handles_bounds_offscreen_and_near_plane() {
        let mut stage = Stage::new().size(1920, 1080);
        stage.camera.set_pos(0.0, 0.0, 800.0);
        stage.camera.set_target(0.0, 0.0, 0.0);
        let view = stage.camera.view_matrix(Some(0.0));
        let vp = stage
            .camera
            .view_projection_matrix(1920.0 / 1080.0, Some(0.0));

        // Centered small slab -> tight sub-viewport scissor rect (skips most tiles).
        let center_node = Node3D::new(DummyLiquidGlass)
            .size(200.0, 120.0)
            .pos(0.0, 0.0, 0.0);
        stage.add(center_node);
        let items = collect_renderables(&stage, 0.0, 0.0, &view, false);
        let (sx, sy, sw, sh) =
            compute_glass_scissor_rect(&items[0], &vp, 28.0, 1920, 1080).expect("visible");
        assert!(sw > 0 && sh > 0);
        assert!(sw < 1000 && sh < 800, "expected tight rect, got ({sx},{sy},{sw},{sh})");
        assert!(sx + sw <= 1920 && sy + sh <= 1080);

        // Far off-screen slab -> None (skips refract copy + draw).
        let mut off_stage = Stage::new().size(1920, 1080);
        off_stage.camera.set_pos(0.0, 0.0, 800.0);
        off_stage.camera.set_target(0.0, 0.0, 0.0);
        let off_node = Node3D::new(DummyLiquidGlass)
            .size(100.0, 100.0)
            .pos(5000.0, 0.0, 0.0);
        off_stage.add(off_node);
        let off_items = collect_renderables(&off_stage, 0.0, 0.0, &view, false);
        assert_eq!(
            compute_glass_scissor_rect(&off_items[0], &vp, 28.0, 1920, 1080),
            None
        );

        // Slab crossing camera near plane -> safe full-viewport fallback.
        let mut near_stage = Stage::new().size(1920, 1080);
        near_stage.camera.set_pos(0.0, 0.0, 800.0);
        near_stage.camera.set_target(0.0, 0.0, 0.0);
        let near_node = Node3D::new(DummyLiquidGlass)
            .size(200.0, 120.0)
            .pos(0.0, 0.0, 790.0);
        near_stage.add(near_node);
        let near_items = collect_renderables(&near_stage, 0.0, 0.0, &view, false);
        assert_eq!(
            compute_glass_scissor_rect(&near_items[0], &vp, 28.0, 1920, 1080),
            Some((0, 0, 1920, 1080))
        );
    }

    #[test]
    fn active_coc_bounds_and_conditional_bokeh_passes_work_on_metal() {
        let mut renderer = GpuStage3D::new(320, 180).expect("native Metal GpuStage3D init");

        // Case 1: single sharp quad right on focal plane -> (0, 0), skips all bokeh passes.
        let mut sharp = Stage::new().size(320, 180).bg("#111318");
        sharp.camera.set_pos(0.0, 0.0, 600.0);
        sharp.camera.set_target(0.0, 0.0, 0.0);
        sharp.camera.set_focus_distance(600.0);
        sharp.camera.set_aperture(1.2);
        sharp.add(
            Node3D::custom(120.0, 80.0, |c, _| {
                c.fill_rounded_rect(0.0, 0.0, 120.0, 80.0, 10.0, Color::from_hex("#FFFFFF"));
            })
            .pos(0.0, 0.0, 0.0)
            .dpr(1.0),
        );
        let view = sharp.camera.view_matrix(Some(0.0));
        let items = collect_renderables(&sharp, 0.0, 0.0, &view, false);
        let idxs: Vec<usize> = (0..items.len()).collect();
        let (n, f) =
            compute_active_coc_bounds(&items, &idxs, &view, 600.0, 1.2, 10.0, 1.0, 84.0, 180, 0.0);
        assert_eq!((n, f), (0.0, 0.0));
        let rgba = renderer.render_frame_rgba(&mut sharp, 0.0, None, 0).expect("sharp render");
        assert_eq!(rgba.len(), 320 * 180 * 4);

        // Case 2: far-only quad -> near bound stays 0, far bound > 0, renders cleanly.
        let mut far_only = Stage::new().size(320, 180).bg("#111318");
        far_only.camera.set_pos(0.0, 0.0, 600.0);
        far_only.camera.set_target(0.0, 0.0, 0.0);
        far_only.camera.set_focus_distance(600.0);
        far_only.camera.set_aperture(1.5);
        far_only.add(
            Node3D::custom(120.0, 80.0, |c, _| {
                c.fill_rounded_rect(0.0, 0.0, 120.0, 80.0, 10.0, Color::from_hex("#38BDF8"));
            })
            .pos(0.0, 0.0, -400.0)
            .dpr(1.0),
        );
        let items_far = collect_renderables(&far_only, 0.0, 0.0, &view, false);
        let idxs_far: Vec<usize> = (0..items_far.len()).collect();
        let (nf, ff) = compute_active_coc_bounds(
            &items_far, &idxs_far, &view, 600.0, 1.5, 10.0, 1.0, 84.0, 1080, 0.0,
        );
        assert_eq!(nf, 0.0);
        assert!(ff > 17.0, "expected large far CoC, got {ff}");
        let rgba_far = renderer
            .render_frame_rgba(&mut far_only, 0.0, None, 1)
            .expect("far-only bokeh render");
        assert_eq!(rgba_far.len(), 320 * 180 * 4);

        // Case 3: near-only quad -> far bound stays 0, near bound > 0, renders cleanly.
        let mut near_only = Stage::new().size(320, 180).bg("#111318");
        near_only.camera.set_pos(0.0, 0.0, 600.0);
        near_only.camera.set_target(0.0, 0.0, 0.0);
        near_only.camera.set_focus_distance(600.0);
        near_only.camera.set_aperture(1.5);
        near_only.add(
            Node3D::custom(120.0, 80.0, |c, _| {
                c.fill_rounded_rect(0.0, 0.0, 120.0, 80.0, 10.0, Color::from_hex("#F97316"));
            })
            .pos(0.0, 0.0, 260.0)
            .dpr(1.0),
        );
        let items_near = collect_renderables(&near_only, 0.0, 0.0, &view, false);
        let idxs_near: Vec<usize> = (0..items_near.len()).collect();
        let (nn, fn_) = compute_active_coc_bounds(
            &items_near,
            &idxs_near,
            &view,
            600.0,
            1.5,
            10.0,
            1.0,
            84.0,
            1080,
            0.0,
        );
        assert!(nn > 17.0, "expected large near CoC, got {nn}");
        assert_eq!(fn_, 0.0);
        let rgba_near = renderer
            .render_frame_rgba(&mut near_only, 0.0, None, 2)
            .expect("near-only bokeh render");
        assert_eq!(rgba_near.len(), 320 * 180 * 4);

        // Case 4: tilted quad straddling focal plane -> both near and far bounds > 0.
        let mut tilt = Stage::new().size(320, 180).bg("#111318");
        tilt.camera.set_pos(0.0, 0.0, 600.0);
        tilt.camera.set_target(0.0, 0.0, 0.0);
        tilt.camera.set_focus_distance(600.0);
        tilt.camera.set_aperture(1.5);
        tilt.add(
            Node3D::custom(240.0, 80.0, |c, _| {
                c.fill_rounded_rect(0.0, 0.0, 240.0, 80.0, 8.0, Color::from_hex("#A855F7"));
            })
            .pos(0.0, 0.0, 0.0)
            .rot(0.0, 65.0, 0.0)
            .dpr(1.0),
        );
        let items_tilt = collect_renderables(&tilt, 0.0, 0.0, &view, false);
        let idxs_tilt: Vec<usize> = (0..items_tilt.len()).collect();
        let (nt, ft) = compute_active_coc_bounds(
            &items_tilt,
            &idxs_tilt,
            &view,
            600.0,
            1.5,
            10.0,
            1.0,
            84.0,
            1080,
            0.0,
        );
        assert!(nt > 0.75 && ft > 0.75, "expected both sides active, got ({nt}, {ft})");
        let rgba_tilt = renderer
            .render_frame_rgba(&mut tilt, 0.0, None, 3)
            .expect("tilted bokeh render");
        assert_eq!(rgba_tilt.len(), 320 * 180 * 4);
    }

    #[test]
    fn compute_bokeh_zero_copy_out_texture_works_on_metal() {
        let mut renderer = GpuStage3D::new(320, 180).expect("native Metal GpuStage3D init");
        let mut stage = make_test_stage();
        let (timing, sub_idx) = renderer
            .render_to_out_texture(&mut stage, 0.5, None, 0)
            .expect("render_to_out_texture");
        renderer
            .device()
            .poll(Maintain::WaitForSubmissionIndex(sub_idx));
        assert!(timing.gpu_submit_ms >= 0.0);
        let tex = renderer.out_texture();
        assert_eq!(tex.width(), 320);
        assert_eq!(tex.height(), 180);
        assert!(tex.usage().contains(TextureUsages::COPY_SRC));
    }
}
