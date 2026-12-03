import { createElement, lazy, Suspense, useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PanelErrorBoundary } from './PanelErrorBoundary';
import { createRetryableLazy } from './retryableLazy';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('keeps the surrounding app mounted after a panel fails and resets for another panel', () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  function BrokenPanel(): never { throw new TypeError('Failed to fetch dynamically imported module'); }
  const boundary = (key: string, child: React.ReactNode) => (
    <PanelErrorBoundary key={key} title="Panel unavailable" message="Save before reloading" reloadLabel="Reload">{child}</PanelErrorBoundary>
  );
  const view = render(<><div>Map remains usable</div>{boundary('journey', <BrokenPanel />)}</>);
  expect(screen.getByRole('alert')).toHaveTextContent('Save before reloading');
  expect(screen.getByText('Map remains usable')).toBeInTheDocument();
  view.rerender(<><div>Map remains usable</div>{boundary('tracks', <div>Tracks panel</div>)}</>);
  expect(screen.getByText('Tracks panel')).toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('shows recovery instructions when a lazy import rejects', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const BrokenPanel = lazy(() => Promise.reject(new TypeError('Failed to fetch dynamically imported module')));
  render(<PanelErrorBoundary title="Panel unavailable" message="Save before reloading" reloadLabel="Reload">
    <Suspense fallback={<div>Loading</div>}><BrokenPanel /></Suspense>
  </PanelErrorBoundary>);
  expect(await screen.findByRole('alert')).toHaveTextContent('Save before reloading');
});

it('offers direct project saving when unsaved work exists and surfaces save failures', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  function BrokenPanel(): never { throw new Error('Panel crash'); }
  let resolveSave!: () => void;
  const onSave = vi.fn<() => Promise<void>>()
    .mockImplementationOnce(() => new Promise<void>((resolve) => { resolveSave = resolve; }))
    .mockRejectedValueOnce(new Error('Disk full'));

  render(
    <PanelErrorBoundary
      title="Panel unavailable"
      message="Save before reloading"
      reloadLabel="Reload"
      saveLabel="Save Project"
      savingLabel="Saving..."
      saveErrorMessage="Save failed"
      canSave
      onSave={onSave}
    >
      <BrokenPanel />
    </PanelErrorBoundary>,
  );

  const saveButton = screen.getByRole('button', { name: 'Save Project' });
  fireEvent.click(saveButton);
  expect(onSave).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: 'Saving...' })).toBeDisabled();

  resolveSave();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Save Project' })).toBeEnabled());
  expect(screen.queryByText('Save failed')).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Save Project' }));
  expect(await screen.findByText('Save failed')).toBeInTheDocument();
});

it('retries a rejected lazy panel import without reloading the page', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const load = vi.fn<() => Promise<{ default: React.ComponentType }>>()
    .mockRejectedValueOnce(new TypeError('Failed to fetch dynamically imported module'))
    .mockResolvedValueOnce({ default: () => <div>Recovered panel</div> });
  const getPanel = createRetryableLazy(load);

  function Harness() {
    const [attempt, setAttempt] = useState(0);
    return (
      <PanelErrorBoundary
        key={attempt}
        title="Panel unavailable"
        message="Try again"
        retryLabel="Try again"
        reloadLabel="Reload"
        onRetry={() => setAttempt((count) => count + 1)}
      >
        <Suspense fallback={<div>Loading</div>}>{createElement(getPanel())}</Suspense>
      </PanelErrorBoundary>
    );
  }

  render(<Harness />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Panel unavailable');
  expect(load).toHaveBeenCalledTimes(1);

  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('Recovered panel')).toBeInTheDocument();
  expect(load).toHaveBeenCalledTimes(2);
});
