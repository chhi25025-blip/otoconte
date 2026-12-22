import { AspectRatio, FocalLengthOption } from '../types';
import { normalizeAzimuthDeg } from './solarCompass';

export interface GeocodedSpotCoords {
  lat: number;
  lng: number;
  displayName: string;
  source: 'google' | 'nominatim' | 'explicit';
}

const geocodeCache = new Map<string, GeocodedSpotCoords>();

export function getGoogleMapsApiKey(): string {
  return (import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();
}

export function focalLengthToStreetViewFov(
  focalLength?: FocalLengthOption,
  customFocalMm?: number
): number {
  const mm =
    typeof customFocalMm === 'number' && Number.isFinite(customFocalMm)
      ? customFocalMm
      : focalLength === '16mm'
        ? 16
        : focalLength === '24mm'
          ? 24
          : focalLength === '50mm'
            ? 50
            : focalLength === '85mm'
              ? 85
              : 35;

  // APS-C〜35mm換算の中間的な水平FOVをStreet View有効範囲(20〜105°)に丸める
  const rawFov = Math.round(
    2 * (Math.atan(36 / (2 * Math.max(12, mm))) * (180 / Math.PI))
  );
  return Math.max(20, Math.min(105, rawFov));
}

export function focalLengthToStreetViewZoom(
  focalLength?: FocalLengthOption,
  customFocalMm?: number
): number {
  const fov = focalLengthToStreetViewFov(focalLength, customFocalMm);
  // Google Street View Panorama zoom: fov ≈ 180 / 2^zoom
  const rawZoom = Math.log2(180 / fov);
  return Number(Math.max(0.2, Math.min(3.2, rawZoom)).toFixed(2));
}

export function offsetLatLngByBearing(
  lat: number,
  lng: number,
  bearingDeg: number,
  distanceM: number
): GoogleLatLngLiteral {
  const rad = (normalizeAzimuthDeg(bearingDeg) * Math.PI) / 180;
  const dNorth = Math.cos(rad) * distanceM;
  const dEast = Math.sin(rad) * distanceM;
  const metersPerDegLat = 111320;
  const metersPerDegLng =
    111320 * Math.max(0.2, Math.cos((lat * Math.PI) / 180));
  return {
    lat: lat + dNorth / metersPerDegLat,
    lng: lng + dEast / metersPerDegLng,
  };
}

export function buildStreetViewImageUrl(params: {
  lat: number;
  lng: number;
  headingDeg: number;
  pitchDeg?: number;
  fovDeg?: number;
  aspectRatio: AspectRatio;
  apiKey?: string;
}): string | null {
  const key = (params.apiKey ?? getGoogleMapsApiKey()).trim();
  if (!key) return null;

  const heading = Math.round(normalizeAzimuthDeg(params.headingDeg));
  const pitch = Math.round(
    Math.max(-45, Math.min(45, params.pitchDeg ?? 4))
  );
  const fov = Math.round(Math.max(20, Math.min(105, params.fovDeg ?? 60)));
  const size = params.aspectRatio === '16:9' ? '640x360' : '360x640';

  const query = new URLSearchParams({
    size,
    location: `${params.lat.toFixed(6)},${params.lng.toFixed(6)}`,
    heading: String(heading),
    pitch: String(pitch),
    fov: String(fov),
    radius: '120',
    return_error_code: 'true',
    key,
  });
  return `https://maps.googleapis.com/maps/api/streetview?${query.toString()}`;
}

export function computeStaticMapExtentMeters(
  lat: number,
  zoom = 18,
  sizePx = 640
): number {
  const metersPerPixel =
    (156543.03392 * Math.cos((lat * Math.PI) / 180)) / Math.pow(2, zoom);
  return metersPerPixel * sizePx;
}

export function buildStaticRoadmapUrl(params: {
  lat: number;
  lng: number;
  zoom?: number;
  sizePx?: number;
  scale?: 1 | 2;
  apiKey?: string;
}): string | null {
  const key = (params.apiKey ?? getGoogleMapsApiKey()).trim();
  if (!key) return null;

  const zoom = Math.max(15, Math.min(20, Math.round(params.zoom ?? 18)));
  const sizePx = Math.max(256, Math.min(640, Math.round(params.sizePx ?? 640)));
  const scale = params.scale ?? 2;

  const query = new URLSearchParams({
    center: `${params.lat.toFixed(6)},${params.lng.toFixed(6)}`,
    zoom: String(zoom),
    size: `${sizePx}x${sizePx}`,
    scale: String(scale),
    maptype: 'roadmap',
    language: 'ja',
    region: 'JP',
    key,
  });
  return `https://maps.googleapis.com/maps/api/staticmap?${query.toString()}`;
}

export interface GoogleLatLngLiteral {
  lat: number;
  lng: number;
}

export interface GoogleLatLngInstance {
  lat: () => number;
  lng: () => number;
}

export interface GoogleMapsEventListener {
  remove: () => void;
}

export interface GoogleMapInstance {
  setCenter: (loc: GoogleLatLngLiteral) => void;
  setMapTypeId: (typeId: string) => void;
  setStreetView: (panorama: GoogleStreetViewPanoramaInstance | null) => void;
  addListener: (
    eventName: string,
    handler: (ev?: { latLng?: GoogleLatLngInstance | null }) => void
  ) => GoogleMapsEventListener;
}

export interface GoogleMarkerInstance {
  setPosition: (loc: GoogleLatLngLiteral) => void;
  getPosition: () => GoogleLatLngInstance | null | undefined;
  addListener: (
    eventName: string,
    handler: () => void
  ) => GoogleMapsEventListener;
}

export interface GoogleStreetViewPanoramaInstance {
  setPosition: (loc: GoogleLatLngLiteral) => void;
  setPov: (pov: { heading: number; pitch: number }) => void;
  setZoom: (zoom: number) => void;
  getPosition: () => GoogleLatLngInstance | null | undefined;
  getPov: () => { heading: number; pitch: number };
  setVisible: (visible: boolean) => void;
  addListener: (
    eventName: string,
    handler: () => void
  ) => GoogleMapsEventListener;
}

export interface GooglePolylineInstance {
  setPath: (path: GoogleLatLngLiteral[]) => void;
  setMap: (map: GoogleMapInstance | null) => void;
}

export interface GoogleStreetViewServiceInstance {
  getPanorama: (
    request: {
      location: GoogleLatLngLiteral;
      radius?: number;
      preference?: string;
    },
    callback: (
      data: { location?: { latLng?: GoogleLatLngInstance | null } } | null,
      status: string
    ) => void
  ) => void;
}

interface GoogleGeocoderResult {
  geometry?: {
    location?: GoogleLatLngInstance;
  };
}

export interface GoogleMapsGlobal {
  maps?: {
    Geocoder?: new () => {
      geocode: (
        request: { address: string; region?: string },
        callback: (
          results: GoogleGeocoderResult[] | null,
          status: string
        ) => void
      ) => void;
    };
    Map?: new (
      el: HTMLElement,
      options: {
        center: GoogleLatLngLiteral;
        zoom: number;
        mapTypeId?: string;
        streetViewControl?: boolean;
        mapTypeControl?: boolean;
        fullscreenControl?: boolean;
      }
    ) => GoogleMapInstance;
    Marker?: new (options: {
      map: GoogleMapInstance;
      position: GoogleLatLngLiteral;
      draggable?: boolean;
      title?: string;
    }) => GoogleMarkerInstance;
    StreetViewPanorama?: new (
      el: HTMLElement,
      options: {
        position?: GoogleLatLngLiteral;
        pov?: { heading: number; pitch: number };
        zoom?: number;
        addressControl?: boolean;
        fullscreenControl?: boolean;
      }
    ) => GoogleStreetViewPanoramaInstance;
    StreetViewService?: new () => GoogleStreetViewServiceInstance;
    Polyline?: new (options: {
      map: GoogleMapInstance;
      path: GoogleLatLngLiteral[];
      strokeColor?: string;
      strokeOpacity?: number;
      strokeWeight?: number;
      clickable?: boolean;
    }) => GooglePolylineInstance;
    event?: {
      removeListener: (listener: GoogleMapsEventListener) => void;
    };
  };
}

let googleMapsLoaderPromise: Promise<GoogleMapsGlobal | null> | null = null;

export function loadGoogleMapsJsApi(
  apiKey: string
): Promise<GoogleMapsGlobal | null> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(null);
  }
  const win = window as unknown as { google?: GoogleMapsGlobal };
  if (win.google?.maps?.Geocoder && win.google?.maps?.Map) {
    return Promise.resolve(win.google);
  }
  if (googleMapsLoaderPromise) {
    return googleMapsLoaderPromise;
  }

  googleMapsLoaderPromise = new Promise((resolve) => {
    const script = document.createElement('script');
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(
      apiKey
    )}&language=ja&region=JP`;
    script.async = true;
    script.defer = true;
    const timer = window.setTimeout(() => resolve(null), 8000);
    script.onload = () => {
      window.clearTimeout(timer);
      resolve(win.google?.maps?.Geocoder ? win.google : null);
    };
    script.onerror = () => {
      window.clearTimeout(timer);
      googleMapsLoaderPromise = null;
      resolve(null);
    };
    document.head.appendChild(script);
  });

  return googleMapsLoaderPromise;
}

async function geocodeWithGoogleMapsJs(
  address: string,
  apiKey: string
): Promise<{ lat: number; lng: number } | null> {
  const g = await loadGoogleMapsJsApi(apiKey);
  const GeocoderCtor = g?.maps?.Geocoder;
  if (!GeocoderCtor) return null;

  return new Promise((resolve) => {
    try {
      const geocoder = new GeocoderCtor();
      geocoder.geocode({ address, region: 'JP' }, (results, status) => {
        const loc = results?.[0]?.geometry?.location;
        if (status === 'OK' && loc) {
          resolve({ lat: loc.lat(), lng: loc.lng() });
        } else {
          resolve(null);
        }
      });
    } catch {
      resolve(null);
    }
  });
}

async function fetchJsonTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
  }
}

export async function geocodeSpotHybrid(
  query: string,
  explicitLatLng?: { lat: number; lng: number }
): Promise<{ coords: GeocodedSpotCoords | null; error?: string }> {
  const trimmed = query.trim();
  if (explicitLatLng) {
    return {
      coords: {
        lat: explicitLatLng.lat,
        lng: explicitLatLng.lng,
        displayName: trimmed || '指定地点',
        source: 'explicit',
      },
    };
  }

  if (!trimmed) {
    return { coords: null, error: 'スポット名を入力してください。' };
  }

  const cacheKey = trimmed.toLowerCase();
  const cached = geocodeCache.get(cacheKey);
  if (cached) {
    return { coords: cached };
  }

  const apiKey = getGoogleMapsApiKey();
  if (apiKey) {
    try {
      // ウェブサイト(HTTPリファラー)制限付きキーでも動作する Maps JavaScript API の Geocoder を使用
      const jsLoc = await geocodeWithGoogleMapsJs(trimmed, apiKey);
      if (jsLoc) {
        const resolved: GeocodedSpotCoords = {
          lat: jsLoc.lat,
          lng: jsLoc.lng,
          displayName: trimmed,
          source: 'google',
        };
        geocodeCache.set(cacheKey, resolved);
        return { coords: resolved };
      }
    } catch {
      // Google Geocoding失敗時はNominatimへフォールバック
    }
  }

  try {
    const nomUrl = `https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=jp&q=${encodeURIComponent(
      trimmed
    )}`;
    const nomRes = await fetchJsonTimeout(
      nomUrl,
      { headers: { Accept: 'application/json' } },
      8000
    );
    if (!nomRes.ok) {
      return {
        coords: null,
        error: '場所の座標検索に失敗しました。少し時間をおいてお試しください。',
      };
    }
    const nomData = (await nomRes.json()) as Array<{
      lat: string;
      lon: string;
      display_name?: string;
    }>;
    if (!Array.isArray(nomData) || nomData.length === 0) {
      return {
        coords: null,
        error: `「${trimmed}」の地図位置が見つかりませんでした。地名を含めてお試しください（例: 鎌倉 長谷寺）。`,
      };
    }
    const lat = parseFloat(nomData[0].lat);
    const lng = parseFloat(nomData[0].lon);
    const displayName =
      nomData[0].display_name?.split(',')[0]?.trim() || trimmed;
    const resolved: GeocodedSpotCoords = {
      lat,
      lng,
      displayName,
      source: 'nominatim',
    };
    geocodeCache.set(cacheKey, resolved);
    return { coords: resolved };
  } catch {
    return {
      coords: null,
      error: '地図座標の取得で通信エラーが発生しました。',
    };
  }
}
