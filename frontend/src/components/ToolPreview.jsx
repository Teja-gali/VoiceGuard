import samples from './featurePreviewData.json';
import './ToolPreview.css';

// Static preview plots derived from anonymized signal envelopes (no audio files or simulated scores).
function Wave({ clip }) {
  return (
    <svg viewBox="0 0 330 80" preserveAspectRatio="none" aria-hidden="true">
      {samples[clip].peaks.map((peak, i) => {
        const height = Math.max(2, peak * 0.76);
        return (
          <rect
            key={i}
            x={i * 3}
            y={40 - height / 2}
            width="2"
            height={height}
            rx="1"
            fill="currentColor"
            opacity={0.58}
          />
        );
      })}
    </svg>
  );
}

function Spectrum({ clip }) {
  // 72 time bins by 16 frequency bands, ordered high to low.
  const levels = Array(8).fill('');
  Array.from(samples[clip].heat).forEach((level, i) => {
    if (level !== '0') levels[level] += 'M' + (i % 72) + ' ' + Math.floor(i / 72) + 'h1v1h-1z';
  });
  return (
    <svg viewBox="0 0 72 16" preserveAspectRatio="none" aria-hidden="true">
      {levels.map((d, i) => d && <path key={i} d={d} fill="currentColor" opacity={i / 7} />)}
    </svg>
  );
}

export function ToolPreview({ path }) {
  const dashboard = path === '/dashboard';
  const report = path === '/reports';
  const pair = path === '/audio-comparison';
  return (
    <div className="vg-tool-preview" aria-hidden="true">
      <div className="vg-signal-label">
        <span>{dashboard ? 'Weekly activity' : report ? 'Spectrogram' : pair ? 'Two waveforms' : 'Waveform'}</span>
        <span>{dashboard ? 'Example' : 'Preview'}</span>
      </div>
      <div className="vg-signal-chart">
        {dashboard ? (
          <div className="vg-week">
            {[22, 52, 38, 82, 61, 96, 47].map((height, i) => (
              <i key={i} style={{ height: `${height}%` }} />
            ))}
          </div>
        ) : report ? (
          <Spectrum clip="h" />
        ) : (
          <Wave clip="h" />
        )}
        {pair && <Wave clip="s" />}
      </div>
    </div>
  );
}

export default ToolPreview;
