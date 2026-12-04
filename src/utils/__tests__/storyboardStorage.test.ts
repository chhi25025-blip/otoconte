import { describe, expect, it } from 'vitest';
import {
  deleteProjectStoryboards,
  loadProjectStoryboards,
  saveProjectStoryboards,
} from '../storyboardStorage';

describe('storyboardStorage IndexedDB graceful fallback', () => {
  it('resolves cleanly without throwing when indexedDB is unavailable', async () => {
    const frames: Record<string, [string, string, string]> = {
      'shot-1': ['data:image/webp;base64,a', 'data:image/webp;base64,b', 'data:image/webp;base64,c'],
    };

    await expect(saveProjectStoryboards('proj-1', frames)).resolves.toBeUndefined();
    await expect(loadProjectStoryboards('proj-1')).resolves.toBeNull();
    await expect(deleteProjectStoryboards('proj-1')).resolves.toBeUndefined();
  });
});
