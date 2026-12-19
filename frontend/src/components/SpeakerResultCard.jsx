import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Clock,
  Cpu,
  FileAudio,
  Info,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import { motion } from 'framer-motion';
import { buildWhyThisResult } from '../utils/resultExplanation';
import AudioQualityBanner from './AudioQualityBanner';
import AnalysisResultActionsBar from './AnalysisResultActionsBar';

function AudioMetaBlock({ label, meta }) {
  if (!meta) return null;
  return (
    <div className="p-3.5 rounded-xl bg-black/25 border border-white/10 text-xs space-y-1.5">
      <div className="flex items-center gap-1.5 font-semibold text-white">
        <FileAudio className="h-3.5 w-3.5 text-brand-300" />
        <span className="truncate">{label}: {meta.filename || 'Uploaded Audio'}</span>
      </div>
      <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-white/75">
        <div>
          Format: <span className="text-white font-medium uppercase">{meta.source_format}</span>
        </div>
        <div>
          Duration: <span className="text-white font-medium">{meta.duration_sec?.toFixed(2)}s</span>
        </div>
        <div>
          Sample Rate: <span className="text-white font-medium">{meta.original_sample_rate} &rarr; {meta.processed_sample_rate} Hz</span>
        </div>
        <div>
          Channels: <span className="text-white font-medium">{meta.original_channels} ch &rarr; Mono</span>
        </div>
        <div>
          Samples: <span className="text-white font-medium">{meta.samples?.toLocaleString()}</span>
        </div>
        <div>
          RMS Energy: <span className="text-white font-medium">{meta.rms_energy?.toFixed(4)}</span>
        </div>
      </div>
    </div>
  );
}

/**
 * Result card for real ECAPA-TDNN backend verification predictions.
 * Checks is_inconclusive FIRST so contradictory badges never appear.
 */
