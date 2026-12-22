import * as THREE from 'three';
import {
  buildStaticRoadmapUrl,
  computeStaticMapExtentMeters,
} from './googleMapsHybrid';
import { latLngToTilePixel } from './gsiTerrain';

export interface GroundMapGuideResult {
  texture: THREE.CanvasTexture;
  extentM: number;
  source: 'google-static' | 'gsi-pale';
}

const guideTextureCache = new Map<string, GroundMapGuideResult>();
const CANVAS_SIZE = 1024;
const GSI_TILE_SIZE = 256;

function loadImageWithCors(url: string, timeoutMs = 8000): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    let settled = false;
    const finish = (res: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(res);
    };
    const timer = window.setTimeout(() => finish(null), timeoutMs);
    img.onload = () => finish(img);
    img.onerror = () => finish(null);
    img.src = url;
  });
}

async function loadGoogleStaticRoadmap(
  lat: number,
  lng: number,
  zoom: number
): Promise<GroundMapGuideResult | null> {
  const url = buildStaticRoadmapUrl({
    lat,
    lng,
    zoom,
    sizePx: 640,
    scale: 2,
  });
  if (!url) return null;

  const img = await loadImageWithCors(url, 8000);
  if (!img) return null;

  const canvas = document.createElement('canvas');
  canvas.width = CANVAS_SIZE;
  canvas.height = CANVAS_SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.drawImage(img, 0, 0, CANVAS_SIZE, CANVAS_SIZE);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.needsUpdate = true;

  return {
    texture,
    extentM: computeStaticMapExtentMeters(lat, zoom, 640),
    source: 'google-static',
  };
}

async function loadGsiPaleMapFallback(
  lat: number,
  lng: number,
  extentM: number
): Promise<GroundMapGuideResult | null> {
  // 日本国内のみ国土地理院淡色地図タイル（CORS対応・無料）でフォールバック
  if (lat < 20 || lat > 46.5 || lng < 122 || lng > 154.5) return null;

  const tileZoom = 17;
  const metersPerDegLat = 111320;
  const metersPerDegLng =
    111320 * Math.max(0.2, Math.cos((lat * Math.PI) / 180));
  const half = extentM / 2;

  const nwTP = latLngToTilePixel(
    lat + half / metersPerDegLat,
    lng - half / metersPerDegLng,
    tileZoom
  );
  const seTP = latLngToTilePixel(
    lat - half / metersPerDegLat,
    lng + half / metersPerDegLng,
    tileZoom
  );

  const minTx = nwTP.tx;
  const maxTx = seTP.tx;
  const minTy = nwTP.ty;
  const maxTy = seTP.ty;

  const tileMap = new Map<string, HTMLImageElement | null>();
  const jobs: Promise<void>[] = [];
  for (let ty = minTy; ty <= maxTy; ty++) {
    for (let tx = minTx; tx <= maxTx; tx++) {
      const key = `${tx}/${ty}`;
      jobs.push(
        loadImageWithCors(
          `https://cyberjapandata.gsi.go.jp/xyz/pale/${tileZoom}/${tx}/${ty}.png`,
          6000
        ).then((img) => {
          tileMap.set(key, img);
        })
      );
    }
  }
  await Promise.all(jobs);

  const loadedAny = Array.from(tileMap.values()).some((v) => v !== null);
  if (!loadedAny) return null;

  const nwGlobalX = nwTP.tx * GSI_TILE_SIZE + nwTP.pxFloat;
  const nwGlobalY = nwTP.ty * GSI_TILE_SIZE + nwTP.pyFloat;
  const seGlobalX = seTP.tx * GSI_TILE_SIZE + seTP.pxFloat;
  const seGlobalY = seTP.ty * GSI_TILE_SIZE + seTP.pyFloat;
  const spanX = Math.max(1, seGlobalX - nwGlobalX);
  const spanY = Math.max(1, seGlobalY - nwGlobalY);

  const canvas = document.createElement('canvas');
  canvas.width = CANVAS_SIZE;
  canvas.height = CANVAS_SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#f1f5f9';
  ctx.fillRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);

  for (let ty = minTy; ty <= maxTy; ty++) {
    for (let tx = minTx; tx <= maxTx; tx++) {
      const img = tileMap.get(`${tx}/${ty}`);
      if (!img) continue;
      const dx = ((tx * GSI_TILE_SIZE - nwGlobalX) / spanX) * CANVAS_SIZE;
      const dy = ((ty * GSI_TILE_SIZE - nwGlobalY) / spanY) * CANVAS_SIZE;
      const dw = (GSI_TILE_SIZE / spanX) * CANVAS_SIZE;
      const dh = (GSI_TILE_SIZE / spanY) * CANVAS_SIZE;
      ctx.drawImage(img, dx, dy, dw, dh);
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.needsUpdate = true;

  return {
    texture,
    extentM,
    source: 'gsi-pale',
  };
}

export async function loadGroundMapGuideTexture(
  lat: number,
  lng: number,
  zoom = 18
): Promise<GroundMapGuideResult | null> {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return null;
  }

  const key = `${lat.toFixed(4)},${lng.toFixed(4)},${zoom}`;
  const cached = guideTextureCache.get(key);
  if (cached) return cached;

  const googleRes = await loadGoogleStaticRoadmap(lat, lng, zoom);
  if (googleRes) {
    guideTextureCache.set(key, googleRes);
    return googleRes;
  }

  const fallbackExtent = computeStaticMapExtentMeters(lat, zoom, 640);
  const gsiRes = await loadGsiPaleMapFallback(lat, lng, fallbackExtent);
  if (gsiRes) {
    guideTextureCache.set(key, gsiRes);
    return gsiRes;
  }

  return null;
}

export function buildGroundMapGuideMesh(
  texture: THREE.CanvasTexture,
  extentM: number,
  originShiftM: [number, number],
  getH?: (eastM: number, northM: number) => number
): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(extentM, extentM, 48, 48);
  geo.rotateX(-Math.PI / 2);

  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i) - originShiftM[0];
    const vz = pos.getZ(i) + originShiftM[1];
    pos.setX(i, vx);
    pos.setZ(i, vz);
    pos.setY(i, (getH ? getH(vx, -vz) : 0) + 0.065);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();

  const mat = new THREE.MeshBasicMaterial({
    map: texture,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 1;
  return mesh;
}
