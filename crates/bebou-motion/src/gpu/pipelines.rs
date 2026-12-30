//! Embedded WGSL shaders and compiled `wgpu 24` render pipelines for `GpuStage3D`.

use wgpu::{
    AddressMode, BindGroupLayout, BlendComponent, BlendFactor, BlendOperation, BlendState,
    ColorTargetState, ColorWrites, ComputePipeline, ComputePipelineDescriptor, Device, FilterMode,
    FragmentState, PipelineCompilationOptions, PrimitiveState, PrimitiveTopology, RenderPipeline,
    RenderPipelineDescriptor, Sampler, SamplerDescriptor, ShaderModule, ShaderModuleDescriptor,
    ShaderSource, TextureFormat, VertexState,
};

/// Linear HDR intermediate stage texture format.
pub const STAGE_FORMAT: TextureFormat = TextureFormat::Rgba16Float;

/// Non-sRGB final offscreen output format: fragment shaders perform manual sRGB encoding once,
/// and readback yields ready-to-mux straight RGBA8 bytes with zero channel swizzling.
pub const OUT_FORMAT: TextureFormat = TextureFormat::Rgba8Unorm;

/// Maximum linear mip levels built per rasterized surface texture.
pub const MAX_MIP_LEVELS: u32 = 6;

/// Maximum analytical floor shadow casters packed into `studio_floor.wgsl`.
pub const MAX_SHADOW_CASTERS: usize = 16;

// All 23 embedded WGSL shaders (18 stage/bokeh/look shaders + 3 bokeh compute shaders + 2 standalone GPU engines).
pub const WGSL_MIP_CONVERT: &str = include_str!("../../shaders/mip_convert.wgsl");
pub const WGSL_STUDIO_FLOOR: &str = include_str!("../../shaders/studio_floor.wgsl");
pub const WGSL_STAGE3D_QUAD: &str = include_str!("../../shaders/stage3d_quad.wgsl");
pub const WGSL_TONEMAP: &str = include_str!("../../shaders/tonemap.wgsl");
pub const WGSL_LIQUID_GLASS_3D: &str = include_str!("../../shaders/liquid_glass_3d.wgsl");
pub const WGSL_DITHER_WAVE_CARD: &str = include_str!("../../shaders/dither_wave_card.wgsl");
pub const WGSL_LIGHT_RIBBON_3D: &str = include_str!("../../shaders/light_ribbon_3d.wgsl");
pub const WGSL_BOKEH_COC: &str = include_str!("../../shaders/bokeh_coc.wgsl");
pub const WGSL_BOKEH_COC_SPECIAL: &str = include_str!("../../shaders/bokeh_coc_special.wgsl");
pub const WGSL_BOKEH_TILE_MASK: &str = include_str!("../../shaders/bokeh_tile_mask.wgsl");
pub const WGSL_BOKEH_CELLS: &str = include_str!("../../shaders/bokeh_cells.wgsl");
pub const WGSL_BOKEH_GATHER: &str = include_str!("../../shaders/bokeh_gather.wgsl");
pub const WGSL_BOKEH_COMPOSITE: &str = include_str!("../../shaders/bokeh_composite.wgsl");
pub const WGSL_BOKEH_PYRAMID_COMPUTE: &str =
    include_str!("../../shaders/bokeh_pyramid_compute.wgsl");
pub const WGSL_BOKEH_GATHER_COMPUTE: &str =
    include_str!("../../shaders/bokeh_gather_compute.wgsl");
pub const WGSL_BOKEH_COMPOSITE_COMPUTE: &str =
    include_str!("../../shaders/bokeh_composite_compute.wgsl");
pub const WGSL_LOOK_SPATIAL_GLASS: &str = include_str!("../../shaders/look_spatial_glass.wgsl");
pub const WGSL_LOOK_MACRO_SCREEN: &str = include_str!("../../shaders/look_macro_screen.wgsl");
pub const WGSL_LOOK_DITHER: &str = include_str!("../../shaders/look_dither.wgsl");
pub const WGSL_LOOK_ASCII: &str = include_str!("../../shaders/look_ascii.wgsl");
pub const WGSL_LOOK_HALFTONE: &str = include_str!("../../shaders/look_halftone.wgsl");
pub const WGSL_LOOK_PIXEL: &str = include_str!("../../shaders/look_pixel.wgsl");
pub const WGSL_GPU_LIGHTING: &str = include_str!("../../shaders/gpu_lighting.wgsl");
pub const WGSL_GPU_FIELD: &str = include_str!("../../shaders/gpu_field.wgsl");

