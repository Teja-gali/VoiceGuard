import { Sun, Moon } from 'lucide-react';
import { useTheme } from '../context/ThemeContext';

/**
 * Compact corner theme toggle rendered on standalone routes without Navbar
 * (/login, /register, /forgot-password, /reset-password) so both themes remain
 * accessible across every screen.
 */
export default function FloatingThemeToggle() {
  const { isDark, toggleTheme } = useTheme();
  return (
    <button
      type="button"
      onClick={toggleTheme}
      data-testid="standalone-theme-toggle-btn"
      aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
      title={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
      className="fixed top-4 right-4 z-50 h-10 w-10 rounded-full border flex items-center justify-center transition hover:opacity-80 focus-visible:outline focus-visible:outline-2"
      style={{
        backgroundColor: 'var(--vg-nav-bg)',
        borderColor: 'var(--vg-line)',
        color: 'var(--vg-fg)',
        backdropFilter: 'blur(12px)',
      }}
    >
      {isDark ? <Sun className="h-[18px] w-[18px]" /> : <Moon className="h-[18px] w-[18px]" />}
    </button>
  );
}
