import { useState, useEffect } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  ArrowLeft,
  Download,
  RotateCcw,
  Clock,
  AlertTriangle,
  CheckCircle2,
  Shield,
  Fingerprint,
  Trash2,
  Info,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  getHistoryRecordById,
  deleteHistoryRecord,
  renameHistoryRecord,
} from '../services/historyApi';
import {
  buildHistoryPdfReportInput,
  downloadVoiceGuardPdf,
  resolveImagesFromVisualizationSnapshot,
} from '../utils/pdfReport';
import SuspiciousTimelinePanel from '../components/SuspiciousTimelinePanel';
import ResultFeedbackCard from '../components/ResultFeedbackCard';
import { resolveDisplayUsername } from './HomePage';

export default function ResultsPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user, profile, session, accessToken } = useAuth();
  const displayUsername = resolveDisplayUsername(user, profile, session);

  const [record, setRecord] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    let active = true;
    const loadRecord = async () => {
      if (!accessToken || !id) {
        setLoading(false);
        setError('Authentication is required to inspect saved reports.');
        return;
      }
      setLoading(true);
      setError('');
      try {
        const data = await getHistoryRecordById(accessToken, id);
        if (active) setRecord(data);
      } catch (err) {
        if (active) setError(err?.message || 'Saved analysis report could not be found.');
      } finally {
        if (active) setLoading(false);
      }
    };
    loadRecord();
    return () => {
      active = false;
    };
  }, [accessToken, id]);

  const handleDownloadPdf = async () => {
    if (!record) return;
    await downloadVoiceGuardPdf(buildHistoryPdfReportInput(record), {
      isAuthenticated: true,
      userName: displayUsername,
      shareOnMobile: true,
    });
  };

  const handleDelete = async () => {
    if (!record || !accessToken) return;
    setDeleting(true);
    try {
      await deleteHistoryRecord(accessToken, record.id);
      navigate('/history');
    } catch (err) {
      setError(err?.message || 'Unable to delete record.');
      setDeleting(false);
    }
  };

  if (loading) {
    return (
      <div className="vg-page-bg text-white flex items-center justify-center pt-24 pb-20">
        <div className="glass-card p-10 text-center">
          <div className="h-12 w-12 mx-auto mb-4 rounded-full border-4 border-white/20 border-t-brand-400 animate-spin" />
          <p className="text-white/80 text-sm">Loading saved analysis record...</p>
        </div>
      </div>
    );
  }

  if (error || !record) {
    return (
      <div className="vg-page-bg text-white flex items-center justify-center pt-24 pb-20 px-4">
        <div className="glass-card p-8 max-w-md w-full text-center">
          <AlertTriangle className="h-14 w-14 text-red-400 mx-auto mb-4" />
          <h1 className="text-2xl font-bold text-white mb-2">Saved Report Unavailable</h1>
          <p className="text-white/75 text-sm mb-6">{error || 'Record not found.'}</p>
          <div className="flex flex-wrap justify-center gap-3">
            <Link to="/history" className="btn-secondary text-sm">
              <ArrowLeft className="h-4 w-4" /> Back to History
            </Link>
            <Link to="/quick-analysis" className="btn-primary text-sm">
              Quick Voice Analysis
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const meta = record.audio_metadata || {};
  const scores = record.raw_scores || {};
  const details = record.detailed_result || {};
  const acoustics = details.measured_acoustics || null;
  const isSpoof = String(record.analysis_result || '').toLowerCase().includes('spoof');
  const fileLabel =
    meta.filename ||
    (meta.audio2?.filename && meta.audio1?.filename
      ? `${meta.audio2.filename} vs ${meta.audio1.filename}`
      : meta.audio2?.filename || meta.audio1?.filename) ||
    meta.suspected?.filename ||
    meta.file1?.filename ||
    'Saved Voice Record';

  return (
    <div className="vg-page-bg text-white pt-24 pb-20">
      <main className="page-shell relative z-10 max-w-4xl mx-auto">
        <motion.div
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          className="light-band-glass p-6 sm:p-8 mb-8"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <button
              type="button"
              onClick={() => navigate('/history')}
              className="btn-ghost text-xs px-3 py-1.5"
            >
              <ArrowLeft className="h-4 w-4" /> Back to History
            </button>
            <span className="text-xs font-mono text-white/70">ID: {String(record.id).slice(0, 12)}...</span>
          </div>

          <div className="eyebrow mb-3 capitalize">
            Saved {String(record.analysis_type || '').replace('_', ' ')} Report
          </div>
          <h1 className="font-display text-3xl sm:text-4xl font-black text-white mb-2">
            Verified Analysis Report
          </h1>
          <p className="text-white/80 text-sm">
            Recording: <span className="font-mono text-brand-300">{fileLabel}</span> · Saved{' '}
            {record.created_at ? new Date(record.created_at).toLocaleString() : 'N/A'}
          </p>
        </motion.div>

        {/* Primary Prediction Summary */}
        <div className="glass-card p-6 mb-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <div
                className={`h-14 w-14 rounded-2xl flex items-center justify-center border ${
                  isSpoof
                    ? 'bg-red-500/20 border-red-400/40 text-red-300'
                    : 'bg-brand-500/20 border-brand-400/40 text-brand-300'
                }`}
              >
                {record.analysis_type === 'speaker_verification' ? (
                  <Fingerprint className="h-7 w-7" />
                ) : isSpoof ? (
                  <AlertTriangle className="h-7 w-7" />
                ) : (
                  <CheckCircle2 className="h-7 w-7" />
                )}
              </div>
              <div>
                <div className="text-xs text-white/70">Authoritative Backend Result</div>
                <div className="text-2xl font-bold text-white uppercase">
                  {String(record.analysis_result || '').replace('_', ' ')}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap gap-6">
              {record.risk_assessment && (
                <div>
                  <div className="text-xs text-white/70">Rule-Based Risk</div>
                  <div className="text-base font-bold text-brand-300 uppercase">
                    {String(record.risk_assessment).replace('_', ' ')}
                  </div>
                </div>
              )}
              <div>
                <div className="text-xs text-white/70">Inference Time</div>
                <div className="text-base font-bold text-white">
                  {Number(record.processing_time_ms || 0).toFixed(1)} ms
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Raw Scores + Privacy Disclosure */}
        <div className="grid md:grid-cols-2 gap-6 mb-6">
          <div className="glass-card p-6">
            <h2 className="text-base font-bold text-white mb-4 flex items-center gap-2">
              <Shield className="h-4 w-4 text-brand-300" />
              Raw Model Outputs
            </h2>
            <dl className="space-y-2.5 text-sm">
              {Object.entries(scores).map(([key, val]) => (
                <div
                  key={key}
                  className="flex items-center justify-between gap-2 py-1.5 border-b border-white/10 last:border-0"
                >
                  <dt className="text-white/70 font-mono text-xs">{key}</dt>
                  <dd className="text-white font-mono text-xs">
                    {typeof val === 'number' ? val.toFixed(4) : String(val)}
                  </dd>
                </div>
              ))}
            </dl>
          </div>

          <div className="glass-card p-6">
            <h2 className="text-base font-bold text-white mb-4 flex items-center gap-2">
              <Info className="h-4 w-4 text-brand-300" />
              Privacy &amp; Visualization Policy
            </h2>
            {details.analysis_mode && (
              <p className="text-xs text-white/75 mb-3">
                Scan Mode: <span className="font-mono text-white">{details.analysis_mode}</span>
                {details.coverage_ratio != null
                  ? ` · Coverage: ${Math.round(details.coverage_ratio * 100)}% (${details.window_count || 1} window${(details.window_count || 1) > 1 ? 's' : ''})`
                  : ''}
              </p>
            )}
            <p className="text-sm text-white/80 leading-relaxed mb-4">
              Audio recordings, speaker embeddings, and waveform/spectrogram canvases are intentionally omitted from persistent database storage.
            </p>
            {acoustics && (
              <div className="rounded-xl bg-black/25 border border-white/15 p-3 text-xs space-y-1">
                <div className="font-semibold text-white/90 mb-1">Measured Acoustics Snapshot</div>
                {acoustics.rms_energy != null && <div>RMS Energy: {acoustics.rms_energy}</div>}
                {acoustics.peak_amplitude != null && <div>Peak Amplitude: {acoustics.peak_amplitude}</div>}
                {acoustics.zero_crossing_rate_hz != null && (
                  <div>Zero-Crossing Rate: {acoustics.zero_crossing_rate_hz} Hz</div>
                )}
                {acoustics.estimated_f0_hz != null && <div>Estimated F0: {acoustics.estimated_f0_hz} Hz</div>}
              </div>
            )}
          </div>
        </div>

        <div className="mb-6">
          {(() => {
            const vis = resolveImagesFromVisualizationSnapshot(details.visualization_snapshot, {
              isAuthenticated: true,
            });
            return (
              (vis.waveformImageDataUrl || vis.spectrogramImageDataUrl) && (
                <div className="glass-card p-6 mb-6 space-y-4">
                  <h2 className="text-base font-bold text-white">
                    Stored Visual Snapshot (Bounded — No Raw Audio Stored)
                  </h2>
                  <div className="grid md:grid-cols-2 gap-4">
                    {vis.waveformImageDataUrl && (
                      <img src={vis.waveformImageDataUrl} alt="Saved waveform" className="w-full h-32 rounded-xl border border-white/10 object-fill" />
                    )}
                    {vis.spectrogramImageDataUrl && (
                      <img src={vis.spectrogramImageDataUrl} alt="Saved spectrogram" className="w-full h-32 rounded-xl border border-white/10 object-fill" />
                    )}
                  </div>
                </div>
              )
            );
          })()}

          {Array.isArray(details.window_scores) && details.window_scores.length > 0 && (
            <div className="mb-6">
              <SuspiciousTimelinePanel windowScores={details.window_scores} />
            </div>
          )}

          {/* Actions */}
          <div className="flex flex-wrap gap-3">
            <button type="button" onClick={handleDownloadPdf} className="btn-primary text-sm">
              <Download className="h-4 w-4" /> Download PDF Report
            </button>
            <button
              type="button"
              onClick={() => {
                const isComp =
                  record.analysis_category === 'audio_comparison' ||
                  record.analysis_category === 'combined_analysis' ||
                  record.analysis_type === 'speaker_verification' ||
                  record.analysis_type === 'combined';
                navigate(isComp ? '/audio-comparison' : '/quick-analysis', {
                  state: { reanalyzeRecord: record },
                });
              }}
              className="btn-secondary text-sm"
            >
              <RotateCcw className="h-4 w-4" /> Re-analyze Audio
            </button>
            <button
              type="button"
              onClick={async () => {
                const next = window.prompt('Enter new analysis title:', record.title || fileLabel);
                if (!next || !next.trim() || !accessToken) return;
                try {
                  const updated = await renameHistoryRecord(accessToken, record.id, next.trim());
                  setRecord(updated);
                } catch (err) {
                  setError(err?.message || 'Unable to rename record.');
                }
              }}
              className="btn-secondary text-sm"
            >
              Rename
            </button>
            <button
              type="button"
              onClick={() => navigate('/history')}
              className="btn-ghost text-sm"
            >
              <Clock className="h-4 w-4" /> All History
            </button>
            {confirmDelete ? (
              <div className="flex items-center gap-2 ml-auto">
                <button
                  type="button"
                  onClick={handleDelete}
                  disabled={deleting}
                  className="btn-danger text-sm"
                >
                  <Trash2 className="h-4 w-4" /> {deleting ? 'Deleting...' : 'Confirm Delete'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  disabled={deleting}
                  className="btn-secondary text-sm"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                disabled={deleting}
                className="btn-danger text-sm ml-auto"
              >
                <Trash2 className="h-4 w-4" /> Delete Record
              </button>
            )}
          </div>

          <ResultFeedbackCard
            analysisId={record.id}
            accessToken={accessToken}
            feedbackType={record.analysis_type === 'detection' ? 'authenticity' : 'speaker'}
          />
        </div>
      </main>
    </div>
  );
}
