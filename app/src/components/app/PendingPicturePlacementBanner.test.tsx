import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useAppStore } from '@/store/useAppStore';
import { parseGPX } from '@/utils/gpxParser';
import { PendingPicturePlacementBanner } from './PendingPicturePlacementBanner';

const initial = useAppStore.getState();
afterEach(() => { cleanup(); vi.unstubAllGlobals(); useAppStore.setState(initial, true); });

it.each([false, true])('keeps map placement cancellable without losing a selection (desktop: %s)', (desktop) => {
  vi.stubGlobal('matchMedia', () => ({ matches: desktop, addEventListener() {}, removeEventListener() {} }));
  const store = useAppStore.getState();
  store.setSidebarOpen(true);
  for (const id of ['one', 'two']) {
    store.queuePendingPicturePlacement({ id, file: new File([''], `${id}.jpg`), url: 'blob:test', displayDuration: 3000, placementReason: 'missing-gps' });
  }
  render(<PendingPicturePlacementBanner />);
  const map = screen.getByRole('button', { name: 'Place on map' });
  expect(map).toBeDisabled();
  fireEvent.click(screen.getByLabelText('Select one.jpg'));
  fireEvent.change(screen.getByLabelText('Latitude, longitude'), { target: { value: '1, 2' } });
  map.focus();
  fireEvent.click(map);
  expect(useAppStore.getState().pendingMediaMapPlacementActive).toBe(true);
  expect(useAppStore.getState().isSidebarOpen).toBe(desktop);
  const cancel = screen.getByRole('button', { name: 'Cancel map placement' });
  expect(cancel).toHaveFocus();
  if (desktop) {
    expect(screen.getByLabelText('Select one.jpg')).toBeVisible();
  } else {
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Minimize' })).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('Tap the map');
  }
  fireEvent.click(cancel);
  expect(useAppStore.getState().pendingMediaMapPlacementActive).toBe(false);
  expect(screen.getByRole('button', { name: 'Place on map' })).toHaveFocus();
  expect(screen.getByLabelText('Select one.jpg')).toBeChecked();
  expect(screen.getByLabelText('Select two.jpg')).not.toBeChecked();
  expect(screen.getByLabelText('Latitude, longitude')).toHaveValue('1, 2');
  expect(useAppStore.getState().pictures).toHaveLength(0);
});

it('places only selected media by coordinates and keeps the rest inactive', () => {
  const track = parseGPX('<?xml version="1.0"?><gpx version="1.1"><trk><trkseg><trkpt lat="42" lon="2"/><trkpt lat="42.1" lon="2"/></trkseg></trk></gpx>', 'route.gpx');
  useAppStore.setState((state) => {
    state.settings.language = 'en';
    state.tracks = [track];
    state.activeTrackId = track.id;
    state.journeySegments = [{ id: 'segment', type: 'track', trackId: track.id, duration: 60000 }];
  });
  for (const [id, mediaKind] of [['one', 'picture'], ['two', 'video']] as const) {
    useAppStore.getState().queuePendingPicturePlacement({ id, mediaKind, file: new File([''], `${id}.jpg`), url: 'blob:test', displayDuration: 3000, placementReason: 'missing-gps' });
  }
  render(<PendingPicturePlacementBanner />);
  expect((screen.getByLabelText('Select all') as HTMLInputElement).checked).toBe(false);
  fireEvent.click(screen.getByLabelText('Select one.jpg'));
  fireEvent.change(screen.getByLabelText('Latitude, longitude'), { target: { value: '42.05, 2' } });
  fireEvent.click(screen.getByRole('button', { name: /^Place$/ }));
  expect(useAppStore.getState().pictures).toHaveLength(1);
  expect(useAppStore.getState().pictures[0].routeSegmentId).toBe('segment');
  expect(useAppStore.getState().pictures[0].progress).toBeCloseTo(0.5, 2);
  expect(useAppStore.getState().pendingPicturePlacements.map((item) => item.id)).toEqual(['two']);
  expect(useAppStore.getState().videos).toHaveLength(0);
});

