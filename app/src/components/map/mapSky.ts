import type { SkySpecification } from 'maplibre-gl';

export const DEFAULT_SKY_COLOR = '#87CEEB';

// Paint the sky in MapLibre's own canvas so navigation, covers and every export
// share the same opaque background, with a subtle far-horizon haze gradient
// (`fog-ground-blend: 0.72`) that softens distant satellite tile-zoom seams.
export const DEFAULT_MAP_SKY = {
  'sky-color': DEFAULT_SKY_COLOR,
  'horizon-color': DEFAULT_SKY_COLOR,
  'fog-color': DEFAULT_SKY_COLOR,
  'sky-horizon-blend': 0.35,
  'horizon-fog-blend': 0.5,
  'fog-ground-blend': 0.72,
  'atmosphere-blend': 0,
} satisfies SkySpecification;

// Keep enhanced relief independent of atmospheric fog. A single clear sky
// colour also matches the map container and export canvas behind transparent
// horizon pixels, so preview and exported frames use the same background.
export const ENHANCED_TERRAIN_SKY = { ...DEFAULT_MAP_SKY } satisfies SkySpecification;
