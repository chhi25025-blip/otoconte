export interface OsmTerrainGrid {
  gridSize: number; // 33 (33x33)
  halfExtentM: number; // 170 (±170m)
  centerElevationM: number; // 原点の基準標高(m)
  heightsM: number[]; // row-major: east = -halfExtentM + col*step, north = -halfExtentM + row*step
  source: 'gsi-dem5a' | 'gsi-dem5b' | 'gsi-dem10b';
}

const DEFAULT_GRID_SIZE = 33;
const DEFAULT_HALF_EXTENT_M = 170;
const TILE_SIZE = 256;
const DEM_FETCH_TIMEOUT_MS = 6000;

const tilePixelsCache = new Map<string, Uint8ClampedArray | null>();

export function decodeGsiDemPixel(
  r: number,
  g: number,
  b: number
): number | null {
  const x = r * 65536 + g * 256 + b;
  if (x === 8388608) return null; // 2^23 = NODATA
  return x < 8388608 ? x * 0.01 : (x - 16777216) * 0.01;
}

export function latLngToTilePixel(
  lat: number,
  lng: number,
  zoom: number
): { tx: number; ty: number; pxFloat: number; pyFloat: number } {
  const n = Math.pow(2, zoom);
  const clampedLat = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const latRad = (clampedLat * Math.PI) / 180;

  const worldX = ((lng + 180) / 360) * n * TILE_SIZE;
  const worldY =
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) *
    n *
    TILE_SIZE;

  const tx = Math.floor(worldX / TILE_SIZE);
  const ty = Math.floor(worldY / TILE_SIZE);
  const pxFloat = worldX - tx * TILE_SIZE;
  const pyFloat = worldY - ty * TILE_SIZE;

  return { tx, ty, pxFloat, pyFloat };
}

export function smoothTerrainHeights(
  heights: number[],
  gridSize: number,
  passes = 2
): number[] {
  if (heights.length !== gridSize * gridSize || gridSize < 3 || passes <= 0) {
    return heights.slice();
  }

  let current = heights.slice();
  for (let pass = 0; pass < passes; pass++) {
    const next = new Array<number>(current.length);
    for (let r = 0; r < gridSize; r++) {
      for (let c = 0; c < gridSize; c++) {
        let sum = 0;
        let weightSum = 0;
        for (let dr = -1; dr <= 1; dr++) {
          const rr = Math.max(0, Math.min(gridSize - 1, r + dr));
          const wr = dr === 0 ? 2 : 1;
          for (let dc = -1; dc <= 1; dc++) {
            const cc = Math.max(0, Math.min(gridSize - 1, c + dc));
            const wc = dc === 0 ? 2 : 1;
            const w = wr * wc;
            sum += current[rr * gridSize + cc] * w;
            weightSum += w;
          }
        }
        next[r * gridSize + c] = sum / weightSum;
      }
    }
    current = next;
  }

  return current;
}

export function sampleRawTerrainHeight(
  terrain: OsmTerrainGrid,
  eastM: number,
  northM: number
): number {
  const { gridSize, halfExtentM, heightsM } = terrain;
  if (!heightsM.length || gridSize < 2) return 0;

  const extent = halfExtentM * 2;
  const fx = ((eastM + halfExtentM) / extent) * (gridSize - 1);
  const fz = ((northM + halfExtentM) / extent) * (gridSize - 1);

  const clampedX = Math.max(0, Math.min(gridSize - 1, fx));
  const clampedZ = Math.max(0, Math.min(gridSize - 1, fz));

  const c0 = Math.floor(clampedX);
  const r0 = Math.floor(clampedZ);
  const c1 = Math.min(gridSize - 1, c0 + 1);
  const r1 = Math.min(gridSize - 1, r0 + 1);

  const tx = clampedX - c0;
  const tz = clampedZ - r0;

  const h00 = heightsM[r0 * gridSize + c0] ?? 0;
  const h10 = heightsM[r0 * gridSize + c1] ?? 0;
  const h01 = heightsM[r1 * gridSize + c0] ?? 0;
  const h11 = heightsM[r1 * gridSize + c1] ?? 0;

  const h0 = h00 * (1 - tx) + h10 * tx;
  const h1 = h01 * (1 - tx) + h11 * tx;
  return h0 * (1 - tz) + h1 * tz;
}

export function sampleTerrainHeight(
  terrain: OsmTerrainGrid,
  eastM: number,
  northM: number,
  originShiftM: [number, number] = [0, 0]
): number {
  const [shiftE, shiftN] = originShiftM;
  const hAtPoint = sampleRawTerrainHeight(terrain, eastM + shiftE, northM + shiftN);
  const hAtOrigin = sampleRawTerrainHeight(terrain, shiftE, shiftN);
  return hAtPoint - hAtOrigin;
}

export function getTerrainElevationSpanM(terrain: OsmTerrainGrid): number {
  if (!terrain.heightsM.length) return 0;
  let minH = Infinity;
  let maxH = -Infinity;
  for (const h of terrain.heightsM) {
    if (h < minH) minH = h;
    if (h > maxH) maxH = h;
  }
  return Number(Math.max(0, maxH - minH).toFixed(1));
}

