import { useState } from 'react';
import { Activity, Info } from 'lucide-react';

/**
 * Interactive Window-Level Audio Timeline (Section 11).
 *
 * Displays proportional analyzed windows vs unanalyzed regions from real
 * backend `window_scores`. Never invents sub-window manipulation boundaries.
 */
export default function SuspiciousTimelinePanel({
  windowScores = [],
  totalDurationSec = 0,
  playbackTimeSec = 0,
  onSeekToSec = null,
}) {
  const [selectedIdx, setSelectedIdx] = useState(0);

  if (!Array.isArray(windowScores) || windowScores.length === 0) return null;

  const lastEnd = windowScores.reduce((acc, w) => Math.max(acc, Number(w.end_sec) || 0), 0);
  const fullDur = Math.max(totalDurationSec || 0, lastEnd, 0.1);
  const coveredUntil = Math.min(fullDur, lastEnd);
  const unanalyzedRatio = Math.max(0, (fullDur - coveredUntil) / fullDur);
  const selected = windowScores[selectedIdx] || windowScores[0];
  const cursorPct = Math.max(0, Math.min(100, ((playbackTimeSec || 0) / fullDur) * 100));

  const suspiciousCount = windowScores.filter((w) => w.result === 'spoof').length;

  return (
    <div
      data-testid="suspicious-audio-timeline"
      className="p-4 sm:p-5 rounded-xl bg-black/25 border border-white/15 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-white flex items-center gap-2">
          <Activity className="h-4 w-4 text-brand-300" />
          Window-Level Model Timeline
        </h3>
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <span className="px-2 py-0.5 rounded-full bg-white/[0.08] border border-white/15 text-white/85">
            Duration: {fullDur.toFixed(2)}s
          </span>
          <span className="px-2 py-0.5 rounded-full bg-brand-500/20 border border-brand-400/35 text-white">
            Analyzed: {windowScores.length} window{windowScores.length > 1 ? 's' : ''}
          </span>
          {suspiciousCount > 0 && (
            <span className="px-2 py-0.5 rounded-full bg-red-500/20 border border-red-400/35 text-red-200">
              {suspiciousCount} flagged window{suspiciousCount > 1 ? 's' : ''}
            </span>
          )}
        </div>
      </div>

      {/* Interactive Timeline Strip */}
      <div className="relative h-12 rounded-xl bg-black/50 border border-white/15 overflow-hidden flex items-stretch">
        {windowScores.map((win, idx) => {
          const wDur = Math.max(0.05, (Number(win.end_sec) || 0) - (Number(win.start_sec) || 0));
          const widthPct = Math.max(4, (wDur / fullDur) * 100);
          const leftPct = ((Number(win.start_sec) || 0) / fullDur) * 100;
          const isSpoof = win.result === 'spoof';
          const isSelected = idx === selectedIdx;

          return (
            <button
              key={win.window_index ?? idx}
              type="button"
              onClick={() => {
                setSelectedIdx(idx);
                onSeekToSec?.(Number(win.start_sec) || 0);
              }}
              style={{ left: `${leftPct}%`, width: `${Math.min(100 - leftPct, widthPct)}%` }}
              title={`Window ${(win.window_index ?? idx) + 1}: ${Number(win.start_sec).toFixed(2)}s – ${Number(win.end_sec).toFixed(2)}s (${win.result})`}
              className={`absolute top-0 bottom-0 border-r border-black/40 transition flex flex-col items-center justify-center text-[11px] font-mono ${
                isSpoof
                  ? 'bg-red-500/35 hover:bg-red-500/50 text-red-100'
                  : 'bg-brand-500/30 hover:bg-brand-500/45 text-white'
              } ${isSelected ? 'ring-2 ring-inset ring-white' : ''}`}
            >
              <span className="font-semibold truncate px-1">W{(win.window_index ?? idx) + 1}</span>
              <span className="text-[10px] opacity-80 truncate px-1">
                {win.logit_margin >= 0 ? '+' : ''}
                {Number(win.logit_margin).toFixed(1)}
              </span>
            </button>
          );
        })}

        {unanalyzedRatio > 0.01 && (
          <div
            style={{ left: `${(coveredUntil / fullDur) * 100}%`, width: `${unanalyzedRatio * 100}%` }}
            title="Unanalyzed trailing segment (switch to Full Recording Scan to evaluate)"
            className="absolute top-0 bottom-0 bg-white/[0.06] border-l border-dashed border-white/25 flex items-center justify-center text-[10px] text-white/55 px-2 truncate pointer-events-none"
          >
            Unanalyzed ({(fullDur - coveredUntil).toFixed(1)}s)
          </div>
        )}

        {/* Playback position line */}
        <div
          style={{ left: `${cursorPct}%` }}
          className="absolute top-0 bottom-0 w-0.5 bg-white shadow-[0_0_8px_rgba(255,255,255,0.8)] pointer-events-none"
        />
      </div>

      {/* Selected Window Detail */}
      {selected && (
        <div className="p-3 rounded-lg bg-black/35 border border-white/10 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div>
            <span className="font-semibold text-white">
              Window {(selected.window_index ?? selectedIdx) + 1}:{' '}
              {Number(selected.start_sec).toFixed(2)}s &ndash; {Number(selected.end_sec).toFixed(2)}s
            </span>
            <span className="text-white/65 ml-2">
              Prediction:{' '}
              <strong className={selected.result === 'spoof' ? 'text-red-300' : 'text-brand-300'}>
                {selected.result === 'spoof' ? 'Suspected AI' : 'Likely Genuine'}
              </strong>{' '}
              (Bonafide {Number(selected.raw_score).toFixed(3)} / Spoof{' '}
              {Number(selected.spoof_logit).toFixed(3)})
            </span>
          </div>
          {onSeekToSec && (
            <button
              type="button"
              onClick={() => onSeekToSec(Number(selected.start_sec) || 0)}
              className="px-2.5 py-1 rounded-lg bg-brand-500/20 hover:bg-brand-500/35 border border-brand-400/35 text-white text-[11px] font-medium"
            >
              Seek to {Number(selected.start_sec).toFixed(1)}s
            </button>
          )}
        </div>
      )}

      {/* Conservative Explanation Notice */}
      <div className="flex items-start gap-2 text-[11px] text-white/65 leading-relaxed">
        <Info className="h-3.5 w-3.5 text-brand-300 flex-shrink-0 mt-0.5" />
        <span>
          Displays fixed-window (~4.04s) AASIST model scores rather than confirmed manipulation
          timestamps. Peak shapes in waveforms or spectrograms alone are not proof of synthesis.
        </span>
      </div>
    </div>
  );
}
