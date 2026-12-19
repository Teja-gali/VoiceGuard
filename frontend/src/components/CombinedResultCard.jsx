import { useState } from 'react';
import { motion } from 'framer-motion';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Clock,
  Cpu,
  Fingerprint,
  Info,
  ShieldAlert,
  ShieldCheck,
  ShieldQuestion,
} from 'lucide-react';
import { buildWhyThisResult } from '../utils/resultExplanation';
import AudioQualityBanner from './AudioQualityBanner';
import SuspiciousTimelinePanel from './SuspiciousTimelinePanel';
import AnalysisResultActionsBar from './AnalysisResultActionsBar';

const RISK_STYLES = {
  low: {
    border: 'border-brand-500/35 bg-brand-500/[0.08]',
    badge: 'bg-brand-500/20 text-brand-300 border-brand-500/30',
    iconBg: 'bg-brand-500/20 text-brand-300',
    label: 'Low Apparent Risk',
    Icon: ShieldCheck,
  },
  medium: {
    border: 'border-amber-500/35 bg-amber-500/[0.08]',
    badge: 'bg-amber-500/20 text-amber-300 border-amber-500/30',
    iconBg: 'bg-amber-500/20 text-amber-300',
    label: 'Medium Risk (Speaker Mismatch)',
    Icon: AlertTriangle,
  },
  high: {
    border: 'border-red-500/40 bg-red-500/[0.08]',
    badge: 'bg-red-500/20 text-red-300 border-red-500/30',
    iconBg: 'bg-red-500/20 text-red-300',
    label: 'High Risk (Spoof Detected)',
    Icon: ShieldAlert,
  },
  untrusted_reference: {
    border: 'border-amber-500/40 bg-amber-500/[0.08]',
    badge: 'bg-amber-500/20 text-amber-300 border-amber-500/30',
    iconBg: 'bg-amber-500/20 text-amber-300',
    label: 'Untrusted Reference',
    Icon: ShieldQuestion,
  },
};

