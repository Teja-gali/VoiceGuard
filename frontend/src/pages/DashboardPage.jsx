import { CountUp } from '../components/DesktopReveal';
import { useState, useEffect, useCallback, useMemo } from 'react';
import { Link } from 'react-router-dom';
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
  LabelList,
  CartesianGrid,
} from 'recharts';
import {
  Activity,
  ArrowRight,
  ChevronDown,
  FileText,
  Layers,
  Play,
  Plus,
  RefreshCw,
  Star,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { getWorkspaceDashboard } from '../services/workspaceApi';
import { formatFileSize } from '../utils';
import { resolveGreetingNames } from '../utils/displayName';
import ListeningRoomHeader from '../components/ListeningRoomHeader';
import ListeningErrorState from '../components/ListeningErrorState';

function formatFriendlyTime(iso) {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '—';
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startDt = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate()).getTime();
  const timeStr = dt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (startDt === startToday) return `Today, ${timeStr}`;
  if (startDt === startToday - 86400000) return `Yesterday, ${timeStr}`;
  return `${dt.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${timeStr}`;
}

function formatShortDayLabel(dateKey) {
  if (!dateKey) return '';
  const dt = new Date(`${dateKey}T00:00:00`);
  if (Number.isNaN(dt.getTime())) return dateKey;
  return dt.toLocaleDateString([], { weekday: 'short' });
}

function formatFeatureLabel(item) {
  const cat = String(item?.analysis_category || item?.analysis_type || '').toLowerCase();
  if (cat.includes('combined')) return 'Combined Analysis';
  if (cat.includes('comparison') || cat.includes('speaker')) return 'Audio Comparison';
  return 'Quick Analysis';
}

function classifyResultPill(rawResult) {
  const res = String(rawResult || '').toLowerCase();
  if (res === 'genuine' || res === 'bonafide' || res === 'same_speaker' || res === 'low_apparent_risk' || res === 'genuine_match') {
    return { label: res === 'same_speaker' ? 'Same speaker' : 'Likely genuine', cls: 'vg-pill-genuine' };
  }
  if (res.includes('spoof') || res.includes('synthetic') || res.includes('cloning')) {
    return { label: res.includes('cloning') ? 'Possible cloning' : 'Suspected AI', cls: 'vg-pill-spoof' };
  }
  if (res === 'different_speaker' || res === 'speaker_mismatch' || res === 'genuine_different') {
    return { label: 'Different speakers', cls: 'vg-pill-warn' };
  }
  if (res.includes('inconclusive') || res.includes('unreliable') || res.includes('untrusted')) {
    return { label: 'Inconclusive', cls: 'vg-pill-warn' };
  }
  return { label: rawResult ? String(rawResult).replace(/_/g, ' ') : 'Recorded', cls: 'vg-pill-neutral' };
}

function MiniWaveIcon() {
  return (
    <svg width="42" height="16" viewBox="0 0 42 16" fill="none" aria-hidden="true" className="hidden sm:block flex-shrink-0 opacity-65">
      {[2, 6, 10, 14, 18, 22, 26, 30, 34, 38].map((x, idx) => {
        const h = [4, 9, 13, 7, 15, 10, 13, 6, 9, 4][idx];
        const y = (16 - h) / 2;
        return <rect key={x} x={x} y={y} width="2" height={h} rx="1" fill="currentColor" />;
      })}
    </svg>
  );
}