/// Table of all 24 embedded WGSL shaders for validation and diagnostics.
pub const ALL_WGSL_SHADERS: &[(&str, &str)] = &[
    ("mip_convert.wgsl", WGSL_MIP_CONVERT),
    ("studio_floor.wgsl", WGSL_STUDIO_FLOOR),
    ("stage3d_quad.wgsl", WGSL_STAGE3D_QUAD),
    ("tonemap.wgsl", WGSL_TONEMAP),
    ("liquid_glass_3d.wgsl", WGSL_LIQUID_GLASS_3D),
    ("dither_wave_card.wgsl", WGSL_DITHER_WAVE_CARD),
    ("light_ribbon_3d.wgsl", WGSL_LIGHT_RIBBON_3D),
    ("bokeh_coc.wgsl", WGSL_BOKEH_COC),
    ("bokeh_coc_special.wgsl", WGSL_BOKEH_COC_SPECIAL),
    ("bokeh_tile_mask.wgsl", WGSL_BOKEH_TILE_MASK),
    ("bokeh_cells.wgsl", WGSL_BOKEH_CELLS),
    ("bokeh_gather.wgsl", WGSL_BOKEH_GATHER),
    ("bokeh_composite.wgsl", WGSL_BOKEH_COMPOSITE),
    ("bokeh_pyramid_compute.wgsl", WGSL_BOKEH_PYRAMID_COMPUTE),
    ("bokeh_gather_compute.wgsl", WGSL_BOKEH_GATHER_COMPUTE),
    ("bokeh_composite_compute.wgsl", WGSL_BOKEH_COMPOSITE_COMPUTE),
    ("look_spatial_glass.wgsl", WGSL_LOOK_SPATIAL_GLASS),
    ("look_macro_screen.wgsl", WGSL_LOOK_MACRO_SCREEN),
    ("look_dither.wgsl", WGSL_LOOK_DITHER),
    ("look_ascii.wgsl", WGSL_LOOK_ASCII),
    ("look_halftone.wgsl", WGSL_LOOK_HALFTONE),
    ("look_pixel.wgsl", WGSL_LOOK_PIXEL),
    ("gpu_lighting.wgsl", WGSL_GPU_LIGHTING),
    ("gpu_field.wgsl", WGSL_GPU_FIELD),
];

/// Premultiplied source-over blend state matching WebGPU `GpuStage3D`.
pub const PREMUL_OVER_BLEND: BlendState = BlendState {
    color: BlendComponent {
        src_factor: BlendFactor::One,
        dst_factor: BlendFactor::OneMinusSrcAlpha,
        operation: BlendOperation::Add,
    },
    alpha: BlendComponent {
        src_factor: BlendFactor::One,
        dst_factor: BlendFactor::OneMinusSrcAlpha,
        operation: BlendOperation::Add,
    },
};

/// All compiled `wgpu::RenderPipeline`s and cached group-0 layouts owned by `GpuStage3D`.
pub struct StagePipelines {
    pub sampler: Sampler,

    pub convert: RenderPipeline,
    pub convert_bgl: BindGroupLayout,

    pub down: RenderPipeline,
    pub down_bgl: BindGroupLayout,

    pub floor: RenderPipeline,
    pub floor_bgl: BindGroupLayout,

    pub quad: RenderPipeline,
    pub quad_bgl: BindGroupLayout,

    pub swap_quad: RenderPipeline,
    pub swap_quad_bgl: BindGroupLayout,

    pub liquid_glass: RenderPipeline,
    pub liquid_glass_bgl: BindGroupLayout,

    pub dither_wave: RenderPipeline,
    pub dither_wave_bgl: BindGroupLayout,

    pub light_ribbon: RenderPipeline,
    pub light_ribbon_bgl: BindGroupLayout,

