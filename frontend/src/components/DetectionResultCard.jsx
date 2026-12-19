import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Clock,
  Cpu,
  Info,
} from 'lucide-react';
import { motion } from 'framer-motion';
import { buildWhyThisResult, computeRuleBasedDetectionRisk } from '../utils/resultExplanation';
import AudioQualityBanner from './AudioQualityBanner';
import SuspiciousTimelinePanel from './SuspiciousTimelinePanel';
import AnalysisResultActionsBar from './AnalysisResultActionsBar';

/**
 * Shared result card for real AASIST backend predictions.
 *
 * - Renders exact non-contradictory labels: "Likely genuine", "Likely AI-generated",
 *   or "Inconclusive". Never attaches conflicting High/Low risk badges to Inconclusive.
 * - Moves raw logits, timelines, metadata, and limitations into accessible "View details".
 */
export default function DetectionResultCard({
  analysis,
  acoustics = null,
  analyzedAt = null,
  onDownloadReport,
  onSaveToHistory,
  savingHistory = false,
  savedHistoryStatus = '',
  savedRecord = null,
  onRenameAnalysis = null,
  onReanalyze = null,
  autoSaveStatus = '',
  autoSaveMessage = '',
  onRetrySave = null,
  reportSavedNotice = '',
  accessToken = null,
  playbackTimeSec = 0,
  onSeekAudioSec = null,
  isAuthenticated = false,
  onRequireAuth = null,
  onReset,
  title = 'Voice analysis',
}) {
  const [detailsOpen, setDetailsOpen] = useState(false);

  if (!analysis) return null;

  const risk = computeRuleBasedDetectionRisk(analysis);
  const isInconclusive = Boolean(analysis.is_inconclusive || risk.level === 'inconclusive');
  const isSpoof = !isInconclusive && analysis.result === 'spoof';

  const verdictLabel = isInconclusive
    ? 'Inconclusive'
    : isSpoof
    ? 'Likely AI-generated'
    : 'Likely genuine';

  const scanLabel =
    analysis.analysis_mode === 'full_recording' ? 'FULL RECORDING SCAN' : 'QUICK SCAN';

  // Factual single-sentence summary driven strictly by actual backend response fields
  const activeQualityWarning = Array.isArray(analysis.audio_quality?.warnings)
    ? analysis.audio_quality.warnings.find((w) => w?.severity && w.severity !== 'info')
    : null;
  const plainSummary = isInconclusive
    ? activeQualityWarning?.message ||
      analysis.score_interpretation ||
      'The model returned a borderline score or audio quality caution. Try again in a quieter place.'
    : isSpoof
    ? analysis.score_interpretation ||
      'The model output leaned toward synthetic speech on the analyzed audio window.'
    : analysis.score_interpretation ||
      'The model output leaned toward genuine human speech on the analyzed audio window.';

  const whyBullets = buildWhyThisResult({
    mode: 'detection',
    detection: analysis,
    acoustics,
  });
  const meta = analysis.audio_metadata || {};
  const model = analysis.model || {};

  return (
    <motion.div
      key="aasist-result"
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0 }}
      className="glass-card p-6 sm:p-7 space-y-5"
      data-testid="detection-result-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-[var(--vg-line)]">
        <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[var(--vg-muted)]">
          {scanLabel}
        </span>
        <span className="text-xs font-medium text-[var(--vg-sub)]">
          {model.name || 'AASIST'} &middot; {(model.device || 'cpu').toUpperCase()}
        </span>
      </div>

      {/* Primary Non-Contradictory Verdict (matches mobile-reference.png right panel) */}
      <div className="space-y-2.5">
        <div className="flex items-center gap-3">
          {isInconclusive ? (
            <AlertTriangle className="h-7 w-7 text-amber-400 flex-shrink-0" />
          ) : isSpoof ? (
            <AlertTriangle className="h-7 w-7 text-red-400 flex-shrink-0" />
          ) : (
            <CheckCircle2 className="h-7 w-7 text-[var(--vg-ink-accent)] flex-shrink-0" />
          )}
          <h2
            data-testid="detection-verdict-heading"
            className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-[var(--vg-fg)]"
            aria-label={title}
          >
            {verdictLabel}
          </h2>
        </div>

        <p className="text-sm sm:text-[15px] leading-relaxed text-[var(--vg-sub)] max-w-2xl">
          {plainSummary}
        </p>

        {analyzedAt && (
          <div className="text-xs text-[var(--vg-muted)]">
            Analyzed {new Date(analyzedAt).toLocaleString()}
          </div>
        )}
      </div>

      {/* Accessible View Details Disclosure */}
      <div>
        <button
          type="button"
          onClick={() => setDetailsOpen((open) => !open)}
          aria-expanded={detailsOpen}
          aria-controls="detection-details-panel"
          data-testid="detection-view-details-btn"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[var(--vg-fg)] underline underline-offset-[5px] decoration-[var(--vg-line)] hover:opacity-80 transition py-1"
        >
          <span>{detailsOpen ? 'Hide details' : 'View details'}</span>
          <ChevronDown
            className={`h-4 w-4 transition-transform duration-200 ${detailsOpen ? 'rotate-180' : ''}`}
          />
        </button>

        {detailsOpen && (
          <div
            id="detection-details-panel"
            className="mt-4 pt-5 border-t border-[var(--vg-line)] space-y-4"
          >
            {/* Raw Model Logits & Processing Time */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="p-4 rounded-xl bg-black/25 border border-white/10 text-center">
                <div
                  className={`text-2xl font-bold ${
                    isInconclusive
                      ? 'text-amber-300'
                      : isSpoof
                      ? 'text-red-300'
                      : 'text-brand-300'
                  }`}
                >
                  {analysis.raw_score.toFixed(4)}
                </div>
                <div className="text-xs text-white/65 mt-1">Raw Bonafide Logit</div>
              </div>
              <div className="p-4 rounded-xl bg-black/25 border border-white/10 text-center">
                <div className="text-2xl font-bold text-white">
                  {typeof analysis.spoof_logit === 'number' ? analysis.spoof_logit.toFixed(4) : 'N/A'}
                </div>
                <div className="text-xs text-white/65 mt-1">Raw Spoof Logit</div>
              </div>
              <div className="p-4 rounded-xl bg-black/25 border border-white/10 text-center">
                <div className="text-2xl font-bold text-white flex items-center justify-center gap-1.5">
                  <Clock className="h-4 w-4 text-brand-300" />
                  {Math.round(analysis.processing_time_ms)} ms
                </div>
                <div className="text-xs text-white/65 mt-1">Processing Time</div>
              </div>
            </div>

            <AudioQualityBanner
              quality={analysis.audio_quality}
              primaryLabel="Pre-Inference Audio Quality & Speech Activity"
            />

            <div className="p-4 rounded-xl bg-black/25 border border-white/15">
              <h3 className="text-sm font-semibold text-white mb-2 flex items-center gap-2">
                <Info className="h-4 w-4 text-brand-300" />
                Evidence from this response
              </h3>
              <ul className="space-y-1.5 text-xs text-white/80 leading-relaxed list-disc pl-4">
                {whyBullets.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
            </div>

            {Array.isArray(analysis.window_scores) && analysis.window_scores.length > 0 && (
              <SuspiciousTimelinePanel
                windowScores={analysis.window_scores}
                totalDurationSec={meta.duration_sec}
                playbackTimeSec={playbackTimeSec}
                onSeekToSec={onSeekAudioSec}
              />
            )}

            <div className="p-4 rounded-xl bg-black/20 border border-white/10">
              <h3 className="text-sm font-semibold text-white mb-3 flex items-center gap-2">
                <Cpu className="h-4 w-4 text-brand-300" />
                Audio &amp; Model Metadata
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                <div>
                  <div className="text-white/55">Model</div>
                  <div className="text-white font-medium truncate">{model.version || model.name}</div>
                </div>
                <div>
                  <div className="text-white/55">Format</div>
                  <div className="text-white font-medium uppercase">{meta.source_format || 'N/A'}</div>
                </div>
                <div>
                  <div className="text-white/55">Analyzed / Total</div>
                  <div className="text-white font-medium">
                    {typeof analysis.analyzed_duration_sec === 'number' && typeof meta.duration_sec === 'number'
                      ? `${analysis.analyzed_duration_sec.toFixed(2)}s / ${meta.duration_sec.toFixed(2)}s`
                      : typeof meta.duration_sec === 'number'
                      ? `${meta.duration_sec.toFixed(2)}s`
                      : 'N/A'}
                  </div>
                </div>
                <div>
                  <div className="text-white/55">Sample Rate</div>
                  <div className="text-white font-medium">
                    {meta.original_sample_rate} Hz &rarr; {meta.processed_sample_rate} Hz
                  </div>
                </div>
                <div>
                  <div className="text-white/55">Coverage &amp; Windows</div>
                  <div className="text-white font-medium">
                    {Math.round((analysis.coverage_ratio ?? 1) * 100)}% &middot; {analysis.window_count || 1} win ({analysis.analysis_mode || 'first_window'})
                  </div>
                </div>
                <div>
                  <div className="text-white/55">Window (~4.04s)</div>
                  <div className="text-white font-medium">
                    {analysis.analysis_mode === 'full_recording' && (analysis.window_count || 1) > 1
                      ? `${analysis.window_count} sequential windows`
                      : meta.was_trimmed
                      ? 'First ~4.04s baseline'
                      : meta.was_padded
                      ? 'Padded to 64,600'
                      : '64,600 samples'}
                  </div>
                </div>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-amber-500/15 border border-amber-400/35 space-y-1.5">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-amber-200 flex items-center gap-1.5">
                <AlertTriangle className="h-3.5 w-3.5" /> Model &amp; Window Limitations
              </h3>
              <p className="text-xs text-white/85 leading-relaxed">
                {analysis.limitations ||
                  'AASIST evaluates up to 64,600 samples (~4.04s at 16 kHz) and was trained on ASVspoof2019 LA; outputs are uncalibrated predictions, not definitive forensic proof.'}
              </p>
              {analysis.analysis_mode === 'full_recording' && (
                <p className="text-xs text-amber-200/90 leading-relaxed">
                  Beta note: multi-window full-recording scans can occasionally flag longer genuine speech prior to domain fine-tuning. Compare against Quick Scan (~4.04s) when evaluating long clips.
                </p>
              )}
            </div>
          </div>
        )}
      </div>

      <AnalysisResultActionsBar
        savedRecord={savedRecord}
        onRenameAnalysis={onRenameAnalysis}
        onDownloadReport={onDownloadReport}
        onReanalyze={onReanalyze}
        onReset={onReset}
        resetLabel="Record or analyze again"
        onSaveToHistory={onSaveToHistory}
        savingHistory={savingHistory}
        savedHistoryStatus={savedHistoryStatus}
        autoSaveStatus={autoSaveStatus}
        autoSaveMessage={autoSaveMessage}
        onRetrySave={onRetrySave}
        reportSavedNotice={reportSavedNotice}
        isAuthenticated={isAuthenticated}
        onRequireAuth={onRequireAuth}
        accessToken={accessToken}
        feedbackType="authenticity"
        modelVersion={model.version || model.name}
      />
    </motion.div>
  );
}
