import * as THREE from 'three';
import { GeocodedSpotCoords, geocodeSpotHybrid } from './googleMapsHybrid';
import {
  OsmTerrainGrid,
  fetchGsiTerrainGrid,
  sampleTerrainHeight,
} from './gsiTerrain';
import { StudioPalette } from './studio3dScene';

export interface OsmBuilding {
  id: number;
  points: [number, number][]; // [eastM, northM]
  heightM: number;
}

export interface OsmRoad {
  id: number;
  points: [number, number][]; // [eastM, northM]
  widthM: number;
  isSteps: boolean;
  lanes?: number;
  oneway?: boolean;
}

export interface OsmWater {
  id: number;
  points: [number, number][];
}

export interface OsmTree {
  id: number;
  x: number; // eastM
  z: number; // -northM (Three.js Z)
}

export interface OsmMapSnapshot {
  query: string;
  displayName: string;
  lat: number;
  lng: number;
  coordSource?: 'google' | 'nominatim' | 'explicit';
  originShiftM: [number, number];
  buildings: OsmBuilding[];
  roads: OsmRoad[];
  waters: OsmWater[];
  trees: OsmTree[];
  terrain?: OsmTerrainGrid;
  fetchedAt: number;
}

const OSM_CACHE_STORAGE_KEY = 'otoconte_osm_cache_v7';
const memoryCache = new Map<string, OsmMapSnapshot>();

export function latLngToLocalMeters(
  lat: number,
  lng: number,
  centerLat: number,
  centerLng: number
): [number, number] {
  const metersPerDegLat = 111320;
  const metersPerDegLng = 111320 * Math.cos((centerLat * Math.PI) / 180);
  const eastM = (lng - centerLng) * metersPerDegLng;
  const northM = (lat - centerLat) * metersPerDegLat;
  return [eastM, northM];
}

export function pointInPolygon(
  px: number,
  py: number,
  poly: [number, number][]
): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0];
    const yi = poly[i][1];
    const xj = poly[j][0];
    const yj = poly[j][1];
    const intersect =
      yi > py !== yj > py &&
      px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function parseBuildingHeight(tags?: Record<string, string>): number {
  if (!tags) return 10.5;
  if (tags.height) {
    const parsed = parseFloat(tags.height.replace(/[^\d.]/g, ''));
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.max(2.6, Math.min(650, parsed));
    }
  }
  if (tags['building:levels']) {
    const levels = parseFloat(tags['building:levels']);
    if (Number.isFinite(levels) && levels > 0) {
      return Math.max(2.8, Math.min(650, levels * 3.2));
    }
  }
  if (
    tags.building === 'commercial' ||
    tags.building === 'retail' ||
    tags.building === 'office' ||
    tags.building === 'hotel' ||
    tags.building === 'apartments'
  ) {
    return 14.5;
  }
  if (tags.building === 'chapel' || tags.building === 'temple' || tags.building === 'shrine') {
    return 7.5;
  }
  if (tags.building === 'house' || tags.building === 'detached' || tags.building === 'residential') {
    return 6.5;
  }
  return 10.5;
}

function getRoadWidth(tags: Record<string, string>): {
  widthM: number;
  isSteps: boolean;
  lanes?: number;
  oneway?: boolean;
} {
  const highway = tags.highway || '';
  if (highway === 'steps') return { widthM: 2.2, isSteps: true };

  const isFoot =
    highway === 'footway' ||
    highway === 'path' ||
    highway === 'pedestrian' ||
    highway === 'cycleway';
  const oneway =
    tags.oneway === 'yes' || tags.oneway === '1' || tags.oneway === 'true';

  let parsedLanes: number | undefined;
  if (tags.lanes) {
    const v = parseFloat(tags.lanes);
    if (Number.isFinite(v) && v > 0) {
      parsedLanes = Math.max(1, Math.min(10, Math.round(v)));
    }
  } else {
    const fwd = tags['lanes:forward'] ? parseFloat(tags['lanes:forward']) : 0;
    const bwd = tags['lanes:backward'] ? parseFloat(tags['lanes:backward']) : 0;
    const sum = (Number.isFinite(fwd) && fwd > 0 ? fwd : 0) + (Number.isFinite(bwd) && bwd > 0 ? bwd : 0);
    if (sum > 0) {
      parsedLanes = Math.max(1, Math.min(10, Math.round(sum)));
    }
  }

  let parsedWidth: number | undefined;
  const rawWidth = tags['width:carriageway'] || tags.width;
  if (rawWidth) {
    const m = rawWidth.match(/\d+(?:\.\d+)?/);
    if (m) {
      const w = parseFloat(m[0]);
      if (Number.isFinite(w) && w >= 1.5 && w <= 36) {
        parsedWidth = Number(Math.max(1.8, Math.min(28, w)).toFixed(1));
      }
    }
  }

  let widthM: number;
  if (parsedWidth !== undefined) {
    widthM = parsedWidth;
  } else if (!isFoot && parsedLanes !== undefined) {
    widthM = Math.max(3.2, Math.min(26, Number((parsedLanes * 3.35).toFixed(1))));
  } else if (isFoot) {
    widthM = 2.2;
  } else if (highway === 'trunk' || highway === 'primary') {
    widthM = oneway ? 7.5 : 12.5;
  } else if (highway === 'secondary') {
    widthM = oneway ? 6.8 : 10.0;
  } else if (highway === 'tertiary') {
    widthM = oneway ? 5.2 : 7.2;
  } else if (highway === 'residential' || highway === 'unclassified') {
    widthM = 5.0;
  } else {
    widthM = 4.2;
  }

  const resolvedLanes = !isFoot
    ? parsedLanes !== undefined
      ? parsedLanes
      : widthM >= 6.0
        ? Math.max(2, Math.round(widthM / 3.3))
        : undefined
    : undefined;

  return {
    widthM,
    isSteps: false,
    ...(resolvedLanes !== undefined ? { lanes: resolvedLanes } : {}),
    ...(oneway ? { oneway: true } : {}),
  };
}

