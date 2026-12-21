import type { LanguageCode } from '@/i18n/languages';
export type { LanguageCode } from '@/i18n/languages';

export interface GPXPoint {
  lat: number;
  lon: number;
  elevation: number;
  time: Date | null;
  heartRate: number | null;
  cadence: number | null;
  power: number | null;
  temperature: number | null;
  distance: number;
  speed: number;
}

export interface GPXWaypoint {
  lat: number;
  lon: number;
  name: string;
  description?: string;
  elevation?: number;
}

export type TrackElevationMode = 'terrain' | 'recorded';

export interface GPXTrack {
  id: string;
  name: string;
  activityIcon: string;
  /** Whether this track drapes on the 3D terrain or floats at its recorded GPS altitude. */
  elevationMode?: TrackElevationMode;
  points: GPXPoint[];
  waypoints?: GPXWaypoint[];
  totalDistance: number;
  totalTime: number;
  movingTime: number;
  elevationGain: number;
  elevationLoss: number;
  maxElevation: number;
  minElevation: number;
  maxSpeed: number;
  avgSpeed: number;
  avgMovingSpeed: number;
  bounds: {
    minLat: number;
    maxLat: number;
    minLon: number;
    maxLon: number;
  };
  color: string;
  visible: boolean;
}

export type TransportMode = 'car' | 'bus' | 'train' | 'plane' | 'bike' | 'walk' | 'ferry' | 'ski-lift' | 'snowboard-lift' | 'camera';

export interface TransportSegment {
  id: string;
  type: 'transport';
  mode: TransportMode;
  from: { lat: number; lon: number; name?: string };
  to: { lat: number; lon: number; name?: string };
  duration: number;
  distance: number;
  /** Map zoom and tilt used while moving between routes. */
  cameraTransitionZoom?: number;
  cameraTransitionPitch?: number;
  /** Legacy settings from earlier drafts, retained when reopening projects. */
  cameraZoomOut?: number;
  cameraZoomIn?: number;
  /** Skip the 3D marker get-off / get-on animation into this segment. */
  skipMarkerTransition?: boolean;
  /** Length of that animation in ms; defaults to the clips' natural length. */
  markerTransitionDuration?: number;
}

export interface TrackSegment {
  id: string;
  type: 'track';
  trackId: string;
  duration: number;
  /** Skip the 3D marker get-off / get-on animation into this segment. */
  skipMarkerTransition?: boolean;
  /** Length of that animation in ms; defaults to the clips' natural length. */
  markerTransitionDuration?: number;
  /** Explicitly animate from this preceding segment even when their GPX endpoints differ. */
  markerTransitionFromSegmentId?: string;
}

export type JourneySegment = TrackSegment | TransportSegment;

export interface Journey {
  id: string;
  name: string;
  segments: JourneySegment[];
  totalDuration: number;
  totalDistance: number;
}

export interface PictureAnnotation {
  id: string;
  file: File | null;
  displayFile?: File;
  url: string;
  isPlaceholder: boolean;
  originalFileName?: string;
  lat?: number;
  lon?: number;
  timestamp?: Date;
  progress: number;
  position: number;
  /**
   * Where the photo sits along the route, in metres from the journey start.
   *
   * `progress` depends on the timing mode and therefore has to be recomputed
   * when that mode changes. Distance along the route does not: it increases
   * monotonically, so it identifies the point unambiguously even where the
   * route crosses itself or doubles back, and both timing modes can be
   * derived from it.
   */
  routeDistance?: number;
  /** Stable journey-segment anchor used when segments are reordered. */
  routeSegmentId?: string;
  /** Distance in metres from the start of `routeSegmentId`. */
  routeSegmentDistance?: number;
  placementSource?: 'gps' | 'timestamp' | 'manual';
  title?: string;
  description?: string;
  displayDuration: number;
}

export interface PendingPicturePlacement {
  id: string;
  /**
   * What is waiting to be placed. Clips go through the same click-the-route
   * flow as photos — a clip carrying no location is no more placeable than a
   * photo carrying none, and dropping it wherever the playhead happened to be
   * put it somewhere nobody chose. Absent means `'picture'`, so a saved
   * project written before clips joined the queue still reads correctly.
   */
  mediaKind?: 'picture' | 'video';
  /** Clip length, carried through so the placed `VideoAnnotation` keeps it. */
  durationSeconds?: number;
  file: File;
  displayFile?: File;
  url: string;
  timestamp?: Date;
  title?: string;
  description?: string;
  displayDuration: number;
  placementReason: 'missing-gps' | 'route-mismatch' | 'no-timed-route' | 'timestamp-out-of-range';
  originalLat?: number;
  originalLon?: number;
  mismatchDistanceMeters?: number;
  hasGpsMetadata?: boolean;
  hasTimestampMetadata?: boolean;
  timestampAlternative?: {
    lat: number;
    lon: number;
    progress: number;
    routeDistance?: number;
    routeSegmentId?: string;
    routeSegmentDistance?: number;
  };
}

