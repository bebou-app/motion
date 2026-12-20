//! Standalone native WebGPU engines for analytical lighting (`gpu_lighting.wgsl`)
//! and instanced SDF sphere/particle fields (`gpu_field.wgsl`).

use std::num::NonZeroU64;

use bytemuck::{Pod, Zeroable};
use rustc_hash::FxHashMap;
use wgpu::{
    BindGroup, BindGroupDescriptor, BindGroupEntry, BindGroupLayout, BindGroupLayoutDescriptor,
    BindGroupLayoutEntry, BindingResource, BindingType, BlendComponent, BlendFactor,
    BlendOperation, BlendState, Buffer, BufferBindingType, BufferDescriptor, BufferUsages, Color,
    ColorTargetState, ColorWrites, CommandEncoder, Device, FragmentState, LoadOp, Operations,
    PipelineCompilationOptions, PipelineLayout, PipelineLayoutDescriptor, PrimitiveState,
    PrimitiveTopology, Queue, RenderPassColorAttachment, RenderPassDescriptor, RenderPipeline,
    RenderPipelineDescriptor, ShaderModule, ShaderModuleDescriptor, ShaderSource, ShaderStages,
    StoreOp, TextureFormat, TextureView, VertexState,
};

use crate::gpu::pipelines::{WGSL_GPU_FIELD, WGSL_GPU_LIGHTING};
use crate::math::{self, srgb_to_linear};

/// Maximum analytical elliptical Gaussian/super-Gaussian light lobes per backdrop pass.
pub const MAX_GPU_LIGHT_LOBES: usize = 32;

const LIGHTING_HEADER_FLOATS: usize = 20; // 5 x vec4<f32>
const LIGHTING_LOBE_FLOATS: usize = 16; // 4 x vec4<f32>
pub const LIGHTING_UNIFORM_FLOATS: usize =
    LIGHTING_HEADER_FLOATS + MAX_GPU_LIGHT_LOBES * LIGHTING_LOBE_FLOATS; // 532 floats = 2128 bytes
pub const LIGHTING_UNIFORM_BYTES: usize = LIGHTING_UNIFORM_FLOATS * 4;

/// Blend mode used by analytical light lobes in `gpu_lighting.wgsl`.
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq)]
pub enum LightBlendMode {
    #[default]
    Screen,
    Lighter,
    SourceOver,
}

impl LightBlendMode {
    #[inline]
    pub const fn as_f32(self) -> f32 {
        match self {
            Self::Screen => 0.0,
            Self::Lighter => 1.0,
            Self::SourceOver => 2.0,
        }
    }
}

/// Aurora domain-warp kernel used by `gpu_lighting.wgsl`.
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq)]
pub enum AuroraStyle {
    #[default]
    Harmonic,
    Curl,
}

/// Single continuous elliptical rotated light lobe for [`GpuLightingEngine`].
#[derive(Clone, Debug)]
pub struct LightLobe {
    pub x: f32,
    pub y: f32,
    pub radius_x: f32,
    pub radius_y: f32,
    pub angle_deg: f32,
    pub falloff: f32,
    pub opacity: f32,
    /// sRGB `[0..1]` color.
    pub color: math::Color,
    pub blend: LightBlendMode,
    /// Linear HDR emissive gain multiplier (`1.0` when `emissive = 0`).
    pub emissive_gain: f32,
}

impl Default for LightLobe {
    fn default() -> Self {
        Self {
            x: 0.0,
            y: 0.0,
            radius_x: 420.0,
            radius_y: 420.0,
            angle_deg: 0.0,
            falloff: 2.0,
            opacity: 0.85,
            color: math::Color::rgb(0xFF, 0xFF, 0xFF),
            blend: LightBlendMode::Screen,
            emissive_gain: 1.0,
        }
    }
}

