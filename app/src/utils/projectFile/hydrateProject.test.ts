import { describe, expect, it } from 'vitest';
import { createAppStore } from '@/store/createAppStore';
import { createDefaultSettings } from '@/store/defaults';
import { parseGPX } from '@/utils/gpxParser';
import { buildReplayArchive } from './buildReplayArchive';
import { parseReplayArchive } from './parseReplayArchive';
import { hydrateProject } from './hydrateProject';

const sampleGpx = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="TrailReplay">
  <trk>
    <name>Ridge Loop</name>
    <trkseg>
      <trkpt lat="42.10000" lon="1.20000"><ele>1000</ele></trkpt>
      <trkpt lat="42.10050" lon="1.20050"><ele>1015</ele></trkpt>
      <trkpt lat="42.10100" lon="1.20100"><ele>1005</ele></trkpt>
    </trkseg>
  </trk>
</gpx>`;

describe('hydrateProject', () => {
  it('preserves the cover map camera separately from the playback camera', async () => {
    const source = createAppStore();
    source.getState().addTrack(parseGPX(sampleGpx, 'ridge.gpx'));
    const track = source.getState().tracks[0];
    const mapCamera = { trackKey: `${track.id}:${track.points.length}`, center: [1.201, 42.1] as [number, number], zoom: 14.5, pitch: 40, bearing: 75 };
    source.getState().setSocialShareSettings({ mapCamera });
    const archive = await buildReplayArchive(source.getState());
    const parsed = await parseReplayArchive(new File([archive], 'cover.replay'));
    const target = createAppStore();
    hydrateProject({ ...parsed, project: parsed.project! }, target.getState());
    expect(target.getState().socialShareSettings.mapCamera).toEqual(mapCamera);
    expect(target.getState().tracks[0].id).toBe(track.id);
    expect(target.getState().tracks[0].points).toHaveLength(track.points.length);
  });

  it('preserves the opening zoom and duration saved before the defaults changed', async () => {
    const source = createAppStore();
    source.getState().addTrack(parseGPX(sampleGpx, 'ridge.gpx'));
    source.getState().setCameraSettings({ introStartZoom: 3.5, introDurationSeconds: 3.5 });
    const archive = await buildReplayArchive(source.getState());
    const parsed = await parseReplayArchive(new File([archive], 'opening.replay'));
    const target = createAppStore();

    hydrateProject({ ...parsed, project: parsed.project! }, target.getState());

    expect(target.getState().cameraSettings).toMatchObject({ introStartZoom: 3.5, introDurationSeconds: 3.5 });
  });

  it('preserves an uploaded PNG marker when saving and reopening', async () => {
    const icon = 'data:image/png;base64,iVBORw0KGgo=';
    const source = createAppStore();
    source.getState().addTrack(parseGPX(sampleGpx, 'ridge.gpx'));
    source.getState().updateTrackIcon(source.getState().tracks[0].id, icon);
    const archive = await buildReplayArchive(source.getState());
    const parsed = await parseReplayArchive(new File([archive], 'marker.replay'));
    const target = createAppStore();
    hydrateProject({ ...parsed, project: parsed.project! }, target.getState());
    expect(target.getState().tracks[0].activityIcon).toBe(icon);
  });

  it.each([
    'data:model/gltf-binary;base64,Z2xURg==',
    'trailreplay-animation:' + btoa(JSON.stringify({ svg: 'data:image/svg+xml,%3Csvg%2F%3E', sprite: 'data:image/png;base64,AAAA', duration: 8000 })),
  ])('preserves a custom animation or model in a saved project', async (icon) => {
    const source = createAppStore();
    source.getState().addTrack(parseGPX(sampleGpx, 'ridge.gpx'));
    source.getState().updateTrackIcon(source.getState().tracks[0].id, icon);
    const archive = await buildReplayArchive(source.getState());
    const parsed = await parseReplayArchive(new File([archive], 'marker.replay'));
    const target = createAppStore();
    hydrateProject({ ...parsed, project: parsed.project! }, target.getState());
    expect(target.getState().tracks[0].activityIcon).toBe(icon);
  });

  it('restores supported map styles and falls back for unavailable providers', async () => {
    const source = createAppStore();
    source.getState().addTrack(parseGPX(sampleGpx, 'ridge.gpx'));
    source.getState().setMapStyle('satellite');
    const archive = await buildReplayArchive(source.getState());
    const parsed = await parseReplayArchive(new File([archive], 'map.replay'));
    const target = createAppStore();
    hydrateProject({ ...parsed, project: parsed.project! }, target.getState());
    expect(target.getState().settings.mapStyle).toBe('satellite');
    parsed.project!.settings!.mapStyle = 'unavailable-provider' as never;
    hydrateProject({ ...parsed, project: parsed.project! }, target.getState());
    expect(target.getState().settings.mapStyle).toBe(createDefaultSettings().mapStyle);
    // Winter imagery is hidden from the pickers, so saved winter replays open
    // on the default basemap instead of a style users cannot select.
    parsed.project!.settings!.mapStyle = 'sentinel-winter';
    hydrateProject({ ...parsed, project: parsed.project! }, target.getState());
    expect(target.getState().settings.mapStyle).toBe(createDefaultSettings().mapStyle);
  });

  it('preserves 3D building and imagery settings when a replay is saved and reopened', async () => {
    const source = createAppStore();
    source.getState().addTrack(parseGPX(sampleGpx, 'ridge.gpx'));
    source.getState().setSettings({ show3DBuildings: true, paint3DBuildings: false });
    const archive = await buildReplayArchive(source.getState());
    const parsed = await parseReplayArchive(new File([archive], 'buildings.replay'));
    const target = createAppStore();
    hydrateProject({ ...parsed, project: parsed.project! }, target.getState());
    expect(target.getState().settings).toMatchObject({ show3DBuildings: true, paint3DBuildings: false });
  });

  it('preserves camera transitions and their duration through a saved project', async () => {
    const source = createAppStore();
    source.getState().addTrack(parseGPX(sampleGpx, 'first.gpx'));
    source.getState().addTrack(parseGPX(sampleGpx, 'second.gpx'));
    const segments = source.getState().journeySegments;
    source.getState().reorderJourneySegments([segments[0], { id: 'camera', type: 'transport', mode: 'camera', from: { lat: 42.101, lon: 1.201 }, to: { lat: 42.1, lon: 1.2 }, duration: 7000, distance: 0, cameraTransitionZoom: 6, cameraTransitionPitch: 45 }, segments[1]]);
    const archive = await buildReplayArchive(source.getState());
    const parsed = await parseReplayArchive(new File([archive], 'camera.replay'));
    const target = createAppStore();
    hydrateProject({ ...parsed, project: parsed.project! }, target.getState());
    expect(target.getState().journeySegments[1]).toMatchObject({ mode: 'camera', duration: 7000, distance: 0, cameraTransitionZoom: 6, cameraTransitionPitch: 45 });
  });

  it('preserves comparison mode, existing activity icons, and the original sequence through a saved project', async () => {
    const source = createAppStore();
    const first = parseGPX(sampleGpx, 'first.gpx');
    const second = { ...parseGPX(sampleGpx, 'second.gpx'), activityIcon: 'svg-biking' };
    source.getState().addTrack(first);
    source.getState().addTrack(second);
    source.getState().updateJourneySegmentDuration(source.getState().journeySegments[1].id, 27_000);
    const originalSegments = source.getState().journeySegments;
    source.getState().moveTrackToComparison(second.id, first.id);
    source.getState().setComparisonMode('route');
    source.getState().setComparisonSlowdown(0.1);
    source.getState().setComparisonThresholdMeters(65);
    const blob = await buildReplayArchive(source.getState());
    const parsed = await parseReplayArchive(new File([blob], 'comparison.replay'));
    const target = createAppStore();
    hydrateProject({ ...parsed, project: parsed.project! }, target.getState());
    expect(target.getState().comparisonMode).toBe('route');
    expect(target.getState().comparisonSlowdown).toBe(0.1);
    expect(target.getState().comparisonThresholdMeters).toBe(65);
    delete parsed.project!.comparisonThresholdMeters;
    const legacy = createAppStore();
    hydrateProject({ ...parsed, project: parsed.project! }, legacy.getState());
    expect(legacy.getState().comparisonThresholdMeters).toBe(30);
    expect(target.getState().comparisonTracks[0].track.activityIcon).toBe('svg-biking');
    target.getState().ungroupComparisonTrack(second.id);
    expect(target.getState().journeySegments).toEqual(originalSegments);
    expect(target.getState().tracks[1].activityIcon).toBe('svg-biking');
  });

  it('preserves intentionally blank annotation text through save and reopen', async () => {
    const source = createAppStore();
    source.getState().addTrack(parseGPX(sampleGpx, 'ridge.gpx'));
    source.getState().addTextAnnotation({ id: 'empty', lat: 42.1, lon: 1.2, progress: 0.5, title: '', eyebrow: '', code: '', color: '#fff', displayDuration: 4000, presentation: 'side-panel', translations: { en: { title: '', eyebrow: '', meta: '', description: '' } } });
    const archive = await buildReplayArchive(source.getState());
    const parsed = await parseReplayArchive(new File([archive], 'empty.replay'));
    const target = createAppStore();
    hydrateProject({ ...parsed, project: parsed.project! }, target.getState());
    expect(target.getState().textAnnotations[0]).toMatchObject({ title: '', eyebrow: '', code: '', translations: { en: { title: '', eyebrow: '', meta: '', description: '' } } });
  });

  it('preserves the Taiwan locale and authored Chinese annotations through save and reopen', async () => {
    const source = createAppStore();
    source.getState().setSettings({ language: 'zh-TW' });
    source.getState().addTrack(parseGPX(sampleGpx, 'ridge-loop.gpx'));
    source.getState().addTextAnnotation({
      id: 'aid-station', lat: 42.1, lon: 1.2, progress: 0.5, title: 'Aid station', showOnMatchingRoutes: true,
      color: '#C1652F', displayDuration: 3000,
      translations: { 'zh-TW': { title: '第一補給站', subtitle: '飲水與點心' } },
    });
    const blob = await buildReplayArchive(source.getState());
    const parsed = await parseReplayArchive(new File([blob], '中文旅程.replay'));
    const target = createAppStore();
    hydrateProject({ ...parsed, project: parsed.project! }, target.getState());
    expect(target.getState().settings.language).toBe('zh-TW');
    expect(target.getState().journey?.name).toBe('我的旅程');
    expect(target.getState().textAnnotations[0].showOnMatchingRoutes).toBe(true);
    expect(target.getState().textAnnotations[0].translations?.['zh-TW']).toEqual({ title: '第一補給站', subtitle: '飲水與點心' });
  });

  it('restores tracks, journey, pictures (as placeholders), and settings from a saved archive', async () => {
    const sourceStore = createAppStore();
    const track = parseGPX(sampleGpx, 'ridge-loop.gpx');
    sourceStore.getState().addTrack(track);
    sourceStore.getState().updateJourneySegmentDuration(
      sourceStore.getState().journeySegments[0].id,
      45000,
    );
    sourceStore.getState().addPicture({
      id: 'picture-1',
      file: new File(['image'], 'summit.jpg', { type: 'image/jpeg' }),
      url: 'blob:summit',
      isPlaceholder: false,
      progress: 0.5,
      position: 0.5,
      displayDuration: 5000,
      title: 'Summit',
    });
    sourceStore.getState().setUnitSystem('imperial');
    sourceStore.getState().setCameraPosition({ lat: 42.1, lon: 1.2, zoom: 15.75, pitch: 42, bearing: 123 });

    const blob = await buildReplayArchive(sourceStore.getState());
    const parsed = await parseReplayArchive(new File([blob], 'project.replay'));

    const targetStore = createAppStore();
    // Pre-existing content should be fully replaced by hydration.
    targetStore.getState().addTrack(parseGPX(sampleGpx, 'stale.gpx'));

    hydrateProject({ ...parsed, project: parsed.project! }, targetStore.getState());

    const state = targetStore.getState();
    expect(state.tracks).toHaveLength(1);
    expect(state.tracks[0].id).toBe(track.id);
    expect(state.tracks[0].name).toBe('Ridge Loop');
    expect(state.activeTrackId).toBe(track.id);

    expect(state.journeySegments).toHaveLength(1);
    expect(state.journeySegments[0].type).toBe('track');
    expect((state.journeySegments[0] as { trackId: string }).trackId).toBe(track.id);
    expect(state.journeySegments[0].duration).toBe(45000);

    expect(state.pictures).toHaveLength(1);
    expect(state.pictures[0]).toMatchObject({
      id: 'picture-1',
      file: null,
      url: '',
      isPlaceholder: true,
      originalFileName: 'summit.jpg',
      title: 'Summit',
    });

    expect(state.settings.unitSystem).toBe('imperial');
    expect(state.cameraPosition).toEqual({ lat: 42.1, lon: 1.2, zoom: 15.75, pitch: 42, bearing: 123 });
  });

  it('carries a photo route anchor through a save and reopen', async () => {
    const sourceStore = createAppStore();
    sourceStore.getState().addTrack(parseGPX(sampleGpx, 'ridge-loop.gpx'));
    sourceStore.getState().addPicture({
      id: 'picture-anchored',
      file: new File(['image'], 'summit.jpg', { type: 'image/jpeg' }),
      url: 'blob:summit',
      isPlaceholder: false,
      progress: 0.5,
      position: 0.5,
      // Metres from the start of the journey. Without it, a reopened project
      // cannot be recalculated when the timing mode changes afterwards.
      routeDistance: 1234,
      routeSegmentId: sourceStore.getState().journeySegments[0].id,
      routeSegmentDistance: 1234,
      placementSource: 'gps',
      displayDuration: 5000,
    });

    const blob = await buildReplayArchive(sourceStore.getState());
    const parsed = await parseReplayArchive(new File([blob], 'project.replay'));

    const targetStore = createAppStore();
    hydrateProject({ ...parsed, project: parsed.project! }, targetStore.getState());

    expect(targetStore.getState().pictures[0]).toMatchObject({
      routeDistance: 1234,
      routeSegmentId: sourceStore.getState().journeySegments[0].id,
      routeSegmentDistance: 1234,
    });
  });

  it('leaves the anchor absent for projects saved before it existed', async () => {
    const sourceStore = createAppStore();
    sourceStore.getState().addTrack(parseGPX(sampleGpx, 'ridge-loop.gpx'));
    sourceStore.getState().addPicture({
      id: 'picture-legacy',
      file: new File(['image'], 'old.jpg', { type: 'image/jpeg' }),
      url: 'blob:old',
      isPlaceholder: false,
      progress: 0.25,
      position: 0.25,
      displayDuration: 5000,
    });

    const blob = await buildReplayArchive(sourceStore.getState());
    const parsed = await parseReplayArchive(new File([blob], 'project.replay'));

    const targetStore = createAppStore();
    hydrateProject({ ...parsed, project: parsed.project! }, targetStore.getState());

    expect(targetStore.getState().pictures[0].routeDistance).toBeUndefined();
  });

  it('carries camera stability and route timing mode through a save and reopen', async () => {
    const sourceStore = createAppStore();
    sourceStore.getState().addTrack(parseGPX(sampleGpx, 'ridge-loop.gpx'));
    sourceStore.getState().setCameraSettings({ cameraStability: 0.9 });
    sourceStore.getState().setSettings({ landmarkStyle: 'minimal' });
    sourceStore.getState().setRouteTimingMode('uniform');

    const blob = await buildReplayArchive(sourceStore.getState());
    const parsed = await parseReplayArchive(new File([blob], 'project.replay'));

    const targetStore = createAppStore();
    hydrateProject({ ...parsed, project: parsed.project! }, targetStore.getState());

    const state = targetStore.getState();
    expect(state.cameraSettings.cameraStability).toBe(0.9);
    expect(state.settings.landmarkStyle).toBe('minimal');
    expect(state.playback.routeTimingMode).toBe('uniform');
  });

  it('preserves an explicitly saved camera mode and recorded timing', async () => {
    const sourceStore = createAppStore();
    sourceStore.getState().addTrack(parseGPX(sampleGpx, 'ridge-loop.gpx'));
    sourceStore.getState().setCameraMode('follow');
    sourceStore.getState().setRouteTimingMode('recorded');
    const blob = await buildReplayArchive(sourceStore.getState());
    const parsed = await parseReplayArchive(new File([blob], 'project.replay'));
    const targetStore = createAppStore();
    hydrateProject({ ...parsed, project: parsed.project! }, targetStore.getState());
    expect(targetStore.getState().cameraSettings.mode).toBe('follow');
    expect(targetStore.getState().playback.routeTimingMode).toBe('recorded');
  });

  it('defaults route timing mode to recorded for projects saved before it existed', async () => {
    const sourceStore = createAppStore();
    sourceStore.getState().addTrack(parseGPX(sampleGpx, 'ridge-loop.gpx'));
    sourceStore.getState().setRouteTimingMode('uniform');

    const blob = await buildReplayArchive(sourceStore.getState());
    const parsed = await parseReplayArchive(new File([blob], 'project.replay'));
    delete (parsed.project as { routeTimingMode?: unknown }).routeTimingMode;

    const targetStore = createAppStore();
    hydrateProject({ ...parsed, project: parsed.project! }, targetStore.getState());

    expect(targetStore.getState().playback.routeTimingMode).toBe('recorded');
  });

  it('persists stats presentation and defaults legacy projects to the automatic 1x layout', async () => {
    const sourceStore = createAppStore();
    sourceStore.getState().addTrack(parseGPX(sampleGpx, 'ridge-loop.gpx'));
    sourceStore.getState().setSettings({
      statsScale: 1.6,
      statsLayout: 'vertical',
      statsColumns: 2,
      statsBackground: 'transparent',
      statsPanelColor: '#123456',
      statsIconColor: '#abcdef',
      statsTextColor: '#fefefe',
    });

    const blob = await buildReplayArchive(sourceStore.getState());
    const parsed = await parseReplayArchive(new File([blob], 'project.replay'));

    const scaledStore = createAppStore();
    hydrateProject({ ...parsed, project: parsed.project! }, scaledStore.getState());
    expect(scaledStore.getState().settings.statsScale).toBe(1.6);
    expect(scaledStore.getState().settings.statsLayout).toBe('vertical');
    expect(scaledStore.getState().settings.statsColumns).toBe(2);
    expect(scaledStore.getState().settings.statsBackground).toBe('transparent');
    expect(scaledStore.getState().settings.statsPanelColor).toBe('#123456');
    expect(scaledStore.getState().settings.statsIconColor).toBe('#abcdef');
    expect(scaledStore.getState().settings.statsTextColor).toBe('#fefefe');

    delete (parsed.project!.settings as Record<string, unknown>).statsScale;
    delete (parsed.project!.settings as Record<string, unknown>).statsLayout;
    delete (parsed.project!.settings as Record<string, unknown>).statsColumns;
    const legacyStore = createAppStore();
    hydrateProject({ ...parsed, project: parsed.project! }, legacyStore.getState());
    expect(legacyStore.getState().settings.statsScale).toBe(1);
    expect(legacyStore.getState().settings.statsLayout).toBe('auto');
    expect(legacyStore.getState().settings.statsColumns).toBeNull();
  });

  it('round trips leaderboard styling and defaults older projects', async () => {
    const source = createAppStore();
    source.getState().addTrack(parseGPX(sampleGpx, 'ridge-loop.gpx'));
    const presentation = { leaderboardPosition: { x: 0.25, y: 0.6 }, leaderboardScale: 1.4, leaderboardBackground: 'transparent' as const, showLeaderboard: false };
    source.getState().setSettings(presentation);
    const blob = await buildReplayArchive(source.getState());
    const parsed = await parseReplayArchive(new File([blob], 'project.replay'));
    const restored = createAppStore();
    hydrateProject({ ...parsed, project: parsed.project! }, restored.getState());
    expect(restored.getState().settings).toMatchObject(presentation);
    for (const key of Object.keys(presentation)) delete (parsed.project!.settings as Record<string, unknown>)[key];
    hydrateProject({ ...parsed, project: parsed.project! }, restored.getState());
    expect(restored.getState().settings).toMatchObject({ leaderboardPosition: null, leaderboardScale: 1, leaderboardBackground: 'panel', showLeaderboard: true });
  });

  it('preserves selected library and emoji landmark icons in saved projects', async () => {
    const source = createAppStore();
    source.getState().addTrack(parseGPX(sampleGpx, 'ridge.gpx'));
    for (const [id, icon] of [['bike', 'pinhead:bicycle'], ['tent', 'emoji:🏕️'], ['legacy', 'camp']]) {
      source.getState().addLandmark({ id, icon, type: 'custom', source: 'user', display: 'subtle', lat: 42, lon: 1, progress: 0.5, title: id, importance: 3 });
    }
    source.getState().updateLandmark('bike', { color: '#123456' });
    source.getState().setLandmarkPriorityIds(['tent', 'bike']);
    const blob = await buildReplayArchive(source.getState());
    const parsed = await parseReplayArchive(new File([blob], 'project.replay'));
    const restored = createAppStore();
    hydrateProject({ ...parsed, project: parsed.project! }, restored.getState());
    expect(restored.getState().landmarkPriorityIds).toEqual(['tent', 'bike']);
    delete parsed.project!.landmarkPriorityIds;
    hydrateProject({ ...parsed, project: parsed.project! }, restored.getState());
    expect(restored.getState().landmarkPriorityIds).toEqual([]);
    expect(restored.getState().userLandmarks.map((item) => item.icon)).toEqual(['pinhead:bicycle', 'emoji:🏕️', 'camp']);
    expect(restored.getState().userLandmarks[0].color).toBe('#123456');
  });

  it('keeps a saved annotation size and defaults new projects to 120 percent', async () => {
    const source = createAppStore();
    source.getState().addTrack(parseGPX(sampleGpx, 'ridge.gpx'));
    const archive = await buildReplayArchive(source.getState());
    const parsed = await parseReplayArchive(new File([archive], 'annotation-size.replay'));
    const target = createAppStore();
    hydrateProject({ ...parsed, project: parsed.project! }, target.getState());
    expect(target.getState().settings.annotationTextScale).toBe(1.2);
    const saved = parsed.project!.settings as Record<string, unknown>;
    delete saved.annotationTextScale;
    saved.annotationScale = 1.5;
    hydrateProject({ ...parsed, project: parsed.project! }, target.getState());
    expect(target.getState().settings.annotationTextScale).toBe(1.5);
  });

  it('preserves annotation appearance and timing defaults and overrides', async () => {
    const source = createAppStore();
    source.getState().addTrack(parseGPX(sampleGpx, 'ridge.gpx'));
    source.getState().setSettings({ annotationMarkerScale: 1.5, annotationTextScale: 0.8, annotationPinLeadDuration: 9000, annotationHoldDuration: 4000 });
    source.getState().addTextAnnotation({ id: 'water', lat: 42.1, lon: 1.2, progress: 0.5, title: 'Water', eyebrow: 'Trail', description: 'Refill here', color: '#123456', displayDuration: 4000, presentation: 'map-card', logo: 'map:water', markerFilled: false, pinLeadDuration: 3000, holdDuration: 2000 });
    const archive = await buildReplayArchive(source.getState());
    const parsed = await parseReplayArchive(new File([archive], 'annotation-settings.replay'));
    const target = createAppStore();
    hydrateProject({ ...parsed, project: parsed.project! }, target.getState());
    expect(target.getState().settings).toMatchObject({ annotationMarkerScale: 1.5, annotationTextScale: 0.8, annotationPinLeadDuration: 9000, annotationHoldDuration: 4000 });
    expect(target.getState().textAnnotations[0]).toMatchObject({ id: 'water', title: 'Water', eyebrow: 'Trail', description: 'Refill here', color: '#123456', presentation: 'map-card', logo: 'map:water', markerFilled: false, pinLeadDuration: 3000, holdDuration: 2000 });
  });

  it('preserves the overview position and elevation height in saved projects', async () => {
    const source = createAppStore();
    source.getState().addTrack(parseGPX(sampleGpx, 'ridge.gpx'));
    source.getState().setSettings({ showRouteOverview: true, routeOverviewPerRoute: true, routeOverviewPosition: { x: 0.3, y: 0.4 }, elevationProfileHeight: 1.7, elevationProfileFilled: false });
    const archive = await buildReplayArchive(source.getState());
    const parsed = await parseReplayArchive(new File([archive], 'overlay.replay'));
    const target = createAppStore();
    hydrateProject({ ...parsed, project: parsed.project! }, target.getState());
    expect(target.getState().settings).toMatchObject({ showRouteOverview: true, routeOverviewPerRoute: true, routeOverviewPosition: { x: 0.3, y: 0.4 }, elevationProfileHeight: 1.7, elevationProfileFilled: false });
  });

  it('persists dynamic elevation mode and keeps it disabled for legacy projects', async () => {
    const sourceStore = createAppStore();
    sourceStore.getState().addTrack(parseGPX(sampleGpx, 'ridge-loop.gpx'));
    sourceStore.getState().setSettings({
      dynamicElevationProfile: true,
      elevationProfilePerRoute: true,
      elevationSectionOverrides: [{
        sectionId: 'elevation-0-climb-1',
        segmentIndex: 0,
        kind: 'climb',
        detectedStartProgress: 0.1,
        detectedEndProgress: 0.5,
        startProgress: 0.15,
        endProgress: 0.55,
      }],
      customElevationSections: [{
        id: 'elevation-custom-1',
        segmentIndex: 0,
        startProgress: 0.2,
        endProgress: 0.4,
      }],
      hiddenElevationSectionIds: ['elevation-0-descent-2'],
    });

    const blob = await buildReplayArchive(sourceStore.getState());
    const parsed = await parseReplayArchive(new File([blob], 'project.replay'));

    const restoredStore = createAppStore();
    hydrateProject({ ...parsed, project: parsed.project! }, restoredStore.getState());
    expect(restoredStore.getState().settings.dynamicElevationProfile).toBe(true);
    expect(restoredStore.getState().settings.elevationProfilePerRoute).toBe(true);
    expect(restoredStore.getState().settings.elevationSectionOverrides).toHaveLength(1);
    expect(restoredStore.getState().settings.customElevationSections).toHaveLength(1);
    expect(restoredStore.getState().settings.hiddenElevationSectionIds).toEqual([
      'elevation-0-descent-2',
    ]);

    delete (parsed.project!.settings as Record<string, unknown>).dynamicElevationProfile;
    delete (parsed.project!.settings as Record<string, unknown>).elevationProfilePerRoute;
    delete (parsed.project!.settings as Record<string, unknown>).elevationSectionOverrides;
    delete (parsed.project!.settings as Record<string, unknown>).customElevationSections;
    delete (parsed.project!.settings as Record<string, unknown>).hiddenElevationSectionIds;
    const legacyStore = createAppStore();
    hydrateProject({ ...parsed, project: parsed.project! }, legacyStore.getState());
    expect(legacyStore.getState().settings.dynamicElevationProfile).toBe(false);
    expect(legacyStore.getState().settings.elevationProfilePerRoute).toBe(false);
    expect(legacyStore.getState().settings.elevationSectionOverrides).toEqual([]);
    expect(legacyStore.getState().settings.customElevationSections).toEqual([]);
    expect(legacyStore.getState().settings.hiddenElevationSectionIds).toEqual([]);
  });
});

describe('cinematic camera keyframes in a saved project', () => {
  it('survives a save and reload, so an authored sequence is not lost', async () => {
    const sourceStore = createAppStore();
    const track = parseGPX(sampleGpx, 'ridge-loop.gpx');
    sourceStore.getState().addTrack(track);
    const segmentId = sourceStore.getState().journeySegments[0].id;

    sourceStore.getState().addCinematicCameraKeyframe({
      id: 'keyframe-1',
      scope: 'local',
      holdDurationMs: 4500,
      zoomMode: 'custom',
      anchor: { routeSegmentId: segmentId, routeSegmentDistance: 120 },
      bearingDeg: 275,
      pitchDeg: 62,
      zoom: 15.5,
      frame: 'world',
      easing: 'smooth',
    });
    sourceStore.getState().addCinematicCameraKeyframe({
      id: 'keyframe-2',
      anchor: { routeSegmentId: segmentId, routeSegmentDistance: 340 },
      bearingDeg: 40,
      pitchDeg: 30,
      zoom: 12,
      frame: 'route',
      easing: 'hold',
    });

    const blob = await buildReplayArchive(sourceStore.getState());
    const parsed = await parseReplayArchive(new File([blob], 'project.replay'));

    const targetStore = createAppStore();
    hydrateProject({ ...parsed, project: parsed.project! }, targetStore.getState());

    // Every field matters: a keyframe that came back with the wrong anchor,
    // frame or easing would silently point the camera somewhere else.
    expect(targetStore.getState().cinematicCameraKeyframes).toEqual(
      sourceStore.getState().cinematicCameraKeyframes,
    );
  });

  it('opens a project saved before cinematic mode existed', async () => {
    const sourceStore = createAppStore();
    sourceStore.getState().addTrack(parseGPX(sampleGpx, 'ridge-loop.gpx'));

    const blob = await buildReplayArchive(sourceStore.getState());
    const parsed = await parseReplayArchive(new File([blob], 'project.replay'));
    // An older file simply has no such key.
    delete (parsed.project as { cinematicCameraKeyframes?: unknown }).cinematicCameraKeyframes;

    const targetStore = createAppStore();
    hydrateProject({ ...parsed, project: parsed.project! }, targetStore.getState());

    expect(targetStore.getState().cinematicCameraKeyframes).toEqual([]);
  });

  // The counterpart to the parser test: a project written by hand or by
  // scripts/make-replay.mjs supplies only routes and landmarks, and everything
  // else has to land on the same defaults a fresh session starts from.
  it('backfills defaults for a minimal hand-authored project', () => {
    const store = createAppStore();

    hydrateProject({
      manifest: {
        formatVersion: 1, appVersion: '0.0.0', projectName: 'Race',
        createdAt: '', savedAt: '', trackCount: 1, pictureCount: 0, videoCount: 0,
      },
      project: {
        formatVersion: 1,
        tracks: [{ routeFile: 'routes/ridge-loop.gpx', name: 'Stage 1' }],
        userLandmarks: [{
          id: 'aid-1', type: 'aid-station', source: 'user', display: 'highlight',
          lat: 42.1005, lon: 1.2005, progress: 0.5, title: 'Aid 1', importance: 5,
        }],
        settings: { trailStyle: { trailColor: '#123456' } as never },
      },
      tracks: [{ meta: { routeFile: 'routes/ridge-loop.gpx', name: 'Stage 1' }, gpxText: sampleGpx }],
      comparisonTracks: [],
      recipe: null,
      routes: [],
    }, store.getState());

    const state = store.getState();
    expect(state.tracks).toHaveLength(1);
    // The authored name wins over the GPX's own <name>.
    expect(state.tracks[0].name).toBe('Stage 1');
    expect(state.activeTrackId).toBe(state.tracks[0].id);
    expect(state.userLandmarks).toHaveLength(1);
    expect(state.userLandmarks[0].title).toBe('Aid 1');

    // Omitted collections come back empty rather than undefined.
    expect(state.pictures).toEqual([]);
    expect(state.videos).toEqual([]);
    expect(state.textAnnotations).toEqual([]);

    // An omitted journey means "same as dropping these GPX files on the page",
    // so addTrack's segment survives and the track actually plays.
    expect(state.journeySegments).toHaveLength(1);
    expect(state.journeySegments[0]).toMatchObject({ type: 'track', trackId: state.tracks[0].id });

    // A partial trailStyle keeps the rest of the defaults.
    expect(state.settings.trailStyle.trailColor).toBe('#123456');
    expect(state.settings.trailStyle.markerType).toBe('dot');
    expect(state.settings.unitSystem).toBe('metric');
    expect(state.videoExportSettings.fps).toBe(30);
    expect(state.socialShareSettings.aspectRatio).toBe('4:5');
    expect(state.playback.routeTimingMode).toBe('recorded');
  });

  it('keeps a segment per track so a multi-track project plays end to end', () => {
    const store = createAppStore();
    const meta = (n: number) => ({ routeFile: `routes/leg-${n}.gpx`, name: `Leg ${n}` });

    hydrateProject({
      manifest: {
        formatVersion: 1, appVersion: '0.0.0', projectName: 'Traverse',
        createdAt: '', savedAt: '', trackCount: 3, pictureCount: 0, videoCount: 0,
      },
      project: { formatVersion: 1, tracks: [meta(1), meta(2), meta(3)] },
      tracks: [1, 2, 3].map((n) => ({ meta: meta(n), gpxText: sampleGpx })),
      comparisonTracks: [],
      recipe: null,
      routes: [],
    }, store.getState());

    const state = store.getState();
    expect(state.tracks).toHaveLength(3);
    // the sample loop does not end where it starts, so the legs are joined by camera moves
    expect(state.journeySegments.map((s) => s.type === 'transport' ? s.mode : 'track')).toEqual(['track', 'camera', 'track', 'camera', 'track']);
    expect(state.journeySegments.flatMap((s) => s.type === 'track' ? [s.trackId] : []))
      .toEqual(state.tracks.map((t) => t.id));
  });

  it('honours an explicit empty journey', () => {
    const store = createAppStore();
    const meta = { routeFile: 'routes/leg.gpx', name: 'Leg' };

    hydrateProject({
      manifest: {
        formatVersion: 1, appVersion: '0.0.0', projectName: 'Solo',
        createdAt: '', savedAt: '', trackCount: 1, pictureCount: 0, videoCount: 0,
      },
      project: { formatVersion: 1, tracks: [meta], journeySegments: [] },
      tracks: [{ meta, gpxText: sampleGpx }],
      comparisonTracks: [],
      recipe: null,
      routes: [],
    }, store.getState());

    expect(store.getState().journeySegments).toEqual([]);
  });
});
