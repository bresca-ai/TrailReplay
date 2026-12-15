import { useSyncExternalStore } from 'react';

import { STUDIO_TILE_DETAILS, type StudioTileDetail } from './studioTileDetail';

/**
 * Studio tile detail depends on the machine doing the export (GPU memory,
 * bandwidth), not on the replay, so it is a per-device preference kept out of
 * `.replay` files: a project shared from a powerful desktop must not open
 * with maximum detail on a phone.
 */
export const STUDIO_TILE_DETAIL_KEY = 'trailreplay-studio-tile-detail-v1';

const listeners = new Set<() => void>();
let sessionFallback: StudioTileDetail | null = null;

export function readStudioTileDetail(): StudioTileDetail {
  try {
    const saved = localStorage.getItem(STUDIO_TILE_DETAIL_KEY);
    return STUDIO_TILE_DETAILS.includes(saved as StudioTileDetail) ? saved as StudioTileDetail : 'standard';
  } catch {
    return 'standard';
  }
}

export function writeStudioTileDetail(detail: StudioTileDetail): void {
  try {
    if (detail === 'standard') localStorage.removeItem(STUDIO_TILE_DETAIL_KEY);
    else localStorage.setItem(STUDIO_TILE_DETAIL_KEY, detail);
  } catch {
    // Storage can be unavailable (private mode); the choice then lasts for this page only.
    sessionFallback = detail;
  }
  listeners.forEach((listener) => listener());
}

function snapshot(): StudioTileDetail {
  return sessionFallback ?? readStudioTileDetail();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The current device's Studio tile detail, kept in sync across components. */
export function useStudioTileDetail(): [StudioTileDetail, (detail: StudioTileDetail) => void] {
  const detail = useSyncExternalStore(subscribe, snapshot, () => 'standard' as const);
  return [detail, writeStudioTileDetail];
}

/** The detail the next Studio export should use. */
export function currentStudioTileDetail(): StudioTileDetail {
  return snapshot();
}