function isUndergroundOrNoise(
  tags: Record<string, string> | undefined,
  kind: 'building' | 'road' | 'water'
): boolean {
  if (!tags) return true;
  if (
    tags.tunnel === 'yes' ||
    tags.indoor === 'yes' ||
    tags.location === 'underground'
  ) {
    return true;
  }
  if (tags.layer !== undefined) {
    const layer = Number(tags.layer);
    if (Number.isFinite(layer) && layer < 0) return true;
  }
  if (kind === 'road') {
    if (tags.footway === 'crossing' || tags.footway === 'sidewalk') {
      return true;
    }
    if (tags.highway === 'corridor' || tags.highway === 'elevator') {
      return true;
    }
  }
  return false;
}

function stitchOuterWaysToRings(
  segments: [number, number][][]
): [number, number][][] {
  const rings: [number, number][][] = [];
  const open: [number, number][][] = [];
  const isClose = (a: [number, number], b: [number, number], tol = 0.5) =>
    Math.hypot(a[0] - b[0], a[1] - b[1]) <= tol;

  for (const seg of segments) {
    if (seg.length < 2) continue;
    if (seg.length >= 3 && isClose(seg[0], seg[seg.length - 1], 0.25)) {
      rings.push(seg);
    } else {
      open.push(seg);
    }
  }

  while (open.length > 0) {
    const current = open.shift()!.slice();
    let changed = true;
    while (changed && !isClose(current[0], current[current.length - 1], 0.5)) {
      changed = false;
      const tail = current[current.length - 1];
      for (let i = 0; i < open.length; i++) {
        const cand = open[i];
        if (isClose(tail, cand[0], 0.5)) {
          current.push(...cand.slice(1));
          open.splice(i, 1);
          changed = true;
          break;
        }
        if (isClose(tail, cand[cand.length - 1], 0.5)) {
          current.push(...cand.slice(0, -1).reverse());
          open.splice(i, 1);
          changed = true;
          break;
        }
      }
    }
    if (current.length >= 3) {
      rings.push(current);
    }
  }

  return rings;
}

export interface OverpassRelationMember {
  type: string;
  ref?: number;
  role?: string;
  geometry?: Array<{ lat: number; lon: number }>;
}

export interface OverpassElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  nodes?: number[];
  geometry?: Array<{ lat: number; lon: number }>;
  members?: OverpassRelationMember[];
  tags?: Record<string, string>;
}

export function parseOverpassToOsmSnapshot(
  rawJson: { elements?: OverpassElement[] },
  meta: {
    query: string;
    displayName: string;
    lat: number;
    lng: number;
  }
): OsmMapSnapshot {
  const elements = Array.isArray(rawJson?.elements) ? rawJson.elements : [];
  const nodeMap = new Map<number, [number, number]>();
  const treesRaw: { id: number; eastM: number; northM: number }[] = [];

  for (const el of elements) {
    if (
      el.type === 'node' &&
      typeof el.lat === 'number' &&
      typeof el.lon === 'number'
    ) {
      const [eastM, northM] = latLngToLocalMeters(
        el.lat,
        el.lon,
        meta.lat,
        meta.lng
      );
      nodeMap.set(el.id, [eastM, northM]);
      if (el.tags?.natural === 'tree' && Math.hypot(eastM, northM) <= 120) {
        treesRaw.push({ id: el.id, eastM, northM });
      }
    }
  }

  const buildingCandidates: { item: OsmBuilding; minDist: number }[] = [];
  const roadCandidates: { item: OsmRoad; minDist: number }[] = [];
  const waters: OsmWater[] = [];

  for (const el of elements) {
    if (!el.tags) continue;

    // 複合大型商業ビル（QFRONT・駅ビル等）の relation(multipolygon) 対応
    if (el.type === 'relation' && el.tags.building && Array.isArray(el.members)) {
      if (isUndergroundOrNoise(el.tags, 'building')) continue;
      const outerSegs: [number, number][][] = [];
      for (const m of el.members) {
        if (m.type !== 'way') continue;
        if (m.role && m.role !== 'outer') continue;
        if (!Array.isArray(m.geometry) || m.geometry.length < 2) continue;
        const pts: [number, number][] = [];
        for (const g of m.geometry) {
          if (typeof g.lat === 'number' && typeof g.lon === 'number') {
            pts.push(latLngToLocalMeters(g.lat, g.lon, meta.lat, meta.lng));
          }
        }
        if (pts.length >= 2) outerSegs.push(pts);
      }
      const rings = stitchOuterWaysToRings(outerSegs);
      rings.forEach((ring, rIdx) => {
        const minDist = ring.reduce(
          (acc, p) => Math.min(acc, Math.hypot(p[0], p[1])),
          Infinity
        );
        if (minDist <= 160) {
          buildingCandidates.push({
            item: {
              id: el.id * 10 + rIdx,
              points: ring,
              heightM: parseBuildingHeight(el.tags),
            },
            minDist,
          });
        }
      });
      continue;
    }

    if (el.type !== 'way') continue;
    const pts: [number, number][] = [];
    if (Array.isArray(el.geometry) && el.geometry.length >= 2) {
      for (const g of el.geometry) {
        if (typeof g.lat === 'number' && typeof g.lon === 'number') {
          pts.push(latLngToLocalMeters(g.lat, g.lon, meta.lat, meta.lng));
        }
      }
    } else if (Array.isArray(el.nodes)) {
      for (const nid of el.nodes) {
        const coord = nodeMap.get(nid);
        if (coord) pts.push([coord[0], coord[1]]);
      }
    }
    if (pts.length < 2) continue;

    // 中心からの最短点が 160m 超なら除外
    const minDist = pts.reduce(
      (acc, p) => Math.min(acc, Math.hypot(p[0], p[1])),
      Infinity
    );
    if (minDist > 160) continue;

    if (el.tags.building && pts.length >= 3) {
      if (isUndergroundOrNoise(el.tags, 'building')) continue;
      buildingCandidates.push({
        item: {
          id: el.id,
          points: pts,
          heightM: parseBuildingHeight(el.tags),
        },
        minDist,
      });
    } else if (el.tags.highway) {
      if (isUndergroundOrNoise(el.tags, 'road')) continue;
      const { widthM, isSteps, lanes, oneway } = getRoadWidth(el.tags);
      roadCandidates.push({
        item: {
          id: el.id,
          points: pts,
          widthM,
          isSteps,
          ...(lanes !== undefined ? { lanes } : {}),
          ...(oneway ? { oneway: true } : {}),
        },
        minDist,
      });
    } else if (
      (el.tags.waterway || el.tags.natural === 'water') &&
      waters.length < 15
    ) {
      if (isUndergroundOrNoise(el.tags, 'water')) continue;
      waters.push({
        id: el.id,
        points: pts,
      });
    }
  }

  // 中心に近い順でソートして、特定方角のビル欠けを防ぐ
  const buildings = buildingCandidates
    .sort((a, b) => a.minDist - b.minDist)
    .slice(0, 180)
    .map((c) => c.item);
  const roads = roadCandidates
    .sort((a, b) => a.minDist - b.minDist)
    .slice(0, 90)
    .map((c) => c.item);

  // 原点(0,0)が建物ポリゴンの内部にある場合、最寄りの道路点へ原点をスナップする
  let shiftEast = 0;
  let shiftNorth = 0;
  const insideAnyBuilding = buildings.some((b) =>
    pointInPolygon(0, 0, b.points)
  );
  if (insideAnyBuilding && roads.length > 0) {
    let bestPt: [number, number] | null = null;
    let bestDist = 28;
    for (const road of roads) {
      for (const p of road.points) {
        const d = Math.hypot(p[0], p[1]);
        if (d < bestDist) {
          const inBuilding = buildings.some((b) =>
            pointInPolygon(p[0], p[1], b.points)
          );
          if (!inBuilding) {
            bestDist = d;
            bestPt = p;
          }
        }
      }
    }
    if (bestPt) {
      shiftEast = bestPt[0];
      shiftNorth = bestPt[1];
    }
  }

  const shiftedBuildings: OsmBuilding[] = buildings.map((b) => ({
    ...b,
    points: b.points.map(([e, n]) => [
      Number((e - shiftEast).toFixed(2)),
      Number((n - shiftNorth).toFixed(2)),
    ]),
  }));
  const shiftedRoads: OsmRoad[] = roads.map((r) => ({
    ...r,
    points: r.points.map(([e, n]) => [
      Number((e - shiftEast).toFixed(2)),
      Number((n - shiftNorth).toFixed(2)),
    ]),
  }));
  const shiftedWaters: OsmWater[] = waters.map((w) => ({
    ...w,
    points: w.points.map(([e, n]) => [
      Number((e - shiftEast).toFixed(2)),
      Number((n - shiftNorth).toFixed(2)),
    ]),
  }));
  const shiftedTrees: OsmTree[] = treesRaw.slice(0, 90).map((t) => ({
    id: t.id,
    x: Number((t.eastM - shiftEast).toFixed(2)),
    z: Number((-(t.northM - shiftNorth)).toFixed(2)),
  }));

  return {
    query: meta.query,
    displayName: meta.displayName,
    lat: meta.lat,
    lng: meta.lng,
    originShiftM: [
      Number(shiftEast.toFixed(2)),
      Number(shiftNorth.toFixed(2)),
    ],
    buildings: shiftedBuildings,
    roads: shiftedRoads,
    waters: shiftedWaters,
    trees: shiftedTrees,
    fetchedAt: Date.now(),
  };
}

