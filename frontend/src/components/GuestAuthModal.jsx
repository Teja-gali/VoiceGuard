import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Shield, UserPlus, LogIn, X } from 'lucide-react';
import { sanitizeRedirectPath, savePendingAuthRedirect } from '../utils/redirectSafety';

/**
 * Glassmorphism Guest Authentication Modal (always styled in Guest Emerald Green).
 * Shown when unauthenticated guests click any restricted analysis tool or feature.
 */
export default function GuestAuthModal({
  isOpen,
  onClose,
  intendedPath = '/quick-analysis',
}) {
  const navigate = useNavigate();
  const closeBtnRef = useRef(null);
  const safePath = sanitizeRedirectPath(intendedPath, '/quick-analysis');

  useEffect(() => {
    if (!isOpen) return undefined;

    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        onClose?.();
      }
    };

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', handleKeyDown);
    window.setTimeout(() => closeBtnRef.current?.focus(), 20);

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  const handleNavigateAuth = (targetAuthRoute) => {
    savePendingAuthRedirect(safePath);
    onClose?.();
    navigate(targetAuthRoute, {
      state: { from: safePath, authRequired: true },
    });
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          key="guest-auth-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.22 }}
          onClick={onClose}
          className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/75 backdrop-blur-md"
        >
          <motion.div
            key="guest-auth-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="guest-auth-modal-heading"
            aria-describedby="guest-auth-modal-desc"
            data-testid="guest-auth-modal"
            initial={{ opacity: 0, scale: 0.94, y: 16 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.94, y: 16 }}
            transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="relative w-full max-w-md rounded-3xl p-6 sm:p-8 text-white shadow-2xl border border-emerald-400/40"
            style={{
              background:
                'linear-gradient(155deg, rgba(6, 48, 36, 0.94) 0%, rgba(4, 24, 18, 0.96) 100%)',
              boxShadow:
                '0 20px 60px rgba(0, 0, 0, 0.65), 0 0 36px rgba(16, 185, 129, 0.28)',
            }}
          >
            <button
              ref={closeBtnRef}
              type="button"
              onClick={onClose}
              aria-label="Close authentication prompt"
              className="absolute top-4 right-4 h-11 w-11 rounded-full flex items-center justify-center text-white/80 hover:text-white hover:bg-emerald-500/20 border border-emerald-400/25 transition"
            >
              <X className="h-5 w-5" />
            </button>

            <div className="flex flex-col items-center text-center pt-2">
              <div className="h-14 w-14 rounded-2xl bg-emerald-500/20 border border-emerald-400/45 flex items-center justify-center mb-5 shadow-[0_0_24px_rgba(16,185,129,0.35)]">
                <Shield className="h-7 w-7 text-emerald-300" />
              </div>

              <h2
                id="guest-auth-modal-heading"
                className="font-display text-2xl sm:text-3xl font-bold text-white mb-3 pr-2"
              >
                Unlock the Power of VoiceGuard
              </h2>

              <p
                id="guest-auth-modal-desc"
                className="text-sm sm:text-base text-white/85 leading-relaxed mb-7"
              >
                Create your free account to analyze voices, verify speakers and access detailed
                AI-powered insights.
              </p>

              <div className="w-full space-y-3">
                <button
                  type="button"
                  onClick={() => handleNavigateAuth('/register')}
                  className="w-full min-h-[48px] px-6 py-3 rounded-xl font-semibold text-white flex items-center justify-center gap-2 transition hover:-translate-y-0.5 active:scale-[0.98]"
                  style={{
                    background:
                      'linear-gradient(135deg, #10b981 0%, #059669 55%, #34d399 100%)',
                    boxShadow: '0 8px 24px rgba(16, 185, 129, 0.35)',
                  }}
                >
                  <UserPlus className="h-4 w-4" />
                  Create Free Account
                </button>

                <button
                  type="button"
                  onClick={() => handleNavigateAuth('/login')}
                  className="w-full min-h-[48px] px-6 py-3 rounded-xl font-semibold text-white border border-emerald-400/45 bg-emerald-950/50 hover:bg-emerald-800/40 flex items-center justify-center gap-2 transition active:scale-[0.98]"
                >
                  <LogIn className="h-4 w-4" />
                  Sign In
                </button>
              </div>

              <p className="mt-6 pt-4 w-full border-t border-emerald-400/20 text-xs font-medium tracking-wide text-emerald-200/90">
                Your voice. Your privacy. Your security.
              </p>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
