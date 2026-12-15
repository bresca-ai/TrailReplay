import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  STUDIO_TILE_DETAIL_KEY,
  currentStudioTileDetail,
  readStudioTileDetail,
  useStudioTileDetail,
} from './studioTileDetailPreference';

describe('studio tile detail preference', () => {
  afterEach(() => localStorage.clear());

  it('defaults to standard and ignores unknown stored values', () => {
    expect(readStudioTileDetail()).toBe('standard');
    localStorage.setItem(STUDIO_TILE_DETAIL_KEY, 'ultra');
    expect(readStudioTileDetail()).toBe('standard');
    // Maximum was offered briefly before it proved unusable; saved choices fall back.
    localStorage.setItem(STUDIO_TILE_DETAIL_KEY, 'maximum');
    expect(readStudioTileDetail()).toBe('standard');
  });

  it('saves the choice on this device and shares it with the export', () => {
    const { result } = renderHook(() => useStudioTileDetail());
    act(() => result.current[1]('high'));
    expect(result.current[0]).toBe('high');
    expect(localStorage.getItem(STUDIO_TILE_DETAIL_KEY)).toBe('high');
    expect(currentStudioTileDetail()).toBe('high');

    act(() => result.current[1]('standard'));
    expect(result.current[0]).toBe('standard');
    expect(localStorage.getItem(STUDIO_TILE_DETAIL_KEY)).toBeNull();
  });
});
