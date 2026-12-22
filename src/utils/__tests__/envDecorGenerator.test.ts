import { describe, expect, it } from 'vitest';
import {
  buildEnvDecorGroup,
  generateEnvDecorForGenericStage,
  generateEnvDecorForOsm,
} from '../envDecorGenerator';
import { OsmMapSnapshot, pointInPolygon } from '../osmMapScene';
import { STUDIO_PALETTES } from '../studio3dScene';

const makeTestSnapshot = (): OsmMapSnapshot => ({
  query: 'テスト',
  displayName: 'テスト地点',
  lat: 35.6595,
  lng: 139.7004,
  originShiftM: [0, 0],
  buildings: [
    {
      id: 1,
      points: [
        [10, 8],
        [28, 8],
        [28, 26],
        [10, 26],
      ],
      heightM: 12,
    },
  ],
  roads: [
    {
      id: 100,
      points: [
        [0, -40],
        [0, 40],
      ],
      widthM: 8,
      isSteps: false,
      lanes: 2,
    },
  ],
  waters: [],
  trees: [],
  fetchedAt: 1,
});

describe('envDecorGenerator', () => {
  it('generates avenue trees, street lamps, and forest trees outside buildings and roads', () => {
    const snap = makeTestSnapshot();
    const items = generateEnvDecorForOsm(snap, {
      avenueTrees: 'ginkgo',
      avenueLamps: true,
      forestFill: true,
    });

    const trees = items.filter((i) => i.kind === 'tree-ginkgo');
    const lamps = items.filter((i) => i.kind === 'street-lamp');
    const forest = items.filter((i) => i.kind === 'tree-green');

    expect(trees.length).toBeGreaterThan(0);
    expect(lamps.length).toBeGreaterThan(0);
    expect(forest.length).toBeGreaterThan(0);

    // すべての配置物が建物内部と道路上(|eastM| < widthM/2)を避けていること
    for (const item of items) {
      const eastM = item.x;
      const northM = -item.z;
      expect(pointInPolygon(eastM, northM, snap.buildings[0].points)).toBe(false);
      expect(Math.abs(eastM)).toBeGreaterThanOrEqual(4.0);
    }
  });

  it('produces deterministic IDs and excludes items listed in removedItemIds', () => {
    const snap = makeTestSnapshot();
    const first = generateEnvDecorForOsm(snap, {
      avenueTrees: 'sakura',
      forestFill: true,
    });
    expect(first.length).toBeGreaterThan(2);

    const targetId = first[0].id;
    const second = generateEnvDecorForOsm(snap, {
      avenueTrees: 'sakura',
      forestFill: true,
      removedItemIds: [targetId],
    });

    expect(second.length).toBe(first.length - 1);
    expect(second.some((i) => i.id === targetId)).toBe(false);
  });

  it('tags meshes with envDecorId for raycast deletion and applies terrain height offset', () => {
    const items = generateEnvDecorForGenericStage({
      avenueTrees: 'ginkgo',
      avenueLamps: true,
    });
    expect(items.length).toBeGreaterThan(0);

    const group = buildEnvDecorGroup(
      items,
      STUDIO_PALETTES.light,
      false,
      (e, _n) => e * 0.5 + 3
    );
    expect(group.children.length).toBe(items.length);

    const firstObj = group.children[0];
    expect(firstObj.userData.envDecorId).toBe(items[0].id);
    expect(firstObj.position.y).toBeCloseTo(items[0].x * 0.5 + 3, 4);
    expect(firstObj.children.length).toBeGreaterThan(0);
    expect(firstObj.children[0].userData.envDecorId).toBe(items[0].id);
  });
});
