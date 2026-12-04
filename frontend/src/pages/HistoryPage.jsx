import { useState, useEffect, useCallback } from 'react';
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
  Edit2,
  Check,
  X,
  FileText,
  FileSpreadsheet,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  listAnalysisHistory,
  renameHistoryRecord,
  deleteHistoryRecord,
  deleteAllAnalysisHistory,
  exportHistoryCsv,
} from '../services/historyApi';
import { getPreferences, saveReportSnapshot } from '../services/workspaceApi';
import {
  buildHistoryPdfReportInput,
  downloadVoiceGuardPdf,
} from '../utils/pdfReport';
import { resolveDisplayUsername } from './HomePage';

function extractPrimaryFilename(record) {
  const meta = record?.audio_metadata || {};
  if (meta.filename) return meta.filename;
  if (meta.audio2?.filename || meta.audio1?.filename) {
    return `${meta.audio2?.filename || 'Audio 2'} vs ${meta.audio1?.filename || 'Audio 1'}`;
  }
  if (meta.suspected?.filename || meta.reference?.filename) {
    return `${meta.suspected?.filename || 'Audio 2'} vs ${meta.reference?.filename || 'Audio 1'}`;
  }
  if (meta.file1?.filename || meta.file2?.filename) {
    return `${meta.file1?.filename || 'Audio 1'} vs ${meta.file2?.filename || 'Audio 2'}`;
  }
  return 'Saved Voice Analysis';
}

function formatCategoryBadge(record) {
  const cat = record?.analysis_category || '';
  if (cat === 'combined_analysis' || record?.analysis_type === 'combined') {
    return 'Combined Analysis';
  }
  if (cat === 'audio_comparison' || record?.analysis_type === 'speaker_verification') {
    return 'Audio Comparison';
  }
  return 'Quick Analysis';
}

function formatResultLabel(record) {
  const res = String(record?.analysis_result || 'unknown').toLowerCase();
  if (res === 'genuine' || res === 'bonafide') return 'Likely Genuine';
  if (res === 'spoof') return 'Suspected AI';
  if (res === 'same_speaker') return 'Same Speaker';
  if (res === 'different_speaker') return 'Different Speaker';
  if (res === 'low_apparent_risk' || res === 'genuine_match') return 'Likely Genuine · Match';
  if (res === 'speaker_mismatch' || res === 'genuine_different') return 'Likely Genuine · Different';
  if (res === 'possible_voice_cloning') return 'Suspected Voice Cloning';
  if (res === 'suspected_synthetic_audio' || res === 'spoof_detected') return 'Suspected AI';
  if (res === 'unreliable_reference' || res === 'untrusted_reference') return 'Untrusted Reference';
  if (res === 'inconclusive_quality') return 'Inconclusive';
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
    return `Cosine ${Number(cos).toFixed(3)} · Audio 2 B ${Number(suspBonafide).toFixed(2)}`;
  }
  if (cos != null) {
    return `Cosine Similarity: ${Number(cos).toFixed(4)}`;
  }
  return `${Number(record?.processing_time_ms || 0).toFixed(0)} ms`;
}

function resolveDateRangeIso(preset, customFrom, customTo) {
  const now = new Date();
  if (preset === 'today') {
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    return { dateFrom: start.toISOString(), dateTo: now.toISOString() };
  }
  if (preset === '7d') {
    const start = new Date(now.getTime() - 7 * 86400000);
    return { dateFrom: start.toISOString(), dateTo: now.toISOString() };
  }
  if (preset === '30d') {
    const start = new Date(now.getTime() - 30 * 86400000);
    return { dateFrom: start.toISOString(), dateTo: now.toISOString() };
  }
  if (preset === 'custom') {
    return {
      dateFrom: customFrom ? new Date(`${customFrom}T00:00:00`).toISOString() : '',
      dateTo: customTo ? new Date(`${customTo}T23:59:59`).toISOString() : '',
    };
  }
  return { dateFrom: '', dateTo: '' };
}

