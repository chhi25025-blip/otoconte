import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

export interface AnimatedListProps<T> {
  items: T[];
  getKey: (item: T) => string;
  activeKey?: string | null;
  onSelect: (item: T) => void;
  renderItem: (
    item: T,
    state: { isActive: boolean; isHighlighted: boolean }
  ) => React.ReactNode;
  ariaLabel?: string;
  className?: string;
}

interface HighlightBox {
  top: number;
  height: number;
  visible: boolean;
}

export function AnimatedList<T>({
  items,
  getKey,
  activeKey = null,
  onSelect,
  renderItem,
  ariaLabel = 'リスト',
  className = '',
}: AnimatedListProps<T>) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const itemRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  const [box, setBox] = useState<HighlightBox>({ top: 0, height: 0, visible: false });
  const [hasMeasured, setHasMeasured] = useState(false);

  const highlightKey = hoveredKey ?? focusedKey ?? activeKey ?? null;

  const measure = useCallback((key: string | null) => {
    const container = containerRef.current;
    if (!container || !key) {
      setBox((prev) => (prev.visible ? { ...prev, visible: false } : prev));
      return;
    }
    const el = itemRefs.current[key];
    if (!el) {
      setBox((prev) => (prev.visible ? { ...prev, visible: false } : prev));
      return;
    }
    const top = el.offsetTop;
    const height = el.offsetHeight;
    setBox((prev) =>
      prev.top === top && prev.height === height && prev.visible
        ? prev
        : { top, height, visible: true }
    );
    setHasMeasured(true);
  }, []);

  useLayoutEffect(() => {
    measure(highlightKey);
  }, [highlightKey, items.length, measure]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const ro = new ResizeObserver(() => measure(highlightKey));
    ro.observe(container);
    return () => ro.disconnect();
  }, [highlightKey, measure]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (items.length === 0) return;
    const currentKey = focusedKey ?? activeKey ?? getKey(items[0]);
    const currentIndex = Math.max(
      0,
      items.findIndex((item) => getKey(item) === currentKey)
    );

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const next = items[(currentIndex + 1) % items.length];
      const nextKey = getKey(next);
      setFocusedKey(nextKey);
      itemRefs.current[nextKey]?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const prev = items[(currentIndex - 1 + items.length) % items.length];
      const prevKey = getKey(prev);
      setFocusedKey(prevKey);
      itemRefs.current[prevKey]?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter' && focusedKey) {
      const target = items.find((item) => getKey(item) === focusedKey);
      if (target) {
        e.preventDefault();
        onSelect(target);
      }
    }
  };

  return (
    <div
      ref={containerRef}
      role="listbox"
      aria-label={ariaLabel}
      tabIndex={0}
      onMouseLeave={() => setHoveredKey(null)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setFocusedKey(null);
        }
      }}
      onKeyDown={handleKeyDown}
      className={`relative space-y-1 focus:outline-none focus-visible:ring-1 focus-visible:ring-amber-500/60 rounded-xl ${className}`}
    >
      {/* Gliding selection/hover backdrop */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 rounded-xl bg-white/80 dark:bg-white/[0.12] backdrop-blur-md shadow-sm ring-1 ring-slate-900/[0.13] dark:ring-white/[0.16] will-change-transform"
        style={{
          height: box.height,
          opacity: box.visible ? 1 : 0,
          transform: `translate3d(0, ${box.top}px, 0)`,
          transition: hasMeasured
            ? 'transform 260ms cubic-bezier(0.22, 1, 0.36, 1), height 220ms cubic-bezier(0.22, 1, 0.36, 1), opacity 160ms ease'
            : 'none',
        }}
      />

      {items.map((item) => {
        const key = getKey(item);
        const isActive = activeKey === key;
        const isHighlighted = highlightKey === key;

        return (
          <div
            key={key}
            ref={(el) => {
              itemRefs.current[key] = el;
            }}
            role="option"
            aria-selected={isActive}
            onMouseEnter={() => setHoveredKey(key)}
            onClick={() => onSelect(item)}
            className="relative z-10 cursor-pointer rounded-xl"
          >
            {renderItem(item, { isActive, isHighlighted })}
          </div>
        );
      })}
    </div>
  );
}
