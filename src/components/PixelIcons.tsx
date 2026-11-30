import type { SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

export function PixelRoseIcon({ size = 24, className = '', ...props }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      shapeRendering="crispEdges"
      className={`inline-block shrink-0 ${className}`}
      aria-hidden="true"
      {...props}
    >
      {/* Crisp dark pixel outline for high contrast on light/dark cards */}
      <rect x="5" y="1" width="6" height="1" fill="#1A0B2E" />
      <rect x="3" y="2" width="2" height="1" fill="#1A0B2E" />
      <rect x="11" y="2" width="2" height="1" fill="#1A0B2E" />
      <rect x="2" y="3" width="1" height="4" fill="#1A0B2E" />
      <rect x="13" y="3" width="1" height="4" fill="#1A0B2E" />
      <rect x="3" y="7" width="2" height="1" fill="#1A0B2E" />
      <rect x="11" y="7" width="2" height="1" fill="#1A0B2E" />
      <rect x="5" y="8" width="6" height="1" fill="#1A0B2E" />

      {/* Vibrant ruby/pink petals */}
      <rect x="5" y="2" width="6" height="2" fill="#FF477E" />
      <rect x="3" y="3" width="10" height="4" fill="#FF5D8F" />
      <rect x="4" y="3" width="4" height="2" fill="#FFB3C6" />
      <rect x="6" y="4" width="3" height="2" fill="#C9184A" />
      <rect x="5" y="7" width="6" height="1" fill="#C9184A" />

      {/* Stem & leaves */}
      <rect x="7" y="9" width="2" height="6" fill="#0F9D8A" />
      <rect x="4" y="10" width="3" height="2" fill="#2EC4B6" />
      <rect x="9" y="11" width="3" height="2" fill="#2EC4B6" />
    </svg>
  );
}

export function PixelCrownIcon({ size = 22, className = '', ...props }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      shapeRendering="crispEdges"
      className={`inline-block shrink-0 ${className}`}
      aria-hidden="true"
      {...props}
    >
      <rect x="1" y="4" width="14" height="9" fill="#1A0B2E" />
      <rect x="2" y="3" width="2" height="2" fill="#FFD166" />
      <rect x="7" y="2" width="2" height="2" fill="#FFD166" />
      <rect x="12" y="3" width="2" height="2" fill="#FFD166" />
      <rect x="2" y="5" width="12" height="6" fill="#FFB703" />
      <rect x="4" y="5" width="2" height="2" fill="#FFF3B0" />
      <rect x="10" y="5" width="2" height="2" fill="#FFF3B0" />
      <rect x="7" y="7" width="2" height="2" fill="#E63946" />
      <rect x="2" y="11" width="12" height="1" fill="#FB8500" />
    </svg>
  );
}

export function PixelMusicNoteIcon({ size = 22, className = '', ...props }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      shapeRendering="crispEdges"
      className={`inline-block shrink-0 ${className}`}
      aria-hidden="true"
      {...props}
    >
      <rect x="6" y="2" width="7" height="2" fill="#1A0B2E" />
      <rect x="6" y="4" width="2" height="8" fill="#1A0B2E" />
      <rect x="11" y="4" width="2" height="7" fill="#1A0B2E" />
      <rect x="3" y="10" width="5" height="3" fill="#FF477E" />
      <rect x="8" y="9" width="5" height="3" fill="#38BDF8" />
    </svg>
  );
}

export function PixelSunIcon({ size = 18, className = '', ...props }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      shapeRendering="crispEdges"
      className={`inline-block shrink-0 ${className}`}
      aria-hidden="true"
      {...props}
    >
      <rect x="7" y="1" width="2" height="2" fill="#F59E0B" />
      <rect x="7" y="13" width="2" height="2" fill="#F59E0B" />
      <rect x="1" y="7" width="2" height="2" fill="#F59E0B" />
      <rect x="13" y="7" width="2" height="2" fill="#F59E0B" />
      <rect x="3" y="3" width="2" height="2" fill="#FBBF24" />
      <rect x="11" y="3" width="2" height="2" fill="#FBBF24" />
      <rect x="3" y="11" width="2" height="2" fill="#FBBF24" />
      <rect x="11" y="11" width="2" height="2" fill="#FBBF24" />
      <rect x="5" y="5" width="6" height="6" fill="#FBBF24" />
      <rect x="6" y="6" width="4" height="4" fill="#FEF08A" />
    </svg>
  );
}

export function PixelArrowDownIcon({ size = 18, className = '', ...props }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      shapeRendering="crispEdges"
      className={`inline-block shrink-0 ${className}`}
      aria-hidden="true"
      {...props}
    >
      <rect x="7" y="1" width="2" height="7" fill="currentColor" />
      <rect x="5" y="8" width="6" height="2" fill="currentColor" />
      <rect x="6" y="10" width="4" height="2" fill="currentColor" />
      <rect x="7" y="12" width="2" height="2" fill="currentColor" />
    </svg>
  );
}

export function PixelMoonIcon({ size = 18, className = '', ...props }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      shapeRendering="crispEdges"
      className={`inline-block shrink-0 ${className}`}
      aria-hidden="true"
      {...props}
    >
      <rect x="6" y="2" width="4" height="2" fill="#38BDF8" />
      <rect x="4" y="4" width="4" height="2" fill="#38BDF8" />
      <rect x="3" y="6" width="3" height="4" fill="#0284C7" />
      <rect x="4" y="10" width="4" height="2" fill="#0284C7" />
      <rect x="6" y="12" width="6" height="2" fill="#38BDF8" />
      <rect x="10" y="10" width="3" height="2" fill="#38BDF8" />
      <rect x="11" y="4" width="2" height="2" fill="#FF477E" />
    </svg>
  );
}

export function PixelRefreshIcon({ size = 16, className = '', ...props }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      shapeRendering="crispEdges"
      className={`inline-block shrink-0 ${className}`}
      aria-hidden="true"
      {...props}
    >
      <rect x="4" y="2" width="7" height="2" fill="currentColor" />
      <rect x="10" y="4" width="3" height="2" fill="currentColor" />
      <rect x="11" y="2" width="2" height="4" fill="currentColor" />
      <rect x="2" y="4" width="2" height="5" fill="currentColor" />
      <rect x="5" y="12" width="7" height="2" fill="currentColor" />
      <rect x="3" y="10" width="3" height="2" fill="currentColor" />
      <rect x="3" y="10" width="2" height="4" fill="currentColor" />
      <rect x="12" y="7" width="2" height="5" fill="currentColor" />
    </svg>
  );
}

export function PixelStarIcon({ size = 16, className = '', ...props }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      shapeRendering="crispEdges"
      className={`inline-block shrink-0 ${className}`}
      aria-hidden="true"
      {...props}
    >
      <rect x="7" y="1" width="2" height="3" fill="#F59E0B" />
      <rect x="7" y="12" width="2" height="3" fill="#F59E0B" />
      <rect x="1" y="7" width="3" height="2" fill="#F59E0B" />
      <rect x="12" y="7" width="3" height="2" fill="#F59E0B" />
      <rect x="3" y="3" width="2" height="2" fill="#FBBF24" />
      <rect x="11" y="3" width="2" height="2" fill="#FBBF24" />
      <rect x="3" y="11" width="2" height="2" fill="#FBBF24" />
      <rect x="11" y="11" width="2" height="2" fill="#FBBF24" />
      <rect x="5" y="5" width="6" height="6" fill="#FBBF24" />
      <rect x="6" y="6" width="4" height="4" fill="#FEF08A" />
    </svg>
  );
}
