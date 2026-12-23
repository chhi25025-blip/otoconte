import * as THREE from 'three';
import {
  FOCAL_LENGTH_OPTIONS,
  isShotWithPerson,
} from '../data/knowledgeBase';
import {
  ActorPose,
  AspectRatio,
  CameraAdjustment,
  ForegroundFramingStyle,
  PersonCountMode,
  PlannedShot,
  ShotSize,
  StagePathStyle,
  StageSceneType,
  TimeOfDay,
} from '../types';
import {
  animateSceneProps,
  buildAutoScenePropsForShot,
  createScenePropObject,
  resolveActorPoseAngles,
} from './scenePropsCatalog';

export const TIME_OF_DAY_OPTIONS: { value: TimeOfDay; label: string }[] = [
  { value: 'morning', label: '朝' },
  { value: 'day', label: '昼' },
  { value: 'sunset', label: '夕方' },
  { value: 'night', label: '夜' },
];

export const STAGE_PATH_STYLE_OPTIONS: {
  value: StagePathStyle;
  label: string;
}[] = [
  { value: 'straight', label: '直線' },
  { value: 'curve', label: 'カーブ' },
  { value: 'stairs', label: '階段' },
  { value: 'plaza', label: '広場' },
];

export const FOREGROUND_FRAMING_OPTIONS: {
  value: ForegroundFramingStyle;
  label: string;
}[] = [
  { value: 'none', label: 'なし' },
  { value: 'gate', label: '門・額縁' },
  { value: 'leaves', label: '前ボケ葉' },
];

export function parseSpotTimeToTimeOfDay(
  spotTime?: string
): TimeOfDay | undefined {
  if (!spotTime) return undefined;
  const match = spotTime.trim().match(/^(\d{1,2}):(\d{2})/);
  if (!match) return undefined;
  const hour = Number(match[1]);
  if (!Number.isFinite(hour) || hour < 0 || hour > 23) return undefined;
  if (hour >= 5 && hour <= 9) return 'morning';
  if (hour >= 10 && hour <= 15) return 'day';
  if (hour >= 16 && hour <= 18) return 'sunset';
  return 'night';
}

export function resolveTimeOfDay(
  timeOfDay?: TimeOfDay,
  locationTags?: string[],
  spotTime?: string
): TimeOfDay {
  if (timeOfDay) return timeOfDay;
  const inferred = parseSpotTimeToTimeOfDay(spotTime);
  if (inferred) return inferred;
  if (locationTags?.includes('夜景')) return 'night';
  return 'day';
}

export interface TimeOfDayLighting {
  skyTop: string;
  skyBottom: string;
  fogColor: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  keyColor: number;
  keyIntensity: number;
  keyPos: [number, number, number];
  rimColor: number;
  rimIntensity: number;
  sunColor: number;
  sunY: number;
  lightsOn: boolean;
}

export type LocationBackdropType =
  | 'mountain'
  | 'town'
  | 'city'
  | 'night-city'
  | 'sea'
  | 'shrine'
  | 'temple'
  | 'station'
  | 'cafe-entrance'
  | 'cafe-interior';

export const LOCATION_BACKDROP_LABELS: Record<LocationBackdropType, string> = {
  mountain: '山・高原',
  town: '古都・商店街',
  city: '街並み',
  'night-city': '夜景',
  sea: '海辺',
  shrine: '神社',
  temple: 'お寺',
  station: '駅・ホーム',
  'cafe-entrance': 'カフェ入口・外観',
  'cafe-interior': 'カフェ店内',
};

export type ShotBackdropCue = Pick<
  PlannedShot,
  'shortTitle' | 'text' | 'orientation' | 'section'
> & {
  cameraWorkId?: string;
  shotSize?: ShotSize;
  spotName?: string;
  projectTitle?: string;
};

const HISTORIC_TOWN_REGEX =
  /鎌倉|小町|長谷|江ノ電|江の島|京都|祇園|嵐山|奈良|金沢|川越|倉敷|尾道|高山|温泉街|商店街|旧市街|路地|下町|食べ歩き/;

export function resolveLocationBackdrop(
  locationTags: string[] | undefined,
  stageType: StageSceneType,
  shot?: ShotBackdropCue
): LocationBackdropType {
  if (stageType === 'table' || shot?.cameraWorkId === 'table-across') {
    return 'cafe-interior';
  }

  const spotText = shot?.spotName || '';
  const cueText = `${spotText} ${shot?.shortTitle || ''} ${shot?.text || ''}`;
  const isHistoricTownTrip = HISTORIC_TOWN_REGEX.test(
    `${cueText} ${shot?.projectTitle || ''}`
  );

  if (spotText) {
    if (/寺|院|観音|大仏|禅|本堂/.test(spotText)) return 'temple';
    if (/神社|鳥居|参道|稲荷|大社|神宮|八幡宮/.test(spotText)) return 'shrine';
    if (/駅|ホーム|電車|改札|新幹線/.test(spotText)) return 'station';
    if (/海|浜|ビーチ|港|海岸|岬|桟橋/.test(spotText)) return 'sea';
    if (/カフェ|コーヒー|珈琲|喫茶|ベーカリー|レストラン|ランチ|スイーツ/.test(spotText)) {
      if (
        stageType === 'street' ||
        shot?.orientation === 'architecture-space' ||
        shot?.section === 'intro' ||
        /入口|外観|入店|店先|テラス/.test(cueText)
      ) {
        return 'cafe-entrance';
      }
      return 'cafe-interior';
    }
    if (/夜景|イルミ|展望|タワー|観覧車/.test(spotText)) return 'night-city';
    if (/桜|さくら|花見|公園|パーク|山|高原|渓谷|滝|森|森林|湖|川/.test(spotText)) {
      return 'mountain';
    }
    if (HISTORIC_TOWN_REGEX.test(spotText)) {
      return 'town';
    }
    if (/街|通り|市場|渋谷|新宿|浅草|銀座|表参道/.test(spotText)) {
      return isHistoricTownTrip ? 'town' : 'city';
    }
  }

  const tags = locationTags || [];
  const allowed = new Set<LocationBackdropType>();
  if (
    tags.includes('山・高原') ||
    tags.includes('キャンプ') ||
    tags.includes('滝・渓谷')
  ) {
    allowed.add('mountain');
  }
  if (tags.includes('海')) allowed.add('sea');
  if (tags.includes('街') || tags.includes('ドライブ')) allowed.add('city');
  if (tags.includes('夜景')) allowed.add('night-city');
  if (tags.includes('神社・お寺')) {
    allowed.add('shrine');
    allowed.add('temple');
  }
  if (tags.includes('駅・電車')) allowed.add('station');
  if (tags.includes('カフェ・室内')) {
    allowed.add('cafe-entrance');
    allowed.add('cafe-interior');
  }

  if (allowed.size === 0) return 'mountain';

  if (
    (allowed.has('cafe-entrance') || allowed.has('cafe-interior')) &&
    /カフェ|コーヒー|店内|テーブル|窓際|グラス|ラテ|入口|外観|入店|店先|テラス/.test(
      cueText
    )
  ) {
    if (
      stageType === 'street' ||
      shot?.orientation === 'architecture-space' ||
      shot?.section === 'intro' ||
      /入口|外観|入店|店先|テラス/.test(cueText)
    ) {
      return 'cafe-entrance';
    }
    return 'cafe-interior';
  }

  if (allowed.has('temple') && /寺|お寺|院|観音|大仏|本堂/.test(cueText)) {
    return 'temple';
  }
  if (allowed.has('shrine') && /鳥居|神社|参道|八幡宮/.test(cueText)) {
    return 'shrine';
  }
  if (allowed.has('station') && /駅|ホーム|電車|改札/.test(cueText)) {
    return 'station';
  }
  if (allowed.has('sea') && /海|砂浜|波|水平線/.test(cueText)) {
    return 'sea';
  }
  if (allowed.has('night-city') && /夜景|イルミ|ツリー|ネオン/.test(cueText)) {
    return 'night-city';
  }
  if (
    allowed.has('city') &&
    (isHistoricTownTrip || /小町|鎌倉|商店街|旧市街|路地|町並み/.test(cueText))
  ) {
    return 'town';
  }
  if (allowed.has('city') && /ビル|街|歩道|アーケード/.test(cueText)) {
    return 'city';
  }

  const outdoorPriority: LocationBackdropType[] = [
    'night-city',
    'mountain',
    'sea',
    isHistoricTownTrip ? 'town' : 'city',
    'shrine',
    'temple',
    'station',
  ];
  for (const candidate of outdoorPriority) {
    if (candidate === 'town' && allowed.has('city')) return 'town';
    if (allowed.has(candidate)) return candidate;
  }

  if (
    stageType === 'street' ||
    stageType === 'landscape' ||
    shot?.section === 'intro' ||
    shot?.orientation === 'architecture-space'
  ) {
    return 'cafe-entrance';
  }
  return 'cafe-interior';
}

export interface StudioPalette {
  bg: number;
  skyTop: string;
  skyBottom: string;
  fogDensity: number;
  floor: number;
  gridMinorA: number;
  gridMinorB: number;
  gridMajorA: number;
  gridMajorB: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  keyIntensity: number;
  rimColor: number;
  rimIntensity: number;
  body: number;
  bodyWarm: number;
  joint: number;
  edge: number;
  edgeOpacity: number;
  shadow: number;
  shadowOpacity: number;
  prop: number;
  lightProp: number;
  foliage: number;
  grass: number;
  snow: number;
  trunk: number;
  water: number;
  road: number;
  sand: number;
  pathLine: number;
  frustum: number;
  camBody: number;
  ruleOfThirdsStroke: string;
}

export const STUDIO_PALETTES: Record<'light' | 'dark', StudioPalette> = {
  light: {
    bg: 0xcbe5fa,
    skyTop: '#5ca9e6',
    skyBottom: '#cbe5fa',
    fogDensity: 0.012,
    floor: 0xf1f4f8,
    gridMinorA: 0xd0dae6,
    gridMinorB: 0xe1e8f0,
    gridMajorA: 0xa2b1c4,
    gridMajorB: 0xc2cedc,
    hemiSky: 0xf8fafc,
    hemiGround: 0xd8dee6,
    hemiIntensity: 1.24,
    keyIntensity: 1.42,
    rimColor: 0x60a5fa,
    rimIntensity: 0.45,
    body: 0xf4f1ea,
    bodyWarm: 0xf8f5ee,
    joint: 0x334155,
    edge: 0x334155,
    edgeOpacity: 0.25,
    shadow: 0x334155,
    shadowOpacity: 0.24,
    prop: 0x64748b,
    lightProp: 0x94a3b8,
    foliage: 0x4d996e,
    grass: 0x76b376,
    snow: 0xf8fafc,
    trunk: 0x7c5c43,
    water: 0x38bdf8,
    road: 0x64748b,
    sand: 0xead8ba,
    pathLine: 0xd97706,
    frustum: 0x0284c7,
    camBody: 0x1e293b,
    ruleOfThirdsStroke: 'rgba(15, 23, 42, 0.22)',
  },
  dark: {
    bg: 0x2a3444,
    skyTop: '#1e293b',
    skyBottom: '#475569',
    fogDensity: 0.02,
    floor: 0x2a3444,
    gridMinorA: 0x3c4a60,
    gridMinorB: 0x323d51,
    gridMajorA: 0x64748b,
    gridMajorB: 0x475569,
    hemiSky: 0xe0f2fe,
    hemiGround: 0x334155,
    hemiIntensity: 1.08,
    keyIntensity: 1.48,
    rimColor: 0x38bdf8,
    rimIntensity: 0.72,
    body: 0xe2e8f0,
    bodyWarm: 0xf1f5f9,
    joint: 0x334155,
    edge: 0x0f172a,
    edgeOpacity: 0.42,
    shadow: 0x0f172a,
    shadowOpacity: 0.34,
    prop: 0x526075,
    lightProp: 0x8393ab,
    foliage: 0x4b8f70,
    grass: 0x3d735b,
    snow: 0xcbd5e1,
    trunk: 0x694d38,
    water: 0x2b7cb3,
    road: 0x334155,
    sand: 0x8c7b64,
    pathLine: 0xf59e0b,
    frustum: 0x38bdf8,
    camBody: 0x111827,
    ruleOfThirdsStroke: 'rgba(255, 255, 255, 0.22)',
  },
};

export function getTimeOfDayLighting(
  timeOfDay: TimeOfDay,
  theme: 'light' | 'dark'
): TimeOfDayLighting {
  const pal = STUDIO_PALETTES[theme];
  switch (timeOfDay) {
    case 'morning':
      return {
        skyTop: theme === 'light' ? '#70b7eb' : '#24344d',
        skyBottom: theme === 'light' ? '#dceefb' : '#4a5d75',
        fogColor: theme === 'light' ? 0xd6eaf8 : 0x2f3e54,
        hemiSky: pal.hemiSky,
        hemiGround: pal.hemiGround,
        hemiIntensity: pal.hemiIntensity,
        keyColor: 0xfff3d6,
        keyIntensity: pal.keyIntensity,
        keyPos: [6.0, 3.6, 4.2],
        rimColor: pal.rimColor,
        rimIntensity: pal.rimIntensity,
        sunColor: 0xfde68a,
        sunY: 2.1,
        lightsOn: false,
      };
    case 'sunset':
      return {
        skyTop: theme === 'light' ? '#6476a8' : '#273254',
        skyBottom: theme === 'light' ? '#f7c188' : '#c97b54',
        fogColor: theme === 'light' ? 0xe8d5c8 : 0x4a3d4f,
        hemiSky: 0xfff8ee,
        hemiGround: theme === 'light' ? 0xbcc4d0 : 0x3b4559,
        hemiIntensity: theme === 'light' ? 1.18 : 1.02,
        keyColor: 0xffc078,
        keyIntensity: 1.48,
        keyPos: [-6.5, 2.5, 3.2],
        rimColor: 0xfb923c,
        rimIntensity: 0.68,
        sunColor: 0xfb923c,
        sunY: 1.55,
        lightsOn: true,
      };
    case 'night':
      return {
        skyTop: '#0f172a',
        skyBottom: '#24344d',
        fogColor: 0x151e30,
        hemiSky: 0x334155,
        hemiGround: 0x0f172a,
        hemiIntensity: 0.78,
        keyColor: 0x93c5fd,
        keyIntensity: 0.72,
        keyPos: [-3.5, 5.5, 4.0],
        rimColor: 0x38bdf8,
        rimIntensity: 0.85,
        sunColor: 0xe2e8f0,
        sunY: 3.6,
        lightsOn: true,
      };
    case 'day':
    default:
      return {
        skyTop: pal.skyTop,
        skyBottom: pal.skyBottom,
        fogColor: pal.bg,
        hemiSky: pal.hemiSky,
        hemiGround: pal.hemiGround,
        hemiIntensity: pal.hemiIntensity,
        keyColor: 0xfffbeb,
        keyIntensity: pal.keyIntensity,
        keyPos: [3.8, 6.8, 4.2],
        rimColor: pal.rimColor,
        rimIntensity: pal.rimIntensity,
        sunColor: 0xfbbf24,
        sunY: 3.4,
        lightsOn: false,
      };
  }
}

