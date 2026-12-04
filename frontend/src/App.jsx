import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { useEffect } from 'react';
import { AuthProvider } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { AnimatePresence } from 'framer-motion';
import MainLayout from './layouts/MainLayout';
import WelcomeScreen from './components/WelcomeScreen';
import AudioWaveBackground from './components/AudioWaveBackground';
import ProtectedRoute from './components/ProtectedRoute';
import HomePage from './pages/HomePage';
import LoginPage from './pages/LoginPage';
import RegisterPage from './pages/RegisterPage';
import ForgotPasswordPage from './pages/ForgotPasswordPage';
import ResetPasswordPage from './pages/ResetPasswordPage';
import QuickAnalysisPage from './pages/QuickAnalysisPage';
import ResultsPage from './pages/ResultsPage';
import HistoryPage from './pages/HistoryPage';
import ProfilePage from './pages/ProfilePage';
import AboutPage from './pages/AboutPage';
import ContactPage from './pages/ContactPage';

// Feature Pages
import FeaturesHubPage from './pages/features/FeaturesHubPage';
import AiVoiceDetectionFeature from './pages/features/AiVoiceDetectionFeature';
import GenuineVoiceAnalysisFeature from './pages/features/GenuineVoiceAnalysisFeature';
import SpeakerVerificationFeature from './pages/features/SpeakerVerificationFeature';
import AudioComparisonFeature from './pages/features/AudioComparisonFeature';
import WaveformVisualizationFeature from './pages/features/WaveformVisualizationFeature';
import SpectrogramAnalysisFeature from './pages/features/SpectrogramAnalysisFeature';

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
  const isWelcomeScreen = location.pathname === '/';

  return (
    <AuthProvider>
      <ThemeProvider>
        <ScrollToTop />
        {!isWelcomeScreen && <AudioWaveBackground />}
        <AnimatePresence mode="wait">
          <Routes location={location} key={location.pathname}>
            {/* Welcome intro screen (always black intro) */}
            <Route path="/" element={<WelcomeScreen />} />

            {/* Standalone auth routes */}
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
            <Route path="/reset-password" element={<ResetPasswordPage />} />

            {/* Legacy analysis redirects -> Unified Quick Voice Analysis */}
            <Route path="/analysis" element={<Navigate to="/quick-analysis" replace />} />
            <Route path="/analysis/easy" element={<Navigate to="/quick-analysis" replace />} />
            <Route path="/analysis/medium" element={<Navigate to="/quick-analysis" replace />} />

            {/* Main website pages wrapped in Navbar + Footer layout */}
            <Route element={<MainLayout />}>
              <Route path="/home" element={<HomePage />} />
              <Route path="/about" element={<AboutPage />} />
              <Route path="/contact" element={<ContactPage />} />

              {/* Guest-visible feature overview (descriptions only) */}
              <Route path="/features" element={<FeaturesHubPage />} />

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
              <Route
                path="/features/ai-voice-detection"
                element={
                  <ProtectedRoute>
                    <AiVoiceDetectionFeature />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/features/genuine-voice-analysis"
                element={
                  <ProtectedRoute>
                    <GenuineVoiceAnalysisFeature />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/features/speaker-verification"
                element={
                  <ProtectedRoute>
                    <SpeakerVerificationFeature />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/features/audio-comparison"
                element={
                  <ProtectedRoute>
                    <AudioComparisonFeature />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/features/waveform-visualization"
                element={
                  <ProtectedRoute>
                    <WaveformVisualizationFeature />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/features/spectrogram-analysis"
                element={
                  <ProtectedRoute>
                    <SpectrogramAnalysisFeature />
                  </ProtectedRoute>
                }
              />
            </Route>

            <Route path="*" element={<Navigate to="/home" replace />} />
          </Routes>
        </AnimatePresence>
      </ThemeProvider>
    </AuthProvider>
  );
}