export interface VideoAnnotation {
  id: string;
  file: File | null;
  url: string;
  isPlaceholder: boolean;
  originalFileName?: string;
  lat?: number;
  lon?: number;
  timestamp?: Date;
  progress: number;
  title?: string;
  description?: string;
  /** Clip length in seconds, as the browser that decoded it reports it. */
  durationSeconds?: number;
  /** How the clip found its place on the route, mirroring `PictureAnnotation`. */
  placementSource?: 'gps' | 'timestamp' | 'manual';
  routeDistance?: number;
  routeSegmentId?: string;
  routeSegmentDistance?: number;
}

export interface IconChange {
  id: string;
  progress: number;
  /** Stable distance from the journey start, used when timing mode changes. */
  routeDistance?: number;
  /** Stable journey-segment anchor, so a connector added before it does not move it. */
  routeSegmentId?: string;
  /** Distance in metres from the start of `routeSegmentId`. */
  routeSegmentDistance?: number;
  icon: string;
  label?: string;
}

export interface TextAnnotation {
  id: string;
  /** A section card follows the start of this journey segment until moved. */
  routeSectionSegmentId?: string;
  /** Show the same moment once on each nearby route in the journey. */
  showOnMatchingRoutes?: boolean;
  progress: number;
  /** Stable distance from the journey start, used when timing mode changes. */
  routeDistance?: number;
  /**
   * Stable journey-segment anchor. A journey-wide distance shifts by the
   * length of any connector (a ferry, a drive) inserted before it, which put
   * an island's day card out at sea on the previous crossing; the segment and
   * the distance into it do not.
   */
  routeSegmentId?: string;
  /** Distance in metres from the start of `routeSegmentId`. */
  routeSegmentDistance?: number;
  lat: number;
  lon: number;
  title: string;
  subtitle?: string;
  code?: string;
  /** Optional small heading above the note; falls back to the localized default. */
  eyebrow?: string;
  meta?: string;
  description?: string;
  color: string;
  elevation?: number;
  displayDuration: number;
  /** Optional lead time for the map pin; absent uses the shared setting. */
  pinLeadDuration?: number;
  /** A transparent map caption or a longer field note with a route symbol. */
  presentation?: 'map-card' | 'side-panel';
  /** `map:<glyph>` selects a shared map icon; other values remain emoji. */
  logo?: string;
  /** Fill the annotation pin with its color; false leaves the map visible. */
  markerFilled?: boolean;
  /** Additional playback time spent easing through this point, in ms. */
  holdDuration?: number;
  /**
   * `stop` (default) eases the marker down around the point while the note is
   * read. `moving` keeps the replay at normal speed: the note is shown on
   * screen for `displayDuration` as the marker carries on, and `holdDuration`
   * is ignored — for context ("how it works") that needs no stop.
   */
  pace?: 'stop' | 'moving';
  /** Optional authored wording for each UI language. Missing languages use title/subtitle. */
  translations?: Partial<Record<LanguageCode, { title: string; subtitle?: string; eyebrow?: string; meta?: string; description?: string }>>;
}

export * from './landmarks';

export interface PlaybackState {
  isPlaying: boolean;
  currentTime: number;
  totalDuration: number;
  progress: number;
  speed: number;
  currentSegmentIndex: number;
  segmentProgress: number;
  routeTimingMode: RouteTimingMode;
}

export type MapStyle = 'satellite' | 'topo' | 'street' | 'outdoor' | 'esri-clarity' | 'wayback' | 'mapbox-streets' | 'sentinel-winter';
/**
 * Color treatment applied to the basemap imagery only. The route, markers and
 * landmark labels keep their own colors so they stand out against a muted or
 * black-and-white map (issue #99).
 */
export type MapFilter = 'none' | 'muted' | 'mono' | 'noir';
export type RouteTimingMode = 'recorded' | 'uniform';
export type JourneyStatsMode = 'cumulative' | 'per-track';

