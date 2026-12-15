import { describe, expect, it } from 'vitest';

import { clampTerrariumToSeaLevel, flattenTerrariumSeaFloor, isTerrariumTileUrl } from './seaLevelTerrain';

const height = (r: number, g: number, b: number) => (r * 256 + g + b / 256) - 32768;

describe('sea-level terrain', () => {
  it('recognises Terrarium elevation tiles only', () => {
    expect(isTerrariumTileUrl('https://s3.amazonaws.com/elevation-tiles-prod/terrarium/9/120/215.png')).toBe(true);
    expect(isTerrariumTileUrl('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/9/215/120')).toBe(false);
  });

  it('raises the sea floor to 0 m and leaves land untouched', () => {
    // -2943 m sea floor, -0.5 m, exactly 0 m, and 3675 m (Teide).
    const pixels = new Uint8ClampedArray([116, 129, 0, 255, 127, 255, 128, 255, 128, 0, 0, 255, 142, 91, 0, 255]);
    expect(height(116, 129, 0)).toBe(-2943);
    expect(clampTerrariumToSeaLevel(pixels)).toBe(true);
    expect(Array.from(pixels)).toEqual([128, 0, 0, 255, 128, 0, 0, 255, 128, 0, 0, 255, 142, 91, 0, 255]);
    expect(height(pixels[12], pixels[13], pixels[14])).toBe(3675);
  });

  it('reports no change for a tile entirely above sea level', () => {
    expect(clampTerrariumToSeaLevel(new Uint8ClampedArray([130, 10, 0, 255, 128, 0, 0, 255]))).toBe(false);
  });

  it('returns the original tile when it cannot be decoded', async () => {
    const blob = new Blob(['not an image']);
    expect(await flattenTerrariumSeaFloor(blob)).toBe(blob);
  });
});
