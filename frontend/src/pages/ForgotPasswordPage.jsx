import { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import BrandMark from '../components/BrandMark';
import {
  Mail,
  Shield,
  KeyRound,
  Lock,
  Eye,
  EyeOff,
  CheckCircle2,
  ArrowLeft,
  RefreshCw,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export default function ForgotPasswordPage() {
  const navigate = useNavigate();
  const { requestPasswordResetOtp, verifyPasswordResetOtp, updatePassword } = useAuth();

  const [step, setStep] = useState('request'); // 'request' | 'verify' | 'update' | 'done'
  const [email, setEmail] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [cooldownSec, setCooldownSec] = useState(0);
  const [statusMessage, setStatusMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (cooldownSec <= 0) return undefined;
    const timer = window.setInterval(() => {
      setCooldownSec((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownSec]);

  const handleRequestOtp = async (e) => {
    e.preventDefault();
    setError('');
    setStatusMessage('');
    if (!email.trim()) {
      setError('Please enter your account email address.');
      return;
    }

    setLoading(true);
    try {
      await requestPasswordResetOtp(email);
      setStep('verify');
      setCooldownSec(60);
      setStatusMessage(
        `If an account matches ${email.trim()}, an OTP verification code has been sent to your email.`
      );
    } catch (err) {
      setError(err?.message || 'Unable to send password reset OTP.');
    } finally {
      setLoading(false);
    }
  };

  const handleResendOtp = async () => {
    if (cooldownSec > 0 || !email.trim()) return;
    setError('');
    setStatusMessage('');
    setResending(true);
    try {
      await requestPasswordResetOtp(email);
      setCooldownSec(60);
      setStatusMessage(`A new OTP code has been requested for ${email.trim()}.`);
    } catch (err) {
      setError(err?.message || 'Unable to resend OTP code.');
    } finally {
      setResending(false);
    }
  };

  const handleVerifyOtp = async (e) => {
    e.preventDefault();
    setError('');
    setStatusMessage('');
    const cleanedOtp = otpCode.replace(/\s+/g, '').trim();
    if (cleanedOtp.length < 6) {
      setError('Enter the verification OTP code from your email.');
      return;
    }

    setLoading(true);
    try {
      await verifyPasswordResetOtp(email, cleanedOtp);
      setStep('update');
      setStatusMessage('OTP verified. Choose a new password below.');
    } catch (err) {
      setError(err?.message || 'Invalid or expired OTP code.');
    } finally {
      setLoading(false);
    }
  };

  const handleUpdatePassword = async (e) => {
    e.preventDefault();
    setError('');
    setStatusMessage('');

    if (newPassword.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setLoading(true);
    try {
      await updatePassword(newPassword);
      setStep('done');
    } catch (err) {
      setError(err?.message || 'Unable to update password.');
    } finally {
      setLoading(false);
    }
  };

  const subtitleByStep = {
    request: 'Enter your email address to receive a one-time password (OTP) recovery code',
    verify: `Enter the OTP code sent to ${email || 'your email'} to verify your identity`,
    update: 'Your OTP is verified. Enter a new password for your VoiceGuard account',
    done: 'Your VoiceGuard password has been updated successfully',
  };

  return (
    <div className="vg-page-bg text-white flex items-center justify-center py-12 px-4">
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4 }}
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
            Reset Password via OTP
          </h1>
          <p className="text-white/80 text-sm">{subtitleByStep[step]}</p>
        </div>

        <div className="glass-card p-6 sm:p-8">
          {/* Progress indicator for OTP flow */}
          {step !== 'done' && (
            <div className="grid grid-cols-3 gap-2 mb-6 text-center text-[11px] font-semibold">
              {[
                { key: 'request', label: '1. Email' },
                { key: 'verify', label: '2. Verify OTP' },
                { key: 'update', label: '3. New Password' },
              ].map((item) => {
                const active = step === item.key;
                const completed =
                  (item.key === 'request' && step !== 'request') ||
                  (item.key === 'verify' && step === 'update');
                return (
                  <div
                    key={item.key}
                    className={`py-1.5 px-2 rounded-lg border transition ${
                      active
                        ? 'bg-brand-500/30 border-brand-400 text-white'
                        : completed
                        ? 'bg-brand-500/15 border-brand-400/40 text-brand-200'
                        : 'bg-white/[0.04] border-white/10 text-white/55'
                    }`}
                  >
                    {item.label}
                  </div>
                );
              })}
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="mb-5 p-3 rounded-xl bg-red-950/70 border border-red-400/40 text-red-200 text-sm flex items-start gap-2"
            >
              <Shield className="h-4 w-4 flex-shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {statusMessage && !error && step !== 'done' && (
            <div className="mb-5 p-3 rounded-xl bg-brand-500/20 border border-brand-400/40 text-white text-xs flex items-start gap-2">
              <CheckCircle2 className="h-4 w-4 text-brand-300 flex-shrink-0 mt-0.5" />
              <span>{statusMessage}</span>
            </div>
          )}

          {step === 'request' && (
            <form onSubmit={handleRequestOtp} className="space-y-5">
              <div>
                <label htmlFor="reset-email" className="block text-sm font-medium text-white/90 mb-2">
                  Email Address
                </label>
                <div className="relative">
                  <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-5 w-5 text-white/60" />
                  <input
                    id="reset-email"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="input-field pl-10"
                    required
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="btn-primary w-full py-3 justify-center"
              >
                {loading ? 'Sending OTP...' : 'Send Reset OTP'}
              </button>

              <div className="text-center pt-2">
                <Link
                  to="/login"
                  className="inline-flex items-center gap-1.5 text-sm text-brand-300 hover:underline"
                >
                  <ArrowLeft className="h-4 w-4" /> Back to Sign In
                </Link>
              </div>
            </form>
          )}

          {step === 'verify' && (
            <form onSubmit={handleVerifyOtp} className="space-y-5">
              <div>
                <label htmlFor="reset-otp" className="block text-sm font-medium text-white/90 mb-2">
                  One-Time Password (OTP Code)
                </label>
                <div className="relative">
                  <KeyRound className="absolute left-3 top-1/2 -translate-y-1/2 h-5 w-5 text-white/60" />
                  <input
                    id="reset-otp"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value)}
                    placeholder="Enter 6-digit OTP"
                    className="input-field pl-10 font-mono tracking-[0.2em]"
                    maxLength={12}
                    required
                  />
                </div>
                <p className="text-[11px] text-white/65 mt-2">
                  Check your inbox and spam folder for the Supabase recovery code sent to{' '}
                  <strong className="text-white">{email}</strong>.
                </p>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="btn-primary w-full py-3 justify-center"
              >
                {loading ? 'Verifying OTP...' : 'Verify OTP'}
              </button>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 text-xs">
                <button
                  type="button"
                  onClick={handleResendOtp}
                  disabled={resending || cooldownSec > 0}
                  className="inline-flex items-center gap-1.5 text-brand-300 hover:underline disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${resending ? 'animate-spin' : ''}`} />
                  {cooldownSec > 0
                    ? `Resend OTP in ${cooldownSec}s`
                    : resending
                    ? 'Resending...'
                    : 'Resend OTP'}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setStep('request');
                    setOtpCode('');
                    setError('');
                    setStatusMessage('');
                  }}
                  className="text-white/75 hover:text-white underline"
                >
                  Change Email
                </button>
              </div>
            </form>
          )}

          {step === 'update' && (
            <form onSubmit={handleUpdatePassword} className="space-y-5">
              <div>
                <label htmlFor="otp-new-password" className="block text-sm font-medium text-white/90 mb-2">
                  New Password
                </label>
                <div className="relative">
                  <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-5 w-5 text-white/60" />
                  <input
                    id="otp-new-password"
                    type={showPassword ? 'text' : 'password'}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="••••••••"
                    className="input-field pl-10 pr-10"
                    required
                    minLength={8}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-white/60 hover:text-white"
                  >
                    {showPassword ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
                  </button>
                </div>
              </div>

              <div>
                <label htmlFor="otp-confirm-password" className="block text-sm font-medium text-white/90 mb-2">
                  Confirm New Password
                </label>
                <div className="relative">
                  <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-5 w-5 text-white/60" />
                  <input
                    id="otp-confirm-password"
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
                disabled={loading}
                className="btn-primary w-full py-3 justify-center"
              >
                {loading ? 'Updating Password...' : 'Update Password'}
              </button>
            </form>
          )}

          {step === 'done' && (
            <div className="text-center space-y-4">
              <div className="h-12 w-12 rounded-2xl bg-brand-500/20 text-brand-300 flex items-center justify-center mx-auto">
                <CheckCircle2 className="h-7 w-7" />
              </div>
              <h2 className="text-xl font-bold text-white">Password Updated</h2>
              <p className="text-sm text-white/80">
                Your Supabase password has been reset via OTP verification and your session is active.
              </p>
              <button
                type="button"
                onClick={() => navigate('/home', { replace: true })}
                className="btn-primary w-full py-3 justify-center"
              >
                Continue to Home
              </button>
              <Link to="/login" className="block text-xs text-brand-300 hover:underline pt-1">
                Go to Sign In
              </Link>
            </div>
          )}
        </div>
      </motion.div>
    </div>
  );
}