export interface MapOverlays {
  skiPistes: boolean;
  slopeOverlay: boolean;
  placeLabels: boolean;
  aspectOverlay: boolean;
}

export interface MapStyleConfig {
  id: MapStyle;
  name: string;
  url: string;
  thumbnail?: string;
}

export type CameraMode = 'overview' | 'follow' | 'follow-behind' | 'aerial-follow' | 'cinematic';

export interface CameraSettings {
  mode: CameraMode;
  zoom: number;
  pitch: number;
  bearing: number;
  followBehindPreset:
    | 'maximum-close'
    | 'extreme-close'
    | 'ultra-close'
    | 'very-close'
    | 'close'
    | 'medium'
    | 'far';
  followBehindZoomLevel: number;
  /** Null retains the distance-dependent default tilt. */
  followBehindPitch: number | null;
  /** 0 = maximally stable/smooth camera, 1 = maximally reactive/tight tracking. */
  cameraStability: number;
  /** Overall zoom offset applied to automatic cinematic flight (-1.5 = farther, +1.5 = closer). */
  cinematicZoomOffset?: number;
  /** Overall tilt/pitch offset applied to automatic cinematic flight (-20 = higher view, +10 = lower to ground). */
  cinematicPitchOffset?: number;
  /** Whether the opening zoomed-out fly-in plays at the start of the replay (default true). */
  introEnabled?: boolean;
  /** Starting map zoom level for the opening establishing shot (1.5 = world/continent, 10 = valley; default 3.5). */
  introStartZoom?: number;
  /** Duration in seconds of the opening zoom-in animation (1..10 s; default 3.5). */
  introDurationSeconds?: number;
}

export type VideoFormat = 'webm' | 'mp4';
export type VideoQuality = 'low' | 'medium' | 'high' | 'ultra';
export type AspectRatio = '16:9' | '4:5' | '1:1' | '9:16';

/**
 * `standard` advances as soon as the map has drawn a frame. `studio` waits for
 * every tile of each frame to finish loading first, so no frame is encoded
 * against the coarse fallback basemap — at roughly 6x the export wall clock.
 */
export type VideoQualityMode = 'standard' | 'studio';

export interface TileZoomConfig {
  /** Clamp the minimum imagery tile zoom level (6–19). Null/undefined = automatic. */
  minZoom?: number | null;
  /** Clamp the maximum imagery tile zoom level (6–19). Null/undefined = automatic. */
  maxZoom?: number | null;
  /** Maximum total imagery tiles allowed per frame (50–2400). Null/undefined = automatic. */
  maxTiles?: number | null;
  /** Maximum imagery tiles allowed for any single zoom level per frame (8–600). Null/undefined = automatic. */
  maxTilesPerZoom?: number | null;
  /** Maximum distinct tile zoom levels visible on screen at once (1–6). Null/undefined = automatic. */
  maxZoomLevels?: number | null;
}

export interface VideoExportSettings {
  format: VideoFormat;
  quality: VideoQuality;
  qualityMode: VideoQualityMode;
  fps: number;
  resolution: { width: number; height: number };
  aspectRatio: AspectRatio;
  includeAudio: boolean;
  includeCover: boolean;
  /** Optional Studio map tile zoom detail override (saved in .replay). */
  studioTileDetail?: 'smooth' | 'standard' | 'high';
  /** Optional advanced tile zoom & tile-budget overrides (saved in .replay, live-previewed). */
  tileZoomConfig?: TileZoomConfig;
}

export type SocialShareTemplate = 'map-first' | 'photo-first' | 'split';
export type SocialShareAspectRatio = '16:9' | '4:5' | '1:1' | '9:16';
export type SocialShareLayoutPreset = 'classic' | 'long-way' | 'ridge-photo' | 'photo-grid';
export type SocialShareStatMetric = 'distance' | 'elevationGain' | 'duration' | 'movingDuration' | 'pace' | 'heartRate' | 'speed' | 'altitude' | 'maxElevation' | 'elevationLoss' | 'maxSpeed' | 'custom';

export interface SocialShareStat {
  id: string;
  metric: SocialShareStatMetric;
  label: string;
  value: string;
  visible: boolean;
  icon?: string;
}

export interface SocialSharePhotoSlot {
  id: string;
  imageUrl: string | null;
  x: number;
  y: number;
  w: number;
  h: number;
  offsetX: number;
  offsetY: number;
  scale: number;
  /** Draw this frame over the split layout's map inset. */
  aboveMap?: boolean;
}

