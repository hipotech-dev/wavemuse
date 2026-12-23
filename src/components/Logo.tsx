/** WaveMuse mark: a continuous W-shaped waveform. Keep in sync with public/icons/logo.svg. */
import { useId } from 'react';

export function Logo({ className = '' }: { className?: string }) {
  // Unique per instance: a gradient inside a hidden SVG would otherwise blank the others.
  const id = useId();
  return (
    <svg viewBox="0 0 64 64" className={className} role="img" aria-label="WaveMuse">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="var(--accent)" />
          <stop offset="1" stopColor="var(--accent2)" />
        </linearGradient>
      </defs>
      <path d="M7 24c4 0 5 22 11 22s8-30 14-30 8 30 14 30 7-22 11-22" fill="none" stroke={`url(#${id})`} strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
