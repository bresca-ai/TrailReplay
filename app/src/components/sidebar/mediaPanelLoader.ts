type MediaModule = typeof import('./PicturesPanel');

// Vite adds the fingerprinted modulepreload before starting the dynamic import.
// Only trust that same-origin asset, and only if the failed request matches it.
// Never construct an import target from exception text or another deployment.
export function failedMediaAsset(error: unknown): string | undefined {
  if (!(error instanceof TypeError)) return;
  const links = document.querySelectorAll<HTMLLinkElement>('link[rel="modulepreload"]');
  const matches = Array.from(links, link => link.href).filter(href =>
    href.startsWith(location.origin + '/') && /^\/assets\/PicturesPanel-[\w-]+\.js$/.test(href.slice(location.origin.length)),
  );
  if (matches.length !== 1 || !error.message.endsWith(matches[0])) return;
  return matches[0];
}

export function createMediaPanelLoader() {
  let asset: string | undefined;
  let attempt = 0;
  return async () => {
    // Chromium remembers failed imports by URL even after React.lazy resets.
    // Change the URL only on a subsequent open, never in an automatic loop.
    const module: MediaModule = asset
      ? await import(/* @vite-ignore */ `${asset}?retry=${++attempt}`)
      : await import('./PicturesPanel').catch((error: unknown) => {
        asset = failedMediaAsset(error);
        throw error;
      });
    return { default: module.PicturesPanel };
  };
}