function loadStorageCache(): Record<string, OsmMapSnapshot> {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(OSM_CACHE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveToStorageCache(key: string, snap: OsmMapSnapshot): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const cache = loadStorageCache();
    cache[key] = snap;
    const entries = Object.entries(cache)
      .sort((a, b) => (b[1].fetchedAt || 0) - (a[1].fetchedAt || 0))
      .slice(0, 14);
    localStorage.setItem(
      OSM_CACHE_STORAGE_KEY,
      JSON.stringify(Object.fromEntries(entries))
    );
  } catch {
    // localStorage上限超過時は無視
  }
}

export function buildOsmCacheKey(
  query: string,
  explicitLatLng?: { lat: number; lng: number }
): string {
  const q = query.trim().toLowerCase();
  if (explicitLatLng) {
    const latKey = explicitLatLng.lat.toFixed(4);
    const lngKey = explicitLatLng.lng.toFixed(4);
    return q ? `${q}@${latKey},${lngKey}` : `${latKey},${lngKey}`;
  }
  return q;
}

export function getCachedOsmSnapshot(
  query: string,
  explicitLatLng?: { lat: number; lng: number }
): OsmMapSnapshot | null {
  const key = buildOsmCacheKey(query, explicitLatLng);
  if (!key) return null;
  const mem = memoryCache.get(key);
  if (mem) return mem;
  const disk = loadStorageCache()[key];
  if (disk) {
    memoryCache.set(key, disk);
    return disk;
  }
  return null;
}

export function findNearbyCachedOsmSnapshot(
  lat: number,
  lng: number,
  maxRadiusM = 80
): OsmMapSnapshot | null {
  const candidates: OsmMapSnapshot[] = [];
  const seen = new Set<string>();
  const pushSnap = (snap: OsmMapSnapshot | undefined) => {
    if (!snap) return;
    const id = `${snap.lat.toFixed(5)},${snap.lng.toFixed(5)},${snap.fetchedAt}`;
    if (seen.has(id)) return;
    seen.add(id);
    candidates.push(snap);
  };
  memoryCache.forEach((s) => pushSnap(s));
  Object.values(loadStorageCache()).forEach((s) => pushSnap(s));

  let best: OsmMapSnapshot | null = null;
  let bestDist = maxRadiusM;
  for (const snap of candidates) {
    const [e, n] = latLngToLocalMeters(lat, lng, snap.lat, snap.lng);
    const d = Math.hypot(e, n);
    if (d <= bestDist) {
      bestDist = d;
      best = snap;
    }
  }
  if (!best) return null;
  const recentered = recenterOsmSnapshot(best, lat, lng, maxRadiusM);
  return recentered.outOfRange ? null : recentered.snapshot;
}

