/**
 * Flatten the sea floor out of Terrarium elevation tiles.
 *
 * Terrarium tiles carry bathymetry: offshore pixels hold the depth of the sea
 * floor (around -3 km 40 km off Tenerife), not the sea surface. MapLibre drapes
 * the ocean imagery over that relief, so on a pitched coastal shot the "sea"
 * slopes away downhill and meets the sky in a tilted, uneven edge instead of a
 * level horizon. Raising every below-sea-level pixel to 0 m makes the ocean a
 * flat surface again.
 *
 * Trade-off: dry land below sea level (Dead Sea shore, Death Valley, polders)
 * is raised to 0 m as well. Those routes are rare; every coastal route is not.
 */

const TERRARIUM_TILE_PATTERN = /^https:\/\/s3\.amazonaws\.com\/elevation-tiles-prod\/terrarium\//;

/** Terrarium encodes height as (R × 256 + G + B / 256) − 32768 metres; 0 m is (128, 0, 0). */
const SEA_LEVEL_RED = 128;

export function isTerrariumTileUrl(url: string): boolean {
  return TERRARIUM_TILE_PATTERN.test(url);
}

/**
 * Raise every RGBA pixel that encodes a height below 0 m to exactly 0 m, in
 * place. Returns whether any pixel changed, so callers can skip re-encoding.
 */
export function clampTerrariumToSeaLevel(pixels: Uint8ClampedArray): boolean {
  let changed = false;
  for (let index = 0; index < pixels.length; index += 4) {
    // Red below 128 means R × 256 + G + B / 256 < 32768, i.e. a negative height.
    if (pixels[index] < SEA_LEVEL_RED) {
      pixels[index] = SEA_LEVEL_RED;
      pixels[index + 1] = 0;
      pixels[index + 2] = 0;
      changed = true;
    }
  }
  return changed;
}

/**
 * Return the tile with its sea floor raised to sea level, or the original blob
 * when it has nothing below 0 m or cannot be decoded here (MapLibre then
 * reports any real decoding problem itself).
 */
export async function flattenTerrariumSeaFloor(blob: Blob): Promise<Blob> {
  if (typeof createImageBitmap !== 'function' || typeof OffscreenCanvas === 'undefined') return blob;
  let bitmap: ImageBitmap;
  try {
    // Heights live in the exact RGB values: no colour management, no premultiplying.
    bitmap = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  } catch {
    return blob;
  }
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return blob;
    context.drawImage(bitmap, 0, 0);
    const image = context.getImageData(0, 0, bitmap.width, bitmap.height);
    if (!clampTerrariumToSeaLevel(image.data)) return blob;
    context.putImageData(image, 0, 0);
    return await canvas.convertToBlob({ type: 'image/png' });
  } finally {
    bitmap.close();
  }
}
