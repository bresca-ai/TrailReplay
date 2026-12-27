import { ArrayBufferTarget, Muxer, StreamTarget } from 'mp4-muxer';

export interface Mp4CanvasEncoderOptions {
  width: number;
  height: number;
  fps: number;
  bitrate: number;
  /** Upper bound used to reserve Fast Start metadata without retaining media. */
  expectedFrameCount?: number;
  fileHandle?: FileSystemFileHandle;
}

export interface Mp4CanvasEncoder {
  /** The exact WebCodecs configuration selected after capability probing. */
  readonly config: Readonly<VideoEncoderConfig>;
  /** Whether the selected encoder config requested hardware acceleration. */
  readonly hardwareAccelerated: boolean;
  readonly diskBacked: boolean;
  /**
   * Encode the current contents of the canvas at the given presentation time
   * (microseconds on the output timeline). Deterministic exports pass the fixed
   * frame timestamp, while the legacy recorder path uses elapsed wall time.
   */
  encodeCanvas(canvas: HTMLCanvasElement, timestampMicros: number, durationMicros?: number): Promise<void>;
  /** Number of frames still queued in the encoder (for backpressure decisions). */
  pendingFrames(): number;
  /** Flush, mux and return the finished MP4 as a Blob. */
  finalize(): Promise<Blob>;
  /** Abort without producing a file (e.g. on cancel). */
  close(): void;
}

export interface HeadlessFrameSink {
  init: (config: { width: number; height: number; fps: number }) => Promise<void>;
  pushFrame: (jpegBase64: string) => Promise<void>;
  finish: () => Promise<void>;
  abort: () => Promise<void>;
}

declare global {
  interface Window {
    __TRAILREPLAY_FRAME_SINK__?: HeadlessFrameSink;
  }
}

export function isHeadlessFrameSinkAvailable(): boolean {
  return typeof window !== 'undefined' && Boolean(window.__TRAILREPLAY_FRAME_SINK__);
}

// Hardware H.264 encoding produces a clean, seekable MP4 with a real moov/duration,
// which avoids the "freezes after the first fragment" problem of MediaRecorder fMP4.
export function isWebCodecsMp4Supported(): boolean {
  return isHeadlessFrameSinkAvailable()
    || (typeof window !== 'undefined'
      && typeof VideoEncoder !== 'undefined'
      && typeof VideoFrame !== 'undefined');
}

interface AvcLevel {
  idc: number;
  maxMacroblocksPerFrame: number;
  maxMacroblocksPerSecond: number;
}

// Prefer widely supported levels first. Level 5.2 is probed only when needed
// (such as 4K60), and remains subject to the browser's capability check.
const WINDOWS_AVC_LEVELS: AvcLevel[] = [
  { idc: 0x1f, maxMacroblocksPerFrame: 3_600, maxMacroblocksPerSecond: 108_000 }, // 3.1
  { idc: 0x20, maxMacroblocksPerFrame: 5_120, maxMacroblocksPerSecond: 216_000 }, // 3.2
  { idc: 0x28, maxMacroblocksPerFrame: 8_192, maxMacroblocksPerSecond: 245_760 }, // 4.0
  { idc: 0x2a, maxMacroblocksPerFrame: 8_704, maxMacroblocksPerSecond: 522_240 }, // 4.2
  { idc: 0x32, maxMacroblocksPerFrame: 22_080, maxMacroblocksPerSecond: 589_824 }, // 5.0
  { idc: 0x33, maxMacroblocksPerFrame: 36_864, maxMacroblocksPerSecond: 983_040 }, // 5.1
  { idc: 0x34, maxMacroblocksPerFrame: 36_864, maxMacroblocksPerSecond: 2_073_600 }, // 5.2
];

