/**
 * Theme-aware VoiceGuard waveform emblem.
 * Uses active CSS brand variables so the mark automatically renders Emerald Green
 * for guests and Vibrant Orange (#F97316 / #FB923C) after login across light/dark modes.
 */
export default function BrandMark({ className = 'h-8 w-8' }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={className}
      style={{ filter: 'drop-shadow(0 0 8px rgb(var(--vg-brand-500) / 0.38))' }}
    >
      <rect width="64" height="64" rx="16" fill="#090807" />
      <rect
        x="1"
        y="1"
        width="62"
        height="62"
        rx="15"
        stroke="rgb(var(--vg-brand-400) / 0.45)"
        strokeWidth="1.5"
      />
      <path
        d="M14 24h4l4 16 6-22 6 28 5-16 4 8h7"
        stroke="rgb(var(--vg-brand-500))"
        strokeWidth="3.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="50" cy="30" r="2.75" fill="rgb(var(--vg-brand-300))" />
    </svg>
  );
}
