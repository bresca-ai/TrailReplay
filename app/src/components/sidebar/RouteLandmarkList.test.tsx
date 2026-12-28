import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useAppStore } from '@/store/useAppStore';
import { RouteLandmarkList } from './RouteLandmarkList';
import type { RouteLandmark } from '@/types/landmarks';

const landmark: RouteLandmark = { id: 'place', type: 'summit', source: 'enriched', display: 'subtle', lat: 42, lon: 1, progress: 0.5, title: 'Puig Alt', importance: 3 };
beforeEach(() => {
  useAppStore.getState().reset();
  useAppStore.getState().restoreHiddenLandmarks();
  useAppStore.getState().setSettings({ language: 'en' });
  useAppStore.getState().setEnrichedLandmarks([landmark]);
  useAppStore.getState().selectLandmark(landmark.id);
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ icons: { bicycle: { svg: '<svg><path d="M1 1L14 14Z"/></svg>', srcdir: 'transport' } } }) }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('searches the route moment icon library, adopts a derived landmark and displays the selected icon', async () => {
  render(<RouteLandmarkList />);
  expect(screen.getByRole('button', { name: 'Peak' })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search map icons' }), { target: { value: 'bicycle' } });
  fireEvent.click(await screen.findByRole('button', { name: 'bicycle' }));
  expect(useAppStore.getState().userLandmarks[0]).toMatchObject({ id: landmark.id, source: 'user', icon: 'pinhead:bicycle' });
  expect(screen.getByRole('button', { name: 'Puig Alt' }).querySelector('svg path')).toHaveAttribute('d', 'M1 1L14 14Z');
  fireEvent.click(screen.getByRole('button', { name: 'Emoji' }));
  expect(useAppStore.getState().userLandmarks[0].icon).toBe('emoji:🚰');
  const input = screen.getByRole('textbox', { name: /Emoji/ });
  fireEvent.change(input, { target: { value: '' } });
  fireEvent.change(input, { target: { value: '🏕️' } });
  expect(useAppStore.getState().userLandmarks[0].icon).toBe('emoji:🏕️');
});


it('shows overlapping candidates and moves a preferred landmark to the top', () => {
  useAppStore.getState().setEnrichedLandmarks([landmark, { ...landmark, id: 'other', title: 'Water', progress: 0.7, lat: 42.00001 }]);
  render(<RouteLandmarkList />);
  fireEvent.click(screen.getByRole('button', { name: 'Move Water up' }));
  expect(useAppStore.getState().landmarkPriorityIds).toEqual(['other', 'place']);
  expect(Array.from(screen.getAllByRole('listitem')).map((item) => item.textContent)).toEqual(['Water', 'Puig Alt']);
  expect(screen.getByRole('button', { name: 'Move Water up' })).toBeDisabled();
});

it.each(['user', 'enriched'] as const)('lets a %s landmark use a custom color alongside the suggested colors', (source) => {
  if (source === 'user') useAppStore.getState().addLandmark({ ...landmark, source: 'user' });
  render(<RouteLandmarkList />);
  expect(screen.getByRole('button', { name: 'Use color #E86F51' })).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Custom color'), { target: { value: '#123456' } });
  expect(useAppStore.getState().userLandmarks[0]).toMatchObject({ id: landmark.id, color: '#123456' });
  expect(screen.getByLabelText('Custom color')).toHaveValue('#123456');
});

it('applies color and icon to the checked landmarks while preserving their other properties', () => {
  const water: RouteLandmark = { ...landmark, id: 'water', type: 'water', title: 'Water', progress: 0.7 };
  const owned: RouteLandmark = { ...landmark, id: 'saved', source: 'user', title: 'Saved', icon: 'pin', color: '#123456' };
  useAppStore.getState().setEnrichedLandmarks([landmark, water]);
  useAppStore.getState().addLandmark(owned);

  render(<RouteLandmarkList />);
  const toggle = screen.getByRole('button', { name: 'Select landmarks' });
  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(screen.getByRole('checkbox', { name: 'Puig Alt' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Water' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Puig Alt' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Saved' }));
  expect(screen.getByRole('status')).toHaveTextContent('Selected landmarks: 2');
  expect(screen.getByRole('button', { name: 'Peak' })).toHaveAttribute('aria-pressed', 'false');

  fireEvent.click(screen.getByRole('button', { name: 'Peak' }));
  expect(useAppStore.getState().userLandmarks).toEqual([
    { ...owned, icon: 'summit' },
    { ...water, source: 'user', icon: 'summit', color: '#3C9DCC' },
  ]);

  fireEvent.change(screen.getByLabelText('Custom color'), { target: { value: '#654321' } });
  expect(useAppStore.getState().userLandmarks).toEqual([
    { ...owned, icon: 'summit', color: '#654321' },
    { ...water, source: 'user', icon: 'summit', color: '#654321' },
  ]);
  expect(useAppStore.getState().hiddenLandmarkIds).toEqual(['water']);
  expect(useAppStore.getState().selectedLandmarkId).toBeNull();

  fireEvent.click(toggle);
  expect(screen.queryByRole('checkbox', { name: 'Water' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Puig Alt' }));
  expect(screen.getByRole('textbox', { name: 'Name' })).toHaveValue('Puig Alt');
});
