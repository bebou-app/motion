//! Zero-copy macOS Metal `CVPixelBuffer` -> Apple `VideoToolbox` (`AVAssetWriter`) encoder.

use std::path::Path;

use anyhow::{Context, Result};

#[cfg(target_os = "macos")]
mod imp {
    use std::ffi::{CStr, CString, c_char, c_int, c_void};
    use std::path::Path;
    use std::time::Instant;

    use anyhow::{Context, Result, anyhow, bail};
    use metal::foreign_types::ForeignType;

    const ERR_BUF_LEN: usize = 512;

    #[repr(C)]
    struct BebouVtWriter {
        _private: [u8; 0],
    }

    unsafe extern "C" {
        fn bebou_vt_create(
            out_path: *const c_char,
            width: u32,
            height: u32,
            fps: f64,
            bitrate_bps: u32,
            keyframe_interval: u32,
            is_hevc: c_int,
            mtl_device_ptr: *mut c_void,
            err_buf: *mut c_char,
            err_buf_len: usize,
        ) -> *mut BebouVtWriter;

        fn bebou_vt_append_metal_texture_slot(
            handle: *mut BebouVtWriter,
            src_mtl_texture_ptr: *mut c_void,
            frame_index: i64,
            slot: c_int,
            err_buf: *mut c_char,
            err_buf_len: usize,
        ) -> c_int;

        fn bebou_vt_wait_slot(handle: *mut BebouVtWriter, slot: u32);

        fn bebou_vt_append_metal_texture(
            handle: *mut BebouVtWriter,
            src_mtl_texture_ptr: *mut c_void,
            frame_index: i64,
            err_buf: *mut c_char,
            err_buf_len: usize,
        ) -> c_int;

        fn bebou_vt_finish(
            handle: *mut BebouVtWriter,
            err_buf: *mut c_char,
            err_buf_len: usize,
        ) -> c_int;

        fn bebou_vt_destroy(handle: *mut BebouVtWriter);
    }

    fn err_buf_to_string(buf: &[c_char]) -> String {
        // SAFETY: `set_err` always NUL-terminates within `ERR_BUF_LEN`, and we initialize to 0.
        unsafe { CStr::from_ptr(buf.as_ptr()) }
            .to_string_lossy()
            .into_owned()
    }

    /// Native macOS hardware video encoder backed by `AVAssetWriter` + `IOSurface` `CVPixelBuffer`
    /// pools. Frames are swizzled RGBA8->BGRA8 entirely in Apple Silicon Unified Memory with zero
    /// CPU readback or subprocess pipes.
    pub struct NativeVtEncoder {
        handle: *mut BebouVtWriter,
        finished: bool,
    }

    impl NativeVtEncoder {
        /// Opens a VideoToolbox H.264 or HEVC MP4 writer attached to `device`'s Metal backend.
        pub fn create(
            out_path: &Path,
            width: u32,
            height: u32,
            fps: f64,
            bitrate_kbps: u32,
            is_hevc: bool,
            device: &wgpu::Device,
            _queue: &wgpu::Queue,
        ) -> Result<Self> {
            if let Some(parent) = out_path.parent()
                && !parent.as_os_str().is_empty()
            {
                std::fs::create_dir_all(parent).with_context(|| {
                    format!("Failed to create output dir {}", parent.display())
                })?;
            }

            let out_str = out_path
                .to_str()
                .ok_or_else(|| anyhow!("Output path is not valid UTF-8: {}", out_path.display()))?;
            let c_path = CString::new(out_str)
                .with_context(|| format!("Output path contains NUL byte: {out_str}"))?;

            // SAFETY: `as_hal` borrows the underlying Metal device while the closure runs;
            // Objective-C retains `id<MTLDevice>` inside `bebou_vt_create`.
            let mtl_dev_ptr = unsafe {
                device.as_hal::<wgpu_hal::api::Metal, _, _>(|d| {
                    d.map(|dev| dev.raw_device().lock().as_ptr() as *mut c_void)
                })
            }
            .ok_or_else(|| anyhow!("wgpu device is not backed by Metal"))?;

            if mtl_dev_ptr.is_null() {
                bail!("wgpu Metal device pointer is null");
            }

            let bitrate_bps = bitrate_kbps.max(500).saturating_mul(1000);
            let keyframe_interval = ((fps * 2.0).round() as u32).max(12);
            let mut err_buf = [0 as c_char; ERR_BUF_LEN];

            // SAFETY: `c_path` and `err_buf` are valid for the duration of the call and
            // `mtl_dev_ptr` points to a live `id<MTLDevice>`.
            let handle = unsafe {
                bebou_vt_create(
                    c_path.as_ptr(),
                    width,
                    height,
                    fps,
                    bitrate_bps,
                    keyframe_interval,
                    i32::from(is_hevc),
                    mtl_dev_ptr,
                    err_buf.as_mut_ptr(),
                    ERR_BUF_LEN,
                )
            };

            if handle.is_null() {
                bail!("Native VideoToolbox init failed: {}", err_buf_to_string(&err_buf));
            }

            Ok(Self {
                handle,
                finished: false,
            })
        }