export function recenterOsmSnapshot(
  snapshot: OsmMapSnapshot,
  targetLat: number,
  targetLng: number,
  maxRadiusM = 35
): { snapshot: OsmMapSnapshot; outOfRange: boolean } {
  const [targetEast, targetNorth] = latLngToLocalMeters(
    targetLat,
    targetLng,
    snapshot.lat,
    snapshot.lng
  );
  const deltaEast = targetEast - snapshot.originShiftM[0];
  const deltaNorth = targetNorth - snapshot.originShiftM[1];
  const moveDist = Math.hypot(deltaEast, deltaNorth);
  if (moveDist < 0.2) {
    return { snapshot, outOfRange: false };
  }
  if (Math.hypot(targetEast, targetNorth) > maxRadiusM) {
    return { snapshot, outOfRange: true };
  }

  return {
    outOfRange: false,
    snapshot: {
      ...snapshot,
      originShiftM: [
        Number(targetEast.toFixed(2)),
        Number(targetNorth.toFixed(2)),
      ],
      buildings: snapshot.buildings.map((b) => ({
        ...b,
        points: b.points.map(([e, n]) => [
          Number((e - deltaEast).toFixed(2)),
          Number((n - deltaNorth).toFixed(2)),
        ]),
      })),
      roads: snapshot.roads.map((r) => ({
        ...r,
        points: r.points.map(([e, n]) => [
          Number((e - deltaEast).toFixed(2)),
          Number((n - deltaNorth).toFixed(2)),
        ]),
      })),
      waters: snapshot.waters.map((w) => ({
        ...w,
        points: w.points.map(([e, n]) => [
          Number((e - deltaEast).toFixed(2)),
          Number((n - deltaNorth).toFixed(2)),
        ]),
      })),
      trees: snapshot.trees.map((t) => ({
        ...t,
        x: Number((t.x - deltaEast).toFixed(2)),
        z: Number((t.z + deltaNorth).toFixed(2)),
      })),
    },
  };
}

function buildOverpassQuery(
  lat: number,
  lng: number,
  radiusM: number,
  timeoutSec: number,
  lite: boolean
): string {
  const dLat = radiusM / 111320;
  const dLng =
    radiusM / (111320 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
  const south = (lat - dLat).toFixed(6);
  const west = (lng - dLng).toFixed(6);
  const north = (lat + dLat).toFixed(6);
  const east = (lng + dLng).toFixed(6);
  if (lite) {
    return `[out:json][timeout:${timeoutSec}][bbox:${south},${west},${north},${east}];(way["building"];way["highway"]["tunnel"!="yes"]["indoor"!="yes"];);out geom;`;
  }
  return `[out:json][timeout:${timeoutSec}][bbox:${south},${west},${north},${east}];(way["building"];relation["building"];way["highway"]["tunnel"!="yes"]["indoor"!="yes"];way["waterway"];way["natural"="water"];node["natural"="tree"];);out geom;`;
}

async function raceOverpassQuery(
  endpoints: string[],
  overpassQuery: string,
  timeoutMs: number
): Promise<{
  data: { elements?: OverpassElement[] } | null;
  lastFailReason: string;
}> {
  const controllers = endpoints.map(() => new AbortController());
  const timers = controllers.map((c) =>
    window.setTimeout(() => c.abort(), timeoutMs)
  );
  const failReasons = new Set<string>();

  try {
    const data = await new Promise<{ elements?: OverpassElement[] }>(
      (resolve, reject) => {
        let settled = false;
        let failCount = 0;
        endpoints.forEach((endpoint, idx) => {
          fetch(endpoint, {
            method: 'POST',
            headers: {
              'Content-Type':
                'application/x-www-form-urlencoded;charset=UTF-8',
            },
            body: `data=${encodeURIComponent(overpassQuery)}`,
            signal: controllers[idx].signal,
          })
            .then(async (res) => {
              if (!res.ok) {
                const reason = `HTTP ${res.status}`;
                failReasons.add(reason);
                throw new Error(reason);
              }
              const json = (await res.json()) as {
                elements?: OverpassElement[];
              };
              if (!json || !Array.isArray(json.elements)) {
                const reason = '応答形式エラー';
                failReasons.add(reason);
                throw new Error(reason);
              }
              if (!settled) {
                settled = true;
                controllers.forEach((c, j) => {
                  if (j !== idx) c.abort();
                });
                resolve(json);
              }
            })
            .catch((err) => {
              if (settled) return;
              if (err instanceof Error && err.name === 'AbortError') {
                failReasons.add('応答タイムアウト');
              } else if (
                !(
                  err instanceof Error &&
                  /^(HTTP |応答形式)/.test(err.message)
                )
              ) {
                failReasons.add('通信エラー');
              }
              failCount++;
              if (failCount >= endpoints.length) {
                reject(
                  new Error(
                    Array.from(failReasons).join(' / ') || '応答タイムアウト'
                  )
                );
              }
            });
        });
      }
    );
    return { data, lastFailReason: '' };
  } catch {
    return {
      data: null,
      lastFailReason:
        Array.from(failReasons).join(' / ') || '応答タイムアウト',
    };
  } finally {
    timers.forEach((t) => window.clearTimeout(t));
  }
}

export async function fetchOsmMapForSpot(
  query: string,
  explicitLatLng?: { lat: number; lng: number }
): Promise<{
  snapshot: OsmMapSnapshot | null;
  coords?: GeocodedSpotCoords;
  osmWarning?: string;
  error?: string;
}> {
  const trimmed = query.trim();
  if (!trimmed && !explicitLatLng) {
    return { snapshot: null, error: 'スポット名を入力してください。' };
  }

  const cacheKey = buildOsmCacheKey(trimmed, explicitLatLng);
  const cached = getCachedOsmSnapshot(trimmed, explicitLatLng);
  if (cached) {
    return {
      snapshot: cached,
      coords: {
        lat: cached.lat,
        lng: cached.lng,
        displayName: cached.displayName,
        source: cached.coordSource || 'nominatim',
      },
    };
  }

  // 近傍80m以内に既存キャッシュがあれば再通信せず再利用する
  if (explicitLatLng) {
    const nearby = findNearbyCachedOsmSnapshot(
      explicitLatLng.lat,
      explicitLatLng.lng,
      80
    );
    if (nearby) {
      return {
        snapshot: nearby,
        coords: {
          lat: explicitLatLng.lat,
          lng: explicitLatLng.lng,
          displayName: trimmed || nearby.displayName,
          source: 'explicit',
        },
      };
    }
  }

  try {
    const geoRes = await geocodeSpotHybrid(trimmed, explicitLatLng);
    if (!geoRes.coords) {
      return {
        snapshot: null,
        error: geoRes.error || '場所の座標検索に失敗しました。',
      };
    }

    const { lat, lng, displayName, source } = geoRes.coords;
    const coords = geoRes.coords;

    const nearbyAfterGeo = findNearbyCachedOsmSnapshot(lat, lng, 80);
    if (nearbyAfterGeo) {
      return {
        snapshot: nearbyAfterGeo,
        coords,
      };
    }

    // 3系統の公開ミラーへ並列レース（長めの待機時間で混雑時・大型施設エリアでも取得成功率を上げる）
    const endpoints = [
      'https://overpass.private.coffee/api/interpreter',
      'https://overpass-api.de/api/interpreter',
      'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
    ];

    // GSI標高タイル取得（日本国内・無料・キー不要）をOverpassと並列実行
    const terrainPromise = fetchGsiTerrainGrid(lat, lng).catch(() => null);

    // 1回目: 3系統へ並列レース（160m通常クエリ、最大48秒待機）
    const fullQuery = buildOverpassQuery(lat, lng, 160, 45, false);
    let raceResult = await raceOverpassQuery(endpoints, fullQuery, 48000);
    let rawOverpass = raceResult.data;
    let lastFailReason = raceResult.lastFailReason;

    // 2回目: 全滅時は500ms待機後、軽量クエリ（110m・建物/道路のみ、最大33秒待機）へ自動フォールバック
    if (!rawOverpass) {
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, 500);
      });
      const liteQuery = buildOverpassQuery(lat, lng, 110, 30, true);
      raceResult = await raceOverpassQuery(endpoints, liteQuery, 33000);
      rawOverpass = raceResult.data;
      if (raceResult.lastFailReason) {
        lastFailReason = raceResult.lastFailReason;
      }
    }

    if (!rawOverpass) {
      return {
        snapshot: null,
        coords,
        osmWarning: `OSM建物3Dサーバーが混雑しているため建物模型は省略しました（${lastFailReason || 'タイムアウト'}）。座標と現地ストリートビュー・太陽計算は利用できます。`,
      };
    }

    const [parsedSnapshot, terrain] = await Promise.all([
      Promise.resolve(
        parseOverpassToOsmSnapshot(rawOverpass, {
          query: trimmed,
          displayName,
          lat,
          lng,
        })
      ),
      terrainPromise,
    ]);
    const snapshot: OsmMapSnapshot = {
      ...parsedSnapshot,
      coordSource: source,
      ...(terrain ? { terrain } : {}),
    };

    if (
      snapshot.buildings.length === 0 &&
      snapshot.roads.length === 0 &&
      snapshot.trees.length === 0
    ) {
      return {
        snapshot: null,
        coords,
        osmWarning: `「${displayName}」周辺はOSMの建物登録がありません（現地ストリートビュー・太陽計算・通常3Dをご利用いただけます）。`,
      };
    }

    memoryCache.set(cacheKey, snapshot);
    saveToStorageCache(cacheKey, snapshot);
    return { snapshot, coords };
  } catch {
    return {
      snapshot: null,
      error: '地図データとの通信に失敗しました（ネットワーク状態をご確認ください）。',
    };
  }
}

