import { describe, expect, it } from 'vitest';
import { Project } from '../../types';
import { createInitialSampleProjects } from '../generator';
import {
  isFirebaseConfigured,
  mergeProjects,
  readFirebaseConfigFromEnv,
  stripUndefinedDeep,
} from '../cloudSync';

function makeProject(
  id: string,
  createdAt: string,
  updatedAt?: string,
  done = false
): Project {
  const base = createInitialSampleProjects()[0];
  return {
    ...base,
    id,
    title: `Plan ${id}`,
    createdAt,
    updatedAt,
    shots: base.shots.map((s, idx) => (idx === 0 ? { ...s, done } : s)),
  };
}

describe('cloudSync env configuration helpers', () => {
  it('returns null / false when required keys are missing or blank', () => {
    expect(isFirebaseConfigured({})).toBe(false);
    expect(readFirebaseConfigFromEnv({})).toBeNull();
    expect(
      isFirebaseConfigured({
        VITE_FIREBASE_API_KEY: 'key',
        VITE_FIREBASE_AUTH_DOMAIN: '   ',
        VITE_FIREBASE_PROJECT_ID: 'proj',
        VITE_FIREBASE_APP_ID: 'app',
      })
    ).toBe(false);
  });

  it('parses and trims config when 4 required keys are present', () => {
    const cfg = readFirebaseConfigFromEnv({
      VITE_FIREBASE_API_KEY: ' api-key ',
      VITE_FIREBASE_AUTH_DOMAIN: ' demo.firebaseapp.com ',
      VITE_FIREBASE_PROJECT_ID: ' demo ',
      VITE_FIREBASE_APP_ID: ' 1:123:web:abc ',
      VITE_FIREBASE_STORAGE_BUCKET: ' demo.appspot.com ',
    });
    expect(cfg).toEqual({
      apiKey: 'api-key',
      authDomain: 'demo.firebaseapp.com',
      projectId: 'demo',
      appId: '1:123:web:abc',
      storageBucket: 'demo.appspot.com',
    });
    expect(
      isFirebaseConfigured({
        VITE_FIREBASE_API_KEY: 'api-key',
        VITE_FIREBASE_AUTH_DOMAIN: 'demo.firebaseapp.com',
        VITE_FIREBASE_PROJECT_ID: 'demo',
        VITE_FIREBASE_APP_ID: '1:123:web:abc',
      })
    ).toBe(true);
  });
});

describe('stripUndefinedDeep', () => {
  it('removes undefined fields deeply while preserving falsy primitives and null', () => {
    const input = {
      id: 'p1',
      memo: undefined,
      count: 0,
      flag: false,
      empty: '',
      nullable: null,
      nested: {
        a: 1,
        b: undefined,
      },
      items: [
        { x: 10, y: undefined },
        { x: 20, z: false },
      ],
    };

    const cleaned = stripUndefinedDeep(input) as unknown as Record<
      string,
      unknown
    >;
    expect('memo' in cleaned).toBe(false);
    expect(cleaned.count).toBe(0);
    expect(cleaned.flag).toBe(false);
    expect(cleaned.empty).toBe('');
    expect(cleaned.nullable).toBeNull();
    expect(cleaned.nested).toEqual({ a: 1 });
    expect(cleaned.items).toEqual([{ x: 10 }, { x: 20, z: false }]);
  });
});

describe('mergeProjects', () => {
  it('pulls remote projects and drops untouched local samples when remote is non-empty', () => {
    const localSamples = createInitialSampleProjects();
    const remotePcPlan = makeProject(
      'proj-pc-1',
      '2026-12-01T10:00:00Z',
      '2026-12-02T09:00:00Z'
    );

    const { merged, toPush } = mergeProjects(localSamples, [remotePcPlan]);
    expect(merged.map((p) => p.id)).toEqual(['proj-pc-1']);
    expect(toPush).toEqual([]);
  });

  it('pushes initial local projects when remote is empty', () => {
    const localSamples = createInitialSampleProjects();
    const { merged, toPush } = mergeProjects(localSamples, []);
    expect(merged).toHaveLength(2);
    expect(toPush).toHaveLength(2);
  });

  it('resolves conflicts by newest updatedAt timestamp in both directions', () => {
    const localMobileChecked = makeProject(
      'proj-1',
      '2026-12-01T10:00:00Z',
      '2026-12-02T15:00:00Z',
      true
    );
    const remoteOlder = makeProject(
      'proj-1',
      '2026-12-01T10:00:00Z',
      '2026-12-02T12:00:00Z',
      false
    );

    const localStale = makeProject(
      'proj-2',
      '2026-12-01T10:00:00Z',
      '2026-12-02T10:00:00Z',
      false
    );
    const remoteNewer = makeProject(
      'proj-2',
      '2026-12-01T10:00:00Z',
      '2026-12-02T18:00:00Z',
      true
    );

    const { merged, toPush } = mergeProjects(
      [localMobileChecked, localStale],
      [remoteOlder, remoteNewer]
    );

    expect(merged.map((p) => p.id)).toEqual(['proj-2', 'proj-1']);
    expect(merged[0].shots[0].done).toBe(true);
    expect(merged[1].shots[0].done).toBe(true);
    expect(toPush.map((p) => p.id)).toEqual(['proj-1']);
  });

  it('keeps an edited local sample project that has updatedAt even if absent from remote', () => {
    const [sample1] = createInitialSampleProjects();
    const editedSample1: Project = {
      ...sample1,
      updatedAt: '2026-12-02T14:00:00Z',
    };
    const remoteOther = makeProject(
      'proj-pc-1',
      '2026-12-02T10:00:00Z',
      '2026-12-02T11:00:00Z'
    );

    const { merged, toPush } = mergeProjects([editedSample1], [remoteOther]);
    expect(merged.map((p) => p.id)).toEqual([editedSample1.id, 'proj-pc-1']);
    expect(toPush.map((p) => p.id)).toEqual([editedSample1.id]);
  });
});