    pub tone: RenderPipeline,
    pub tone_bgl: BindGroupLayout,

    pub bokeh_coc: RenderPipeline,
    pub bokeh_coc_bgl: BindGroupLayout,

    pub bokeh_coc_glass: RenderPipeline,
    pub bokeh_coc_glass_bgl: BindGroupLayout,

    pub bokeh_coc_dither_wave: RenderPipeline,
    pub bokeh_coc_dither_wave_bgl: BindGroupLayout,

    pub bokeh_tile_mask: RenderPipeline,
    pub bokeh_tile_mask_bgl: BindGroupLayout,

    pub bokeh_cells: RenderPipeline,
    pub bokeh_cells_bgl: BindGroupLayout,

    pub bokeh_coarse: RenderPipeline,
    pub bokeh_coarse_bgl: BindGroupLayout,

    pub bokeh_composite: RenderPipeline,
    pub bokeh_composite_bgl: BindGroupLayout,

    pub bokeh_pyramid_l1_l4_cs: ComputePipeline,
    pub bokeh_pyramid_l1_l4_cs_bgl: BindGroupLayout,

    pub bokeh_pyramid_l5_cs: ComputePipeline,
    pub bokeh_pyramid_l5_cs_bgl: BindGroupLayout,

    pub bokeh_gather_cs: ComputePipeline,
    pub bokeh_gather_cs_bgl: BindGroupLayout,

    pub bokeh_composite_cs: ComputePipeline,
    pub bokeh_composite_cs_bgl: BindGroupLayout,

    pub look_spatial_glass: RenderPipeline,
    pub look_spatial_glass_bgl: BindGroupLayout,

    pub look_macro_screen: RenderPipeline,
    pub look_macro_screen_bgl: BindGroupLayout,

    pub look_dither: RenderPipeline,
    pub look_dither_bgl: BindGroupLayout,

    pub look_ascii: RenderPipeline,
    pub look_ascii_bgl: BindGroupLayout,

    pub look_halftone: RenderPipeline,
    pub look_halftone_bgl: BindGroupLayout,

    pub look_pixel: RenderPipeline,
    pub look_pixel_bgl: BindGroupLayout,
}

/// Applies minimal WGSL `naga` compatibility normalization (e.g. concretizing
/// `1 << u32(level)` -> `1i << u32(level)` in bokeh cell-pyramid shaders).
pub fn sanitize_wgsl_for_naga(code: &str) -> std::borrow::Cow<'_, str> {
    if code.contains("1 << u32(level)") {
        std::borrow::Cow::Owned(code.replace("1 << u32(level)", "1i << u32(level)"))
    } else {
        std::borrow::Cow::Borrowed(code)
    }
}

fn shader_mod(device: &Device, label: &str, code: &str) -> ShaderModule {
    let normalized = sanitize_wgsl_for_naga(code);
    device.create_shader_module(ShaderModuleDescriptor {
        label: Some(label),
        source: ShaderSource::Wgsl(normalized),
    })
}

fn make_pipeline(
    device: &Device,
    label: &str,
    module: &ShaderModule,
    vs_entry: &str,
    fs_entry: &str,
    targets: &[Option<ColorTargetState>],
) -> (RenderPipeline, BindGroupLayout) {
    let pipeline = device.create_render_pipeline(&RenderPipelineDescriptor {
        label: Some(label),
        layout: None,
        vertex: VertexState {
            module,
            entry_point: Some(vs_entry),
            compilation_options: PipelineCompilationOptions::default(),
            buffers: &[],
        },
        fragment: Some(FragmentState {
            module,
            entry_point: Some(fs_entry),
            compilation_options: PipelineCompilationOptions::default(),
            targets,
        }),
        primitive: PrimitiveState {
            topology: PrimitiveTopology::TriangleList,
            strip_index_format: None,
            front_face: wgpu::FrontFace::Ccw,
            cull_mode: None,
            unclipped_depth: false,
            polygon_mode: wgpu::PolygonMode::Fill,
            conservative: false,
        },
        depth_stencil: None,
        multisample: wgpu::MultisampleState::default(),
        multiview: None,
        cache: None,
    });
    let bgl = pipeline.get_bind_group_layout(0);
    (pipeline, bgl)
}

