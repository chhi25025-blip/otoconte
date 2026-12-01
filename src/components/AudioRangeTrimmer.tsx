import React, { useEffect, useRef, useState } from 'react';
import { Flame, Pause, Play, RefreshCw, Scissors, Volume2 } from 'lucide-react';

interface AudioRangeTrimmerProps {
  fullPeaks: number[];
  fullDurationSec: number;
  trimStartSec: number;
  clipDurationSec: number;
  climaxSec?: number;
  audioUrl?: string | null;
  onChangeRange: (newStartSec: number, newClipDurationSec: number) => void;
  onChangeClimaxSec?: (newClimaxSec: number) => void;
  onRegenerateCuts?: () => void;
  hasPendingRangeChange?: boolean;
}

function formatMMSS(sec: number): string {
  const safe = Math.max(0, sec);
  const m = Math.floor(safe / 60);
  const s = (safe % 60).toFixed(1).padStart(4, '0');
  return `${m}:${s}`;
}

export const AudioRangeTrimmer: React.FC<AudioRangeTrimmerProps> = ({
  fullPeaks,
  fullDurationSec,
  trimStartSec,
  clipDurationSec,
  climaxSec,
  audioUrl,
  onChangeRange,
  onChangeClimaxSec,
  onRegenerateCuts,
  hasPendingRangeChange = false,
}) => {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);

  const [isPreviewPlaying, setIsPreviewPlaying] = useState(false);
  const [autoAudition, setAutoAudition] = useState(true);
  const [previewCurrentSec, setPreviewCurrentSec] = useState(trimStartSec);

  const dragStateRef = useRef<{
    mode: 'move' | 'resize-left' | 'resize-right';
    startX: number;
    initialStartSec: number;
    initialDurationSec: number;
  } | null>(null);

  const safeFull = Math.max(10, fullDurationSec || 180);
  const leftPct = Math.max(0, Math.min(95, (trimStartSec / safeFull) * 100));
  const widthPct = Math.max(
    4,
    Math.min(100 - leftPct, (clipDurationSec / safeFull) * 100)
  );

  useEffect(() => {
    const audio = previewAudioRef.current;
    if (!audio || !isPreviewPlaying) return;

    let rafId = 0;
    const checkLoop = () => {
      if (!audio.paused) {
        const cur = audio.currentTime;
        if (cur >= trimStartSec + clipDurationSec || cur < trimStartSec - 0.5) {
          audio.currentTime = trimStartSec;
        }
        setPreviewCurrentSec(audio.currentTime);
      }
      rafId = requestAnimationFrame(checkLoop);
    };
    rafId = requestAnimationFrame(checkLoop);
    return () => cancelAnimationFrame(rafId);
  }, [isPreviewPlaying, trimStartSec, clipDurationSec]);

  useEffect(() => {
    const audio = previewAudioRef.current;
    return () => {
      if (audio && !audio.paused) {
        audio.pause();
      }
    };
  }, []);

  const startAuditionFrom = (startSec: number) => {
    const audio = previewAudioRef.current;
    if (!audio || !audioUrl) return;
    audio.currentTime = Math.max(0, startSec);
    setPreviewCurrentSec(startSec);
    audio
      .play()
      .then(() => setIsPreviewPlaying(true))
      .catch(() => {});
  };

  const togglePreviewPlay = () => {
    const audio = previewAudioRef.current;
    if (!audio || !audioUrl) return;
    if (audio.paused) {
      startAuditionFrom(trimStartSec);
    } else {
      audio.pause();
      setIsPreviewPlaying(false);
    }
  };

  const handlePointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    mode: 'move' | 'resize-left' | 'resize-right'
  ) => {
    e.stopPropagation();
    dragStateRef.current = {
      mode,
      startX: e.clientX,
      initialStartSec: trimStartSec,
      initialDurationSec: clipDurationSec,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    const track = trackRef.current;
    if (!drag || !track) return;

    const trackWidth = track.clientWidth || 600;
    const dx = e.clientX - drag.startX;
    const deltaSec = Math.round(((dx / trackWidth) * safeFull) * 2) / 2;

    if (drag.mode === 'move') {
      const nextStart = Math.max(
        0,
        Math.min(
          safeFull - drag.initialDurationSec,
          Number((drag.initialStartSec + deltaSec).toFixed(1))
        )
      );
      if (nextStart !== trimStartSec) {
        onChangeRange(nextStart, drag.initialDurationSec);
        if (autoAudition && audioUrl && previewAudioRef.current) {
          previewAudioRef.current.currentTime = nextStart;
          setPreviewCurrentSec(nextStart);
          if (previewAudioRef.current.paused) {
            previewAudioRef.current
              .play()
              .then(() => setIsPreviewPlaying(true))
              .catch(() => {});
          }
        }
      }
    } else if (drag.mode === 'resize-left') {
      const endSec = drag.initialStartSec + drag.initialDurationSec;
      const nextStart = Math.max(
        0,
        Math.min(endSec - 8, Number((drag.initialStartSec + deltaSec).toFixed(1)))
      );
      const nextDur = Math.min(60, Number((endSec - nextStart).toFixed(1)));
      const adjustedStart = Number((endSec - nextDur).toFixed(1));
      onChangeRange(adjustedStart, nextDur);
      if (autoAudition && audioUrl && previewAudioRef.current) {
        previewAudioRef.current.currentTime = adjustedStart;
        setPreviewCurrentSec(adjustedStart);
      }
    } else if (drag.mode === 'resize-right') {
      const nextDur = Math.max(
        8,
        Math.min(
          Math.min(60, safeFull - drag.initialStartSec),
          Number((drag.initialDurationSec + deltaSec).toFixed(1))
        )
      );
      onChangeRange(drag.initialStartSec, nextDur);
    }
  };

  const handlePointerUp = () => {
    if (dragStateRef.current && autoAudition && audioUrl) {
      startAuditionFrom(trimStartSec);
    }
    dragStateRef.current = null;
  };

  const handleTrackBackgroundClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (dragStateRef.current) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const clickRatio = Math.max(
      0,
      Math.min(1, (e.clientX - rect.left) / rect.width)
    );
    const clickedSec = clickRatio * safeFull;
    const newStart = Math.max(
      0,
      Math.min(
        safeFull - clipDurationSec,
        Math.round((clickedSec - clipDurationSec / 2) * 2) / 2
      )
    );
    onChangeRange(newStart, clipDurationSec);
    if (autoAudition && audioUrl) {
      startAuditionFrom(newStart);
    }
  };

  return (
    <div className="bg-zinc-50 dark:bg-[#16171b] border border-zinc-200 dark:border-zinc-800 rounded-xl p-4 space-y-3.5">
      {audioUrl && (
        <audio
          ref={previewAudioRef}
          src={audioUrl}
          onEnded={() => setIsPreviewPlaying(false)}
          className="hidden"
        />
      )}

      {/* 上部バー */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="inline-flex items-center gap-1.5 font-semibold text-zinc-900 dark:text-zinc-100 font-mono">
            <Scissors className="w-3.5 h-3.5 text-amber-500" />
            {formatMMSS(trimStartSec)} 〜{' '}
            {formatMMSS(trimStartSec + clipDurationSec)}
            <span className="text-zinc-500 dark:text-zinc-400 font-sans font-normal">
              ({clipDurationSec}秒)
            </span>
          </span>

          {audioUrl ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={togglePreviewPlay}
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg font-medium transition ${
                  isPreviewPlaying
                    ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900'
                    : 'bg-white dark:bg-zinc-800 text-zinc-800 dark:text-zinc-200 border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-700'
                }`}
              >
                {isPreviewPlaying ? (
                  <>
                    <Pause className="w-3.5 h-3.5" /> 停止 (
                    {formatMMSS(previewCurrentSec)})
                  </>
                ) : (
                  <>
                    <Play className="w-3.5 h-3.5" /> 試聴
                  </>
                )}
              </button>

              <label className="inline-flex items-center gap-1 text-[11px] text-zinc-500 dark:text-zinc-400 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={autoAudition}
                  onChange={(e) => setAutoAudition(e.target.checked)}
                  className="accent-amber-500"
                />
                <Volume2 className="w-3 h-3" />
                移動時に自動試聴
              </label>
            </div>
          ) : (
            <span className="text-[11px] text-zinc-400 dark:text-zinc-500">
              音源読込で動かした位置から自動試聴できます
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 bg-white dark:bg-zinc-900 p-0.5 rounded-lg border border-zinc-200 dark:border-zinc-800">
            {[15, 30, 45, 60].map((sec) => (
              <button
                key={sec}
                type="button"
                onClick={() => {
                  onChangeRange(trimStartSec, sec);
                  if (autoAudition && audioUrl) startAuditionFrom(trimStartSec);
                }}
                className={`px-2 py-0.5 rounded-md text-xs font-medium transition ${
                  Math.round(clipDurationSec) === sec
                    ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900'
                    : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                }`}
              >
                {sec}s
              </button>
            ))}
          </div>

          {onRegenerateCuts && (
            <button
              type="button"
              onClick={onRegenerateCuts}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                hasPendingRangeChange
                  ? 'bg-amber-500 text-zinc-950 hover:bg-amber-400 shadow-sm'
                  : 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 hover:opacity-90'
              }`}
            >
              <RefreshCw className="w-3.5 h-3.5" />
              この区間でカットを再生成
            </button>
          )}
        </div>
      </div>

      {/* ドラッグ可能な波形バー */}
      <div
        ref={trackRef}
        onClick={handleTrackBackgroundClick}
        className="relative h-14 bg-white dark:bg-[#111216] rounded-lg border border-zinc-200 dark:border-zinc-800 overflow-hidden select-none cursor-pointer"
        title="ハイライト枠をドラッグして使う位置を移動、左右の端で長さを調整"
      >
        <div className="absolute inset-0 flex items-end px-1 py-1.5 gap-[1px] opacity-35 pointer-events-none">
          {fullPeaks.map((amp, i) => (
            <div
              key={i}
              className="flex-1 bg-zinc-400 dark:bg-zinc-500 rounded-full"
              style={{ height: `${Math.round(amp * 88)}%` }}
            />
          ))}
        </div>

        {isPreviewPlaying && (
          <div
            className="absolute top-0 bottom-0 z-30 w-0.5 bg-zinc-900 dark:bg-white pointer-events-none"
            style={{
              left: `${Math.min(
                100,
                Math.max(0, (previewCurrentSec / safeFull) * 100)
              )}%`,
            }}
          />
        )}

        <div
          onPointerDown={(e) => handlePointerDown(e, 'move')}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onClick={(e) => e.stopPropagation()}
          style={{
            left: `${leftPct}%`,
            width: `${widthPct}%`,
          }}
          className="absolute top-0 bottom-0 z-20 bg-amber-500/20 hover:bg-amber-500/25 border-y-2 border-amber-500 cursor-grab active:cursor-grabbing flex items-center justify-center"
        >
          <div
            onPointerDown={(e) => handlePointerDown(e, 'resize-left')}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            className="absolute left-0 top-0 bottom-0 w-3 -ml-1 bg-amber-500 hover:bg-amber-400 cursor-ew-resize flex items-center justify-center"
          >
            <div className="w-0.5 h-5 bg-white dark:bg-zinc-950 rounded-full" />
          </div>

          <span className="pointer-events-none px-2 py-0.5 rounded bg-zinc-900/85 text-white text-[10px] font-mono">
            {formatMMSS(trimStartSec)} - {formatMMSS(trimStartSec + clipDurationSec)}
          </span>

          {typeof climaxSec === 'number' && (
            <div
              style={{
                left: `${Math.max(
                  4,
                  Math.min(
                    96,
                    (climaxSec / Math.max(1, clipDurationSec)) * 100
                  )
                )}%`,
              }}
              className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-red-500/90 z-10"
              title={`サビ頭: +${climaxSec}s (曲中 ${formatMMSS(trimStartSec + climaxSec)})`}
            >
              <div className="w-2 h-2 rounded-full bg-red-500 -ml-[3px] mt-0.5 shadow" />
            </div>
          )}

          <div
            onPointerDown={(e) => handlePointerDown(e, 'resize-right')}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            className="absolute right-0 top-0 bottom-0 w-3 -mr-1 bg-amber-500 hover:bg-amber-400 cursor-ew-resize flex items-center justify-center"
          >
            <div className="w-0.5 h-5 bg-white dark:bg-zinc-950 rounded-full" />
          </div>
        </div>
      </div>

      {/* サビ頭微調整 */}
      {typeof climaxSec === 'number' && onChangeClimaxSec && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-zinc-600 dark:text-zinc-400 flex items-center gap-1.5 shrink-0">
              <Flame className="w-3.5 h-3.5 text-red-500" />
              サビ頭:
              <strong className="text-zinc-900 dark:text-zinc-100 font-mono">
                +{climaxSec}s
              </strong>
              <span className="text-[11px] font-mono text-zinc-400">
                (曲中 {formatMMSS(trimStartSec + climaxSec)})
              </span>
            </span>

            {audioUrl && (
              <button
                type="button"
                onClick={() => {
                  const rawRel = previewCurrentSec - trimStartSec;
                  const maxClimax = Math.max(4, clipDurationSec - 2.5);
                  const clamped = Math.max(
                    2.0,
                    Math.min(maxClimax, Math.round(rawRel * 2) / 2)
                  );
                  onChangeClimaxSec(clamped);
                }}
                className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-300 border border-red-200 dark:border-red-900/60 hover:bg-red-100 dark:hover:bg-red-950/70 transition"
                title="試聴再生中の位置をサビ頭に設定する"
              >
                今の位置をサビ頭に
              </button>
            )}
          </div>

          <input
            type="range"
            min={2.0}
            max={Math.max(4, clipDurationSec - 2.5)}
            step={0.5}
            value={Math.min(climaxSec, Math.max(4, clipDurationSec - 2.5))}
            onChange={(e) => onChangeClimaxSec(Number(e.target.value))}
            className="w-40 sm:w-64 accent-amber-500"
          />
        </div>
      )}
    </div>
  );
};
