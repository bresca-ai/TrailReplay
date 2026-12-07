import { afterEach, describe, expect, it, vi } from 'vitest';
import { findWinterScene } from './useWinterImagery';

afterEach(() => vi.unstubAllGlobals());

describe('winter scene selection', () => {
  it('chooses the newest date shared by the start, middle and end', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ scenes: [{ date: '2026-03-10' }, { date: '2026-03-01' }] }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ scenes: [{ date: '2026-03-01' }] }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ scenes: [{ date: '2026-03-01' }] }) });
    vi.stubGlobal('fetch', fetch);
    expect(await findWinterScene([[1, 42], [2, 43], [3, 44]], new AbortController().signal)).toBe('2026-03-01');
    expect(fetch).toHaveBeenCalledTimes(3);
  });
  it('reports unavailable when there is no shared date', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ scenes: [] }) }));
    await expect(findWinterScene([[1, 42]], new AbortController().signal)).rejects.toThrow('No common scene');
  });
});