/// Scene and virtual camera parameters for [`GpuLightingEngine::encode_backdrop`].
#[derive(Clone, Debug)]
pub struct LightingBackdropParams {
    pub scene_width: f32,
    pub scene_height: f32,
    pub time_sec: f32,
    pub cam_x: f32,
    pub cam_y: f32,
    pub cam_zoom: f32,
    pub cam_rot_deg: f32,
    pub frame_index: u32,
    pub bg_color: math::Color,
    pub aurora_noise: f32,
    pub aurora_scale: f32,
    pub aurora_speed: f32,
    pub aurora_style: AuroraStyle,
    pub light_leak_streak: f32,
    pub hdr_linear: bool,
    pub lobes: Vec<LightLobe>,
}

impl Default for LightingBackdropParams {
    fn default() -> Self {
        Self {
            scene_width: 1920.0,
            scene_height: 1080.0,
            time_sec: 0.0,
            cam_x: 0.0,
            cam_y: 0.0,
            cam_zoom: 1.0,
            cam_rot_deg: 0.0,
            frame_index: 0,
            bg_color: math::Color::rgb(0x09, 0x09, 0x0B),
            aurora_noise: 0.0,
            aurora_scale: 1.0,
            aurora_speed: 0.35,
            aurora_style: AuroraStyle::Harmonic,
            light_leak_streak: 0.0,
            hdr_linear: true,
            lobes: Vec::new(),
        }
    }
}

/// Analytical multi-lobe lighting backdrop renderer (`shaders/gpu_lighting.wgsl`).
pub struct GpuLightingEngine {
    shader: ShaderModule,
    uniform_buf: Buffer,
    pipelines: FxHashMap<TextureFormat, (RenderPipeline, BindGroup)>,
    staging: Vec<f32>,
}