        /// Waits until the previous async Metal blit reading `out_textures[slot]` has finished
        /// so the GPU can safely render a new frame into that ring slot.
        pub fn wait_slot_ready(&mut self, slot: usize) {
            if self.handle.is_null() || self.finished {
                return;
            }
            // SAFETY: `self.handle` is live and owned exclusively by `self`.
            unsafe { bebou_vt_wait_slot(self.handle, slot as u32) };
        }

        /// Submits an async RGBA8->BGRA8 Metal blit from `tex` (ring slot `slot`) into a pooled
        /// `IOSurface` `CVPixelBuffer` and enqueues the `AVAssetWriter` append on a serial queue.
        /// Returns immediately without stalling for the blit or VideoToolbox encoder.
        pub fn append_wgpu_texture_slot(
            &mut self,
            tex: &wgpu::Texture,
            frame_index: i64,
            slot: usize,
        ) -> Result<()> {
            if self.handle.is_null() || self.finished {
                bail!("Native VideoToolbox encoder is already closed");
            }

            // SAFETY: `tex` remains alive and un-overwritten until `wait_slot_ready(slot)` returns.
            let mtl_tex_ptr = unsafe {
                tex.as_hal::<wgpu_hal::api::Metal, _, _>(|t| {
                    t.map(|mt| mt.raw_handle().as_ptr() as *mut c_void)
                })
            }
            .ok_or_else(|| anyhow!("wgpu texture is not backed by Metal"))?;

            if mtl_tex_ptr.is_null() {
                bail!("wgpu Metal texture pointer is null");
            }

            let mut err_buf = [0 as c_char; ERR_BUF_LEN];
            // SAFETY: `self.handle` is valid and `mtl_tex_ptr` points to a live `id<MTLTexture>`.
            let rc = unsafe {
                bebou_vt_append_metal_texture_slot(
                    self.handle,
                    mtl_tex_ptr,
                    frame_index,
                    slot as c_int,
                    err_buf.as_mut_ptr(),
                    ERR_BUF_LEN,
                )
            };
            if rc != 0 {
                bail!(
                    "Native VideoToolbox append frame {frame_index} failed: {}",
                    err_buf_to_string(&err_buf)
                );
            }
            Ok(())
        }

        /// Polls/waits for `sub_idx` on `device`, then submits the non-blocking unified-memory
        /// Metal blit + serial-queue VideoToolbox append for ring slot `slot`. Returns wait+submit ms.
        pub fn wait_and_append_wgpu_texture_slot(
            &mut self,
            device: &wgpu::Device,
            tex: &wgpu::Texture,
            sub_idx: wgpu::SubmissionIndex,
            frame_index: i64,
            slot: usize,
        ) -> Result<f64> {
            let t0 = Instant::now();
            device.poll(wgpu::Maintain::Poll);
            device.poll(wgpu::Maintain::WaitForSubmissionIndex(sub_idx));
            self.append_wgpu_texture_slot(tex, frame_index, slot)?;
            Ok(t0.elapsed().as_secs_f64() * 1000.0)
        }

        /// Swizzles and appends `tex` (must already have completed GPU rendering) into the
        /// VideoToolbox encoder at `frame_index` with zero CPU readback.
        pub fn append_wgpu_texture(&mut self, tex: &wgpu::Texture, frame_index: i64) -> Result<()> {
            if self.handle.is_null() || self.finished {
                bail!("Native VideoToolbox encoder is already closed");
            }

            // SAFETY: `tex` stays alive across the synchronous Metal blit inside `append`.
            let mtl_tex_ptr = unsafe {
                tex.as_hal::<wgpu_hal::api::Metal, _, _>(|t| {
                    t.map(|mt| mt.raw_handle().as_ptr() as *mut c_void)
                })
            }
            .ok_or_else(|| anyhow!("wgpu texture is not backed by Metal"))?;

            if mtl_tex_ptr.is_null() {
                bail!("wgpu Metal texture pointer is null");
            }

            let mut err_buf = [0 as c_char; ERR_BUF_LEN];
            // SAFETY: `self.handle` is valid and `mtl_tex_ptr` points to a live `id<MTLTexture>`.
            let rc = unsafe {
                bebou_vt_append_metal_texture(
                    self.handle,
                    mtl_tex_ptr,
                    frame_index,
                    err_buf.as_mut_ptr(),
                    ERR_BUF_LEN,
                )
            };
            if rc != 0 {
                bail!(
                    "Native VideoToolbox append frame {frame_index} failed: {}",
                    err_buf_to_string(&err_buf)
                );
            }
            Ok(())
        }