const windowTextureCache = new Map<string, THREE.CanvasTexture>();

export function createBuildingWindowTexture(
  isNight: boolean
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const cacheKey = isNight ? 'night' : 'day';
  const existing = windowTextureCache.get(cacheKey);
  if (existing) return existing;

  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // 外壁ベース
  ctx.fillStyle = isNight ? '#283244' : '#7d8896';
  ctx.fillRect(0, 0, 128, 128);

  // フロア境界ライン
  ctx.fillStyle = isNight ? '#1c2432' : '#586474';
  ctx.fillRect(0, 120, 128, 8);
  ctx.fillRect(0, 0, 128, 4);

  // 1フロア横2枚の窓（実寸約3.2m幅 × 3.2m高）
  const windows: [number, number, number, number, boolean][] = [
    [12, 24, 44, 68, true],
    [72, 24, 44, 68, !isNight || true],
  ];
  windows.forEach(([x, y, w, h], idx) => {
    // 窓枠
    ctx.fillStyle = isNight ? '#0f172a' : '#3f4b5c';
    ctx.fillRect(x - 3, y - 3, w + 6, h + 6);
    if (isNight) {
      ctx.fillStyle = idx === 0 ? '#fde68a' : '#334155';
    } else {
      ctx.fillStyle = '#7fa2bf';
    }
    ctx.fillRect(x, y, w, h);

    // 昼間のガラス反射ハイライト / 夜のブラインド筋
    if (!isNight) {
      ctx.fillStyle = 'rgba(255,255,255,0.2)';
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + w * 0.65, y);
      ctx.lineTo(x + w * 0.25, y + h);
      ctx.lineTo(x, y + h);
      ctx.closePath();
      ctx.fill();
    } else if (idx === 0) {
      ctx.fillStyle = 'rgba(251,191,36,0.35)';
      ctx.fillRect(x, y + h * 0.6, w, h * 0.4);
    }

    // 中桟
    ctx.fillStyle = isNight ? '#1e293b' : '#566374';
    ctx.fillRect(x + w / 2 - 1, y, 2, h);
    ctx.fillRect(x, y + h / 2 - 1, w, 2);
  });

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1 / 3.2, 1 / 3.2);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  windowTextureCache.set(cacheKey, tex);
  return tex;
}