impl GpuLightingEngine {
    pub fn new(device: &Device) -> Self {
        let shader = device.create_shader_module(ShaderModuleDescriptor {
            label: Some("gpu_lighting"),
            source: ShaderSource::Wgsl(WGSL_GPU_LIGHTING.into()),
        });
        let uniform_buf = device.create_buffer(&BufferDescriptor {
            label: Some("gpu_lighting.uniforms"),
            size: LIGHTING_UNIFORM_BYTES as u64,
            usage: BufferUsages::UNIFORM | BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        Self {
            shader,
            uniform_buf,
            pipelines: FxHashMap::default(),
            staging: vec![0.0_f32; LIGHTING_UNIFORM_FLOATS],
        }
    }

    fn ensure_pipeline(&mut self, device: &Device, target_format: TextureFormat) {
        if self.pipelines.contains_key(&target_format) {
            return;
        }
        let pipeline = device.create_render_pipeline(&RenderPipelineDescriptor {
            label: Some("gpu_lighting.pipeline"),
            layout: None,
            vertex: VertexState {
                module: &self.shader,
                entry_point: Some("vs_light"),
                compilation_options: PipelineCompilationOptions::default(),
                buffers: &[],
            },
            fragment: Some(FragmentState {
                module: &self.shader,
                entry_point: Some("fs_light"),
                compilation_options: PipelineCompilationOptions::default(),
                targets: &[Some(ColorTargetState {
                    format: target_format,
                    blend: None,
                    write_mask: ColorWrites::ALL,
                })],
            }),
            primitive: PrimitiveState {
                topology: PrimitiveTopology::TriangleList,
                ..Default::default()
            },
            depth_stencil: None,
            multisample: wgpu::MultisampleState::default(),
            multiview: None,
            cache: None,
        });
        let bind_group = device.create_bind_group(&BindGroupDescriptor {
            label: Some("gpu_lighting.bg"),
            layout: &pipeline.get_bind_group_layout(0),
            entries: &[BindGroupEntry {
                binding: 0,
                resource: self.uniform_buf.as_entire_binding(),
            }],
        });
        self.pipelines.insert(target_format, (pipeline, bind_group));
    }

    /// Encodes a full-screen analytical lighting pass into `target_view`.
    pub fn encode_backdrop(
        &mut self,
        device: &Device,
        queue: &Queue,
        encoder: &mut CommandEncoder,
        target_view: &TextureView,
        target_format: TextureFormat,
        params: &LightingBackdropParams,
    ) {
        self.ensure_pipeline(device, target_format);
        let d = &mut self.staging;
        d.fill(0.0);

        let use_linear_hdr = params.hdr_linear && target_format == TextureFormat::Rgba16Float;
        let max_op = if use_linear_hdr { 6.0 } else { 3.5 };
        let mut lobe_count = 0_usize;

        for lobe in &params.lobes {
            if lobe_count >= MAX_GPU_LIGHT_LOBES {
                break;
            }
            let bop = lobe.opacity.clamp(0.0, max_op);
            if bop <= 0.002 {
                continue;
            }
            let rx = lobe.radius_x.max(1.0);
            let ry = lobe.radius_y.max(1.0);
            let rad = lobe.angle_deg.to_radians();
            let falloff = lobe.falloff.clamp(0.6, 6.0);
            let emissive_gain = if use_linear_hdr {
                lobe.emissive_gain.max(1.0)
            } else {
                1.0
            };

            let off = LIGHTING_HEADER_FLOATS + lobe_count * LIGHTING_LOBE_FLOATS;
            d[off] = lobe.x;
            d[off + 1] = lobe.y;
            d[off + 2] = 1.0 / rx;
            d[off + 3] = 1.0 / ry;
            d[off + 4] = rad.cos();
            d[off + 5] = rad.sin();
            d[off + 6] = falloff;
            d[off + 7] = bop;
            d[off + 8] = lobe.color.r;
            d[off + 9] = lobe.color.g;
            d[off + 10] = lobe.color.b;
            d[off + 11] = lobe.blend.as_f32();
            d[off + 12] = emissive_gain;
            lobe_count += 1;
        }

        let (bg_r, bg_g, bg_b) = if use_linear_hdr {
            (
                srgb_to_linear(params.bg_color.r),
                srgb_to_linear(params.bg_color.g),
                srgb_to_linear(params.bg_color.b),
            )
        } else {
            (params.bg_color.r, params.bg_color.g, params.bg_color.b)
        };

        let rot_rad = params.cam_rot_deg.to_radians();
        d[0] = params.scene_width.max(1.0);
        d[1] = params.scene_height.max(1.0);
        d[2] = lobe_count as f32;
        d[3] = params.time_sec;
        d[4] = params.cam_x;
        d[5] = params.cam_y;
        d[6] = 1.0 / params.cam_zoom.max(0.05);
        d[7] = rot_rad.cos();
        d[8] = rot_rad.sin();
        d[9] = params.frame_index as f32;
        d[10] = params.light_leak_streak.clamp(0.0, 1.0);
        d[11] = if use_linear_hdr { 1.0 } else { 0.0 };
        d[12] = bg_r;
        d[13] = bg_g;
        d[14] = bg_b;
        d[15] = 1.0;
        d[16] = params.aurora_noise.clamp(0.0, 1.0);
        d[17] = params.aurora_scale;
        d[18] = params.aurora_speed;
        d[19] = match params.aurora_style {
            AuroraStyle::Harmonic => 0.0,
            AuroraStyle::Curl => 1.0,
        };

        queue.write_buffer(&self.uniform_buf, 0, bytemuck::cast_slice(d));

        let (pipeline, bind_group) = self.pipelines.get(&target_format).unwrap();
        let mut pass = encoder.begin_render_pass(&RenderPassDescriptor {
            label: Some("gpu_lighting.pass"),
            color_attachments: &[Some(RenderPassColorAttachment {
                view: target_view,
                resolve_target: None,
                ops: Operations {
                    load: LoadOp::Clear(Color {
                        r: bg_r as f64,
                        g: bg_g as f64,
                        b: bg_b as f64,
                        a: 1.0,
                    }),
                    store: StoreOp::Store,
                },
            })],
            depth_stencil_attachment: None,
            timestamp_writes: None,
            occlusion_query_set: None,
        });
        pass.set_pipeline(pipeline);
        pass.set_bind_group(0, bind_group, &[]);
        pass.draw(0..3, 0..1);
    }
}

// ---------------------------------------------------------------------------
// GpuFieldEngine (`shaders/gpu_field.wgsl`)
// ---------------------------------------------------------------------------

pub const FIELD_UNIFORM_BYTES: usize = 80;
pub const FIELD_INSTANCE_BYTES: usize = 48;

/// Blend mode supported by `gpu_field.wgsl`.
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq, Hash)]
pub enum FieldBlendMode {
    #[default]
    SourceOver,
    Lighter,
    Screen,
}

