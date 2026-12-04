import { useState, useEffect } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  User,
  Mail,
  Shield,
  Brain,
  Fingerprint,
  Edit2,
  Save,
  X,
  LogOut,
  ChevronRight,
  Clock,
  Calendar,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { getHistoryDashboard } from '../services/historyApi';
import { formatDateTime } from '../utils';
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

  const [editing, setEditing] = useState(false);
  const [fullName, setFullName] = useState('');
  const [avatarUrl, setAvatarUrl] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState('');
  const [saveError, setSaveError] = useState('');
  const [dashboardStats, setDashboardStats] = useState(null);
  const [dashboardError, setDashboardError] = useState('');

  useEffect(() => {
    let active = true;
    if (!accessToken) {
      setDashboardStats(null);
      return undefined;
    }
    getHistoryDashboard(accessToken, { limit: 3 })
      .then((data) => {
        if (active) {
          setDashboardStats(data);
          setDashboardError('');
        }
      })
      .catch((err) => {
        if (active) setDashboardError(err?.message || 'Unable to load dashboard stats.');
      });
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

  const handleLogout = async () => {
    await logout();
    navigate('/home');
  };

  if (authLoading) {
    return (
      <div className="min-h-screen bg-black text-white flex items-center justify-center">
        <div className="text-center">
          <div className="relative h-12 w-12 mx-auto mb-4">
            <div className="absolute inset-0 rounded-full bg-brand-500/20 blur-xl animate-pulse" />
            <div className="relative h-12 w-12 rounded-full border-4 border-white/10 border-t-brand-400 animate-spin" />
          </div>
          <p className="text-white/60 text-sm">Loading profile...</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-black text-white flex items-center justify-center">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="text-center px-8"
        >
          <Shield className="h-16 w-16 text-white/20 mx-auto mb-4" />
          <h1 className="text-2xl font-bold text-white mb-2">Not Signed In</h1>
          <p className="text-white/60 mb-6">Please sign in to view your profile.</p>
          <div className="flex gap-4 justify-center">
            <Link to="/login" className="btn-secondary">
              Sign In
            </Link>
            <Link to="/register" className="btn-primary">
              Create Account
            </Link>
          </div>
        </motion.div>
      </div>
    );
  }

  const displayName = resolveDisplayUsername(user, profile, session);
  const createdAt = profile?.created_at || user.created_at;

  return (
    <div className="vg-page-bg text-white pt-24 pb-20">
      <main className="page-shell relative z-10 max-w-6xl mx-auto">
        <div className="light-band-glass p-6 sm:p-8 mb-8">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div>
              <div className="eyebrow mb-3">Authenticated Profile</div>
              <h1 className="font-display text-3xl sm:text-5xl font-black text-white mb-2">
                Profile Dashboard
              </h1>
              <p className="text-white/80 text-sm sm:text-base">
                Manage your VoiceGuard profile and homepage greeting name backed by Supabase.
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <Link to="/home" className="btn-secondary text-sm">
                Back to Home
              </Link>
              <button type="button" onClick={handleLogout} className="btn-danger text-sm">
                <LogOut className="h-4 w-4" /> Sign Out
              </button>
            </div>
          </div>
        </div>

        {profileSyncError && (
          <div
            role="alert"
            className="mb-6 p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-sm flex items-start gap-2.5"
          >
            <AlertTriangle className="h-5 w-5 flex-shrink-0 mt-0.5" />
            <span>
              Profile sync warning: {profileSyncError} Displaying verified Supabase session details.
            </span>
          </div>
        )}

        {saveMessage && (
          <div className="mb-6 p-4 rounded-xl bg-brand-500/10 border border-brand-500/30 text-brand-300 text-sm flex items-center gap-2.5">
            <CheckCircle2 className="h-5 w-5 flex-shrink-0" />
            <span>{saveMessage}</span>
          </div>
        )}

        {saveError && (
          <div
            role="alert"
            className="mb-6 p-4 rounded-xl bg-red-500/10 border border-red-500/30 text-red-300 text-sm flex items-center gap-2.5"
          >
            <AlertTriangle className="h-5 w-5 flex-shrink-0" />
            <span>{saveError}</span>
          </div>
        )}

        <div className="grid lg:grid-cols-3 gap-6">
          {/* Left column: Profile card */}
          <div className="lg:col-span-2 space-y-6">
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              className="glass-card p-6"
            >
              <div className="flex items-start gap-4 mb-6">
                {user.avatar_url && !editing ? (
                  <img
                    src={user.avatar_url}
                    alt={displayName}
                    className="h-16 w-16 rounded-2xl object-cover border border-white/15 flex-shrink-0"
                  />
                ) : (
                  <div className="h-16 w-16 rounded-2xl bg-brand-500/20 flex items-center justify-center flex-shrink-0">
                    <User className="h-8 w-8 text-brand-400" />
                  </div>
                )}

                <div className="flex-1 min-w-0">
                  {editing ? (
                    <div className="space-y-3">
                      <div>
                        <label
                          htmlFor="profile-full-name"
                          className="block text-xs text-white/75 mb-1 font-medium"
                        >
                          Preferred Display Name (used for Homepage Greeting)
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
                        <label
                          htmlFor="profile-avatar-url"
                          className="block text-xs text-white/50 mb-1"
                        >
                          Avatar URL (optional https:// URL)
                        </label>
                        <input
                          id="profile-avatar-url"
                          type="url"
                          value={avatarUrl}
                          onChange={(e) => setAvatarUrl(e.target.value)}
                          placeholder="https://example.com/avatar.png"
                          className="w-full text-sm text-white bg-white/[0.04] border border-white/15 rounded-xl px-3 py-2 focus:outline-none focus:border-brand-500"
                        />
                      </div>
                    </div>
                  ) : (
                    <>
                      <h2
                        data-testid="profile-display-name"
                        className="text-2xl font-bold text-white truncate"
                      >
                        {displayName}
                      </h2>
                      <p className="text-white/65 text-sm flex items-center gap-2 mt-1">
                        <Mail className="h-4 w-4 text-brand-400 flex-shrink-0" />
                        <span data-testid="profile-email">{user.email}</span>
                      </p>
                      <div className="flex flex-wrap items-center gap-2 mt-3">
                        <span className="px-3 py-1 text-xs rounded-full bg-brand-500/20 border border-brand-500/30 text-brand-300 font-medium">
                          Supabase Authenticated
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
                      onClick={handleSave}
                      disabled={saving}
                      aria-label="Save profile"
                      className="p-2 rounded-xl bg-brand-600 hover:bg-brand-500 text-white transition disabled:opacity-50"
                    >
                      <Save className="h-5 w-5" />
                    </button>
                    <button
                      onClick={handleCancelEdit}
                      disabled={saving}
                      aria-label="Cancel profile edit"
                      className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white transition"
                    >
                      <X className="h-5 w-5" />
                    </button>
                  </div>
                ) : (
                  <button
                    onClick={() => {
                      setSaveMessage('');
                      setSaveError('');
                      setEditing(true);
                    }}
                    aria-label="Edit profile"
                    className="p-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] text-white/70 hover:text-white transition"
                  >
                    <Edit2 className="h-5 w-5" />
                  </button>
                )}
              </div>

              {/* Account Details Grid */}
              <div className="grid sm:grid-cols-2 gap-4 mt-6">
                <div className="p-4 rounded-xl bg-white/[0.03] border border-white/10">
                  <div className="text-xs text-white/50 mb-1 flex items-center gap-1.5">
                    <Calendar className="h-3.5 w-3.5 text-brand-400" />
                    Account Created
                  </div>
                  <div className="text-sm font-semibold text-white">
                    {createdAt ? formatDateTime(createdAt) : '—'}
                  </div>
                </div>
                <div className="p-4 rounded-xl bg-white/[0.03] border border-white/10">
                  <div className="text-xs text-white/50 mb-1 flex items-center gap-1.5">
                    <Shield className="h-3.5 w-3.5 text-brand-400" />
                    User ID
                  </div>
                  <div className="text-xs font-mono text-white/80 break-all">{user.id}</div>
                </div>
              </div>
            </motion.div>

            {/* Real Dashboard Stats & History Card */}
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.1 }}
              className="glass-card p-6"
            >
              <h2 className="text-lg font-bold text-white mb-3 flex items-center gap-2">
                <Clock className="h-5 w-5 text-brand-400" />
                Saved Analysis Dashboard
              </h2>

              {dashboardError && (
                <p className="text-xs text-amber-200 mb-3">{dashboardError}</p>
              )}

              {dashboardStats && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-4">
                  <div className="p-3 rounded-xl bg-black/25 border border-white/10">
                    <div className="text-[11px] text-white/65">Saved Runs</div>
                    <div className="text-xl font-bold text-white">{dashboardStats.total_saved ?? 0}</div>
                  </div>
                  <div className="p-3 rounded-xl bg-black/25 border border-white/10">
                    <div className="text-[11px] text-white/65">Genuine</div>
                    <div className="text-xl font-bold text-brand-300">{dashboardStats.genuine_count ?? 0}</div>
                  </div>
                  <div className="p-3 rounded-xl bg-black/25 border border-white/10">
                    <div className="text-[11px] text-white/65">Spoof Flagged</div>
                    <div className="text-xl font-bold text-red-300">{dashboardStats.spoof_flagged_count ?? 0}</div>
                  </div>
                  <div className="p-3 rounded-xl bg-black/25 border border-white/10">
                    <div className="text-[11px] text-white/65">Speaker / Combined</div>
                    <div className="text-xl font-bold text-white">
                      {(dashboardStats.speaker_verification_count ?? 0) + (dashboardStats.combined_count ?? 0)}
                    </div>
                  </div>
                </div>
              )}

              <p className="text-sm text-white/75 leading-relaxed mb-4">
                Your verified AASIST, ECAPA-TDNN, and Combined results are saved to your Supabase account
                only when you click <strong>Save to History</strong>. Raw audio and visual canvases are never stored.
              </p>
              <div className="flex flex-wrap gap-3">
                <Link to="/history" className="btn-primary inline-flex text-sm">
                  View Saved History
                </Link>
                <Link to="/quick-analysis" className="btn-secondary inline-flex text-sm">
                  Open Quick Voice Analysis
                </Link>
              </div>
            </motion.div>
          </div>

          {/* Right column: quick actions */}
          <div className="space-y-6">
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.2 }}
              className="glass-card p-6"
            >
              <h2 className="text-lg font-bold text-white mb-4">Quick Actions</h2>
              <div className="space-y-2">
                <Link
                  to="/quick-analysis"
                  className="flex items-center justify-between p-3 rounded-xl bg-white/[0.04] border border-white/15 hover:bg-white/[0.08] transition group"
                >
                  <div className="flex items-center gap-3">
                    <div className="h-9 w-9 rounded-lg bg-brand-500/20 flex items-center justify-center">
                      <Shield className="h-4 w-4 text-brand-300" />
                    </div>
                    <span className="text-white font-medium">Quick Voice Analysis</span>
                  </div>
                  <ChevronRight className="h-5 w-5 text-white/50 group-hover:text-white" />
                </Link>
                <Link
                  to="/history"
                  className="flex items-center justify-between p-3 rounded-xl bg-white/[0.04] border border-white/15 hover:bg-white/[0.08] transition group"
                >
                  <div className="flex items-center gap-3">
                    <div className="h-9 w-9 rounded-lg bg-brand-500/20 flex items-center justify-center">
                      <Fingerprint className="h-4 w-4 text-brand-300" />
                    </div>
                    <span className="text-white font-medium">Analysis History</span>
                  </div>
                  <ChevronRight className="h-5 w-5 text-white/50 group-hover:text-white" />
                </Link>
                <Link
                  to="/features"
                  className="flex items-center justify-between p-3 rounded-xl bg-white/[0.02] border border-white/10 hover:bg-white/[0.04] transition group"
                >
                  <div className="flex items-center gap-3">
                    <div className="h-9 w-9 rounded-lg bg-brand-500/20 flex items-center justify-center">
                      <Brain className="h-4 w-4 text-brand-400" />
                    </div>
                    <span className="text-white font-medium">Features Suite</span>
                  </div>
                  <ChevronRight className="h-5 w-5 text-white/40 group-hover:text-white/70" />
                </Link>
              </div>
            </motion.div>

            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.3 }}
              className="glass-card p-6"
            >
              <h2 className="text-lg font-bold text-white mb-4">Account</h2>
              <div className="space-y-2">
                <button
                  onClick={() => navigate('/forgot-password')}
                  className="flex items-center gap-3 p-3 rounded-xl bg-white/[0.02] border border-white/10 hover:bg-white/[0.04] transition w-full text-left"
                >
                  <User className="h-5 w-5 text-brand-400" />
                  <span className="text-white/70">Change / Reset Password</span>
                </button>
                <button
                  onClick={handleLogout}
                  className="flex items-center gap-3 p-3 rounded-xl bg-red-500/10 border border-red-500/20 hover:bg-red-500/20 text-red-400 transition w-full"
                >
                  <LogOut className="h-5 w-5" />
                  <span>Sign Out</span>
                </button>
              </div>
            </motion.div>
          </div>
        </div>
      </main>
    </div>
  );
}
