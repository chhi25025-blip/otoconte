import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Flame,
  Pause,
  Play,
  RefreshCw,
  Scissors,
  SkipBack,
  Volume2,
} from 'lucide-react';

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

type DragMode = 'move' | 'resize-left' | 'resize-right' | 'playhead' | 'climax';

const TARGET_BARS = 240;
const MIN_CLIP_SEC = 8;
const MAX_CLIP_SEC = 60;
const RULER_STEPS = [1, 2, 5, 10, 15, 20, 30, 60, 120] as const;

function formatMMSS(sec: number): string {
  const safe = Math.max(0, sec);
  const m = Math.floor(safe / 60);
  const s = (safe % 60).toFixed(1).padStart(4, '0');
  return `${m}:${s}`;
}

function formatRulerTime(sec: number): string {
  const safe = Math.max(0, Math.round(sec));
  const m = Math.floor(safe / 60);
  const s = String(safe % 60).padStart(2, '0');
  return `${m}:${s}`;
}

function resampleWaveform(peaks: number[], targetCount = TARGET_BARS): number[] {
  if (!peaks || peaks.length === 0) {
    return Array.from({ length: targetCount }, () => 0.12);
  }
  const out: number[] = [];
  const srcLen = peaks.length;
  let maxVal = 0.001;

  for (let i = 0; i < targetCount; i += 1) {
    const startF = (i / targetCount) * srcLen;
    const endF = ((i + 1) / targetCount) * srcLen;
    const start = Math.floor(startF);
    const end = Math.min(srcLen, Math.max(start + 1, Math.ceil(endF)));
    let peak = 0;
    for (let j = start; j < end; j += 1) {
      const v = Math.abs(peaks[j] ?? 0);
      if (v > peak) peak = v;
    }
    if (peak > maxVal) maxVal = peak;
    out.push(peak);
  }

  return out.map((v) => Math.max(0.06, Math.min(1, v / maxVal)));
}