export type ProceduralSurfaceKind =
  | 'studio'
  | 'grass'
  | 'asphalt'
  | 'sand'
  | 'wood';

const SURFACE_TEXTURE_CACHE = new Map<string, THREE.CanvasTexture>();

export function createProceduralSurfaceTexture(
  kind: ProceduralSurfaceKind,
  theme: 'light' | 'dark'
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const cacheKey = `${kind}:${theme}`;
  const existing = SURFACE_TEXTURE_CACHE.get(cacheKey);
  if (existing) return existing;

  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  let baseHex = theme === 'light' ? '#f1f4f8' : '#2a3444';
  if (kind === 'grass') baseHex = theme === 'light' ? '#76b376' : '#3d735b';
  else if (kind === 'asphalt') baseHex = theme === 'light' ? '#64748b' : '#273244';
  else if (kind === 'sand') baseHex = theme === 'light' ? '#ead8ba' : '#8c7b64';
  else if (kind === 'wood') baseHex = '#c29b70';

  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, size, size);

  let seed = kind.charCodeAt(0) * 131 + (theme === 'dark' ? 37 : 11);
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  if (kind === 'wood') {
    for (let y = 0; y < size; y += 32) {
      ctx.fillStyle =
        (y / 32) % 2 === 0 ? 'rgba(92, 58, 33, 0.08)' : 'rgba(255, 244, 224, 0.06)';
      ctx.fillRect(0, y, size, 32);
      ctx.fillStyle = 'rgba(72, 42, 20, 0.22)';
      ctx.fillRect(0, y, size, 2);
    }
    for (let i = 0; i < 180; i++) {
      ctx.fillStyle = `rgba(92, 58, 33, ${(0.04 + rand() * 0.08).toFixed(3)})`;
      ctx.fillRect(rand() * size, rand() * size, 18 + rand() * 44, 1.5);
    }
  } else if (kind === 'sand') {
    for (let y = 0; y < size; y += 16) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.beginPath();
      ctx.ellipse(size / 2, y, size * 0.55, 3, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    for (let i = 0; i < 420; i++) {
      ctx.fillStyle =
        rand() > 0.5 ? 'rgba(255,255,255,0.12)' : 'rgba(120,90,60,0.09)';
      ctx.fillRect(rand() * size, rand() * size, 2, 2);
    }
  } else if (kind === 'grass') {
    for (let i = 0; i < 520; i++) {
      ctx.fillStyle =
        rand() > 0.5 ? 'rgba(255,255,255,0.1)' : 'rgba(20,50,30,0.11)';
      ctx.fillRect(rand() * size, rand() * size, 2, 5);
    }
  } else if (kind === 'asphalt') {
    for (let i = 0; i < 650; i++) {
      ctx.fillStyle =
        rand() > 0.5 ? 'rgba(255,255,255,0.07)' : 'rgba(15,23,42,0.12)';
      ctx.fillRect(rand() * size, rand() * size, 2, 2);
    }
  } else {
    // 'studio': 建築模型マットのようなごく繊細な石膏テクスチャ
    for (let i = 0; i < 360; i++) {
      ctx.fillStyle =
        theme === 'light'
          ? `rgba(148, 163, 184, ${(0.03 + rand() * 0.05).toFixed(3)})`
          : `rgba(255, 255, 255, ${(0.015 + rand() * 0.03).toFixed(3)})`;
      ctx.fillRect(rand() * size, rand() * size, 2, 2);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(kind === 'studio' ? 6 : 4, kind === 'studio' ? 6 : 4);
  tex.colorSpace = THREE.SRGBColorSpace;
  SURFACE_TEXTURE_CACHE.set(cacheKey, tex);
  return tex;
}

export function createStudioEnvMap(
  renderer: THREE.WebGLRenderer,
  lighting: TimeOfDayLighting
): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    const grad = ctx.createLinearGradient(0, 0, 0, 64);
    grad.addColorStop(0, lighting.skyTop);
    grad.addColorStop(0.46, lighting.skyBottom);
    grad.addColorStop(0.52, '#ffffff');
    grad.addColorStop(1, '#' + lighting.hemiGround.toString(16).padStart(6, '0'));
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 64);

    const equirectTex = new THREE.CanvasTexture(canvas);
    equirectTex.mapping = THREE.EquirectangularReflectionMapping;
    equirectTex.colorSpace = THREE.SRGBColorSpace;

    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();
    const renderTarget = pmrem.fromEquirectangular(equirectTex);
    equirectTex.dispose();
    pmrem.dispose();
    return renderTarget.texture;
  } catch {
    return null;
  }
}

export function createSkyGradientTexture(
  topHex: string,
  bottomHex: string
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 4;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, topHex);
  grad.addColorStop(1, bottomHex);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 4, 256);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const SHARED_GEOMETRIES = new WeakSet<THREE.BufferGeometry>();

export function disposeObject3D(root: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();

  root.traverse((obj) => {
    const renderable = obj as THREE.Mesh | THREE.Line | THREE.LineSegments;
    if (renderable.geometry && !SHARED_GEOMETRIES.has(renderable.geometry)) {
      geometries.add(renderable.geometry);
    }
    const mat = renderable.material;
    if (Array.isArray(mat)) {
      mat.forEach((m) => materials.add(m));
    } else if (mat) {
      materials.add(mat);
    }
  });

  geometries.forEach((g) => g.dispose());
  materials.forEach((m) => m.dispose());
}

function createEdgeMaterial(palette: StudioPalette, opacityScale = 1): THREE.LineBasicMaterial {
  return new THREE.LineBasicMaterial({
    color: palette.edge,
    transparent: true,
    opacity: Math.min(0.65, palette.edgeOpacity * opacityScale),
  });
}

function addOutlinedMesh(
  parent: THREE.Object3D,
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  edgeMat: THREE.LineBasicMaterial,
  pos: [number, number, number],
  rot?: [number, number, number],
  scale?: [number, number, number],
  castShadow = true,
  receiveShadow = false
): THREE.Mesh {
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(pos[0], pos[1], pos[2]);
  if (rot) mesh.rotation.set(rot[0], rot[1], rot[2]);
  if (scale) mesh.scale.set(scale[0], scale[1], scale[2]);
  mesh.castShadow = castShadow;
  mesh.receiveShadow = receiveShadow;

  const edges = new THREE.EdgesGeometry(geo, 24);
  const lines = new THREE.LineSegments(edges, edgeMat);
  mesh.add(lines);

  parent.add(mesh);
  return mesh;
}

let cachedPineGeos: {
  trunk: THREE.BufferGeometry;
  tiers: { y: number; geo: THREE.BufferGeometry; edge: THREE.BufferGeometry }[];
} | null = null;

function getSharedPineTierGeos() {
  if (cachedPineGeos) return cachedPineGeos;
  const trunk = new THREE.CylinderGeometry(0.055, 0.085, 0.95, 7);
  SHARED_GEOMETRIES.add(trunk);

  const tierSpecs = [
    { y: 1.08, r: 0.54, h: 1.05 },
    { y: 1.65, r: 0.42, h: 0.95 },
    { y: 2.15, r: 0.28, h: 0.8 },
  ];
  const tiers = tierSpecs.map((spec) => {
    const geo = new THREE.ConeGeometry(spec.r, spec.h, 7);
    const edge = new THREE.EdgesGeometry(geo, 24);
    SHARED_GEOMETRIES.add(geo);
    SHARED_GEOMETRIES.add(edge);
    return { y: spec.y, geo, edge };
  });

  cachedPineGeos = { trunk, tiers };
  return cachedPineGeos;
}

function addLayeredPineTree(
  group: THREE.Group,
  x: number,
  z: number,
  scale: number,
  trunkMat: THREE.Material,
  foliageMat: THREE.Material,
  edgeMat: THREE.LineBasicMaterial
) {
  const shared = getSharedPineTierGeos();
  const treeGroup = new THREE.Group();
  treeGroup.position.set(x, 0, z);
  treeGroup.scale.setScalar(scale);

  const trunk = new THREE.Mesh(shared.trunk, trunkMat);
  trunk.position.set(0, 0.48, 0);
  trunk.castShadow = true;
  treeGroup.add(trunk);

  for (const tier of shared.tiers) {
    const cone = new THREE.Mesh(tier.geo, foliageMat);
    cone.position.set(0, tier.y, 0);
    cone.castShadow = true;
    cone.add(new THREE.LineSegments(tier.edge, edgeMat));
    treeGroup.add(cone);
  }
  group.add(treeGroup);
}

function addBroadleafTree(
  group: THREE.Group,
  x: number,
  z: number,
  scale: number,
  trunkMat: THREE.Material,
  foliageMat: THREE.Material,
  edgeMat: THREE.LineBasicMaterial
) {
  const trunk = new THREE.Mesh(
    new THREE.CylinderGeometry(0.06 * scale, 0.09 * scale, 1.3 * scale, 8),
    trunkMat
  );
  trunk.position.set(x, 0.65 * scale, z);
  trunk.castShadow = true;
  group.add(trunk);

  addOutlinedMesh(
    group,
    new THREE.DodecahedronGeometry(0.55 * scale, 0),
    foliageMat,
    edgeMat,
    [x, 1.65 * scale, z],
    undefined,
    [1.05, 0.92, 1.0],
    true,
    false
  );
}

function addBistroTableSet(
  group: THREE.Group,
  x: number,
  z: number,
  woodMat: THREE.Material,
  darkMat: THREE.Material,
  edgeMat: THREE.LineBasicMaterial
) {
  const top = addOutlinedMesh(
    group,
    new THREE.CylinderGeometry(0.38, 0.38, 0.04, 14),
    woodMat,
    edgeMat,
    [x, 0.72, z],
    undefined,
    undefined,
    true,
    true
  );
  void top;

  const leg = new THREE.Mesh(
    new THREE.CylinderGeometry(0.035, 0.045, 0.72, 10),
    darkMat
  );
  leg.position.set(x, 0.36, z);
  leg.castShadow = true;
  group.add(leg);

  const base = new THREE.Mesh(
    new THREE.CylinderGeometry(0.2, 0.22, 0.025, 12),
    darkMat
  );
  base.position.set(x, 0.015, z);
  group.add(base);

  for (const side of [-1, 1]) {
    const cx = x + side * 0.55;
    addOutlinedMesh(
      group,
      new THREE.BoxGeometry(0.32, 0.04, 0.32),
      woodMat,
      edgeMat,
      [cx, 0.44, z],
      undefined,
      undefined,
      true,
      false
    );
    const back = addOutlinedMesh(
      group,
      new THREE.BoxGeometry(0.04, 0.42, 0.3),
      darkMat,
      edgeMat,
      [cx + side * 0.14, 0.65, z],
      undefined,
      undefined,
      true,
      false
    );
    void back;
    for (const lx of [-0.12, 0.12]) {
      for (const lz of [-0.12, 0.12]) {
        const cleg = new THREE.Mesh(
          new THREE.CylinderGeometry(0.016, 0.016, 0.44, 6),
          darkMat
        );
        cleg.position.set(cx + lx, 0.22, z + lz);
        cleg.castShadow = true;
        group.add(cleg);
      }
    }
  }
}

export interface MannequinRig {
  root: THREE.Group;
  headGroup: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  leftKnee: THREE.Group;
  rightKnee: THREE.Group;
  floorMarkers: THREE.Group;
}

export function applyMannequinAnimation(
  rig: MannequinRig | null,
  walkZ: number,
  progress: number,
  isMovingShot: boolean,
  actorPose?: ActorPose,
  baseHeadYaw = 0
): void {
  if (!rig) return;
  if (typeof rig.root.userData.baseYawRad !== 'number') {
    rig.root.userData.baseYawRad = rig.root.rotation.y;
  }
  const baseYaw = rig.root.userData.baseYawRad as number;
  const resolved = resolveActorPoseAngles(actorPose);

  if (!resolved.isCustomPose) {
    rig.root.rotation.y = baseYaw;
    rig.root.userData.poseOffsetY = 0;
    rig.root.position.y = 0;
    rig.floorMarkers.position.y = 0;
    rig.headGroup.rotation.x = 0;
    rig.headGroup.rotation.y = baseHeadYaw;
    rig.leftArm.rotation.z = 0;
    rig.rightArm.rotation.z = 0;
    rig.leftKnee.rotation.x = 0;
    rig.rightKnee.rotation.x = 0;

    if (isMovingShot || Math.abs(walkZ) > 0.01) {
      const phase = progress * Math.PI * 2 * 1.4 + walkZ * 2.2;
      const swing = Math.sin(phase) * 0.42;
      rig.leftLeg.rotation.x = swing;
      rig.rightLeg.rotation.x = -swing;
      rig.leftArm.rotation.x = -swing * 0.72;
      rig.rightArm.rotation.x = swing * 0.72;
    } else {
      const idleSway = Math.sin(progress * Math.PI * 2) * 0.04;
      rig.leftLeg.rotation.x = 0;
      rig.rightLeg.rotation.x = 0;
      rig.leftArm.rotation.x = idleSway;
      rig.rightArm.rotation.x = -idleSway;
    }
    return;
  }

  rig.root.rotation.y = baseYaw + resolved.bodyYawRad;
  rig.root.userData.poseOffsetY = resolved.hipOffsetY;
  rig.root.position.y = resolved.hipOffsetY;
  rig.floorMarkers.position.y = -resolved.hipOffsetY;
  rig.headGroup.rotation.x = resolved.headPitchRad;
  rig.headGroup.rotation.y = resolved.hasCustomHeadYaw
    ? resolved.headYawRad
    : baseHeadYaw + resolved.headYawRad;

  if (resolved.isWalkingPose) {
    const phase = progress * Math.PI * 2 * 1.4 + walkZ * 2.2;
    const swing = Math.sin(phase) * 0.42;
    rig.leftLeg.rotation.x = swing;
    rig.rightLeg.rotation.x = -swing;
    rig.leftKnee.rotation.x = 0;
    rig.rightKnee.rotation.x = 0;
    rig.leftArm.rotation.x = -swing * 0.72 + resolved.leftArmPitchRad;
    rig.rightArm.rotation.x = swing * 0.72 + resolved.rightArmPitchRad;
    rig.leftArm.rotation.z = resolved.leftArmRollRad;
    rig.rightArm.rotation.z = resolved.rightArmRollRad;
    return;
  }

  const idleSway = Math.sin(progress * Math.PI * 2) * 0.03;
  const waveOffset =
    actorPose?.preset === 'waving'
      ? Math.sin(progress * Math.PI * 4) * 0.22
      : 0;
  rig.leftLeg.rotation.x = resolved.leftLegPitchRad;
  rig.rightLeg.rotation.x = resolved.rightLegPitchRad;
  rig.leftKnee.rotation.x = resolved.leftKneePitchRad;
  rig.rightKnee.rotation.x = resolved.rightKneePitchRad;
  rig.leftArm.rotation.x = resolved.leftArmPitchRad + idleSway;
  rig.leftArm.rotation.z = resolved.leftArmRollRad;
  rig.rightArm.rotation.x = resolved.rightArmPitchRad - idleSway;
  rig.rightArm.rotation.z = resolved.rightArmRollRad + waveOffset;
}

