import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { mapGlobalRef } from '@/utils/mapRef';
import { DEFAULT_SKY_COLOR, ENHANCED_TERRAIN_SKY } from '@/components/map/mapSky';
import { MAP_STYLE } from '@/components/map/mapStyle';
import { drawExportFrame } from './drawExportFrame';
import { createDefaultVideoExportSettings } from '@/store/defaults';
import { useAppStore } from '@/store/useAppStore';

function frameOptions() {
  const context = { fillStyle: '', fillRect: vi.fn(), drawImage: vi.fn() };
  const options: Parameters<typeof drawExportFrame>[0] = {
    recordingCanvasRef: { current: document.createElement('canvas') },
    recordingContextRef: { current: context as unknown as CanvasRenderingContext2D },
    videoExportSettings: { ...createDefaultVideoExportSettings(), resolution: { width: 1080, height: 1920 } },
    cachedOverlayRef: { current: null }, drawVideoFrame: vi.fn(), drawStatsValues: vi.fn(), drawElevationProgress: vi.fn(),
    svgMarkerImageCacheRef: { current: new Map() }, preloadSvgMarkerIcon: vi.fn(), markerTimeMs: 0, getTrackLabel: () => null,
    cachedLogoRef: { current: null }, overlayLastUpdateRef: { current: Date.now() }, overlayBusyRef: { current: false },
    overlayFramesSinceRefreshRef: { current: 0 }, overlayRefreshIntervalMs: 1000,
    updateOverlayAsync: vi.fn(), t: (key) => key,
  };
  return { context, options };
}

beforeEach(() => {
  const container = document.createElement('div');
  container.id = 'map-capture-container';
  container.getBoundingClientRect = () => new DOMRect(0, 0, 1080, 1920);
  document.body.appendChild(container);
  const canvas = document.createElement('canvas');
  canvas.width = 1080; canvas.height = 1920;
  mapGlobalRef.current = { getCanvas: () => canvas } as unknown as MapLibreMap;
});
afterEach(() => { document.body.replaceChildren(); mapGlobalRef.current = null; });

it('crops the landscape map into the selected 9:16 output', () => {
  const container = document.getElementById('map-capture-container')!;
  container.getBoundingClientRect = () => new DOMRect(0, 0, 1600, 900);
  const canvas = mapGlobalRef.current!.getCanvas();
  canvas.width = 1600; canvas.height = 900;
  const { context, options } = frameOptions();
  options.videoExportSettings = { ...options.videoExportSettings, aspectRatio: '9:16', resolution: { width: 810, height: 1440 } };
  drawExportFrame(options);
  const [, x, y, width, height, destX, destY, destWidth, destHeight] = context.drawImage.mock.calls[0];
  expect(x).toBeCloseTo((1600 - 900 * 9 / 16) / 2);
  expect(y).toBeCloseTo(0);
  expect(width).toBeCloseTo(900 * 9 / 16);
  expect(height).toBeCloseTo(900);
  expect([destX, destY, destWidth, destHeight]).toEqual([0, 0, 810, 1440]);
});

it('scales the clamped mobile map crop into the requested output frame', () => {
  const container = document.getElementById('map-capture-container')!;
  container.getBoundingClientRect = () => new DOMRect(0, 0, 320, 2132);
  const canvas = mapGlobalRef.current!.getCanvas();
  canvas.width = 1229; canvas.height = 8192;
  const { context, options } = frameOptions();
  options.videoExportSettings.resolution = { width: 1280, height: 720 };
  drawExportFrame(options);
  const [source, x, y, width, height, destX, destY, destWidth, destHeight] = context.drawImage.mock.calls[0];
  expect(source).toBe(canvas);
  expect(x).toBe(0);
  expect(y).toBeGreaterThan(0);
  expect(width).toBe(1229);
  expect(height).toBeCloseTo(720 / 1280 * 320 * 8192 / 2132);
  expect([destX, destY, destWidth, destHeight]).toEqual([0, 0, 1280, 720]);
});

