import { act, cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PicturePopup } from './PicturePopup';

afterEach(() => { cleanup(); vi.useRealTimers(); });
it('reports the live hold clock and clears it on close', () => {
  vi.useFakeTimers();
  const onElapsedChange = vi.fn();
  const { unmount } = render(<PicturePopup picture={{ id: 'photo', file: null, url: '', isPlaceholder: true, progress: 0.5, position: 0.5, displayDuration: 3000 }} onElapsedChange={onElapsedChange} />);
  act(() => vi.advanceTimersByTime(1500));
  const lastElapsed = onElapsedChange.mock.calls.at(-1)?.[0];
  expect(lastElapsed).toBeGreaterThanOrEqual(1480);
  expect(lastElapsed).toBeLessThanOrEqual(1500);
  unmount();
  expect(onElapsedChange).toHaveBeenLastCalledWith(null);
});
