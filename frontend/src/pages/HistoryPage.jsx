import { useState, useEffect, useCallback, useMemo } from 'react';
import { motion } from 'framer-motion';
import { useNavigate, Link } from 'react-router-dom';
import {
  Clock,
  Search,
  Download,
  Trash2,
  Eye,
  AlertTriangle,
  CheckCircle2,
  Fingerprint,
  Layers,
  Shield,
  RefreshCw,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  listAnalysisHistory,
  deleteHistoryRecord,
} from '../services/historyApi';
import {
  buildHistoryPdfReportInput,
  downloadVoiceGuardPdf,
} from '../utils/pdfReport';
import { resolveDisplayUsername } from './HomePage';

function extractPrimaryFilename(record) {
  const meta = record?.audio_metadata || {};
  if (meta.filename) return meta.filename;
  if (meta.audio2?.filename || meta.audio1?.filename) {
    return `${meta.audio2?.filename || 'Suspected'} vs ${meta.audio1?.filename || 'Reference'}`;
  }
  if (meta.suspected?.filename || meta.reference?.filename) {
    return `${meta.suspected?.filename || 'Suspected'} vs ${meta.reference?.filename || 'Reference'}`;
  }
  if (meta.file1?.filename || meta.file2?.filename) {
    return `${meta.file1?.filename || 'Audio 1'} vs ${meta.file2?.filename || 'Audio 2'}`;
  }
  return 'Saved Voice Analysis';
}

function formatResultLabel(record) {
  const res = String(record?.analysis_result || 'unknown').toLowerCase();
  if (res === 'genuine' || res === 'bonafide') return 'Genuine / Bonafide';
  if (res === 'spoof') return 'Spoof / AI Suspected';
  if (res === 'same_speaker') return 'Same Speaker';
  if (res === 'different_speaker') return 'Different Speaker';
  if (res === 'low_apparent_risk' || res === 'genuine_match') return 'Genuine Match';
  if (res === 'speaker_mismatch' || res === 'genuine_different') return 'Genuine · Different Speaker';
  if (res === 'possible_voice_cloning') return 'Possible Voice Cloning';
  if (res === 'suspected_synthetic_audio' || res === 'spoof_detected') return 'Spoof Detected';
  if (res === 'unreliable_reference' || res === 'untrusted_reference') return 'Untrusted Reference';
  if (res === 'inconclusive_quality') return 'Inconclusive · Quality Caution';
  return record?.analysis_result || 'Unknown';
}

function formatRawScoreSummary(record) {
  const s = record?.raw_scores || {};
  const bonafide = s.raw_score ?? s.bonafide_logit;
  if (bonafide != null && s.spoof_logit != null) {
    return `Bonafide ${Number(bonafide).toFixed(2)} / Spoof ${Number(s.spoof_logit).toFixed(2)}`;
  }
  const cos = s.cosine_similarity ?? s.similarity_score;
  const suspBonafide = s.suspected_raw_score ?? s.suspected_bonafide_logit;
  if (cos != null && suspBonafide != null) {
    return `Cosine ${Number(cos).toFixed(3)} · Suspected B ${Number(suspBonafide).toFixed(2)}`;
  }
  if (cos != null) {
    return `Cosine Similarity: ${Number(cos).toFixed(4)}`;
  }
  return `${Number(record?.processing_time_ms || 0).toFixed(0)} ms`;
}

