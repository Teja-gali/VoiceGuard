import { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  Legend,
} from 'recharts';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Clock,
  FileText,
  Layers,
  LayoutDashboard,
  RefreshCw,
  Shield,
  Star,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { getWorkspaceDashboard } from '../services/workspaceApi';
import { formatFileSize } from '../utils';
import { resolveDisplayUsername } from './HomePage';

export default function DashboardPage() {
  const { user, profile, session, accessToken } = useAuth();
  const { isAuthenticatedTheme } = useTheme();
  const displayUsername = resolveDisplayUsername(user, profile, session);

  const [rangePreset, setRangePreset] = useState('all'); // all | today | 7d | 30d | custom
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');

  const loadDashboard = useCallback(async () => {
    if (!accessToken) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setErrorMsg('');
    try {
      const dateFrom =
        rangePreset === 'custom' && customFrom ? new Date(`${customFrom}T00:00:00`).toISOString() : '';
      const dateTo =
        rangePreset === 'custom' && customTo ? new Date(`${customTo}T23:59:59`).toISOString() : '';
      const res = await getWorkspaceDashboard(accessToken, {
        rangePreset,
        dateFrom,
        dateTo,
      });
      setStats(res);
    } catch (err) {
      setErrorMsg(err?.message || 'Unable to load dashboard analytics.');
    } finally {
      setLoading(false);
    }
  }, [accessToken, rangePreset, customFrom, customTo]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  const brandMain = isAuthenticatedTheme ? '#F97316' : '#10B981';
  const brandAlt = isAuthenticatedTheme ? '#FB923C' : '#34D399';
  const pieData = stats
    ? [
        { name: 'Likely Genuine (Model Pred.)', value: stats.likely_genuine_count, color: brandMain },
        { name: 'Suspected AI (Model Pred.)', value: stats.suspected_ai_count, color: '#EF4444' },
        { name: 'Inconclusive / Caution', value: stats.inconclusive_count, color: '#F59E0B' },
      ].filter((d) => d.value > 0)
    : [];

  return (
    <div className="vg-page-bg text-white pt-24 pb-20">
      <main className="page-shell relative z-10 max-w-6xl mx-auto space-y-6">
        {/* Header & Range Selector */}
        <motion.div
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          className="light-band-glass p-6 sm:p-8"
        >
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
            <div>
              <div className="eyebrow mb-3">Real Account Analytics</div>
              <h1 className="font-display text-3xl sm:text-5xl font-black text-white mb-2 flex items-center gap-3">
                <LayoutDashboard className="h-8 w-8 text-brand-300" />
                {displayUsername}&apos;s Dashboard
              </h1>
              <p className="text-white/80 text-sm sm:text-base max-w-2xl">
                Live usage, model prediction distributions, saved report counts, and workspace
                activity computed strictly from your verified database records.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {[
                { id: 'all', label: 'All Time' },
                { id: 'today', label: 'Today' },
                { id: '7d', label: 'Last 7 Days' },
                { id: '30d', label: 'Last 30 Days' },
                { id: 'custom', label: 'Custom' },
              ].map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setRangePreset(p.id)}
                  data-testid={`dash-range-${p.id}`}
                  className={`px-3 py-2 rounded-xl text-xs font-semibold border transition ${
                    rangePreset === p.id
                      ? 'bg-brand-500 text-white border-brand-400'
                      : 'bg-black/30 text-white/80 border-white/15 hover:bg-white/10'
                  }`}
                >
                  {p.label}
                </button>
              ))}
              <button
                type="button"
                onClick={loadDashboard}
                disabled={loading}
                className="btn-secondary py-2 px-3 text-xs"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          {rangePreset === 'custom' && (
            <div className="mt-4 pt-3 border-t border-white/15 flex flex-wrap gap-3 text-xs">
              <label className="flex items-center gap-2">
                From:
                <input
                  type="date"
                  value={customFrom}
                  onChange={(e) => setCustomFrom(e.target.value)}
                  className="input-field py-1.5 px-2.5 w-auto"
                />
              </label>
              <label className="flex items-center gap-2">
                To:
                <input
                  type="date"
                  value={customTo}
                  onChange={(e) => setCustomTo(e.target.value)}
                  className="input-field py-1.5 px-2.5 w-auto"
                />
              </label>
            </div>
          )}
        </motion.div>

        {errorMsg && (
          <div role="alert" className="glass-card p-4 border-red-400/40 bg-red-950/70 text-sm text-red-200 flex items-center gap-2">
            <AlertTriangle className="h-5 w-5 text-red-400" />
            <span>{errorMsg}</span>
          </div>
        )}

        {loading || !stats ? (
          <div className="glass-card p-12 text-center">
            <div className="h-10 w-10 mx-auto mb-3 rounded-full border-4 border-white/20 border-t-brand-400 animate-spin" />
            <p className="text-sm text-white/75">Loading real workspace metrics...</p>
          </div>
        ) : (
          <>
            {/* Overview Metrics Grid (Zero Double Counting) */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
              <div className="glass-card p-4">
                <div className="text-xs text-white/70">Total Analyses</div>
                <div className="text-2xl sm:text-3xl font-black text-white mt-1">{stats.total_analyses}</div>
              </div>
              <div className="glass-card p-4">
                <div className="text-xs text-white/70">Quick Voice Analyses</div>
                <div className="text-2xl sm:text-3xl font-black text-brand-300 mt-1">{stats.quick_analyses_count}</div>
              </div>
              <div className="glass-card p-4">
                <div className="text-xs text-white/70">Audio Comparisons</div>
                <div className="text-2xl sm:text-3xl font-black text-white mt-1">{stats.audio_comparisons_count}</div>
                <div className="text-[11px] text-white/55 mt-0.5">
                  incl. {stats.combined_analysis_count} combined
                </div>
              </div>
              <div className="glass-card p-4">
                <div className="text-xs text-white/70">Likely Genuine Pred.</div>
                <div className="text-2xl sm:text-3xl font-black text-brand-300 mt-1">{stats.likely_genuine_count}</div>
              </div>
              <div className="glass-card p-4">
                <div className="text-xs text-white/70">Suspected AI Pred.</div>
                <div className="text-2xl sm:text-3xl font-black text-red-300 mt-1">{stats.suspected_ai_count}</div>
              </div>

              <div className="glass-card p-4">
                <div className="text-xs text-white/70">Inconclusive Results</div>
                <div className="text-2xl font-black text-amber-300 mt-1">{stats.inconclusive_count}</div>
              </div>
              <div className="glass-card p-4">
                <div className="text-xs text-white/70">Saved Reports</div>
                <div className="text-2xl font-black text-white mt-1">{stats.total_saved_reports}</div>
              </div>
              <div className="glass-card p-4">
                <div className="text-xs text-white/70">Downloaded Reports</div>
                <div className="text-2xl font-black text-brand-300 mt-1">{stats.total_downloaded_reports}</div>
              </div>
              <div className="glass-card p-4">
                <div className="text-xs text-white/70">Favorite Reports</div>
                <div className="text-2xl font-black text-amber-300 mt-1 flex items-center gap-1.5">
                  <Star className="h-5 w-5 fill-amber-400 text-amber-400" />
                  {stats.favorite_reports_count}
                </div>
              </div>
              <div className="glass-card p-4">
                <div className="text-xs text-white/70">Measured DB Storage</div>
                <div className="text-2xl font-black text-white mt-1">
                  {formatFileSize(stats.storage_usage_bytes || 0)}
                </div>
              </div>
            </div>

            {/* Charts Row */}
            <div className="grid lg:grid-cols-2 gap-6">
              <div className="glass-card p-6">
                <h2 className="text-base font-bold text-white mb-1 flex items-center gap-2">
                  <BarChart3 className="h-4 w-4 text-brand-300" />
                  Feature Usage by Date
                </h2>
                <p className="text-xs text-white/60 mb-4">
                  Counts Quick Analysis, Identity-Only Comparison, and Combined Analysis cleanly without double-counting.
                </p>
                {stats.usage_by_date.length === 0 ? (
                  <div className="h-56 flex items-center justify-center text-sm text-white/60 border border-dashed border-white/15 rounded-xl">
                    No analyses recorded in this timeframe yet.
                  </div>
                ) : (
                  <div className="h-64 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={stats.usage_by_date}>
                        <XAxis dataKey="date" stroke="#cbd5e1" fontSize={11} />
                        <YAxis allowDecimals={false} stroke="#cbd5e1" fontSize={11} />
                        <Tooltip contentStyle={{ backgroundColor: '#111827', borderColor: '#374151', color: '#fff' }} />
                        <Legend wrapperStyle={{ fontSize: '11px' }} />
                        <Bar dataKey="quick_analysis" name="Quick Analysis" stackId="a" fill={brandMain} />
                        <Bar dataKey="audio_comparison" name="Comparison (ECAPA)" stackId="a" fill="#38BDF8" />
                        <Bar dataKey="combined_analysis" name="Combined Analysis" stackId="a" fill={brandAlt} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>

              <div className="glass-card p-6">
                <h2 className="text-base font-bold text-white mb-1 flex items-center gap-2">
                  <Activity className="h-4 w-4 text-brand-300" />
                  Model Prediction Distribution
                </h2>
                <p className="text-xs text-white/60 mb-4">
                  Model outputs (not verified ground truth). Real-world accuracy depends on recording conditions.
                </p>
                {pieData.length === 0 ? (
                  <div className="h-56 flex items-center justify-center text-sm text-white/60 border border-dashed border-white/15 rounded-xl">
                    Run your first analysis to populate distribution metrics.
                  </div>
                ) : (
                  <div className="h-64 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={pieData}
                          dataKey="value"
                          nameKey="name"
                          cx="50%"
                          cy="50%"
                          outerRadius={82}
                          label
                        >
                          {pieData.map((entry) => (
                            <Cell key={entry.name} fill={entry.color} />
                          ))}
                        </Pie>
                        <Tooltip contentStyle={{ backgroundColor: '#111827', borderColor: '#374151', color: '#fff' }} />
                        <Legend wrapperStyle={{ fontSize: '11px' }} />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>
            </div>

            {/* Metadata + Recent Analyses + Recent Reports + Recent Activity */}
            <div className="grid lg:grid-cols-3 gap-6">
              {/* Account Workspace Meta & Recent Analyses */}
              <div className="glass-card p-6 space-y-4">
                <h2 className="text-base font-bold text-white flex items-center gap-2">
                  <Layers className="h-4 w-4 text-brand-300" />
                  Account &amp; Recent Analyses
                </h2>
                <div className="text-xs space-y-1.5 text-white/75 p-3 rounded-xl bg-black/25 border border-white/10">
                  <div>Most Used Tool: <strong className="text-white">{stats.most_used_feature || 'None yet'}</strong></div>
                  <div>Account Created: <strong className="text-white">{stats.account_created_at ? new Date(stats.account_created_at).toLocaleDateString() : 'N/A'}</strong></div>
                  <div>Last Activity: <strong className="text-white">{stats.last_activity_at ? new Date(stats.last_activity_at).toLocaleString() : 'None yet'}</strong></div>
                </div>

                {stats.recent_analyses.length === 0 ? (
                  <p className="text-xs text-white/60">No recent analyses yet.</p>
                ) : (
                  <div className="space-y-2">
                    {stats.recent_analyses.map((a) => (
                      <Link
                        key={a.id}
                        to={`/results/${a.id}`}
                        className="block p-3 rounded-xl bg-black/25 border border-white/10 hover:border-brand-400/40 transition"
                      >
                        <div className="text-xs font-semibold text-white truncate">{a.title}</div>
                        <div className="text-[11px] text-white/60 flex justify-between mt-0.5">
                          <span className="uppercase">{a.analysis_result}</span>
                          <span>{a.created_at ? new Date(a.created_at).toLocaleDateString() : ''}</span>
                        </div>
                      </Link>
                    ))}
                  </div>
                )}
              </div>

              {/* Recent Reports */}
              <div className="glass-card p-6 space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-bold text-white flex items-center gap-2">
                    <FileText className="h-4 w-4 text-brand-300" />
                    Recent Reports
                  </h2>
                  <Link to="/reports" className="text-xs text-brand-300 hover:underline">
                    View All
                  </Link>
                </div>
                {stats.recent_reports.length === 0 ? (
                  <p className="text-xs text-white/60">No saved PDF reports yet.</p>
                ) : (
                  <div className="space-y-2">
                    {stats.recent_reports.map((r) => (
                      <Link
                        key={r.id}
                        to="/reports"
                        className="block p-3 rounded-xl bg-black/25 border border-white/10 hover:border-brand-400/40 transition"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-white truncate">{r.title}</span>
                          {r.is_favorite && <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400 flex-shrink-0" />}
                        </div>
                        <div className="text-[11px] text-white/60 flex justify-between mt-0.5 font-mono">
                          <span>{r.report_code}</span>
                          <span>{r.download_count} dl</span>
                        </div>
                      </Link>
                    ))}
                  </div>
                )}
              </div>

              {/* Recent Workspace Activity */}
              <div className="glass-card p-6 space-y-4">
                <h2 className="text-base font-bold text-white flex items-center gap-2">
                  <Clock className="h-4 w-4 text-brand-300" />
                  Recent User Activity
                </h2>
                {stats.recent_activity.length === 0 ? (
                  <p className="text-xs text-white/60">No recorded workspace activity yet.</p>
                ) : (
                  <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                    {stats.recent_activity.map((ev) => (
                      <div key={ev.id} className="p-2.5 rounded-xl bg-black/25 border border-white/10 text-xs">
                        <div className="flex items-center justify-between gap-2 text-[10px] uppercase tracking-wider text-brand-300 font-semibold">
                          <span>{ev.event_type.replace(/_/g, ' ')}</span>
                          <span className="text-white/50 normal-case font-normal">
                            {ev.created_at ? new Date(ev.created_at).toLocaleString() : ''}
                          </span>
                        </div>
                        <div className="text-white/85 mt-0.5">{ev.summary}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