describe('opaque sky in replay exports', () => {
  it('replaces the previous frame before compositing transparent map pixels on every frame', () => {
    const { context, options } = frameOptions();
    drawExportFrame(options);
    drawExportFrame(options);
    expect(context.fillStyle).toBe(DEFAULT_SKY_COLOR);
    expect(context.fillRect.mock.calls).toEqual([[0, 0, 1080, 1920], [0, 0, 1080, 1920]]);
    const fills = context.fillRect.mock.invocationCallOrder;
    const maps = context.drawImage.mock.invocationCallOrder;
    expect(fills[0]).toBeLessThan(maps[0]);
    expect(maps[0]).toBeLessThan(fills[1]);
    expect(fills[1]).toBeLessThan(maps[1]);
  });

  it('uses the same clear background with enhanced terrain enabled', () => {
    const original = useAppStore.getState().settings;
    try {
      useAppStore.getState().setSettings({ show3DTerrain: true, enhancedTerrain: true });
      const { context, options } = frameOptions();
      drawExportFrame(options);
      expect(context.fillStyle).toBe(ENHANCED_TERRAIN_SKY['horizon-color']);
      expect(context.fillRect).toHaveBeenCalledWith(0, 0, 1080, 1920);
    } finally {
      useAppStore.getState().setSettings(original);
    }
  });

  it('uses the same blue while the map canvas is unavailable', () => {
    mapGlobalRef.current = null;
    const { context, options } = frameOptions();
    drawExportFrame(options);
    expect(context.fillStyle).toBe(DEFAULT_SKY_COLOR);
    expect(context.fillRect).toHaveBeenCalledWith(0, 0, 1080, 1920);
    expect(context.drawImage).not.toHaveBeenCalled();
  });

  it('defines opaque blue sky with subtle horizon haze in the shared map style', () => {
    expect(MAP_STYLE.sky['sky-color']).toBe(DEFAULT_SKY_COLOR);
    expect(MAP_STYLE.sky['horizon-color']).toBe(DEFAULT_SKY_COLOR);
    expect(MAP_STYLE.sky['sky-horizon-blend']).toBe(0.35);
    expect(MAP_STYLE.sky['fog-ground-blend']).toBe(0.72);
  });

  it('paints both colors of a unified comparison marker into the exported canvas', () => {
    const marker = document.createElement('div');
    marker.className = 'tr-marker';
    marker.getBoundingClientRect = () => new DOMRect(100, 200, 24, 24);
    const dot = document.createElement('div');
    dot.dataset.markerDot = '';
    dot.dataset.markerColors = encodeURIComponent(JSON.stringify(['#c1652f', '#3b82f6']));
    dot.style.width = '24px';
    dot.style.border = '2.5px solid white';
    marker.appendChild(dot);
    document.body.appendChild(marker);

    const { options } = frameOptions();
    const fills: string[] = [];
    const context = {
      fillStyle: '', fillRect: vi.fn(), drawImage: vi.fn(), save: vi.fn(), restore: vi.fn(),
      beginPath: vi.fn(), moveTo: vi.fn(), arc: vi.fn(), closePath: vi.fn(), stroke: vi.fn(),
      fill() { fills.push(this.fillStyle); },
    };
    options.recordingContextRef.current = context as unknown as CanvasRenderingContext2D;
    expect(document.querySelector('.tr-marker [data-marker-dot]')).toBe(dot);
    drawExportFrame(options);

    expect(context.drawImage).toHaveBeenCalled();
    expect(fills).toEqual(['#c1652f', '#3b82f6']);
    expect(context.moveTo).toHaveBeenCalledTimes(2);
    expect(context.arc).toHaveBeenCalledTimes(3);
    expect(context.stroke).toHaveBeenCalledOnce();
  });
});

