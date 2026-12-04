import {
  AlertTriangle,
  BookmarkCheck,
  BookmarkPlus,
  CheckCircle2,
  Clock,
  Cpu,
  Download,
  Info,
  RotateCcw,
} from 'lucide-react';
import { motion } from 'framer-motion';
import { buildWhyThisResult, computeRuleBasedDetectionRisk } from '../utils/resultExplanation';
import AudioQualityBanner from './AudioQualityBanner';

/**
 * Shared result card for real AASIST backend predictions (no simulated confidence %).
 */
export default function DetectionResultCard({
  analysis,
  acoustics = null,
  analyzedAt = null,
  onDownloadReport,
  onSaveToHistory,
  savingHistory = false,
  savedHistoryStatus = '',
  isAuthenticated = false,
  onReset,
  title = 'AASIST Analysis Result',
}) {
  if (!analysis) return null;

  const isSpoof = analysis.result === 'spoof';
  const verdictText = isSpoof ? 'Spoof (model prediction)' : 'Genuine (model prediction)';
  const risk = computeRuleBasedDetectionRisk(analysis);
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
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0 }}
      className="glass-card p-6"
      data-testid="detection-result-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <h2 className="text-lg font-bold text-white">{title}</h2>
        <div className="flex flex-wrap items-center gap-2">
          <span className="px-3 py-1 rounded-full bg-brand-500/20 border border-brand-400/40 text-white text-xs font-semibold">
            {model.name || 'AASIST'} &middot; {(model.device || 'cpu').toUpperCase()}
          </span>
          <span
            className={`px-3 py-1 rounded-full text-xs font-semibold border ${
              isSpoof
                ? 'bg-red-500/20 border-red-400/40 text-red-200'
                : risk.level === 'inconclusive'
                ? 'bg-amber-500/20 border-amber-400/40 text-amber-200'
                : 'bg-brand-500/20 border-brand-400/40 text-white'
            }`}
          >
            Rule-Based:{' '}
            {risk.level === 'high'
              ? 'High Risk'
              : risk.level === 'inconclusive'
              ? 'Inconclusive'
              : 'Low Apparent Risk'}
          </span>
        </div>
      </div>

      {/* Verdict Banner */}
      <div
        className={`flex items-center gap-3 p-4 rounded-xl border mb-6 ${
          isSpoof
            ? 'bg-red-500/15 border-red-500/35'
            : risk.level === 'inconclusive'
            ? 'bg-amber-500/15 border-amber-400/35'
            : 'bg-brand-500/15 border-brand-400/35'
        }`}
      >
        {isSpoof ? (
          <AlertTriangle className="h-6 w-6 text-red-300 flex-shrink-0" />
        ) : (
          <CheckCircle2 className="h-6 w-6 text-brand-300 flex-shrink-0" />
        )}
        <div>
          <div className="text-white font-semibold text-lg">{verdictText}</div>
          <div className="text-xs text-white/75">
            Decision rule: bonafide logit &ge; spoof logit (uncalibrated model output) ·{' '}
            <span className="italic">{risk.label}</span>
          </div>
          {analyzedAt && (
            <div className="text-[11px] text-white/60 mt-1">
              Analyzed: {new Date(analyzedAt).toLocaleString()}
            </div>
          )}
        </div>
      </div>

      {/* Raw Model Logits & Processing Time */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-6">
        <div className="p-4 rounded-xl bg-black/25 border border-white/10 text-center">
          <div className={`text-2xl font-bold ${isSpoof ? 'text-red-300' : 'text-brand-300'}`}>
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

      {/* Audio Quality Assessment & Reliability Warnings */}
      <AudioQualityBanner
        quality={analysis.audio_quality}
        primaryLabel="Pre-Inference Audio Quality & Speech Activity"
      />

      {/* Why this result? */}
      <div className="p-4 rounded-xl bg-black/25 border border-white/15 mb-4">
        <h3 className="text-sm font-semibold text-white mb-2 flex items-center gap-2">
          <Info className="h-4 w-4 text-brand-300" />
          Why this result?
        </h3>
        <ul className="space-y-1.5 text-xs text-white/80 leading-relaxed list-disc pl-4">
          {whyBullets.map((line, i) => (
            <li key={i}>{line}</li>
          ))}
        </ul>
      </div>

      {/* Multi-Window Raw Scores (when full_recording ran multiple windows) */}
      {Array.isArray(analysis.window_scores) && analysis.window_scores.length > 1 && (
        <div className="p-4 rounded-xl bg-black/20 border border-white/10 mb-4">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-white/80 mb-2">
            Window-Level AASIST Scores ({analysis.window_count} windows ·{' '}
            {Math.round((analysis.coverage_ratio ?? 1) * 100)}% coverage)
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-xs">
            {analysis.window_scores.map((w) => (
              <div
                key={w.window_index}
                className="rounded-lg bg-black/30 border border-white/10 px-3 py-2 flex items-center justify-between gap-2"
              >
                <span className="text-white/75 font-mono">
                  W{w.window_index + 1} ({w.start_sec.toFixed(1)}s–{w.end_sec.toFixed(1)}s)
                </span>
                <span
                  className={`font-semibold uppercase ${
                    w.result === 'spoof' ? 'text-red-300' : 'text-brand-300'
                  }`}
                >
                  {w.result} ({w.logit_margin.toFixed(2)})
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Audio & Model Metadata */}
      <div className="p-4 rounded-xl bg-black/20 border border-white/10 mb-4">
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
            <div className="text-white/55">AASIST Window (~4.04s)</div>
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

      {/* Limitations */}
      <div className="p-4 rounded-xl bg-amber-500/15 border border-amber-400/35 mb-6">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-amber-200 mb-1 flex items-center gap-1.5">
          <AlertTriangle className="h-3.5 w-3.5" /> Model &amp; Window Limitations
        </h3>
        <p className="text-xs text-white/85 leading-relaxed">
          {analysis.limitations ||
            'AASIST evaluates up to 64,600 samples (~4.04s at 16 kHz) and was trained on ASVspoof2019 LA; outputs are uncalibrated predictions, not definitive forensic proof.'}
        </p>
      </div>

      {/* Save Feedback */}
      {savedHistoryStatus && (
        <div className="mb-4 p-3 rounded-xl bg-brand-500/20 border border-brand-400/40 text-xs text-white flex items-center gap-2">
          <BookmarkCheck className="h-4 w-4 text-brand-300 flex-shrink-0" />
          <span>{savedHistoryStatus}</span>
        </div>
      )}

      {/* Actions */}
      <div className="flex flex-col sm:flex-row gap-3">
        {onDownloadReport && (
          <button type="button" onClick={onDownloadReport} className="flex-1 btn-primary py-3">
            <Download className="h-4 w-4" /> Download PDF Report
          </button>
        )}
        {isAuthenticated && onSaveToHistory && (
          <button
            type="button"
            onClick={onSaveToHistory}
            disabled={savingHistory}
            className="flex-1 btn-secondary py-3"
          >
            <BookmarkPlus className="h-4 w-4" />
            {savingHistory ? 'Saving...' : 'Save to History'}
          </button>
        )}
        {onReset && (
          <button type="button" onClick={onReset} className="flex-1 btn-secondary py-3">
            <RotateCcw className="h-4 w-4" /> Analyze Again
          </button>
        )}
      </div>
    </motion.div>
  );
}
