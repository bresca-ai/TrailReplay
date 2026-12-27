import type { ComponentType } from 'react';
import { createRetryableLazy } from './retryableLazy';

type PanelName = 'TracksPanel' | 'JourneyPanel' | 'AnnotationsPanel' | 'PicturesPanel' | 'ExportPanel' | 'SettingsPanel';

// Vite preloads the fingerprinted entry before starting the dynamic import.
// Only retry that entry from this build. Never construct an import target
// from exception text, a shared dependency or another panel's URL.
export function failedPanelAsset(name: PanelName, error: unknown): string | undefined {
  if (!(error instanceof TypeError)) return;
  const prefix = `${location.origin}/assets/${name}-`;
  const links = document.querySelectorAll<HTMLLinkElement>('link[rel="modulepreload"]');
  const matches = Array.from(links, link => link.href).filter(href =>
    href.startsWith(prefix) && /^[\w-]+\.js$/.test(href.slice(prefix.length)),
  );
  if (matches.length !== 1 || !error.message.endsWith(matches[0])) return;
  return matches[0];
}

export function createLazyPanel<Name extends PanelName, Props extends object>(
  name: Name,
  load: () => Promise<Record<Name, ComponentType<Props>>>,
  Fallback: ComponentType,
) {
  let asset: string | undefined;
  let attempt = 0;
  return createRetryableLazy<Props>(async () => {
    // Chromium remembers failed imports by URL even after the panel remounts.
    // Change the URL only on a subsequent open, never in an automatic loop.
    const module: Record<Name, ComponentType<Props>> = asset
      ? await import(/* @vite-ignore */ `${asset}?retry=${++attempt}`)
      : await load().catch((error: unknown) => {
        asset = failedPanelAsset(name, error);
        throw error;
      });
    return { default: module[name] };
  }, Fallback);
}
