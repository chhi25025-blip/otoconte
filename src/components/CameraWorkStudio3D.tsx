import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  BookmarkPlus,
  Camera,
  Eye,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  SlidersHorizontal,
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
} from '../types';

interface CameraWorkStudio3DProps {
  shot: PlannedShot;
  aspectRatio: AspectRatio;
  subject?: string;
  projectPersonCount?: PersonCountMode;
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
function evaluateCameraWorkPose(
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
      baseAzimuth = 0.12;
      lookAt.set(-0.3, targetY + 0.35, -3.2);
      break;
    }
    case 'architecture-space': {
      // 並木道・アーチ・教会など建物の消失点（-Z）へ正対させる
      baseAzimuth = 0.0;
      lookAt.set(0, targetY + 0.25, -3.6);
      break;
    }
    case 'nature-detail': {
      if (stageType === 'table') {
        baseAzimuth = 0.38;
        lookAt.set(0.05, 0.96, 0.16);
        camY = 1.08;
        dist = Math.max(1.05, dist * 0.72);
      } else if (stageType === 'street') {
        baseAzimuth = 0.25;
        lookAt.set(-1.25, 1.45, -1.6);
      } else {
        baseAzimuth = 0.28;
        lookAt.set(-0.55, angle === 'high-angle' ? 0.35 : 0.72, -0.5);
      }
      break;
    }
    case 'foreground-reveal': {
      // 左手前の木・柱を前ボケにかすめながら奥の景色へ視線を抜く
      baseAzimuth = -0.32;
      lookAt.set(0.25, targetY + 0.15, -2.8);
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

  // 4. カメラワークによる時間変化の適用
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
      actorWalkZ = THREE.MathUtils.lerp(-1.1, 1.2, p);
      break;
    }
    case 'dolly-in': {
      const toTarget = lookAt.clone().sub(camPos);
      const curDist = toTarget.length();
      const forward = toTarget.normalize();
      const maxSafeTravel = Math.max(0, curDist - 0.85);
      const rawTravel = Math.min(dist * 0.45, 1.35);
      const step = Math.min(
        maxSafeTravel,
        THREE.MathUtils.lerp(-rawTravel * 0.3, rawTravel * 0.65, ease)
      );
      camPos.addScaledVector(forward, step);
      break;
    }
    case 'dolly-back': {
      const forward = lookAt.clone().sub(camPos).normalize();
      const travel = Math.min(dist * 0.5, 1.45);
      const step = THREE.MathUtils.lerp(travel * 0.5, -travel * 0.65, ease);
      camPos.addScaledVector(forward, step);
      break;
    }
    case 'tracking-side': {
      // 真横を並走移動
      const shiftZ = THREE.MathUtils.lerp(-0.9, 0.9, ease);
      actorWalkZ = shiftZ;
      camPos.z += shiftZ;
      lookAt.z += shiftZ;
      break;
    }
    case 'tracking-behind': {
      // 背後から一定距離で追従
      const shiftZ = THREE.MathUtils.lerp(-0.8, 0.8, ease);
      actorWalkZ = shiftZ;
      camPos.z += shiftZ;
      lookAt.z += shiftZ;
      break;
    }
    case 'pan-slow': {
      const panOffset = THREE.MathUtils.lerp(-1.25, 1.25, ease);
      lookAt.x += panOffset;
      break;
    }
    case 'tilt-up': {
      lookAt.y = THREE.MathUtils.lerp(0.2, targetY + 0.95, ease);
      break;
    }
    case 'tilt-down': {
      lookAt.y = THREE.MathUtils.lerp(targetY + 0.95, targetY - 0.15, ease);
      break;
    }
    case 'crane-rise': {
      // しゃがみ位置から立ち上がりながら見上げる
      camPos.y = THREE.MathUtils.lerp(0.35, 1.65, ease);
      lookAt.y = THREE.MathUtils.lerp(0.9, 1.65, ease);
      break;
    }
    case 'arc-circle': {
      const arcAz = baseAzimuth + THREE.MathUtils.lerp(-0.68, 0.68, ease);
      camPos.set(Math.sin(arcAz) * dist, camY, Math.cos(arcAz) * dist);
      break;
    }
    case 'truck-slide': {
      // 視線に対して真横へスライドし、前ボケとの視差(パララックス)を作る
      const forward = lookAt.clone().sub(camPos).normalize();
      const right = new THREE.Vector3()
        .crossVectors(forward, new THREE.Vector3(0, 1, 0))
        .normalize();
      const slide = THREE.MathUtils.lerp(-1.25, 1.25, ease);
      camPos.addScaledVector(right, slide);
      lookAt.addScaledVector(right, slide * 0.28);
      break;
    }
    case 'dolly-tilt-up': {
      // 前進しながら空や建物の上部へ見上げる
      const toTarget = lookAt.clone().sub(camPos);
      const curDist = toTarget.length();
      const forward = toTarget.normalize();
      const maxSafeTravel = Math.max(0, curDist - 0.85);
      const rawTravel = Math.min(dist * 0.45, 1.3);
      const step = Math.min(
        maxSafeTravel,
        THREE.MathUtils.lerp(-rawTravel * 0.3, rawTravel * 0.65, ease)
      );
      camPos.addScaledVector(forward, step);
      lookAt.y = THREE.MathUtils.lerp(0.45, targetY + 1.15, ease);
      break;
    }
    case 'zoom-in': {
      // 立ち位置は動かさず画角だけゆっくり狭めて寄る
      const startFov = Math.min(72, fov * 1.32);
      const endFov = Math.max(14, fov * 0.65);
      fov = THREE.MathUtils.lerp(startFov, endFov, ease);
      break;
    }
    case 'zoom-out': {
      // 寄りの画角から立ち位置固定でゆっくり広げる
      const startFov = Math.max(14, fov * 0.65);
      const endFov = Math.min(75, fov * 1.35);
      fov = THREE.MathUtils.lerp(startFov, endFov, ease);
      break;
    }
    case 'pedestal-down': {
      // 目線の高さから低い位置へカメラを降ろす
      camPos.y = THREE.MathUtils.lerp(1.78, 0.42, ease);
      lookAt.y = THREE.MathUtils.lerp(1.45, 0.55, ease);
      break;
    }
    case 'whip-pan': {
      // 前半は落ち着いて構え、終盤35%で素早く横パン転換する
      const whipT = p < 0.65 ? 0 : Math.pow((p - 0.65) / 0.35, 3);
      lookAt.x += whipT * 3.2;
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

function createArticulatedMannequin(opacity = 1.0, scale = 1.0): {
  root: THREE.Group;
  headGroup: THREE.Group;
} {
  const root = new THREE.Group();

  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0xdcdde2,
    roughness: 0.42,
    metalness: 0.08,
    transparent: opacity < 1,
    opacity,
  });

