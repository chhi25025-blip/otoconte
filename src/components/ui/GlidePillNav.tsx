import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

export interface GlidePillNavItem<T extends string = string> {
  id: T;
  label: string;
  shortLabel?: string;
}

export interface GlidePillNavProps<T extends string = string> {
  items: GlidePillNavItem<T>[];
  activeId: T;
  onSelect: (id: T) => void;
  theme: 'light' | 'dark';
  ariaLabel?: string;
  className?: string;
}

interface PillMetrics {
  left: number;
  width: number;
  ready: boolean;
}

export function GlidePillNav<T extends string = string>({
  items,
  activeId,
  onSelect,
  theme,
  ariaLabel = 'セクション切替',
  className = '',
}: GlidePillNavProps<T>) {
  const navRef = useRef<HTMLDivElement | null>(null);
  const btnRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const [hoveredId, setHoveredId] = useState<T | null>(null);
  const [pill, setPill] = useState<PillMetrics>({ left: 0, width: 0, ready: false });

  const targetId = hoveredId ?? activeId;

  const measure = useCallback((id: T) => {
    const container = navRef.current;
    const el = btnRefs.current[id];
    if (!container || !el) return;

    const left = el.offsetLeft;
    const width = el.offsetWidth;

    setPill((prev) =>
      prev.left === left && prev.width === width && prev.ready
        ? prev
        : { left, width, ready: true }
    );
  }, []);

  useLayoutEffect(() => {
    measure(targetId);
  }, [targetId, items.length, measure]);

  useEffect(() => {
    const container = navRef.current;
    if (!container) return;

    const handleResize = () => measure(targetId);
    const ro = new ResizeObserver(handleResize);
    ro.observe(container);

    let cancelled = false;
    document.fonts?.ready?.then(() => {
      if (!cancelled) measure(targetId);
    });

    return () => {
      cancelled = true;
      ro.disconnect();
    };
  }, [targetId, measure]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const idx = items.findIndex((item) => item.id === activeId);
    if (idx === -1) return;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      const next = items[(idx + 1) % items.length];
      onSelect(next.id);
      btnRefs.current[next.id]?.focus();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      const prev = items[(idx - 1 + items.length) % items.length];
      onSelect(prev.id);
      btnRefs.current[prev.id]?.focus();
    }
  };

  const isDark = theme === 'dark';

  return (
    <div
      ref={navRef}
      role="tablist"
      aria-label={ariaLabel}
      onMouseLeave={() => setHoveredId(null)}
      onKeyDown={handleKeyDown}
      className={`relative inline-flex items-center p-1 rounded-full overflow-hidden border backdrop-blur-xl select-none transition-colors ${
        isDark
          ? 'bg-white/[0.10] border-white/[0.18] shadow-lg shadow-black/35'
          : 'bg-white/60 border-slate-900/[0.13] shadow-lg shadow-slate-900/10 ring-1 ring-inset ring-white/80'
      } ${className}`}
    >
      {/* Gliding pill indicator (zero bounce, strictly clipped inside outer capsule) */}
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute top-1 bottom-1 left-0 rounded-full will-change-transform ${
          isDark
            ? 'bg-zinc-100 shadow-sm shadow-black/35'
            : 'bg-zinc-900 shadow-sm shadow-zinc-900/20'
        }`}
        style={{
          width: pill.width,
          opacity: pill.ready ? 1 : 0,
          transform: `translate3d(${pill.left}px, 0, 0)`,
          transition: pill.ready
            ? 'transform 240ms cubic-bezier(0.22, 1, 0.36, 1), width 240ms cubic-bezier(0.22, 1, 0.36, 1), opacity 160ms ease'
            : 'none',
        }}
      />

      {items.map((item) => {
        const isActive = item.id === activeId;
        const isTarget = item.id === targetId;

        return (
          <button
            key={item.id}
            ref={(el) => {
              btnRefs.current[item.id] = el;
            }}
            type="button"
            role="tab"
            aria-selected={isActive}
            onMouseEnter={() => setHoveredId(item.id)}
            onFocus={() => setHoveredId(item.id)}
            onBlur={() => setHoveredId(null)}
            onClick={() => onSelect(item.id)}
            className={`relative z-10 px-2.5 sm:px-4 py-1.5 rounded-full text-[11px] sm:text-[13px] whitespace-nowrap transition-colors duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/70 ${
              isTarget
                ? isDark
                  ? 'text-zinc-950 font-semibold'
                  : 'text-white font-semibold'
                : isActive
                  ? isDark
                    ? 'text-white font-semibold'
                    : 'text-zinc-900 font-semibold'
                  : isDark
                    ? 'text-zinc-200/85 font-medium'
                    : 'text-zinc-700 font-medium'
            }`}
          >
            {item.shortLabel ? (
              <>
                <span className="sm:hidden">{item.shortLabel}</span>
                <span className="hidden sm:inline">{item.label}</span>
              </>
            ) : (
              item.label
            )}
            {isActive && !isTarget && (
              <span
                aria-hidden="true"
                className={`absolute bottom-0.5 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full ${
                  isDark ? 'bg-amber-400' : 'bg-amber-500'
                }`}
              />
            )}
          </button>
        );
      })}
    </div>
  );
}