it('keeps the file list stable during playback and places the selection at the latest playhead', () => {
  const track = parseGPX('<gpx version="1.1"><trk><trkseg><trkpt lat="0" lon="0"/><trkpt lat="0" lon="0.01"/></trkseg></trk></gpx>', 'test.gpx');
  useAppStore.setState((state) => {
    state.tracks = [track];
    state.activeTrackId = track.id;
    state.journeySegments = [{ id: 'leg', type: 'track', trackId: track.id, duration: 60000 }];
    state.playback.progress = 0.1;
  });
  const file = new File([''], 'one.jpg');
  const name = vi.spyOn(file, 'name', 'get');
  useAppStore.getState().queuePendingPicturePlacement({ id: 'one', file, url: 'blob:test', displayDuration: 3000, placementReason: 'missing-gps' });
  render(<PendingPicturePlacementBanner />);
  fireEvent.click(screen.getByLabelText('Select one.jpg'));
  expect(name).toHaveBeenCalled();
  name.mockClear();
  act(() => useAppStore.setState((state) => { state.playback.progress = 0.75; }));
  expect(name).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Place at playhead' }));
  expect(useAppStore.getState().pictures[0]).toMatchObject({ id: 'one', progress: 0.75 });
  expect(useAppStore.getState().pendingPicturePlacements).toHaveLength(0);
});

it('refreshes the file list when the language, selection or queue changes', () => {
  const queue = useAppStore.getState().queuePendingPicturePlacement;
  for (const id of ['one', 'two']) {
    queue({ id, file: new File([''], `${id}.jpg`), url: 'blob:test', displayDuration: 3000, placementReason: 'missing-gps' });
  }
  render(<PendingPicturePlacementBanner />);
  fireEvent.click(screen.getByLabelText('Select all'));
  const transfer = { setData: vi.fn(), effectAllowed: '' };
  fireEvent.dragStart(screen.getByLabelText('Select two.jpg').parentElement!, { dataTransfer: transfer });
  expect(transfer.setData).toHaveBeenCalledWith('application/x-trailreplay-pending-media', '["one","two"]');
  act(() => useAppStore.getState().setSettings({ language: 'ca' }));
  expect(screen.getByLabelText('Selecciona-ho tot')).toBeChecked();
  fireEvent.click(screen.getByRole('button', { name: 'Elimina one.jpg' }));
  expect(screen.queryByText('one.jpg')).toBeNull();
  expect(useAppStore.getState().selectedPendingMediaIds).toEqual(['two']);
});

it('rejects invalid coordinates without removing the pending item', () => {
  useAppStore.getState().queuePendingPicturePlacement({ id: 'one', file: new File([''], 'one.jpg'), url: 'blob:test', displayDuration: 3000, placementReason: 'missing-gps' });
  render(<PendingPicturePlacementBanner />);
  fireEvent.click(screen.getByLabelText('Select one.jpg'));
  fireEvent.change(screen.getByLabelText('Latitude, longitude'), { target: { value: '200, 2' } });
  fireEvent.click(screen.getByRole('button', { name: /^Place$/ }));
  expect(screen.getByRole('alert')).toBeTruthy();
  expect(useAppStore.getState().pendingPicturePlacements).toHaveLength(1);
});

it('drags only the chosen unselected photo without selecting the whole queue', () => {
  for (const id of ['one', 'two']) useAppStore.getState().queuePendingPicturePlacement({ id, file: new File([''], `${id}.jpg`), url: 'blob:test', displayDuration: 3000, placementReason: 'missing-gps' });
  render(<PendingPicturePlacementBanner />);
  const row = screen.getByLabelText('Select one.jpg').parentElement!;
  const data: Record<string, string> = {};
  fireEvent.dragStart(row, { dataTransfer: { setData: (type: string, value: string) => { data[type] = value; }, effectAllowed: '' } });
  expect(JSON.parse(data['application/x-trailreplay-pending-media'])).toEqual(['one']);
  expect(useAppStore.getState().selectedPendingMediaIds).toEqual([]);
});
