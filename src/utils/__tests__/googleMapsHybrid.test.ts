import { describe, expect, it } from 'vitest';
import {
  buildStaticRoadmapUrl,
  buildStreetViewImageUrl,
  computeStaticMapExtentMeters,
  focalLengthToStreetViewFov,
  focalLengthToStreetViewZoom,
  offsetLatLngByBearing,
} from '../googleMapsHybrid';

describe('googleMapsHybrid', () => {
  it('maps focal length to reasonable Street View horizontal FOV bounds', () => {
    expect(focalLengthToStreetViewFov('16mm')).toBeGreaterThan(90);
    expect(focalLengthToStreetViewFov('24mm')).toBeGreaterThan(65);
    expect(focalLengthToStreetViewFov('35mm')).toBeGreaterThan(45);
    expect(focalLengthToStreetViewFov('85mm')).toBeLessThanOrEqual(30);
    expect(focalLengthToStreetViewFov('35mm', 200)).toBe(20);
  });

  it('builds Street View Static API URL cleanly and returns null when API key is empty', () => {
    expect(
      buildStreetViewImageUrl({
        lat: 36.3575,
        lng: 138.6358,
        headingDeg: 225,
        aspectRatio: '16:9',
        apiKey: '',
      })
    ).toBeNull();

    const wideUrl = buildStreetViewImageUrl({
      lat: 36.3575,
      lng: 138.6358,
      headingDeg: -45,
      fovDeg: 74,
      aspectRatio: '16:9',
      apiKey: 'TEST_KEY',
    });
    expect(wideUrl).not.toBeNull();
    expect(wideUrl).toContain('size=640x360');
    expect(wideUrl).toContain('heading=315');
    expect(wideUrl).toContain('fov=74');
    expect(wideUrl).toContain('key=TEST_KEY');

    const portraitUrl = buildStreetViewImageUrl({
      lat: 35.3192,
      lng: 139.5467,
      headingDeg: 90,
      aspectRatio: '9:16',
      apiKey: 'TEST_KEY',
    });
    expect(portraitUrl).toContain('size=360x640');
    expect(portraitUrl).toContain('heading=90');
  });

  it('increases Street View zoom monotonically with focal length and offsets lat/lng by bearing', () => {
    const z16 = focalLengthToStreetViewZoom('16mm');
    const z24 = focalLengthToStreetViewZoom('24mm');
    const z35 = focalLengthToStreetViewZoom('35mm');
    const z50 = focalLengthToStreetViewZoom('50mm');
    const z85 = focalLengthToStreetViewZoom('85mm');
    expect(z16).toBeLessThan(z24);
    expect(z24).toBeLessThan(z35);
    expect(z35).toBeLessThan(z50);
    expect(z50).toBeLessThan(z85);

    const originLat = 35.6595;
    const originLng = 139.7004;
    const north = offsetLatLngByBearing(originLat, originLng, 0, 50);
    expect(north.lat).toBeGreaterThan(originLat);
    expect(north.lng).toBeCloseTo(originLng, 6);

    const east = offsetLatLngByBearing(originLat, originLng, 90, 50);
    expect(east.lat).toBeCloseTo(originLat, 6);
    expect(east.lng).toBeGreaterThan(originLng);
  });

  it('builds Static Maps roadmap URL and computes real-world meter extent accurately', () => {
    expect(
      buildStaticRoadmapUrl({
        lat: 36.3582,
        lng: 138.5891,
        zoom: 18,
        apiKey: '',
      })
    ).toBeNull();

    const url = buildStaticRoadmapUrl({
      lat: 36.3582,
      lng: 138.5891,
      zoom: 18,
      sizePx: 640,
      scale: 2,
      apiKey: 'TEST_KEY',
    });
    expect(url).not.toBeNull();
    expect(url).toContain('maptype=roadmap');
    expect(url).toContain('size=640x640');
    expect(url).toContain('zoom=18');
    expect(url).toContain('scale=2');
    expect(url).toContain('key=TEST_KEY');

    const extentM = computeStaticMapExtentMeters(36.3582, 18, 640);
    expect(extentM).toBeGreaterThan(290);
    expect(extentM).toBeLessThan(330);
  });
});
