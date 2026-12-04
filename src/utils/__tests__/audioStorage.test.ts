import { describe, expect, it } from 'vitest';
import {
  deleteProjectAudioBlob,
  loadProjectAudioBlob,
  saveProjectAudioBlob,
} from '../audioStorage';

describe('audioStorage IndexedDB graceful fallback', () => {
  it('resolves cleanly without throwing when indexedDB is unavailable', async () => {
    const dummyBlob = new Blob(['test-audio'], { type: 'audio/mpeg' });

    await expect(saveProjectAudioBlob('proj-1', dummyBlob)).resolves.toBeUndefined();
    await expect(loadProjectAudioBlob('proj-1')).resolves.toBeNull();
    await expect(deleteProjectAudioBlob('proj-1')).resolves.toBeUndefined();
  });
});
