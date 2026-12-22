import { SpotPlanItem, TimeOfDay } from '../types';
import { SolarLightingAnalysis, analyzeSolarLighting } from './tabitomo';

export interface CompassDirectionOption {
  deg: number;
  short: string;
  label: string;
}

export const COMPASS_DIRECTIONS: CompassDirectionOption[] = [
  { deg: 0, short: 'N', label: '北 (N)' },
  { deg: 45, short: 'NE', label: '北東 (NE)' },
  { deg: 90, short: 'E', label: '東 (E)' },
  { deg: 135, short: 'SE', label: '南東 (SE)' },
  { deg: 180, short: 'S', label: '南 (S)' },
  { deg: 225, short: 'SW', label: '南西 (SW)' },
  { deg: 270, short: 'W', label: '西 (W)' },
  { deg: 315, short: 'NW', label: '北西 (NW)' },
];

const CARDINAL_LABELS_JA = [
  '北',
  '北東',
  '東',
  '南東',
  '南',
  '南西',
  '西',
  '北西',
] as const;

export function normalizeAzimuthDeg(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

export function azimuthDegToCardinal(deg: number): string {
  const norm = normalizeAzimuthDeg(deg);
  const idx = Math.round(norm / 45) % 8;
  return CARDINAL_LABELS_JA[idx];
}

export interface SpotCoordinates {
  lat: number;
  lng: number;
  areaLabel: string;
}

const AREA_COORDS: { pattern: RegExp; lat: number; lng: number; areaLabel: string }[] = [
  { pattern: /軽井沢|ハルニレ|雲場池|白糸|旧軽井沢|高原教会/, lat: 36.3575, lng: 138.6358, areaLabel: '軽井沢' },
  { pattern: /鎌倉|長谷|小町|江ノ電|江の島|由比ヶ浜|湘南|稲村ヶ崎/, lat: 35.3192, lng: 139.5467, areaLabel: '鎌倉・湘南' },
  { pattern: /京都|祇園|嵐山|伏見|清水|金閣|銀閣/, lat: 35.0116, lng: 135.7681, areaLabel: '京都' },
  { pattern: /大阪|道頓堀|梅田|通天閣|なんば/, lat: 34.6937, lng: 135.5023, areaLabel: '大阪' },
  { pattern: /札幌|小樽|大通|すすきの|函館/, lat: 43.0618, lng: 141.3545, areaLabel: '北海道' },
  { pattern: /福岡|博多|天神|糸島|太宰府/, lat: 33.5902, lng: 130.4017, areaLabel: '福岡' },
  { pattern: /沖縄|那覇|美ら海|恩納|北谷|石垣|宮古/, lat: 26.2124, lng: 127.6809, areaLabel: '沖縄' },
];

export function inferSpotCoordinates(
  spotName?: string,
  projectTitle?: string,
  spots?: SpotPlanItem[]
): SpotCoordinates {
  if (spotName && spots?.length) {
    const matched = spots.find(
      (s) => s.name === spotName && typeof s.lat === 'number' && typeof s.lng === 'number'
    );
    if (matched && typeof matched.lat === 'number' && typeof matched.lng === 'number') {
      return {
        lat: matched.lat,
        lng: matched.lng,
        areaLabel: spotName,
      };
    }
  }

  const combined = `${spotName || ''} ${projectTitle || ''}`.trim();
  for (const area of AREA_COORDS) {
    if (area.pattern.test(combined)) {
      return { lat: area.lat, lng: area.lng, areaLabel: area.areaLabel };
    }
  }

  return { lat: 35.6812, lng: 139.7671, areaLabel: '東京周辺' };
}

export function resolveEffectiveSolarTime(
  spotTime?: string,
  activeTimeOfDay?: TimeOfDay
): string {
  if (spotTime && /^\d{1,2}:\d{2}/.test(spotTime.trim())) {
    return spotTime.trim().slice(0, 5);
  }
  switch (activeTimeOfDay) {
    case 'morning':
      return '07:30';
    case 'sunset':
      return '16:15';
    case 'night':
      return '19:30';
    case 'day':
    default:
      return '12:30';
  }
}

export interface RelativeSun3D {
  relDeg: number;
  isDaylight: boolean;
  keyPos: [number, number, number];
  sunOrbPos: [number, number, number];
}

export function computeRelativeSunFor3D(
  solar: SolarLightingAnalysis,
  facingAzimuthDeg: number
): RelativeSun3D {
  const relDeg = normalizeAzimuthDeg(solar.azimuthDeg - facingAzimuthDeg);
  const isDaylight = solar.altitudeDeg > 0;
  const clampedAltDeg = Math.max(5, Math.min(82, solar.altitudeDeg));
  const altRad = (clampedAltDeg * Math.PI) / 180;
  const relRad = (relDeg * Math.PI) / 180;

  const horizFactor = Math.cos(altRad);
  const sinRel = Math.sin(relRad);
  const cosRel = Math.cos(relRad);

  const keyDist = 9.5;
  const orbDist = 10.2;

  return {
    relDeg,
    isDaylight,
    keyPos: [
      sinRel * horizFactor * keyDist,
      Math.sin(altRad) * keyDist,
      -cosRel * horizFactor * keyDist,
    ],
    sunOrbPos: [
      sinRel * horizFactor * orbDist,
      Math.max(0.9, Math.sin(altRad) * 8.2),
      -cosRel * horizFactor * orbDist,
    ],
  };
}

export type LightingRelationKind =
  | 'backlight'
  | 'frontlight'
  | 'sidelight-right'
  | 'sidelight-left'
  | 'night';

export interface LightingRelation {
  kind: LightingRelationKind;
  label: string;
}

export function classifyLightingRelation(
  relDeg: number,
  altitudeDeg: number
): LightingRelation {
  if (altitudeDeg <= 0) {
    return { kind: 'night', label: '日没後・夜間（人工光メイン）' };
  }
  const norm = normalizeAzimuthDeg(relDeg);
  if (norm <= 45 || norm >= 315) {
    return { kind: 'backlight', label: '逆光（建物の後ろから光）' };
  }
  if (norm >= 135 && norm <= 225) {
    return { kind: 'frontlight', label: '順光（建物の前から光）' };
  }
  if (norm < 180) {
    return { kind: 'sidelight-right', label: '右サイド光' };
  }
  return { kind: 'sidelight-left', label: '左サイド光' };
}

export interface SolarShootingHint {
  solar: SolarLightingAnalysis;
  sunCardinal: string;
  facingAzimuthDeg?: number;
  facingCardinal?: string;
  relation: LightingRelation;
  relative3D?: RelativeSun3D;
  isMismatch: boolean;
  summary: string;
  advice: string;
}

export function buildSolarShootingHint(params: {
  dateStr: string;
  timeStr: string;
  lat: number;
  lng: number;
  areaLabel: string;
  facingAzimuthDeg?: number;
  lightingNote?: string;
}): SolarShootingHint {
  const solar = analyzeSolarLighting(
    params.dateStr,
    params.timeStr,
    params.lat,
    params.lng
  );
  const sunCardinal = azimuthDegToCardinal(solar.azimuthDeg);
  const altRounded = Math.round(solar.altitudeDeg);
  const summary = `${params.dateStr} ${params.timeStr}（${params.areaLabel}）：太陽は${sunCardinal}・高度${altRounded}°（日没 ${solar.sunsetTime}）`;

  if (typeof params.facingAzimuthDeg !== 'number') {
    const relation: LightingRelation =
      solar.altitudeDeg <= 0
        ? { kind: 'night', label: '日没後・夜間（人工光メイン）' }
        : { kind: 'backlight', label: '自動（コンテの狙い優先）' };
    const lowSunNote =
      solar.altitudeDeg > 0 && solar.altitudeDeg <= 15
        ? ` 太陽が低い（${altRounded}°）ため建物や木立で影になりやすい時間です。`
        : '';
    return {
      solar,
      sunCardinal,
      relation,
      isMismatch: false,
      summary,
      advice: `現場でカメラを向ける方角を選ぶと、建物の前／後ろどちらに太陽が来るか3Dと影に反映されます。${lowSunNote}`,
    };
  }

  const facingAzimuthDeg = normalizeAzimuthDeg(params.facingAzimuthDeg);
  const facingCardinal = azimuthDegToCardinal(facingAzimuthDeg);
  const oppositeCardinal = azimuthDegToCardinal(solar.azimuthDeg + 180);
  const relative3D = computeRelativeSunFor3D(solar, facingAzimuthDeg);
  const relation = classifyLightingRelation(relative3D.relDeg, solar.altitudeDeg);

  const note = params.lightingNote || '';
  const wantsBacklight = /逆光|シルエット/.test(note);
  const wantsFrontlight = /順光/.test(note);

  let isMismatch = false;
  let advice = `${facingCardinal}向きで撮影：${relation.label}になります。`;

  if (relation.kind === 'night') {
    advice = `${facingCardinal}向きで撮影：日没後の時間帯です。建物のライトアップや街灯を主役に露出を合わせてください。`;
  } else if (wantsBacklight && relation.kind === 'frontlight') {
    isMismatch = true;
    advice = `狙いは逆光ですが、${facingCardinal}向きでは順光になります。太陽のある【${sunCardinal}】を奥にするか、立ち位置をずらしてみてください。`;
  } else if (wantsFrontlight && relation.kind === 'backlight') {
    isMismatch = true;
    advice = `狙いは順光ですが、${facingCardinal}向きでは逆光になります。顔や建物を明るく撮るなら【${oppositeCardinal}】向きにするか露出を上げてください。`;
  } else if (solar.altitudeDeg > 0 && solar.altitudeDeg <= 15) {
    advice = `${facingCardinal}向きで撮影：${relation.label}。太陽が低い（約${altRounded}°）ため、木や建物の影に入りやすい時間帯です。`;
  }

  return {
    solar,
    sunCardinal,
    facingAzimuthDeg,
    facingCardinal,
    relation,
    relative3D,
    isMismatch,
    summary,
    advice,
  };
}
