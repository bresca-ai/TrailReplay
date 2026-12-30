import { useMemo } from 'react';
import { useAppStore } from '@/store/useAppStore';
import { useComputedJourney } from '@/hooks/useComputedJourney';
import { useI18n } from '@/i18n/useI18n';
import { analyzeRouteLandmarks } from '@/utils/routeLandmarks';
import { orderRouteLandmarks, resolveRouteLandmarks } from '@/utils/resolveRouteLandmarks';
import type { RouteLandmark } from '@/types/landmarks';

/**
 * Every landmark the route currently has, before the replay's progress-based
 * visibility filter. The map narrows this down per frame; the sidebar editor
 * needs the stable full set so its list does not churn during playback.
 *
 * Hiding only ever removes derived landmarks. A user landmark is removed
 * outright, and an adopted one deliberately reuses the derived id, so it must
 * survive the hidden filter that suppresses the original.
 */
export function useAllRouteLandmarks(includeSuppressed = false): RouteLandmark[] {
  const { t, language } = useI18n();
  const priorityIds = useAppStore((state) => state.landmarkPriorityIds);
  const userLandmarks = useAppStore((state) => state.userLandmarks);
  const hiddenLandmarkIds = useAppStore((state) => state.hiddenLandmarkIds);
  const showAutomaticLandmarks = useAppStore((state) => state.showAutomaticLandmarks);
  const enrichedLandmarks = useAppStore((state) => state.enrichedLandmarks);
  const nearbyPlaceTypes = useAppStore((state) => state.nearbyPlaceTypes);
  const { computedJourney, activeTrack } = useComputedJourney();

  const automatic = useMemo(() => showAutomaticLandmarks
    ? analyzeRouteLandmarks(
      computedJourney?.coordinates ?? activeTrack?.points ?? [],
      {
        'highest-point': t('routeLandmarks.types.highest-point'),
        'high-point': t('routeLandmarks.types.high-point'),
        'longest-climb': t('routeLandmarks.types.longest-climb'),
        'major-descent': t('routeLandmarks.types.major-descent'),
        halfway: t('routeLandmarks.types.halfway'),
        finish: t('routeLandmarks.types.finish'),
      },
      language,
    )
    : [], [activeTrack?.points, computedJourney?.coordinates, language, showAutomaticLandmarks, t]);

  return useMemo(() => {
    const hidden = new Set(hiddenLandmarkIds);
    const visibleNearbyPlaces = nearbyPlaceTypes === null
      ? enrichedLandmarks
      : enrichedLandmarks.filter((landmark) => nearbyPlaceTypes.includes(landmark.type));
    const derived = [
      ...(showAutomaticLandmarks ? automatic : []),
      ...visibleNearbyPlaces,
    ].filter((landmark) => !hidden.has(landmark.id));

    const candidates = [...new Map([...derived, ...userLandmarks].map((landmark) => [landmark.id, landmark])).values()];
    return includeSuppressed ? orderRouteLandmarks(candidates, priorityIds) : resolveRouteLandmarks(candidates, null, priorityIds);
  }, [automatic, enrichedLandmarks, hiddenLandmarkIds, includeSuppressed, nearbyPlaceTypes, priorityIds, showAutomaticLandmarks, userLandmarks]);
}