/// 80-byte uniform buffer matching `FieldUniforms` in `gpu_field.wgsl`.
#[repr(C)]
#[derive(Copy, Clone, Debug, PartialEq, Pod, Zeroable)]
pub struct FieldUniforms {
    /// `(sceneW, sceneH, srcW, srcH)`
    pub u0: [f32; 4],
    /// `(camX, camY, camZoom, camRotRad)`
    pub u1: [f32; 4],
    /// `(layerX, layerY, layerSx, layerSy)`
    pub u2: [f32; 4],
    /// `(layerRotRad, layerOpacity, layerPerspScale, aaPx)`
    pub u3: [f32; 4],
    /// `(hdrLinearFlag, passMode: 0=full, 1=sdrClampedScreen, 2=hdrExcessAdd, 0, 0)`
    pub u4: [f32; 4],
}

/// 48-byte storage-buffer instance matching `FieldInstance` in `gpu_field.wgsl`.
#[repr(C)]
#[derive(Copy, Clone, Debug, PartialEq, Pod, Zeroable)]
pub struct FieldInstance {
    /// `(x0, y0, x1, y1)` in orb-local scene pixels.
    pub p0: [f32; 4],
    /// `(radiusPx, cocPx, fresnelRim, kindFlags)`
    pub p1: [f32; 4],
    /// `(r, g, b, alpha)` (linear HDR when `hdrLinearFlag > 0.5`).
    pub p2: [f32; 4],
}

struct FieldSlot {
    uniform_buf: Buffer,
    uniform_buf_excess: Buffer,
    instance_buf: Buffer,
    capacity: usize,
    bind_group: BindGroup,
    bind_group_excess: BindGroup,
}

/// Native instanced SDF capsule/disc particle & orb engine (`shaders/gpu_field.wgsl`).
pub struct GpuFieldEngine {
    shader: ShaderModule,
    bgl: BindGroupLayout,
    pipeline_layout: PipelineLayout,
    pipelines: FxHashMap<(TextureFormat, FieldBlendMode), RenderPipeline>,
    slots: Vec<Option<FieldSlot>>,
}

impl GpuFieldEngine {
    pub fn new(device: &Device) -> Self {
        let shader = device.create_shader_module(ShaderModuleDescriptor {
            label: Some("gpu_field"),
            source: ShaderSource::Wgsl(WGSL_GPU_FIELD.into()),
        });
        let bgl = device.create_bind_group_layout(&BindGroupLayoutDescriptor {
            label: Some("gpu_field.bgl"),
            entries: &[
                BindGroupLayoutEntry {
                    binding: 0,
                    visibility: ShaderStages::VERTEX | ShaderStages::FRAGMENT,
                    ty: BindingType::Buffer {
                        ty: BufferBindingType::Uniform,
                        has_dynamic_offset: false,
                        min_binding_size: NonZeroU64::new(FIELD_UNIFORM_BYTES as u64),
                    },
                    count: None,
                },
                BindGroupLayoutEntry {
                    binding: 1,
                    visibility: ShaderStages::VERTEX,
                    ty: BindingType::Buffer {
                        ty: BufferBindingType::Storage { read_only: true },
                        has_dynamic_offset: false,
                        min_binding_size: None,
                    },
                    count: None,
                },
            ],
        });
        let pipeline_layout = device.create_pipeline_layout(&PipelineLayoutDescriptor {
            label: Some("gpu_field.layout"),
            bind_group_layouts: &[&bgl],
            push_constant_ranges: &[],
        });
        Self {
            shader,
            bgl,
            pipeline_layout,
            pipelines: FxHashMap::default(),
            slots: Vec::new(),
        }
    }