function computeRulerTicks(totalSec: number): {
  majors: number[];
  minors: number[];
} {
  const targetStep = totalSec / 6;
  let step: number = RULER_STEPS[RULER_STEPS.length - 1];
  for (const candidate of RULER_STEPS) {
    if (candidate >= targetStep) {
      step = candidate;
      break;
    }
  }
  const majors: number[] = [];
  const minors: number[] = [];
  const minorStep = step / 4;

  for (let t = 0; t <= totalSec + 0.001; t += step) {
    majors.push(Number(t.toFixed(2)));
    for (let m = 1; m < 4; m += 1) {
      const mt = t + minorStep * m;
      if (mt < totalSec - 0.1) {
        minors.push(Number(mt.toFixed(2)));
      }
    }
  }

  return { majors, minors };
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
  const startedInRangeRef = useRef<boolean>(true);
  const playheadRef = useRef<number>(trimStartSec);

  const [isPreviewPlaying, setIsPreviewPlaying] = useState(false);
  const [autoAudition, setAutoAudition] = useState(true);
  const [playheadSec, setPlayheadSec] = useState<number>(trimStartSec);
  const [activeDragMode, setActiveDragMode] = useState<DragMode | null>(null);

  const dragStateRef = useRef<{
    mode: DragMode;
    startX: number;
    initialStartSec: number;
    initialDurationSec: number;
    moved: boolean;
    didAdjustRange: boolean;
  } | null>(null);

  const safeFull = Math.max(10, fullDurationSec || 180);
  const safeEndSec = Math.min(safeFull, trimStartSec + clipDurationSec);
  const leftPct = Math.max(0, Math.min(96, (trimStartSec / safeFull) * 100));
  const widthPct = Math.max(
    3,
    Math.min(100 - leftPct, (clipDurationSec / safeFull) * 100)
  );
  const rightInsetPct = Math.max(0, 100 - (leftPct + widthPct));
  const clampedPlayhead = Math.max(0, Math.min(safeFull, playheadSec));
  const playheadPct = (clampedPlayhead / safeFull) * 100;
  const isPlayheadInRange =
    clampedPlayhead >= trimStartSec - 0.05 && clampedPlayhead <= safeEndSec + 0.05;
  const maxClimaxSec = Math.max(4, clipDurationSec - 2.5);
  const climaxAbsSec =
    typeof climaxSec === 'number'
      ? Math.min(safeEndSec, trimStartSec + Math.min(climaxSec, maxClimaxSec))
      : null;
  const climaxAbsPct =
    climaxAbsSec !== null ? Math.max(0, Math.min(100, (climaxAbsSec / safeFull) * 100)) : null;

  const bars = useMemo(() => resampleWaveform(fullPeaks, TARGET_BARS), [fullPeaks]);
  const rulerTicks = useMemo(() => computeRulerTicks(safeFull), [safeFull]);

  useEffect(() => {
    playheadRef.current = clampedPlayhead;
  }, [clampedPlayhead]);

  // Keep playhead within bounds when track duration changes
  useEffect(() => {
    setPlayheadSec((prev) => {
      const next = Math.max(0, Math.min(safeFull, prev));
      playheadRef.current = next;
      return next;
    });
  }, [safeFull]);

  // Sync audio playback progress and smart loop (only loop when playback began inside [In, Out])
  useEffect(() => {
    const audio = previewAudioRef.current;
    if (!audio || !isPreviewPlaying) return;

    let rafId = 0;
    const tick = () => {
      if (!audio.paused) {
        const cur = audio.currentTime;
        const rangeEnd = trimStartSec + clipDurationSec;
        if (startedInRangeRef.current && cur >= rangeEnd) {
          audio.currentTime = trimStartSec;
          playheadRef.current = trimStartSec;
          setPlayheadSec(trimStartSec);
        } else {
          playheadRef.current = cur;
          setPlayheadSec(cur);
        }
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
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

  const updateAudioCurrentTime = (sec: number) => {
    const clamped = Math.max(0, Math.min(safeFull, Number(sec.toFixed(1))));
    playheadRef.current = clamped;
    setPlayheadSec(clamped);
    startedInRangeRef.current =
      clamped >= trimStartSec - 0.1 && clamped < trimStartSec + clipDurationSec - 0.1;
    const audio = previewAudioRef.current;
    if (audio && audioUrl) {
      try {
        audio.currentTime = clamped;
      } catch {
        // ignore if metadata not yet loaded
      }
    }
    return clamped;
  };

  const playFrom = (sec: number) => {
    const audio = previewAudioRef.current;
    if (!audio || !audioUrl) return;
    const target = updateAudioCurrentTime(sec);
    startedInRangeRef.current =
      target >= trimStartSec - 0.1 && target < trimStartSec + clipDurationSec - 0.1;
    audio
      .play()
      .then(() => setIsPreviewPlaying(true))
      .catch(() => {});
  };

  const togglePlayRef = useRef<() => void>(() => {});

  const togglePlayFromPlayhead = () => {
    const audio = previewAudioRef.current;
    if (!audio || !audioUrl) return;
    if (audio.paused) {
      // Resume from the current independent playhead position instead of resetting to range start
      const resumeAt =
        playheadRef.current >= safeFull - 0.25 ? trimStartSec : playheadRef.current;
      playFrom(resumeAt);
    } else {
      audio.pause();
      setIsPreviewPlaying(false);
    }
  };

  togglePlayRef.current = togglePlayFromPlayhead;

  // Space key toggles audition play/pause from the current playhead
  useEffect(() => {
    if (!audioUrl) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        (e.code !== 'Space' && e.key !== ' ') ||
        e.repeat ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey
      ) {
        return;
      }
      if (document.querySelector('[aria-modal="true"]')) return;
      const target = (e.target as HTMLElement | null) ?? (document.activeElement as HTMLElement | null);
      if (target) {
        const tag = target.tagName;
        if (tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) {
          return;
        }
        if (tag === 'INPUT') {
          const inputType = (target as HTMLInputElement).type;
          if (inputType !== 'range' && inputType !== 'checkbox') {
            return;
          }
        }
      }
      e.preventDefault();
      togglePlayRef.current();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [audioUrl]);

  const clientXToSec = (clientX: number): number => {
    const track = trackRef.current;
    if (!track) return 0;
    const rect = track.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return ratio * safeFull;
  };

  const startDrag = (
    e: React.PointerEvent<HTMLElement>,
    mode: DragMode
  ) => {
    e.stopPropagation();
    dragStateRef.current = {
      mode,
      startX: e.clientX,
      initialStartSec: trimStartSec,
      initialDurationSec: clipDurationSec,
      moved: false,
      didAdjustRange: false,
    };
    setActiveDragMode(mode);
    e.currentTarget.setPointerCapture(e.pointerId);

    if (mode === 'playhead') {
      const targetSec = clientXToSec(e.clientX);
      updateAudioCurrentTime(targetSec);
    } else if (mode === 'climax' && onChangeClimaxSec) {
      const rawRel = clientXToSec(e.clientX) - trimStartSec;
      const clamped = Math.max(2.0, Math.min(maxClimaxSec, Math.round(rawRel * 2) / 2));
      onChangeClimaxSec(clamped);
    }
  };

  const handleDragMove = (e: React.PointerEvent<HTMLElement>) => {
    const drag = dragStateRef.current;
    const track = trackRef.current;
    if (!drag || !track) return;

    const dx = e.clientX - drag.startX;
    if (Math.abs(dx) > 4) {
      drag.moved = true;
    }

    if (drag.mode === 'playhead') {
      updateAudioCurrentTime(clientXToSec(e.clientX));
      return;
    }

    if (drag.mode === 'climax' && onChangeClimaxSec) {
      const rawRel = clientXToSec(e.clientX) - trimStartSec;
      const clamped = Math.max(2.0, Math.min(maxClimaxSec, Math.round(rawRel * 2) / 2));
      onChangeClimaxSec(clamped);
      return;
    }

    if (drag.mode === 'move' && !drag.moved) {
      return;
    }

    const trackWidth = track.clientWidth || 600;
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
        drag.didAdjustRange = true;
        onChangeRange(nextStart, drag.initialDurationSec);
        if (autoAudition && audioUrl) {
          updateAudioCurrentTime(nextStart);
        }
      }
    } else if (drag.mode === 'resize-left') {
      const endSec = drag.initialStartSec + drag.initialDurationSec;
      const nextStart = Math.max(
        0,
        Math.min(endSec - MIN_CLIP_SEC, Number((drag.initialStartSec + deltaSec).toFixed(1)))
      );
      const nextDur = Math.min(MAX_CLIP_SEC, Number((endSec - nextStart).toFixed(1)));
      const adjustedStart = Number((endSec - nextDur).toFixed(1));
      drag.didAdjustRange = true;
      onChangeRange(adjustedStart, nextDur);
      if (autoAudition && audioUrl) {
        updateAudioCurrentTime(adjustedStart);
      }
    } else if (drag.mode === 'resize-right') {
      const nextDur = Math.max(
        MIN_CLIP_SEC,
        Math.min(
          Math.min(MAX_CLIP_SEC, safeFull - drag.initialStartSec),
          Number((drag.initialDurationSec + deltaSec).toFixed(1))
        )
      );
      drag.didAdjustRange = true;
      onChangeRange(drag.initialStartSec, nextDur);
    }
  };

  const handleDragEnd = (e: React.PointerEvent<HTMLElement>) => {
    const drag = dragStateRef.current;
    if (!drag) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }

    if (drag.mode === 'move' && !drag.moved) {
      // Simple click inside selection window -> seek independent Playhead WITHOUT moving range
      const targetSec = clientXToSec(e.clientX);
      if (isPreviewPlaying && audioUrl) {
        playFrom(targetSec);
      } else {
        updateAudioCurrentTime(targetSec);
      }
    } else if (drag.didAdjustRange && drag.mode !== 'resize-right' && autoAudition && audioUrl) {
      playFrom(trimStartSec);
    } else if (drag.mode === 'playhead' && isPreviewPlaying && audioUrl) {
      playFrom(playheadRef.current);
    }

    dragStateRef.current = null;
    setActiveDragMode(null);
  };

  const handleTrackPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // Clicking anywhere on the muted waveform or ruler seeks the independent Playhead immediately
    startDrag(e, 'playhead');
  };

  const handleKeyHandle = (
    e: React.KeyboardEvent<HTMLElement>,
    mode: 'left' | 'right' | 'playhead'
  ) => {
    const step = e.shiftKey ? 2.0 : 0.5;
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const dir = e.key === 'ArrowRight' ? 1 : -1;

    if (mode === 'playhead') {
      updateAudioCurrentTime(playheadRef.current + dir * step);
      return;
    }

    if (mode === 'left') {
      const endSec = trimStartSec + clipDurationSec;
      const nextStart = Math.max(
        0,
        Math.min(endSec - MIN_CLIP_SEC, Number((trimStartSec + dir * step).toFixed(1)))
      );
      const nextDur = Math.min(MAX_CLIP_SEC, Number((endSec - nextStart).toFixed(1)));
      onChangeRange(Number((endSec - nextDur).toFixed(1)), nextDur);
    } else {
      const nextDur = Math.max(
        MIN_CLIP_SEC,
        Math.min(
          Math.min(MAX_CLIP_SEC, safeFull - trimStartSec),
          Number((clipDurationSec + dir * step).toFixed(1))
        )
      );
      onChangeRange(trimStartSec, nextDur);
    }
  };

  const handleSetClimaxFromPlayhead = () => {
    if (!onChangeClimaxSec) return;
    const rawRel = clampedPlayhead - trimStartSec;
    const clamped = Math.max(2.0, Math.min(maxClimaxSec, Math.round(rawRel * 2) / 2));
    onChangeClimaxSec(clamped);
  };

  const handleAuditionClimax = () => {
    if (typeof climaxSec !== 'number' || !audioUrl) return;
    const target = Math.max(0, trimStartSec + Math.max(0, climaxSec - 2.0));
    playFrom(target);
  };

  const isResizing =
    activeDragMode === 'resize-left' || activeDragMode === 'resize-right';

  return (
    <div className="rounded-2xl p-4 space-y-3.5 bg-white/55 dark:bg-white/[0.04] border border-slate-900/[0.11] dark:border-white/[0.12] ring-1 ring-inset ring-white/70 dark:ring-0">
      {audioUrl && (
        <audio
          ref={previewAudioRef}
          src={audioUrl}
          onEnded={() => setIsPreviewPlaying(false)}
          className="hidden"
        />
      )}

      {/* 上部バー（Trim Range スタイル：再生ボタン・区間タイムスタンプ・尺・再生成） */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          {audioUrl ? (
            <div className="inline-flex items-center gap-1.5">
              <button
                type="button"
                onClick={togglePlayFromPlayhead}
                className={`w-8 h-8 rounded-full inline-flex items-center justify-center transition shadow-xs ${
                  isPreviewPlaying
                    ? 'bg-amber-500 text-zinc-950 hover:bg-amber-400'
                    : 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 hover:opacity-90'
                }`}
                title={
                  isPreviewPlaying
                    ? '一時停止（現在位置を保持 / Space）'
                    : '再生ヘッドの位置から再生（Space）'
                }
                aria-label={isPreviewPlaying ? '一時停止' : '再生'}
              >
                {isPreviewPlaying ? (
                  <Pause className="w-3.5 h-3.5" />
                ) : (
                  <Play className="w-3.5 h-3.5 ml-0.5" />
                )}
              </button>

              <button
                type="button"
                onClick={() => playFrom(trimStartSec)}
                className="w-7 h-7 rounded-full inline-flex items-center justify-center bg-white/65 dark:bg-white/[0.09] border border-slate-900/[0.14] dark:border-white/[0.15] text-zinc-700 dark:text-zinc-200 hover:bg-white/95 dark:hover:bg-white/[0.16] transition"
                title="選択範囲の先頭から再生"
                aria-label="選択範囲の先頭から再生"
              >
                <SkipBack className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
              音源読込で再生ヘッド試聴が可能
            </span>
          )}

          {/* In → Out 区間表示 */}
          <div className="inline-flex items-center gap-1.5 font-mono tabular-nums text-[12px] text-zinc-800 dark:text-zinc-100">
            <span
              className={
                activeDragMode === 'resize-left'
                  ? 'text-amber-600 dark:text-amber-400 font-bold'
                  : 'font-semibold'
              }
            >
              {formatMMSS(trimStartSec)}
            </span>
            <ArrowRight className="w-3 h-3 text-zinc-400" />
            <span
              className={
                activeDragMode === 'resize-right'
                  ? 'text-amber-600 dark:text-amber-400 font-bold'
                  : 'font-semibold'
              }
            >
              {formatMMSS(safeEndSec)}
            </span>
          </div>

          {/* 独立再生ヘッドの現在位置 */}
          <span
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-mono tabular-nums text-[10px] bg-sky-500/[0.12] dark:bg-cyan-400/15 text-sky-700 dark:text-cyan-200 border border-sky-500/25 dark:border-cyan-300/25"
            title="現在の再生ヘッド位置（波形クリック／上部の青つまみで移動）"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-sky-500 dark:bg-cyan-300" />
            {formatMMSS(clampedPlayhead)}
            {isPlayheadInRange && (
              <span className="text-sky-600/80 dark:text-cyan-200/75">
                (+{(clampedPlayhead - trimStartSec).toFixed(1)}s)
              </span>
            )}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-mono tabular-nums text-[11px] font-semibold bg-slate-900/[0.06] dark:bg-white/[0.09] text-zinc-800 dark:text-zinc-100 border border-slate-900/[0.10] dark:border-white/[0.12] transition-transform ${
              isResizing ? 'scale-105 text-amber-600 dark:text-amber-300' : ''
            }`}
          >
            <Scissors className="w-3 h-3 text-amber-500" />
            {clipDurationSec.toFixed(1)}s
          </span>

          <div className="inline-flex items-center gap-0.5 bg-slate-900/[0.06] dark:bg-white/[0.08] p-0.5 rounded-lg border border-slate-900/[0.12] dark:border-white/[0.12]">
            {[15, 30, 45, 60].map((sec) => (
              <button
                key={sec}
                type="button"
                onClick={() => {
                  const clampedDur = Math.min(sec, Math.max(MIN_CLIP_SEC, safeFull));
                  const nextStart = Math.max(
                    0,
                    Math.min(trimStartSec, safeFull - clampedDur)
                  );
                  onChangeRange(Number(nextStart.toFixed(1)), clampedDur);
                  if (autoAudition && audioUrl) playFrom(nextStart);
                }}
                className={`px-2 py-0.5 rounded-md text-[11px] font-medium transition ${
                  Math.round(clipDurationSec) === sec
                    ? 'bg-white/95 dark:bg-white/[0.20] text-zinc-900 dark:text-white shadow-xs'
                    : 'text-zinc-600 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white'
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

      {/* Trim Range インセット波形ベッド（時間ルーラー・実波形2層・選択ハンドル・独立再生ヘッド・サビ頭ピン） */}
      <div className="rounded-xl bg-white/75 dark:bg-black/35 border border-slate-900/[0.12] dark:border-white/[0.12] px-3.5 pt-2 pb-3 select-none">
        <div
          ref={trackRef}
          onPointerDown={handleTrackPointerDown}
          onPointerMove={handleDragMove}
          onPointerUp={handleDragEnd}
          onPointerCancel={handleDragEnd}
          className="relative touch-none cursor-crosshair"
        >
          {/* 時間ルーラー（クリック／ドラッグで再生ヘッド移動） */}
          <div className="relative h-5 mb-1 border-b border-slate-900/[0.08] dark:border-white/[0.08]">
            {rulerTicks.minors.map((t) => (
              <div
                key={`m-${t}`}
                className="pointer-events-none absolute bottom-0 w-px h-1 bg-slate-400/50 dark:bg-white/15"
                style={{ left: `${(t / safeFull) * 100}%` }}
              />
            ))}
            {rulerTicks.majors.map((t) => {
              const pct = Math.min(100, (t / safeFull) * 100);
              const alignClass =
                pct < 4
                  ? 'translate-x-0'
                  : pct > 96
                    ? '-translate-x-full'
                    : '-translate-x-1/2';
              return (
                <div
                  key={`M-${t}`}
                  className="pointer-events-none absolute bottom-0 flex flex-col items-center"
                  style={{ left: `${pct}%` }}
                >
                  <span
                    className={`text-[9px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400 mb-0.5 whitespace-nowrap ${alignClass}`}
                  >
                    {formatRulerTime(t)}
                  </span>
                  <div className="w-px h-2 bg-slate-500/60 dark:bg-white/30" />
                </div>
              );
            })}
          </div>

          {/* 波形表示エリア */}
          <div className="relative h-[68px]">
            {/* 減光レイヤー（曲全体の実波形：240本の細いバー） */}
            <svg
              viewBox={`0 0 ${TARGET_BARS} 68`}
              preserveAspectRatio="none"
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 w-full h-full text-slate-400/50 dark:text-white/[0.22]"
            >
              {bars.map((amp, i) => {
                const barH = Math.max(3, Math.round(amp * 580) / 10);
                return (
                  <rect
                    key={`muted-${i}`}
                    x={i + 0.22}
                    y={(68 - barH) / 2}
                    width={0.56}
                    height={barH}
                    rx={0.28}
                    fill="currentColor"
                  />
                );
              })}
            </svg>

            {/* ハイライトレイヤー（選択範囲 [In, Out] 内のみクリップ表示） */}
            <svg
              viewBox={`0 0 ${TARGET_BARS} 68`}
              preserveAspectRatio="none"
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 w-full h-full text-amber-500 dark:text-amber-400"
              style={{
                clipPath: `inset(0 ${rightInsetPct}% 0 ${leftPct}%)`,
              }}
            >
              {bars.map((amp, i) => {
                const barH = Math.max(3, Math.round(amp * 580) / 10);
                return (
                  <rect
                    key={`active-${i}`}
                    x={i + 0.22}
                    y={(68 - barH) / 2}
                    width={0.56}
                    height={barH}
                    rx={0.28}
                    fill="currentColor"
                  />
                );
              })}
            </svg>

            {/* 選択範囲ウィンドウ（ドラッグで移動、単純クリックで再生ヘッド移動） */}
            <div
              onPointerDown={(e) => startDrag(e, 'move')}
              onPointerMove={handleDragMove}
              onPointerUp={handleDragEnd}
              onPointerCancel={handleDragEnd}
              style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
              className={`absolute top-0 bottom-0 z-10 border-y-[1.5px] border-amber-500 dark:border-amber-400 cursor-grab active:cursor-grabbing transition-colors ${
                activeDragMode === 'move' || isResizing
                  ? 'bg-amber-500/[0.18]'
                  : 'bg-amber-500/[0.10] hover:bg-amber-500/[0.14]'
              }`}
              title="クリックで再生ヘッド移動 / 左右ドラッグで使う範囲をスライド"
            >
              {/* 左トリムハンドル */}
              <div
                role="slider"
                tabIndex={0}
                aria-label="開始位置"
                aria-valuemin={0}
                aria-valuemax={safeFull}
                aria-valuenow={trimStartSec}
                onKeyDown={(e) => handleKeyHandle(e, 'left')}
                onPointerDown={(e) => startDrag(e, 'resize-left')}
                onPointerMove={handleDragMove}
                onPointerUp={handleDragEnd}
                onPointerCancel={handleDragEnd}
                className="group/lh absolute top-[-1.5px] bottom-[-1.5px] -left-2.5 w-3.5 rounded-l-lg bg-amber-500 dark:bg-amber-400 hover:bg-amber-400 dark:hover:bg-amber-300 cursor-ew-resize flex items-center justify-center shadow-sm transition-transform hover:scale-x-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
              >
                <div className="w-[2px] h-5 group-hover/lh:h-7 bg-white dark:bg-zinc-950 rounded-full transition-all" />
              </div>

              {/* 右トリムハンドル */}
              <div
                role="slider"
                tabIndex={0}
                aria-label="終了位置"
                aria-valuemin={0}
                aria-valuemax={safeFull}
                aria-valuenow={safeEndSec}
                onKeyDown={(e) => handleKeyHandle(e, 'right')}
                onPointerDown={(e) => startDrag(e, 'resize-right')}
                onPointerMove={handleDragMove}
                onPointerUp={handleDragEnd}
                onPointerCancel={handleDragEnd}
                className="group/rh absolute top-[-1.5px] bottom-[-1.5px] -right-2.5 w-3.5 rounded-r-lg bg-amber-500 dark:bg-amber-400 hover:bg-amber-400 dark:hover:bg-amber-300 cursor-ew-resize flex items-center justify-center shadow-sm transition-transform hover:scale-x-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
              >
                <div className="w-[2px] h-5 group-hover/rh:h-7 bg-white dark:bg-zinc-950 rounded-full transition-all" />
              </div>
            </div>

            {/* サビ頭マーカー（下端の赤いピンを直接ドラッグ可能） */}
            {climaxAbsPct !== null && typeof climaxSec === 'number' && (
              <div
                style={{ left: `${climaxAbsPct}%` }}
                className="absolute top-0 bottom-0 z-20 -ml-[1px] pointer-events-none"
                title={`サビ頭: +${climaxSec}s (曲中 ${formatMMSS(trimStartSec + climaxSec)})`}
              >
                <div className="w-[2px] h-full bg-rose-500/90" />
                {onChangeClimaxSec && (
                  <div
                    role="slider"
                    tabIndex={0}
                    aria-label="サビ頭位置"
                    aria-valuemin={2}
                    aria-valuemax={maxClimaxSec}
                    aria-valuenow={climaxSec}
                    onPointerDown={(e) => startDrag(e, 'climax')}
                    onPointerMove={handleDragMove}
                    onPointerUp={handleDragEnd}
                    onPointerCancel={handleDragEnd}
                    className="pointer-events-auto absolute -bottom-2.5 left-1/2 -translate-x-1/2 w-5 h-5 flex items-center justify-center cursor-ew-resize group/clx focus:outline-none"
                    title="ドラッグしてサビ頭位置を調整"
                  >
                    <span className="w-3 h-3 rounded-full bg-rose-500 ring-2 ring-white dark:ring-zinc-900 shadow-sm group-hover/clx:scale-125 transition-transform" />
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 独立・常時表示のドラッグ可能な再生ヘッド（ルーラー〜波形を貫通、上部フラッグつまみ） */}
          <div
            data-trim="playhead"
            style={{ left: `${playheadPct}%` }}
            className="absolute top-0 bottom-[-2px] z-30 -ml-[1px] pointer-events-none"
          >
            <div className="w-[2px] h-full bg-zinc-900 dark:bg-white shadow-[0_0_6px_rgba(14,165,233,0.45)]" />
            <div
              role="slider"
              tabIndex={0}
              aria-label="再生ヘッド"
              aria-valuemin={0}
              aria-valuemax={safeFull}
              aria-valuenow={clampedPlayhead}
              onKeyDown={(e) => handleKeyHandle(e, 'playhead')}
              onPointerDown={(e) => startDrag(e, 'playhead')}
              onPointerMove={handleDragMove}
              onPointerUp={handleDragEnd}
              onPointerCancel={handleDragEnd}
              className="pointer-events-auto absolute -top-1 left-1/2 -translate-x-1/2 w-6 h-5 flex items-start justify-center cursor-ew-resize group/ph focus:outline-none"
              title="ドラッグして好きな位置から試聴（選択範囲は変わりません）"
            >
              <span
                className={`w-3 h-3 rounded-b-full rounded-t-[3px] bg-sky-500 dark:bg-cyan-300 ring-2 ring-white dark:ring-zinc-900 shadow-sm transition-transform ${
                  activeDragMode === 'playhead'
                    ? 'scale-125'
                    : 'group-hover/ph:scale-110'
                }`}
              />
            </div>
          </div>
        </div>
      </div>

      {/* 下部バー：サビ頭微調整 ＋ 2秒前から確認 ＋ 自動試聴 */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 text-xs pt-0.5">
        {typeof climaxSec === 'number' && onChangeClimaxSec ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-zinc-600 dark:text-zinc-300 inline-flex items-center gap-1.5 shrink-0">
              <Flame className="w-3.5 h-3.5 text-rose-500" />
              サビ頭:
              <strong className="text-zinc-900 dark:text-zinc-100 font-mono tabular-nums">
                +{climaxSec}s
              </strong>
              <span className="text-[11px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                (曲中 {formatMMSS(trimStartSec + climaxSec)})
              </span>
            </span>

            <button
              type="button"
              onClick={handleSetClimaxFromPlayhead}
              className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-rose-500/[0.12] dark:bg-rose-500/20 text-rose-700 dark:text-rose-200 border border-rose-500/30 hover:bg-rose-500/20 dark:hover:bg-rose-500/30 transition"
              title="現在の再生ヘッド位置をサビ頭に設定する（停止中でも可）"
            >
              今の位置をサビ頭に
            </button>

            {audioUrl && (
              <button
                type="button"
                onClick={handleAuditionClimax}
                className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-white/65 dark:bg-white/[0.09] text-zinc-700 dark:text-zinc-200 border border-slate-900/[0.14] dark:border-white/[0.15] hover:bg-white/95 dark:hover:bg-white/[0.16] transition"
                title="サビ頭の2秒前から再生してタイミングを確認"
              >
                2秒前から確認
              </button>
            )}
          </div>
        ) : (
          <div />
        )}

        <div className="flex flex-wrap items-center gap-3 ml-auto">
          {typeof climaxSec === 'number' && onChangeClimaxSec && (
            <input
              type="range"
              min={2.0}
              max={maxClimaxSec}
              step={0.5}
              value={Math.min(climaxSec, maxClimaxSec)}
              onChange={(e) => onChangeClimaxSec(Number(e.target.value))}
              aria-label="サビ頭微調整スライダー"
              className="w-32 sm:w-44 accent-rose-500"
            />
          )}

          {audioUrl && (
            <label className="inline-flex items-center gap-1 text-[11px] text-zinc-600 dark:text-zinc-400 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={autoAudition}
                onChange={(e) => setAutoAudition(e.target.checked)}
                className="accent-amber-500"
              />
              <Volume2 className="w-3 h-3" />
              移動時に試聴
            </label>
          )}
        </div>
      </div>
    </div>
  );
};
