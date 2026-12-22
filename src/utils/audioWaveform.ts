import { SectionRole } from '../types';

export interface ExtractedAudioResult {
  fileName: string;
  fullDurationSec: number;     // 音源ファイル全体の秒数（例：215秒）
  fullPeaks: number[];         // 音源ファイル全体の波形（240サンプル）
  trimStartSec: number;        // 使用開始秒（In点）
  durationSec: number;         // 使用する区間の長さ（例：30秒）
  peaks: number[];             // 使用区間内の波形（120サンプル）
  suggestedClimaxSec: number;  // 使用区間内でのサビ頭秒数（0〜durationSec）
  estimatedBpm: number;
  objectUrl: string;
}

export interface WaveformCutSegment {
  startSec: number;
  endSec: number;
  durationSec: number;
  section: SectionRole;
  energyLevel: 'low' | 'mid' | 'high';
  onsetStrength: number;
}

/**
 * フル尺波形（fullPeaks）から、指定した使用区間 [trimStartSec, trimStartSec + clipDurationSec] の
 * 高精細波形（既定240サンプル）・サビ頭位置・推定BPMを切り出して計算する
 */
export function sliceWaveformForTrimRange(
  fullPeaks: number[],
  fullDurationSec: number,
  trimStartSec: number,
  clipDurationSec: number,
  sampleCount = 240
): {
  trimStartSec: number;
  durationSec: number;
  peaks: number[];
  suggestedClimaxSec: number;
  estimatedBpm: number;
} {
  const safeFull = Math.max(5, fullDurationSec);
  const safeDuration = Math.max(5, Math.min(safeFull, Math.round(clipDurationSec * 2) / 2));
  const safeStart = Math.max(
    0,
    Math.min(safeFull - safeDuration, Math.round(trimStartSec * 2) / 2)
  );

  const startRatio = safeStart / safeFull;
  const endRatio = (safeStart + safeDuration) / safeFull;
  const totalBins = fullPeaks.length || 120;

  const sliced: number[] = [];
  for (let i = 0; i < sampleCount; i++) {
    const ratio = startRatio + (i / sampleCount) * (endRatio - startRatio);
    const exactIdx = ratio * (totalBins - 1);
    const i0 = Math.max(0, Math.min(totalBins - 1, Math.floor(exactIdx)));
    const i1 = Math.max(0, Math.min(totalBins - 1, Math.ceil(exactIdx)));
    const frac = exactIdx - i0;
    const val = (fullPeaks[i0] || 0.3) * (1 - frac) + (fullPeaks[i1] || 0.3) * frac;
    sliced.push(Number(val.toFixed(3)));
  }

  // 切り出した区間内で再正規化（波形の凹凸を見やすくする）
  const maxInSlice = Math.max(...sliced, 0.05);
  const peaks = sliced.map((p) =>
    Math.max(0.08, Math.min(1, Number((p / maxInSlice).toFixed(3))))
  );

  // 区間内でのサビ頭（一瞬のスパイクではなく、前後数秒の持続的な音圧上昇が最大の箇所）を検出
  let bestIndex = Math.floor(sampleCount * 0.45);
  let bestScore = -1;
  const minIdx = Math.floor(sampleCount * 0.18);
  const maxIdx = Math.floor(sampleCount * 0.76);
  const lookBack = Math.max(4, Math.round(sampleCount * 0.14));
  const lookAhead = Math.max(6, Math.round(sampleCount * 0.22));

  for (let i = minIdx; i <= maxIdx; i++) {
    let prevSum = 0;
    let prevCount = 0;
    for (let k = Math.max(0, i - lookBack); k < i; k++) {
      prevSum += peaks[k];
      prevCount++;
    }
    const prevSustained = prevCount > 0 ? prevSum / prevCount : peaks[0] || 0.3;

    let nextSum = 0;
    let nextCount = 0;
    for (let k = i; k < Math.min(sampleCount, i + lookAhead); k++) {
      nextSum += peaks[k];
      nextCount++;
    }
    const nextSustained = nextCount > 0 ? nextSum / nextCount : peaks[i] || 0.5;

    const prevImmediate =
      (peaks[Math.max(0, i - 2)] + peaks[Math.max(0, i - 1)]) / 2;
    const localOnset = Math.max(0, peaks[i] - prevImmediate);
    const sustainedJump = Math.max(0, nextSustained - prevSustained);
    const score =
      nextSustained * 0.65 + sustainedJump * 1.45 + localOnset * 0.2;

    if (score > bestScore) {
      bestScore = score;
      bestIndex = i;
    }
  }

  const suggestedClimaxSec = Math.max(
    2.5,
    Math.min(
      safeDuration - 3,
      Math.round((bestIndex / sampleCount) * safeDuration * 10) / 10
    )
  );

  let onsetSpikes = 0;
  for (let i = 1; i < peaks.length; i++) {
    if (peaks[i] - peaks[i - 1] > 0.13) onsetSpikes++;
  }
  const spikesPerSec = onsetSpikes / Math.max(1, safeDuration);
  const estimatedBpm = Math.max(72, Math.min(156, Math.round(78 + spikesPerSec * 42)));

  return {
    trimStartSec: safeStart,
    durationSec: safeDuration,
    peaks,
    suggestedClimaxSec,
    estimatedBpm,
  };
}

