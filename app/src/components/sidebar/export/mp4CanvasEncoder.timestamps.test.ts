import { afterEach, expect, it, vi } from 'vitest';
import { createMp4CanvasEncoder } from './mp4CanvasEncoder';

afterEach(() => {
  vi.unstubAllGlobals();
});

it('muxes MP4 when the encoder shifts the output timestamps away from zero', async () => {
  const timestampOffset = 133_334;
  const decoderConfig = {
    codec: 'avc1.42001f',
    description: Uint8Array.of(1, 66, 0, 31, 255, 224, 0),
  };

  class VideoFrameStub {
    readonly init: VideoFrameInit & { timestamp: number; duration: number };

    constructor(_canvas: HTMLCanvasElement, init: VideoFrameStub['init']) {
      this.init = init;
    }

    close() {}
  }

  class EncodedVideoChunkStub {
    readonly byteLength = 1;
    readonly type: EncodedVideoChunkType;
    readonly timestamp: number;
    readonly duration: number;

    constructor(type: EncodedVideoChunkType, timestamp: number, duration: number) {
      this.type = type;
      this.timestamp = timestamp;
      this.duration = duration;
    }

    copyTo(data: Uint8Array) { data[0] = 0; }
  }

  class VideoEncoderStub {
    static async isConfigSupported() { return { supported: true }; }

    readonly state = 'configured';
    readonly encodeQueueSize = 0;
    private readonly init: VideoEncoderInit;

    constructor(init: VideoEncoderInit) {
      this.init = init;
    }

    configure() {}
    async flush() {}
    close() {}

    encode(frame: VideoFrameStub, { keyFrame }: VideoEncoderEncodeOptions) {
      const chunk = new EncodedVideoChunkStub(
        keyFrame ? 'key' : 'delta',
        frame.init.timestamp + timestampOffset,
        frame.init.duration,
      );
      this.init.output(chunk, keyFrame ? { decoderConfig } : undefined);
    }
  }

  vi.stubGlobal('VideoEncoder', VideoEncoderStub);
  vi.stubGlobal('VideoFrame', VideoFrameStub);
  vi.stubGlobal('EncodedVideoChunk', EncodedVideoChunkStub);

  const encoder = await createMp4CanvasEncoder({ width: 640, height: 360, fps: 25, bitrate: 1_000_000 });
  const canvas = document.createElement('canvas');
  await encoder!.encodeCanvas(canvas, 0);
  await encoder!.encodeCanvas(canvas, 40_000);
  const mp4 = await encoder!.finalize();

  expect(mp4.type).toBe('video/mp4');
  expect(await mp4.slice(4, 8).text()).toBe('ftyp');
});
