import { expect, it, vi } from 'vitest';
import { statsUnderClearProfile } from './statsDragTarget';

it('allows a stats drag only through clear profile space directly above the card', () => {
  const doc = document.implementation.createHTMLDocument();
  doc.body.innerHTML = `
    <div id="mapElevationProfile"><div>
      <svg id="elevationProfileSvg"><path/><line/></svg>
    </div></div>
    <div class="tr-stats-overlay"><span data-export-stat-value="pace"></span></div>
    <button>Resize stats</button><canvas/>`;
  const svg = doc.querySelector('svg')!;
  const profile = [svg, svg.parentElement!, svg.parentElement!.parentElement!];
  const value = doc.querySelector('span')!;
  const hit = (target: Element) => statsUnderClearProfile({ target, clientX: 108, clientY: 221 });
  const layers = vi.fn(() => [...profile, value]);
  doc.elementsFromPoint = layers;

  expect(hit(doc.querySelector('path')!)).toBe(false);
  expect(hit(doc.querySelector('line')!)).toBe(false);
  expect(hit(value)).toBe(false);
  expect(layers).not.toHaveBeenCalled();
  expect(hit(svg)).toBe(true);
  expect(layers).toHaveBeenCalledWith(108, 221);
  layers.mockReturnValue([...profile, doc.querySelector('button')!, value]);
  expect(hit(svg)).toBe(false);
  layers.mockReturnValue([...profile, doc.querySelector('canvas')!]);
  expect(hit(svg)).toBe(false);
});
