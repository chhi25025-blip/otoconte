import { describe, expect, it } from 'vitest';
import { getCameraWorkById } from '../../data/knowledgeBase';
import {
  GenerationInput,
  calculateSectionDurations,
  createInitialSampleProjects,
  generateAllPatterns,
  parseAiResponseToShots,
  regenerateProjectForTrimRange,
  regenerateProjectFromAudio,
} from '../generator';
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
});