    fn ensure_pipeline(
        &mut self,
        device: &Device,
        target_format: TextureFormat,
        blend_mode: FieldBlendMode,
    ) {
        let key = (target_format, blend_mode);
        if self.pipelines.contains_key(&key) {
            return;
        }
        let blend = match blend_mode {
            FieldBlendMode::Lighter => BlendState {
                color: BlendComponent {
                    src_factor: BlendFactor::One,
                    dst_factor: BlendFactor::One,
                    operation: BlendOperation::Add,
                },
                alpha: BlendComponent {
                    src_factor: BlendFactor::Zero,
                    dst_factor: BlendFactor::One,
                    operation: BlendOperation::Add,
                },
            },
            FieldBlendMode::Screen => BlendState {
                color: BlendComponent {
                    src_factor: BlendFactor::One,
                    dst_factor: BlendFactor::OneMinusSrc,
                    operation: BlendOperation::Add,
                },
                alpha: BlendComponent {
                    src_factor: BlendFactor::Zero,
                    dst_factor: BlendFactor::One,
                    operation: BlendOperation::Add,
                },
            },
            FieldBlendMode::SourceOver => BlendState {
                color: BlendComponent {
                    src_factor: BlendFactor::One,
                    dst_factor: BlendFactor::OneMinusSrcAlpha,
                    operation: BlendOperation::Add,
                },
                alpha: BlendComponent {
                    src_factor: BlendFactor::Zero,
                    dst_factor: BlendFactor::One,
                    operation: BlendOperation::Add,
                },
            },
        };
        let pipeline = device.create_render_pipeline(&RenderPipelineDescriptor {
            label: Some("gpu_field.pipeline"),
            layout: Some(&self.pipeline_layout),
            vertex: VertexState {
                module: &self.shader,
                entry_point: Some("vs_field"),
                compilation_options: PipelineCompilationOptions::default(),
                buffers: &[],
            },
            fragment: Some(FragmentState {
                module: &self.shader,
                entry_point: Some("fs_field"),
                compilation_options: PipelineCompilationOptions::default(),
                targets: &[Some(ColorTargetState {
                    format: target_format,
                    blend: Some(blend),
                    write_mask: ColorWrites::ALL,
                })],
            }),
            primitive: PrimitiveState {
                topology: PrimitiveTopology::TriangleList,
                ..Default::default()
            },
            depth_stencil: None,
            multisample: wgpu::MultisampleState::default(),
            multiview: None,
            cache: None,
        });
        self.pipelines.insert(key, pipeline);
    }

    fn ensure_slot(&mut self, device: &Device, slot_idx: usize, required: usize) -> &FieldSlot {
        if self.slots.len() <= slot_idx {
            self.slots.resize_with(slot_idx + 1, || None);
        }
        let min_cap = required.max(256).next_power_of_two();
        let needs_alloc = match &self.slots[slot_idx] {
            None => true,
            Some(s) => s.capacity < required,
        };
        if needs_alloc {
            let (uniform_buf, uniform_buf_excess) = if let Some(old) = self.slots[slot_idx].take() {
                (old.uniform_buf, old.uniform_buf_excess)
            } else {
                (
                    device.create_buffer(&BufferDescriptor {
                        label: Some("gpu_field.uniform"),
                        size: FIELD_UNIFORM_BYTES as u64,
                        usage: BufferUsages::UNIFORM | BufferUsages::COPY_DST,
                        mapped_at_creation: false,
                    }),
                    device.create_buffer(&BufferDescriptor {
                        label: Some("gpu_field.uniform_excess"),
                        size: FIELD_UNIFORM_BYTES as u64,
                        usage: BufferUsages::UNIFORM | BufferUsages::COPY_DST,
                        mapped_at_creation: false,
                    }),
                )
            };
            let instance_buf = device.create_buffer(&BufferDescriptor {
                label: Some("gpu_field.instances"),
                size: (min_cap * FIELD_INSTANCE_BYTES) as u64,
                usage: BufferUsages::STORAGE | BufferUsages::COPY_DST,
                mapped_at_creation: false,
            });
            let bind_group = device.create_bind_group(&BindGroupDescriptor {
                label: Some("gpu_field.bg"),
                layout: &self.bgl,
                entries: &[
                    BindGroupEntry {
                        binding: 0,
                        resource: BindingResource::Buffer(uniform_buf.as_entire_buffer_binding()),
                    },
                    BindGroupEntry {
                        binding: 1,
                        resource: BindingResource::Buffer(instance_buf.as_entire_buffer_binding()),
                    },
                ],
            });
            let bind_group_excess = device.create_bind_group(&BindGroupDescriptor {
                label: Some("gpu_field.bg_excess"),
                layout: &self.bgl,
                entries: &[
                    BindGroupEntry {
                        binding: 0,
                        resource: BindingResource::Buffer(
                            uniform_buf_excess.as_entire_buffer_binding(),
                        ),
                    },
                    BindGroupEntry {
                        binding: 1,
                        resource: BindingResource::Buffer(instance_buf.as_entire_buffer_binding()),
                    },
                ],
            });
            self.slots[slot_idx] = Some(FieldSlot {
                uniform_buf,
                uniform_buf_excess,
                instance_buf,
                capacity: min_cap,
                bind_group,
                bind_group_excess,
            });
        }
        self.slots[slot_idx].as_ref().unwrap()
    }