function AuthenticityMiniCard({ title, data, meta }) {
  const isInconclusive = Boolean(data?.is_inconclusive);
  const isGenuine = !isInconclusive && data?.result === 'genuine';
  const windowAdjusted = Boolean(data?.was_padded || data?.was_trimmed);
  const displayLabel = isInconclusive
    ? 'Inconclusive'
    : isGenuine
    ? 'Likely genuine'
    : data?.result === 'spoof'
    ? 'Likely AI-generated'
    : 'Inconclusive';

  return (
    <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-5 flex flex-col justify-between gap-4">
      <div>
        <div className="flex items-center justify-between gap-2 mb-3">
          <span className="text-xs uppercase tracking-wider text-white/50 font-semibold">
            {title}
          </span>
          <span className="text-[11px] px-2 py-0.5 rounded-full bg-white/[0.07] text-white/75 border border-white/10">
            Model Prediction
          </span>
        </div>

        <div className="flex items-center gap-2.5 mb-3">
          {isInconclusive ? (
            <AlertTriangle className="h-5 w-5 text-amber-400 flex-shrink-0" />
          ) : isGenuine ? (
            <CheckCircle2 className="h-5 w-5 text-brand-400 flex-shrink-0" />
          ) : (
            <AlertTriangle className="h-5 w-5 text-red-400 flex-shrink-0" />
          )}
          <span
            data-testid={`combined-${title.toLowerCase().includes('reference') ? 'ref' : 'suspected'}-verdict`}
            className={`text-xl font-bold ${
              isInconclusive ? 'text-amber-300' : isGenuine ? 'text-brand-300' : 'text-red-300'
            }`}
          >
            {displayLabel}
          </span>
        </div>

        <p className="text-xs text-white/65 leading-relaxed mb-3">
          {data?.score_interpretation}
        </p>

        <div className="grid grid-cols-2 gap-2 text-xs">
          <div className="rounded-lg bg-white/[0.03] border border-white/10 px-2.5 py-2">
            <div className="text-white/45 text-[11px]">Bonafide Logit</div>
            <div className="font-mono font-semibold text-white">
              {typeof data?.raw_score === 'number' ? data.raw_score.toFixed(4) : '—'}
            </div>
          </div>
          <div className="rounded-lg bg-white/[0.03] border border-white/10 px-2.5 py-2">
            <div className="text-white/45 text-[11px]">Spoof Logit</div>
            <div className="font-mono font-semibold text-white">
              {typeof data?.spoof_logit === 'number' ? data.spoof_logit.toFixed(4) : '—'}
            </div>
          </div>
          <div className="rounded-lg bg-white/[0.03] border border-white/10 px-2.5 py-2">
            <div className="text-white/45 text-[11px]">Logit Margin</div>
            <div className="font-mono font-semibold text-white">
              {typeof data?.logit_margin === 'number' ? data.logit_margin.toFixed(4) : '—'}
            </div>
          </div>
          <div className="rounded-lg bg-white/[0.03] border border-white/10 px-2.5 py-2">
            <div className="text-white/45 text-[11px]">AASIST Time</div>
            <div className="font-mono font-semibold text-white">
              {typeof data?.processing_time_ms === 'number'
                ? `${data.processing_time_ms.toFixed(1)} ms`
                : '—'}
            </div>
          </div>
        </div>
      </div>

      <div
        className={`rounded-xl border px-3 py-2 text-[11px] leading-relaxed ${
          windowAdjusted
            ? 'border-amber-500/25 bg-amber-500/[0.06] text-amber-200/85'
            : 'border-white/10 bg-white/[0.02] text-white/60'
        }`}
      >
        <div className="font-semibold mb-0.5">
          AASIST Coverage: {data?.aasist_analyzed_duration_sec}s / {meta?.total_duration_sec ?? data?.aasist_analyzed_duration_sec}s
          {' '}({Math.round((data?.coverage_ratio ?? 1) * 100)}% &middot; {data?.window_count || 1} win)
        </div>
        {data?.window_note && (
          <div className="text-white/55">{data.window_note}</div>
        )}
      </div>
    </div>
  );
}

function SpeakerMiniCard({ speaker, identityTrusted }) {
  const isSame = speaker?.result === 'same_speaker';

  return (
    <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-5 flex flex-col justify-between gap-4">
      <div>
        <div className="flex items-center justify-between gap-2 mb-3">
          <span className="text-xs uppercase tracking-wider text-white/50 font-semibold">
            Identity Match (ECAPA-TDNN)
          </span>
          <span className="text-[11px] px-2 py-0.5 rounded-full bg-white/[0.07] text-white/75 border border-white/10">
            Model Prediction
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 mb-3">
          <Fingerprint
            className={`h-5 w-5 flex-shrink-0 ${
              !identityTrusted
                ? 'text-amber-400'
                : isSame
                ? 'text-brand-400'
                : 'text-amber-400'
            }`}
          />
          <span
            data-testid="combined-speaker-verdict"
            className={`text-xl font-bold ${
              !identityTrusted
                ? 'text-amber-300'
                : isSame
                ? 'text-brand-300'
                : 'text-amber-300'
            }`}
          >
            {isSame ? 'Same Speaker' : 'Different Speaker'}
          </span>
          {!identityTrusted && (
            <span className="text-[11px] px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-200 border border-amber-500/30">
              Conclusion Withheld
            </span>
          )}
        </div>

        <p className="text-xs text-white/65 leading-relaxed mb-3">
          {speaker?.score_interpretation}
        </p>

        <div className="grid grid-cols-2 gap-2 text-xs">
          <div className="rounded-lg bg-white/[0.03] border border-white/10 px-2.5 py-2">
            <div className="text-white/45 text-[11px]">Cosine Similarity</div>
            <div className="font-mono font-semibold text-white">
              {typeof speaker?.cosine_similarity === 'number'
                ? speaker.cosine_similarity.toFixed(4)
                : '—'}
            </div>
          </div>
          <div className="rounded-lg bg-white/[0.03] border border-white/10 px-2.5 py-2">
            <div className="text-white/45 text-[11px]">Threshold</div>
            <div className="font-mono font-semibold text-white">
              {typeof speaker?.threshold === 'number' ? speaker.threshold.toFixed(2) : '0.25'}
            </div>
          </div>
          <div className="rounded-lg bg-white/[0.03] border border-white/10 px-2.5 py-2">
            <div className="text-white/45 text-[11px]">Embedding Dim</div>
            <div className="font-mono font-semibold text-white">
              {speaker?.embedding_dimension || 192}-D
            </div>
          </div>
          <div className="rounded-lg bg-white/[0.03] border border-white/10 px-2.5 py-2">
            <div className="text-white/45 text-[11px]">ECAPA Time</div>
            <div className="font-mono font-semibold text-white">
              {typeof speaker?.processing_time_ms === 'number'
                ? `${speaker.processing_time_ms.toFixed(1)} ms`
                : '—'}
            </div>
          </div>
        </div>
      </div>

      <div className="rounded-xl border border-white/10 bg-white/[0.02] px-3 py-2 text-[11px] text-white/60 leading-relaxed">
        ECAPA compares full-duration normalized 16 kHz mono waveforms without AASIST's 4.04s window trim.
      </div>
    </div>
  );
}

