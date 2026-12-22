import { describe, expect, it } from 'vitest';
import {
  OsmTerrainGrid,
  decodeGsiDemPixel,
  getTerrainElevationSpanM,
  sampleTerrainHeight,
  smoothTerrainHeights,
  worldXZToOsmEastNorth,
} from '../gsiTerrain';

describe('gsiTerrain', () => {
  it('decodes GSI DEM PNG RGB pixels accurately including negative and NODATA', () => {
    // 0m
    expect(decodeGsiDemPixel(0, 0, 0)).toBeCloseTo(0, 4);
    // 100.00m -> 10000 -> 0x002710
    expect(decodeGsiDemPixel(0, 0x27, 0x10)).toBeCloseTo(100, 2);
    // NODATA (128, 0, 0) -> 2^23
    expect(decodeGsiDemPixel(128, 0, 0)).toBeNull();
    // -1.00m -> 2^24 - 100 = 16777116 = 0xFFFF9C
    expect(decodeGsiDemPixel(255, 255, 156)).toBeCloseTo(-1, 2);
  });

  it('smooths abrupt elevation steps into a continuous slope', () => {
    const gridSize = 5;
    const raw = new Array<number>(gridSize * gridSize).fill(0);
    // 右半分だけ急に +10m の段差
    for (let r = 0; r < gridSize; r++) {
      for (let c = 3; c < gridSize; c++) {
        raw[r * gridSize + c] = 10;
      }
    }

    const smoothed = smoothTerrainHeights(raw, gridSize, 2);
    const rowMid = 2 * gridSize;
    // 段差境界が中間値で滑らかにつながっていること
    expect(smoothed[rowMid + 2]).toBeGreaterThan(0.5);
    expect(smoothed[rowMid + 2]).toBeLessThan(9.5);
    expect(smoothed[rowMid + 1]).toBeLessThan(smoothed[rowMid + 2]);
    expect(smoothed[rowMid + 2]).toBeLessThan(smoothed[rowMid + 3]);
  });

  it('interpolates terrain heights bilinearly and normalizes originShiftM to zero', () => {
    const gridSize = 3;
    const halfExtentM = 10;
    // 東方向(+col)へ 10m あたり +10m 上がる単純斜面
    const heightsM = [
      -10, 0, 10,
      -10, 0, 10,
      -10, 0, 10,
    ];
    const terrain: OsmTerrainGrid = {
      gridSize,
      halfExtentM,
      centerElevationM: 20,
      heightsM,
      source: 'gsi-dem5a',
    };

    expect(sampleTerrainHeight(terrain, 0, 0, [0, 0])).toBeCloseTo(0, 4);
    expect(sampleTerrainHeight(terrain, 5, 0, [0, 0])).toBeCloseTo(5, 4);
    expect(sampleTerrainHeight(terrain, -5, 0, [0, 0])).toBeCloseTo(-5, 4);

    // 原点を東へ +5m ずらした場合、新原点(0,0)は常に高さ0になり、+5m先(元+10m)は+5m
    expect(sampleTerrainHeight(terrain, 0, 0, [5, 0])).toBeCloseTo(0, 4);
    expect(sampleTerrainHeight(terrain, 5, 0, [5, 0])).toBeCloseTo(5, 4);
    expect(getTerrainElevationSpanM(terrain)).toBeCloseTo(20, 1);
  });

  it('inverts osmMapGroup Y rotation accurately in worldXZToOsmEastNorth', () => {
    const [e0, n0] = worldXZToOsmEastNorth(10, -5, 0);
    expect(e0).toBeCloseTo(10, 4);
    expect(n0).toBeCloseTo(5, 4);

    // 90°回転時の逆変換
    const [e90, n90] = worldXZToOsmEastNorth(0, 10, 90);
    expect(e90).toBeCloseTo(-10, 4);
    expect(n90).toBeCloseTo(0, 4);

    // 180°回転時の逆変換
    const [e180, n180] = worldXZToOsmEastNorth(10, -5, 180);
    expect(e180).toBeCloseTo(-10, 4);
    expect(n180).toBeCloseTo(-5, 4);

    // 270°回転時の逆変換
    const [e270, n270] = worldXZToOsmEastNorth(0, 10, 270);
    expect(e270).toBeCloseTo(10, 4);
    expect(n270).toBeCloseTo(0, 4);
  });
});
