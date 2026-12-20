import { useState, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  AudioLines,
  ArrowUpRight,
  Upload,
  Scan,
  FileText,
  CheckCircle2,
  Lock,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useGuestTrial } from '../context/GuestTrialContext';
import ToolPreview from '../components/ToolPreview';
import FaceOfSoundHero from '../components/FaceOfSoundHero';
import GuestAuthModal from '../components/GuestAuthModal';
import { consumePendingAuthRedirect } from '../utils/redirectSafety';
import { getApiBaseUrl } from '../services/detectionApi';

export { resolveDisplayUsername } from '../utils/displayName';

export default function HomePage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, profile, session, isAuthenticated } = useAuth();
  const { quota: guestQuota, formatLabel: guestTrialLabel } = useGuestTrial();
  const [contactEmail, setContactEmail] = useState('');
  const [contactMsg, setContactMsg] = useState('');
  const [contactSent, setContactSent] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalCopy, setAuthModalCopy] = useState(null);
  const [intendedPath, setIntendedPath] = useState('/quick-analysis');
  const [engineStatus, setEngineStatus] = useState({
    label: 'Checking engine...',
    healthy: true,
    modelsReady: false,
  });

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const wakeTimer = window.setTimeout(() => {
      if (active) {
        setEngineStatus((prev) =>
          prev.label === 'Checking engine...'
            ? { ...prev, label: 'Waking engine (~15s)...' }
            : prev
        );
      }
    }, 2500);

    async function probeEngine() {
      try {
        const res = await fetch(`${getApiBaseUrl()}/api/health`, {
          signal: controller.signal,
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (!active) return;

        const models = data?.models;
        const device = (models?.device || 'CPU').toUpperCase();
        if (models && models.ready) {
          setEngineStatus({
            label: `${device} Ready`,
            healthy: true,
            modelsReady: true,
          });
        } else if (data?.status === 'ok') {
          setEngineStatus({
            label: `${device} API Ready`,
            healthy: true,
            modelsReady: false,
          });
        } else {
          setEngineStatus({
            label: 'Engine Degraded',
            healthy: false,
            modelsReady: false,
          });
        }
      } catch {
        if (!active) return;
        setEngineStatus({
          label: 'Backend Offline',
          healthy: false,
          modelsReady: false,
        });
      }
    }

    probeEngine();
    return () => {
      active = false;
      window.clearTimeout(wakeTimer);
      controller.abort();
    };
  }, []);

  const GUEST_ALLOWED_TOOLS = new Set(['/quick-analysis', '/audio-comparison']);

  const handleOpenTool = (targetPath, { requireAuth = false, exhaustedPrompt = false } = {}) => {
    if (isAuthenticated || (!requireAuth && GUEST_ALLOWED_TOOLS.has(targetPath))) {
      navigate(targetPath);
      return;
    }
    setIntendedPath(targetPath);
    setAuthModalCopy(
      exhaustedPrompt
        ? {
            heading: "You've used your 2 free guest analyses",
            description:
              'Create a free account or sign in to continue analyzing voices, save history, and download PDF reports.',
          }
        : null
    );
    setAuthModalOpen(true);
  };

  useEffect(() => {
    if (!isAuthenticated) return;
    const pending = consumePendingAuthRedirect('');
    if (pending && pending !== '/home' && pending !== '/') {
      navigate(pending, { replace: true });
    }
  }, [isAuthenticated, navigate]);

  useEffect(() => {
    if (location.hash) {
      const id = location.hash.slice(1);
      const el = document.getElementById(id);
      if (el) {
        window.setTimeout(() => el.scrollIntoView({ behavior: 'smooth' }), 100);
      }
    }
  }, [location.hash]);

  const features = [
    {
      title: 'Quick Voice Analysis',
      description:
        'Single-recording AI voice detection with audio quality checks, waveform & spectrogram inspection, and Quick Scan or Full Recording modes.',
      path: '/quick-analysis',
      tag: 'AASIST',
      guestAllowed: true,
      actionLabel: isAuthenticated ? 'Open Quick Analysis' : 'Try free analysis',
    },
    {
      title: 'Audio Comparison',
      description:
        'Compare two recordings for speaker similarity, individual authenticity, reference reliability, and dual waveforms & spectrograms.',
      path: '/audio-comparison',
      tag: 'AASIST + ECAPA',
      guestAllowed: true,
      actionLabel: isAuthenticated ? 'Compare Voices' : 'Try free comparison',
    },
    {
      title: 'Dashboard',
      description:
        'Live usage counts, prediction distributions, recent scans, and workspace trends strictly scoped to your verified account.',
      path: '/dashboard',
      tag: 'Analytics',
      guestAllowed: false,
      actionLabel: isAuthenticated ? 'Open Dashboard' : 'Sign in to view',
    },
    {
      title: 'History & Reports',
      description:
        'Automatically saved analyses with filters, renaming, re-analysis, CSV export, and reproducible A4 PDF forensic reports.',
      path: '/reports',
      tag: 'Archive',
      guestAllowed: false,
      actionLabel: isAuthenticated ? 'View Reports' : 'Sign in to view',
    },
  ];

  const steps = [
    {
      icon: Upload,
      title: 'Upload or record',
      description: 'Provide WAV, WebM, MP3, OGG, M4A, or FLAC audio, or capture directly from your mic.',
    },
    {
      icon: Scan,
      title: 'Inspect real model outputs',
      description: 'AASIST checks anti-spoofing cues and optional ECAPA-TDNN compares speaker embeddings.',
    },
    {
      icon: FileText,
      title: 'Review & export PDF',
      description: 'See plain-language findings first, expand technical details, and download A4 PDF reports.',
    },
  ];

  return (
    <div className="vg-page-bg">
      {/* Signature Face of Sound Hero (V2 + V3 compliant) */}
      <FaceOfSoundHero
        user={user}
        profile={profile}
        session={session}
        isAuthenticated={isAuthenticated}
        guestTrialLabel={guestTrialLabel}
        guestTrialExhausted={Boolean(guestQuota?.exhausted)}
        onAnalyzeClick={() => handleOpenTool('/quick-analysis')}
        onCompareClick={() => handleOpenTool('/audio-comparison')}
        onSignInClick={() => handleOpenTool('/quick-analysis', { requireAuth: true, exhaustedPrompt: true })}
      />

      {/* Restrained Live Engine Status Strip */}
      <section className="border-b border-[var(--vg-line)] bg-[var(--vg-bg)]">
        <div className="page-shell py-6">
          <div
            data-testid="unified-ai-engine-card"
            className="flex flex-col sm:flex-row sm:items-center justify-between gap-4"
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="h-9 w-9 rounded-lg border border-[var(--vg-line)] flex items-center justify-center flex-shrink-0">
                <AudioLines className="h-4 w-4 text-[var(--vg-ink-accent)]" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-semibold text-[var(--vg-fg)]">Unified AI Engine</div>
                <div className="text-xs text-[var(--vg-sub)] truncate">
                  AASIST (ASVspoof2019 LA) · ECAPA-TDNN (192-D Speaker Match)
                </div>
              </div>
            </div>

            <div className="flex items-center gap-4 flex-shrink-0">
              <div
                data-testid="unified-engine-waveform"
                className="hidden md:flex items-center gap-1 h-7"
                aria-hidden="true"
              >
                {[0.4, 0.75, 0.55, 0.95, 0.6, 0.85, 0.5, 0.7].map((ratio, i) => (
                  <motion.span
                    key={i}
                    animate={{ scaleY: [0.55, 1, 0.55] }}
                    transition={{
                      repeat: Infinity,
                      duration: 1.6 + (i % 3) * 0.25,
                      delay: i * 0.08,
                    }}
                    className="w-[3px] rounded-full bg-[var(--vg-ink-accent)] opacity-70"
                    style={{ height: `${Math.round(ratio * 24)}px` }}
                  />
                ))}
              </div>
              <span
                data-testid="unified-engine-status"
                className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-semibold ${
                  engineStatus.healthy
                    ? 'border-[var(--vg-line)] text-[var(--vg-fg)]'
                    : 'border-red-400/50 text-red-400'
                }`}
              >
                <span
                  className={`h-2 w-2 rounded-full ${
                    engineStatus.healthy ? 'bg-[var(--vg-a)]' : 'bg-red-500'
                  }`}
                />
                {engineStatus.label}
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Core Workspace Tools */}
      <section id="features" className="py-16 sm:py-20">
        <div className="page-shell">
          <div className="max-w-2xl mb-10">
            <div className="eyebrow mb-3">Workspace</div>
            <h2 className="section-title">Everything in two focused tools</h2>
            <p className="section-subtitle">
              Try Quick Analysis or Audio Comparison free (2 guest analyses total). Sign in for saved history, dashboard, and PDF reports.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 border-t border-[var(--vg-line)]">
            {features.map((feature, idx) => (
              <div
                key={feature.title} data-vg-reveal=""
                className={`py-8 flex flex-col justify-between gap-6 border-b border-[var(--vg-line)] ${
                  idx % 2 === 0 ? 'md:pr-10 md:border-r md:border-[var(--vg-line)]' : 'md:pl-10'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-3 mb-4">
                    <span className="text-sm text-[var(--vg-sub)]">0{idx + 1}</span>
                    <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--vg-muted)]">
                      {feature.tag}
                    </span>
                  </div>
                  <ToolPreview path={feature.path} />
                  <h3 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-[var(--vg-fg)] mb-2">
                    {feature.title}
                  </h3>
                  <p className="text-sm sm:text-[15px] leading-relaxed text-[var(--vg-sub)] max-w-md">
                    {feature.description}
                  </p>
                </div>

                <div>
                  <button
                    type="button"
                    onClick={() => handleOpenTool(feature.path, { requireAuth: !feature.guestAllowed })}
                    className="inline-flex items-center gap-2 text-sm font-semibold text-[var(--vg-fg)] hover:text-[var(--vg-ink-accent)] transition"
                  >
                    {!isAuthenticated && !feature.guestAllowed && (
                      <Lock className="h-3.5 w-3.5 text-[var(--vg-muted)]" />
                    )}
                    <span className="underline underline-offset-[5px] decoration-[var(--vg-line)]">
                      {feature.actionLabel}
                    </span>
                    <ArrowUpRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* How It Works */}
      <section data-vg-reveal="" id="how-it-works" className="py-14 sm:py-20 border-t border-[var(--vg-line)]">
        <div className="page-shell">
          <div className="max-w-xl mb-10">
            <div className="eyebrow mb-3">Workflow</div>
            <h2 className="section-title">How it works</h2>
            <p className="section-subtitle">
              Three direct steps from voice input to an explainable, shareable report.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
            {steps.map((step, idx) => (
              <div key={step.title} className="space-y-3 border-t border-[var(--vg-line)] pt-6">
                <div className="flex items-center justify-between">
                  <step.icon className="h-5 w-5 text-[var(--vg-ink-accent)]" />
                  <span className="text-xs font-mono text-[var(--vg-muted)]">0{idx + 1}</span>
                </div>
                <h3 className="font-display text-lg font-bold text-[var(--vg-fg)]">{step.title}</h3>
                <p className="text-sm leading-relaxed text-[var(--vg-sub)]">{step.description}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Honest Beta Notes & Contact */}
      <section data-vg-reveal="" id="contact" className="py-14 sm:py-20 border-t border-[var(--vg-line)]">
        <div className="page-shell grid lg:grid-cols-2 gap-12">
          <div className="space-y-4">
            <div className="eyebrow">Transparency</div>
            <h2 className="section-title">Academic research prototype</h2>
            <p className="text-sm sm:text-[15px] leading-relaxed text-[var(--vg-sub)] max-w-lg">
              VoiceGuard pairs pretrained AASIST anti-spoofing and SpeechBrain ECAPA-TDNN models.
              Raw logits are uncalibrated decision-support outputs — never definitive proof of
              fraud. Raw audio is never saved to the database.
            </p>
            <p className="text-xs sm:text-sm leading-relaxed text-[var(--vg-muted)] max-w-lg">
              Beta note: noisy clips and longer multi-window scans can trigger false flags prior to
              domain fine-tuning. Always review audio quality and context before acting on a result.
            </p>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              setContactSent(true);
              setContactEmail('');
              setContactMsg('');
            }}
            className="space-y-3.5 max-w-lg"
          >
            <h3 className="font-display text-lg font-bold text-[var(--vg-fg)]">Questions or feedback</h3>
            {contactSent && (
              <div className="p-3 rounded-lg border border-[var(--vg-line)] bg-[var(--vg-subtle-bg)] text-xs text-[var(--vg-fg)] flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-[var(--vg-ink-accent)] flex-shrink-0" />
                <span>Note recorded locally for this session.</span>
              </div>
            )}
            <input
              type="email"
              value={contactEmail}
              onChange={(e) => setContactEmail(e.target.value)}
              placeholder="you@example.com"
              className="input-field"
              required
            />
            <textarea
              value={contactMsg}
              onChange={(e) => setContactMsg(e.target.value)}
              placeholder="Your message..."
              rows={3}
              className="input-field resize-none"
              required
            />
            <button type="submit" className="btn-primary">
              Send message
              <ArrowUpRight className="h-4 w-4" />
            </button>
          </form>
        </div>
      </section>

      <GuestAuthModal
        isOpen={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        intendedPath={intendedPath}
        {...(authModalCopy || {})}
      />
    </div>
  );
}
