import { getInitialLanguage } from '@/i18n/translations';
import type { AppSettings, CameraSettings, LocationChapterSettings, PlaybackState, SocialShareSettings, VideoExportSettings } from '@/types';
import {
  DEFAULT_FOLLOW_BEHIND_PRESET,
  getFollowBehindZoomLevelForPreset,
} from '@/utils/followBehindCamera';
import { DEFAULT_ACTIVITY_ICON } from '@/utils/activityIcons';
import { detectDeviceCapabilities } from '@/utils/deviceCapabilities';
import { getResolution } from '@/components/sidebar/export/exportConfig';
import { DEFAULT_INTRO_DURATION, DEFAULT_INTRO_START_ZOOM } from '@/utils/locationChapterCamera';

export function createDefaultPlayback(): PlaybackState {
  return {
    isPlaying: false,
    currentTime: 0,
    totalDuration: 0,
    progress: 0,
    speed: 1,
    currentSegmentIndex: 0,
    segmentProgress: 0,
    routeTimingMode: 'uniform',
  };
}

export const DEFAULT_LOCATION_CHAPTER_SETTINGS: LocationChapterSettings = {
  level: 'off',
  color: '#ffbd66',
  width: 3,
  fill: false,
  showName: true,
  showFlag: true,
  zoomToPlace: true,
  durationSeconds: 4.5,
};

export function createDefaultSettings(): AppSettings {
  return {
    language: getInitialLanguage(),
    unitSystem: 'metric',
    mapStyle: 'esri-clarity',
    mapFilter: 'none',
    show3DTerrain: true,
    enhancedTerrain: false,
    winterImageryDate: null,
    terrainExaggeration: 1,
    recordedElevationPrototype: false,
    locationChapters: { ...DEFAULT_LOCATION_CHAPTER_SETTINGS },
    show3DBuildings: false,
    paint3DBuildings: true,
    showHeartRate: false,
    showPictures: true,
    cameraMode: 'cinematic',
    defaultAnimationSpeed: 1,
    trailStyle: {
      trailColor: '#C1652F',
      colorMode: 'fixed',
      heartRateZones: [
        { min: 50, max: 120, color: '#8BC34A', label: 'Zone 1' },
        { min: 121, max: 140, color: '#4CAF50', label: 'Zone 2' },
        { min: 141, max: 160, color: '#FFC107', label: 'Zone 3' },
        { min: 161, max: 180, color: '#FF9800', label: 'Zone 4' },
        { min: 181, max: 220, color: '#F44336', label: 'Zone 5' },
      ],
      markerType: 'dot' as const,
      markerColor: '#56C596',
      showMarker: true,
      markerSize: 1.0,
      currentIcon: DEFAULT_ACTIVITY_ICON,
      showCircle: false,
      showTrackLabels: false,
      trackLabel: 'Track 1',
      ghostTrailOpacity: 0.5,
      colorZones: [],
      overlayFont: 'technical',
    },
    mapOverlays: { skiPistes: false, slopeOverlay: false, placeLabels: false, aspectOverlay: false },
    waybackRelease: null,
    waybackItemURL: null,
    visibleStats: ['duration', 'distance', 'pace', 'elevation'] as import('@/types').StatId[],
    journeyStatsMode: 'per-track',
    statsPosition: null,
    statsScale: 1,
    statsLayout: 'auto',
    statsBackground: 'panel',
    statsPanelColor: '#091412',
    statsIconColor: '#ff9248',
    statsTextColor: '#ffffff',
    statsColumns: null,
    leaderboardPosition: null,
    leaderboardScale: 1,
    leaderboardBackground: 'panel',
    showLeaderboard: true,
    paceMode: 'per-km' as const,
    showElevationProfile: true,
    elevationProfileOffset: 0,
    elevationProfileFilled: true,
    elevationProfileHeight: 1,
    showRouteOverview: false,
    routeOverviewPosition: null,
    routeOverviewPerRoute: false,
    dynamicElevationProfile: false,
    elevationProfilePerRoute: false,
    elevationSectionOverrides: [],
    customElevationSections: [],
    hiddenElevationSectionIds: [],
    landmarkScale: 1,
    landmarkStyle: 'minimal',
    landmarkLabelFade: true,
    annotationScale: 1,
    annotationTextScale: 1.2,
    annotationPinLeadDuration: 5000,
    annotationHoldDuration: 5000,
    inactiveAnnotationsOpacity: 1.0,
  };
}

export function createDefaultCameraSettings(): CameraSettings {
  return {
    mode: 'cinematic',
    zoom: 14,
    pitch: 55,
    bearing: 0,
    followBehindPreset: DEFAULT_FOLLOW_BEHIND_PRESET,
    followBehindZoomLevel: getFollowBehindZoomLevelForPreset(DEFAULT_FOLLOW_BEHIND_PRESET),
    followBehindPitch: null,
    cameraStability: 0.5,
    cinematicZoomOffset: 0,
    cinematicPitchOffset: 0,
    introEnabled: true,
    introStartZoom: DEFAULT_INTRO_START_ZOOM,
    introDurationSeconds: DEFAULT_INTRO_DURATION / 1000,
  };
}

export function createDefaultVideoExportSettings(): VideoExportSettings {
  const { tier, recommendedQuality, recommendedFps } = detectDeviceCapabilities();
  const quality = tier === 'low' ? recommendedQuality : 'high';
  return {
    format: 'mp4',
    quality,
    qualityMode: 'standard',
    fps: recommendedFps,
    resolution: tier === 'low' ? getResolution(recommendedQuality, '16:9') : { width: 1920, height: 1080 },
    aspectRatio: '16:9',
    includeAudio: false,
    includeCover: false,
  };
}

export function createDefaultSocialShareSettings(): SocialShareSettings {
  return {
    template: 'map-first',
    layoutPreset: 'classic',
    aspectRatio: '4:5',
    selectedPictureId: null,
    photoSlots: [],
    titleMode: 'journey-name',
    customTitle: '',
    titleScale: 1,
    titleWidth: 0.74,
    titleColor: '#FFFFFF',
    titleOffsetX: 0,
    titleOffsetY: 0,
    logoPositionX: 0.76,
    logoPositionY: 0.04,
    locationLabel: '',
    showLocation: false,
    showMapPlaces: false,
    showStats: true,
    stats: [
      { id: 'distance', metric: 'distance', label: '', value: '', visible: true },
      { id: 'elevation', metric: 'elevationGain', label: '', value: '', visible: true },
      { id: 'time', metric: 'duration', label: '', value: '', visible: true },
    ],
    statsLayout: 3,
    statsStyle: 'minimal',
    statsColor: '#FFFFFF',
    showStatsBackground: true,
    statsScale: 1,
    showElevationMiniChart: false,
    routeTransform: { offsetX: 0, offsetY: 0, scale: 1, opacity: 0.9 },
    photoTransform: { offsetX: 0, offsetY: 0, scale: 1 },
    dataPanelOffsetY: 0,
    routeGlow: false,
  };
}

export const defaultSidebarOpen =
  typeof window === 'undefined' ? true : window.innerWidth >= 768;

export const trackColors = [
  '#C1652F',
  '#3B82F6',
  '#10B981',
  '#8B5CF6',
  '#EF4444',
  '#F59E0B',
  '#06B6D4',
  '#EC4899',
];
