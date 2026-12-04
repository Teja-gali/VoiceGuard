import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Lock, Eye, EyeOff, Shield, CheckCircle2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import BrandMark from '../components/BrandMark';

export default function ResetPasswordPage() {
  const navigate = useNavigate();
  const { updatePassword, isAuthenticated, loading: authLoading, authEvent } = useAuth();

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [updated, setUpdated] = useState(false);
  const [error, setError] = useState('');

  const canReset = isAuthenticated || authEvent === 'PASSWORD_RECOVERY';

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (password.length < 8) {
      setError('Password must be at least 8 characters');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match');
      return;
    }

    setSubmitting(true);
    try {
      await updatePassword(password);
      setUpdated(true);
    } catch (err) {
      setError(err?.message || 'Unable to reset password.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="vg-page-bg text-white flex items-center justify-center py-12 px-4">
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.6 }}
        className="w-full max-w-md relative z-10"
      >
        <div className="light-band-glass p-6 text-center mb-6">
          <Link to="/home" className="inline-flex items-center gap-3 mb-4">
            <BrandMark className="h-10 w-10" />
            <span className="font-logo text-2xl font-bold tracking-wide text-white">
              VOICEGUARD
            </span>
          </Link>
          <h1 className="font-display text-3xl font-bold text-white mb-2">
            Reset Password
          </h1>
          <p className="text-white/80 text-sm">
            Choose a new password for your VoiceGuard account
          </p>
        </div>

        <div className="glass-card p-6 sm:p-8">
          {authLoading ? (
            <div className="text-center py-8">
              <div className="h-8 w-8 border-4 border-brand-400 border-t-transparent rounded-full animate-spin mx-auto mb-3" />
              <p className="text-sm text-white/75">
                Validating password recovery session...
              </p>
            </div>
          ) : updated ? (
            <div className="text-center space-y-4">
              <div className="h-12 w-12 rounded-2xl bg-brand-500/20 text-brand-300 flex items-center justify-center mx-auto">
                <CheckCircle2 className="h-7 w-7" />
              </div>
              <h2 className="text-xl font-bold text-white">
                Password Updated
              </h2>
              <p className="text-sm text-white/80">
                Your Supabase password has been updated.
              </p>
              <button
                type="button"
                onClick={() => navigate('/home', { replace: true })}
                className="btn-primary w-full py-3 justify-center"
              >
                Go to Home
              </button>
            </div>
          ) : !canReset ? (
            <div className="text-center space-y-4">
              <Shield className="h-10 w-10 text-amber-300 mx-auto" />
              <h2 className="text-lg font-bold text-white">
                Recovery Link Required
              </h2>
              <p className="text-sm text-white/80">
                Open this page from a password recovery session, or request a recovery OTP code on the Forgot Password page.
              </p>
              <Link to="/forgot-password" className="btn-primary w-full py-3 justify-center">
                Reset Password with OTP
              </Link>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-5">
              {error && (
                <div
                  role="alert"
                  className="p-3 rounded-xl bg-red-950/70 border border-red-400/40 text-red-200 text-sm flex items-center gap-2"
                >
                  <Shield className="h-4 w-4 flex-shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <div>
                <label htmlFor="new-password" className="block text-sm font-medium text-white/90 mb-2">
                  New Password
                </label>
                <div className="relative">
                  <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-5 w-5 text-white/60" />
                  <input
                    id="new-password"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="input-field pl-10 pr-10"
                    required
                    minLength={8}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-white/60 hover:text-white"
                  >
                    {showPassword ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
                  </button>
                </div>
              </div>

              <div>
                <label htmlFor="confirm-new-password" className="block text-sm font-medium text-white/90 mb-2">
                  Confirm New Password
                </label>
                <div className="relative">
                  <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-5 w-5 text-white/60" />
                  <input
                    id="confirm-new-password"
                    type={showPassword ? 'text' : 'password'}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="••••••••"
                    className="input-field pl-10"
                    required
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="btn-primary w-full py-3 justify-center"
              >
                {submitting ? 'Updating password...' : 'Update Password'}
              </button>
            </form>
          )}
        </div>
      </motion.div>
    </div>
  );
}
