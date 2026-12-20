import { useState, useEffect, useCallback, useMemo } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Download,
  Edit2,
  ExternalLink,
  FileText,
  HelpCircle,
  RefreshCw,
  Search,
  Share2,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import {
  deleteAllReports,
  deleteReport,
  listReports,
  recordReportDownload,
  updateReport,
} from '../services/workspaceApi';
import {
  exportSavedReportPdf,
  resolveImagesFromVisualizationSnapshot,
} from '../utils/pdfReport';
import { formatFileSize } from '../utils';
import { resolveDisplayUsername } from './HomePage';
import BrandMark from '../components/BrandMark';
import ListeningRoomHeader from '../components/ListeningRoomHeader';
import ListeningErrorState from '../components/ListeningErrorState';

function resolveReportDateRange(preset) {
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
  return { dateFrom: '', dateTo: '' };
}

function formatReportTimestamp(iso) {
  if (!iso) return 'N/A';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return 'N/A';
  return dt.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function classifyPaperVerdict(rawResult) {
  const res = String(rawResult || '').toLowerCase();
  if (res === 'genuine' || res === 'bonafide' || res === 'same_speaker' || res === 'low_apparent_risk' || res === 'genuine_match') {
    return {
      label: res === 'same_speaker' ? 'Same speaker' : 'Likely genuine',
      bg: '#fef3d6',
      border: '#f0cc85',
      fg: '#7a4b00',
      icon: 'check',
    };
  }
  if (res.includes('spoof') || res.includes('synthetic') || res.includes('cloning')) {
    return {
      label: res.includes('cloning') ? 'Possible voice cloning' : 'Suspected AI',
      bg: '#fee2e2',
      border: '#f5b5b5',
      fg: '#991b1b',
      icon: 'alert',
    };
  }
  if (res === 'different_speaker' || res === 'speaker_mismatch' || res === 'genuine_different') {
    return {
      label: 'Different speakers',
      bg: '#fef3c7',
      border: '#ead087',
      fg: '#854d0e',
      icon: 'alert',
    };
  }
  return {
    label: res.includes('inconclusive') || res.includes('unreliable') || res.includes('untrusted')
      ? 'Inconclusive'
      : rawResult
      ? String(rawResult).replace(/_/g, ' ')
      : 'Analysis saved',
    bg: '#f3f4f6',
    border: '#d6d3d1',
    fg: '#44403c',
    icon: 'help',
  };
}

function PdfBadgeIcon({ color }) {
  return (
    <span
      className="h-9 w-8 rounded-md border flex items-center justify-center flex-shrink-0 text-[9px] font-bold tracking-wider"
      style={{ borderColor: color, color }}
      aria-hidden="true"
    >
      PDF
    </span>
  );
}

export default function ReportsPage() {
  const { user, profile, session, accessToken } = useAuth();
  const { isDark, isAuthenticatedTheme } = useTheme();
  const displayUsername = resolveDisplayUsername(user, profile, session);

  const accentColor = isAuthenticatedTheme
    ? isDark ? '#ffb231' : '#974600'
    : isDark ? '#85f7be' : '#056644';

  const [data, setData] = useState(null);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [noticeMsg, setNoticeMsg] = useState('');

  const [tab, setTab] = useState('all'); // all | quick_analysis | audio_comparison | favorites
  const [search, setSearch] = useState('');
  const [datePreset, setDatePreset] = useState('all');
  const [selectedId, setSelectedId] = useState(null);

  const [renamingId, setRenamingId] = useState(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [pendingDeleteId, setPendingDeleteId] = useState(null);
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  const fetchReports = useCallback(async () => {
    if (!accessToken) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setErrorMsg('');
    try {
      const { dateFrom, dateTo } = resolveReportDateRange(datePreset);
      const res = await listReports(accessToken, {
        tab,
        search: search.trim(),
        dateFrom,
        dateTo,
        limit: 50,
      });
      setData(res);
      setHasLoaded(true);
      setSelectedId((prev) => {
        const items = res?.items || [];
        if (prev && items.some((r) => r.id === prev)) return prev;
        return items[0]?.id || null;
      });
    } catch (err) {
      setErrorMsg(err?.message || 'Unable to load saved reports.');
    } finally {
      setLoading(false);
    }
  }, [accessToken, tab, search, datePreset]);

  useEffect(() => {
    fetchReports();
  }, [fetchReports]);

  const selectedReport = useMemo(() => {
    const items = data?.items || [];
    if (!items.length) return null;
    return items.find((r) => r.id === selectedId) || items[0];
  }, [data?.items, selectedId]);

  // Render real saved waveform & spectrogram PNGs strictly from stored snapshot data
  const previewImages = useMemo(() => {
    if (!selectedReport) {
      return {
        waveformImageDataUrl: null,
        spectrogramImageDataUrl: null,
        secondaryWaveformImageDataUrl: null,
        secondarySpectrogramImageDataUrl: null,
      };
    }
    return resolveImagesFromVisualizationSnapshot(
      selectedReport.snapshot_payload?.visualization_snapshot,
      { isAuthenticated: isAuthenticatedTheme }
    );
  }, [selectedReport, isAuthenticatedTheme]);

  const handleActionPdf = async (report, mode) => {
    setErrorMsg('');
    try {
      await exportSavedReportPdf(report, {
        isAuthenticated: isAuthenticatedTheme,
        userName: displayUsername,
        mode,
      });
      if (accessToken && mode !== 'open') {
        const updated = await recordReportDownload(accessToken, report.id);
        setData((prev) =>
          prev
            ? {
                ...prev,
                total_downloads: (prev.total_downloads || 0) + 1,
                items: prev.items.map((r) => (r.id === report.id ? updated : r)),
              }
            : prev
        );
      }
      if (mode === 'share') {
        setNoticeMsg(`Report "${report.title}" ready to share / saved locally.`);
      }
    } catch (err) {
      setErrorMsg(err?.message || 'Unable to render saved PDF report.');
    }
  };

  const handleToggleFavorite = async (report) => {
    if (!accessToken) return;
    try {
      const updated = await updateReport(accessToken, report.id, {
        isFavorite: !report.is_favorite,
      });
      setData((prev) => {
        if (!prev) return prev;
        const nextItems =
          tab === 'favorites' && !updated.is_favorite
            ? prev.items.filter((r) => r.id !== report.id)
            : prev.items.map((r) => (r.id === report.id ? updated : r));
        return {
          ...prev,
          favorite_reports: Math.max(0, (prev.favorite_reports || 0) + (updated.is_favorite ? 1 : -1)),
          items: nextItems,
        };
      });
    } catch (err) {
      setErrorMsg(err?.message || 'Unable to update favorite status.');
    }
  };

  const handleRenameSubmit = async (reportId) => {
    const clean = renameDraft.trim();
    if (!clean || !accessToken) return;
    try {
      const updated = await updateReport(accessToken, reportId, { title: clean });
      setData((prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.map((r) => (r.id === reportId ? updated : r)),
            }
          : prev
      );
      setRenamingId(null);
      setNoticeMsg(`Renamed report to "${clean}" (v${updated.version}).`);
    } catch (err) {
      setErrorMsg(err?.message || 'Unable to rename report.');
    }
  };

  const handleDeleteOne = async (reportId) => {
    if (!accessToken) return;
    try {
      await deleteReport(accessToken, reportId);
      setPendingDeleteId(null);
      await fetchReports();
    } catch (err) {
      setErrorMsg(err?.message || 'Unable to delete report.');
    }
  };

  const handleDeleteAll = async () => {
    if (!accessToken) return;
    try {
      await deleteAllReports(accessToken);
      setConfirmClearAll(false);
      setSelectedId(null);
      setNoticeMsg('All saved report snapshots deleted.');
      await fetchReports();
    } catch (err) {
      setErrorMsg(err?.message || 'Unable to delete saved reports.');
    }
  };

  const tabs = data
    ? [
        { id: 'all', label: 'All reports', count: data.total_reports },
        { id: 'quick_analysis', label: 'Quick Analysis', count: data.quick_analysis_reports },
        { id: 'audio_comparison', label: 'Audio Comparison', count: data.audio_comparison_reports },
        { id: 'favorites', label: 'Favorites', count: data.favorite_reports },
      ]
    : [];

  const headerActions = (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={fetchReports}
        disabled={loading}
        aria-label="Refresh reports"
        className="btn-secondary py-2 px-3 min-h-[40px]"
      >
        <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
      </button>
      {hasLoaded && data?.total_reports > 0 && (
        <button
          type="button"
          onClick={() => setConfirmClearAll(true)}
          data-testid="delete-all-reports-btn"
          className="btn-ghost py-2 px-3 min-h-[40px] text-xs text-red-400 hover:bg-red-500/10"
        >
          <Trash2 className="h-4 w-4" />
          <span className="hidden sm:inline">Delete all</span>
        </button>
      )}
    </div>
  );

  const selectedVerdict = selectedReport ? classifyPaperVerdict(selectedReport.analysis_result) : null;
  const snap = selectedReport?.snapshot_payload || {};
  const paperSummaryRows = Array.isArray(snap.resultRows) ? snap.resultRows.slice(0, 5) : [];
  const hasAnyVisual = Boolean(
    previewImages.waveformImageDataUrl ||
      previewImages.spectrogramImageDataUrl ||
      previewImages.secondaryWaveformImageDataUrl ||
      previewImages.secondarySpectrogramImageDataUrl
  );

  return (
    <div className="vg-page-bg pt-20 pb-20">
      <main className="page-shell relative z-10 max-w-[1240px] mx-auto space-y-5">
        <ListeningRoomHeader lead="My" accent="reports" actions={headerActions} />

        {confirmClearAll && data && (
          <div
            role="alertdialog"
            className="rounded-xl p-4 sm:p-5 border border-red-400/45 bg-red-500/[0.08] flex flex-wrap items-center justify-between gap-4"
          >
            <div>
              <h2 className="font-semibold text-[var(--vg-fg)] text-sm sm:text-base">
                Delete all {data.total_reports} saved reports?
              </h2>
              <p className="text-xs text-[var(--vg-sub)] mt-0.5">
                Analysis History records remain intact.
              </p>
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={() => setConfirmClearAll(false)} className="btn-secondary py-2 px-4 min-h-[38px] text-xs">
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDeleteAll}
                data-testid="confirm-delete-all-reports-btn"
                className="btn py-2 px-4 min-h-[38px] text-xs bg-red-600 hover:bg-red-500 text-white"
              >
                Confirm delete
              </button>
            </div>
          </div>
        )}

        {noticeMsg && (
          <div className="rounded-xl border border-[var(--vg-line)] bg-[var(--vg-subtle-bg)] px-4 py-3 text-xs sm:text-sm text-[var(--vg-fg)] flex items-center justify-between gap-3">
            <span>{noticeMsg}</span>
            <button type="button" onClick={() => setNoticeMsg('')} aria-label="Dismiss notice" className="text-[var(--vg-muted)] hover:text-[var(--vg-fg)]">
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Distinct error state: never show fake 0 counts or empty-state prompt on error */}
        {errorMsg && (
          <ListeningErrorState
            title="Could not load saved reports"
            message={errorMsg}
            onRetry={fetchReports}
            retrying={loading}
            compact={hasLoaded}
          />
        )}

        {hasLoaded && data && (
          <>
            {/* Top bar matching reports.png: underline tabs left, search right */}
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
              <div className="vg-lr-tabs flex-1 min-w-0" role="tablist" aria-label="Report categories">
                {tabs.map((t) => {
                  const active = tab === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      data-testid={`reports-tab-${t.id}`}
                      onClick={() => setTab(t.id)}
                      className={`vg-lr-tab ${active ? 'vg-lr-tab--active' : ''}`}
                    >
                      {t.label}
                      {t.count > 0 && (
                        <span className="ml-1.5 text-xs text-[var(--vg-muted)] tabular-nums">({t.count})</span>
                      )}
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 flex-shrink-0 lg:w-[430px]">
                <div className="relative flex-1">
                  <Search className="h-4 w-4 text-[var(--vg-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search name or report ID..."
                    className="input-field pl-10 py-2 min-h-[40px]"
                    aria-label="Search saved reports"
                  />
                </div>
                <select
                  value={datePreset}
                  onChange={(e) => setDatePreset(e.target.value)}
                  aria-label="Filter reports by date"
                  className="vg-lr-select sm:w-32"
                >
                  <option value="all">All dates</option>
                  <option value="today">Today</option>
                  <option value="7d">Last 7d</option>
                  <option value="30d">Last 30d</option>
                </select>
              </div>
            </div>

            {loading ? (
              <div className="py-16 text-center">
                <div
                  className="h-8 w-8 mx-auto mb-3 rounded-full border-2 border-[var(--vg-line)] animate-spin"
                  style={{ borderTopColor: accentColor }}
                />
                <p className="text-sm text-[var(--vg-sub)]">Updating reports...</p>
              </div>
            ) : data.items.length === 0 ? (
              <div className="py-16 text-center border-y border-[var(--vg-line-soft)]">
                <FileText className="h-10 w-10 mx-auto mb-3 opacity-75" style={{ color: accentColor }} />
                <h2 className="font-display text-xl font-bold text-[var(--vg-fg)] mb-2">
                  {data.total_reports === 0 ? 'No saved reports yet' : 'No matching reports'}
                </h2>
                <p className="text-sm text-[var(--vg-sub)] max-w-md mx-auto mb-6">
                  {data.total_reports === 0
                    ? 'Download a report from Quick Voice Analysis, Audio Comparison, or History to archive a private snapshot here.'
                    : 'Try clearing your search or switching report tabs.'}
                </p>
                {data.total_reports === 0 ? (
                  <Link to="/quick-analysis" className="btn-primary inline-flex text-sm">
                    Go to Quick Analysis
                  </Link>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setTab('all');
                      setSearch('');
                      setDatePreset('all');
                    }}
                    className="btn-secondary text-sm"
                  >
                    Reset filters
                  </button>
                )}
              </div>
            ) : (
              /* Master-detail split matching reports.png */
              <div className="grid lg:grid-cols-[minmax(280px,36%)_1fr] gap-6 items-start">
                {/* Left Report List */}
                <div
                  className="divide-y divide-[var(--vg-line-soft)] border-y border-[var(--vg-line-soft)] lg:border-r lg:border-y-0 lg:pr-4"
                  role="listbox"
                  aria-label="Saved PDF reports"
                >
                  {data.items.map((rep) => {
                    const isActive = selectedReport?.id === rep.id;
                    return (
                      <div
                        key={rep.id} data-vg-reveal=""
                        data-testid={`report-card-${rep.id}`}
                        role="option"
                        aria-selected={isActive}
                        onClick={() => {
                          setSelectedId(rep.id);
                          setPendingDeleteId(null);
                          if (renamingId && renamingId !== rep.id) setRenamingId(null);
                        }}
                        className={`flex items-center gap-3 py-3.5 px-3 cursor-pointer transition-colors ${
                          isActive
                            ? 'vg-lr-report-active rounded-r-xl'
                            : 'hover:bg-[var(--vg-subtle-bg)] rounded-lg border-l-[3px] border-transparent'
                        }`}
                      >
                        <PdfBadgeIcon color={accentColor} />
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-semibold text-[var(--vg-fg)] truncate">
                            {rep.title}
                          </div>
                          <div className="text-xs text-[var(--vg-muted)] mt-0.5 truncate">
                            {formatReportTimestamp(rep.created_at)}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleToggleFavorite(rep);
                          }}
                          aria-label={rep.is_favorite ? `Remove ${rep.title} from favorites` : `Star ${rep.title}`}
                          data-testid={`favorite-report-${rep.id}`}
                          className="p-1.5 rounded-lg hover:bg-[var(--vg-subtle-bg)] transition flex-shrink-0"
                        >
                          <Star
                            className={`h-4 w-4 ${
                              rep.is_favorite ? 'fill-amber-400 text-amber-400' : 'text-[var(--vg-muted)]'
                            }`}
                          />
                        </button>
                      </div>
                    );
                  })}
                </div>

                {/* Right Toolbar + Inline White A4 Paper Preview */}
                {selectedReport && (
                  <div className="space-y-4 min-w-0">
                    {/* Dark/theme-matched toolbar above paper */}
                    <div className="rounded-xl border border-[var(--vg-line-soft)] bg-[var(--vg-card-bg)] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleActionPdf(selectedReport, 'open')}
                          className="btn-ghost py-1.5 px-2.5 min-h-[36px] text-xs"
                        >
                          <ExternalLink className="h-3.5 w-3.5" /> Open
                        </button>
                        <button
                          type="button"
                          onClick={() => handleActionPdf(selectedReport, 'share')}
                          className="btn-ghost py-1.5 px-2.5 min-h-[36px] text-xs"
                        >
                          <Share2 className="h-3.5 w-3.5" /> Share
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setRenamingId(selectedReport.id);
                            setRenameDraft(selectedReport.title);
                          }}
                          className="btn-ghost py-1.5 px-2.5 min-h-[36px] text-xs"
                        >
                          <Edit2 className="h-3.5 w-3.5" /> Rename
                        </button>
                        {pendingDeleteId === selectedReport.id ? (
                          <div className="flex items-center gap-1.5 pl-1">
                            <button
                              type="button"
                              onClick={() => handleDeleteOne(selectedReport.id)}
                              className="py-1.5 px-2.5 rounded-lg bg-red-600 text-white text-xs font-semibold hover:bg-red-500"
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              onClick={() => setPendingDeleteId(null)}
                              className="py-1.5 px-2 rounded-lg border border-[var(--vg-line)] text-xs text-[var(--vg-sub)]"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setPendingDeleteId(selectedReport.id)}
                            className="btn-ghost py-1.5 px-2.5 min-h-[36px] text-xs text-red-400 hover:bg-red-500/10"
                          >
                            <Trash2 className="h-3.5 w-3.5" /> Delete
                          </button>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleActionPdf(selectedReport, 'download')}
                          data-testid="preview-download-pdf-btn"
                          className="btn-primary py-2 px-4 min-h-[38px] text-xs sm:text-sm"
                        >
                          <Download className="h-4 w-4" /> Download PDF
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleFavorite(selectedReport)}
                          aria-label={selectedReport.is_favorite ? 'Remove from favorites' : 'Favorite report'}
                          className="btn-secondary py-2 px-2.5 min-h-[38px]"
                        >
                          <Star
                            className={`h-4 w-4 ${
                              selectedReport.is_favorite ? 'fill-amber-400 text-amber-400' : ''
                            }`}
                          />
                        </button>
                      </div>
                    </div>

                    {renamingId === selectedReport.id && (
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={renameDraft}
                          onChange={(e) => setRenameDraft(e.target.value)}
                          maxLength={180}
                          autoFocus
                          className="input-field py-2 min-h-[38px] text-sm flex-1 min-w-[200px]"
                        />
                        <button
                          type="button"
                          onClick={() => handleRenameSubmit(selectedReport.id)}
                          className="btn-primary py-2 px-3.5 min-h-[38px] text-xs"
                        >
                          <Check className="h-3.5 w-3.5" /> Save
                        </button>
                        <button
                          type="button"
                          onClick={() => setRenamingId(null)}
                          className="btn-secondary py-2 px-3.5 min-h-[38px] text-xs"
                        >
                          Cancel
                        </button>
                      </div>
                    )}

                    {/* White A4 Paper Inline Preview (strictly real stored snapshot fields — zero fabricated confidence) */}
                    <article
                      className="vg-paper-preview p-6 sm:p-8 space-y-6"
                      aria-label={`Preview of ${selectedReport.title}`}
                    >
                      <header className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b paper-line">
                        <div className="flex items-center gap-2.5">
                          <BrandMark className="h-8 w-8" />
                          <span className="font-display font-bold tracking-[0.04em] text-sm text-[#171717]">
                            VOICEGUARD
                          </span>
                        </div>
                        <div className="text-left sm:text-right text-[11px] paper-muted space-y-0.5 font-mono">
                          <div>Report ID: {selectedReport.report_code}</div>
                          <div>Generated: {formatReportTimestamp(selectedReport.created_at)}</div>
                        </div>
                      </header>

                      <div>
                        <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#171717] tracking-tight break-words">
                          {selectedReport.title}
                        </h2>

                        <div className="mt-4 grid sm:grid-cols-[auto_1fr] gap-4 sm:gap-6 items-center">
                          {selectedVerdict && (
                            <div
                              className="inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-bold border self-start"
                              style={{
                                backgroundColor: selectedVerdict.bg,
                                borderColor: selectedVerdict.border,
                                color: selectedVerdict.fg,
                              }}
                            >
                              {selectedVerdict.icon === 'check' ? (
                                <CheckCircle2 className="h-4 w-4 flex-shrink-0" />
                              ) : selectedVerdict.icon === 'alert' ? (
                                <AlertTriangle className="h-4 w-4 flex-shrink-0" />
                              ) : (
                                <HelpCircle className="h-4 w-4 flex-shrink-0" />
                              )}
                              {selectedVerdict.label}
                            </div>
                          )}

                          <div className="sm:border-l paper-line sm:pl-5 space-y-1 text-xs text-[#292524]">
                            {paperSummaryRows.length > 0 ? (
                              paperSummaryRows.map(([k, v], idx) => (
                                <div key={`${k}-${idx}`} className="flex flex-wrap gap-x-1.5">
                                  <span className="font-semibold">{k}:</span>
                                  <span className="paper-muted break-words">{String(v)}</span>
                                </div>
                              ))
                            ) : (
                              <>
                                <div>
                                  <span className="font-semibold">Category:</span>{' '}
                                  <span className="paper-muted capitalize">
                                    {String(selectedReport.analysis_category || '').replace(/_/g, ' ')}
                                  </span>
                                </div>
                                <div>
                                  <span className="font-semibold">Version:</span>{' '}
                                  <span className="paper-muted">v{selectedReport.version}</span>
                                </div>
                              </>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Real stored Waveform & Spectrogram snapshots */}
                      <div className="space-y-4">
                        {hasAnyVisual ? (
                          <>
                            {previewImages.waveformImageDataUrl && (
                              <div className="space-y-1.5">
                                <div className="text-xs font-bold text-[#171717]">Waveform</div>
                                <img
                                  src={previewImages.waveformImageDataUrl}
                                  alt="Saved audio waveform snapshot"
                                  className="w-full rounded-md border paper-line"
                                />
                              </div>
                            )}
                            {previewImages.spectrogramImageDataUrl && (
                              <div className="space-y-1.5">
                                <div className="text-xs font-bold text-[#171717]">Spectrogram</div>
                                <img
                                  src={previewImages.spectrogramImageDataUrl}
                                  alt="Saved audio spectrogram snapshot"
                                  className="w-full rounded-md border paper-line"
                                />
                              </div>
                            )}
                            {previewImages.secondaryWaveformImageDataUrl && (
                              <div className="space-y-1.5 pt-2 border-t paper-line">
                                <div className="text-xs font-bold text-[#171717]">Audio 2 waveform</div>
                                <img
                                  src={previewImages.secondaryWaveformImageDataUrl}
                                  alt="Saved comparison audio waveform snapshot"
                                  className="w-full rounded-md border paper-line"
                                />
                              </div>
                            )}
                            {previewImages.secondarySpectrogramImageDataUrl && (
                              <div className="space-y-1.5">
                                <div className="text-xs font-bold text-[#171717]">Audio 2 spectrogram</div>
                                <img
                                  src={previewImages.secondarySpectrogramImageDataUrl}
                                  alt="Saved comparison audio spectrogram snapshot"
                                  className="w-full rounded-md border paper-line"
                                />
                              </div>
                            )}
                          </>
                        ) : (
                          <div className="rounded-lg border border-dashed paper-line bg-[#faf8f4] px-4 py-5 text-xs paper-muted text-center">
                            No stored waveform or spectrogram snapshot exists for this legacy report. Export PDF to inspect all recorded metrics.
                          </div>
                        )}
                      </div>

                      <footer className="pt-3 border-t paper-line flex flex-wrap items-center justify-between gap-2 text-[11px] paper-muted">
                        <span>
                          v{selectedReport.version} · {formatFileSize(selectedReport.estimated_size_bytes || 0)} · {selectedReport.download_count || 0} download{(selectedReport.download_count || 0) === 1 ? '' : 's'}
                        </span>
                        {selectedReport.analysis_id && (
                          <Link
                            to={`/results/${selectedReport.analysis_id}`}
                            className="font-semibold underline hover:opacity-80"
                            style={{ color: isAuthenticatedTheme ? '#974600' : '#056644' }}
                          >
                            View source analysis
                          </Link>
                        )}
                      </footer>
                    </article>
                  </div>
                )}
              </div>
            )}

            {/* Quiet account snapshot storage metadata footer */}
            <div className="pt-3 text-xs text-[var(--vg-muted)] flex flex-wrap items-center gap-x-4 gap-y-1">
              <span>{data.total_reports} saved</span>
              <span>·</span>
              <span>{data.total_downloads} downloads</span>
              <span>·</span>
              <span>{data.favorite_reports} favorites</span>
              <span>·</span>
              <span>{formatFileSize(data.total_storage_bytes || 0)} snapshot storage</span>
            </div>
          </>
        )}

        {!hasLoaded && loading && !errorMsg && (
          <div className="py-20 text-center" data-testid="reports-loading">
            <div
              className="h-9 w-9 mx-auto mb-3 rounded-full border-2 border-[var(--vg-line)] animate-spin"
              style={{ borderTopColor: accentColor }}
            />
            <p className="text-sm text-[var(--vg-sub)]">Loading your saved reports...</p>
          </div>
        )}

        {!hasLoaded && !loading && !errorMsg && (
          <div className="py-16 text-center border-b border-[var(--vg-line-soft)]">
            <p className="text-sm text-[var(--vg-sub)] mb-4">Sign in to view your saved PDF reports.</p>
            <Link to="/login" className="btn-primary text-sm">Sign in</Link>
          </div>
        )}
      </main>
    </div>
  );
}