export interface SocialShareRouteTransform {
  offsetX: number;
  offsetY: number;
  scale: number;
  opacity: number;
}

export interface SocialSharePhotoTransform {
  offsetX: number;
  offsetY: number;
  scale: number;
}

export interface SocialShareSettings {
  template: SocialShareTemplate;
  layoutPreset: SocialShareLayoutPreset;
  aspectRatio: SocialShareAspectRatio;
  selectedPictureId: string | null;
  photoSlots: SocialSharePhotoSlot[];
  /** Normalized position and size of the map inset in photo + map layouts. */
  splitMapFrame?: { x: number; y: number; w: number; h: number };
  showSplitMap?: boolean;
  titleMode: 'journey-name' | 'track-name' | 'custom';
  customTitle: string;
  titleScale: number;
  titleWidth: number;
  titleColor: string;
  /** Normalized offsets for directly positioning the title layer in the poster editor. */
  titleOffsetX: number;
  titleOffsetY: number;
  /** Normalized top-left position of the required TrailReplay logo on the poster. */
  logoPositionX: number;
  logoPositionY: number;
  locationLabel: string;
  showLocation: boolean;
  /** Include map landmarks and place labels on covers. Disabled by default. */
  showMapPlaces?: boolean;
  showStats: boolean;
  stats: SocialShareStat[];
  statsLayout: 1 | 2 | 3 | 4;
  statsStyle: 'minimal' | 'cards' | 'accent';
  statsColor: string;
  /** Normalized stats box on the cover; created when the user moves or resizes it. */
  statsFrame?: { x: number; y: number; w: number; h: number };
  /** Whether the stats area uses a readability scrim or filled stat cards. */
  showStatsBackground?: boolean;
  statsScale: number;
  showElevationMiniChart: boolean;
  /** Map camera used for this cover, separate from the replay camera. */
  mapCamera?: { trackKey: string; center: [number, number]; zoom: number; pitch: number; bearing: number };
  routeTransform: SocialShareRouteTransform;
  photoTransform: SocialSharePhotoTransform;
  /** How far up the data panel (stats + elevation) is shifted from the bottom, as a fraction of poster height (0 = bottom). */
  dataPanelOffsetY: number;
  routeGlow: boolean;
}

export interface HeartRateZone {
  min: number;
  max: number;
  color: string;
  label: string;
}

export interface ComparisonTrack {
  id: string;
  name: string;
  color: string;
  track: GPXTrack;
  visible: boolean;
  offset: number;
  /** Set when this track was auto-grouped with an overlapping-time upload; names the primary track's id. */
  groupId?: string;
  /** Original sequence entries retained when an already loaded route is compared. */
  sequenceRestore?: {
    trackIndex: number;
    segments: Array<{ index: number; segment: JourneySegment }>;
  };
}

export type UnitSystem = 'metric' | 'imperial';

export type ColorMode = 'fixed' | 'heartRate' | 'zones';
export type OverlayFont = 'modern' | 'editorial' | 'technical' | 'condensed' | 'geometric' | 'poster' | 'display';

export interface TrailColorZone {
  id: string;
  fromProgress: number;
  toProgress: number;
  color: string;
}

export interface TrailStyleSettings {
  // Trail Color
  trailColor: string;
  colorMode: ColorMode;
  heartRateZones: HeartRateZone[];
  // Marker Settings
  markerType: 'icon' | 'dot';
  markerColor: string;
  showMarker: boolean;
  markerSize: number;
  currentIcon: string;
  showCircle: boolean;
  // Track Labels
  showTrackLabels: boolean;
  trackLabel: string;
  ghostTrailOpacity: number;
  colorZones: TrailColorZone[];
  /** Self-hosted OFL font used by labels, annotations and stats. */
  overlayFont: OverlayFont;
}

/**
 * `duration` is the total elapsed clock (stops included); `movingDuration` is
 * the same replay measured on the moving clock. They are two selectable stats
 * rather than one stat with a preference, so a replay can show both.
 */
export type StatId =
  | 'distance'
  | 'duration'
  | 'movingDuration'
  | 'pace'
  | 'elevation'
  | 'heartRate'
  | 'speed'
  | 'altitude';

