let overlayFontsPromise: Promise<void> | null = null;

/**
 * Load optional typography preset fonts after initial paint so the app shell
 * does not block first render or trigger layout shifts for unused font families.
 */
export function loadOverlayFonts(): Promise<void> {
  if (overlayFontsPromise) return overlayFontsPromise;
  overlayFontsPromise = Promise.all([
    import('@fontsource/inter/latin-400.css'),
    import('@fontsource/inter/latin-ext-400.css'),
    import('@fontsource/inter/latin-500.css'),
    import('@fontsource/inter/latin-ext-500.css'),
    import('@fontsource/inter/latin-600.css'),
    import('@fontsource/inter/latin-ext-600.css'),
    import('@fontsource/inter/latin-700.css'),
    import('@fontsource/inter/latin-ext-700.css'),
    import('@fontsource/inter/latin-800.css'),
    import('@fontsource/inter/latin-ext-800.css'),
    import('@fontsource/source-serif-4/latin-400.css'),
    import('@fontsource/source-serif-4/latin-ext-400.css'),
    import('@fontsource/source-serif-4/latin-500.css'),
    import('@fontsource/source-serif-4/latin-ext-500.css'),
    import('@fontsource/source-serif-4/latin-600.css'),
    import('@fontsource/source-serif-4/latin-ext-600.css'),
    import('@fontsource/source-serif-4/latin-700.css'),
    import('@fontsource/source-serif-4/latin-ext-700.css'),
    import('@fontsource/source-serif-4/latin-800.css'),
    import('@fontsource/source-serif-4/latin-ext-800.css'),
    import('@fontsource/barlow-condensed/latin-400.css'),
    import('@fontsource/barlow-condensed/latin-ext-400.css'),
    import('@fontsource/barlow-condensed/latin-500.css'),
    import('@fontsource/barlow-condensed/latin-ext-500.css'),
    import('@fontsource/barlow-condensed/latin-600.css'),
    import('@fontsource/barlow-condensed/latin-ext-600.css'),
    import('@fontsource/barlow-condensed/latin-700.css'),
    import('@fontsource/barlow-condensed/latin-ext-700.css'),
    import('@fontsource/barlow-condensed/latin-800.css'),
    import('@fontsource/barlow-condensed/latin-ext-800.css'),
    import('@fontsource/montserrat/latin-400.css'),
    import('@fontsource/montserrat/latin-ext-400.css'),
    import('@fontsource/montserrat/latin-500.css'),
    import('@fontsource/montserrat/latin-ext-500.css'),
    import('@fontsource/montserrat/latin-600.css'),
    import('@fontsource/montserrat/latin-ext-600.css'),
    import('@fontsource/montserrat/latin-700.css'),
    import('@fontsource/montserrat/latin-ext-700.css'),
    import('@fontsource/montserrat/latin-800.css'),
    import('@fontsource/montserrat/latin-ext-800.css'),
    import('@fontsource/anton/latin-400.css'),
    import('@fontsource/anton/latin-ext-400.css'),
    import('@fontsource/bebas-neue/latin-400.css'),
    import('@fontsource/bebas-neue/latin-ext-400.css'),
  ]).then(() => undefined);
  return overlayFontsPromise;
}

export function scheduleOverlayFontsLoad(): void {
  if (typeof window === 'undefined') return;
  const trigger = () => {
    void loadOverlayFonts();
  };
  if ('requestIdleCallback' in window) {
    window.requestIdleCallback(trigger, { timeout: 2500 });
  } else {
    globalThis.setTimeout(trigger, 1500);
  }
}
