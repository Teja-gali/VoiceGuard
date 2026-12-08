import { useEffect, useState } from 'react';
import { CheckCircle2, Loader2, XCircle } from 'lucide-react';

export const ANALYSIS_STAGES = [
  { id: 'validating', label: 'Validating audio' },
  { id: 'preparing', label: 'Preparing audio' },
  { id: 'quality', label: 'Checking audio quality' },
  { id: 'inference', label: 'Running AI inference' },
  { id: 'processing', label: 'Processing results' },
  { id: 'saving', label: 'Saving analysis' },
];

/**
 * Truthful indeterminate stage progress interface (never fabricates fake 0-100% progress).
 */
export default function AnalysisProgressPanel({
  activeStage = 'validating',
  statusText = '',
  onCancel = null,
}) {
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    setElapsedSec(0);
    const id = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  const activeIdx = Math.max(
    0,
    ANALYSIS_STAGES.findIndex((s) => s.id === activeStage)
  );

  return (
    <div
      data-testid="analysis-progress-panel"
      className="glass-card p-5 border border-brand-400/45 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Loader2 className="h-5 w-5 text-brand-400 animate-spin" />
          <div>
            <div className="text-sm font-bold text-white flex flex-wrap items-center gap-2">
              <span>{statusText || ANALYSIS_STAGES[activeIdx]?.label || 'Processing...'}</span>
              {elapsedSec >= 2 && (
                <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-white/10 text-white/80">
                  {elapsedSec}s elapsed
                </span>
              )}
            </div>
            <div className="text-xs text-white/65">
              {elapsedSec >= 4
                ? 'Waking serverless CPU engine & running AASIST / ECAPA-TDNN — initial cold-start requests typically take 10–20s (indeterminate progress).'
                : 'CPU neural pipeline running on the server (indeterminate progress — no simulated percentage).'}
            </div>
          </div>
        </div>
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            data-testid="progress-cancel-btn"
            className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-red-500/20 hover:bg-red-500/30 border border-red-400/40 text-xs font-semibold text-white flex items-center gap-1.5 transition"
          >
            <XCircle className="h-4 w-4 text-red-300" />
            Cancel Analysis
          </button>
        )}
      </div>

      {/* Indeterminate pulse bar */}
      <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
        <div className="h-full w-1/3 rounded-full bg-gradient-to-r from-brand-600 via-brand-400 to-brand-300 animate-pulse" />
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-xs">
        {ANALYSIS_STAGES.map((stage, idx) => {
          const isDone = idx < activeIdx;
          const isCurrent = idx === activeIdx;
          return (
            <div
              key={stage.id}
              className={`rounded-lg px-2.5 py-2 border flex items-center gap-1.5 transition ${
                isDone
                  ? 'bg-brand-500/15 border-brand-400/35 text-brand-200'
                  : isCurrent
                  ? 'bg-brand-500/25 border-brand-400/60 text-white font-semibold'
                  : 'bg-black/25 border-white/10 text-white/45'
              }`}
            >
              {isDone ? (
                <CheckCircle2 className="h-3.5 w-3.5 text-brand-300 flex-shrink-0" />
              ) : isCurrent ? (
                <Loader2 className="h-3.5 w-3.5 text-brand-300 animate-spin flex-shrink-0" />
              ) : (
                <span className="h-2 w-2 rounded-full bg-white/25 flex-shrink-0 mx-0.5" />
              )}
              <span className="truncate">{stage.label}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
