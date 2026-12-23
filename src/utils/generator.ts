import {
  CAMERA_WORKS,
  NON_PERSON_ORIENTATIONS,
  PERSON_ORIENTATIONS,
  SHOT_TEMPLATES,
  getCameraWorkById,
  getDefaultFocalForShotSize,
  getDefaultFocalMm,
  hasZoomCapability,
  isFocalMmCoveredByLenses,
  isShotWithPerson,
  snapFocalForLenses,
} from '../data/knowledgeBase';
import {
  AspectRatio,
  CameraAngleType,
  CameraLensSpec,
  EmotionCurveType,
  FocalLengthOption,
  MotionIntensity,
  PatternKey,
  PatternPlan,
  PersonCountMode,
  PlannedShot,
  Project,
  ScopeMode,
  SectionRole,
  ShotSize,
  ShotTemplate,
  SpotPlanItem,
  SubjectOrientation,
  TimeOfDay,
  ToneType,
} from '../types';
import {
  ExtractedAudioResult,
  deriveCutSegmentsFromWaveform,
  generateSyntheticWaveform,
  sliceWaveformForTrimRange,
} from './audioWaveform';
import { SAMPLE_TABITOMO_SHARE_URL, parseTabitomoShareInput } from './tabitomo';
import { loadCustomShotTemplates } from './customTemplates';

export function getCombinedShotTemplates(
  explicitCustom?: ShotTemplate[]
): ShotTemplate[] {
  const custom = explicitCustom ?? loadCustomShotTemplates();
  if (custom.length === 0) return SHOT_TEMPLATES;
  const customIds = new Set(custom.map((c) => c.id));
  return [...custom, ...SHOT_TEMPLATES.filter((t) => !customIds.has(t.id))];
}

const PREF_STORAGE_KEY = 'otoconte_pref_scores_v2';

export function getPreferenceScores(): Record<string, number> {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return {};
    const raw = window.localStorage.getItem(PREF_STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export function recordSwapFeedback(
  removedTemplateId: string,
  chosenTemplateId: string
): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const current = getPreferenceScores();
    current[removedTemplateId] = Math.max(
      -5,
      (current[removedTemplateId] || 0) - 1
    );
    current[chosenTemplateId] = Math.min(
      5,
      (current[chosenTemplateId] || 0) + 1
    );
    window.localStorage.setItem(PREF_STORAGE_KEY, JSON.stringify(current));
  } catch {
    // ignore
  }
}

export interface GenerationInput {
  title: string;
  memo?: string;
  scopeMode: ScopeMode;
  aspectRatio: AspectRatio;
  locationTags: string[];
  subject: string;
  personCount?: PersonCountMode;
  cameraLenses?: CameraLensSpec[];
  timeOfDay?: TimeOfDay;
  songTitle?: string;
  durationSec: number;
  audioTrimStartSec?: number;
  audioFullDurationSec?: number;
  fullWaveformPeaks?: number[];
  bpm?: number;
  climaxDropSec?: number;
  emotions: string[];
  tone: ToneType;
  emotionCurve: EmotionCurveType;
  motionIntensity?: MotionIntensity;
  spots?: SpotPlanItem[];
  tripDate?: string;
  waveformPeaks?: number[];
  audioFileName?: string;
  isAudioDriven?: boolean;
  customTemplates?: ShotTemplate[];
}

const SECTION_LABELS: Record<SectionRole, string> = {
  intro: '導入',
  build: 'ビルド',
  peak: 'ピーク',
  outro: '余韻',
};

export function calculateSectionDurations(
  totalSec: number,
  climaxDropSec?: number,
  patternKey: PatternKey = 'A'
): Record<SectionRole, number> {
  const safeTotal = Math.max(6, Math.min(180, Math.round(totalSec)));

  let introRatio = safeTotal <= 30 ? 0.15 : 0.12;
  let buildRatio = safeTotal <= 30 ? 0.35 : 0.33;
  let peakRatio = 0.35;
  let outroRatio = safeTotal <= 30 ? 0.15 : 0.2;

  if (patternKey === 'B') {
    outroRatio += 0.05;
    buildRatio -= 0.05;
  }

  if (
    typeof climaxDropSec === 'number' &&
    climaxDropSec >= 2.0 &&
    climaxDropSec <= safeTotal - 2.5
  ) {
    const preClimaxRatio = climaxDropSec / safeTotal;
    introRatio = Math.max(0.1, Math.min(0.22, preClimaxRatio * 0.28));
    buildRatio = Math.max(0.15, preClimaxRatio - introRatio);
    const remaining = 1 - (introRatio + buildRatio);
    peakRatio = remaining * 0.65;
    outroRatio = remaining * 0.35;
  }

  const intro = Math.max(2, Math.round(safeTotal * introRatio * 2) / 2);
  const build = Math.max(2.5, Math.round(safeTotal * buildRatio * 2) / 2);
  const peak = Math.max(2.5, Math.round(safeTotal * peakRatio * 2) / 2);
  const outro = Math.max(
    1.5,
    Number((safeTotal - (intro + build + peak)).toFixed(1))
  );

  return { intro, build, peak, outro };
}

export function calculateTargetAvgShotSec(
  patternKey: PatternKey,
  bpm?: number
): number {
  const safeBpm = bpm || 100;
  if (patternKey === 'A') {
    const bpmDelta = Math.max(0, Math.min(0.5, ((safeBpm - 90) / 90) * 0.5));
    return Number((3.2 - bpmDelta).toFixed(2));
  }
  if (patternKey === 'B') {
    return 4.8;
  }
  return safeBpm < 95 ? 2.4 : 2.0;
}

const PERSON_ONLY_CAMERA_WORKS = new Set([
  'tracking-side',
  'tracking-behind',
  'frame-in-out',
  'table-across',
]);

const ZOOM_CAMERA_WORKS = new Set(['zoom-in', 'zoom-out', 'dolly-zoom']);

function sanitizeFocalMentionsForLenses(
  text: string,
  effectiveMm: number,
  lenses?: CameraLensSpec[]
): string {
  if (!lenses || lenses.length === 0) return text;
  return text.replace(/(?<!\d)(16|24|35|50|85)mm/g, (full, mmStr: string) => {
    const mm = Number.parseInt(mmStr, 10);
    return isFocalMmCoveredByLenses(mm, lenses) ? full : `${effectiveMm}mm`;
  });
}

function isCameraWorkAllowedForAutoPlan(
  cwId: string,
  usedCameraWorkCounts: Record<string, number>,
  cameraLenses?: CameraLensSpec[]
): boolean {
  const cw = getCameraWorkById(cwId);
  if (cw.specialOnly) return false;
  if (!hasZoomCapability(cameraLenses) && ZOOM_CAMERA_WORKS.has(cw.id)) {
    return false;
  }
  if (
    typeof cw.maxPerPlan === 'number' &&
    (usedCameraWorkCounts[cw.id] || 0) >= cw.maxPerPlan
  ) {
    return false;
  }
  return true;
}