// H.264 codec strings from the lowest valid level upward, probing High, Main,
// then Constrained Baseline at each level. Unsupported configurations are
// rejected by the browser capability check before encoding.
export function getAvcCodecCandidates(width: number, height: number, fps: number): string[] {
  if (![width, height, fps].every((value) => Number.isFinite(value) && value > 0)) return [];

  const macroblocksPerFrame = Math.ceil(width / 16) * Math.ceil(height / 16);
  const macroblocksPerSecond = macroblocksPerFrame * fps;
  const firstValidLevel = WINDOWS_AVC_LEVELS.findIndex((level) => (
    macroblocksPerFrame <= level.maxMacroblocksPerFrame
    && macroblocksPerSecond <= level.maxMacroblocksPerSecond
  ));
  if (firstValidLevel < 0) return [];

  return WINDOWS_AVC_LEVELS.slice(firstValidLevel).flatMap(({ idc }) => {
    const level = idc.toString(16).padStart(2, '0').toUpperCase();
    return [`avc1.6400${level}`, `avc1.4D40${level}`, `avc1.42E0${level}`];
  });
}

async function resolveSupportedConfig(
  options: Mp4CanvasEncoderOptions
): Promise<{ config: VideoEncoderConfig; hardwareAccelerated: boolean } | null> {
  const candidates = getAvcCodecCandidates(options.width, options.height, options.fps);
  const preferences: Array<{ hardwareAcceleration: HardwareAcceleration; isHardware: boolean }> = [
    { hardwareAcceleration: 'prefer-hardware', isHardware: true },
    { hardwareAcceleration: 'no-preference', isHardware: false },
  ];

  const latencyModes: LatencyMode[] = ['realtime', 'quality'];

  for (const { hardwareAcceleration, isHardware } of preferences) {
    for (const latencyMode of latencyModes) {
      for (const codec of candidates) {
        const config: VideoEncoderConfig = {
          codec,
          width: options.width,
          height: options.height,
          bitrate: options.bitrate,
          framerate: options.fps,
          avc: { format: 'avc' },
          hardwareAcceleration,
          // Disable B-frame reordering (`realtime`) so encoded chunks arrive in
          // strictly monotonic presentation/decode order (PTS === DTS). `mp4-muxer`
          // writes unsigned `ctts` v0 offsets and rejects non-monotonic DTS from
          // quality-mode B-frames (e.g. AMD AMF on Windows and Firefox).
          latencyMode,
          bitrateMode: 'variable',
          alpha: 'discard',
        };
        try {
          const support = await VideoEncoder.isConfigSupported(config);
          if (support.supported) {
            return { config, hardwareAccelerated: isHardware };
          }
        } catch {
          // Try the next candidate codec.
        }
      }
    }
  }
  return null;
}

export async function probeHardwareMp4Support(
  options: Pick<Mp4CanvasEncoderOptions, 'width' | 'height' | 'fps' | 'bitrate'>
): Promise<boolean> {
  if (!isWebCodecsMp4Supported()) return false;
  const resolved = await resolveSupportedConfig(options);
  return resolved?.hardwareAccelerated ?? false;
}

/**
 * Largest single part handed to the Blob constructor. Firefox rejects any one
 * ArrayBuffer or view over 2 GB ("can't be an ArrayBuffer or an
 * ArrayBufferView larger than 2 GB"), which a long Studio export reaches when
 * it is assembled in memory — Firefox has no file picker to stream it to disk.
 * The Blob itself may be larger; only each part is limited.
 */
export const MAX_BLOB_PART_BYTES = 512 * 1024 * 1024;

/** Wraps a buffer in a Blob as views of at most `maxPartBytes`, without copying it. */
export function blobFromLargeBuffer(buffer: ArrayBuffer, type: string, maxPartBytes = MAX_BLOB_PART_BYTES): Blob {
  const parts: Uint8Array<ArrayBuffer>[] = [];
  for (let offset = 0; offset < buffer.byteLength; offset += maxPartBytes) {
    parts.push(new Uint8Array(buffer, offset, Math.min(maxPartBytes, buffer.byteLength - offset)));
  }
  return new Blob(parts, { type });
}

