import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  applyVirtualCameraPose,
  computeRelativeGyroAngles,
  createDefaultVirtualCameraState,
  deviceOrientationToQuaternion,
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
    });
    expect(zoomedPanned.fov).toBeLessThan(neutralOut.fov);
    expect(zoomedPanned.lookAt.x).not.toBeCloseTo(basePose.lookAt.x, 2);
    expect(zoomedPanned.lookAt.y).toBeGreaterThan(basePose.lookAt.y);
    expect(zoomedPanned.camPos.distanceTo(basePose.lookAt)).toBeCloseTo(
      basePose.camPos.distanceTo(basePose.lookAt) * 0.7,
      4
    );
  });

  it('clamps virtualCameraToAdjustment fields and omits neutral defaults', () => {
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
  });
});
