import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  BookmarkPlus,
  Box,
  Boxes,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Compass,
  Copy,
  Crosshair,
  Download,
  Eye,
  Film,
  Grid3x3,
  Image as ImageIcon,
  Loader2,
  MapPin,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Smartphone,
  Sun,
  Users,
} from 'lucide-react';
import {
  FOCAL_LENGTH_OPTIONS,
  ORIENTATION_LABELS,
  focalMmToFovDeg,
  formatFocalLengthBadge,
  formatFocalMmBadge,
  getCameraWorkById,
  getDefaultFocalMm,
  isShotWithPerson,
} from '../data/knowledgeBase';
import {
  ActorPose,
  AspectRatio,
  CameraAdjustment,
  ForegroundFramingStyle,
  PersonCountMode,
  PlannedShot,
  ScenePropPlacement,
  SpotPlanItem,
  StageEnvDecor,
  StagePathStyle,
  StageSceneType,
  TimeOfDay,
} from '../types';
import { ParsedPhotoSceneConfig } from '../utils/aiSceneImport';
import {
  COMPASS_DIRECTIONS,
  azimuthDegToCardinal,
  buildSolarShootingHint,
  inferSpotCoordinates,
  resolveEffectiveSolarTime,
} from '../utils/solarCompass';
import { GeocodedSpotCoords } from '../utils/googleMapsHybrid';
import {
  OsmTerrainGrid,
  getTerrainElevationSpanM,
  sampleTerrainHeight,
  worldXZToOsmEastNorth,
} from '../utils/gsiTerrain';
import {
  buildEnvDecorGroup,
  generateEnvDecorForGenericStage,
  generateEnvDecorForOsm,
} from '../utils/envDecorGenerator';
import {
  buildGroundMapGuideMesh,
  loadGroundMapGuideTexture,
} from '../utils/groundMapGuide';
import {
  OsmMapSnapshot,
  buildOsmMapBackdropGroup,
  fetchOsmMapForSpot,
  getCachedOsmSnapshot,
  recenterOsmSnapshot,
} from '../utils/osmMapScene';
import {
  animateSceneProps,
  buildAutoScenePropsForShot,
  createScenePropObject,
  isBuildingPropId,
} from '../utils/scenePropsCatalog';
import {
  buildAiVideoPromptForShot,
  buildExportFileName,
  getVideoFileExtension,
  pickSupportedVideoMimeType,
  triggerBlobDownload,
} from '../utils/aiVideoExport';
import { CgStudioInspector } from './CgStudioInspector';
import { LocationScoutModal } from './LocationScoutModal';
import {
  FOREGROUND_FRAMING_OPTIONS,
  LOCATION_BACKDROP_LABELS,
  LocationBackdropType,
  MannequinRig,
  STAGE_PATH_STYLE_OPTIONS,
  STUDIO_PALETTES,
  StudioPalette,
  TIME_OF_DAY_OPTIONS,
  applyMannequinAnimation,
  createCinemaCameraRig,
  createProceduralSurfaceTexture,
  createSkyGradientTexture,
  createStudioEnvMap,
  createTrajectoryTube,
  disposeObject3D,
  getTimeOfDayLighting,
  populateStageProps,
  resolveLocationBackdrop,
  resolveTimeOfDay,
} from '../utils/studio3dScene';
import {
  VIRTUAL_CAM_FOCAL_PRESETS,
  VIRTUAL_CAM_MAX_DIST_SCALE,
  VIRTUAL_CAM_MAX_FOCAL_MM,
  VIRTUAL_CAM_MIN_DIST_SCALE,
  VIRTUAL_CAM_MIN_FOCAL_MM,
  VirtualCameraState,
  applyVirtualCameraPose,
  calibrateGyroQuaternion,
  createDefaultVirtualCameraState,
  deviceOrientationToQuaternion,
  extractHorizontalYawRad,
  stepVirtualCameraMovement,
  virtualCameraToAdjustment,
} from '../utils/virtualCamera';

interface CameraWorkStudio3DProps {
  shot: PlannedShot;
  shotIndex?: number;
  aspectRatio: AspectRatio;
  subject?: string;
  projectPersonCount?: PersonCountMode;
  locationTags?: string[];
  projectTitle?: string;
  tripDate?: string;
  spots?: SpotPlanItem[];
  osmTriggerKey?: number;
  timeOfDay?: TimeOfDay;
  onChangeTimeOfDay?: (t: TimeOfDay | undefined) => void;
  theme?: 'light' | 'dark';
  /** 'studio' は構成編集向け、'practice' は練習タブ向けの大型ファインダー専念モード */
  mode?: 'studio' | 'practice';
  /** タイムライン全体の再生中に渡される、現在のカット内の進行度 (0.0〜1.0) */
  externalProgress?: number | null;
  isExternalPlaying?: boolean;
  onUpdateCameraAdjust?: (shotId: string, adjust: CameraAdjustment | undefined) => void;
  onUpdateActorPose?: (shotId: string, pose: ActorPose | undefined) => void;
  onUpdateSceneProps?: (
    shotId: string,
    props: ScenePropPlacement[] | undefined
  ) => void;
  onUpdateFacingAzimuth?: (shotId: string, azimuthDeg: number | undefined) => void;
  onUpdateStageStyle?: (
    shotId: string,
    patch: {
      stagePathStyle?: StagePathStyle;
      foregroundFraming?: ForegroundFramingStyle;
      envDecor?: StageEnvDecor;
      backdropOverride?: string;
      spotName?: string;
      spotLat?: number;
      spotLng?: number;
      facingAzimuthDeg?: number;
    }
  ) => void;
  onApplyAiScene?: (shotId: string, config: ParsedPhotoSceneConfig) => void;
  hasAudio?: boolean;
  isExportingAudioWav?: boolean;
  onExportTrimmedAudioWav?: () => void;
  onSaveAsCustomTemplate?: (shot: PlannedShot, title: string, sourceNote: string) => void;
  onClose?: () => void;
}

interface PoseEval {
  camPos: THREE.Vector3;
  lookAt: THREE.Vector3;
  fov: number;
  rollRad: number; // ダッチアングル等の傾き
  actorHeadYaw: number; // 振り返り(look-back)時のマネキン首回転
  actorWalkZ: number; // フレームイン/アウト時の被写体移動
  focalLabel: string;
}

/**
 * 開発室RIN（構図・向き・アングル・サイズ）× タムロン（カメラワーク）を3D座標へ変換する
 * マネキンの正面は +Z 方向、背中は -Z 方向、真横は +X 方向
 */
export function evaluateCameraWorkPose(
  shot: PlannedShot,
  stageType: StageSceneType,
  p: number,
  showPerson: boolean,
  isTwoPerson: boolean,
  cameraAdjust?: CameraAdjustment,
  alignForwardToHeading = false
): PoseEval {
  const ease = p * p * (3 - 2 * p);
  const {
    cameraWorkId,
    shotSize,
    focalLength = '35mm',
    orientation = 'front-view',
    angle = 'eye-level',
  } = shot;

  const focalMeta =
    FOCAL_LENGTH_OPTIONS.find((f) => f.value === focalLength) ||
    FOCAL_LENGTH_OPTIONS[2];
  const baseFov = focalMeta.fovDeg;
  let fov =
    typeof cameraAdjust?.focalLengthMm === 'number'
      ? focalMmToFovDeg(cameraAdjust.focalLengthMm)
      : baseFov;

  // 1. 基準レンズ視野角とショットサイズ（5段階）から光学的な物理距離を算出
  let desiredHeight = 1.9;
  if (shotSize === '超引き') desiredHeight = 6.2;
  else if (shotSize === '引き') desiredHeight = 3.6;
  else if (shotSize === 'ミドル') desiredHeight = 1.9;
  else if (shotSize === '寄り') desiredHeight = 1.0;
  else if (shotSize === '超寄り') desiredHeight = 0.58;

  let dist =
    desiredHeight / (2 * Math.tan(THREE.MathUtils.degToRad(baseFov / 2)));
  dist = THREE.MathUtils.clamp(dist, 0.95, 8.2);

  // 2. カメラアングル（高さ・傾き）による基準Y座標とロール角
  let camY = 1.38;
  let targetY = 1.32;
  let rollRad = 0;

  if (shotSize === '寄り' || shotSize === '超寄り') {
    camY = 1.54;
    targetY = 1.54;
  }

  if (angle === 'ground-level') {
    camY = 0.22;
    targetY = 0.24;
    dist = Math.min(dist, 2.2);
  } else if (orientation === 'low-feet') {
    if (angle === 'high-angle') {
      camY = 2.05;
      targetY = 0.14;
    } else {
      camY = 0.32;
      targetY = 0.22;
      dist = Math.min(dist, 2.2);
    }
  } else if (angle === 'low-angle') {
    camY = 0.62;
    targetY = shotSize === '超引き' ? 1.8 : 1.42;
  } else if (angle === 'high-angle') {
    camY = 2.25;
    targetY = orientation === 'hands-detail' ? 0.95 : 1.05;
  } else if (angle === 'top-down') {
    camY = 2.15;
    targetY = 0.88;
    dist = 0.9;
  } else if (angle === 'dutch-angle') {
    rollRad = 0.22; // 約12.5度のシネマティックなダッチ傾斜
  } else if (angle === 'eye-level' && shotSize !== '寄り' && shotSize !== '超寄り') {
    const cwTip = getCameraWorkById(cameraWorkId).companionTip;
    const heightCue = `${shot.shortTitle || ''} ${shot.text || ''} ${cwTip}`;
    if (/ウエストレベル|腰の高さ|腰位置/.test(heightCue)) {
      camY = 0.92;
      targetY = 1.05;
    }
  }

  // 3. 被写体の向き・部位 (orientation) によるカメラの基本方位角 (azimuth)
  // 0 = 正面(+Z), Math.PI/2 = 真横(+X), Math.PI = 背後(-Z)
  let baseAzimuth = 0.15; // やや斜め前
  const lookAt = new THREE.Vector3(0, targetY, 0);
  let actorHeadYaw = 0;
  let actorWalkZ = 0;

  switch (orientation) {
    case 'landscape-only': {
      // 人物なしの風景・水平線・山並みを正面奥へ広く収める
      baseAzimuth = 0.08;
      lookAt.set(
        -0.2,
        angle === 'high-angle' ? 1.15 : Math.max(targetY + 0.25, 1.48),
        -3.6
      );
      break;
    }
    case 'architecture-space': {
      // 並木道・アーチ・教会など建物の消失点（-Z）へ正対させる
      baseAzimuth = 0.0;
      lookAt.set(
        0,
        angle === 'high-angle' ? 1.15 : Math.max(targetY + 0.25, 1.48),
        -3.6
      );
      break;
    }
    case 'nature-detail': {
      if (stageType === 'table') {
        baseAzimuth = 0.38;
        lookAt.set(0.05, 0.96, 0.16);
        camY = 1.08;
        dist = Math.max(1.05, dist * 0.72);
      } else {
        // 手前の花・植物ディテールを左前ボケに置き、奥の景色/人物へ視線を抜く
        baseAzimuth = 0.14;
        camY = angle === 'high-angle' ? 1.55 : 1.24;
        dist = THREE.MathUtils.clamp(dist, 1.35, 2.35);
        lookAt.set(-0.08, angle === 'high-angle' ? 1.05 : 1.28, -1.2);
      }
      break;
    }
    case 'foreground-reveal': {
      // 左手前の木・柱を前ボケにかすめながら奥の景色へ視線を抜く
      baseAzimuth = -0.22;
      if (angle !== 'low-angle' && angle !== 'high-angle') {
        camY = 1.32;
      }
      lookAt.set(0.18, Math.max(1.32, targetY + 0.12), -2.8);
      break;
    }
    case 'from-behind': {
      const shouldFaceBackdrop =
        showPerson &&
        (stageType === 'landscape' ||
          stageType === 'street' ||
          Boolean(shot.hasLandmarkBackdrop));
      if (shouldFaceBackdrop) {
        // 人物が奥(-Z)の景色・建物・ツリーを向くため、+Z側から背中越しに撮る
        baseAzimuth = 0.1;
        lookAt.set(
          0.05,
          targetY + (shot.hasLandmarkBackdrop ? 0.5 : 0.1),
          -3.8
        );
      } else {
        // 背後（-Z側）から背中越しに奥(+Z)の景色を撮る
        baseAzimuth = Math.PI - 0.12;
        lookAt.set(0.15, targetY, 1.2);
      }
      break;
    }
    case 'side-profile': {
      // 真横（90度・+X側）から横顔と進行方向の余白を撮る
      baseAzimuth = Math.PI * 0.5;
      lookAt.set(0, targetY, 0.28); // 進行方向（前）に余白を作る三分割構図
      break;
    }
    case 'look-back': {
      // 斜め後ろから撮り、被写体がカメラに向かって振り向く！
      baseAzimuth = Math.PI * 0.72;
      lookAt.set(0, 1.54, 0);
      actorHeadYaw = THREE.MathUtils.lerp(0, Math.PI * 0.62, ease);
      break;
    }
    case 'over-shoulder': {
      // 手前の人物の肩越し（前ボケ）に奥の被写体を捉える
      baseAzimuth = -0.48;
      lookAt.set(0.08, targetY, 0);
      break;
    }
    case 'low-feet': {
      // 足元・影を斜め横アングルから捉える
      baseAzimuth = 0.65;
      lookAt.set(0, targetY, 0.15);
      break;
    }
    case 'hands-detail': {
      // 手元・テーブル上の小物をクローズアップ
      baseAzimuth = 0.35;
      if (stageType === 'table') {
        lookAt.set(0.02, 0.96, 0.16);
        camY = angle === 'top-down' ? 1.85 : 1.18;
        dist = angle === 'top-down' ? 0.85 : Math.max(1.05, dist * 0.72);
      } else if (isTwoPerson) {
        lookAt.set(0, 0.86, 0);
        camY = 0.9;
        dist = Math.max(1.55, dist * 0.95);
      } else {
        lookAt.set(0.24, 0.92, 0.04);
        camY = 0.96;
        dist = Math.max(1.25, dist * 0.85);
      }
      break;
    }
    case 'front-view':
    default: {
      if (!showPerson) {
        baseAzimuth = 0.1;
        lookAt.set(0, targetY + 0.2, -2.8);
      } else {
        baseAzimuth = 0.18;
        lookAt.set(0, targetY, 0);
      }
      break;
    }
  }

  // 対面テーブル越し（カフェ・レストランの向かい席から正面に座る相手を映す）
  if (cameraWorkId === 'table-across') {
    baseAzimuth = 0.06;
    camY = shotSize === '寄り' || shotSize === '超寄り' ? 1.22 : 1.18;
    targetY =
      shotSize === '寄り' || shotSize === '超寄り'
        ? 1.2
        : shotSize === '引き' || shotSize === '超引き'
          ? 1.06
          : 1.13;
    dist = THREE.MathUtils.clamp(dist * 0.72, 1.32, 2.35);
    lookAt.set(0, targetY, 0);
  }

  // 実地図3Dモード時はカメラの勝手な斜めオフセットを0にし、ロケハンマップで指定した正面(-Z)へ一致させる
  if (alignForwardToHeading) {
    baseAzimuth = 0;
    lookAt.set(0, Math.max(targetY, 1.38), Math.min(lookAt.z, -3.5));
    dist = Math.min(dist, 3.2);
  }

  // スライダーによる手動微調整の適用
  if (cameraAdjust) {
    if (typeof cameraAdjust.distanceScale === 'number') {
      dist *= Math.max(0.5, Math.min(1.8, cameraAdjust.distanceScale));
    }
    if (typeof cameraAdjust.heightOffset === 'number') {
      camY = Math.max(0.15, camY + cameraAdjust.heightOffset);
    }
    if (typeof cameraAdjust.azimuthOffsetDeg === 'number') {
      baseAzimuth += (cameraAdjust.azimuthOffsetDeg * Math.PI) / 180;
    }
    if (typeof cameraAdjust.tiltOffset === 'number') {
      lookAt.y = Math.max(0.05, lookAt.y + cameraAdjust.tiltOffset);
      targetY = Math.max(0.05, targetY + cameraAdjust.tiltOffset);
    }
    if (typeof cameraAdjust.rollOffsetDeg === 'number') {
      rollRad += (cameraAdjust.rollOffsetDeg * Math.PI) / 180;
    }
  }

  const camPos = new THREE.Vector3(
    Math.sin(baseAzimuth) * dist,
    camY,
    Math.cos(baseAzimuth) * dist
  );

  // 4. 尺（durationSec）・レンズ画角（FOV）・ショットサイズに基づく物理ベースの移動上限制御
  const durationSec = Math.max(1.5, shot.durationSec || 3.0);
  const motionProfiles: Record<
    PlannedShot['shotSize'],
    {
      maxLinearSpeed: number;
      maxVerticalSpeed: number;
      maxPanDegPerSec: number;
      maxTiltDegPerSec: number;
      maxFrameRatio: number;
    }
  > = {
    超寄り: {
      maxLinearSpeed: 0.28,
      maxVerticalSpeed: 0.24,
      maxPanDegPerSec: 8,
      maxTiltDegPerSec: 7,
      maxFrameRatio: 0.75,
    },
    寄り: {
      maxLinearSpeed: 0.48,
      maxVerticalSpeed: 0.35,
      maxPanDegPerSec: 11,
      maxTiltDegPerSec: 10,
      maxFrameRatio: 0.9,
    },
    ミドル: {
      maxLinearSpeed: 0.85,
      maxVerticalSpeed: 0.48,
      maxPanDegPerSec: 15,
      maxTiltDegPerSec: 13,
      maxFrameRatio: 1.15,
    },
    引き: {
      maxLinearSpeed: 1.35,
      maxVerticalSpeed: 0.58,
      maxPanDegPerSec: 18,
      maxTiltDegPerSec: 15,
      maxFrameRatio: 1.35,
    },
    超引き: {
      maxLinearSpeed: 1.6,
      maxVerticalSpeed: 0.65,
      maxPanDegPerSec: 20,
      maxTiltDegPerSec: 16,
      maxFrameRatio: 1.45,
    },
  };
  const motionProfile = motionProfiles[shotSize];

  const baseLookAt = lookAt.clone();
  const toTargetInit = baseLookAt.clone().sub(camPos);
  const targetDist = Math.max(0.6, toTargetInit.length());
  const forwardUnit = toTargetInit.clone().normalize();
  const rightUnit = new THREE.Vector3().crossVectors(
    forwardUnit,
    new THREE.Vector3(0, 1, 0)
  );
  if (rightUnit.lengthSq() < 1e-4) {
    rightUnit.set(1, 0, 0);
  } else {
    rightUnit.normalize();
  }

  const visibleHeight =
    2 * targetDist * Math.tan(THREE.MathUtils.degToRad(fov / 2));
  const visibleWidth = visibleHeight * 1.35;
  const maxLinearTravel = motionProfile.maxLinearSpeed * durationSec;
  const maxVerticalTravel = motionProfile.maxVerticalSpeed * durationSec;
  const maxPanRad = Math.min(
    Math.PI * 0.36,
    THREE.MathUtils.degToRad(motionProfile.maxPanDegPerSec * durationSec)
  );
  const maxTiltRad = Math.min(
    Math.PI * 0.34,
    THREE.MathUtils.degToRad(motionProfile.maxTiltDegPerSec * durationSec)
  );
  const panSpan = Math.min(
    3.0,
    targetDist * Math.tan(maxPanRad),
    visibleWidth * motionProfile.maxFrameRatio
  );
  const tiltSpan = Math.min(
    2.8,
    targetDist * Math.tan(maxTiltRad),
    visibleHeight * motionProfile.maxFrameRatio
  );

  // 5. カメラワークによる時間変化の適用
  switch (cameraWorkId) {
    case 'fix': {
      const breath = Math.sin(p * Math.PI * 2) * 0.007;
      camPos.y += breath;
      break;
    }
    case 'table-across': {
      camPos.x += Math.sin(p * Math.PI * 2) * 0.015;
      camPos.y += Math.sin(p * Math.PI * 2) * 0.006;
      break;
    }
    case 'rack-focus': {
      // カメラは固定のまま、前ボケから奥の主役へ微かにピント画角が締まる演出
      fov = THREE.MathUtils.lerp(fov + 3, fov - 2, ease);
      break;
    }
    case 'frame-in-out': {
      // カメラは完全固定で、被写体（マネキン）が画面を歩いて通過する！
      const walkSpan = Math.min(2.3, 0.95 * durationSec);
      actorWalkZ = THREE.MathUtils.lerp(-walkSpan * 0.48, walkSpan * 0.52, p);
      break;
    }
    case 'dolly-in': {
      const maxSafeTravel = Math.max(0, targetDist - 0.85);
      const rawTravel = Math.min(dist * 0.42, 1.45, maxLinearTravel);
      const step = Math.min(
        maxSafeTravel,
        THREE.MathUtils.lerp(-rawTravel * 0.35, rawTravel * 0.65, ease)
      );
      camPos.addScaledVector(forwardUnit, step);
      break;
    }
    case 'dolly-back': {
      const rawTravel = Math.min(dist * 0.45, 1.65, maxLinearTravel);
      const maxSafeStart = Math.max(0, targetDist - 0.85);
      const startStep = Math.min(maxSafeStart, rawTravel * 0.45);
      const endStep = startStep - rawTravel;
      const step = THREE.MathUtils.lerp(startStep, endStep, ease);
      camPos.addScaledVector(forwardUnit, step);
      break;
    }
    case 'tracking-side': {
      // 真横を並走移動
      const travel = Math.min(2.2, maxLinearTravel);
      const shiftZ = THREE.MathUtils.lerp(-travel * 0.5, travel * 0.5, ease);
      actorWalkZ = shiftZ;
      camPos.z += shiftZ;
      lookAt.z += shiftZ;
      break;
    }
    case 'tracking-behind': {
      // 背後から一定距離で追従
      const travel = Math.min(2.0, maxLinearTravel);
      const shiftZ = THREE.MathUtils.lerp(-travel * 0.5, travel * 0.5, ease);
      actorWalkZ = shiftZ;
      camPos.z += shiftZ;
      lookAt.z += shiftZ;
      break;
    }
    case 'pan-slow': {
      const panOffset = THREE.MathUtils.lerp(-panSpan * 0.5, panSpan * 0.5, ease);
      lookAt.addScaledVector(rightUnit, panOffset);
      break;
    }
    case 'tilt-up': {
      const startY = Math.max(0.15, baseLookAt.y - tiltSpan * 0.35);
      lookAt.y = THREE.MathUtils.lerp(startY, startY + tiltSpan, ease);
      break;
    }
    case 'tilt-down': {
      const endY = Math.max(0.15, baseLookAt.y - tiltSpan * 0.35);
      lookAt.y = THREE.MathUtils.lerp(endY + tiltSpan, endY, ease);
      break;
    }
    case 'crane-rise': {
      // しゃがみ気味の高さから立ち上がりながら見上げる（FOV・尺に応じて自然に制限）
      const riseSpan = Math.min(
        1.3,
        maxVerticalTravel,
        Math.max(0.35, visibleHeight * 0.95)
      );
      const startCamY = Math.max(0.28, camY - riseSpan * 0.65);
      camPos.y = THREE.MathUtils.lerp(startCamY, startCamY + riseSpan, ease);
      const lookRise = Math.min(riseSpan * 0.65, visibleHeight * 0.65);
      lookAt.y = THREE.MathUtils.lerp(
        Math.max(0.2, baseLookAt.y - lookRise * 0.45),
        baseLookAt.y + lookRise * 0.55,
        ease
      );
      break;
    }
    case 'arc-circle': {
      const totalArcAngle = Math.min(
        1.36,
        maxLinearTravel / Math.max(0.8, dist)
      );
      const arcAz =
        baseAzimuth +
        THREE.MathUtils.lerp(-totalArcAngle * 0.5, totalArcAngle * 0.5, ease);
      camPos.set(Math.sin(arcAz) * dist, camY, Math.cos(arcAz) * dist);
      break;
    }
    case 'truck-slide': {
      // 視線に対して真横へスライドし、前ボケとの視差(パララックス)を作る
      const slideSpan = Math.min(
        2.5,
        maxLinearTravel,
        Math.max(0.6, visibleWidth * 1.15)
      );
      const slide = THREE.MathUtils.lerp(-slideSpan * 0.5, slideSpan * 0.5, ease);
      camPos.addScaledVector(rightUnit, slide);
      lookAt.addScaledVector(rightUnit, slide * 0.28);
      break;
    }
    case 'dolly-tilt-up': {
      // 前進しながら空や建物・被写体の上部へ自然に見上げる
      const maxSafeTravel = Math.max(0, targetDist - 0.85);
      const rawTravel = Math.min(dist * 0.38, 1.3, maxLinearTravel * 0.85);
      const step = Math.min(
        maxSafeTravel,
        THREE.MathUtils.lerp(-rawTravel * 0.35, rawTravel * 0.65, ease)
      );
      camPos.addScaledVector(forwardUnit, step);
      const compoundTiltSpan = tiltSpan * 0.9;
      const startY = Math.max(0.18, baseLookAt.y - compoundTiltSpan * 0.35);
      lookAt.y = THREE.MathUtils.lerp(startY, startY + compoundTiltSpan, ease);
      break;
    }
    case 'zoom-in': {
      // 立ち位置は動かさず画角だけゆっくり狭めて寄る
      const zoomScale = THREE.MathUtils.clamp(durationSec / 3.0, 0.55, 1.15);
      const startFov = Math.min(72, fov * (1 + 0.28 * zoomScale));
      const endFov = Math.max(14, fov * (1 - 0.3 * zoomScale));
      fov = THREE.MathUtils.lerp(startFov, endFov, ease);
      break;
    }
    case 'zoom-out': {
      // 寄りの画角から立ち位置固定でゆっくり広げる
      const zoomScale = THREE.MathUtils.clamp(durationSec / 3.0, 0.55, 1.15);
      const startFov = Math.max(14, fov * (1 - 0.3 * zoomScale));
      const endFov = Math.min(75, fov * (1 + 0.3 * zoomScale));
      fov = THREE.MathUtils.lerp(startFov, endFov, ease);
      break;
    }
    case 'pedestal-down': {
      // 目線の高さから低い位置へカメラを降ろす
      const dropSpan = Math.min(
        1.3,
        maxVerticalTravel,
        Math.max(0.35, visibleHeight * 0.95)
      );
      const endCamY = Math.max(0.28, camY - dropSpan * 0.6);
      camPos.y = THREE.MathUtils.lerp(endCamY + dropSpan, endCamY, ease);
      const lookDrop = Math.min(dropSpan * 0.6, visibleHeight * 0.6);
      lookAt.y = THREE.MathUtils.lerp(
        baseLookAt.y + lookDrop * 0.45,
        Math.max(0.2, baseLookAt.y - lookDrop * 0.55),
        ease
      );
      break;
    }
    case 'handheld': {
      // 自然な呼吸リズムの手持ち微細揺れ＋わずかな密着寄り
      camPos.addScaledVector(rightUnit, Math.sin(p * Math.PI * 4) * 0.035);
      camPos.y += Math.sin(p * Math.PI * 6 + 0.8) * 0.024;
      rollRad += Math.sin(p * Math.PI * 5) * 0.018;
      const handheldApproach = Math.min(
        Math.max(0, targetDist - 0.85),
        Math.min(0.24, maxLinearTravel * 0.3)
      );
      camPos.addScaledVector(forwardUnit, handheldApproach * ease);
      break;
    }
    case 'dolly-zoom': {
      // 後退しながら同時にズームインして被写体サイズ一定のまま背景圧縮を再現
      const dzTravel = Math.min(dist * 0.55, 1.8, maxLinearTravel);
      const backStep = THREE.MathUtils.lerp(0, dzTravel, ease);
      camPos.addScaledVector(forwardUnit, -backStep);
      const curDist = Math.max(0.85, baseLookAt.distanceTo(camPos));
      fov = THREE.MathUtils.clamp(
        THREE.MathUtils.radToDeg(2 * Math.atan(visibleHeight / (2 * curDist))),
        14,
        72
      );
      break;
    }
    default:
      break;
  }

  const focalText =
    typeof cameraAdjust?.focalLengthMm === 'number'
      ? formatFocalMmBadge(cameraAdjust.focalLengthMm)
      : formatFocalLengthBadge(focalLength);
  const focalLabel = `${focalText} / ${shotSize} / ${ORIENTATION_LABELS[orientation].split(' ')[0]}`;

  return {
    camPos,
    lookAt,
    fov,
    rollRad,
    actorHeadYaw,
    actorWalkZ,
    focalLabel,
  };
}