export function createArticulatedMannequin(
  opacity = 1.0,
  scale = 1.0,
  palette: StudioPalette = STUDIO_PALETTES.light
): MannequinRig {
  const root = new THREE.Group();

  const bodyMat = new THREE.MeshStandardMaterial({
    color: palette.body,
    roughness: 0.46,
    metalness: 0.06,
    transparent: opacity < 1,
    opacity,
  });

  const jointMat = new THREE.MeshStandardMaterial({
    color: palette.joint,
    roughness: 0.52,
    metalness: 0.16,
    transparent: opacity < 1,
    opacity,
  });

  const edgeMat = createEdgeMaterial(palette, opacity < 1 ? 0.55 : 0.9);

  const floorMarkers = new THREE.Group();
  root.add(floorMarkers);

  const contactShadow = new THREE.Mesh(
    new THREE.CircleGeometry(0.28, 20),
    new THREE.MeshBasicMaterial({
      color: palette.shadow,
      transparent: true,
      opacity: palette.shadowOpacity,
      depthWrite: false,
    })
  );
  contactShadow.rotation.x = -Math.PI / 2;
  contactShadow.position.y = 0.004;
  floorMarkers.add(contactShadow);

  const visorMat = new THREE.MeshStandardMaterial({
    color: 0xf59e0b,
    emissive: 0xd97706,
    emissiveIntensity: 0.25,
    roughness: 0.25,
    metalness: 0.35,
  });

  const addBodyMesh = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    pos: [number, number, number],
    target: THREE.Group = root,
    scaleVec?: [number, number, number],
    rot?: [number, number, number],
    withEdge = false
  ) => {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(pos[0], pos[1], pos[2]);
    if (scaleVec) mesh.scale.set(scaleVec[0], scaleVec[1], scaleVec[2]);
    if (rot) mesh.rotation.set(rot[0], rot[1], rot[2]);
    mesh.castShadow = true;
    if (withEdge) {
      mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo, 28), edgeMat));
    }
    target.add(mesh);
    return mesh;
  };

  // 首から上を回転可能にするグループ（振り返りショット対応）
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 1.5, 0);
  addBodyMesh(
    new THREE.SphereGeometry(0.115, 20, 16),
    bodyMat,
    [0, 0.12, 0],
    headGroup,
    [0.92, 1.12, 0.98]
  );
  // バイザーバンド（正面＋横から識別しやすいラップバンド）
  addBodyMesh(
    new THREE.CylinderGeometry(0.108, 0.108, 0.048, 16),
    jointMat,
    [0, 0.13, 0],
    headGroup,
    [0.94, 1, 1.0]
  );
  addBodyMesh(
    new THREE.BoxGeometry(0.145, 0.048, 0.062),
    visorMat,
    [0, 0.13, 0.088],
    headGroup
  );
  root.add(headGroup);

  addBodyMesh(
    new THREE.CylinderGeometry(0.045, 0.05, 0.09, 12),
    jointMat,
    [0, 1.49, 0]
  );
  addBodyMesh(
    new THREE.CylinderGeometry(0.17, 0.13, 0.34, 14),
    bodyMat,
    [0, 1.28, 0],
    root,
    [1.15, 1, 0.72],
    undefined,
    true
  );
  addBodyMesh(
    new THREE.BoxGeometry(0.18, 0.14, 0.03),
    jointMat,
    [0, 1.31, 0.11]
  );
  addBodyMesh(
    new THREE.CylinderGeometry(0.12, 0.13, 0.18, 12),
    jointMat,
    [0, 1.04, 0],
    root,
    [1.05, 1, 0.68]
  );
  addBodyMesh(
    new THREE.CylinderGeometry(0.135, 0.12, 0.16, 14),
    bodyMat,
    [0, 0.89, 0],
    root,
    [1.1, 1, 0.75],
    undefined,
    true
  );

  const leftArm = new THREE.Group();
  leftArm.position.set(-0.23, 1.41, 0);
  const rightArm = new THREE.Group();
  rightArm.position.set(0.23, 1.41, 0);
  const leftLeg = new THREE.Group();
  leftLeg.position.set(-0.1, 0.81, 0);
  const rightLeg = new THREE.Group();
  rightLeg.position.set(0.1, 0.81, 0);
  const leftKnee = new THREE.Group();
  leftKnee.position.set(0, -0.4, 0.01);
  const rightKnee = new THREE.Group();
  rightKnee.position.set(0, -0.4, 0.01);
  leftLeg.add(leftKnee);
  rightLeg.add(rightKnee);
  root.add(leftArm, rightArm, leftLeg, rightLeg);

  for (const side of [-1, 1] as const) {
    const armGroup = side === -1 ? leftArm : rightArm;
    const legGroup = side === -1 ? leftLeg : rightLeg;
    const kneeGroup = side === -1 ? leftKnee : rightKnee;

    addBodyMesh(new THREE.SphereGeometry(0.058, 14, 14), jointMat, [0, 0, 0], armGroup);
    addBodyMesh(
      new THREE.CylinderGeometry(0.046, 0.038, 0.27, 10),
      bodyMat,
      [side * 0.02, -0.16, -0.01],
      armGroup,
      undefined,
      [0, 0, side * -0.08],
      true
    );
    addBodyMesh(
      new THREE.SphereGeometry(0.042, 12, 12),
      jointMat,
      [side * 0.03, -0.31, -0.01],
      armGroup
    );
    addBodyMesh(
      new THREE.CylinderGeometry(0.036, 0.03, 0.25, 10),
      bodyMat,
      [side * 0.03, -0.46, 0.02],
      armGroup,
      undefined,
      [0.12, 0, 0],
      true
    );

    addBodyMesh(new THREE.SphereGeometry(0.055, 12, 12), jointMat, [0, 0, 0], legGroup);
    addBodyMesh(
      new THREE.CylinderGeometry(0.068, 0.052, 0.38, 12),
      bodyMat,
      [0, -0.2, 0],
      legGroup,
      undefined,
      undefined,
      true
    );
    addBodyMesh(
      new THREE.SphereGeometry(0.05, 12, 12),
      jointMat,
      [0, 0, 0],
      kneeGroup
    );
    addBodyMesh(
      new THREE.CylinderGeometry(0.048, 0.036, 0.37, 12),
      bodyMat,
      [0, -0.2, -0.01],
      kneeGroup,
      undefined,
      undefined,
      true
    );
    addBodyMesh(
      new THREE.BoxGeometry(0.08, 0.05, 0.18),
      jointMat,
      [0, -0.385, 0.03],
      kneeGroup
    );
  }

  // 足元の正面方向コーン矢印（+Z方向＝正面がどこか俯瞰で一目でわかる）
  const dirCone = new THREE.Mesh(
    new THREE.ConeGeometry(0.075, 0.2, 12),
    new THREE.MeshBasicMaterial({ color: 0x38bdf8 })
  );
  dirCone.rotation.x = Math.PI / 2;
  dirCone.position.set(0, 0.02, 0.42);
  floorMarkers.add(dirCone);

  root.scale.setScalar(scale);
  return {
    root,
    headGroup,
    leftArm,
    rightArm,
    leftLeg,
    rightLeg,
    leftKnee,
    rightKnee,
    floorMarkers,
  };
}

function addForegroundBotanicalCluster(
  group: THREE.Group,
  x: number,
  z: number,
  palette: StudioPalette,
  trunkMat: THREE.Material,
  foliageMat: THREE.Material,
  edgeMat: THREE.LineBasicMaterial
): void {
  const cluster = new THREE.Group();
  cluster.position.set(x, 0, z);

  const petalMat = new THREE.MeshStandardMaterial({
    color: 0xfde68a,
    roughness: 0.42,
    metalness: 0.04,
    flatShading: true,
  });
  const blossomCoralMat = new THREE.MeshStandardMaterial({
    color: 0xfba48c,
    roughness: 0.45,
    metalness: 0.04,
    flatShading: true,
  });
  const centerMat = new THREE.MeshStandardMaterial({
    color: 0xd97706,
    roughness: 0.35,
  });

  const stems = [
    { ox: -0.06, oz: 0.04, h: 1.24, tiltX: -0.08, tiltZ: 0.08, mat: blossomCoralMat },
    { ox: 0.04, oz: -0.04, h: 1.32, tiltX: 0.06, tiltZ: -0.05, mat: petalMat },
    { ox: -0.14, oz: -0.03, h: 1.12, tiltX: -0.04, tiltZ: 0.14, mat: petalMat },
  ];

  for (const st of stems) {
    const stem = new THREE.Mesh(
      new THREE.CylinderGeometry(0.012, 0.018, st.h, 7),
      foliageMat
    );
    stem.position.set(st.ox, st.h / 2, st.oz);
    stem.rotation.set(st.tiltX, 0, st.tiltZ);
    stem.castShadow = true;
    cluster.add(stem);

    const tipX = st.ox - Math.sin(st.tiltZ) * st.h * 0.45;
    const tipY = st.h;
    const tipZ = st.oz + Math.sin(st.tiltX) * st.h * 0.45;

    for (let p = 0; p < 5; p++) {
      const ang = (p / 5) * Math.PI * 2;
      addOutlinedMesh(
        cluster,
        new THREE.SphereGeometry(0.042, 8, 6),
        st.mat,
        edgeMat,
        [tipX + Math.cos(ang) * 0.045, tipY, tipZ + Math.sin(ang) * 0.045],
        [0.25, ang, 0],
        [1.1, 0.55, 1.3],
        true,
        false
      );
    }
    const bud = new THREE.Mesh(new THREE.SphereGeometry(0.026, 8, 8), centerMat);
    bud.position.set(tipX, tipY + 0.012, tipZ);
    cluster.add(bud);

    addOutlinedMesh(
      cluster,
      new THREE.BoxGeometry(0.11, 0.016, 0.048),
      foliageMat,
      edgeMat,
      [st.ox + 0.045, st.h * 0.72, st.oz],
      [0.15, 0.4, 0.35],
      undefined,
      true,
      false
    );
  }

  // 足元の小さな木製プランター/切り株台座
  addOutlinedMesh(
    cluster,
    new THREE.CylinderGeometry(0.14, 0.17, 0.18, 9),
    trunkMat,
    edgeMat,
    [-0.04, 0.09, 0],
    undefined,
    undefined,
    true,
    true
  );
  void palette;
  group.add(cluster);
}

export function createCinemaCameraRig(
  palette: StudioPalette,
  theme: 'light' | 'dark'
): THREE.Group {
  const rig = new THREE.Group();

  const bodyMat = new THREE.MeshStandardMaterial({
    color: palette.camBody,
    roughness: 0.32,
    metalness: 0.45,
  });
  const metalMat = new THREE.MeshStandardMaterial({
    color: 0x94a3b8,
    roughness: 0.28,
    metalness: 0.72,
  });

  const body = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.18, 0.22), bodyMat);
  body.castShadow = true;
  rig.add(body);

  // シネマカメラ風の上部ツインマガジンリール
  for (const rz of [-0.045, 0.06]) {
    const reel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.068, 0.068, 0.055, 16),
      bodyMat
    );
    reel.rotation.z = Math.PI / 2;
    reel.position.set(0, 0.14, rz);
    reel.castShadow = true;
    rig.add(reel);
  }

  // マットボックス＋レンズ鏡筒
  const lensBarrel = new THREE.Mesh(
    new THREE.CylinderGeometry(0.055, 0.065, 0.14, 16),
    metalMat
  );
  lensBarrel.rotation.x = Math.PI / 2;
  lensBarrel.position.z = -0.16;
  lensBarrel.castShadow = true;
  rig.add(lensBarrel);

  const matteBox = new THREE.Mesh(
    new THREE.BoxGeometry(0.16, 0.12, 0.06),
    bodyMat
  );
  matteBox.position.z = -0.23;
  matteBox.castShadow = true;
  rig.add(matteBox);

  const frustumPts = [
    new THREE.Vector3(0, 0, -0.25),
    new THREE.Vector3(-0.75, 0.46, -1.85),
    new THREE.Vector3(0, 0, -0.25),
    new THREE.Vector3(0.75, 0.46, -1.85),
    new THREE.Vector3(0, 0, -0.25),
    new THREE.Vector3(0.75, -0.46, -1.85),
    new THREE.Vector3(0, 0, -0.25),
    new THREE.Vector3(-0.75, -0.46, -1.85),
    new THREE.Vector3(-0.75, 0.46, -1.85),
    new THREE.Vector3(0.75, 0.46, -1.85),
    new THREE.Vector3(0.75, 0.46, -1.85),
    new THREE.Vector3(0.75, -0.46, -1.85),
    new THREE.Vector3(0.75, -0.46, -1.85),
    new THREE.Vector3(-0.75, -0.46, -1.85),
    new THREE.Vector3(-0.75, -0.46, -1.85),
    new THREE.Vector3(-0.75, 0.46, -1.85),
  ];
  rig.add(
    new THREE.LineSegments(
      new THREE.BufferGeometry().setFromPoints(frustumPts),
      new THREE.LineBasicMaterial({
        color: palette.frustum,
        transparent: true,
        opacity: theme === 'light' ? 0.78 : 0.65,
      })
    )
  );

  return rig;
}

export function createTrajectoryTube(
  points: THREE.Vector3[],
  palette: StudioPalette
): THREE.Mesh | null {
  if (points.length < 2) return null;

  const deduped: THREE.Vector3[] = [points[0].clone()];
  let totalLen = 0;
  for (let i = 1; i < points.length; i++) {
    const d = points[i].distanceTo(deduped[deduped.length - 1]);
    if (d > 0.002) {
      totalLen += d;
      deduped.push(points[i].clone());
    }
  }
  if (deduped.length < 2 || totalLen < 0.06) {
    return null;
  }

  const curve = new THREE.CatmullRomCurve3(deduped);
  const tubeGeo = new THREE.TubeGeometry(curve, 44, 0.026, 8, false);
  const tubeMat = new THREE.MeshStandardMaterial({
    color: palette.pathLine,
    emissive: palette.pathLine,
    emissiveIntensity: 0.35,
    roughness: 0.32,
    metalness: 0.25,
  });
  const mesh = new THREE.Mesh(tubeGeo, tubeMat);
  mesh.castShadow = true;
  return mesh;
}