function pickDiverseMovingCameraWork(
  role: SectionRole,
  template: ShotTemplate,
  shotIndex: number,
  prevCameraWorkId: string | null,
  usedCameraWorkCounts: Record<string, number>,
  isPersonShot: boolean,
  emotions: string[],
  patternKey?: PatternKey,
  cameraLenses?: CameraLensSpec[]
): string {
  const candidatesByRolePerson: Record<SectionRole, string[]> = {
    intro: [
      'pan-slow',
      'truck-slide',
      'tilt-down',
      'crane-rise',
      'zoom-out',
      'pedestal-down',
      'dolly-in',
    ],
    build: [
      'tracking-side',
      'truck-slide',
      'tracking-behind',
      'handheld',
      'dolly-tilt-up',
      'pedestal-down',
      'zoom-in',
      'tilt-up',
      'pan-slow',
    ],
    peak: [
      'dolly-in',
      'crane-rise',
      'arc-circle',
      'handheld',
      'dolly-tilt-up',
      'truck-slide',
      'tracking-side',
      'zoom-in',
    ],
    outro: ['dolly-back', 'zoom-out', 'tilt-up', 'pan-slow', 'pedestal-down'],
  };

  const candidatesByRoleScenic: Record<SectionRole, string[]> = {
    intro: [
      'pan-slow',
      'truck-slide',
      'tilt-down',
      'zoom-out',
      'pedestal-down',
      'crane-rise',
      'dolly-in',
    ],
    build: [
      'truck-slide',
      'handheld',
      'dolly-tilt-up',
      'pedestal-down',
      'zoom-in',
      'pan-slow',
      'tilt-up',
      'dolly-in',
    ],
    peak: [
      'crane-rise',
      'dolly-tilt-up',
      'truck-slide',
      'dolly-in',
      'zoom-in',
      'pan-slow',
    ],
    outro: ['dolly-back', 'zoom-out', 'pan-slow', 'pedestal-down', 'tilt-up'],
  };

  const allowZoom = hasZoomCapability(cameraLenses);
  const rawPool = isPersonShot
    ? candidatesByRolePerson[role]
    : candidatesByRoleScenic[role];
  const poolIds = rawPool.filter((id) => {
    if (!isPersonShot && PERSON_ONLY_CAMERA_WORKS.has(id)) return false;
    if (!allowZoom && ZOOM_CAMERA_WORKS.has(id)) return false;
    if (getCameraWorkById(id).specialOnly) return false;
    return true;
  });

  let bestId = poolIds[0] || 'dolly-in';
  let bestScore = -99999;

  poolIds.forEach((cwId, idx) => {
    const cw = getCameraWorkById(cwId);
    let score = 0;

    if (cwId === prevCameraWorkId) score -= 1000;
    if (
      typeof cw.maxPerPlan === 'number' &&
      (usedCameraWorkCounts[cwId] || 0) >= cw.maxPerPlan
    ) {
      score -= 1000;
    }

    score -= (usedCameraWorkCounts[cwId] || 0) * 35;

    if (cwId === template.cameraWorkId) score += 14;
    if (cw.goodForRoles.includes(role)) score += 6;
    score += cw.goodForEmotions.filter((e) => emotions.includes(e)).length * 2.5;

    // 画角サイズ×カメラワーク速度の適合スコア
    if (
      (template.shotSize === '超引き' || template.shotSize === '引き') &&
      cw.speed === '速い'
    ) {
      score -= 18;
    }
    if (
      (template.shotSize === '寄り' || template.shotSize === '超寄り') &&
      cw.speed === 'ゆっくり'
    ) {
      score += 8;
    }

    if (
      patternKey === 'C' &&
      (cwId === 'truck-slide' || cwId === 'zoom-in' || cwId === 'arc-circle')
    ) {
      score += 5;
    }
    if (patternKey === 'B' && (cwId === 'pan-slow' || cwId === 'zoom-out' || cwId === 'dolly-back')) {
      score += 4;
    }

    score += ((shotIndex * 7 + idx * 3) % 5) * 0.25;

    if (score > bestScore) {
      bestScore = score;
      bestId = cwId;
    }
  });

  return bestId;
}

/**
 * カメラワーク選定ロジック（motionIntensity に応じて動きの比率をコントロールし、同じ動きの連続や偏りを防ぐ）：
 * - 'low' (控えめ): 約30%が動きあり
 * - 'medium' (標準・デフォルト): 約55%が動きあり（FIXと多彩な動きが交互に並ぶ）
 * - 'high' (多め): 約78%が動きあり
 */
function selectBalancedCameraWork(
  template: ShotTemplate,
  shotIndex: number,
  isClimaxFirstShot: boolean,
  isPreClimaxHold: boolean,
  onsetStrength: number,
  movingWorkUsedCount: number,
  maxMovingWorksAllowed: number,
  prevCameraWorkId: string | null,
  intensity: MotionIntensity,
  usedCameraWorkCounts: Record<string, number>,
  isPersonShot: boolean,
  emotions: string[] = [],
  patternKey?: PatternKey,
  cameraLenses?: CameraLensSpec[]
): { id: string; name: string; reason: string } {
  const fixWork = getCameraWorkById('fix');

  // サビ直前の「溜め」は、次のサビ頭との落差を作るためFIXで止める
  if (isPreClimaxHold && intensity !== 'high') {
    return {
      id: 'fix',
      name: fixWork.name,
      reason: 'サビ直前の「溜め」：完全固定で時間を止め、直後のサビ頭とのコントラストを作る',
    };
  }

  // サビ頭（ピーク1発目）は確実に動きのあるカメラワークを入れる
  if (isClimaxFirstShot) {
    const tmplWork = getCameraWorkById(template.cameraWorkId);
    const canUseTmplMove =
      !tmplWork.isStatic &&
      tmplWork.id !== prevCameraWorkId &&
      (isPersonShot || !PERSON_ONLY_CAMERA_WORKS.has(tmplWork.id)) &&
      isCameraWorkAllowedForAutoPlan(
        tmplWork.id,
        usedCameraWorkCounts,
        cameraLenses
      ) &&
      (usedCameraWorkCounts[tmplWork.id] || 0) === 0;
    const peakWorkId = canUseTmplMove
      ? tmplWork.id
      : pickDiverseMovingCameraWork(
          'peak',
          template,
          shotIndex,
          prevCameraWorkId,
          usedCameraWorkCounts,
          isPersonShot,
          emotions,
          patternKey,
          cameraLenses
        );
    const peakWork = getCameraWorkById(peakWorkId);
    return {
      id: peakWork.id,
      name: peakWork.name,
      reason: `サビ頭の解放に合わせ、${peakWork.shortName}で視線と感情を一気に引き込む`,
    };
  }

  const tmplWork = getCameraWorkById(template.cameraWorkId);
  const pickStaticWork = (): { id: string; name: string; reason: string } => {
    const rackWork = getCameraWorkById('rack-focus');
    const rackLimit = typeof rackWork.maxPerPlan === 'number' ? rackWork.maxPerPlan : 2;
    const canUseRackFocus =
      (template.orientation === 'foreground-reveal' ||
        template.orientation === 'over-shoulder' ||
        template.orientation === 'nature-detail') &&
      prevCameraWorkId !== 'rack-focus' &&
      (usedCameraWorkCounts['rack-focus'] || 0) < rackLimit;
    const canUseTmplStatic =
      tmplWork.isStatic &&
      tmplWork.id !== prevCameraWorkId &&
      isCameraWorkAllowedForAutoPlan(
        tmplWork.id,
        usedCameraWorkCounts,
        cameraLenses
      ) &&
      (isPersonShot || !PERSON_ONLY_CAMERA_WORKS.has(tmplWork.id));
    const staticId = canUseTmplStatic
      ? tmplWork.id
      : canUseRackFocus
        ? 'rack-focus'
        : 'fix';
    const stWork = getCameraWorkById(staticId);
    return {
      id: stWork.id,
      name: stWork.name,
      reason: `${stWork.effect}`,
    };
  };

  // すでに上限回数に達している場合は静止系（FIX / ピント送り / フレームインアウト）
  if (movingWorkUsedCount >= maxMovingWorksAllowed) {
    return pickStaticWork();
  }

  // テンプレート自体が未使用の動きワークを持っている場合はそのまま活かす（人物なし時に人物専用ワークは除外）
  if (
    !tmplWork.isStatic &&
    tmplWork.id !== prevCameraWorkId &&
    (usedCameraWorkCounts[tmplWork.id] || 0) === 0 &&
    (isPersonShot || !PERSON_ONLY_CAMERA_WORKS.has(tmplWork.id)) &&
    isCameraWorkAllowedForAutoPlan(
      tmplWork.id,
      usedCameraWorkCounts,
      cameraLenses
    )
  ) {
    return {
      id: tmplWork.id,
      name: tmplWork.name,
      reason: `音の展開に合わせ、${tmplWork.shortName}で映像にリズムと奥行きを与える`,
    };
  }

  // 標準(medium)または多め(high)のとき、静→動のリズムを作るために適切なカメラワークを付与
  const prevWasStatic =
    !prevCameraWorkId || getCameraWorkById(prevCameraWorkId).isStatic;
  const shouldInjectMotion =
    intensity === 'high' ||
    (intensity === 'medium' &&
      (prevWasStatic || onsetStrength >= 0.14 || shotIndex % 2 === 1));

  if (shouldInjectMotion) {
    const chosenId = pickDiverseMovingCameraWork(
      template.role,
      template,
      shotIndex,
      prevCameraWorkId,
      usedCameraWorkCounts,
      isPersonShot,
      emotions,
      patternKey,
      cameraLenses
    );
    const chosenWork = getCameraWorkById(chosenId);
    return {
      id: chosenWork.id,
      name: chosenWork.name,
      reason: `${SECTION_LABELS[template.role]}のアクセントとして${chosenWork.shortName}を入れ、${chosenWork.effect}`,
    };
  }

  return pickStaticWork();
}