export interface LocationChapterSettings {
  level: 'off' | 'country' | 'region' | 'adm2' | 'adm3' | 'adm4' | 'adm5';
  color: string;
  width: number;
  fill: boolean;
  showName: boolean;
  showFlag: boolean;
  zoomToPlace: boolean;
  zoomDurationSeconds?: number;
  introZoomToPlace?: boolean;
  introCountryFirst?: boolean;
  introLevels?: Array<'country' | 'region' | 'adm2' | 'adm3' | 'adm4' | 'adm5'>;
  /** Explicitly keeps opening reveals enabled when travel reveals are off. */
  introWhenPlaybackOff?: boolean;
  introDurationSeconds?: number;
  traceBorder?: boolean;
  minimumStaySeconds?: number;
  durationSeconds: number;
}

export interface AppSettings {
  locationChapters: LocationChapterSettings;
  unitSystem: UnitSystem;
  language: LanguageCode;
  mapStyle: MapStyle;
  mapFilter: MapFilter;
  mapOverlays: MapOverlays;
  show3DTerrain: boolean;
  enhancedTerrain?: boolean;
  winterImageryDate?: string | null;
  terrainExaggeration: number;
  recordedElevationPrototype: boolean;
  show3DBuildings?: boolean;
  paint3DBuildings?: boolean;
  showHeartRate: boolean;
  showPictures: boolean;
  cameraMode: CameraMode;
  defaultAnimationSpeed: number;
  trailStyle: TrailStyleSettings;
  waybackRelease: number | null;
  waybackItemURL: string | null;
  visibleStats: StatId[];
  journeyStatsMode: JourneyStatsMode;
  statsPosition: { x: number; y: number } | null;
  statsScale: number;
  statsLayout: 'auto' | 'horizontal' | 'vertical';
  /** `panel` is the dark rounded card; `transparent` leaves only the text over the map. */
  statsBackground: 'panel' | 'transparent';
  statsPanelColor: string;
  statsIconColor: string;
  statsTextColor: string;
  statsColumns: number | null;
  /** Position within the available space around the scaled leaderboard (0–1). */
  leaderboardPosition: { x: number; y: number } | null;
  leaderboardScale: number;
  leaderboardBackground: 'panel' | 'transparent';
  showLeaderboard: boolean;
  paceMode: 'cumulative' | 'per-km';
  showElevationProfile: boolean;
  /** Upward offset as a fraction of the export frame height. */
  elevationProfileOffset?: number;
  /** Fill the area below the elevation line. */
  elevationProfileFilled: boolean;
  /** Height multiplier for the on-map elevation chart. */
  elevationProfileHeight: number;
  /** Optional draggable, top-down route inset. */
  showRouteOverview: boolean;
  routeOverviewPosition: { x: number; y: number } | null;
  /** During playback, show only the current route in the overview. */
  routeOverviewPerRoute: boolean;
  /** Automatically focus the elevation chart on significant climbs and descents. */
  dynamicElevationProfile: boolean;
  elevationProfilePerRoute: boolean;
  /** Route-specific boundary adjustments for automatically detected elevation sections. */
  elevationSectionOverrides: ElevationSectionOverride[];
  /** User-authored zoom sections added from the paused elevation editor. */
  customElevationSections: CustomElevationSection[];
  /** Automatically detected sections removed by the user. */
  hiddenElevationSectionIds: string[];
  /** Multiplier applied to landmark pins and their labels together. */
  landmarkScale: number;
  /** Classic colored markers or a compact, typography-led map label. */
  landmarkStyle: 'classic' | 'minimal';
  /** Fade landmark labels in with zoom instead of popping them in. */
  landmarkLabelFade: boolean;
  /** Scale for route annotation markers and their text. */
  annotationScale: number;
  annotationPinLeadDuration: number;
  annotationHoldDuration: number;
  /** Independent size settings; absent values inherit the older shared scale. */
  annotationMarkerScale?: number;
  annotationTextScale?: number;
  inactiveAnnotationsOpacity: number;
}

export interface ElevationSectionOverride {
  sectionId: string;
  segmentIndex: number;
  kind: 'climb' | 'descent';
  detectedStartProgress: number;
  detectedEndProgress: number;
  startProgress: number;
  endProgress: number;
}

export interface CustomElevationSection {
  id: string;
  segmentIndex: number;
  startProgress: number;
  endProgress: number;
}

export interface LiveStats {
  distance: number;
  duration: number;
  speed: number;
  pace: number;
  elevation: number;
  elevationGain: number;
  heartRate: number | null;
  cadence: number | null;
  power: number | null;
}

export type ActivityType = 'running' | 'cycling' | 'hiking' | 'walking' | 'skiing' | 'other';

export interface ActivityIcon {
  type: ActivityType;
  icon: string;
  label: string;
}
