/**
 * Hide Esri's "no imagery here" tiles.
 *
 * Over some open ocean (north-east of Lanzarote, for one) World Imagery
 * Clarity has nothing past z13, and instead of a 404 it serves a solid black
 * JPEG at z14–15. A pitched coastal shot loads exactly those zooms in the
 * foreground, so the sea shows hard-edged black squares next to the navy z13
 * water. Served as a transparent tile instead, the bounded fallback basemap
 * underneath (z8 of the same imagery) shows through, which over water is the
 * same flat navy.
 *
 * Real imagery is never one flat near-black colour, so a tile only counts when
 * every pixel is within a few levels of black, and only small responses are
 * decoded at all: a flat 256 px JPEG is under 2 KB, real imagery is not.
 */

const ESRI_IMAGERY_TILE_PATTERN = /^https:\/\/(?:clarity\.maptiles\.arcgis\.com|server\.arcgisonline\.com)\/arcgis\/rest\/services\/World_Imagery\/MapServer\/tile\//i;

/** A flat 256 px JPEG of one colour is ~1.6 KB; anything this big has content. */
const MAX_PLACEHOLDER_BYTES = 4096;

/** Highest channel value still read as Esri's black placeholder. Open-ocean navy is ~(9, 25, 38). */
const MAX_PLACEHOLDER_LEVEL = 4;

export function isEsriImageryTileUrl(url: string): boolean {
  return ESRI_IMAGERY_TILE_PATTERN.test(url);
}

/** True when every RGBA pixel is opaque near-black, i.e. Esri's no-data fill. */
export function isNoImageryPlaceholder(pixels: Uint8ClampedArray): boolean {
  if (pixels.length === 0) return false;
  for (let index = 0; index < pixels.length; index += 4) {
    if (pixels[index] > MAX_PLACEHOLDER_LEVEL
      || pixels[index + 1] > MAX_PLACEHOLDER_LEVEL
      || pixels[index + 2] > MAX_PLACEHOLDER_LEVEL) return false;
  }
  return true;
}

let transparentTile: Promise<Blob> | null = null;

function transparentTileLike(width: number, height: number): Promise<Blob> {
  // Every placeholder is the same 256 px square, so one encode serves them all.
  if (width === 256 && height === 256 && transparentTile) return transparentTile;
  const encoded = new OffscreenCanvas(width, height).convertToBlob({ type: 'image/png' });
  if (width === 256 && height === 256) transparentTile = encoded;
  return encoded;
}

/**
 * Return a transparent tile in place of Esri's black no-imagery placeholder,
 * or the original blob for anything else (including anything this browser
 * cannot decode here).
 */
export async function hideEsriNoImageryTile(blob: Blob): Promise<Blob> {
  if (blob.size > MAX_PLACEHOLDER_BYTES) return blob;
  if (typeof createImageBitmap !== 'function' || typeof OffscreenCanvas === 'undefined') return blob;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(blob);
  } catch {
    return blob;
  }
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return blob;
    context.drawImage(bitmap, 0, 0);
    if (!isNoImageryPlaceholder(context.getImageData(0, 0, bitmap.width, bitmap.height).data)) return blob;
    return await transparentTileLike(bitmap.width, bitmap.height);
  } catch {
    return blob;
  } finally {
    bitmap.close();
  }
}
