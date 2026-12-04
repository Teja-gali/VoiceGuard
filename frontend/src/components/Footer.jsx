import { Link } from 'react-router-dom';
import { Shield, Github, Twitter, Linkedin } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import BrandMark from './BrandMark';

export default function Footer() {
  const { isAuthenticated } = useAuth();

  return (
    <footer className="relative z-10 border-t border-white/15 vg-header-bar text-white">
      <div className="page-shell py-12">
        <div className="grid gap-10 md:grid-cols-4">
          <div className="md:col-span-2">
            <div className="flex items-center gap-3">
              <BrandMark className="h-9 w-9" />
              <span className="font-logo text-2xl font-bold tracking-wider text-white">
                VOICEGUARD
              </span>
            </div>
            <p className="mt-4 max-w-md text-sm leading-relaxed text-white/80">
              AI-based voice deepfake detection and speaker verification. Trust every voice. Verify
              every sound.
            </p>
            <div className="mt-6 flex gap-3">
              <a
                href="https://github.com"
                target="_blank"
                rel="noopener noreferrer"
                aria-label="GitHub"
                className="p-2.5 rounded-xl border border-white/20 text-white/80 hover:text-white hover:border-brand-400 transition"
              >
                <Github className="h-5 w-5" />
              </a>
              <a
                href="https://twitter.com"
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Twitter"
                className="p-2.5 rounded-xl border border-white/20 text-white/80 hover:text-white hover:border-brand-400 transition"
              >
                <Twitter className="h-5 w-5" />
              </a>
              <a
                href="https://linkedin.com"
                target="_blank"
                rel="noopener noreferrer"
                aria-label="LinkedIn"
                className="p-2.5 rounded-xl border border-white/20 text-white/80 hover:text-white hover:border-brand-400 transition"
              >
                <Linkedin className="h-5 w-5" />
              </a>
            </div>
          </div>

          <div>
            <h4 className="font-semibold text-white">Active Features</h4>
            <ul className="mt-4 space-y-2 text-sm text-white/75">
              <li>
                <Link to="/quick-analysis" className="hover:text-white transition font-semibold text-brand-300">
                  Quick Voice Analysis
                </Link>
              </li>
              <li>
                <Link to="/features/ai-voice-detection" className="hover:text-white transition">
                  AI Voice Detection
                </Link>
              </li>
              <li>
                <Link to="/features/genuine-voice-analysis" className="hover:text-white transition">
                  Genuine Voice Analysis
                </Link>
              </li>
              <li>
                <Link to="/features/speaker-verification" className="hover:text-white transition">
                  Speaker Verification
                </Link>
              </li>
              <li>
                <Link to="/features/audio-comparison" className="hover:text-white transition">
                  Audio Comparison
                </Link>
              </li>
              <li>
                <Link to="/features/waveform-visualization" className="hover:text-white transition">
                  Waveform Visualization
                </Link>
              </li>
              <li>
                <Link to="/features/spectrogram-analysis" className="hover:text-white transition">
                  Spectrogram Analysis
                </Link>
              </li>
            </ul>
          </div>

          <div>
            <h4 className="font-semibold text-white">Navigation</h4>
            <ul className="mt-4 space-y-2 text-sm text-white/75">
              <li>
                <Link to="/about" className="hover:text-white transition">
                  About
                </Link>
              </li>
              <li>
                <Link to="/contact" className="hover:text-white transition">
                  Contact
                </Link>
              </li>
              {isAuthenticated ? (
                <>
                  <li>
                    <Link to="/history" className="hover:text-white transition">
                      Saved History
                    </Link>
                  </li>
                  <li>
                    <Link to="/profile" className="hover:text-white transition">
                      Profile Settings
                    </Link>
                  </li>
                </>
              ) : (
                <>
                  <li>
                    <Link to="/login" className="hover:text-white transition">
                      Sign In
                    </Link>
                  </li>
                  <li>
                    <Link to="/register" className="hover:text-white transition">
                      Create Account
                    </Link>
                  </li>
                </>
              )}
            </ul>
          </div>
        </div>

        <div className="divider-glow mt-10" />

        <div className="mt-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-white/70">
          <p>&copy; {new Date().getFullYear()} VoiceGuard. Academic Final-Year Research Prototype.</p>
          <p className="flex items-center gap-2">
            <Shield className="h-4 w-4 text-brand-400" /> Powered by AASIST &amp; ECAPA-TDNN
          </p>
        </div>
      </div>
    </footer>
  );
}
