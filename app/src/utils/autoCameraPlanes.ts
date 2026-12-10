import {
  getFlatTerrainBlend,
  getPlaybackCameraPose,
  getSignedClimbBlend,
  getSummitRevealBlend,
} from './replayCameraPlan';
import { aerialBearingDifference, terrainPlanBearing, terrainPlanPitch } from './aerialTerrainPlan';

export type AutoCameraPlaneKind = 'start' | 'flat' | 'climb' | 'summit' | 'turn' | 'finish';

export interface AutoCameraPlane {
  id: string;
  progress: number;
  kind: AutoCameraPlaneKind;
  bearing: number;
  pitch: number;
  zoom: number;
}

export interface ExtractAutoCameraPlanesOptions {
  coordinates: number[][];
  elevationData: Array<{ elevation: number; progress?: number }>;
  aerialTerrainPlan?: number[] | null;
  maxAutomaticZoom?: number;
  durationSeconds?: number;
  cinematicZoomOffset?: number;
  cinematicPitchOffset?: number;
  maxPlanes?: number;
  minSpacing?: number;
}

function findLocalPeaks(values: number[], threshold: number, minIndex = 4, maxIndex = 96): Array<{ index: number; value: number }> {
  const peaks: Array<{ index: number; value: number }> = [];
  for (let i = minIndex; i <= maxIndex; i++) {
    if (values[i] < threshold) continue;
    if (values[i] >= values[i - 1] && values[i] >= values[i + 1]) {
      if (values[i] === values[i - 1] && values[i] === values[i + 1]) continue;
      peaks.push({ index: i, value: values[i] });
    }
  }
  return peaks;
}

/**
 * Extract a concise list of the main camera planes that automatic aerial-follow
 * uses along a route (start, low flats, valley climbs, summit reveals, turns,
 * finish) so users can inspect and customize any of them in the camera editor.
 */
export function extractAutoCameraPlanes({
  coordinates,
  elevationData,
  aerialTerrainPlan,
  maxAutomaticZoom,
  durationSeconds,
  cinematicZoomOffset,
  cinematicPitchOffset,
  maxPlanes = 10,
  minSpacing = 0.075,
}: ExtractAutoCameraPlanesOptions): AutoCameraPlane[] {
  if (coordinates.length < 2) return [];

  const samplePose = (progress: number) => {
    const base = getPlaybackCameraPose({
      cameraMode: 'aerial-follow',
      coordinates,
      elevationData,
      followBehindZoomLevel: 100,
      progress,
      maxAutomaticZoom,
      durationSeconds,
      cinematicZoomOffset,
      cinematicPitchOffset,
    });
    if (!base) return null;
    const bearing = aerialTerrainPlan?.length
      ? terrainPlanBearing(aerialTerrainPlan, progress)
      : base.bearing;
    const pitch = aerialTerrainPlan?.length
      ? terrainPlanPitch(aerialTerrainPlan, progress, base.pitch)
      : base.pitch;
    return { bearing: ((bearing % 360) + 360) % 360, pitch, zoom: base.zoom };
  };

  const count = 101;
  const summits = Array.from({ length: count }, (_, i) => getSummitRevealBlend(coordinates, elevationData, i / 100));
  const climbs = Array.from({ length: count }, (_, i) => getSignedClimbBlend(coordinates, elevationData, i / 100));
  const flats = Array.from({ length: count }, (_, i) => getFlatTerrainBlend(coordinates, elevationData, i / 100));

  const bearings = Array.from({ length: count }, (_, i) => samplePose(i / 100)?.bearing ?? 0);
  const turnRates = Array.from({ length: count }, (_, i) => {
    if (i < 3 || i > 97) return 0;
    return Math.abs(aerialBearingDifference(bearings[i + 2], bearings[i - 2]));
  });

  type Candidate = { progress: number; kind: AutoCameraPlaneKind; priority: number };
  const candidates: Candidate[] = [];

  for (const peak of findLocalPeaks(summits, 0.55)) {
    candidates.push({ progress: peak.index / 100, kind: 'summit', priority: 300 + peak.value * 50 });
  }
  for (const peak of findLocalPeaks(climbs, 0.42)) {
    candidates.push({ progress: peak.index / 100, kind: 'climb', priority: 200 + peak.value * 50 });
  }
  for (const peak of findLocalPeaks(flats, 0.72)) {
    candidates.push({ progress: peak.index / 100, kind: 'flat', priority: 120 + peak.value * 40 });
  }
  for (const peak of findLocalPeaks(turnRates, 28, 6, 94)) {
    candidates.push({ progress: peak.index / 100, kind: 'turn', priority: 80 + Math.min(40, peak.value * 0.5) });
  }

  const chosen: Array<{ progress: number; kind: AutoCameraPlaneKind }> = [
    { progress: 0.02, kind: 'start' },
    { progress: 0.96, kind: 'finish' },
  ];

  candidates.sort((a, b) => b.priority - a.priority);
  for (const candidate of candidates) {
    if (chosen.length >= maxPlanes) break;
    if (chosen.some((existing) => Math.abs(existing.progress - candidate.progress) < minSpacing)) continue;
    chosen.push({ progress: candidate.progress, kind: candidate.kind });
  }

  chosen.sort((a, b) => a.progress - b.progress);

  const planes: AutoCameraPlane[] = [];
  for (const item of chosen) {
    const pose = samplePose(item.progress);
    if (!pose) continue;
    planes.push({
      id: `auto-${item.kind}-${Math.round(item.progress * 1000)}`,
      progress: item.progress,
      kind: item.kind,
      bearing: pose.bearing,
      pitch: pose.pitch,
      zoom: pose.zoom,
    });
  }
  return planes;
}
