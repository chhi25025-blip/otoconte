import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  Camera,
  Eye,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  Users,
} from 'lucide-react';
import {
  FOCAL_LENGTH_OPTIONS,
  ORIENTATION_LABELS,
  formatFocalLengthBadge,
  getCameraWorkById,
} from '../data/knowledgeBase';
import {
  AspectRatio,
  PlannedShot,
  StageSceneType,
} from '../types';

interface CameraWorkStudio3DProps {
  shot: PlannedShot;
  aspectRatio: AspectRatio;
  /** タイムライン全体の再生中に渡される、現在のカット内の進行度 (0.0〜1.0) */
  externalProgress?: number | null;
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
  p: number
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
  let fov = focalMeta.fovDeg;

  // 1. ショットサイズ（5段階）によるカメラ距離の明確な差
  let dist = 2.6;
  if (shotSize === '超引き') dist = 6.8;
  else if (shotSize === '引き') dist = 4.4;
  else if (shotSize === 'ミドル') dist = 2.45;
  else if (shotSize === '寄り') dist = 1.45;
  else if (shotSize === '超寄り') dist = 0.95;

  // 2. カメラアングル（高さ・傾き）による基準Y座標とロール角
  let camY = 1.38;
  let targetY = 1.32;
  let rollRad = 0;

  if (shotSize === '寄り' || shotSize === '超寄り') {
    camY = 1.54;
    targetY = 1.54;
  }

  if (angle === 'ground-level' || orientation === 'low-feet') {
    camY = 0.22;
    targetY = 0.28;
    dist = Math.min(dist, 1.85);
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
      // 人物は端に小さく、奥の山・水平線を見せる
      baseAzimuth = 0.25;
      lookAt.set(-0.6, targetY + 0.35, -1.8);
      break;
    }
    case 'from-behind': {
      // 背後（-Z側）から背中越しに奥の景色を撮る
      baseAzimuth = Math.PI - 0.12;
      lookAt.set(0.15, targetY, 1.2);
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
      // 足元・影を斜め横ローアングルから捉える
      baseAzimuth = 0.65;
      lookAt.set(0, 0.22, 0.15);
      break;
    }
    case 'hands-detail': {
      // 手元・テーブル上の小物をクローズアップ
      baseAzimuth = 0.35;
      if (stageType === 'table') {
        lookAt.set(-0.05, 0.96, 0.16);
        camY = angle === 'top-down' ? 1.85 : 1.18;
        dist = angle === 'top-down' ? 0.55 : 0.95;
      } else {
        lookAt.set(0.18, 1.02, 0.12);
        camY = 1.18;
        dist = 1.05;
      }
      break;
    }
    case 'front-view':
    default: {
      baseAzimuth = 0.18;
      lookAt.set(0, targetY, 0);
      break;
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
      const d = THREE.MathUtils.lerp(dist * 1.32, dist * 0.72, ease);
      camPos.set(Math.sin(baseAzimuth) * d, camY, Math.cos(baseAzimuth) * d);
      break;
    }
    case 'dolly-back': {
      const d = THREE.MathUtils.lerp(dist * 0.7, dist * 1.38, ease);
      camPos.set(Math.sin(baseAzimuth) * d, camY, Math.cos(baseAzimuth) * d);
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
      const panOffset = THREE.MathUtils.lerp(-1.1, 1.1, ease);
      lookAt.x += panOffset;
      break;
    }
    case 'tilt-up': {
      lookAt.y = THREE.MathUtils.lerp(0.2, targetY + 0.85, ease);
      break;
    }
    case 'tilt-down': {
      lookAt.y = THREE.MathUtils.lerp(targetY + 0.85, targetY - 0.2, ease);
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
    default:
      break;
  }

