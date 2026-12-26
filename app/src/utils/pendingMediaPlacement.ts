import { createId } from '@/utils/id';
import { isImageFile, isVideoFile } from '@/utils/files';
import { createRenderableImageAsset } from '@/utils/imagePreview';
import { readVideoDuration } from '@/utils/videoMetadata';
import { useAppStore } from '@/store/useAppStore';
import { getTimedJourney, journeyPositionAtProgress, selectRouteTimingMode } from './journeyCache';

export const ANNOTATION_DRAG_TYPE = 'application/x-trailreplay-annotation';
export const PLACED_MEDIA_DRAG_TYPE = 'application/x-trailreplay-placed-media';
export const PENDING_MEDIA_DRAG_TYPE = 'application/x-trailreplay-pending-media';

export interface MediaRoutePlacement {
  lat: number;
  lon: number;
  elevation?: number;
  progress: number;
  routeDistance?: number;
  routeSegmentId?: string;
  routeSegmentDistance?: number;
}

/** Resolve a timeline position using the same journey and pace as the marker. */
export function placementAtProgress(progress: number): MediaRoutePlacement | null {
  if (!Number.isFinite(progress)) return null;
  const state = useAppStore.getState();
  return journeyPositionAtProgress(
    getTimedJourney(state.journeySegments, state.tracks, selectRouteTimingMode(state)),
    progress,
  );
}

/** Commit only selected pending items; all others remain inactive in the queue. */
export function placePendingMedia(ids: string[], placement: MediaRoutePlacement, source: 'manual' | 'timestamp' = 'manual') {
  const store = useAppStore.getState();
  const selected = new Set(ids);
  store.setPendingMediaMapPlacementActive(false);
  for (const item of store.pendingPicturePlacements.filter((entry) => selected.has(entry.id))) {
    const common = { id: item.id, file: item.file, url: item.url, isPlaceholder: false, lat: placement.lat, lon: placement.lon, timestamp: item.timestamp, progress: placement.progress, routeDistance: placement.routeDistance, routeSegmentId: placement.routeSegmentId, routeSegmentDistance: placement.routeSegmentDistance, placementSource: source, title: item.title, description: item.description };
    if (item.mediaKind === 'video') store.addVideo({ ...common, originalFileName: item.file.name, durationSeconds: item.durationSeconds });
    else store.addPicture({ ...common, displayFile: item.displayFile, position: placement.progress, displayDuration: item.displayDuration });
    store.removePendingPicturePlacement(item.id);
  }
}

/** Move a placed item and its map marker together, retaining a mode-independent route anchor. */
export function movePlacedMedia(kind: 'picture' | 'video', id: string, placement: MediaRoutePlacement) {
  useAppStore.setState((state) => {
    const item = kind === 'picture' ? state.pictures.find((entry) => entry.id === id) : state.videos.find((entry) => entry.id === id);
    if (!item) return;
    item.lat = placement.lat;
    item.lon = placement.lon;
    item.progress = placement.progress;
    item.routeDistance = placement.routeDistance;
    item.routeSegmentId = placement.routeSegmentId;
    item.routeSegmentDistance = placement.routeSegmentDistance;
    item.placementSource = 'manual';
    if ('position' in item) item.position = placement.progress;
  });
}

/** Import files dropped directly onto the timeline at the chosen route location. */
export async function importMediaAtPlacement(files: File[], placement: MediaRoutePlacement) {
  const store = useAppStore.getState();
  for (const file of files) {
    if (isImageFile(file)) {
      const asset = await createRenderableImageAsset(file);
      store.addPicture({ id: createId('photo'), file, displayFile: asset.displayFile, url: asset.url, isPlaceholder: false, ...placement, position: placement.progress, placementSource: 'manual', displayDuration: 3000 });
    } else if (isVideoFile(file)) {
      const url = URL.createObjectURL(file);
      const probe = await readVideoDuration(url);
      if (probe.status === 'unsupported') { URL.revokeObjectURL(url); throw new Error(file.name); }
      store.addVideo({ id: createId('video'), file, url, originalFileName: file.name, isPlaceholder: false, ...placement, placementSource: 'manual', durationSeconds: probe.status === 'ok' ? probe.durationSeconds : undefined });
    }
  }
}

export function moveTimelineAnnotation(id: string, placement: MediaRoutePlacement) {
  useAppStore.getState().updateTextAnnotation(id, { routeSectionSegmentId: undefined, progress: placement.progress, routeDistance: placement.routeDistance, routeSegmentId: placement.routeSegmentId, routeSegmentDistance: placement.routeSegmentDistance, lat: placement.lat, lon: placement.lon, elevation: placement.elevation });
}
