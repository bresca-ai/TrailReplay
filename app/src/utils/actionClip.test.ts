import { afterEach, describe, expect, it, vi } from 'vitest';
import { useAppStore } from '@/store/useAppStore';
import { getVideoCropRegion } from './crop';
import {
  ACTION_CLIP_SHARES, drawActionClip, getActionClipLayout, getActionClipPreview, getActionClipTime, getMapResolution, seekActionClip,
} from './actionClip';

const outputs = [
  { width: 1080, height: 1920 }, { width: 1080, height: 1350 }, { width: 1080, height: 1080 },
  { width: 1920, height: 1080 }, { width: 854, height: 480 }, { width: 480, height: 854 },
];

describe('action clip layout', () => {
  it.each(outputs.flatMap((output) => ACTION_CLIP_SHARES.map((share) => ({ ...output, share }))))(
    'tiles $width x $height at $share without a gap', ({ share, ...output }) => {
      const { clip, map } = getActionClipLayout(output, share);
      expect(clip.width * clip.height + map.width * map.height).toBe(output.width * output.height);
      const beside = output.width > output.height;
      expect([map.x, map.y]).toEqual(beside ? [clip.width, 0] : [0, clip.height]);
    });

  it('previews the exact shape the map is exported in, so nothing is cropped', () => {
    for (const output of outputs) {
      const preview = getActionClipPreview({ width: 911, height: 603 }, output, 0.35);
      const map = getMapResolution(output, { share: 0.35 });
      const crop = getVideoCropRegion(preview.map, map.width, map.height);
      expect(crop.cropX).toBeCloseTo(0);
      expect(crop.cropY).toBeCloseTo(0);
      expect(preview.frame.width).toBeLessThanOrEqual(911.001);
      expect(preview.frame.height).toBeLessThanOrEqual(603.001);
    }
  });

  it('leaves the output alone without a clip', () => {
    expect(getMapResolution(outputs[0], null)).toBe(outputs[0]);
  });
});

describe('action clip frames', () => {
  it('repeats a clip shorter than the replay', () => {
    expect(getActionClipTime(23, 10)).toBeCloseTo(3);
    expect(getActionClipTime(-1, 10)).toBe(0);
    expect(getActionClipTime(5, Number.NaN)).toBe(0);
  });

  it('fills its rectangle from the centre of the picture', () => {
    const context = { drawImage: vi.fn() } as unknown as CanvasRenderingContext2D;
    const video = { readyState: 2, videoWidth: 1920, videoHeight: 1080 } as HTMLVideoElement;
    drawActionClip(context, video, { x: 0, y: 0, width: 1080, height: 1080 });
    expect(context.drawImage).toHaveBeenCalledWith(video, 420, 0, 1080, 1080, 0, 0, 1080, 1080);
    drawActionClip(context, { ...video, readyState: 1 } as HTMLVideoElement, { x: 0, y: 0, width: 1, height: 1 });
    expect(context.drawImage).toHaveBeenCalledTimes(1);
  });

  it('waits for the asked frame and reports a clip that cannot decode', async () => {
    const video = Object.assign(new EventTarget(), { readyState: 2, seeking: false, currentTime: 0 }) as unknown as HTMLVideoElement;
    await seekActionClip(video, 0.001, 0.02);
    expect(video.currentTime).toBe(0);
    let done = false;
    const seek = seekActionClip(video, 2, 0.02).then(() => { done = true; });
    await Promise.resolve();
    expect(done).toBe(false);
    video.dispatchEvent(new Event('seeked'));
    await seek;
    expect(video.currentTime).toBe(2);
    const failing = seekActionClip(video, 4, 0.02);
    video.dispatchEvent(new Event('error'));
    await expect(failing).rejects.toThrow('decoded');
  });
});

describe('action clip in the store', () => {
  afterEach(() => { useAppStore.getState().reset(); vi.restoreAllMocks(); });

  it('releases a file when it is replaced, removed or the project closes', () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const { setActionClip, reset } = useAppStore.getState();
    const clip = { url: 'blob:a', name: 'a.mp4', durationSeconds: 5, share: 0.5 };
    setActionClip(clip);
    setActionClip({ ...clip, share: 0.35 });
    expect(revoke).not.toHaveBeenCalled();
    setActionClip({ ...clip, url: 'blob:b' });
    expect(revoke).toHaveBeenLastCalledWith('blob:a');
    reset();
    expect(revoke).toHaveBeenLastCalledWith('blob:b');
    expect(useAppStore.getState().actionClip).toBeNull();
  });
});
