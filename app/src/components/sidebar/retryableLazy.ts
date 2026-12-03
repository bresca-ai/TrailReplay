import { lazy } from 'react';
import type { ComponentType, LazyExoticComponent } from 'react';

/**
 * Wrap React.lazy so a rejected dynamic import resets itself. Without this,
 * React caches the failed promise permanently and retrying or revisiting the
 * tab keeps throwing until a full page reload.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function createRetryableLazy<T extends ComponentType<any>>(
  load: () => Promise<{ default: T }>,
): () => LazyExoticComponent<T> {
  let current: LazyExoticComponent<T>;
  const wrap = () =>
    lazy(() =>
      load().catch((error) => {
        current = wrap();
        throw error;
      }),
    );
  current = wrap();
  return () => current;
}
