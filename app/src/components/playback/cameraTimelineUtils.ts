import type { AutoCameraPlaneKind } from '@/utils/autoCameraPlanes';
import { terrainPlanPitch } from '@/utils/aerialTerrainPlan';
import { getPlaybackCameraPose } from '@/utils/replayCameraPlan';

export type DragMode = 'move' | 'hold-start' | 'hold-end';

export type InspectedItem =
  | { kind: 'auto'; planeId: string }
  | { kind: 'custom'; keyframeId: string };

export interface DragGesture {
  pointerId: number;
  keyframeId: string;
  mode: DragMode;
  clientX: number;
  initialProgress: number;
  initialHoldMs: number;
  laneWidth: number;
}

export const PLANE_KIND_KEYS: Record<AutoCameraPlaneKind, string> = {
  start: 'settings.cinematicCamera.timeline.planeStart',
  flat: 'settings.cinematicCamera.timeline.planeFlat',
  climb: 'settings.cinematicCamera.timeline.planeClimb',
  summit: 'settings.cinematicCamera.timeline.planeSummit',
  turn: 'settings.cinematicCamera.timeline.planeTurn',
  finish: 'settings.cinematicCamera.timeline.planeFinish',
};

export function normalizeAngle(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

export function shortestAngleDelta(fromDeg: number, toDeg: number): number {
  return (((toDeg - fromDeg) % 360) + 540) % 360 - 180;
}

export function chooseTickStepSeconds(totalSeconds: number, laneWidthPx: number): number {
  const candidates = [1, 2, 5, 10, 15, 30, 60, 120, 300];
  const pxPerSecond = laneWidthPx / Math.max(1, totalSeconds);
  return candidates.find((step) => step * pxPerSecond >= 48) ?? 300;
}

export function buildElevationSvgPath(elevationData: Array<{ elevation: number; progress?: number }>): string {
  if (elevationData.length < 2) return '';
  const sampleCount = 100;
  let minElev = Infinity;
  let maxElev = -Infinity;
  const samples: number[] = [];
  for (let i = 0; i < sampleCount; i++) {
    const idx = Math.round((i / (sampleCount - 1)) * (elevationData.length - 1));
    const elev = elevationData[idx]?.elevation;
    const val = Number.isFinite(elev) ? elev : 0;
    samples.push(val);
    if (val < minElev) minElev = val;
    if (val > maxElev) maxElev = val;
  }
  const span = Math.max(1, maxElev - minElev);
  const points = samples.map((val, i) => {
    const x = (i / (sampleCount - 1)) * 1000;
    const y = 58 - ((val - minElev) / span) * 42;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  return `M 0,60 L ${points.join(' L ')} L 1000,60 Z`;
}

/**
 * Continuous SVG path showing where the automatic camera sits vertically along
 * the entire route (higher = top-down like summits; lower = ground-hugging flight).
 */
export function buildAutoCameraCurvePath(
  coordinates: number[][],
  elevationData: Array<{ elevation: number; progress?: number }>,
  aerialTerrainPlan: number[] | null,
  maxAutomaticZoom: number | undefined,
  durationSeconds: number,
  cinematicZoomOffset?: number,
  cinematicPitchOffset?: number,
): string {
  if (coordinates.length < 2) return '';
  const sampleCount = 81;
  const pts: string[] = [];
  for (let i = 0; i < sampleCount; i++) {
    const progress = i / (sampleCount - 1);
    const pose = getPlaybackCameraPose({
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
    if (!pose) continue;
    const effectivePitch = aerialTerrainPlan?.length
      ? terrainPlanPitch(aerialTerrainPlan, progress, pose.pitch)
      : pose.pitch;
    const normalizedLow = Math.max(0, Math.min(1, (effectivePitch - 45) / 39));
    const x = progress * 1000;
    const y = 10 + normalizedLow * 40;
    pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  }
  return pts.length > 1 ? `M ${pts.join(' L ')}` : '';
}