  const jointMat = new THREE.MeshStandardMaterial({
    color: 0x3f434e,
    roughness: 0.5,
    metalness: 0.2,
    transparent: opacity < 1,
    opacity,
  });

  const visorMat = new THREE.MeshStandardMaterial({
    color: 0xf59e0b,
    roughness: 0.25,
    metalness: 0.4,
  });

  // 首から上を回転可能にするグループ（振り返りショット対応）
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 1.5, 0);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.115, 20, 16), bodyMat);
  head.scale.set(0.92, 1.12, 0.98);
  head.position.set(0, 0.12, 0);
  headGroup.add(head);

  // 正面（+Z方向）が一目でわかるアンバーバイザー
  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.05, 0.06), visorMat);
  visor.position.set(0, 0.13, 0.09);
  headGroup.add(visor);

  root.add(headGroup);

  const neck = new THREE.Mesh(
    new THREE.CylinderGeometry(0.045, 0.05, 0.09, 12),
    jointMat
  );
  neck.position.set(0, 1.49, 0);
  root.add(neck);

  const chest = new THREE.Mesh(
    new THREE.CylinderGeometry(0.17, 0.13, 0.34, 16),
    bodyMat
  );
  chest.scale.set(1.15, 1, 0.72);
  chest.position.set(0, 1.28, 0);
  root.add(chest);

  const chestPlate = new THREE.Mesh(
    new THREE.BoxGeometry(0.18, 0.14, 0.03),
    jointMat
  );
  chestPlate.position.set(0, 1.31, 0.11);
  root.add(chestPlate);

  const abdomen = new THREE.Mesh(
    new THREE.CylinderGeometry(0.12, 0.13, 0.18, 14),
    jointMat
  );
  abdomen.scale.set(1.05, 1, 0.68);
  abdomen.position.set(0, 1.04, 0);
  root.add(abdomen);

  const pelvis = new THREE.Mesh(
    new THREE.CylinderGeometry(0.135, 0.12, 0.16, 16),
    bodyMat
  );
  pelvis.scale.set(1.1, 1, 0.75);
  pelvis.position.set(0, 0.89, 0);
  root.add(pelvis);

  for (const side of [-1, 1]) {
    const shoulder = new THREE.Mesh(
      new THREE.SphereGeometry(0.058, 14, 14),
      jointMat
    );
    shoulder.position.set(side * 0.23, 1.41, 0);
    root.add(shoulder);

    const upperArm = new THREE.Mesh(
      new THREE.CylinderGeometry(0.046, 0.038, 0.27, 12),
      bodyMat
    );
    upperArm.position.set(side * 0.25, 1.25, -0.01);
    upperArm.rotation.z = side * -0.08;
    root.add(upperArm);

    const elbow = new THREE.Mesh(
      new THREE.SphereGeometry(0.042, 12, 12),
      jointMat
    );
    elbow.position.set(side * 0.26, 1.1, -0.01);
    root.add(elbow);

    const foreArm = new THREE.Mesh(
      new THREE.CylinderGeometry(0.036, 0.03, 0.25, 12),
      bodyMat
    );
    foreArm.position.set(side * 0.26, 0.95, 0.02);
    foreArm.rotation.x = 0.12;
    root.add(foreArm);

    const hip = new THREE.Mesh(
      new THREE.SphereGeometry(0.055, 12, 12),
      jointMat
    );
    hip.position.set(side * 0.1, 0.81, 0);
    root.add(hip);

    const thigh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.068, 0.052, 0.38, 14),
      bodyMat
    );
    thigh.position.set(side * 0.1, 0.61, 0);
    root.add(thigh);

    const knee = new THREE.Mesh(
      new THREE.SphereGeometry(0.05, 12, 12),
      jointMat
    );
    knee.position.set(side * 0.1, 0.41, 0.01);
    root.add(knee);

    const shin = new THREE.Mesh(
      new THREE.CylinderGeometry(0.048, 0.036, 0.37, 14),
      bodyMat
    );
    shin.position.set(side * 0.1, 0.21, 0);
    root.add(shin);

    const foot = new THREE.Mesh(
      new THREE.BoxGeometry(0.08, 0.05, 0.18),
      jointMat
    );
    foot.position.set(side * 0.1, 0.025, 0.04);
    root.add(foot);
  }

  // 足元の正面方向コーン矢印（+Z方向＝正面がどこか俯瞰で一目でわかる）
  const dirCone = new THREE.Mesh(
    new THREE.ConeGeometry(0.08, 0.22, 12),
    new THREE.MeshBasicMaterial({ color: 0x38bdf8 })
  );
  dirCone.rotation.x = Math.PI / 2;
  dirCone.position.set(0, 0.02, 0.42);
  root.add(dirCone);

  root.scale.setScalar(scale);
  return { root, headGroup };
}

