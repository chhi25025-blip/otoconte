import { describe, expect, it } from 'vitest';
import {
  OverpassElement,
  buildOsmCacheKey,
  buildOsmMapBackdropGroup,
  latLngToLocalMeters,
  parseOverpassToOsmSnapshot,
  recenterOsmSnapshot,
} from '../osmMapScene';
import { STUDIO_PALETTES } from '../studio3dScene';

describe('osmMapScene', () => {
  it('converts lat/lng offsets into local east/north meters accurately', () => {
    const centerLat = 35.3192;
    const centerLng = 139.5467;
    const [e, n] = latLngToLocalMeters(
      centerLat + 0.0001,
      centerLng + 0.0001,
      centerLat,
      centerLng
    );
    expect(n).toBeGreaterThan(10);
    expect(n).toBeLessThan(12);
    expect(e).toBeGreaterThan(8);
    expect(e).toBeLessThan(11);
  });

  it('parses Overpass buildings, roads, steps, trees and snaps origin out of building interior', () => {
    const centerLat = 35.312;
    const centerLng = 139.533;
    const dLat = 0.00009; // ~10m north
    const dLng = 0.00011; // ~10m east

    // 原点(0,0)を囲む建物ポリゴンと、北側に走る階段道路
    const mockRaw: { elements: OverpassElement[] } = {
      elements: [
        { type: 'node', id: 1, lat: centerLat - dLat, lon: centerLng - dLng },
        { type: 'node', id: 2, lat: centerLat - dLat, lon: centerLng + dLng },
        { type: 'node', id: 3, lat: centerLat + dLat, lon: centerLng + dLng },
        { type: 'node', id: 4, lat: centerLat + dLat, lon: centerLng - dLng },
        { type: 'node', id: 10, lat: centerLat + dLat * 1.5, lon: centerLng - dLng },
        { type: 'node', id: 11, lat: centerLat + dLat * 1.5, lon: centerLng + dLng },
        {
          type: 'node',
          id: 20,
          lat: centerLat + dLat * 2.0,
          lon: centerLng,
          tags: { natural: 'tree' },
        },
        {
          type: 'way',
          id: 100,
          nodes: [1, 2, 3, 4, 1],
          tags: { building: 'temple', 'building:levels': '2' },
        },
        {
          type: 'way',
          id: 200,
          nodes: [10, 11],
          tags: { highway: 'steps' },
        },
      ],
    };

    const snapshot = parseOverpassToOsmSnapshot(mockRaw, {
      query: '長谷寺',
      displayName: '長谷寺',
      lat: centerLat,
      lng: centerLng,
    });

    expect(snapshot.buildings.length).toBe(1);
    expect(snapshot.buildings[0].heightM).toBeCloseTo(6.4, 1);
    expect(snapshot.roads.length).toBe(1);
    expect(snapshot.roads[0].isSteps).toBe(true);
    expect(snapshot.trees.length).toBe(1);
    // 原点が建物内部から北側の道路(10/11)へスナップされたため originShiftM[1] > 0
    expect(snapshot.originShiftM[1]).toBeGreaterThan(10);

    const group = buildOsmMapBackdropGroup(snapshot, STUDIO_PALETTES.light, false);
    expect(group.children.length).toBeGreaterThanOrEqual(4);
  });

  it('parses Overpass out body geom inline geometry directly without node lookup', () => {
    const centerLat = 36.3575;
    const centerLng = 138.6358;
    const mockGeomRaw: { elements: OverpassElement[] } = {
      elements: [
        {
          type: 'way',
          id: 500,
          geometry: [
            { lat: centerLat + 0.0001, lon: centerLng - 0.0001 },
            { lat: centerLat + 0.0001, lon: centerLng + 0.0001 },
            { lat: centerLat + 0.00025, lon: centerLng + 0.0001 },
            { lat: centerLat + 0.00025, lon: centerLng - 0.0001 },
          ],
          tags: { building: 'chapel' },
        },
        {
          type: 'way',
          id: 501,
          geometry: [
            { lat: centerLat - 0.0001, lon: centerLng },
            { lat: centerLat + 0.0001, lon: centerLng },
          ],
          tags: { highway: 'footway' },
        },
      ],
    };

    const snapshot = parseOverpassToOsmSnapshot(mockGeomRaw, {
      query: '軽井沢高原教会',
      displayName: '軽井沢高原教会',
      lat: centerLat,
      lng: centerLng,
    });
    expect(snapshot.buildings.length).toBe(1);
    expect(snapshot.buildings[0].heightM).toBeCloseTo(7.5, 1);
    expect(snapshot.roads.length).toBe(1);
    expect(snapshot.roads[0].widthM).toBe(2.2);
  });

  it('distinguishes OSM cache keys by coordinates and recenters nearby moves without refetching', () => {
    const keyA = buildOsmCacheKey('渋谷', { lat: 35.6595, lng: 139.7004 });
    const keyB = buildOsmCacheKey('渋谷', { lat: 35.6602, lng: 139.7011 });
    expect(keyA).not.toBe(keyB);

    const baseLat = 35.6595;
    const baseLng = 139.7004;
    const snap = parseOverpassToOsmSnapshot(
      {
        elements: [
          {
            type: 'way',
            id: 1,
            geometry: [
              { lat: baseLat, lon: baseLng },
              { lat: baseLat, lon: baseLng + 0.0001 },
              { lat: baseLat + 0.0001, lon: baseLng + 0.0001 },
              { lat: baseLat + 0.0001, lon: baseLng },
            ],
            tags: { building: 'yes' },
          },
        ],
      },
      { query: '渋谷', displayName: '渋谷', lat: baseLat, lng: baseLng }
    );

    // 約11m北へ移動
    const moved = recenterOsmSnapshot(snap, baseLat + 0.0001, baseLng, 35);
    expect(moved.outOfRange).toBe(false);
    expect(moved.snapshot.buildings[0].points[0][1]).toBeLessThan(
      snap.buildings[0].points[0][1] - 9
    );

    // 100m先へのジャンプは範囲外として再取得対象になる
    const farMove = recenterOsmSnapshot(snap, baseLat + 0.001, baseLng, 35);
    expect(farMove.outOfRange).toBe(true);
  });

  it('parses multipolygon relation buildings and filters underground tunnels and crossings', () => {
    const centerLat = 35.6595;
    const centerLng = 139.7004;
    const mockRaw: { elements: OverpassElement[] } = {
      elements: [
        {
          type: 'relation',
          id: 900,
          tags: { building: 'commercial', 'building:levels': '8' },
          members: [
            {
              type: 'way',
              role: 'outer',
              geometry: [
                { lat: centerLat + 0.0001, lon: centerLng + 0.0001 },
                { lat: centerLat + 0.0001, lon: centerLng + 0.0003 },
                { lat: centerLat + 0.0003, lon: centerLng + 0.0003 },
              ],
            },
            {
              type: 'way',
              role: 'outer',
              geometry: [
                { lat: centerLat + 0.0003, lon: centerLng + 0.0003 },
                { lat: centerLat + 0.0003, lon: centerLng + 0.0001 },
                { lat: centerLat + 0.0001, lon: centerLng + 0.0001 },
              ],
            },
          ],
        },
        {
          type: 'way',
          id: 901,
          geometry: [
            { lat: centerLat, lon: centerLng - 0.0001 },
            { lat: centerLat, lon: centerLng + 0.0001 },
          ],
          tags: { highway: 'primary' },
        },
        {
          type: 'way',
          id: 902,
          geometry: [
            { lat: centerLat, lon: centerLng - 0.0001 },
            { lat: centerLat, lon: centerLng + 0.0001 },
          ],
          tags: { highway: 'footway', layer: '-2', tunnel: 'yes' },
        },
        {
          type: 'way',
          id: 903,
          geometry: [
            { lat: centerLat, lon: centerLng - 0.0001 },
            { lat: centerLat, lon: centerLng + 0.0001 },
          ],
          tags: { highway: 'footway', footway: 'crossing' },
        },
      ],
    };

    const snap = parseOverpassToOsmSnapshot(mockRaw, {
      query: '渋谷',
      displayName: '渋谷',
      lat: centerLat,
      lng: centerLng,
    });
    expect(snap.buildings.length).toBe(1);
    expect(snap.buildings[0].heightM).toBeCloseTo(25.6, 1);
    expect(snap.buildings[0].points.length).toBeGreaterThanOrEqual(4);
    expect(snap.roads.length).toBe(1);
    expect(snap.roads[0].id).toBe(901);
    expect(snap.roads[0].widthM).toBe(12.5);

    const commercialSnap = parseOverpassToOsmSnapshot(
      {
        elements: [
          {
            type: 'way',
            id: 950,
            geometry: [
              { lat: centerLat + 0.0001, lon: centerLng + 0.0001 },
              { lat: centerLat + 0.0001, lon: centerLng + 0.0002 },
              { lat: centerLat + 0.0002, lon: centerLng + 0.0002 },
            ],
            tags: { building: 'commercial' },
          },
        ],
      },
      { query: '新宿', displayName: '新宿', lat: centerLat, lng: centerLng }
    );
    expect(commercialSnap.buildings[0].heightM).toBeCloseTo(14.5, 1);

    const group = buildOsmMapBackdropGroup(
      commercialSnap,
      STUDIO_PALETTES.light,
      false
    );
    // 先頭は歩道コンクリート床(CircleGeometry)、次は [屋上, 窓付き側面] のマテリアル配列を持つビルメッシュ
    expect(group.children.length).toBeGreaterThanOrEqual(2);
    const bldgMesh = group.children[1] as { material?: unknown };
    expect(Array.isArray(bldgMesh.material)).toBe(true);
  });

  it('uses OSM width and lanes tags for realistic road widths and generates lane markings', () => {
    const centerLat = 35.6595;
    const centerLng = 139.7004;
    const snap = parseOverpassToOsmSnapshot(
      {
        elements: [
          {
            type: 'way',
            id: 1001,
            geometry: [
              { lat: centerLat, lon: centerLng - 0.0002 },
              { lat: centerLat, lon: centerLng + 0.0002 },
            ],
            tags: { highway: 'primary', width: '16.5', lanes: '4' },
          },
          {
            type: 'way',
            id: 1002,
            geometry: [
              { lat: centerLat + 0.0001, lon: centerLng - 0.0002 },
              { lat: centerLat + 0.0001, lon: centerLng + 0.0002 },
            ],
            tags: { highway: 'secondary', lanes: '4' },
          },
          {
            type: 'way',
            id: 1003,
            geometry: [
              { lat: centerLat + 0.0002, lon: centerLng - 0.0002 },
              { lat: centerLat + 0.0002, lon: centerLng + 0.0002 },
            ],
            tags: { highway: 'primary', oneway: 'yes', lanes: '2' },
          },
          {
            type: 'way',
            id: 1004,
            geometry: [
              { lat: centerLat + 0.0003, lon: centerLng - 0.0002 },
              { lat: centerLat + 0.0003, lon: centerLng + 0.0002 },
            ],
            tags: { highway: 'tertiary' },
          },
        ],
      },
      { query: '渋谷', displayName: '渋谷', lat: centerLat, lng: centerLng }
    );

    const byId = new Map(snap.roads.map((r) => [r.id, r]));
    expect(byId.get(1001)?.widthM).toBe(16.5);
    expect(byId.get(1001)?.lanes).toBe(4);
    expect(byId.get(1002)?.widthM).toBe(13.4);
    expect(byId.get(1002)?.lanes).toBe(4);
    expect(byId.get(1003)?.widthM).toBe(6.7);
    expect(byId.get(1003)?.oneway).toBe(true);
    expect(byId.get(1004)?.widthM).toBe(7.2);

    const group = buildOsmMapBackdropGroup(snap, STUDIO_PALETTES.light, false);
    // 末尾に中央線・破線メッシュを含む車線ライングループが追加される
    const lastChild = group.children[group.children.length - 1];
    expect(lastChild.children.length).toBe(2);
  });

  it('builds smooth terrain ground, skirted buildings, and slope-following road ribbons when terrain is enabled', () => {
    const centerLat = 35.6595;
    const centerLng = 139.7004;
    const snap = parseOverpassToOsmSnapshot(
      {
        elements: [
          {
            type: 'way',
            id: 2001,
            geometry: [
              { lat: centerLat, lon: centerLng + 0.0001 },
              { lat: centerLat, lon: centerLng + 0.0002 },
              { lat: centerLat + 0.0001, lon: centerLng + 0.0002 },
              { lat: centerLat + 0.0001, lon: centerLng + 0.0001 },
            ],
            tags: { building: 'commercial', 'building:levels': '3' },
          },
          {
            type: 'way',
            id: 2002,
            geometry: [
              { lat: centerLat, lon: centerLng - 0.0004 },
              { lat: centerLat, lon: centerLng + 0.0004 },
            ],
            tags: { highway: 'primary', lanes: '4' },
          },
        ],
      },
      { query: '道玄坂', displayName: '道玄坂', lat: centerLat, lng: centerLng }
    );

    const terrainSnap = {
      ...snap,
      terrain: {
        gridSize: 3,
        halfExtentM: 170,
        centerElevationM: 25,
        heightsM: [
          -10, 0, 10,
          -10, 0, 10,
          -10, 0, 10,
        ],
        source: 'gsi-dem5a' as const,
      },
    };

    const group = buildOsmMapBackdropGroup(
      terrainSnap,
      STUDIO_PALETTES.light,
      false,
      { enableTerrain: true }
    );

    // 先頭は高低差付き PlaneGeometry 地面メッシュ
    const groundMesh = group.children[0] as {
      geometry?: { attributes?: { position?: { array: Float32Array; count: number; getY: (i: number) => number } } };
    };
    const pos = groundMesh.geometry?.attributes?.position;
    expect(pos).toBeDefined();
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < (pos?.count ?? 0); i++) {
      const y = pos!.getY(i);
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    expect(maxY - minY).toBeGreaterThan(10);

    // 2番目は基礎スカート付き建物メッシュ (position.y < 0 で斜面に食い込む)
    const bldgMesh = group.children[1] as { position: { y: number } };
    expect(bldgMesh.position.y).toBeLessThan(0);

    // 道路リボンと車線ライングループもエラーなく追加されていること
    expect(group.children.length).toBeGreaterThanOrEqual(4);
    const lastChild = group.children[group.children.length - 1];
    expect(lastChild.children.length).toBeGreaterThanOrEqual(1);
  });

  it('keeps lane markings strictly above concave terrain and enables stronger polygonOffset', () => {
    const centerLat = 35.6595;
    const centerLng = 139.7004;
    const snap = parseOverpassToOsmSnapshot(
      {
        elements: [
          {
            type: 'way',
            id: 3001,
            geometry: [
              { lat: centerLat - 0.0003, lon: centerLng },
              { lat: centerLat + 0.0003, lon: centerLng },
            ],
            tags: { highway: 'primary', lanes: '4' },
          },
        ],
      },
      { query: '渋谷', displayName: '渋谷', lat: centerLat, lng: centerLng }
    );

    // 道路中央(col=1)が左右端(col=0,2)より5m低い凹状地形
    const concaveSnap = {
      ...snap,
      terrain: {
        gridSize: 3,
        halfExtentM: 12,
        centerElevationM: 20,
        heightsM: [
          5, 0, 5,
          5, 0, 5,
          5, 0, 5,
        ],
        source: 'gsi-dem5a' as const,
      },
    };

    const group = buildOsmMapBackdropGroup(
      concaveSnap,
      STUDIO_PALETTES.light,
      false,
      { enableTerrain: true }
    );
    const markingsGroup = group.children[group.children.length - 1];
    expect(markingsGroup.children.length).toBeGreaterThanOrEqual(1);
    const centerLineMesh = markingsGroup.children[0] as {
      renderOrder?: number;
      material?: { polygonOffset?: boolean; polygonOffsetFactor?: number };
      geometry?: { attributes?: { position?: { count: number; getY: (i: number) => number } } };
    };
    expect(centerLineMesh.renderOrder).toBe(2);
    expect(centerLineMesh.material?.polygonOffset).toBe(true);
    expect(centerLineMesh.material?.polygonOffsetFactor).toBe(-3);

    const pos = centerLineMesh.geometry?.attributes?.position;
    expect(pos).toBeDefined();
    for (let i = 0; i < (pos?.count ?? 0); i++) {
      // 凹状地形の道路リボン弦高(~2.5m以上)より車線が上にあること
      expect(pos!.getY(i)).toBeGreaterThan(2.5);
    }

    // recenterOsmSnapshot が 80m 以内を再利用可能と判定すること
    const nearbyMove = recenterOsmSnapshot(
      snap,
      centerLat + 0.0005, // 約55m北
      centerLng,
      80
    );
    expect(nearbyMove.outOfRange).toBe(false);
  });

  it('preserves skyscraper heights (height and building:levels) up to 650m without capping at 38m', () => {
    const centerLat = 35.4549;
    const centerLng = 139.6314;
    const snap = parseOverpassToOsmSnapshot(
      {
        elements: [
          {
            type: 'way',
            id: 4001,
            geometry: [
              { lat: centerLat, lon: centerLng },
              { lat: centerLat, lon: centerLng + 0.0003 },
              { lat: centerLat + 0.0003, lon: centerLng + 0.0003 },
            ],
            tags: { building: 'commercial', height: '296' },
          },
          {
            type: 'way',
            id: 4002,
            geometry: [
              { lat: centerLat + 0.0004, lon: centerLng },
              { lat: centerLat + 0.0004, lon: centerLng + 0.0002 },
              { lat: centerLat + 0.0006, lon: centerLng + 0.0002 },
            ],
            tags: { building: 'office', 'building:levels': '70' },
          },
        ],
      },
      { query: '横浜ランドマークタワー', displayName: '横浜ランドマークタワー', lat: centerLat, lng: centerLng }
    );
    const byId = new Map(snap.buildings.map((b) => [b.id, b]));
    expect(byId.get(4001)?.heightM).toBeCloseTo(296, 1);
    expect(byId.get(4002)?.heightM).toBeCloseTo(224, 1);
  });
});
