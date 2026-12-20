#import <AVFoundation/AVFoundation.h>
#import <CoreMedia/CoreMedia.h>
#import <CoreVideo/CoreVideo.h>
#import <Foundation/Foundation.h>
#import <IOSurface/IOSurface.h>
#import <Metal/Metal.h>
#import <VideoToolbox/VideoToolbox.h>

#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>

#define BEBOU_VT_RING_SLOTS 3
#define BEBOU_VT_MAX_INFLIGHT 4

typedef struct BebouVtWriterHandle BebouVtWriter;

static NSString* const kCopyRgbaToBgraMSL =
    @"#include <metal_stdlib>\n"
     "using namespace metal;\n"
     "kernel void copy_rgba_to_bgra(\n"
     "    texture2d<half, access::read> src [[texture(0)]],\n"
     "    texture2d<half, access::write> dst [[texture(1)]],\n"
     "    uint2 gid [[thread_position_in_grid]]) {\n"
     "    if (gid.x < dst.get_width() && gid.y < dst.get_height()) {\n"
     "        dst.write(src.read(gid), gid);\n"
     "    }\n"
     "}\n";

static void set_err(char* buf, size_t len, NSString* msg) {
    if (buf == NULL || len == 0) {
        return;
    }
    const char* utf8 = (msg != nil && msg.length > 0) ? [msg UTF8String] : "unknown VideoToolbox error";
    snprintf(buf, len, "%s", utf8);
}

static void compute_timebase(double fps, int64_t* out_timescale, int64_t* out_step) {
    int64_t rounded = llround(fps);
    if (fabs(fps - (double)rounded) < 1e-4 && rounded >= 1 && rounded <= 240) {
        *out_timescale = rounded;
        *out_step = 1;
    } else if (fabs(fps - 24000.0 / 1001.0) < 0.01) {
        *out_timescale = 24000;
        *out_step = 1001;
    } else if (fabs(fps - 30000.0 / 1001.0) < 0.01) {
        *out_timescale = 30000;
        *out_step = 1001;
    } else if (fabs(fps - 60000.0 / 1001.0) < 0.01) {
        *out_timescale = 60000;
        *out_step = 1001;
    } else {
        int64_t ts = llround(fps * 1000.0);
        if (ts < 1000) {
            ts = 1000;
        }
        *out_timescale = ts;
        *out_step = 1000;
    }
}

@interface BebouVtWriterObj : NSObject {
@public
    dispatch_semaphore_t _slotBlitSem[BEBOU_VT_RING_SLOTS];
    BOOL _slotBlitPending[BEBOU_VT_RING_SLOTS];
}
@property(nonatomic, strong) AVAssetWriter* writer;
@property(nonatomic, strong) AVAssetWriterInput* input;
@property(nonatomic, strong) AVAssetWriterInputPixelBufferAdaptor* adaptor;
@property(nonatomic, strong) id<MTLDevice> device;
@property(nonatomic, strong) id<MTLCommandQueue> cmdQueue;
@property(nonatomic, strong) id<MTLComputePipelineState> swizzlePipeline;
@property(nonatomic, assign) CVMetalTextureCacheRef textureCache;
@property(nonatomic, strong) dispatch_queue_t encodeQueue;
@property(nonatomic, strong) dispatch_semaphore_t inFlightSem;
@property(nonatomic, strong) NSLock* errLock;
@property(nonatomic, copy) NSString* asyncError;
@property(nonatomic, assign) uint64_t framesEnqueued;
@property(nonatomic, assign) uint64_t framesAppended;
@property(nonatomic, assign) uint32_t width;
@property(nonatomic, assign) uint32_t height;
@property(nonatomic, assign) double fps;
@property(nonatomic, assign) int64_t timescale;
@property(nonatomic, assign) int64_t frameStep;
@property(nonatomic, assign) BOOL finished;
@end

static void record_async_err(BebouVtWriterObj* w, NSString* msg) {
    if (w == nil || msg == nil) {
        return;
    }
    [w.errLock lock];
    if (w.asyncError == nil) {
        w.asyncError = msg;
    }
    [w.errLock unlock];
}

static NSString* take_async_err(BebouVtWriterObj* w) {
    if (w == nil) {
        return nil;
    }
    [w.errLock lock];
    NSString* err = w.asyncError;
    [w.errLock unlock];
    return err;
}

