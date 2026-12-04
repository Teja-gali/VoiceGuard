import { useState, useEffect } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  User,
  Mail,
  Shield,
  Edit2,
  Save,
  X,
  LogOut,
  ChevronRight,
  Calendar,
  CheckCircle2,
  AlertTriangle,
  Sun,
  Moon,
  Trash2,
  FileSpreadsheet,
  Sliders,
  Database,
  Layers,
  AudioLines,
  FileText,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { deleteAllAnalysisHistory, exportHistoryCsv } from '../services/historyApi';
import {
  deleteAllReports,
  deleteMyAccount,
  getPreferences,
  getWorkspaceDashboard,
  updatePreferences,
} from '../services/workspaceApi';
import { formatDateTime, formatFileSize } from '../utils';
import { resolveDisplayUsername } from './HomePage';

export default function ProfilePage() {
  const navigate = useNavigate();
  const {
    user,
    profile,
    session,
    accessToken,
    loading: authLoading,
    profileSyncError,
    updateProfile,
    logout,
  } = useAuth();
  const {
    isDark,
    setThemePreference,
    backgroundAnimations,
    setBackgroundAnimations,
    reducedMotion,
    setReducedMotionPreference,
  } = useTheme();

  const [editing, setEditing] = useState(false);
  const [fullName, setFullName] = useState('');
  const [avatarUrl, setAvatarUrl] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState('');
  const [saveError, setSaveError] = useState('');

  const [prefs, setPrefs] = useState({
    auto_save_analyses: true,
    auto_save_reports: true,
    background_animations: backgroundAnimations,
    reduced_motion: reducedMotion,
  });
  const [dashboardStats, setDashboardStats] = useState(null);
  const [prefBusy, setPrefBusy] = useState(false);

  const [confirmClearHistory, setConfirmClearHistory] = useState(false);
  const [confirmClearReports, setConfirmClearReports] = useState(false);
  const [confirmDeleteAccount, setConfirmDeleteAccount] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const [deletePhrase, setDeletePhrase] = useState('');
  const [deletingAccount, setDeletingAccount] = useState(false);

  useEffect(() => {
    let active = true;
    if (!accessToken) {
      setDashboardStats(null);
      return undefined;
    }
    getWorkspaceDashboard(accessToken, { rangePreset: 'all' })
      .then((data) => {
        if (active) setDashboardStats(data);
      })
      .catch(() => {});
    getPreferences(accessToken)
      .then((p) => {
        if (active && p) setPrefs(p);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [accessToken]);

  useEffect(() => {
    setFullName(profile?.full_name || user?.full_name || user?.name || '');
    setAvatarUrl(profile?.avatar_url || user?.avatar_url || '');
  }, [profile?.full_name, profile?.avatar_url, user?.full_name, user?.name, user?.avatar_url]);

  const handleSave = async () => {
    setSaveError('');
    setSaveMessage('');
    setSaving(true);
    try {
      await updateProfile({
        full_name: fullName.trim() || null,
        avatar_url: avatarUrl.trim() || null,
      });
      setEditing(false);
      setSaveMessage('Profile saved to Supabase PostgreSQL.');
    } catch (err) {
      setSaveError(err?.message || 'Unable to update profile.');
    } finally {
      setSaving(false);
    }
  };

  const handleCancelEdit = () => {
    setFullName(profile?.full_name || user?.full_name || user?.name || '');
    setAvatarUrl(profile?.avatar_url || user?.avatar_url || '');
    setSaveError('');
    setEditing(false);
  };

  const handleTogglePreference = async (key, nextVal) => {
    if (!accessToken) return;
    setPrefBusy(true);
    setSaveError('');
    try {
      const updated = await updatePreferences(accessToken, { [key]: nextVal });
      setPrefs(updated);
      if (key === 'background_animations') setBackgroundAnimations(nextVal);
      if (key === 'reduced_motion') setReducedMotionPreference(nextVal);
      setSaveMessage('Settings updated.');
    } catch (err) {
      setSaveError(err?.message || 'Unable to update settings.');
    } finally {
      setPrefBusy(false);
    }
  };

  const handleExportCsv = async () => {
    if (!accessToken) return;
    setSaveError('');
    try {
      const { blob, filename } = await exportHistoryCsv(accessToken);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
      setSaveMessage(`Exported ${filename}.`);
    } catch (err) {
      setSaveError(err?.message || 'Unable to export analysis history CSV.');
    }
  };

  const handleClearAllHistory = async () => {
    if (!accessToken) return;
    setSaveError('');
    try {
      const res = await deleteAllAnalysisHistory(accessToken);
      setConfirmClearHistory(false);
      setSaveMessage(`Deleted ${res?.deleted_count ?? 0} analysis history records.`);
      const nextDash = await getWorkspaceDashboard(accessToken, { rangePreset: 'all' }).catch(() => null);
      if (nextDash) setDashboardStats(nextDash);
    } catch (err) {
      setSaveError(err?.message || 'Unable to delete analysis history.');
    }
  };

  const handleClearAllReports = async () => {
    if (!accessToken) return;
    setSaveError('');
    try {
      const res = await deleteAllReports(accessToken);
      setConfirmClearReports(false);
      setSaveMessage(`Deleted ${res?.deleted_count ?? 0} saved report snapshots.`);
      const nextDash = await getWorkspaceDashboard(accessToken, { rangePreset: 'all' }).catch(() => null);
      if (nextDash) setDashboardStats(nextDash);
    } catch (err) {
      setSaveError(err?.message || 'Unable to delete saved reports.');
    }
  };

  const handleDeleteAccount = async (e) => {
    e.preventDefault();
    if (!accessToken) return;
    setDeletingAccount(true);
    setSaveError('');
    try {
      await deleteMyAccount(accessToken, {
        password: (user?.provider || 'email') === 'email' ? deletePassword : null,
        confirmationPhrase: deletePhrase.trim(),
      });
      navigate('/home', { replace: true });
      await logout();
    } catch (err) {
      setSaveError(err?.message || 'Account deletion failed. Verify your credentials and try again.');
      setDeletingAccount(false);
    }
  };

  const handleLogout = async () => {
    await logout();
    navigate('/home');
  };

  if (authLoading) {
    return (
      <div className="min-h-screen bg-black text-white flex items-center justify-center">
        <div className="h-12 w-12 rounded-full border-4 border-white/10 border-t-brand-400 animate-spin" />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-black text-white flex items-center justify-center px-6">
        <div className="glass-card p-8 max-w-md text-center">
          <Shield className="h-14 w-14 text-white/30 mx-auto mb-4" />
          <h1 className="text-2xl font-bold mb-2">Not Signed In</h1>
          <p className="text-white/65 mb-6 text-sm">Please sign in to access Profile &amp; Settings.</p>
          <div className="flex gap-3 justify-center">
            <Link to="/login" className="btn-secondary">Sign In</Link>
            <Link to="/register" className="btn-primary">Register</Link>
          </div>
        </div>
      </div>
    );
  }

  const displayName = resolveDisplayUsername(user, profile, session);
  const createdAt = profile?.created_at || user.created_at;
  const isPasswordAccount = (user.provider || 'email').toLowerCase() === 'email';

  return (
    <div className="vg-page-bg text-white pt-24 pb-20">
      <main className="page-shell relative z-10 max-w-6xl mx-auto">
        <div className="light-band-glass p-6 sm:p-8 mb-8">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div>
              <div className="eyebrow mb-3">Account &amp; Workspace Preferences</div>
              <h1 className="font-display text-3xl sm:text-5xl font-black text-white mb-2">
                Profile &amp; Settings
              </h1>
              <p className="text-white/80 text-sm sm:text-base">
                Manage your profile identity, appearance, automatic saving controls, data export, and privacy.
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <Link to="/dashboard" className="btn-secondary text-sm">
                Dashboard
              </Link>
              <button type="button" onClick={handleLogout} className="btn-danger text-sm">
                <LogOut className="h-4 w-4" /> Logout
              </button>
            </div>
          </div>
        </div>

        {profileSyncError && (
          <div role="alert" className="mb-6 p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-sm flex items-start gap-2.5">
            <AlertTriangle className="h-5 w-5 flex-shrink-0 mt-0.5" />
            <span>Profile sync warning: {profileSyncError}</span>
          </div>
        )}

        {saveMessage && (
          <div className="mb-6 p-4 rounded-xl bg-brand-500/15 border border-brand-400/35 text-white text-sm flex items-center gap-2.5">
            <CheckCircle2 className="h-5 w-5 text-brand-300 flex-shrink-0" />
            <span>{saveMessage}</span>
          </div>
        )}

        {saveError && (
          <div role="alert" className="mb-6 p-4 rounded-xl bg-red-500/15 border border-red-500/35 text-red-200 text-sm flex items-center gap-2.5">
            <AlertTriangle className="h-5 w-5 flex-shrink-0" />
            <span>{saveError}</span>
          </div>
        )}

        <div className="grid lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-6">
            {/* Profile Details */}
            <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} className="glass-card p-6">
              <div className="flex items-start gap-4 mb-6">
                {user.avatar_url && !editing ? (
                  <img
                    src={user.avatar_url}
                    alt={displayName}
                    className="h-16 w-16 rounded-2xl object-cover border border-white/15 flex-shrink-0"
                  />
                ) : (
                  <div className="h-16 w-16 rounded-2xl bg-brand-500/20 flex items-center justify-center flex-shrink-0">
                    <User className="h-8 w-8 text-brand-300" />
                  </div>
                )}

                <div className="flex-1 min-w-0">
                  {editing ? (
                    <div className="space-y-3">
                      <div>
                        <label htmlFor="profile-full-name" className="block text-xs text-white/75 mb-1 font-medium">
                          Preferred Display Name (Homepage Greeting)
                        </label>
                        <input
                          id="profile-full-name"
                          type="text"
                          value={fullName}
                          onChange={(e) => setFullName(e.target.value)}
                          placeholder="Preferred display name"
                          className="input-field text-base font-semibold"
                        />
                      </div>
                      <div>
                        <label htmlFor="profile-avatar-url" className="block text-xs text-white/60 mb-1">
                          Avatar URL (optional https:// URL)
                        </label>
                        <input
                          id="profile-avatar-url"
                          type="url"
                          value={avatarUrl}
                          onChange={(e) => setAvatarUrl(e.target.value)}
                          placeholder="https://example.com/avatar.png"
                          className="input-field text-sm"
                        />
                      </div>
                    </div>
                  ) : (
                    <>
                      <h2 data-testid="profile-display-name" className="text-2xl font-bold text-white truncate">
                        {displayName}
                      </h2>
                      <p className="text-white/70 text-sm flex items-center gap-2 mt-1">
                        <Mail className="h-4 w-4 text-brand-300 flex-shrink-0" />
                        <span data-testid="profile-email">{user.email}</span>
                      </p>
                      <div className="flex flex-wrap items-center gap-2 mt-3">
                        <span className="px-3 py-1 text-xs rounded-full bg-brand-500/20 border border-brand-400/35 text-white font-medium">
                          Authenticated Orange Workspace
                        </span>
                        <span className="px-3 py-1 text-xs rounded-full bg-white/[0.06] border border-white/10 text-white/75 capitalize">
                          Provider: {user.provider || 'email'}
                        </span>
                      </div>
                    </>
                  )}
                </div>

                {editing ? (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={handleSave}
                      disabled={saving}
                      aria-label="Save profile"
                      className="p-2.5 rounded-xl bg-brand-600 hover:bg-brand-500 text-white transition disabled:opacity-50"
                    >
                      <Save className="h-5 w-5" />
                    </button>
                    <button
                      type="button"
                      onClick={handleCancelEdit}
                      disabled={saving}
                      aria-label="Cancel profile edit"
                      className="p-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white transition"
                    >
                      <X className="h-5 w-5" />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setSaveMessage('');
                      setSaveError('');
                      setEditing(true);
                    }}
                    aria-label="Edit profile"
                    className="p-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-white/80 hover:text-white transition"
                  >
                    <Edit2 className="h-5 w-5" />
                  </button>
                )}
              </div>

              <div className="grid sm:grid-cols-2 gap-4">
                <div className="p-4 rounded-xl bg-black/25 border border-white/10">
                  <div className="text-xs text-white/55 mb-1 flex items-center gap-1.5">
                    <Calendar className="h-3.5 w-3.5 text-brand-300" />
                    Account Created
                  </div>
                  <div className="text-sm font-semibold text-white">
                    {createdAt ? formatDateTime(createdAt) : 'N/A'}
                  </div>
                </div>
                <div className="p-4 rounded-xl bg-black/25 border border-white/10">
                  <div className="text-xs text-white/55 mb-1 flex items-center gap-1.5">
                    <Database className="h-3.5 w-3.5 text-brand-300" />
                    Workspace Storage Used
                  </div>
                  <div className="text-sm font-semibold text-white">
                    {dashboardStats ? formatFileSize(dashboardStats.storage_usage_bytes || 0) : 'Calculating...'}
                  </div>
                </div>
              </div>
            </motion.div>

            {/* Appearance Settings */}
            <div className="glass-card p-6 space-y-4">
              <h2 className="text-lg font-bold text-white flex items-center gap-2">
                <Sliders className="h-5 w-5 text-brand-300" />
                Appearance &amp; Motion Preferences
              </h2>
              <p className="text-xs text-white/70">
                Decorative wave colors switch automatically between guest green and authenticated orange.
              </p>

              <div className="grid sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setThemePreference('light')}
                  className={`p-3.5 rounded-xl border text-left flex items-center justify-between transition ${
                    !isDark ? 'bg-brand-500/25 border-brand-400' : 'bg-black/25 border-white/15 hover:bg-white/[0.06]'
                  }`}
                >
                  <div>
                    <div className="text-sm font-semibold text-white">Light Mode</div>
                    <div className="text-xs text-white/65">Bright surface with visible ambient waves</div>
                  </div>
                  <Sun className="h-5 w-5 text-brand-300" />
                </button>
                <button
                  type="button"
                  onClick={() => setThemePreference('dark')}
                  className={`p-3.5 rounded-xl border text-left flex items-center justify-between transition ${
                    isDark ? 'bg-brand-500/25 border-brand-400' : 'bg-black/25 border-white/15 hover:bg-white/[0.06]'
                  }`}
                >
                  <div>
                    <div className="text-sm font-semibold text-white">Dark Mode</div>
                    <div className="text-xs text-white/65">High-contrast obsidian workspace</div>
                  </div>
                  <Moon className="h-5 w-5 text-brand-300" />
                </button>
              </div>

              <div className="space-y-3 pt-2">
                <label className="flex items-center justify-between gap-4 p-3 rounded-xl bg-black/25 border border-white/10 cursor-pointer">
                  <div>
                    <div className="text-sm font-semibold text-white">Background Wave Animation</div>
                    <div className="text-xs text-white/65">Render ambient acoustic wave layers in light &amp; dark modes</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(prefs.background_animations)}
                    disabled={prefBusy}
                    onChange={(e) => handleTogglePreference('background_animations', e.target.checked)}
                    className="h-5 w-5 accent-brand-500"
                  />
                </label>

                <label className="flex items-center justify-between gap-4 p-3 rounded-xl bg-black/25 border border-white/10 cursor-pointer">
                  <div>
                    <div className="text-sm font-semibold text-white">Reduced Motion Mode</div>
                    <div className="text-xs text-white/65">Draw static background waves without continuous motion</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(prefs.reduced_motion)}
                    disabled={prefBusy}
                    onChange={(e) => handleTogglePreference('reduced_motion', e.target.checked)}
                    className="h-5 w-5 accent-brand-500"
                  />
                </label>
              </div>
            </div>

            {/* Data & Privacy Controls */}
            <div className="glass-card p-6 space-y-5" data-testid="data-privacy-card">
              <h2 className="text-lg font-bold text-white flex items-center gap-2">
                <Shield className="h-5 w-5 text-brand-300" />
                Data, Auto-Saving &amp; Privacy Controls
              </h2>

              <div className="space-y-3">
                <label className="flex items-center justify-between gap-4 p-3.5 rounded-xl bg-black/25 border border-white/10 cursor-pointer">
                  <div>
                    <div className="text-sm font-semibold text-white">Automatically Save Analyses</div>
                    <div className="text-xs text-white/65">
                      Automatically stores verified Quick Analysis and Audio Comparison results to History (raw audio and voiceprints are never stored).
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    data-testid="toggle-autosave-analyses"
                    checked={Boolean(prefs.auto_save_analyses)}
                    disabled={prefBusy}
                    onChange={(e) => handleTogglePreference('auto_save_analyses', e.target.checked)}
                    className="h-5 w-5 accent-brand-500 flex-shrink-0"
                  />
                </label>

                <label className="flex items-center justify-between gap-4 p-3.5 rounded-xl bg-black/25 border border-white/10 cursor-pointer">
                  <div>
                    <div className="text-sm font-semibold text-white">Automatically Save Reports</div>
                    <div className="text-xs text-white/65">
                      Saves private reproducible A4 PDF snapshots to My Reports whenever you generate and download a report.
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    data-testid="toggle-autosave-reports"
                    checked={Boolean(prefs.auto_save_reports)}
                    disabled={prefBusy}
                    onChange={(e) => handleTogglePreference('auto_save_reports', e.target.checked)}
                    className="h-5 w-5 accent-brand-500 flex-shrink-0"
                  />
                </label>
              </div>

              <div className="p-3.5 rounded-xl bg-white/[0.04] border border-white/10 text-xs text-white/80 space-y-1">
                <div className="font-semibold text-white">Deletion Scope Policy:</div>
                <div>&bull; <strong>Delete All History:</strong> clears saved analysis rows &amp; feedback; keeps My Reports snapshots intact.</div>
                <div>&bull; <strong>Delete All Reports:</strong> clears saved PDF report snapshots; keeps Analysis History intact.</div>
                <div>&bull; <strong>Delete Account:</strong> requires re-authentication and permanently deletes your profile, preferences, feedback, history, reports, activity log, and Supabase Auth identity.</div>
              </div>

              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={handleExportCsv}
                  data-testid="profile-export-csv-btn"
                  className="btn-secondary text-xs"
                >
                  <FileSpreadsheet className="h-4 w-4" /> Export Analysis History (CSV)
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClearHistory(true)}
                  className="btn-secondary text-xs text-amber-200 border-amber-400/35"
                >
                  <Trash2 className="h-4 w-4" /> Delete All History
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClearReports(true)}
                  className="btn-secondary text-xs text-amber-200 border-amber-400/35"
                >
                  <Trash2 className="h-4 w-4" /> Delete All Reports
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteAccount(true)}
                  data-testid="open-delete-account-btn"
                  className="btn-danger text-xs ml-auto"
                >
                  <Trash2 className="h-4 w-4" /> Delete Account
                </button>
              </div>

              {confirmClearHistory && (
                <div className="p-4 rounded-xl bg-amber-500/15 border border-amber-400/40 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <span>Confirm permanently deleting all saved analysis history records?</span>
                  <div className="flex gap-2">
                    <button type="button" onClick={() => setConfirmClearHistory(false)} className="px-3 py-1.5 rounded-lg bg-white/10">Cancel</button>
                    <button type="button" onClick={handleClearAllHistory} className="px-3 py-1.5 rounded-lg bg-red-600 text-white font-semibold">Confirm</button>
                  </div>
                </div>
              )}

              {confirmClearReports && (
                <div className="p-4 rounded-xl bg-amber-500/15 border border-amber-400/40 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <span>Confirm permanently deleting all saved PDF report snapshots?</span>
                  <div className="flex gap-2">
                    <button type="button" onClick={() => setConfirmClearReports(false)} className="px-3 py-1.5 rounded-lg bg-white/10">Cancel</button>
                    <button type="button" onClick={handleClearAllReports} className="px-3 py-1.5 rounded-lg bg-red-600 text-white font-semibold">Confirm</button>
                  </div>
                </div>
              )}

              {confirmDeleteAccount && (
                <form
                  onSubmit={handleDeleteAccount}
                  data-testid="delete-account-form"
                  className="p-5 rounded-xl bg-red-950/60 border border-red-400/45 space-y-3"
                >
                  <h3 className="text-sm font-bold text-red-200">
                    Permanent Account Deletion (Re-authentication Required)
                  </h3>
                  <p className="text-xs text-red-100/80">
                    All private analysis records, feedback, reports, activity logs, profile data,
                    and your login identity will be permanently removed.
                  </p>
                  {isPasswordAccount && (
                    <div>
                      <label className="block text-xs text-white/80 mb-1">
                        Confirm Your Current Password
                      </label>
                      <input
                        type="password"
                        required
                        value={deletePassword}
                        onChange={(e) => setDeletePassword(e.target.value)}
                        data-testid="delete-account-password"
                        placeholder="Enter password to re-authenticate"
                        className="input-field py-2 text-xs"
                      />
                    </div>
                  )}
                  <div>
                    <label className="block text-xs text-white/80 mb-1">
                      Type <span className="font-mono text-white">DELETE MY ACCOUNT</span> to confirm
                    </label>
                    <input
                      type="text"
                      required
                      value={deletePhrase}
                      onChange={(e) => setDeletePhrase(e.target.value)}
                      data-testid="delete-account-phrase"
                      placeholder="DELETE MY ACCOUNT"
                      className="input-field py-2 text-xs font-mono"
                    />
                  </div>
                  <div className="flex gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmDeleteAccount(false);
                        setDeletePassword('');
                        setDeletePhrase('');
                      }}
                      className="btn-secondary py-2 px-4 text-xs"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={deletingAccount}
                      data-testid="confirm-delete-account-btn"
                      className="btn py-2 px-4 text-xs bg-red-600 hover:bg-red-500 text-white font-semibold"
                    >
                      {deletingAccount ? 'Deleting Account...' : 'Permanently Delete Account'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>

          {/* Right column: Workspace Links & Security */}
          <div className="space-y-6">
            <div className="glass-card p-6">
              <h2 className="text-lg font-bold text-white mb-4">Workspace Navigation</h2>
              <div className="space-y-2">
                {[
                  { to: '/quick-analysis', label: 'Quick Voice Analysis', Icon: Shield },
                  { to: '/audio-comparison', label: 'Audio Comparison', Icon: AudioLines },
                  { to: '/dashboard', label: 'Dashboard', Icon: Layers },
                  { to: '/history', label: 'Analysis History', Icon: Calendar },
                  { to: '/reports', label: 'My Reports', Icon: FileText },
                ].map(({ to, label, Icon }) => (
                  <Link
                    key={to}
                    to={to}
                    className="flex items-center justify-between p-3 rounded-xl bg-white/[0.04] border border-white/15 hover:bg-white/[0.08] transition group"
                  >
                    <div className="flex items-center gap-3">
                      <div className="h-9 w-9 rounded-lg bg-brand-500/20 flex items-center justify-center">
                        <Icon className="h-4 w-4 text-brand-300" />
                      </div>
                      <span className="text-white font-medium text-sm">{label}</span>
                    </div>
                    <ChevronRight className="h-5 w-5 text-white/50 group-hover:text-white" />
                  </Link>
                ))}
              </div>
            </div>

            <div className="glass-card p-6">
              <h2 className="text-lg font-bold text-white mb-4">Security</h2>
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => navigate('/forgot-password')}
                  className="flex items-center gap-3 p-3 rounded-xl bg-white/[0.04] border border-white/10 hover:bg-white/[0.08] transition w-full text-left text-sm"
                >
                  <User className="h-5 w-5 text-brand-300" />
                  <span className="text-white/85">Change / Reset Password</span>
                </button>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="flex items-center gap-3 p-3 rounded-xl bg-red-500/15 border border-red-400/25 hover:bg-red-500/25 text-red-200 transition w-full text-sm"
                >
                  <LogOut className="h-5 w-5" />
                  <span>Logout</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
