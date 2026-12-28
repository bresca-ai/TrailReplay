import { colorForLandmark } from '@/components/map/landmarkGlyphs';
import type { LandmarkType, NearbyPlacesCoverage, RouteLandmark } from '@/types/landmarks';
import type { AppState } from '@/store/storeTypes';
import type { AppSliceCreator } from './types';

type LandmarksSlice = Pick<AppState,
  'landmarkPriorityIds' | 'setLandmarkPriorityIds' | 'userLandmarks' | 'enabledLandmarkGroups' | 'hiddenLandmarkIds' | 'selectedLandmarkId' | 'isPlacingLandmark' |
  'nearbyPlaceTypes' |
  'showAutomaticLandmarks' |
  'enrichedLandmarks' | 'nearbyPlacesEnabled' | 'nearbyPlacesLoading' | 'nearbyPlacesError' | 'nearbyPlacesCoverage' |
  'addLandmark' | 'updateLandmark' | 'applyLandmarkStyle' | 'removeLandmark' | 'hideLandmark' | 'restoreHiddenLandmarks' |
  'landmarkEditorRequested' | 'revealLandmarkEditor' | 'clearLandmarkEditorRequest' | 'selectLandmark' | 'setIsPlacingLandmark' | 'adoptLandmark' | 'setEnabledLandmarkGroups' | 'setNearbyPlaceTypes' |
  'setNearbyPlacesEnabled' | 'setEnrichedLandmarks' | 'setNearbyPlacesStatus' | 'setShowAutomaticLandmarks'>;

function hideDerivedLandmark(state: Pick<AppState, 'hiddenLandmarkIds'>, id: string) {
  if (!state.hiddenLandmarkIds.includes(id)) state.hiddenLandmarkIds.push(id);
}

export const createLandmarksSlice: AppSliceCreator<LandmarksSlice> = (set) => ({
  userLandmarks: [],
  landmarkPriorityIds: [],
  hiddenLandmarkIds: [],
  selectedLandmarkId: null,
  landmarkEditorRequested: false,
  isPlacingLandmark: false,
  showAutomaticLandmarks: false,
  enabledLandmarkGroups: [],
  nearbyPlaceTypes: null,
  enrichedLandmarks: [],
  nearbyPlacesEnabled: true,
  nearbyPlacesLoading: false,
  nearbyPlacesError: null,
  nearbyPlacesCoverage: null,
  setLandmarkPriorityIds: (ids) => set((state) => { state.landmarkPriorityIds = [...new Set(ids)]; }),
  addLandmark: (landmark) => set((state) => { state.userLandmarks.push(landmark); }),
  updateLandmark: (id, updates) => set((state) => {
    const landmark = state.userLandmarks.find((entry) => entry.id === id);
    if (landmark) Object.assign(landmark, updates);
  }),
  applyLandmarkStyle: (landmarks, style) => set((state) => {
    const ownedById = new Map(state.userLandmarks.map((landmark) => [landmark.id, landmark]));
    for (const landmark of landmarks) {
      const owned = ownedById.get(landmark.id);
      if (owned) {
        Object.assign(owned, style);
        continue;
      }

      const adopted: RouteLandmark = { ...landmark, source: 'user' };
      // The default color can change on adoption, even when only editing the icon.
      const color = colorForLandmark(landmark);
      if (style.color === undefined && colorForLandmark(adopted) !== color) adopted.color = color;
      Object.assign(adopted, style);
      hideDerivedLandmark(state, landmark.id);
      state.userLandmarks.push(adopted);
      ownedById.set(adopted.id, adopted);
    }
  }),
  // Only drops the user's own copy. An adopted landmark already hid its derived
  // original when it was adopted, so that stays suppressed; a landmark the user
  // placed by hand leaves nothing behind to restore.
  removeLandmark: (id) => set((state) => {
    state.userLandmarks = state.userLandmarks.filter((entry) => entry.id !== id);
    if (state.selectedLandmarkId === id) state.selectedLandmarkId = null;
  }),
  hideLandmark: (id) => set((state) => {
    hideDerivedLandmark(state, id);
    if (state.selectedLandmarkId === id) state.selectedLandmarkId = null;
  }),
  restoreHiddenLandmarks: () => set((state) => { state.hiddenLandmarkIds = []; }),
  selectLandmark: (id) => set((state) => { state.selectedLandmarkId = id; }),
  revealLandmarkEditor: (id) => set((state) => {
    if (state.isExporting) return;
    state.selectedLandmarkId = id;
    state.landmarkEditorRequested = true;
    state.isSidebarOpen = true;
    state.activePanel = 'settings';
    state.trackTrimPreview = null;
  }),
  clearLandmarkEditorRequest: () => set((state) => { state.landmarkEditorRequested = false; }),
  setIsPlacingLandmark: (isPlacing) => set((state) => {
    state.isPlacingLandmark = isPlacing;
    if (isPlacing) state.selectedLandmarkId = null;
  }),
  adoptLandmark: (landmark: RouteLandmark) => {
    const adopted: RouteLandmark = { ...landmark, source: 'user', display: 'highlight' };
    set((state) => {
      // The copy keeps the original id so hiding the original also covers it,
      // and so re-adopting the same place cannot produce a duplicate.
      hideDerivedLandmark(state, landmark.id);
      if (!state.userLandmarks.some((entry) => entry.id === landmark.id)) {
        state.userLandmarks.push(adopted);
      }
      state.selectedLandmarkId = landmark.id;
    });
    return landmark.id;
  },
  setShowAutomaticLandmarks: (showAutomaticLandmarks) => set((state) => { state.showAutomaticLandmarks = showAutomaticLandmarks; }),
  setEnabledLandmarkGroups: (groups: LandmarkType[]) => set((state) => { state.enabledLandmarkGroups = groups; }),
  setNearbyPlaceTypes: (types) => set((state) => { state.nearbyPlaceTypes = types; }),
  setNearbyPlacesEnabled: (enabled) => set((state) => { state.nearbyPlacesEnabled = enabled; if (!enabled) { state.enrichedLandmarks = []; state.nearbyPlacesCoverage = null; } }),
  setEnrichedLandmarks: (landmarks) => set((state) => { state.enrichedLandmarks = landmarks; }),
  setNearbyPlacesStatus: (loading, error = null, coverage: NearbyPlacesCoverage | null = null) => set((state) => { state.nearbyPlacesLoading = loading; state.nearbyPlacesError = error; state.nearbyPlacesCoverage = coverage; }),
});
