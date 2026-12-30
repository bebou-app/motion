//! Shared pooled Apple Metal `GpuStage3D` harness for fast parallel visual tests.
//!
//! Compiles all 24 WGSL shaders into `Arc<StagePipelines>` once per process (~150 ms)
//! and checks out warm `GpuStage3D` renderers from canonical resolution buckets,
//! flushing & clearing per-node GPU caches on `Drop` so 200+ GPU tests never leak VRAM
//! or cross-contaminate `frame_counter`.

use std::ops::{Deref, DerefMut};
use std::sync::{Arc, OnceLock};

use bebou_motion::gpu::{
    GpuFrameOracle, GpuStage3D, StagePipelines, create_native_device,
};
use bebou_motion::stage::Stage;
use crossbeam_channel::{Receiver, Sender, bounded};

use crate::oracle::{FloatBuf, ImageBuf};

struct PoolBucket {
    tx: Sender<GpuStage3D>,
    rx: Receiver<GpuStage3D>,
}

impl PoolBucket {
    fn new(renderers: Vec<GpuStage3D>) -> Self {
        let (tx, rx) = bounded(renderers.len().max(1));
        for r in renderers {
            let _ = tx.send(r);
        }
        Self { tx, rx }
    }
}

pub struct PoolGuard {
    renderer: Option<GpuStage3D>,
    tx: Sender<GpuStage3D>,
}

impl Deref for PoolGuard {
    type Target = GpuStage3D;
    fn deref(&self) -> &Self::Target {
        self.renderer.as_ref().expect("renderer checked out")
    }
}

impl DerefMut for PoolGuard {
    fn deref_mut(&mut self) -> &mut Self::Target {
        self.renderer.as_mut().expect("renderer checked out")
    }
}

impl Drop for PoolGuard {
    fn drop(&mut self) {
        if let Some(mut r) = self.renderer.take() {
            r.clear_node_caches();
            let _ = self.tx.send(r);
        }
    }
}

struct TestGpuPool {
    b320: PoolBucket,
    b480: PoolBucket,
    b640: PoolBucket,
    bdyn: PoolBucket,
}

impl TestGpuPool {
    fn init() -> Self {
        let (info, device, queue) =
            create_native_device().expect("native Metal device init for visual test pool");
        let pipes = Arc::new(StagePipelines::new(&device));

        let make = |w: u32, h: u32| {
            GpuStage3D::from_shared(
                info.clone(),
                device.clone(),
                queue.clone(),
                Arc::clone(&pipes),
                w,
                h,
            )
            .expect("pooled GpuStage3D::from_shared")
        };

        Self {
            b320: PoolBucket::new(vec![make(320, 180), make(320, 180)]),
            b480: PoolBucket::new(vec![make(480, 270)]),
            b640: PoolBucket::new(vec![make(640, 360)]),
            bdyn: PoolBucket::new(vec![make(320, 180)]),
        }
    }

    fn checkout(&self, w: u32, h: u32) -> PoolGuard {
        let bucket = match (w, h) {
            (320, 180) => &self.b320,
            (480, 270) => &self.b480,
            (640, 360) => &self.b640,
            _ => &self.bdyn,
        };
        let mut r = bucket.rx.recv().expect("pool bucket checkout");
        if r.output_size() != (w, h) {
            r.resize(w, h);
        }
        r.clear_node_caches();
        PoolGuard {
            renderer: Some(r),
            tx: bucket.tx.clone(),
        }
    }
}

static GPU_POOL: OnceLock<TestGpuPool> = OnceLock::new();

pub fn checkout(w: u32, h: u32) -> PoolGuard {
    GPU_POOL.get_or_init(TestGpuPool::init).checkout(w, h)
}

/// Full multi-buffer visual oracle result from a single GPU submission.
pub struct OracleFrame {
    pub img: ImageBuf,
    pub hdr: FloatBuf,
    pub coc: Option<FloatBuf>,
    pub bokeh_ran: bool,
    #[allow(dead_code)]
    pub bokeh_bounds: (f32, f32),
}

impl From<GpuFrameOracle> for OracleFrame {
    fn from(o: GpuFrameOracle) -> Self {
        Self {
            img: ImageBuf::from_gpu(o.width, o.height, o.rgba8),
            hdr: FloatBuf::new(o.hdr_width, o.hdr_height, o.hdr_f32),
            coc: o.coc_f32.map(|d| FloatBuf::new(o.hdr_width, o.hdr_height, d)),
            bokeh_ran: o.bokeh_ran,
            bokeh_bounds: o.bokeh_bounds,
        }
    }
}

pub fn render_rgba(w: u32, h: u32, stage: &mut Stage, t: f64) -> ImageBuf {
    render_rgba_at(w, h, stage, t, None, 0)
}

pub fn render_rgba_at(
    w: u32,
    h: u32,
    stage: &mut Stage,
    t: f64,
    prev_t: Option<f64>,
    frame_idx: u32,
) -> ImageBuf {
    let mut gpu = checkout(w, h);
    let rgba = gpu
        .render_frame_rgba(stage, t, prev_t, frame_idx)
        .expect("GPU render_frame_rgba");
    ImageBuf::from_gpu(w, h, rgba)
}

pub fn render_oracle(w: u32, h: u32, stage: &mut Stage, t: f64) -> OracleFrame {
    render_oracle_at(w, h, stage, t, None, 0)
}

pub fn render_oracle_at(
    w: u32,
    h: u32,
    stage: &mut Stage,
    t: f64,
    prev_t: Option<f64>,
    frame_idx: u32,
) -> OracleFrame {
    let mut gpu = checkout(w, h);
    let o = gpu
        .render_frame_oracle(stage, t, prev_t, frame_idx)
        .expect("GPU render_frame_oracle");
    OracleFrame::from(o)
}