export function worldXZToOsmEastNorth(
  wx: number,
  wz: number,
  facingAzimuthDeg = 0
): [number, number] {
  const theta = (facingAzimuthDeg * Math.PI) / 180;
  const cosT = Math.cos(theta);
  const sinT = Math.sin(theta);
  const lx = wx * cosT - wz * sinT;
  const lz = wx * sinT + wz * cosT;
  return [lx, -lz];
}

async function fetchDemTilePixels(
  layer: string,
  zoom: number,
  tx: number,
  ty: number
): Promise<Uint8ClampedArray | null> {
  const key = `${layer}/${zoom}/${tx}/${ty}`;
  if (tilePixelsCache.has(key)) {
    return tilePixelsCache.get(key) ?? null;
  }

  const url = `https://cyberjapandata.gsi.go.jp/xyz/${layer}/${zoom}/${tx}/${ty}.png`;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), DEM_FETCH_TIMEOUT_MS);

  try {
    const res = await fetch(url, { mode: 'cors', signal: controller.signal });
    if (!res.ok) {
      tilePixelsCache.set(key, null);
      return null;
    }
    const blob = await res.blob();
    const bitmap = await createImageBitmap(blob);
    const canvas = document.createElement('canvas');
    canvas.width = TILE_SIZE;
    canvas.height = TILE_SIZE;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      bitmap.close?.();
      tilePixelsCache.set(key, null);
      return null;
    }
    ctx.drawImage(bitmap, 0, 0, TILE_SIZE, TILE_SIZE);
    bitmap.close?.();
    const pixels = ctx.getImageData(0, 0, TILE_SIZE, TILE_SIZE).data;
    tilePixelsCache.set(key, pixels);
    return pixels;
  } catch {
    tilePixelsCache.set(key, null);
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

async function sampleElevationFromLayer(
  layer: string,
  zoom: number,
  source: OsmTerrainGrid['source'],
  centerLat: number,
  centerLng: number,
  gridSize: number,
  halfExtentM: number
): Promise<OsmTerrainGrid | null> {
  const metersPerDegLat = 111320;
  const metersPerDegLng =
    111320 * Math.max(0.2, Math.cos((centerLat * Math.PI) / 180));
  const step = (halfExtentM * 2) / (gridSize - 1);

  const sampleCoords: Array<{ lat: number; lng: number }> = [];
  const neededTiles = new Map<string, { tx: number; ty: number }>();

  const registerPoint = (eastM: number, northM: number) => {
    const lat = centerLat + northM / metersPerDegLat;
    const lng = centerLng + eastM / metersPerDegLng;
    sampleCoords.push({ lat, lng });
    const { tx, ty } = latLngToTilePixel(lat, lng, zoom);
    // 境界のサブピクセル補間用に周辺タイルが必要になる可能性も考慮
    for (const dtx of [0, 1]) {
      for (const dty of [0, 1]) {
        const k = `${tx + dtx}/${ty + dty}`;
        if (!neededTiles.has(k)) {
          neededTiles.set(k, { tx: tx + dtx, ty: ty + dty });
        }
      }
    }
  };

  for (let r = 0; r < gridSize; r++) {
    const northM = -halfExtentM + r * step;
    for (let c = 0; c < gridSize; c++) {
      const eastM = -halfExtentM + c * step;
      registerPoint(eastM, northM);
    }
  }

  // まず中心タイルを先に試して、404（対象外・海外）なら余計なタイルを読まずに即終了
  const centerTP = latLngToTilePixel(centerLat, centerLng, zoom);
  const centerPixels = await fetchDemTilePixels(
    layer,
    zoom,
    centerTP.tx,
    centerTP.ty
  );
  if (!centerPixels) return null;

  const tileData = new Map<string, Uint8ClampedArray | null>();
  tileData.set(`${centerTP.tx}/${centerTP.ty}`, centerPixels);

  // 実際にグリッド点がまたがるタイルのみ並列取得（最大4〜6枚程度）
  const activeTileKeys = new Map<string, { tx: number; ty: number }>();
  for (const pt of sampleCoords) {
    const tp = latLngToTilePixel(pt.lat, pt.lng, zoom);
    const txRight = tp.pxFloat >= TILE_SIZE - 1 ? tp.tx + 1 : tp.tx;
    const tyDown = tp.pyFloat >= TILE_SIZE - 1 ? tp.ty + 1 : tp.ty;
    for (const tx of [tp.tx, txRight]) {
      for (const ty of [tp.ty, tyDown]) {
        const k = `${tx}/${ty}`;
        if (!tileData.has(k)) {
          activeTileKeys.set(k, { tx, ty });
        }
      }
    }
  }

  await Promise.all(
    Array.from(activeTileKeys.entries()).map(async ([k, t]) => {
      const data = await fetchDemTilePixels(layer, zoom, t.tx, t.ty);
      tileData.set(k, data);
    })
  );

  const readGlobalPixel = (
    gx: number,
    gy: number
  ): number | null => {
    const tx = Math.floor(gx / TILE_SIZE);
    const ty = Math.floor(gy / TILE_SIZE);
    const pixels = tileData.get(`${tx}/${ty}`);
    if (!pixels) return null;
    const lx = ((gx % TILE_SIZE) + TILE_SIZE) % TILE_SIZE;
    const ly = ((gy % TILE_SIZE) + TILE_SIZE) % TILE_SIZE;
    const idx = (ly * TILE_SIZE + lx) * 4;
    return decodeGsiDemPixel(pixels[idx], pixels[idx + 1], pixels[idx + 2]);
  };

  const sampleSubpixel = (lat: number, lng: number): number | null => {
    const tp = latLngToTilePixel(lat, lng, zoom);
    const gx = tp.tx * TILE_SIZE + tp.pxFloat;
    const gy = tp.ty * TILE_SIZE + tp.pyFloat;
    const x0 = Math.floor(gx);
    const y0 = Math.floor(gy);
    const fx = gx - x0;
    const fy = gy - y0;

    const samples: Array<{ v: number; w: number }> = [
      { v: readGlobalPixel(x0, y0) ?? NaN, w: (1 - fx) * (1 - fy) },
      { v: readGlobalPixel(x0 + 1, y0) ?? NaN, w: fx * (1 - fy) },
      { v: readGlobalPixel(x0, y0 + 1) ?? NaN, w: (1 - fx) * fy },
      { v: readGlobalPixel(x0 + 1, y0 + 1) ?? NaN, w: fx * fy },
    ];

    let sum = 0;
    let wSum = 0;
    for (const s of samples) {
      if (Number.isFinite(s.v) && s.w > 0) {
        sum += s.v * s.w;
        wSum += s.w;
      }
    }
    return wSum > 0 ? sum / wSum : null;
  };

  const rawHeights: Array<number | null> = sampleCoords.map((pt) =>
    sampleSubpixel(pt.lat, pt.lng)
  );

  const validCount = rawHeights.filter((v): v is number => v !== null).length;
  // 有効データが全体の60%未満なら下位レイヤー(dem5b/dem10b)へフォールバック
  if (validCount < rawHeights.length * 0.6) {
    return null;
  }

  // 欠損セルがあれば最寄りの有効近傍値で補完
  const filledHeights = new Array<number>(rawHeights.length);
  let totalValid = 0;
  for (const v of rawHeights) {
    if (v !== null) totalValid += v;
  }
  const globalMean = totalValid / validCount;

  for (let r = 0; r < gridSize; r++) {
    for (let c = 0; c < gridSize; c++) {
      const idx = r * gridSize + c;
      const val = rawHeights[idx];
      if (val !== null) {
        filledHeights[idx] = val;
        continue;
      }
      let bestDist = Infinity;
      let bestVal = globalMean;
      for (let rr = Math.max(0, r - 4); rr <= Math.min(gridSize - 1, r + 4); rr++) {
        for (let cc = Math.max(0, c - 4); cc <= Math.min(gridSize - 1, c + 4); cc++) {
          const cand = rawHeights[rr * gridSize + cc];
          if (cand === null) continue;
          const d = Math.hypot(rr - r, cc - c);
          if (d < bestDist) {
            bestDist = d;
            bestVal = cand;
          }
        }
      }
      filledHeights[idx] = bestVal;
    }
  }

  const smoothed = smoothTerrainHeights(filledHeights, gridSize, 2);
  const centerIdx = Math.floor(gridSize / 2) * gridSize + Math.floor(gridSize / 2);
  const centerElevationM = smoothed[centerIdx] ?? globalMean;

  return {
    gridSize,
    halfExtentM,
    centerElevationM: Number(centerElevationM.toFixed(2)),
    heightsM: smoothed.map((h) => Number((h - centerElevationM).toFixed(2))),
    source,
  };
}

export async function fetchGsiTerrainGrid(
  lat: number,
  lng: number
): Promise<OsmTerrainGrid | null> {
  if (
    typeof document === 'undefined' ||
    typeof createImageBitmap === 'undefined' ||
    typeof window === 'undefined'
  ) {
    return null;
  }

  // 日本の大まかな範囲外は即スキップ
  if (lat < 20 || lat > 46.5 || lng < 122 || lng > 154.5) {
    return null;
  }

  const layers: Array<{
    layer: string;
    zoom: number;
    source: OsmTerrainGrid['source'];
  }> = [
    { layer: 'dem5a_png', zoom: 15, source: 'gsi-dem5a' },
    { layer: 'dem5b_png', zoom: 15, source: 'gsi-dem5b' },
    { layer: 'dem_png', zoom: 14, source: 'gsi-dem10b' },
  ];

  for (const cfg of layers) {
    const grid = await sampleElevationFromLayer(
      cfg.layer,
      cfg.zoom,
      cfg.source,
      lat,
      lng,
      DEFAULT_GRID_SIZE,
      DEFAULT_HALF_EXTENT_M
    );
    if (grid) return grid;
  }

  return null;
}
