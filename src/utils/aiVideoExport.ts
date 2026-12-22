import {
  ANGLE_LABELS,
  ORIENTATION_LABELS,
  formatEffectiveShotFocal,
  getCameraWorkById,
} from '../data/knowledgeBase';
import {
  AspectRatio,
  PlannedShot,
  ScenePropPlacement,
  TimeOfDay,
} from '../types';
import { ACTOR_POSE_PRESETS, getScenePropLabel } from './scenePropsCatalog';

const TIME_OF_DAY_PROMPT_LABELS: Record<TimeOfDay, string> = {
  morning: '朝（柔らかな朝日）',
  day: '昼（自然光・クリア）',
  sunset: '夕方（ゴールデンアワー・暖色斜光）',
  night: '夜（夜景・街灯や灯りの明暗）',
};

export interface BuildAiVideoPromptParams {
  shot: PlannedShot;
  shotIndex1Based: number;
  aspectRatio: AspectRatio;
  locationTags: string[];
  timeOfDay: TimeOfDay;
  sceneProps?: ScenePropPlacement[];
  projectTitle?: string;
}

/**
 * Gemini (Veo) / Google Flow / Seedance などの動画生成AIへそのまま渡せる構造化プロンプトを組み立てる。
 */
export function buildAiVideoPromptForShot({
  shot,
  shotIndex1Based,
  aspectRatio,
  locationTags,
  timeOfDay,
  sceneProps = [],
  projectTitle,
}: BuildAiVideoPromptParams): string {
  const cw = getCameraWorkById(shot.cameraWorkId);
  const focal = formatEffectiveShotFocal(shot);
  const angleLabel = ANGLE_LABELS[shot.angle] || shot.angle;
  const orientationLabel = ORIENTATION_LABELS[shot.orientation] || shot.orientation;
  const poseMeta = shot.actorPose?.preset
    ? ACTOR_POSE_PRESETS.find((p) => p.id === shot.actorPose?.preset)
    : undefined;

  const uniquePropLabels = Array.from(
    new Set(
      sceneProps.map((p) => getScenePropLabel(p.propId, p.label)).filter(Boolean)
    )
  );

  const lines: string[] = [
    `添付の画像は「構図・遠近感・カメラワークの設計用3Dプリビズ（簡易ブロック模型）」です。`,
    `CG・ローポリの質感、緑の多面体の木、簡易マネキン人形、幾何学ブロックなどの見た目は絶対にそのまま映像に残さず、すべての被写体と背景を100%リアルな実写映画撮影（Photorealistic live-action film）の質感に完全に置き換えて生成してください。`,
    '',
    `【シーン設定】`,
    projectTitle ? `- 企画: ${projectTitle}` : '',
    shot.spotName ? `- 撮影場所: ${shot.spotName}` : '',
    locationTags.length > 0 ? `- ロケーション: ${locationTags.join('、')}` : '',
    `- 時間帯・光: ${TIME_OF_DAY_PROMPT_LABELS[timeOfDay]}${shot.lightingNote ? ` / ${shot.lightingNote}` : ''}`,
    `- 画面比率: ${aspectRatio} / 長さ: ${shot.durationSec.toFixed(1)}秒（カット #${shotIndex1Based}）`,
    '',
    `【被写体と構図】`,
    `- 内容: ${shot.shortTitle}${shot.text ? `（${shot.text}）` : ''}`,
    `- 画角・レンズ: ${shot.shotSize} / 焦点距離 ${focal} 相当 / ${angleLabel}`,
    `- 被写体の向き: ${orientationLabel}`,
    poseMeta && poseMeta.id !== 'auto'
      ? `- 人物の動き・ポーズ: ${poseMeta.label}（${poseMeta.description}）`
      : '',
    uniquePropLabels.length > 0
      ? `- 周辺の情景・小道具（すべて本物の実写素材として描画）: ${uniquePropLabels.join('、')}`
      : '',
    '',
    `【カメラワーク指示】`,
    `- 動き: ${cw.name}`,
    `- カメラの動かし方: ${cw.companionTip}${cw.easing ? `（${cw.easing}）` : ''}`,
    cw.effect ? `- 狙う効果: ${cw.effect}` : '',
    '',
    `【禁止事項】`,
    `- CG・3Dブロック・ポリゴン・マネキン・プラスチックや粘土のような簡易質感を一切出さないこと`,
  ];

  return lines.filter((line, idx, arr) => !(line === '' && arr[idx - 1] === '')).join('\n');
}

const VIDEO_MIME_CANDIDATES = [
  'video/mp4;codecs=avc1',
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm',
] as const;

