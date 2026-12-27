/** Only the bare SVG viewport is transparent. Paths and lines own their drag. */
export function statsUnderClearProfile(event: Pick<PointerEvent, 'target' | 'clientX' | 'clientY'>) {
  const { target, clientX, clientY } = event;
  if (!(target instanceof SVGSVGElement) || target.id !== 'elevationProfileSvg') return false;

  // Keep the profile's forgiving hit area everywhere except directly over stats.
  const below = target.ownerDocument.elementsFromPoint(clientX, clientY)
    .find(element => !element.closest('#mapElevationProfile'));
  return Boolean(below?.closest('.tr-stats-overlay'));
}
