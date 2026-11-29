import earcut from 'earcut';
import { setBuildingFrameController } from './buildingFrameReadiness';
import { createBuildingRefreshScheduler } from './buildingRefreshScheduler';
import { BASEMAP_FILTER_PAINT } from './mapFilters';
import type { MapFilter } from '@/types';
import { intersection, type Polygon } from 'polygon-clipping';
import { MercatorCoordinate, type CustomLayerInterface, type CustomRenderMethodInput, type Map as MapLibreMap, type MapSourceDataEvent } from 'maplibre-gl';

type BatchKey = { x: number; y: number; zoom: number };
type BuildingPart = { x: number; y: number; vertices: Float32Array };
type Batch = BatchKey & {
  /** Per-building vertex runs, joined once on upload. */
  chunks: Float32Array[];
  length: number;
  /** Holds a building within the export readiness radius. */
  near: boolean;
};
type UploadedBatch = BatchKey & { buffer: WebGLBuffer; count: number };

/** Distant views need fewer image tiles; close views retain detailed roofs. */
export function buildingImageryZoom(mapZoom: number): number {
  return Math.min(16, Math.max(13, Math.floor(mapZoom)));
}

/** Retry delays for roof imagery tiles; a passing network error must not leave a roof blank. */
export const ROOF_IMAGERY_RETRY_DELAYS_MS = [500, 1500];

/**
 * Textured roofs cover buildings within this many viewport spans of the camera
 * target. Farther buildings keep MapLibre's plain extrusion: they are a few
 * pixels wide, and texturing every building to the horizon of a pitched view
 * cost thousands of polygon clips and imagery requests per rebuild.
 */
const ROOF_DRAW_RADIUS_VIEWPORTS = 2;
/** Export frames wait only for the roofs nearest the camera target. */
const ROOF_READY_RADIUS_VIEWPORTS = 0.3;
const GPU_TEXTURE_BUDGET = 128;
/** Upper bound on textured buildings per rebuild, nearest to the camera target first. */
const MAX_TEXTURED_BUILDINGS = 4000;
const GEOMETRY_CACHE_LIMIT = 20_000;

export interface RoofRadii {
  drawMeters: number;
  readyMeters: number;
}

/** Ground radii, scaled with the visible span so the zoom-in keeps the same screen coverage. */
export function roofRadiiMeters(zoom: number, latitude: number, viewportPx: number): RoofRadii {
  const metersPerPixel = (40075016.686 * Math.cos((latitude * Math.PI) / 180)) / (512 * 2 ** zoom);
  const span = metersPerPixel * Math.max(1, viewportPx);
  return { drawMeters: span * ROOF_DRAW_RADIUS_VIEWPORTS, readyMeters: span * ROOF_READY_RADIUS_VIEWPORTS };
}

/** Equirectangular distance; exact enough at the few-kilometre scale of a roof radius. */
export function groundDistanceMeters(a: [number, number], b: [number, number]): number {
  const dx = (a[0] - b[0]) * Math.cos((b[1] * Math.PI) / 180) * 111_320;
  const dy = (a[1] - b[1]) * 110_540;
  return Math.hypot(dx, dy);
}

/**
 * Export readiness: every roof near the camera has its imagery resolved, either
 * loaded or definitively failed. A failed tile (stored as `null`) renders
 * without a texture; waiting on it would hold each Studio frame until its
 * timeout and abort the export, even though it will never be requested again.
 * Distant roofs fill in as their imagery arrives and never hold a frame.
 */
export function areRoofBatchesReady(
  batches: ReadonlyArray<BatchKey & { near?: boolean }>,
  textures: ReadonlyMap<string, unknown>,
): boolean {
  return batches.every((batch) => batch.near === false || textures.has(`${batch.zoom}/${batch.x}/${batch.y}`));
}

const tileKey = (batch: BatchKey) => `${batch.zoom}/${batch.x}/${batch.y}`;