it('paints location names, flags and source credits into cropped video frames', () => {
  const container = document.getElementById('map-capture-container')!;
  const label = document.createElement('div'); label.className = 'tr-location-chapter'; label.textContent = '🇪🇸 Spain'; label.dataset.locationAccent = '#123456'; container.appendChild(label);
  const credit = document.createElement('div'); credit.className = 'tr-location-credit'; credit.textContent = 'geoBoundaries · source · CC BY 4.0'; container.appendChild(credit);
  const { options } = frameOptions();
  const context = { font: '', fillStyle: '', fillRect: vi.fn(), drawImage: vi.fn(), save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), roundRect: vi.fn(), fill: vi.fn(), stroke: vi.fn(), fillText: vi.fn(), measureText: (value: string) => ({ width: value.length * 10 }) };
  const fonts: string[] = [];
  const fills: string[] = [];
  context.fillText.mockImplementation(() => fonts.push(context.font));
  context.fillRect.mockImplementation(() => fills.push(context.fillStyle));
  options.recordingContextRef.current = context as unknown as CanvasRenderingContext2D;
  useAppStore.getState().setTrailStyle({ overlayFont: 'editorial' });
  drawExportFrame(options);
  expect(context.fillText).toHaveBeenCalledWith('🇪🇸', expect.any(Number), expect.any(Number));
  expect(context.fillText).toHaveBeenCalledWith('Spain', expect.any(Number), expect.any(Number), expect.any(Number));
  expect(context.roundRect).not.toHaveBeenCalled();
  expect(fills).toContain('#123456');
  expect(fonts[context.fillText.mock.calls.findIndex(call => call[0] === 'Spain')]).toContain('Source Serif 4');
  expect(context.fillText.mock.calls.some(call => String(call[0]).includes('geoBoundaries'))).toBe(true);
  useAppStore.getState().reset();
});


it('copies the screen annotation into the exported video frame', () => {
  const note = document.createElement('canvas');
  note.className = 'tr-screen-annotation';
  note.width = 800; note.height = 160;
  note.getBoundingClientRect = () => new DOMRect(400, 700, 200, 40);
  document.getElementById('map-capture-container')!.appendChild(note);
  const { options } = frameOptions();
  const context = {
    fillStyle: '', fillRect: vi.fn(), drawImage: vi.fn(), save: vi.fn(), restore: vi.fn(),
    beginPath: vi.fn(), roundRect: vi.fn(), fill: vi.fn(), fillText: vi.fn(),
    measureText: (value: string) => ({ width: value.length * 10 }),
    createLinearGradient: () => ({ addColorStop: vi.fn() }),
  };
  options.recordingContextRef.current = context as unknown as CanvasRenderingContext2D;
  drawExportFrame(options);
  expect(context.drawImage).toHaveBeenCalledWith(note, 400, 700, 200, 40);
});

it('copies the live route overview to its position in the export', () => {
  const overview = document.createElement('canvas');
  overview.className = 'tr-route-overview';
  overview.width = 400; overview.height = 288;
  overview.getBoundingClientRect = () => new DOMRect(420, 720, 200, 144);
  document.getElementById('map-capture-container')!.appendChild(overview);
  const { options } = frameOptions();
  const context = {
    fillStyle: '', fillRect: vi.fn(), drawImage: vi.fn(), save: vi.fn(), restore: vi.fn(),
    beginPath: vi.fn(), roundRect: vi.fn(), fill: vi.fn(), fillText: vi.fn(),
    measureText: (value: string) => ({ width: value.length * 10 }),
    createLinearGradient: () => ({ addColorStop: vi.fn() }),
  };
  options.recordingContextRef.current = context as unknown as CanvasRenderingContext2D;
  drawExportFrame(options);
  expect(context.drawImage).toHaveBeenCalledWith(overview, 420, 720, 200, 144);
});