export default function CombinedResultCard({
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
  isAuthenticated = false,
  onRequireAuth = null,
  onReset,
}) {
  const [detailsOpen, setDetailsOpen] = useState(false);

  if (!analysis) return null;

  const riskStyle = RISK_STYLES[analysis.risk_level] || RISK_STYLES.medium;
  const RiskIcon = riskStyle.Icon;

  const {
    reference_authenticity: refAuth,
    suspected_authenticity: suspAuth,
    speaker_verification: speaker,
    processing_times_ms: timings,
    audio1_metadata: meta1,
    audio2_metadata: meta2,
    models,
  } = analysis;

  const whyBullets = buildWhyThisResult({
    mode: 'combined',
    combined: analysis,
    acoustics,
  });

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      className="space-y-6"
      data-testid="combined-result-card"
    >
      {/* Reference reliability alert */}
      {!analysis.reference_reliable && (
        <div
          role="alert"
          data-testid="combined-reference-warning"
          className="rounded-2xl border border-amber-500/45 bg-amber-500/[0.12] p-5 flex items-start gap-3.5"
        >
          <ShieldQuestion className="h-6 w-6 text-amber-300 flex-shrink-0 mt-0.5" />
          <div>
            <h3 className="font-bold text-amber-200 text-base mb-1">
              Untrusted Reference Recording — Speaker Identity Conclusion Withheld
            </h3>
            <p className="text-sm text-amber-100/85 leading-relaxed">
              {analysis.reference_reliability_warning ||
                'AASIST classified the reference recording as synthetic/spoofed. Please supply a known genuine human reference recording.'}
            </p>
          </div>
        </div>
      )}

      {/* Quality Caution Banner when overall poor quality makes verification inconclusive */}
      {analysis.reference_reliable && !analysis.identity_conclusion_trusted && analysis.reference_reliability_warning && (
        <div
          role="alert"
          data-testid="combined-quality-warning"
          className="rounded-2xl border border-amber-500/45 bg-amber-500/[0.12] p-5 flex items-start gap-3.5"
        >
          <AlertTriangle className="h-6 w-6 text-amber-300 flex-shrink-0 mt-0.5" />
          <div>
            <h3 className="font-bold text-amber-200 text-base mb-1">
              Inconclusive Speaker Verification — Audio Quality Caution
            </h3>
            <p className="text-sm text-amber-100/85 leading-relaxed">
              {analysis.reference_reliability_warning}
            </p>
          </div>
        </div>
      )}

      {/* Audio Quality Breakdown & Warnings */}
      <AudioQualityBanner
        quality={analysis.audio1_quality}
        secondaryQuality={analysis.audio2_quality}
        warnings={analysis.quality_warnings}
        primaryLabel="Pre-Inference Signal Quality (Reference & Suspected)"
        secondaryLabel="Suspected Audio Quality"
      />

      {/* Combined Assessment Banner (Rule-Based Assessment) */}
      <div className={`rounded-2xl border p-6 ${riskStyle.border}`}>
        <div className="flex flex-wrap items-start justify-between gap-4 mb-4">
          <div className="flex items-start gap-3.5">
            <div className={`h-11 w-11 rounded-xl flex items-center justify-center flex-shrink-0 ${riskStyle.iconBg}`}>
              <RiskIcon className="h-6 w-6" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2 mb-1.5">
                <span className="text-xs font-semibold uppercase tracking-wider text-white/60">
                  Final Combined Assessment
                </span>
                <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-white/[0.08] text-white/85 border border-white/15 font-medium">
                  Rule-Based Assessment
                </span>
                <span className={`text-[11px] px-2.5 py-0.5 rounded-full border font-semibold ${riskStyle.badge}`}>
                  {riskStyle.label}
                </span>
              </div>
              <h3
                data-testid="combined-assessment-title"
                className="text-xl sm:text-2xl font-bold text-white"
              >
                {analysis.combined_assessment}
              </h3>
            </div>
          </div>
        </div>

        <p className="text-sm text-white/80 leading-relaxed mb-4">
          {analysis.explanation}
        </p>

        <div className="rounded-xl border border-white/10 bg-black/25 px-3.5 py-2.5 text-xs text-white/65 flex items-start gap-2">
          <Info className="h-4 w-4 text-brand-400 flex-shrink-0 mt-0.5" />
          <span>{analysis.assessment_basis}</span>
        </div>
      </div>

      {/* Three Model Predictions */}
      <div className="grid lg:grid-cols-3 gap-4">
        <AuthenticityMiniCard title="Reference Audio (AASIST)" data={refAuth} meta={meta1} />
        <AuthenticityMiniCard title="Suspected Audio (AASIST)" data={suspAuth} meta={meta2} />
        <SpeakerMiniCard
          speaker={speaker}
          identityTrusted={analysis.identity_conclusion_trusted}
        />
      </div>

      {/* Accessible View details disclosure for technical outputs, timings, timeline & limitations */}
      <div>
        <button
          type="button"
          onClick={() => setDetailsOpen((open) => !open)}
          aria-expanded={detailsOpen}
          aria-controls="combined-details-panel"
          data-testid="combined-view-details-btn"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[var(--vg-fg)] underline underline-offset-[5px] decoration-[var(--vg-line)] hover:opacity-80 transition py-1"
        >
          <span>{detailsOpen ? 'Hide details' : 'View details'}</span>
          <ChevronDown
            className={`h-4 w-4 transition-transform duration-200 ${detailsOpen ? 'rotate-180' : ''}`}
          />
        </button>

        {detailsOpen && (
          <div id="combined-details-panel" className="mt-4 space-y-5">
            {/* Processing Time & Audio Metadata */}
            <div className="grid md:grid-cols-2 gap-4">
        <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
          <h4 className="font-semibold text-white text-sm mb-3 flex items-center gap-2">
            <Clock className="h-4 w-4 text-brand-400" />
            Sequential CPU Inference Timings
          </h4>
          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <div className="rounded-xl bg-white/[0.03] border border-white/10 p-3">
              <div className="text-white/45 mb-0.5">Reference AASIST</div>
              <div className="font-mono font-semibold text-white">
                {timings?.reference_aasist_ms?.toFixed?.(1) ?? '—'} ms
              </div>
            </div>
            <div className="rounded-xl bg-white/[0.03] border border-white/10 p-3">
              <div className="text-white/45 mb-0.5">Suspected AASIST</div>
              <div className="font-mono font-semibold text-white">
                {timings?.suspected_aasist_ms?.toFixed?.(1) ?? '—'} ms
              </div>
            </div>
            <div className="rounded-xl bg-white/[0.03] border border-white/10 p-3">
              <div className="text-white/45 mb-0.5">ECAPA Verification</div>
              <div className="font-mono font-semibold text-white">
                {timings?.ecapa_verification_ms?.toFixed?.(1) ?? '—'} ms
              </div>
            </div>
            <div className="rounded-xl bg-white/[0.03] border border-white/10 p-3">
              <div className="text-white/45 mb-0.5">Total Pipeline</div>
              <div className="font-mono font-semibold text-brand-300">
                {timings?.total_ms?.toFixed?.(1) ?? '—'} ms
              </div>
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
          <h4 className="font-semibold text-white text-sm mb-3 flex items-center gap-2">
            <Cpu className="h-4 w-4 text-brand-400" />
            Models & Audio Input Summary
          </h4>
          <div className="space-y-2 text-xs text-white/70">
            <div className="flex justify-between gap-2 border-b border-white/10 pb-1.5">
              <span className="text-white/50">Reference</span>
              <span className="font-mono text-white text-right truncate">
                {meta1?.filename || 'reference'} ({meta1?.source_format?.toUpperCase()}, {meta1?.total_duration_sec}s @ 16kHz)
              </span>
            </div>
            <div className="flex justify-between gap-2 border-b border-white/10 pb-1.5">
              <span className="text-white/50">Suspected</span>
              <span className="font-mono text-white text-right truncate">
                {meta2?.filename || 'suspected'} ({meta2?.source_format?.toUpperCase()}, {meta2?.total_duration_sec}s @ 16kHz)
              </span>
            </div>
            <div className="flex justify-between gap-2 border-b border-white/10 pb-1.5">
              <span className="text-white/50">Anti-Spoofing Model</span>
              <span className="text-white text-right">
                {models?.aasist?.name} ({models?.aasist?.device?.toUpperCase()})
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-white/50">Speaker Model</span>
              <span className="text-white text-right">
                {models?.ecapa?.name} ({models?.ecapa?.device?.toUpperCase()})
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Why this result? */}
      <div className="rounded-2xl border border-white/15 bg-black/25 p-5">
        <h4 className="font-semibold text-white text-sm mb-2 flex items-center gap-2">
          <Info className="h-4 w-4 text-brand-300" />
          Why this result?
        </h4>
        <ul className="space-y-1.5 text-xs text-white/80 leading-relaxed list-disc pl-4">
          {whyBullets.map((line, i) => (
            <li key={i}>{line}</li>
          ))}
        </ul>
        {analyzedAt && (
          <div className="mt-3 pt-2.5 border-t border-white/10 text-[11px] text-white/60">
            Analyzed: {new Date(analyzedAt).toLocaleString()}
          </div>
        )}
      </div>

      {/* Window-Level Timeline for Suspected Track */}
      {Array.isArray(suspAuth?.window_scores) && suspAuth.window_scores.length > 0 && (
        <SuspiciousTimelinePanel
          windowScores={suspAuth.window_scores}
          totalDurationSec={meta2?.total_duration_sec}
        />
      )}

      {/* Limitations */}
      <div className="rounded-2xl border border-amber-400/35 bg-amber-500/15 p-4 text-xs text-white/85 leading-relaxed">
        <span className="font-semibold text-amber-200">Model &amp; Pipeline Limitations: </span>
        {analysis.limitations}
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
        resetLabel="Compare Another Pair"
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
        feedbackType="speaker"
        modelVersion={`${models?.aasist?.version || 'AASIST'} + ${models?.ecapa?.version || 'ECAPA'}`}
      />
    </motion.div>
  );
}