  const focalLabel = `${formatFocalLengthBadge(focalLength)} / ${shotSize} / ${ORIENTATION_LABELS[orientation].split(' ')[0]}`;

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
  stageType: StageSceneType
): { mainActor: THREE.Group; mainHead: THREE.Group } {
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

  const { root: mainActor, headGroup: mainHead } = createArticulatedMannequin(
    1.0,
    1.0
  );
  stageGroup.add(mainActor);

  if (stageType === 'person') {
    const { root: subActor } = createArticulatedMannequin(0.48, 0.94);
    subActor.position.set(-0.42, 0, 0.48);
    subActor.rotation.y = 0.25;
    stageGroup.add(subActor);
  } else if (stageType === 'landscape') {
    const mountainCoords = [
      { x: -3.2, z: -4.2, r: 2.2, h: 2.6 },
      { x: -0.6, z: -4.8, r: 2.8, h: 3.3 },
      { x: 2.4, z: -4.4, r: 2.4, h: 2.9 },
    ];
    for (const m of mountainCoords) {
      const cone = new THREE.Mesh(new THREE.ConeGeometry(m.r, m.h, 6), propMat);
      cone.position.set(m.x, m.h / 2, m.z);
      stageGroup.add(cone);
    }
  } else if (stageType === 'street') {
    const roadGeo = new THREE.PlaneGeometry(1.8, 10);
    roadGeo.rotateX(-Math.PI / 2);
    const roadMat = new THREE.MeshBasicMaterial({
      color: 0x252830,
      transparent: true,
      opacity: 0.7,
    });
    const road = new THREE.Mesh(roadGeo, roadMat);
    road.position.set(0, 0.002, 0);
    stageGroup.add(road);

    for (const z of [-2.8, -1.2, 0.4, 2.0]) {
      for (const side of [-1, 1]) {
        const pillar = new THREE.Mesh(
          new THREE.CylinderGeometry(0.06, 0.08, 2.3, 10),
          propMat
        );
        pillar.position.set(side * 1.45, 1.15, z);
        stageGroup.add(pillar);

        const canopy = new THREE.Mesh(
          new THREE.SphereGeometry(0.42, 10, 10),
          lightPropMat
        );
        canopy.position.set(side * 1.45, 2.35, z);
        stageGroup.add(canopy);
      }
    }
  } else if (stageType === 'table') {
    mainActor.position.set(0, -0.25, -0.45);
    const tableTop = new THREE.Mesh(
      new THREE.BoxGeometry(1.2, 0.05, 0.75),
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
  }

  return { mainActor, mainHead };
}

export const CameraWorkStudio3D: React.FC<CameraWorkStudio3DProps> = ({
  shot,
  aspectRatio,
  externalProgress = null,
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
  const [progress, setProgress] = useState(0);
  const [focalLabel, setFocalLabel] = useState('');

  const cameraWork = getCameraWorkById(shot.cameraWorkId);

  useEffect(() => {
    setStageType(shot.stageType || 'person');
  }, [shot.id, shot.stageType]);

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
    const { mainActor, mainHead } = populateStageProps(stageGroup, stageType);
    scene.add(stageGroup);

    const overlayGroup = new THREE.Group();
    scene.add(overlayGroup);

    const curvePoints: THREE.Vector3[] = [];
    for (let i = 0; i <= 40; i++) {
      const t = i / 40;
      const pose = evaluateCameraWorkPose(shot, stageType, t);
      curvePoints.push(pose.camPos);
    }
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

      const p = progressRef.current;
      const pose = evaluateCameraWorkPose(shot, stageType, p);

      uiSyncCounter++;
      if (uiSyncCounter % 3 === 0) {
        setProgress(p);
        setFocalLabel(pose.focalLabel);
      }

      // 被写体の振り返り・歩行位置の更新
      mainHead.rotation.y = pose.actorHeadYaw;
      if (stageType !== 'table') {
        mainActor.position.z = pose.actorWalkZ;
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

  const containerClass = isCompanionFullscreen
    ? 'fixed inset-0 z-50 bg-white dark:bg-[#121316] flex flex-col p-4 md:p-6 overflow-y-auto'
    : 'bg-white dark:bg-[#1b1d22] border border-zinc-200 dark:border-zinc-800 rounded-xl overflow-hidden shadow-sm';

  return (
    <div className={containerClass}>
      {/* ミニマル・ヘッダー（カット名・ワーク名・拡大・閉じるのみ） */}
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
              俯瞰ステージ（青矢印＝正面）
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
          <div className="w-full flex items-center justify-between mb-1.5 px-0.5">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-zinc-200 truncate">
              <Eye className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              {focalLabel || `${shot.focalLength} / ${shot.shotSize}`}
            </span>
            <span className="text-[11px] font-mono text-zinc-400 shrink-0">
              {shot.durationSec}s
            </span>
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

      {/* 下部コントロール（再生コントロール + 撮り方カンペ1行） */}
      <div className="px-4 py-2.5 border-t border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setIsPlaying((p) => !p)}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 hover:opacity-90 transition"
          >
            {isPlaying ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
            {isPlaying ? '一時停止' : 'ループ'}
          </button>

          <button
            type="button"
            onClick={() => setSpeedMultiplier((s) => (s === 1 ? 0.5 : 1))}
            className="px-2 py-1 rounded-lg text-xs bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-700"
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