export function addStagePathway(
  stageGroup: THREE.Group,
  pathStyle: StagePathStyle,
  pathMat: THREE.Material,
  edgeMat: THREE.LineBasicMaterial,
  width = 2.2
): void {
  if (pathStyle === 'straight') {
    const pathGeo = new THREE.PlaneGeometry(width, 14);
    pathGeo.rotateX(-Math.PI / 2);
    const pathMesh = new THREE.Mesh(pathGeo, pathMat);
    pathMesh.position.set(0, 0.005, -2.2);
    pathMesh.receiveShadow = true;
    stageGroup.add(pathMesh);
    return;
  }

  if (pathStyle === 'curve') {
    const segments = 14;
    for (let i = 0; i < segments; i++) {
      const t = i / (segments - 1);
      const z = 2.4 - t * 9.8;
      const x = -Math.pow(t, 1.55) * 2.2;
      const nextT = Math.min(1, (i + 1) / (segments - 1));
      const nextZ = 2.4 - nextT * 9.8;
      const nextX = -Math.pow(nextT, 1.55) * 2.2;
      const yaw = Math.atan2(nextX - x, nextZ - z);

      const segMesh = new THREE.Mesh(
        new THREE.BoxGeometry(width, 0.04, 1.05),
        pathMat
      );
      segMesh.position.set(x, 0.02, z);
      segMesh.rotation.y = yaw;
      segMesh.receiveShadow = true;
      stageGroup.add(segMesh);
    }
    return;
  }

  if (pathStyle === 'stairs') {
    const stepCount = 8;
    const stepDepth = 0.62;
    const stepRise = 0.14;
    for (let i = 0; i < stepCount; i++) {
      const h = (i + 1) * stepRise;
      const z = -1.1 - i * stepDepth;
      addOutlinedMesh(
        stageGroup,
        new THREE.BoxGeometry(width + 0.3, h, stepDepth + 0.04),
        pathMat,
        edgeMat,
        [0, h / 2, z],
        undefined,
        undefined,
        true,
        true
      );
    }
    // 左右の手すり柱
    for (const side of [-1, 1]) {
      const railX = side * (width / 2 + 0.18);
      for (const [pz, py] of [
        [-1.1, 0.48],
        [-3.4, 0.9],
        [-5.5, 1.35],
      ]) {
        addOutlinedMesh(
          stageGroup,
          new THREE.CylinderGeometry(0.035, 0.04, 0.78, 8),
          pathMat,
          edgeMat,
          [railX, py, pz],
          undefined,
          undefined,
          true,
          false
        );
      }
    }
    return;
  }

  // plaza（広場）
  const plazaGeo = new THREE.PlaneGeometry(8.2, 10.5);
  plazaGeo.rotateX(-Math.PI / 2);
  const plazaMesh = new THREE.Mesh(plazaGeo, pathMat);
  plazaMesh.position.set(0, 0.005, -1.8);
  plazaMesh.receiveShadow = true;
  stageGroup.add(plazaMesh);
}

export function addForegroundFramingProps(
  stageGroup: THREE.Group,
  framing: ForegroundFramingStyle,
  woodMat: THREE.Material,
  foliageMat: THREE.Material,
  trunkMat: THREE.Material,
  edgeMat: THREE.LineBasicMaterial
): void {
  if (framing === 'none') return;

  if (framing === 'gate') {
    for (const side of [-1, 1]) {
      addOutlinedMesh(
        stageGroup,
        new THREE.BoxGeometry(0.24, 2.55, 0.24),
        woodMat,
        edgeMat,
        [side * 1.38, 1.275, 1.35],
        undefined,
        undefined,
        true,
        true
      );
    }
    addOutlinedMesh(
      stageGroup,
      new THREE.BoxGeometry(3.2, 0.24, 0.3),
      woodMat,
      edgeMat,
      [0, 2.58, 1.35],
      undefined,
      undefined,
      true,
      false
    );
    return;
  }

  // leaves（手前左右の前ボケ枝葉）
  const branches: [number, number, number, number][] = [
    [-1.28, 1.95, 1.15, 0.38],
    [-1.02, 2.15, 1.08, 0.28],
    [1.32, 1.65, 1.05, 0.35],
    [1.08, 1.9, 1.18, 0.26],
  ];
  for (const [bx, by, bz, r] of branches) {
    addOutlinedMesh(
      stageGroup,
      new THREE.IcosahedronGeometry(r, 1),
      foliageMat,
      edgeMat,
      [bx, by, bz],
      undefined,
      undefined,
      true,
      false
    );
  }
  addOutlinedMesh(
    stageGroup,
    new THREE.CylinderGeometry(0.035, 0.055, 0.9, 6),
    trunkMat,
    edgeMat,
    [-1.42, 1.65, 1.18],
    [0, 0, -0.55],
    undefined,
    true,
    false
  );
  addOutlinedMesh(
    stageGroup,
    new THREE.CylinderGeometry(0.035, 0.055, 0.85, 6),
    trunkMat,
    edgeMat,
    [1.45, 1.4, 1.1],
    [0, 0, 0.52],
    undefined,
    true,
    false
  );
}

