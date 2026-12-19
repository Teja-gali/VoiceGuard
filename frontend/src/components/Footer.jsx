import { Link } from 'react-router-dom';
import { Shield } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import BrandMark from './BrandMark';

export default function Footer() {
  const { isAuthenticated } = useAuth();

  return (
    <footer className="relative z-10 border-t border-[var(--vg-line)] bg-[var(--vg-bg)] text-[var(--vg-fg)]">
      <div className="page-shell py-8">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="flex items-center gap-3 min-w-0">
            <BrandMark className="h-7 w-7 flex-shrink-0" />
            <div className="min-w-0">
              <div className="font-logo text-sm font-bold tracking-[0.12em] text-[var(--vg-fg)]">
                VOICEGUARD
              </div>
              <p className="text-xs text-[var(--vg-sub)] mt-0.5">
                Research prototype · Raw audio is never stored.
              </p>
            </div>
          </div>

          <nav aria-label="Footer navigation" className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-[var(--vg-sub)]">
            <Link to="/home#how-it-works" className="hover:text-[var(--vg-fg)] transition">
              How it works
            </Link>
            <Link to="/dashboard" className="hover:text-[var(--vg-fg)] transition">
              Dashboard
            </Link>
            {isAuthenticated ? (
              <>
                <Link to="/quick-analysis" className="hover:text-[var(--vg-fg)] transition">
                  Quick Analysis
                </Link>
                <Link to="/audio-comparison" className="hover:text-[var(--vg-fg)] transition">
                  Comparison
                </Link>
                <Link to="/history" className="hover:text-[var(--vg-fg)] transition">
                  History
                </Link>
                <Link to="/reports" className="hover:text-[var(--vg-fg)] transition">
                  Reports
                </Link>
                <Link to="/profile" className="hover:text-[var(--vg-fg)] transition">
                  Profile
                </Link>
              </>
            ) : (
              <>
                <Link to="/about" className="hover:text-[var(--vg-fg)] transition">
                  About
                </Link>
                <Link to="/contact" className="hover:text-[var(--vg-fg)] transition">
                  Contact
                </Link>
                <Link to="/login" className="hover:text-[var(--vg-fg)] transition">
                  Sign in
                </Link>
              </>
            )}
          </nav>
        </div>

        <div className="mt-6 pt-5 border-t border-[var(--vg-line)] flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-[var(--vg-muted)]">
          <p>&copy; {new Date().getFullYear()} VoiceGuard. Academic Research Prototype.</p>
          <p className="flex items-center gap-1.5">
            <Shield className="h-3.5 w-3.5 text-[var(--vg-ink-accent)]" />
            AASIST &amp; ECAPA-TDNN
          </p>
        </div>
      </div>
    </footer>
  );
}
