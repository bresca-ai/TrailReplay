/** Credit the building data in canvas exports, where HTML attribution is absent. */
export function drawBuildingsAttribution(ctx: CanvasRenderingContext2D, width: number, height: number) {
  const size = Math.max(12, Math.round(width * 0.012));
  const text = 'OpenFreeMap · © OpenMapTiles · © OpenStreetMap contributors (openstreetmap.org/copyright)';
  ctx.save();
  ctx.font = `${size}px sans-serif`;
  ctx.textBaseline = 'bottom';
  ctx.textAlign = 'left';
  const padding = size * 0.35;
  ctx.fillStyle = 'rgba(0,0,0,0.75)';
  ctx.fillRect(0, height - size - padding * 2, ctx.measureText(text).width + padding * 2, size + padding * 2);
  ctx.fillStyle = '#fff';
  ctx.fillText(text, padding, height - padding);
  ctx.restore();
}

export function drawCartoAttribution(ctx: CanvasRenderingContext2D, width: number, height: number) {
  const size = Math.max(12, Math.round(width * 0.012));
  const text = '© OpenStreetMap contributors · © CARTO';
  const padding = size * 0.35;
  ctx.save();
  ctx.font = `${size}px sans-serif`;
  ctx.textBaseline = 'bottom';
  ctx.textAlign = 'right';
  ctx.fillStyle = 'rgba(0,0,0,0.75)';
  ctx.fillRect(width - ctx.measureText(text).width - padding * 2, height - size - padding * 2, ctx.measureText(text).width + padding * 2, size + padding * 2);
  ctx.fillStyle = '#fff';
  ctx.fillText(text, width - padding, height - padding);
  ctx.restore();
}

/** Sentinel attribution must be burned into exports, where DOM credits are absent. */
export function drawWinterAttribution(ctx: CanvasRenderingContext2D, width: number, date: string) {
  const size = Math.max(12, Math.round(width * 0.012));
  const text = `Contains modified Copernicus Sentinel data ${date.slice(0, 4)} · ${date}`;
  const padding = size * 0.35;
  ctx.save();
  ctx.font = `${size}px sans-serif`;
  ctx.textBaseline = 'top';
  ctx.textAlign = 'right';
  ctx.fillStyle = 'rgba(0,0,0,0.75)';
  ctx.fillRect(width - ctx.measureText(text).width - padding * 2, 0, ctx.measureText(text).width + padding * 2, size + padding * 2);
  ctx.fillStyle = '#fff';
  ctx.fillText(text, width - padding, padding);
  ctx.restore();
}