fn make_compute_pipeline(
    device: &Device,
    label: &str,
    module: &ShaderModule,
    entry: &str,
) -> (ComputePipeline, BindGroupLayout) {
    let pipeline = device.create_compute_pipeline(&ComputePipelineDescriptor {
        label: Some(label),
        layout: None,
        module,
        entry_point: Some(entry),
        compilation_options: PipelineCompilationOptions::default(),
        cache: None,
    });
    let bgl = pipeline.get_bind_group_layout(0);
    (pipeline, bgl)
}

#[inline]
fn target_replace(format: TextureFormat) -> Option<ColorTargetState> {
    Some(ColorTargetState {
        format,
        blend: None,
        write_mask: ColorWrites::ALL,
    })
}

#[inline]
fn target_premul_over(format: TextureFormat) -> Option<ColorTargetState> {
    Some(ColorTargetState {
        format,
        blend: Some(PREMUL_OVER_BLEND),
        write_mask: ColorWrites::ALL,
    })
}

impl StagePipelines {
    /// Compiles every stage, bokeh, and look pipeline against `device`.
    pub fn new(device: &Device) -> Self {
        let sampler = device.create_sampler(&SamplerDescriptor {
            label: Some("bebou-linear-clamp"),
            address_mode_u: AddressMode::ClampToEdge,
            address_mode_v: AddressMode::ClampToEdge,
            address_mode_w: AddressMode::ClampToEdge,
            mag_filter: FilterMode::Linear,
            min_filter: FilterMode::Linear,
            mipmap_filter: FilterMode::Linear,
            ..Default::default()
        });

        let mip_mod = shader_mod(device, "mip_convert", WGSL_MIP_CONVERT);
        let (convert, convert_bgl) = make_pipeline(
            device,
            "mip_convert.fs_convert",
            &mip_mod,
            "vs_full",
            "fs_convert",
            &[target_replace(STAGE_FORMAT)],
        );
        let (down, down_bgl) = make_pipeline(
            device,
            "mip_convert.fs_down",
            &mip_mod,
            "vs_full",
            "fs_down",
            &[target_replace(STAGE_FORMAT)],
        );

        let floor_mod = shader_mod(device, "studio_floor", WGSL_STUDIO_FLOOR);
        let (floor, floor_bgl) = make_pipeline(
            device,
            "studio_floor",
            &floor_mod,
            "vs_floor",
            "fs_floor",
            &[target_replace(STAGE_FORMAT)],
        );

        let quad_mod = shader_mod(device, "stage3d_quad", WGSL_STAGE3D_QUAD);
        let (quad, quad_bgl) = make_pipeline(
            device,
            "stage3d_quad.hdr",
            &quad_mod,
            "vs_quad",
            "fs_quad",
            &[target_premul_over(STAGE_FORMAT)],
        );
        let (swap_quad, swap_quad_bgl) = make_pipeline(
            device,
            "stage3d_quad.srgb_overlay",
            &quad_mod,
            "vs_quad",
            "fs_quad_srgb",
            &[target_premul_over(OUT_FORMAT)],
        );

        let glass_mod = shader_mod(device, "liquid_glass_3d", WGSL_LIQUID_GLASS_3D);
        let (liquid_glass, liquid_glass_bgl) = make_pipeline(
            device,
            "liquid_glass_3d",
            &glass_mod,
            "vs_glass",
            "fs_glass",
            &[target_premul_over(STAGE_FORMAT)],
        );

        let dw_mod = shader_mod(device, "dither_wave_card", WGSL_DITHER_WAVE_CARD);
        let (dither_wave, dither_wave_bgl) = make_pipeline(
            device,
            "dither_wave_card",
            &dw_mod,
            "vs_dither_wave",
            "fs_dither_wave",
            &[target_premul_over(STAGE_FORMAT)],
        );

        let ribbon_mod = shader_mod(device, "light_ribbon_3d", WGSL_LIGHT_RIBBON_3D);
        let (light_ribbon, light_ribbon_bgl) = make_pipeline(
            device,
            "light_ribbon_3d",
            &ribbon_mod,
            "vs_light_ribbon",
            "fs_light_ribbon",
            &[target_premul_over(STAGE_FORMAT)],
        );

        let tone_mod = shader_mod(device, "tonemap", WGSL_TONEMAP);
        let (tone, tone_bgl) = make_pipeline(
            device,
            "tonemap",
            &tone_mod,
            "vs_tone",
            "fs_tone",
            &[target_replace(OUT_FORMAT)],
        );

        let coc_mod = shader_mod(device, "bokeh_coc", WGSL_BOKEH_COC);
        let (bokeh_coc, bokeh_coc_bgl) = make_pipeline(
            device,
            "bokeh_coc",
            &coc_mod,
            "vs_coc",
            "fs_coc",
            &[target_replace(STAGE_FORMAT)],
        );

        let coc_special_mod = shader_mod(device, "bokeh_coc_special", WGSL_BOKEH_COC_SPECIAL);
        let (bokeh_coc_glass, bokeh_coc_glass_bgl) = make_pipeline(
            device,
            "bokeh_coc_glass",
            &coc_special_mod,
            "vs_coc_glass",
            "fs_coc_glass",
            &[target_replace(STAGE_FORMAT)],
        );
        let (bokeh_coc_dither_wave, bokeh_coc_dither_wave_bgl) = make_pipeline(
            device,
            "bokeh_coc_dither_wave",
            &coc_special_mod,
            "vs_coc_dither_wave",
            "fs_coc_dither_wave",
            &[target_replace(STAGE_FORMAT)],
        );

        let tile_mask_mod = shader_mod(device, "bokeh_tile_mask", WGSL_BOKEH_TILE_MASK);
        let (bokeh_tile_mask, bokeh_tile_mask_bgl) = make_pipeline(
            device,
            "bokeh_tile_mask",
            &tile_mask_mod,
            "vs_post",
            "fs_tile_mask",
            &[target_replace(STAGE_FORMAT)],
        );

        let cells_mod = shader_mod(device, "bokeh_cells", WGSL_BOKEH_CELLS);
        let (bokeh_cells, bokeh_cells_bgl) = make_pipeline(
            device,
            "bokeh_cells",
            &cells_mod,
            "vs_post",
            "fs_cells",
            &[target_replace(STAGE_FORMAT), target_replace(STAGE_FORMAT)],
        );

        let coarse_mod = shader_mod(device, "bokeh_gather", WGSL_BOKEH_GATHER);
        let (bokeh_coarse, bokeh_coarse_bgl) = make_pipeline(
            device,
            "bokeh_gather.coarse",
            &coarse_mod,
            "vs_post",
            "fs_gather_coarse",
            &[target_replace(STAGE_FORMAT), target_replace(STAGE_FORMAT)],
        );

        let comp_mod = shader_mod(device, "bokeh_composite", WGSL_BOKEH_COMPOSITE);
        let (bokeh_composite, bokeh_composite_bgl) = make_pipeline(
            device,
            "bokeh_composite",
            &comp_mod,
            "vs_post",
            "fs_bokeh_composite",
            &[target_replace(STAGE_FORMAT)],
        );

        let pyr_cs_mod = shader_mod(
            device,
            "bokeh_pyramid_compute",
            WGSL_BOKEH_PYRAMID_COMPUTE,
        );
        let (bokeh_pyramid_l1_l4_cs, bokeh_pyramid_l1_l4_cs_bgl) = make_compute_pipeline(
            device,
            "bokeh_pyramid_compute.l1_l4",
            &pyr_cs_mod,
            "cs_build_l1_l4",
        );
        let (bokeh_pyramid_l5_cs, bokeh_pyramid_l5_cs_bgl) = make_compute_pipeline(
            device,
            "bokeh_pyramid_compute.l5",
            &pyr_cs_mod,
            "cs_build_l5",
        );

        let gather_cs_mod =
            shader_mod(device, "bokeh_gather_compute", WGSL_BOKEH_GATHER_COMPUTE);
        let (bokeh_gather_cs, bokeh_gather_cs_bgl) = make_compute_pipeline(
            device,
            "bokeh_gather_compute",
            &gather_cs_mod,
            "cs_gather_coarse",
        );

        let comp_cs_mod = shader_mod(
            device,
            "bokeh_composite_compute",
            WGSL_BOKEH_COMPOSITE_COMPUTE,
        );
        let (bokeh_composite_cs, bokeh_composite_cs_bgl) = make_compute_pipeline(
            device,
            "bokeh_composite_compute",
            &comp_cs_mod,
            "cs_bokeh_composite",
        );

        let sg_mod = shader_mod(device, "look_spatial_glass", WGSL_LOOK_SPATIAL_GLASS);
        let (look_spatial_glass, look_spatial_glass_bgl) = make_pipeline(
            device,
            "look_spatial_glass",
            &sg_mod,
            "vs_post",
            "fs_spatial_glass",
            &[target_replace(OUT_FORMAT)],
        );

        let ms_mod = shader_mod(device, "look_macro_screen", WGSL_LOOK_MACRO_SCREEN);
        let (look_macro_screen, look_macro_screen_bgl) = make_pipeline(
            device,
            "look_macro_screen",
            &ms_mod,
            "vs_post",
            "fs_macro_screen",
            &[target_replace(OUT_FORMAT)],
        );

        let dither_mod = shader_mod(device, "look_dither", WGSL_LOOK_DITHER);
        let (look_dither, look_dither_bgl) = make_pipeline(
            device,
            "look_dither",
            &dither_mod,
            "vs_post",
            "fs_dither",
            &[target_replace(OUT_FORMAT)],
        );

        let ascii_mod = shader_mod(device, "look_ascii", WGSL_LOOK_ASCII);
        let (look_ascii, look_ascii_bgl) = make_pipeline(
            device,
            "look_ascii",
            &ascii_mod,
            "vs_post",
            "fs_ascii",
            &[target_replace(OUT_FORMAT)],
        );

        let ht_mod = shader_mod(device, "look_halftone", WGSL_LOOK_HALFTONE);
        let (look_halftone, look_halftone_bgl) = make_pipeline(
            device,
            "look_halftone",
            &ht_mod,
            "vs_post",
            "fs_halftone",
            &[target_replace(OUT_FORMAT)],
        );

        let px_mod = shader_mod(device, "look_pixel", WGSL_LOOK_PIXEL);
        let (look_pixel, look_pixel_bgl) = make_pipeline(
            device,
            "look_pixel",
            &px_mod,
            "vs_post",
            "fs_pixel",
            &[target_replace(OUT_FORMAT)],
        );

        Self {
            sampler,
            convert,
            convert_bgl,
            down,
            down_bgl,
            floor,
            floor_bgl,
            quad,
            quad_bgl,
            swap_quad,
            swap_quad_bgl,
            liquid_glass,
            liquid_glass_bgl,
            dither_wave,
            dither_wave_bgl,
            light_ribbon,
            light_ribbon_bgl,
            tone,
            tone_bgl,
            bokeh_coc,
            bokeh_coc_bgl,
            bokeh_coc_glass,
            bokeh_coc_glass_bgl,
            bokeh_coc_dither_wave,
            bokeh_coc_dither_wave_bgl,
            bokeh_tile_mask,
            bokeh_tile_mask_bgl,
            bokeh_cells,
            bokeh_cells_bgl,
            bokeh_coarse,
            bokeh_coarse_bgl,
            bokeh_composite,
            bokeh_composite_bgl,
            bokeh_pyramid_l1_l4_cs,
            bokeh_pyramid_l1_l4_cs_bgl,
            bokeh_pyramid_l5_cs,
            bokeh_pyramid_l5_cs_bgl,
            bokeh_gather_cs,
            bokeh_gather_cs_bgl,
            bokeh_composite_cs,
            bokeh_composite_cs_bgl,
            look_spatial_glass,
            look_spatial_glass_bgl,
            look_macro_screen,
            look_macro_screen_bgl,
            look_dither,
            look_dither_bgl,
            look_ascii,
            look_ascii_bgl,
            look_halftone,
            look_halftone_bgl,
            look_pixel,
            look_pixel_bgl,
        }
    }
}
