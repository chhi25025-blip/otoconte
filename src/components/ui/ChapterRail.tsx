import React, { useMemo, useRef, useState } from 'react';

export interface ChapterRailItem {
  id: string;
  index: number;
  title: string;
  subLabel?: string;
  startSec: number;
  durationSec: number;
  barColorClass: string;
}

export interface ChapterRailProps {
  chapters: ChapterRailItem[];
  totalDurationSec: number;
  currentSec: number;
  climaxSec?: number;
  viewStartRatio?: number;
  viewEndRatio?: number;
  isZoomed?: boolean;
  onSeek: (sec: number) => void;
  onSelectChapter?: (id: string) => void;
}

function formatSec(sec: number): string {
  return `${Math.max(0, sec).toFixed(1)}s`;
}

/**
 * React Bits `Chapter Rail` inspired zero-dependency overview & navigator bar
 * sitting directly above the zoomable cut timeline.
 */
export const ChapterRail: React.FC<ChapterRailProps> = ({
  chapters,
  totalDurationSec,
  currentSec,
  climaxSec,
  viewStartRatio = 0,
  viewEndRatio = 1,
  isZoomed = false,
  onSeek,
  onSelectChapter,
}) => {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);

  const [isHovering, setIsHovering] = useState(false);
  const [hoverSec, setHoverSec] = useState<number | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const safeTotal = Math.max(1, totalDurationSec);
  const clampedCurrent = Math.max(0, Math.min(safeTotal, currentSec));
  const currentPct = (clampedCurrent / safeTotal) * 100;

  const activeChapter = useMemo(() => {
    if (chapters.length === 0) return null;
    return (
      chapters.find(
        (c) => clampedCurrent >= c.startSec && clampedCurrent < c.startSec + c.durationSec
      ) ?? chapters[chapters.length - 1]
    );
  }, [chapters, clampedCurrent]);

  const peekChapter = useMemo(() => {
    if (hoverSec === null || chapters.length === 0) return null;
    return (
      chapters.find((c) => hoverSec >= c.startSec && hoverSec < c.startSec + c.durationSec) ??
      chapters[chapters.length - 1]
    );
  }, [chapters, hoverSec]);

  const clientXToSec = (clientX: number, snap = true): number => {
    const el = trackRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    const width = Math.max(1, rect.width);
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / width));
    let sec = ratio * safeTotal;

    // Gentle 5px snap to chapter boundaries while scrubbing
    if (snap && chapters.length > 0) {
      const snapThresholdSec = (5 / width) * safeTotal;
      for (const ch of chapters) {
        if (Math.abs(sec - ch.startSec) <= snapThresholdSec) {
          sec = ch.startSec;
          break;
        }
      }
    }

    return Number(sec.toFixed(1));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    draggingRef.current = true;
    setIsDragging(true);
    e.currentTarget.setPointerCapture(e.pointerId);
    const sec = clientXToSec(e.clientX, true);
    setHoverSec(sec);
    onSeek(sec);
    const hit = chapters.find((c) => sec >= c.startSec && sec < c.startSec + c.durationSec);
    if (hit && onSelectChapter) onSelectChapter(hit.id);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const sec = clientXToSec(e.clientX, draggingRef.current);
    setHoverSec(sec);
    if (!draggingRef.current) return;
    onSeek(sec);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    setIsDragging(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    const sec = clientXToSec(e.clientX, true);
    const hit = chapters.find((c) => sec >= c.startSec && sec < c.startSec + c.durationSec);
    if (hit && onSelectChapter) onSelectChapter(hit.id);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (chapters.length === 0) return;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      onSeek(Number(Math.min(safeTotal, clampedCurrent + (e.shiftKey ? 2 : 0.5)).toFixed(1)));
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      onSeek(Number(Math.max(0, clampedCurrent - (e.shiftKey ? 2 : 0.5)).toFixed(1)));
    } else if (e.key === 'Home') {
      e.preventDefault();
      onSeek(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      onSeek(safeTotal);
    } else if (e.key === 'PageDown' && activeChapter) {
      e.preventDefault();
      const next = chapters[Math.min(chapters.length - 1, activeChapter.index + 1)];
      onSeek(next.startSec);
      onSelectChapter?.(next.id);
    } else if (e.key === 'PageUp' && activeChapter) {
      e.preventDefault();
      const prev = chapters[Math.max(0, activeChapter.index - 1)];
      onSeek(prev.startSec);
      onSelectChapter?.(prev.id);
    }
  };

  const clampedViewStart = Math.max(0, Math.min(1, viewStartRatio));
  const clampedViewEnd = Math.max(clampedViewStart, Math.min(1, viewEndRatio));
  const showViewportBracket = isZoomed && clampedViewEnd - clampedViewStart < 0.99;
  const hoverPct = hoverSec !== null ? (hoverSec / safeTotal) * 100 : null;
  const clampedTooltipPct = hoverPct !== null ? Math.max(10, Math.min(90, hoverPct)) : 50;

  return (
    <div className="space-y-1.5 select-none">
      {/* 上段キャプション：現在のカット番号・タイトル・ズーム表示範囲 */}
      <div className="flex items-center justify-between gap-2 text-[11px] min-h-[20px]">
        <div className="flex items-center gap-2 min-w-0">
          {activeChapter && (
            <>
              <span className="inline-flex items-center justify-center px-1.5 py-0.5 rounded-md font-mono font-bold text-[10px] tabular-nums bg-slate-900/[0.08] dark:bg-white/[0.12] text-zinc-800 dark:text-zinc-100 shrink-0">
                {String(activeChapter.index + 1).padStart(2, '0')}
              </span>
              <span className="font-semibold text-zinc-800 dark:text-zinc-100 truncate">
                {activeChapter.title}
              </span>
              {activeChapter.subLabel && (
                <span className="hidden sm:inline text-zinc-500 dark:text-zinc-400 truncate">
                  · {activeChapter.subLabel}
                </span>
              )}
            </>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0 font-mono tabular-nums text-[10px]">
          {showViewportBracket && (
            <span className="px-1.5 py-0.5 rounded-md bg-amber-500/[0.14] dark:bg-amber-400/20 text-amber-700 dark:text-amber-200 border border-amber-500/30">
              表示 {formatSec(clampedViewStart * safeTotal)} –{' '}
              {formatSec(clampedViewEnd * safeTotal)}
            </span>
          )}
          <span className="text-zinc-500 dark:text-zinc-400">
            全体 {formatSec(safeTotal)}
          </span>
        </div>
      </div>

      {/* セグメント分割レイル本体（Chapter Rail） */}
      <div
        ref={trackRef}
        role="slider"
        tabIndex={0}
        aria-label="全体チャプターレイル"
        aria-valuemin={0}
        aria-valuemax={safeTotal}
        aria-valuenow={clampedCurrent}
        onPointerEnter={() => setIsHovering(true)}
        onPointerLeave={() => {
          setIsHovering(false);
          if (!draggingRef.current) setHoverSec(null);
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onKeyDown={handleKeyDown}
        className="relative h-7 flex items-center cursor-pointer touch-none focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/60 rounded-full"
      >
        {/* ホバー時のフローティングプレビュー */}
        {(isHovering || isDragging) && hoverSec !== null && peekChapter && (
          <div
            style={{ left: `${clampedTooltipPct}%` }}
            className="pointer-events-none absolute -top-9 -translate-x-1/2 z-40 px-2.5 py-1 rounded-lg bg-zinc-900/95 dark:bg-zinc-100/95 text-white dark:text-zinc-950 shadow-lg text-[10px] whitespace-nowrap flex items-center gap-1.5 transition-[left] duration-75"
          >
            <span className="font-mono font-bold text-amber-400 dark:text-amber-600">
              #{peekChapter.index + 1}
            </span>
            <span className="font-medium max-w-[140px] truncate">{peekChapter.title}</span>
            <span className="font-mono tabular-nums opacity-75">{formatSec(hoverSec)}</span>
          </div>
        )}

        {/* ズーム表示中のビューポート枠（全体の中で今見ている位置） */}
        {showViewportBracket && (
          <div
            aria-hidden="true"
            style={{
              left: `${clampedViewStart * 100}%`,
              width: `${Math.max(2, (clampedViewEnd - clampedViewStart) * 100)}%`,
            }}
            className="pointer-events-none absolute top-0.5 bottom-0.5 z-10 rounded-full border border-amber-500/80 dark:border-amber-300/80 bg-amber-500/[0.08] dark:bg-amber-300/[0.10] shadow-xs"
          />
        )}

        {/* サビ頭マーカー */}
        {typeof climaxSec === 'number' && climaxSec > 0 && climaxSec < safeTotal && (
          <div
            aria-hidden="true"
            style={{ left: `${(climaxSec / safeTotal) * 100}%` }}
            className="pointer-events-none absolute top-1 bottom-1 w-[2px] -ml-[1px] z-20 bg-amber-500/90 rounded-full"
          />
        )}

        {/* 各カットの丸ピルセグメント */}
        <div className="relative z-0 w-full flex items-center gap-[3px]">
          {chapters.map((ch) => {
            const widthPct = Math.max(0.5, (ch.durationSec / safeTotal) * 100);
            const chEnd = ch.startSec + ch.durationSec;
            const playedPct =
              clampedCurrent >= chEnd
                ? 100
                : clampedCurrent <= ch.startSec
                  ? 0
                  : ((clampedCurrent - ch.startSec) / Math.max(0.1, ch.durationSec)) * 100;
            const ghostPct =
              hoverSec === null
                ? 0
                : hoverSec >= chEnd
                  ? 100
                  : hoverSec <= ch.startSec
                    ? 0
                    : ((hoverSec - ch.startSec) / Math.max(0.1, ch.durationSec)) * 100;
            const isPeek = peekChapter?.id === ch.id && (isHovering || isDragging);

            return (
              <div
                key={ch.id}
                style={{ width: `${widthPct}%` }}
                className={`relative rounded-full overflow-hidden bg-slate-900/[0.12] dark:bg-white/[0.14] transition-all duration-150 ${
                  isPeek ? 'h-3' : 'h-2'
                }`}
              >
                {/* ホバー時のゴースト進捗 */}
                {ghostPct > playedPct && (
                  <div
                    className="absolute inset-y-0 left-0 bg-slate-900/20 dark:bg-white/25"
                    style={{ width: `${ghostPct}%` }}
                  />
                )}
                {/* 再生済み進捗 */}
                {playedPct > 0 && (
                  <div
                    className={`absolute inset-y-0 left-0 ${ch.barColorClass}`}
                    style={{ width: `${playedPct}%` }}
                  />
                )}
              </div>
            );
          })}
        </div>

        {/* ホバー時の垂直ガイドライン */}
        {(isHovering || isDragging) && hoverPct !== null && (
          <div
            aria-hidden="true"
            style={{ left: `${hoverPct}%` }}
            className="pointer-events-none absolute top-1 bottom-1 w-[2px] -ml-[1px] z-20 rounded-full bg-zinc-900/45 dark:bg-white/60"
          />
        )}

        {/* 現在位置の丸サム */}
        <div
          aria-hidden="true"
          style={{ left: `${currentPct}%` }}
          className={`pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 z-30 rounded-full bg-zinc-900 dark:bg-white ring-2 ring-white dark:ring-zinc-900 shadow-md transition-transform duration-150 ${
            isDragging || isHovering ? 'w-3.5 h-3.5 scale-110' : 'w-3 h-3'
          }`}
        />
      </div>
    </div>
  );
};
