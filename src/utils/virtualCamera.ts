import * as THREE from 'three';
import { focalMmToFovDeg } from '../data/knowledgeBase';
import { CameraAdjustment } from '../types';

export const VIRTUAL_CAM_MIN_FOCAL_MM = 14;
export const VIRTUAL_CAM_MAX_FOCAL_MM = 105;
export const VIRTUAL_CAM_MIN_DIST_SCALE = 0.5;
export const VIRTUAL_CAM_MAX_DIST_SCALE = 1.8;
export const VIRTUAL_CAM_FOCAL_PRESETS = [16, 24, 35, 50, 85] as const;

export interface VirtualCameraState {
  yawRad: number;
  pitchRad: number;
  rollRad: number;
  focalLengthMm: number;
  distanceScale: number;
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
  rollRad: number;
  fov: number;
  focalLengthMm: number;
}

const WORLD_UP = new THREE.Vector3(0, 1, 0);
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

/**
 * ベース姿勢(evaluateCameraWorkPoseの結果)にバーチャルカメラの距離・向き・画角・ロールを重畳する。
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
  const camPos = basePose.lookAt
    .clone()
    .add(offsetFromTarget.multiplyScalar(distScale));

  const viewVec = basePose.lookAt.clone().sub(camPos);
  let lookAt = basePose.lookAt.clone();

  if (
    viewVec.lengthSq() > 1e-8 &&
    (Math.abs(state.yawRad) > 1e-6 || Math.abs(state.pitchRad) > 1e-6)
  ) {
    const forward = viewVec.clone().normalize();
    const right = new THREE.Vector3().crossVectors(forward, WORLD_UP);
    if (right.lengthSq() < 1e-6) {
      right.set(1, 0, 0);
    } else {
      right.normalize();
    }
    const clampedPitch = THREE.MathUtils.clamp(
      state.pitchRad,
      -Math.PI * 0.45,
      Math.PI * 0.45
    );
    const rotQuat = new THREE.Quaternion()
      .setFromAxisAngle(WORLD_UP, state.yawRad)
      .multiply(new THREE.Quaternion().setFromAxisAngle(right, clampedPitch));
    lookAt = camPos.clone().add(viewVec.applyQuaternion(rotQuat));
  }

  const rollRad = THREE.MathUtils.clamp(
    basePose.rollRad + state.rollRad,
    -Math.PI * 0.4,
    Math.PI * 0.4
  );

  return {
    camPos,
    lookAt,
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

  if (
    baseAdjust?.heightOffset !== undefined &&
    Math.abs(baseAdjust.heightOffset) >= 0.005
  ) {
    result.heightOffset = Number(
      THREE.MathUtils.clamp(baseAdjust.heightOffset, -0.9, 1.5).toFixed(2)
    );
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
      THREE.MathUtils.radToDeg(state.yawRad) +
        (baseAdjust?.azimuthOffsetDeg ?? 0)
    ),
    -180,
    180
  );
  if (Math.abs(combinedAzimuth) >= 1) {
    result.azimuthOffsetDeg = combinedAzimuth;
  }

  const pitchMeters =
    Math.tan(THREE.MathUtils.clamp(state.pitchRad, -1.0, 1.0)) * 2.0;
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
      THREE.MathUtils.radToDeg(state.rollRad) +
        (baseAdjust?.rollOffsetDeg ?? 0)
    ),
    -25,
    25
  );
  if (Math.abs(combinedRoll) >= 1) {
    result.rollOffsetDeg = combinedRoll;
  }

  return result;
}