function populateStageProps(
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
  }
): {
  mainActor: THREE.Group | null;
  partnerActor: THREE.Group | null;
  mainHead: THREE.Group | null;
  baseActorZ: number;
} {
  while (stageGroup.children.length > 0) {
    stageGroup.remove(stageGroup.children[0]);
  }

  const propMat = new THREE.MeshStandardMaterial({
    color: 0x2f333d,
    roughness: 0.75,
    metalness: 0.1,
  });
  const lightPropMat = new THREE.MeshStandardMaterial({
    color: 0x6b7280,
    roughness: 0.55,
    metalness: 0.1,
  });
  const foliageMat = new THREE.MeshStandardMaterial({
    color: 0x2c4438,
    roughness: 0.82,
    metalness: 0.05,
  });
  const warmAccentMat = new THREE.MeshBasicMaterial({
    color: 0xfbbf24,
  });

  let mainActor: THREE.Group | null = null;
  let partnerActor: THREE.Group | null = null;
  let mainHead: THREE.Group | null = null;
  const baseActorZ = options.hasLandmark && options.showPerson ? 0.25 : 0;

  if (options.showPerson) {
    const actorOpacity = options.isSilhouetteForeground ? 0.88 : 1.0;
    const actor = createArticulatedMannequin(actorOpacity, 1.0);
    mainActor = actor.root;
    mainHead = actor.headGroup;

    if (options.isTwoPerson) {
      const gapX = options.isHoldingHands ? 0.27 : 0.34;
      mainActor.position.set(-gapX, 0, baseActorZ);
      const partner = createArticulatedMannequin(actorOpacity, 0.94);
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

  if (options.hasLandmark) {
    const landmarkGroup = new THREE.Group();
    const landmarkX = options.isTwoPerson ? 0.55 : options.showPerson ? -0.35 : 0;
    landmarkGroup.position.set(landmarkX, 0, -4.6);

    const towerBody = new THREE.Mesh(
      new THREE.CylinderGeometry(0.1, 0.62, 4.4, 8),
      propMat
    );
    towerBody.position.y = 2.2;
    landmarkGroup.add(towerBody);

    for (const ring of [
      { y: 1.35, r: 0.46 },
      { y: 2.35, r: 0.34 },
      { y: 3.3, r: 0.22 },
    ]) {
      const glowRing = new THREE.Mesh(
        new THREE.TorusGeometry(ring.r, 0.025, 8, 24),
        warmAccentMat
      );
      glowRing.rotation.x = Math.PI / 2;
      glowRing.position.y = ring.y;
      landmarkGroup.add(glowRing);
    }

    const topStar = new THREE.Mesh(
      new THREE.SphereGeometry(0.14, 14, 14),
      warmAccentMat
    );
    topStar.position.y = 4.52;
    landmarkGroup.add(topStar);

    stageGroup.add(landmarkGroup);
  }

  if (stageType === 'person') {
    if (options.showPerson && options.showSubActor && !options.isTwoPerson) {
      const { root: subActor } = createArticulatedMannequin(0.48, 0.94);
      subActor.position.set(-0.42, 0, 0.48);
      subActor.rotation.y = 0.25;
      stageGroup.add(subActor);
    } else if (!options.showPerson) {
      // 人物非表示時は木製ベンチ＋木立を配置して空ステージを避ける
      const benchSeat = new THREE.Mesh(
        new THREE.BoxGeometry(1.4, 0.08, 0.45),
        lightPropMat
      );
      benchSeat.position.set(0, 0.48, -1.2);
      stageGroup.add(benchSeat);

      const benchBack = new THREE.Mesh(
        new THREE.BoxGeometry(1.4, 0.42, 0.06),
        lightPropMat
      );
      benchBack.position.set(0, 0.72, -1.4);
      stageGroup.add(benchBack);

      for (const side of [-1, 1]) {
        const treeTrunk = new THREE.Mesh(
          new THREE.CylinderGeometry(0.06, 0.08, 1.5, 10),
          propMat
        );
        treeTrunk.position.set(side * 1.4, 0.75, -1.6);
        stageGroup.add(treeTrunk);
        const treeCrown = new THREE.Mesh(
          new THREE.ConeGeometry(0.55, 1.6, 8),
          foliageMat
        );
        treeCrown.position.set(side * 1.4, 1.85, -1.6);
        stageGroup.add(treeCrown);
      }
    }
  } else if (stageType === 'landscape') {
    // 遠景の山並み（5峰）
    const mountainCoords = [
      { x: -4.2, z: -5.2, r: 2.3, h: 2.7, mat: propMat },
      { x: -1.8, z: -5.8, r: 2.8, h: 3.6, mat: lightPropMat },
      { x: 0.5, z: -5.4, r: 3.0, h: 3.1, mat: propMat },
      { x: 2.9, z: -5.6, r: 2.5, h: 3.4, mat: lightPropMat },
      { x: 4.8, z: -5.0, r: 2.1, h: 2.4, mat: propMat },
    ];
    for (const m of mountainCoords) {
      const cone = new THREE.Mesh(new THREE.ConeGeometry(m.r, m.h, 6), m.mat);
      cone.position.set(m.x, m.h / 2, m.z);
      stageGroup.add(cone);
    }

    // 太陽・夕日グロー球
    const sunOrb = new THREE.Mesh(
      new THREE.SphereGeometry(0.32, 16, 16),
      warmAccentMat
    );
    sunOrb.position.set(-1.6, 2.7, -6.2);
    stageGroup.add(sunOrb);

    // 湖面・水面プレート
    const waterGeo = new THREE.PlaneGeometry(10, 4.2);
    waterGeo.rotateX(-Math.PI / 2);
    const waterMat = new THREE.MeshStandardMaterial({
      color: 0x1f3448,
      roughness: 0.25,
      metalness: 0.35,
      transparent: true,
      opacity: 0.85,
    });
    const water = new THREE.Mesh(waterGeo, waterMat);
    water.position.set(0, 0.012, -2.9);
    stageGroup.add(water);

    // 前ボケ・パララックス用の針葉樹シルエット（左右に余裕を持って配置）
    const treePlacements = [
      { x: -1.55, z: -0.5, s: 1.0 },
      { x: -2.2, z: -2.0, s: 1.15 },
      { x: 1.65, z: -0.7, s: 1.05 },
      { x: 2.4, z: -2.2, s: 1.2 },
    ];
    for (const t of treePlacements) {
      const trunk = new THREE.Mesh(
        new THREE.CylinderGeometry(0.05 * t.s, 0.08 * t.s, 1.3 * t.s, 8),
        propMat
      );
      trunk.position.set(t.x, 0.65 * t.s, t.z);
      stageGroup.add(trunk);

      const foliage = new THREE.Mesh(
        new THREE.ConeGeometry(0.45 * t.s, 1.75 * t.s, 8),
        foliageMat
      );
      foliage.position.set(t.x, 1.65 * t.s, t.z);
      stageGroup.add(foliage);
    }

    // 近景の岩・低木（crane-rise で遮蔽物越しのリビールが見える配置）
    const bush1 = new THREE.Mesh(
      new THREE.DodecahedronGeometry(0.32, 0),
      foliageMat
    );
    bush1.position.set(0.65, 0.22, 0.4);
    stageGroup.add(bush1);

    const bush2 = new THREE.Mesh(
      new THREE.DodecahedronGeometry(0.28, 0),
      propMat
    );
    bush2.position.set(-0.55, 0.2, 0.55);
    stageGroup.add(bush2);
  } else if (stageType === 'street') {
    const roadGeo = new THREE.PlaneGeometry(1.9, 12);
    roadGeo.rotateX(-Math.PI / 2);
    const roadMat = new THREE.MeshBasicMaterial({
      color: 0x252830,
      transparent: true,
      opacity: 0.72,
    });
    const road = new THREE.Mesh(roadGeo, roadMat);
    road.position.set(0, 0.002, -1.0);
    stageGroup.add(road);

    for (const z of [-3.2, -1.6, 0.0, 1.6]) {
      for (const side of [-1, 1]) {
        const pillar = new THREE.Mesh(
          new THREE.CylinderGeometry(0.06, 0.08, 2.3, 10),
          propMat
        );
        pillar.position.set(side * 1.5, 1.15, z);
        stageGroup.add(pillar);

        const canopy = new THREE.Mesh(
          new THREE.SphereGeometry(0.42, 10, 10),
          foliageMat
        );
        canopy.position.set(side * 1.5, 2.35, z);
        stageGroup.add(canopy);
      }
    }

    // 奥の消失点（教会・アーチ風ランドマーク）
    const chapelBase = new THREE.Mesh(
      new THREE.BoxGeometry(2.1, 1.7, 1.4),
      propMat
    );
    chapelBase.position.set(0, 0.85, -4.4);
    stageGroup.add(chapelBase);

    const chapelRoof = new THREE.Mesh(
      new THREE.ConeGeometry(1.65, 1.35, 4),
      lightPropMat
    );
    chapelRoof.rotation.y = Math.PI / 4;
    chapelRoof.position.set(0, 2.35, -4.4);
    stageGroup.add(chapelRoof);

    const chapelWindow = new THREE.Mesh(
      new THREE.BoxGeometry(0.42, 0.75, 0.06),
      warmAccentMat
    );
    chapelWindow.position.set(0, 1.05, -3.68);
    stageGroup.add(chapelWindow);
  } else if (stageType === 'table') {
    if (mainActor && partnerActor) {
      mainActor.position.set(-0.36, -0.25, -0.42);
      partnerActor.position.set(0.36, -0.25, -0.42);
    } else if (mainActor) {
      mainActor.position.set(0, -0.25, -0.45);
    }
    const tableTop = new THREE.Mesh(
      new THREE.BoxGeometry(1.25, 0.05, 0.78),
      lightPropMat
    );
    tableTop.position.set(0, 0.88, 0.15);
    stageGroup.add(tableTop);

    const tableLeg = new THREE.Mesh(
      new THREE.CylinderGeometry(0.06, 0.06, 0.88, 12),
      propMat
    );
    tableLeg.position.set(0, 0.44, 0.15);
    stageGroup.add(tableLeg);

    const cup = new THREE.Mesh(
      new THREE.CylinderGeometry(0.07, 0.055, 0.16, 16),
      new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.3 })
    );
    cup.position.set(-0.1, 0.98, 0.18);
    stageGroup.add(cup);

    const itemBox = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, 0.12, 0.12),
      new THREE.MeshStandardMaterial({ color: 0xe4e4e7, roughness: 0.35 })
    );
    itemBox.position.set(0.14, 0.96, 0.15);
    itemBox.rotation.y = -0.35;
    stageGroup.add(itemBox);

    // サイドの温かい窓光プレート
    const windowGlow = new THREE.Mesh(
      new THREE.PlaneGeometry(0.9, 1.1),
      new THREE.MeshBasicMaterial({
        color: 0xfde68a,
        transparent: true,
        opacity: 0.25,
        side: THREE.DoubleSide,
      })
    );
    windowGlow.position.set(-1.8, 1.4, -1.2);
    windowGlow.rotation.y = 0.6;
    stageGroup.add(windowGlow);
  }

  return { mainActor, partnerActor, mainHead, baseActorZ };
}

