import type { CameraSettings, AppSettings, LanguageCode, RouteTimingMode, TrackElevationMode, TransportMode, SocialSharePhotoSlot, SocialShareSettings, VideoExportSettings } from '@/types';
import type { LandmarkType } from '@/types/landmarks';

/**
 * A recipe is the agent-facing input: a short JSON file describing what a
 * replay should contain, dropped on the page alongside the GPX files it names.
 *
 * It carries intent rather than geometry — "the aid station at km 6.5", not a
 * latitude — so the app resolves positions with its own track maths. That is
 * the point of the format: an author never has to reimplement the distance
 * accumulation, and can never disagree with it.
 *
 * The schema is documented for authors at app/public/replay-file.md.
 */
export interface Recipe {
  /** Marks the file as a recipe. Any casing, and the `.trailreplay` suffix is optional. */
  trailreplay?: string | number;
  name?: string;
  /** Default marker icon for every track that does not set its own. */
  activityIcon?: string;

  tracks?: RecipeTrackSpec[] | RecipeTrackGlob;
  comparisonTracks?: RecipeTrackSpec[];
  /** Distance in metres that makes an entire route split count as a difference. */
  comparisonThresholdMeters?: number;

  /**
   * How the tracks relate. `stitch` plays them one after another as one
   * journey; `alternatives` loads them all but plays only the active one, which
   * is what separate courses of the same race are.
   */
  mode?: 'stitch' | 'alternatives';
  /**
   * How screen time is shared between stitched legs. `by-distance` is the
   * default and the reason a 35 km day does not get the same seconds as an
   * 8 km one.
   */
  legDuration?: 'by-distance' | 'equal' | number;
  /** Total replay length in ms when legs are stitched. */
  totalDuration?: number;

  landmarks?: RecipeLandmark[];
  annotations?: RecipeAnnotation[];
  iconChanges?: RecipeIconChange[];
  /** Framed moments: the camera moves to each one, holds it, then returns to the automatic flight. */
  cameraShots?: RecipeCameraShot[];

  activeTrack?: string | number;
  routeTimingMode?: RouteTimingMode;
  showAutomaticLandmarks?: boolean;
  nearbyPlaceTypes?: LandmarkType[] | null;

  settings?: DeepPartial<AppSettings>;
  cameraSettings?: Partial<CameraSettings>;
  videoExportSettings?: Partial<VideoExportSettings>;
  socialShareSettings?: Omit<Partial<SocialShareSettings>, 'photoSlots'> & { photoSlots?: RecipeCoverPhotoSlot[] };
}

/** A poster frame can name a photo dropped beside the recipe or packed in its archive. */
export type RecipeCoverPhotoSlot = Partial<Omit<SocialSharePhotoSlot, 'imageUrl'>> & {
  file?: string;
  imageUrl?: string | null;
};

export type DeepPartial<T> = {
  [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K];
};

export interface RecipeTrackSpec {
  /** File name of a GPX/KML dropped alongside the recipe. Matched loosely — see matchTrackFiles. */
  file: string;
  name?: string;
  color?: string;
  activityIcon?: string;
  /** `terrain` drapes on the 3D DEM; `recorded` floats in 3D airspace (e.g. paragliding). */
  elevationMode?: TrackElevationMode;
  visible?: boolean;
  /** This leg's screen time in ms; overrides `legDuration`. */
  duration?: number;
  /** comparisonTracks only: start offset in seconds. */
  offset?: number;
  /**
   * How the journey gets here from the previous leg's finish: a ferry between
   * islands, a drive between trailheads. Stitched legs only; ignored on the
   * first. A string is the mode; the object form also sets the connector's
   * screen time in ms (default: by distance, capped at 10 s).
   */
  transportFromPrevious?: TransportMode | { mode: TransportMode; duration?: number };
}

/** `{ files: "*.gpx", order: "chronological" }` — take whatever was dropped. */
export interface RecipeTrackGlob {
  files: string;
  order?: 'chronological' | 'as-dropped' | 'name';
  color?: string | string[];
  activityIcon?: string;
}

