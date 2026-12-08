import * as THREE from 'three';
import { focalMmToFovDeg } from '../data/knowledgeBase';
import { CameraAdjustment } from '../types';

export const VIRTUAL_CAM_MIN_FOCAL_MM = 14;
export const VIRTUAL_CAM_MAX_FOCAL_MM = 105;
export const VIRTUAL_CAM_MIN_DIST_SCALE = 0.5;
export const VIRTUAL_CAM_MAX_DIST_SCALE = 1.8;
export const VIRTUAL_CAM_FOCAL_PRESETS = [16, 24, 35, 50, 85] as const;
export const VIRTUAL_CAM_MAX_MOVE_XZ = 8.0;
export const VIRTUAL_CAM_MIN_MOVE_Y = -1.1;
export const VIRTUAL_CAM_MAX_MOVE_Y = 2.5;
export const VIRTUAL_CAM_MIN_FLOOR_Y = 0.15;

export interface VirtualCameraState {
  yawRad: number;
  pitchRad: number;
  rollRad: number;
  focalLengthMm: number;
  distanceScale: number;
  /** ジャイロ連動時のキャリブレーション済みクォータニオン（ドラッグ操作時はnull） */
  gyroQuat: THREE.Quaternion | null;
  moveOffsetX?: number;
  moveOffsetY?: number;
  moveOffsetZ?: number;
}

export interface VirtualCameraPoseInput {
  camPos: THREE.Vector3;
  lookAt: THREE.Vector3;
  rollRad: number;
  fov: number;
}

export interface VirtualCameraPoseOutput {
  camPos: THREE.Vector3;
  lookAt: THREE.Vector3;
  quaternion: THREE.Quaternion;
  rollRad: number;
  fov: number;
  focalLengthMm: number;
}

const WORLD_UP = new THREE.Vector3(0, 1, 0);
const X_AXIS = new THREE.Vector3(1, 0, 0);
const Z_AXIS = new THREE.Vector3(0, 0, 1);
const CAMERA_BACK_QUAT = new THREE.Quaternion(-Math.SQRT1_2, 0, 0, Math.SQRT1_2);

const normalizeZero = (n: number): number => (n === 0 ? 0 : n);

export function createDefaultVirtualCameraState(
  focalLengthMm = 35,
  distanceScale = 1.0
): VirtualCameraState {
  return {
    yawRad: 0,
    pitchRad: 0,
    rollRad: 0,
    focalLengthMm: THREE.MathUtils.clamp(
      Math.round(focalLengthMm),
      VIRTUAL_CAM_MIN_FOCAL_MM,
      VIRTUAL_CAM_MAX_FOCAL_MM
    ),
    distanceScale: THREE.MathUtils.clamp(
      distanceScale,
      VIRTUAL_CAM_MIN_DIST_SCALE,
      VIRTUAL_CAM_MAX_DIST_SCALE
    ),
    gyroQuat: null,
    moveOffsetX: 0,
    moveOffsetY: 0,
    moveOffsetZ: 0,
  };
}

/**
 * W3C DeviceOrientation (alpha/beta/gamma + screenOrientationAngle) から
 * カメラローカル(-Zが背面方向)のThree.jsクォータニオンを生成する。
 */
export function deviceOrientationToQuaternion(
  alphaDeg: number,
  betaDeg: number,
  gammaDeg: number,
  screenAngleDeg = 0
): THREE.Quaternion {
  const safeAlpha = Number.isFinite(alphaDeg) ? alphaDeg : 0;
  const safeBeta = Number.isFinite(betaDeg) ? betaDeg : 90;
  const safeGamma = Number.isFinite(gammaDeg) ? gammaDeg : 0;
  const safeScreen = Number.isFinite(screenAngleDeg) ? screenAngleDeg : 0;

  const alpha = THREE.MathUtils.degToRad(safeAlpha);
  const beta = THREE.MathUtils.degToRad(safeBeta);
  const gamma = THREE.MathUtils.degToRad(safeGamma);
  const orient = THREE.MathUtils.degToRad(safeScreen);

  const euler = new THREE.Euler(beta, alpha, -gamma, 'YXZ');
  const q = new THREE.Quaternion().setFromEuler(euler);
  const screenQuat = new THREE.Quaternion().setFromAxisAngle(Z_AXIS, -orient);

  return q.multiply(CAMERA_BACK_QUAT).multiply(screenQuat).normalize();
}