export const CameraWorkStudio3D: React.FC<CameraWorkStudio3DProps> = ({
  shot,
  aspectRatio,
  subject,
  projectPersonCount,
  externalProgress = null,
  isExternalPlaying = false,
  onUpdateCameraAdjust,
  onSaveAsCustomTemplate,
  onClose,
}) => {
  const overviewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const finderCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [isPlaying, setIsPlaying] = useState(true);
  const [speedMultiplier, setSpeedMultiplier] = useState<1 | 0.5>(1);
  const [stageType, setStageType] = useState<StageSceneType>(
    shot.stageType || 'person'
  );
  const [isCompanionFullscreen, setIsCompanionFullscreen] = useState(false);
  const [showAdjustPanel, setShowAdjustPanel] = useState(false);
  const [showSaveForm, setShowSaveForm] = useState(false);
  const [saveTitle, setSaveTitle] = useState('');
  const [saveSourceNote, setSaveSourceNote] = useState('');
  const [localAdjust, setLocalAdjust] = useState<CameraAdjustment | undefined>(
    shot.cameraAdjust
  );
  const [progress, setProgress] = useState(0);
  const [focalLabel, setFocalLabel] = useState('');

  const cameraWork = getCameraWorkById(shot.cameraWorkId);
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

  useEffect(() => {
    setStageType(shot.stageType || 'person');
  }, [shot.id, shot.stageType]);

  const cameraAdjustRef = useRef<CameraAdjustment | undefined>(shot.cameraAdjust);

  useEffect(() => {
    setLocalAdjust(shot.cameraAdjust);
    cameraAdjustRef.current = shot.cameraAdjust;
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

  useEffect(() => {
    const overviewCanvas = overviewCanvasRef.current;
    const finderCanvas = finderCanvasRef.current;
    if (!overviewCanvas || !finderCanvas) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x1c1e24);
    scene.fog = new THREE.FogExp2(0x1c1e24, 0.052);

    const floorGeo = new THREE.PlaneGeometry(28, 28);
    floorGeo.rotateX(-Math.PI / 2);
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x20232a,
      roughness: 0.9,
      metalness: 0.05,
    });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.position.y = -0.002;
    scene.add(floor);

    scene.add(new THREE.GridHelper(16, 32, 0x343844, 0x292c35));
    const mainGrid = new THREE.GridHelper(16, 8, 0x525866, 0x3b404d);
    mainGrid.position.y = 0.002;
    scene.add(mainGrid);

    scene.add(new THREE.AmbientLight(0xdbeafe, 0.78));

    const keyLight = new THREE.DirectionalLight(0xfffbeb, 1.55);
    keyLight.position.set(3.5, 6.0, 4.0);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.85);
    rimLight.position.set(-4.0, 3.5, -3.5);
    scene.add(rimLight);

    const stageGroup = new THREE.Group();
    const { mainActor, partnerActor, mainHead, baseActorZ } = populateStageProps(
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
      }
    );
    scene.add(stageGroup);

    const overlayGroup = new THREE.Group();
    scene.add(overlayGroup);

    const computeCurvePoints = (adj?: CameraAdjustment): THREE.Vector3[] => {
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= 40; i++) {
        const t = i / 40;
        const pose = evaluateCameraWorkPose(
          shot,
          stageType,
          t,
          showPerson,
          isTwoPerson,
          adj
        );
        pts.push(pose.camPos);
      }
      return pts;
    };

    const curvePoints = computeCurvePoints(cameraAdjustRef.current);
    let lastAdjustKey = JSON.stringify(cameraAdjustRef.current || {});
    const pathGeo = new THREE.BufferGeometry().setFromPoints(curvePoints);
    const pathMat = new THREE.LineBasicMaterial({ color: 0xf59e0b, linewidth: 2 });
    overlayGroup.add(new THREE.Line(pathGeo, pathMat));

    const startSphere = new THREE.Mesh(
      new THREE.SphereGeometry(0.06, 12, 12),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8 })
    );
    startSphere.position.copy(curvePoints[0]);
    overlayGroup.add(startSphere);

    const endSphere = new THREE.Mesh(
      new THREE.SphereGeometry(0.075, 12, 12),
      new THREE.MeshBasicMaterial({ color: 0xf59e0b })
    );
    endSphere.position.copy(curvePoints[curvePoints.length - 1]);
    overlayGroup.add(endSphere);

    const cameraRig = new THREE.Group();
    const camBody = new THREE.Mesh(
      new THREE.BoxGeometry(0.26, 0.17, 0.14),
      new THREE.MeshStandardMaterial({
        color: 0x111318,
        roughness: 0.3,
        metalness: 0.5,
      })
    );
    cameraRig.add(camBody);

    const camLens = new THREE.Mesh(
      new THREE.CylinderGeometry(0.065, 0.065, 0.16, 16),
      new THREE.MeshStandardMaterial({
        color: 0x9ca3af,
        roughness: 0.25,
        metalness: 0.8,
      })
    );
    camLens.rotation.x = Math.PI / 2;
    camLens.position.z = -0.13;
    cameraRig.add(camLens);

    const frustumPts = [
      new THREE.Vector3(0, 0, -0.18),
      new THREE.Vector3(-0.65, 0.4, -1.6),
      new THREE.Vector3(0, 0, -0.18),
      new THREE.Vector3(0.65, 0.4, -1.6),
      new THREE.Vector3(0, 0, -0.18),
      new THREE.Vector3(0.65, -0.4, -1.6),
      new THREE.Vector3(0, 0, -0.18),
      new THREE.Vector3(-0.65, -0.4, -1.6),
      new THREE.Vector3(-0.65, 0.4, -1.6),
      new THREE.Vector3(0.65, 0.4, -1.6),
      new THREE.Vector3(0.65, 0.4, -1.6),
      new THREE.Vector3(0.65, -0.4, -1.6),
      new THREE.Vector3(0.65, -0.4, -1.6),
      new THREE.Vector3(-0.65, -0.4, -1.6),
      new THREE.Vector3(-0.65, -0.4, -1.6),
      new THREE.Vector3(-0.65, 0.4, -1.6),
    ];
    cameraRig.add(
      new THREE.LineSegments(
        new THREE.BufferGeometry().setFromPoints(frustumPts),
        new THREE.LineBasicMaterial({
          color: 0x38bdf8,
          transparent: true,
          opacity: 0.55,
        })
      )
    );
    overlayGroup.add(cameraRig);

    const renderer = new THREE.WebGLRenderer({
      canvas: overviewCanvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

    const overviewCamera = new THREE.PerspectiveCamera(45, 16 / 10, 0.1, 60);
    const shotCamera = new THREE.PerspectiveCamera(
      38,
      aspectRatio === '16:9' ? 16 / 9 : 9 / 16,
      0.1,
      50
    );

    const finderCtx = finderCanvas.getContext('2d');

    let animFrameId = 0;
    let lastTime = performance.now();
    let uiSyncCounter = 0;

    const animate = (now: number) => {
      animFrameId = requestAnimationFrame(animate);
      const dt = Math.min(0.1, (now - lastTime) / 1000);
      lastTime = now;

      // タイムライン再生中なら externalProgress に完全同期、単体表示中ならループ再生
      if (typeof externalProgressRef.current === 'number') {
        progressRef.current = Math.max(
          0,
          Math.min(1, externalProgressRef.current)
        );
      } else if (isPlayingRef.current) {
        const loopDuration = Math.max(1.5, shot.durationSec || 3.0);
        progressRef.current =
          (progressRef.current + (dt * speedRef.current) / loopDuration) % 1;
      }

      const adjKey = JSON.stringify(cameraAdjustRef.current || {});
      if (adjKey !== lastAdjustKey) {
        lastAdjustKey = adjKey;
        const updatedCurve = computeCurvePoints(cameraAdjustRef.current);
        pathGeo.setFromPoints(updatedCurve);
        startSphere.position.copy(updatedCurve[0]);
        endSphere.position.copy(updatedCurve[updatedCurve.length - 1]);
      }

      const p = progressRef.current;
      const pose = evaluateCameraWorkPose(
        shot,
        stageType,
        p,
        showPerson,
        isTwoPerson,
        cameraAdjustRef.current
      );

      uiSyncCounter++;
      if (uiSyncCounter % 3 === 0) {
        setProgress(p);
        setFocalLabel(pose.focalLabel);
      }

      // 被写体の振り返り・歩行位置の更新
      const actorForwardSign = faceBackdrop ? -1 : 1;
      if (mainHead) {
        mainHead.rotation.y = pose.actorHeadYaw;
      }
      if (mainActor && stageType !== 'table') {
        mainActor.position.z = baseActorZ + pose.actorWalkZ * actorForwardSign;
      }
      if (partnerActor && stageType !== 'table') {
        partnerActor.position.z =
          baseActorZ + pose.actorWalkZ * actorForwardSign;
      }

      shotCamera.position.copy(pose.camPos);
      shotCamera.up.set(Math.sin(pose.rollRad), Math.cos(pose.rollRad), 0);
      shotCamera.lookAt(pose.lookAt);
      shotCamera.fov = pose.fov;
      shotCamera.aspect = aspectRatio === '16:9' ? 16 / 9 : 9 / 16;
      shotCamera.updateProjectionMatrix();

      cameraRig.position.copy(shotCamera.position);
      cameraRig.quaternion.copy(shotCamera.quaternion);

      const fWidth = finderCanvas.clientWidth || 320;
      const fHeight = finderCanvas.clientHeight || 180;
      if (finderCanvas.width !== fWidth || finderCanvas.height !== fHeight) {
        finderCanvas.width = fWidth;
        finderCanvas.height = fHeight;
      }

      const oWidth = overviewCanvas.clientWidth || 480;
      const oHeight = overviewCanvas.clientHeight || 260;
      renderer.setSize(oWidth, oHeight, false);

      if (finderCtx) {
        overlayGroup.visible = false;
        renderer.render(scene, shotCamera);

        finderCtx.clearRect(0, 0, fWidth, fHeight);
        finderCtx.drawImage(overviewCanvas, 0, 0, fWidth, fHeight);

        finderCtx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
        finderCtx.lineWidth = 1;
        finderCtx.beginPath();
        finderCtx.moveTo(fWidth / 3, 0);
        finderCtx.lineTo(fWidth / 3, fHeight);
        finderCtx.moveTo((fWidth * 2) / 3, 0);
        finderCtx.lineTo((fWidth * 2) / 3, fHeight);
        finderCtx.moveTo(0, fHeight / 3);
        finderCtx.lineTo(fWidth, fHeight / 3);
        finderCtx.moveTo(0, (fHeight * 2) / 3);
        finderCtx.lineTo(fWidth, (fHeight * 2) / 3);
        finderCtx.stroke();

        // 背景ピントやピント送りショット用の控えめなAFフォーカス枠
        if (isBackgroundFocus || shot.cameraWorkId === 'rack-focus') {
          const boxW = Math.round(fWidth * 0.24);
          const boxH = Math.round(fHeight * 0.34);
          const bx = Math.round(fWidth * 0.56 - boxW / 2);
          const by = Math.round(fHeight * 0.36 - boxH / 2);
          const c = 8;
          finderCtx.strokeStyle = 'rgba(251, 191, 36, 0.85)';
          finderCtx.lineWidth = 1.5;
          finderCtx.beginPath();
          // 左上
          finderCtx.moveTo(bx, by + c);
          finderCtx.lineTo(bx, by);
          finderCtx.lineTo(bx + c, by);
          // 右上
          finderCtx.moveTo(bx + boxW - c, by);
          finderCtx.lineTo(bx + boxW, by);
          finderCtx.lineTo(bx + boxW, by + c);
          // 右下
          finderCtx.moveTo(bx + boxW, by + boxH - c);
          finderCtx.lineTo(bx + boxW, by + boxH);
          finderCtx.lineTo(bx + boxW - c, by + boxH);
          // 左下
          finderCtx.moveTo(bx + c, by + boxH);
          finderCtx.lineTo(bx, by + boxH);
          finderCtx.lineTo(bx, by + boxH - c);
          finderCtx.stroke();
        }
      }

      overlayGroup.visible = true;
      const orb = orbitStateRef.current;
      overviewCamera.aspect = oWidth / Math.max(1, oHeight);
      overviewCamera.updateProjectionMatrix();
      overviewCamera.position.set(
        orb.radius * Math.sin(orb.phi) * Math.sin(orb.theta),
        orb.radius * Math.cos(orb.phi),
        orb.radius * Math.sin(orb.phi) * Math.cos(orb.theta)
      );
      overviewCamera.lookAt(0, 1.1, 0);

      renderer.render(scene, overviewCamera);
    };

    animFrameId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(animFrameId);
      renderer.dispose();
    };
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
    subject,
    projectPersonCount,
    aspectRatio,
    stageType,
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
      {/* ミニマル・ヘッダー（カット名・ワーク名・カメラ調整・拡大・閉じる） */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-zinc-200 dark:border-zinc-800">
        <div className="flex items-center gap-2.5 min-w-0">
          <Camera className="w-4 h-4 text-amber-500 shrink-0" />
          <span className="text-xs sm:text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate">
            {shot.shortTitle}
          </span>
          <span className="text-[11px] px-2 py-0.5 rounded-md bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 font-medium shrink-0">
            {cameraWork.shortName}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {onUpdateCameraAdjust && (
            <button
              type="button"
              onClick={() => setShowAdjustPanel((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition ${
                showAdjustPanel
                  ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900'
                  : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-200 dark:hover:bg-zinc-700'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              カメラ調整
              {hasCustomAdjust && (
                <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
              )}
            </button>
          )}

          <button
            type="button"
            onClick={() => setIsCompanionFullscreen((v) => !v)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-200 dark:hover:bg-zinc-700 transition"
          >
            {isCompanionFullscreen ? (
              <>
                <Minimize2 className="w-3.5 h-3.5" /> 戻る
              </>
            ) : (
              <>
                <Users className="w-3.5 h-3.5" /> 同行者に見せる
              </>
            )}
          </button>

          {onClose && !isCompanionFullscreen && (
            <button
              type="button"
              onClick={onClose}
              className="px-2 py-1 rounded-lg text-xs text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition"
              title="3Dプレビューを閉じる"
            >
              ✕
            </button>
          )}
        </div>
      </div>

      {/* 2視点メインエリア（3D空間はライトモードでもダークスタジオを維持） */}
      <div
        className={`grid grid-cols-1 lg:grid-cols-12 gap-3 p-3 bg-zinc-50 dark:bg-[#141519] ${
          isCompanionFullscreen ? 'flex-1 items-stretch' : ''
        }`}
      >
        <div className="lg:col-span-7 relative rounded-lg overflow-hidden bg-[#16181d] border border-zinc-800 flex flex-col">
          <div className="absolute top-2.5 left-2.5 z-10 pointer-events-none">
            <span className="px-2 py-0.5 rounded text-[11px] font-medium bg-black/55 backdrop-blur-sm text-zinc-200 border border-white/10">
              {showPerson
                ? '俯瞰ステージ（青矢印＝正面）'
                : '俯瞰ステージ（風景・人物なし）'}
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

        <div className="lg:col-span-5 relative rounded-lg overflow-hidden bg-[#121317] border border-zinc-800 flex flex-col items-center justify-center p-2.5">
          <div className="w-full flex items-center justify-between mb-1.5 px-0.5 gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-zinc-200 truncate">
              <Eye className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              {focalLabel || `${shot.focalLength} / ${shot.shotSize}`}
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              {(isBackgroundFocus || shot.cameraWorkId === 'rack-focus') && (
                <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40 text-[10px] font-medium">
                  {shot.cameraWorkId === 'rack-focus'
                    ? 'ピント送り: 手前→奥'
                    : 'ピント: 背景'}
                </span>
              )}
              <span className="text-[11px] font-mono text-zinc-400">
                {shot.durationSec}s
              </span>
            </div>
          </div>

          <div className="w-full flex-1 flex items-center justify-center bg-[#0d0e11] rounded border border-zinc-800/80 p-1.5">
            <div
              className={
                aspectRatio === '16:9'
                  ? 'w-full aspect-video max-h-[195px] relative rounded overflow-hidden border border-amber-500/50'
                  : 'h-[195px] aspect-[9/16] relative rounded overflow-hidden border border-amber-500/50'
              }
            >
              <canvas ref={finderCanvasRef} className="w-full h-full block" />
            </div>
          </div>
        </div>
      </div>

      {/* 折りたたみ式：カメラ位置・画角のスライダー微調整パネル */}
      {showAdjustPanel && onUpdateCameraAdjust && (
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

      {/* 下部コントロール（再生コントロール + 撮り方カンペ1行） */}
      <div className="px-4 py-2.5 border-t border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={isExternalPlaying}
            onClick={() => setIsPlaying((p) => !p)}
            title={
              isExternalPlaying
                ? 'タイムライン再生中は操作できません'
                : 'このクリップ内を再生 / 一時停止'
            }
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed transition"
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
            className="px-2 py-1 rounded-lg text-xs bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-700 disabled:opacity-40 disabled:cursor-not-allowed transition"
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

        <p className="text-xs text-zinc-600 dark:text-zinc-300 truncate">
          <span className="font-semibold text-zinc-900 dark:text-zinc-100 mr-1.5">
            撮り方:
          </span>
          {cameraWork.companionTip}
        </p>
      </div>
    </div>
  );
};