export default function HistoryPage() {
  const navigate = useNavigate();
  const { user, profile, session, accessToken } = useAuth();
  const displayUsername = resolveDisplayUsername(user, profile, session);

  const [historyData, setHistoryData] = useState({
    items: [],
    total_saved: 0,
    total_matching: 0,
    spoof_flagged_count: 0,
    genuine_count: 0,
    inconclusive_count: 0,
    combined_count: 0,
    speaker_verification_count: 0,
    quick_analysis_count: 0,
    audio_comparison_total_count: 0,
  });
  const [autoSaveReports, setAutoSaveReports] = useState(true);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState('');
  const [noticeMessage, setNoticeMessage] = useState('');

  const PAGE_SIZE = 10;
  const [categoryTab, setCategoryTab] = useState('all'); // all | quick_analysis | audio_comparison_all | combined_analysis
  const [resultFilter, setResultFilter] = useState('');
  const [datePreset, setDatePreset] = useState('all'); // all | today | 7d | 30d | custom
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [sortOrder, setSortOrder] = useState('newest');
  const [searchTerm, setSearchTerm] = useState('');
  const [pageOffset, setPageOffset] = useState(0);

  const [renamingId, setRenamingId] = useState(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [pendingDeleteId, setPendingDeleteId] = useState(null);
  const [deletingId, setDeletingId] = useState(null);
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [clearingAll, setClearingAll] = useState(false);
  const [exportingCsv, setExportingCsv] = useState(false);

  useEffect(() => {
    if (!accessToken) return;
    getPreferences(accessToken)
      .then((p) => {
        if (p) setAutoSaveReports(p.auto_save_reports !== false);
      })
      .catch(() => {});
  }, [accessToken]);

  const fetchHistory = useCallback(async () => {
    if (!accessToken) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setErrorMessage('');
    try {
      const { dateFrom, dateTo } = resolveDateRangeIso(datePreset, customFrom, customTo);
      const data = await listAnalysisHistory(accessToken, {
        analysisCategory: categoryTab,
        analysisResult: resultFilter,
        search: searchTerm.trim(),
        dateFrom,
        dateTo,
        sort: sortOrder,
        limit: PAGE_SIZE,
        offset: pageOffset,
      });
      setHistoryData({
        items: data.items || [],
        total_saved: data.total_saved ?? (data.items?.length || 0),
        total_matching: data.total_matching ?? (data.items?.length || 0),
        spoof_flagged_count: data.spoof_flagged_count ?? 0,
        genuine_count: data.genuine_count ?? 0,
        inconclusive_count: data.inconclusive_count ?? 0,
        combined_count: data.combined_count ?? 0,
        speaker_verification_count: data.speaker_verification_count ?? 0,
        quick_analysis_count: data.quick_analysis_count ?? 0,
        audio_comparison_total_count:
          data.audio_comparison_total_count ??
          (data.speaker_verification_count ?? 0) + (data.combined_count ?? 0),
      });
    } catch (err) {
      setErrorMessage(err?.message || 'Unable to load analysis history.');
    } finally {
      setLoading(false);
    }
  }, [
    accessToken,
    categoryTab,
    resultFilter,
    datePreset,
    customFrom,
    customTo,
    sortOrder,
    searchTerm,
    pageOffset,
  ]);

  useEffect(() => {
    fetchHistory();
  }, [fetchHistory]);

  const handleRenameSubmit = async (recordId) => {
    const clean = renameDraft.trim();
    if (!clean || !accessToken) return;
    try {
      const updated = await renameHistoryRecord(accessToken, recordId, clean);
      setHistoryData((prev) => ({
        ...prev,
        items: prev.items.map((r) => (r.id === recordId ? updated : r)),
      }));
      setRenamingId(null);
      setRenameDraft('');
      setNoticeMessage(`Renamed analysis to "${clean}".`);
    } catch (err) {
      setErrorMessage(err?.message || 'Unable to rename analysis.');
    }
  };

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

  const handleDeleteAll = async () => {
    if (!accessToken) return;
    setClearingAll(true);
    setErrorMessage('');
    try {
      await deleteAllAnalysisHistory(accessToken);
      setConfirmClearAll(false);
      setPageOffset(0);
      setNoticeMessage('All analysis history records cleared.');
      await fetchHistory();
    } catch (err) {
      setErrorMessage(err?.message || 'Failed to delete history.');
    } finally {
      setClearingAll(false);
    }
  };

  const handleExportCsv = async () => {
    if (!accessToken) return;
    setExportingCsv(true);
    setErrorMessage('');
    try {
      const { dateFrom, dateTo } = resolveDateRangeIso(datePreset, customFrom, customTo);
      const { blob, filename } = await exportHistoryCsv(accessToken, {
        analysisCategory: categoryTab,
        dateFrom,
        dateTo,
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
      setNoticeMessage(`Exported ${filename}.`);
    } catch (err) {
      setErrorMessage(err?.message || 'CSV export failed.');
    } finally {
      setExportingCsv(false);
    }
  };

  const handleDownloadPdf = async (row) => {
    const input = buildHistoryPdfReportInput(row, { isAuthenticated: true });
    const { reportId } = await downloadVoiceGuardPdf(input, {
      isAuthenticated: true,
      userName: displayUsername,
      shareOnMobile: true,
    });
    if (autoSaveReports && accessToken) {
      const cat = row.analysis_category || (row.analysis_type === 'combined' ? 'combined_analysis' : row.analysis_type === 'speaker_verification' ? 'audio_comparison' : 'quick_analysis');
      await saveReportSnapshot(accessToken, {
        analysisId: row.id,
        reportCode: reportId,
        title: row.title || extractPrimaryFilename(row),
        analysisCategory: cat,
        analysisResult: row.analysis_result,
        snapshotPayload: {
          ...input,
          waveformImageDataUrl: undefined,
          spectrogramImageDataUrl: undefined,
          secondaryWaveformImageDataUrl: undefined,
          secondarySpectrogramImageDataUrl: undefined,
        },
      }).catch(() => {});
    }
  };

  const handleReanalyze = (row) => {
    const isComparison =
      row.analysis_category === 'audio_comparison' ||
      row.analysis_category === 'combined_analysis' ||
      row.analysis_type === 'speaker_verification' ||
      row.analysis_type === 'combined';
    navigate(isComparison ? '/audio-comparison' : '/quick-analysis', {
      state: { reanalyzeRecord: row },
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

  const categoryTabs = [
    { id: 'all', label: 'All', count: historyData.total_saved },
    { id: 'quick_analysis', label: 'Quick Analysis', count: historyData.quick_analysis_count },
    {
      id: 'audio_comparison_all',
      label: 'Audio Comparison',
      count: historyData.audio_comparison_total_count,
    },
    { id: 'combined_analysis', label: 'Combined Analysis', count: historyData.combined_count },
  ];

  return (
    <div className="vg-page-bg text-white pt-24 pb-20">
      <main className="page-shell relative z-10 max-w-6xl mx-auto">
        <motion.div
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          className="light-band-glass p-6 sm:p-8 mb-6"
        >
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
            <div>
              <div className="eyebrow mb-3">Categorized Workspace History</div>
              <h1 className="font-display text-3xl sm:text-5xl font-black text-white mb-2">
                Analysis History
              </h1>
              <p className="text-white/80 text-sm sm:text-base max-w-2xl">
                Completed Quick Voice Analyses and Audio Comparisons are saved automatically by
                default (configurable in Profile &amp; Settings). Raw audio and voiceprints are never stored.
              </p>
            </div>
            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                onClick={handleExportCsv}
                disabled={exportingCsv || historyData.total_saved === 0}
                data-testid="export-csv-btn"
                className="btn-secondary text-xs sm:text-sm"
              >
                <FileSpreadsheet className="h-4 w-4" />
                {exportingCsv ? 'Exporting...' : 'Export CSV'}
              </button>
              <button
                type="button"
                onClick={() => setConfirmClearAll(true)}
                disabled={historyData.total_saved === 0}
                data-testid="delete-all-history-btn"
                className="btn-secondary text-xs sm:text-sm text-red-200 border-red-400/35 hover:bg-red-500/20"
              >
                <Trash2 className="h-4 w-4" /> Delete All History
              </button>
              <button
                type="button"
                onClick={fetchHistory}
                disabled={loading}
                className="btn-secondary text-xs sm:text-sm"
              >
                <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            </div>
          </div>
        </motion.div>

        {confirmClearAll && (
          <div
            role="alertdialog"
            className="glass-card p-5 mb-6 border border-red-400/50 bg-red-950/70 flex flex-wrap items-center justify-between gap-4"
          >
            <div>
              <h2 className="font-bold text-white text-sm sm:text-base">
                Delete all {historyData.total_saved} history records?
              </h2>
              <p className="text-xs text-red-200">
                This removes all saved analysis history records permanently. Existing report snapshots
                in My Reports remain untouched.
              </p>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setConfirmClearAll(false)}
                className="btn-secondary py-2 px-4 text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDeleteAll}
                disabled={clearingAll}
                data-testid="confirm-delete-all-history-btn"
                className="btn py-2 px-4 text-xs bg-red-600 hover:bg-red-500 text-white"
              >
                {clearingAll ? 'Deleting...' : 'Confirm Delete All'}
              </button>
            </div>
          </div>
        )}

        {errorMessage && (
          <div
            role="alert"
            className="glass-card p-4 mb-6 border-red-400/40 bg-red-950/70 flex items-center gap-3 text-sm text-red-200"
          >
            <AlertTriangle className="h-5 w-5 text-red-400 flex-shrink-0" />
            <span>{errorMessage}</span>
          </div>
        )}

        {noticeMessage && (
          <div className="glass-card p-3.5 mb-6 border-brand-400/40 text-xs sm:text-sm text-white flex items-center justify-between gap-3">
            <span>{noticeMessage}</span>
            <button type="button" onClick={() => setNoticeMessage('')} className="text-white/60 hover:text-white">
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Real DB Summary Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
          <div className="glass-card p-5">
            <div className="text-xs text-white/70 mb-1">Total Saved Analyses</div>
            <div className="text-3xl font-black text-white">{historyData.total_saved}</div>
          </div>
          <div className="glass-card p-5">
            <div className="text-xs text-white/70 mb-1">Likely Genuine</div>
            <div className="text-3xl font-black text-brand-300">{historyData.genuine_count}</div>
          </div>
          <div className="glass-card p-5">
            <div className="text-xs text-white/70 mb-1">Suspected AI</div>
            <div className="text-3xl font-black text-red-300">{historyData.spoof_flagged_count}</div>
          </div>
          <div className="glass-card p-5">
            <div className="text-xs text-white/70 mb-1">Audio Comparison (incl. Combined)</div>
            <div className="text-3xl font-black text-white">
              {historyData.audio_comparison_total_count}
            </div>
          </div>
        </div>

        {/* Category Tabs */}
        <div className="flex flex-wrap gap-2 mb-4" role="tablist" aria-label="Analysis categories">
          {categoryTabs.map((tab) => {
            const active = categoryTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`history-tab-${tab.id}`}
                onClick={() => {
                  setCategoryTab(tab.id);
                  setPageOffset(0);
                  setPendingDeleteId(null);
                }}
                className={`min-h-[42px] px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold border transition flex items-center gap-2 ${
                  active
                    ? 'bg-brand-500 text-white border-brand-400 shadow-glow'
                    : 'bg-black/30 text-white/80 border-white/15 hover:bg-white/10'
                }`}
              >
                <span>{tab.label}</span>
                <span className="px-2 py-0.5 rounded-full text-[11px] bg-black/30">
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Search + Result + Date + Sort Filter Bar */}
        <div className="glass-card p-4 sm:p-5 mb-6 space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
            <div className="relative md:col-span-5">
              <Search className="h-4 w-4 text-white/60 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={searchTerm}
                onChange={(e) => {
                  setSearchTerm(e.target.value);
                  setPageOffset(0);
                }}
                placeholder="Search title, audio filename, or result..."
                className="input-field pl-10"
                aria-label="Search saved analysis history"
              />
            </div>

            <select
              value={resultFilter}
              onChange={(e) => {
                setResultFilter(e.target.value);
                setPageOffset(0);
              }}
              aria-label="Filter by result"
              className="input-field md:col-span-3"
            >
              <option value="" className="bg-neutral-900">All Results</option>
              <option value="genuine" className="bg-neutral-900">Likely Genuine</option>
              <option value="spoof" className="bg-neutral-900">Suspected AI</option>
              <option value="inconclusive" className="bg-neutral-900">Inconclusive</option>
              <option value="same_speaker" className="bg-neutral-900">Same Speaker</option>
              <option value="different_speaker" className="bg-neutral-900">Different Speaker</option>
            </select>

            <select
              value={datePreset}
              onChange={(e) => {
                setDatePreset(e.target.value);
                setPageOffset(0);
              }}
              aria-label="Filter by timeframe"
              className="input-field md:col-span-2"
            >
              <option value="all" className="bg-neutral-900">All Time</option>
              <option value="today" className="bg-neutral-900">Today</option>
              <option value="7d" className="bg-neutral-900">Last 7 Days</option>
              <option value="30d" className="bg-neutral-900">Last 30 Days</option>
              <option value="custom" className="bg-neutral-900">Custom Range</option>
            </select>

            <select
              value={sortOrder}
              onChange={(e) => {
                setSortOrder(e.target.value);
                setPageOffset(0);
              }}
              aria-label="Sort order"
              className="input-field md:col-span-2"
            >
              <option value="newest" className="bg-neutral-900">Newest First</option>
              <option value="oldest" className="bg-neutral-900">Oldest First</option>
            </select>
          </div>

          {datePreset === 'custom' && (
            <div className="flex flex-wrap items-center gap-3 pt-1 text-xs">
              <label className="flex items-center gap-2 text-white/80">
                From:
                <input
                  type="date"
                  value={customFrom}
                  onChange={(e) => {
                    setCustomFrom(e.target.value);
                    setPageOffset(0);
                  }}
                  className="input-field py-1.5 px-2.5 w-auto"
                />
              </label>
              <label className="flex items-center gap-2 text-white/80">
                To:
                <input
                  type="date"
                  value={customTo}
                  onChange={(e) => {
                    setCustomTo(e.target.value);
                    setPageOffset(0);
                  }}
                  className="input-field py-1.5 px-2.5 w-auto"
                />
              </label>
            </div>
          )}
        </div>

        {/* Content */}
        {loading ? (
          <div className="glass-card p-12 text-center">
            <div className="h-10 w-10 mx-auto mb-3 rounded-full border-4 border-white/20 border-t-brand-400 animate-spin" />
            <p className="text-sm text-white/75">Loading saved records from Supabase...</p>
          </div>
        ) : historyData.items.length === 0 ? (
          <div className="glass-card p-10 sm:p-12 text-center border-dashed">
            <Clock className="h-12 w-12 text-brand-300 mx-auto mb-4" />
            <h2 className="text-xl font-bold text-white mb-2">No Saved Analyses Found</h2>
            <p className="text-sm text-white/75 max-w-md mx-auto mb-6">
              {historyData.total_saved === 0
                ? 'Run an analysis in Quick Voice Analysis or Audio Comparison and it will automatically save here.'
                : 'No saved records match your current category, search, or date filter.'}
            </p>
            <div className="flex flex-wrap justify-center gap-3">
              <Link to="/quick-analysis" className="btn-primary text-sm">
                <Shield className="h-4 w-4" /> Quick Voice Analysis
              </Link>
              <Link to="/audio-comparison" className="btn-secondary text-sm">
                <Layers className="h-4 w-4" /> Audio Comparison
              </Link>
            </div>
          </div>
        ) : (
          <>
            <div className="space-y-3">
              {historyData.items.map((row) => {
                const fileDesc = extractPrimaryFilename(row);
                const titleText = row.title || fileDesc;
                const isRenaming = renamingId === row.id;

                return (
                  <div key={row.id} className="glass-card p-4 sm:p-5 space-y-3">
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                      <div className="space-y-1 min-w-0 flex-1">
                        {isRenaming ? (
                          <div className="flex flex-wrap items-center gap-2">
                            <input
                              type="text"
                              value={renameDraft}
                              onChange={(e) => setRenameDraft(e.target.value)}
                              maxLength={180}
                              className="input-field py-1.5 text-sm flex-1 min-w-[180px]"
                            />
                            <button
                              type="button"
                              onClick={() => handleRenameSubmit(row.id)}
                              className="px-3 py-1.5 rounded-lg bg-brand-500 text-white text-xs font-semibold flex items-center gap-1"
                            >
                              <Check className="h-3.5 w-3.5" /> Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setRenamingId(null)}
                              className="px-3 py-1.5 rounded-lg bg-white/10 text-white text-xs flex items-center gap-1"
                            >
                              <X className="h-3.5 w-3.5" /> Cancel
                            </button>
                          </div>
                        ) : (
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="font-bold text-white text-base truncate">{titleText}</h3>
                            <span className="px-2 py-0.5 rounded-full bg-white/[0.08] border border-white/15 text-[11px] text-white/80">
                              {formatCategoryBadge(row)}
                            </span>
                            {row.has_report && (
                              <span className="px-2 py-0.5 rounded-full bg-brand-500/20 border border-brand-400/35 text-[11px] text-brand-200 inline-flex items-center gap-1">
                                <FileText className="h-3 w-3" /> Report Saved
                              </span>
                            )}
                          </div>
                        )}

                        <div className="text-xs text-white/65 flex flex-wrap items-center gap-x-3 gap-y-1">
                          <span className="truncate max-w-sm">Audio: {fileDesc}</span>
                          <span>&middot;</span>
                          <span className="font-mono">{formatRawScoreSummary(row)}</span>
                          <span>&middot;</span>
                          <span>{row.created_at ? new Date(row.created_at).toLocaleString() : 'N/A'}</span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs font-semibold ${renderBadgeTone(
                            row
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
                      </div>
                    </div>

                    {/* Actions Row */}
                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-white/10">
                      <button
                        type="button"
                        onClick={() => navigate(`/results/${row.id}`)}
                        className="min-h-[34px] px-3 py-1.5 rounded-lg border border-white/20 text-xs font-semibold text-white hover:bg-white/10 flex items-center gap-1"
                      >
                        <Eye className="h-3.5 w-3.5" /> View Details
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRenamingId(row.id);
                          setRenameDraft(titleText);
                        }}
                        className="min-h-[34px] px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold text-white flex items-center gap-1"
                      >
                        <Edit2 className="h-3.5 w-3.5" /> Rename
                      </button>
                      <button
                        type="button"
                        onClick={() => handleReanalyze(row)}
                        className="min-h-[34px] px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold text-white flex items-center gap-1"
                      >
                        <RefreshCw className="h-3.5 w-3.5" /> Re-analyze
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDownloadPdf(row)}
                        className="min-h-[34px] px-3 py-1.5 rounded-lg bg-brand-500/25 border border-brand-400/40 text-xs font-semibold text-white hover:bg-brand-500/40 flex items-center gap-1"
                      >
                        <Download className="h-3.5 w-3.5" /> Download Report
                      </button>

                      <div className="ml-auto">
                        {pendingDeleteId === row.id ? (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleConfirmDelete(row.id)}
                              disabled={deletingId === row.id}
                              className="min-h-[34px] px-3 py-1 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-semibold text-white disabled:opacity-50"
                            >
                              {deletingId === row.id ? 'Deleting...' : 'Confirm Delete'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setPendingDeleteId(null)}
                              className="min-h-[34px] px-2.5 py-1 rounded-lg border border-white/20 text-xs text-white/80 hover:bg-white/10"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setPendingDeleteId(row.id)}
                            className="min-h-[34px] px-3 py-1.5 rounded-lg border border-red-400/35 bg-red-500/15 text-xs font-semibold text-red-200 hover:bg-red-500/25 flex items-center gap-1"
                          >
                            <Trash2 className="h-3.5 w-3.5" /> Delete
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {historyData.total_matching > PAGE_SIZE && (
              <div className="mt-6 flex flex-wrap items-center justify-between gap-4 glass-card p-4">
                <div className="text-xs text-white/75">
                  Showing {pageOffset + 1}–{Math.min(pageOffset + PAGE_SIZE, historyData.total_matching)} of{' '}
                  {historyData.total_matching} matching records
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={pageOffset === 0 || loading}
                    onClick={() => setPageOffset((prev) => Math.max(0, prev - PAGE_SIZE))}
                    className="btn-secondary py-2 px-4 text-xs disabled:opacity-40"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={pageOffset + PAGE_SIZE >= historyData.total_matching || loading}
                    onClick={() => setPageOffset((prev) => prev + PAGE_SIZE)}
                    className="btn-secondary py-2 px-4 text-xs disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}