/**
 * カメラ姿勢クォータニオンから水平面(XZ)上の向き(Yaw角・rad)を抽出する。
 * 真下・真上を向いて視線が垂直な場合はカメラ右軸から方位を補完する。
 */
export function extractHorizontalYawRad(q: THREE.Quaternion): number {
  const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
  if (fwd.x * fwd.x + fwd.z * fwd.z > 1e-4) {
    return normalizeZero(Math.atan2(-fwd.x, -fwd.z));
  }
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
  if (right.x * right.x + right.z * right.z > 1e-4) {
    return normalizeZero(Math.atan2(-right.z, right.x));
  }
  return 0;
}

/**
 * 水平方位(zeroYawRad)のみを基準合わせし、重力(+Y)基準を保ったまま
 * ジャイロ姿勢クォータニオンを正面(ワールド-Z)基準へ変換する。
 */
export function calibrateGyroQuaternion(
  zeroYawRad: number,
  currentQuat: THREE.Quaternion
): THREE.Quaternion {
  const safeYaw = Number.isFinite(zeroYawRad) ? zeroYawRad : 0;
  return new THREE.Quaternion()
    .setFromAxisAngle(WORLD_UP, -safeYaw)
    .multiply(currentQuat)
    .normalize();
}

/**
 * 正面リセット時の基準姿勢(zeroQuat)に対する現在の相対的なパン・チルト・ロール(rad)を算出する。
 */
export function computeRelativeGyroAngles(
  zeroQuat: THREE.Quaternion,
  currentQuat: THREE.Quaternion
): { yawRad: number; pitchRad: number; rollRad: number } {
  const deltaQuat = zeroQuat.clone().invert().multiply(currentQuat).normalize();
  const euler = new THREE.Euler().setFromQuaternion(deltaQuat, 'YXZ');

  const yawRad = Number.isFinite(euler.y) ? normalizeZero(euler.y) : 0;
  const pitchRad = Number.isFinite(euler.x)
    ? normalizeZero(THREE.MathUtils.clamp(euler.x, -Math.PI * 0.45, Math.PI * 0.45))
    : 0;
  const rollRad = Number.isFinite(euler.z)
    ? normalizeZero(THREE.MathUtils.clamp(euler.z, -Math.PI * 0.35, Math.PI * 0.35))
    : 0;

  return { yawRad, pitchRad, rollRad };
}

function buildLookAtQuaternion(
  camPos: THREE.Vector3,
  lookAt: THREE.Vector3,
  rollRad: number
): THREE.Quaternion {
  const safeUp = new THREE.Vector3(
    Math.sin(rollRad),
    Math.cos(rollRad),
    0
  );
  const view = new THREE.Vector3().subVectors(lookAt, camPos);
  if (view.lengthSq() < 1e-8) {
    return new THREE.Quaternion();
  }
  const dir = view.normalize();
  if (Math.abs(dir.dot(safeUp)) > 0.999) {
    safeUp.set(0, 0, 1);
  }
  const m = new THREE.Matrix4().lookAt(camPos, lookAt, safeUp);
  return new THREE.Quaternion().setFromRotationMatrix(m).normalize();
}

function extractRollRelativeToWorldUp(q: THREE.Quaternion): number {
  const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
  if (fwd.x * fwd.x + fwd.z * fwd.z <= 1e-4) {
    return 0;
  }
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
  const horizRight = new THREE.Vector3().crossVectors(fwd, WORLD_UP).normalize();
  const horizUp = new THREE.Vector3().crossVectors(horizRight, fwd).normalize();
  return normalizeZero(-Math.atan2(right.dot(horizUp), right.dot(horizRight)));
}