const ALL_ORIENTATIONS: SubjectOrientation[] = [
  ...NON_PERSON_ORIENTATIONS,
  ...PERSON_ORIENTATIONS,
];

const ALL_SHOT_SIZES: ShotSize[] = [
  '超引き',
  '引き',
  'ミドル',
  '寄り',
  '超寄り',
];

export function assignSpotsToSegments(
  segmentCount: number,
  spots: SpotPlanItem[]
): Array<SpotPlanItem | undefined> {
  if (segmentCount <= 0) return [];
  const activeSpots = spots.filter((s) => s.weight !== 'skip');
  if (activeSpots.length === 0) {
    return Array.from({ length: segmentCount }, () => undefined);
  }

  const mainIndices: number[] = [];
  const bridgeIndices: number[] = [];
  activeSpots.forEach((spot, idx) => {
    if (spot.weight === 'bridge') bridgeIndices.push(idx);
    else mainIndices.push(idx);
  });

  const counts = new Array<number>(activeSpots.length).fill(0);

  if (mainIndices.length === 0) {
    for (let i = 0; i < segmentCount; i++) {
      const idx = Math.min(
        bridgeIndices.length - 1,
        Math.floor((i / segmentCount) * bridgeIndices.length)
      );
      counts[bridgeIndices[idx]] += 1;
    }
  } else if (segmentCount <= mainIndices.length) {
    for (let i = 0; i < segmentCount; i++) {
      const mPick =
        segmentCount === 1
          ? mainIndices[0]
          : mainIndices[
              Math.round((i * (mainIndices.length - 1)) / (segmentCount - 1))
            ];
      counts[mPick] += 1;
    }
  } else {
    for (const mIdx of mainIndices) {
      counts[mIdx] = 1;
    }
    let remaining = segmentCount - mainIndices.length;

    const maxBridgeSlots =
      bridgeIndices.length > 0 && remaining > 0
        ? Math.min(
            bridgeIndices.length,
            remaining,
            Math.max(1, Math.floor(segmentCount * 0.25))
          )
        : 0;

    for (let b = 0; b < maxBridgeSlots; b++) {
      const bPickIdx =
        maxBridgeSlots === 1
          ? bridgeIndices[0]
          : bridgeIndices[
              Math.round((b * (bridgeIndices.length - 1)) / (maxBridgeSlots - 1))
            ];
      counts[bPickIdx] = 1;
      remaining--;
    }

    let roundIdx = 0;
    while (remaining > 0) {
      counts[mainIndices[roundIdx % mainIndices.length]] += 1;
      roundIdx++;
      remaining--;
    }
  }

  const result: Array<SpotPlanItem | undefined> = [];
  for (let i = 0; i < activeSpots.length; i++) {
    for (let c = 0; c < counts[i]; c++) {
      result.push(activeSpots[i]);
    }
  }
  while (result.length < segmentCount) {
    result.push(activeSpots[activeSpots.length - 1]);
  }
  return result.slice(0, segmentCount);
}

