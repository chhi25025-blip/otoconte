import { describe, expect, it } from 'vitest';
import {
  azimuthDegToCardinal,
  buildSolarShootingHint,
  computeRelativeSunFor3D,
  inferSpotCoordinates,
  resolveEffectiveSolarTime,
} from '../solarCompass';
import { analyzeSolarLighting } from '../tabitomo';

describe('solarCompass', () => {
  it('infers regional coordinates and prefers explicit spot lat/lng when provided', () => {
    const karuizawa = inferSpotCoordinates('軽井沢高原教会', 'クリスマス旅行');
    expect(karuizawa.areaLabel).toBe('軽井沢');
    expect(karuizawa.lat).toBeCloseTo(36.3575, 3);

    const kamakura = inferSpotCoordinates('長谷寺', '鎌倉日帰りVlog');
    expect(kamakura.areaLabel).toBe('鎌倉・湘南');

    const explicit = inferSpotCoordinates('特設展望台', '旅行', [
      {
        id: 's1',
        name: '特設展望台',
        category: '観光',
        arrivalTime: '15:00',
        stayMinutes: 60,
        day: 1,
        weight: 'main',
        lat: 35.1234,
        lng: 138.9876,
      },
    ]);
    expect(explicit.lat).toBeCloseTo(35.1234, 4);
    expect(explicit.lng).toBeCloseTo(138.9876, 4);
    expect(explicit.areaLabel).toBe('特設展望台');
  });

  it('resolves solar time string from spotTime or activeTimeOfDay', () => {
    expect(resolveEffectiveSolarTime('15:30', 'day')).toBe('15:30');
    expect(resolveEffectiveSolarTime(undefined, 'morning')).toBe('07:30');
    expect(resolveEffectiveSolarTime(undefined, 'sunset')).toBe('16:15');
    expect(resolveEffectiveSolarTime(undefined, 'night')).toBe('19:30');
    expect(resolveEffectiveSolarTime(undefined, 'day')).toBe('12:30');
  });

  it('places relative 3D sun behind subject for backlight (relDeg=0) and behind camera for frontlight (relDeg=180)', () => {
    const solar = analyzeSolarLighting('2026-12-23', '15:30', 36.3575, 138.6358);
    expect(solar.altitudeDeg).toBeGreaterThan(0);
    expect(solar.altitudeDeg).toBeLessThan(15);
    expect(['南西', '西']).toContain(azimuthDegToCardinal(solar.azimuthDeg));

    const backlightSun = computeRelativeSunFor3D(solar, solar.azimuthDeg);
    expect(backlightSun.relDeg).toBeCloseTo(0, 5);
    expect(backlightSun.keyPos[0]).toBeCloseTo(0, 5);
    expect(backlightSun.keyPos[2]).toBeLessThan(0);

    const frontlightSun = computeRelativeSunFor3D(
      solar,
      (solar.azimuthDeg + 180) % 360
    );
    expect(frontlightSun.relDeg).toBeCloseTo(180, 5);
    expect(frontlightSun.keyPos[0]).toBeCloseTo(0, 5);
    expect(frontlightSun.keyPos[2]).toBeGreaterThan(0);

    const rightSideSun = computeRelativeSunFor3D(
      solar,
      (solar.azimuthDeg - 90 + 360) % 360
    );
    expect(rightSideSun.keyPos[0]).toBeGreaterThan(0);
    expect(rightSideSun.keyPos[2]).toBeCloseTo(0, 5);

    const leftSideSun = computeRelativeSunFor3D(
      solar,
      (solar.azimuthDeg + 90) % 360
    );
    expect(leftSideSun.keyPos[0]).toBeLessThan(0);
    expect(leftSideSun.keyPos[2]).toBeCloseTo(0, 5);
  });

  it('warns when chosen facing azimuth flips a planned backlight shot into frontlight', () => {
    // 12/23 15:30 軽井沢：太陽は南西（225°前後）
    // 北東(45°)向きに撮ると順光になるため、逆光狙いなら不一致アラートが出る
    const mismatchHint = buildSolarShootingHint({
      dateStr: '2026-12-23',
      timeStr: '15:30',
      lat: 36.3575,
      lng: 138.6358,
      areaLabel: '軽井沢',
      facingAzimuthDeg: 45,
      lightingNote: '逆光シルエットで輪郭を浮かび上がらせる',
    });
    expect(mismatchHint.isMismatch).toBe(true);
    expect(mismatchHint.relation.kind).toBe('frontlight');
    expect(mismatchHint.advice).toContain('順光');

    // 南西(225°)向きなら逆光と一致する
    const matchedHint = buildSolarShootingHint({
      dateStr: '2026-12-23',
      timeStr: '15:30',
      lat: 36.3575,
      lng: 138.6358,
      areaLabel: '軽井沢',
      facingAzimuthDeg: 225,
      lightingNote: '逆光シルエットで輪郭を浮かび上がらせる',
    });
    expect(matchedHint.isMismatch).toBe(false);
    expect(matchedHint.relation.kind).toBe('backlight');
  });
});