    /// Encodes instanced field particles into `target_view` using `LoadOp::Load`.
    /// When `blend_mode == FieldBlendMode::Screen` and `hdr_linear == true`, automatically
    /// executes the 2-pass continuous HDR screen blend (clamped SDR screen + additive HDR excess).
    #[allow(clippy::too_many_arguments)]
    pub fn encode_field(
        &mut self,
        device: &Device,
        queue: &Queue,
        encoder: &mut CommandEncoder,
        target_view: &TextureView,
        target_format: TextureFormat,
        blend_mode: FieldBlendMode,
        slot_idx: usize,
        mut uniforms: FieldUniforms,
        instances: &[FieldInstance],
    ) {
        if instances.is_empty() {
            return;
        }
        let use_two_pass =
            blend_mode == FieldBlendMode::Screen && uniforms.u4[0] > 0.5;

        self.ensure_pipeline(device, target_format, blend_mode);
        if use_two_pass {
            self.ensure_pipeline(device, target_format, FieldBlendMode::Lighter);
        }

        self.ensure_slot(device, slot_idx, instances.len());
        let slot = self.slots[slot_idx].as_ref().unwrap();
        queue.write_buffer(&slot.instance_buf, 0, bytemuck::cast_slice(instances));

        uniforms.u4[1] = if use_two_pass { 1.0 } else { 0.0 };
        queue.write_buffer(&slot.uniform_buf, 0, bytemuck::bytes_of(&uniforms));

        if use_two_pass {
            let mut excess = uniforms;
            excess.u4[1] = 2.0;
            queue.write_buffer(&slot.uniform_buf_excess, 0, bytemuck::bytes_of(&excess));
        }

        let main_pipe = self.pipelines.get(&(target_format, blend_mode)).unwrap();
        let excess_pipe = if use_two_pass {
            self.pipelines
                .get(&(target_format, FieldBlendMode::Lighter))
        } else {
            None
        };

        let mut pass = encoder.begin_render_pass(&RenderPassDescriptor {
            label: Some("gpu_field.pass"),
            color_attachments: &[Some(RenderPassColorAttachment {
                view: target_view,
                resolve_target: None,
                ops: Operations {
                    load: LoadOp::Load,
                    store: StoreOp::Store,
                },
            })],
            depth_stencil_attachment: None,
            timestamp_writes: None,
            occlusion_query_set: None,
        });
        pass.set_pipeline(main_pipe);
        pass.set_bind_group(0, &slot.bind_group, &[]);
        pass.draw(0..6, 0..instances.len() as u32);

        if let Some(ep) = excess_pipe {
            pass.set_pipeline(ep);
            pass.set_bind_group(0, &slot.bind_group_excess, &[]);
            pass.draw(0..6, 0..instances.len() as u32);
        }
    }
}
