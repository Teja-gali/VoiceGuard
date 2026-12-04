import { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react';
import { useAuth } from './AuthContext';
import { getPreferences } from '../services/workspaceApi';

const ThemeContext = createContext({
  theme: 'dark',
  authTheme: 'guest',
  toggleTheme: () => {},
  setThemePreference: () => {},
  isDark: true,
  isAuthenticatedTheme: false,
  backgroundAnimations: true,
  setBackgroundAnimations: () => {},
  reducedMotion: false,
  setReducedMotionPreference: () => {},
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
  const { isAuthenticated, accessToken } = useAuth();
  const [theme, setTheme] = useState(() => {
    try {
      const stored = localStorage.getItem('voiceguard-theme');
      if (stored === 'dark' || stored === 'light') return stored;
      return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });

  const [backgroundAnimations, setBackgroundAnimationsState] = useState(() => {
    try {
      const stored = localStorage.getItem('voiceguard-bg-animations');
      return stored === null ? true : stored === 'true';
    } catch {
      return true;
    }
  });

  const [reducedMotion, setReducedMotionState] = useState(() => {
    try {
      const stored = localStorage.getItem('voiceguard-reduced-motion');
      return stored === 'true';
    } catch {
      return false;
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
        // Ignore storage errors
      }
      applyDocumentTheme(resolved, isAuthenticated);
    },
    [isAuthenticated]
  );

  const toggleTheme = useCallback(() => {
    setThemePreference(theme === 'dark' ? 'light' : 'dark');
  }, [theme, setThemePreference]);

  const setBackgroundAnimations = useCallback((nextVal) => {
    const clean = Boolean(nextVal);
    setBackgroundAnimationsState(clean);
    try {
      localStorage.setItem('voiceguard-bg-animations', String(clean));
    } catch {
      // Ignore storage errors
    }
  }, []);

  const setReducedMotionPreference = useCallback((nextVal) => {
    const clean = Boolean(nextVal);
    setReducedMotionState(clean);
    try {
      localStorage.setItem('voiceguard-reduced-motion', String(clean));
    } catch {
      // Ignore storage errors
    }
  }, []);

  useEffect(() => {
    applyDocumentTheme(theme, isAuthenticated);
  }, [theme, isAuthenticated]);

  // Hydrate appearance settings from Supabase preferences when signed in
  useEffect(() => {
    let active = true;
    if (!isAuthenticated || !accessToken) return undefined;
    getPreferences(accessToken)
      .then((prefs) => {
        if (!active || !prefs) return;
        if (typeof prefs.background_animations === 'boolean') {
          setBackgroundAnimations(prefs.background_animations);
        }
        if (typeof prefs.reduced_motion === 'boolean') {
          setReducedMotionPreference(prefs.reduced_motion);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isAuthenticated, accessToken, setBackgroundAnimations, setReducedMotionPreference]);

  const value = useMemo(
    () => ({
      theme,
      authTheme: isAuthenticated ? 'auth' : 'guest',
      toggleTheme,
      setThemePreference,
      isDark,
      isAuthenticatedTheme: isAuthenticated,
      backgroundAnimations,
      setBackgroundAnimations,
      reducedMotion,
      setReducedMotionPreference,
    }),
    [
      theme,
      isAuthenticated,
      toggleTheme,
      setThemePreference,
      isDark,
      backgroundAnimations,
      setBackgroundAnimations,
      reducedMotion,
      setReducedMotionPreference,
    ]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
};

export const useTheme = () => useContext(ThemeContext);

export default ThemeContext;