function appendTerrainQuad(
  positions: number[],
  cx: number,
  cz: number,
  dirX: number,
  dirZ: number,
  rightX: number,
  rightZ: number,
  halfLen: number,
  halfWidth: number,
  yOffset: number,
  getH: (eastM: number, northM: number) => number
): void {
  const x0 = cx - dirX * halfLen - rightX * halfWidth;
  const z0 = cz - dirZ * halfLen - rightZ * halfWidth;
  const x1 = cx - dirX * halfLen + rightX * halfWidth;
  const z1 = cz - dirZ * halfLen + rightZ * halfWidth;
  const x2 = cx + dirX * halfLen + rightX * halfWidth;
  const z2 = cz + dirZ * halfLen + rightZ * halfWidth;
  const x3 = cx + dirX * halfLen - rightX * halfWidth;
  const z3 = cz + dirZ * halfLen - rightZ * halfWidth;

  const y0 = getH(x0, -z0) + yOffset;
  const y1 = getH(x1, -z1) + yOffset;
  const y2 = getH(x2, -z2) + yOffset;
  const y3 = getH(x3, -z3) + yOffset;

  // 上向き法線になる巻き順: (p0, p1, p3) / (p1, p2, p3)
  positions.push(
    x0, y0, z0,
    x2, y2, z2,
    x1, y1, z1,
    x0, y0, z0,
    x3, y3, z3,
    x2, y2, z2
  );
}

function appendRoadMarkingQuad(
  positions: number[],
  cx: number,
  cz: number,
  dirX: number,
  dirZ: number,
  rightX: number,
  rightZ: number,
  halfLen: number,
  halfWidth: number,
  roadCenterX: number,
  roadCenterZ: number,
  roadWidthM: number,
  latOffset: number,
  yOffset: number,
  getH: (eastM: number, northM: number) => number
): void {
  const halfRoadW = roadWidthM / 2;
  const latRatio = Math.max(
    0,
    Math.min(1, (latOffset + halfRoadW) / Math.max(0.1, roadWidthM))
  );
  const sampleMarkingY = (px: number, pz: number): number => {
    const terrainY = getH(px, -pz);
    // 道路リボン左右端を直線で結んだ高さ（凹状斜面で車線が埋まらないよう高い方を採用）
    const along = (px - roadCenterX) * dirX + (pz - roadCenterZ) * dirZ;
    const leftX = roadCenterX + dirX * along - rightX * halfRoadW;
    const leftZ = roadCenterZ + dirZ * along - rightZ * halfRoadW;
    const rightPx = roadCenterX + dirX * along + rightX * halfRoadW;
    const rightPz = roadCenterZ + dirZ * along + rightZ * halfRoadW;
    const roadChordY =
      getH(leftX, -leftZ) * (1 - latRatio) + getH(rightPx, -rightPz) * latRatio;
    return Math.max(terrainY, roadChordY) + yOffset;
  };

  const x0 = cx - dirX * halfLen - rightX * halfWidth;
  const z0 = cz - dirZ * halfLen - rightZ * halfWidth;
  const x1 = cx - dirX * halfLen + rightX * halfWidth;
  const z1 = cz - dirZ * halfLen + rightZ * halfWidth;
  const x2 = cx + dirX * halfLen + rightX * halfWidth;
  const z2 = cz + dirZ * halfLen + rightZ * halfWidth;
  const x3 = cx + dirX * halfLen - rightX * halfWidth;
  const z3 = cz + dirZ * halfLen - rightZ * halfWidth;

  const y0 = sampleMarkingY(x0, z0);
  const y1 = sampleMarkingY(x1, z1);
  const y2 = sampleMarkingY(x2, z2);
  const y3 = sampleMarkingY(x3, z3);

  positions.push(
    x0, y0, z0,
    x2, y2, z2,
    x1, y1, z1,
    x0, y0, z0,
    x3, y3, z3,
    x2, y2, z2
  );
}

function buildRoadMarkingsGroup(
  roads: OsmRoad[],
  isNight: boolean,
  getH: (eastM: number, northM: number) => number
): THREE.Group | null {
  const centerPositions: number[] = [];
  const dashPositions: number[] = [];
  const lineY = 0.085;
  const edgeTrim = 1.2;
  const maxSubLen = 8.0;
  const dashLen = 2.6;
  const dashGap = 2.6;
  const dashStep = dashLen + dashGap;

  for (const r of roads) {
    if (r.isSteps || r.widthM < 6.0) continue;
    const laneCount =
      r.lanes && r.lanes >= 2
        ? r.lanes
        : Math.max(2, Math.round(r.widthM / 3.3));
    if (laneCount < 2) continue;

    for (let i = 0; i < r.points.length - 1; i++) {
      const [e1, n1] = r.points[i];
      const [e2, n2] = r.points[i + 1];
      const x1 = e1;
      const z1 = -n1;
      const x2 = e2;
      const z2 = -n2;
      const dx = x2 - x1;
      const dz = z2 - z1;
      const len = Math.hypot(dx, dz);
      if (len < 2.5) continue;

      const usableLen = len - edgeTrim * 2;
      if (usableLen < 0.8) continue;

      const dirX = dx / len;
      const dirZ = dz / len;
      const rightX = -dirZ;
      const rightZ = dirX;
      const midX = (x1 + x2) / 2;
      const midZ = (z1 + z2) / 2;

      for (let k = 1; k < laneCount; k++) {
        const latOffset = -r.widthM / 2 + (r.widthM * k) / laneCount;
        const baseX = midX + rightX * latOffset;
        const baseZ = midZ + rightZ * latOffset;
        const isCenterLine =
          !r.oneway && laneCount % 2 === 0 && k === laneCount / 2;

        if (isCenterLine) {
          const subCount = Math.max(1, Math.ceil(usableLen / maxSubLen));
          const subLen = usableLen / subCount;
          const startS = -usableLen / 2;
          for (let j = 0; j < subCount; j++) {
            const segCenter = startS + (j + 0.5) * subLen;
            appendRoadMarkingQuad(
              centerPositions,
              baseX + dirX * segCenter,
              baseZ + dirZ * segCenter,
              dirX,
              dirZ,
              rightX,
              rightZ,
              subLen / 2,
              0.1,
              midX,
              midZ,
              r.widthM,
              latOffset,
              lineY,
              getH
            );
          }
        } else {
          const startS = -usableLen / 2;
          const endS = usableLen / 2;
          for (let s = startS; s < endS - 0.3; s += dashStep) {
            const segEnd = Math.min(endS, s + dashLen);
            const segLen = segEnd - s;
            if (segLen < 0.4) continue;
            const segCenter = (s + segEnd) / 2;
            appendRoadMarkingQuad(
              dashPositions,
              baseX + dirX * segCenter,
              baseZ + dirZ * segCenter,
              dirX,
              dirZ,
              rightX,
              rightZ,
              segLen / 2,
              0.065,
              midX,
              midZ,
              r.widthM,
              latOffset,
              lineY,
              getH
            );
          }
        }
      }
    }
  }

  if (centerPositions.length === 0 && dashPositions.length === 0) return null;

  const markingsGroup = new THREE.Group();
  if (centerPositions.length > 0) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(centerPositions, 3)
    );
    const mat = new THREE.MeshBasicMaterial({
      color: isNight ? 0x94a3b8 : 0xf1f5f9,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = 2;
    markingsGroup.add(mesh);
  }
  if (dashPositions.length > 0) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(dashPositions, 3)
    );
    const mat = new THREE.MeshBasicMaterial({
      color: isNight ? 0x475569 : 0xcbd5e1,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = 2;
    markingsGroup.add(mesh);
  }

  return markingsGroup;
}