/**
 * ローカルの音声/動画ファイルからフル尺波形を抽出し、
 * 最も盛り上がる区間（デフォルト30秒または曲全体が60秒以下なら全体）を初期選択して返す
 */
export async function extractWaveformFromFile(
  file: File,
  preferredDurationSec = 30
): Promise<ExtractedAudioResult> {
  const arrayBuffer = await file.arrayBuffer();
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const audioCtx = new AudioCtx();

  try {
    const audioBuffer = await audioCtx.decodeAudioData(arrayBuffer);
    const fullDurationSec = Math.max(5, Math.round(audioBuffer.duration * 10) / 10);
    const fullSampleCount = 600;

    const channelData = audioBuffer.getChannelData(0);
    const blockSize = Math.max(1, Math.floor(channelData.length / fullSampleCount));
    const rawPeaks: number[] = [];

    for (let i = 0; i < fullSampleCount; i++) {
      const start = i * blockSize;
      let sum = 0;
      let maxInBlock = 0;
      for (let j = 0; j < blockSize && start + j < channelData.length; j++) {
        const val = Math.abs(channelData[start + j]);
        sum += val * val;
        if (val > maxInBlock) maxInBlock = val;
      }
      const rms = Math.sqrt(sum / blockSize);
      rawPeaks.push(rms * 0.7 + maxInBlock * 0.3);
    }

    const maxPeak = Math.max(...rawPeaks, 0.001);
    const fullPeaks = rawPeaks.map((p) =>
      Math.max(0.06, Math.min(1, Number((p / maxPeak).toFixed(3))))
    );

    // 曲全体が60秒以下ならそのまま全区間、60秒超（フル尺曲）なら盛り上がりを含む美味しい区間を初期提案
    const targetClipSec =
      fullDurationSec <= 60
        ? Math.round(fullDurationSec)
        : Math.min(60, Math.max(15, preferredDurationSec));

    let bestStartSec = 0;
    if (fullDurationSec > targetClipSec + 5) {
      // 後半45%で音圧が高く、前半に溜めがあるウィンドウを探す
      const windowBins = Math.max(
        10,
        Math.floor((targetClipSec / fullDurationSec) * fullSampleCount)
      );
      let bestWinScore = -999;
      for (let startBin = 0; startBin <= fullSampleCount - windowBins; startBin += 2) {
        const midBin = startBin + Math.floor(windowBins * 0.45);
        let firstHalf = 0;
        let secondHalf = 0;
        for (let b = startBin; b < midBin; b++) firstHalf += fullPeaks[b];
        for (let b = midBin; b < startBin + windowBins; b++) secondHalf += fullPeaks[b];
        const fAvg = firstHalf / Math.max(1, midBin - startBin);
        const sAvg = secondHalf / Math.max(1, startBin + windowBins - midBin);
        const score = sAvg * 0.8 + Math.max(0, sAvg - fAvg) * 0.9;
        if (score > bestWinScore) {
          bestWinScore = score;
          bestStartSec = Math.round((startBin / fullSampleCount) * fullDurationSec);
        }
      }
    }

    const slicedInfo = sliceWaveformForTrimRange(
      fullPeaks,
      fullDurationSec,
      bestStartSec,
      targetClipSec
    );

    const objectUrl = URL.createObjectURL(file);

    return {
      fileName: file.name,
      fullDurationSec,
      fullPeaks,
      trimStartSec: slicedInfo.trimStartSec,
      durationSec: slicedInfo.durationSec,
      peaks: slicedInfo.peaks,
      suggestedClimaxSec: slicedInfo.suggestedClimaxSec,
      estimatedBpm: slicedInfo.estimatedBpm,
      objectUrl,
    };
  } finally {
    await audioCtx.close().catch(() => {});
  }
}

