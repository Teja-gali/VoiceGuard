import { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  AlertTriangle,
  Check,
  Download,
  Edit2,
  ExternalLink,
  FileText,
  RefreshCw,
  Search,
  Share2,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  deleteAllReports,
  deleteReport,
  listReports,
  recordReportDownload,
  updateReport,
} from '../services/workspaceApi';
import { exportSavedReportPdf } from '../utils/pdfReport';
import { formatFileSize } from '../utils';
import { resolveDisplayUsername } from './HomePage';

function resolveReportDateRange(preset) {
  const now = new Date();
  if (preset === 'today') {
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    return { dateFrom: start.toISOString(), dateTo: now.toISOString() };
  }
  if (preset === '7d') {
    return {
      dateFrom: new Date(now.getTime() - 7 * 86400000).toISOString(),
      dateTo: now.toISOString(),
    };
  }
  if (preset === '30d') {
    return {
      dateFrom: new Date(now.getTime() - 30 * 86400000).toISOString(),
      dateTo: now.toISOString(),
    };
  }
  return { dateFrom: '', dateTo: '' };
}

export default function ReportsPage() {
  const { user, profile, session, accessToken } = useAuth();
  const displayUsername = resolveDisplayUsername(user, profile, session);

  const [data, setData] = useState({
    items: [],
    total_reports: 0,
    quick_analysis_reports: 0,
    audio_comparison_reports: 0,
    favorite_reports: 0,
    total_downloads: 0,
    total_storage_bytes: 0,
  });
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [noticeMsg, setNoticeMsg] = useState('');

  const [tab, setTab] = useState('all'); // all | quick_analysis | audio_comparison | favorites
  const [search, setSearch] = useState('');
  const [datePreset, setDatePreset] = useState('all');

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
    } catch (err) {
      setErrorMsg(err?.message || 'Unable to load saved reports.');
    } finally {
      setLoading(false);
    }
  }, [accessToken, tab, search, datePreset]);

  useEffect(() => {
    fetchReports();
  }, [fetchReports]);

  const handleActionPdf = async (report, mode) => {
    setErrorMsg('');
    try {
      await exportSavedReportPdf(report, {
        isAuthenticated: true,
        userName: displayUsername,
        mode,
      });
      if (accessToken && mode !== 'open') {
        const updated = await recordReportDownload(accessToken, report.id);
        setData((prev) => ({
          ...prev,
          total_downloads: prev.total_downloads + 1,
          items: prev.items.map((r) => (r.id === report.id ? updated : r)),
        }));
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
      setData((prev) => ({
        ...prev,
        favorite_reports: prev.favorite_reports + (updated.is_favorite ? 1 : -1),
        items:
          tab === 'favorites' && !updated.is_favorite
            ? prev.items.filter((r) => r.id !== report.id)
            : prev.items.map((r) => (r.id === report.id ? updated : r)),
      }));
    } catch (err) {
      setErrorMsg(err?.message || 'Unable to update favorite status.');
    }
  };

  const handleRenameSubmit = async (reportId) => {
    const clean = renameDraft.trim();
    if (!clean || !accessToken) return;
    try {
      const updated = await updateReport(accessToken, reportId, { title: clean });
      setData((prev) => ({
        ...prev,
        items: prev.items.map((r) => (r.id === reportId ? updated : r)),
      }));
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
      setNoticeMsg('All saved report snapshots deleted.');
      await fetchReports();
    } catch (err) {
      setErrorMsg(err?.message || 'Unable to delete saved reports.');
    }
  };

  const tabs = [
    { id: 'all', label: 'All Reports', count: data.total_reports },
    { id: 'quick_analysis', label: 'Quick Analysis', count: data.quick_analysis_reports },
    { id: 'audio_comparison', label: 'Audio Comparison', count: data.audio_comparison_reports },
    { id: 'favorites', label: 'Favorites', count: data.favorite_reports },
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
              <div className="eyebrow mb-3">Private Report Archive</div>
              <h1 className="font-display text-3xl sm:text-5xl font-black text-white mb-2">
                My Reports
              </h1>
              <p className="text-white/80 text-sm sm:text-base max-w-2xl">
                Reproducible versioned A4 PDF report snapshots saved privately for your account
                (complete with embedded waveforms and spectrograms, never publicly exposed).
              </p>
            </div>
            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmClearAll(true)}
                disabled={data.total_reports === 0}
                data-testid="delete-all-reports-btn"
                className="btn-secondary text-xs sm:text-sm text-red-200 border-red-400/35 hover:bg-red-500/20"
              >
                <Trash2 className="h-4 w-4" /> Delete All Reports
              </button>
              <button
                type="button"
                onClick={fetchReports}
                disabled={loading}
                className="btn-secondary text-xs sm:text-sm"
              >
                <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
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
                Delete all {data.total_reports} saved reports?
              </h2>
              <p className="text-xs text-red-200">
                Permanently deletes your saved PDF report snapshots. Analysis History records remain intact.
              </p>
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={() => setConfirmClearAll(false)} className="btn-secondary py-2 px-4 text-xs">
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDeleteAll}
                data-testid="confirm-delete-all-reports-btn"
                className="btn py-2 px-4 text-xs bg-red-600 hover:bg-red-500 text-white"
              >
                Confirm Delete All
              </button>
            </div>
          </div>
        )}

        {errorMsg && (
          <div role="alert" className="glass-card p-4 mb-6 border-red-400/40 bg-red-950/70 text-sm text-red-200 flex items-center gap-2">
            <AlertTriangle className="h-5 w-5 text-red-400 flex-shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {noticeMsg && (
          <div className="glass-card p-3.5 mb-6 border-brand-400/40 text-xs sm:text-sm text-white flex items-center justify-between gap-3">
            <span>{noticeMsg}</span>
            <button type="button" onClick={() => setNoticeMsg('')} className="text-white/60 hover:text-white">
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Summary Metrics */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
          <div className="glass-card p-5">
            <div className="text-xs text-white/70 mb-1">Total Saved Reports</div>
            <div className="text-3xl font-black text-white">{data.total_reports}</div>
          </div>
          <div className="glass-card p-5">
            <div className="text-xs text-white/70 mb-1">Total Downloads</div>
            <div className="text-3xl font-black text-brand-300">{data.total_downloads}</div>
          </div>
          <div className="glass-card p-5">
            <div className="text-xs text-white/70 mb-1">Favorites</div>
            <div className="text-3xl font-black text-amber-300">{data.favorite_reports}</div>
          </div>
          <div className="glass-card p-5">
            <div className="text-xs text-white/70 mb-1">Snapshot Storage Used</div>
            <div className="text-3xl font-black text-white">
              {formatFileSize(data.total_storage_bytes || 0)}
            </div>
          </div>
        </div>

        {/* Category Tabs */}
        <div className="flex flex-wrap gap-2 mb-4" role="tablist">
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
                className={`min-h-[42px] px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold border transition flex items-center gap-2 ${
                  active
                    ? 'bg-brand-500 text-white border-brand-400 shadow-glow'
                    : 'bg-black/30 text-white/80 border-white/15 hover:bg-white/10'
                }`}
              >
                <span>{t.label}</span>
                <span className="px-2 py-0.5 rounded-full text-[11px] bg-black/30">{t.count}</span>
              </button>
            );
          })}
        </div>

        {/* Search + Date Filters */}
        <div className="glass-card p-4 mb-6 grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="relative md:col-span-9">
            <Search className="h-4 w-4 text-white/60 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search report name, ID (VG-...), or result..."
              className="input-field pl-10"
              aria-label="Search saved reports"
            />
          </div>
          <select
            value={datePreset}
            onChange={(e) => setDatePreset(e.target.value)}
            aria-label="Filter reports by date"
            className="input-field md:col-span-3"
          >
            <option value="all" className="bg-neutral-900">All Dates</option>
            <option value="today" className="bg-neutral-900">Today</option>
            <option value="7d" className="bg-neutral-900">Last 7 Days</option>
            <option value="30d" className="bg-neutral-900">Last 30 Days</option>
          </select>
        </div>

        {/* List */}
        {loading ? (
          <div className="glass-card p-12 text-center">
            <div className="h-10 w-10 mx-auto mb-3 rounded-full border-4 border-white/20 border-t-brand-400 animate-spin" />
            <p className="text-sm text-white/75">Loading saved reports...</p>
          </div>
        ) : data.items.length === 0 ? (
          <div className="glass-card p-12 text-center border-dashed">
            <FileText className="h-12 w-12 text-brand-300 mx-auto mb-4" />
            <h2 className="text-xl font-bold text-white mb-2">No Saved Reports Yet</h2>
            <p className="text-sm text-white/75 max-w-md mx-auto mb-6">
              Download any report from Quick Voice Analysis, Audio Comparison, or History to store
              a private reproducible PDF snapshot here.
            </p>
            <Link to="/quick-analysis" className="btn-primary inline-flex text-sm">
              Go to Quick Voice Analysis
            </Link>
          </div>
        ) : (
          <div className="space-y-4">
            {data.items.map((rep) => {
              const isRenaming = renamingId === rep.id;
              return (
                <div key={rep.id} data-testid={`report-card-${rep.id}`} className="glass-card p-5 space-y-3">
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
                            onClick={() => handleRenameSubmit(rep.id)}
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
                          <button
                            type="button"
                            onClick={() => handleToggleFavorite(rep)}
                            aria-label={rep.is_favorite ? 'Remove from favorites' : 'Mark as favorite'}
                            data-testid={`favorite-report-${rep.id}`}
                            className="p-1 rounded-lg hover:bg-white/10 transition"
                          >
                            <Star
                              className={`h-5 w-5 ${
                                rep.is_favorite ? 'fill-amber-400 text-amber-400' : 'text-white/45'
                              }`}
                            />
                          </button>
                          <h3 className="font-bold text-white text-base truncate">{rep.title}</h3>
                          <span className="px-2 py-0.5 rounded-full bg-white/[0.08] border border-white/15 text-[11px] font-mono text-white/80">
                            {rep.report_code} &middot; v{rep.version}
                          </span>
                          <span className="px-2 py-0.5 rounded-full bg-brand-500/20 border border-brand-400/35 text-[11px] capitalize text-white">
                            {String(rep.analysis_category).replace(/_/g, ' ')}
                          </span>
                        </div>
                      )}

                      <div className="text-xs text-white/65 flex flex-wrap items-center gap-x-3 gap-y-1 pl-7">
                        <span>Result: <strong className="text-white uppercase">{rep.analysis_result}</strong></span>
                        <span>&middot;</span>
                        <span>Size: {formatFileSize(rep.estimated_size_bytes || 0)}</span>
                        <span>&middot;</span>
                        <span>Downloads: {rep.download_count}</span>
                        <span>&middot;</span>
                        <span>{rep.created_at ? new Date(rep.created_at).toLocaleString() : 'N/A'}</span>
                        {rep.analysis_id && (
                          <>
                            <span>&middot;</span>
                            <Link to={`/results/${rep.analysis_id}`} className="text-brand-300 hover:underline">
                              Associated Analysis
                            </Link>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-white/10">
                    <button
                      type="button"
                      onClick={() => handleActionPdf(rep, 'open')}
                      className="min-h-[34px] px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold text-white flex items-center gap-1"
                    >
                      <ExternalLink className="h-3.5 w-3.5" /> Open PDF
                    </button>
                    <button
                      type="button"
                      onClick={() => handleActionPdf(rep, 'download')}
                      className="min-h-[34px] px-3 py-1.5 rounded-lg bg-brand-500/25 border border-brand-400/40 text-xs font-semibold text-white hover:bg-brand-500/40 flex items-center gap-1"
                    >
                      <Download className="h-3.5 w-3.5" /> Download
                    </button>
                    <button
                      type="button"
                      onClick={() => handleActionPdf(rep, 'share')}
                      className="min-h-[34px] px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold text-white flex items-center gap-1"
                    >
                      <Share2 className="h-3.5 w-3.5" /> Share
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRenamingId(rep.id);
                        setRenameDraft(rep.title);
                      }}
                      className="min-h-[34px] px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold text-white flex items-center gap-1"
                    >
                      <Edit2 className="h-3.5 w-3.5" /> Rename
                    </button>

                    <div className="ml-auto">
                      {pendingDeleteId === rep.id ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleDeleteOne(rep.id)}
                            className="min-h-[34px] px-3 py-1 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-semibold text-white"
                          >
                            Confirm Delete
                          </button>
                          <button
                            type="button"
                            onClick={() => setPendingDeleteId(null)}
                            className="min-h-[34px] px-2.5 py-1 rounded-lg border border-white/20 text-xs text-white/80"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setPendingDeleteId(rep.id)}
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
        )}
      </main>
    </div>
  );
}