@implementation BebouVtWriterObj

- (void)dealloc {
    if (!_finished && _writer != nil && _writer.status == AVAssetWriterStatusWriting) {
        [_writer cancelWriting];
    }
    if (_textureCache != NULL) {
        CVMetalTextureCacheFlush(_textureCache, 0);
        CFRelease(_textureCache);
        _textureCache = NULL;
    }
}

@end

BebouVtWriter* bebou_vt_create(
    const char* out_path,
    uint32_t width,
    uint32_t height,
    double fps,
    uint32_t bitrate_bps,
    uint32_t keyframe_interval,
    int is_hevc,
    void* mtl_device_ptr,
    char* err_buf,
    size_t err_buf_len) {
    @autoreleasepool {
        if (out_path == NULL || out_path[0] == '\0') {
            set_err(err_buf, err_buf_len, @"output path is empty");
            return NULL;
        }
        if (width < 2 || height < 2 || (width % 2) != 0 || (height % 2) != 0) {
            set_err(err_buf, err_buf_len,
                    [NSString stringWithFormat:@"VideoToolbox requires even dimensions >= 2, got %ux%u",
                                               width, height]);
            return NULL;
        }
        if (!(fps > 0.0) || !isfinite(fps)) {
            set_err(err_buf, err_buf_len, @"fps must be finite and > 0");
            return NULL;
        }
        if (mtl_device_ptr == NULL) {
            set_err(err_buf, err_buf_len, @"Metal device pointer is NULL");
            return NULL;
        }

        id<MTLDevice> device = (__bridge id<MTLDevice>)mtl_device_ptr;
        NSString* pathStr = [NSString stringWithUTF8String:out_path];
        if (pathStr == nil) {
            set_err(err_buf, err_buf_len, @"output path is not valid UTF-8");
            return NULL;
        }
        NSURL* outUrl = [NSURL fileURLWithPath:pathStr];

        // AVAssetWriter fails with AVErrorFileAlreadyExists if target path exists.
        NSFileManager* fm = [NSFileManager defaultManager];
        if ([fm fileExistsAtPath:pathStr]) {
            NSError* rmErr = nil;
            if (![fm removeItemAtURL:outUrl error:&rmErr]) {
                set_err(err_buf, err_buf_len,
                        [NSString stringWithFormat:@"failed to replace existing file: %@",
                                                   rmErr.localizedDescription]);
                return NULL;
            }
        }

        NSError* writerErr = nil;
        AVAssetWriter* writer = [AVAssetWriter assetWriterWithURL:outUrl
                                                         fileType:AVFileTypeMPEG4
                                                            error:&writerErr];
        if (writer == nil || writerErr != nil) {
            set_err(err_buf, err_buf_len,
                    [NSString stringWithFormat:@"AVAssetWriter init failed: %@",
                                               writerErr.localizedDescription]);
            return NULL;
        }
        writer.shouldOptimizeForNetworkUse = YES;

        uint32_t gop = keyframe_interval > 0 ? keyframe_interval : 60;
        NSMutableDictionary* compression = [NSMutableDictionary dictionaryWithDictionary:@{
            AVVideoAverageBitRateKey : @(bitrate_bps > 0 ? bitrate_bps : 14000000u),
            AVVideoMaxKeyFrameIntervalKey : @(gop),
            AVVideoExpectedSourceFrameRateKey : @(fps),
            AVVideoAllowFrameReorderingKey : @YES,
        }];
        if (!is_hevc) {
            compression[AVVideoProfileLevelKey] = AVVideoProfileLevelH264HighAutoLevel;
        }

        NSDictionary* videoSettings = @{
            AVVideoCodecKey : is_hevc ? AVVideoCodecTypeHEVC : AVVideoCodecTypeH264,
            AVVideoWidthKey : @(width),
            AVVideoHeightKey : @(height),
            AVVideoColorPropertiesKey : @{
                AVVideoColorPrimariesKey : AVVideoColorPrimaries_ITU_R_709_2,
                AVVideoTransferFunctionKey : AVVideoTransferFunction_ITU_R_709_2,
                AVVideoYCbCrMatrixKey : AVVideoYCbCrMatrix_ITU_R_709_2,
            },
            AVVideoCompressionPropertiesKey : compression,
        };

        if (![writer canApplyOutputSettings:videoSettings forMediaType:AVMediaTypeVideo]) {
            set_err(err_buf, err_buf_len,
                    @"AVAssetWriter rejected requested VideoToolbox output settings");
            return NULL;
        }

        AVAssetWriterInput* input = [AVAssetWriterInput assetWriterInputWithMediaType:AVMediaTypeVideo
                                                                       outputSettings:videoSettings];
        input.expectsMediaDataInRealTime = NO;
        if (![writer canAddInput:input]) {
            set_err(err_buf, err_buf_len, @"AVAssetWriter cannot add video input");
            return NULL;
        }
        [writer addInput:input];

        NSDictionary* pbAttrs = @{
            (__bridge NSString*)kCVPixelBufferPixelFormatTypeKey : @(kCVPixelFormatType_32BGRA),
            (__bridge NSString*)kCVPixelBufferWidthKey : @(width),
            (__bridge NSString*)kCVPixelBufferHeightKey : @(height),
            (__bridge NSString*)kCVPixelBufferMetalCompatibilityKey : @YES,
            (__bridge NSString*)kCVPixelBufferIOSurfacePropertiesKey : @{},
        };

        AVAssetWriterInputPixelBufferAdaptor* adaptor =
            [AVAssetWriterInputPixelBufferAdaptor assetWriterInputPixelBufferAdaptorWithAssetWriterInput:input
                                                                             sourcePixelBufferAttributes:pbAttrs];

        CVMetalTextureCacheRef texCache = NULL;
        CVReturn cvRet = CVMetalTextureCacheCreate(kCFAllocatorDefault, NULL, device, NULL, &texCache);
        if (cvRet != kCVReturnSuccess || texCache == NULL) {
            set_err(err_buf, err_buf_len,
                    [NSString stringWithFormat:@"CVMetalTextureCacheCreate failed (%d)", cvRet]);
            return NULL;
        }

        NSError* shaderErr = nil;
        id<MTLLibrary> lib = [device newLibraryWithSource:kCopyRgbaToBgraMSL
                                                  options:nil
                                                    error:&shaderErr];
        if (lib == nil || shaderErr != nil) {
            CFRelease(texCache);
            set_err(err_buf, err_buf_len,
                    [NSString stringWithFormat:@"Metal library compile failed: %@",
                                               shaderErr.localizedDescription]);
            return NULL;
        }

        id<MTLFunction> fn = [lib newFunctionWithName:@"copy_rgba_to_bgra"];
        if (fn == nil) {
            CFRelease(texCache);
            set_err(err_buf, err_buf_len, @"copy_rgba_to_bgra kernel not found");
            return NULL;
        }

        NSError* psoErr = nil;
        id<MTLComputePipelineState> pso = [device newComputePipelineStateWithFunction:fn error:&psoErr];
        if (pso == nil || psoErr != nil) {
            CFRelease(texCache);
            set_err(err_buf, err_buf_len,
                    [NSString stringWithFormat:@"Metal compute pipeline init failed: %@",
                                               psoErr.localizedDescription]);
            return NULL;
        }

        id<MTLCommandQueue> cmdQueue = [device newCommandQueue];
        if (cmdQueue == nil) {
            CFRelease(texCache);
            set_err(err_buf, err_buf_len, @"failed to create Metal command queue");
            return NULL;
        }

        if (![writer startWriting]) {
            CFRelease(texCache);
            set_err(err_buf, err_buf_len,
                    [NSString stringWithFormat:@"AVAssetWriter startWriting failed: %@",
                                               writer.error.localizedDescription]);
            return NULL;
        }
        [writer startSessionAtSourceTime:kCMTimeZero];

        int64_t timescale = 60;
        int64_t frameStep = 1;
        compute_timebase(fps, &timescale, &frameStep);

        BebouVtWriterObj* obj = [[BebouVtWriterObj alloc] init];
        obj.writer = writer;
        obj.input = input;
        obj.adaptor = adaptor;
        obj.device = device;
        obj.cmdQueue = cmdQueue;
        obj.swizzlePipeline = pso;
        obj.textureCache = texCache;
        obj.encodeQueue = dispatch_queue_create("bebou.vt.encode", DISPATCH_QUEUE_SERIAL);
        obj.inFlightSem = dispatch_semaphore_create(BEBOU_VT_MAX_INFLIGHT);
        obj.errLock = [[NSLock alloc] init];
        obj.asyncError = nil;
        obj.framesEnqueued = 0;
        obj.framesAppended = 0;
        for (int i = 0; i < BEBOU_VT_RING_SLOTS; ++i) {
            obj->_slotBlitSem[i] = dispatch_semaphore_create(0);
            obj->_slotBlitPending[i] = NO;
        }
        obj.width = width;
        obj.height = height;
        obj.fps = fps;
        obj.timescale = timescale;
        obj.frameStep = frameStep;
        obj.finished = NO;

        return (BebouVtWriter*)CFBridgingRetain(obj);
    }
}