/**
 * カメラ姿勢とジョイスティック/WASD入力（inputX: 右+, inputY: 前+, inputHeight: 上+）から
 * 水平方向・高さ方向の自由移動オフセットを1フレーム分進める。
 */
export function stepVirtualCameraMovement(
  state: Pick<VirtualCameraState, 'moveOffsetX' | 'moveOffsetY' | 'moveOffsetZ'>,
  cameraQuaternion: THREE.Quaternion,
  inputX: number,
  inputY: number,
  inputHeight: number,
  dtSec: number,
  moveSpeedMps = 2.2,
  heightSpeedMps = 1.4
): { moveOffsetX: number; moveOffsetY: number; moveOffsetZ: number } {
  const safeDt = THREE.MathUtils.clamp(Number.isFinite(dtSec) ? dtSec : 0, 0, 0.1);
  const safeX = Number.isFinite(inputX) ? THREE.MathUtils.clamp(inputX, -1, 1) : 0;
  const safeY = Number.isFinite(inputY) ? THREE.MathUtils.clamp(inputY, -1, 1) : 0;
  const safeH = Number.isFinite(inputHeight)
    ? THREE.MathUtils.clamp(inputHeight, -1, 1)
    : 0;

  const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(cameraQuaternion);
  fwd.y = 0;
  if (fwd.lengthSq() < 1e-6) {
    const camUp = new THREE.Vector3(0, 1, 0).applyQuaternion(cameraQuaternion);
    camUp.y = 0;
    if (camUp.lengthSq() >= 1e-6) {
      fwd.copy(camUp);
    } else {
      fwd.set(0, 0, -1);
    }
  }
  fwd.normalize();

  const right = new THREE.Vector3().crossVectors(fwd, WORLD_UP);
  if (right.lengthSq() < 1e-6) {
    right.set(1, 0, 0);
  } else {
    right.normalize();
  }

  const curX = Number.isFinite(state.moveOffsetX) ? (state.moveOffsetX as number) : 0;
  const curY = Number.isFinite(state.moveOffsetY) ? (state.moveOffsetY as number) : 0;
  const curZ = Number.isFinite(state.moveOffsetZ) ? (state.moveOffsetZ as number) : 0;

  const moveStep = moveSpeedMps * safeDt;
  const dx = (fwd.x * safeY + right.x * safeX) * moveStep;
  const dz = (fwd.z * safeY + right.z * safeX) * moveStep;
  const dy = safeH * heightSpeedMps * safeDt;

  return {
    moveOffsetX: THREE.MathUtils.clamp(
      curX + dx,
      -VIRTUAL_CAM_MAX_MOVE_XZ,
      VIRTUAL_CAM_MAX_MOVE_XZ
    ),
    moveOffsetY: THREE.MathUtils.clamp(
      curY + dy,
      VIRTUAL_CAM_MIN_MOVE_Y,
      VIRTUAL_CAM_MAX_MOVE_Y
    ),
    moveOffsetZ: THREE.MathUtils.clamp(
      curZ + dz,
      -VIRTUAL_CAM_MAX_MOVE_XZ,
      VIRTUAL_CAM_MAX_MOVE_XZ
    ),
  };
}

/**
 * ベース姿勢(evaluateCameraWorkPoseの結果)にバーチャルカメラの距離・移動・向き・画角・傾きを重畳する。
 */