async function createHeadlessFrameSinkEncoder(
  options: Mp4CanvasEncoderOptions,
  sink: HeadlessFrameSink,
): Promise<Mp4CanvasEncoder> {
  await sink.init({ width: options.width, height: options.height, fps: options.fps });
  let finalized = false;

  return {
    config: Object.freeze({
      codec: 'avc1.640033',
      width: options.width,
      height: options.height,
      bitrate: options.bitrate,
      framerate: options.fps,
    }),
    hardwareAccelerated: true,
    diskBacked: true,
    async encodeCanvas(canvas) {
      if (finalized) throw new Error('Cannot encode a frame after the MP4 encoder has finished');
      const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
      const commaIdx = dataUrl.indexOf(',');
      const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
      await sink.pushFrame(base64);
    },
    pendingFrames() {
      return 0;
    },
    async finalize() {
      if (finalized) throw new Error('The MP4 encoder has already finished');
      finalized = true;
      await sink.finish();
      return new Blob([], { type: 'video/mp4' });
    },
    close() {
      if (finalized) return;
      finalized = true;
      void sink.abort().catch(() => {});
    },
  };
}

export async function createMp4CanvasEncoder(
  options: Mp4CanvasEncoderOptions
): Promise<Mp4CanvasEncoder | null> {
  if (isHeadlessFrameSinkAvailable() && window.__TRAILREPLAY_FRAME_SINK__) {
    return createHeadlessFrameSinkEncoder(options, window.__TRAILREPLAY_FRAME_SINK__);
  }
  if (!isWebCodecsMp4Supported()) return null;

  const isHeadless = typeof window !== 'undefined'
    && new URLSearchParams(window.location.search).get('headlessRender') === '1';
  const effectiveOptions: Mp4CanvasEncoderOptions = isHeadless
    ? { ...options, bitrate: Math.min(options.bitrate, 10_000_000) }
    : options;

  const resolved = await resolveSupportedConfig(effectiveOptions);
  if (!resolved) return null;
  const { config, hardwareAccelerated } = resolved;

  const expectedFrameCount = options.expectedFrameCount;
  const fastStart = Number.isSafeInteger(expectedFrameCount) && expectedFrameCount! > 0
    ? { expectedVideoChunks: expectedFrameCount }
    : false;
  const stream = options.fileHandle ? await options.fileHandle.createWritable() : null;
  let writes = Promise.resolve();
  let writeError: unknown = null;
  const target = stream ? new StreamTarget({
    chunked: true,
    chunkSize: 4 * 1024 * 1024,
    onData(data, position) {
      // The muxer callback is synchronous. Serialize writes and wait for them
      // before accepting another frame so a slow disk cannot grow the queue.
      const bytes = new Uint8Array(data);
      writes = writes.then(async () => {
        if (writeError) return;
        try { await stream.write({ type: 'write', position, data: bytes }); }
        catch (error) { writeError = error; }
      });
    },
  }) : new ArrayBufferTarget();
  const drainWrites = async () => {
    await writes;
    if (writeError) throw writeError;
  };
  let muxer: Muxer<ArrayBufferTarget | StreamTarget>;
  try {
    muxer = new Muxer({
      target,
      video: {
        codec: 'avc',
        width: options.width,
        height: options.height,
        // No frameRate: timestamps are real elapsed time (variable spacing), so we
        // don't want the muxer snapping them to a fixed fps grid.
      },
      // Never use `in-memory`: it retains every media chunk and previously caused
      // severe memory pressure on long exports. When the caller can provide a
      // safe chunk-count upper bound, mp4-muxer reserves only lightweight moov
      // metadata at the front; otherwise this remains a regular, seekable MP4
      // with moov at the end.
      fastStart,
      // Some encoders return a nonzero first timestamp even when we submit
      // frame zero. Start the MP4 at zero and preserve the spacing between chunks.
      firstTimestampBehavior: 'offset',
    });
  } catch (error) {
    if (stream) await stream.abort().catch(() => undefined);
    throw error;
  }

  let encoderError: Error | null = null;
  let submittedFrameCount = 0;
  let encodedChunkCount = 0;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      try {
        muxer.addVideoChunk(chunk, meta);
        encodedChunkCount += 1;
      } catch (error) {
        encoderError = error instanceof Error ? error : new Error(String(error));
      }
    },
    error: (error) => {
      encoderError = error instanceof Error ? error : new Error(String(error));
    },
  });
  try {
    encoder.configure(config);
  } catch (error) {
    if (encoder.state !== 'closed') encoder.close();
    if (stream) await stream.abort().catch(() => undefined);
    throw error;
  }

  const frameDurationMicros = Math.round(1_000_000 / options.fps);
  const keyFrameIntervalMicros = 2_000_000; // Force a keyframe at least every 2s.
  // `encodeQueueSize` only counts encode requests that the codec has not yet
  // accepted. It does not count raw frames retained inside the hardware
  // encoder for quality-mode lookahead. Those frames keep their GPU-backed
  // canvas copies alive even after our VideoFrame wrapper is closed. Bound
  // that hidden pipeline by flushing after roughly 64 MiB of submitted RGBA
  // pixels (and at least every eight frames for smaller exports).
  const rawFrameBytes = options.width * options.height * 4;
  const maxFramesBetweenFlushes = Math.max(
    1,
    Math.min(8, Math.floor((64 * 1024 * 1024) / rawFrameBytes)),
  );
  let lastTimestampMicros = -1;
  let lastKeyframeMicros = -keyFrameIntervalMicros;
  let framesSinceFlush = 0;
  let finalized = false;

  return {
    config: Object.freeze({ ...config }),
    hardwareAccelerated,
    diskBacked: stream !== null,
    async encodeCanvas(canvas, timestampMicros, durationMicros = frameDurationMicros) {
      if (finalized) throw new Error('Cannot encode a frame after the MP4 encoder has finished');
      if (encoderError) throw encoderError;
      if (encoder.state !== 'configured') {
        throw new Error(`Cannot encode a frame while the video encoder is ${encoder.state}`);
      }

      if (!Number.isFinite(timestampMicros)) throw new Error('Frame timestamp must be finite');
      if (!Number.isFinite(durationMicros) || durationMicros <= 0) {
        throw new Error('Frame duration must be a positive finite number');
      }
      const timestamp = Math.max(0, Math.round(timestampMicros));
      if (timestamp <= lastTimestampMicros) {
        throw new Error(`Frame timestamp ${timestamp} must be greater than ${lastTimestampMicros}`);
      }

      const keyFrame = timestamp - lastKeyframeMicros >= keyFrameIntervalMicros;

      const frame = new VideoFrame(canvas, {
        timestamp,
        duration: Math.max(1, Math.round(durationMicros)),
      });
      try {
        encoder.encode(frame, { keyFrame });
        lastTimestampMicros = timestamp;
        if (keyFrame) lastKeyframeMicros = timestamp;
        submittedFrameCount += 1;
      } finally {
        frame.close();
      }
      framesSinceFlush += 1;

      // A fixed-frame export must never turn encoder pressure into a missing
      // output frame. `flush()` emits internal pending output as well as queued
      // requests, releasing the codec's references to the submitted canvases.
      // The queue-size condition remains useful on unusually slow encoders;
      // the frame budget handles fast-accepting encoders with deep lookahead.
      if (encoder.encodeQueueSize >= 8 || framesSinceFlush >= maxFramesBetweenFlushes) {
        await encoder.flush();
        framesSinceFlush = 0;
        if (encoderError) throw encoderError;
      }
      await drainWrites();
    },
    pendingFrames() {
      return encoder.encodeQueueSize;
    },
    async finalize() {
      if (finalized) throw new Error('The MP4 encoder has already finished');
      finalized = true;
      try {
        await encoder.flush();
        if (encoderError) throw encoderError;
        if (encodedChunkCount !== submittedFrameCount) {
          throw new Error(
            `Video encoder dropped frames: submitted ${submittedFrameCount}, encoded ${encodedChunkCount}`,
          );
        }
        muxer.finalize();
        await drainWrites();
        if (stream && options.fileHandle) {
          await stream.close();
          return await options.fileHandle.getFile();
        }
        return blobFromLargeBuffer((target as ArrayBufferTarget).buffer, 'video/mp4');
      } catch (error) {
        if (stream) await stream.abort().catch(() => undefined);
        throw error;
      } finally {
        if (encoder.state !== 'closed') encoder.close();
      }
    },
    close() {
      finalized = true;
      if (stream) void writes.then(() => stream.abort()).catch(() => undefined);
      try {
        if (encoder.state !== 'closed') encoder.close();
      } catch {
        // Already closed.
      }
    },
  };
}