it('draws different animated marker frames at different video timestamps', () => {
  const marker = document.createElement('div');
  marker.className = 'tr-marker';
  marker.getBoundingClientRect = () => new DOMRect(100, 200, 28, 28);
  marker.innerHTML = '<div data-marker-icon style="filter:none"><span data-animated-icon="/media/images/animated-markers/runner-steady.svg" style="width:28px;height:28px"></span></div>';
  document.body.appendChild(marker);
  const { options } = frameOptions();
  const sprite = document.createElement('img');
  options.svgMarkerImageCacheRef.current.set('/media/images/animated-marker-frames/runner-steady.png', sprite);
  const context = { fillStyle: '', fillRect: vi.fn(), drawImage: vi.fn(), save: vi.fn(), restore: vi.fn() };
  options.recordingContextRef.current = context as unknown as CanvasRenderingContext2D;
  options.markerTimeMs = 0;
  drawExportFrame(options);
  options.markerTimeMs = 320;
  drawExportFrame(options);
  const frames = context.drawImage.mock.calls.filter(([image]) => image === sprite);
  expect(frames).toHaveLength(2);
  expect(frames[0].slice(1, 3)).toEqual([0, 0]);
  expect(frames[1].slice(1, 3)).toEqual([1280, 0]);
});


it('renders the 3D marker at route time even when the encoded timestamp includes earlier holds', () => {
  const marker = document.createElement('div');
  marker.className = 'tr-marker';
  marker.getBoundingClientRect = () => new DOMRect(100, 200, 28, 28);
  marker.innerHTML = '<div data-marker-icon style="filter:none"><span data-runner-3d style="width:28px;height:28px"><canvas></canvas></span></div>';
  document.body.appendChild(marker);
  const canvas = marker.querySelector('canvas')! as HTMLCanvasElement & { renderRunnerAt: (time: number) => void };
  canvas.renderRunnerAt = vi.fn();
  const { options } = frameOptions();
  const context = { fillStyle: '', fillRect: vi.fn(), drawImage: vi.fn(), save: vi.fn(), restore: vi.fn() };
  options.recordingContextRef.current = context as unknown as CanvasRenderingContext2D;
  options.markerTimeMs = 1250;
  const playback = useAppStore.getState().playback;
  useAppStore.getState().setPlayback({ currentTime: 420 });
  drawExportFrame(options);
  expect(canvas.renderRunnerAt).toHaveBeenCalledWith(420);
  expect(context.drawImage.mock.calls.some(([image]) => image === canvas)).toBe(true);
  useAppStore.getState().setPlayback(playback);
});

it('composites the active 3D transition canvas instead of the regular marker', () => {
  const marker = document.createElement('div');
  marker.className = 'tr-marker';
  marker.getBoundingClientRect = () => new DOMRect(100, 200, 28, 28);
  marker.innerHTML = '<div data-marker-icon style="filter:none"><span data-runner-3d style="width:28px;height:28px"><canvas></canvas><canvas data-marker-transition hidden></canvas></span></div>';
  document.body.appendChild(marker);
  const canvas = marker.querySelector('canvas:not([data-marker-transition])')! as HTMLCanvasElement & { renderRunnerAt: (time: number) => void };
  const transitionCanvas = marker.querySelector('canvas[data-marker-transition]')! as HTMLCanvasElement;
  canvas.renderRunnerAt = vi.fn(() => { transitionCanvas.hidden = false; });
  const { options } = frameOptions();
  const context = { fillStyle: '', fillRect: vi.fn(), drawImage: vi.fn(), save: vi.fn(), restore: vi.fn() };
  options.recordingContextRef.current = context as unknown as CanvasRenderingContext2D;
  drawExportFrame(options);
  expect(context.drawImage.mock.calls.some(([image]) => image === transitionCanvas)).toBe(true);
  expect(context.drawImage.mock.calls.some(([image]) => image === canvas)).toBe(false);
});

