import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useAppStore } from '@/store/useAppStore';
import { MenuDesignContext } from './menuDesign';
import { WorkflowGuide } from './WorkflowGuide';

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  useAppStore.getState().reset();
  useAppStore.getState().setSettings({ language: 'en' });
  useAppStore.getState().setActivePanel('settings');
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('follows all seven tabs in the new menu even on a narrow screen', () => {
  render(<WorkflowGuide />);
  expect(screen.getByText('Step 4 of 7')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Next: Camera' }));
  expect(screen.getByRole('heading', { name: 'Camera' })).toBeInTheDocument();
  expect(screen.getByRole('button', { current: 'step' })).toHaveAccessibleName('Camera');
  fireEvent.click(screen.getByRole('button', { name: 'Next: Media' }));
  expect(useAppStore.getState().activePanel).toBe('pictures');
});

it('keeps the combined step in the previous menu', () => {
  render(<MenuDesignContext.Provider value="previous"><WorkflowGuide /></MenuDesignContext.Provider>);
  expect(screen.getByText('Step 4 of 6')).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Map & Camera' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Next: Media' }));
  expect(useAppStore.getState().activePanel).toBe('pictures');
});

it('respects the export navigation lock on the progress bar too', () => {
  useAppStore.getState().setIsExporting(true);
  render(<WorkflowGuide />);
  expect(screen.getByRole('button', { name: 'Map' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Generate' })).toBeEnabled();
});