export function generateShotsForPattern(
  input: GenerationInput,
  patternKey: PatternKey
): PlannedShot[] {
  const prefScores = getPreferenceScores();
  const avgSec = calculateTargetAvgShotSec(patternKey, input.bpm);
  const rawTotalShots = Math.round(input.durationSec / avgSec);
  const totalShots = Math.max(5, Math.min(20, rawTotalShots));

  const peaks =
    input.waveformPeaks && input.waveformPeaks.length > 0
      ? input.waveformPeaks
      : generateSyntheticWaveform(
          input.durationSec,
          input.climaxDropSec,
          input.emotionCurve
        );

  const segments = deriveCutSegmentsFromWaveform(
    peaks,
    input.durationSec,
    input.climaxDropSec,
    totalShots
  );

  const intensity: MotionIntensity = input.motionIntensity || 'medium';
  const ratioMap: Record<MotionIntensity, number> = {
    low: 0.3,
    medium: 0.55,
    high: 0.78,
  };
  const baseMotionRatio =
    patternKey === 'B' ? Math.max(0.25, ratioMap[intensity] - 0.15) : ratioMap[intensity];
  const maxMovingWorksAllowed = Math.max(
    1,
    Math.round(segments.length * baseMotionRatio)
  );

  const activeLocations =
    input.locationTags.length > 0 ? input.locationTags : ['海'];
  const isNonPersonSubject =
    input.subject === '風景のみ' || input.subject === 'モノ・商品';
  const allTemplates = getCombinedShotTemplates(input.customTemplates);

  const subjectMatchedTemplates = allTemplates.filter((t) => {
    const subMatch = t.subjects.includes(input.subject);
    if (!subMatch) return false;
    if (isNonPersonSubject && isShotWithPerson(t, input.subject)) return false;
    return true;
  });

  const eligibleTemplates = subjectMatchedTemplates.filter(
    (t) =>
      t.locations.includes('汎用') ||
      t.locations.some((loc) => activeLocations.includes(loc))
  );

  const pool =
    eligibleTemplates.length >= 6
      ? eligibleTemplates
      : subjectMatchedTemplates.length > 0
        ? subjectMatchedTemplates
        : allTemplates;

  const usedTemplateIds = new Set<string>();
  const usedCameraWorkCounts: Record<string, number> = {};
  let dutchAngleCount = 0;
  let highAngleCount = 0;
  const avoidDutchForEmotion =
    input.emotions.includes('ロマンチック') ||
    input.emotions.includes('きらきら');
  const maxPersonShots = isNonPersonSubject
    ? 0
    : Math.max(2, Math.floor(segments.length * 0.55));
  let personShotCount = 0;
  let consecutivePersonCount = 0;

  let prevCategory: string | null = null;
  let prevShotSize: ShotSize | null = null;
  let prevOrientation: SubjectOrientation | null = null;
  let prevAngle: CameraAngleType | null = null;
  let prevCameraWorkId: string | null = null;
  let movingWorkUsedCount = 0;

  const assignedSpots =
    input.scopeMode === 'multi-spot'
      ? assignSpotsToSegments(segments.length, input.spots || [])
      : [];
  const plannedShots: PlannedShot[] = [];

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const role = seg.section;
    const nextSeg = segments[i + 1];
    const isPreClimaxHold = role === 'build' && nextSeg?.section === 'peak';
    const isClimaxFirstShot =
      role === 'peak' && (i === 0 || segments[i - 1]?.section !== 'peak');
    const isFirstShot = i === 0;
    const isLastShot = i === segments.length - 1;

    let targetShotSize: ShotSize = 'ミドル';
    if (isFirstShot) {
      targetShotSize = patternKey === 'C' ? '寄り' : '超引き';
    } else if (isLastShot) {
      targetShotSize = '超引き';
    } else if (isPreClimaxHold) {
      targetShotSize = '引き';
    } else if (isClimaxFirstShot) {
      targetShotSize = prevShotSize === '超寄り' ? '超引き' : '超寄り';
    } else {
      if (prevShotSize === '超引き' || prevShotSize === '引き') {
        targetShotSize = i % 2 === 0 ? '寄り' : 'ミドル';
      } else if (prevShotSize === 'ミドル') {
        targetShotSize = i % 2 === 0 ? '超寄り' : '引き';
      } else {
        targetShotSize = i % 2 === 0 ? '引き' : 'ミドル';
      }
    }

    let bestTemplate = pool[0];
    let bestScore = -99999;

    for (const cand of pool) {
      let score = 0;
      const candIsPerson = isShotWithPerson(cand, input.subject);

      if (cand.role === role) score += 18;
      else if (
        (role === 'build' && cand.role === 'intro') ||
        (role === 'peak' && cand.role === 'build')
      ) {
        score += 4;
      } else {
        score -= 15;
      }

      if (usedTemplateIds.has(cand.id)) score -= 500;
      if (prevOrientation && cand.orientation === prevOrientation) score -= 85;
      if (prevShotSize && cand.shotSize === prevShotSize) score -= 45;
      if (prevCategory && cand.category === prevCategory) score -= 35;
      if (prevAngle && cand.angle !== prevAngle) score += 8;
      if (cand.shotSize === targetShotSize) score += 15;

      // 人物ショット過多を防ぎ、風景・空間・質感・手元とバランスよく混在させる
      if (!isNonPersonSubject) {
        if (candIsPerson && personShotCount >= maxPersonShots) {
          score -= 140;
        }
        if (candIsPerson && consecutivePersonCount >= 2) {
          score -= 75;
        } else if (!candIsPerson && consecutivePersonCount >= 2) {
          score += 28;
        }
        if ((isFirstShot || isLastShot) && !candIsPerson) {
          score += 14;
        }
      }

      score +=
        cand.emotions.filter((e) => input.emotions.includes(e)).length * 2.5;
      score +=
        cand.locations.filter((l) => l !== '汎用' && activeLocations.includes(l))
          .length * 3.5;
      score += (prefScores[cand.id] || 0) * 1.5;
      if (cand.isCustom) score += 8;

      if (!isNonPersonSubject) {
        if (input.personCount === 2 && cand.personCount === 2) {
          score += 24;
        } else if (input.personCount === 1 && cand.personCount === 2) {
          score -= 30;
        }
      }

      if (!isNonPersonSubject) {
        if (isPreClimaxHold && cand.id === 'build-preclimax-back-hold')
          score += 18;
        if (isClimaxFirstShot && cand.id === 'peak-lookback-85mm') score += 18;
      } else {
        if (isPreClimaxHold && cand.id === 'build-preclimax-scenery-still')
          score += 22;
        if (
          isClimaxFirstShot &&
          (cand.id === 'peak-scenic-crane-reveal' ||
            cand.id === 'peak-scenic-chapel-dollytilt')
        ) {
          score += 22;
        }
      }

      if (
        input.tone === 'dark' &&
        role === 'peak' &&
        cand.id === 'peak-dark-dutch-closeup' &&
        !isNonPersonSubject
      ) {
        score += 22;
      }
      if (
        input.emotionCurve === 'light-ending' &&
        isLastShot &&
        cand.id === 'outro-light-dollyback'
      ) {
        score += 28;
      }

      if (
        patternKey === 'B' &&
        (cand.angle === 'eye-level' || cand.angle === 'low-angle')
      ) {
        score += 4;
      }
      if (
        patternKey === 'C' &&
        (cand.orientation === 'hands-detail' ||
          cand.orientation === 'nature-detail' ||
          cand.orientation === 'low-feet' ||
          cand.orientation === 'side-profile')
      ) {
        score += 6;
      }

      if (
        cand.angle === 'dutch-angle' &&
        (avoidDutchForEmotion || dutchAngleCount >= 1)
      ) {
        score -= 500;
      }
      if (cand.angle === 'high-angle' && highAngleCount >= 2) {
        score -= 40;
      }
      if (input.cameraLenses && input.cameraLenses.length > 0) {
        if (
          isFocalMmCoveredByLenses(
            getDefaultFocalMm(cand.defaultFocalLength),
            input.cameraLenses
          )
        ) {
          score += 18;
        } else {
          score -= 18;
        }
      }

      if (score > bestScore) {
        bestScore = score;
        bestTemplate = cand;
      }
    }

    usedTemplateIds.add(bestTemplate.id);
    prevCategory = bestTemplate.category;

    const finalAngle: CameraAngleType =
      bestTemplate.angle === 'dutch-angle' &&
      (avoidDutchForEmotion || dutchAngleCount >= 1)
        ? 'eye-level'
        : bestTemplate.angle;
    if (finalAngle === 'dutch-angle') dutchAngleCount++;
    if (finalAngle === 'high-angle') highAngleCount++;

    let finalShotSize: ShotSize = bestTemplate.shotSize;
    if (prevShotSize && finalShotSize === prevShotSize) {
      finalShotSize =
        ALL_SHOT_SIZES.find((sz) => sz !== prevShotSize) || targetShotSize;
    }

    const templateHasPerson = isShotWithPerson(bestTemplate, input.subject);
    let finalOrientation: SubjectOrientation = bestTemplate.orientation;
    if (prevOrientation && finalOrientation === prevOrientation) {
      const orientationCandidates =
        isNonPersonSubject || !templateHasPerson
          ? NON_PERSON_ORIENTATIONS
          : ALL_ORIENTATIONS;
      finalOrientation =
        orientationCandidates.find((o) => o !== prevOrientation) ||
        'landscape-only';
    }

    const finalIncludesPerson = isShotWithPerson(
      {
        orientation: finalOrientation,
        includesPerson: bestTemplate.includesPerson,
        stageType: bestTemplate.stageType,
      },
      input.subject
    );

    if (finalIncludesPerson) {
      personShotCount++;
      consecutivePersonCount++;
    } else {
      consecutivePersonCount = 0;
    }

    prevShotSize = finalShotSize;
    prevOrientation = finalOrientation;
    prevAngle = finalAngle;

    const rawFocalLength: FocalLengthOption =
      finalShotSize === bestTemplate.shotSize
        ? bestTemplate.defaultFocalLength
        : getDefaultFocalForShotSize(finalShotSize);
    const snappedFocal = snapFocalForLenses(rawFocalLength, input.cameraLenses);
    const focalLength: FocalLengthOption = snappedFocal.focalLength;
    const effectiveMm = snappedFocal.exactMm ?? getDefaultFocalMm(focalLength);
    const adjustOverrideMm =
      snappedFocal.exactMm !== undefined
        ? snappedFocal.exactMm
        : bestTemplate.defaultCameraAdjust?.focalLengthMm !== undefined &&
            !isFocalMmCoveredByLenses(
              bestTemplate.defaultCameraAdjust.focalLengthMm,
              input.cameraLenses
            )
          ? effectiveMm
          : undefined;
    const mergedCameraAdjust =
      bestTemplate.defaultCameraAdjust || adjustOverrideMm !== undefined
        ? {
            ...(bestTemplate.defaultCameraAdjust || {}),
            ...(adjustOverrideMm !== undefined
              ? { focalLengthMm: adjustOverrideMm }
              : {}),
          }
        : undefined;

    const cwInfo = selectBalancedCameraWork(
      bestTemplate,
      i,
      isClimaxFirstShot,
      isPreClimaxHold,
      seg.onsetStrength,
      movingWorkUsedCount,
      maxMovingWorksAllowed,
      prevCameraWorkId,
      intensity,
      usedCameraWorkCounts,
      finalIncludesPerson,
      input.emotions,
      patternKey,
      input.cameraLenses
    );

    usedCameraWorkCounts[cwInfo.id] =
      (usedCameraWorkCounts[cwInfo.id] || 0) + 1;
    const isMoving = !getCameraWorkById(cwInfo.id).isStatic;
    if (isMoving) movingWorkUsedCount++;
    prevCameraWorkId = cwInfo.id;

    const assignedSpot =
      input.scopeMode === 'multi-spot' ? assignedSpots[i] : undefined;

    const baseShortTitle = assignedSpot
      ? `${assignedSpot.name}：${bestTemplate.shortTitle.replace(/^【.*?】/, '')}`
      : bestTemplate.shortTitle;
    const shortTitle = sanitizeFocalMentionsForLenses(
      baseShortTitle,
      effectiveMm,
      input.cameraLenses
    );
    const sanitizedText = sanitizeFocalMentionsForLenses(
      bestTemplate.text,
      effectiveMm,
      input.cameraLenses
    );

    const isEssential =
      isFirstShot || isPreClimaxHold || isClimaxFirstShot || isLastShot;

    plannedShots.push({
      id: `${patternKey}-shot-${i + 1}-${Math.random().toString(36).slice(2, 6)}`,
      templateId: bestTemplate.id,
      section: role,
      durationSec: seg.durationSec,
      shortTitle,
      text: sanitizedText,
      shotSize: finalShotSize,
      focalLength,
      orientation: finalOrientation,
      angle: finalAngle,
      compositionRule: bestTemplate.compositionRule,
      cameraWorkId: cwInfo.id,
      cameraWorkName: cwInfo.name,
      cameraWorkReason: cwInfo.reason,
      ambientNote: bestTemplate.ambientNote,
      lightingNote:
        assignedSpot?.lightingSummary
          ? `${assignedSpot.lightingSummary} / ${bestTemplate.lightingNote}`
          : bestTemplate.lightingNote,
      transitionNote: bestTemplate.transitionNote,
      stageType: bestTemplate.stageType,
      includesPerson: finalIncludesPerson,
      personCount: bestTemplate.personCount,
      focusTarget: bestTemplate.focusTarget,
      hasLandmarkBackdrop: bestTemplate.hasLandmarkBackdrop,
      cameraAdjust: mergedCameraAdjust,
      spotName: assignedSpot?.name,
      spotTime: assignedSpot?.arrivalTime,
      energyLevel: seg.energyLevel,
      isEssential,
      done: false,
    });
  }

  const currentSum = plannedShots.reduce((acc, s) => acc + s.durationSec, 0);
  const diff = Number((input.durationSec - currentSum).toFixed(1));
  if (Math.abs(diff) > 0.01 && plannedShots.length > 0) {
    const lastIdx = plannedShots.length - 1;
    plannedShots[lastIdx].durationSec = Math.max(
      1.0,
      Number((plannedShots[lastIdx].durationSec + diff).toFixed(1))
    );
  }

  return plannedShots;
}

