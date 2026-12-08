import { useEffect, useState } from 'react';
import type { MapStyle } from '@/types';

export type WinterImageryStatus = 'idle' | 'loading' | 'ready' | 'unavailable';

/** Select a recent snowy Sentinel scene common to the route's start, middle and end. */
export async function findWinterScene(coordinates: number[][], signal: AbortSignal): Promise<string> {
  if (!coordinates.length) throw new Error('No route');
  const points = [coordinates[0], coordinates[Math.floor(coordinates.length / 2)], coordinates[coordinates.length - 1]];
  const api = import.meta.env.DEV ? 'https://trailreplay.com' : '';
  const lists = await Promise.all(points.map(async ([lon, lat]) => {
    const query = new URLSearchParams({ lat: lat.toFixed(5), lon: lon.toFixed(5) });
    const response = await fetch(`${api}/api/sentinel-scenes?${query}`, { signal });
    if (!response.ok) throw new Error('Scene lookup failed');
    const result = await response.json();
    if (!Array.isArray(result.scenes)) throw new Error('Invalid scene response');
    return result.scenes.map((item: { date?: unknown }) => item.date).filter((date: unknown): date is string => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date));
  }));
  const date = lists[0].find((candidate: string) => lists.every(list => list.includes(candidate)));
  if (!date) throw new Error('No common scene');
  return date;
}

export function useWinterImagery(mapStyle: MapStyle, coordinates: number[][], setDate: (date: string | null) => void): WinterImageryStatus {
  const [status, setStatus] = useState<WinterImageryStatus>('idle');
  useEffect(() => {
    if (mapStyle !== 'sentinel-winter') return;
    const controller = new AbortController();
    void Promise.resolve().then(async () => {
      if (controller.signal.aborted) return;
      setDate(null);
      if (!coordinates.length) { setStatus('unavailable'); return; }
      setStatus('loading');
      try {
        const date = await findWinterScene(coordinates, controller.signal);
        if (!controller.signal.aborted) { setDate(date); setStatus('ready'); }
      } catch {
        if (!controller.signal.aborted) { setDate(null); setStatus('unavailable'); }
      }
    });
    return () => controller.abort();
  }, [mapStyle, coordinates, setDate]);
  return mapStyle === 'sentinel-winter' ? status : 'idle';
}
