import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  SCENE_PROP_CATALOG,
  animateSceneProps,
  buildAutoScenePropsForShot,
  createScenePropObject,
  isBuildingPropId,
  isPersonPropId,
  resolveActorPoseAngles,
} from '../scenePropsCatalog';
import {
  parseSpotTimeToTimeOfDay,
  resolveLocationBackdrop,
  resolveTimeOfDay,
} from '../studio3dScene';

describe('scenePropsCatalog', () => {
  it('resolves auto vs preset vs explicit joint overrides cleanly', () => {
    const autoPose = resolveActorPoseAngles(undefined);
    expect(autoPose.isCustomPose).toBe(false);

    const lookUpPose = resolveActorPoseAngles({ preset: 'looking-up' });
    expect(lookUpPose.isCustomPose).toBe(true);
    expect(lookUpPose.headPitchRad).toBeLessThan(0);

    const sittingPose = resolveActorPoseAngles({ preset: 'sitting' });
    expect(sittingPose.hipOffsetY).toBeLessThan(0);
    expect(sittingPose.leftLegPitchRad).toBeLessThan(-1);

    const clampedOverride = resolveActorPoseAngles({
      preset: 'standing',
      headPitchDeg: -90,
      headYawDeg: 120,
      rightArmPitchDeg: -220,
    });
    expect(THREE.MathUtils.radToDeg(clampedOverride.headPitchRad)).toBeCloseTo(-45, 5);
    expect(THREE.MathUtils.radToDeg(clampedOverride.headYawRad)).toBeCloseTo(70, 5);
    expect(THREE.MathUtils.radToDeg(clampedOverride.rightArmPitchRad)).toBeCloseTo(-160, 5);
  });

  it('builds all 20 curated stylized props cleanly with clamped transforms', () => {
    expect(SCENE_PROP_CATALOG.length).toBe(20);

    for (const item of SCENE_PROP_CATALOG) {
      const obj = createScenePropObject({
        id: `test-${item.id}`,
        propId: item.id,
        x: 1.5,
        y: 0,
        z: -2.0,
        rotationYDeg: 90,
        scale: 1.25,
      });

      expect(obj.children.length).toBeGreaterThan(0);
      expect(obj.position.x).toBeCloseTo(1.5, 5);
      expect(obj.position.z).toBeCloseTo(-2.0, 5);
      expect(obj.rotation.y).toBeCloseTo(Math.PI / 2, 5);
      expect(obj.scale.x).toBeCloseTo(1.25, 5);
    }

    // 建物プロップ判定と遠距離配置(-25m)がクランプされないこと
    expect(isBuildingPropId('chapel-building')).toBe(true);
    expect(isBuildingPropId('japanese-hall')).toBe(true);
    expect(isBuildingPropId('building-box')).toBe(true);
    expect(isBuildingPropId('park-bench')).toBe(false);

    const chapel = createScenePropObject({
      id: 'test-far-chapel',
      propId: 'chapel-building',
      x: 12,
      y: 0,
      z: -25,
      rotationYDeg: 0,
      scale: 1.0,
    });
    expect(chapel.position.x).toBeCloseTo(12, 5);
    expect(chapel.position.z).toBeCloseTo(-25, 5);
    expect(chapel.userData.scenePropId).toBe('test-far-chapel');
    expect(chapel.children[0].userData.scenePropId).toBe('test-far-chapel');
  });

  it('builds person props with bright/extra tones and animates walking persons', () => {
    expect(isPersonPropId('person-walking')).toBe(true);
    expect(isPersonPropId('person-sitting')).toBe(true);
    expect(isPersonPropId('park-bench')).toBe(false);

    const bright = createScenePropObject({
      id: 'p-bright',
      propId: 'person-standing',
      personTone: 'bright',
      x: 0,
      y: 0,
      z: 0,
      rotationYDeg: 0,
      scale: 1,
    });
    const extra = createScenePropObject({
      id: 'p-extra',
      propId: 'person-standing',
      personTone: 'extra',
      x: 1,
      y: 0,
      z: 0,
      rotationYDeg: 0,
      scale: 1,
    });
    expect(bright.children.length).toBeGreaterThan(0);
    expect(extra.children.length).toBeGreaterThan(0);

    const findBodyHex = (root: THREE.Group): number | undefined => {
      let hex: number | undefined;
      root.traverse((obj) => {
        if (hex !== undefined) return;
        if (
          obj instanceof THREE.Mesh &&
          obj.material instanceof THREE.MeshStandardMaterial &&
          obj.geometry instanceof THREE.SphereGeometry
        ) {
          hex = obj.material.color.getHex();
        }
      });
      return hex;
    };
    expect(findBodyHex(bright)).toBe(0xf4f6f9);
    expect(findBodyHex(extra)).toBe(0x8e98a6);

    const walker = createScenePropObject({
      id: 'p-walk',
      propId: 'person-walking',
      x: 0,
      y: 0,
      z: -2,
      rotationYDeg: 0,
      scale: 1,
    });
    const group = new THREE.Group();
    group.add(walker);
    animateSceneProps(group, 0, 3);
    expect(walker.position.z).toBeCloseTo(-2, 4);
    const startLegX = walker.userData.personWalkAnim.leftLeg.rotation.x;

    animateSceneProps(group, 1, 3);
    expect(walker.position.z).toBeGreaterThan(-0.5);
    expect(walker.userData.personWalkAnim.leftLeg.rotation.x).not.toBeCloseTo(
      startLegX,
      2
    );
  });

  it('infers time of day from Tabitomo spotTime when project timeOfDay is unspecified', () => {
    expect(parseSpotTimeToTimeOfDay('07:30')).toBe('morning');
    expect(parseSpotTimeToTimeOfDay('12:00')).toBe('day');
    expect(parseSpotTimeToTimeOfDay('17:30')).toBe('sunset');
    expect(parseSpotTimeToTimeOfDay('20:15')).toBe('night');
    expect(parseSpotTimeToTimeOfDay('invalid')).toBeUndefined();

    // 指定なし(undefined)ならスポット時刻を採用し、明示指定があればそちらを優先
    expect(resolveTimeOfDay(undefined, ['街'], '17:45')).toBe('sunset');
    expect(resolveTimeOfDay('morning', ['街'], '17:45')).toBe('morning');
    expect(resolveTimeOfDay(undefined, ['夜景'], undefined)).toBe('night');
    expect(resolveTimeOfDay(undefined, ['海'], undefined)).toBe('day');
  });

  it('resolves spot-specific backdrops and foreground/background auto props', () => {
    expect(
      resolveLocationBackdrop(['街'], 'person', {
        shortTitle: '参拝シーン',
        text: '',
        orientation: 'from-behind',
        section: 'build',
        spotName: '伏見稲荷神社',
      })
    ).toBe('shrine');

    expect(
      resolveLocationBackdrop(['街'], 'person', {
        shortTitle: '海沿い',
        text: '',
        orientation: 'from-behind',
        section: 'peak',
        spotName: '由比ヶ浜海岸',
      })
    ).toBe('sea');

    // 鎌倉や小町通りなどは高層ビル('city')ではなく低層町家('town')になること
    expect(
      resolveLocationBackdrop(['街'], 'person', {
        shortTitle: '街歩き',
        text: '',
        orientation: 'from-behind',
        section: 'build',
        spotName: '小町通り',
        projectTitle: '鎌倉日帰りVlog',
      })
    ).toBe('town');

    const sakuraProps = buildAutoScenePropsForShot(
      {
        id: 'shot-sakura',
        shortTitle: '桜並木を見上げる',
        text: '満開の桜',
        orientation: 'foreground-reveal',
        stageType: 'person',
        spotName: '目黒川さくら公園',
        section: 'peak',
      },
      'mountain'
    );
    expect(sakuraProps.some((p) => p.propId === 'sakura-tree')).toBe(true);
    expect(sakuraProps.some((p) => p.z > 0)).toBe(true); // 前景配置が含まれること

    // 駅ホームは既存車両・屋根・ベンチと干渉しないよう自動小道具を出さないこと
    const stationProps = buildAutoScenePropsForShot(
      {
        id: 'shot-station',
        shortTitle: '鎌倉駅に着く',
        text: '',
        orientation: 'from-behind',
        stageType: 'street',
        spotName: '鎌倉駅',
        section: 'intro',
      },
      'station'
    );
    expect(stationProps).toEqual([]);

    // 神社は既存3連鳥居と重複する鳥居を出さず参道外側に木を添えること
    const shrineProps = buildAutoScenePropsForShot(
      {
        id: 'shot-shrine',
        shortTitle: '境内を歩く',
        text: '',
        orientation: 'from-behind',
        stageType: 'person',
        spotName: '伏見稲荷神社',
        section: 'build',
      },
      'shrine'
    );
    expect(shrineProps.some((p) => p.propId === 'torii')).toBe(false);
    expect(shrineProps.every((p) => Math.abs(p.x) >= 2.5)).toBe(true);

    // お寺（例: 長谷寺）は 'temple'、神社（例: 鶴岡八幡宮）は 'shrine' に分離され、お寺に鳥居が出ないこと
    expect(
      resolveLocationBackdrop(['街'], 'person', {
        shortTitle: '境内を歩く',
        text: '',
        orientation: 'from-behind',
        section: 'build',
        spotName: '長谷寺',
        projectTitle: '鎌倉日帰りVlog',
      })
    ).toBe('temple');
    expect(
      resolveLocationBackdrop(['街'], 'person', {
        shortTitle: '参拝',
        text: '',
        orientation: 'from-behind',
        section: 'build',
        spotName: '鶴岡八幡宮',
        projectTitle: '鎌倉日帰りVlog',
      })
    ).toBe('shrine');

    const templeProps = buildAutoScenePropsForShot(
      {
        id: 'shot-temple',
        shortTitle: '境内を歩く',
        text: '',
        orientation: 'from-behind',
        stageType: 'person',
        spotName: '長谷寺',
        section: 'build',
      },
      'temple'
    );
    expect(templeProps.some((p) => p.propId === 'torii')).toBe(false);
    expect(templeProps.every((p) => Math.abs(p.x) >= 2.5)).toBe(true);

    // カフェ店内(table)は既存テーブルと重複配置せず、入口・外観('cafe-entrance')にテーブルを添えること
    const tableProps = buildAutoScenePropsForShot(
      {
        id: 'shot-cafe-table',
        shortTitle: 'ラテタイム',
        text: '',
        orientation: 'hands-detail',
        stageType: 'table',
        spotName: 'ロースタリーカフェ',
        section: 'build',
      },
      'cafe-interior'
    );
    expect(tableProps).toEqual([]);

    const cafeEntranceProps = buildAutoScenePropsForShot(
      {
        id: 'shot-cafe-entrance',
        shortTitle: 'カフェへ入る',
        text: '',
        orientation: 'architecture-space',
        stageType: 'street',
        spotName: 'ロースタリーカフェ',
        section: 'intro',
      },
      'cafe-entrance'
    );
    expect(cafeEntranceProps.some((p) => p.propId === 'cafe-table')).toBe(true);
  });
});
