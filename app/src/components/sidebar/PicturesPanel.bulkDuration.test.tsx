import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { openAnnotationEditor } from '@/utils/annotationEditorNavigation';
import { useAppStore } from '@/store/useAppStore';
import { PicturesPanel } from './PicturesPanel';

const initial = useAppStore.getState();
afterEach(() => { cleanup(); useAppStore.setState(initial, true); });

it('returns from a photo edit to the right photo and only saves a confirmed change', () => {
  useAppStore.setState((state) => {
    state.settings.language = 'en';
    state.pictures = ['one', 'two'].map((id) => ({
      id, file: null, originalFileName: id + '.jpg', url: '', isPlaceholder: true,
      progress: 0.2, position: 0.2, displayDuration: 3000,
    }));
  });
  render(<PicturesPanel />);
  const second = within(screen.getByRole('group', { name: 'two.jpg' }));
  const edit = second.getByRole('button', { name: 'Edit duration' });
  for (const action of ['Cancel', 'Save']) {
    edit.focus();
    fireEvent.click(edit);
    const note = screen.getByRole('textbox', { name: 'Small note on the photo' });
    expect(note).toHaveFocus();
    expect(note).toHaveValue('');
    fireEvent.change(note, { target: { value: 'Ridge' } });
    const duration = second.getByRole('spinbutton', { name: /Display for/ });
    fireEvent.change(duration, { target: { value: '6' } });
    duration.focus();
    duration.scrollIntoView = vi.fn();
    fireEvent.resize(window);
    expect(duration.scrollIntoView).toHaveBeenCalledTimes(1);
    expect(duration).toHaveFocus();
    const finish = screen.getByRole('button', { name: action });
    finish.focus();
    fireEvent.click(finish);
    expect(edit).toHaveFocus();
    expect(useAppStore.getState().pictures.map(p => p.displayDuration)).toEqual([3000, action === 'Cancel' ? 3000 : 6000]);
  }
  expect(useAppStore.getState().pictures[1].description).toBe('Ridge');
  fireEvent.click(edit, { detail: 1 });
  expect(second.getByRole('textbox')).not.toHaveFocus();
  expect(second.getByRole('textbox')).toHaveValue('Ridge');
});

it('sets one duration for placed and unplaced photos from the Pictures tab', () => {
  useAppStore.setState((state) => {
    state.settings.language = 'en';
    state.pictures = [{ id: 'placed', file: null, originalFileName: 'placed.jpg', url: '', isPlaceholder: true, progress: 0.2, position: 0.2, displayDuration: 3000 }];
  });
  useAppStore.getState().queuePendingPicturePlacement({ id: 'pending', file: new File([''], 'pending.jpg'), url: 'blob:pending', displayDuration: 3000, placementReason: 'missing-gps' });
  render(<PicturesPanel />);
  expect(screen.getByText('Applies to 2 photos, including those waiting for placement.')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Set duration for all photos'), { target: { value: '2' } });
  act(() => fireEvent.click(screen.getByRole('button', { name: 'Apply to all' })));
  expect(useAppStore.getState().pictures[0].displayDuration).toBe(2000);
  expect(useAppStore.getState().pendingPicturePlacements[0].displayDuration).toBe(2000);
  expect(useAppStore.getState().selectedPendingMediaIds).toEqual([]);
});


it('opens the requested annotation even when photos are present', () => {
  useAppStore.getState().reset();
  useAppStore.getState().setSettings({ language: 'en' });
  useAppStore.getState().addPicture({ id: 'photo', file: null, originalFileName: 'photo.jpg', url: '', isPlaceholder: true, progress: 0.2, position: 0.2, displayDuration: 3000 });
  useAppStore.getState().addTextAnnotation({ id: 'note', title: 'Bike section', progress: 0.5, lat: 42, lon: 1, color: '#c1652f', displayDuration: 4000, presentation: 'side-panel' });
  openAnnotationEditor('note');
  render(<PicturesPanel />);
  expect(screen.getByText('Bike section').closest('details')).toHaveAttribute('open');
});

it('exposes the selected media type and one matching file chooser', () => {
  useAppStore.getState().reset();
  useAppStore.getState().setSettings({ language: 'en' });
  render(<PicturesPanel />);
  const tabs = within(screen.getByRole('group', { name: 'Media' }));
  const selected = (name: string) => {
    expect(tabs.getAllByRole('button', { pressed: true })).toHaveLength(1);
    expect(tabs.getByRole('button', { name, pressed: true })).toBeInTheDocument();
  };
  selected('Pictures');
  expect(screen.getByRole('button', { name: 'Drag & drop pictures' })).toHaveAttribute('tabindex', '0');
  expect(screen.queryByRole('button', { name: 'file upload' })).toBeNull();
  fireEvent.click(tabs.getByRole('button', { name: 'Videos' }));
  selected('Videos');
  expect(screen.getByRole('button', { name: 'Drag & drop videos' })).toHaveAttribute('tabindex', '0');
  fireEvent.click(tabs.getByRole('button', { name: 'Annotations' }));
  selected('Annotations');
  expect(screen.queryByRole('button', { name: /Drag & drop/ })).toBeNull();
});
