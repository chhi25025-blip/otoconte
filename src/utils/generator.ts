import {
  CAMERA_WORKS,
  SHOT_TEMPLATES,
  getCameraWorkById,
  getDefaultFocalForShotSize,
} from '../data/knowledgeBase';
import {
  AspectRatio,
  CameraAngleType,
  EmotionCurveType,
  FocalLengthOption,
  MotionIntensity,
  PatternKey,
  PatternPlan,
  PlannedShot,
  Project,
  ScopeMode,
  SectionRole,
  ShotSize,
  ShotTemplate,
  SpotPlanItem,
  SubjectOrientation,
  ToneType,
} from '../types';
import {
  ExtractedAudioResult,
  deriveCutSegmentsFromWaveform,
  generateSyntheticWaveform,
  sliceWaveformForTrimRange,
} from './audioWaveform';
import { SAMPLE_TABITOMO_SHARE_URL, parseTabitomoShareInput } from './tabitomo';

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

/**
 * カメラワーク選定ロジック（motionIntensity に応じて動きの比率をコントロール）：
 * - 'low' (控えめ): 約30%が動きあり
 * - 'medium' (標準・デフォルト): 約50〜55%が動きあり（FIXと動きが心地よく交互に並ぶ）
 * - 'high' (多め): 約75%が動きあり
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
  intensity: MotionIntensity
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
    const peakWorkId =
      !getCameraWorkById(template.cameraWorkId).isStatic
        ? template.cameraWorkId
        : 'dolly-in';
    const peakWork = getCameraWorkById(peakWorkId);
    return {
      id: peakWork.id,
      name: peakWork.name,
      reason: `サビ頭の解放に合わせ、${peakWork.shortName}で視線と感情を一気に引き込む`,
    };
  }

  const tmplWork = getCameraWorkById(template.cameraWorkId);

  // すでに上限回数に達している場合は静止系（FIX / ピント送り / フレームインアウト）
  if (movingWorkUsedCount >= maxMovingWorksAllowed) {
    const staticId = tmplWork.isStatic ? tmplWork.id : 'fix';
    const stWork = getCameraWorkById(staticId);
    return {
      id: stWork.id,
      name: stWork.name,
      reason: `${stWork.effect}`,
    };
  }

  // テンプレート自体が動きワークを持っている場合はそのまま活かす（ただし直前と全く同じワークは避ける）
  if (!tmplWork.isStatic && tmplWork.id !== prevCameraWorkId) {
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
    (intensity === 'medium' && (prevWasStatic || onsetStrength >= 0.14 || shotIndex % 2 === 1));

  if (shouldInjectMotion) {
    // ロールと向きに合った動きカメラワークを選ぶ
    const candidatesByRole: Record<SectionRole, string[]> = {
      intro: ['pan-slow', 'tilt-down', 'crane-rise', 'dolly-in'],
      build: ['tracking-side', 'tracking-behind', 'dolly-in', 'tilt-up'],
      peak: ['dolly-in', 'crane-rise', 'arc-circle', 'tracking-side'],
      outro: ['dolly-back', 'pan-slow', 'tilt-up'],
    };
    const poolIds = candidatesByRole[template.role] || ['dolly-in', 'pan-slow'];
    const chosenId =
      poolIds.find((id) => id !== prevCameraWorkId) || poolIds[0];
    const chosenWork = getCameraWorkById(chosenId);
    return {
      id: chosenWork.id,
      name: chosenWork.name,
      reason: `${SECTION_LABELS[template.role]}のアクセントとして${chosenWork.shortName}を入れ、${chosenWork.effect}`,
    };
  }

  const staticId = tmplWork.isStatic ? tmplWork.id : 'fix';
  const stWork = getCameraWorkById(staticId);
  return {
    id: stWork.id,
    name: stWork.name,
    reason: `${stWork.effect}`,
  };
}

const ALL_ORIENTATIONS: SubjectOrientation[] = [
  'landscape-only',
  'side-profile',
  'hands-detail',
  'over-shoulder',
  'low-feet',
  'front-view',
  'from-behind',
  'look-back',
];

const ALL_SHOT_SIZES: ShotSize[] = [
  '超引き',
  '引き',
  'ミドル',
  '寄り',
  '超寄り',
];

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
  const eligibleTemplates = SHOT_TEMPLATES.filter((t) => {
    const locMatch =
      t.locations.includes('汎用') ||
      t.locations.some((loc) => activeLocations.includes(loc));
    const subMatch = t.subjects.includes(input.subject);
    return locMatch && subMatch;
  });

  const usedTemplateIds = new Set<string>();
  let prevCategory: string | null = null;
  let prevShotSize: ShotSize | null = null;
  let prevOrientation: SubjectOrientation | null = null;
  let prevAngle: CameraAngleType | null = null;
  let prevCameraWorkId: string | null = null;
  let movingWorkUsedCount = 0;

  const activeSpots = (input.spots || []).filter((s) => s.weight !== 'skip');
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

    const pool =
      eligibleTemplates.length >= 6 ? eligibleTemplates : SHOT_TEMPLATES;

    let bestTemplate = pool[0];
    let bestScore = -99999;

    for (const cand of pool) {
      let score = 0;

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
      if (prevOrientation && cand.orientation === prevOrientation) score -= 80;
      if (prevShotSize && cand.shotSize === prevShotSize) score -= 45;
      if (prevCategory && cand.category === prevCategory) score -= 35;
      if (prevAngle && cand.angle !== prevAngle) score += 8;
      if (cand.shotSize === targetShotSize) score += 15;

      score +=
        cand.emotions.filter((e) => input.emotions.includes(e)).length * 2.5;
      score +=
        cand.locations.filter((l) => l !== '汎用' && activeLocations.includes(l))
          .length * 3.5;
      score += (prefScores[cand.id] || 0) * 1.5;

      if (isPreClimaxHold && cand.id === 'build-preclimax-back-hold')
        score += 35;
      if (isClimaxFirstShot && cand.id === 'peak-lookback-85mm') score += 28;
      if (
        input.tone === 'dark' &&
        role === 'peak' &&
        cand.id === 'peak-dark-dutch-closeup'
      ) {
        score += 25;
      }
      if (
        input.emotionCurve === 'light-ending' &&
        isLastShot &&
        cand.id === 'outro-light-dollyback'
      ) {
        score += 30;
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
          cand.orientation === 'low-feet' ||
          cand.orientation === 'side-profile')
      ) {
        score += 6;
      }

      if (score > bestScore) {
        bestScore = score;
        bestTemplate = cand;
      }
    }

    usedTemplateIds.add(bestTemplate.id);
    prevCategory = bestTemplate.category;

    let finalShotSize: ShotSize = bestTemplate.shotSize;
    if (prevShotSize && finalShotSize === prevShotSize) {
      finalShotSize =
        ALL_SHOT_SIZES.find((sz) => sz !== prevShotSize) || targetShotSize;
    }

    let finalOrientation: SubjectOrientation = bestTemplate.orientation;
    if (prevOrientation && finalOrientation === prevOrientation) {
      finalOrientation =
        ALL_ORIENTATIONS.find((o) => o !== prevOrientation) || 'side-profile';
    }

    prevShotSize = finalShotSize;
    prevOrientation = finalOrientation;
    prevAngle = bestTemplate.angle;

    const focalLength: FocalLengthOption =
      finalShotSize === bestTemplate.shotSize
        ? bestTemplate.defaultFocalLength
        : getDefaultFocalForShotSize(finalShotSize);

    const cwInfo = selectBalancedCameraWork(
      bestTemplate,
      i,
      isClimaxFirstShot,
      isPreClimaxHold,
      seg.onsetStrength,
      movingWorkUsedCount,
      maxMovingWorksAllowed,
      prevCameraWorkId,
      intensity
    );

    const isMoving = !getCameraWorkById(cwInfo.id).isStatic;
    if (isMoving) movingWorkUsedCount++;
    prevCameraWorkId = cwInfo.id;

    let assignedSpot: SpotPlanItem | undefined;
    if (input.scopeMode === 'multi-spot' && activeSpots.length > 0) {
      const spotIdx = Math.min(
        activeSpots.length - 1,
        Math.floor((i / segments.length) * activeSpots.length)
      );
      assignedSpot = activeSpots[spotIdx];
    }

    const shortTitle = assignedSpot
      ? `${assignedSpot.name}：${bestTemplate.shortTitle.replace(/^【.*?】/, '')}`
      : bestTemplate.shortTitle;

    const isEssential =
      isFirstShot || isPreClimaxHold || isClimaxFirstShot || isLastShot;

    plannedShots.push({
      id: `${patternKey}-shot-${i + 1}-${Math.random().toString(36).slice(2, 6)}`,
      templateId: bestTemplate.id,
      section: role,
      durationSec: seg.durationSec,
      shortTitle,
      text: bestTemplate.text,
      shotSize: finalShotSize,
      focalLength,
      orientation: finalOrientation,
      angle: bestTemplate.angle,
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
  intensity: MotionIntensity
): PlannedShot[] {
  const ratioMap: Record<MotionIntensity, number> = {
    low: 0.28,
    medium: 0.55,
    high: 0.8,
  };
  const maxMoving = Math.max(1, Math.round(shots.length * ratioMap[intensity]));
  let movingUsed = 0;
  let prevCwId: string | null = null;

  return shots.map((s, idx) => {
    const nextShot = shots[idx + 1];
    const isPreClimaxHold = s.section === 'build' && nextShot?.section === 'peak';
    const isClimaxFirst =
      s.section === 'peak' && (idx === 0 || shots[idx - 1]?.section !== 'peak');

    const tmpl =
      SHOT_TEMPLATES.find((t) => t.id === s.templateId) || SHOT_TEMPLATES[0];

    const cwInfo = selectBalancedCameraWork(
      tmpl,
      idx,
      isClimaxFirst,
      isPreClimaxHold,
      0.22,
      movingUsed,
      maxMoving,
      prevCwId,
      intensity
    );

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
    'locationTags' | 'subject' | 'emotions' | 'tone' | 'emotionCurve'
  >
): PlannedShot {
  const usedIds = new Set(allCurrentShots.map((s) => s.templateId));
  const currentIdx = allCurrentShots.findIndex((s) => s.id === currentShot.id);
  const prevNeighbor = currentIdx > 0 ? allCurrentShots[currentIdx - 1] : null;
  const nextNeighbor =
    currentIdx >= 0 && currentIdx < allCurrentShots.length - 1
      ? allCurrentShots[currentIdx + 1]
      : null;

  const pool = SHOT_TEMPLATES.filter((t) => t.id !== currentShot.templateId);

  let bestCand = pool[0] || SHOT_TEMPLATES[0];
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
      cand.locations.includes('汎用') ||
      cand.locations.some((l) => project.locationTags.includes(l))
    ) {
      score += 5;
    }
    if (cand.subjects.includes(project.subject)) score += 4;
    score += Math.random() * 3;

    if (score > bestScore) {
      bestScore = score;
      bestCand = cand;
    }
  }

  recordSwapFeedback(currentShot.templateId, bestCand.id);

  const cw = getCameraWorkById(bestCand.cameraWorkId);
  const focalLength =
    bestCand.defaultFocalLength || getDefaultFocalForShotSize(bestCand.shotSize);

  return {
    ...currentShot,
    templateId: bestCand.id,
    shortTitle: currentShot.spotName
      ? `${currentShot.spotName}：${bestCand.shortTitle.replace(/^【.*?】/, '')}`
      : bestCand.shortTitle,
    text: bestCand.text,
    shotSize: bestCand.shotSize,
    focalLength,
    orientation: bestCand.orientation,
    angle: bestCand.angle,
    compositionRule: bestCand.compositionRule,
    cameraWorkId: cw.id,
    cameraWorkName: cw.name,
    cameraWorkReason: `${SECTION_LABELS[currentShot.section]} → ${cw.name}。${cw.effect}`,
    ambientNote: bestCand.ambientNote,
    lightingNote: bestCand.lightingNote,
    transitionNote: bestCand.transitionNote,
    stageType: bestCand.stageType,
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
1. 同じようなカットが2連続しないよう、隣り合うカットでは必ず orientation（from-behind / side-profile / look-back / front-view / over-shoulder / low-feet / hands-detail / landscape-only）、shotSize（超引き / 引き / ミドル / 寄り / 超寄り）、angle（eye-level / low-angle / ground-level / high-angle / top-down / dutch-angle）を変えてください。
2. カメラワークは静止系（fix / rack-focus / frame-in-out）と動き系（dolly-in / tracking-side / pan-slow / crane-rise / arc-circle等）をバランスよく配置してください。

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
