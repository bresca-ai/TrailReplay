import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useAppStore } from '@/store/useAppStore';
import { LocationChapterControls } from './LocationChapterControls';
import { OpeningZoomControls } from './OpeningZoomControls';
import { useStartLocationLevels } from '@/hooks/useStartLocationLevels';

vi.mock('@/hooks/useComputedJourney', () => ({ useComputedJourney: () => ({ allCoordinates: [[2, 41]] }) }));
vi.mock('@/hooks/useStartLocationLevels', () => ({ useStartLocationLevels: vi.fn(() => ({ hasStart: true, retry: vi.fn(), results: {
  country: { status: 'available', name: 'Spain' }, region: { status: 'available', name: 'Catalonia' },
  adm2: { status: 'available', name: 'Girona' }, adm3: { status: 'available', name: 'Figueres' },
  adm4: { status: 'available', name: 'District' }, adm5: { status: 'available', name: 'Local' },
} })) }));

afterEach(() => { cleanup(); useAppStore.getState().reset(); });

function openSection(title: string) {
  const heading = screen.getByText(title);
  const section = heading.closest('details')!;
  expect(section).not.toHaveAttribute('open');
  fireEvent.click(heading);
  expect(section).toHaveAttribute('open');
  return within(section);
}
it('lets users choose regional chapters and customize the border and labels', () => {
  render(<LocationChapterControls />);
  const boundary = openSection('Place & border animations');
  expect(boundary.getByText('Choose a boundary level to highlight as the route moves.')).toBeVisible();
  expect(boundary.queryByText('Advanced settings')).not.toBeInTheDocument();
  fireEvent.change(boundary.getByLabelText('Boundary level while moving'), { target: { value: 'region' } });
  expect(useAppStore.getState().settings.locationChapters.level).toBe('region');
  openSection('Advanced settings');
  fireEvent.change(screen.getByLabelText('Border color'), { target: { value: '#123456' } });
  fireEvent.change(screen.getByLabelText('Border width'), { target: { value: '5' } });
  fireEvent.click(screen.getByLabelText('Show country flag'));
  expect(useAppStore.getState().settings.locationChapters).toMatchObject({ color: '#123456', width: 5, showFlag: false });
});
it('lets users choose a local level and any combination of opening levels', () => {
  render(<><OpeningZoomControls /><LocationChapterControls openingControlsVisible /></>);
  fireEvent.change(screen.getByLabelText('Boundary level while moving'), { target: { value: 'adm3' } });
  expect(useAppStore.getState().settings.locationChapters).toMatchObject({ level: 'adm3', introLevels: [] });
  openSection('Opening zoom-in');
  openSection('Opening places');
  openSection('Place & border animations');
  openSection('Advanced settings');
  fireEvent.click(screen.getByLabelText('Administrative level (ADM3)'));
  fireEvent.click(screen.getByLabelText('Countries (ADM0)'));
  fireEvent.click(screen.getByLabelText('Regions (ADM1)'));
  expect(useAppStore.getState().settings.locationChapters.introLevels).toEqual(expect.arrayContaining(['country', 'region', 'adm3']));
  fireEvent.click(screen.getByLabelText('Administrative level (ADM3)'));
  expect(useAppStore.getState().settings.locationChapters.introLevels).not.toContain('adm3');
  expect(screen.getByLabelText('Minimum time inside (seconds)')).toHaveValue('0');
  fireEvent.change(screen.getByLabelText('Boundary level while moving'), { target: { value: 'country' } });
  expect(useAppStore.getState().settings.locationChapters.introLevels).toEqual(expect.arrayContaining(['country', 'region']));
  expect(screen.getByLabelText('Camera move duration (seconds)')).toHaveValue('10');
  fireEvent.change(screen.getByLabelText('Camera move duration (seconds)'), { target: { value: '14' } });
  expect(useAppStore.getState().settings.locationChapters.zoomDurationSeconds).toBe(14);
  fireEvent.click(screen.getByLabelText('Zoom out when entering a place'));
  expect(screen.queryByLabelText('Camera move duration (seconds)')).not.toBeInTheDocument();
  expect(screen.getByLabelText('Fit places during the opening zoom')).toBeChecked();
});
it('allows opening levels while travel reveals are off and preserves them when switching travel off', () => {
  render(<><OpeningZoomControls /><LocationChapterControls openingControlsVisible /></>);
  expect(screen.getByLabelText('Boundary level while moving')).toHaveValue('off');
  const opening = openSection('Opening zoom-in');
  expect(opening.getByRole('slider', { name: 'Zoom-in duration' })).toBeVisible();
  expect(opening.getByRole('button', { name: 'Preview opening zoom' })).toBeVisible();
  const places = openSection('Opening places');
  expect(places.queryByLabelText('Border color')).not.toBeInTheDocument();
  fireEvent.click(places.getByLabelText('Countries (ADM0)'));
  expect(places.getByText('Selected: 1')).toBeVisible();
  const color = places.getByLabelText('Border color');
  expect(screen.getAllByLabelText('Border color')).toHaveLength(1);
  fireEvent.change(color, { target: { value: '#123456' } });
  expect(useAppStore.getState().settings.locationChapters.color).toBe('#123456');
  expect(useAppStore.getState().settings.locationChapters).toMatchObject({ level: 'off', introLevels: ['country'], introWhenPlaybackOff: true });
  expect(opening.getByLabelText('Opening duration (seconds)')).toBeVisible();
  expect(places.queryByLabelText('Opening duration (seconds)')).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Boundary level while moving'), { target: { value: 'region' } });
  fireEvent.change(screen.getByLabelText('Boundary level while moving'), { target: { value: 'off' } });
  expect(screen.getByLabelText('Countries (ADM0)')).toBeChecked();
  expect(useAppStore.getState().settings.locationChapters).toMatchObject({ level: 'off', introLevels: ['country'], introWhenPlaybackOff: true });
  fireEvent.click(screen.getByLabelText('Countries (ADM0)'));
  expect(screen.queryByLabelText('Opening duration (seconds)')).not.toBeInTheDocument();
  expect(screen.queryByLabelText('Border color')).not.toBeInTheDocument();
  fireEvent.click(places.getByLabelText('Countries (ADM0)'));
  expect(places.getByLabelText('Border color')).toHaveValue('#123456');
});
it('shows start names and offers only levels with a known place for the opening', () => {
  const start = { hasStart: true, retry: vi.fn(), results: {
    country: { status: 'available', name: 'Spain' }, region: { status: 'available', name: 'Catalonia' },
    adm2: { status: 'unavailable' }, adm3: { status: 'error' }, adm4: { status: 'pending' }, adm5: { status: 'unavailable' },
  } } as const;
  vi.mocked(useStartLocationLevels).mockReturnValueOnce(start);
  useAppStore.getState().setSettings({ locationChapters: { ...useAppStore.getState().settings.locationChapters, level: 'region' } });
  render(<><OpeningZoomControls /><LocationChapterControls openingControlsVisible /></>);
  const boundary = openSection('Place & border animations');
  expect(boundary.getByRole('option', { name: 'Countries (ADM0)' })).toBeInTheDocument();
  expect(boundary.getByRole('option', { name: 'ADM2 · Administrative level' })).toBeInTheDocument();
  openSection('Opening zoom-in');
  const places = openSection('Opening places');
  expect(places.getByText('Catalonia')).toBeInTheDocument();
  expect(places.getByLabelText('Countries (ADM0)')).toBeInTheDocument();
  expect(places.queryByLabelText('Administrative level (ADM2)')).not.toBeInTheDocument();
  expect(places.queryByLabelText('Administrative level (ADM3)')).not.toBeInTheDocument();
  expect(places.getByText('Checking places at the route start…')).toBeInTheDocument();
  expect(places.getByText(/Some levels could not be checked/)).toBeInTheDocument();
});
