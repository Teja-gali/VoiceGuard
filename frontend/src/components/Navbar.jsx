import { useState, useEffect, useRef } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Menu,
  X,
  Sun,
  Moon,
  LogIn,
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
import { clsx } from 'clsx';

export default function Navbar() {
  const location = useLocation();
  const navigate = useNavigate();
  const { isDark, isAuthenticatedTheme, toggleTheme } = useTheme();
  const { user, loading, logout } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const dropdownRef = useRef(null);

  const navLinks = user
    ? [
        { path: '/home', label: 'Home' },
        { path: '/quick-analysis', label: 'Quick Analysis' },
        { path: '/audio-comparison', label: 'Audio Comparison' },
        { path: '/dashboard', label: 'Dashboard' },
        { path: '/history', label: 'History' },
        { path: '/reports', label: 'Reports' },
      ]
    : [{ path: '/home', label: 'Home' }];

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 16);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    const onDocClick = (e) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target)) {
        setProfileOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const closeMobile = () => setMobileOpen(false);

  const handleLogout = async () => {
    setProfileOpen(false);
    setMobileOpen(false);
    await logout();
    navigate('/home');
  };

  return (
    <header
      className={clsx(
        'fixed top-0 left-0 right-0 z-50 transition-all duration-300 vg-header-bar',
        scrolled ? 'shadow-lg' : ''
      )}
    >
      <nav className="page-shell mx-auto" aria-label="Main navigation">
        <div className="flex h-16 items-center justify-between gap-3">
          {/* Logo */}
          <Link to="/home" className="flex items-center gap-2.5 flex-shrink-0" aria-label="VoiceGuard Home">
            <BrandMark className="h-8 w-8" />
            <span className="font-logo text-lg sm:text-xl font-bold tracking-wide text-white">
              VOICEGUARD
            </span>
          </Link>

          {/* Desktop navigation */}
          <div className="hidden lg:flex items-center gap-1">
            {navLinks.map((link) => {
              const active =
                location.pathname === link.path ||
                (link.path !== '/home' && location.pathname.startsWith(link.path));
              return (
                <Link
                  key={link.path}
                  to={link.path}
                  onClick={closeMobile}
                  className={clsx(
                    'px-2.5 xl:px-3.5 py-2 rounded-xl text-xs xl:text-sm font-medium transition-all duration-200 whitespace-nowrap border',
                    active
                      ? isAuthenticatedTheme
                        ? 'bg-brand-500/25 text-white border-brand-400/50 shadow-glow'
                        : 'bg-brand-400/25 text-white border-brand-400/40 shadow-glow'
                      : 'border-transparent text-white/80 hover:text-white hover:bg-white/[0.08]'
                  )}
                >
                  {link.label}
                </Link>
              );
            })}
          </div>

          {/* Right actions */}
          <div className="flex items-center gap-2">
            {/* Theme toggle */}
            <button
              type="button"
              onClick={toggleTheme}
              data-testid="theme-toggle-btn"
              aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
              className="p-2.5 rounded-xl text-white/85 hover:text-white hover:bg-white/[0.1] border border-transparent hover:border-brand-400/40 transition min-h-[44px] min-w-[44px] flex items-center justify-center"
            >
              {isDark ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
            </button>

            <AnimatePresence mode="wait">
              {loading ? (
                <div className="h-9 w-20 rounded-xl bg-white/[0.08] animate-pulse" />
              ) : user ? (
                <motion.div
                  ref={dropdownRef}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  className="relative hidden sm:block"
                >
                  <button
                    type="button"
                    onClick={() => setProfileOpen(!profileOpen)}
                    data-testid="navbar-profile-btn"
                    className="flex items-center gap-2 rounded-xl px-3 py-1.5 text-sm font-medium text-white hover:bg-white/[0.08] border border-white/20 hover:border-brand-400/40 transition min-h-[44px]"
                    aria-expanded={profileOpen}
                  >
                    <div className="h-7 w-7 rounded-full bg-gradient-to-br from-brand-400 to-brand-600 flex items-center justify-center text-white font-semibold text-xs overflow-hidden">
                      {user.avatar_url ? (
                        <img
                          src={user.avatar_url}
                          alt={user.name || 'User'}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        user.name?.charAt(0).toUpperCase() || 'U'
                      )}
                    </div>
                    <span className="max-w-[120px] truncate">{user.name}</span>
                    <ChevronDown className="h-4 w-4" />
                  </button>
                  {profileOpen && (
                    <motion.div
                      initial={{ opacity: 0, y: -8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -8 }}
                      className="glass-card absolute right-0 mt-2 w-56 p-2 shadow-glow border border-brand-400/40"
                    >
                      <Link
                        to="/profile"
                        onClick={() => setProfileOpen(false)}
                        className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-white hover:bg-brand-500/20 transition"
                      >
                        <Settings className="h-4 w-4 text-brand-400" /> Profile &amp; Settings
                      </Link>
                      <Link
                        to="/dashboard"
                        onClick={() => setProfileOpen(false)}
                        className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-white hover:bg-brand-500/20 transition"
                      >
                        <LayoutDashboard className="h-4 w-4 text-brand-400" /> Dashboard
                      </Link>
                      <Link
                        to="/history"
                        onClick={() => setProfileOpen(false)}
                        className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-white hover:bg-brand-500/20 transition"
                      >
                        <History className="h-4 w-4 text-brand-400" /> History
                      </Link>
                      <Link
                        to="/reports"
                        onClick={() => setProfileOpen(false)}
                        className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-white hover:bg-brand-500/20 transition"
                      >
                        <FileText className="h-4 w-4 text-brand-400" /> Reports
                      </Link>
                      <hr className="my-2 border-white/15" />
                      <button
                        type="button"
                        onClick={handleLogout}
                        className="w-full flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-red-300 hover:bg-red-500/20"
                      >
                        <LogOut className="h-4 w-4" /> Logout
                      </button>
                    </motion.div>
                  )}
                </motion.div>
              ) : (
                <motion.div
                  initial={{ opacity: 0, x: 20 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -20 }}
                  className="hidden sm:flex items-center gap-2"
                >
                  <Link to="/login" className="btn-ghost py-2 px-3.5 text-sm">
                    <LogIn className="h-4 w-4" /> Login
                  </Link>
                  <Link to="/register" className="btn-primary py-2 px-4 text-sm">
                    Register
                  </Link>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Mobile menu button */}
            <button
              type="button"
              onClick={() => setMobileOpen(!mobileOpen)}
              className="lg:hidden p-2.5 rounded-xl text-white hover:bg-white/[0.1] min-h-[44px] min-w-[44px] flex items-center justify-center"
              aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={mobileOpen}
            >
              {mobileOpen ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
            </button>
          </div>
        </div>

        {/* Mobile hamburger drawer */}
        <AnimatePresence>
          {mobileOpen && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              className="lg:hidden overflow-hidden border-t border-white/15 pb-4"
            >
              <div className="pt-3 space-y-1.5">
                {navLinks.map((link) => {
                  const active =
                    location.pathname === link.path ||
                    (link.path !== '/home' && location.pathname.startsWith(link.path));
                  return (
                    <Link
                      key={link.path}
                      to={link.path}
                      onClick={closeMobile}
                      className={clsx(
                        'block px-4 py-3 rounded-xl text-base font-medium transition min-h-[44px]',
                        active
                          ? 'bg-brand-500/25 text-white border border-brand-400/40'
                          : 'text-white/85 hover:bg-white/[0.08] hover:text-white'
                      )}
                    >
                      {link.label}
                    </Link>
                  );
                })}
                <hr className="my-3 border-white/15" />
                {user ? (
                  <div className="space-y-2">
                    <Link
                      to="/profile"
                      onClick={closeMobile}
                      className="block px-4 py-3 rounded-xl text-base font-medium text-white/85 hover:bg-white/[0.08] hover:text-white min-h-[44px]"
                    >
                      Profile &amp; Settings
                    </Link>
                    <button
                      type="button"
                      onClick={handleLogout}
                      className="btn w-full justify-center bg-red-500/20 text-white border border-red-400/40 hover:bg-red-500/30"
                    >
                      <LogOut className="h-4 w-4" /> Logout
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <Link to="/login" onClick={closeMobile} className="btn-secondary justify-center">
                      <LogIn className="h-4 w-4" /> Login
                    </Link>
                    <Link to="/register" onClick={closeMobile} className="btn-primary justify-center">
                      Register
                    </Link>
                  </div>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </nav>
    </header>
  );
}