it('uses uploaded animation frames for video export', async () => {
  const { CUSTOM_ANIMATION_PREFIX, CUSTOM_ANIMATION_DURATION, customAnimationKey } = await import('@/utils/customMarker');
  const { getActivityIconMarkerHtml } = await import('@/utils/activityIcons');
  const data = { svg: 'data:image/svg+xml,%3Csvg%2F%3E', sprite: 'data:image/png;base64,AAAA', duration: CUSTOM_ANIMATION_DURATION };
  const value = CUSTOM_ANIMATION_PREFIX + btoa(JSON.stringify(data));
  const marker = document.createElement('div'); marker.className = 'tr-marker';
  marker.getBoundingClientRect = () => new DOMRect(100, 200, 28, 28);
  marker.innerHTML = `<div data-marker-icon style="filter:none">${getActivityIconMarkerHtml(value, 28, '#000000')}</div>`;
  expect(marker.querySelector('span')?.dataset.customAnimation).toBe(customAnimationKey(value));
  document.body.appendChild(marker);
  const { options } = frameOptions(); const sprite = document.createElement('img');
  options.svgMarkerImageCacheRef.current.set(data.sprite, sprite);
  const context = { fillStyle: '', fillRect: vi.fn(), drawImage: vi.fn(), save: vi.fn(), restore: vi.fn() };
  options.recordingContextRef.current = context as unknown as CanvasRenderingContext2D;
  options.markerTimeMs = 1000; drawExportFrame(options);
  expect(context.drawImage.mock.calls.some(([image]) => image === sprite)).toBe(true);
});

describe('layer order', () => {
  it('paints stats and elevation over photo pins, and the photo popup over all of them', () => {
    const { context, options } = frameOptions();
    const calls: string[] = [];
    const ctx = context as unknown as Record<string, unknown>;
    Object.assign(ctx, {
      save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), closePath: vi.fn(), clip: vi.fn(),
      arc: vi.fn(), stroke: vi.fn(), fill: vi.fn(() => calls.push('pin')),
    });
    const container = document.getElementById('map-capture-container')!;
    const pin = document.createElement('div');
    pin.className = 'tr-picture-marker';
    pin.getBoundingClientRect = () => new DOMRect(500, 100, 40, 40);
    container.appendChild(pin);
    // An occluded pin behind 3D terrain (opacity 0 from MapLibre's opacityWhenCovered)
    // must be skipped so it never bleeds through mountains in exported video.
    const occludedPin = document.createElement('div');
    occludedPin.className = 'tr-picture-marker';
    occludedPin.style.opacity = '0';
    occludedPin.getBoundingClientRect = () => new DOMRect(600, 120, 40, 40);
    container.appendChild(occludedPin);
    const overlay = document.createElement('canvas');
    const popupOverlay = document.createElement('canvas');
    options.cachedOverlayRef = { current: overlay };
    options.cachedPopupOverlayRef = { current: popupOverlay };
    context.drawImage.mockImplementation((source: unknown) => {
      if (source === overlay) calls.push('stats-panel');
      if (source === popupOverlay) calls.push('popup-chrome');
    });
    options.drawStatsValues = vi.fn(() => { calls.push('stats-values'); });
    options.drawElevationProgress = vi.fn(() => { calls.push('elevation'); });
    options.drawVideoFrame = vi.fn(() => { calls.push('clip'); });
    options.drawPicturePopup = vi.fn(() => { calls.push('photo'); return true; });

    drawExportFrame(options);

    expect(calls).toEqual(['pin', 'stats-panel', 'stats-values', 'elevation', 'popup-chrome', 'clip', 'photo']);
  });
});

it('keeps the map at its scale when the container grows before the canvas is resized (photo holds)', () => {
  const container = document.getElementById('map-capture-container')!;
  const canvas = mapGlobalRef.current!.getCanvas();
  canvas.width = 2000; canvas.height = 1000;
  // Canvas still laid out at its last size (1000x500 CSS px, 2x pixels)…
  canvas.getBoundingClientRect = () => new DOMRect(0, 0, 1000, 500);
  // …while the container has already grown to 1400x700.
  container.getBoundingClientRect = () => new DOMRect(0, 0, 1400, 700);
  const { context, options } = frameOptions();
  options.videoExportSettings = { ...options.videoExportSettings, aspectRatio: '16:9', resolution: { width: 1280, height: 720 } };
  drawExportFrame(options);
  const [, , , , height] = context.drawImage.mock.calls[0];
  // The 16:9 crop of a 1400x700 container is 700 CSS px tall; at 2 canvas px
  // per CSS px that is 1400 source px. The old container-based scale
  // (1000 / 700) read only 1000, magnifying the map 1.4x.
  expect(height / 700).toBeCloseTo(2);
});
