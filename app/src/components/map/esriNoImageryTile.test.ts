import { describe, expect, it } from 'vitest';

import { hideEsriNoImageryTile, isEsriImageryTileUrl, isNoImageryPlaceholder } from './esriNoImageryTile';

const pixels = (...rgb: Array<[number, number, number]>) => new Uint8ClampedArray(rgb.flatMap(([r, g, b]) => [r, g, b, 255]));

describe('Esri no-imagery tiles', () => {
  it('recognises World Imagery tiles from both Esri hosts only', () => {
    expect(isEsriImageryTileUrl('https://clarity.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/15/13790/15241')).toBe(true);
    expect(isEsriImageryTileUrl('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/15/13790/15241')).toBe(true);
    expect(isEsriImageryTileUrl('https://s3.amazonaws.com/elevation-tiles-prod/terrarium/9/120/215.png')).toBe(false);
  });

  it('treats only a flat near-black tile as the placeholder', () => {
    // Clarity's z14 and z15 fills north-east of Lanzarote.
    expect(isNoImageryPlaceholder(pixels([1, 1, 1], [0, 0, 0]))).toBe(true);
    // Open-ocean navy at z13, and dark lava with some texture.
    expect(isNoImageryPlaceholder(pixels([9, 25, 38], [9, 25, 38]))).toBe(false);
    expect(isNoImageryPlaceholder(pixels([2, 2, 2], [33, 26, 0]))).toBe(false);
    expect(isNoImageryPlaceholder(new Uint8ClampedArray())).toBe(false);
  });

  it('keeps large responses and anything it cannot decode', async () => {
    const large = new Blob([new Uint8Array(8192)]);
    expect(await hideEsriNoImageryTile(large)).toBe(large);
    const broken = new Blob(['not an image']);
    expect(await hideEsriNoImageryTile(broken)).toBe(broken);
  });
});