export const CameraWorkStudio3D: React.FC<CameraWorkStudio3DProps> = ({
  shot,
  shotIndex = 1,
  aspectRatio,
  subject,
  projectPersonCount,
  locationTags,
  projectTitle,
  tripDate,
  spots,
  osmTriggerKey = 0,
  timeOfDay,
  onChangeTimeOfDay,
  theme = 'light',
  mode = 'studio',
  externalProgress = null,
  isExternalPlaying = false,
  onUpdateCameraAdjust,
  onUpdateActorPose,
  onUpdateSceneProps,
  onUpdateFacingAzimuth,
  onUpdateStageStyle,
  onApplyAiScene,
  hasAudio = false,
  isExportingAudioWav = false,
  onExportTrimmedAudioWav,
  onSaveAsCustomTemplate,
  onClose,
}) => {
  const isPracticeMode = mode === 'practice';
  const allowEditing = !isPracticeMode;
  const overviewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const finderCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [isPlaying, setIsPlaying] = useState(true);
  const [speedMultiplier, setSpeedMultiplier] = useState<1 | 0.5>(1);
  const stageType: StageSceneType = shot.stageType || 'person';
  const [isCompanionFullscreen, setIsCompanionFullscreen] = useState(false);
  const [isCgStudioOpen, setIsCgStudioOpen] = useState(false);
  const isExpandedFullscreen = isCompanionFullscreen || isCgStudioOpen;
  const [showAdjustPanel, setShowAdjustPanel] = useState(false);
  const [showRuleOfThirdsGrid, setShowRuleOfThirdsGrid] = useState(
    () => mode === 'practice'
  );
  const [showOverviewInPractice, setShowOverviewInPractice] = useState(false);
  const [showSaveForm, setShowSaveForm] = useState(false);
  const [saveTitle, setSaveTitle] = useState('');
  const [saveSourceNote, setSaveSourceNote] = useState('');
  const [isOsmMapMode, setIsOsmMapMode] = useState(false);
  const [osmQueryInput, setOsmQueryInput] = useState(
    () => shot.spotName || projectTitle || ''
  );
  const [osmSnapshot, setOsmSnapshot] = useState<OsmMapSnapshot | null>(() => {
    const q = (shot.spotName || projectTitle || '').trim();
    const initLatLng =
      typeof shot.spotLat === 'number' && typeof shot.spotLng === 'number'
        ? { lat: shot.spotLat, lng: shot.spotLng }
        : undefined;
    return q || initLatLng ? getCachedOsmSnapshot(q, initLatLng) : null;
  });
  const [resolvedMapCoords, setResolvedMapCoords] =
    useState<GeocodedSpotCoords | null>(() => {
      const q = (shot.spotName || projectTitle || '').trim();
      const initLatLng =
        typeof shot.spotLat === 'number' && typeof shot.spotLng === 'number'
          ? { lat: shot.spotLat, lng: shot.spotLng }
          : undefined;
      const cached =
        q || initLatLng ? getCachedOsmSnapshot(q, initLatLng) : null;
      return cached
        ? {
            lat: cached.lat,
            lng: cached.lng,
            displayName: cached.displayName,
            source: cached.coordSource || 'nominatim',
          }
        : null;
    });
  const [osmLoading, setOsmLoading] = useState(false);
  const [osmElapsedSec, setOsmElapsedSec] = useState(0);
  const [osmWarning, setOsmWarning] = useState<string | null>(null);

  useEffect(() => {
    if (!osmLoading) {
      setOsmElapsedSec(0);
      return;
    }
    setOsmElapsedSec(0);
    const timer = window.setInterval(() => {
      setOsmElapsedSec((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [osmLoading]);
  const [osmError, setOsmError] = useState<string | null>(null);
  const [isScoutModalOpen, setIsScoutModalOpen] = useState(false);
  const [isTerrainEnabled, setIsTerrainEnabled] = useState(true);
  const [showGroundMapGuide, setShowGroundMapGuide] = useState(false);
  const [groundGuideLoading, setGroundGuideLoading] = useState(false);
  const [groundGuideSource, setGroundGuideSource] = useState<
    'google-static' | 'gsi-pale' | null
  >(null);
  const showGroundMapGuideRef = useRef(false);
  showGroundMapGuideRef.current = showGroundMapGuide;
  const [isEnvDeleteMode, setIsEnvDeleteMode] = useState(false);
  const [selectedPropId, setSelectedPropId] = useState<string | null>(null);
  const propDragRef = useRef<{
    propId: string;
    offsetX: number;
    offsetZ: number;
    planeY: number;
    curX: number;
    curZ: number;
    moved: boolean;
  } | null>(null);
  const [localEnvDecorState, setLocalEnvDecorState] = useState<{
    shotId: string;
    value: StageEnvDecor | undefined;
  } | null>(null);
  const overviewPointerDownPosRef = useRef<{ x: number; y: number } | null>(
    null
  );
  const finderTapDownPosRef = useRef<{ x: number; y: number } | null>(null);
  const [localAdjust, setLocalAdjust] = useState<CameraAdjustment | undefined>(
    shot.cameraAdjust
  );
  const [backdropOverrideState, setBackdropOverrideState] = useState<{
    shotId: string;
    value: LocationBackdropType | 'auto';
  } | null>(null);
  const savedBackdropOverride =
    shot.backdropOverride &&
    shot.backdropOverride in LOCATION_BACKDROP_LABELS
      ? (shot.backdropOverride as LocationBackdropType)
      : 'auto';
  const backdropOverride: LocationBackdropType | 'auto' =
    backdropOverrideState?.shotId === shot.id
      ? backdropOverrideState.value
      : savedBackdropOverride;

  const [localStageStyleState, setLocalStageStyleState] = useState<{
    shotId: string;
    pathStyle?: StagePathStyle;
    foregroundFraming?: ForegroundFramingStyle;
  } | null>(null);
  const activePathStyle: StagePathStyle =
    onUpdateStageStyle
      ? shot.stagePathStyle || 'straight'
      : localStageStyleState?.shotId === shot.id &&
          localStageStyleState.pathStyle
        ? localStageStyleState.pathStyle
        : shot.stagePathStyle || 'straight';
  const activeForegroundFraming: ForegroundFramingStyle =
    onUpdateStageStyle
      ? shot.foregroundFraming || 'none'
      : localStageStyleState?.shotId === shot.id &&
          localStageStyleState.foregroundFraming
        ? localStageStyleState.foregroundFraming
        : shot.foregroundFraming || 'none';

  const handleSelectPathStyle = (pathStyle: StagePathStyle) => {
    setLocalStageStyleState((prev) => ({
      shotId: shot.id,
      pathStyle,
      foregroundFraming:
        prev?.shotId === shot.id
          ? prev.foregroundFraming
          : activeForegroundFraming,
    }));
    onUpdateStageStyle?.(shot.id, {
      stagePathStyle: pathStyle === 'straight' ? undefined : pathStyle,
    });
  };

  const handleSelectForegroundFraming = (framing: ForegroundFramingStyle) => {
    setLocalStageStyleState((prev) => ({
      shotId: shot.id,
      pathStyle:
        prev?.shotId === shot.id ? prev.pathStyle : activePathStyle,
      foregroundFraming: framing,
    }));
    onUpdateStageStyle?.(shot.id, {
      foregroundFraming: framing === 'none' ? undefined : framing,
    });
  };

  const activeEnvDecor: StageEnvDecor | undefined = onUpdateStageStyle
    ? shot.envDecor
    : localEnvDecorState?.shotId === shot.id
      ? localEnvDecorState.value
      : shot.envDecor;

  const handleUpdateEnvDecor = (next: StageEnvDecor | undefined) => {
    const cleaned: StageEnvDecor | undefined =
      next && (next.avenueTrees || next.avenueLamps || next.forestFill)
        ? next
        : undefined;
    setLocalEnvDecorState({ shotId: shot.id, value: cleaned });
    onUpdateStageStyle?.(shot.id, { envDecor: cleaned });
  };

  useEffect(() => {
    setIsEnvDeleteMode(false);
    setSelectedPropId(null);
    propDragRef.current = null;
  }, [shot.id, isCgStudioOpen]);
  const [localTimeOfDay, setLocalTimeOfDay] = useState<TimeOfDay | undefined>(
    () => timeOfDay
  );
  const [localFacingState, setLocalFacingState] = useState<{
    shotId: string;
    value: number | undefined;
  } | null>(null);
  const [fallbackDateStr] = useState(() => new Date().toISOString().slice(0, 10));
  const [progress, setProgress] = useState(0);
  const [focalLabel, setFocalLabel] = useState('');

  const selectedTimeMode: TimeOfDay | undefined = onChangeTimeOfDay
    ? timeOfDay
    : localTimeOfDay;
  const activeTimeOfDay: TimeOfDay = resolveTimeOfDay(
    selectedTimeMode,
    locationTags,
    shot.spotTime
  );
  const handleSelectTimeOfDay = (t: TimeOfDay | undefined) => {
    setLocalTimeOfDay(t);
    onChangeTimeOfDay?.(t);
  };

  const activeFacingAzimuth: number | undefined = onUpdateFacingAzimuth
    ? shot.facingAzimuthDeg
    : localFacingState?.shotId === shot.id
      ? localFacingState.value
      : shot.facingAzimuthDeg;

  const handleSelectFacingAzimuth = (deg: number | undefined) => {
    setLocalFacingState({ shotId: shot.id, value: deg });
    onUpdateFacingAzimuth?.(shot.id, deg);
  };

  const effectiveDateStr = tripDate || fallbackDateStr;
  const effectiveSolarTime = resolveEffectiveSolarTime(
    shot.spotTime,
    activeTimeOfDay
  );
  const spotCoords = useMemo(
    () => inferSpotCoordinates(shot.spotName, projectTitle, spots),
    [shot.spotName, projectTitle, spots]
  );
  const activeSolarLat =
    shot.spotLat ?? resolvedMapCoords?.lat ?? spotCoords.lat;
  const activeSolarLng =
    shot.spotLng ?? resolvedMapCoords?.lng ?? spotCoords.lng;
  const activeSolarArea = resolvedMapCoords?.displayName ?? spotCoords.areaLabel;
  const solarHint = useMemo(
    () =>
      buildSolarShootingHint({
        dateStr: effectiveDateStr,
        timeStr: effectiveSolarTime,
        lat: activeSolarLat,
        lng: activeSolarLng,
        areaLabel: activeSolarArea,
        facingAzimuthDeg: activeFacingAzimuth,
        lightingNote: shot.lightingNote,
      }),
    [
      effectiveDateStr,
      effectiveSolarTime,
      activeSolarLat,
      activeSolarLng,
      activeSolarArea,
      activeFacingAzimuth,
      shot.lightingNote,
    ]
  );

  const cameraWork = getCameraWorkById(shot.cameraWorkId);
  const shotBackdropCue = {
    shortTitle: shot.shortTitle,
    text: shot.text,
    orientation: shot.orientation,
    section: shot.section,
    cameraWorkId: shot.cameraWorkId,
    shotSize: shot.shotSize,
    spotName: shot.spotName,
    projectTitle,
  };
  const autoBackdrop = resolveLocationBackdrop(
    locationTags,
    stageType,
    shotBackdropCue
  );
  const backdrop =
    backdropOverride === 'auto' ? autoBackdrop : backdropOverride;
  const useNightSky =
    selectedTimeMode !== undefined
      ? activeTimeOfDay === 'night'
      : backdrop === 'night-city' || activeTimeOfDay === 'night';
  const locationTagsKey = (locationTags || []).join(',');
  const showPerson = isShotWithPerson(shot, subject);
  const isTwoPerson =
    showPerson &&
    (shot.personCount === 2 ||
      (shot.personCount === undefined &&
        projectPersonCount === 2 &&
        (shot.orientation === 'from-behind' ||
          shot.orientation === 'front-view' ||
          shot.orientation === 'side-profile')));
  const hasLandmark = Boolean(shot.hasLandmarkBackdrop);
  const isBackgroundFocus = shot.focusTarget === 'background';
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
      subject === '恋人・パートナー' ||
      subject === '友達');

  const cameraAdjustRef = useRef<CameraAdjustment | undefined>(shot.cameraAdjust);
  const prevAdjustSyncKeyRef = useRef<string>('');
  const nextAdjustSyncKey = `${shot.id}:${JSON.stringify(shot.cameraAdjust || {})}`;
  if (prevAdjustSyncKeyRef.current !== nextAdjustSyncKey) {
    prevAdjustSyncKeyRef.current = nextAdjustSyncKey;
    cameraAdjustRef.current = shot.cameraAdjust;
  }

  useEffect(() => {
    setLocalAdjust(shot.cameraAdjust);
  }, [shot.id, shot.cameraAdjust]);

  useEffect(() => {
    setShowSaveForm(false);
    setSaveTitle(shot.shortTitle);
    setSaveSourceNote('');
  }, [shot.id, shot.shortTitle]);

  useEffect(() => {
    if (isExternalPlaying) {
      setIsPlaying(false);
    }
  }, [isExternalPlaying]);

  const orbitStateRef = useRef({
    theta: 0.62,
    phi: 1.05,
    radius: 6.6,
    targetX: 0,
    targetZ: 0,
    dragMode: 'orbit' as 'orbit' | 'pan',
    isDragging: false,
    lastX: 0,
    lastY: 0,
  });
  const [isOverviewMoved, setIsOverviewMoved] = useState(false);
  const overviewPointersRef = useRef(new Map<number, { x: number; y: number }>());
  const overviewPinchDistRef = useRef<number | null>(null);
  const overviewPrevMidRef = useRef<{ x: number; y: number } | null>(null);
  const overviewPrevAngleRef = useRef<number | null>(null);

  const panOverviewByPixels = (dx: number, dy: number) => {
    const orb = orbitStateRef.current;
    const rightX = Math.cos(orb.theta);
    const rightZ = -Math.sin(orb.theta);
    const fwdX = -Math.sin(orb.theta);
    const fwdZ = -Math.cos(orb.theta);
    const speed = orb.radius * 0.0022;
    orb.targetX = THREE.MathUtils.clamp(
      orb.targetX + (rightX * dx + fwdX * dy) * speed,
      -120,
      120
    );
    orb.targetZ = THREE.MathUtils.clamp(
      orb.targetZ + (rightZ * dx + fwdZ * dy) * speed,
      -120,
      120
    );
    setIsOverviewMoved(true);
  };

  const progressRef = useRef(0);
  const externalProgressRef = useRef<number | null>(externalProgress);
  const isPlayingRef = useRef(isPlaying);
  const speedRef = useRef(speedMultiplier);

  useEffect(() => {
    externalProgressRef.current = externalProgress;
  }, [externalProgress]);

  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);

  useEffect(() => {
    speedRef.current = speedMultiplier;
  }, [speedMultiplier]);

  type GyroStatus = 'idle' | 'active' | 'denied' | 'fallback';

  const [isVirtualCamActive, setIsVirtualCamActive] = useState(false);
  const [gyroStatus, setGyroStatus] = useState<GyroStatus>('idle');
  const [vcamFocalMm, setVcamFocalMm] = useState<number>(() =>
    getDefaultFocalMm(shot.focalLength || '35mm')
  );
  const [vcamDistScale, setVcamDistScale] = useState<number>(1.0);
  const [vcamSavedNotice, setVcamSavedNotice] = useState(false);

  const isVirtualCamActiveRef = useRef(false);
  const gyroStatusRef = useRef<GyroStatus>('idle');
  const virtualCamRef = useRef<VirtualCameraState>(
    createDefaultVirtualCameraState(
      getDefaultFocalMm(shot.focalLength || '35mm'),
      1.0
    )
  );
  const gyroZeroYawRadRef = useRef<number | null>(null);
  const gyroLatestQuatRef = useRef<THREE.Quaternion | null>(null);
  const finderPointersRef = useRef<Map<number, { x: number; y: number }>>(
    new Map()
  );
  const finderPinchStartDistRef = useRef<number | null>(null);
  const finderPinchStartFocalRef = useRef<number>(35);
  const vcamMoveInputRef = useRef<{ x: number; y: number; height: number }>({
    x: 0,
    y: 0,
    height: 0,
  });
  const joystickPointerIdRef = useRef<number | null>(null);
  const joystickCenterRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const [joystickKnob, setJoystickKnob] = useState<{ x: number; y: number }>({
    x: 0,
    y: 0,
  });
  const [vcamHeightOffset, setVcamHeightOffset] = useState(0);

  const isCleanCaptureRef = useRef(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordStreamRef = useRef<MediaStream | null>(null);
  const recordStopTimerRef = useRef<number | null>(null);
  const recordTickIntervalRef = useRef<number | null>(null);
  const recordCancelledRef = useRef(false);
  const [showAiExportPanel, setShowAiExportPanel] = useState(false);
  const [isRecordingVideo, setIsRecordingVideo] = useState(false);
  const [recordCountdownSec, setRecordCountdownSec] = useState(0);
  const [aiPromptCopied, setAiPromptCopied] = useState(false);
  const [aiExportError, setAiExportError] = useState<string | null>(null);

  const stopActiveRecording = (cancel = false) => {
    recordCancelledRef.current = cancel;
    if (recordStopTimerRef.current !== null) {
      window.clearTimeout(recordStopTimerRef.current);
      recordStopTimerRef.current = null;
    }
    if (recordTickIntervalRef.current !== null) {
      window.clearInterval(recordTickIntervalRef.current);
      recordTickIntervalRef.current = null;
    }
    const activeRec = recorderRef.current;
    if (activeRec && activeRec.state !== 'inactive') {
      try {
        activeRec.stop();
      } catch {
        // ignore stop error
      }
    }
  };

  useEffect(() => {
    return () => {
      stopActiveRecording(true);
    };
  }, []);

  useEffect(() => {
    stopActiveRecording(true);
    const nextFocal = getDefaultFocalMm(shot.focalLength || '35mm');
    virtualCamRef.current = createDefaultVirtualCameraState(nextFocal, 1.0);
    gyroZeroYawRadRef.current = null;
    gyroLatestQuatRef.current = null;
    finderPointersRef.current.clear();
    finderPinchStartDistRef.current = null;
    vcamMoveInputRef.current = { x: 0, y: 0, height: 0 };
    joystickPointerIdRef.current = null;
    isVirtualCamActiveRef.current = false;
    gyroStatusRef.current = 'idle';
    setIsVirtualCamActive(false);
    setGyroStatus('idle');
    setVcamFocalMm(nextFocal);
    setVcamDistScale(1.0);
    setVcamHeightOffset(0);
    setJoystickKnob({ x: 0, y: 0 });
    setVcamSavedNotice(false);
    setAiExportError(null);
    orbitStateRef.current.targetX = 0;
    orbitStateRef.current.targetZ = 0;
    orbitStateRef.current.radius = 6.6;
    setIsOverviewMoved(false);
    setAiPromptCopied(false);
    setIsRecordingVideo(false);
    setRecordCountdownSec(0);
    isCleanCaptureRef.current = false;
  }, [shot.id, shot.focalLength]);

  useEffect(() => {
    const nextOsmQuery = shot.spotName || projectTitle || '';
    setOsmQueryInput(nextOsmQuery);
    setOsmError(null);
    setOsmWarning(null);
    const nextLatLng =
      typeof shot.spotLat === 'number' && typeof shot.spotLng === 'number'
        ? { lat: shot.spotLat, lng: shot.spotLng }
        : undefined;
    const nextCached =
      nextOsmQuery.trim() || nextLatLng
        ? getCachedOsmSnapshot(nextOsmQuery, nextLatLng)
        : null;
    setOsmSnapshot(nextCached);
    setResolvedMapCoords(
      nextCached
        ? {
            lat: nextCached.lat,
            lng: nextCached.lng,
            displayName: nextCached.displayName,
            source: nextCached.coordSource || 'nominatim',
          }
        : null
    );
  }, [shot.id]);

  const handleLoadOsmMap = async (
    overrideQuery?: string,
    overrideLatLng?: { lat: number; lng: number }
  ) => {
    const q = (overrideQuery ?? osmQueryInput).trim();
    if (!q && !overrideLatLng) {
      setOsmError('スポット名・地名を入力してください（例: 鎌倉 長谷寺）。');
      return;
    }
    const matchedSpot = spots?.find(
      (s) =>
        s.name === q && typeof s.lat === 'number' && typeof s.lng === 'number'
    );
    const explicitLatLng =
      overrideLatLng ??
      (matchedSpot &&
      typeof matchedSpot.lat === 'number' &&
      typeof matchedSpot.lng === 'number'
        ? { lat: matchedSpot.lat, lng: matchedSpot.lng }
        : undefined);

    // 既に取得済みのOSM範囲内（80m以内）での立ち位置移動ならAPI再通信なしで即座に原点を移す
    if (explicitLatLng && osmSnapshot) {
      const recentered = recenterOsmSnapshot(
        osmSnapshot,
        explicitLatLng.lat,
        explicitLatLng.lng,
        80
      );
      if (!recentered.outOfRange) {
        setOsmSnapshot(recentered.snapshot);
        setResolvedMapCoords({
          lat: explicitLatLng.lat,
          lng: explicitLatLng.lng,
          displayName: q || osmSnapshot.displayName,
          source: 'explicit',
        });
        setIsOsmMapMode(true);
        setOsmError(null);
        return;
      }
    }

    setOsmLoading(true);
    setOsmError(null);
    setOsmWarning(null);
    const res = await fetchOsmMapForSpot(q, explicitLatLng);
    setOsmLoading(false);
    if (res.coords) {
      setResolvedMapCoords(res.coords);
    }
    if (!res.snapshot && !res.coords) {
      setOsmError(res.error || '地図データの取得に失敗しました。');
      return;
    }
    setOsmSnapshot(res.snapshot);
    if (res.osmWarning) {
      setOsmWarning(res.osmWarning);
    }
    if (res.snapshot) {
      setIsOsmMapMode(true);
    }
  };

  // 実地図3D表示中にミニマップ等でピン位置(spotLat/spotLng)が変わった場合も即座に追従させる
  useEffect(() => {
    if (
      !isOsmMapMode ||
      !osmSnapshot ||
      typeof shot.spotLat !== 'number' ||
      typeof shot.spotLng !== 'number'
    ) {
      return;
    }
    const recentered = recenterOsmSnapshot(
      osmSnapshot,
      shot.spotLat,
      shot.spotLng,
      80
    );
    if (!recentered.outOfRange) {
      if (recentered.snapshot !== osmSnapshot) {
        setOsmSnapshot(recentered.snapshot);
      }
    } else if (!osmLoading) {
      const targetQuery = shot.spotName || osmQueryInput || projectTitle || '';
      void handleLoadOsmMap(targetQuery, {
        lat: shot.spotLat,
        lng: shot.spotLng,
      });
    }
  }, [shot.spotLat, shot.spotLng, isOsmMapMode]);

  const lastOsmTriggerRef = useRef(osmTriggerKey);
  useEffect(() => {
    if (osmTriggerKey <= 0 || osmTriggerKey === lastOsmTriggerRef.current) {
      return;
    }
    lastOsmTriggerRef.current = osmTriggerKey;
    const targetQuery = shot.spotName || osmQueryInput || projectTitle || '';
    const explicitLatLng =
      typeof shot.spotLat === 'number' && typeof shot.spotLng === 'number'
        ? { lat: shot.spotLat, lng: shot.spotLng }
        : undefined;
    void handleLoadOsmMap(targetQuery, explicitLatLng);
  }, [osmTriggerKey]);

  useEffect(() => {
    if (!isVirtualCamActive) {
      vcamMoveInputRef.current = { x: 0, y: 0, height: 0 };
      return;
    }

    const pressed = new Set<string>();
    const syncKeys = () => {
      const x = (pressed.has('d') ? 1 : 0) - (pressed.has('a') ? 1 : 0);
      const y = (pressed.has('w') ? 1 : 0) - (pressed.has('s') ? 1 : 0);
      const h = (pressed.has('e') ? 1 : 0) - (pressed.has('q') ? 1 : 0);
      vcamMoveInputRef.current = { x, y, height: h };
    };

    const isEditableFocused = () => {
      const el = document.activeElement as HTMLElement | null;
      if (!el) return false;
      const tag = el.tagName;
      return (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        el.isContentEditable
      );
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditableFocused()) return;
      const key = e.key.toLowerCase();
      if (
        key === 'w' ||
        key === 'a' ||
        key === 's' ||
        key === 'd' ||
        key === 'q' ||
        key === 'e'
      ) {
        pressed.add(key);
        syncKeys();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      if (pressed.delete(key)) {
        syncKeys();
      }
    };

    const onBlur = () => {
      pressed.clear();
      vcamMoveInputRef.current = { x: 0, y: 0, height: 0 };
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      vcamMoveInputRef.current = { x: 0, y: 0, height: 0 };
    };
  }, [isVirtualCamActive]);

  useEffect(() => {
    if (!isVirtualCamActive || gyroStatus === 'denied') return;

    const handleDeviceOrientation = (e: DeviceOrientationEvent) => {
      if (e.alpha === null || e.beta === null || e.gamma === null) return;
      const screenAngle =
        typeof window.screen?.orientation?.angle === 'number'
          ? window.screen.orientation.angle
          : typeof (window as unknown as { orientation?: number }).orientation ===
              'number'
            ? ((window as unknown as { orientation?: number }).orientation ?? 0)
            : 0;

      const quat = deviceOrientationToQuaternion(
        e.alpha,
        e.beta,
        e.gamma,
        screenAngle
      );
      gyroLatestQuatRef.current = quat;

      if (gyroZeroYawRadRef.current === null) {
        gyroZeroYawRadRef.current = extractHorizontalYawRad(quat);
      }

      if (gyroStatusRef.current !== 'active') {
        gyroStatusRef.current = 'active';
        setGyroStatus('active');
      }

      const calibrated = calibrateGyroQuaternion(
        gyroZeroYawRadRef.current,
        quat
      );
      const smooth = 0.35;
      if (!virtualCamRef.current.gyroQuat) {
        virtualCamRef.current.gyroQuat = calibrated.clone();
      } else {
        virtualCamRef.current.gyroQuat.slerp(calibrated, smooth);
      }
    };

    window.addEventListener('deviceorientation', handleDeviceOrientation);
    return () => {
      window.removeEventListener('deviceorientation', handleDeviceOrientation);
    };
  }, [isVirtualCamActive, gyroStatus]);

  interface RenderParams {
    shot: PlannedShot;
    stageType: StageSceneType;
    showPerson: boolean;
    isTwoPerson: boolean;
    faceBackdrop: boolean;
    isBackgroundFocus: boolean;
    isOsmActive: boolean;
    activeTerrain: OsmTerrainGrid | null;
    terrainOriginShiftM: [number, number];
    facingAzimuthDeg: number;
    aspectRatio: AspectRatio;
    theme: 'light' | 'dark';
    palette: StudioPalette;
  }

  const isOsmActiveNow = Boolean(isOsmMapMode && osmSnapshot);
  const activeTerrain: OsmTerrainGrid | null =
    isOsmActiveNow && isTerrainEnabled && osmSnapshot?.terrain
      ? osmSnapshot.terrain
      : null;
  const terrainSpanM = osmSnapshot?.terrain
    ? getTerrainElevationSpanM(osmSnapshot.terrain)
    : 0;
  const shiftE = osmSnapshot?.originShiftM[0] ?? 0;
  const shiftN = osmSnapshot?.originShiftM[1] ?? 0;
  const terrainOriginShiftM: [number, number] = useMemo(
    () => [shiftE, shiftN],
    [shiftE, shiftN]
  );

  const getWorldGroundY = (
    wx: number,
    wz: number,
    params: Pick<
      RenderParams,
      'activeTerrain' | 'terrainOriginShiftM' | 'facingAzimuthDeg'
    >
  ): number => {
    if (!params.activeTerrain) return 0;
    const [e, n] = worldXZToOsmEastNorth(wx, wz, params.facingAzimuthDeg);
    return sampleTerrainHeight(
      params.activeTerrain,
      e,
      n,
      params.terrainOriginShiftM
    );
  };

  // 3D CG空間内の空・ライティング・パレットはライト／ダークモード共通でライト仕様に統一
  const cgTheme = 'light' as const;
  const renderParamsRef = useRef<RenderParams>({
    shot,
    stageType,
    showPerson,
    isTwoPerson,
    faceBackdrop,
    isBackgroundFocus,
    isOsmActive: isOsmActiveNow,
    activeTerrain,
    terrainOriginShiftM,
    facingAzimuthDeg: activeFacingAzimuth ?? 0,
    aspectRatio,
    theme: cgTheme,
    palette: STUDIO_PALETTES[cgTheme],
  });
  renderParamsRef.current = {
    shot,
    stageType,
    showPerson,
    isTwoPerson,
    faceBackdrop,
    isBackgroundFocus,
    isOsmActive: isOsmActiveNow,
    activeTerrain,
    terrainOriginShiftM,
    facingAzimuthDeg: activeFacingAzimuth ?? 0,
    aspectRatio,
    theme: cgTheme,
    palette: STUDIO_PALETTES[cgTheme],
  };

  interface StudioEngine {
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    floorMesh: THREE.Mesh;
    floorMat: THREE.MeshStandardMaterial;
    hemiLight: THREE.HemisphereLight;
    keyLight: THREE.DirectionalLight;
    rimLight: THREE.DirectionalLight;
    stageGroup: THREE.Group;
    osmMapGroup: THREE.Group;
    groundGuideGroup: THREE.Group;
    envDecorGroup: THREE.Group;
    customPropsGroup: THREE.Group;
    overlayGroup: THREE.Group;
    gridGroup: THREE.Group;
    cameraRigGroup: THREE.Group;
    solarOrbGroup: THREE.Group;
    sunRayGeo: THREE.BufferGeometry;
    startSphere: THREE.Mesh;
    endSphere: THREE.Mesh;
    selectionRingMesh: THREE.Mesh;
    overviewCamera: THREE.PerspectiveCamera;
    shotCamera: THREE.PerspectiveCamera;
    finderCtx: CanvasRenderingContext2D | null;
    skyKey: string;
    skyTexture: THREE.CanvasTexture | null;
    envMap: THREE.Texture | null;
    appliedTheme: 'light' | 'dark' | null;
    mainActor: THREE.Group | null;
    partnerActor: THREE.Group | null;
    mainHead: THREE.Group | null;
    mainRig: MannequinRig | null;
    partnerRig: MannequinRig | null;
    baseActorZ: number;
    isMovingShot: boolean;
    pathTube: THREE.Mesh | null;
    lastAdjustKey: string;
    syncTrajectory: (params: RenderParams, adj?: CameraAdjustment) => void;
    renderFrame: (dtSec: number, advanceClock: boolean) => void;
  }

  const engineRef = useRef<StudioEngine | null>(null);

  // 1. 永続 WebGLRenderer / Scene / Camera / rAF ループの初期化（マウント時のみ）
  useEffect(() => {
    const overviewCanvas = overviewCanvasRef.current;
    const finderCanvas = finderCanvasRef.current;
    if (!overviewCanvas || !finderCanvas) return;

    const initialParams = renderParamsRef.current;
    const initPal = initialParams.palette;
    const initLighting = getTimeOfDayLighting('day', initialParams.theme);

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(initLighting.fogColor, initPal.fogDensity);

    const renderer = new THREE.WebGLRenderer({
      canvas: overviewCanvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const floorGeo = new THREE.PlaneGeometry(34, 34);
    floorGeo.rotateX(-Math.PI / 2);
    const floorMat = new THREE.MeshStandardMaterial({
      color: initPal.floor,
      roughness: 0.92,
      metalness: 0.04,
    });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.position.y = -0.002;
    floor.receiveShadow = true;
    scene.add(floor);

    const hemiLight = new THREE.HemisphereLight(
      initLighting.hemiSky,
      initLighting.hemiGround,
      initLighting.hemiIntensity
    );
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(
      initLighting.keyColor,
      initLighting.keyIntensity
    );
    keyLight.position.set(
      initLighting.keyPos[0],
      initLighting.keyPos[1],
      initLighting.keyPos[2]
    );
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.width = 1024;
    keyLight.shadow.mapSize.height = 1024;
    keyLight.shadow.camera.left = -7;
    keyLight.shadow.camera.right = 7;
    keyLight.shadow.camera.top = 7;
    keyLight.shadow.camera.bottom = -7;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(
      initLighting.rimColor,
      initLighting.rimIntensity
    );
    rimLight.position.set(-4.0, 3.5, -3.5);
    scene.add(rimLight);

    const stageGroup = new THREE.Group();
    scene.add(stageGroup);

    const osmMapGroup = new THREE.Group();
    scene.add(osmMapGroup);

    const groundGuideGroup = new THREE.Group();
    scene.add(groundGuideGroup);

    const envDecorGroup = new THREE.Group();
    scene.add(envDecorGroup);

    const customPropsGroup = new THREE.Group();
    scene.add(customPropsGroup);

    const overlayGroup = new THREE.Group();
    scene.add(overlayGroup);

    const gridGroup = new THREE.Group();
    overlayGroup.add(gridGroup);

    const cameraRigGroup = new THREE.Group();
    overlayGroup.add(cameraRigGroup);

    const startSphere = new THREE.Mesh(
      new THREE.SphereGeometry(0.06, 12, 12),
      new THREE.MeshBasicMaterial({ color: initPal.frustum })
    );
    overlayGroup.add(startSphere);

    const endSphere = new THREE.Mesh(
      new THREE.SphereGeometry(0.075, 12, 12),
      new THREE.MeshBasicMaterial({ color: initPal.pathLine })
    );
    overlayGroup.add(endSphere);

    const selectionRingGeo = new THREE.RingGeometry(0.88, 1.02, 36);
    selectionRingGeo.rotateX(-Math.PI / 2);
    const selectionRingMesh = new THREE.Mesh(
      selectionRingGeo,
      new THREE.MeshBasicMaterial({
        color: 0xf59e0b,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
      })
    );
    selectionRingMesh.visible = false;
    overlayGroup.add(selectionRingMesh);

    const solarOrbGroup = new THREE.Group();
    const sunOrbMesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.36, 16, 16),
      new THREE.MeshBasicMaterial({ color: 0xfbbf24 })
    );
    const sunHaloMesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.56, 16, 16),
      new THREE.MeshBasicMaterial({
        color: 0xfde68a,
        transparent: true,
        opacity: 0.28,
        depthWrite: false,
      })
    );
    const sunRayGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 0, 0),
    ]);
    const sunRayLine = new THREE.Line(
      sunRayGeo,
      new THREE.LineBasicMaterial({
        color: 0xf59e0b,
        transparent: true,
        opacity: 0.65,
      })
    );
    solarOrbGroup.add(sunOrbMesh);
    solarOrbGroup.add(sunHaloMesh);
    solarOrbGroup.add(sunRayLine);
    solarOrbGroup.visible = false;
    overlayGroup.add(solarOrbGroup);

    const overviewCamera = new THREE.PerspectiveCamera(45, 16 / 10, 0.1, 520);
    const shotCamera = new THREE.PerspectiveCamera(
      38,
      initialParams.aspectRatio === '16:9' ? 16 / 9 : 9 / 16,
      0.1,
      480
    );

    const finderCtx = finderCanvas.getContext('2d');

    const computeCurvePoints = (
      params: RenderParams,
      adj?: CameraAdjustment
    ): THREE.Vector3[] => {
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= 40; i++) {
        const t = i / 40;
        const pose = evaluateCameraWorkPose(
          params.shot,
          params.stageType,
          t,
          params.showPerson,
          params.isTwoPerson,
          adj,
          params.isOsmActive
        );
        pts.push(pose.camPos);
      }
      return pts;
    };

    const engine: StudioEngine = {
      renderer,
      scene,
      floorMesh: floor,
      floorMat,
      hemiLight,
      keyLight,
      rimLight,
      stageGroup,
      osmMapGroup,
      groundGuideGroup,
      envDecorGroup,
      customPropsGroup,
      overlayGroup,
      gridGroup,
      cameraRigGroup,
      solarOrbGroup,
      sunRayGeo,
      startSphere,
      endSphere,
      selectionRingMesh,
      overviewCamera,
      shotCamera,
      finderCtx,
      skyKey: '',
      skyTexture: null,
      envMap: null,
      appliedTheme: null,
      mainActor: null,
      partnerActor: null,
      mainHead: null,
      mainRig: null,
      partnerRig: null,
      baseActorZ: 0,
      isMovingShot: false,
      pathTube: null,
      lastAdjustKey: '',
      syncTrajectory: (params, adj) => {
        const pts = computeCurvePoints(params, adj);
        engine.lastAdjustKey = JSON.stringify(adj || {});
        if (engine.pathTube) {
          engine.overlayGroup.remove(engine.pathTube);
          disposeObject3D(engine.pathTube);
          engine.pathTube = null;
        }
        const nextTube = createTrajectoryTube(pts, params.palette);
        if (nextTube) {
          engine.overlayGroup.add(nextTube);
          engine.pathTube = nextTube;
        }
        if (pts.length > 0) {
          engine.startSphere.position.copy(pts[0]);
          engine.endSphere.position.copy(pts[pts.length - 1]);
        }
      },
      renderFrame: () => {},
    };

    let uiSyncCounter = 0;
    engine.renderFrame = (dtSec: number, advanceClock: boolean) => {
      const params = renderParamsRef.current;
      const { shot: curShot, stageType: curStageType, palette } = params;

      if (typeof externalProgressRef.current === 'number') {
        progressRef.current = Math.max(
          0,
          Math.min(1, externalProgressRef.current)
        );
      } else if (advanceClock && isPlayingRef.current) {
        const loopDuration = Math.max(1.5, curShot.durationSec || 3.0);
        progressRef.current =
          (progressRef.current + (dtSec * speedRef.current) / loopDuration) % 1;
      }

      const adjKey = JSON.stringify(cameraAdjustRef.current || {});
      if (adjKey !== engine.lastAdjustKey) {
        engine.syncTrajectory(params, cameraAdjustRef.current);
      }

      if (isVirtualCamActiveRef.current) {
        const inp = vcamMoveInputRef.current;
        if (
          Math.abs(inp.x) > 0.001 ||
          Math.abs(inp.y) > 0.001 ||
          Math.abs(inp.height) > 0.001
        ) {
          const nextMove = stepVirtualCameraMovement(
            virtualCamRef.current,
            engine.shotCamera.quaternion,
            inp.x,
            inp.y,
            inp.height,
            dtSec
          );
          virtualCamRef.current.moveOffsetX = nextMove.moveOffsetX;
          virtualCamRef.current.moveOffsetY = nextMove.moveOffsetY;
          virtualCamRef.current.moveOffsetZ = nextMove.moveOffsetZ;
        }
      }

      const p = progressRef.current;
      const pose = evaluateCameraWorkPose(
        curShot,
        curStageType,
        p,
        params.showPerson,
        params.isTwoPerson,
        cameraAdjustRef.current,
        params.isOsmActive
      );
      const virtualPose = isVirtualCamActiveRef.current
        ? applyVirtualCameraPose(pose, virtualCamRef.current)
        : null;

      uiSyncCounter++;
      if (!advanceClock || uiSyncCounter % 3 === 0) {
        setProgress(p);
        setFocalLabel(
          virtualPose
            ? `${virtualPose.focalLengthMm}mm (バーチャル)`
            : pose.focalLabel
        );
        if (isVirtualCamActiveRef.current) {
          const h = Number((virtualCamRef.current.moveOffsetY ?? 0).toFixed(2));
          setVcamHeightOffset((prev) => (prev === h ? prev : h));
        }
      }

      const actorForwardSign = params.faceBackdrop ? -1 : 1;
      const effectiveActorPose =
        curShot.actorPose ??
        (curShot.cameraWorkId === 'table-across'
          ? { preset: 'sitting' as const }
          : undefined);
      applyMannequinAnimation(
        engine.mainRig,
        pose.actorWalkZ,
        p,
        engine.isMovingShot,
        effectiveActorPose,
        pose.actorHeadYaw
      );
      applyMannequinAnimation(
        engine.partnerRig,
        pose.actorWalkZ,
        p,
        engine.isMovingShot,
        effectiveActorPose
      );
      if (engine.mainActor && curStageType !== 'table') {
        engine.mainActor.position.z =
          engine.baseActorZ + pose.actorWalkZ * actorForwardSign;
        const mainPoseY = (engine.mainActor.userData.poseOffsetY as number) || 0;
        engine.mainActor.position.y =
          getWorldGroundY(
            engine.mainActor.position.x,
            engine.mainActor.position.z,
            params
          ) + mainPoseY;
      }
      if (engine.partnerActor && curStageType !== 'table') {
        engine.partnerActor.position.z =
          engine.baseActorZ + pose.actorWalkZ * actorForwardSign;
        const partnerPoseY =
          (engine.partnerActor.userData.poseOffsetY as number) || 0;
        engine.partnerActor.position.y =
          getWorldGroundY(
            engine.partnerActor.position.x,
            engine.partnerActor.position.z,
            params
          ) + partnerPoseY;
      }
      animateSceneProps(
        engine.customPropsGroup,
        p,
        curShot.durationSec || 3,
        (x, z) => getWorldGroundY(x, z, params)
      );

      if (virtualPose) {
        const camGroundY = getWorldGroundY(
          virtualPose.camPos.x,
          virtualPose.camPos.z,
          params
        );
        engine.shotCamera.position.set(
          virtualPose.camPos.x,
          virtualPose.camPos.y + camGroundY,
          virtualPose.camPos.z
        );
        engine.shotCamera.quaternion.copy(virtualPose.quaternion);
        engine.shotCamera.fov = virtualPose.fov;
      } else {
        const camGroundY = getWorldGroundY(pose.camPos.x, pose.camPos.z, params);
        const lookGroundY =
          params.showPerson && engine.mainActor
            ? getWorldGroundY(
                engine.mainActor.position.x,
                engine.mainActor.position.z,
                params
              )
            : camGroundY;
        engine.shotCamera.position.set(
          pose.camPos.x,
          pose.camPos.y + camGroundY,
          pose.camPos.z
        );
        engine.shotCamera.up.set(
          Math.sin(pose.rollRad),
          Math.cos(pose.rollRad),
          0
        );
        engine.shotCamera.lookAt(
          pose.lookAt.x,
          pose.lookAt.y + lookGroundY,
          pose.lookAt.z
        );
        engine.shotCamera.fov = pose.fov;
      }
      engine.shotCamera.aspect =
        params.aspectRatio === '16:9' ? 16 / 9 : 9 / 16;
      engine.shotCamera.updateProjectionMatrix();

      engine.cameraRigGroup.position.copy(engine.shotCamera.position);
      engine.cameraRigGroup.quaternion.copy(engine.shotCamera.quaternion);

      const fWidth = isCleanCaptureRef.current
        ? params.aspectRatio === '16:9'
          ? 1280
          : 720
        : finderCanvas.clientWidth || 320;
      const fHeight = isCleanCaptureRef.current
        ? params.aspectRatio === '16:9'
          ? 720
          : 1280
        : finderCanvas.clientHeight || 180;
      if (finderCanvas.width !== fWidth || finderCanvas.height !== fHeight) {
        finderCanvas.width = fWidth;
        finderCanvas.height = fHeight;
      }

      const oWidth = overviewCanvas.clientWidth || 480;
      const oHeight = overviewCanvas.clientHeight || 260;

      if (engine.finderCtx) {
        const ctx = engine.finderCtx;
        engine.overlayGroup.visible = false;
        const prevGuideVisible = engine.groundGuideGroup.visible;
        if (isCleanCaptureRef.current) {
          engine.groundGuideGroup.visible = false;
        }
        engine.renderer.setSize(fWidth, fHeight, false);
        engine.renderer.render(engine.scene, engine.shotCamera);
        engine.groundGuideGroup.visible = prevGuideVisible;

        ctx.clearRect(0, 0, fWidth, fHeight);
        ctx.drawImage(overviewCanvas, 0, 0, fWidth, fHeight);

        if (!isCleanCaptureRef.current) {
          ctx.strokeStyle = palette.ruleOfThirdsStroke;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(fWidth / 3, 0);
          ctx.lineTo(fWidth / 3, fHeight);
          ctx.moveTo((fWidth * 2) / 3, 0);
          ctx.lineTo((fWidth * 2) / 3, fHeight);
          ctx.moveTo(0, fHeight / 3);
          ctx.lineTo(fWidth, fHeight / 3);
          ctx.moveTo(0, (fHeight * 2) / 3);
          ctx.lineTo(fWidth, (fHeight * 2) / 3);
          ctx.stroke();

          if (params.isBackgroundFocus || curShot.cameraWorkId === 'rack-focus') {
            const isRack = curShot.cameraWorkId === 'rack-focus';
            const focusT = isRack ? p * p * (3 - 2 * p) : 1;
            const boxW = Math.round(
              fWidth * THREE.MathUtils.lerp(0.28, 0.22, focusT)
            );
            const boxH = Math.round(
              fHeight * THREE.MathUtils.lerp(0.42, 0.32, focusT)
            );
            const cx =
              fWidth *
              (isRack ? THREE.MathUtils.lerp(0.35, 0.62, focusT) : 0.56);
            const cy =
              fHeight *
              (isRack ? THREE.MathUtils.lerp(0.5, 0.36, focusT) : 0.36);
            const bx = Math.round(cx - boxW / 2);
            const by = Math.round(cy - boxH / 2);
            const c = 8;
            ctx.strokeStyle = 'rgba(251, 191, 36, 0.9)';
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.moveTo(bx, by + c);
            ctx.lineTo(bx, by);
            ctx.lineTo(bx + c, by);
            ctx.moveTo(bx + boxW - c, by);
            ctx.lineTo(bx + boxW, by);
            ctx.lineTo(bx + boxW, by + c);
            ctx.moveTo(bx + boxW, by + boxH - c);
            ctx.lineTo(bx + boxW, by + boxH);
            ctx.lineTo(bx + boxW - c, by + boxH);
            ctx.moveTo(bx + c, by + boxH);
            ctx.lineTo(bx, by + boxH);
            ctx.lineTo(bx, by + boxH - c);
            ctx.stroke();

            if (isRack) {
              ctx.font = '600 10px sans-serif';
              ctx.fillStyle = 'rgba(251, 191, 36, 0.95)';
              ctx.fillText(
                focusT < 0.5 ? '手前ピント' : '奥へピント送り',
                Math.max(6, bx),
                Math.max(12, by - 4)
              );
            }
          }
        }
      }

      if (overviewCanvas.clientWidth > 0 && overviewCanvas.clientHeight > 0) {
        engine.renderer.setSize(oWidth, oHeight, false);
        engine.overlayGroup.visible = true;
        const orb = orbitStateRef.current;
        const targetGroundY = getWorldGroundY(orb.targetX, orb.targetZ, params);
        const lookY = targetGroundY + 1.1;
        engine.overviewCamera.aspect = oWidth / Math.max(1, oHeight);
        engine.overviewCamera.updateProjectionMatrix();
        engine.overviewCamera.position.set(
          orb.targetX + orb.radius * Math.sin(orb.phi) * Math.sin(orb.theta),
          lookY + orb.radius * Math.cos(orb.phi),
          orb.targetZ + orb.radius * Math.sin(orb.phi) * Math.cos(orb.theta)
        );
        engine.overviewCamera.lookAt(orb.targetX, lookY, orb.targetZ);

        engine.renderer.render(engine.scene, engine.overviewCamera);
      }
    };

    engineRef.current = engine;

    // PCトラックパッド二本指移動・回転・ピンチズーム（ページスクロールを防止）
    const handleOverviewWheel = (e: WheelEvent) => {
      e.preventDefault();
      const orb = orbitStateRef.current;
      if (e.ctrlKey) {
        orb.radius = THREE.MathUtils.clamp(
          orb.radius * Math.exp(e.deltaY * 0.006),
          2.5,
          95
        );
        setIsOverviewMoved(true);
      } else if (e.altKey) {
        orb.theta -= e.deltaX * 0.005;
        orb.phi = THREE.MathUtils.clamp(orb.phi - e.deltaY * 0.004, 0.15, 1.48);
        setIsOverviewMoved(true);
      } else if (e.shiftKey) {
        const rotDelta =
          Math.abs(e.deltaX) >= Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        orb.theta -= rotDelta * 0.005;
        setIsOverviewMoved(true);
      } else {
        panOverviewByPixels(e.deltaX, -e.deltaY);
      }
    };
    overviewCanvas.addEventListener('wheel', handleOverviewWheel, {
      passive: false,
    });

    // Safari / macOS トラックパッドの2本指ひねり回転
    interface WebKitGestureEvent extends Event {
      rotation?: number;
      scale?: number;
    }
    let lastGestureRotationDeg: number | null = null;
    const handleGestureStart = (ev: Event) => {
      const ge = ev as WebKitGestureEvent;
      ge.preventDefault();
      lastGestureRotationDeg =
        typeof ge.rotation === 'number' ? ge.rotation : 0;
    };
    const handleGestureChange = (ev: Event) => {
      const ge = ev as WebKitGestureEvent;
      ge.preventDefault();
      if (typeof ge.rotation === 'number') {
        const prev = lastGestureRotationDeg ?? ge.rotation;
        const deltaDeg = ge.rotation - prev;
        lastGestureRotationDeg = ge.rotation;
        if (Math.abs(deltaDeg) > 0.01) {
          orbitStateRef.current.theta += THREE.MathUtils.degToRad(deltaDeg);
          setIsOverviewMoved(true);
        }
      }
    };
    const handleGestureEnd = () => {
      lastGestureRotationDeg = null;
    };
    overviewCanvas.addEventListener(
      'gesturestart',
      handleGestureStart as EventListener,
      { passive: false }
    );
    overviewCanvas.addEventListener(
      'gesturechange',
      handleGestureChange as EventListener,
      { passive: false }
    );
    overviewCanvas.addEventListener(
      'gestureend',
      handleGestureEnd as EventListener,
      { passive: false }
    );

    let animFrameId = 0;
    let lastTime = performance.now();
    const animate = (now: number) => {
      animFrameId = requestAnimationFrame(animate);
      const dt = Math.min(0.1, (now - lastTime) / 1000);
      lastTime = now;
      engine.renderFrame(dt, true);
    };
    animFrameId = requestAnimationFrame(animate);

    return () => {
      overviewCanvas.removeEventListener('wheel', handleOverviewWheel);
      overviewCanvas.removeEventListener(
        'gesturestart',
        handleGestureStart as EventListener
      );
      overviewCanvas.removeEventListener(
        'gesturechange',
        handleGestureChange as EventListener
      );
      overviewCanvas.removeEventListener(
        'gestureend',
        handleGestureEnd as EventListener
      );
      cancelAnimationFrame(animFrameId);
      engineRef.current = null;
      disposeObject3D(stageGroup);
      disposeObject3D(osmMapGroup);
      disposeObject3D(groundGuideGroup);
      disposeObject3D(envDecorGroup);
      disposeObject3D(customPropsGroup);
      disposeObject3D(overlayGroup);
      floorGeo.dispose();
      floorMat.dispose();
      engine.skyTexture?.dispose();
      engine.envMap?.dispose();
      renderer.dispose();
    };
  }, []);

  // 2. 空・環境反射・ライト・テーマ用オーバーレイ（テーマ・時間帯・夜切替時のみ更新）
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;

    const palette = STUDIO_PALETTES[cgTheme];
    const lighting = getTimeOfDayLighting(activeTimeOfDay, cgTheme);
    const nextSkyKey = `${cgTheme}:${activeTimeOfDay}:${useNightSky ? 'night' : 'lit'}`;

    if (engine.skyKey !== nextSkyKey) {
      engine.skyKey = nextSkyKey;
      engine.skyTexture?.dispose();
      engine.skyTexture = useNightSky
        ? createSkyGradientTexture('#0f172a', '#24344d')
        : createSkyGradientTexture(lighting.skyTop, lighting.skyBottom);
      engine.scene.background =
        engine.skyTexture || new THREE.Color(lighting.fogColor);

      const prevEnv = engine.envMap;
      const nextEnv = createStudioEnvMap(engine.renderer, lighting);
      engine.envMap = nextEnv;
      engine.scene.environment = nextEnv;
      prevEnv?.dispose();
    }

    engine.scene.fog = new THREE.FogExp2(
      useNightSky ? 0x151e30 : lighting.fogColor,
      isOsmActiveNow ? palette.fogDensity * 0.32 : palette.fogDensity
    );

    engine.hemiLight.color.setHex(lighting.hemiSky);
    engine.hemiLight.groundColor.setHex(lighting.hemiGround);
    engine.hemiLight.intensity = lighting.hemiIntensity;

    engine.keyLight.color.setHex(lighting.keyColor);
    engine.keyLight.intensity = lighting.keyIntensity;
    if (solarHint.relative3D && solarHint.relative3D.isDaylight) {
      const [kx, ky, kz] = solarHint.relative3D.keyPos;
      const [ox, oy, oz] = solarHint.relative3D.sunOrbPos;
      engine.keyLight.position.set(kx, ky, kz);
      engine.solarOrbGroup.position.set(ox, oy, oz);
      engine.sunRayGeo.setFromPoints([
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(-ox, -oy + 0.25, -oz),
      ]);
      engine.solarOrbGroup.visible = true;
    } else {
      engine.keyLight.position.set(
        lighting.keyPos[0],
        lighting.keyPos[1],
        lighting.keyPos[2]
      );
      engine.solarOrbGroup.visible = false;
    }

    engine.rimLight.color.setHex(lighting.rimColor);
    engine.rimLight.intensity = lighting.rimIntensity;

    if (engine.appliedTheme !== cgTheme) {
      engine.appliedTheme = cgTheme;
      const studioFloorTex = createProceduralSurfaceTexture('studio', cgTheme);
      engine.floorMat.map = studioFloorTex || null;
      engine.floorMat.color.setHex(studioFloorTex ? 0xffffff : palette.floor);
      engine.floorMat.needsUpdate = true;

      disposeObject3D(engine.gridGroup);
      engine.gridGroup.clear();
      engine.gridGroup.add(
        new THREE.GridHelper(16, 32, palette.gridMinorA, palette.gridMinorB)
      );
      const mainGrid = new THREE.GridHelper(
        16,
        8,
        palette.gridMajorA,
        palette.gridMajorB
      );
      mainGrid.position.y = 0.002;
      engine.gridGroup.add(mainGrid);

      disposeObject3D(engine.cameraRigGroup);
      engine.cameraRigGroup.clear();
      engine.cameraRigGroup.add(createCinemaCameraRig(palette, cgTheme));

      (engine.startSphere.material as THREE.MeshBasicMaterial).color.setHex(
        palette.frustum
      );
      (engine.endSphere.material as THREE.MeshBasicMaterial).color.setHex(
        palette.pathLine
      );
    }

    engine.renderFrame(0, false);
  }, [cgTheme, activeTimeOfDay, useNightSky, solarHint, isOsmActiveNow]);

  // 3. カット・背景・構図変更時：既存エンジン上でステージのみ即時差し替えて同フレーム描画
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;

    const palette = STUDIO_PALETTES[cgTheme];
    const forcedBackdrop =
      backdropOverride === 'auto' ? undefined : backdropOverride;
    const isOsmActive = Boolean(isOsmMapMode && osmSnapshot);
    const {
      mainActor,
      partnerActor,
      mainHead,
      mainRig,
      partnerRig,
      baseActorZ,
    } = populateStageProps(
      engine.stageGroup,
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
      locationTags,
      shotBackdropCue,
      forcedBackdrop,
      activeTimeOfDay,
      {
        pathStyle: activePathStyle,
        foregroundFraming: activeForegroundFraming,
        skipGenericBackdrop: isOsmActive,
      }
    );

    disposeObject3D(engine.osmMapGroup);
    engine.osmMapGroup.clear();
    if (isOsmActive && osmSnapshot) {
      const osmBackdrop = buildOsmMapBackdropGroup(
        osmSnapshot,
        palette,
        useNightSky,
        { enableTerrain: isTerrainEnabled }
      );
      engine.osmMapGroup.add(osmBackdrop);
      engine.osmMapGroup.rotation.y = THREE.MathUtils.degToRad(
        activeFacingAzimuth ?? 0
      );
      engine.osmMapGroup.visible = true;
      engine.gridGroup.visible = false;
      engine.floorMesh.visible = false;
    } else {
      engine.osmMapGroup.visible = false;
      engine.gridGroup.visible = true;
      engine.floorMesh.visible = true;
    }

    engine.mainActor = mainActor;
    engine.partnerActor = partnerActor;
    engine.mainHead = mainHead;
    engine.mainRig = mainRig;
    engine.partnerRig = partnerRig;
    engine.baseActorZ = baseActorZ;
    engine.isMovingShot =
      shot.cameraWorkId === 'tracking-follow' ||
      shot.cameraWorkId === 'lead-backward' ||
      shot.cameraWorkId === 'side-walk' ||
      (shot.orientation === 'from-behind' && stageType === 'person');

    engine.syncTrajectory(renderParamsRef.current, cameraAdjustRef.current);
    engine.renderFrame(0, false);
  }, [
    shot.id,
    shot.cameraWorkId,
    shot.shotSize,
    shot.focalLength,
    shot.orientation,
    shot.angle,
    shot.durationSec,
    shot.includesPerson,
    shot.personCount,
    shot.focusTarget,
    shot.hasLandmarkBackdrop,
    shot.shortTitle,
    shot.text,
    shot.section,
    shot.spotName,
    shot.spotTime,
    subject,
    projectPersonCount,
    aspectRatio,
    stageType,
    locationTagsKey,
    projectTitle,
    backdropOverride,
    activePathStyle,
    activeForegroundFraming,
    activeFacingAzimuth,
    isOsmMapMode,
    osmSnapshot,
    isTerrainEnabled,
    useNightSky,
    activeTimeOfDay,
    cgTheme,
  ]);

  // 実地図3D表示時は固定座標の街灯1本・木1本を出さず、OSM道路や一括配置に任せる
  const autoSceneProps = isOsmActiveNow
    ? []
    : buildAutoScenePropsForShot(shot, backdrop);
  const effectiveSceneProps = shot.sceneProps ?? autoSceneProps;
  const scenePropsKey = JSON.stringify(effectiveSceneProps);
  const actorPoseKey = JSON.stringify(shot.actorPose || {});
  const envDecorKey = JSON.stringify(activeEnvDecor || {});

  const envDecorItems = useMemo(() => {
    if (isOsmActiveNow && osmSnapshot) {
      return generateEnvDecorForOsm(osmSnapshot, activeEnvDecor);
    }
    return generateEnvDecorForGenericStage(activeEnvDecor);
  }, [isOsmActiveNow, osmSnapshot, envDecorKey]);

  const aiVideoPromptText = buildAiVideoPromptForShot({
    shot,
    shotIndex1Based: shotIndex,
    aspectRatio,
    locationTags: locationTags || [],
    timeOfDay: activeTimeOfDay,
    sceneProps: effectiveSceneProps,
    projectTitle,
  });

  const handleDownloadCleanFramePng = () => {
    setAiExportError(null);
    const finderCanvas = finderCanvasRef.current;
    const engine = engineRef.current;
    if (!finderCanvas || !engine) {
      setAiExportError('3Dプレビューの準備が完了していません。');
      return;
    }

    isCleanCaptureRef.current = true;
    try {
      engine.renderFrame(0, false);
      const dataUrl = finderCanvas.toDataURL('image/png');
      const fileName = buildExportFileName(
        projectTitle,
        shotIndex,
        shot.shortTitle,
        'png'
      );
      triggerBlobDownload(dataUrl, fileName);
    } catch {
      setAiExportError('開始フレームPNGの書き出しに失敗しました。');
    } finally {
      isCleanCaptureRef.current = false;
      engine.renderFrame(0, false);
    }
  };

  const handleRecordCleanCutVideo = () => {
    setAiExportError(null);
    if (isRecordingVideo) {
      stopActiveRecording(false);
      return;
    }

    const finderCanvas = finderCanvasRef.current as
      | (HTMLCanvasElement & {
          captureStream?: (frameRate?: number) => MediaStream;
        })
      | null;
    const engine = engineRef.current;
    if (
      !finderCanvas ||
      !engine ||
      typeof MediaRecorder === 'undefined' ||
      typeof finderCanvas.captureStream !== 'function'
    ) {
      setAiExportError(
        'このブラウザでは3D動画録画（MediaRecorder）に対応していません。「開始フレームPNGを保存」をお使いください。'
      );
      return;
    }

    const durationSec = Math.max(1.5, shot.durationSec || 3.0);
    const mimeType = pickSupportedVideoMimeType();
    const chunks: BlobPart[] = [];

    try {
      progressRef.current = 0;
      setProgress(0);
      speedRef.current = 1;
      setSpeedMultiplier(1);
      isPlayingRef.current = true;
      setIsPlaying(true);
      isCleanCaptureRef.current = true;
      engine.renderFrame(0, false);

      const stream = finderCanvas.captureStream(30);
      recordStreamRef.current = stream;
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      recorderRef.current = recorder;
      recordCancelledRef.current = false;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunks.push(ev.data);
        }
      };

      recorder.onstop = () => {
        isCleanCaptureRef.current = false;
        setIsRecordingVideo(false);
        setRecordCountdownSec(0);
        if (recordStopTimerRef.current !== null) {
          window.clearTimeout(recordStopTimerRef.current);
          recordStopTimerRef.current = null;
        }
        if (recordTickIntervalRef.current !== null) {
          window.clearInterval(recordTickIntervalRef.current);
          recordTickIntervalRef.current = null;
        }
        if (recordStreamRef.current) {
          recordStreamRef.current.getTracks().forEach((t) => t.stop());
          recordStreamRef.current = null;
        }
        recorderRef.current = null;

        if (!recordCancelledRef.current && chunks.length > 0) {
          const actualMime = recorder.mimeType || mimeType || 'video/webm';
          const blob = new Blob(chunks, { type: actualMime });
          const ext = getVideoFileExtension(actualMime);
          triggerBlobDownload(
            blob,
            buildExportFileName(projectTitle, shotIndex, shot.shortTitle, ext)
          );
        }
        engineRef.current?.renderFrame(0, false);
      };

      recorder.start(100);
      setIsRecordingVideo(true);
      setRecordCountdownSec(durationSec);

      const startedAt = performance.now();
      recordTickIntervalRef.current = window.setInterval(() => {
        const elapsed = (performance.now() - startedAt) / 1000;
        setRecordCountdownSec(Math.max(0, durationSec - elapsed));
      }, 150);

      recordStopTimerRef.current = window.setTimeout(() => {
        stopActiveRecording(false);
      }, Math.round(durationSec * 1000) + 120);
    } catch {
      isCleanCaptureRef.current = false;
      setIsRecordingVideo(false);
      setAiExportError(
        '3D動画の録画開始に失敗しました。「開始フレームPNGを保存」をお使いください。'
      );
    }
  };

  const handleCopyAiPrompt = async () => {
    setAiExportError(null);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(aiVideoPromptText);
      } else {
        const ta = document.createElement('textarea');
        ta.value = aiVideoPromptText;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setAiPromptCopied(true);
      window.setTimeout(() => setAiPromptCopied(false), 2000);
    } catch {
      setAiExportError('クリップボードへのコピーに失敗しました。');
    }
  };

  const effectiveScenePropsRef = useRef(effectiveSceneProps);
  effectiveScenePropsRef.current = effectiveSceneProps;

  useEffect(() => {
    if (
      selectedPropId &&
      !effectiveSceneProps.some((p) => p.id === selectedPropId)
    ) {
      setSelectedPropId(null);
    }
  }, [selectedPropId, effectiveSceneProps]);

  // 4. CGスタジオまたはスポット自動生成の小道具・人物ポーズ変更を即時反映
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;

    disposeObject3D(engine.customPropsGroup);
    engine.customPropsGroup.clear();
    const params = renderParamsRef.current;
    for (const placement of effectiveSceneProps) {
      const obj = createScenePropObject(placement);
      const groundY = getWorldGroundY(placement.x, placement.z, params);
      obj.position.y = placement.y + groundY;
      engine.customPropsGroup.add(obj);
    }
    engine.renderFrame(0, false);
  }, [
    shot.id,
    scenePropsKey,
    actorPoseKey,
    isOsmActiveNow,
    isTerrainEnabled,
    osmSnapshot,
    activeFacingAzimuth,
  ]);

  // 4b. 選択リングの同期（クリーン書き出し時は overlayGroup が非表示になるため映り込まない）
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const selected =
      isCgStudioOpen && selectedPropId
        ? effectiveSceneProps.find((p) => p.id === selectedPropId) ?? null
        : null;
    if (!selected) {
      engine.selectionRingMesh.visible = false;
      engine.renderFrame(0, false);
      return;
    }
    const groundY = getWorldGroundY(
      selected.x,
      selected.z,
      renderParamsRef.current
    );
    const baseRadius = isBuildingPropId(selected.propId) ? 6.8 : 1.2;
    engine.selectionRingMesh.position.set(
      selected.x,
      groundY + 0.08,
      selected.z
    );
    engine.selectionRingMesh.scale.setScalar(
      Math.max(0.4, selected.scale) * baseRadius
    );
    engine.selectionRingMesh.visible = true;
    engine.renderFrame(0, false);
  }, [
    isCgStudioOpen,
    selectedPropId,
    scenePropsKey,
    isOsmActiveNow,
    isTerrainEnabled,
    osmSnapshot,
    activeFacingAzimuth,
  ]);

  // 4c. 選択中オブジェクトのキーボード操作（←→で回転、↑↓でサイズ変更、Escで解除）
  useEffect(() => {
    if (!isCgStudioOpen || !selectedPropId || !onUpdateSceneProps) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === 'Escape') {
        setSelectedPropId(null);
        return;
      }
      if (
        e.key !== 'ArrowLeft' &&
        e.key !== 'ArrowRight' &&
        e.key !== 'ArrowUp' &&
        e.key !== 'ArrowDown'
      ) {
        return;
      }
      const list = effectiveScenePropsRef.current;
      const item = list.find((p) => p.id === selectedPropId);
      if (!item) return;

      e.preventDefault();
      const isBldg = isBuildingPropId(item.propId);
      let nextRot = item.rotationYDeg;
      let nextScale = item.scale;

      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        const step = e.shiftKey ? 15 : 5;
        const delta = e.key === 'ArrowLeft' ? step : -step;
        let deg = Math.round(item.rotationYDeg + delta);
        while (deg > 180) deg -= 360;
        while (deg < -180) deg += 360;
        nextRot = deg;
      } else {
        const step = isBldg
          ? e.shiftKey
            ? 0.25
            : 0.1
          : e.shiftKey
            ? 0.15
            : 0.05;
        const delta = e.key === 'ArrowUp' ? step : -step;
        const maxScale = isBldg ? 3.5 : 2.5;
        nextScale = Number(
          THREE.MathUtils.clamp(item.scale + delta, 0.3, maxScale).toFixed(2)
        );
      }

      const nextList = list.map((p) =>
        p.id === selectedPropId
          ? { ...p, rotationYDeg: nextRot, scale: nextScale }
          : p
      );
      onUpdateSceneProps(shot.id, nextList);
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isCgStudioOpen, selectedPropId, onUpdateSceneProps, shot.id]);

  // 5. 一括環境配置（並木・街灯・森）の描画・地形追従
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;

    disposeObject3D(engine.envDecorGroup);
    engine.envDecorGroup.clear();
    const sampleHeightFn = activeTerrain
      ? (e: number, n: number) =>
          sampleTerrainHeight(activeTerrain, e, n, terrainOriginShiftM)
      : undefined;
    const decorGroup = buildEnvDecorGroup(
      envDecorItems,
      STUDIO_PALETTES[cgTheme],
      useNightSky,
      sampleHeightFn
    );
    engine.envDecorGroup.add(decorGroup);
    engine.envDecorGroup.rotation.y = isOsmActiveNow
      ? THREE.MathUtils.degToRad(activeFacingAzimuth ?? 0)
      : 0;
    engine.renderFrame(0, false);
  }, [
    envDecorItems,
    isOsmActiveNow,
    activeFacingAzimuth,
    activeTerrain,
    terrainOriginShiftM,
    cgTheme,
    useNightSky,
  ]);

  // 6. 地面に地図ガイド（Google Maps roadmap / 国土地理院淡色フォールバック）を敷く
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;

    disposeObject3D(engine.groundGuideGroup);
    engine.groundGuideGroup.clear();

    if (!showGroundMapGuide || !isOsmActiveNow || !osmSnapshot) {
      engine.groundGuideGroup.visible = false;
      setGroundGuideLoading(false);
      engine.renderFrame(0, false);
      return;
    }

    let cancelled = false;
    setGroundGuideLoading(true);
    void loadGroundMapGuideTexture(osmSnapshot.lat, osmSnapshot.lng, 18).then(
      (res) => {
        if (cancelled) return;
        setGroundGuideLoading(false);
        const curEngine = engineRef.current;
        if (!curEngine) return;
        disposeObject3D(curEngine.groundGuideGroup);
        curEngine.groundGuideGroup.clear();
        if (!res) {
          setGroundGuideSource(null);
          curEngine.groundGuideGroup.visible = false;
          curEngine.renderFrame(0, false);
          return;
        }
        setGroundGuideSource(res.source);
        const getH = activeTerrain
          ? (e: number, n: number) =>
              sampleTerrainHeight(activeTerrain, e, n, terrainOriginShiftM)
          : undefined;
        const mesh = buildGroundMapGuideMesh(
          res.texture,
          res.extentM,
          terrainOriginShiftM,
          getH
        );
        curEngine.groundGuideGroup.add(mesh);
        curEngine.groundGuideGroup.rotation.y = THREE.MathUtils.degToRad(
          activeFacingAzimuth ?? 0
        );
        curEngine.groundGuideGroup.visible = showGroundMapGuideRef.current;
        curEngine.renderFrame(0, false);
      }
    );

    return () => {
      cancelled = true;
    };
  }, [
    showGroundMapGuide,
    isOsmActiveNow,
    osmSnapshot,
    activeTerrain,
    terrainOriginShiftM,
    activeFacingAzimuth,
  ]);

  const tryDeleteEnvDecorAtPointer = (
    e: React.PointerEvent<HTMLCanvasElement>,
    target: 'overview' | 'finder'
  ): boolean => {
    const engine = engineRef.current;
    if (!engine || engine.envDecorGroup.children.length === 0) return false;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;

    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1
    );
    engine.envDecorGroup.updateMatrixWorld(true);
    const camera =
      target === 'overview' ? engine.overviewCamera : engine.shotCamera;
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(ndc, camera);
    const hits = raycaster.intersectObjects(engine.envDecorGroup.children, true);
    const hitWithId = hits.find(
      (h) => typeof h.object.userData?.envDecorId === 'string'
    );
    if (!hitWithId) return false;

    const hitId = hitWithId.object.userData.envDecorId as string;
    const prevRemoved = activeEnvDecor?.removedItemIds || [];
    if (prevRemoved.includes(hitId)) return false;

    handleUpdateEnvDecor({
      ...activeEnvDecor,
      removedItemIds: [...prevRemoved, hitId],
    });
    return true;
  };

  const getCanvasNdc = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1
    );
  };

  const hitTestScenePropAtPointer = (
    e: React.PointerEvent<HTMLCanvasElement>,
    target: 'overview' | 'finder'
  ): string | null => {
    const engine = engineRef.current;
    if (!engine || engine.customPropsGroup.children.length === 0) return null;
    const ndc = getCanvasNdc(e);
    if (!ndc) return null;
    engine.customPropsGroup.updateMatrixWorld(true);
    const camera =
      target === 'overview' ? engine.overviewCamera : engine.shotCamera;
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(ndc, camera);
    const hits = raycaster.intersectObjects(
      engine.customPropsGroup.children,
      true
    );
    const hitWithId = hits.find(
      (h) => typeof h.object.userData?.scenePropId === 'string'
    );
    return hitWithId ? (hitWithId.object.userData.scenePropId as string) : null;
  };

  const intersectHorizontalPlaneAtPointer = (
    e: React.PointerEvent<HTMLCanvasElement>,
    planeY: number
  ): THREE.Vector3 | null => {
    const engine = engineRef.current;
    if (!engine) return null;
    const ndc = getCanvasNdc(e);
    if (!ndc) return null;
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(ndc, engine.overviewCamera);
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -planeY);
    const hit = new THREE.Vector3();
    return raycaster.ray.intersectPlane(plane, hit) ? hit : null;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    overviewPointerDownPosRef.current = { x: e.clientX, y: e.clientY };
    overviewPointersRef.current.set(e.pointerId, {
      x: e.clientX,
      y: e.clientY,
    });
    if (overviewPointersRef.current.size === 2) {
      propDragRef.current = null;
      const pts = Array.from(overviewPointersRef.current.values());
      overviewPinchDistRef.current = Math.hypot(
        pts[0].x - pts[1].x,
        pts[0].y - pts[1].y
      );
      overviewPrevMidRef.current = {
        x: (pts[0].x + pts[1].x) / 2,
        y: (pts[0].y + pts[1].y) / 2,
      };
      overviewPrevAngleRef.current = Math.atan2(
        pts[1].y - pts[0].y,
        pts[1].x - pts[0].x
      );
      orbitStateRef.current.isDragging = false;
    } else {
      // CGスタジオ内（削除モードOFF・左ボタン・Shiftなし）でオブジェクトを掴んだら選択＋ドラッグ移動を開始
      if (
        isCgStudioOpen &&
        !isEnvDeleteMode &&
        e.button === 0 &&
        !e.shiftKey &&
        onUpdateSceneProps
      ) {
        const hitPropId = hitTestScenePropAtPointer(e, 'overview');
        if (hitPropId) {
          const item = effectiveScenePropsRef.current.find(
            (p) => p.id === hitPropId
          );
          if (item) {
            const groundY = getWorldGroundY(
              item.x,
              item.z,
              renderParamsRef.current
            );
            const hitPt = intersectHorizontalPlaneAtPointer(e, groundY);
            if (hitPt) {
              setSelectedPropId(hitPropId);
              propDragRef.current = {
                propId: hitPropId,
                offsetX: item.x - hitPt.x,
                offsetZ: item.z - hitPt.z,
                planeY: groundY,
                curX: item.x,
                curZ: item.z,
                moved: false,
              };
              orbitStateRef.current.isDragging = false;
              e.currentTarget.setPointerCapture(e.pointerId);
              return;
            }
          }
        }
      }

      orbitStateRef.current.isDragging = true;
      orbitStateRef.current.dragMode =
        e.button === 2 || e.shiftKey ? 'pan' : 'orbit';
      orbitStateRef.current.lastX = e.clientX;
      orbitStateRef.current.lastY = e.clientY;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (overviewPointersRef.current.has(e.pointerId)) {
      overviewPointersRef.current.set(e.pointerId, {
        x: e.clientX,
        y: e.clientY,
      });
    }

    // 選択中オブジェクトの直接ドラッグ移動（60fpsで即反映）
    const drag = propDragRef.current;
    if (drag && overviewPointersRef.current.size === 1) {
      const hitPt = intersectHorizontalPlaneAtPointer(e, drag.planeY);
      const engine = engineRef.current;
      const item = effectiveScenePropsRef.current.find(
        (p) => p.id === drag.propId
      );
      if (hitPt && engine && item) {
        const limit = isBuildingPropId(item.propId) ? 60 : 45;
        const nx = Number(
          THREE.MathUtils.clamp(hitPt.x + drag.offsetX, -limit, limit).toFixed(1)
        );
        const nz = Number(
          THREE.MathUtils.clamp(hitPt.z + drag.offsetZ, -limit, limit).toFixed(1)
        );
        if (Math.hypot(nx - drag.curX, nz - drag.curZ) > 0.05) {
          drag.moved = true;
        }
        drag.curX = nx;
        drag.curZ = nz;
        const groundY = getWorldGroundY(nx, nz, renderParamsRef.current);
        const obj = engine.customPropsGroup.getObjectByName(drag.propId);
        if (obj) {
          obj.position.set(nx, item.y + groundY, nz);
          const walkAnim = obj.userData.personWalkAnim as
            | { baseX: number; baseY: number; baseZ: number }
            | undefined;
          if (walkAnim) {
            walkAnim.baseX = nx;
            walkAnim.baseY = item.y;
            walkAnim.baseZ = nz;
          }
        }
        engine.selectionRingMesh.position.set(nx, groundY + 0.08, nz);
        engine.selectionRingMesh.visible = true;
        engine.renderFrame(0, false);
      }
      return;
    }

    // タッチ2本指操作（パン＋ピンチズーム＋ひねり回転）
    if (overviewPointersRef.current.size === 2) {
      const pts = Array.from(overviewPointersRef.current.values());
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      const mid = {
        x: (pts[0].x + pts[1].x) / 2,
        y: (pts[0].y + pts[1].y) / 2,
      };
      const angle = Math.atan2(pts[1].y - pts[0].y, pts[1].x - pts[0].x);
      if (overviewPrevMidRef.current) {
        panOverviewByPixels(
          -(mid.x - overviewPrevMidRef.current.x),
          mid.y - overviewPrevMidRef.current.y
        );
      }
      if (overviewPinchDistRef.current && dist > 8) {
        const scale = overviewPinchDistRef.current / dist;
        orbitStateRef.current.radius = THREE.MathUtils.clamp(
          orbitStateRef.current.radius * scale,
          2.5,
          95
        );
        setIsOverviewMoved(true);
      }
      if (overviewPrevAngleRef.current !== null) {
        let dAngle = angle - overviewPrevAngleRef.current;
        if (dAngle > Math.PI) dAngle -= Math.PI * 2;
        if (dAngle < -Math.PI) dAngle += Math.PI * 2;
        if (Math.abs(dAngle) > 0.001) {
          orbitStateRef.current.theta += dAngle;
          setIsOverviewMoved(true);
        }
      }
      overviewPinchDistRef.current = dist;
      overviewPrevMidRef.current = mid;
      overviewPrevAngleRef.current = angle;
      return;
    }

    if (!orbitStateRef.current.isDragging) return;
    const dx = e.clientX - orbitStateRef.current.lastX;
    const dy = e.clientY - orbitStateRef.current.lastY;
    orbitStateRef.current.lastX = e.clientX;
    orbitStateRef.current.lastY = e.clientY;

    if (orbitStateRef.current.dragMode === 'pan') {
      panOverviewByPixels(-dx, dy);
      return;
    }

    orbitStateRef.current.theta -= dx * 0.008;
    orbitStateRef.current.phi = Math.max(
      0.15,
      Math.min(1.48, orbitStateRef.current.phi - dy * 0.006)
    );
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    overviewPointersRef.current.delete(e.pointerId);
    if (overviewPointersRef.current.size < 2) {
      overviewPinchDistRef.current = null;
      overviewPrevMidRef.current = null;
      overviewPrevAngleRef.current = null;
    }
    if (overviewPointersRef.current.size === 0) {
      orbitStateRef.current.isDragging = false;
    }

    const drag = propDragRef.current;
    if (drag) {
      propDragRef.current = null;
      if (drag.moved && onUpdateSceneProps) {
        const nextList = effectiveScenePropsRef.current.map((p) =>
          p.id === drag.propId ? { ...p, x: drag.curX, z: drag.curZ } : p
        );
        onUpdateSceneProps(shot.id, nextList);
      }
      overviewPointerDownPosRef.current = null;
      return;
    }

    const downPos = overviewPointerDownPosRef.current;
    overviewPointerDownPosRef.current = null;
    if (
      downPos &&
      isCgStudioOpen &&
      Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) < 6
    ) {
      if (isEnvDeleteMode) {
        tryDeleteEnvDecorAtPointer(e, 'overview');
      } else if (onUpdateSceneProps) {
        const hitPropId = hitTestScenePropAtPointer(e, 'overview');
        if (!hitPropId) {
          setSelectedPropId(null);
        }
      }
    }
  };

  const handleResetOverviewPosition = () => {
    orbitStateRef.current.theta = 0.62;
    orbitStateRef.current.phi = 1.05;
    orbitStateRef.current.radius = 6.6;
    orbitStateRef.current.targetX = 0;
    orbitStateRef.current.targetZ = 0;
    setIsOverviewMoved(false);
  };

  const handleResetView = () => {
    handleResetOverviewPosition();
    progressRef.current = 0;
    setProgress(0);
  };

  const handleToggleVirtualCam = async () => {
    if (isVirtualCamActiveRef.current) {
      isVirtualCamActiveRef.current = false;
      setIsVirtualCamActive(false);
      gyroStatusRef.current = 'idle';
      setGyroStatus('idle');
      gyroZeroYawRadRef.current = null;
      gyroLatestQuatRef.current = null;
      virtualCamRef.current.gyroQuat = null;
      finderPointersRef.current.clear();
      finderPinchStartDistRef.current = null;
      vcamMoveInputRef.current = { x: 0, y: 0, height: 0 };
      joystickPointerIdRef.current = null;
      setJoystickKnob({ x: 0, y: 0 });
      setVcamHeightOffset(0);
      return;
    }

    let nextGyroStatus: GyroStatus = 'fallback';
    const DevOrient =
      typeof window !== 'undefined'
        ? (window.DeviceOrientationEvent as unknown as
            | {
                requestPermission?: () => Promise<'granted' | 'denied' | string>;
              }
            | undefined)
        : undefined;

    if (DevOrient && typeof DevOrient.requestPermission === 'function') {
      try {
        const permission = await DevOrient.requestPermission();
        nextGyroStatus = permission === 'granted' ? 'active' : 'denied';
      } catch {
        nextGyroStatus = 'denied';
      }
    }

    const initFocal =
      cameraAdjustRef.current?.focalLengthMm ??
      getDefaultFocalMm(shot.focalLength || '35mm');
    virtualCamRef.current = createDefaultVirtualCameraState(initFocal, 1.0);
    gyroZeroYawRadRef.current = null;
    gyroLatestQuatRef.current = null;
    finderPointersRef.current.clear();
    finderPinchStartDistRef.current = null;
    vcamMoveInputRef.current = { x: 0, y: 0, height: 0 };
    joystickPointerIdRef.current = null;
    setJoystickKnob({ x: 0, y: 0 });
    setVcamHeightOffset(0);
    setVcamFocalMm(initFocal);
    setVcamDistScale(1.0);
    setVcamSavedNotice(false);
    gyroStatusRef.current = nextGyroStatus;
    setGyroStatus(nextGyroStatus);
    isVirtualCamActiveRef.current = true;
    setIsVirtualCamActive(true);
  };

  const handleResetVirtualCamCenter = () => {
    const latest = gyroLatestQuatRef.current;
    const nextZeroYaw = latest ? extractHorizontalYawRad(latest) : null;
    gyroZeroYawRadRef.current = nextZeroYaw;
    virtualCamRef.current.yawRad = 0;
    virtualCamRef.current.pitchRad = 0;
    virtualCamRef.current.rollRad = 0;
    virtualCamRef.current.gyroQuat =
      latest && nextZeroYaw !== null
        ? calibrateGyroQuaternion(nextZeroYaw, latest)
        : null;
  };

  const handleResetVirtualCamPosition = () => {
    virtualCamRef.current.moveOffsetX = 0;
    virtualCamRef.current.moveOffsetY = 0;
    virtualCamRef.current.moveOffsetZ = 0;
    virtualCamRef.current.distanceScale = 1.0;
    vcamMoveInputRef.current = { x: 0, y: 0, height: 0 };
    joystickPointerIdRef.current = null;
    setJoystickKnob({ x: 0, y: 0 });
    setVcamDistScale(1.0);
    setVcamHeightOffset(0);
  };

  const JOYSTICK_MAX_RADIUS = 26;

  const updateJoystickFromClient = (clientX: number, clientY: number) => {
    const dx = clientX - joystickCenterRef.current.x;
    const dy = clientY - joystickCenterRef.current.y;
    const dist = Math.hypot(dx, dy);
    const ratio = dist > JOYSTICK_MAX_RADIUS ? JOYSTICK_MAX_RADIUS / dist : 1;
    const clampedX = dx * ratio;
    const clampedY = dy * ratio;
    setJoystickKnob({ x: clampedX, y: clampedY });
    vcamMoveInputRef.current.x = clampedX / JOYSTICK_MAX_RADIUS;
    vcamMoveInputRef.current.y = -clampedY / JOYSTICK_MAX_RADIUS;
  };

  const handleJoystickPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const rect = e.currentTarget.getBoundingClientRect();
    joystickCenterRef.current = {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
    };
    joystickPointerIdRef.current = e.pointerId;
    updateJoystickFromClient(e.clientX, e.clientY);
  };

  const handleJoystickPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (joystickPointerIdRef.current !== e.pointerId) return;
    updateJoystickFromClient(e.clientX, e.clientY);
  };

  const handleJoystickPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (joystickPointerIdRef.current !== e.pointerId) return;
    joystickPointerIdRef.current = null;
    setJoystickKnob({ x: 0, y: 0 });
    vcamMoveInputRef.current.x = 0;
    vcamMoveInputRef.current.y = 0;
  };

  const handleChangeVcamFocal = (mm: number) => {
    const clamped = Math.round(
      THREE.MathUtils.clamp(mm, VIRTUAL_CAM_MIN_FOCAL_MM, VIRTUAL_CAM_MAX_FOCAL_MM)
    );
    virtualCamRef.current.focalLengthMm = clamped;
    setVcamFocalMm(clamped);
  };

  const handleChangeVcamDistance = (scale: number) => {
    const clamped = THREE.MathUtils.clamp(
      scale,
      VIRTUAL_CAM_MIN_DIST_SCALE,
      VIRTUAL_CAM_MAX_DIST_SCALE
    );
    virtualCamRef.current.distanceScale = clamped;
    setVcamDistScale(clamped);
  };

  const handleSaveVirtualCamPose = () => {
    if (!onUpdateCameraAdjust) return;
    const rawSaved = virtualCameraToAdjustment(
      virtualCamRef.current,
      cameraAdjustRef.current,
      getDefaultFocalMm(shot.focalLength || '35mm')
    );
    const cleaned = Object.keys(rawSaved).length > 0 ? rawSaved : undefined;
    cameraAdjustRef.current = cleaned;
    setLocalAdjust(cleaned);
    onUpdateCameraAdjust(shot.id, cleaned);

    // 保存後の二重適用を防ぐため相対ズレをゼロリセット
    const nextState = createDefaultVirtualCameraState(
      virtualCamRef.current.focalLengthMm,
      1.0
    );
    const latest = gyroLatestQuatRef.current;
    const nextZeroYaw = latest ? extractHorizontalYawRad(latest) : null;
    gyroZeroYawRadRef.current = nextZeroYaw;
    nextState.gyroQuat =
      latest && nextZeroYaw !== null
        ? calibrateGyroQuaternion(nextZeroYaw, latest)
        : null;
    virtualCamRef.current = nextState;
    vcamMoveInputRef.current = { x: 0, y: 0, height: 0 };
    joystickPointerIdRef.current = null;
    setJoystickKnob({ x: 0, y: 0 });
    setVcamHeightOffset(0);
    setVcamDistScale(1.0);
    setVcamSavedNotice(true);
    window.setTimeout(() => setVcamSavedNotice(false), 2000);
  };

  const handleFinderPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isVirtualCamActiveRef.current) {
      if (isCgStudioOpen) {
        finderTapDownPosRef.current = { x: e.clientX, y: e.clientY };
      }
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    finderPointersRef.current.set(e.pointerId, {
      x: e.clientX,
      y: e.clientY,
    });
    if (finderPointersRef.current.size === 2) {
      const pts = Array.from(finderPointersRef.current.values());
      finderPinchStartDistRef.current = Math.hypot(
        pts[0].x - pts[1].x,
        pts[0].y - pts[1].y
      );
      finderPinchStartFocalRef.current = virtualCamRef.current.focalLengthMm;
    }
  };

  const handleFinderPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isVirtualCamActiveRef.current) return;
    const prev = finderPointersRef.current.get(e.pointerId);
    if (!prev) return;
    const dx = e.clientX - prev.x;
    const dy = e.clientY - prev.y;
    finderPointersRef.current.set(e.pointerId, {
      x: e.clientX,
      y: e.clientY,
    });

    if (
      finderPointersRef.current.size === 2 &&
      finderPinchStartDistRef.current !== null
    ) {
      const pts = Array.from(finderPointersRef.current.values());
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      const scale = dist / Math.max(12, finderPinchStartDistRef.current);
      handleChangeVcamFocal(finderPinchStartFocalRef.current * scale);
      return;
    }

    if (
      finderPointersRef.current.size === 1 &&
      gyroStatusRef.current !== 'active'
    ) {
      virtualCamRef.current.yawRad = THREE.MathUtils.clamp(
        virtualCamRef.current.yawRad + dx * 0.006,
        -Math.PI,
        Math.PI
      );
      virtualCamRef.current.pitchRad = THREE.MathUtils.clamp(
        virtualCamRef.current.pitchRad - dy * 0.005,
        -Math.PI * 0.4,
        Math.PI * 0.4
      );
    }
  };

  const handleFinderPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isVirtualCamActiveRef.current) {
      const downPos = finderTapDownPosRef.current;
      finderTapDownPosRef.current = null;
      if (
        downPos &&
        isCgStudioOpen &&
        Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) < 6
      ) {
        if (isEnvDeleteMode) {
          tryDeleteEnvDecorAtPointer(e, 'finder');
        } else if (onUpdateSceneProps) {
          const hitPropId = hitTestScenePropAtPointer(e, 'finder');
          setSelectedPropId(hitPropId);
        }
      }
      return;
    }
    finderPointersRef.current.delete(e.pointerId);
    if (finderPointersRef.current.size < 2) {
      finderPinchStartDistRef.current = null;
    }
  };

  const defaultFocalMm = getDefaultFocalMm(shot.focalLength || '35mm');
  const activeDist = localAdjust?.distanceScale ?? 1.0;
  const activeHeight = localAdjust?.heightOffset ?? 0;
  const activeAzimuth = localAdjust?.azimuthOffsetDeg ?? 0;
  const activeTilt = localAdjust?.tiltOffset ?? 0;
  const activeFocalMm = localAdjust?.focalLengthMm ?? defaultFocalMm;
  const activeRoll = localAdjust?.rollOffsetDeg ?? 0;

  const hasCustomAdjust = Boolean(
    localAdjust && Object.keys(localAdjust).length > 0
  );
  const hasAdvancedStageCustom = Boolean(
    hasCustomAdjust ||
      backdropOverride !== 'auto' ||
      typeof activeFacingAzimuth === 'number' ||
      activePathStyle !== 'straight' ||
      activeForegroundFraming !== 'none'
  );

  const updateAdjustField = <K extends keyof CameraAdjustment>(
    key: K,
    val: CameraAdjustment[K]
  ) => {
    const next: CameraAdjustment = {
      ...(cameraAdjustRef.current || {}),
      [key]: val,
    };
    if (next.focalLengthMm === defaultFocalMm) delete next.focalLengthMm;
    if (next.distanceScale !== undefined && Math.abs(next.distanceScale - 1.0) < 0.005) {
      delete next.distanceScale;
    }
    if (next.heightOffset !== undefined && Math.abs(next.heightOffset) < 0.005) {
      delete next.heightOffset;
    }
    if (next.azimuthOffsetDeg !== undefined && Math.abs(next.azimuthOffsetDeg) < 1) {
      delete next.azimuthOffsetDeg;
    }
    if (next.tiltOffset !== undefined && Math.abs(next.tiltOffset) < 0.005) {
      delete next.tiltOffset;
    }
    if (next.rollOffsetDeg !== undefined && Math.abs(next.rollOffsetDeg) < 0.5) {
      delete next.rollOffsetDeg;
    }
    const cleaned = Object.keys(next).length > 0 ? next : undefined;
    cameraAdjustRef.current = cleaned;
    setLocalAdjust(cleaned);
    onUpdateCameraAdjust?.(shot.id, cleaned);
  };

  const handleResetAdjust = () => {
    cameraAdjustRef.current = undefined;
    setLocalAdjust(undefined);
    onUpdateCameraAdjust?.(shot.id, undefined);
  };

  const containerClass = isExpandedFullscreen
    ? 'fixed inset-0 z-50 bg-white dark:bg-[#121316] flex flex-col p-4 md:p-6 overflow-y-auto'
    : 'bg-white/55 dark:bg-white/[0.06] backdrop-blur-xl border border-slate-900/[0.11] dark:border-white/[0.12] ring-1 ring-inset ring-white/75 dark:ring-0 rounded-2xl overflow-hidden shadow-lg shadow-slate-900/8 dark:shadow-black/30';

  const hasSceneSetCustomization =
    (shot.sceneProps?.length ?? 0) > 0 || Boolean(shot.actorPose);

  return (
    <div className={containerClass}>
      {/* ミニマル・2行固定ヘッダー（カット名による折り返しズレを防止） */}
      <div className="px-4 py-2.5 border-b border-slate-900/[0.09] dark:border-white/[0.10] space-y-2">
        <div className="flex items-center justify-between gap-2 min-h-[26px]">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <Camera className="w-4 h-4 text-amber-500 shrink-0" />
            <span
              className="text-xs sm:text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate"
              title={shot.shortTitle}
            >
              {shot.shortTitle}
            </span>
            <span className="text-[11px] px-2 py-0.5 rounded-md bg-slate-900/[0.06] dark:bg-white/[0.10] border border-slate-900/[0.12] dark:border-white/[0.12] text-zinc-800 dark:text-zinc-100 font-medium shrink-0">
              {cameraWork.shortName}
            </span>
          </div>

          {allowEditing && onClose && !isExpandedFullscreen && (
            <button
              type="button"
              onClick={onClose}
              className="px-2 py-1 rounded-lg text-xs text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-black/5 dark:hover:bg-white/12 transition shrink-0"
              title="3Dプレビューを閉じる"
            >
              ✕
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            className="inline-flex items-center bg-slate-900/[0.06] dark:bg-white/[0.08] p-0.5 rounded-lg border border-slate-900/[0.12] dark:border-white/[0.14] shrink-0"
            role="group"
            aria-label="時間帯"
          >
            <button
              type="button"
              onClick={() => handleSelectTimeOfDay(undefined)}
              title={
                shot.spotTime
                  ? `タビトモ時刻(${shot.spotTime})から自動判定`
                  : 'スポットや場所タグから自動判定'
              }
              className={`px-2 py-0.5 rounded-md text-[11px] font-medium transition ${
                selectedTimeMode === undefined
                  ? 'bg-white/95 dark:bg-white/[0.18] text-zinc-900 dark:text-amber-300 shadow-xs ring-1 ring-slate-900/[0.10] dark:ring-0'
                  : 'text-zinc-700 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white'
              }`}
            >
              自動
            </button>
            {TIME_OF_DAY_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => handleSelectTimeOfDay(opt.value)}
                className={`px-2 py-0.5 rounded-md text-[11px] font-medium transition ${
                  selectedTimeMode === opt.value
                    ? 'bg-white/95 dark:bg-white/[0.18] text-zinc-900 dark:text-amber-300 shadow-xs ring-1 ring-slate-900/[0.10] dark:ring-0'
                    : 'text-zinc-700 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {allowEditing && (
            <button
              type="button"
              onClick={() => setIsScoutModalOpen(true)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition shrink-0 ${
                typeof shot.spotLat === 'number' &&
                typeof shot.spotLng === 'number'
                  ? 'bg-emerald-600 text-white shadow-sm hover:bg-emerald-500'
                  : 'bg-white/65 dark:bg-white/[0.09] border border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-slate-900/[0.26] shadow-xs'
              }`}
              title="Googleマップと360°ストリートビューで立ち位置と方角を決める"
            >
              <MapPin className="w-3.5 h-3.5" />
              ロケハンマップ
              {typeof shot.spotLat === 'number' &&
                typeof shot.spotLng === 'number' && (
                  <span className="w-1.5 h-1.5 rounded-full bg-white" />
                )}
            </button>
          )}

          <button
            type="button"
            onClick={handleToggleVirtualCam}
            aria-pressed={isVirtualCamActive}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition shrink-0 ${
              isVirtualCamActive
                ? 'bg-amber-500 text-zinc-950 shadow-sm hover:bg-amber-400'
                : 'bg-white/65 dark:bg-white/[0.09] border border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-slate-900/[0.26] shadow-xs'
            }`}
          >
            <Smartphone className="w-3.5 h-3.5" />
            {isPracticeMode && !isVirtualCamActive
              ? 'バーチャルカメラで操作'
              : 'バーチャルカメラ'}
          </button>

          {isPracticeMode && (
            <button
              type="button"
              onClick={() => setShowRuleOfThirdsGrid((v) => !v)}
              aria-pressed={showRuleOfThirdsGrid}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition shrink-0 ${
                showRuleOfThirdsGrid
                  ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900'
                  : 'bg-white/65 dark:bg-white/[0.09] border border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-slate-900/[0.26] shadow-xs'
              }`}
            >
              <Grid3x3 className="w-3.5 h-3.5" />
              三分割
            </button>
          )}

          {isPracticeMode && (
            <button
              type="button"
              onClick={() => setShowOverviewInPractice((v) => !v)}
              aria-pressed={showOverviewInPractice}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition shrink-0 ${
                showOverviewInPractice
                  ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900'
                  : 'bg-white/65 dark:bg-white/[0.09] border border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-slate-900/[0.26] shadow-xs'
              }`}
            >
              <Box className="w-3.5 h-3.5" />
              俯瞰ステージ
            </button>
          )}

          {allowEditing && (onUpdateActorPose || onUpdateSceneProps) && (
            <button
              type="button"
              onClick={() => setIsCgStudioOpen((v) => !v)}
              aria-pressed={isCgStudioOpen}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition shrink-0 ${
                isCgStudioOpen
                  ? 'bg-zinc-900 dark:bg-amber-500 text-white dark:text-zinc-950 font-semibold shadow-sm'
                  : 'bg-white/65 dark:bg-white/[0.09] border border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-slate-900/[0.26] shadow-xs'
              }`}
            >
              <Boxes className="w-3.5 h-3.5" />
              {isCgStudioOpen ? 'スタジオを閉じる' : 'CGスタジオ'}
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  hasSceneSetCustomization ? 'bg-amber-500' : 'bg-transparent'
                }`}
              />
            </button>
          )}

          {allowEditing && (
            <button
              type="button"
              onClick={() => setShowAdjustPanel((v) => !v)}
              aria-pressed={showAdjustPanel}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition shrink-0 ${
                showAdjustPanel
                  ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900'
                  : 'bg-white/65 dark:bg-white/[0.09] border border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-slate-900/[0.26] shadow-xs'
              }`}
              title="背景・方角・道・手前・三分割・カメラ位置の調整"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              詳細設定
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  hasAdvancedStageCustom ? 'bg-amber-500' : 'bg-transparent'
                }`}
              />
            </button>
          )}

          {allowEditing && (
            <button
              type="button"
              onClick={() => setShowAiExportPanel((v) => !v)}
              aria-pressed={showAiExportPanel}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition shrink-0 ${
                showAiExportPanel
                  ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 shadow-sm'
                  : 'bg-white/65 dark:bg-white/[0.09] border border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-slate-900/[0.26] shadow-xs'
              }`}
            >
              <Download className="w-3.5 h-3.5" />
              AI書き出し
            </button>
          )}

          {!isCgStudioOpen && (
            <button
              type="button"
              onClick={() => setIsCompanionFullscreen((v) => !v)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium bg-white/65 dark:bg-white/[0.09] border border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-slate-900/[0.26] shadow-xs transition shrink-0 sm:ml-auto"
            >
              {isCompanionFullscreen ? (
                <>
                  <Minimize2 className="w-3.5 h-3.5" /> 戻る
                </>
              ) : isPracticeMode ? (
                <>
                  <Maximize2 className="w-3.5 h-3.5" /> 全画面
                </>
              ) : (
                <>
                  <Users className="w-3.5 h-3.5" /> 同行者に見せる
                </>
              )}
            </button>
          )}
        </div>

        {(isOsmMapMode || osmLoading || osmWarning || osmError) && allowEditing && (
            <div className="pt-1.5 border-t border-zinc-100 dark:border-zinc-800/80 flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="flex items-center gap-2 min-w-0">
                {osmLoading && (
                  <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 tabular-nums">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    OSM建物3Dを読み込み中...（{osmElapsedSec}秒・混雑時は最大45秒ほどお待ちください）
                  </span>
                )}
                {!osmLoading && isOsmMapMode && osmSnapshot && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-zinc-600 dark:text-zinc-300 tabular-nums">
                      実地図3D表示中：{osmSnapshot.displayName}（建物 {osmSnapshot.buildings.length}棟・道 {osmSnapshot.roads.length}本）© OpenStreetMap
                    </span>
                    {osmSnapshot.terrain && (
                      <button
                        type="button"
                        aria-pressed={isTerrainEnabled}
                        onClick={() => setIsTerrainEnabled((v) => !v)}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-medium tabular-nums transition ${
                          isTerrainEnabled
                            ? 'bg-emerald-600 text-white border-emerald-600'
                            : 'bg-white/65 dark:bg-white/[0.09] border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-slate-900/[0.26] shadow-xs'
                        }`}
                      >
                        地形の起伏: {isTerrainEnabled ? 'ON' : 'OFF'}（高低差 {terrainSpanM.toFixed(1)}m）
                      </button>
                    )}
                    <button
                      type="button"
                      aria-pressed={showGroundMapGuide}
                      onClick={() => setShowGroundMapGuide((v) => !v)}
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-medium transition ${
                        showGroundMapGuide
                          ? 'bg-sky-600 text-white border-sky-600'
                          : 'bg-white/65 dark:bg-white/[0.09] border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-slate-900/[0.26] shadow-xs'
                      }`}
                    >
                      {groundGuideLoading
                        ? '地図ガイド読込中...'
                        : showGroundMapGuide
                          ? `地面に地図ガイド: ON${groundGuideSource === 'gsi-pale' ? '（国土地理院）' : ''}`
                          : '地面に地図ガイド: OFF'}
                    </button>
                  </div>
                )}
                {!osmLoading && osmWarning && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-amber-700 dark:text-amber-300">
                      {osmWarning}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const targetQuery =
                          shot.spotName || osmQueryInput || projectTitle || '';
                        const targetLatLng =
                          typeof shot.spotLat === 'number' &&
                          typeof shot.spotLng === 'number'
                            ? { lat: shot.spotLat, lng: shot.spotLng }
                            : undefined;
                        void handleLoadOsmMap(targetQuery, targetLatLng);
                      }}
                      className="px-2 py-0.5 rounded-md border border-amber-500/60 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/50 font-medium shrink-0 transition"
                    >
                      再試行
                    </button>
                  </div>
                )}
                {!osmLoading && osmError && (
                  <span className="text-rose-600 dark:text-rose-400">
                    {osmError}
                  </span>
                )}
              </div>
              {isOsmMapMode && (
                <button
                  type="button"
                  onClick={() => {
                    setIsOsmMapMode(false);
                    setOsmWarning(null);
                    setOsmError(null);
                  }}
                  className="text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 underline shrink-0"
                >
                  通常背景に戻す
                </button>
              )}
            </div>
          )}
      </div>

      {/* 2視点メインエリア（CGスタジオ時は左に大きな3Dビュー、右に配置・ポーズパネル） */}
      <div
        className={`bg-slate-900/[0.04] dark:bg-black/25 p-3 ${
          isCgStudioOpen
            ? 'flex-1 flex flex-col lg:flex-row gap-3 min-h-0'
            : ''
        }`}
      >
        <div
          className={`grid grid-cols-1 lg:grid-cols-12 gap-3 ${
            isCgStudioOpen
              ? 'flex-1 min-w-0 items-stretch'
              : isCompanionFullscreen
                ? 'flex-1 items-stretch'
                : ''
          }`}
        >
          <div
            className={
              isPracticeMode && !showOverviewInPractice
                ? 'hidden'
                : `${
                    isPracticeMode || isVirtualCamActive
                      ? 'lg:col-span-4 order-last lg:order-first'
                      : 'lg:col-span-7'
                  } relative rounded-lg overflow-hidden bg-slate-200 dark:bg-[#242c3b] border border-slate-300 dark:border-slate-700/80 flex flex-col`
            }
          >
            <div className="absolute top-2.5 left-2.5 z-10 pointer-events-none">
              <span className="px-2 py-0.5 rounded text-[11px] font-medium bg-white/85 dark:bg-slate-900/75 backdrop-blur-sm text-slate-700 dark:text-slate-100 border border-slate-300/80 dark:border-white/15">
                俯瞰ステージ · {LOCATION_BACKDROP_LABELS[backdrop]}
                {!showPerson ? '（人物なし）' : ''}
              </span>
            </div>
            {isCgStudioOpen && isEnvDeleteMode && (
              <div className="absolute top-2.5 right-2.5 z-10 pointer-events-none">
                <span className="px-2 py-0.5 rounded text-[11px] font-medium bg-rose-600/90 text-white border border-rose-400/50 shadow-sm">
                  削除モード：タップで1本削除
                </span>
              </div>
            )}

            <canvas
              ref={overviewCanvasRef}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              onContextMenu={(e) => e.preventDefault()}
              className={`w-full touch-none ${
                isCgStudioOpen && isEnvDeleteMode
                  ? 'cursor-crosshair'
                  : 'cursor-grab active:cursor-grabbing'
              } ${
                isExpandedFullscreen
                  ? 'h-[360px] md:h-[460px]'
                  : 'h-[210px] sm:h-[235px]'
              }`}
            />

            <div className="absolute bottom-2 left-2.5 z-10 pointer-events-none">
              <span className="px-1.5 py-0.5 rounded text-[10px] bg-white/75 dark:bg-slate-900/65 backdrop-blur-sm text-slate-600 dark:text-slate-300 border border-slate-300/60 dark:border-white/10">
                {isCgStudioOpen && selectedPropId
                  ? '選択中: ドラッグで移動 / ←→ 回転 / ↑↓ サイズ'
                  : 'ドラッグ・Alt+2本指: 回転 / 2本指: 移動'}
              </span>
            </div>

            <div
              className="absolute bottom-2 right-2.5 z-10"
              onPointerDown={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                onClick={handleResetOverviewPosition}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium backdrop-blur-sm border shadow-sm transition ${
                  isOverviewMoved
                    ? 'bg-zinc-900/90 dark:bg-amber-500 text-white dark:text-zinc-950 border-zinc-900 dark:border-amber-400'
                    : 'bg-white/80 dark:bg-slate-900/70 text-slate-700 dark:text-slate-200 border-slate-300/80 dark:border-white/15 hover:bg-white dark:hover:bg-slate-800'
                }`}
              >
                <RotateCcw className="w-3 h-3" />
                元の場所に戻る
              </button>
            </div>
          </div>

          <div
            className={`${
              isPracticeMode
                ? showOverviewInPractice
                  ? 'lg:col-span-8'
                  : 'lg:col-span-12'
                : isVirtualCamActive
                  ? 'lg:col-span-8 order-first lg:order-last'
                  : 'lg:col-span-5'
            } relative rounded-lg overflow-hidden bg-white/50 dark:bg-white/[0.05] border border-slate-900/[0.12] dark:border-white/[0.12] flex flex-col items-center justify-center p-2.5`}
          >
            <div className="w-full h-6 flex items-center justify-between mb-1.5 px-0.5 gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-800 dark:text-zinc-200 min-w-0 truncate">
                <Eye className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                <span className="truncate">
                  {focalLabel || `${shot.focalLength} / ${shot.shotSize}`}
                </span>
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                {(isBackgroundFocus || shot.cameraWorkId === 'rack-focus') && (
                  <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-800 dark:text-amber-300 border border-amber-500/40 text-[10px] font-medium whitespace-nowrap">
                    {shot.cameraWorkId === 'rack-focus'
                      ? 'ピント送り: 手前→奥'
                      : 'ピント: 背景'}
                  </span>
                )}
                <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-zinc-400 shrink-0">
                  {shot.durationSec}s
                </span>
              </div>
            </div>

            <div className="w-full flex-1 flex items-center justify-center bg-slate-900/[0.06] dark:bg-black/30 rounded border border-slate-900/[0.10] dark:border-white/[0.10] p-1.5">
              <div
                className={
                  aspectRatio === '16:9'
                    ? `${
                        isPracticeMode
                          ? isExpandedFullscreen
                            ? 'max-w-[960px]'
                            : 'max-w-[780px]'
                          : isVirtualCamActive
                            ? isExpandedFullscreen
                              ? 'max-w-[820px]'
                              : 'max-w-[680px]'
                            : isExpandedFullscreen
                              ? 'max-w-[560px]'
                              : 'max-w-[346px]'
                      } w-full aspect-video mx-auto relative rounded overflow-hidden border ${
                        isVirtualCamActive ? 'border-amber-500 ring-1 ring-amber-400/50' : 'border-amber-500/50'
                      }`
                    : `${
                        isPracticeMode
                          ? isExpandedFullscreen
                            ? 'h-[68vh] min-h-[400px] max-h-[680px]'
                            : 'h-[52vh] min-h-[360px] max-h-[560px]'
                          : isVirtualCamActive
                            ? isExpandedFullscreen
                              ? 'h-[56vh] min-h-[380px] max-h-[580px]'
                              : 'h-[380px] sm:h-[440px]'
                            : isExpandedFullscreen
                              ? 'h-[320px]'
                              : 'h-[195px]'
                      } aspect-[9/16] mx-auto relative rounded overflow-hidden border ${
                        isVirtualCamActive ? 'border-amber-500 ring-1 ring-amber-400/50' : 'border-amber-500/50'
                      }`
                }
              >
              <canvas
                ref={finderCanvasRef}
                onPointerDown={handleFinderPointerDown}
                onPointerMove={handleFinderPointerMove}
                onPointerUp={handleFinderPointerUp}
                onPointerCancel={handleFinderPointerUp}
                className={`w-full h-full block ${
                  isVirtualCamActive
                    ? 'touch-none cursor-move'
                    : isCgStudioOpen && isEnvDeleteMode
                      ? 'cursor-crosshair'
                      : ''
                }`}
              />
              {showRuleOfThirdsGrid && (
                <div className="absolute inset-0 pointer-events-none z-10">
                  <div className="absolute inset-y-0 left-1/3 w-px bg-white/35" />
                  <div className="absolute inset-y-0 left-2/3 w-px bg-white/35" />
                  <div className="absolute inset-x-0 top-1/3 h-px bg-white/35" />
                  <div className="absolute inset-x-0 top-2/3 h-px bg-white/35" />
                </div>
              )}

              {isVirtualCamActive && (
                <>
                  {/* 左下：親指移動ジョイスティック */}
                  <div
                    onPointerDown={handleJoystickPointerDown}
                    onPointerMove={handleJoystickPointerMove}
                    onPointerUp={handleJoystickPointerUp}
                    onPointerCancel={handleJoystickPointerUp}
                    title="ドラッグでカメラを前後左右に移動（PCはWASD）"
                    className="absolute bottom-3 left-3 z-20 w-[84px] h-[84px] rounded-full bg-black/35 backdrop-blur-sm border border-white/35 flex items-center justify-center touch-none select-none cursor-grab active:cursor-grabbing"
                  >
                    <div className="w-2 h-2 rounded-full bg-white/30 pointer-events-none" />
                    <div
                      style={{
                        transform: `translate(${joystickKnob.x}px, ${joystickKnob.y}px)`,
                      }}
                      className="absolute w-9 h-9 rounded-full bg-amber-400/90 border-2 border-white shadow-md pointer-events-none"
                    />
                  </div>

                  {/* 右下：カメラ高さ上下ボタン */}
                  <div
                    onPointerDown={(e) => e.stopPropagation()}
                    className="absolute bottom-3 right-3 z-20 flex flex-col items-center gap-1 select-none"
                  >
                    <button
                      type="button"
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        e.currentTarget.setPointerCapture(e.pointerId);
                        vcamMoveInputRef.current.height = 1;
                      }}
                      onPointerUp={(e) => {
                        e.stopPropagation();
                        vcamMoveInputRef.current.height = 0;
                      }}
                      onPointerCancel={(e) => {
                        e.stopPropagation();
                        vcamMoveInputRef.current.height = 0;
                      }}
                      aria-label="カメラを高くする"
                      className="w-9 h-8 rounded-lg bg-black/50 backdrop-blur-sm border border-white/30 text-white hover:bg-black/70 active:bg-amber-500 active:text-zinc-950 flex items-center justify-center touch-none transition"
                    >
                      <ChevronUp className="w-4 h-4" />
                    </button>
                    <span className="px-1.5 py-0.5 rounded bg-black/55 text-[10px] font-mono tabular-nums text-white pointer-events-none">
                      {vcamHeightOffset >= 0
                        ? `+${vcamHeightOffset.toFixed(1)}`
                        : vcamHeightOffset.toFixed(1)}
                      m
                    </span>
                    <button
                      type="button"
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        e.currentTarget.setPointerCapture(e.pointerId);
                        vcamMoveInputRef.current.height = -1;
                      }}
                      onPointerUp={(e) => {
                        e.stopPropagation();
                        vcamMoveInputRef.current.height = 0;
                      }}
                      onPointerCancel={(e) => {
                        e.stopPropagation();
                        vcamMoveInputRef.current.height = 0;
                      }}
                      aria-label="カメラを低くする"
                      className="w-9 h-8 rounded-lg bg-black/50 backdrop-blur-sm border border-white/30 text-white hover:bg-black/70 active:bg-amber-500 active:text-zinc-950 flex items-center justify-center touch-none transition"
                    >
                      <ChevronDown className="w-4 h-4" />
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
        </div>

        {isCgStudioOpen && (onUpdateActorPose || onUpdateSceneProps) && (
          <CgStudioInspector
            shotId={shot.id}
            shotShortTitle={shot.shortTitle}
            shotText={shot.text}
            shotSpotName={shot.spotName}
            locationTags={locationTags}
            actorPose={shot.actorPose}
            sceneProps={shot.sceneProps}
            autoSceneProps={autoSceneProps}
            isUsingAutoSceneProps={shot.sceneProps === undefined}
            envDecor={activeEnvDecor}
            envDecorCount={envDecorItems.length}
            isEnvDeleteMode={isEnvDeleteMode}
            onToggleEnvDeleteMode={() => setIsEnvDeleteMode((v) => !v)}
            onUpdateEnvDecor={handleUpdateEnvDecor}
            isOsmActive={isOsmActiveNow}
            showGroundMapGuide={showGroundMapGuide}
            groundGuideLoading={groundGuideLoading}
            groundGuideSource={groundGuideSource}
            onToggleGroundMapGuide={() => setShowGroundMapGuide((v) => !v)}
            selectedPropId={selectedPropId}
            onSelectPropId={setSelectedPropId}
            showPerson={showPerson}
            onUpdateActorPose={(id, pose) => onUpdateActorPose?.(id, pose)}
            onUpdateSceneProps={(id, props) => onUpdateSceneProps?.(id, props)}
            onApplyAiScene={
              onApplyAiScene
                ? (id, config) => {
                    setBackdropOverrideState({
                      shotId: id,
                      value: config.backdrop || 'auto',
                    });
                    onApplyAiScene(id, config);
                  }
                : undefined
            }
          />
        )}
      </div>

      {/* AI動画生成向け書き出しパネル（クリーン3D動画・開始フレームPNG・Veo/Flow用プロンプト） */}
      {allowEditing && showAiExportPanel && (
        <div className="px-4 py-3 border-t border-slate-900/[0.09] dark:border-white/[0.10] bg-white/45 dark:bg-white/[0.04] space-y-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                Gemini (Veo) / Google Flow 向け AI書き出し
              </span>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                補助線なしのクリーンな3D映像や開始フレームPNGと指示文をセットで渡せます
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={isExternalPlaying}
                onClick={handleRecordCleanCutVideo}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium transition disabled:opacity-45 disabled:cursor-not-allowed ${
                  isRecordingVideo
                    ? 'bg-rose-600 text-white hover:bg-rose-500'
                    : 'bg-zinc-900 dark:bg-amber-500 text-white dark:text-zinc-950 hover:opacity-90'
                }`}
              >
                <Film className="w-3.5 h-3.5" />
                {isRecordingVideo
                  ? `録画中 ${recordCountdownSec.toFixed(1)}s（クリックで停止）`
                  : `3D動画を保存 (${Math.max(1.5, shot.durationSec || 3).toFixed(1)}s)`}
              </button>
              <button
                type="button"
                onClick={handleDownloadCleanFramePng}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg font-medium bg-white/65 dark:bg-white/[0.09] border border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-slate-900/[0.26] shadow-xs transition"
              >
                <ImageIcon className="w-3.5 h-3.5" />
                開始フレームPNGを保存
              </button>
              <button
                type="button"
                onClick={handleCopyAiPrompt}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg font-medium border transition ${
                  aiPromptCopied
                    ? 'bg-emerald-600 border-emerald-600 text-white'
                    : 'bg-white/65 dark:bg-white/[0.09] border-black/[0.08] dark:border-white/[0.15] text-zinc-700 dark:text-zinc-100 hover:bg-white/90 dark:hover:bg-white/[0.16]'
                }`}
              >
                {aiPromptCopied ? (
                  <Check className="w-3.5 h-3.5" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                {aiPromptCopied ? 'コピーしました' : 'AI用プロンプトをコピー'}
              </button>
              {onExportTrimmedAudioWav && (
                <button
                  type="button"
                  disabled={!hasAudio || isExportingAudioWav}
                  onClick={onExportTrimmedAudioWav}
                  title={
                    hasAudio
                      ? '編集ソフトでそのまま合わせられる切り取り区間WAV音源を保存します'
                      : '音源ファイルを読み込むと切り取りWAVを保存できます'
                  }
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg font-medium bg-white/65 dark:bg-white/[0.09] border border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-slate-900/[0.26] shadow-xs disabled:opacity-45 disabled:cursor-not-allowed transition"
                >
                  <Download className="w-3.5 h-3.5 text-amber-500" />
                  {isExportingAudioWav
                    ? '音源書き出し中...'
                    : '切り取り音源を保存 (.wav)'}
                </button>
              )}
            </div>
          </div>

          {aiExportError && (
            <p className="text-[11px] text-rose-600 dark:text-rose-400">
              {aiExportError}
            </p>
          )}

          <pre className="p-2.5 rounded-lg bg-white/60 dark:bg-white/[0.07] border border-slate-900/[0.12] dark:border-white/[0.14] text-[11px] text-zinc-700 dark:text-zinc-300 whitespace-pre-wrap leading-relaxed max-h-36 overflow-y-auto font-sans">
            {aiVideoPromptText}
          </pre>
        </div>
      )}

      {/* バーチャルカメラ操作バー（スマホの傾き / ファインダードラッグ + ズーム） */}
      {isVirtualCamActive && (
        <div className="px-4 py-2.5 border-t border-amber-200 dark:border-amber-500/30 bg-amber-50/70 dark:bg-amber-950/20 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs">
              <span
                className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full font-medium ${
                  gyroStatus === 'active'
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30'
                    : 'bg-zinc-900/10 dark:bg-zinc-100/10 text-zinc-700 dark:text-zinc-200 border border-zinc-300 dark:border-zinc-700'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    gyroStatus === 'active'
                      ? 'bg-emerald-500 animate-pulse'
                      : 'bg-amber-500'
                  }`}
                />
                {gyroStatus === 'active' ? 'ジャイロ連動中' : 'ドラッグ操作'}
              </span>
              <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                {gyroStatus === 'active'
                  ? '傾けて向き · 左下スティックで移動 · ▲▼で高さ'
                  : 'ドラッグで向き · 左下スティック / WASD・QEで移動'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={handleResetVirtualCamCenter}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium bg-white/65 dark:bg-white/[0.09] border border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-slate-900/[0.26] shadow-xs transition"
              >
                <Crosshair className="w-3.5 h-3.5" />
                正面リセット
              </button>
              <button
                type="button"
                onClick={handleResetVirtualCamPosition}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium bg-white/65 dark:bg-white/[0.09] border border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-slate-900/[0.26] shadow-xs transition"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                位置リセット
              </button>

          {allowEditing && onUpdateCameraAdjust && (
                <button
                  type="button"
                  onClick={handleSaveVirtualCamPose}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium transition ${
                    vcamSavedNotice
                      ? 'bg-emerald-600 text-white'
                      : 'bg-zinc-900 dark:bg-amber-500 text-white dark:text-zinc-950 hover:opacity-90'
                  }`}
                >
                  <Check className="w-3.5 h-3.5" />
                  {vcamSavedNotice ? '保存しました' : 'この構図を保存'}
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
            <div className="flex items-center gap-1">
              {VIRTUAL_CAM_FOCAL_PRESETS.map((mm) => (
                <button
                  key={mm}
                  type="button"
                  onClick={() => handleChangeVcamFocal(mm)}
                  className={`px-2 py-0.5 rounded text-[11px] font-mono transition ${
                    vcamFocalMm === mm
                      ? 'bg-zinc-900 dark:bg-amber-500 text-white dark:text-zinc-950 font-semibold'
                      : 'bg-white/65 dark:bg-white/[0.09] text-zinc-800 dark:text-zinc-100 border border-slate-900/[0.15] dark:border-white/[0.15] hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-slate-900/[0.26] shadow-xs'
                  }`}
                >
                  {mm}mm
                </button>
              ))}
            </div>

            <label className="flex items-center gap-2 min-w-[160px] flex-1">
              <span className="text-zinc-600 dark:text-zinc-300 shrink-0">
                ズーム
              </span>
              <input
                type="range"
                min={VIRTUAL_CAM_MIN_FOCAL_MM}
                max={VIRTUAL_CAM_MAX_FOCAL_MM}
                step={1}
                value={vcamFocalMm}
                onChange={(e) => handleChangeVcamFocal(Number(e.target.value))}
                className="w-full accent-amber-500 h-1.5"
              />
              <span className="font-mono text-[11px] text-zinc-900 dark:text-zinc-100 w-10 text-right tabular-nums">
                {vcamFocalMm}mm
              </span>
            </label>

            <label className="flex items-center gap-2 min-w-[150px] flex-1">
              <span className="text-zinc-600 dark:text-zinc-300 shrink-0">
                距離
              </span>
              <input
                type="range"
                min={VIRTUAL_CAM_MIN_DIST_SCALE}
                max={VIRTUAL_CAM_MAX_DIST_SCALE}
                step={0.05}
                value={vcamDistScale}
                onChange={(e) =>
                  handleChangeVcamDistance(Number(e.target.value))
                }
                className="w-full accent-amber-500 h-1.5"
              />
              <span className="font-mono text-[11px] text-zinc-900 dark:text-zinc-100 w-10 text-right tabular-nums">
                {vcamDistScale.toFixed(2)}x
              </span>
            </label>
          </div>
        </div>
      )}

      {/* 折りたたみ式：舞台・方角・ガイド ＆ カメラ位置・画角のスライダー微調整パネル */}
      {allowEditing && showAdjustPanel && (
        <div className="px-4 py-3 border-t border-slate-900/[0.09] dark:border-white/[0.10] bg-white/45 dark:bg-white/[0.04] space-y-3">
          {/* 舞台・方角・ガイド設定行（上部ツールバーから統合） */}
          <div className="flex flex-wrap items-center gap-2 pb-2.5 border-b border-zinc-200/80 dark:border-zinc-800">
            <select
              value={backdropOverride}
              onChange={(e) => {
                const nextVal = e.target.value as LocationBackdropType | 'auto';
                setBackdropOverrideState({
                  shotId: shot.id,
                  value: nextVal,
                });
                onUpdateStageStyle?.(shot.id, {
                  backdropOverride: nextVal === 'auto' ? undefined : nextVal,
                });
              }}
              aria-label="3D背景シーン"
              className="w-[176px] truncate bg-white/65 dark:bg-white/[0.09] border border-slate-900/[0.15] dark:border-white/[0.15] hover:bg-white/95 dark:hover:bg-white/[0.16] rounded-lg px-2 py-1 text-xs font-medium text-zinc-800 dark:text-zinc-100 dark:[&>option]:bg-zinc-900 dark:[&>option]:text-zinc-100 shadow-xs shrink-0"
            >
              <option value="auto">
                背景: 自動 ({LOCATION_BACKDROP_LABELS[autoBackdrop]})
              </option>
              {(
                Object.keys(LOCATION_BACKDROP_LABELS) as LocationBackdropType[]
              ).map((key) => (
                <option key={key} value={key}>
                  {LOCATION_BACKDROP_LABELS[key]}
                </option>
              ))}
            </select>

            <label className="inline-flex items-center gap-1 bg-white/65 dark:bg-white/[0.09] border border-slate-900/[0.15] dark:border-white/[0.15] hover:bg-white/95 dark:hover:bg-white/[0.16] rounded-lg px-2 py-1 text-xs font-medium text-zinc-800 dark:text-zinc-100 shadow-xs shrink-0">
              <Compass className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              <select
                value={
                  typeof activeFacingAzimuth === 'number'
                    ? String(activeFacingAzimuth)
                    : 'auto'
                }
                onChange={(e) =>
                  handleSelectFacingAzimuth(
                    e.target.value === 'auto' ? undefined : Number(e.target.value)
                  )
                }
                aria-label="現場の撮影方角"
                className="bg-transparent focus:outline-none text-xs font-medium text-zinc-800 dark:text-zinc-100 dark:[&>option]:bg-zinc-900 dark:[&>option]:text-zinc-100"
              >
                <option value="auto">方角: 自動（狙い優先）</option>
                {typeof activeFacingAzimuth === 'number' &&
                  !COMPASS_DIRECTIONS.some(
                    (d) => d.deg === Math.round(activeFacingAzimuth)
                  ) && (
                    <option value={activeFacingAzimuth}>
                      {azimuthDegToCardinal(activeFacingAzimuth)} ({Math.round(activeFacingAzimuth)}°)
                    </option>
                  )}
                {COMPASS_DIRECTIONS.map((dir) => (
                  <option key={dir.deg} value={dir.deg}>
                    {dir.label}向きに撮る
                  </option>
                ))}
              </select>
            </label>

            {stageType !== 'table' && !isOsmActiveNow && (
              <>
                <div
                  className="inline-flex items-center bg-slate-900/[0.06] dark:bg-white/[0.08] p-0.5 rounded-lg border border-slate-900/[0.12] dark:border-white/[0.14] shrink-0"
                  role="group"
                  aria-label="道の形・地形"
                >
                  <span className="px-1.5 text-[10px] font-medium text-zinc-600 dark:text-zinc-300">
                    道
                  </span>
                  {STAGE_PATH_STYLE_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => handleSelectPathStyle(opt.value)}
                      className={`px-2 py-0.5 rounded-md text-[11px] font-medium transition ${
                        activePathStyle === opt.value
                          ? 'bg-white/95 dark:bg-white/[0.18] text-zinc-900 dark:text-amber-300 shadow-xs ring-1 ring-slate-900/[0.10] dark:ring-0'
                          : 'text-zinc-600 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <div
                  className="inline-flex items-center bg-slate-900/[0.06] dark:bg-white/[0.08] p-0.5 rounded-lg border border-slate-900/[0.12] dark:border-white/[0.14] shrink-0"
                  role="group"
                  aria-label="手前の構図仕掛け"
                >
                  <span className="px-1.5 text-[10px] font-medium text-zinc-600 dark:text-zinc-300">
                    手前
                  </span>
                  {FOREGROUND_FRAMING_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => handleSelectForegroundFraming(opt.value)}
                      className={`px-2 py-0.5 rounded-md text-[11px] font-medium transition ${
                        activeForegroundFraming === opt.value
                          ? 'bg-white/95 dark:bg-white/[0.18] text-zinc-900 dark:text-amber-300 shadow-xs ring-1 ring-slate-900/[0.10] dark:ring-0'
                          : 'text-zinc-600 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </>
            )}

            <button
              type="button"
              onClick={() => setShowRuleOfThirdsGrid((v) => !v)}
              aria-pressed={showRuleOfThirdsGrid}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border transition shrink-0 ${
                showRuleOfThirdsGrid
                  ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 border-zinc-900 dark:border-zinc-100'
                  : 'bg-white/65 dark:bg-white/[0.09] text-zinc-800 dark:text-zinc-100 border-slate-900/[0.15] dark:border-white/[0.15] hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-slate-900/[0.26] shadow-xs'
              }`}
            >
              <Grid3x3 className="w-3.5 h-3.5" />
              三分割線
            </button>
          </div>

          {onUpdateCameraAdjust && (
          <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-5 gap-y-2.5 text-xs">
            <label className="space-y-1">
              <div className="flex items-center justify-between text-zinc-600 dark:text-zinc-300">
                <span>距離</span>
                <span className="font-mono text-[11px] text-zinc-900 dark:text-zinc-100">
                  {activeDist.toFixed(2)}x
                </span>
              </div>
              <input
                type="range"
                min={0.5}
                max={1.8}
                step={0.05}
                value={activeDist}
                onChange={(e) =>
                  updateAdjustField('distanceScale', Number(e.target.value))
                }
                className="w-full accent-amber-500 h-1.5"
              />
            </label>

            <label className="space-y-1">
              <div className="flex items-center justify-between text-zinc-600 dark:text-zinc-300">
                <span>高さ</span>
                <span className="font-mono text-[11px] text-zinc-900 dark:text-zinc-100">
                  {activeHeight >= 0 ? `+${activeHeight.toFixed(2)}` : activeHeight.toFixed(2)}m
                </span>
              </div>
              <input
                type="range"
                min={-0.9}
                max={1.5}
                step={0.05}
                value={activeHeight}
                onChange={(e) =>
                  updateAdjustField('heightOffset', Number(e.target.value))
                }
                className="w-full accent-amber-500 h-1.5"
              />
            </label>

            <label className="space-y-1">
              <div className="flex items-center justify-between text-zinc-600 dark:text-zinc-300">
                <span>回り込み角度</span>
                <span className="font-mono text-[11px] text-zinc-900 dark:text-zinc-100">
                  {activeAzimuth >= 0 ? `+${activeAzimuth}` : activeAzimuth}°
                </span>
              </div>
              <input
                type="range"
                min={-180}
                max={180}
                step={5}
                value={activeAzimuth}
                onChange={(e) =>
                  updateAdjustField('azimuthOffsetDeg', Number(e.target.value))
                }
                className="w-full accent-amber-500 h-1.5"
              />
            </label>

            <label className="space-y-1">
              <div className="flex items-center justify-between text-zinc-600 dark:text-zinc-300">
                <span>上下の向き</span>
                <span className="font-mono text-[11px] text-zinc-900 dark:text-zinc-100">
                  {activeTilt >= 0 ? `+${activeTilt.toFixed(2)}` : activeTilt.toFixed(2)}m
                </span>
              </div>
              <input
                type="range"
                min={-1.2}
                max={1.5}
                step={0.05}
                value={activeTilt}
                onChange={(e) =>
                  updateAdjustField('tiltOffset', Number(e.target.value))
                }
                className="w-full accent-amber-500 h-1.5"
              />
            </label>

            <label className="space-y-1">
              <div className="flex items-center justify-between text-zinc-600 dark:text-zinc-300">
                <span>画角（焦点距離）</span>
                <span className="font-mono text-[11px] text-zinc-900 dark:text-zinc-100">
                  {activeFocalMm}mm
                </span>
              </div>
              <input
                type="range"
                min={14}
                max={105}
                step={1}
                value={activeFocalMm}
                onChange={(e) =>
                  updateAdjustField('focalLengthMm', Number(e.target.value))
                }
                className="w-full accent-amber-500 h-1.5"
              />
            </label>

            <label className="space-y-1">
              <div className="flex items-center justify-between text-zinc-600 dark:text-zinc-300">
                <span>傾き（ダッチ）</span>
                <span className="font-mono text-[11px] text-zinc-900 dark:text-zinc-100">
                  {activeRoll >= 0 ? `+${activeRoll}` : activeRoll}°
                </span>
              </div>
              <input
                type="range"
                min={-25}
                max={25}
                step={1}
                value={activeRoll}
                onChange={(e) =>
                  updateAdjustField('rollOffsetDeg', Number(e.target.value))
                }
                className="w-full accent-amber-500 h-1.5"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <button
              type="button"
              onClick={handleResetAdjust}
              disabled={!hasCustomAdjust}
              className="px-2.5 py-1 rounded-lg text-xs border border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-40 transition"
            >
              初期値に戻す
            </button>

            {onSaveAsCustomTemplate && !showSaveForm && (
              <button
                type="button"
                onClick={() => setShowSaveForm(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-medium bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 hover:opacity-90 transition"
              >
                <BookmarkPlus className="w-3.5 h-3.5" />
                マイ構図として保存
              </button>
            )}
          </div>

          {onSaveAsCustomTemplate && showSaveForm && (
            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-zinc-200 dark:border-zinc-800">
              <input
                type="text"
                value={saveTitle}
                onChange={(e) => setSaveTitle(e.target.value)}
                placeholder="マイ構図の名前（例: 教会ローアングル斜め）"
                className="flex-1 min-w-[180px] px-2.5 py-1.5 rounded-lg text-xs bg-white/60 dark:bg-white/[0.07] border border-slate-900/[0.12] dark:border-white/[0.14] text-zinc-900 dark:text-zinc-100"
              />
              <input
                type="text"
                value={saveSourceNote}
                onChange={(e) => setSaveSourceNote(e.target.value)}
                placeholder="メモ / 参考MV名（任意）"
                className="w-44 px-2.5 py-1.5 rounded-lg text-xs bg-white/60 dark:bg-white/[0.07] border border-slate-900/[0.12] dark:border-white/[0.14] text-zinc-900 dark:text-zinc-100"
              />
              <button
                type="button"
                onClick={() => {
                  onSaveAsCustomTemplate(
                    { ...shot, cameraAdjust: cameraAdjustRef.current },
                    saveTitle.trim() || shot.shortTitle,
                    saveSourceNote.trim()
                  );
                  setShowSaveForm(false);
                }}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-500 text-zinc-950 hover:bg-amber-400 transition"
              >
                保存
              </button>
              <button
                type="button"
                onClick={() => setShowSaveForm(false)}
                className="px-2 py-1.5 rounded-lg text-xs text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"
              >
                キャンセル
              </button>
            </div>
          )}
          </>
          )}
        </div>
      )}

      {/* 下部コントロール（再生コントロール + 撮り方カンペ1行固定） */}
      <div className="px-4 py-2.5 border-t border-zinc-200 dark:border-zinc-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 sm:gap-3">
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={isExternalPlaying}
            onClick={() => setIsPlaying((p) => !p)}
            title={
              isExternalPlaying
                ? 'タイムライン再生中は操作できません'
                : 'このクリップ内を再生 / 一時停止'
            }
            className="inline-flex items-center justify-center gap-1 min-w-[96px] px-2.5 py-1 rounded-lg text-xs font-medium bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed transition"
          >
            {!isExternalPlaying && isPlaying ? (
              <Pause className="w-3 h-3" />
            ) : (
              <Play className="w-3 h-3" />
            )}
            {!isExternalPlaying && isPlaying ? '一時停止' : 'クリップ再生'}
          </button>

          <button
            type="button"
            disabled={isExternalPlaying}
            onClick={() => setSpeedMultiplier((s) => (s === 1 ? 0.5 : 1))}
            className="px-2 py-1 rounded-lg text-xs font-mono tabular-nums bg-white/65 dark:bg-white/[0.09] border border-slate-900/[0.15] dark:border-white/[0.15] text-zinc-800 dark:text-zinc-100 hover:bg-white/95 dark:hover:bg-white/[0.16] hover:border-slate-900/[0.26] shadow-xs disabled:opacity-40 disabled:cursor-not-allowed transition"
          >
            {speedMultiplier === 1 ? '1.0x' : '0.5x'}
          </button>

          <button
            type="button"
            onClick={handleResetView}
            className="p-1.5 rounded-lg text-zinc-500 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/12 transition"
            title="視点リセット"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>

          <div className="w-16 h-1 bg-black/10 dark:bg-white/15 rounded-full overflow-hidden">
            <div
              className="h-full bg-amber-500"
              style={{ width: `${Math.round(progress * 100)}%` }}
            />
          </div>
        </div>

        <p
          className="text-xs text-zinc-600 dark:text-zinc-300 truncate min-w-0 sm:flex-1 sm:text-right"
          title={`${cameraWork.companionTip}${
            cameraWork.easing ? ` — ${cameraWork.easing}` : ''
          }`}
        >
          <span className="font-semibold text-zinc-900 dark:text-zinc-100 mr-1.5">
            撮り方:
          </span>
          {cameraWork.companionTip}
          {cameraWork.easing ? (
            <span className="text-zinc-400 dark:text-zinc-500">
              {' '}
              — {cameraWork.easing}
            </span>
          ) : null}
        </p>
      </div>

      {/* 太陽位置・現場方角アドバイス */}
      <div
        className={`px-3 sm:px-4 py-2 border-t flex items-start gap-2 text-[11px] leading-relaxed ${
          solarHint.isMismatch
            ? 'bg-amber-50/90 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800/60 text-amber-900 dark:text-amber-200'
            : 'bg-white/40 dark:bg-white/[0.04] border-slate-900/[0.09] dark:border-white/[0.10] text-zinc-700 dark:text-zinc-300'
        }`}
      >
        <Sun
          className={`w-3.5 h-3.5 mt-0.5 shrink-0 ${
            solarHint.isMismatch ? 'text-amber-600 dark:text-amber-400' : 'text-amber-500'
          }`}
        />
        <div className="min-w-0 flex-1 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-0.5 sm:gap-3">
          <span className="font-medium text-zinc-800 dark:text-zinc-100 tabular-nums">
            {solarHint.summary}
          </span>
          <span className="text-zinc-600 dark:text-zinc-300">
            {solarHint.advice}
          </span>
        </div>
      </div>

      <LocationScoutModal
        isOpen={isScoutModalOpen}
        initialQuery={shot.spotName || projectTitle || ''}
        initialLat={activeSolarLat}
        initialLng={activeSolarLng}
        initialHeadingDeg={
          typeof activeFacingAzimuth === 'number'
            ? activeFacingAzimuth
            : Math.round(solarHint.solar.azimuthDeg)
        }
        focalLength={shot.focalLength}
        customFocalMm={localAdjust?.focalLengthMm}
        dateStr={effectiveDateStr}
        timeStr={effectiveSolarTime}
        lightingNote={shot.lightingNote}
        shotTitle={shot.shortTitle}
        onClose={() => setIsScoutModalOpen(false)}
        onApply={({ lat, lng, headingDeg, areaLabel, loadOsmBuildings }) => {
          setIsScoutModalOpen(false);
          setResolvedMapCoords({
            lat,
            lng,
            displayName: areaLabel,
            source: 'explicit',
          });
          setLocalFacingState({ shotId: shot.id, value: headingDeg });
          onUpdateFacingAzimuth?.(shot.id, headingDeg);
          onUpdateStageStyle?.(shot.id, {
            spotName: areaLabel,
            spotLat: lat,
            spotLng: lng,
            facingAzimuthDeg: headingDeg,
          });
          if (loadOsmBuildings) {
            void handleLoadOsmMap(areaLabel, { lat, lng });
          } else {
            setIsOsmMapMode(false);
            setOsmWarning(null);
            setOsmError(null);
          }
        }}
      />
    </div>
  );
};