/** Experimental overhead imagery projected onto building footprints at roof height. */
export function satelliteRoofs(map: MapLibreMap, template: string, initialFilter: MapFilter = 'none'): CustomLayerInterface {
  let gl: WebGL2RenderingContext;
  let program: WebGLProgram;
  let batches: Batch[] = [];
  /** GPU copies of `batches`, rebuilt inside `render` only when the geometry changed. */
  let uploaded: UploadedBatch[] = [];
  let geometryVersion = 0;
  let uploadedVersion = -1;
  let removed = false;
  let currentFilter = initialFilter;
  let attributes = { pos: -1, uv: -1, wall: -1 };
  let uniforms: Record<'matrix' | 'image' | 'saturation' | 'contrast' | 'brightness', WebGLUniformLocation | null>;
  /** Uploaded textures, or `null` for imagery that failed after every retry. */
  const textures = new Map<string, WebGLTexture | null>();
  /** Decoded imagery waiting for the next `render`, where GL state may change safely. */
  const decoded = new Map<string, HTMLImageElement>();
  const pending = new Set<string>();
  /** Settled-zoom geometry per building piece, for the current imagery zoom. */
  const geometryCache = new Map<string, BuildingPart[]>();
  let geometryCacheZoom = -1;

  function shader(type: number, source: string) {
    const result = gl.createShader(type)!;
    gl.shaderSource(result, source);
    gl.compileShader(result);
    if (!gl.getShaderParameter(result, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(result) || 'Roof shader compilation failed');
    return result;
  }

  function texture(x: number, y: number, zoom: number, attempt = 0) {
    const key = `${zoom}/${x}/${y}`;
    if (attempt === 0 && (textures.has(key) || decoded.has(key) || pending.has(key))) return;
    pending.add(key);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      pending.delete(key);
      if (removed) return;
      decoded.set(key, img);
      map.triggerRepaint();
    };
    img.onerror = () => {
      if (removed) { pending.delete(key); return; }
      const delay = ROOF_IMAGERY_RETRY_DELAYS_MS[attempt];
      if (delay !== undefined) {
        // Stay pending so rebuilds do not start a parallel request meanwhile.
        setTimeout(() => { if (removed) pending.delete(key); else texture(x, y, zoom, attempt + 1); }, delay);
        return;
      }
      pending.delete(key);
      textures.set(key, null);
      map.triggerRepaint();
    };
    img.src = template.replace('{z}', String(zoom)).replace('{x}', String(x)).replace('{y}', String(y));
  }

  /** Moves decoded imagery to the GPU. Runs inside `render` so MapLibre's GL state cache stays valid. */
  function uploadTextures() {
    if (!decoded.size) return;
    for (const [key, img] of decoded) {
      const tex = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      textures.set(key, tex);
    }
    decoded.clear();
    if (textures.size <= GPU_TEXTURE_BUDGET) return;
    // Keep the GPU cache bounded during long replays. Never evict a tile the
    // current frame draws, even if a wide view needs more than the budget.
    const active = new Set(batches.map(tileKey));
    for (const [oldest, old] of textures) {
      if (textures.size <= GPU_TEXTURE_BUDGET) break;
      if (active.has(oldest)) continue;
      if (old) gl.deleteTexture(old);
      textures.delete(oldest);
    }
  }

  function uploadGeometry() {
    if (uploadedVersion === geometryVersion) return;
    for (const batch of uploaded) gl.deleteBuffer(batch.buffer);
    uploaded = [];
    for (const batch of batches) {
      if (!batch.length) continue;
      const vertices = new Float32Array(batch.length);
      let offset = 0;
      for (const chunk of batch.chunks) { vertices.set(chunk, offset); offset += chunk.length; }
      const buffer = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
      uploaded.push({ x: batch.x, y: batch.y, zoom: batch.zoom, buffer, count: batch.length / 8 });
    }
    uploadedVersion = geometryVersion;
  }

  function setBatches(next: Batch[]) {
    batches = next;
    geometryVersion += 1;
    map.triggerRepaint();
  }

  function rebuild() {
    if (removed || map.getZoom() < 13 || !map.getLayer('buildings-3d')) {
      if (batches.length) setBatches([]);
      return;
    }
    const mapZoom = map.getZoom();
    const zoom = buildingImageryZoom(mapZoom);
    const scale = 2 ** zoom;
    const fade = Math.min(1, Math.max(0, mapZoom - 13));
    if (geometryCacheZoom !== zoom || geometryCache.size > GEOMETRY_CACHE_LIMIT) {
      geometryCache.clear();
      geometryCacheZoom = zoom;
    }
    const target = map.getCenter();
    const targetPoint: [number, number] = [target.lng, target.lat];
    const container = map.getContainer();
    const radii = roofRadiiMeters(mapZoom, target.lat, Math.max(container.clientWidth, container.clientHeight));
    const hasTerrain = !!map.getTerrain();
    const grouped = new Map<string, Batch>();
    const batchFor = (x: number, y: number, near: boolean) => {
      const key = `${zoom}/${x}/${y}`;
      let batch = grouped.get(key);
      if (!batch) { batch = { x, y, zoom, chunks: [], length: 0, near }; grouped.set(key, batch); }
      else if (near) batch.near = true;
      texture(x, y, zoom);
      return batch;
    };

    // `queryRenderedFeatures` hit-tests every extrusion against the 3D terrain
    // and took 60–200 ms per call, stalling the opening zoom-in. Reading the
    // loaded tiles costs under a millisecond; the radius test below does the
    // spatial filtering. A tile can hold the same piece twice (overlapping
    // buffers, a parent kept during a zoom), so drop exact repeats.
    const features = map.querySourceFeatures('buildings-vector', { sourceLayer: 'building' });
    const seen = new Set<string>();
    const candidates: Array<{ key: string; polygon: number[][][]; properties: GeoJSON.GeoJsonProperties; height: number; cx: number; cy: number; distance: number }> = [];
    for (const feature of features) {
      const height = Number(feature.properties?.render_height);
      if (!Number.isFinite(height) || height <= 0 || feature.properties?.hide_3d === true) continue;
      const geometry = feature.geometry;
      if (geometry.type !== 'Polygon' && geometry.type !== 'MultiPolygon') continue;
      const firstRing = geometry.type === 'Polygon' ? geometry.coordinates[0] : geometry.coordinates[0]?.[0];
      const pieceKey = `${feature.id}:${firstRing?.length}:${firstRing?.[0]?.[0]}:${firstRing?.[0]?.[1]}`;
      if (seen.has(pieceKey)) continue;
      seen.add(pieceKey);
      const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.type === 'MultiPolygon' ? geometry.coordinates : [];
      for (const [polygonIndex, polygon] of polygons.entries()) {
        const ring = polygon[0];
        if (!ring?.length) continue;
        // MapLibre raises each extrusion using the average of its outer-ring
        // vertices. Sampling at the same point keeps our roof at that height.
        const last = ring[ring.length - 1];
        const closed = ring.length > 1 && ring[0][0] === last[0] && ring[0][1] === last[1];
        const sampleCount = closed ? ring.length - 1 : ring.length;
        let cx = 0, cy = 0;
        for (let i = 0; i < sampleCount; i++) { cx += ring[i][0] / sampleCount; cy += ring[i][1] / sampleCount; }
        const distance = groundDistanceMeters([cx, cy], targetPoint);
        if (distance <= radii.drawMeters) candidates.push({ key: `${pieceKey}#${polygonIndex}`, polygon, properties: feature.properties, height, cx, cy, distance });
      }
    }
    // Dense cities hold tens of thousands of buildings inside the radius while
    // zooming in. Texture the nearest ones; the rest keep the plain extrusion.
    if (candidates.length > MAX_TEXTURED_BUILDINGS) {
      candidates.sort((a, b) => a.distance - b.distance);
      candidates.length = MAX_TEXTURED_BUILDINGS;
    }
    /** Wall and roof vertices for one footprint, split by imagery tile. */
    const buildingGeometry = (polygon: number[][][], properties: GeoJSON.GeoJsonProperties, height: number, cx: number, cy: number): BuildingPart[] => {
      const byTile = new Map<string, { x: number; y: number; vertices: number[] }>();
      const partFor = (x: number, y: number) => {
        const tile = `${x}/${y}`;
        let part = byTile.get(tile);
        if (!part) { part = { x, y, vertices: [] }; byTile.set(tile, part); }
        return part.vertices;
      };
      const finish = () => [...byTile.values()].map((part) => ({ x: part.x, y: part.y, vertices: new Float32Array(part.vertices) }));
      const tilePolygon: Polygon = polygon.map((boundary) => boundary.map((point) => {
        const m = MercatorCoordinate.fromLngLat([point[0], point[1]]);
        return [m.x * scale, m.y * scale] as [number, number];
      }));
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const [px, py] of tilePolygon[0]) {
        if (px < minX) minX = px; if (px > maxX) maxX = px;
        if (py < minY) minY = py; if (py > maxY) maxY = py;
      }
      minX = Math.floor(minX); maxX = Math.floor(maxX); minY = Math.floor(minY); maxY = Math.floor(maxY);

      const terrain = hasTerrain ? (map.queryTerrainElevation([cx, cy]) ?? 0) : 0;
      const z = MercatorCoordinate.fromLngLat([cx, cy], terrain + height * fade + 0.3).z;
      // The overhead image cannot reveal the facade. Sample the building's
      // roof color and draw a restrained, procedural window pattern instead.
      const centerMercator = MercatorCoordinate.fromLngLat([cx, cy]);
      const tileX = Math.floor(centerMercator.x * scale), tileY = Math.floor(centerMercator.y * scale);
      if (tileX >= 0 && tileY >= 0 && tileX < scale && tileY < scale) {
        const walls = partFor(tileX, tileY);
        const u = centerMercator.x * scale - tileX, v = centerMercator.y * scale - tileY;
        const baseHeight = terrain + Math.max(0, Number(properties?.render_min_height) || 0) * fade;
        const topHeight = terrain + height * fade;
        const meterScale = centerMercator.meterInMercatorCoordinateUnits();
        for (const boundary of polygon) {
          let along = 0;
          for (let i = 0; i + 1 < boundary.length; i++) {
            const a = MercatorCoordinate.fromLngLat([boundary[i][0], boundary[i][1]]);
            const b = MercatorCoordinate.fromLngLat([boundary[i + 1][0], boundary[i + 1][1]]);
            const length = Math.hypot(b.x - a.x, b.y - a.y) / meterScale;
            if (length < 0.1) continue;
            const point = (p: MercatorCoordinate, elevation: number, d: number, h: number) => [
              p.x - tileX / scale, p.y - tileY / scale, elevation * meterScale,
              u, v, 1, d, h,
            ];
            const a0 = point(a, baseHeight, along, 0), b0 = point(b, baseHeight, along + length, 0);
            const a1 = point(a, topHeight, along, height * fade), b1 = point(b, topHeight, along + length, height * fade);
            walls.push(...a0, ...b0, ...a1, ...a1, ...b0, ...b1);
            along += length;
          }
        }
      }

      const addRoof = (x: number, y: number, parts: Polygon[]) => {
        for (const part of parts) {
          const flat: number[] = [], holes: number[] = [];
          for (const [index, boundary] of part.entries()) {
            if (index) holes.push(flat.length / 2);
            for (const point of boundary) flat.push(point[0] - x, point[1] - y);
          }
          const indices = earcut(flat, holes, 2);
          if (!indices.length) continue;
          const roof = partFor(x, y);
          for (const i of indices) {
            const u = flat[i * 2], v = flat[i * 2 + 1];
            roof.push(u / scale, v / scale, z, u, v, 0, 0, 0);
          }
        }
      };
      if (minX === maxX && minY === maxY) {
        // Nearly every footprint lies inside one imagery tile; clipping it
        // against that tile is an expensive no-op.
        if (minX >= 0 && minY >= 0 && minX < scale && minY < scale) addRoof(minX, minY, [tilePolygon]);
        return finish();
      }
      // Split at imagery tile boundaries so every triangle samples the correct tile.
      for (let x = Math.max(0, minX); x <= Math.min(scale - 1, maxX); x++) {
        for (let y = Math.max(0, minY); y <= Math.min(scale - 1, maxY); y++) {
          addRoof(x, y, intersection(tilePolygon, [[[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1], [x, y]]]));
        }
      }
      return finish();
    };

    for (const { key, polygon, properties, height, cx, cy, distance } of candidates) {
      const near = distance <= radii.readyMeters;
      // Geometry depends on the imagery zoom, the height fade and the terrain
      // under the building; none change while panning at a settled zoom, so
      // reuse it and rebuild only buildings that just came into range.
      const cacheable = fade === 1;
      let parts = cacheable ? geometryCache.get(key) : undefined;
      if (!parts) {
        parts = buildingGeometry(polygon, properties, height, cx, cy);
        if (cacheable) geometryCache.set(key, parts);
      }
      for (const part of parts) {
        const batch = batchFor(part.x, part.y, near);
        batch.chunks.push(part.vertices);
        batch.length += part.vertices.length;
      }
    }
    setBatches([...grouped.values()]);
  }
  const refresh = createBuildingRefreshScheduler(rebuild);
  const schedule = () => refresh.schedule();
  // Raster, terrain and label tiles also emit `sourcedata`. Only new building
  // geometry changes the roofs, and rebuilding for every other tile kept export
  // frames from ever settling while the basemap streamed in.
  const onSourceData = (event: MapSourceDataEvent) => {
    if (!event.tile && event.sourceDataType !== 'metadata') return;
    if (event.sourceId === 'buildings-vector') schedule();
    // Roofs sit on the terrain sampled when they were built; a sharper DEM
    // tile would leave cached roofs floating or buried.
    else if (event.sourceId === 'terrain-dem' && geometryCache.size) { geometryCache.clear(); schedule(); }
  };
  const onRender = () => refresh.onRender();

  return {
    id: 'satellite-building-roofs', type: 'custom', renderingMode: '3d',
    onAdd(_map, context) {
      gl = context as WebGL2RenderingContext;
      const vert = shader(gl.VERTEX_SHADER, `#version 300 es\nin vec3 a_pos; in vec2 a_uv; in vec3 a_wall; uniform mat4 u_matrix; out vec2 v_uv; out vec3 v_wall; void main(){ gl_Position = u_matrix * vec4(a_pos, 1.0); v_uv = a_uv; v_wall = a_wall; }`);
      const frag = shader(gl.FRAGMENT_SHADER, `#version 300 es\nprecision highp float; in vec2 v_uv; in vec3 v_wall; uniform sampler2D u_image; uniform float u_saturation; uniform float u_contrast; uniform float u_brightness; out vec4 color;
vec3 applyFilter(vec3 rgb) {
  float average = (rgb.r + rgb.g + rgb.b) / 3.0;
  rgb += (vec3(average) - rgb) * u_saturation;
  rgb = (rgb - 0.5) * u_contrast + 0.5;
  return rgb * u_brightness;
}
void main(){
  if (v_wall.x < 0.5) { color = vec4(applyFilter(texture(u_image, v_uv).rgb), 1.0); return; }
  vec2 px = vec2(0.006);
  vec3 sampleColor = (texture(u_image, v_uv).rgb * 2.0 + texture(u_image, v_uv + vec2(px.x,0)).rgb + texture(u_image, v_uv - vec2(px.x,0)).rgb + texture(u_image, v_uv + vec2(0,px.y)).rgb + texture(u_image, v_uv - vec2(0,px.y)).rgb) / 6.0;
  float gray = dot(sampleColor, vec3(0.299, 0.587, 0.114));
  vec3 wall = mix(vec3(gray), sampleColor, 0.5);
  wall = mix(wall, vec3(0.65, 0.63, 0.59), 0.38) * 0.82;
  vec2 grid = abs(fract(vec2(v_wall.y / 4.0, v_wall.z / 3.2)) - 0.5);
  float edge = max(fwidth(grid.x), fwidth(grid.y));
  float windowShape = (1.0 - smoothstep(0.28 - edge, 0.28 + edge, grid.x)) * (1.0 - smoothstep(0.25 - edge, 0.25 + edge, grid.y));
  float visible = 1.0 - smoothstep(0.12, 0.3, edge);
  wall *= 1.0 - 0.20 * windowShape * visible;
  color = vec4(applyFilter(wall), 1.0);
}`);
      program = gl.createProgram()!; gl.attachShader(program, vert); gl.attachShader(program, frag); gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || 'Roof shader link failed');
      gl.deleteShader(vert); gl.deleteShader(frag);
      attributes = {
        pos: gl.getAttribLocation(program, 'a_pos'),
        uv: gl.getAttribLocation(program, 'a_uv'),
        wall: gl.getAttribLocation(program, 'a_wall'),
      };
      uniforms = {
        matrix: gl.getUniformLocation(program, 'u_matrix'),
        image: gl.getUniformLocation(program, 'u_image'),
        saturation: gl.getUniformLocation(program, 'u_saturation'),
        contrast: gl.getUniformLocation(program, 'u_contrast'),
        brightness: gl.getUniformLocation(program, 'u_brightness'),
      };
      setBuildingFrameController(map, {
        prepare: refresh.prepare,
        setFilter: (filter) => { currentFilter = filter; map.triggerRepaint(); },
        // Readiness is checked after a render, so uploaded textures are current.
        isReady: () => !refresh.isDirty() && decoded.size === 0 && areRoofBatchesReady(batches, textures),
      });
      map.on('move', schedule); map.on('sourcedata', onSourceData); map.on('render', onRender); schedule();
    },
    render(context, options: CustomRenderMethodInput) {
      gl = context as WebGL2RenderingContext;
      if (!program) return;
      uploadTextures();
      uploadGeometry();
      if (!uploaded.length) return;
      gl.useProgram(program);
      gl.disable(gl.CULL_FACE); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(-1, -1); gl.activeTexture(gl.TEXTURE0);
      gl.uniform1i(uniforms.image, 0);
      const filter = BASEMAP_FILTER_PAINT[currentFilter] ?? BASEMAP_FILTER_PAINT.none;
      const saturation = filter['raster-saturation'];
      const contrast = filter['raster-contrast'];
      gl.uniform1f(uniforms.saturation, saturation > 0 ? 1 - 1 / (1.001 - saturation) : -saturation);
      gl.uniform1f(uniforms.contrast, contrast > 0 ? 1 / (1 - contrast) : 1 + contrast);
      gl.uniform1f(uniforms.brightness, filter['raster-brightness-max']);
      const matrix = options.defaultProjectionData.mainMatrix;
      const m = new Float32Array(16);
      gl.enableVertexAttribArray(attributes.pos);
      gl.enableVertexAttribArray(attributes.uv);
      gl.enableVertexAttribArray(attributes.wall);
      for (const batch of uploaded) {
        const tex = textures.get(tileKey(batch));
        if (!tex) continue;
        const scale = 2 ** batch.zoom;
        const ox = batch.x / scale, oy = batch.y / scale;
        m.set(matrix);
        for (let row = 0; row < 4; row++) m[12 + row] = matrix[12 + row] + matrix[row] * ox + matrix[4 + row] * oy;
        gl.uniformMatrix4fv(uniforms.matrix, false, m);
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.bindBuffer(gl.ARRAY_BUFFER, batch.buffer);
        gl.vertexAttribPointer(attributes.pos, 3, gl.FLOAT, false, 32, 0);
        gl.vertexAttribPointer(attributes.uv, 2, gl.FLOAT, false, 32, 12);
        gl.vertexAttribPointer(attributes.wall, 3, gl.FLOAT, false, 32, 20);
        gl.drawArrays(gl.TRIANGLES, 0, batch.count);
      }
      gl.disableVertexAttribArray(attributes.pos); gl.disableVertexAttribArray(attributes.uv); gl.disableVertexAttribArray(attributes.wall); gl.disable(gl.POLYGON_OFFSET_FILL);
    },
    onRemove() {
      removed = true;
      setBuildingFrameController(map, null);
      refresh.dispose();
      map.off('move', schedule); map.off('sourcedata', onSourceData); map.off('render', onRender);
      decoded.clear();
      for (const tex of textures.values()) if (tex) gl.deleteTexture(tex);
      for (const batch of uploaded) gl.deleteBuffer(batch.buffer);
      if (program) gl.deleteProgram(program);
    },
  };
}
