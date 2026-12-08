import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  BookmarkPlus,
  Box,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Crosshair,
  Eye,
  Grid3x3,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Smartphone,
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
  AspectRatio,
  CameraAdjustment,
  PersonCountMode,
  PlannedShot,
  StageSceneType,
  TimeOfDay,
} from '../types';
import {
  LOCATION_BACKDROP_LABELS,
  LocationBackdropType,
  MannequinRig,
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
  aspectRatio: AspectRatio;
  subject?: string;
  projectPersonCount?: PersonCountMode;
  locationTags?: string[];
  timeOfDay?: TimeOfDay;
  onChangeTimeOfDay?: (t: TimeOfDay) => void;
  theme?: 'light' | 'dark';
  /** 'studio' は構成編集向け、'practice' は練習タブ向けの大型ファインダー専念モード */
  mode?: 'studio' | 'practice';
  /** タイムライン全体の再生中に渡される、現在のカット内の進行度 (0.0〜1.0) */
  externalProgress?: number | null;
  isExternalPlaying?: boolean;
  onUpdateCameraAdjust?: (shotId: string, adjust: CameraAdjustment | undefined) => void;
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
  cameraAdjust?: CameraAdjustment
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
    case 'whip-pan': {
      // 前半は落ち着いて構え、終盤35%で素早く横パン転換する（意図的な高速転換のため速度制限対象外）
      const whipT = p < 0.65 ? 0 : Math.pow((p - 0.65) / 0.35, 3);
      lookAt.addScaledVector(rightUnit, whipT * Math.max(2.2, visibleWidth * 1.8));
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
  aspectRatio,
  subject,
  projectPersonCount,
  locationTags,
  timeOfDay,
  onChangeTimeOfDay,
  theme = 'light',
  mode = 'studio',
  externalProgress = null,
  isExternalPlaying = false,
  onUpdateCameraAdjust,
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
  const [showAdjustPanel, setShowAdjustPanel] = useState(false);
  const [showRuleOfThirdsGrid, setShowRuleOfThirdsGrid] = useState(
    () => mode === 'practice'
  );
  const [showOverviewInPractice, setShowOverviewInPractice] = useState(false);
  const [showSaveForm, setShowSaveForm] = useState(false);
  const [saveTitle, setSaveTitle] = useState('');
  const [saveSourceNote, setSaveSourceNote] = useState('');
  const [localAdjust, setLocalAdjust] = useState<CameraAdjustment | undefined>(
    shot.cameraAdjust
  );
  const [backdropOverrideState, setBackdropOverrideState] = useState<{
    shotId: string;
    value: LocationBackdropType | 'auto';
  } | null>(null);
  const backdropOverride: LocationBackdropType | 'auto' =
    backdropOverrideState?.shotId === shot.id
      ? backdropOverrideState.value
      : 'auto';
  const [localTimeOfDay, setLocalTimeOfDay] = useState<TimeOfDay>(() =>
    resolveTimeOfDay(timeOfDay, locationTags)
  );
  const [progress, setProgress] = useState(0);
  const [focalLabel, setFocalLabel] = useState('');

  const activeTimeOfDay: TimeOfDay = onChangeTimeOfDay
    ? resolveTimeOfDay(timeOfDay, locationTags)
    : localTimeOfDay;
  const handleSelectTimeOfDay = (t: TimeOfDay) => {
    setLocalTimeOfDay(t);
    onChangeTimeOfDay?.(t);
  };

  const cameraWork = getCameraWorkById(shot.cameraWorkId);
  const shotBackdropCue = {
    shortTitle: shot.shortTitle,
    text: shot.text,
    orientation: shot.orientation,
    section: shot.section,
    cameraWorkId: shot.cameraWorkId,
    shotSize: shot.shotSize,
  };
  const autoBackdrop = resolveLocationBackdrop(
    locationTags,
    stageType,
    shotBackdropCue
  );
  const backdrop =
    backdropOverride === 'auto' ? autoBackdrop : backdropOverride;
  const useNightSky =
    backdrop === 'night-city' || activeTimeOfDay === 'night';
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
    isDragging: false,
    lastX: 0,
    lastY: 0,
  });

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

  useEffect(() => {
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
  }, [shot.id, shot.focalLength]);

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
    aspectRatio: AspectRatio;
    theme: 'light' | 'dark';
    palette: StudioPalette;
  }

  const renderParamsRef = useRef<RenderParams>({
    shot,
    stageType,
    showPerson,
    isTwoPerson,
    faceBackdrop,
    isBackgroundFocus,
    aspectRatio,
    theme,
    palette: STUDIO_PALETTES[theme],
  });
  renderParamsRef.current = {
    shot,
    stageType,
    showPerson,
    isTwoPerson,
    faceBackdrop,
    isBackgroundFocus,
    aspectRatio,
    theme,
    palette: STUDIO_PALETTES[theme],
  };

  interface StudioEngine {
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    floorMat: THREE.MeshStandardMaterial;
    hemiLight: THREE.HemisphereLight;
    keyLight: THREE.DirectionalLight;
    rimLight: THREE.DirectionalLight;
    stageGroup: THREE.Group;
    overlayGroup: THREE.Group;
    gridGroup: THREE.Group;
    cameraRigGroup: THREE.Group;
    startSphere: THREE.Mesh;
    endSphere: THREE.Mesh;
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

    const overviewCamera = new THREE.PerspectiveCamera(45, 16 / 10, 0.1, 60);
    const shotCamera = new THREE.PerspectiveCamera(
      38,
      initialParams.aspectRatio === '16:9' ? 16 / 9 : 9 / 16,
      0.1,
      50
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
          adj
        );
        pts.push(pose.camPos);
      }
      return pts;
    };

    const engine: StudioEngine = {
      renderer,
      scene,
      floorMat,
      hemiLight,
      keyLight,
      rimLight,
      stageGroup,
      overlayGroup,
      gridGroup,
      cameraRigGroup,
      startSphere,
      endSphere,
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
        cameraAdjustRef.current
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
      if (engine.mainHead) {
        engine.mainHead.rotation.y = pose.actorHeadYaw;
      }
      applyMannequinAnimation(
        engine.mainRig,
        pose.actorWalkZ,
        p,
        engine.isMovingShot
      );
      applyMannequinAnimation(
        engine.partnerRig,
        pose.actorWalkZ,
        p,
        engine.isMovingShot
      );
      if (engine.mainActor && curStageType !== 'table') {
        engine.mainActor.position.z =
          engine.baseActorZ + pose.actorWalkZ * actorForwardSign;
      }
      if (engine.partnerActor && curStageType !== 'table') {
        engine.partnerActor.position.z =
          engine.baseActorZ + pose.actorWalkZ * actorForwardSign;
      }

      if (virtualPose) {
        engine.shotCamera.position.copy(virtualPose.camPos);
        engine.shotCamera.quaternion.copy(virtualPose.quaternion);
        engine.shotCamera.fov = virtualPose.fov;
      } else {
        engine.shotCamera.position.copy(pose.camPos);
        engine.shotCamera.up.set(
          Math.sin(pose.rollRad),
          Math.cos(pose.rollRad),
          0
        );
        engine.shotCamera.lookAt(pose.lookAt);
        engine.shotCamera.fov = pose.fov;
      }
      engine.shotCamera.aspect =
        params.aspectRatio === '16:9' ? 16 / 9 : 9 / 16;
      engine.shotCamera.updateProjectionMatrix();

      engine.cameraRigGroup.position.copy(engine.shotCamera.position);
      engine.cameraRigGroup.quaternion.copy(engine.shotCamera.quaternion);

      const fWidth = finderCanvas.clientWidth || 320;
      const fHeight = finderCanvas.clientHeight || 180;
      if (finderCanvas.width !== fWidth || finderCanvas.height !== fHeight) {
        finderCanvas.width = fWidth;
        finderCanvas.height = fHeight;
      }

      const oWidth = overviewCanvas.clientWidth || 480;
      const oHeight = overviewCanvas.clientHeight || 260;

      if (engine.finderCtx) {
        const ctx = engine.finderCtx;
        engine.overlayGroup.visible = false;
        engine.renderer.setSize(fWidth, fHeight, false);
        engine.renderer.render(engine.scene, engine.shotCamera);

        ctx.clearRect(0, 0, fWidth, fHeight);
        ctx.drawImage(overviewCanvas, 0, 0, fWidth, fHeight);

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

      if (overviewCanvas.clientWidth > 0 && overviewCanvas.clientHeight > 0) {
        engine.renderer.setSize(oWidth, oHeight, false);
        engine.overlayGroup.visible = true;
        const orb = orbitStateRef.current;
        engine.overviewCamera.aspect = oWidth / Math.max(1, oHeight);
        engine.overviewCamera.updateProjectionMatrix();
        engine.overviewCamera.position.set(
          orb.radius * Math.sin(orb.phi) * Math.sin(orb.theta),
          orb.radius * Math.cos(orb.phi),
          orb.radius * Math.sin(orb.phi) * Math.cos(orb.theta)
        );
        engine.overviewCamera.lookAt(0, 1.1, 0);

        engine.renderer.render(engine.scene, engine.overviewCamera);
      }
    };

    engineRef.current = engine;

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
      cancelAnimationFrame(animFrameId);
      engineRef.current = null;
      disposeObject3D(stageGroup);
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

    const palette = STUDIO_PALETTES[theme];
    const lighting = getTimeOfDayLighting(activeTimeOfDay, theme);
    const nextSkyKey = `${theme}:${activeTimeOfDay}:${useNightSky ? 'night' : 'lit'}`;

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
      palette.fogDensity
    );

    engine.hemiLight.color.setHex(lighting.hemiSky);
    engine.hemiLight.groundColor.setHex(lighting.hemiGround);
    engine.hemiLight.intensity = lighting.hemiIntensity;

    engine.keyLight.color.setHex(lighting.keyColor);
    engine.keyLight.intensity = lighting.keyIntensity;
    engine.keyLight.position.set(
      lighting.keyPos[0],
      lighting.keyPos[1],
      lighting.keyPos[2]
    );

    engine.rimLight.color.setHex(lighting.rimColor);
    engine.rimLight.intensity = lighting.rimIntensity;

    if (engine.appliedTheme !== theme) {
      engine.appliedTheme = theme;
      const studioFloorTex = createProceduralSurfaceTexture('studio', theme);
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
      engine.cameraRigGroup.add(createCinemaCameraRig(palette, theme));

      (engine.startSphere.material as THREE.MeshBasicMaterial).color.setHex(
        palette.frustum
      );
      (engine.endSphere.material as THREE.MeshBasicMaterial).color.setHex(
        palette.pathLine
      );
    }

    engine.renderFrame(0, false);
  }, [theme, activeTimeOfDay, useNightSky]);

  // 3. カット・背景・構図変更時：既存エンジン上でステージのみ即時差し替えて同フレーム描画
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;

    const palette = STUDIO_PALETTES[theme];
    const forcedBackdrop =
      backdropOverride === 'auto' ? undefined : backdropOverride;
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
      activeTimeOfDay
    );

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
    subject,
    projectPersonCount,
    aspectRatio,
    stageType,
    locationTagsKey,
    backdropOverride,
    activeTimeOfDay,
    theme,
  ]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    orbitStateRef.current.isDragging = true;
    orbitStateRef.current.lastX = e.clientX;
    orbitStateRef.current.lastY = e.clientY;
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!orbitStateRef.current.isDragging) return;
    const dx = e.clientX - orbitStateRef.current.lastX;
    const dy = e.clientY - orbitStateRef.current.lastY;
    orbitStateRef.current.lastX = e.clientX;
    orbitStateRef.current.lastY = e.clientY;

    orbitStateRef.current.theta -= dx * 0.008;
    orbitStateRef.current.phi = Math.max(
      0.35,
      Math.min(1.48, orbitStateRef.current.phi - dy * 0.006)
    );
  };

  const handlePointerUp = () => {
    orbitStateRef.current.isDragging = false;
  };

  const handleResetView = () => {
    orbitStateRef.current.theta = 0.62;
    orbitStateRef.current.phi = 1.05;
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
    if (!isVirtualCamActiveRef.current) return;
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

  const containerClass = isCompanionFullscreen
    ? 'fixed inset-0 z-50 bg-white dark:bg-[#121316] flex flex-col p-4 md:p-6 overflow-y-auto'
    : 'bg-white dark:bg-[#1b1d22] border border-zinc-200 dark:border-zinc-800 rounded-xl overflow-hidden shadow-sm';

  return (
    <div className={containerClass}>
      {/* ミニマル・2行固定ヘッダー（カット名による折り返しズレを防止） */}
      <div className="px-4 py-2.5 border-b border-zinc-200 dark:border-zinc-800 space-y-2">
        <div className="flex items-center justify-between gap-2 min-h-[26px]">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <Camera className="w-4 h-4 text-amber-500 shrink-0" />
            <span
              className="text-xs sm:text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate"
              title={shot.shortTitle}
            >
              {shot.shortTitle}
            </span>
            <span className="text-[11px] px-2 py-0.5 rounded-md bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 font-medium shrink-0">
              {cameraWork.shortName}
            </span>
          </div>

          {allowEditing && onClose && !isCompanionFullscreen && (
            <button
              type="button"
              onClick={onClose}
              className="px-2 py-1 rounded-lg text-xs text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition shrink-0"
              title="3Dプレビューを閉じる"
            >
              ✕
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            className="inline-flex items-center bg-zinc-100 dark:bg-zinc-800 p-0.5 rounded-lg border border-zinc-200 dark:border-zinc-700 shrink-0"
            role="group"
            aria-label="時間帯"
          >
            {TIME_OF_DAY_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => handleSelectTimeOfDay(opt.value)}
                className={`px-2 py-0.5 rounded-md text-[11px] font-medium transition ${
                  activeTimeOfDay === opt.value
                    ? 'bg-white dark:bg-zinc-900 text-zinc-900 dark:text-amber-300 shadow-sm'
                    : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <select
            value={backdropOverride}
            onChange={(e) =>
              setBackdropOverrideState({
                shotId: shot.id,
                value: e.target.value as LocationBackdropType | 'auto',
              })
            }
            aria-label="3D背景シーン"
            className="w-[176px] truncate bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 rounded-lg px-2 py-1 text-xs font-medium text-zinc-700 dark:text-zinc-200 shrink-0"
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

          {allowEditing && onUpdateCameraAdjust && (
            <button
              type="button"
              onClick={() => setShowAdjustPanel((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition shrink-0 ${
                showAdjustPanel
                  ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900'
                  : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-200 dark:hover:bg-zinc-700'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              カメラ調整
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  hasCustomAdjust ? 'bg-amber-500' : 'bg-transparent'
                }`}
              />
            </button>
          )}

          <button
            type="button"
            onClick={handleToggleVirtualCam}
            aria-pressed={isVirtualCamActive}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition shrink-0 ${
              isVirtualCamActive
                ? 'bg-amber-500 text-zinc-950 shadow-sm hover:bg-amber-400'
                : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-200 dark:hover:bg-zinc-700'
            }`}
          >
            <Smartphone className="w-3.5 h-3.5" />
            {isPracticeMode && !isVirtualCamActive
              ? 'バーチャルカメラで操作'
              : 'バーチャルカメラ'}
          </button>

          <button
            type="button"
            onClick={() => setShowRuleOfThirdsGrid((v) => !v)}
            aria-pressed={showRuleOfThirdsGrid}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition shrink-0 ${
              showRuleOfThirdsGrid
                ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900'
                : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-200 dark:hover:bg-zinc-700'
            }`}
          >
            <Grid3x3 className="w-3.5 h-3.5" />
            三分割
          </button>

          {isPracticeMode && (
            <button
              type="button"
              onClick={() => setShowOverviewInPractice((v) => !v)}
              aria-pressed={showOverviewInPractice}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition shrink-0 ${
                showOverviewInPractice
                  ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900'
                  : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-200 dark:hover:bg-zinc-700'
              }`}
            >
              <Box className="w-3.5 h-3.5" />
              俯瞰ステージ
            </button>
          )}

          <button
            type="button"
            onClick={() => setIsCompanionFullscreen((v) => !v)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-200 dark:hover:bg-zinc-700 transition shrink-0 sm:ml-auto"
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
        </div>
      </div>

      {/* 2視点メインエリア（ライトモード時は明るい建築模型スタジオ、ダークモード時はクリアスレート） */}
      <div
        className={`grid grid-cols-1 lg:grid-cols-12 gap-3 p-3 bg-zinc-50 dark:bg-[#141519] ${
          isCompanionFullscreen ? 'flex-1 items-stretch' : ''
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

          <canvas
            ref={overviewCanvasRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            className={`w-full cursor-grab active:cursor-grabbing ${
              isCompanionFullscreen ? 'h-[360px] md:h-[460px]' : 'h-[210px] sm:h-[235px]'
            }`}
          />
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
          } relative rounded-lg overflow-hidden bg-slate-100 dark:bg-[#1e2636] border border-slate-300 dark:border-slate-700/80 flex flex-col items-center justify-center p-2.5`}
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

          <div className="w-full flex-1 flex items-center justify-center bg-slate-200/70 dark:bg-[#161c28] rounded border border-slate-300/80 dark:border-slate-700/80 p-1.5">
            <div
              className={
                aspectRatio === '16:9'
                  ? `${
                      isPracticeMode
                        ? isCompanionFullscreen
                          ? 'max-w-[960px]'
                          : 'max-w-[780px]'
                        : isVirtualCamActive
                          ? isCompanionFullscreen
                            ? 'max-w-[820px]'
                            : 'max-w-[680px]'
                          : isCompanionFullscreen
                            ? 'max-w-[560px]'
                            : 'max-w-[346px]'
                    } w-full aspect-video mx-auto relative rounded overflow-hidden border ${
                      isVirtualCamActive ? 'border-amber-500 ring-1 ring-amber-400/50' : 'border-amber-500/50'
                    }`
                  : `${
                      isPracticeMode
                        ? isCompanionFullscreen
                          ? 'h-[68vh] min-h-[400px] max-h-[680px]'
                          : 'h-[52vh] min-h-[360px] max-h-[560px]'
                        : isVirtualCamActive
                          ? isCompanionFullscreen
                            ? 'h-[56vh] min-h-[380px] max-h-[580px]'
                            : 'h-[380px] sm:h-[440px]'
                          : isCompanionFullscreen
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
                  isVirtualCamActive ? 'touch-none cursor-move' : ''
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
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium bg-white dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-700 transition"
              >
                <Crosshair className="w-3.5 h-3.5" />
                正面リセット
              </button>
              <button
                type="button"
                onClick={handleResetVirtualCamPosition}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium bg-white dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-700 transition"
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
                      : 'bg-white dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-700'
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

      {/* 折りたたみ式：カメラ位置・画角のスライダー微調整パネル */}
      {allowEditing && showAdjustPanel && onUpdateCameraAdjust && (
        <div className="px-4 py-3 border-t border-zinc-200 dark:border-zinc-800 bg-zinc-50/80 dark:bg-[#16181d] space-y-3">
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
                className="flex-1 min-w-[180px] px-2.5 py-1.5 rounded-lg text-xs bg-white dark:bg-[#121317] border border-zinc-200 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100"
              />
              <input
                type="text"
                value={saveSourceNote}
                onChange={(e) => setSaveSourceNote(e.target.value)}
                placeholder="メモ / 参考MV名（任意）"
                className="w-44 px-2.5 py-1.5 rounded-lg text-xs bg-white dark:bg-[#121317] border border-zinc-200 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100"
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
            className="px-2 py-1 rounded-lg text-xs font-mono tabular-nums bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-700 disabled:opacity-40 disabled:cursor-not-allowed transition"
          >
            {speedMultiplier === 1 ? '1.0x' : '0.5x'}
          </button>

          <button
            type="button"
            onClick={handleResetView}
            className="p-1.5 rounded-lg text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800"
            title="視点リセット"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>

          <div className="w-16 h-1 bg-zinc-200 dark:bg-zinc-800 rounded-full overflow-hidden">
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
    </div>
  );
};
