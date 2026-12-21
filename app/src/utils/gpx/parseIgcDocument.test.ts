import { describe, expect, it } from 'vitest';
import { parseIgcDocument } from './parseIgcDocument';

const SAMPLE_IGC = [
  'AXXX001',
  'HFDTE220626',
  'HFPLTPILOTINCHARGE:Alex Pilot',
  'HFGTYGLIDERTYPE:Ozone Zeolite',
  'B1015004549800N00616800EA0210002143',
  'B1016004549200N00616200EA0195001980',
  'B1017004548000N00615000EA0150001520',
].join('\n');

describe('parseIgcDocument', () => {
  it('parses standard FAI IGC headers and B-records with GNSS altitude', () => {
    const { name, rawPoints } = parseIgcDocument(SAMPLE_IGC, 'annecy.igc');
    expect(name).toBe('Alex Pilot · Ozone Zeolite');
    expect(rawPoints).toHaveLength(3);
    expect(rawPoints[0].lat).toBeCloseTo(45 + 49.8 / 60, 5);
    expect(rawPoints[0].lon).toBeCloseTo(6 + 16.8 / 60, 5);
    expect(rawPoints[0].elevation).toBe(2143);
    expect(rawPoints[0].time?.toISOString()).toBe('2026-06-22T10:15:00.000Z');
    expect(rawPoints[2].elevation).toBe(1520);
  });

  it('throws when an IGC file has fewer than two valid fixes', () => {
    expect(() => parseIgcDocument('AXXX001\nHFDTE220626\n', 'empty.igc')).toThrow();
  });
});
