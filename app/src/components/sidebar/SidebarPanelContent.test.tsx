import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useAppStore } from '@/store/useAppStore';
import { SidebarPanelContent } from './SidebarPanelContent';
import { MenuDesignContext } from './menuDesign';

const { downloadReplayArchiveMock, settingsPanelBehavior } = vi.hoisted(() => ({
  downloadReplayArchiveMock: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
  settingsPanelBehavior: { shouldThrow: false },
}));

vi.mock('@/utils/projectFile/downloadReplayArchive', () => ({
  downloadReplayArchive: downloadReplayArchiveMock,
}));
vi.mock('./SettingsPanel', () => ({
  SettingsPanel: ({ section }: { section: string }) => {
    if (settingsPanelBehavior.shouldThrow) throw new Error('Settings render failed');
    return <div>Settings section: {section}</div>;
  },
}));
vi.mock('./WorkflowGuide', () => ({ WorkflowGuide: () => null }));

beforeEach(() => {
  settingsPanelBehavior.shouldThrow = false;
  downloadReplayArchiveMock.mockClear();
  useAppStore.getState().reset();
  useAppStore.getState().setSettings({ language: 'en' });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('separates map and camera on desktop', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  useAppStore.getState().setActivePanel('settings');
  render(<SidebarPanelContent />);
  expect(await screen.findByText('Settings section: map')).toBeInTheDocument();
  act(() => useAppStore.getState().setActivePanel('camera'));
  expect(await screen.findByText('Settings section: camera')).toBeInTheDocument();
});

it('keeps map and camera together on mobile', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  useAppStore.getState().setActivePanel('settings');
  render(<MenuDesignContext.Provider value="previous"><SidebarPanelContent /></MenuDesignContext.Provider>);
  expect(await screen.findByText('Settings section: all')).toBeInTheDocument();
  act(() => useAppStore.getState().setActivePanel('camera'));
  expect(await screen.findByText('Settings section: all')).toBeInTheDocument();
});

it('lets users save their project directly or retry when a panel fails', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  settingsPanelBehavior.shouldThrow = true;
  useAppStore.getState().addTrack({
    id: 'track-1',
    name: 'Test Route',
    activityIcon: 'running',
    points: [
      { lat: 42.5, lon: 1.5, elevation: 1200, time: null, heartRate: null, cadence: null, power: null, temperature: null, distance: 0, speed: 0 },
      { lat: 42.51, lon: 1.51, elevation: 1250, time: null, heartRate: null, cadence: null, power: null, temperature: null, distance: 1500, speed: 0 },
    ],
    totalDistance: 1.5,
    totalTime: 600,
    movingTime: 600,
    elevationGain: 50,
    elevationLoss: 0,
    maxElevation: 1250,
    minElevation: 1200,
    maxSpeed: 10,
    avgSpeed: 9,
    avgMovingSpeed: 9,
    bounds: { minLat: 42.5, maxLat: 42.51, minLon: 1.5, maxLon: 1.51 },
    color: '#C1652F',
    visible: true,
  });
  useAppStore.getState().setActivePanel('settings');

  render(<SidebarPanelContent />);
  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent('Generate');
  expect(alert).not.toHaveTextContent('Export tab');

  fireEvent.click(screen.getByRole('button', { name: 'Save Project' }));
  expect(downloadReplayArchiveMock).toHaveBeenCalledWith(useAppStore.getState(), 'panel_error');

  settingsPanelBehavior.shouldThrow = false;
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('Settings section: map')).toBeInTheDocument();
});

it('omits Save Project when a panel fails before any work is open', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  settingsPanelBehavior.shouldThrow = true;
  useAppStore.getState().setActivePanel('settings');

  render(<SidebarPanelContent />);
  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent('Try loading this panel again, or reload the page.');
  expect(screen.queryByRole('button', { name: 'Save Project' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
});

it('keeps focus on Retry after another failure without reloading the project', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  settingsPanelBehavior.shouldThrow = true;
  useAppStore.getState().setActivePanel('settings');
  render(<SidebarPanelContent />);
  const retry = await screen.findByRole('button', { name: 'Try again' });
  retry.focus();
  fireEvent.click(retry);
  expect(await screen.findByRole('button', { name: 'Try again' })).toHaveFocus();
  settingsPanelBehavior.shouldThrow = false;
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('Settings section: map')).toBeInTheDocument();
});
