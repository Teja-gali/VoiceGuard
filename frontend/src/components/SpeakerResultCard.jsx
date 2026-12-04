import {
  AlertTriangle,
  BookmarkCheck,
  BookmarkPlus,
  CheckCircle2,
  Clock,
  Cpu,
  Download,
  FileAudio,
  Info,
  RotateCcw,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import { motion } from 'framer-motion';
import { buildWhyThisResult } from '../utils/resultExplanation';
import AudioQualityBanner from './AudioQualityBanner';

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
 * Never converts raw cosine similarity into a confidence percentage.
 */
export default function SpeakerResultCard({
  verification,
  analyzedAt = null,
  onDownloadReport,
  onSaveToHistory,
  savingHistory = false,
  savedHistoryStatus = '',
  isAuthenticated = false,
  onReset,
  title = 'ECAPA-TDNN Verification Result',
}) {
  if (!verification) return null;

  const isSameSpeaker = verification.result === 'same_speaker';
  const verdictText = isSameSpeaker
    ? 'Same Speaker (model prediction)'
    : 'Different Speaker (model prediction)';
  const model = verification.model || {};
  const whyBullets = buildWhyThisResult({
    mode: 'speaker_verification',
    speaker: verification,
  });

  return (
    <motion.div
      key="ecapa-result"
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0 }}
      className="glass-card p-6"
      data-testid="speaker-result-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <h2 className="text-lg font-bold text-white">{title}</h2>
        <div className="flex flex-wrap items-center gap-2">
          <span className="px-3 py-1 rounded-full bg-brand-500/20 border border-brand-400/40 text-white text-xs font-semibold">
            {model.name || 'ECAPA-TDNN'} &middot; {(model.device || 'cpu').toUpperCase()}
          </span>
          {verification.is_inconclusive && (
            <span className="px-3 py-1 rounded-full bg-amber-500/20 border border-amber-400/40 text-amber-200 text-xs font-semibold">
              Inconclusive / Quality Caution
            </span>
          )}
        </div>
      </div>

      {/* Prediction Verdict */}
      <div
        className={`flex items-center gap-3 p-4 rounded-xl border mb-6 ${
          isSameSpeaker
            ? 'bg-brand-500/15 border-brand-400/35'
            : 'bg-red-500/15 border-red-400/35'
        }`}
      >
        {isSameSpeaker ? (
          <CheckCircle2 className="h-6 w-6 text-brand-300 flex-shrink-0" />
        ) : (
          <XCircle className="h-6 w-6 text-red-300 flex-shrink-0" />
        )}
        <div>
          <div className="text-white font-semibold text-lg">{verdictText}</div>
          <div className="text-xs text-white/75">
            Decision rule: cosine similarity &ge; {verification.threshold.toFixed(2)} (raw embedding similarity, not a percentage)
          </div>
          {analyzedAt && (
            <div className="text-[11px] text-white/60 mt-1">
              Analyzed: {new Date(analyzedAt).toLocaleString()}
            </div>
          )}
        </div>
      </div>

      {/* Cosine Similarity, Threshold & Processing Time */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-6">
        <div className="p-4 rounded-xl bg-black/25 border border-white/10 text-center">
          <div className={`text-2xl font-bold ${isSameSpeaker ? 'text-brand-300' : 'text-red-300'}`}>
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

      {/* Audio Quality Assessment & Warnings */}
      <AudioQualityBanner
        quality={verification.audio1_quality}
        secondaryQuality={verification.audio2_quality}
        warnings={verification.quality_warnings}
        primaryLabel="Reference & Comparison Audio Quality"
        secondaryLabel="Comparison Audio Quality"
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

      {/* Spoof / Authenticity Notice */}
      <div className="p-4 rounded-xl bg-red-500/15 border border-red-400/35 mb-4">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-red-200 mb-1 flex items-center gap-1.5">
          <ShieldAlert className="h-3.5 w-3.5" /> Authenticity Notice
        </h3>
        <p className="text-xs text-white/85 leading-relaxed">
          A speaker match does not guarantee that the audio is genuine human speech. Run AASIST
          deepfake detection or Combined Analysis to check for synthetic artifacts.
        </p>
      </div>

      {/* Audio Metadata */}
      <div className="grid md:grid-cols-2 gap-3 mb-4">
        <AudioMetaBlock label="Reference" meta={verification.audio1_metadata} />
        <AudioMetaBlock label="Comparison" meta={verification.audio2_metadata} />
      </div>

      {/* Model Information */}
      <div className="p-4 rounded-xl bg-black/20 border border-white/10 mb-4">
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

      {/* Limitations */}
      <div className="p-4 rounded-xl bg-amber-500/15 border border-amber-400/35 mb-6">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-amber-200 mb-1 flex items-center gap-1.5">
          <AlertTriangle className="h-3.5 w-3.5" /> Model Limitations
        </h3>
        <p className="text-xs text-white/85 leading-relaxed">{verification.limitations}</p>
      </div>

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
            <RotateCcw className="h-4 w-4" /> Compare Again
          </button>
        )}
      </div>
    </motion.div>
  );
}
