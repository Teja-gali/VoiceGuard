import WelcomeIntro from './components/WelcomeIntro';
import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { useEffect } from 'react';
import { AuthProvider } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { AnimatePresence } from 'framer-motion';
import MainLayout from './layouts/MainLayout';
import AudioWaveBackground from './components/AudioWaveBackground';
import FloatingThemeToggle from './components/FloatingThemeToggle';
import ProtectedRoute from './components/ProtectedRoute';
import HomePage from './pages/HomePage';
import LoginPage from './pages/LoginPage';
import RegisterPage from './pages/RegisterPage';
import ForgotPasswordPage from './pages/ForgotPasswordPage';
import ResetPasswordPage from './pages/ResetPasswordPage';
import QuickAnalysisPage from './pages/QuickAnalysisPage';
import AudioComparisonFeature from './pages/features/AudioComparisonFeature';
import DashboardPage from './pages/DashboardPage';
import ReportsPage from './pages/ReportsPage';
import ResultsPage from './pages/ResultsPage';
import HistoryPage from './pages/HistoryPage';
import ProfilePage from './pages/ProfilePage';
import AboutPage from './pages/AboutPage';
import ContactPage from './pages/ContactPage';

function ScrollToTop() {
  const { pathname, hash } = useLocation();

  useEffect(() => {
    if (!hash) {
      window.scrollTo(0, 0);
    }
  }, [pathname, hash]);

  return null;
}

export default function App() {
  const location = useLocation();
  const isHeroHome = location.pathname === '/' || location.pathname === '/home';
  const isStandaloneAuth =
    location.pathname === '/login' ||
    location.pathname === '/register' ||
    location.pathname === '/forgot-password' ||
    location.pathname === '/reset-password';

  return (
    <AuthProvider>
      <ThemeProvider>
        <ScrollToTop />
        <WelcomeIntro />
        {!isHeroHome && <AudioWaveBackground />}
        {isStandaloneAuth && <FloatingThemeToggle />}
        <AnimatePresence mode="wait">
          <Routes location={location} key={location.pathname}>
            {/* Standalone auth routes */}
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
            <Route path="/reset-password" element={<ResetPasswordPage />} />

            {/* Legacy analysis redirects -> Unified Quick Voice Analysis */}
            <Route path="/analysis" element={<Navigate to="/quick-analysis" replace />} />
            <Route path="/analysis/easy" element={<Navigate to="/quick-analysis" replace />} />
            <Route path="/analysis/medium" element={<Navigate to="/quick-analysis" replace />} />

            {/* Main website pages wrapped in Navbar + Footer layout (no mandatory splash on /) */}
            <Route element={<MainLayout />}>
              <Route path="/" element={<HomePage />} />
              <Route path="/home" element={<HomePage />} />
              <Route path="/about" element={<AboutPage />} />
              <Route path="/contact" element={<ContactPage />} />

              {/* Simplified Navigation Redirects for Legacy Feature URLs */}
              <Route path="/features" element={<Navigate to="/home#features" replace />} />
              <Route path="/features/ai-voice-detection" element={<Navigate to="/quick-analysis" replace />} />
              <Route path="/features/genuine-voice-analysis" element={<Navigate to="/quick-analysis" replace />} />
              <Route path="/features/waveform-visualization" element={<Navigate to="/quick-analysis" replace />} />
              <Route path="/features/spectrogram-analysis" element={<Navigate to="/quick-analysis" replace />} />
              <Route path="/features/speaker-verification" element={<Navigate to="/audio-comparison" replace />} />
              <Route path="/features/audio-comparison" element={<Navigate to="/audio-comparison" replace />} />
              <Route path="/settings" element={<Navigate to="/profile" replace />} />

              {/* Authenticated-only analysis tools & workspace routes */}
              <Route
                path="/quick-analysis"
                element={
                  <ProtectedRoute>
                    <QuickAnalysisPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/audio-comparison"
                element={
                  <ProtectedRoute>
                    <AudioComparisonFeature />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/dashboard"
                element={
                  <ProtectedRoute>
                    <DashboardPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/reports"
                element={
                  <ProtectedRoute>
                    <ReportsPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/results/:id"
                element={
                  <ProtectedRoute>
                    <ResultsPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/history"
                element={
                  <ProtectedRoute>
                    <HistoryPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/profile"
                element={
                  <ProtectedRoute>
                    <ProfilePage />
                  </ProtectedRoute>
                }
              />
            </Route>

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </AnimatePresence>
      </ThemeProvider>
    </AuthProvider>
  );
}
