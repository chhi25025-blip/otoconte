import { describe, expect, it } from 'vitest';
import { evaluateCameraWorkPose } from '../../components/CameraWorkStudio3D';
import {
  resolveLocationBackdrop,
  resolveTimeOfDay,
} from '../studio3dScene';
import { PlannedShot } from '../../types';

function createMockShot(overrides: Partial<PlannedShot> = {}): PlannedShot {
  return {
    id: 'test-shot',
    templateId: 'test-tpl',
    section: 'build',
    durationSec: 2,
    shortTitle: 'テストショット',
    text: 'テスト用の説明文',
    shotSize: 'ミドル',
    focalLength: '35mm',
    orientation: 'front-view',
    angle: 'eye-level',
    compositionRule: '三分割構図',
    cameraWorkId: 'fix',
    cameraWorkName: 'フィックス',
    cameraWorkReason: 'テスト理由',
    ambientNote: '',
    lightingNote: '',
    transitionNote: '',
    stageType: 'person',
    includesPerson: true,
    isEssential: false,
    done: false,
    ...overrides,
  };
}

describe('evaluateCameraWorkPose physical limits & FOV-relative motion', () => {
  it('keeps 85mm 超寄り table tilt-up and dolly-tilt-up within natural tabletop framing', () => {
    for (const cameraWorkId of ['tilt-up', 'dolly-tilt-up'] as const) {
      const shot = createMockShot({
        cameraWorkId,
        shotSize: '超寄り',
        focalLength: '85mm',
        orientation: 'hands-detail',
        stageType: 'table',
        durationSec: 2,
        includesPerson: false,
      });

      const startPose = evaluateCameraWorkPose(shot, 'table', 0, false, false);
      const endPose = evaluateCameraWorkPose(shot, 'table', 1, false, false);

      expect(startPose.lookAt.y).toBeGreaterThanOrEqual(0.7);
      expect(startPose.lookAt.y).toBeLessThanOrEqual(1.35);
      expect(endPose.lookAt.y).toBeGreaterThanOrEqual(0.7);
      expect(endPose.lookAt.y).toBeLessThanOrEqual(1.35);
      expect(endPose.lookAt.y).toBeGreaterThan(startPose.lookAt.y);
    }
  });

  it('caps wide-shot arc-circle speed in short 2s cuts while allowing larger travel in 5s cuts', () => {
    const measureArcPathLength = (durationSec: number) => {
      const shot = createMockShot({
        cameraWorkId: 'arc-circle',
        shotSize: '引き',
        focalLength: '35mm',
        orientation: 'front-view',
        stageType: 'person',
        durationSec,
      });
      const steps = 20;
      let total = 0;
      let prev = evaluateCameraWorkPose(shot, 'person', 0, true, false).camPos;
      for (let i = 1; i <= steps; i++) {
        const cur = evaluateCameraWorkPose(
          shot,
          'person',
          i / steps,
          true,
          false
        ).camPos;
        total += cur.distanceTo(prev);
        prev = cur;
      }
      return total;
    };

    const arc2s = measureArcPathLength(2);
    const arc5s = measureArcPathLength(5);

    expect(arc2s / 2).toBeLessThanOrEqual(1.7);
    expect(arc5s).toBeGreaterThan(arc2s);
  });

  it('scales truck-slide travel proportionally between 超寄り and 引き', () => {
    const closeShot = createMockShot({
      cameraWorkId: 'truck-slide',
      shotSize: '超寄り',
      focalLength: '85mm',
      orientation: 'hands-detail',
      stageType: 'table',
      durationSec: 2,
      includesPerson: false,
    });
    const wideShot = createMockShot({
      cameraWorkId: 'truck-slide',
      shotSize: '引き',
      focalLength: '35mm',
      orientation: 'front-view',
      stageType: 'person',
      durationSec: 2,
      includesPerson: true,
    });

    const closeStart = evaluateCameraWorkPose(closeShot, 'table', 0, false, false);
    const closeEnd = evaluateCameraWorkPose(closeShot, 'table', 1, false, false);
    const closeTravel = closeEnd.camPos.distanceTo(closeStart.camPos);

    const wideStart = evaluateCameraWorkPose(wideShot, 'person', 0, true, false);
    const wideEnd = evaluateCameraWorkPose(wideShot, 'person', 1, true, false);
    const wideTravel = wideEnd.camPos.distanceTo(wideStart.camPos);

    expect(closeTravel).toBeLessThanOrEqual(0.65);
    expect(wideTravel).toBeGreaterThan(1.5);
    expect(wideTravel).toBeLessThanOrEqual(2.6);
  });

  it('produces subtle organic sway without large drift for handheld', () => {
    const shot = createMockShot({
      cameraWorkId: 'handheld',
      shotSize: 'ミドル',
      focalLength: '35mm',
      durationSec: 3,
    });

    const p0 = evaluateCameraWorkPose(shot, 'person', 0, true, false);
    const pMid = evaluateCameraWorkPose(shot, 'person', 0.125, true, false);
    const pEnd = evaluateCameraWorkPose(shot, 'person', 1, true, false);

    expect(pMid.camPos.distanceTo(p0.camPos)).toBeGreaterThan(0.01);
    expect(pEnd.camPos.distanceTo(p0.camPos)).toBeLessThan(0.45);
  });

  it('pulls back while narrowing FOV to maintain subject size during dolly-zoom', () => {
    const shot = createMockShot({
      cameraWorkId: 'dolly-zoom',
      shotSize: 'ミドル',
      focalLength: '35mm',
      durationSec: 3,
    });

    const p0 = evaluateCameraWorkPose(shot, 'person', 0, true, false);
    const p1 = evaluateCameraWorkPose(shot, 'person', 1, true, false);

    expect(p1.camPos.distanceTo(p1.lookAt)).toBeGreaterThan(
      p0.camPos.distanceTo(p0.lookAt) + 0.5
    );
    expect(p1.fov).toBeLessThan(p0.fov);
  });

  it('resolves appropriate 3D backdrop per locationTag, shot cue, and table stageType', () => {
    expect(resolveLocationBackdrop(['山・高原', 'カフェ・室内'], 'landscape')).toBe(
      'mountain'
    );
    expect(resolveLocationBackdrop(['山・高原', 'カフェ・室内'], 'table')).toBe(
      'cafe-interior'
    );
    expect(
      resolveLocationBackdrop(['山・高原', 'カフェ・室内'], 'street', {
        shortTitle: 'カフェの入口・外観',
        text: 'おしゃれなカフェに入る前の外観カット',
        orientation: 'architecture-space',
        section: 'intro',
      })
    ).toBe('cafe-entrance');
    expect(
      resolveLocationBackdrop(['カフェ・室内'], 'street', {
        shortTitle: '路地裏の導入',
        text: '入口をくぐる',
        orientation: 'architecture-space',
        section: 'intro',
      })
    ).toBe('cafe-entrance');
    expect(resolveLocationBackdrop(['カフェ・室内'], 'table')).toBe(
      'cafe-interior'
    );
    expect(resolveLocationBackdrop(['街'], 'landscape')).toBe('city');
    expect(resolveLocationBackdrop(['海'], 'landscape')).toBe('sea');
    expect(resolveLocationBackdrop(['夜景', '街'], 'street')).toBe('night-city');
    expect(resolveLocationBackdrop(['神社・お寺'], 'street')).toBe('shrine');
    expect(resolveLocationBackdrop(['駅・電車'], 'person')).toBe('station');
    expect(resolveLocationBackdrop(['山・高原'], 'landscape')).toBe('mountain');
  });

  it('never leaks sea or unintended backdrops outside selected locationTags', () => {
    expect(
      resolveLocationBackdrop(['山・高原'], 'landscape', {
        shortTitle: '空8割・水平線の超引き',
        text: '16mm超広角で海や稜線を置く',
        orientation: 'landscape-only',
        section: 'intro',
      })
    ).toBe('mountain');
    expect(
      resolveLocationBackdrop(['街'], 'street', {
        shortTitle: '水平線への抜け感',
        text: '波のように流れる人混み',
        orientation: 'architecture-space',
        section: 'build',
      })
    ).toBe('city');
  });

  it('resolves time of day defaults and explicit overrides', () => {
    expect(resolveTimeOfDay(undefined, ['夜景', '街'])).toBe('night');
    expect(resolveTimeOfDay(undefined, ['海'])).toBe('day');
    expect(resolveTimeOfDay('sunset', ['山・高原'])).toBe('sunset');
    expect(resolveTimeOfDay('morning', ['夜景'])).toBe('morning');
  });

  it('keeps nature-detail rack-focus framing at eye level toward horizon instead of pitching at empty floor', () => {
    const shot = createMockShot({
      cameraWorkId: 'rack-focus',
      shotSize: '超寄り',
      focalLength: '85mm',
      orientation: 'nature-detail',
      angle: 'eye-level',
      stageType: 'landscape',
      durationSec: 2,
      includesPerson: false,
    });

    const pose = evaluateCameraWorkPose(shot, 'landscape', 0.5, false, false);
    expect(pose.lookAt.y).toBeGreaterThanOrEqual(1.1);
    expect(Math.abs(pose.camPos.y - pose.lookAt.y)).toBeLessThanOrEqual(0.35);
  });

  it('lowers 3D camera height to waist level (~0.92m) when shot text specifies waist-level framing', () => {
    const eyeShot = createMockShot({
      shotSize: 'ミドル',
      angle: 'eye-level',
      orientation: 'from-behind',
      shortTitle: '後ろ姿の歩き',
      text: '被写体の背後から歩く',
    });
    const waistShot = createMockShot({
      shotSize: 'ミドル',
      angle: 'eye-level',
      orientation: 'from-behind',
      shortTitle: 'ウエストレベル追従',
      text: 'カメラをウエストレベル（腰の高さ）に構えて後ろを歩く',
    });

    const eyePose = evaluateCameraWorkPose(eyeShot, 'person', 0.5, true, false);
    const waistPose = evaluateCameraWorkPose(waistShot, 'person', 0.5, true, false);

    expect(eyePose.camPos.y).toBeCloseTo(1.38, 1);
    expect(waistPose.camPos.y).toBeCloseTo(0.92, 1);
    expect(waistPose.camPos.y).toBeLessThan(eyePose.camPos.y - 0.3);
  });

  it('aligns camera strictly along -Z forward heading when alignForwardToHeading is enabled', () => {
    const shot = createMockShot({
      shotSize: 'ミドル',
      orientation: 'hands-detail',
      stageType: 'table',
      cameraWorkId: 'fix',
      includesPerson: false,
    });

    const pose = evaluateCameraWorkPose(
      shot,
      'table',
      0.5,
      false,
      false,
      undefined,
      true
    );
    expect(pose.camPos.x).toBeCloseTo(0, 4);
    expect(pose.lookAt.x).toBeCloseTo(0, 4);
    expect(pose.lookAt.z).toBeLessThan(pose.camPos.z);
    expect(pose.camPos.z).toBeLessThanOrEqual(3.25);
  });

  it('frames a seated person from across the cafe table for table-across camera work', () => {
    const shot = createMockShot({
      cameraWorkId: 'table-across',
      shotSize: 'ミドル',
      focalLength: '35mm',
      orientation: 'front-view',
      angle: 'eye-level',
      stageType: 'person',
      includesPerson: true,
    });

    const pose = evaluateCameraWorkPose(shot, 'person', 0.5, true, false);
    expect(pose.camPos.y).toBeGreaterThanOrEqual(1.1);
    expect(pose.camPos.y).toBeLessThanOrEqual(1.3);
    expect(pose.camPos.z).toBeGreaterThanOrEqual(1.25);
    expect(pose.lookAt.z).toBe(0);

    const backdrop = resolveLocationBackdrop(['海'], 'person', {
      shortTitle: shot.shortTitle,
      text: shot.text,
      orientation: shot.orientation,
      section: shot.section,
      cameraWorkId: shot.cameraWorkId,
      shotSize: shot.shotSize,
    });
    expect(backdrop).toBe('cafe-interior');
  });
});