export default function HistoryPage() {
  const navigate = useNavigate();
  const { user, profile, session, accessToken } = useAuth();
  const displayUsername = resolveDisplayUsername(user, profile, session);

  const [historyData, setHistoryData] = useState({
    items: [],
    total_saved: 0,
    spoof_flagged_count: 0,
    genuine_count: 0,
    combined_count: 0,
    speaker_verification_count: 0,
  });
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState('');
  const PAGE_SIZE = 10;
  const [typeFilter, setTypeFilter] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [pageOffset, setPageOffset] = useState(0);
  const [pendingDeleteId, setPendingDeleteId] = useState(null);
  const [deletingId, setDeletingId] = useState(null);

  const fetchHistory = useCallback(async () => {
    if (!accessToken) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setErrorMessage('');
    try {
      const data = await listAnalysisHistory(accessToken, {
        analysisType: typeFilter,
        limit: PAGE_SIZE,
        offset: pageOffset,
      });
      setHistoryData({
        items: data.items || [],
        total_saved: data.total_saved ?? (data.items?.length || 0),
        spoof_flagged_count: data.spoof_flagged_count ?? 0,
        genuine_count: data.genuine_count ?? 0,
        combined_count: data.combined_count ?? 0,
        speaker_verification_count: data.speaker_verification_count ?? 0,
      });
    } catch (err) {
      setErrorMessage(err?.message || 'Unable to load analysis history.');
    } finally {
      setLoading(false);
    }
  }, [accessToken, typeFilter, pageOffset]);

  useEffect(() => {
    fetchHistory();
  }, [fetchHistory]);

  const filteredItems = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();
    if (!query) return historyData.items;
    return historyData.items.filter((row) => {
      const name = extractPrimaryFilename(row).toLowerCase();
      const label = formatResultLabel(row).toLowerCase();
      const type = String(row.analysis_type || '').toLowerCase();
      return name.includes(query) || label.includes(query) || type.includes(query);
    });
  }, [historyData.items, searchTerm]);

  const handleConfirmDelete = async (recordId) => {
    if (!accessToken || !recordId) return;
    setDeletingId(recordId);
    setErrorMessage('');
    try {
      await deleteHistoryRecord(accessToken, recordId);
      setPendingDeleteId(null);
      if (historyData.items.length === 1 && pageOffset > 0) {
        setPageOffset((prev) => Math.max(0, prev - PAGE_SIZE));
      } else {
        await fetchHistory();
      }
    } catch (err) {
      setErrorMessage(err?.message || 'Failed to delete saved analysis.');
    } finally {
      setDeletingId(null);
    }
  };

  const handleDownloadPdf = async (row) => {
    const input = buildHistoryPdfReportInput(row);
    await downloadVoiceGuardPdf(input, {
      isAuthenticated: true,
      userName: displayUsername,
      shareOnMobile: true,
    });
  };

  const renderBadgeTone = (row) => {
    const res = String(row?.analysis_result || '').toLowerCase();
    if (res.includes('spoof') || res === 'different_speaker' || res.includes('cloning')) {
      return 'bg-red-500/20 text-red-200 border-red-400/40';
    }
    if (res === 'unreliable_reference' || res === 'untrusted_reference' || res === 'inconclusive_quality') {
      return 'bg-amber-500/20 text-amber-200 border-amber-400/40';
    }
    return 'bg-brand-500/20 text-brand-200 border-brand-400/40';
  };

  return (
    <div className="vg-page-bg text-white pt-24 pb-20">
      <main className="page-shell relative z-10 max-w-6xl mx-auto">
        <motion.div
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          className="light-band-glass p-6 sm:p-8 mb-8"
        >
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
            <div>
              <div className="eyebrow mb-3">Opt-In Supabase History</div>
              <h1 className="font-display text-3xl sm:text-5xl font-black text-white mb-2">
                Saved Analysis History
              </h1>
              <p className="text-white/80 text-sm sm:text-base max-w-2xl">
                Only results you explicitly saved after backend verification appear here. Raw audio files,
                voiceprints, and canvas snapshots are never stored.
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={fetchHistory}
                disabled={loading}
                className="btn-secondary text-sm"
              >
                <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
                Refresh
              </button>
              <Link to="/quick-analysis" className="btn-primary text-sm">
                <Layers className="h-4 w-4" />
                New Quick Analysis
              </Link>
            </div>
          </div>
        </motion.div>

        {errorMessage && (
          <div
            role="alert"
            className="glass-card p-4 mb-6 border-red-400/40 bg-red-950/70 flex items-center gap-3 text-sm text-red-200"
          >
            <AlertTriangle className="h-5 w-5 text-red-400 flex-shrink-0" />
            <span>{errorMessage}</span>
          </div>
        )}

        {/* Real DB Summary Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
          <div className="glass-card p-5">
            <div className="text-xs text-white/70 mb-1">Total Saved Analyses</div>
            <div className="text-3xl font-black text-white">{historyData.total_saved}</div>
          </div>
          <div className="glass-card p-5">
            <div className="text-xs text-white/70 mb-1">Genuine / Bonafide</div>
            <div className="text-3xl font-black text-brand-300">{historyData.genuine_count}</div>
          </div>
          <div className="glass-card p-5">
            <div className="text-xs text-white/70 mb-1">Spoof Flagged</div>
            <div className="text-3xl font-black text-red-300">{historyData.spoof_flagged_count}</div>
          </div>
          <div className="glass-card p-5">
            <div className="text-xs text-white/70 mb-1">Speaker &amp; Combined</div>
            <div className="text-3xl font-black text-white">
              {historyData.speaker_verification_count + historyData.combined_count}
            </div>
          </div>
        </div>

        {/* Search + Filter Controls */}
        <div className="glass-card p-4 sm:p-5 mb-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="relative flex-1">
            <Search className="h-4 w-4 text-white/60 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search filename, result, or type..."
              className="input-field pl-10"
              aria-label="Search saved analysis history"
            />
          </div>

          <div className="flex flex-wrap gap-2">
            {[
              { value: '', label: 'All Types' },
              { value: 'detection', label: 'Detection' },
              { value: 'speaker_verification', label: 'Speaker' },
              { value: 'combined', label: 'Combined' },
            ].map((opt) => (
              <button
                key={opt.label}
                type="button"
                onClick={() => {
                  setTypeFilter(opt.value);
                  setPageOffset(0);
                  setPendingDeleteId(null);
                }}
                className={`min-h-[40px] px-3.5 py-1.5 rounded-xl text-xs font-semibold transition ${
                  typeFilter === opt.value
                    ? 'bg-brand-500 text-white'
                    : 'bg-white/10 text-white/80 hover:bg-white/20'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Content */}
        {loading ? (
          <div className="glass-card p-12 text-center">
            <div className="h-10 w-10 mx-auto mb-3 rounded-full border-4 border-white/20 border-t-brand-400 animate-spin" />
            <p className="text-sm text-white/75">Loading saved records from Supabase...</p>
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="glass-card p-10 sm:p-12 text-center border-dashed">
            <Clock className="h-12 w-12 text-brand-300 mx-auto mb-4" />
            <h2 className="text-xl font-bold text-white mb-2">No Saved Analyses Found</h2>
            <p className="text-sm text-white/75 max-w-md mx-auto mb-6">
              {historyData.total_saved === 0
                ? 'Run an audio verification in Quick Voice Analysis and click "Save to History" to store a verified report.'
                : 'No saved records match your current search or filter.'}
            </p>
            <button
              type="button"
              onClick={() => navigate('/quick-analysis')}
              className="btn-primary text-sm"
            >
              Start Quick Voice Analysis
            </button>
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block glass-card overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-white/15 bg-black/25 text-xs uppercase tracking-wider text-white/70">
                    <tr>
                      <th className="py-3.5 px-4">Recording(s)</th>
                      <th className="py-3.5 px-4">Type</th>
                      <th className="py-3.5 px-4">Result &amp; Risk</th>
                      <th className="py-3.5 px-4">Raw Scores</th>
                      <th className="py-3.5 px-4">Saved At</th>
                      <th className="py-3.5 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/10">
                    {filteredItems.map((row) => (
                      <tr key={row.id} className="hover:bg-white/[0.04] transition">
                        <td className="py-3.5 px-4 font-medium text-white max-w-[220px] truncate">
                          {extractPrimaryFilename(row)}
                        </td>
                        <td className="py-3.5 px-4 text-white/80 capitalize">
                          {String(row.analysis_type || '').replace('_', ' ')}
                        </td>
                        <td className="py-3.5 px-4">
                          <span
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs font-semibold ${renderBadgeTone(
                              row,
                            )}`}
                          >
                            {String(row.analysis_result).includes('spoof') ? (
                              <AlertTriangle className="h-3.5 w-3.5" />
                            ) : row.analysis_type === 'speaker_verification' ? (
                              <Fingerprint className="h-3.5 w-3.5" />
                            ) : (
                              <CheckCircle2 className="h-3.5 w-3.5" />
                            )}
                            {formatResultLabel(row)}
                          </span>
                          {row.risk_assessment && (
                            <div className="text-[11px] text-white/65 mt-1 capitalize">
                              Risk: {String(row.risk_assessment).replace('_', ' ')}
                            </div>
                          )}
                        </td>
                        <td className="py-3.5 px-4 font-mono text-xs text-white/80">
                          {formatRawScoreSummary(row)}
                        </td>
                        <td className="py-3.5 px-4 text-xs text-white/75 whitespace-nowrap">
                          {row.created_at ? new Date(row.created_at).toLocaleString() : 'N/A'}
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => navigate(`/results/${row.id}`)}
                              className="min-h-[36px] px-2.5 py-1 rounded-lg border border-white/20 text-xs font-semibold text-white hover:bg-white/10 flex items-center gap-1"
                              title="View details"
                            >
                              <Eye className="h-3.5 w-3.5" />
                              View
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDownloadPdf(row)}
                              className="min-h-[36px] px-2.5 py-1 rounded-lg bg-brand-500/25 border border-brand-400/40 text-xs font-semibold text-white hover:bg-brand-500/40 flex items-center gap-1"
                              title="Download A4 PDF Report"
                            >
                              <Download className="h-3.5 w-3.5" />
                              PDF
                            </button>
                            {pendingDeleteId === row.id ? (
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => handleConfirmDelete(row.id)}
                                  disabled={deletingId === row.id}
                                  className="min-h-[36px] px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-semibold text-white disabled:opacity-50"
                                >
                                  {deletingId === row.id ? 'Deleting...' : 'Confirm'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setPendingDeleteId(null)}
                                  className="min-h-[36px] px-2 py-1 rounded-lg border border-white/20 text-xs text-white/80 hover:bg-white/10"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setPendingDeleteId(row.id)}
                                disabled={deletingId === row.id}
                                className="min-h-[36px] px-2.5 py-1 rounded-lg border border-red-400/35 text-xs font-semibold text-red-200 hover:bg-red-500/20 flex items-center gap-1 disabled:opacity-50"
                                title="Delete record"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Mobile Cards */}
            <div className="md:hidden space-y-4">
              {filteredItems.map((row) => (
                <div key={row.id} className="glass-card p-5 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-white text-sm truncate">
                        {extractPrimaryFilename(row)}
                      </div>
                      <div className="text-xs text-white/70 capitalize mt-0.5">
                        {String(row.analysis_type || '').replace('_', ' ')} ·{' '}
                        {row.created_at ? new Date(row.created_at).toLocaleDateString() : 'N/A'}
                      </div>
                    </div>
                    <span
                      className={`px-2.5 py-1 rounded-full border text-[11px] font-semibold flex-shrink-0 ${renderBadgeTone(
                        row,
                      )}`}
                    >
                      {formatResultLabel(row)}
                    </span>
                  </div>

                  <div className="text-xs font-mono text-white/80 bg-black/25 rounded-lg p-2.5 border border-white/10">
                    {formatRawScoreSummary(row)}
                  </div>

                  <div className="grid grid-cols-3 gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => navigate(`/results/${row.id}`)}
                      className="btn-secondary py-2 px-2 text-xs justify-center"
                    >
                      <Eye className="h-3.5 w-3.5" /> View
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDownloadPdf(row)}
                      className="btn-primary py-2 px-2 text-xs justify-center"
                    >
                      <Download className="h-3.5 w-3.5" /> PDF
                    </button>
                    {pendingDeleteId === row.id ? (
                      <div className="flex gap-1">
                        <button
                          type="button"
                          onClick={() => handleConfirmDelete(row.id)}
                          disabled={deletingId === row.id}
                          className="flex-1 rounded-xl bg-red-600 text-white text-xs font-semibold py-2 px-1"
                        >
                          {deletingId === row.id ? '...' : 'Confirm'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setPendingDeleteId(null)}
                          className="rounded-xl border border-white/20 text-white text-xs px-2 py-2"
                        >
                          No
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setPendingDeleteId(row.id)}
                        disabled={deletingId === row.id}
                        className="btn-danger py-2 px-2 text-xs justify-center"
                      >
                        <Trash2 className="h-3.5 w-3.5" /> Delete
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {/* Pagination controls */}
            {historyData.total_saved > PAGE_SIZE && (
              <div className="mt-6 flex flex-wrap items-center justify-between gap-3 glass-card px-4 py-3 text-xs text-white/80">
                <span>
                  Showing {pageOffset + 1}–{Math.min(pageOffset + historyData.items.length, historyData.total_saved)} of{' '}
                  {historyData.total_saved}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={pageOffset === 0 || loading}
                    onClick={() => setPageOffset((prev) => Math.max(0, prev - PAGE_SIZE))}
                    className="btn-secondary py-1.5 px-3 text-xs disabled:opacity-40"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={pageOffset + PAGE_SIZE >= historyData.total_saved || loading}
                    onClick={() => setPageOffset((prev) => prev + PAGE_SIZE)}
                    className="btn-secondary py-1.5 px-3 text-xs disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </>
        )}

        <div className="mt-6 glass-card p-4 flex items-center gap-3 text-xs text-white/75">
          <Shield className="h-4 w-4 text-brand-300 flex-shrink-0" />
          <span>
            Historical PDF reports clearly note that original audio waveform and spectrogram canvases are unavailable because audio files are never retained in Supabase.
          </span>
        </div>
      </main>
    </div>
  );
}
