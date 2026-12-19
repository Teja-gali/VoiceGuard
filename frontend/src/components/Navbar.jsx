import { useState, useEffect, useRef } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Menu,
  X,
  Sun,
  Moon,
  LogOut,
  Settings,
  History,
  FileText,
  LayoutDashboard,
  ChevronDown,
} from 'lucide-react';
import { useTheme } from '../context/ThemeContext';
import { useAuth } from '../context/AuthContext';
import BrandMark from './BrandMark';
import { resolveGreetingNames } from '../utils/displayName';
import { clsx } from 'clsx';

export default function Navbar() {
  const location = useLocation();
  const navigate = useNavigate();
  const { isDark, toggleTheme } = useTheme();
  const { user, profile, session, loading, logout } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const dropdownRef = useRef(null);

  const greeting = user ? resolveGreetingNames(user, profile, session) : null;

  const authedNavLinks = [
    { path: '/home', label: 'Home' },
    { path: '/quick-analysis', label: 'Quick Analysis' },
    { path: '/audio-comparison', label: 'Comparison' },
    { path: '/dashboard', label: 'Dashboard' },
    { path: '/history', label: 'History' },
    { path: '/reports', label: 'Reports' },
  ];

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    const onDocClick = (e) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target)) {
        setProfileOpen(false);
      }
    };
    const onEsc = (e) => {
      if (e.key === 'Escape') {
        setProfileOpen(false);
        setMobileOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onEsc);
    };
  }, []);

  const closeMobile = () => setMobileOpen(false);

  const handleLogout = async () => {
    setProfileOpen(false);
    setMobileOpen(false);
    await logout();
    navigate('/home');
  };

  const isHomeRoute = location.pathname === '/' || location.pathname === '/home';

  return (
    <header
      className={clsx(
        'fixed top-0 left-0 right-0 z-50 transition-shadow duration-200 vg-header-bar',
        scrolled ? 'shadow-sm' : ''
      )}
    >
      <nav className="page-shell mx-auto" aria-label="Main navigation">
        <div className="flex h-16 md:h-[74px] items-center justify-between gap-2 min-w-0">
          {/* Logo */}
          <Link
            to="/home"
            onClick={closeMobile}
            className="flex items-center gap-2 flex-shrink-0 min-w-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--vg-ink-accent)] rounded-md"
            aria-label="VoiceGuard Home"
          >
            <BrandMark className="h-7 w-7 sm:h-8 sm:w-8 flex-shrink-0" />
            <span className="font-logo text-[13px] sm:text-base md:text-lg font-bold tracking-[0.1em] sm:tracking-[0.12em] text-[var(--vg-fg)] truncate">
              VOICEGUARD
            </span>
          </Link>

          {/* Desktop Center Navigation */}
          {user ? (
            <div className="hidden lg:flex items-center gap-1 min-w-0">
              {authedNavLinks.map((link) => {
                const active =
                  link.path === '/home'
                    ? isHomeRoute
                    : location.pathname === link.path || location.pathname.startsWith(link.path);
                return (
                  <Link
                    key={link.path}
                    to={link.path}
                    onClick={closeMobile}
                    className={clsx(
                      'px-2.5 xl:px-3 py-2 rounded-lg text-xs xl:text-sm font-medium transition whitespace-nowrap',
                      active
                        ? 'text-[var(--vg-ink-accent)] bg-[var(--vg-subtle-bg)] font-semibold'
                        : 'text-[var(--vg-sub)] hover:text-[var(--vg-fg)] hover:bg-[var(--vg-subtle-bg)]'
                    )}
                  >
                    {link.label}
                  </Link>
                );
              })}
            </div>
          ) : (
            <div className="hidden md:flex items-center gap-6 text-sm font-medium">
              <Link
                to="/quick-analysis"
                className={clsx(
                  'transition whitespace-nowrap',
                  location.pathname === '/quick-analysis'
                    ? 'text-[var(--vg-ink-accent)] font-semibold'
                    : 'text-[var(--vg-sub)] hover:text-[var(--vg-fg)]'
                )}
              >
                Quick Analysis
              </Link>
              <Link
                to="/audio-comparison"
                className={clsx(
                  'transition whitespace-nowrap',
                  location.pathname === '/audio-comparison'
                    ? 'text-[var(--vg-ink-accent)] font-semibold'
                    : 'text-[var(--vg-sub)] hover:text-[var(--vg-fg)]'
                )}
              >
                Comparison
              </Link>
              <Link
                to="/home#how-it-works"
                className="text-[var(--vg-sub)] hover:text-[var(--vg-fg)] transition whitespace-nowrap"
              >
                How it works
              </Link>
              <Link
                to="/dashboard"
                title="Dashboard · Sign in required"
                className="text-[var(--vg-sub)] hover:text-[var(--vg-fg)] transition whitespace-nowrap"
              >
                Dashboard
              </Link>
              <Link
                to="/about"
                className="text-[var(--vg-sub)] hover:text-[var(--vg-fg)] transition whitespace-nowrap"
              >
                About
              </Link>
            </div>
          )}

          {/* Right Actions */}
          <div className="flex items-center gap-1.5 sm:gap-2.5 flex-shrink-0">
            {/* Accessible Theme Toggle */}
            <button
              type="button"
              onClick={toggleTheme}
              data-testid="theme-toggle-btn"
              aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
              title={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
              className="h-10 w-10 rounded-full text-[var(--vg-fg)] hover:bg-[var(--vg-subtle-bg)] transition flex items-center justify-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--vg-ink-accent)]"
            >
              {isDark ? <Sun className="h-[19px] w-[19px]" /> : <Moon className="h-[19px] w-[19px]" />}
            </button>

            {loading ? (
              <div className="h-9 w-16 rounded-[10px] bg-[var(--vg-subtle-bg)] animate-pulse" />
            ) : user ? (
              <div ref={dropdownRef} className="relative hidden sm:block min-w-0">
                <button
                  type="button"
                  onClick={() => setProfileOpen(!profileOpen)}
                  data-testid="navbar-profile-btn"
                  className="flex items-center gap-2 rounded-[10px] px-2.5 py-1.5 text-sm font-medium text-[var(--vg-fg)] border border-[var(--vg-line)] hover:bg-[var(--vg-subtle-bg)] transition min-h-[40px] max-w-[160px] min-w-0"
                  aria-expanded={profileOpen}
                >
                  <div
                    className="h-6 w-6 rounded-full flex items-center justify-center font-bold text-[11px] overflow-hidden flex-shrink-0"
                    style={{ backgroundColor: 'var(--vg-a)', color: '#111111' }}
                  >
                    {user.avatar_url ? (
                      <img
                        src={user.avatar_url}
                        alt={greeting?.fullName || 'Profile'}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      (greeting?.firstWord?.charAt(0) || 'V').toUpperCase()
                    )}
                  </div>
                  <span className="truncate min-w-0">{greeting?.navbarLabel}</span>
                  <ChevronDown className="h-3.5 w-3.5 flex-shrink-0 opacity-70" />
                </button>
                {profileOpen && (
                  <div
                    className="glass-card absolute right-0 mt-2 w-52 p-1.5 shadow-xl"
                    style={{ borderColor: 'var(--vg-line)' }}
                  >
                    <Link
                      to="/profile"
                      onClick={() => setProfileOpen(false)}
                      className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-[var(--vg-fg)] hover:bg-[var(--vg-subtle-bg)] transition"
                    >
                      <Settings className="h-4 w-4 text-[var(--vg-ink-accent)]" /> Profile &amp; Settings
                    </Link>
                    <Link
                      to="/dashboard"
                      onClick={() => setProfileOpen(false)}
                      className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-[var(--vg-fg)] hover:bg-[var(--vg-subtle-bg)] transition"
                    >
                      <LayoutDashboard className="h-4 w-4 text-[var(--vg-ink-accent)]" /> Dashboard
                    </Link>
                    <Link
                      to="/history"
                      onClick={() => setProfileOpen(false)}
                      className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-[var(--vg-fg)] hover:bg-[var(--vg-subtle-bg)] transition"
                    >
                      <History className="h-4 w-4 text-[var(--vg-ink-accent)]" /> History
                    </Link>
                    <Link
                      to="/reports"
                      onClick={() => setProfileOpen(false)}
                      className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-[var(--vg-fg)] hover:bg-[var(--vg-subtle-bg)] transition"
                    >
                      <FileText className="h-4 w-4 text-[var(--vg-ink-accent)]" /> Reports
                    </Link>
                    <hr className="my-1.5 border-[var(--vg-line)]" />
                    <button
                      type="button"
                      onClick={handleLogout}
                      className="w-full flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-red-400 hover:bg-red-500/10 transition"
                    >
                      <LogOut className="h-4 w-4" /> Logout
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <Link
                to="/login"
                className="hidden sm:inline-flex items-center justify-center rounded-[10px] border border-[var(--vg-line)] px-4 py-2 text-sm font-medium text-[var(--vg-fg)] hover:bg-[var(--vg-subtle-bg)] transition min-h-[40px] whitespace-nowrap"
              >
                Sign in
              </Link>
            )}

            {/* Mobile Hamburger Button */}
            <button
              type="button"
              onClick={() => setMobileOpen(!mobileOpen)}
              className={clsx(
                'h-10 w-10 rounded-lg text-[var(--vg-fg)] hover:bg-[var(--vg-subtle-bg)] flex items-center justify-center flex-shrink-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--vg-ink-accent)]',
                user ? 'lg:hidden' : 'md:hidden'
              )}
              aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={mobileOpen}
            >
              {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>

        {/* Mobile Drawer */}
        <AnimatePresence>
          {mobileOpen && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              className={clsx(
                'overflow-hidden border-t border-[var(--vg-line)] pb-4',
                user ? 'lg:hidden' : 'md:hidden'
              )}
            >
              <div className="pt-3 space-y-1">
                {user ? (
                  <>
                    {authedNavLinks.map((link) => {
                      const active =
                        link.path === '/home'
                          ? isHomeRoute
                          : location.pathname === link.path || location.pathname.startsWith(link.path);
                      return (
                        <Link
                          key={link.path}
                          to={link.path}
                          onClick={closeMobile}
                          className={clsx(
                            'block px-3.5 py-2.5 rounded-lg text-[15px] font-medium transition min-h-[44px] flex items-center',
                            active
                              ? 'bg-[var(--vg-subtle-bg)] text-[var(--vg-ink-accent)] font-semibold'
                              : 'text-[var(--vg-fg)] hover:bg-[var(--vg-subtle-bg)]'
                          )}
                        >
                          {link.label}
                        </Link>
                      );
                    })}
                    <hr className="my-2 border-[var(--vg-line)]" />
                    <Link
                      to="/profile"
                      onClick={closeMobile}
                      className="block px-3.5 py-2.5 rounded-lg text-[15px] font-medium text-[var(--vg-fg)] hover:bg-[var(--vg-subtle-bg)] min-h-[44px] flex items-center"
                    >
                      Profile &amp; Settings
                    </Link>
                    <button
                      type="button"
                      onClick={handleLogout}
                      className="w-full px-3.5 py-2.5 rounded-lg text-[15px] font-medium text-red-400 hover:bg-red-500/10 flex items-center gap-2 min-h-[44px]"
                    >
                      <LogOut className="h-4 w-4" /> Logout
                    </button>
                  </>
                ) : (
                  <>
                    <Link
                      to="/home"
                      onClick={closeMobile}
                      className="block px-3.5 py-2.5 rounded-lg text-[15px] font-medium text-[var(--vg-fg)] hover:bg-[var(--vg-subtle-bg)] min-h-[44px] flex items-center"
                    >
                      Home
                    </Link>
                    <Link
                      to="/quick-analysis"
                      onClick={closeMobile}
                      className="block px-3.5 py-2.5 rounded-lg text-[15px] font-medium text-[var(--vg-fg)] hover:bg-[var(--vg-subtle-bg)] min-h-[44px] flex items-center"
                    >
                      Quick Analysis
                    </Link>
                    <Link
                      to="/audio-comparison"
                      onClick={closeMobile}
                      className="block px-3.5 py-2.5 rounded-lg text-[15px] font-medium text-[var(--vg-fg)] hover:bg-[var(--vg-subtle-bg)] min-h-[44px] flex items-center"
                    >
                      Audio Comparison
                    </Link>
                    <Link
                      to="/home#how-it-works"
                      onClick={closeMobile}
                      className="block px-3.5 py-2.5 rounded-lg text-[15px] font-medium text-[var(--vg-fg)] hover:bg-[var(--vg-subtle-bg)] min-h-[44px] flex items-center"
                    >
                      How it works
                    </Link>
                    <Link
                      to="/dashboard"
                      onClick={closeMobile}
                      className="block px-3.5 py-2.5 rounded-lg text-[15px] font-medium text-[var(--vg-fg)] hover:bg-[var(--vg-subtle-bg)] min-h-[44px] flex items-center"
                    >
                      Dashboard (Sign in required)
                    </Link>
                    <Link
                      to="/about"
                      onClick={closeMobile}
                      className="block px-3.5 py-2.5 rounded-lg text-[15px] font-medium text-[var(--vg-fg)] hover:bg-[var(--vg-subtle-bg)] min-h-[44px] flex items-center"
                    >
                      About
                    </Link>
                    <div className="grid grid-cols-2 gap-2 pt-2">
                      <Link to="/login" onClick={closeMobile} className="btn-secondary justify-center">
                        Sign in
                      </Link>
                      <Link to="/register" onClick={closeMobile} className="btn-primary justify-center">
                        Register
                      </Link>
                    </div>
                  </>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </nav>
    </header>
  );
}