export function applyVirtualCameraPose(
  basePose: VirtualCameraPoseInput,
  state: VirtualCameraState
): VirtualCameraPoseOutput {
  const distScale = THREE.MathUtils.clamp(
    Number.isFinite(state.distanceScale) ? state.distanceScale : 1,
    VIRTUAL_CAM_MIN_DIST_SCALE,
    VIRTUAL_CAM_MAX_DIST_SCALE
  );
  const focalLengthMm = THREE.MathUtils.clamp(
    Math.round(Number.isFinite(state.focalLengthMm) ? state.focalLengthMm : 35),
    VIRTUAL_CAM_MIN_FOCAL_MM,
    VIRTUAL_CAM_MAX_FOCAL_MM
  );

  const offsetFromTarget = basePose.camPos.clone().sub(basePose.lookAt);
  const distScaledPos = basePose.lookAt
    .clone()
    .add(offsetFromTarget.multiplyScalar(distScale));
  const targetDist = Math.max(0.5, distScaledPos.distanceTo(basePose.lookAt));

  const moveX = THREE.MathUtils.clamp(
    Number.isFinite(state.moveOffsetX) ? (state.moveOffsetX as number) : 0,
    -VIRTUAL_CAM_MAX_MOVE_XZ,
    VIRTUAL_CAM_MAX_MOVE_XZ
  );
  const moveY = THREE.MathUtils.clamp(
    Number.isFinite(state.moveOffsetY) ? (state.moveOffsetY as number) : 0,
    VIRTUAL_CAM_MIN_MOVE_Y,
    VIRTUAL_CAM_MAX_MOVE_Y
  );
  const moveZ = THREE.MathUtils.clamp(
    Number.isFinite(state.moveOffsetZ) ? (state.moveOffsetZ as number) : 0,
    -VIRTUAL_CAM_MAX_MOVE_XZ,
    VIRTUAL_CAM_MAX_MOVE_XZ
  );

  const camPos = distScaledPos.clone();
  camPos.x += moveX;
  camPos.z += moveZ;
  camPos.y = Math.max(VIRTUAL_CAM_MIN_FLOOR_Y, camPos.y + moveY);
  const actualMoveDelta = camPos.clone().sub(distScaledPos);
  const translatedLookAt = basePose.lookAt.clone().add(actualMoveDelta);

  if (state.gyroQuat) {
    const baseView = basePose.lookAt.clone().sub(basePose.camPos);
    const baseYawRad =
      baseView.x * baseView.x + baseView.z * baseView.z > 1e-6
        ? Math.atan2(-baseView.x, -baseView.z)
        : 0;

    const quaternion = new THREE.Quaternion()
      .setFromAxisAngle(WORLD_UP, baseYawRad)
      .multiply(state.gyroQuat)
      .normalize();
    const lookAt = camPos
      .clone()
      .add(new THREE.Vector3(0, 0, -targetDist).applyQuaternion(quaternion));
    const rollRad = extractRollRelativeToWorldUp(quaternion);

    return {
      camPos,
      lookAt,
      quaternion,
      rollRad,
      fov: focalMmToFovDeg(focalLengthMm),
      focalLengthMm,
    };
  }

  const clampedBaseRoll = THREE.MathUtils.clamp(
    basePose.rollRad,
    -Math.PI * 0.4,
    Math.PI * 0.4
  );

  const isDragNeutral =
    Math.abs(state.yawRad) <= 1e-6 &&
    Math.abs(state.pitchRad) <= 1e-6 &&
    Math.abs(state.rollRad) <= 1e-6;

  if (isDragNeutral) {
    const lookAt = translatedLookAt;
    const quaternion = buildLookAtQuaternion(camPos, lookAt, clampedBaseRoll);
    return {
      camPos,
      lookAt,
      quaternion,
      rollRad: normalizeZero(clampedBaseRoll),
      fov: focalMmToFovDeg(focalLengthMm),
      focalLengthMm,
    };
  }

  const baseQuat = buildLookAtQuaternion(
    camPos,
    translatedLookAt,
    clampedBaseRoll
  );
  const clampedPitch = THREE.MathUtils.clamp(
    state.pitchRad,
    -Math.PI * 0.45,
    Math.PI * 0.45
  );
  const quaternion = new THREE.Quaternion()
    .setFromAxisAngle(WORLD_UP, state.yawRad)
    .multiply(baseQuat)
    .multiply(new THREE.Quaternion().setFromAxisAngle(X_AXIS, clampedPitch))
    .multiply(new THREE.Quaternion().setFromAxisAngle(Z_AXIS, -state.rollRad))
    .normalize();

  const lookAt = camPos
    .clone()
    .add(new THREE.Vector3(0, 0, -targetDist).applyQuaternion(quaternion));
  const rollRad = THREE.MathUtils.clamp(
    clampedBaseRoll + state.rollRad,
    -Math.PI * 0.4,
    Math.PI * 0.4
  );

  return {
    camPos,
    lookAt,
    quaternion,
    rollRad: normalizeZero(rollRad),
    fov: focalMmToFovDeg(focalLengthMm),
    focalLengthMm,
  };
}

