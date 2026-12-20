import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import {
  ArrowRight,
  Check,
  ChevronDown,
  Clock,
  Download,
  Share2,
  Edit2,
  Eye,
  FileSpreadsheet,
  FileText,
  Layers,
  MoreHorizontal,
  RefreshCw,
  Search,
  Shield,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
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
import ListeningRoomHeader from '../components/ListeningRoomHeader';
import ListeningErrorState from '../components/ListeningErrorState';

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

function formatCategoryLabel(record) {
  const cat = record?.analysis_category || '';
  if (cat === 'combined_analysis' || record?.analysis_type === 'combined') {
    return 'Combined Analysis';
  }
  if (cat === 'audio_comparison' || record?.analysis_type === 'speaker_verification') {
    return 'Audio Comparison';
  }
  return 'Quick Analysis';
}

function formatResultMeta(record) {
  const res = String(record?.analysis_result || 'unknown').toLowerCase();
  if (res === 'genuine' || res === 'bonafide') return { label: 'Likely genuine', cls: 'vg-pill-genuine' };
  if (res === 'spoof' || res === 'suspected_synthetic_audio' || res === 'spoof_detected') {
    return { label: 'Suspected AI', cls: 'vg-pill-spoof' };
  }
  if (res === 'same_speaker') return { label: 'Same speaker', cls: 'vg-pill-genuine' };
  if (res === 'different_speaker' || res === 'speaker_mismatch' || res === 'genuine_different') {
    return { label: 'Different speakers', cls: 'vg-pill-warn' };
  }
  if (res === 'low_apparent_risk' || res === 'genuine_match') {
    return { label: 'Likely genuine · Match', cls: 'vg-pill-genuine' };
  }
  if (res === 'possible_voice_cloning') {
    return { label: 'Possible cloning', cls: 'vg-pill-spoof' };
  }
  if (res === 'unreliable_reference' || res === 'untrusted_reference' || res === 'inconclusive_quality' || res.includes('inconclusive')) {
    return { label: 'Inconclusive', cls: 'vg-pill-warn' };
  }
  return { label: record?.analysis_result ? String(record.analysis_result).replace(/_/g, ' ') : 'Unknown', cls: 'vg-pill-neutral' };
}

function formatDurationClock(record) {
  const meta = record?.audio_metadata || {};
  const sec =
    meta.duration_sec ??
    meta.duration_seconds ??
    meta.audio2?.total_duration_sec ??
    meta.audio2?.duration_sec ??
    meta.audio1?.total_duration_sec ??
    meta.audio1?.duration_sec ??
    null;
  if (sec == null || !Number.isFinite(Number(sec))) return 'N/A';
  const total = Math.max(0, Math.round(Number(sec)));
  const mm = String(Math.floor(total / 60)).padStart(2, '0');
  const ss = String(total % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

function formatScanModeLabel(record) {
  const mode = record?.audio_metadata?.analysis_mode || record?.detailed_result?.analysis_mode;
  if (mode === 'full_recording') return 'Full Recording';
  if (mode === 'first_window') return 'Quick Scan';
  return formatCategoryLabel(record);
}

function formatRawScoreSummary(record) {
  const s = record?.raw_scores || {};
  const bonafide = s.raw_score ?? s.bonafide_logit;
  if (bonafide != null && s.spoof_logit != null) {
    return `Bonafide ${Number(bonafide).toFixed(2)} / Spoof ${Number(s.spoof_logit).toFixed(2)}`;
  }
  const cos = s.cosine_similarity ?? s.similarity_score;
  if (cos != null) {
    return `Cosine ${Number(cos).toFixed(3)}`;
  }
  if (record?.processing_time_ms != null) {
    return `${Number(record.processing_time_ms).toFixed(0)} ms`;
  }
  return '';
}

function getDateGroupLabel(iso) {
  if (!iso) return 'Earlier';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return 'Earlier';
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startDt = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate()).getTime();
  if (startDt === startToday) return 'Today';
  if (startDt === startToday - 86400000) return 'Yesterday';
  return dt.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
}

function DocWaveBadge({ color }) {
  return (
    <span
      className="h-8 w-7 rounded-md border flex items-center justify-center flex-shrink-0"
      style={{ borderColor: color, color }}
      aria-hidden="true"
    >
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
        <path d="M2 8h2l1.6-4 2.2 8 2-6 1.5 2H14" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  );
}

function resolveDateRangeIso(preset, customFrom, customTo) {
  const now = new Date();
  if (preset === 'today') {
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    return { dateFrom: start.toISOString(), dateTo: now.toISOString() };
  }
  if (preset === '7d') {
    return { dateFrom: new Date(now.getTime() - 7 * 86400000).toISOString(), dateTo: now.toISOString() };
  }
  if (preset === '30d') {
    return { dateFrom: new Date(now.getTime() - 30 * 86400000).toISOString(), dateTo: now.toISOString() };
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
  const { isDark, isAuthenticatedTheme } = useTheme();
  const displayUsername = resolveDisplayUsername(user, profile, session);

  const accentColor = isAuthenticatedTheme
    ? isDark ? '#ffb231' : '#974600'
    : isDark ? '#85f7be' : '#056644';

  const [historyData, setHistoryData] = useState(null);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [autoSaveReports, setAutoSaveReports] = useState(true);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState('');
  const [noticeMessage, setNoticeMessage] = useState('');

  const PAGE_SIZE = 12;
  const [categoryTab, setCategoryTab] = useState('all');
  const [resultFilter, setResultFilter] = useState('');
  const [datePreset, setDatePreset] = useState('all');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [sortOrder, setSortOrder] = useState('newest');
  const [searchTerm, setSearchTerm] = useState('');
  const [pageOffset, setPageOffset] = useState(0);

  const [selectedId, setSelectedId] = useState(null);
  const [menuOpenId, setMenuOpenId] = useState(null);
  const menuContainerRef = useRef(null);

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

  useEffect(() => {
    if (!menuOpenId) return undefined;
    const onDocClick = (e) => {
      if (menuContainerRef.current && !menuContainerRef.current.contains(e.target)) {
        setMenuOpenId(null);
      }
    };
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setMenuOpenId(null);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpenId]);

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
      setHasLoaded(true);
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

  const groupedRows = useMemo(() => {
    const items = historyData?.items || [];
    const groups = [];
    const map = new Map();
    items.forEach((row) => {
      const label = getDateGroupLabel(row.created_at);
      if (!map.has(label)) {
        const entry = { label, rows: [] };
        map.set(label, entry);
        groups.push(entry);
      }
      map.get(label).rows.push(row);
    });
    return groups;
  }, [historyData?.items]);

  const clearFilters = () => {
    setCategoryTab('all');
    setResultFilter('');
    setDatePreset('all');
    setCustomFrom('');
    setCustomTo('');
    setSearchTerm('');
    setPageOffset(0);
  };

  const hasActiveFilter =
    categoryTab !== 'all' || Boolean(resultFilter) || datePreset !== 'all' || Boolean(searchTerm.trim());

  const handleRenameSubmit = async (recordId) => {
    const clean = renameDraft.trim();
    if (!clean || !accessToken) return;
    try {
      const updated = await renameHistoryRecord(accessToken, recordId, clean);
      setHistoryData((prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.map((r) => (r.id === recordId ? updated : r)),
            }
          : prev
      );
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
      setMenuOpenId(null);
      if (selectedId === recordId) setSelectedId(null);
      if (historyData?.items?.length === 1 && pageOffset > 0) {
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
      setSelectedId(null);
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

  const handleDownloadPdf = async (row, mode = 'download') => {
    setMenuOpenId(null);
    const input = buildHistoryPdfReportInput(row, { isAuthenticated: true });
    const { reportId, action } = await downloadVoiceGuardPdf(input, {
      isAuthenticated: true,
      userName: displayUsername,
      mode: mode === 'share' ? 'share' : 'download',
    });
    if (action !== 'download') return;
    if (autoSaveReports && accessToken) {
      const cat =
        row.analysis_category ||
        (row.analysis_type === 'combined'
          ? 'combined_analysis'
          : row.analysis_type === 'speaker_verification'
          ? 'audio_comparison'
          : 'quick_analysis');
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
    setMenuOpenId(null);
    const isComparison =
      row.analysis_category === 'audio_comparison' ||
      row.analysis_category === 'combined_analysis' ||
      row.analysis_type === 'speaker_verification' ||
      row.analysis_type === 'combined';
    navigate(isComparison ? '/audio-comparison' : '/quick-analysis', {
      state: { reanalyzeRecord: row },
    });
  };

  const categoryTabs = historyData
    ? [
        { id: 'all', label: 'All', count: historyData.total_saved },
        { id: 'quick_analysis', label: 'Quick Analysis', count: historyData.quick_analysis_count },
        { id: 'audio_comparison_all', label: 'Audio Comparison', count: historyData.audio_comparison_total_count },
        { id: 'combined_analysis', label: 'Combined', count: historyData.combined_count },
      ]
    : [];

  const headerActions = (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={handleExportCsv}
        disabled={exportingCsv || !hasLoaded || !historyData?.total_saved}
        data-testid="export-csv-btn"
        className="btn-secondary text-xs sm:text-sm py-2 px-4 min-h-[40px]"
      >
        <FileSpreadsheet className="h-4 w-4" />
        {exportingCsv ? 'Exporting...' : 'Export CSV'}
      </button>
      <button
        type="button"
        onClick={fetchHistory}
        disabled={loading}
        aria-label="Refresh history"
        className="btn-secondary py-2 px-3 min-h-[40px]"
      >
        <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
      </button>
      {hasLoaded && historyData?.total_saved > 0 && (
        <button
          type="button"
          onClick={() => setConfirmClearAll(true)}
          data-testid="delete-all-history-btn"
          aria-label="Delete all history"
          className="btn-ghost py-2 px-3 min-h-[40px] text-xs text-red-400 hover:bg-red-500/10"
        >
          <Trash2 className="h-4 w-4" />
          <span className="hidden sm:inline">Delete all</span>
        </button>
      )}
    </div>
  );

  return (
    <div className="vg-page-bg pt-20 pb-20">
      <main className="page-shell relative z-10 max-w-[1200px] mx-auto space-y-5">
        <ListeningRoomHeader lead="Analysis" accent="history" actions={headerActions} />

        {confirmClearAll && historyData && (
          <div
            role="alertdialog"
            className="rounded-xl p-4 sm:p-5 border border-red-400/45 bg-red-500/[0.08] flex flex-wrap items-center justify-between gap-4"
          >
            <div>
              <h2 className="font-semibold text-[var(--vg-fg)] text-sm sm:text-base">
                Delete all {historyData.total_saved} history records?
              </h2>
              <p className="text-xs text-[var(--vg-sub)] mt-0.5">
                Saved snapshots inside My Reports remain untouched.
              </p>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setConfirmClearAll(false)}
                className="btn-secondary py-2 px-4 min-h-[38px] text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDeleteAll}
                disabled={clearingAll}
                data-testid="confirm-delete-all-history-btn"
                className="btn py-2 px-4 min-h-[38px] text-xs bg-red-600 hover:bg-red-500 text-white"
              >
                {clearingAll ? 'Deleting...' : 'Confirm delete'}
              </button>
            </div>
          </div>
        )}

        {noticeMessage && (
          <div className="rounded-xl border border-[var(--vg-line)] bg-[var(--vg-subtle-bg)] px-4 py-3 text-xs sm:text-sm text-[var(--vg-fg)] flex items-center justify-between gap-3">
            <span>{noticeMessage}</span>
            <button type="button" onClick={() => setNoticeMessage('')} aria-label="Dismiss notice" className="text-[var(--vg-muted)] hover:text-[var(--vg-fg)]">
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Distinct error state: never show fake 0 tabs or empty-state cards on initial fetch error */}
        {errorMessage && (
          <ListeningErrorState
            title="Could not load analysis history"
            message={errorMessage}
            onRetry={fetchHistory}
            retrying={loading}
            compact={hasLoaded}
          />
        )}

        {/* Filter bar + underline category tabs shown when loaded */}
        {hasLoaded && historyData && (
          <>
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
                <div className="relative md:col-span-5">
                  <Search className="h-4 w-4 text-[var(--vg-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={searchTerm}
                    onChange={(e) => {
                      setSearchTerm(e.target.value);
                      setPageOffset(0);
                    }}
                    placeholder="Search recordings"
                    className="input-field pl-10 py-2 min-h-[40px]"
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
                  className="vg-lr-select md:col-span-3"
                >
                  <option value="">All Results</option>
                  <option value="genuine">Likely genuine</option>
                  <option value="spoof">Suspected AI</option>
                  <option value="inconclusive">Inconclusive</option>
                  <option value="same_speaker">Same speaker</option>
                  <option value="different_speaker">Different speakers</option>
                </select>
                <select
                  value={datePreset}
                  onChange={(e) => {
                    setDatePreset(e.target.value);
                    setPageOffset(0);
                  }}
                  aria-label="Filter by timeframe"
                  className="vg-lr-select md:col-span-2"
                >
                  <option value="all">All Dates</option>
                  <option value="today">Today</option>
                  <option value="7d">Last 7 days</option>
                  <option value="30d">Last 30 days</option>
                  <option value="custom">Custom range</option>
                </select>
                <select
                  value={sortOrder}
                  onChange={(e) => {
                    setSortOrder(e.target.value);
                    setPageOffset(0);
                  }}
                  aria-label="Sort order"
                  className="vg-lr-select md:col-span-2"
                >
                  <option value="newest">Newest first</option>
                  <option value="oldest">Oldest first</option>
                </select>
              </div>

              {datePreset === 'custom' && (
                <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--vg-sub)]">
                  <label className="flex items-center gap-2">
                    From
                    <input
                      type="date"
                      value={customFrom}
                      onChange={(e) => {
                        setCustomFrom(e.target.value);
                        setPageOffset(0);
                      }}
                      className="vg-lr-select py-1.5"
                    />
                  </label>
                  <label className="flex items-center gap-2">
                    To
                    <input
                      type="date"
                      value={customTo}
                      onChange={(e) => {
                        setCustomTo(e.target.value);
                        setPageOffset(0);
                      }}
                      className="vg-lr-select py-1.5"
                    />
                  </label>
                </div>
              )}

              {/* Underline category tabs matching analysis_history.png */}
              <div className="vg-lr-tabs" role="tablist" aria-label="Analysis categories">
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
                        setMenuOpenId(null);
                      }}
                      className={`vg-lr-tab ${active ? 'vg-lr-tab--active' : ''}`}
                    >
                      {tab.label} ({tab.count})
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Grouped Ledger */}
            {loading ? (
              <div className="py-16 text-center">
                <div
                  className="h-8 w-8 mx-auto mb-3 rounded-full border-2 border-[var(--vg-line)] animate-spin"
                  style={{ borderTopColor: accentColor }}
                />
                <p className="text-sm text-[var(--vg-sub)]">Updating history...</p>
              </div>
            ) : historyData.items.length === 0 ? (
              <div className="py-16 text-center border-b border-[var(--vg-line-soft)]">
                <Clock className="h-10 w-10 mx-auto mb-3 opacity-75" style={{ color: accentColor }} />
                <h2 className="font-display text-xl font-bold text-[var(--vg-fg)] mb-2">
                  {historyData.total_saved === 0 ? 'No analyses saved yet' : 'No matching records'}
                </h2>
                <p className="text-sm text-[var(--vg-sub)] max-w-md mx-auto mb-6">
                  {historyData.total_saved === 0
                    ? 'Run Quick Voice Analysis or Audio Comparison to build your private history ledger.'
                    : 'Adjust your category, search, or date filters to view saved analyses.'}
                </p>
                <div className="flex flex-wrap justify-center gap-3">
                  {hasActiveFilter ? (
                    <button type="button" onClick={clearFilters} className="btn-secondary text-sm">
                      Clear filters
                    </button>
                  ) : (
                    <>
                      <Link to="/quick-analysis" className="btn-primary text-sm">
                        <Shield className="h-4 w-4" /> Quick Analysis
                      </Link>
                      <Link to="/audio-comparison" className="btn-secondary text-sm">
                        <Layers className="h-4 w-4" /> Audio Comparison
                      </Link>
                    </>
                  )}
                </div>
              </div>
            ) : (
              <div className="space-y-7" ref={menuContainerRef}>
                {groupedRows.map((group) => (
                  <section key={group.label} aria-label={group.label} className="space-y-1">
                    <h2 className="font-display text-base font-bold text-[var(--vg-fg)] pb-2 border-b border-[var(--vg-line-soft)]">
                      {group.label}
                    </h2>

                    <div className="divide-y divide-[var(--vg-line-soft)]">
                      {group.rows.map((row) => {
                        const fileDesc = extractPrimaryFilename(row);
                        const titleText = row.title || fileDesc;
                        const isSelected = selectedId === row.id;
                        const isRenaming = renamingId === row.id;
                        const isMenuOpen = menuOpenId === row.id;
                        const resultMeta = formatResultMeta(row);
                        const timeText = row.created_at
                          ? new Date(row.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                          : '—';
                        const rawSummary = formatRawScoreSummary(row);

                        return (
                          <div
                            key={row.id} data-vg-reveal=""
                            className={`transition-colors ${
                              isSelected ? 'vg-lr-row-selected my-2 px-3 sm:px-4' : 'px-1 sm:px-2 hover:bg-[var(--vg-subtle-bg)]'
                            }`}
                          >
                            <div className="flex items-center gap-2.5 sm:gap-4 py-3.5 min-w-0">
                              <button
                                type="button"
                                onClick={() => setSelectedId((curr) => (curr === row.id ? null : row.id))}
                                aria-expanded={isSelected}
                                aria-label={isSelected ? `Collapse ${titleText}` : `Expand ${titleText}`}
                                className="p-1 text-[var(--vg-muted)] hover:text-[var(--vg-fg)] flex-shrink-0"
                              >
                                <ChevronDown className={`h-4 w-4 transition-transform ${isSelected ? 'rotate-0' : '-rotate-90'}`} />
                              </button>

                              <DocWaveBadge color={accentColor} />

                              {isRenaming ? (
                                <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
                                  <input
                                    type="text"
                                    value={renameDraft}
                                    onChange={(e) => setRenameDraft(e.target.value)}
                                    maxLength={180}
                                    autoFocus
                                    className="input-field py-1.5 min-h-[36px] text-sm flex-1 min-w-[160px]"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => handleRenameSubmit(row.id)}
                                    className="btn-primary py-1.5 px-3 min-h-[34px] text-xs"
                                  >
                                    <Check className="h-3.5 w-3.5" /> Save
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setRenamingId(null)}
                                    className="btn-secondary py-1.5 px-3 min-h-[34px] text-xs"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setSelectedId((curr) => (curr === row.id ? null : row.id))}
                                  className="flex-1 min-w-0 grid grid-cols-1 md:grid-cols-[minmax(0,1.4fr)_minmax(130px,0.8fr)_minmax(120px,auto)_72px] items-center gap-1.5 md:gap-4 text-left"
                                >
                                  <div className="min-w-0 flex items-center gap-2">
                                    <span className="font-semibold text-sm sm:text-[15px] text-[var(--vg-fg)] truncate">
                                      {titleText}
                                    </span>
                                    {row.has_report && (
                                      <FileText className="h-3.5 w-3.5 flex-shrink-0 opacity-80" style={{ color: accentColor }} aria-label="Report saved" />
                                    )}
                                  </div>
                                  <span className="text-xs sm:text-sm text-[var(--vg-sub)] truncate">
                                    {formatCategoryLabel(row)}
                                  </span>
                                  <div className="md:border-l md:border-[var(--vg-line-soft)] md:pl-4">
                                    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium whitespace-nowrap ${resultMeta.cls}`}>
                                      {resultMeta.label}
                                    </span>
                                  </div>
                                  <span className="text-xs text-[var(--vg-muted)] tabular-nums md:text-right whitespace-nowrap">
                                    {timeText}
                                  </span>
                                </button>
                              )}

                              {/* Overflow action menu */}
                              <div className="relative flex-shrink-0">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setPendingDeleteId(null);
                                    setMenuOpenId((curr) => (curr === row.id ? null : row.id));
                                  }}
                                  aria-label={`Actions for ${titleText}`}
                                  aria-expanded={isMenuOpen}
                                  className="p-2 rounded-lg text-[var(--vg-sub)] hover:text-[var(--vg-fg)] hover:bg-[var(--vg-subtle-bg)] transition"
                                >
                                  <MoreHorizontal className="h-4 w-4" />
                                </button>

                                {isMenuOpen && (
                                  <div
                                    role="menu"
                                    className="absolute right-0 top-full mt-1.5 z-30 w-48 rounded-xl border border-[var(--vg-line)] bg-[var(--vg-bg)] shadow-xl py-1.5 text-xs sm:text-sm"
                                  >
                                    <button
                                      type="button"
                                      role="menuitem"
                                      onClick={() => {
                                        setMenuOpenId(null);
                                        navigate(`/results/${row.id}`);
                                      }}
                                      className="w-full px-3.5 py-2 text-left text-[var(--vg-fg)] hover:bg-[var(--vg-subtle-bg)] flex items-center gap-2.5"
                                    >
                                      <Eye className="h-3.5 w-3.5" /> View result
                                    </button>
                                    <button
                                      type="button"
                                      role="menuitem"
                                      onClick={() => {
                                        setMenuOpenId(null);
                                        setRenamingId(row.id);
                                        setRenameDraft(titleText);
                                      }}
                                      className="w-full px-3.5 py-2 text-left text-[var(--vg-fg)] hover:bg-[var(--vg-subtle-bg)] flex items-center gap-2.5"
                                    >
                                      <Edit2 className="h-3.5 w-3.5" /> Rename
                                    </button>
                                    <button
                                      type="button"
                                      role="menuitem"
                                      onClick={() => handleReanalyze(row)}
                                      className="w-full px-3.5 py-2 text-left text-[var(--vg-fg)] hover:bg-[var(--vg-subtle-bg)] flex items-center gap-2.5"
                                    >
                                      <RefreshCw className="h-3.5 w-3.5" /> Re-analyze
                                    </button>
                                    <button
                                      type="button"
                                      role="menuitem"
                                      onClick={() => handleDownloadPdf(row)}
                                      className="w-full px-3.5 py-2 text-left text-[var(--vg-fg)] hover:bg-[var(--vg-subtle-bg)] flex items-center gap-2.5"
                                    >
                                      <Download className="h-3.5 w-3.5" /> Download PDF
                                    </button>
                                    <button
                                      type="button"
                                      role="menuitem"
                                      onClick={() => handleDownloadPdf(row, 'share')}
                                      className="w-full px-3.5 py-2 text-left text-[var(--vg-fg)] hover:bg-[var(--vg-subtle-bg)] flex items-center gap-2.5"
                                    >
                                      <Share2 className="h-3.5 w-3.5" /> Share PDF
                                    </button>
                                    <div className="my-1 border-t border-[var(--vg-line-soft)]" />
                                    {pendingDeleteId === row.id ? (
                                      <div className="px-3 py-1.5 flex items-center gap-1.5">
                                        <button
                                          type="button"
                                          onClick={() => handleConfirmDelete(row.id)}
                                          disabled={deletingId === row.id}
                                          className="flex-1 py-1.5 rounded-lg bg-red-600 text-white text-xs font-semibold hover:bg-red-500 disabled:opacity-50"
                                        >
                                          {deletingId === row.id ? '...' : 'Delete'}
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setPendingDeleteId(null)}
                                          className="px-2 py-1.5 rounded-lg border border-[var(--vg-line)] text-xs text-[var(--vg-sub)]"
                                        >
                                          Cancel
                                        </button>
                                      </div>
                                    ) : (
                                      <button
                                        type="button"
                                        role="menuitem"
                                        onClick={() => setPendingDeleteId(row.id)}
                                        className="w-full px-3.5 py-2 text-left text-red-400 hover:bg-red-500/10 flex items-center gap-2.5"
                                      >
                                        <Trash2 className="h-3.5 w-3.5" /> Delete
                                      </button>
                                    )}
                                  </div>
                                )}
                              </div>
                            </div>

                            {isSelected && (
                              <div className="pb-3.5 pt-2.5 border-t border-[var(--vg-line-soft)] flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm">
                                <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[var(--vg-sub)] pl-7 sm:pl-14">
                                  <span>
                                    Duration: <strong className="text-[var(--vg-fg)] tabular-nums">{formatDurationClock(row)}</strong>
                                  </span>
                                  <span className="hidden sm:inline text-[var(--vg-line)]">|</span>
                                  <span>
                                    Scan mode: <strong className="text-[var(--vg-fg)]">{formatScanModeLabel(row)}</strong>
                                  </span>
                                  {rawSummary && (
                                    <>
                                      <span className="hidden sm:inline text-[var(--vg-line)]">|</span>
                                      <span className="font-mono text-xs text-[var(--vg-muted)]">{rawSummary}</span>
                                    </>
                                  )}
                                </div>
                                <Link
                                  to={`/results/${row.id}`}
                                  className="inline-flex items-center gap-1.5 font-semibold hover:opacity-80 transition pl-7 sm:pl-0"
                                  style={{ color: accentColor }}
                                >
                                  View result <ArrowRight className="h-3.5 w-3.5" />
                                </Link>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </section>
                ))}

                {historyData.total_matching > PAGE_SIZE && (
                  <div className="pt-4 border-t border-[var(--vg-line-soft)] flex flex-wrap items-center justify-between gap-4 text-xs text-[var(--vg-sub)]">
                    <span>
                      Showing {pageOffset + 1}–{Math.min(pageOffset + PAGE_SIZE, historyData.total_matching)} of{' '}
                      {historyData.total_matching} matching records
                    </span>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={pageOffset === 0 || loading}
                        onClick={() => setPageOffset((prev) => Math.max(0, prev - PAGE_SIZE))}
                        className="btn-secondary py-2 px-4 min-h-[36px] text-xs disabled:opacity-40"
                      >
                        Previous
                      </button>
                      <button
                        type="button"
                        disabled={pageOffset + PAGE_SIZE >= historyData.total_matching || loading}
                        onClick={() => setPageOffset((prev) => prev + PAGE_SIZE)}
                        className="btn-secondary py-2 px-4 min-h-[36px] text-xs disabled:opacity-40"
                      >
                        Next
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </>
        )}

        {/* Initial loading spinner before first response */}
        {!hasLoaded && loading && !errorMessage && (
          <div className="py-20 text-center" data-testid="history-loading">
            <div
              className="h-9 w-9 mx-auto mb-3 rounded-full border-2 border-[var(--vg-line)] animate-spin"
              style={{ borderTopColor: accentColor }}
            />
            <p className="text-sm text-[var(--vg-sub)]">Loading your saved analyses...</p>
          </div>
        )}

        {!hasLoaded && !loading && !errorMessage && (
          <div className="py-16 text-center border-b border-[var(--vg-line-soft)]">
            <p className="text-sm text-[var(--vg-sub)] mb-4">Sign in to view your saved analysis history.</p>
            <Link to="/login" className="btn-primary text-sm">Sign in</Link>
          </div>
        )}
      </main>
    </div>
  );
}
