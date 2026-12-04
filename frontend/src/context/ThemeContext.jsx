import { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react';
import { useAuth } from './AuthContext';

const ThemeContext = createContext({
  theme: 'dark',
  authTheme: 'guest',
  toggleTheme: () => {},
  setThemePreference: () => {},
  isDark: true,
  isAuthenticatedTheme: false,
});

function applyDocumentTheme(theme, isAuthenticated) {
  const root = document.documentElement;
  const authTheme = isAuthenticated ? 'auth' : 'guest';
  root.setAttribute('data-theme', theme);
  root.setAttribute('data-auth-theme', authTheme);
  root.classList.toggle('dark', theme === 'dark');
  root.classList.toggle('light', theme === 'light');
  root.classList.toggle('auth-theme', isAuthenticated);
}

export const ThemeProvider = ({ children }) => {
  const { isAuthenticated } = useAuth();
  const [theme, setTheme] = useState(() => {
    try {
      const stored = localStorage.getItem('voiceguard-theme');
      if (stored === 'dark' || stored === 'light') return stored;
      return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });

  const isDark = theme === 'dark';

  const setThemePreference = useCallback(
    (nextTheme) => {
      const resolved = nextTheme === 'light' ? 'light' : 'dark';
      setTheme(resolved);
      try {
        localStorage.setItem('voiceguard-theme', resolved);
      } catch {
        // Ignore storage errors in restricted environments
      }
      applyDocumentTheme(resolved, isAuthenticated);
    },
    [isAuthenticated]
  );

  const toggleTheme = useCallback(() => {
    setThemePreference(theme === 'dark' ? 'light' : 'dark');
  }, [theme, setThemePreference]);

  useEffect(() => {
    applyDocumentTheme(theme, isAuthenticated);
  }, [theme, isAuthenticated]);

  const value = useMemo(
    () => ({
      theme,
      authTheme: isAuthenticated ? 'auth' : 'guest',
      toggleTheme,
      setThemePreference,
      isDark,
      isAuthenticatedTheme: isAuthenticated,
    }),
    [theme, isAuthenticated, toggleTheme, setThemePreference, isDark]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
};

export const useTheme = () => useContext(ThemeContext);

export default ThemeContext;