export function generateAllPatterns(
  input: GenerationInput
): Record<PatternKey, PatternPlan> {
  const shotsA = generateShotsForPattern(input, 'A');
  const shotsB = generateShotsForPattern(input, 'B');
  const shotsC = generateShotsForPattern(input, 'C');

  const calcAvg = (shots: PlannedShot[]) =>
    Number((input.durationSec / Math.max(1, shots.length)).toFixed(1));

  return {
    A: {
      key: 'A',
      name: 'A 王道シネマ構成',
      subtitle: '超引き(16mm)・横顔並走・肩越し・サビ頭85mm振り返り',
      description:
        '構図と被写体の向きを毎カット切り替え、サビ前の溜めから85mm超寄りへ解放する王道構成。',
      avgDurationSec: calcAvg(shotsA),
      shots: shotsA,
    },
    B: {
      key: 'B',
      name: 'B 余韻・長回し構成',
      subtitle: 'カット数を抑え、三分割余白とピント送りでじっくり魅せる構成',
      description:
        '1カットを長く保ち、固定カメラとゆっくりした動きで魅せる映画的な構成。',
      avgDurationSec: calcAvg(shotsB),
      shots: shotsB,
    },
    C: {
      key: 'C',
      name: 'C リズム・ディテール構成',
      subtitle: '地面すれすれ・手元超寄り・真上俯瞰などを小気味よく刻む構成',
      description:
        '音の立ち上がりに合わせてアングルと距離感をテンポよく切り替える構成。',
      avgDurationSec: calcAvg(shotsC),
      shots: shotsC,
    },
  };
}