export function pickSupportedVideoMimeType(): string {
  if (
    typeof MediaRecorder === 'undefined' ||
    typeof MediaRecorder.isTypeSupported !== 'function'
  ) {
    return 'video/webm';
  }
  for (const mime of VIDEO_MIME_CANDIDATES) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) {
        return mime;
      }
    } catch {
      // ignore unsupported query
    }
  }
  return 'video/webm';
}

export function getVideoFileExtension(mimeType: string): 'mp4' | 'webm' {
  return mimeType.toLowerCase().includes('mp4') ? 'mp4' : 'webm';
}

export function buildExportFileName(
  projectTitle: string | undefined,
  shotIndex1Based: number,
  shortTitle: string,
  ext: string
): string {
  const sanitize = (raw: string) =>
    raw
      .replace(/[\\/:*?"<>|\s]+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_|_$/g, '');

  const projPart = sanitize(projectTitle || 'otoconte').slice(0, 24) || 'otoconte';
  const cutPart = sanitize(shortTitle || 'cut').slice(0, 28) || 'cut';
  const cleanExt = ext.replace(/^\./, '').toLowerCase() || 'png';
  return `${projPart}_cut${shotIndex1Based}_${cutPart}.${cleanExt}`;
}

export function triggerBlobDownload(
  blobOrDataUrl: Blob | string,
  fileName: string
): void {
  if (typeof document === 'undefined') return;
  const isBlob = typeof blobOrDataUrl !== 'string';
  const href = isBlob ? URL.createObjectURL(blobOrDataUrl) : blobOrDataUrl;
  const anchor = document.createElement('a');
  anchor.href = href;
  anchor.download = fileName;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  if (isBlob) {
    window.setTimeout(() => URL.revokeObjectURL(href), 2000);
  }
}

/**
 * デコード済みチャンネル配列の指定秒数区間を16bit PCM WAV Blobへ切り出しエンコードする。
 */
export function encodeChannelsToWavBlob(
  channels: Float32Array[],
  sampleRate: number,
  startSec: number,
  durationSec: number
): Blob {
  const numChannels = Math.min(2, Math.max(1, channels.length));
  const totalSamples = channels[0]?.length ?? 0;
  const startSample = Math.max(
    0,
    Math.min(totalSamples, Math.round(Math.max(0, startSec) * sampleRate))
  );
  const requestedSamples = Math.max(
    1,
    Math.round(Math.max(0.1, durationSec) * sampleRate)
  );
  const endSample = Math.min(totalSamples, startSample + requestedSamples);
  const frameCount = Math.max(0, endSample - startSample);

  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataByteLength = frameCount * blockAlign;
  const buffer = new ArrayBuffer(44 + dataByteLength);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataByteLength, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true); // bits per sample
  writeAscii(36, 'data');
  view.setUint32(40, dataByteLength, true);

  let writeOffset = 44;
  for (let i = 0; i < frameCount; i++) {
    const sampleIdx = startSample + i;
    for (let ch = 0; ch < numChannels; ch++) {
      const sample = channels[ch]?.[sampleIdx] ?? 0;
      const clamped = Math.max(-1, Math.min(1, sample));
      const int16 =
        clamped < 0
          ? Math.round(clamped * 0x8000)
          : Math.round(clamped * 0x7fff);
      view.setInt16(writeOffset, int16, true);
      writeOffset += 2;
    }
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

export async function exportTrimmedAudioWavBlob(
  sourceBlob: Blob,
  startSec: number,
  durationSec: number
): Promise<Blob> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioCtx) {
    throw new Error('Web Audio APIが利用できません');
  }

  const arrayBuffer = await sourceBlob.arrayBuffer();
  const audioCtx = new AudioCtx();
  try {
    const audioBuffer = await audioCtx.decodeAudioData(arrayBuffer);
    const chCount = Math.min(2, Math.max(1, audioBuffer.numberOfChannels));
    const channels: Float32Array[] = [];
    for (let c = 0; c < chCount; c++) {
      channels.push(audioBuffer.getChannelData(c));
    }
    return encodeChannelsToWavBlob(
      channels,
      audioBuffer.sampleRate,
      startSec,
      durationSec
    );
  } finally {
    await audioCtx.close().catch(() => {});
  }
}

export function buildTrimmedAudioFileName(
  projectTitle: string | undefined,
  startSec: number,
  durationSec: number
): string {
  const cleanTitle =
    (projectTitle || 'otoconte')
      .replace(/[\\/:*?"<>|\s]+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_|_$/g, '')
      .slice(0, 24) || 'otoconte';
  const safeStart = Math.max(0, Math.round(startSec));
  const m = Math.floor(safeStart / 60);
  const s = String(safeStart % 60).padStart(2, '0');
  const dur = Math.max(1, Math.round(durationSec));
  return `${cleanTitle}_audio_${m}m${s}s_${dur}s.wav`;
}