void bebou_vt_wait_slot(BebouVtWriter* handle, uint32_t slot) {
    if (handle == NULL) {
        return;
    }
    BebouVtWriterObj* w = (__bridge BebouVtWriterObj*)handle;
    uint32_t s = slot % BEBOU_VT_RING_SLOTS;
    if (w->_slotBlitPending[s]) {
        dispatch_semaphore_wait(w->_slotBlitSem[s], DISPATCH_TIME_FOREVER);
        w->_slotBlitPending[s] = NO;
    }
}

int bebou_vt_append_metal_texture_slot(
    BebouVtWriter* handle,
    void* src_mtl_texture_ptr,
    int64_t frame_index,
    int slot,
    char* err_buf,
    size_t err_buf_len) {
    @autoreleasepool {
        if (handle == NULL) {
            set_err(err_buf, err_buf_len, @"writer handle is NULL");
            return -1;
        }
        if (src_mtl_texture_ptr == NULL) {
            set_err(err_buf, err_buf_len, @"source MTLTexture pointer is NULL");
            return -1;
        }

        BebouVtWriterObj* w = (__bridge BebouVtWriterObj*)handle;
        if (w.finished) {
            set_err(err_buf, err_buf_len, @"writer already finished");
            return -1;
        }

        NSString* priorErr = take_async_err(w);
        if (priorErr != nil) {
            set_err(err_buf, err_buf_len, priorErr);
            return -1;
        }

        int useSlot = (slot >= 0) ? (slot % BEBOU_VT_RING_SLOTS) : -1;
        if (useSlot >= 0 && w->_slotBlitPending[useSlot]) {
            dispatch_semaphore_wait(w->_slotBlitSem[useSlot], DISPATCH_TIME_FOREVER);
            w->_slotBlitPending[useSlot] = NO;
        }

        // Bound in-flight CVPixelBuffers so unified-memory usage stays tiny while overlapping VideoToolbox.
        dispatch_semaphore_wait(w.inFlightSem, DISPATCH_TIME_FOREVER);

        priorErr = take_async_err(w);
        if (priorErr != nil) {
            dispatch_semaphore_signal(w.inFlightSem);
            set_err(err_buf, err_buf_len, priorErr);
            return -1;
        }

        CVPixelBufferPoolRef pool = w.adaptor.pixelBufferPool;
        if (pool == NULL) {
            dispatch_semaphore_signal(w.inFlightSem);
            set_err(err_buf, err_buf_len,
                    [NSString stringWithFormat:@"pixelBufferPool unavailable (status=%ld): %@",
                                               (long)w.writer.status,
                                               w.writer.error.localizedDescription]);
            return -1;
        }

        CVPixelBufferRef pb = NULL;
        CVReturn poolRet = kCVReturnError;
        for (int tries = 0; tries < 25000; ++tries) {
            poolRet = CVPixelBufferPoolCreatePixelBuffer(kCFAllocatorDefault, pool, &pb);
            if (poolRet == kCVReturnSuccess && pb != NULL) {
                break;
            }
            if (poolRet != kCVReturnWouldExceedAllocationThreshold) {
                break;
            }
            usleep(200);
        }
        if (poolRet != kCVReturnSuccess || pb == NULL) {
            dispatch_semaphore_signal(w.inFlightSem);
            set_err(err_buf, err_buf_len,
                    [NSString stringWithFormat:@"CVPixelBufferPoolCreatePixelBuffer failed (%d)",
                                               poolRet]);
            return -1;
        }

        CVMetalTextureRef cvDstTex = NULL;
        CVReturn texRet = CVMetalTextureCacheCreateTextureFromImage(
            kCFAllocatorDefault,
            w.textureCache,
            pb,
            NULL,
            MTLPixelFormatBGRA8Unorm,
            w.width,
            w.height,
            0,
            &cvDstTex);
        if (texRet != kCVReturnSuccess || cvDstTex == NULL) {
            CVPixelBufferRelease(pb);
            dispatch_semaphore_signal(w.inFlightSem);
            set_err(err_buf, err_buf_len,
                    [NSString stringWithFormat:@"CVMetalTextureCacheCreateTextureFromImage failed (%d)",
                                               texRet]);
            return -1;
        }

        id<MTLTexture> srcTex = (__bridge id<MTLTexture>)src_mtl_texture_ptr;
        id<MTLTexture> dstTex = CVMetalTextureGetTexture(cvDstTex);
        if (dstTex == nil) {
            CFRelease(cvDstTex);
            CVPixelBufferRelease(pb);
            dispatch_semaphore_signal(w.inFlightSem);
            set_err(err_buf, err_buf_len, @"CVMetalTextureGetTexture returned nil");
            return -1;
        }
        if (srcTex.width < w.width || srcTex.height < w.height) {
            CFRelease(cvDstTex);
            CVPixelBufferRelease(pb);
            dispatch_semaphore_signal(w.inFlightSem);
            set_err(err_buf, err_buf_len,
                    [NSString stringWithFormat:@"source texture %lux%lu smaller than encoder %ux%u",
                                               (unsigned long)srcTex.width,
                                               (unsigned long)srcTex.height,
                                               w.width,
                                               w.height]);
            return -1;
        }

        // Pure GPU-to-GPU unified-memory RGBA8 -> BGRA8 swizzle copy into the IOSurface.
        id<MTLCommandBuffer> cmdBuf = [w.cmdQueue commandBuffer];
        id<MTLComputeCommandEncoder> enc = [cmdBuf computeCommandEncoder];
        [enc setComputePipelineState:w.swizzlePipeline];
        [enc setTexture:srcTex atIndex:0];
        [enc setTexture:dstTex atIndex:1];
        MTLSize tg = MTLSizeMake(16, 16, 1);
        MTLSize groups = MTLSizeMake((w.width + 15) / 16, (w.height + 15) / 16, 1);
        [enc dispatchThreadgroups:groups threadsPerThreadgroup:tg];
        [enc endEncoding];

        // Signal slot reuse immediately when the ~0.08ms Metal blit finishes, independent of VideoToolbox backpressure.
        if (useSlot >= 0) {
            dispatch_semaphore_t slotSem = w->_slotBlitSem[useSlot];
            w->_slotBlitPending[useSlot] = YES;
            [cmdBuf addCompletedHandler:^(id<MTLCommandBuffer> _Nonnull cb) {
                (void)cb;
                dispatch_semaphore_signal(slotSem);
            }];
        }

        [cmdBuf commit];
        w.framesEnqueued += 1;

        CMTime pts = CMTimeMake(frame_index * w.frameStep, (int32_t)w.timescale);
        // Serial FIFO queue guarantees strict chronological presentation order while overlapping blit wait + VT encode.
        dispatch_async(w.encodeQueue, ^{
            @autoreleasepool {
                [cmdBuf waitUntilCompleted];
                NSError* cmdErr = cmdBuf.error;
                CFRelease(cvDstTex);
                if (cmdErr != nil) {
                    record_async_err(
                        w,
                        [NSString stringWithFormat:@"Metal copy_rgba_to_bgra failed: %@",
                                                   cmdErr.localizedDescription]);
                    CVPixelBufferRelease(pb);
                    dispatch_semaphore_signal(w.inFlightSem);
                    return;
                }

                if (take_async_err(w) != nil) {
                    CVPixelBufferRelease(pb);
                    dispatch_semaphore_signal(w.inFlightSem);
                    return;
                }

                int waits = 0;
                while (!w.input.readyForMoreMediaData) {
                    if (w.writer.status != AVAssetWriterStatusWriting) {
                        record_async_err(
                            w,
                            [NSString stringWithFormat:@"AVAssetWriter aborted: %@",
                                                       w.writer.error.localizedDescription]);
                        CVPixelBufferRelease(pb);
                        dispatch_semaphore_signal(w.inFlightSem);
                        return;
                    }
                    if (++waits > 75000) {
                        record_async_err(w, @"timed out waiting for VideoToolbox input readiness");
                        CVPixelBufferRelease(pb);
                        dispatch_semaphore_signal(w.inFlightSem);
                        return;
                    }
                    usleep(200);
                }

                BOOL ok = [w.adaptor appendPixelBuffer:pb withPresentationTime:pts];
                CVPixelBufferRelease(pb);
                if (!ok) {
                    record_async_err(
                        w,
                        [NSString stringWithFormat:@"appendPixelBuffer failed (status=%ld): %@",
                                                   (long)w.writer.status,
                                                   w.writer.error.localizedDescription]);
                } else {
                    w.framesAppended += 1;
                }
                dispatch_semaphore_signal(w.inFlightSem);
            }
        });

        // Legacy single-texture callers reuse `srcTex` immediately on return; wait for blit only.
        if (useSlot < 0) {
            [cmdBuf waitUntilCompleted];
        }

        return 0;
    }
}

