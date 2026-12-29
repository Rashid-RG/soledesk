import React, { useMemo } from 'react';
import { encodeCode128B } from '../domain/code128';

interface BarcodeSvgProps {
  value: string;
  height?: number;
  showText?: boolean;
  className?: string;
}

export const BarcodeSvg: React.FC<BarcodeSvgProps> = ({
  value,
  height = 44,
  showText = true,
  className = '',
}) => {
  const encoded = useMemo(() => encodeCode128B(value), [value]);

  return (
    <div className={`inline-flex flex-col items-center ${className}`}>
      <svg
        role="img"
        aria-label={`Barcode ${value}`}
        viewBox={`0 0 ${encoded.totalModules} ${height}`}
        preserveAspectRatio="none"
        className="w-full"
        style={{ height }}
      >
        <rect x="0" y="0" width={encoded.totalModules} height={height} fill="#FFFFFF" />
        {encoded.bars.map((bar, idx) => (
          <rect
            key={idx}
            x={bar.x}
            y={2}
            width={bar.width}
            height={height - 4}
            fill="#111827"
          />
        ))}
      </svg>
      {showText && (
        <span className="mt-0.5 text-[10px] font-numeric tracking-[0.12em] text-[#111827]">
          {value}
        </span>
      )}
    </div>
  );
};