/**
 * ボード画面上で「カメラワーク量（控えめ / 標準 / 多め）」を切り替えた際、
 * 現在のカット割りの尺や構図を保ったままカメラワーク配分だけを即座に再調整する
 */
export function applyMotionIntensityToShots(
  shots: PlannedShot[],
  intensity: MotionIntensity,
  subject?: string,
  cameraLenses?: CameraLensSpec[]
): PlannedShot[] {
  const ratioMap: Record<MotionIntensity, number> = {
    low: 0.28,
    medium: 0.55,
    high: 0.8,
  };
  const maxMoving = Math.max(1, Math.round(shots.length * ratioMap[intensity]));
  let movingUsed = 0;
  let prevCwId: string | null = null;
  const usedCounts: Record<string, number> = {};

  const allTemplates = getCombinedShotTemplates();
  return shots.map((s, idx) => {
    const nextShot = shots[idx + 1];
    const isPreClimaxHold = s.section === 'build' && nextShot?.section === 'peak';
    const isClimaxFirst =
      s.section === 'peak' && (idx === 0 || shots[idx - 1]?.section !== 'peak');

    const tmpl =
      allTemplates.find((t) => t.id === s.templateId) || allTemplates[0];
    const isPersonShot = isShotWithPerson(s, subject);

    const cwInfo = selectBalancedCameraWork(
      tmpl,
      idx,
      isClimaxFirst,
      isPreClimaxHold,
      0.22,
      movingUsed,
      maxMoving,
      prevCwId,
      intensity,
      usedCounts,
      isPersonShot,
      [],
      undefined,
      cameraLenses
    );

    usedCounts[cwInfo.id] = (usedCounts[cwInfo.id] || 0) + 1;
    if (!getCameraWorkById(cwInfo.id).isStatic) {
      movingUsed++;
    }
    prevCwId = cwInfo.id;

    return {
      ...s,
      cameraWorkId: cwInfo.id,
      cameraWorkName: cwInfo.name,
      cameraWorkReason: cwInfo.reason,
    };
  });
}

export function regenerateProjectFromAudio(
  project: Project,
  audio: ExtractedAudioResult
): Project {
  const updatedInput: GenerationInput = {
    title: project.title,
    memo: project.memo,
    scopeMode: project.scopeMode,
    aspectRatio: project.aspectRatio,
    locationTags: project.locationTags,
    subject: project.subject,
    personCount: project.personCount,
    cameraLenses: project.cameraLenses,
    timeOfDay: project.timeOfDay,
    songTitle: project.songTitle || audio.fileName.replace(/\.[^.]+$/, ''),
    durationSec: audio.durationSec,
    audioTrimStartSec: audio.trimStartSec,
    audioFullDurationSec: audio.fullDurationSec,
    fullWaveformPeaks: audio.fullPeaks,
    bpm: audio.estimatedBpm,
    climaxDropSec: audio.suggestedClimaxSec,
    emotions: project.emotions,
    tone: project.tone,
    emotionCurve: project.emotionCurve,
    motionIntensity: project.motionIntensity || 'medium',
    spots: project.spots,
    tripDate: project.tripDate,
    waveformPeaks: audio.peaks,
    audioFileName: audio.fileName,
    isAudioDriven: true,
  };

  const newPatterns = generateAllPatterns(updatedInput);
  const currentKey = project.selectedPattern;

  return {
    ...project,
    songTitle: updatedInput.songTitle,
    durationSec: audio.durationSec,
    audioTrimStartSec: audio.trimStartSec,
    audioFullDurationSec: audio.fullDurationSec,
    fullWaveformPeaks: audio.fullPeaks,
    bpm: audio.estimatedBpm,
    climaxDropSec: audio.suggestedClimaxSec,
    waveformPeaks: audio.peaks,
    audioFileName: audio.fileName,
    isAudioDriven: true,
    patterns: {
      A: newPatterns.A.shots,
      B: newPatterns.B.shots,
      C: newPatterns.C.shots,
    },
    shots: newPatterns[currentKey].shots,
  };
}

export function regenerateProjectForTrimRange(
  project: Project,
  newTrimStartSec: number,
  newClipDurationSec: number
): Project {
  const fullPeaks =
    project.fullWaveformPeaks ||
    project.waveformPeaks ||
    generateSyntheticWaveform(
      newClipDurationSec,
      newClipDurationSec * 0.45,
      project.emotionCurve
    );
  const fullDur =
    project.audioFullDurationSec ||
    Math.max(60, newTrimStartSec + newClipDurationSec);

  const sliced = sliceWaveformForTrimRange(
    fullPeaks,
    fullDur,
    newTrimStartSec,
    newClipDurationSec
  );

  const updatedInput: GenerationInput = {
    ...project,
    durationSec: sliced.durationSec,
    audioTrimStartSec: sliced.trimStartSec,
    bpm: sliced.estimatedBpm,
    climaxDropSec: sliced.suggestedClimaxSec,
    waveformPeaks: sliced.peaks,
    motionIntensity: project.motionIntensity || 'medium',
  };

  const newPatterns = generateAllPatterns(updatedInput);
  const currentKey = project.selectedPattern;

  return {
    ...project,
    durationSec: sliced.durationSec,
    audioTrimStartSec: sliced.trimStartSec,
    bpm: sliced.estimatedBpm,
    climaxDropSec: sliced.suggestedClimaxSec,
    waveformPeaks: sliced.peaks,
    patterns: {
      A: newPatterns.A.shots,
      B: newPatterns.B.shots,
      C: newPatterns.C.shots,
    },
    shots: newPatterns[currentKey].shots,
  };
}

