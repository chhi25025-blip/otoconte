import { describe, expect, it } from 'vitest';
import {
  buildAiVideoPromptForShot,
  buildExportFileName,
  buildTrimmedAudioFileName,
  encodeChannelsToWavBlob,
  getVideoFileExtension,
} from '../aiVideoExport';
import { PlannedShot } from '../../types';

describe('aiVideoExport', () => {
  const sampleShot: PlannedShot = {
    id: 'shot-1',
    templateId: 'tmpl-1',
    section: 'peak',
    durationSec: 3.5,
    shortTitle: '桜並木を見上げる',
    text: '満開の桜を見上げるシルエット',
    shotSize: 'ミドル',
    focalLength: '50mm',
    orientation: 'from-behind',
    angle: 'low-angle',
    compositionRule: '三分割法',
    cameraWorkId: 'tilt-up',
    cameraWorkName: 'ティルトアップ',
    cameraWorkReason: '見上げる高揚感',
    ambientNote: '春の風と鳥の声',
    lightingNote: '逆光で花びらが透ける',
    transitionNote: '余韻を残して次へ',
    stageType: 'person',
    spotName: '鶴岡八幡宮',
    spotTime: '17:30',
    actorPose: { preset: 'looking-up', headPitchDeg: -30 },
    cameraAdjust: { focalLengthMm: 35 },
    isEssential: true,
    done: false,
  };

  it('builds a structured Japanese AI video prompt with pose, props, lighting, and camera work', () => {
    const prompt = buildAiVideoPromptForShot({
      shot: sampleShot,
      shotIndex1Based: 2,
      aspectRatio: '9:16',
      locationTags: ['神社・お寺', '街'],
      timeOfDay: 'sunset',
      sceneProps: [
        {
          id: 'p1',
          propId: 'sakura-tree',
          x: 1,
          y: 0,
          z: -2,
          rotationYDeg: 0,
          scale: 1,
        },
      ],
      projectTitle: '鎌倉日帰りVlog',
    });

    expect(prompt).toContain('鎌倉日帰りVlog');
    expect(prompt).toContain('鶴岡八幡宮');
    expect(prompt).toContain('9:16');
    expect(prompt).toContain('3.5秒（カット #2）');
    expect(prompt).toContain('35mm 相当');
    expect(prompt).toContain('見上げる');
    expect(prompt).toContain('桜の木');
    expect(prompt).toContain('ティルトアップ');
    expect(prompt).toContain('夕方');
  });

  it('sanitizes export file names and derives video extensions cleanly', () => {
    const name = buildExportFileName(
      '鎌倉/日帰り:Vlog*',
      3,
      '小町通り <食べ歩き>',
      'png'
    );
    expect(name).toBe('鎌倉_日帰り_Vlog_cut3_小町通り_食べ歩き.png');
    expect(name).not.toMatch(/[\\/:*?"<>|]/);

    expect(getVideoFileExtension('video/mp4;codecs=avc1')).toBe('mp4');
    expect(getVideoFileExtension('video/webm;codecs=vp9')).toBe('webm');
    expect(getVideoFileExtension('video/webm')).toBe('webm');
  });

  it('encodes exact trimmed audio range into a valid 16-bit PCM WAV Blob', async () => {
    const sampleRate = 48000;
    const totalFrames = sampleRate * 3; // 3秒分のステレオ波形
    const left = new Float32Array(totalFrames);
    const right = new Float32Array(totalFrames);
    for (let i = 0; i < totalFrames; i++) {
      left[i] = Math.sin(i * 0.05) * 1.4; // >1.0 のクランプも検証
      right[i] = -0.5;
    }

    // 1.0秒目から1.0秒間だけ切り出し
    const blob = encodeChannelsToWavBlob([left, right], sampleRate, 1.0, 1.0);
    expect(blob.type).toBe('audio/wav');
    // 44Bヘッダ + 48000frames * 2ch * 2bytes = 192,044 bytes
    expect(blob.size).toBe(44 + sampleRate * 2 * 2);

    const buf = await blob.arrayBuffer();
    const view = new DataView(buf);
    const riff = String.fromCharCode(
      view.getUint8(0),
      view.getUint8(1),
      view.getUint8(2),
      view.getUint8(3)
    );
    const wave = String.fromCharCode(
      view.getUint8(8),
      view.getUint8(9),
      view.getUint8(10),
      view.getUint8(11)
    );
    expect(riff).toBe('RIFF');
    expect(wave).toBe('WAVE');
    expect(view.getUint16(22, true)).toBe(2); // 2 channels
    expect(view.getUint32(24, true)).toBe(48000); // sampleRate

    expect(buildTrimmedAudioFileName('鎌倉 Vlog', 42, 30)).toBe(
      '鎌倉_Vlog_audio_0m42s_30s.wav'
    );
  });
});