/**
 * 波形データ（peaks）の山・谷・音の立ち上がり（オンセット）から、
 * 各カットの正確な切れ目秒数・セクション・音圧レベルを逆算する
 */
export function deriveCutSegmentsFromWaveform(
  peaks: number[],
  totalDurationSec: number,
  climaxDropSec: number | undefined,
  targetCutCount: number
): WaveformCutSegment[] {
  const safeDuration = Math.max(6, totalDurationSec);
  const n = peaks.length || 120;
  const secPerBin = safeDuration / n;

  let effectiveClimaxSec = climaxDropSec;
  if (
    typeof effectiveClimaxSec !== 'number' ||
    effectiveClimaxSec < 2.0 ||
    effectiveClimaxSec > safeDuration - 2.5
  ) {
    let bestIdx = Math.floor(n * 0.45);
    let bestJump = -99;
    for (let i = Math.floor(n * 0.22); i < Math.floor(n * 0.75); i++) {
      const prev = (peaks[i - 2] + peaks[i - 1]) / 2;
      const next = (peaks[i] + peaks[i + 1]) / 2;
      const score = next * 0.6 + (next - prev) * 1.2;
      if (score > bestJump) {
        bestJump = score;
        bestIdx = i;
      }
    }
    effectiveClimaxSec = Math.round(bestIdx * secPerBin * 10) / 10;
  }

  const onsetScores: { sec: number; score: number }[] = [];
  for (let i = 2; i < n - 2; i++) {
    const sec = Math.round(i * secPerBin * 10) / 10;
    const diffUp = Math.max(0, peaks[i] - peaks[i - 1]);
    const localChange = Math.abs(
      (peaks[i] + peaks[i + 1]) / 2 - (peaks[i - 1] + peaks[i - 2]) / 2
    );
    onsetScores.push({
      sec,
      score: diffUp * 1.4 + localChange,
    });
  }

  const minGapSec = Math.max(
    1.0,
    Number(((safeDuration / targetCutCount) * 0.55).toFixed(1))
  );
  const cutPoints: number[] = [0, Number(effectiveClimaxSec.toFixed(1)), Number(safeDuration.toFixed(1))];

  const preClimaxTarget = Math.max(1.8, effectiveClimaxSec - 2.5);
  if (preClimaxTarget >= minGapSec && effectiveClimaxSec - preClimaxTarget >= 1.2) {
    cutPoints.push(Math.round(preClimaxTarget * 10) / 10);
  }

  const sortedCandidates = [...onsetScores].sort((a, b) => b.score - a.score);
  for (const cand of sortedCandidates) {
    if (cutPoints.length >= targetCutCount + 1) break;
    const tooClose = cutPoints.some((pt) => Math.abs(pt - cand.sec) < minGapSec);
    if (!tooClose && cand.sec > minGapSec && cand.sec < safeDuration - minGapSec) {
      cutPoints.push(cand.sec);
    }
  }

  cutPoints.sort((a, b) => a - b);
  while (cutPoints.length < targetCutCount + 1) {
    let maxSpan = -1;
    let splitIdx = 0;
    for (let i = 0; i < cutPoints.length - 1; i++) {
      const span = cutPoints[i + 1] - cutPoints[i];
      if (span > maxSpan) {
        maxSpan = span;
        splitIdx = i;
      }
    }
    if (maxSpan < 1.6) break;
    const midSec =
      Math.round(((cutPoints[splitIdx] + cutPoints[splitIdx + 1]) / 2) * 10) / 10;
    if (cutPoints.includes(midSec)) break;
    cutPoints.push(midSec);
    cutPoints.sort((a, b) => a - b);
  }

  const outroStartSec = safeDuration * 0.8;
  const introEndSec = Math.min(effectiveClimaxSec * 0.35, safeDuration * 0.18);

  const segments: WaveformCutSegment[] = [];
  for (let i = 0; i < cutPoints.length - 1; i++) {
    const startSec = Number(cutPoints[i].toFixed(1));
    const endSec =
      i === cutPoints.length - 2
        ? Number(safeDuration.toFixed(1))
        : Number(cutPoints[i + 1].toFixed(1));
    const durationSec = Number((endSec - startSec).toFixed(1));
    const midSec = (startSec + endSec) / 2;

    const startBin = Math.max(0, Math.floor((startSec / safeDuration) * n));
    const endBin = Math.min(n - 1, Math.ceil((endSec / safeDuration) * n));
    let sumAmp = 0;
    let count = 0;
    for (let b = startBin; b <= endBin; b++) {
      sumAmp += peaks[b] || 0.4;
      count++;
    }
    const avgAmp = count > 0 ? sumAmp / count : 0.45;
    const onsetAtStart =
      startBin > 0
        ? Math.max(0, (peaks[startBin] || 0.5) - (peaks[startBin - 1] || 0.4))
        : 0.2;

    let energyLevel: 'low' | 'mid' | 'high' = 'mid';
    if (avgAmp >= 0.66) energyLevel = 'high';
    else if (avgAmp <= 0.38) energyLevel = 'low';

    let section: SectionRole = 'build';
    if (i === 0 || midSec <= introEndSec) {
      section = 'intro';
    } else if (startSec < effectiveClimaxSec - 0.1) {
      section = 'build';
    } else if (i === cutPoints.length - 2 || midSec >= outroStartSec) {
      section = 'outro';
    } else {
      section = 'peak';
    }

    segments.push({
      startSec,
      endSec,
      durationSec,
      section,
      energyLevel,
      onsetStrength: Number(Math.min(1, onsetAtStart * 2.2).toFixed(2)),
    });
  }

  return segments;
}