export function populateStageProps(
  stageGroup: THREE.Group,
  stageType: StageSceneType,
  options: {
    showPerson: boolean;
    showSubActor: boolean;
    isTwoPerson: boolean;
    hasLandmark: boolean;
    isSilhouetteForeground: boolean;
    faceBackdrop: boolean;
    isHoldingHands: boolean;
  },
  palette: StudioPalette,
  locationTags?: string[],
  shotMeta?: ShotBackdropCue,
  forcedBackdrop?: LocationBackdropType,
  timeOfDay?: TimeOfDay,
  stageStyleOptions?: {
    pathStyle?: StagePathStyle;
    foregroundFraming?: ForegroundFramingStyle;
    skipGenericBackdrop?: boolean;
  }
): {
  mainActor: THREE.Group | null;
  partnerActor: THREE.Group | null;
  mainHead: THREE.Group | null;
  mainRig: MannequinRig | null;
  partnerRig: MannequinRig | null;
  baseActorZ: number;
  backdrop: LocationBackdropType;
} {
  disposeObject3D(stageGroup);
  while (stageGroup.children.length > 0) {
    stageGroup.remove(stageGroup.children[0]);
  }

  const backdrop =
    forcedBackdrop || resolveLocationBackdrop(locationTags, stageType, shotMeta);
  const pathStyle: StagePathStyle = stageStyleOptions?.pathStyle || 'straight';
  const foregroundFraming: ForegroundFramingStyle =
    stageStyleOptions?.foregroundFraming || 'none';
  const skipGenericBackdrop = Boolean(stageStyleOptions?.skipGenericBackdrop);
  const themeMode: 'light' | 'dark' =
    palette === STUDIO_PALETTES.dark ? 'dark' : 'light';
  const effectiveTime = resolveTimeOfDay(timeOfDay, locationTags);
  const lighting = getTimeOfDayLighting(effectiveTime, themeMode);
  const isNight = effectiveTime === 'night' || backdrop === 'night-city';
  const lightsOn = lighting.lightsOn || backdrop === 'night-city';
  const sunMat = new THREE.MeshBasicMaterial({ color: lighting.sunColor });
  const grassTex = createProceduralSurfaceTexture('grass', themeMode);
  const asphaltTex = createProceduralSurfaceTexture('asphalt', themeMode);
  const sandTex = createProceduralSurfaceTexture('sand', themeMode);
  const woodTex = createProceduralSurfaceTexture('wood', themeMode);

  const edgeMat = createEdgeMaterial(palette);
  const propMat = new THREE.MeshStandardMaterial({
    color: palette.prop,
    roughness: 0.72,
    metalness: 0.06,
    flatShading: true,
  });
  const lightPropMat = new THREE.MeshStandardMaterial({
    color: palette.lightProp,
    roughness: 0.56,
    metalness: 0.06,
    flatShading: true,
  });
  const foliageMat = new THREE.MeshStandardMaterial({
    color: palette.foliage,
    roughness: 0.78,
    metalness: 0.04,
    flatShading: true,
  });
  const grassMat = new THREE.MeshStandardMaterial({
    color: grassTex ? 0xffffff : palette.grass,
    map: grassTex || undefined,
    roughness: 0.88,
    metalness: 0.02,
    flatShading: true,
  });
  const snowMat = new THREE.MeshStandardMaterial({
    color: palette.snow,
    roughness: 0.65,
    metalness: 0.04,
    flatShading: true,
  });
  const trunkMat = new THREE.MeshStandardMaterial({
    color: palette.trunk,
    roughness: 0.85,
    metalness: 0.03,
    flatShading: true,
  });
  const woodMat = new THREE.MeshStandardMaterial({
    color: 0xa67c52,
    roughness: 0.72,
    metalness: 0.04,
    flatShading: true,
  });
  const creamMat = new THREE.MeshStandardMaterial({
    color: palette.bodyWarm,
    roughness: 0.68,
    metalness: 0.04,
    flatShading: true,
  });
  const warmAccentMat = new THREE.MeshBasicMaterial({
    color: 0xfbbf24,
  });

  let mainActor: THREE.Group | null = null;
  let partnerActor: THREE.Group | null = null;
  let mainHead: THREE.Group | null = null;
  let mainRig: MannequinRig | null = null;
  let partnerRig: MannequinRig | null = null;
  const baseActorZ = options.hasLandmark && options.showPerson ? 0.25 : 0;

  if (options.showPerson) {
    const actorOpacity = options.isSilhouetteForeground ? 0.9 : 1.0;
    const actor = createArticulatedMannequin(actorOpacity, 1.0, palette);
    mainRig = actor;
    mainActor = actor.root;
    mainHead = actor.headGroup;

    if (options.isTwoPerson) {
      const gapX = options.isHoldingHands ? 0.27 : 0.34;
      mainActor.position.set(-gapX, 0, baseActorZ);
      const partner = createArticulatedMannequin(actorOpacity, 0.94, palette);
      partnerRig = partner;
      partnerActor = partner.root;
      partnerActor.position.set(gapX, 0, baseActorZ);
      if (options.faceBackdrop) {
        mainActor.rotation.y = Math.PI;
        partnerActor.rotation.y = Math.PI;
      }
      stageGroup.add(partnerActor);

      // 繋ぐ手元ショット時は2人の間の手元に繋ぎ手ジョイントを添える
      if (options.isHoldingHands) {
        const handBridge = new THREE.Mesh(
          new THREE.CylinderGeometry(0.032, 0.032, 0.18, 10),
          lightPropMat
        );
        handBridge.rotation.z = Math.PI / 2;
        handBridge.position.set(0, 0.86, baseActorZ + 0.02);
        handBridge.castShadow = true;
        stageGroup.add(handBridge);

        const handKnot = new THREE.Mesh(
          new THREE.SphereGeometry(0.048, 12, 12),
          warmAccentMat
        );
        handKnot.position.set(0, 0.86, baseActorZ + 0.02);
        stageGroup.add(handKnot);
      }
    } else if (options.faceBackdrop) {
      mainActor.position.set(options.hasLandmark ? 0.2 : 0, 0, baseActorZ);
      mainActor.rotation.y = Math.PI;
    }

    stageGroup.add(mainActor);
  }

  // ランドマーク塔（クリスマスツリー・タワー等指定時。神社・お寺の参道や実地図時は置かない）
  if (
    options.hasLandmark &&
    backdrop !== 'shrine' &&
    backdrop !== 'temple' &&
    !skipGenericBackdrop
  ) {
    const landmarkGroup = new THREE.Group();
    const landmarkX = options.isTwoPerson ? 0.6 : options.showPerson ? -0.4 : 0;
    landmarkGroup.position.set(landmarkX, 0, -4.6);

    addOutlinedMesh(
      landmarkGroup,
      new THREE.CylinderGeometry(0.11, 0.65, 4.5, 8),
      propMat,
      edgeMat,
      [0, 2.25, 0],
      undefined,
      undefined,
      true,
      false
    );

    for (const ring of [
      { y: 1.35, r: 0.48 },
      { y: 2.35, r: 0.36 },
      { y: 3.3, r: 0.24 },
    ]) {
      const glowRing = new THREE.Mesh(
        new THREE.TorusGeometry(ring.r, 0.028, 8, 24),
        warmAccentMat
      );
      glowRing.rotation.x = Math.PI / 2;
      glowRing.position.y = ring.y;
      landmarkGroup.add(glowRing);
    }

    const topStar = new THREE.Mesh(
      new THREE.SphereGeometry(0.15, 14, 14),
      warmAccentMat
    );
    topStar.position.y = 4.62;
    landmarkGroup.add(topStar);

    stageGroup.add(landmarkGroup);
  }

  const isSeatedTableAcross = shotMeta?.cameraWorkId === 'table-across';

  if (
    stageType === 'person' &&
    options.showPerson &&
    options.showSubActor &&
    !options.isTwoPerson &&
    !isSeatedTableAcross
  ) {
    const { root: subActor } = createArticulatedMannequin(0.48, 0.94, palette);
    subActor.position.set(-0.42, 0, 0.48);
    subActor.rotation.y = 0.25;
    stageGroup.add(subActor);
  }

  // 対面テーブル越しカット専用：着座チェア＋正面テーブル＋相手側/手前前ボケのカップ類
  if (isSeatedTableAcross) {
    const chairSeatXs = options.isTwoPerson ? [-0.34, 0.34] : [0];
    for (const cx of chairSeatXs) {
      // 座面
      addOutlinedMesh(
        stageGroup,
        new THREE.BoxGeometry(0.46, 0.05, 0.44),
        woodMat,
        edgeMat,
        [cx, 0.43, -0.04],
        undefined,
        undefined,
        true,
        true
      );
      // 背もたれ
      addOutlinedMesh(
        stageGroup,
        new THREE.BoxGeometry(0.46, 0.44, 0.05),
        woodMat,
        edgeMat,
        [cx, 0.67, -0.24],
        undefined,
        undefined,
        true,
        false
      );
      // 4本脚
      for (const lx of [-0.19, 0.19]) {
        for (const lz of [-0.21, 0.14]) {
          addOutlinedMesh(
            stageGroup,
            new THREE.CylinderGeometry(0.02, 0.018, 0.43, 8),
            propMat,
            edgeMat,
            [cx + lx, 0.215, lz],
            undefined,
            undefined,
            true,
            false
          );
        }
      }
    }

    const tableW = options.isTwoPerson ? 1.44 : 1.12;
    const tableD = 0.72;
    const tableZ = 0.62;
    // 天板
    addOutlinedMesh(
      stageGroup,
      new THREE.BoxGeometry(tableW, 0.055, tableD),
      woodMat,
      edgeMat,
      [0, 0.74, tableZ],
      undefined,
      undefined,
      true,
      true
    );
    // テーブル脚＆ベース
    addOutlinedMesh(
      stageGroup,
      new THREE.CylinderGeometry(0.05, 0.06, 0.72, 12),
      propMat,
      edgeMat,
      [0, 0.36, tableZ],
      undefined,
      undefined,
      true,
      false
    );
    addOutlinedMesh(
      stageGroup,
      new THREE.CylinderGeometry(0.28, 0.3, 0.03, 14),
      propMat,
      edgeMat,
      [0, 0.015, tableZ],
      undefined,
      undefined,
      true,
      false
    );

    const cupAccentMat = new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      roughness: 0.3,
    });
    // 相手側のソーサー＆カップ（正面人物の手元）
    const partnerCupXs = options.isTwoPerson ? [-0.34, 0.34] : [-0.14];
    for (const px of partnerCupXs) {
      addOutlinedMesh(
        stageGroup,
        new THREE.CylinderGeometry(0.095, 0.085, 0.018, 12),
        creamMat,
        edgeMat,
        [px, 0.778, 0.45],
        undefined,
        undefined,
        true,
        false
      );
      addOutlinedMesh(
        stageGroup,
        new THREE.CylinderGeometry(0.052, 0.042, 0.11, 12),
        cupAccentMat,
        edgeMat,
        [px, 0.835, 0.45],
        undefined,
        undefined,
        true,
        false
      );
    }

    // 相手側プレート
    addOutlinedMesh(
      stageGroup,
      new THREE.CylinderGeometry(0.13, 0.11, 0.02, 14),
      creamMat,
      edgeMat,
      [options.isTwoPerson ? 0 : 0.18, 0.78, 0.48],
      undefined,
      undefined,
      true,
      false
    );

    // カメラ手前側の前ボケ用グラス／カップ＆ソーサー
    addOutlinedMesh(
      stageGroup,
      new THREE.CylinderGeometry(0.095, 0.085, 0.018, 12),
      creamMat,
      edgeMat,
      [0.24, 0.778, 0.82],
      undefined,
      undefined,
      true,
      false
    );
    addOutlinedMesh(
      stageGroup,
      new THREE.CylinderGeometry(0.05, 0.042, 0.13, 12),
      lightPropMat,
      edgeMat,
      [0.24, 0.845, 0.82],
      undefined,
      undefined,
      true,
      false
    );
  }

  if (!skipGenericBackdrop) {
  if (backdrop === 'cafe-interior') {
    if (stageType === 'table') {
      if (mainActor && partnerActor) {
        mainActor.position.set(-0.36, -0.25, -0.42);
        partnerActor.position.set(0.36, -0.25, -0.42);
      } else if (mainActor) {
        mainActor.position.set(0, -0.25, -0.45);
      }
    }

    // 温かい木目フロア
    const interiorFloorGeo = new THREE.PlaneGeometry(8.8, 7.6);
    interiorFloorGeo.rotateX(-Math.PI / 2);
    const interiorFloor = new THREE.Mesh(
      interiorFloorGeo,
      new THREE.MeshStandardMaterial({
        color: woodTex ? 0xffffff : 0xc29b70,
        map: woodTex || undefined,
        roughness: 0.78,
        metalness: 0.04,
      })
    );
    interiorFloor.position.set(0, 0.004, -0.8);
    interiorFloor.receiveShadow = true;
    stageGroup.add(interiorFloor);

    // 背面＆左側のカフェ壁（白い人物が溶け込まないよう少しトーンを落とす）
    const cafeWallMat = new THREE.MeshStandardMaterial({
      color: themeMode === 'dark' ? 0x6f6458 : 0xb5a695,
      roughness: 0.88,
      metalness: 0.03,
      flatShading: true,
    });
    addOutlinedMesh(
      stageGroup,
      new THREE.BoxGeometry(8.6, 3.6, 0.14),
      cafeWallMat,
      edgeMat,
      [0, 1.8, -3.5],
      undefined,
      undefined,
      true,
      true
    );
    addOutlinedMesh(
      stageGroup,
      new THREE.BoxGeometry(0.14, 3.6, 6.8),
      cafeWallMat,
      edgeMat,
      [-3.4, 1.8, -0.4],
      undefined,
      undefined,
      true,
      true
    );

    // 窓枠＆落ち着いた外光プレート（左壁＋奥右）
    const windowGlowMat = new THREE.MeshBasicMaterial({
      color: effectiveTime === 'night' ? 0xfbbf24 : effectiveTime === 'sunset' ? 0xfdba74 : 0xfef3c7,
      transparent: true,
      opacity: lightsOn ? 0.82 : 0.55,
      side: THREE.DoubleSide,
    });
    const leftWindow = new THREE.Mesh(
      new THREE.PlaneGeometry(2.4, 1.75),
      windowGlowMat
    );
    leftWindow.position.set(-3.31, 1.75, -0.9);
    leftWindow.rotation.y = Math.PI / 2;
    stageGroup.add(leftWindow);
    addOutlinedMesh(
      stageGroup,
      new THREE.BoxGeometry(0.06, 1.85, 2.5),
      woodMat,
      edgeMat,
      [-3.33, 1.75, -0.9],
      undefined,
      undefined,
      false,
      false
    );

    const backWindow = new THREE.Mesh(
      new THREE.PlaneGeometry(2.1, 1.65),
      windowGlowMat
    );
    backWindow.position.set(2.2, 1.8, -3.41);
    stageGroup.add(backWindow);

    // 奥のエスプレッソカウンター＋メニューボード
    addOutlinedMesh(
      stageGroup,
      new THREE.BoxGeometry(3.1, 0.98, 0.72),
      woodMat,
      edgeMat,
      [-1.1, 0.49, -2.75],
      undefined,
      undefined,
      true,
      true
    );
    addOutlinedMesh(
      stageGroup,
      new THREE.BoxGeometry(0.65, 0.44, 0.42),
      lightPropMat,
      edgeMat,
      [-1.4, 1.2, -2.75],
      undefined,
      undefined,
      true,
      false
    );
    addOutlinedMesh(
      stageGroup,
      new THREE.BoxGeometry(1.8, 0.85, 0.05),
      propMat,
      edgeMat,
      [-1.1, 2.25, -3.4],
      undefined,
      undefined,
      false,
      false
    );

    // 3連ペンダントライト
    for (const lx of [-1.7, -0.8, 0.1]) {
      const cord = new THREE.Mesh(
        new THREE.CylinderGeometry(0.012, 0.012, 0.85, 6),
        propMat
      );
      cord.position.set(lx, 2.95, -2.2);
      stageGroup.add(cord);
      addOutlinedMesh(
        stageGroup,
        new THREE.ConeGeometry(0.16, 0.18, 12),
        propMat,
        edgeMat,
        [lx, 2.52, -2.2],
        undefined,
        undefined,
        true,
        false
      );
      const bulb = new THREE.Mesh(
        new THREE.SphereGeometry(0.06, 10, 10),
        warmAccentMat
      );
      bulb.position.set(lx, 2.42, -2.2);
      stageGroup.add(bulb);
    }

    // 奥の別席ビストロセット＆観葉植物
    addBistroTableSet(stageGroup, 1.95, -1.95, woodMat, propMat, edgeMat);
    addBroadleafTree(stageGroup, 3.05, -2.8, 0.65, trunkMat, foliageMat, edgeMat);

    // 手前のメインテーブル（小物＆人物用。対面テーブル越し専用カットでは重複を避ける）
    if (!isSeatedTableAcross) {
      const tableZ = stageType === 'table' ? 0.15 : -1.35;
      addOutlinedMesh(
        stageGroup,
        new THREE.BoxGeometry(1.32, 0.06, 0.82),
        woodMat,
        edgeMat,
        [0, 0.88, tableZ],
        undefined,
        undefined,
        true,
        true
      );
      const tableLeg = new THREE.Mesh(
        new THREE.CylinderGeometry(0.06, 0.07, 0.86, 12),
        propMat
      );
      tableLeg.position.set(0, 0.43, tableZ);
      tableLeg.castShadow = true;
      stageGroup.add(tableLeg);

      const cup = addOutlinedMesh(
        stageGroup,
        new THREE.CylinderGeometry(0.065, 0.052, 0.14, 14),
        new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.3 }),
        edgeMat,
        [-0.12, 0.98, tableZ + 0.04],
        undefined,
        undefined,
        true,
        false
      );
      void cup;

      addOutlinedMesh(
        stageGroup,
        new THREE.CylinderGeometry(0.11, 0.1, 0.02, 14),
        creamMat,
        edgeMat,
        [-0.12, 0.92, tableZ + 0.04],
        undefined,
        undefined,
        true,
        false
      );

      addOutlinedMesh(
        stageGroup,
        new THREE.BoxGeometry(0.2, 0.1, 0.14),
        creamMat,
        edgeMat,
        [0.16, 0.96, tableZ],
        [0, -0.35, 0],
        undefined,
        true,
        false
      );
    }
  } else if (backdrop === 'cafe-entrance') {
    // レンガ・タイル前庭と歩道
    const patioGeo = new THREE.PlaneGeometry(10.5, 6.2);
    patioGeo.rotateX(-Math.PI / 2);
    const patio = new THREE.Mesh(
      patioGeo,
      new THREE.MeshStandardMaterial({ color: 0xd6cfc4, roughness: 0.9 })
    );
    patio.position.set(0, 0.004, -1.6);
    patio.receiveShadow = true;
    stageGroup.add(patio);

    const sidewalkGeo = new THREE.PlaneGeometry(14, 2.2);
    sidewalkGeo.rotateX(-Math.PI / 2);
    const sidewalk = new THREE.Mesh(
      sidewalkGeo,
      new THREE.MeshStandardMaterial({ color: palette.lightProp, roughness: 0.88 })
    );
    sidewalk.position.set(0, 0.003, 1.3);
    sidewalk.receiveShadow = true;
    stageGroup.add(sidewalk);

    // カフェ建物のファサード本体（z = -3.4）
    addOutlinedMesh(
      stageGroup,
      new THREE.BoxGeometry(6.8, 3.5, 2.1),
      creamMat,
      edgeMat,
      [0, 1.75, -3.9],
      undefined,
      undefined,
      true,
      true
    );
    // 建物の屋根・軒飾り
    addOutlinedMesh(
      stageGroup,
      new THREE.BoxGeometry(7.1, 0.24, 2.3),
      propMat,
      edgeMat,
      [0, 3.6, -3.9],
      undefined,
      undefined,
      true,
      false
    );
    // 腰壁の木目パネル
    addOutlinedMesh(
      stageGroup,
      new THREE.BoxGeometry(6.84, 0.85, 2.14),
      woodMat,
      edgeMat,
      [0, 0.43, -3.9],
      undefined,
      undefined,
      true,
      true
    );

    // 入口ドア枠＋ガラスドア（温かく光る店内が見える）
    addOutlinedMesh(
      stageGroup,
      new THREE.BoxGeometry(1.26, 2.25, 0.14),
      woodMat,
      edgeMat,
      [0, 1.13, -2.82],
      undefined,
      undefined,
      true,
      false
    );
    const doorGlass = new THREE.Mesh(
      new THREE.PlaneGeometry(0.9, 1.5),
      new THREE.MeshBasicMaterial({ color: 0xfde68a, transparent: true, opacity: 0.85 })
    );
    doorGlass.position.set(0, 1.32, -2.74);
    stageGroup.add(doorGlass);

    // 大きなショーウィンドウ左右
    for (const wx of [-2.05, 2.05]) {
      addOutlinedMesh(
        stageGroup,
        new THREE.BoxGeometry(1.75, 1.45, 0.12),
        woodMat,
        edgeMat,
        [wx, 1.55, -2.82],
        undefined,
        undefined,
        true,
        false
      );
      const winPane = new THREE.Mesh(
        new THREE.PlaneGeometry(1.52, 1.2),
        new THREE.MeshBasicMaterial({ color: 0xfef3c7, transparent: true, opacity: 0.78 })
      );
      winPane.position.set(wx, 1.55, -2.75);
      stageGroup.add(winPane);
    }

    // ストライプのオーニング（日よけ屋根）
    const awningAmber = new THREE.MeshStandardMaterial({
      color: 0xd97706,
      roughness: 0.65,
      flatShading: true,
    });
    const stripeCount = 9;
    const totalW = 5.4;
    const stripeW = totalW / stripeCount;
    for (let s = 0; s < stripeCount; s++) {
      const sx = -totalW / 2 + stripeW * (s + 0.5);
      addOutlinedMesh(
        stageGroup,
        new THREE.BoxGeometry(stripeW - 0.01, 0.08, 0.98),
        s % 2 === 0 ? awningAmber : creamMat,
        edgeMat,
        [sx, 2.48, -2.4],
        [0.34, 0, 0],
        undefined,
        true,
        false
      );
    }

    // 看板プレート＆入口脇のA看板・植木鉢
    addOutlinedMesh(
      stageGroup,
      new THREE.BoxGeometry(2.1, 0.42, 0.1),
      woodMat,
      edgeMat,
      [0, 3.02, -2.78],
      undefined,
      undefined,
      true,
      false
    );
    addOutlinedMesh(
      stageGroup,
      new THREE.BoxGeometry(0.45, 0.78, 0.06),
      propMat,
      edgeMat,
      [0.98, 0.42, -2.05],
      [-0.18, -0.25, 0],
      undefined,
      true,
      false
    );
    for (const px of [-0.88, 0.88]) {
      addOutlinedMesh(
        stageGroup,
        new THREE.CylinderGeometry(0.18, 0.14, 0.34, 10),
        woodMat,
        edgeMat,
        [px, 0.17, -2.42],
        undefined,
        undefined,
        true,
        false
      );
      addOutlinedMesh(
        stageGroup,
        new THREE.DodecahedronGeometry(0.24, 0),
        foliageMat,
        edgeMat,
        [px, 0.48, -2.42],
        undefined,
        undefined,
        true,
        false
      );
    }

    // 外のテラスビストロ席と街路樹
    addBistroTableSet(stageGroup, -2.15, -1.55, woodMat, propMat, edgeMat);
    addBistroTableSet(stageGroup, 2.15, -1.55, woodMat, propMat, edgeMat);
    addBroadleafTree(stageGroup, -4.1, -1.6, 1.05, trunkMat, foliageMat, edgeMat);
    addBroadleafTree(stageGroup, 4.1, -1.8, 1.1, trunkMat, foliageMat, edgeMat);
  } else if (backdrop === 'city' || backdrop === 'night-city') {
    const bldgDarkMat = new THREE.MeshStandardMaterial({
      color: isNight ? 0x1e293b : palette.prop,
      roughness: 0.72,
      metalness: 0.15,
      flatShading: true,
    });
    const bldgLightMat = new THREE.MeshStandardMaterial({
      color: isNight ? 0x334155 : palette.lightProp,
      roughness: 0.65,
      metalness: 0.12,
      flatShading: true,
    });
    const bldgCreamMat = new THREE.MeshStandardMaterial({
      color: isNight ? 0x293548 : palette.bodyWarm,
      roughness: 0.68,
      metalness: 0.08,
      flatShading: true,
    });
    const windowLitMat = new THREE.MeshBasicMaterial({
      color: lightsOn ? 0xfbbf24 : 0xe2e8f0,
      transparent: true,
      opacity: lightsOn ? 0.94 : 0.78,
    });
    const windowCoolMat = new THREE.MeshBasicMaterial({
      color: lightsOn ? 0x38bdf8 : 0xcbd5e1,
      transparent: true,
      opacity: lightsOn ? 0.75 : 0.65,
    });

    // 道路＋左右の段差歩道＋横断歩道
    const roadGeo = new THREE.PlaneGeometry(3.4, 15);
    roadGeo.rotateX(-Math.PI / 2);
    const road = new THREE.Mesh(
      roadGeo,
      new THREE.MeshStandardMaterial({
        color: asphaltTex && !isNight ? 0xffffff : isNight ? 0x1e2533 : palette.road,
        map: asphaltTex || undefined,
        roughness: isNight ? 0.28 : 0.85,
        metalness: isNight ? 0.28 : 0.04,
        envMapIntensity: isNight ? 1.1 : 0.5,
      })
    );
    road.position.set(0, 0.004, -2.0);
    road.receiveShadow = true;
    stageGroup.add(road);

    for (const side of [-1, 1]) {
      const curb = addOutlinedMesh(
        stageGroup,
        new THREE.BoxGeometry(3.8, 0.1, 15),
        isNight ? bldgDarkMat : creamMat,
        edgeMat,
        [side * 3.6, 0.05, -2.0],
        undefined,
        undefined,
        false,
        true
      );
      void curb;
    }

    const stripeMat = new THREE.MeshBasicMaterial({
      color: 0xf8fafc,
      transparent: true,
      opacity: 0.82,
    });
    for (const sx of [-1.05, -0.52, 0, 0.52, 1.05]) {
      const stripe = new THREE.Mesh(
        new THREE.BoxGeometry(0.24, 0.008, 0.85),
        stripeMat
      );
      stripe.position.set(sx, 0.008, -1.75);
      stageGroup.add(stripe);
    }

    // 奥・左右16棟以上の高密度街並み（店舗＋高層ビル＋屋上塔）
    const buildings = [
      { x: -5.8, z: -4.2, w: 1.7, h: 3.6, d: 1.6, mat: bldgLightMat },
      { x: -4.1, z: -3.2, w: 1.5, h: 2.8, d: 1.4, mat: bldgCreamMat },
      { x: -3.9, z: -5.5, w: 1.8, h: 5.4, d: 1.7, mat: bldgDarkMat },
      { x: -2.5, z: -4.5, w: 1.35, h: 4.1, d: 1.4, mat: bldgLightMat },
      { x: -2.0, z: -6.8, w: 1.7, h: 6.4, d: 1.7, mat: bldgDarkMat },
      { x: -0.4, z: -5.6, w: 1.6, h: 4.9, d: 1.5, mat: bldgCreamMat },
      { x: 0.4, z: -7.6, w: 1.9, h: 7.1, d: 1.8, mat: bldgDarkMat },
      { x: 1.6, z: -5.2, w: 1.45, h: 4.3, d: 1.4, mat: bldgLightMat },
      { x: 2.9, z: -4.0, w: 1.4, h: 3.1, d: 1.4, mat: bldgCreamMat },
      { x: 3.3, z: -6.4, w: 1.75, h: 5.9, d: 1.7, mat: bldgDarkMat },
      { x: 4.9, z: -4.7, w: 1.6, h: 4.6, d: 1.5, mat: bldgLightMat },
      { x: 6.2, z: -5.8, w: 1.6, h: 3.8, d: 1.5, mat: bldgDarkMat },
      { x: -4.4, z: -0.9, w: 1.6, h: 3.2, d: 1.5, mat: bldgLightMat },
      { x: 4.4, z: -0.9, w: 1.6, h: 3.4, d: 1.5, mat: bldgCreamMat },
    ];
    for (let idx = 0; idx < buildings.length; idx++) {
      const b = buildings[idx];
      addOutlinedMesh(
        stageGroup,
        new THREE.BoxGeometry(b.w, b.h, b.d),
        b.mat,
        edgeMat,
        [b.x, b.h / 2, b.z],
        undefined,
        undefined,
        true,
        true
      );
      if (b.h >= 5.2) {
        addOutlinedMesh(
          stageGroup,
          new THREE.BoxGeometry(b.w * 0.52, 0.65, b.d * 0.52),
          bldgLightMat,
          edgeMat,
          [b.x, b.h + 0.32, b.z],
          undefined,
          undefined,
          true,
          false
        );
      }

      const bands = Math.floor(b.h / 0.85);
      for (let row = 0; row < bands; row++) {
        const winBand = new THREE.Mesh(
          new THREE.BoxGeometry(b.w * 0.76, 0.14, 0.04),
          (idx + row) % 3 === 0 ? windowCoolMat : windowLitMat
        );
        winBand.position.set(b.x, 0.9 + row * 0.8, b.z + b.d / 2 + 0.02);
        stageGroup.add(winBand);
      }
    }

    // 街路灯・沿道木
    for (const z of [-3.4, -1.6, 0.4]) {
      for (const side of [-1, 1]) {
        const pole = new THREE.Mesh(
          new THREE.CylinderGeometry(0.035, 0.045, 2.7, 8),
          bldgDarkMat
        );
        pole.position.set(side * 2.0, 1.35, z);
        pole.castShadow = true;
        stageGroup.add(pole);

        const lampHead = new THREE.Mesh(
          new THREE.SphereGeometry(0.095, 10, 10),
          warmAccentMat
        );
        lampHead.position.set(side * 1.85, 2.7, z);
        stageGroup.add(lampHead);

        if (!isNight) {
          addBroadleafTree(
            stageGroup,
            side * 2.75,
            z - 0.7,
            0.88,
            trunkMat,
            foliageMat,
            edgeMat
          );
        }
      }
    }
  } else if (backdrop === 'sea') {
    // 砂浜＋湿った波打ち際
    const sandGeo = new THREE.PlaneGeometry(20, 6.2);
    sandGeo.rotateX(-Math.PI / 2);
    const sand = new THREE.Mesh(
      sandGeo,
      new THREE.MeshStandardMaterial({
        color: sandTex ? 0xffffff : palette.sand,
        map: sandTex || undefined,
        roughness: 0.9,
        metalness: 0.02,
      })
    );
    sand.position.set(0, 0.004, 0.4);
    sand.receiveShadow = true;
    stageGroup.add(sand);

    // 水平線へ広がる海（浅瀬＋深海）
    const shallowGeo = new THREE.PlaneGeometry(24, 3.0);
    shallowGeo.rotateX(-Math.PI / 2);
    const shallow = new THREE.Mesh(
      shallowGeo,
      new THREE.MeshStandardMaterial({
        color: 0x67e8f9,
        roughness: 0.16,
        metalness: 0.18,
        envMapIntensity: 1.15,
        transparent: true,
        opacity: 0.76,
      })
    );
    shallow.position.set(0, 0.011, -3.5);
    shallow.receiveShadow = true;
    stageGroup.add(shallow);

    const oceanGeo = new THREE.PlaneGeometry(28, 14);
    oceanGeo.rotateX(-Math.PI / 2);
    const ocean = new THREE.Mesh(
      oceanGeo,
      new THREE.MeshStandardMaterial({
        color: palette.water,
        roughness: 0.14,
        metalness: 0.28,
        envMapIntensity: 1.2,
        transparent: true,
        opacity: 0.92,
      })
    );
    ocean.position.set(0, 0.014, -9.8);
    ocean.receiveShadow = true;
    stageGroup.add(ocean);

    // 白波ライン3列
    for (const wz of [-2.2, -3.4, -4.9]) {
      const foam = new THREE.Mesh(
        new THREE.BoxGeometry(20, 0.012, 0.12),
        new THREE.MeshBasicMaterial({
          color: 0xf8fafc,
          transparent: true,
          opacity: 0.85,
        })
      );
      foam.position.set(0, 0.018, wz);
      stageGroup.add(foam);
    }

    // 岩礁と遠景の灯台
    for (const r of [
      { x: -4.5, y: 0.35, z: -5.4, s: 1.1 },
      { x: -3.6, y: 0.25, z: -5.1, s: 0.75 },
      { x: 4.8, y: 0.3, z: -4.2, s: 0.9 },
    ]) {
      addOutlinedMesh(
        stageGroup,
        new THREE.DodecahedronGeometry(0.65 * r.s, 0),
        propMat,
        edgeMat,
        [r.x, r.y, r.z],
        undefined,
        [1.3, 0.75, 1.1],
        true,
        true
      );
    }
    addOutlinedMesh(
      stageGroup,
      new THREE.CylinderGeometry(0.18, 0.32, 2.3, 12),
      creamMat,
      edgeMat,
      [-4.4, 1.4, -5.5],
      undefined,
      undefined,
      true,
      false
    );
    const lighthouseCap = new THREE.Mesh(
      new THREE.ConeGeometry(0.24, 0.38, 12),
      new THREE.MeshStandardMaterial({ color: 0xdc2626, flatShading: true })
    );
    lighthouseCap.position.set(-4.4, 2.75, -5.5);
    stageGroup.add(lighthouseCap);

    const lighthouseGlow = new THREE.Mesh(
      new THREE.SphereGeometry(0.13, 12, 12),
      warmAccentMat
    );
    lighthouseGlow.position.set(-4.4, 2.5, -5.5);
    stageGroup.add(lighthouseGlow);

    // 水平線の太陽 / 月
    const seaSun = new THREE.Mesh(
      new THREE.SphereGeometry(0.45, 16, 16),
      sunMat
    );
    seaSun.position.set(-1.5, lighting.sunY, -11.2);
    stageGroup.add(seaSun);

    // 右側の木製桟橋・柵
    addOutlinedMesh(
      stageGroup,
      new THREE.BoxGeometry(1.15, 0.08, 4.4),
      woodMat,
      edgeMat,
      [2.4, 0.22, -2.5],
      undefined,
      undefined,
      true,
      true
    );
    for (const pz of [-4.2, -3.1, -2.0, -0.9]) {
      const post = new THREE.Mesh(
        new THREE.CylinderGeometry(0.055, 0.06, 0.95, 8),
        trunkMat
      );
      post.position.set(1.9, 0.48, pz);
      post.castShadow = true;
      stageGroup.add(post);
    }
    const rail = new THREE.Mesh(
      new THREE.BoxGeometry(0.05, 0.05, 3.4),
      woodMat
    );
    rail.position.set(1.9, 0.85, -2.55);
    rail.castShadow = true;
    stageGroup.add(rail);
  } else if (backdrop === 'shrine') {
    // 参道（直線 / カーブ / 階段 / 広場）
    addStagePathway(
      stageGroup,
      pathStyle,
      new THREE.MeshStandardMaterial({ color: palette.lightProp, roughness: 0.9 }),
      edgeMat,
      2.1
    );

    const toriiMat = new THREE.MeshStandardMaterial({
      color: 0xdc2626,
      roughness: 0.55,
      metalness: 0.08,
      flatShading: true,
    });
    // 遠近3連の朱色鳥居
    for (const tz of [-1.9, -3.8, -5.7]) {
      for (const side of [-1, 1]) {
        addOutlinedMesh(
          stageGroup,
          new THREE.CylinderGeometry(0.11, 0.13, 3.0, 10),
          toriiMat,
          edgeMat,
          [side * 1.15, 1.5, tz],
          undefined,
          undefined,
          true,
          false
        );
      }
      addOutlinedMesh(
        stageGroup,
        new THREE.BoxGeometry(3.25, 0.18, 0.24),
        toriiMat,
        edgeMat,
        [0, 3.05, tz],
        undefined,
        undefined,
        true,
        false
      );
      addOutlinedMesh(
        stageGroup,
        new THREE.BoxGeometry(2.7, 0.12, 0.15),
        toriiMat,
        edgeMat,
        [0, 2.45, tz],
        undefined,
        undefined,
        true,
        false
      );
    }

    // 奥の本殿
    addOutlinedMesh(
      stageGroup,
      new THREE.BoxGeometry(3.2, 1.8, 1.8),
      woodMat,
      edgeMat,
      [0, 0.9, -7.8],
      undefined,
      undefined,
      true,
      true
    );
    addOutlinedMesh(
      stageGroup,
      new THREE.ConeGeometry(2.6, 1.35, 4),
      propMat,
      edgeMat,
      [0, 2.45, -7.8],
      [0, Math.PI / 4, 0],
      undefined,
      true,
      false
    );

    // 参道脇の灯籠6基
    for (const lz of [-1.0, -2.8, -4.7]) {
      for (const side of [-1, 1]) {
        addOutlinedMesh(
          stageGroup,
          new THREE.BoxGeometry(0.28, 0.95, 0.28),
          lightPropMat,
          edgeMat,
          [side * 1.45, 0.48, lz],
          undefined,
          undefined,
          true,
          false
        );
        const lanternGlow = new THREE.Mesh(
          new THREE.BoxGeometry(0.18, 0.22, 0.18),
          warmAccentMat
        );
        lanternGlow.position.set(side * 1.45, 1.05, lz);
        stageGroup.add(lanternGlow);
        addOutlinedMesh(
          stageGroup,
          new THREE.ConeGeometry(0.28, 0.2, 4),
          propMat,
          edgeMat,
          [side * 1.45, 1.25, lz],
          [0, Math.PI / 4, 0],
          undefined,
          true,
          false
        );
      }
    }

    // 深い鎮守の森（20本以上の杉木立）
    for (const tz of [-0.5, -1.9, -3.4, -4.9, -6.5]) {
      for (const side of [-1, 1]) {
        addLayeredPineTree(
          stageGroup,
          side * (2.35 + (Math.abs(tz) % 1.2) * 0.4),
          tz,
          1.15,
          trunkMat,
          foliageMat,
          edgeMat
        );
        addLayeredPineTree(
          stageGroup,
          side * 3.7,
          tz - 0.6,
          1.35,
          trunkMat,
          foliageMat,
          edgeMat
        );
      }
    }
  } else if (backdrop === 'temple') {
    // 境内・石畳参道（お寺のため鳥居は置かない）
    addStagePathway(
      stageGroup,
      pathStyle,
      new THREE.MeshStandardMaterial({ color: palette.lightProp, roughness: 0.9 }),
      edgeMat,
      2.3
    );

    const roofTileMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.68,
      metalness: 0.14,
      flatShading: true,
    });

    // 本堂基壇・石段
    addOutlinedMesh(
      stageGroup,
      new THREE.BoxGeometry(5.2, 0.36, 3.0),
      lightPropMat,
      edgeMat,
      [0, 0.18, -7.6],
      undefined,
      undefined,
      true,
      true
    );
    addOutlinedMesh(
      stageGroup,
      new THREE.BoxGeometry(2.2, 0.18, 0.55),
      lightPropMat,
      edgeMat,
      [0, 0.09, -5.95],
      undefined,
      undefined,
      true,
      true
    );

    // 木造の本堂本体と入母屋風の二段瓦屋根
    addOutlinedMesh(
      stageGroup,
      new THREE.BoxGeometry(4.6, 2.0, 2.4),
      woodMat,
      edgeMat,
      [0, 1.36, -7.6],
      undefined,
      undefined,
      true,
      true
    );
    const hallGlow = new THREE.Mesh(
      new THREE.BoxGeometry(1.5, 1.25, 0.08),
      warmAccentMat
    );
    hallGlow.position.set(0, 1.15, -6.38);
    stageGroup.add(hallGlow);

    addOutlinedMesh(
      stageGroup,
      new THREE.ConeGeometry(3.85, 1.05, 4),
      roofTileMat,
      edgeMat,
      [0, 2.86, -7.6],
      [0, Math.PI / 4, 0],
      undefined,
      true,
      false
    );
    addOutlinedMesh(
      stageGroup,
      new THREE.ConeGeometry(2.4, 0.72, 4),
      roofTileMat,
      edgeMat,
      [0, 3.45, -7.6],
      [0, Math.PI / 4, 0],
      undefined,
      true,
      false
    );

    // 参道脇の石灯籠6基
    for (const lz of [-1.2, -3.1, -5.0]) {
      for (const side of [-1, 1]) {
        addOutlinedMesh(
          stageGroup,
          new THREE.BoxGeometry(0.28, 0.95, 0.28),
          lightPropMat,
          edgeMat,
          [side * 1.55, 0.48, lz],
          undefined,
          undefined,
          true,
          false
        );
        const lanternGlow = new THREE.Mesh(
          new THREE.BoxGeometry(0.18, 0.22, 0.18),
          warmAccentMat
        );
        lanternGlow.position.set(side * 1.55, 1.05, lz);
        stageGroup.add(lanternGlow);
        addOutlinedMesh(
          stageGroup,
          new THREE.ConeGeometry(0.28, 0.2, 4),
          roofTileMat,
          edgeMat,
          [side * 1.55, 1.25, lz],
          [0, Math.PI / 4, 0],
          undefined,
          true,
          false
        );
      }
    }

    // 境内の木立（参道の左右外側）
    for (const tz of [-0.6, -2.0, -3.5, -5.0, -6.6]) {
      for (const side of [-1, 1]) {
        addLayeredPineTree(
          stageGroup,
          side * (2.5 + (Math.abs(tz) % 1.2) * 0.4),
          tz,
          1.15,
          trunkMat,
          foliageMat,
          edgeMat
        );
        addLayeredPineTree(
          stageGroup,
          side * 3.85,
          tz - 0.6,
          1.35,
          trunkMat,
          foliageMat,
          edgeMat
        );
      }
    }
  } else if (backdrop === 'station') {
    const platform = addOutlinedMesh(
      stageGroup,
      new THREE.BoxGeometry(5.2, 0.24, 12),
      lightPropMat,
      edgeMat,
      [-1.4, 0.12, -2.0],
      undefined,
      undefined,
      false,
      true
    );
    void platform;

    // 点字ブロック（黄色ライン）
    const tactile = new THREE.Mesh(
      new THREE.BoxGeometry(0.16, 0.25, 12),
      new THREE.MeshBasicMaterial({ color: 0xfacc15 })
    );
    tactile.position.set(0.95, 0.125, -2.0);
    stageGroup.add(tactile);

    // ホーム屋根柱・梁・蛍光灯バー・駅名標
    for (const z of [-5.2, -2.2, 0.8]) {
      addOutlinedMesh(
        stageGroup,
        new THREE.CylinderGeometry(0.065, 0.075, 3.0, 10),
        propMat,
        edgeMat,
        [-1.75, 1.62, z],
        undefined,
        undefined,
        true,
        false
      );
    }
    addOutlinedMesh(
      stageGroup,
      new THREE.BoxGeometry(3.8, 0.12, 10.6),
      propMat,
      edgeMat,
      [-1.05, 3.12, -2.0],
      undefined,
      undefined,
      true,
      false
    );
    const stationSign = addOutlinedMesh(
      stageGroup,
      new THREE.BoxGeometry(1.4, 0.42, 0.08),
      creamMat,
      edgeMat,
      [-0.85, 2.58, -3.4],
      undefined,
      undefined,
      true,
      false
    );
    void stationSign;

    // ホームベンチ
    addOutlinedMesh(
      stageGroup,
      new THREE.BoxGeometry(0.45, 0.36, 1.5),
      woodMat,
      edgeMat,
      [-2.1, 0.42, -1.6],
      undefined,
      undefined,
      true,
      false
    );

    // 線路側の2両連結電車車両
    for (const cz of [-4.9, -0.3]) {
      addOutlinedMesh(
        stageGroup,
        new THREE.BoxGeometry(1.45, 2.0, 4.3),
        creamMat,
        edgeMat,
        [2.2, 1.0, cz],
        undefined,
        undefined,
        true,
        true
      );
      const trainStripe = new THREE.Mesh(
        new THREE.BoxGeometry(1.47, 0.16, 4.32),
        new THREE.MeshBasicMaterial({ color: palette.water })
      );
      trainStripe.position.set(2.2, 0.85, cz);
      stageGroup.add(trainStripe);

      for (const wz of [-1.45, -0.45, 0.55, 1.45]) {
        const win = new THREE.Mesh(
          new THREE.BoxGeometry(0.04, 0.56, 0.72),
          warmAccentMat
        );
        win.position.set(1.46, 1.38, cz + wz);
        stageGroup.add(win);
      }
    }
  } else if (backdrop === 'town') {
    // 古都・商店街（鎌倉小町通り等の低層木造町家＋石畳＋遠くの緑の丘）
    addStagePathway(
      stageGroup,
      pathStyle,
      new THREE.MeshStandardMaterial({
        color: isNight ? 0x262e3d : 0x94a3b8,
        roughness: 0.9,
      }),
      edgeMat,
      3.8
    );

    const roofMat = new THREE.MeshStandardMaterial({
      color: isNight ? 0x1e293b : 0x334155,
      roughness: 0.72,
      flatShading: true,
    });
    const norenMat = new THREE.MeshStandardMaterial({
      color: 0x1d4ed8,
      roughness: 0.75,
      flatShading: true,
    });

    const shops = [
      { x: -3.2, z: -0.6, w: 1.9, h: 1.85, d: 2.0 },
      { x: 3.2, z: -1.1, w: 1.9, h: 2.1, d: 2.1 },
      { x: -3.3, z: -3.4, w: 2.0, h: 2.25, d: 2.2 },
      { x: 3.3, z: -3.8, w: 2.0, h: 1.8, d: 1.9 },
      { x: -3.2, z: -6.1, w: 2.1, h: 2.05, d: 2.1 },
      { x: 3.1, z: -6.3, w: 2.0, h: 2.2, d: 2.0 },
    ];
    shops.forEach((s, idx) => {
      addOutlinedMesh(
        stageGroup,
        new THREE.BoxGeometry(s.w, s.h, s.d),
        idx % 2 === 0 ? creamMat : lightPropMat,
        edgeMat,
        [s.x, s.h / 2, s.z],
        undefined,
        undefined,
        true,
        true
      );
      // 切妻・寄棟風の瓦屋根
      addOutlinedMesh(
        stageGroup,
        new THREE.ConeGeometry(Math.max(s.w, s.d) * 0.78, 0.78, 4),
        roofMat,
        edgeMat,
        [s.x, s.h + 0.38, s.z],
        [0, Math.PI / 4, 0],
        undefined,
        true,
        false
      );
      // 軒先の庇・暖簾
      const signX = s.x > 0 ? s.x - s.w / 2 - 0.14 : s.x + s.w / 2 + 0.14;
      addOutlinedMesh(
        stageGroup,
        new THREE.BoxGeometry(0.28, 0.08, s.d * 0.75),
        woodMat,
        edgeMat,
        [signX, 1.25, s.z],
        undefined,
        undefined,
        true,
        false
      );
      addOutlinedMesh(
        stageGroup,
        new THREE.BoxGeometry(0.05, 0.36, 0.75),
        idx % 2 === 0 ? norenMat : warmAccentMat,
        edgeMat,
        [signX, 1.02, s.z],
        undefined,
        undefined,
        true,
        false
      );
    });

    // 遠くに見える穏やかな緑の山並み
    for (const [hx, hz, hr] of [
      [-4.2, -10.2, 2.8],
      [0.2, -10.8, 3.2],
      [4.5, -10.0, 2.7],
    ] as [number, number, number][]) {
      const hill = new THREE.Mesh(
        new THREE.SphereGeometry(hr, 12, 10),
        foliageMat
      );
      hill.position.set(hx, hr * 0.32, hz);
      hill.scale.set(1.3, 0.65, 0.85);
      stageGroup.add(hill);
    }
  } else {
    // 'mountain'（山・高原：イメージ画像レベルの豊かな森林・雪化粧山脈・曲線湖）
    if (stageType === 'person' && !options.showPerson) {
      addOutlinedMesh(
        stageGroup,
        new THREE.BoxGeometry(1.45, 0.08, 0.45),
        woodMat,
        edgeMat,
        [0, 0.48, -1.2],
        undefined,
        undefined,
        true,
        false
      );
      addOutlinedMesh(
        stageGroup,
        new THREE.BoxGeometry(1.45, 0.42, 0.06),
        woodMat,
        edgeMat,
        [0, 0.72, -1.4],
        undefined,
        undefined,
        true,
        false
      );
    }

    if (stageType === 'street') {
      const roadGeo = new THREE.PlaneGeometry(2.0, 12);
      roadGeo.rotateX(-Math.PI / 2);
      const road = new THREE.Mesh(
        roadGeo,
        new THREE.MeshStandardMaterial({ color: palette.road, roughness: 0.9 })
      );
      road.position.set(0, 0.004, -1.2);
      road.receiveShadow = true;
      stageGroup.add(road);

      addOutlinedMesh(
        stageGroup,
        new THREE.BoxGeometry(2.2, 1.8, 1.5),
        creamMat,
        edgeMat,
        [0, 0.9, -4.6],
        undefined,
        undefined,
        true,
        true
      );
      addOutlinedMesh(
        stageGroup,
        new THREE.ConeGeometry(1.75, 1.45, 4),
        propMat,
        edgeMat,
        [0, 2.5, -4.6],
        [0, Math.PI / 4, 0],
        undefined,
        true,
        false
      );
      const chapelWindow = new THREE.Mesh(
        new THREE.BoxGeometry(0.45, 0.8, 0.06),
        warmAccentMat
      );
      chapelWindow.position.set(0, 1.05, -3.82);
      stageGroup.add(chapelWindow);
    } else {
      // なだらかな緑の対岸草原
      const bankGeo = new THREE.PlaneGeometry(24, 5.4);
      bankGeo.rotateX(-Math.PI / 2);
      const bank = new THREE.Mesh(bankGeo, grassMat);
      bank.position.set(0, 0.005, -5.2);
      bank.receiveShadow = true;
      stageGroup.add(bank);

      // 曲線的な湖面（複数の重なり円形で自然な湖畔ラインを形成）
      const lakeMat = new THREE.MeshStandardMaterial({
        color: palette.water,
        roughness: 0.14,
        metalness: 0.26,
        envMapIntensity: 1.15,
        transparent: true,
        opacity: 0.92,
      });
      const lakePools = [
        { x: -1.8, z: -2.9, r: 2.35 },
        { x: 0.2, z: -3.2, r: 2.6 },
        { x: 2.1, z: -2.7, r: 2.15 },
      ];
      for (const lp of lakePools) {
        const disk = new THREE.Mesh(new THREE.CircleGeometry(lp.r, 28), lakeMat);
        disk.rotation.x = -Math.PI / 2;
        disk.scale.set(1.25, 0.65, 1);
        disk.position.set(lp.x, 0.012, lp.z);
        disk.receiveShadow = true;
        stageGroup.add(disk);
      }

      // 対岸右寄りの展望タワー（遠景のランドマーク）
      if (!options.hasLandmark) {
        const towerGroup = new THREE.Group();
        towerGroup.position.set(1.65, 0, -4.95);
        addOutlinedMesh(
          towerGroup,
          new THREE.CylinderGeometry(0.06, 0.22, 1.85, 8),
          woodMat,
          edgeMat,
          [0, 0.92, 0],
          undefined,
          undefined,
          true,
          false
        );
        const deck = addOutlinedMesh(
          towerGroup,
          new THREE.CylinderGeometry(0.18, 0.14, 0.16, 8),
          creamMat,
          edgeMat,
          [0, 1.62, 0],
          undefined,
          undefined,
          true,
          false
        );
        void deck;
        const beacon = new THREE.Mesh(
          new THREE.SphereGeometry(0.055, 10, 10),
          warmAccentMat
        );
        beacon.position.set(0, 1.92, 0);
        towerGroup.add(beacon);
        stageGroup.add(towerGroup);
      }
    }

    // 多層山脈（9峰・雪化粧キャップ＋エッジ輪郭）
    const mountainCoords = [
      { x: -6.8, z: -7.2, r: 2.8, h: 3.1, mat: lightPropMat, snow: false },
      { x: -4.4, z: -6.6, r: 2.7, h: 3.5, mat: propMat, snow: true },
      { x: -2.0, z: -7.6, r: 3.3, h: 4.5, mat: lightPropMat, snow: true },
      { x: 0.4, z: -6.9, r: 3.1, h: 3.8, mat: propMat, snow: true },
      { x: 2.8, z: -7.5, r: 3.0, h: 4.2, mat: lightPropMat, snow: true },
      { x: 5.1, z: -6.7, r: 2.6, h: 3.2, mat: propMat, snow: false },
      { x: 7.2, z: -7.4, r: 2.7, h: 2.9, mat: lightPropMat, snow: false },
      { x: -5.4, z: -9.2, r: 3.6, h: 4.6, mat: propMat, snow: true },
      { x: 4.0, z: -9.3, r: 3.5, h: 4.4, mat: propMat, snow: true },
    ];
    for (const m of mountainCoords) {
      addOutlinedMesh(
        stageGroup,
        new THREE.ConeGeometry(m.r, m.h, 6),
        m.mat,
        edgeMat,
        [m.x, m.h / 2, m.z],
        undefined,
        undefined,
        true,
        true
      );
      if (m.snow) {
        const capH = m.h * 0.34;
        const capR = m.r * 0.345;
        const cap = new THREE.Mesh(
          new THREE.ConeGeometry(capR, capH, 6),
          snowMat
        );
        cap.position.set(m.x, m.h - capH / 2 + 0.02, m.z);
        stageGroup.add(cap);
      }
    }

    // 太陽・夕日・月グロー球
    const sunOrb = new THREE.Mesh(
      new THREE.SphereGeometry(0.35, 16, 16),
      sunMat
    );
    sunOrb.position.set(-2.2, lighting.sunY, -8.8);
    stageGroup.add(sunOrb);

    // 30本以上の多層針葉樹の森（左右の前ボケ・中景・対岸の遠景林・中央視線は開ける）
    const pinePlacements = [
      // 左手前〜中景（外寄りに配置して中央視界を確保）
      { x: -2.65, z: -0.45, s: 1.05 },
      { x: -3.25, z: -1.05, s: 1.2 },
      { x: -3.95, z: -0.4, s: 1.1 },
      { x: -2.75, z: -2.05, s: 1.15 },
      { x: -3.55, z: -2.35, s: 1.28 },
      { x: -4.4, z: -1.7, s: 1.2 },
      // 右手前〜中景
      { x: 2.65, z: -0.55, s: 1.02 },
      { x: 3.25, z: -1.15, s: 1.22 },
      { x: 3.95, z: -0.5, s: 1.12 },
      { x: 2.8, z: -2.15, s: 1.15 },
      { x: 3.55, z: -2.4, s: 1.25 },
      { x: 4.4, z: -1.8, s: 1.18 },
      // 対岸を縁取る遠景林
      { x: -5.4, z: -4.7, s: 0.92 },
      { x: -4.6, z: -4.9, s: 0.85 },
      { x: -3.8, z: -4.8, s: 0.95 },
      { x: -3.0, z: -5.0, s: 0.82 },
      { x: -2.2, z: -4.9, s: 0.9 },
      { x: -1.4, z: -5.1, s: 0.78 },
      { x: -0.6, z: -5.0, s: 0.86 },
      { x: 0.2, z: -5.1, s: 0.8 },
      { x: 1.0, z: -4.9, s: 0.88 },
      { x: 1.8, z: -5.0, s: 0.82 },
      { x: 2.6, z: -4.8, s: 0.94 },
      { x: 3.4, z: -4.9, s: 0.86 },
      { x: 4.2, z: -4.7, s: 0.96 },
      { x: 5.0, z: -4.9, s: 0.9 },
      { x: 5.8, z: -4.6, s: 1.0 },
      // 外縁の森
      { x: -5.1, z: -3.2, s: 1.25 },
      { x: 5.2, z: -3.3, s: 1.28 },
      { x: -4.8, z: 0.6, s: 1.15 },
      { x: 4.9, z: 0.5, s: 1.12 },
    ];
    for (const t of pinePlacements) {
      addLayeredPineTree(
        stageGroup,
        t.x,
        t.z,
        t.s,
        trunkMat,
        foliageMat,
        edgeMat
      );
    }

    // 近景の岩・低木（crane-rise で遮蔽物越しのリビールが見える配置）
    addOutlinedMesh(
      stageGroup,
      new THREE.DodecahedronGeometry(0.28, 0),
      foliageMat,
      edgeMat,
      [1.12, 0.2, 0.45],
      undefined,
      undefined,
      true,
      false
    );
    addOutlinedMesh(
      stageGroup,
      new THREE.DodecahedronGeometry(0.24, 0),
      propMat,
      edgeMat,
      [-1.08, 0.18, 0.58],
      undefined,
      undefined,
      true,
      false
    );
  }

  // 自然ディテール / ピント送り / 手前リビール用の明確な手前被写体
  if (stageType !== 'table') {
    const isDetailOrRack =
      shotMeta?.orientation === 'nature-detail' ||
      shotMeta?.cameraWorkId === 'rack-focus';
    if (isDetailOrRack) {
      addForegroundBotanicalCluster(
        stageGroup,
        -0.26,
        0.72,
        palette,
        trunkMat,
        foliageMat,
        edgeMat
      );
      if (
        !options.showPerson &&
        (shotMeta?.cameraWorkId === 'rack-focus' ||
          (shotMeta?.text || '').includes('人物'))
      ) {
        const bgPerson = createArticulatedMannequin(0.88, 0.96, palette);
        bgPerson.root.position.set(0.38, 0, -1.55);
        bgPerson.root.rotation.y = Math.PI - 0.18;
        stageGroup.add(bgPerson.root);
      }
    } else if (shotMeta?.orientation === 'foreground-reveal') {
      addBroadleafTree(
        stageGroup,
        -0.88,
        0.96,
        0.78,
        trunkMat,
        foliageMat,
        edgeMat
      );
    }
  }
  }

  if (
    !skipGenericBackdrop &&
    pathStyle !== 'straight' &&
    backdrop !== 'shrine' &&
    backdrop !== 'temple' &&
    backdrop !== 'town' &&
    backdrop !== 'cafe-interior'
  ) {
    addStagePathway(stageGroup, pathStyle, lightPropMat, edgeMat, 2.2);
  }

  if (stageType !== 'table') {
    addForegroundFramingProps(
      stageGroup,
      foregroundFraming,
      woodMat,
      foliageMat,
      trunkMat,
      edgeMat
    );
  }

  return {
    mainActor,
    partnerActor,
    mainHead,
    mainRig,
    partnerRig,
    baseActorZ,
    backdrop,
  };
}