/**
 * バーチャルカメラの現在状態をショット固有のCameraAdjustmentに変換する。
 * デフォルト値と一致するフィールドは省略される。
 */
export function virtualCameraToAdjustment(
  state: VirtualCameraState,
  baseAdjust?: CameraAdjustment,
  defaultFocalMm?: number
): CameraAdjustment {
  const result: CameraAdjustment = {};

  let yawRad = state.yawRad;
  let pitchRad = state.pitchRad;
  let rollRad = state.rollRad;

  if (state.gyroQuat) {
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(state.gyroQuat);
    yawRad = extractHorizontalYawRad(state.gyroQuat);
    pitchRad = Math.asin(THREE.MathUtils.clamp(fwd.y, -1, 1));
    rollRad = extractRollRelativeToWorldUp(state.gyroQuat);
  }

  const moveYOffset = Number.isFinite(state.moveOffsetY)
    ? (state.moveOffsetY as number)
    : 0;
  const combinedHeight = THREE.MathUtils.clamp(
    (baseAdjust?.heightOffset ?? 0) + moveYOffset,
    -0.9,
    1.5
  );
  const roundedHeight = Math.round(combinedHeight * 100) / 100;
  if (Math.abs(roundedHeight) >= 0.005) {
    result.heightOffset = Number(roundedHeight.toFixed(2));
  }

  const combinedDist = THREE.MathUtils.clamp(
    (baseAdjust?.distanceScale ?? 1.0) * state.distanceScale,
    VIRTUAL_CAM_MIN_DIST_SCALE,
    VIRTUAL_CAM_MAX_DIST_SCALE
  );
  const roundedDist = Math.round(combinedDist * 20) / 20;
  if (Math.abs(roundedDist - 1.0) >= 0.005) {
    result.distanceScale = Number(roundedDist.toFixed(2));
  }

  const combinedAzimuth = THREE.MathUtils.clamp(
    Math.round(
      THREE.MathUtils.radToDeg(yawRad) + (baseAdjust?.azimuthOffsetDeg ?? 0)
    ),
    -180,
    180
  );
  if (Math.abs(combinedAzimuth) >= 1) {
    result.azimuthOffsetDeg = combinedAzimuth;
  }

  const pitchMeters =
    Math.tan(THREE.MathUtils.clamp(pitchRad, -1.0, 1.0)) * 2.0;
  const combinedTilt = THREE.MathUtils.clamp(
    pitchMeters + (baseAdjust?.tiltOffset ?? 0),
    -1.2,
    1.5
  );
  const roundedTilt = Math.round(combinedTilt * 20) / 20;
  if (Math.abs(roundedTilt) >= 0.005) {
    result.tiltOffset = Number(roundedTilt.toFixed(2));
  }

  const clampedFocal = Math.round(
    THREE.MathUtils.clamp(
      state.focalLengthMm,
      VIRTUAL_CAM_MIN_FOCAL_MM,
      VIRTUAL_CAM_MAX_FOCAL_MM
    )
  );
  if (defaultFocalMm === undefined || clampedFocal !== defaultFocalMm) {
    result.focalLengthMm = clampedFocal;
  }

  const combinedRoll = THREE.MathUtils.clamp(
    Math.round(
      THREE.MathUtils.radToDeg(rollRad) + (baseAdjust?.rollOffsetDeg ?? 0)
    ),
    -25,
    25
  );
  if (Math.abs(combinedRoll) >= 1) {
    result.rollOffsetDeg = combinedRoll;
  }

  return result;
}
