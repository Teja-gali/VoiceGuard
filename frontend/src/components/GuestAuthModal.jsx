import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Shield, UserPlus, LogIn, X } from 'lucide-react';
import { sanitizeRedirectPath, savePendingAuthRedirect } from '../utils/redirectSafety';

/**
 * Restrained Face-of-Sound authentication modal shown when guests select a
 * protected analysis tool or workspace route.
 */
export default function GuestAuthModal({
  isOpen,
  onClose,
  intendedPath = '/quick-analysis',
  heading = 'Unlock the Power of VoiceGuard',
  description = 'Create your free account to analyze voices, verify speakers and access detailed AI-powered insights.',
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
          transition={{ duration: 0.2 }}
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
            initial={{ opacity: 0, scale: 0.95, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 12 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="relative w-full max-w-md rounded-2xl p-6 sm:p-8 shadow-2xl border"
            style={{
              backgroundColor: 'var(--vg-bg)',
              color: 'var(--vg-fg)',
              borderColor: 'var(--vg-line)',
            }}
          >
            <button
              ref={closeBtnRef}
              type="button"
              onClick={onClose}
              aria-label="Close authentication prompt"
              className="absolute top-4 right-4 h-10 w-10 rounded-full flex items-center justify-center text-[var(--vg-sub)] hover:text-[var(--vg-fg)] hover:bg-[var(--vg-subtle-bg)] transition"
            >
              <X className="h-5 w-5" />
            </button>

            <div className="flex flex-col items-center text-center pt-2">
              <div
                className="h-12 w-12 rounded-xl border flex items-center justify-center mb-5"
                style={{
                  borderColor: 'var(--vg-line)',
                  backgroundColor: 'var(--vg-subtle-bg)',
                }}
              >
                <Shield className="h-6 w-6 text-[var(--vg-ink-accent)]" />
              </div>

              <h2
                id="guest-auth-modal-heading"
                className="font-display text-2xl sm:text-[28px] font-bold tracking-tight mb-3"
                style={{ color: 'var(--vg-fg)' }}
              >
                {heading}
              </h2>

              <p
                id="guest-auth-modal-desc"
                className="text-sm sm:text-[15px] leading-relaxed mb-7"
                style={{ color: 'var(--vg-sub)' }}
              >
                {description}
              </p>

              <div className="w-full space-y-3">
                <button
                  type="button"
                  onClick={() => handleNavigateAuth('/register')}
                  className="btn-primary w-full min-h-[48px] text-[15px]"
                >
                  <UserPlus className="h-4 w-4" />
                  Create Free Account
                </button>
                <button
                  type="button"
                  onClick={() => handleNavigateAuth('/login')}
                  className="btn-secondary w-full min-h-[48px] text-[15px]"
                >
                  <LogIn className="h-4 w-4" />
                  Sign In
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