export default function DashboardPage() {
  const { user, profile, session, accessToken } = useAuth();
  const { isDark, isAuthenticatedTheme } = useTheme();
  const greeting = resolveGreetingNames(user, profile, session);

  const [rangePreset, setRangePreset] = useState('7d');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [logOpen, setLogOpen] = useState(false);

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

  const accentPrimary = isAuthenticatedTheme
    ? isDark ? '#ffb231' : '#974600'
    : isDark ? '#85f7be' : '#056644';
  const accentSoft = isAuthenticatedTheme
    ? isDark ? '#f2bc82' : '#d4822a'
    : isDark ? '#4db88a' : '#2f8a69';
  const accentDeep = isAuthenticatedTheme
    ? isDark ? '#8d5e1b' : '#5e3c11'
    : isDark ? '#25614a' : '#134031';

  const dailyChartData = useMemo(() => {
    if (!stats?.usage_by_date?.length) return [];
    return stats.usage_by_date.map((row) => {
      const quick = Number(row.quick_analysis || 0);
      const comp = Number(row.audio_comparison || 0);
      const comb = Number(row.combined_analysis || 0);
      const total = quick + comp + comb;
      return {
        date: row.date,
        label: rangePreset === '7d' ? formatShortDayLabel(row.date) : row.date.slice(5),
        total,
        quick_analysis: quick,
        audio_comparison: comp,
        combined_analysis: comb,
      };
    });
  }, [stats?.usage_by_date, rangePreset]);

  const breakdownRows = useMemo(() => {
    if (!stats) return [];
    return [
      { name: 'Likely genuine', value: Number(stats.likely_genuine_count || 0), color: accentPrimary },
      { name: 'Suspected AI', value: Number(stats.suspected_ai_count || 0), color: accentSoft },
      { name: 'Inconclusive', value: Number(stats.inconclusive_count || 0), color: accentDeep },
    ];
  }, [stats, accentPrimary, accentSoft, accentDeep]);

  const pieSlices = useMemo(() => breakdownRows.filter((d) => d.value > 0), [breakdownRows]);

  const axisColor = isDark ? '#989897' : '#68635c';
  const gridColor = isDark ? 'rgba(251, 248, 241, 0.08)' : 'rgba(23, 23, 23, 0.08)';
  const tooltipStyle = {
    backgroundColor: isDark ? '#111214' : '#fcf8f1',
    borderColor: isDark ? '#414143' : '#ccc6bf',
    color: isDark ? '#fbf8f1' : '#171717',
    borderRadius: '10px',
    fontSize: '12px',
  };

  const rangeLabelOptions = [
    { id: '7d', label: 'Last 7 days' },
    { id: '30d', label: 'Last 30 days' },
    { id: 'today', label: 'Today' },
    { id: 'all', label: 'All time' },
    { id: 'custom', label: 'Custom range' },
  ];

  const headerActions = (
    <div className="flex flex-wrap items-center gap-2.5">
      <select
        value={rangePreset}
        onChange={(e) => setRangePreset(e.target.value)}
        aria-label="Dashboard timeframe"
        data-testid="dash-range-select"
        className="vg-lr-select"
      >
        {rangeLabelOptions.map((opt) => (
          <option key={opt.id} value={opt.id}>
            {opt.label}
          </option>
        ))}
      </select>
      <button
        type="button"
        onClick={loadDashboard}
        disabled={loading}
        aria-label="Refresh dashboard"
        className="btn-secondary px-3 py-2 min-h-[40px]"
      >
        <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
      </button>
      <Link to="/quick-analysis" className="btn-primary py-2 px-4 min-h-[40px] text-xs sm:text-sm">
        <Plus className="h-4 w-4" />
        New analysis
      </Link>
    </div>
  );

  return (
    <div className="vg-page-bg pt-20 pb-20">
      <main className="page-shell relative z-10 max-w-[1200px] mx-auto space-y-6">
        <ListeningRoomHeader
          lead={greeting.hasRealName ? 'Welcome,' : 'Your'}
          accent={greeting.hasRealName ? greeting.firstWord : 'dashboard'}
          actions={headerActions}
        />

        {rangePreset === 'custom' && (
          <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--vg-sub)] pb-2 border-b border-[var(--vg-line-soft)]">
            <label className="flex items-center gap-2">
              From
              <input
                type="date"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
                className="vg-lr-select py-1.5"
              />
            </label>
            <label className="flex items-center gap-2">
              To
              <input
                type="date"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                className="vg-lr-select py-1.5"
              />
            </label>
          </div>
        )}

        {/* Distinct state handling: Error (never show fake 0 KPIs), Loading, Unauth, Success */}
        {errorMsg && (
          <ListeningErrorState
            title="Could not load dashboard metrics"
            message={errorMsg}
            onRetry={loadDashboard}
            retrying={loading}
            compact={Boolean(stats)}
          />
        )}

        {loading && !stats ? (
          <div className="py-20 text-center" data-testid="dashboard-loading">
            <div
              className="h-9 w-9 mx-auto mb-3 rounded-full border-2 border-[var(--vg-line)] animate-spin"
              style={{ borderTopColor: accentPrimary }}
            />
            <p className="text-sm text-[var(--vg-sub)]">Loading your account metrics...</p>
          </div>
        ) : !stats && !errorMsg ? (
          <div className="py-16 text-center border-b border-[var(--vg-line-soft)]">
            <p className="text-sm text-[var(--vg-sub)] mb-4">
              Sign in to view your personal analysis metrics.
            </p>
            <Link to="/login" className="btn-primary text-sm">Sign in</Link>
          </div>
        ) : stats ? (
          <>
            {/* Horizontal hairline 3-column KPI strip matching dashboard.png */}
            <section data-vg-reveal=""
              aria-label="Workspace totals"
              className="grid grid-cols-1 sm:grid-cols-3 border-b border-[var(--vg-line-soft)] sm:divide-x divide-y sm:divide-y-0 divide-[var(--vg-line-soft)]"
            >
              <div className="flex items-center gap-4 py-5 sm:py-6 sm:pr-6">
                <Activity className="h-7 w-7 flex-shrink-0" style={{ color: accentPrimary }} />
                <div>
                  <div className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-[var(--vg-fg)] leading-none">
                    <CountUp value={stats.total_analyses} />
                  </div>
                  <div className="text-xs sm:text-sm text-[var(--vg-sub)] mt-1">Analyses</div>
                </div>
              </div>

              <div className="flex items-center gap-4 py-5 sm:py-6 sm:px-6">
                <Layers className="h-7 w-7 flex-shrink-0" style={{ color: accentPrimary }} />
                <div>
                  <div className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-[var(--vg-fg)] leading-none">
                    <CountUp value={stats.audio_comparisons_count} />
                  </div>
                  <div className="text-xs sm:text-sm text-[var(--vg-sub)] mt-1">
                    Comparisons
                    {stats.combined_analysis_count > 0 && (
                      <span className="text-[var(--vg-muted)]"> · {stats.combined_analysis_count} combined</span>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-4 py-5 sm:py-6 sm:pl-6">
                <FileText className="h-7 w-7 flex-shrink-0" style={{ color: accentPrimary }} />
                <div>
                  <div className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-[var(--vg-fg)] leading-none">
                    <CountUp value={stats.total_saved_reports} />
                  </div>
                  <div className="text-xs sm:text-sm text-[var(--vg-sub)] mt-1">Saved reports</div>
                </div>
              </div>
            </section>

            {/* Two-column charts row with vertical hairline divider */}
            <section data-vg-reveal="" className="grid lg:grid-cols-[1.22fr_1fr] border-b border-[var(--vg-line-soft)] lg:divide-x divide-y lg:divide-y-0 divide-[var(--vg-line-soft)]">
              <div className="py-6 lg:pr-8 min-w-0">
                <h2 className="font-display text-lg font-bold text-[var(--vg-fg)] mb-4">
                  Daily analyses
                </h2>
                {dailyChartData.length === 0 ? (
                  <div className="h-56 flex flex-col items-center justify-center text-center text-sm text-[var(--vg-muted)] border border-dashed border-[var(--vg-line)] rounded-xl px-4">
                    No analyses recorded in this timeframe yet.
                  </div>
                ) : (
                  <div className="h-60 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={dailyChartData} margin={{ top: 20, right: 8, left: -24, bottom: 0 }}>
                        <CartesianGrid vertical={false} stroke={gridColor} />
                        <XAxis dataKey="label" stroke={axisColor} tickLine={false} axisLine={{ stroke: gridColor }} fontSize={12} />
                        <YAxis allowDecimals={false} stroke={axisColor} tickLine={false} axisLine={false} fontSize={11} />
                        <Tooltip
                          cursor={{ fill: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.04)' }}
                          contentStyle={tooltipStyle}
                          formatter={(val, name) => {
                            if (name === 'total') return [val, 'Total analyses'];
                            return [val, name];
                          }}
                          labelFormatter={(lbl, payload) => payload?.[0]?.payload?.date || lbl}
                        />
                        <Bar dataKey="total" name="total" fill={accentPrimary} radius={[4, 4, 0, 0]} maxBarSize={44} isAnimationActive={false}>
                          <LabelList dataKey="total" position="top" fill={isDark ? '#fbf8f1' : '#171717'} fontSize={12} fontWeight={600} />
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>

              <div className="py-6 lg:pl-8 min-w-0">
                <h2 className="font-display text-lg font-bold text-[var(--vg-fg)] mb-4">
                  Result breakdown
                </h2>
                {pieSlices.length === 0 ? (
                  <div className="h-56 flex items-center justify-center text-sm text-[var(--vg-muted)] border border-dashed border-[var(--vg-line)] rounded-xl px-4 text-center">
                    Run an analysis to see result distribution.
                  </div>
                ) : (
                  <div className="flex flex-col sm:flex-row items-center gap-6">
                    <div className="relative h-52 w-52 flex-shrink-0">
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie
                            data={pieSlices}
                            dataKey="value"
                            nameKey="name"
                            cx="50%"
                            cy="50%"
                            innerRadius={60}
                            outerRadius={88}
                            startAngle={90}
                            endAngle={-270}
                            stroke="none"
                            paddingAngle={1}
                            isAnimationActive={false}
                          >
                            {pieSlices.map((entry) => (
                              <Cell key={entry.name} fill={entry.color} />
                            ))}
                          </Pie>
                          <Tooltip contentStyle={tooltipStyle} />
                        </PieChart>
                      </ResponsiveContainer>
                      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                        <span className="font-display text-3xl font-bold text-[var(--vg-fg)] leading-none">
                          <CountUp value={stats.total_analyses} />
                        </span>
                        <span className="text-xs text-[var(--vg-sub)] mt-1">Analyses</span>
                      </div>
                    </div>

                    <div className="w-full flex-1 divide-y divide-[var(--vg-line-soft)]">
                      {breakdownRows.map((row) => (
                        <div key={row.name} className="flex items-center justify-between gap-3 py-3 text-sm">
                          <span className="flex items-center gap-2.5 text-[var(--vg-fg)]">
                            <span
                              className="h-3 w-3 rounded-[3px] flex-shrink-0"
                              style={{ backgroundColor: row.color }}
                              aria-hidden="true"
                            />
                            {row.name}
                          </span>
                          <span className="font-semibold tabular-nums text-[var(--vg-fg)]">{row.value}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </section>

            {/* Recent Activity hairline table matching dashboard.png */}
            <section data-vg-reveal="" className="space-y-2">
              <div className="flex items-center justify-between gap-3 pb-2">
                <h2 className="font-display text-lg font-bold text-[var(--vg-fg)]">Recent activity</h2>
                <Link
                  to="/history"
                  className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold hover:opacity-80 transition"
                  style={{ color: accentPrimary }}
                >
                  View history <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>

              {stats.recent_analyses.length === 0 ? (
                <div className="py-10 text-center text-sm text-[var(--vg-muted)] border-y border-[var(--vg-line-soft)]">
                  No recent analyses yet. Run Quick Voice Analysis to get started.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse min-w-[540px]">
                    <thead>
                      <tr className="border-b border-[var(--vg-line-soft)] text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--vg-muted)]">
                        <th className="py-2.5 pr-4">Recording</th>
                        <th className="py-2.5 px-4">Feature</th>
                        <th className="py-2.5 px-4">Status</th>
                        <th className="py-2.5 pl-4 text-right">Time</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--vg-line-soft)] text-sm">
                      {stats.recent_analyses.map((a) => {
                        const pill = classifyResultPill(a.analysis_result);
                        return (
                          <tr
                            key={a.id}
                            className="hover:bg-[var(--vg-subtle-bg)] transition-colors"
                          >
                            <td className="py-3.5 pr-4">
                              <Link
                                to={`/results/${a.id}`}
                                className="flex items-center gap-3 text-[var(--vg-fg)] hover:opacity-85 min-w-0"
                              >
                                <span
                                  className="h-7 w-7 rounded-md border flex items-center justify-center flex-shrink-0"
                                  style={{ borderColor: accentPrimary, color: accentPrimary }}
                                >
                                  <Play className="h-3.5 w-3.5 fill-current" />
                                </span>
                                <span className="text-[var(--vg-muted)]"><MiniWaveIcon /></span>
                                <span className="font-medium truncate max-w-[260px] sm:max-w-sm">
                                  {a.title || 'Voice analysis'}
                                </span>
                              </Link>
                            </td>
                            <td className="py-3.5 px-4 text-[var(--vg-sub)] whitespace-nowrap">
                              {formatFeatureLabel(a)}
                            </td>
                            <td className="py-3.5 px-4 whitespace-nowrap">
                              <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${pill.cls}`}>
                                {pill.label}
                              </span>
                            </td>
                            <td className="py-3.5 pl-4 text-right text-[var(--vg-sub)] whitespace-nowrap">
                              {formatFriendlyTime(a.created_at)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* Discreet account metadata + recent reports + expandable audit log */}
            <section data-vg-reveal="" className="pt-4 border-t border-[var(--vg-line-soft)] space-y-5">
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-[var(--vg-muted)]">
                <span>Downloads: <strong className="text-[var(--vg-fg)]">{stats.total_downloaded_reports}</strong></span>
                <span className="inline-flex items-center gap-1">
                  Favorites: <Star className="h-3 w-3 text-amber-400 fill-amber-400" />
                  <strong className="text-[var(--vg-fg)]">{stats.favorite_reports_count}</strong>
                </span>
                <span>Snapshot storage: <strong className="text-[var(--vg-fg)]">{formatFileSize(stats.storage_usage_bytes || 0)}</strong></span>
                {stats.most_used_feature && (
                  <span>Most used: <strong className="text-[var(--vg-fg)]">{stats.most_used_feature}</strong></span>
                )}
                {stats.last_activity_at && (
                  <span>Last activity: <strong className="text-[var(--vg-fg)]">{formatFriendlyTime(stats.last_activity_at)}</strong></span>
                )}
              </div>

              {stats.recent_reports?.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-sm">
                    <h3 className="font-semibold text-[var(--vg-fg)]">Recent reports</h3>
                    <Link to="/reports" className="text-xs font-medium hover:underline" style={{ color: accentPrimary }}>
                      Open My Reports
                    </Link>
                  </div>
                  <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-x-6 divide-y sm:divide-y-0 divide-[var(--vg-line-soft)]">
                    {stats.recent_reports.slice(0, 6).map((r) => (
                      <Link
                        key={r.id}
                        to="/reports"
                        className="flex items-center justify-between gap-2 py-2.5 border-b border-[var(--vg-line-soft)] text-xs hover:opacity-80 transition"
                      >
                        <span className="truncate font-medium text-[var(--vg-fg)]">{r.title}</span>
                        <span className="font-mono text-[var(--vg-muted)] flex-shrink-0">{r.report_code}</span>
                      </Link>
                    ))}
                  </div>
                </div>
              )}

              {stats.recent_activity?.length > 0 && (
                <div>
                  <button
                    type="button"
                    onClick={() => setLogOpen((o) => !o)}
                    aria-expanded={logOpen}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--vg-sub)] hover:text-[var(--vg-fg)] transition"
                  >
                    <span>Workspace activity log ({stats.recent_activity.length})</span>
                    <ChevronDown className={`h-3.5 w-3.5 transition-transform ${logOpen ? 'rotate-180' : ''}`} />
                  </button>
                  {logOpen && (
                    <div className="mt-3 divide-y divide-[var(--vg-line-soft)] border-y border-[var(--vg-line-soft)] max-h-64 overflow-y-auto">
                      {stats.recent_activity.map((ev) => (
                        <div key={ev.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="text-[var(--vg-fg)]">
                            <span className="uppercase tracking-wider font-semibold mr-2" style={{ color: accentPrimary }}>
                              {String(ev.event_type || '').replace(/_/g, ' ')}
                            </span>
                            {ev.summary}
                          </span>
                          <span className="text-[var(--vg-muted)]">{formatFriendlyTime(ev.created_at)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </section>
          </>
        ) : null}
      </main>
    </div>
  );
}
