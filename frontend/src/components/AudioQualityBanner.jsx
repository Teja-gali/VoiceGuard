import { AlertTriangle, CheckCircle2, Info } from 'lucide-react';

const GRADE_STYLE = {
  good: 'bg-brand-500/20 border-brand-400/35 text-brand-200',
  fair: 'bg-amber-500/20 border-amber-400/35 text-amber-200',
  poor: 'bg-red-500/20 border-red-400/40 text-red-200',
};

/**
 * Shared pre-inference audio quality & reliability banner across Detection,
 * Speaker Verification, and Combined result views.
 */
export default function AudioQualityBanner({
  quality = null,
  secondaryQuality = null,
  warnings = [],
  primaryLabel = 'Audio Signal Quality',
  secondaryLabel = 'Target / Comparison Quality',
}) {
  if (!quality && (!warnings || !warnings.length)) return null;

  const activeWarnings = (warnings && warnings.length > 0)
    ? warnings
    : (quality?.warnings || []).filter((w) => w.severity !== 'info');

  return (
    <div
      className="p-4 rounded-xl bg-black/25 border border-white/15 mb-4 space-y-3"
      data-testid="audio-quality-banner"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-white">
          {quality?.overall_quality === 'poor' ? (
            <AlertTriangle className="h-4 w-4 text-amber-300 flex-shrink-0" />
          ) : (
            <CheckCircle2 className="h-4 w-4 text-brand-300 flex-shrink-0" />
          )}
          <span>{primaryLabel}</span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {quality && (
            <span
              className={`px-2.5 py-0.5 rounded-full border text-[11px] font-semibold uppercase ${
                GRADE_STYLE[quality.overall_quality] || GRADE_STYLE.fair
              }`}
            >
              {secondaryQuality ? `Ref: ${quality.overall_quality}` : quality.overall_quality}
            </span>
          )}
          {secondaryQuality && (
            <span
              className={`px-2.5 py-0.5 rounded-full border text-[11px] font-semibold uppercase ${
                GRADE_STYLE[secondaryQuality.overall_quality] || GRADE_STYLE.fair
              }`}
              title={secondaryLabel}
            >
              Target: {secondaryQuality.overall_quality}
            </span>
          )}
        </div>
      </div>

      {quality && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] text-white/75">
          <div>
            Active Speech:{' '}
            <span className="text-white font-medium">
              {quality.active_speech_sec?.toFixed?.(2)}s ({Math.round((quality.speech_activity_ratio || 0) * 100)}%)
            </span>
          </div>
          <div>
            RMS Energy:{' '}
            <span className="text-white font-medium">{quality.rms_dbfs?.toFixed?.(1)} dBFS</span>
          </div>
          <div>
            Clipping:{' '}
            <span className="text-white font-medium">
              {((quality.clipping_ratio || 0) * 100).toFixed(2)}%
            </span>
          </div>
          <div>
            Est. SNR:{' '}
            <span className="text-white font-medium">
              {quality.estimated_snr_db != null ? `~${quality.estimated_snr_db.toFixed(1)} dB` : 'Continuous / N/A'}
            </span>
          </div>
        </div>
      )}

      {activeWarnings.length > 0 && (
        <div className="space-y-1.5">
          {activeWarnings.map((w, idx) => (
            <div
              key={`${w.code}-${idx}`}
              className="flex items-start gap-2 rounded-lg bg-amber-500/15 border border-amber-400/35 px-3 py-2 text-xs text-amber-100"
            >
              <AlertTriangle className="h-3.5 w-3.5 text-amber-300 flex-shrink-0 mt-0.5" />
              <span>{w.message}</span>
            </div>
          ))}
        </div>
      )}

      <div className="flex items-start gap-1.5 text-[11px] text-white/60">
        <Info className="h-3.5 w-3.5 flex-shrink-0 mt-0.5 text-brand-300" />
        <span>
          {quality?.quality_note ||
            'Signal quality checks evaluate recording health only and never prove synthetic speech on their own.'}
        </span>
      </div>
    </div>
  );
}
