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
    >
      <rect width="64" height="64" rx="16" fill="#090a0b" />
      <rect
        x="1"
        y="1"
        width="62"
        height="62"
        rx="15"
        stroke="var(--vg-a)"
        strokeOpacity="0.45"
        strokeWidth="1.5"
      />
      <path
        d="M14 24h4l4 16 6-22 6 28 5-16 4 8h7"
        stroke="var(--vg-a)"
        strokeWidth="3.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="50" cy="30" r="2.75" fill="var(--vg-a)" />
    </svg>
  );
}