export function buildOsmMapBackdropGroup(
  snapshot: OsmMapSnapshot,
  palette: StudioPalette,
  isNight: boolean,
  options?: { enableTerrain?: boolean }
): THREE.Group {
  const group = new THREE.Group();

  const activeTerrain =
    (options?.enableTerrain ?? true) ? snapshot.terrain ?? null : null;
  const getH = (eastM: number, northM: number): number =>
    activeTerrain
      ? sampleTerrainHeight(
          activeTerrain,
          eastM,
          northM,
          snapshot.originShiftM
        )
      : 0;

  const windowTex = createBuildingWindowTexture(isNight);

  const sidewalkGroundMat = new THREE.MeshStandardMaterial({
    color: isNight ? 0x243044 : 0x8d99a8,
    roughness: 0.94,
    metalness: 0.02,
    flatShading: false,
  });

  if (activeTerrain) {
    const groundGeo = new THREE.PlaneGeometry(340, 340, 56, 56);
    groundGeo.rotateX(-Math.PI / 2);
    const pos = groundGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vz = pos.getZ(i);
      pos.setY(i, getH(vx, -vz) + 0.004);
    }
    pos.needsUpdate = true;
    groundGeo.computeVertexNormals();
    const terrainGround = new THREE.Mesh(groundGeo, sidewalkGroundMat);
    terrainGround.receiveShadow = true;
    group.add(terrainGround);
  } else {
    const sidewalkGround = new THREE.Mesh(
      new THREE.CircleGeometry(180, 48),
      sidewalkGroundMat
    );
    sidewalkGround.rotation.x = -Math.PI / 2;
    sidewalkGround.position.y = 0.004;
    sidewalkGround.receiveShadow = true;
    group.add(sidewalkGround);
  }

  const bldgRoofMat = new THREE.MeshStandardMaterial({
    color: isNight ? 0x1f2937 : 0x64748b,
    roughness: 0.88,
    metalness: 0.04,
    flatShading: true,
    envMapIntensity: isNight ? 0.8 : 0.35,
  });
  const bldgWallMat = new THREE.MeshStandardMaterial({
    color: windowTex
      ? isNight
        ? 0xffffff
        : 0xd8dee6
      : isNight
        ? 0x334155
        : 0x7b8794,
    ...(windowTex ? { map: windowTex } : {}),
    roughness: isNight ? 0.65 : 0.86,
    metalness: 0.04,
    envMapIntensity: isNight ? 0.8 : 0.35,
    emissive: isNight ? 0xfbbf24 : 0x000000,
    ...(isNight && windowTex ? { emissiveMap: windowTex } : {}),
    emissiveIntensity: isNight ? 0.45 : 0,
  });
  const bldgNearRoofMat = new THREE.MeshStandardMaterial({
    color: isNight ? 0x1f2937 : 0x64748b,
    roughness: 0.88,
    metalness: 0.04,
    envMapIntensity: isNight ? 0.8 : 0.35,
    transparent: true,
    opacity: 0.45,
  });
  const bldgNearWallMat = new THREE.MeshStandardMaterial({
    color: windowTex
      ? isNight
        ? 0xffffff
        : 0xd8dee6
      : isNight
        ? 0x334155
        : 0x7b8794,
    ...(windowTex ? { map: windowTex } : {}),
    roughness: isNight ? 0.65 : 0.86,
    metalness: 0.04,
    envMapIntensity: isNight ? 0.8 : 0.35,
    transparent: true,
    opacity: 0.45,
  });
  const edgeMat = new THREE.LineBasicMaterial({
    color: palette.edge,
    transparent: true,
    opacity: Math.max(0.28, palette.edgeOpacity * 0.8),
  });
  const roadMat = new THREE.MeshStandardMaterial({
    color: isNight ? 0x0f172a : 0x526071,
    roughness: 0.92,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
    side: THREE.DoubleSide,
  });
  const stepsMat = new THREE.MeshStandardMaterial({
    color: isNight ? 0x475569 : 0x94a3b8,
    roughness: 0.88,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
    side: THREE.DoubleSide,
  });
  const waterMat = new THREE.MeshStandardMaterial({
    color: palette.water,
    roughness: 0.18,
    metalness: 0.2,
    transparent: true,
    opacity: 0.88,
  });
  const trunkMat = new THREE.MeshStandardMaterial({
    color: palette.trunk,
    roughness: 0.88,
    flatShading: true,
  });
  const foliageMat = new THREE.MeshStandardMaterial({
    color: palette.foliage,
    roughness: 0.78,
    flatShading: true,
  });

  // 1. 建物ポリゴン押し出し（東=+X, 北=-Z / [0]=屋上, [1]=窓付き側面）
  //    地形ありの場合は基礎スカート(-2.4m)をつけて斜面での浮きを防止
  for (const b of snapshot.buildings) {
    if (b.points.length < 3) continue;
    const shape = new THREE.Shape();
    shape.moveTo(b.points[0][0], b.points[0][1]);
    for (let i = 1; i < b.points.length; i++) {
      shape.lineTo(b.points[i][0], b.points[i][1]);
    }
    shape.closePath();

    let baseY = 0;
    let extrudeDepth = b.heightM;
    if (activeTerrain) {
      let minH = Infinity;
      let sumH = 0;
      for (const [e, n] of b.points) {
        const h = getH(e, n);
        if (h < minH) minH = h;
        sumH += h;
      }
      const avgH = sumH / b.points.length;
      baseY = minH - 2.4;
      extrudeDepth = Math.max(b.heightM, avgH + b.heightM - baseY);
    }

    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: extrudeDepth,
      bevelEnabled: false,
    });
    geo.rotateX(-Math.PI / 2);

    const nearOrigin = b.points.some(([e, n]) => Math.hypot(e, n) < 2.6);
    const mesh = new THREE.Mesh(
      geo,
      nearOrigin
        ? [bldgNearRoofMat, bldgNearWallMat]
        : [bldgRoofMat, bldgWallMat]
    );
    mesh.position.y = baseY;
    mesh.castShadow = !nearOrigin;
    mesh.receiveShadow = true;

    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), edgeMat);
    mesh.add(edges);
    group.add(mesh);
  }

  // 2. 道路・階段ポリライン（滑らかな地形追従リボンを結合描画）
  const roadPositions: number[] = [];
  const stepsPositions: number[] = [];
  const maxRoadSubLen = 8.0;

  for (const r of snapshot.roads) {
    const target = r.isSteps ? stepsPositions : roadPositions;
    const yOff = r.isSteps ? 0.045 : 0.035;
    const halfW = r.widthM / 2;
    const pad = r.widthM * 0.125;

    for (let i = 0; i < r.points.length - 1; i++) {
      const [e1, n1] = r.points[i];
      const [e2, n2] = r.points[i + 1];
      const x1 = e1;
      const z1 = -n1;
      const x2 = e2;
      const z2 = -n2;
      const dx = x2 - x1;
      const dz = z2 - z1;
      const len = Math.hypot(dx, dz);
      if (len < 0.2) continue;

      const dirX = dx / len;
      const dirZ = dz / len;
      const rightX = -dirZ;
      const rightZ = dirX;
      const totalLen = len + pad * 2;
      const subCount = Math.max(1, Math.ceil(totalLen / maxRoadSubLen));
      const subLen = totalLen / subCount;
      const startX = x1 - dirX * pad;
      const startZ = z1 - dirZ * pad;

      for (let j = 0; j < subCount; j++) {
        const cx = startX + dirX * (j + 0.5) * subLen;
        const cz = startZ + dirZ * (j + 0.5) * subLen;
        appendTerrainQuad(
          target,
          cx,
          cz,
          dirX,
          dirZ,
          rightX,
          rightZ,
          subLen / 2,
          halfW,
          yOff,
          getH
        );
      }
    }
  }

  if (roadPositions.length > 0) {
    const roadGeo = new THREE.BufferGeometry();
    roadGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(roadPositions, 3)
    );
    roadGeo.computeVertexNormals();
    const roadMesh = new THREE.Mesh(roadGeo, roadMat);
    roadMesh.receiveShadow = true;
    group.add(roadMesh);
  }
  if (stepsPositions.length > 0) {
    const stepsGeo = new THREE.BufferGeometry();
    stepsGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(stepsPositions, 3)
    );
    stepsGeo.computeVertexNormals();
    const stepsMesh = new THREE.Mesh(stepsGeo, stepsMat);
    stepsMesh.receiveShadow = true;
    group.add(stepsMesh);
  }

  // 3. 水辺
  for (const w of snapshot.waters) {
    if (w.points.length >= 3) {
      const shape = new THREE.Shape();
      shape.moveTo(w.points[0][0], w.points[0][1]);
      for (let i = 1; i < w.points.length; i++) {
        shape.lineTo(w.points[i][0], w.points[i][1]);
      }
      shape.closePath();
      let avgH = 0;
      if (activeTerrain) {
        let sumH = 0;
        for (const [e, n] of w.points) sumH += getH(e, n);
        avgH = sumH / w.points.length;
      }
      const geo = new THREE.ShapeGeometry(shape);
      geo.rotateX(-Math.PI / 2);
      const mesh = new THREE.Mesh(geo, waterMat);
      mesh.position.y = avgH + 0.018;
      mesh.receiveShadow = true;
      group.add(mesh);
    } else if (w.points.length === 2) {
      const [e1, n1] = w.points[0];
      const [e2, n2] = w.points[1];
      const dx = e2 - e1;
      const dz = -n2 - -n1;
      const len = Math.hypot(dx, dz);
      if (len >= 0.4) {
        const avgH = activeTerrain
          ? (getH(e1, n1) + getH(e2, n2)) / 2
          : 0;
        const mesh = new THREE.Mesh(
          new THREE.BoxGeometry(3.2, 0.02, len),
          waterMat
        );
        mesh.position.set((e1 + e2) / 2, avgH + 0.018, (-n1 + -n2) / 2);
        mesh.rotation.y = Math.atan2(dx, dz);
        group.add(mesh);
      }
    }
  }

  // 4. 樹木ノード
  const trunkGeo = new THREE.CylinderGeometry(0.11, 0.16, 1.3, 6);
  const crownGeo = new THREE.IcosahedronGeometry(0.85, 1);
  for (const t of snapshot.trees) {
    const th = getH(t.x, -t.z);
    const trunk = new THREE.Mesh(trunkGeo, trunkMat);
    trunk.position.set(t.x, th + 0.65, t.z);
    trunk.castShadow = true;
    group.add(trunk);

    const crown = new THREE.Mesh(crownGeo, foliageMat);
    crown.position.set(t.x, th + 1.8, t.z);
    crown.castShadow = true;
    group.add(crown);
  }

  // 5. 車線ライン（2ドローコール以下に結合）
  const roadMarkings = buildRoadMarkingsGroup(snapshot.roads, isNight, getH);
  if (roadMarkings) {
    group.add(roadMarkings);
  }

  return group;
}
