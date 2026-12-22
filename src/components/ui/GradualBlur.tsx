import React from 'react';

export interface GradualBlurProps {
  position: 'top' | 'bottom';
  visible: boolean;
  /** Blur band height in pixels. Default: 28. */
  height?: number;
  className?: string;
}

const LAYERS = [
  { blur: 1, stopStart: 0, stopEnd: 40 },
  { blur: 2, stopStart: 15, stopEnd: 65 },
  { blur: 4, stopStart: 35, stopEnd: 88 },
  { blur: 7, stopStart: 58, stopEnd: 100 },
] as const;

export const GradualBlur: React.FC<GradualBlurProps> = ({
  position,
  visible,
  height = 28,
  className = '',
}) => {
  const direction = position === 'top' ? 'to top' : 'to bottom';

  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none absolute inset-x-0 z-20 transition-opacity duration-200 ${
        position === 'top' ? 'top-0' : 'bottom-0'
      } ${className}`}
      style={{
        height,
        opacity: visible ? 1 : 0,
      }}
    >
      {LAYERS.map((layer) => {
        const mask = `linear-gradient(${direction}, transparent ${layer.stopStart}%, black ${layer.stopEnd}%)`;
        return (
          <div
            key={layer.blur}
            className="absolute inset-0"
            style={{
              backdropFilter: `blur(${layer.blur}px)`,
              WebkitBackdropFilter: `blur(${layer.blur}px)`,
              maskImage: mask,
              WebkitMaskImage: mask,
            }}
          />
        );
      })}
    </div>
  );
};
