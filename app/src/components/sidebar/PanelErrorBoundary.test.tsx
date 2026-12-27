import { act, lazy, StrictMode, Suspense } from 'react';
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
  const Panel = createRetryableLazy(load, () => <div role="status">Loading</div>);
  const view = (title: string) => (
    <PanelErrorBoundary title={title} message="Try again" retryLabel="Try again" reloadLabel="Reload">
      <Panel />
    </PanelErrorBoundary>
  );
  const { rerender } = render(view('Panel unavailable'));
  expect(await screen.findByRole('alert')).toHaveTextContent('Panel unavailable');
  rerender(view('Panel no disponible'));
  expect(screen.getByRole('alert')).toHaveTextContent('Panel no disponible');
  expect(load).toHaveBeenCalledTimes(1);

  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('Recovered panel')).toBeInTheDocument();
  expect(load).toHaveBeenCalledTimes(2);
});

it.each(['stay', 'move', 'move and fail', 'leave and blur'])('keeps focus in the retry flow unless the user leaves: %s', async (action) => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  type Module = { default: React.ComponentType };
  let resolve!: (module: Module) => void;
  let reject!: (error: Error) => void;
  const pending = new Promise<Module>((done, fail) => { resolve = done; reject = fail; });
  const load = vi.fn<() => Promise<Module>>()
    .mockRejectedValueOnce(new Error('Offline'))
    .mockReturnValueOnce(pending);
  const Panel = createRetryableLazy(load, () => <div role="status">Loading</div>);
  render(<>
    <button>Other control</button>
    <h2 id="panel-title">Media</h2>
    <PanelErrorBoundary panelTitleId="panel-title" title="Unavailable" message="Offline" retryLabel="Retry" reloadLabel="Reload">
      <Panel />
    </PanelErrorBoundary>
  </>);
  const retry = await screen.findByRole('button', { name: 'Retry' });
  retry.focus();
  fireEvent.click(retry);
  const target = screen.getByRole('group', { name: 'Media' });
  expect(target).toHaveFocus();
  expect(target).toHaveAttribute('tabindex', '-1');
  const outside = screen.getByRole('button', { name: 'Other control' });
  if (action !== 'stay') outside.focus();
  if (action === 'leave and blur') outside.blur();
  if (action === 'move and fail' || action === 'leave and blur') {
    await act(async () => reject(new Error('Offline again')));
    expect(screen.getByRole('alert')).toBeInTheDocument();
  } else {
    await act(async () => resolve({ default: () => <button>Pictures</button> }));
    expect(target).toContainElement(screen.getByRole('button', { name: 'Pictures' }));
  }
  if (action === 'leave and blur') expect(document.body).toHaveFocus();
  else expect(action === 'stay' ? target : outside).toHaveFocus();
  expect(load).toHaveBeenCalledTimes(2);
});

it('shares a pending panel across switches and reuses it without a loading flash', async () => {
  type Module = { default: React.ComponentType<{ section: string }> };
  let resolve!: (module: Module) => void;
  const promise = new Promise<Module>(done => { resolve = done; });
  const load = vi.fn(() => promise);
  const Fallback = vi.fn(() => <div role="status">Loading</div>);
  const Panel = createRetryableLazy(load, Fallback);
  const { rerender } = render(<StrictMode><Panel section="map" /></StrictMode>);
  expect(screen.getByRole('status')).toBeInTheDocument();
  rerender(<Panel section="camera" />);
  expect(load).toHaveBeenCalledTimes(1);
  await act(async () => { resolve({ default: ({ section }) => <div>{section}</div> }); });
  expect(screen.getByText('camera')).toBeInTheDocument();
  expect(screen.queryByText('map')).not.toBeInTheDocument();

  rerender(<div>Other panel</div>);
  Fallback.mockClear();
  rerender(<Panel section="map" />);
  expect(screen.getByText('map')).toBeInTheDocument();
  expect(Fallback).not.toHaveBeenCalled();
  expect(load).toHaveBeenCalledTimes(1);
});

it('ignores a rejection after leaving and retries only on a new mount', async () => {
  let reject!: (error: Error) => void;
  const promise = new Promise<{ default: React.ComponentType }>((_, fail) => { reject = fail; });
  const load = vi.fn<() => typeof promise>()
    .mockReturnValueOnce(promise)
    .mockResolvedValueOnce({ default: () => <div>Recovered</div> });
  const Panel = createRetryableLazy(load, () => <div>Loading</div>);
  const { rerender } = render(<Panel />);
  rerender(<div>Other panel</div>);
  await act(async () => { reject(new Error('Offline')); });
  expect(screen.getByText('Other panel')).toBeInTheDocument();
  expect(load).toHaveBeenCalledTimes(1);
  rerender(<Panel />);
  expect(await screen.findByText('Recovered')).toBeInTheDocument();
  expect(load).toHaveBeenCalledTimes(2);
});
