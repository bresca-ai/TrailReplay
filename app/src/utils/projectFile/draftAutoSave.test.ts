import { describe, expect, it } from 'vitest';
import { clearProjectDraft, loadProjectDraft, saveProjectDraft } from './draftAutoSave';

describe('draftAutoSave', () => {
  it('fails gracefully when indexedDB is unavailable', async () => {
    const original = globalThis.indexedDB;
    Object.defineProperty(globalThis, 'indexedDB', { value: undefined, configurable: true });
    try {
      const saved = await saveProjectDraft(new Blob(['test']), { trackCount: 1, pictureCount: 2 });
      expect(saved).toBe(false);
      expect(await loadProjectDraft()).toBeNull();
      await expect(clearProjectDraft()).resolves.toBeUndefined();
    } finally {
      Object.defineProperty(globalThis, 'indexedDB', { value: original, configurable: true });
    }
  });
});