export function getNextSwapShot(
  currentShot: PlannedShot,
  allCurrentShots: PlannedShot[],
  project: Pick<
    Project,
    | 'locationTags'
    | 'subject'
    | 'emotions'
    | 'tone'
    | 'emotionCurve'
    | 'personCount'
    | 'cameraLenses'
  >
): PlannedShot {
  const otherShots = allCurrentShots.filter((s) => s.id !== currentShot.id);
  const usedIds = new Set(allCurrentShots.map((s) => s.templateId));
  const usedWorkCounts: Record<string, number> = {};
  let dutchCount = 0;
  for (const s of otherShots) {
    usedWorkCounts[s.cameraWorkId] = (usedWorkCounts[s.cameraWorkId] || 0) + 1;
    if (s.angle === 'dutch-angle') dutchCount++;
  }
  const avoidDutchForEmotion =
    project.emotions.includes('ロマンチック') ||
    project.emotions.includes('きらきら');
  const allowZoom = hasZoomCapability(project.cameraLenses);

  const currentIdx = allCurrentShots.findIndex((s) => s.id === currentShot.id);
  const prevNeighbor = currentIdx > 0 ? allCurrentShots[currentIdx - 1] : null;
  const nextNeighbor =
    currentIdx >= 0 && currentIdx < allCurrentShots.length - 1
      ? allCurrentShots[currentIdx + 1]
      : null;

  const allTemplates = getCombinedShotTemplates();
  const isNonPersonSubject =
    project.subject === '風景のみ' || project.subject === 'モノ・商品';
  const filteredBySubject = allTemplates.filter((t) => {
    if (t.id === currentShot.templateId) return false;
    if (isNonPersonSubject) {
      return t.subjects.includes(project.subject) && !isShotWithPerson(t, project.subject);
    }
    return true;
  });
  const pool =
    filteredBySubject.length > 0
      ? filteredBySubject
      : allTemplates.filter((t) => t.id !== currentShot.templateId);

  let bestCand = pool[0] || allTemplates[0];
  let bestScore = -9999;

  for (const cand of pool) {
    let score = 0;
    if (cand.role === currentShot.section) score += 12;
    if (!usedIds.has(cand.id)) score += 20;

    if (cand.orientation !== currentShot.orientation) score += 14;
    if (prevNeighbor && cand.orientation === prevNeighbor.orientation)
      score -= 40;
    if (nextNeighbor && cand.orientation === nextNeighbor.orientation)
      score -= 40;

    if (prevNeighbor && cand.shotSize === prevNeighbor.shotSize) score -= 25;
    if (nextNeighbor && cand.shotSize === nextNeighbor.shotSize) score -= 25;

    if (cand.angle !== currentShot.angle) score += 8;
    if (
      cand.angle === 'dutch-angle' &&
      (avoidDutchForEmotion || dutchCount >= 1)
    ) {
      score -= 500;
    }

    const candWork = getCameraWorkById(cand.cameraWorkId);
    if (candWork.specialOnly) score -= 500;
    if (!allowZoom && ZOOM_CAMERA_WORKS.has(candWork.id)) score -= 250;
    if (
      typeof candWork.maxPerPlan === 'number' &&
      (usedWorkCounts[candWork.id] || 0) >= candWork.maxPerPlan
    ) {
      score -= 300;
    }

    if (
      cand.locations.includes('汎用') ||
      cand.locations.some((l) => project.locationTags.includes(l))
    ) {
      score += 5;
    }
    if (cand.subjects.includes(project.subject)) score += 4;
    if (project.personCount === 2 && cand.personCount === 2) score += 12;
    else if (project.personCount === 1 && cand.personCount === 2) score -= 15;
    if (project.cameraLenses && project.cameraLenses.length > 0) {
      if (
        isFocalMmCoveredByLenses(
          getDefaultFocalMm(cand.defaultFocalLength),
          project.cameraLenses
        )
      ) {
        score += 18;
      } else {
        score -= 18;
      }
    }
    score += Math.random() * 3;

    if (score > bestScore) {
      bestScore = score;
      bestCand = cand;
    }
  }

  recordSwapFeedback(currentShot.templateId, bestCand.id);

  let cw = getCameraWorkById(bestCand.cameraWorkId);
  if (
    cw.specialOnly ||
    (!allowZoom && ZOOM_CAMERA_WORKS.has(cw.id)) ||
    (typeof cw.maxPerPlan === 'number' &&
      (usedWorkCounts[cw.id] || 0) >= cw.maxPerPlan)
  ) {
    const fallbackId =
      currentShot.section === 'outro'
        ? 'dolly-back'
        : currentShot.section === 'peak'
          ? 'dolly-in'
          : 'fix';
    cw = getCameraWorkById(fallbackId);
  }
  const swapAngle: CameraAngleType =
    bestCand.angle === 'dutch-angle' && (avoidDutchForEmotion || dutchCount >= 1)
      ? 'eye-level'
      : bestCand.angle;

  const rawFocalLength =
    bestCand.defaultFocalLength || getDefaultFocalForShotSize(bestCand.shotSize);
  const snappedFocal = snapFocalForLenses(rawFocalLength, project.cameraLenses);
  const focalLength = snappedFocal.focalLength;
  const effectiveMm = snappedFocal.exactMm ?? getDefaultFocalMm(focalLength);
  const adjustOverrideMm =
    snappedFocal.exactMm !== undefined
      ? snappedFocal.exactMm
      : bestCand.defaultCameraAdjust?.focalLengthMm !== undefined &&
          !isFocalMmCoveredByLenses(
            bestCand.defaultCameraAdjust.focalLengthMm,
            project.cameraLenses
          )
        ? effectiveMm
        : undefined;
  const mergedCameraAdjust =
    bestCand.defaultCameraAdjust || adjustOverrideMm !== undefined
      ? {
          ...(bestCand.defaultCameraAdjust || {}),
          ...(adjustOverrideMm !== undefined
            ? { focalLengthMm: adjustOverrideMm }
            : {}),
        }
      : undefined;

  const baseShortTitle = currentShot.spotName
    ? `${currentShot.spotName}：${bestCand.shortTitle.replace(/^【.*?】/, '')}`
    : bestCand.shortTitle;

  return {
    ...currentShot,
    templateId: bestCand.id,
    shortTitle: sanitizeFocalMentionsForLenses(
      baseShortTitle,
      effectiveMm,
      project.cameraLenses
    ),
    text: sanitizeFocalMentionsForLenses(
      bestCand.text,
      effectiveMm,
      project.cameraLenses
    ),
    shotSize: bestCand.shotSize,
    focalLength,
    orientation: bestCand.orientation,
    angle: swapAngle,
    compositionRule: bestCand.compositionRule,
    cameraWorkId: cw.id,
    cameraWorkName: cw.name,
    cameraWorkReason: `${SECTION_LABELS[currentShot.section]} → ${cw.name}。${cw.effect}`,
    ambientNote: bestCand.ambientNote,
    lightingNote: bestCand.lightingNote,
    transitionNote: bestCand.transitionNote,
    stageType: bestCand.stageType,
    includesPerson: isShotWithPerson(bestCand, project.subject),
    personCount: bestCand.personCount,
    focusTarget: bestCand.focusTarget,
    hasLandmarkBackdrop: bestCand.hasLandmarkBackdrop,
    cameraAdjust: mergedCameraAdjust,
  };
}

export function buildAiConsultationPrompt(
  project: Project,
  userRequestNote?: string
): string {
  const shotsJson = project.shots.map((s, idx) => ({
    index: idx + 1,
    section: s.section,
    durationSec: s.durationSec,
    shotSize: s.shotSize,
    focalLength: s.focalLength,
    orientation: s.orientation,
    angle: s.angle,
    compositionRule: s.compositionRule,
    cameraWorkId: s.cameraWorkId,
    shortTitle: s.shortTitle,
    text: s.text,
  }));

  return `あなたはシネマティックVlogの撮影監督です。以下の絵コンテを私の要望に合わせて調整してください。
【鉄則】
1. 同じようなカットが2連続しないよう、隣り合うカットでは必ず orientation（landscape-only / architecture-space / nature-detail / foreground-reveal / from-behind / side-profile / look-back / front-view / over-shoulder / low-feet / hands-detail）、shotSize（超引き / 引き / ミドル / 寄り / 超寄り）、angle（eye-level / low-angle / ground-level / high-angle / top-down / dutch-angle）を変えてください。
2. カメラワークは静止系（fix / rack-focus / frame-in-out）と動き系（dolly-in / truck-slide / dolly-tilt-up / zoom-in / zoom-out / pedestal-down / tracking-side / pan-slow / crane-rise / arc-circle等）をバランスよく配置してください。

【条件】
- タイトル: ${project.title} (${project.aspectRatio} / ${project.durationSec}秒 / サビ頭: ${project.climaxDropSec || '自動'}秒)
- 要望: ${userRequestNote || '構図のバリエーションとメリハリをさらに高めてください'}

【現在のコンテ】
${JSON.stringify(shotsJson, null, 2)}

回答の最後に必ず \`\`\`json ... \`\`\` で更新後のJSON配列のみを出力してください（durationSecの合計は${project.durationSec}秒）。`;
}