export type EvaluateCameraPoseFn = (
  shot: PlannedShot,
  stageType: StageSceneType,
  p: number,
  showPerson: boolean,
  isTwoPerson: boolean,
  cameraAdjust?: CameraAdjustment
) => {
  camPos: THREE.Vector3;
  lookAt: THREE.Vector3;
  fov: number;
  rollRad: number;
  actorHeadYaw: number;
  actorWalkZ: number;
  focalLabel: string;
};

export async function bakeProjectStoryboards(
  shots: PlannedShot[],
  options: {
    aspectRatio: AspectRatio;
    subject?: string;
    projectPersonCount?: PersonCountMode;
    locationTags?: string[];
    projectTitle?: string;
    timeOfDay?: TimeOfDay;
    theme: 'light' | 'dark';
    evaluatePose: EvaluateCameraPoseFn;
  }
): Promise<Record<string, [string, string, string]>> {
  const result: Record<string, [string, string, string]> = {};
  if (typeof document === 'undefined' || shots.length === 0) {
    return result;
  }

  const width = options.aspectRatio === '16:9' ? 320 : 180;
  const height = options.aspectRatio === '16:9' ? 180 : 320;
  const cgTheme = 'light' as const;
  void options.theme;
  const palette = STUDIO_PALETTES[cgTheme];
  const baseEffectiveTime = resolveTimeOfDay(
    options.timeOfDay,
    options.locationTags
  );
  const lighting = getTimeOfDayLighting(baseEffectiveTime, cgTheme);

  const glCanvas = document.createElement('canvas');
  glCanvas.width = width;
  glCanvas.height = height;

  const outCanvas = document.createElement('canvas');
  outCanvas.width = width;
  outCanvas.height = height;
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) return result;

  let renderer: THREE.WebGLRenderer | null = null;
  const createdSkyTextures: THREE.CanvasTexture[] = [];
  let envMap: THREE.Texture | null = null;
  const sceneRoot = new THREE.Scene();

  try {
    renderer = new THREE.WebGLRenderer({
      canvas: glCanvas,
      antialias: true,
      preserveDrawingBuffer: true,
    });
    renderer.setSize(width, height, false);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const scene = sceneRoot;
    scene.fog = new THREE.FogExp2(lighting.fogColor, palette.fogDensity);
    envMap = createStudioEnvMap(renderer, lighting);
    if (envMap) {
      scene.environment = envMap;
    }

    const studioFloorTex = createProceduralSurfaceTexture(
      'studio',
      cgTheme
    );
    const floorGeo = new THREE.PlaneGeometry(34, 34);
    floorGeo.rotateX(-Math.PI / 2);
    const floorMat = new THREE.MeshStandardMaterial({
      color: studioFloorTex ? 0xffffff : palette.floor,
      map: studioFloorTex || undefined,
      roughness: 0.92,
      metalness: 0.04,
    });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.position.y = -0.002;
    floor.receiveShadow = true;
    scene.add(floor);

    const hemiLight = new THREE.HemisphereLight(
      lighting.hemiSky,
      lighting.hemiGround,
      lighting.hemiIntensity
    );
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(
      lighting.keyColor,
      lighting.keyIntensity
    );
    keyLight.position.set(
      lighting.keyPos[0],
      lighting.keyPos[1],
      lighting.keyPos[2]
    );
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.width = 1024;
    keyLight.shadow.mapSize.height = 1024;
    keyLight.shadow.camera.left = -8;
    keyLight.shadow.camera.right = 8;
    keyLight.shadow.camera.top = 8;
    keyLight.shadow.camera.bottom = -8;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(
      lighting.rimColor,
      lighting.rimIntensity
    );
    rimLight.position.set(-4.0, 3.5, -3.5);
    scene.add(rimLight);

    const stageGroup = new THREE.Group();
    scene.add(stageGroup);

    const customPropsGroup = new THREE.Group();
    scene.add(customPropsGroup);

    const shotCamera = new THREE.PerspectiveCamera(
      FOCAL_LENGTH_OPTIONS[2].fovDeg,
      width / height,
      0.1,
      50
    );

    const skyCache = new Map<TimeOfDay | 'night-city', THREE.CanvasTexture>();
    const getOrCreateSky = (tod: TimeOfDay, isNightCity: boolean) => {
      const key = isNightCity ? 'night-city' : tod;
      const existing = skyCache.get(key);
      if (existing) return existing;
      const l = getTimeOfDayLighting(tod, cgTheme);
      const tex = isNightCity
        ? createSkyGradientTexture('#0f172a', '#24344d')
        : createSkyGradientTexture(l.skyTop, l.skyBottom);
      if (tex) {
        skyCache.set(key, tex);
        createdSkyTextures.push(tex);
      }
      return tex;
    };

    for (let i = 0; i < shots.length; i++) {
      const shot = shots[i];
      const shotEffectiveTime = resolveTimeOfDay(
        options.timeOfDay,
        options.locationTags,
        shot.spotTime
      );
      const shotLighting = getTimeOfDayLighting(
        shotEffectiveTime,
        cgTheme
      );
      hemiLight.color.setHex(shotLighting.hemiSky);
      hemiLight.groundColor.setHex(shotLighting.hemiGround);
      hemiLight.intensity = shotLighting.hemiIntensity;
      keyLight.color.setHex(shotLighting.keyColor);
      keyLight.intensity = shotLighting.keyIntensity;
      keyLight.position.set(
        shotLighting.keyPos[0],
        shotLighting.keyPos[1],
        shotLighting.keyPos[2]
      );
      rimLight.color.setHex(shotLighting.rimColor);
      rimLight.intensity = shotLighting.rimIntensity;

      const stageType = shot.stageType || 'person';
      const showPerson = isShotWithPerson(shot, options.subject);
      const isTwoPerson =
        showPerson &&
        (shot.personCount === 2 ||
          (shot.personCount === undefined &&
            options.projectPersonCount === 2 &&
            (shot.orientation === 'from-behind' ||
              shot.orientation === 'front-view' ||
              shot.orientation === 'side-profile')));
      const hasLandmark = Boolean(shot.hasLandmarkBackdrop);
      const isSilhouetteForeground =
        hasLandmark && showPerson && shot.orientation === 'from-behind';
      const faceBackdrop =
        showPerson &&
        shot.orientation === 'from-behind' &&
        (stageType === 'landscape' || stageType === 'street' || hasLandmark);
      const isHoldingHands = isTwoPerson && shot.orientation === 'hands-detail';
      const showSubActor =
        showPerson &&
        !isTwoPerson &&
        shot.cameraWorkId !== 'table-across' &&
        (shot.orientation === 'over-shoulder' ||
          options.subject === '恋人・パートナー' ||
          options.subject === '友達');

      const {
        mainActor,
        partnerActor,
        mainHead,
        mainRig,
        partnerRig,
        baseActorZ,
        backdrop,
      } = populateStageProps(
        stageGroup,
        stageType,
        {
          showPerson,
          showSubActor,
          isTwoPerson,
          hasLandmark,
          isSilhouetteForeground,
          faceBackdrop,
          isHoldingHands,
        },
        palette,
        options.locationTags,
        {
          shortTitle: shot.shortTitle,
          text: shot.text,
          orientation: shot.orientation,
          section: shot.section,
          cameraWorkId: shot.cameraWorkId,
          shotSize: shot.shotSize,
          spotName: shot.spotName,
          projectTitle: options.projectTitle,
        },
        undefined,
        shotEffectiveTime
      );

      disposeObject3D(customPropsGroup);
      customPropsGroup.clear();
      const propsForShot =
        shot.sceneProps ?? buildAutoScenePropsForShot(shot, backdrop);
      for (const placement of propsForShot) {
        customPropsGroup.add(createScenePropObject(placement));
      }

      const isMovingShot =
        shot.cameraWorkId === 'tracking-follow' ||
        shot.cameraWorkId === 'lead-backward' ||
        shot.cameraWorkId === 'side-walk' ||
        (shot.orientation === 'from-behind' && stageType === 'person');

      const activeSky = getOrCreateSky(
        shotEffectiveTime,
        backdrop === 'night-city' || shotEffectiveTime === 'night'
      );
      scene.background = activeSky || new THREE.Color(shotLighting.fogColor);

      const frames: string[] = [];
      for (const p of [0.05, 0.5, 0.95]) {
        const pose = options.evaluatePose(
          shot,
          stageType,
          p,
          showPerson,
          isTwoPerson,
          shot.cameraAdjust
        );

        const actorForwardSign = faceBackdrop ? -1 : 1;
        const effectivePose =
          shot.actorPose ??
          (shot.cameraWorkId === 'table-across'
            ? { preset: 'sitting' as const }
            : undefined);
        applyMannequinAnimation(
          mainRig,
          pose.actorWalkZ,
          p,
          isMovingShot,
          effectivePose,
          pose.actorHeadYaw
        );
        applyMannequinAnimation(
          partnerRig,
          pose.actorWalkZ,
          p,
          isMovingShot,
          effectivePose
        );
        animateSceneProps(customPropsGroup, p, shot.durationSec || 3);
        if (mainHead && !shot.actorPose) {
          mainHead.rotation.y = pose.actorHeadYaw;
        }
        if (mainActor && stageType !== 'table') {
          mainActor.position.z =
            baseActorZ + pose.actorWalkZ * actorForwardSign;
        }
        if (partnerActor && stageType !== 'table') {
          partnerActor.position.z =
            baseActorZ + pose.actorWalkZ * actorForwardSign;
        }

        shotCamera.position.copy(pose.camPos);
        shotCamera.up.set(Math.sin(pose.rollRad), Math.cos(pose.rollRad), 0);
        shotCamera.lookAt(pose.lookAt);
        shotCamera.fov = pose.fov;
        shotCamera.updateProjectionMatrix();

        renderer.render(scene, shotCamera);

        outCtx.clearRect(0, 0, width, height);
        outCtx.drawImage(glCanvas, 0, 0, width, height);
        outCtx.strokeStyle = palette.ruleOfThirdsStroke;
        outCtx.lineWidth = 1;
        outCtx.beginPath();
        outCtx.moveTo(width / 3, 0);
        outCtx.lineTo(width / 3, height);
        outCtx.moveTo((width * 2) / 3, 0);
        outCtx.lineTo((width * 2) / 3, height);
        outCtx.moveTo(0, height / 3);
        outCtx.lineTo(width, height / 3);
        outCtx.moveTo(0, (height * 2) / 3);
        outCtx.lineTo(width, (height * 2) / 3);
        outCtx.stroke();

        let dataUrl = outCanvas.toDataURL('image/webp', 0.78);
        if (!dataUrl.startsWith('data:image/webp')) {
          dataUrl = outCanvas.toDataURL('image/jpeg', 0.8);
        }
        frames.push(dataUrl);
      }

      if (frames.length === 3) {
        result[shot.id] = [frames[0], frames[1], frames[2]];
      }

      if ((i + 1) % 4 === 0) {
        await new Promise((r) => setTimeout(r, 0));
      }
    }
  } finally {
    disposeObject3D(sceneRoot);
    for (const tex of createdSkyTextures) {
      tex.dispose();
    }
    envMap?.dispose();
    renderer?.dispose();
  }

  return result;
}
