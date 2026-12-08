import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  VIRTUAL_CAM_MIN_FLOOR_Y,
  applyVirtualCameraPose,
  calibrateGyroQuaternion,
  computeRelativeGyroAngles,
  createDefaultVirtualCameraState,
  deviceOrientationToQuaternion,
  extractHorizontalYawRad,
  stepVirtualCameraMovement,
  virtualCameraToAdjustment,
} from '../virtualCamera';

describe('virtualCamera', () => {
  it('returns zero relative angles when current orientation matches zero calibration', () => {
    const zeroQuat = deviceOrientationToQuaternion(45, 85, 10, 0);
    const rel = computeRelativeGyroAngles(zeroQuat, zeroQuat.clone());

    expect(rel.yawRad).toBe(0);
    expect(rel.pitchRad).toBe(0);
    expect(rel.rollRad).toBe(0);
  });

  it('tracks gyro pan cleanly without NaN or gimbal flips in both portrait (0deg) and landscape (90deg)', () => {
    for (const screenAngle of [0, 90]) {
      const zeroQuat = deviceOrientationToQuaternion(0, 90, 0, screenAngle);
      const pannedQuat = deviceOrientationToQuaternion(30, 90, 0, screenAngle);
      const rel = computeRelativeGyroAngles(zeroQuat, pannedQuat);

      expect(Number.isFinite(rel.yawRad)).toBe(true);
      expect(Number.isFinite(rel.pitchRad)).toBe(true);
      expect(Number.isFinite(rel.rollRad)).toBe(true);
      const totalRotationDeg = THREE.MathUtils.radToDeg(
        Math.hypot(rel.yawRad, rel.pitchRad, rel.rollRad)
      );
      expect(totalRotationDeg).toBeCloseTo(30, 1);
    }

    // Upright portrait pan produces dominant yaw
    const zeroPortrait = deviceOrientationToQuaternion(0, 90, 0, 0);
    const panPortrait = deviceOrientationToQuaternion(25, 90, 0, 0);
    const relPortrait = computeRelativeGyroAngles(zeroPortrait, panPortrait);
    expect(THREE.MathUtils.radToDeg(relPortrait.yawRad)).toBeCloseTo(25, 1);
    expect(Math.abs(relPortrait.pitchRad)).toBeLessThan(0.01);
  });

  it('preserves base pose when state is neutral and changes FOV and lookAt on zoom/pan', () => {
    const basePose = {
      camPos: new THREE.Vector3(0, 1.5, 3),
      lookAt: new THREE.Vector3(0, 1.4, 0),
      rollRad: 0.05,
      fov: 38,
    };

    const neutral = createDefaultVirtualCameraState(35, 1.0);
    const neutralOut = applyVirtualCameraPose(basePose, neutral);
    expect(neutralOut.camPos.distanceTo(basePose.camPos)).toBeLessThan(1e-6);
    expect(neutralOut.lookAt.distanceTo(basePose.lookAt)).toBeLessThan(1e-6);
    expect(neutralOut.rollRad).toBeCloseTo(basePose.rollRad, 5);

    const zoomedPanned = applyVirtualCameraPose(basePose, {
      yawRad: THREE.MathUtils.degToRad(30),
      pitchRad: THREE.MathUtils.degToRad(10),
      rollRad: 0,
      focalLengthMm: 85,
      distanceScale: 0.7,
      gyroQuat: null,
    });
    expect(zoomedPanned.fov).toBeLessThan(neutralOut.fov);
    expect(zoomedPanned.lookAt.x).not.toBeCloseTo(basePose.lookAt.x, 2);
    expect(zoomedPanned.lookAt.y).toBeGreaterThan(basePose.lookAt.y);
    expect(zoomedPanned.camPos.distanceTo(basePose.lookAt)).toBeCloseTo(
      basePose.camPos.distanceTo(basePose.lookAt) * 0.7,
      4
    );
  });

  it('avoids straight-down gimbal flip and restores level horizon when returning upright', () => {
    const basePose = {
      camPos: new THREE.Vector3(0, 1.5, 3),
      lookAt: new THREE.Vector3(0, 1.4, 0),
      rollRad: 0,
      fov: 38,
    };

    // カメラ起動時にユーザーが少し傾けて持っていた状態 (beta=65°, gamma=15°, alpha=40°)
    const initialGrip = deviceOrientationToQuaternion(40, 65, 15, 0);
    const zeroYawRad = extractHorizontalYawRad(initialGrip);

    // 真下(beta=0°)を向いたとき、視線が垂直真下を向き右軸が反転しないこと
    const straightDownRaw = deviceOrientationToQuaternion(40, 0, 0, 0);
    const straightDownCalibrated = calibrateGyroQuaternion(
      zeroYawRad,
      straightDownRaw
    );
    const downPose = applyVirtualCameraPose(basePose, {
      ...createDefaultVirtualCameraState(35, 1.0),
      gyroQuat: straightDownCalibrated,
    });
    const downFwd = new THREE.Vector3(0, 0, -1).applyQuaternion(
      downPose.quaternion
    );
    expect(downFwd.y).toBeCloseTo(-1, 5);
    expect(Number.isFinite(downPose.quaternion.x)).toBe(true);
    expect(Number.isFinite(downPose.quaternion.w)).toBe(true);

    // その後スマホを水平・垂直正面 (beta=90°, gamma=0°) に戻すと、カメラ上方向が世界真上 (0,1,0) に戻ること
    const uprightRaw = deviceOrientationToQuaternion(40, 90, 0, 0);
    const uprightCalibrated = calibrateGyroQuaternion(zeroYawRad, uprightRaw);
    const uprightPose = applyVirtualCameraPose(basePose, {
      ...createDefaultVirtualCameraState(35, 1.0),
      gyroQuat: uprightCalibrated,
    });
    const uprightUp = new THREE.Vector3(0, 1, 0).applyQuaternion(
      uprightPose.quaternion
    );
    expect(uprightUp.y).toBeCloseTo(1, 5);
    expect(Math.abs(uprightUp.x)).toBeLessThan(1e-5);
    expect(Math.abs(uprightPose.rollRad)).toBeLessThan(1e-5);
  });

  it('clamps virtualCameraToAdjustment fields for both drag and gyroQuat states', () => {
    const neutralAdj = virtualCameraToAdjustment(
      createDefaultVirtualCameraState(35, 1.0),
      undefined,
      35
    );
    expect(neutralAdj).toEqual({});

    const extremeAdj = virtualCameraToAdjustment(
      {
        yawRad: THREE.MathUtils.degToRad(240),
        pitchRad: THREE.MathUtils.degToRad(60),
        rollRad: THREE.MathUtils.degToRad(-40),
        focalLengthMm: 200,
        distanceScale: 3.0,
        gyroQuat: null,
      },
      { heightOffset: 0.25 },
      35
    );

    expect(extremeAdj.distanceScale).toBe(1.8);
    expect(extremeAdj.focalLengthMm).toBe(105);
    expect(extremeAdj.rollOffsetDeg).toBe(-25);
    expect(extremeAdj.tiltOffset).toBe(1.5);
    expect(extremeAdj.heightOffset).toBe(0.25);
    expect(extremeAdj.azimuthOffsetDeg).toBeGreaterThanOrEqual(-180);
    expect(extremeAdj.azimuthOffsetDeg).toBeLessThanOrEqual(180);

    // gyroQuat設定時にも真下でNaNにならず保存できること
    const straightDownGyro = calibrateGyroQuaternion(
      0,
      deviceOrientationToQuaternion(0, 0, 0, 0)
    );
    const downAdj = virtualCameraToAdjustment(
      {
        ...createDefaultVirtualCameraState(50, 1.0),
        gyroQuat: straightDownGyro,
      },
      undefined,
      35
    );
    expect(downAdj.focalLengthMm).toBe(50);
    expect(Number.isFinite(downAdj.tiltOffset)).toBe(true);
    expect(downAdj.rollOffsetDeg).toBeUndefined();
  });

  it('steps horizontal & height movement along camera facing direction and clamps floor height', () => {
    const baseState = createDefaultVirtualCameraState(35, 1.0);
    const identityQuat = new THREE.Quaternion();

    // 正面(identity: -Z向き)へ前進(inputY=+1)＋上昇(inputHeight=+1)
    const forwardStep = stepVirtualCameraMovement(
      baseState,
      identityQuat,
      0,
      1,
      1,
      0.1,
      2.0,
      1.0
    );
    expect(forwardStep.moveOffsetX).toBeCloseTo(0, 5);
    expect(forwardStep.moveOffsetZ).toBeCloseTo(-0.2, 5);
    expect(forwardStep.moveOffsetY).toBeCloseTo(0.1, 5);

    // 左へ90°回転した姿勢(Ry(+90°): -X向き)で前進(inputY=+1)すると -X方向へ進むこと
    const rotatedLeftQuat = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 1, 0),
      Math.PI / 2
    );
    const rotatedForwardStep = stepVirtualCameraMovement(
      baseState,
      rotatedLeftQuat,
      0,
      1,
      0,
      0.1,
      2.0,
      1.0
    );
    expect(rotatedForwardStep.moveOffsetX).toBeCloseTo(-0.2, 5);
    expect(Math.abs(rotatedForwardStep.moveOffsetZ)).toBeLessThan(1e-5);

    // 大きく下げても床めり込み防止(>= VIRTUAL_CAM_MIN_FLOOR_Y)が効くこと & 保存時はheightOffsetに反映されること
    const basePose = {
      camPos: new THREE.Vector3(0, 0.5, 3),
      lookAt: new THREE.Vector3(0, 0.5, 0),
      rollRad: 0,
      fov: 38,
    };
    const lowPose = applyVirtualCameraPose(basePose, {
      ...baseState,
      moveOffsetX: 1.0,
      moveOffsetY: -1.0,
      moveOffsetZ: -0.5,
    });
    expect(lowPose.camPos.y).toBe(VIRTUAL_CAM_MIN_FLOOR_Y);
    expect(lowPose.camPos.x).toBeCloseTo(1.0, 5);
    expect(lowPose.camPos.z).toBeCloseTo(2.5, 5);
    expect(lowPose.lookAt.x).toBeCloseTo(1.0, 5);

    const savedWithHeight = virtualCameraToAdjustment(
      { ...baseState, moveOffsetY: 0.45 },
      { heightOffset: 0.2 },
      35
    );
    expect(savedWithHeight.heightOffset).toBe(0.65);
  });
});