export function generateSyntheticWaveform(
  durationSec: number,
  climaxDropSec?: number,
  curve: 'flat' | 'deepen' | 'wave' | 'light-ending' = 'deepen',
  sampleCount = 120
): number[] {
  const dropRatio = climaxDropSec
    ? Math.max(0.2, Math.min(0.75, climaxDropSec / Math.max(1, durationSec)))
    : 0.45;

  const peaks: number[] = [];
  for (let i = 0; i < sampleCount; i++) {
    const t = i / sampleCount;
    const beatOsc = Math.abs(Math.sin(i * 0.85) * 0.18 + Math.cos(i * 0.37) * 0.12);
    let envelope = 0.45;

    if (t < 0.12) {
      envelope = 0.22 + (t / 0.12) * 0.18;
    } else if (t < dropRatio - 0.04) {
      envelope =
        curve === 'wave'
          ? 0.42 + Math.sin(t * 18) * 0.14
          : 0.4 + ((t - 0.12) / Math.max(0.1, dropRatio - 0.16)) * 0.22;
    } else if (t < dropRatio) {
      envelope = 0.16;
    } else if (t < 0.8) {
      envelope = curve === 'flat' ? 0.58 : 0.84;
    } else {
      const outroProgress = (t - 0.8) / 0.2;
      envelope =
        curve === 'light-ending'
          ? 0.48 - outroProgress * 0.15
          : 0.5 - outroProgress * 0.32;
    }

    peaks.push(Math.max(0.1, Math.min(1, Number((envelope + beatOsc).toFixed(2)))));
  }
  return peaks;
}