int bebou_vt_append_metal_texture(
    BebouVtWriter* handle,
    void* src_mtl_texture_ptr,
    int64_t frame_index,
    char* err_buf,
    size_t err_buf_len) {
    return bebou_vt_append_metal_texture_slot(
        handle, src_mtl_texture_ptr, frame_index, -1, err_buf, err_buf_len);
}

int bebou_vt_finish(BebouVtWriter* handle, char* err_buf, size_t err_buf_len) {
    @autoreleasepool {
        if (handle == NULL) {
            set_err(err_buf, err_buf_len, @"writer handle is NULL");
            return -1;
        }

        BebouVtWriterObj* w = (__bridge BebouVtWriterObj*)handle;
        if (w.finished) {
            return 0;
        }
        w.finished = YES;

        // Drain all async Metal blit waits and serial VideoToolbox appends before finalizing.
        if (w.encodeQueue != nil) {
            dispatch_sync(w.encodeQueue, ^{});
        }

        NSString* asyncErr = take_async_err(w);
        if (asyncErr != nil) {
            if (w.writer.status == AVAssetWriterStatusWriting) {
                [w.writer cancelWriting];
            }
            set_err(err_buf, err_buf_len, asyncErr);
            return -1;
        }

        if (w.writer.status != AVAssetWriterStatusWriting) {
            set_err(err_buf, err_buf_len,
                    [NSString stringWithFormat:@"AVAssetWriter cannot finish (status=%ld): %@",
                                               (long)w.writer.status,
                                               w.writer.error.localizedDescription]);
            return -1;
        }

        [w.input markAsFinished];
        dispatch_semaphore_t sem = dispatch_semaphore_create(0);
        [w.writer finishWritingWithCompletionHandler:^{
            dispatch_semaphore_signal(sem);
        }];
        dispatch_time_t timeout = dispatch_time(DISPATCH_TIME_NOW, 60LL * NSEC_PER_SEC);
        if (dispatch_semaphore_wait(sem, timeout) != 0) {
            [w.writer cancelWriting];
            set_err(err_buf, err_buf_len, @"timed out waiting for AVAssetWriter finishWriting");
            return -1;
        }

        if (w.textureCache != NULL) {
            CVMetalTextureCacheFlush(w.textureCache, 0);
        }

        if (w.writer.status != AVAssetWriterStatusCompleted) {
            set_err(err_buf, err_buf_len,
                    [NSString stringWithFormat:@"AVAssetWriter finish failed (status=%ld): %@",
                                               (long)w.writer.status,
                                               w.writer.error.localizedDescription]);
            return -1;
        }

        return 0;
    }
}

void bebou_vt_destroy(BebouVtWriter* handle) {
    if (handle == NULL) {
        return;
    }
    @autoreleasepool {
        BebouVtWriterObj* w = (__bridge_transfer BebouVtWriterObj*)handle;
        if (!w.finished && w.writer != nil && w.writer.status == AVAssetWriterStatusWriting) {
            [w.writer cancelWriting];
        }
        if (w.encodeQueue != nil) {
            dispatch_sync(w.encodeQueue, ^{});
        }
        w = nil;
    }
}
