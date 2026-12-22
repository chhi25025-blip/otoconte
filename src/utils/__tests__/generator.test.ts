import { describe, expect, it } from 'vitest';
import {
  PERSON_ORIENTATIONS,
  focalMmToFovDeg,
  getCameraWorkById,
  isShotWithPerson,
} from '../../data/knowledgeBase';
import {
  GenerationInput,
  assignSpotsToSegments,
  calculateSectionDurations,
  createInitialSampleProjects,
  generateAllPatterns,
  generateShotsForPattern,
  parseAiResponseToShots,
  regenerateProjectForTrimRange,
  regenerateProjectFromAudio,
} from '../generator';
import {
  createCustomTemplateFromShot,
  parseMvShotPatternsFromText,
} from '../customTemplates';
import {
  deriveCutSegmentsFromWaveform,
  sliceWaveformForTrimRange,
} from '../audioWaveform';
import {
  SAMPLE_TABITOMO_SHARE_URL,
  analyzeSolarLighting,
  parseTabitomoShareInput,
} from '../tabitomo';

describe('OtoConte v2.3 Composition Variety, Audio Trimming & Timeline Tests', () => {
  const sampleInput: GenerationInput = {
    title: 'テスト海辺Vlog',
    scopeMode: 'single-spot',
    aspectRatio: '16:9',
    locationTags: ['海'],
    subject: '恋人・パートナー',
    durationSec: 30,
    bpm: 92,
    climaxDropSec: 13.5,
    emotions: ['切ない', 'きらきら'],
    tone: 'dark',
    emotionCurve: 'deepen',
  };

  it('guarantees zero consecutive duplicates in orientation and shotSize, with restrained camera movement', () => {
    const patterns = generateAllPatterns(sampleInput);

    for (const key of ['A', 'B', 'C'] as const) {
      const shots = patterns[key].shots;
      expect(shots.length).toBeGreaterThanOrEqual(5);

      const totalSec = Number(
        shots.reduce((acc, s) => acc + s.durationSec, 0).toFixed(1)
      );
      expect(totalSec).toBe(sampleInput.durationSec);

      // 隣り合う2つのカットで「被写体の向き(orientation)」や「画角サイズ(shotSize)」が絶対に2連続しないこと
      for (let i = 1; i < shots.length; i++) {
        expect(shots[i].orientation).not.toBe(shots[i - 1].orientation);
        expect(shots[i].shotSize).not.toBe(shots[i - 1].shotSize);
      }

      // 標準設定(medium)ではカメラワークありのカットと静止系カットがバランスよく含まれること
      const movingCount = shots.filter(
        (s) => !getCameraWorkById(s.cameraWorkId).isStatic
      ).length;
      expect(movingCount).toBeGreaterThanOrEqual(2);
    }
  });

  it('recalculates cut positions when audio file is loaded or trim range (In/Out) is changed', () => {
    const initialProject = createInitialSampleProjects()[0];
    const mockFullWaveform = Array.from({ length: 240 }, (_, i) =>
      i > 80 && i < 160 ? 0.9 : 0.25
    );

    const loaded = regenerateProjectFromAudio(initialProject, {
      fileName: 'full_song.mp3',
      fullDurationSec: 180,
      fullPeaks: mockFullWaveform,
      trimStartSec: 45,
      durationSec: 30,
      peaks: mockFullWaveform.slice(60, 100),
      suggestedClimaxSec: 14,
      estimatedBpm: 112,
      objectUrl: 'blob:mock',
    });

    expect(loaded.audioTrimStartSec).toBe(45);
    expect(loaded.durationSec).toBe(30);

    // 後から曲の使う区間を 60秒地点〜45秒間 に伸ばしたときに再逆算されること
    const retimed = regenerateProjectForTrimRange(loaded, 60, 45);
    expect(retimed.audioTrimStartSec).toBe(60);
    expect(retimed.durationSec).toBe(45);
    const sum = Number(
      retimed.shots.reduce((acc, s) => acc + s.durationSec, 0).toFixed(1)
    );
    expect(sum).toBe(45);
  });

  it('aligns intro + build durations with climaxDropSec when specified', () => {
    const secDurations = calculateSectionDurations(30, 13.5, 'A');
    expect(secDurations.intro + secDurations.build).toBeCloseTo(13.5, 0);
  });

  it('decodes Tabitomo tripShare URL and calculates solar lighting windows', () => {
    const parsed = parseTabitomoShareInput(SAMPLE_TABITOMO_SHARE_URL);
    expect(parsed).not.toBeNull();
    expect(parsed?.title).toBe('軽井沢ドライブ旅行');

    const solar = analyzeSolarLighting(
      '2026-11-30',
      '15:30',
      36.3575,
      138.6358
    );
    expect(solar.sunsetTime).toMatch(/^\d{2}:\d{2}$/);
  });

  it('parses external AI response JSON block into PlannedShot array', () => {
    const basePatterns = generateAllPatterns(sampleInput);
    const mockAiText = `
\`\`\`json
[
  {
    "section": "intro",
    "durationSec": 5,
    "shotSize": "超引き",
    "focalLength": "16mm",
    "orientation": "landscape-only",
    "angle": "eye-level",
    "cameraWorkId": "fix",
    "shortTitle": "水平線の超引き",
    "text": "空8割の三分割構図"
  }
]
\`\`\`
`;
    const parsedShots = parseAiResponseToShots(mockAiText, basePatterns.A.shots);
    expect(parsedShots).not.toBeNull();
    expect(parsedShots?.[0].shotSize).toBe('超引き');
    expect(parsedShots?.[0].focalLength).toBe('16mm');
  });

  it('generates zero person-only shots when subject is 風景のみ while preserving cut rules', () => {
    const landscapeInput: GenerationInput = {
      title: '軽井沢の森と教会テスト',
      scopeMode: 'single-spot',
      aspectRatio: '16:9',
      locationTags: ['山・高原', '神社・お寺'],
      subject: '風景のみ',
      durationSec: 30,
      bpm: 96,
      climaxDropSec: 13.5,
      emotions: ['静か', 'シネマティック', 'ノスタルジック'],
      tone: 'neutral',
      emotionCurve: 'deepen',
      motionIntensity: 'medium',
    };

    const patterns = generateAllPatterns(landscapeInput);
    for (const key of ['A', 'B', 'C'] as const) {
      const shots = patterns[key].shots;
      const totalSec = Number(
        shots.reduce((acc, s) => acc + s.durationSec, 0).toFixed(1)
      );
      expect(totalSec).toBe(30);

      for (let i = 0; i < shots.length; i++) {
        expect(isShotWithPerson(shots[i], '風景のみ')).toBe(false);
        expect(shots[i].includesPerson).toBe(false);
        expect(PERSON_ORIENTATIONS).not.toContain(shots[i].orientation);

        if (i > 0) {
          expect(shots[i].orientation).not.toBe(shots[i - 1].orientation);
          expect(shots[i].shotSize).not.toBe(shots[i - 1].shotSize);
        }
      }
    }
  });

  it('balances person shots and scenery/detail shots for human-subject vlogs', () => {
    const patterns = generateAllPatterns(sampleInput);
    for (const key of ['A', 'B', 'C'] as const) {
      const shots = patterns[key].shots;
      const personCount = shots.filter((s) =>
        isShotWithPerson(s, sampleInput.subject)
      ).length;
      const nonPersonCount = shots.length - personCount;
      const personRatio = personCount / shots.length;

      expect(personRatio).toBeLessThanOrEqual(0.7);
      expect(nonPersonCount / shots.length).toBeGreaterThanOrEqual(0.3);
    }
  });

  it('uses diverse moving cameraworks without back-to-back repeats across medium and high intensities', () => {
    for (const intensity of ['medium', 'high'] as const) {
      const patterns = generateAllPatterns({
        ...sampleInput,
        motionIntensity: intensity,
      });

      for (const key of ['A', 'C'] as const) {
        const shots = patterns[key].shots;
        const movingIds = shots
          .filter((s) => !getCameraWorkById(s.cameraWorkId).isStatic)
          .map((s) => s.cameraWorkId);

        if (movingIds.length >= 3) {
          expect(new Set(movingIds).size).toBeGreaterThanOrEqual(3);
        }

        for (let i = 1; i < shots.length; i++) {
          if (!getCameraWorkById(shots[i].cameraWorkId).isStatic) {
            expect(shots[i].cameraWorkId).not.toBe(shots[i - 1].cameraWorkId);
          }
        }
      }
    }
  });

  it('converts focal length mm smoothly to monotonic FOV degrees', () => {
    const fovs = [14, 24, 35, 50, 85, 105].map((mm) => focalMmToFovDeg(mm));
    for (let i = 1; i < fovs.length; i++) {
      expect(fovs[i]).toBeLessThan(fovs[i - 1]);
    }
    expect(focalMmToFovDeg(24)).toBeGreaterThan(50);
    expect(focalMmToFovDeg(24)).toBeLessThan(56);
    expect(focalMmToFovDeg(50)).toBeGreaterThan(25);
    expect(focalMmToFovDeg(50)).toBeLessThan(29);
    expect(focalMmToFovDeg(85)).toBeGreaterThan(15);
    expect(focalMmToFovDeg(85)).toBeLessThan(18);
  });

  it('creates a reusable custom ShotTemplate from an adjusted PlannedShot', () => {
    const baseShot = generateAllPatterns(sampleInput).A.shots[0];
    const adjustedShot = {
      ...baseShot,
      orientation: 'landscape-only' as const,
      includesPerson: false,
      cameraAdjust: {
        distanceScale: 1.25,
        heightOffset: 0.4,
        focalLengthMm: 28,
        rollOffsetDeg: -8,
      },
    };

    const tmpl = createCustomTemplateFromShot(adjustedShot, {
      title: '軽井沢の並木マイ構図',
      sourceNote: 'MV 1:12 テスト',
      locations: ['山・高原'],
    });

    expect(tmpl.isCustom).toBe(true);
    expect(tmpl.shortTitle).toBe('軽井沢の並木マイ構図');
    expect(tmpl.sourceNote).toBe('MV 1:12 テスト');
    expect(tmpl.includesPerson).toBe(false);
    expect(tmpl.subjects).toContain('風景のみ');
    expect(tmpl.defaultCameraAdjust).toEqual({
      distanceScale: 1.25,
      heightOffset: 0.4,
      focalLengthMm: 28,
      rollOffsetDeg: -8,
    });
  });

  it('parses MV extraction JSON code blocks and rejects invalid input cleanly', () => {
    const validRaw = `
分析結果です：
\`\`\`json
[
  {
    "role": "peak",
    "shortTitle": "街灯を軸に半円回り込み",
    "text": "夜の教会の明かりを中心に回り込む",
    "shotSize": "ミドル",
    "defaultFocalLength": "35mm",
    "orientation": "architecture-space",
    "angle": "eye-level",
    "cameraWorkId": "arc-circle",
    "stageType": "street",
    "includesPerson": false,
    "defaultCameraAdjust": { "heightOffset": 0.25, "focalLengthMm": 40 },
    "sourceNote": "参考MV 2:10"
  }
]
\`\`\`
`;
    const parsed = parseMvShotPatternsFromText(validRaw);
    expect(parsed.error).toBeUndefined();
    expect(parsed.templates.length).toBe(1);
    expect(parsed.templates[0].cameraWorkId).toBe('arc-circle');
    expect(parsed.templates[0].includesPerson).toBe(false);
    expect(parsed.templates[0].defaultCameraAdjust).toEqual({
      heightOffset: 0.25,
      focalLengthMm: 40,
    });

    const invalid = parseMvShotPatternsFromText('これはJSONではありません');
    expect(invalid.templates.length).toBe(0);
    expect(invalid.error).toBeTruthy();
  });

  it('prioritizes customTemplates in generation and preserves defaultCameraAdjust on adopted shots', () => {
    const customPeak = {
      id: 'custom-test-peak-mv',
      role: 'peak' as const,
      category: '全景' as const,
      shortTitle: 'テスト用MVカスタムピーク構図',
      text: 'カスタム登録されたピークテスト構図',
      shotSize: '超引き' as const,
      defaultFocalLength: '16mm' as const,
      orientation: 'architecture-space' as const,
      angle: 'low-angle' as const,
      compositionRule: 'シンメトリー',
      cameraWorkId: 'dolly-tilt-up',
      locations: ['海', '汎用'],
      subjects: ['恋人・パートナー', '風景のみ'],
      emotions: ['切ない', 'きらきら'],
      ambientNote: '環境音',
      lightingNote: '逆光',
      transitionNote: '次へ繋ぐ',
      stageType: 'street' as const,
      includesPerson: false,
      isCustom: true,
      defaultCameraAdjust: {
        distanceScale: 0.85,
        heightOffset: -0.3,
        focalLengthMm: 18,
      },
    };

    const shots = generateShotsForPattern(
      {
        ...sampleInput,
        customTemplates: [customPeak],
      },
      'A'
    );

    const adopted = shots.find((s) => s.templateId === 'custom-test-peak-mv');
    expect(adopted).toBeDefined();
    expect(adopted?.cameraAdjust).toEqual({
      distanceScale: 0.85,
      heightOffset: -0.3,
      focalLengthMm: 18,
    });
  });

  it('increases two-person shots when personCount is 2 and preserves focus/landmark metadata', () => {
    const coupleBase: GenerationInput = {
      ...sampleInput,
      locationTags: ['夜景', '街'],
      subject: '恋人・パートナー',
      emotions: ['ロマンチック', 'きらきら', 'シネマティック'],
    };

    const twoPersonShots = generateShotsForPattern(
      { ...coupleBase, personCount: 2 },
      'A'
    );
    const onePersonShots = generateShotsForPattern(
      { ...coupleBase, personCount: 1 },
      'A'
    );

    const twoCountWhen2 = twoPersonShots.filter((s) => s.personCount === 2).length;
    const twoCountWhen1 = onePersonShots.filter((s) => s.personCount === 2).length;

    expect(twoCountWhen2).toBeGreaterThanOrEqual(2);
    expect(twoCountWhen2).toBeGreaterThan(twoCountWhen1);

    const landmarkShot = twoPersonShots.find((s) => s.hasLandmarkBackdrop);
    if (landmarkShot) {
      expect(landmarkShot.focusTarget).toBe('background');
    }
  });

  it('detects sustained chorus drop instead of a brief spike in sliceWaveformForTrimRange', () => {
    // 30秒の波形（120ビン）で、7.5秒付近(bin 30-31)に一瞬のスパイクがあり、
    // 15秒(bin 60)以降で持続的にサビが盛り上がるケースを再現
    const peaks = Array.from({ length: 120 }, (_, i) => {
      if (i === 30 || i === 31) return 0.95; // 一瞬の単発スパイク
      if (i >= 60 && i < 105) return 0.88; // 持続するサビ
      return 0.25;
    });

    const res = sliceWaveformForTrimRange(peaks, 30, 0, 30, 120);
    expect(res.suggestedClimaxSec).toBeGreaterThanOrEqual(13.0);
    expect(res.suggestedClimaxSec).toBeLessThanOrEqual(18.0);
  });

  it('enforces maxPerPlan limits, excludes specialOnly works, and avoids dutch-angle for romantic/kirakira plans', () => {
    const shots = generateShotsForPattern(
      {
        ...sampleInput,
        durationSec: 60,
        motionIntensity: 'high',
        emotions: ['ロマンチック', 'きらきら', 'シネマティック'],
      },
      'C'
    );

    const countOf = (id: string) =>
      shots.filter((s) => s.cameraWorkId === id).length;

    expect(countOf('arc-circle')).toBeLessThanOrEqual(1);
    expect(countOf('whip-pan')).toBeLessThanOrEqual(1);
    expect(countOf('rack-focus')).toBeLessThanOrEqual(2);
    expect(countOf('handheld')).toBeLessThanOrEqual(2);
    expect(countOf('dolly-zoom')).toBe(0);
    expect(shots.some((s) => s.angle === 'dutch-angle')).toBe(false);
  });

  it('snaps focal lengths to carried lenses and disables zoom works when only prime lenses are provided', () => {
    const primeShots = generateShotsForPattern(
      {
        ...sampleInput,
        durationSec: 45,
        motionIntensity: 'high',
        cameraLenses: [{ id: 'p35', minMm: 35, maxMm: 35 }],
      },
      'A'
    );

    for (const s of primeShots) {
      expect(s.focalLength).toBe('35mm');
      expect(['zoom-in', 'zoom-out', 'dolly-zoom']).not.toContain(s.cameraWorkId);
    }

    const zoomShots = generateShotsForPattern(
      {
        ...sampleInput,
        durationSec: 45,
        cameraLenses: [{ id: 'z28-70', minMm: 28, maxMm: 70 }],
      },
      'A'
    );

    for (const s of zoomShots) {
      const effectiveMm =
        s.cameraAdjust?.focalLengthMm ??
        Number.parseInt(s.focalLength.replace('mm', ''), 10);
      expect(effectiveMm).toBeGreaterThanOrEqual(28);
      expect(effectiveMm).toBeLessThanOrEqual(70);
    }
  });

  it('never leaks 85mm or 16mm focal lengths or text mentions when 24-70mm lens kit is configured', () => {
    const shots = generateShotsForPattern(
      {
        ...sampleInput,
        durationSec: 60,
        cameraLenses: [{ id: 'z24-70', minMm: 24, maxMm: 70 }],
      },
      'A'
    );

    for (const s of shots) {
      expect(s.focalLength).not.toBe('85mm');
      expect(s.focalLength).not.toBe('16mm');
      const effectiveMm =
        s.cameraAdjust?.focalLengthMm ??
        Number.parseInt(s.focalLength.replace('mm', ''), 10);
      expect(effectiveMm).toBeGreaterThanOrEqual(24);
      expect(effectiveMm).toBeLessThanOrEqual(70);
      expect(s.shortTitle).not.toMatch(/(?<!\d)(16|85)mm/);
      expect(s.text).not.toMatch(/(?<!\d)(16|85)mm/);
    }
  });

  it('guarantees all main spots appear and caps bridge station spots to brief transitions', () => {
    const spots = [
      { id: 's1', name: '東京駅', category: '駅', arrivalTime: '08:30', stayMinutes: 15, day: 1, weight: 'bridge' as const },
      { id: 's2', name: '鎌倉小町通り', category: '街', arrivalTime: '10:00', stayMinutes: 60, day: 1, weight: 'main' as const },
      { id: 's3', name: '鶴岡八幡宮', category: '神社', arrivalTime: '11:30', stayMinutes: 45, day: 1, weight: 'main' as const },
      { id: 's4', name: '長谷駅', category: '駅', arrivalTime: '13:00', stayMinutes: 10, day: 1, weight: 'bridge' as const },
      { id: 's5', name: '長谷寺', category: '寺', arrivalTime: '13:20', stayMinutes: 45, day: 1, weight: 'main' as const },
      { id: 's6', name: '由比ヶ浜海岸', category: '海', arrivalTime: '16:30', stayMinutes: 50, day: 1, weight: 'main' as const },
    ];

    const assigned = assignSpotsToSegments(9, spots);
    expect(assigned.length).toBe(9);

    const names = assigned.map((s) => s?.name);
    expect(names).toContain('鎌倉小町通り');
    expect(names).toContain('鶴岡八幡宮');
    expect(names).toContain('長谷寺');
    expect(names).toContain('由比ヶ浜海岸');

    const bridgeCount = assigned.filter((s) => s?.weight === 'bridge').length;
    expect(bridgeCount).toBeLessThanOrEqual(2);
  });

  it('places automatic waveform cut points at 0.1s precision with exact total duration', () => {
    const duration = 20;
    const peaks = Array.from({ length: 240 }, (_, i) => {
      const sec = (i / 240) * duration;
      if (Math.abs(sec - 4.3) < 0.09) return 1.0;
      if (Math.abs(sec - 9.7) < 0.09) return 1.0;
      if (Math.abs(sec - 14.2) < 0.09) return 1.0;
      return 0.2;
    });

    const segments = deriveCutSegmentsFromWaveform(peaks, duration, 14.2, 6);
    const total = Number(
      segments.reduce((acc, s) => acc + s.durationSec, 0).toFixed(1)
    );
    expect(total).toBe(duration);

    const cutStarts = segments.map((s) => s.startSec);
    // At least one onset lands on a non-0.5s tenth (0.1s precision)
    expect(cutStarts.some((s) => Math.abs((s * 2) % 1) > 0.01)).toBe(true);
    expect(cutStarts.some((s) => Math.abs(s - 4.3) <= 0.15)).toBe(true);
  });
});