        /// Waits for `sub_idx` on `device` (since `wgpu-hal` 24 does not expose `Queue::raw_queue`),
        /// then runs the unified-memory Metal copy + VideoToolbox append. Returns wait+blit ms.
        pub fn wait_and_append_wgpu_texture(
            &mut self,
            device: &wgpu::Device,
            sub_idx: wgpu::SubmissionIndex,
            tex: &wgpu::Texture,
            frame_index: i64,
        ) -> Result<f64> {
            let t0 = Instant::now();
            device.poll(wgpu::Maintain::WaitForSubmissionIndex(sub_idx));
            self.append_wgpu_texture(tex, frame_index)?;
            Ok(t0.elapsed().as_secs_f64() * 1000.0)
        }

        /// Finalizes and flushes the MP4 container cleanly.
        pub fn finish(mut self) -> Result<()> {
            if self.handle.is_null() || self.finished {
                return Ok(());
            }
            self.finished = true;
            let mut err_buf = [0 as c_char; ERR_BUF_LEN];
            // SAFETY: `self.handle` is valid and owned by `self`.
            let rc = unsafe { bebou_vt_finish(self.handle, err_buf.as_mut_ptr(), ERR_BUF_LEN) };
            let ptr = std::mem::replace(&mut self.handle, std::ptr::null_mut());
            // SAFETY: `ptr` is non-null and released exactly once here (`Drop` sees null).
            unsafe { bebou_vt_destroy(ptr) };
            if rc != 0 {
                bail!("Native VideoToolbox finish failed: {}", err_buf_to_string(&err_buf));
            }
            Ok(())
        }
    }

    impl Drop for NativeVtEncoder {
        fn drop(&mut self) {
            if !self.handle.is_null() {
                let ptr = std::mem::replace(&mut self.handle, std::ptr::null_mut());
                // SAFETY: `ptr` is non-null and owned exclusively by `self`.
                unsafe { bebou_vt_destroy(ptr) };
            }
        }
    }
}

#[cfg(not(target_os = "macos"))]
mod imp {
    use std::path::Path;

    use anyhow::{Result, bail};

    /// Stub encoder on non-macOS targets where Apple VideoToolbox is unavailable.
    pub struct NativeVtEncoder;

    impl NativeVtEncoder {
        pub fn create(
            _out_path: &Path,
            _width: u32,
            _height: u32,
            _fps: f64,
            _bitrate_kbps: u32,
            _is_hevc: bool,
            _device: &wgpu::Device,
            _queue: &wgpu::Queue,
        ) -> Result<Self> {
            bail!("Native VideoToolbox zero-copy encoding is only available on macOS")
        }

        pub fn wait_slot_ready(&mut self, _slot: usize) {}

        pub fn append_wgpu_texture_slot(
            &mut self,
            _tex: &wgpu::Texture,
            _frame_index: i64,
            _slot: usize,
        ) -> Result<()> {
            bail!("Native VideoToolbox zero-copy encoding is only available on macOS")
        }

        pub fn wait_and_append_wgpu_texture_slot(
            &mut self,
            _device: &wgpu::Device,
            _tex: &wgpu::Texture,
            _sub_idx: wgpu::SubmissionIndex,
            _frame_index: i64,
            _slot: usize,
        ) -> Result<f64> {
            bail!("Native VideoToolbox zero-copy encoding is only available on macOS")
        }

        pub fn append_wgpu_texture(&mut self, _tex: &wgpu::Texture, _frame_index: i64) -> Result<()> {
            bail!("Native VideoToolbox zero-copy encoding is only available on macOS")
        }

        pub fn wait_and_append_wgpu_texture(
            &mut self,
            _device: &wgpu::Device,
            _sub_idx: wgpu::SubmissionIndex,
            _tex: &wgpu::Texture,
            _frame_index: i64,
        ) -> Result<f64> {
            bail!("Native VideoToolbox zero-copy encoding is only available on macOS")
        }

        pub fn finish(self) -> Result<()> {
            Ok(())
        }
    }
}

pub use imp::NativeVtEncoder;

/// Losslessly muxes an audio slice onto a video-only MP4 using `ffmpeg -c:v copy`.
pub fn mux_soundtrack_stream_copy(
    video_only_path: &Path,
    soundtrack_path: &Path,
    from_sec: f64,
    duration_sec: f64,
    out_path: &Path,
) -> Result<()> {
    let status = std::process::Command::new("ffmpeg")
        .arg("-y")
        .arg("-hide_banner")
        .arg("-loglevel")
        .arg("error")
        .arg("-i")
        .arg(video_only_path)
        .arg("-ss")
        .arg(format!("{from_sec:.6}"))
        .arg("-t")
        .arg(format!("{duration_sec:.6}"))
        .arg("-i")
        .arg(soundtrack_path)
        .args([
            "-map",
            "0:v:0",
            "-map",
            "1:a:0",
            "-c:v",
            "copy",
            "-c:a",
            "aac",
            "-b:a",
            "192k",
            "-movflags",
            "+faststart",
            "-shortest",
        ])
        .arg(out_path)
        .status()
        .context("Failed to spawn ffmpeg for lossless soundtrack mux")?;

    if !status.success() {
        anyhow::bail!("ffmpeg soundtrack stream-copy mux exited with {status}");
    }
    Ok(())
}
