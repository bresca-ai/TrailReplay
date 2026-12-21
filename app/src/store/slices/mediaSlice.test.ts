import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAppStore } from '@/store/createAppStore';
import type { PictureAnnotation, VideoAnnotation } from '@/types';

function createPlaceholderPicture(overrides: Partial<PictureAnnotation> = {}): PictureAnnotation {
  return {
    id: 'picture-1',
    file: null,
    url: '',
    isPlaceholder: true,
    originalFileName: 'summit.jpg',
    progress: 0.5,
    position: 0.5,
    displayDuration: 5000,
    ...overrides,
  };
}

function createPlaceholderVideo(overrides: Partial<VideoAnnotation> = {}): VideoAnnotation {
  return {
    id: 'video-1',
    file: null,
    url: '',
    isPlaceholder: true,
    originalFileName: 'descent.mp4',
    progress: 0.3,
    ...overrides,
  };
}

describe('mediaSlice relink actions', () => {
  beforeEach(() => {
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => 'blob:mock-object-url');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('relinkPictureFile attaches a file to a placeholder picture and clears isPlaceholder', () => {
    const store = createAppStore();
    store.setState((state) => {
      state.pictures.push(createPlaceholderPicture());
    });

    const file = new File(['image'], 'summit.jpg', { type: 'image/jpeg' });
    store.getState().relinkPictureFile('picture-1', [file]);

    const picture = store.getState().pictures[0];
    expect(picture.file).toBe(file);
    expect(picture.isPlaceholder).toBe(false);
    expect(picture.url).toMatch(/^blob:|^data:/);
    expect(picture.originalFileName).toBe('summit.jpg');
  });

  it('relinkPictureFile picks the matching file for a placeholder picture from a list, attaches it to the picture and clears isPlaceholder', () => {
    const store = createAppStore();
    store.setState((state) => {
      state.pictures.push(createPlaceholderPicture());
    });

    const files = [
      new File(['image'], 'abc.jpg', { type: 'image/jpeg' }),
      new File(['image'], 'summit.jpg', { type: 'image/jpeg' }),
      new File(['image'], 'xyz.jpg', { type: 'image/jpeg' })
    ];
    store.getState().relinkPictureFile('picture-1', files);

    const picture = store.getState().pictures[0];
    expect(picture.file).toBe(files[1]);
    expect(picture.isPlaceholder).toBe(false);
    expect(picture.url).toMatch(/^blob:|^data:/);
    expect(picture.originalFileName).toBe('summit.jpg');
  });


  it('uses a converted renderable asset when relinking a picture', () => {
    const store = createAppStore();
    store.setState((state) => {
      state.pictures.push(createPlaceholderPicture());
    });

    const source = new File(['heic'], 'summit.heic', { type: 'image/heic' });
    const displayFile = new File(['jpeg'], 'summit.jpg', { type: 'image/jpeg' });
    store.getState().relinkPictureFile('picture-1', [source], {
      url: 'blob:converted-preview',
      displayFile,
    });

    const picture = store.getState().pictures[0];
    expect(picture.file).toBe(source);
    expect(picture.displayFile).toBe(displayFile);
    expect(picture.url).toBe('blob:converted-preview');
    expect(picture.originalFileName).toBe('summit.heic');
    expect(picture.isPlaceholder).toBe(false);
  });

  it('releases the previous blob URL when replacing an existing picture file', () => {
    const store = createAppStore();
    store.setState((state) => {
      state.pictures.push(createPlaceholderPicture({ url: 'blob:old-preview' }));
    });
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL');

    store.getState().relinkPictureFile(
      'picture-1',
      [new File(['image'], 'summit.jpg', { type: 'image/jpeg' })],
      { url: 'blob:new-preview' },
    );

    expect(revokeObjectURL).toHaveBeenCalledWith('blob:old-preview');
  });

  it('relinkVideoFile attaches a file to a placeholder video and clears isPlaceholder', () => {
    const store = createAppStore();
    store.setState((state) => {
      state.videos.push(createPlaceholderVideo());
    });

    const file = new File(['video'], 'descent.mp4', { type: 'video/mp4' });
    store.getState().relinkVideoFile('video-1', [file]);

    const video = store.getState().videos[0];
    expect(video.file).toBe(file);
    expect(video.isPlaceholder).toBe(false);
    expect(video.url).toMatch(/^blob:|^data:/);
  });

  it('relinkPictureFile picks the matching file for a placeholder video from a list, attaches it to the video and clears isPlaceholder', () => {
    const store = createAppStore();
    store.setState((state) => {
      state.videos.push(createPlaceholderVideo());
    });

    const files = [
      new File(['video'], 'abc.mp4', { type: 'video/mp4' }),
      new File(['video'], 'descent.mp4', { type: 'video/mp4' }),
      new File(['video'], 'xyz.mp4', { type: 'video/mp4' })
    ];
    store.getState().relinkVideoFile('video-1', files);

    const video = store.getState().videos[0];
    expect(video.file).toBe(files[1]);
    expect(video.isPlaceholder).toBe(false);
    expect(video.url).toMatch(/^blob:|^data:/);
  });

  it('is a no-op when the picture/video id does not exist', () => {
    const store = createAppStore();
    store.setState((state) => {
      state.pictures.push(createPlaceholderPicture());
    });

    store.getState().relinkPictureFile('missing-id', [new File(['image'], 'x.jpg')]);

    expect(store.getState().pictures[0].isPlaceholder).toBe(true);
  });
});

describe('mediaSlice video selection', () => {
  it('clears the selection when the selected video is removed', () => {
    const store = createAppStore();
    store.setState((state) => {
      state.videos.push(createPlaceholderVideo());
    });

    store.getState().setSelectedVideoId('video-1');
    store.getState().removeVideo('video-1');

    expect(store.getState().videos).toHaveLength(0);
    expect(store.getState().selectedVideoId).toBeNull();
  });

  it('re-anchors a video when its position on the route is updated', () => {
    const store = createAppStore();
    store.setState((state) => {
      state.videos.push(createPlaceholderVideo());
    });

    store.getState().updateVideoPosition('video-1', 0.75, {
      routeDistance: 12_000,
      routeSegmentId: 'segment-2',
      routeSegmentDistance: 3_000,
    });

    const video = store.getState().videos[0];
    expect(video.progress).toBe(0.75);
    expect(video.routeDistance).toBe(12_000);
    expect(video.routeSegmentId).toBe('segment-2');
    expect(video.routeSegmentDistance).toBe(3_000);
  });
});

describe('bulk photo duration', () => {
  it('updates placed and waiting photos without changing videos or placement state', () => {
    const store = createAppStore();
    store.getState().addPicture(createPlaceholderPicture());
    store.getState().queuePendingPicturePlacement({ id: 'waiting', file: new File([''], 'waiting.jpg'), url: '', displayDuration: 3000, placementReason: 'missing-gps' });
    store.getState().queuePendingPicturePlacement({ id: 'clip', mediaKind: 'video', file: new File([''], 'clip.mp4'), url: '', displayDuration: 5000, durationSeconds: 8, placementReason: 'missing-gps' });
    expect(store.getState().selectedPendingMediaIds).toEqual([]);
    store.getState().updateAllPictureDurations(2000);
    expect(store.getState().pictures[0].displayDuration).toBe(2000);
    expect(store.getState().pendingPicturePlacements[0].displayDuration).toBe(2000);
    expect(store.getState().pendingPicturePlacements[1].displayDuration).toBe(5000);
    expect(store.getState().pendingPicturePlacements).toHaveLength(2);
    expect(store.getState().selectedPendingMediaIds).toEqual([]);
  });
});
