import type { CSSProperties } from 'react';

/*
  The mark: a U broken at the waterline. The part under the surface is
  displaced backwards, the way a stick bends in water and the way an undertow
  pulls what is under the surface back. Constant stroke, one colour, no detail
  that disappears at 16 px.
*/
export const MARK_PATHS = {
  stems: 'M9 3V15.5M23 3V15.5',
  bowl: 'M6.5 19V22a7 7 0 0 0 14 0V19',
};

export function Mark({ size = 24, color = 'currentColor', title }: { size?: number; color?: string; title?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" role={title ? 'img' : undefined} aria-hidden={title ? undefined : true}>
      {title && <title>{title}</title>}
      <g fill="none" stroke={color} strokeWidth={4.5} strokeLinecap="butt">
        <path d={MARK_PATHS.stems} />
        <path d={MARK_PATHS.bowl} />
      </g>
    </svg>
  );
}

/* Mark and name as one lockup: same weight in the letters as in the sign. */
export function Logo({ height = 24, style }: { height?: number; style?: CSSProperties }) {
  return (
    <span className="ut-logo" style={{ fontSize: Math.round(height * 0.92), ...style }} aria-label="Undertow" role="img">
      <Mark size={height} />
      <span className="ut-logo__name" aria-hidden>
        undertow
      </span>
    </span>
  );
}

/*
  App icon: a small object, not the shrunk logo. A square of deep water with
  the surface across it as a flare line; above it the U is paper, below it the
  displaced bowl takes the colour of the water. Used for the Forge app icon.
*/
export function AppIcon({ size = 48, mono = false }: { size?: number; mono?: boolean }) {
  const above = mono ? '#ffffff' : '#f4f2ec';
  const below = mono ? '#ffffff' : '#a6d0ca';
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden>
      <rect width="32" height="32" rx="7" fill={mono ? '#10252a' : '#0d3f47'} />
      {!mono && <path d="M0 16.9H32V25a7 7 0 0 1-7 7H7a7 7 0 0 1-7-7Z" fill="#0b333a" />}
      {!mono && <rect x="0" y="16.3" width="32" height="1.2" fill="#ee6a3a" />}
      <g transform="translate(16 16) scale(0.72) translate(-16 -16)" fill="none" strokeWidth={4.5}>
        <path d={MARK_PATHS.stems} stroke={above} />
        <path d={MARK_PATHS.bowl} stroke={below} />
      </g>
    </svg>
  );
}