export function parseAiResponseToShots(
  rawText: string,
  fallbackShots: PlannedShot[]
): PlannedShot[] | null {
  try {
    const codeBlockMatch = rawText.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const candidateStr = codeBlockMatch ? codeBlockMatch[1].trim() : rawText.trim();
    const arrayStart = candidateStr.indexOf('[');
    const arrayEnd = candidateStr.lastIndexOf(']');
    if (arrayStart === -1 || arrayEnd === -1 || arrayEnd <= arrayStart) return null;

    const parsed = JSON.parse(candidateStr.slice(arrayStart, arrayEnd + 1));
    if (!Array.isArray(parsed) || parsed.length === 0) return null;

    return parsed.map((item: any, idx: number) => {
      const base = fallbackShots[idx] || fallbackShots[fallbackShots.length - 1];
      const cw = getCameraWorkById(
        String(item.cameraWorkId || base?.cameraWorkId || 'fix')
      );
      const section: SectionRole = ['intro', 'build', 'peak', 'outro'].includes(
        item.section
      )
        ? item.section
        : base?.section || 'build';
      const shotSize: ShotSize = [
        '超引き',
        '引き',
        'ミドル',
        '寄り',
        '超寄り',
      ].includes(item.shotSize)
        ? item.shotSize
        : base?.shotSize || 'ミドル';
      const focalLength: FocalLengthOption = [
        '16mm',
        '24mm',
        '35mm',
        '50mm',
        '85mm',
      ].includes(item.focalLength)
        ? item.focalLength
        : getDefaultFocalForShotSize(shotSize);

      return {
        id: `ai-shot-${idx + 1}-${Math.random().toString(36).slice(2, 6)}`,
        templateId: base?.templateId || 'intro-extwide-horizon',
        section,
        durationSec: Math.max(1, Number(item.durationSec) || base?.durationSec || 3),
        shortTitle: String(
          item.shortTitle ||
            item.text?.slice(0, 16) ||
            base?.shortTitle ||
            'カット'
        ),
        text: String(item.text || base?.text || ''),
        shotSize,
        focalLength,
        orientation: item.orientation || base?.orientation || 'front-view',
        angle: item.angle || base?.angle || 'eye-level',
        compositionRule:
          item.compositionRule || base?.compositionRule || '三分割構図',
        cameraWorkId: cw.id,
        cameraWorkName: cw.name,
        cameraWorkReason: String(
          item.cameraWorkReason || `${SECTION_LABELS[section]} → ${cw.name}`
        ),
        ambientNote: String(item.ambientNote || base?.ambientNote || '環境音を残す'),
        lightingNote: String(item.lightingNote || base?.lightingNote || '自然光'),
        transitionNote: String(
          item.transitionNote || base?.transitionNote || 'サイズ差で繋ぐ'
        ),
        stageType: base?.stageType || 'person',
        spotName: item.spotName ? String(item.spotName) : base?.spotName,
        spotTime: base?.spotTime,
        isEssential: base?.isEssential ?? (idx === 0 || section === 'peak'),
        done: false,
      };
    });
  } catch {
    return null;
  }
}

export function createInitialSampleProjects(): Project[] {
  const fullSynth1 = generateSyntheticWaveform(180, 75, 'deepen', 240);
  const sliced1 = sliceWaveformForTrimRange(fullSynth1, 180, 45, 30);

  const sample1Input: GenerationInput = {
    title: '夕方の海辺さんぽ（デモ）',
    memo: '曲の0:45〜1:15（サビ入り）を切り出し。超引き・横顔並走・肩越し・サビ頭85mm振り返りを組み合わせた構成',
    scopeMode: 'single-spot',
    aspectRatio: '16:9',
    locationTags: ['海'],
    subject: '恋人・パートナー',
    songTitle: 'First Love (0:45〜1:15 使用)',
    durationSec: 30,
    audioTrimStartSec: 45,
    audioFullDurationSec: 180,
    fullWaveformPeaks: fullSynth1,
    bpm: 92,
    climaxDropSec: 13.5,
    emotions: ['切ない', 'きらきら', 'シネマティック'],
    tone: 'neutral',
    emotionCurve: 'deepen',
    motionIntensity: 'medium',
    waveformPeaks: sliced1.peaks,
    isAudioDriven: false,
  };
  const patterns1 = generateAllPatterns(sample1Input);

  const tabitomoTrip = parseTabitomoShareInput(SAMPLE_TABITOMO_SHARE_URL);
  const fullSynth2 = generateSyntheticWaveform(210, 90, 'wave', 240);
  const sliced2 = sliceWaveformForTrimRange(fullSynth2, 210, 60, 45);

  const sample2Input: GenerationInput = {
    title: tabitomoTrip
      ? `${tabitomoTrip.title} Vlog`
      : '軽井沢ドライブ＆白糸の滝 Vlog',
    memo: 'タビトモ連携サンプル。高原教会と白糸の滝をメインに、構図とアングルを毎カット切り替える構成',
    scopeMode: 'multi-spot',
    aspectRatio: '16:9',
    locationTags: tabitomoTrip?.inferredLocationTags || [
      '山・高原',
      '滝・渓谷',
      'ドライブ',
    ],
    subject: '友達',
    songTitle: 'Acoustic Road (1:00〜1:45 使用)',
    durationSec: 45,
    audioTrimStartSec: 60,
    audioFullDurationSec: 210,
    fullWaveformPeaks: fullSynth2,
    bpm: 105,
    climaxDropSec: 20,
    emotions: ['爽快', 'ノスタルジック', 'シネマティック'],
    tone: 'bright',
    emotionCurve: 'wave',
    motionIntensity: 'medium',
    spots: tabitomoTrip?.spots,
    tripDate: tabitomoTrip?.startDate || '2026-11-30',
    waveformPeaks: sliced2.peaks,
    isAudioDriven: false,
  };
  const patterns2 = generateAllPatterns(sample2Input);

  return [
    {
      id: 'sample-sunset-sea',
      ...sample1Input,
      selectedPattern: 'A',
      patterns: {
        A: patterns1.A.shots,
        B: patterns1.B.shots,
        C: patterns1.C.shots,
      },
      shots: patterns1.A.shots,
      createdAt: '2026-11-17T16:00:00+09:00',
    },
    {
      id: 'sample-karuizawa-trip',
      ...sample2Input,
      selectedPattern: 'A',
      patterns: {
        A: patterns2.A.shots,
        B: patterns2.B.shots,
        C: patterns2.C.shots,
      },
      shots: patterns2.A.shots,
      createdAt: '2026-11-17T16:30:00+09:00',
    },
  ];
}
