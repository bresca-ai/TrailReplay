import type { RawTrackPoint } from './trackStats';

function parseIgcCoord(raw: string, degDigits: number): number | null {
  const hemi = raw.slice(-1).toUpperCase();
  const body = raw.slice(0, -1);
  if (body.length !== degDigits + 5) return null;
  const deg = Number.parseInt(body.slice(0, degDigits), 10);
  const min = Number.parseInt(body.slice(degDigits, degDigits + 2), 10);
  const milliMin = Number.parseInt(body.slice(degDigits + 2), 10);
  if (!Number.isFinite(deg) || !Number.isFinite(min) || !Number.isFinite(milliMin)) return null;
  const decimal = deg + (min + milliMin / 1000) / 60;
  return hemi === 'S' || hemi === 'W' ? -decimal : decimal;
}

/**
 * Parse a standard FAI IGC paragliding/gliding flight log into raw track points
 * without browser DOM APIs so it runs identically in Web Workers and main thread.
 */
export function parseIgcDocument(igcContent: string, fileName: string): { name: string; rawPoints: RawTrackPoint[] } {
  const lines = igcContent.split(/\r?\n/);
  const rawPoints: RawTrackPoint[] = [];

  let baseDateUtcMs: number | null = null;
  let dayOffsetMs = 0;
  let prevSecondsOfDay: number | null = null;
  let pilot = '';
  let glider = '';

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line.startsWith('HFDTE')) {
      // Formats: HFDTE150626 or HFDTEDATE:150626,01
      const m = /(\d{2})(\d{2})(\d{2})/.exec(line);
      if (m) {
        const day = Number.parseInt(m[1], 10);
        const month = Number.parseInt(m[2], 10) - 1;
        const yearShort = Number.parseInt(m[3], 10);
        const year = yearShort >= 80 ? 1900 + yearShort : 2000 + yearShort;
        baseDateUtcMs = Date.UTC(year, month, day);
      }
      continue;
    }
    if (line.startsWith('HFPLT')) {
      const idx = line.indexOf(':');
      if (idx >= 0) pilot = line.slice(idx + 1).trim();
      continue;
    }
    if (line.startsWith('HFGTY')) {
      const idx = line.indexOf(':');
      if (idx >= 0) glider = line.slice(idx + 1).trim();
      continue;
    }

    // Standard B-record: B HHMMSS DDMMmmmN DDDMMmmmE A PPPPP GGGGG
    if (line[0] !== 'B' || line.length < 35) continue;
    const validity = line[24];
    if (validity !== 'A' && validity !== 'V') continue;

    const hh = Number.parseInt(line.slice(1, 3), 10);
    const mm = Number.parseInt(line.slice(3, 5), 10);
    const ss = Number.parseInt(line.slice(5, 7), 10);
    const lat = parseIgcCoord(line.slice(7, 15), 2);
    const lon = parseIgcCoord(line.slice(15, 24), 3);
    if (lat === null || lon === null) continue;

    const pressAlt = Number.parseInt(line.slice(25, 30), 10);
    const gnssAlt = Number.parseInt(line.slice(30, 35), 10);
    // Prefer GNSS altitude when valid (> 0 or non-zero); fall back to barometric altitude.
    const elevation = Number.isFinite(gnssAlt) && (gnssAlt !== 0 || pressAlt === 0)
      ? gnssAlt
      : (Number.isFinite(pressAlt) ? pressAlt : 0);

    let time: Date | null = null;
    if (Number.isFinite(hh) && Number.isFinite(mm) && Number.isFinite(ss)) {
      const secOfDay = hh * 3600 + mm * 60 + ss;
      if (prevSecondsOfDay !== null && secOfDay + 3600 < prevSecondsOfDay) {
        dayOffsetMs += 86400 * 1000;
      }
      prevSecondsOfDay = secOfDay;
      const anchor = baseDateUtcMs ?? Date.UTC(2026, 0, 1);
      time = new Date(anchor + dayOffsetMs + secOfDay * 1000);
    }

    rawPoints.push({
      lat,
      lon,
      elevation,
      time,
      heartRate: null,
      cadence: null,
      power: null,
      temperature: null,
    });
  }

  if (rawPoints.length < 2) {
    throw new Error(`No valid IGC flight fixes found in ${fileName}`);
  }

  const baseName = fileName.replace(/\.igc$/i, '');
  const labelParts = [pilot, glider].filter(Boolean);
  const name = labelParts.length > 0 ? `${labelParts.join(' · ')}` : baseName;

  return { name, rawPoints };
}