export default function SpeakerResultCard({
  verification,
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
  title = 'Speaker comparison',
}) {
  const [detailsOpen, setDetailsOpen] = useState(false);

  if (!verification) return null;

  const isInconclusive = Boolean(verification.is_inconclusive);
  const isSameSpeaker = !isInconclusive && verification.result === 'same_speaker';
  const verdictText = isInconclusive
    ? 'Inconclusive'
    : isSameSpeaker
    ? 'Same speaker'
    : 'Different speaker';
  const model = verification.model || {};
  const whyBullets = buildWhyThisResult({
    mode: 'speaker_verification',
    speaker: verification,
  });

  return (
    <motion.div
      key="ecapa-result"
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0 }}
      className="glass-card p-6 sm:p-7 space-y-5"
      data-testid="speaker-result-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-[var(--vg-line)]">
        <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[var(--vg-muted)]">
          {title}
        </span>
        <span className="text-xs font-medium text-[var(--vg-sub)]">
          {model.name || 'ECAPA-TDNN'} &middot; {(model.device || 'cpu').toUpperCase()}
        </span>
      </div>

      <div className="space-y-2.5">
        <div className="flex items-center gap-3">
          {isInconclusive ? (
            <AlertTriangle className="h-7 w-7 text-amber-400 flex-shrink-0" />
          ) : isSameSpeaker ? (
            <CheckCircle2 className="h-7 w-7 text-[var(--vg-ink-accent)] flex-shrink-0" />
          ) : (
            <XCircle className="h-7 w-7 text-red-400 flex-shrink-0" />
          )}
          <h2 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-[var(--vg-fg)]">
            {verdictText}
          </h2>
        </div>

        <p className="text-sm sm:text-[15px] leading-relaxed text-[var(--vg-sub)] max-w-2xl">
          Cosine similarity {verification.cosine_similarity.toFixed(4)} vs threshold{' '}
          {verification.threshold.toFixed(2)}. Similarity does not verify authenticity — cloned
          voices may still match a speaker.
        </p>

        {analyzedAt && (
          <div className="text-xs text-[var(--vg-muted)]">
            Analyzed {new Date(analyzedAt).toLocaleString()}
          </div>
        )}
      </div>

      <div>
        <button
          type="button"
          onClick={() => setDetailsOpen((open) => !open)}
          aria-expanded={detailsOpen}
          aria-controls="speaker-details-panel"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[var(--vg-fg)] underline underline-offset-[5px] decoration-[var(--vg-line)] hover:opacity-80 transition py-1"
        >
          <span>{detailsOpen ? 'Hide details' : 'View details'}</span>
          <ChevronDown
            className={`h-4 w-4 transition-transform duration-200 ${detailsOpen ? 'rotate-180' : ''}`}
          />
        </button>

        {detailsOpen && (
          <div id="speaker-details-panel" className="mt-4 pt-5 border-t border-[var(--vg-line)] space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="p-4 rounded-xl bg-black/25 border border-white/10 text-center">
                <div
                  className={`text-2xl font-bold ${
                    isInconclusive
                      ? 'text-amber-300'
                      : isSameSpeaker
                      ? 'text-brand-300'
                      : 'text-red-300'
                  }`}
                >
                  {verification.cosine_similarity.toFixed(4)}
                </div>
                <div className="text-xs text-white/65 mt-1">Raw Cosine Similarity</div>
              </div>
              <div className="p-4 rounded-xl bg-black/25 border border-white/10 text-center">
                <div className="text-2xl font-bold text-white">{verification.threshold.toFixed(2)}</div>
                <div className="text-xs text-white/65 mt-1">Decision Threshold</div>
              </div>
              <div className="p-4 rounded-xl bg-black/25 border border-white/10 text-center">
                <div className="text-2xl font-bold text-white flex items-center justify-center gap-1.5">
                  <Clock className="h-4 w-4 text-brand-300" />
                  {Math.round(verification.processing_time_ms)} ms
                </div>
                <div className="text-xs text-white/65 mt-1">Processing Time</div>
              </div>
            </div>

            <AudioQualityBanner
              quality={verification.audio1_quality}
              secondaryQuality={verification.audio2_quality}
              warnings={verification.quality_warnings}
              primaryLabel="Reference & Comparison Audio Quality"
              secondaryLabel="Comparison Audio Quality"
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

            <div className="p-4 rounded-xl bg-red-500/15 border border-red-400/35">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-red-200 mb-1 flex items-center gap-1.5">
                <ShieldAlert className="h-3.5 w-3.5" /> Authenticity Notice
              </h3>
              <p className="text-xs text-white/85 leading-relaxed">
                Vocal similarity does not prove genuine human speech: cloned or synthetic speech may still
                match the target speaker. Run Combined Analysis to evaluate authenticity for both clips.
              </p>
            </div>

            <div className="grid md:grid-cols-2 gap-3">
              <AudioMetaBlock label="Reference" meta={verification.audio1_metadata} />
              <AudioMetaBlock label="Comparison" meta={verification.audio2_metadata} />
            </div>

            <div className="p-4 rounded-xl bg-black/20 border border-white/10">
              <h3 className="text-sm font-semibold text-white mb-2 flex items-center gap-2">
                <Cpu className="h-4 w-4 text-brand-300" />
                ECAPA-TDNN Model Information
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div>
                  <div className="text-white/55">Model</div>
                  <div className="text-white font-medium truncate">{model.version || model.name}</div>
                </div>
                <div>
                  <div className="text-white/55">Embedding Dim</div>
                  <div className="text-white font-medium">{verification.embedding_dimension || 192}-D</div>
                </div>
                <div>
                  <div className="text-white/55">License</div>
                  <div className="text-white font-medium">{model.license || 'Apache-2.0'}</div>
                </div>
                <div>
                  <div className="text-white/55">Revision</div>
                  <div className="text-white font-mono truncate">
                    {model.checkpoint_revision ? model.checkpoint_revision.slice(0, 10) : 'pinned'}
                  </div>
                </div>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-amber-500/15 border border-amber-400/35">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-amber-200 mb-1 flex items-center gap-1.5">
                <AlertTriangle className="h-3.5 w-3.5" /> Model Limitations
              </h3>
              <p className="text-xs text-white/85 leading-relaxed">{verification.limitations}</p>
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
        resetLabel="Compare another pair"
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
        modelVersion={model.version || model.name}
      />
    </motion.div>
  );
}