/** Where something sits on the route. Exactly one of these forms is required. */
export interface RecipeAnchor {
  /** Distance along its track, in kilometres. What sources publish. */
  km?: number;
  lat?: number;
  lon?: number;
  /** Fraction of the whole replay, 0–1. */
  progress?: number;
  /** Which track a `km` is measured along: index, or name. Defaults to the first. */
  track?: string | number;
}

export interface RecipeLandmark extends RecipeAnchor {
  id?: string;
  title?: string;
  subtitle?: string;
  type?: LandmarkType;
  icon?: string;
  color?: string;
  importance?: 1 | 2 | 3 | 4 | 5;
  display?: 'subtle' | 'highlight';
  /**
   * Derive a set of landmarks instead of placing one. `overnight-stops` marks
   * where consecutive legs meet — the end of one day and the start of the next
   * is where you slept.
   */
  auto?: 'overnight-stops' | 'start' | 'finish' | 'start-finish';
}

export interface RecipeAnnotation extends RecipeAnchor {
  id?: string;
  title?: string;
  subtitle?: string;
  code?: string;
  eyebrow?: string;
  meta?: string;
  description?: string;
  color?: string;
  /** How long the card is on screen before the replay reaches the point, in ms. */
  displayDuration?: number;
  presentation?: 'map-card' | 'side-panel';
  logo?: string;
  holdDuration?: number;
  /**
   * `moving` shows the note for `displayDuration` while the marker keeps its
   * normal speed (no slowdown, `holdDuration` ignored). Default `stop`.
   */
  pace?: 'stop' | 'moving';
  translations?: Partial<Record<LanguageCode, { title: string; subtitle?: string; eyebrow?: string; meta?: string; description?: string }>>;
  auto?: 'overnight-stops';
  /**
   * Open the leg named by `track`: the card sits at the leg's start and shares
   * its slowdown with the marker's arrival animation (boat → bike…), so it adds
   * no stop of its own and the marker stays on screen. `km` is ignored.
   */
  section?: boolean;
}

export interface RecipeIconChange extends RecipeAnchor {
  id?: string;
  icon: string;
  label?: string;
}

/** Where the camera stands, seen from someone moving along the route. */
export type RecipeCameraView = 'behind' | 'ahead' | 'left' | 'right';

export interface RecipeCameraShot extends RecipeAnchor {
  id?: string;
  /** Names the shot in the import report; never shown in the video. */
  title?: string;
  /** Follows the route's direction. Use this or `bearing`, not both. Default `behind`. */
  view?: RecipeCameraView;
  /** Fixed compass direction the camera looks towards, in degrees; 0 is north. */
  bearing?: number;
  /** 0 looks straight down, 85 is almost level with the ground. Default 60. */
  pitch?: number;
  /** Raw map zoom, 0-20. Left out, the automatic distance is kept. */
  zoom?: number;
  /** How long the view is held, in ms, centred on the anchor. Default 2000. */
  holdDuration?: number;
}

/** What the app resolved, so a person can see the recipe did what was meant. */
export interface RecipeReport {
  trackCount: number;
  totalDistanceMeters: number;
  stitched: boolean;
  landmarks: RecipeResolvedEntry[];
  annotations: RecipeResolvedEntry[];
  iconChanges: RecipeResolvedEntry[];
  cameraShots: RecipeResolvedEntry[];
  warnings: string[];
}

export interface RecipeResolvedEntry {
  title: string;
  trackName: string;
  km: number;
  progress: number;
  /** When the replay reaches this, in seconds. */
  atSeconds: number;
  /** When a card comes on screen, in seconds. Absent for pins. */
  onScreenFromSeconds?: number;
  /**
   * How far the marker is from this entry's point on the route at the moment it
   * appears. Anything but ~0 means the entry is timed to a different part of
   * the replay than the place it names — the one number that catches a card
   * bound to the wrong route, or to the wrong lap of a repeated one.
   */
  markerOffMeters: number;
  /** Set when the entry was anchored by coordinate, so a bad pick is visible. */
  offRouteMeters?: number;
  /** Set when the entry was derived rather than authored. */
  derived?: boolean;
}

export class RecipeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RecipeError';
  }
}
