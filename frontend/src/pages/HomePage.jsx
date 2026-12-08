import { useState, useEffect } from 'react';
import { useNavigate, useLocation, Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  Play,
  Shield,
  Brain,
  Fingerprint,
  AudioLines,
  BarChart3,
  Waves,
  Scan,
  ArrowRight,
  Upload,
  CheckCircle2,
  Layers,
  FileText,
  Lock,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import GuestAuthModal from '../components/GuestAuthModal';
import { consumePendingAuthRedirect } from '../utils/redirectSafety';
import { getApiBaseUrl } from '../services/detectionApi';

/**
 * Derive personalized display name without ever exposing the full email address.
 * Priority:
 * 1. User's preferred profile full_name
 * 2. Supabase / OAuth user_metadata full_name / name
 * 3. Email username before '@'
 */
export function resolveDisplayUsername(user, profile, session) {
  const preferred = (profile?.full_name || '').trim();
  if (preferred) return preferred;

  const meta = session?.user?.user_metadata || {};
  const supaName = (meta.full_name || '').trim();
  if (supaName) return supaName;

  const googleName = (meta.name || '').trim();
  if (googleName) return googleName;

  const rawEmail = (user?.email || session?.user?.email || '').trim();
  if (rawEmail && rawEmail.includes('@')) {
    return rawEmail.split('@')[0];
  }
  return (user?.name || 'User').trim();
}

export default function HomePage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, profile, session, isAuthenticated } = useAuth();
  const [contactEmail, setContactEmail] = useState('');
  const [contactMsg, setContactMsg] = useState('');
  const [contactSent, setContactSent] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [intendedPath, setIntendedPath] = useState('/quick-analysis');
  const [engineStatus, setEngineStatus] = useState({
    label: 'Checking Engine...',
    healthy: true,
    modelsReady: false,
  });

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const wakeTimer = window.setTimeout(() => {
      if (active) {
        setEngineStatus((prev) =>
          prev.label === 'Checking Engine...'
            ? { ...prev, label: 'Waking AI Engine (~15s)...' }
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

  const handleOpenRestricted = (targetPath) => {
    if (isAuthenticated) {
      navigate(targetPath);
      return;
    }
    setIntendedPath(targetPath);
    setAuthModalOpen(true);
  };

  useEffect(() => {
    if (!isAuthenticated) return;
    const pending = consumePendingAuthRedirect('');
    if (pending && pending !== '/home') {
      navigate(pending, { replace: true });
    }
  }, [isAuthenticated, navigate]);

  const displayUsername = isAuthenticated
    ? resolveDisplayUsername(user, profile, session)
    : '';

  const scrollToSection = (id) => {
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  useEffect(() => {
    if (location.hash) {
      const id = location.hash.slice(1);
      const el = document.getElementById(id);
      if (el) {
        setTimeout(() => el.scrollIntoView({ behavior: 'smooth' }), 100);
      }
    }
  }, [location.hash]);

  const features = [
    {
      icon: Shield,
      title: 'Quick Voice Analysis',
      description:
        'Single-recording AI voice detection, genuine voice biomarkers, audio quality checks, interactive waveform & STFT spectrogram, pitch metrics, and Quick Scan or Full Recording Scan.',
      path: '/quick-analysis',
      tag: 'Primary Tool · AASIST',
      specs: '16 kHz Mono · Full Recording / Quick Scan · Pitch & STFT · A4 PDF Export',
    },
    {
      icon: AudioLines,
      title: 'Audio Comparison',
      description:
        'Compare two recordings side-by-side for vocal identity matching, individual authenticity, reference reliability, acoustic delta, combined risk, and dual waveforms & spectrograms.',
      path: '/audio-comparison',
      tag: 'Primary Tool · AASIST + ECAPA',
      specs: 'Dual Waveforms & Spectrograms · 192-D Identity Match · Combined Risk · PDF Export',
    },
    {
      icon: BarChart3,
      title: 'Workspace Dashboard',
      description:
        'Real-time account metrics, feature usage charts, prediction distribution, and recent audit activity strictly scoped to your verified profile.',
      path: '/dashboard',
      tag: 'Live Analytics',
      specs: 'Real DB Counts · Date Range Trends · Saved Reports & Activity Timeline',
    },
    {
      icon: FileText,
      title: 'History & My Reports',
      description:
        'Automatically saved analyses with category filters, renaming, re-analysis, CSV export, and reproducible A4 PDF reports with favorites & sharing.',
      path: '/reports',
      tag: 'Archive & Export',
      specs: 'Auto-Save · Categorized History · Versioned PDF Snapshots · Favorites',
    },
  ];

  const steps = [
    {
      icon: Upload,
      title: 'Upload or Record',
      description: 'Upload WAV/WebM/MP3/OGG/M4A/FLAC audio or record directly from your microphone.',
    },
    {
      icon: Scan,
      title: 'Dual Neural Pipeline',
      description: 'AASIST inspects deepfake artifacts and optional ECAPA-TDNN verifies speaker identity.',
    },
    {
      icon: FileText,
      title: 'Explain & Export PDF',
      description: 'Inspect raw model scores, explanations, visuals, and download an A4 PDF report.',
    },
  ];

  return (
    <div className="vg-page-bg text-white">
      <main className="relative z-10">
        {/* Hero Section */}
        <section className="relative pt-24 pb-12 lg:pt-28 lg:pb-20">
          <div className="page-shell">
            <div className="light-band-glass p-6 sm:p-10 lg:p-12">
              {isAuthenticated && displayUsername && (
                <motion.div
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
                  data-testid="personalized-welcome-heading"
                  className="w-full text-center mb-8"
                >
                  <div className="eyebrow mb-3 mx-auto">
                    <CheckCircle2 className="h-3.5 w-3.5 text-brand-300" />
                    Authenticated Workspace
                  </div>
                  <h1 className="vg-welcome-calligraphy">
                    Welcome, {displayUsername}
                  </h1>
                </motion.div>
              )}

              <div className="flex flex-col lg:flex-row items-center justify-between gap-10">
                <div className="flex-1 max-w-2xl">
                  {!isAuthenticated && (
                    <div className="eyebrow mb-5">
                      <span className="h-2 w-2 rounded-full bg-brand-400" />
                      VOICEGUARD · Audio Security &amp; Acoustic Analysis
                    </div>
                  )}

                  <h1 className="font-display text-4xl sm:text-5xl lg:text-6xl font-black tracking-tight text-white mb-5">
                    Trust Every Voice.{' '}
                    <span className="text-white">Verify Every Sound.</span>
                  </h1>

                  <p className="text-white/85 text-base sm:text-lg leading-relaxed mb-8">
                    AI-based voice deepfake detection and speaker verification powered by official
                    pretrained AASIST and ECAPA-TDNN models with interactive visualizations and
                    downloadable A4 PDF forensic reports.
                  </p>

                  <div className="flex flex-col sm:flex-row gap-3.5">
                    <button
                      type="button"
                      onClick={() => handleOpenRestricted('/quick-analysis')}
                      className="btn-primary text-base sm:text-lg px-7 py-4 shadow-glow"
                    >
                      {isAuthenticated ? <Play className="h-5 w-5" /> : <Lock className="h-5 w-5" />}
                      Quick Voice Analysis
                    </button>
                    <button
                      type="button"
                      onClick={() => handleOpenRestricted('/audio-comparison')}
                      className="btn-secondary text-base sm:text-lg px-7 py-4"
                    >
                      {isAuthenticated ? <AudioLines className="h-5 w-5" /> : <Lock className="h-5 w-5" />}
                      Audio Comparison
                    </button>
                  </div>
                </div>

                {/* Hero Unified Capabilities Card */}
                <div className="w-full lg:flex-1 max-w-md">
                  <div
                    data-testid="unified-ai-engine-card"
                    className="glass-card p-6 sm:p-7 border border-brand-400/45 shadow-glow relative overflow-hidden"
                  >
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute -top-20 -right-20 h-44 w-44 rounded-full blur-2xl"
                      style={{
                        background:
                          'radial-gradient(circle, rgb(var(--vg-brand-500) / 0.24) 0%, transparent 70%)',
                      }}
                    />
                    <div className="relative flex items-center justify-between mb-5">
                      <div className="flex items-center gap-2.5">
                        <div className="h-9 w-9 rounded-xl bg-brand-500/20 border border-brand-400/40 flex items-center justify-center shadow-[0_0_14px_rgb(var(--vg-brand-500)/0.28)]">
                          <AudioLines className="h-5 w-5 text-brand-400" />
                        </div>
                        <span className="font-semibold text-white">Unified AI Engine</span>
                      </div>
                      <span
                        data-testid="unified-engine-status"
                        className={`px-3 py-1 text-xs rounded-full border font-semibold transition ${
                          engineStatus.healthy
                            ? 'bg-brand-500/20 border-brand-400/50 text-white shadow-[0_0_14px_rgb(var(--vg-brand-500)/0.25)]'
                            : 'bg-red-500/20 border-red-400/40 text-red-200'
                        }`}
                      >
                        {engineStatus.label}
                      </span>
                    </div>

                    <div
                      data-testid="unified-engine-waveform"
                      className="relative h-28 rounded-xl bg-black/35 border border-brand-400/25 flex items-center justify-center overflow-hidden mb-5 shadow-inner"
                    >
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0"
                        style={{
                          background:
                            'radial-gradient(ellipse at center, rgb(var(--vg-brand-500) / 0.14) 0%, transparent 70%)',
                        }}
                      />
                      <div className="relative flex items-center gap-1.5">
                        {[0.35, 0.7, 0.55, 0.95, 0.6, 0.85, 0.45, 0.9, 0.5, 0.75, 0.4, 0.65].map(
                          (ratio, i) => (
                            <motion.div
                              key={i}
                              animate={{ scaleY: [0.6, 1.15, 0.6] }}
                              transition={{
                                repeat: Infinity,
                                duration: 1.4 + (i % 4) * 0.25,
                                delay: i * 0.08,
                              }}
                              className="w-2 rounded-full bg-gradient-to-t from-brand-600 via-brand-500 to-brand-300 shadow-[0_0_12px_rgb(var(--vg-brand-500)/0.45)]"
                              style={{ height: `${Math.round(ratio * 76)}px` }}
                            />
                          )
                        )}
                      </div>
                    </div>

                    <div className="relative grid grid-cols-2 gap-3 text-center">
                      <div className="rounded-xl bg-black/25 border border-brand-400/30 hover:border-brand-400/60 hover:shadow-[0_0_18px_rgb(var(--vg-brand-500)/0.20)] transition p-3.5">
                        <div className="text-lg font-bold text-white">AASIST</div>
                        <div className="text-xs text-white/75 mt-0.5">ASVspoof2019 LA</div>
                      </div>
                      <div className="rounded-xl bg-black/25 border border-brand-400/30 hover:border-brand-400/60 hover:shadow-[0_0_18px_rgb(var(--vg-brand-500)/0.20)] transition p-3.5">
                        <div className="text-lg font-bold text-white">ECAPA-TDNN</div>
                        <div className="text-xs text-white/75 mt-0.5">192-D Speaker Match</div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Quick Voice Analysis Spotlight Section (replaces Easy/Medium Mode cards) */}
        <section id="quick-analysis-intro" className="py-10">
          <div className="page-shell">
            <div className="glass-card p-6 sm:p-10 border-brand-400/35">
              <div className="grid lg:grid-cols-3 gap-6 items-center">
                <div className="lg:col-span-2 space-y-3">
                  <div className="eyebrow">Unified AI Analysis Workspace</div>
                  <h2 className="section-title">Quick Voice Analysis</h2>
                  <p className="text-white/85 text-sm sm:text-base leading-relaxed max-w-2xl">
                    Analyze a single voice recording with AASIST deepfake detection, or attach an
                    optional reference voice to run ECAPA-TDNN speaker verification and combined risk
                    assessment in one workspace—complete with interactive waveforms, 2D STFT
                    spectrograms, transparent explanations, and printable A4 PDF reports.
                  </p>
                  <div className="flex flex-wrap gap-2 pt-2 text-xs text-white/90">
                    <span className="px-3 py-1.5 rounded-lg bg-white/[0.08] border border-brand-400/30">
                      Single-Voice Detection
                    </span>
                    <span className="px-3 py-1.5 rounded-lg bg-white/[0.08] border border-brand-400/30">
                      Optional Reference Speaker Match
                    </span>
                    <span className="px-3 py-1.5 rounded-lg bg-white/[0.08] border border-brand-400/30">
                      Combined AASIST + ECAPA
                    </span>
                    <span className="px-3 py-1.5 rounded-lg bg-white/[0.08] border border-brand-400/30">
                      A4 PDF Forensic Report
                    </span>
                  </div>
                </div>
                <div className="flex flex-col gap-3">
                  <button
                    type="button"
                    onClick={() => handleOpenRestricted('/quick-analysis')}
                    className="btn-primary w-full py-4 text-base"
                  >
                    {isAuthenticated ? <Layers className="h-5 w-5" /> : <Lock className="h-5 w-5" />}
                    Launch Quick Voice Analysis
                  </button>
                  <p className="text-xs text-white/75 text-center">
                    {isAuthenticated
                      ? 'Opt-in cloud history saving active for your account.'
                      : 'Sign in or create a free account to analyze voices and export PDF reports.'}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Six Functional Features Grid */}
        <section id="features" className="py-14">
          <div className="page-shell">
            <div className="light-band-glass p-6 sm:p-10 mb-8">
              <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
                <div>
                  <div className="eyebrow mb-3">Unified Analysis Suite</div>
                  <h2 className="section-title">Two Primary Tools, Complete Insight</h2>
                  <p className="section-subtitle">
                    Every analytical capability consolidated into Quick Voice Analysis and Audio
                    Comparison with real neural inference and A4 PDF reports.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleOpenRestricted('/quick-analysis')}
                  className="btn-secondary text-sm self-start md:self-auto"
                >
                  Open Quick Analysis <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {features.map((feature, idx) => (
                <motion.div
                  key={feature.title}
                  initial={{ opacity: 0, y: 16 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: idx * 0.06, duration: 0.45 }}
                  whileHover={{ y: -4 }}
                  className="glass-card p-6 flex flex-col justify-between hover:shadow-glow active:scale-[0.99] transition"
                >
                  <div className="mb-6">
                    <div className="flex items-center justify-between mb-4">
                      <div className="inline-flex items-center justify-center h-12 w-12 rounded-xl bg-brand-500/20 border border-brand-400/40 text-brand-300">
                        <feature.icon className="h-6 w-6" />
                      </div>
                      <span className="text-[11px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-brand-500/20 text-white border border-brand-400/40">
                        {feature.tag}
                      </span>
                    </div>
                    <h3 className="text-lg font-bold text-white mb-2">{feature.title}</h3>
                    <p className="text-white/80 text-sm mb-3">{feature.description}</p>
                    <div className="text-xs text-white/65 border-t border-white/15 pt-2.5">
                      {feature.specs}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleOpenRestricted(feature.path)}
                    className="btn-primary w-full py-2.5 text-sm"
                  >
                    {isAuthenticated ? 'Launch Tool' : 'Unlock Feature'}{' '}
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </motion.div>
              ))}
            </div>
          </div>
        </section>

        {/* How It Works */}
        <section id="how-it-works" className="py-12">
          <div className="page-shell">
            <div className="light-band-glass p-6 sm:p-10">
              <div className="text-center mb-10">
                <div className="eyebrow mb-3">Workflow</div>
                <h2 className="section-title">How VoiceGuard Works</h2>
                <p className="section-subtitle mx-auto">
                  Three transparent steps from audio capture to explainable model results and PDF
                  export.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                {steps.map((step, idx) => (
                  <div
                    key={step.title}
                    className="glass-card p-6 flex flex-col items-center text-center"
                  >
                    <div className="h-14 w-14 rounded-2xl bg-brand-500/20 border border-brand-400/40 flex items-center justify-center mb-4">
                      <step.icon className="h-7 w-7 text-brand-300" />
                    </div>
                    <h3 className="text-lg font-bold text-white">{step.title}</h3>
                    <p className="mt-2 text-sm text-white/80">{step.description}</p>
                    <span className="mt-4 px-3.5 py-1 rounded-full bg-white/[0.08] border border-white/15 text-xs font-mono text-white/90">
                      Step {idx + 1}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* About */}
        <section id="about" className="py-12">
          <div className="page-shell">
            <div className="glass-card p-6 sm:p-10">
              <div className="flex flex-col lg:flex-row items-center gap-10">
                <div className="flex-1">
                  <div className="eyebrow mb-3">Our Mission</div>
                  <h2 className="section-title mb-4">About VoiceGuard</h2>
                  <p className="text-white/85 text-base sm:text-lg leading-relaxed mb-4">
                    VoiceGuard is an academic voice security platform combining pretrained AASIST
                    anti-spoofing detection and SpeechBrain ECAPA-TDNN speaker verification in one
                    accessible interface.
                  </p>
                  <p className="text-white/75 text-sm sm:text-base leading-relaxed">
                    Beta Research Prototype: results separate raw uncalibrated model logits and
                    rule-based assessments from client-side acoustic measurements while protecting
                    privacy by never storing raw audio. Longer full-recording scans and noisy
                    recordings remain experimental prior to future domain fine-tuning.
                  </p>
                </div>
                <div className="w-full lg:flex-1 max-w-md">
                  <div className="rounded-2xl border border-brand-400/35 bg-black/30 p-6">
                    <div className="flex items-center gap-4 mb-6">
                      <div className="h-14 w-14 rounded-2xl bg-brand-500/20 border border-brand-400/40 flex items-center justify-center">
                        <Shield className="h-7 w-7 text-brand-300" />
                      </div>
                      <div>
                        <h3 className="font-bold text-white">Why VoiceGuard?</h3>
                        <p className="text-sm text-white/75">Built for transparent verification.</p>
                      </div>
                    </div>
                    <div className="grid grid-cols-3 gap-3 text-center">
                      {[
                        ['Workspace', '2 Core Tools'],
                        ['Models', 'AASIST+ECAPA'],
                        ['Reports', 'A4 PDF'],
                      ].map(([label, value]) => (
                        <div key={label} className="p-2.5 rounded-xl bg-white/[0.05] border border-white/10">
                          <div className="text-sm sm:text-base font-bold text-brand-300">{value}</div>
                          <div className="text-[11px] text-white/75 mt-1">{label}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Contact */}
        <section id="contact" className="py-12 pb-20">
          <div className="page-shell">
            <div className="glass-card p-6 sm:p-10">
              <div className="text-center mb-8">
                <div className="eyebrow mb-3">Get in Touch</div>
                <h2 className="section-title">Contact</h2>
                <p className="section-subtitle mx-auto">
                  Questions about VoiceGuard&apos;s audio pipeline or academic research?
                </p>
              </div>

              <div className="grid md:grid-cols-2 gap-8 max-w-4xl mx-auto">
                <div className="space-y-4">
                  {[
                    { label: 'Project Support', value: 'support@voiceguard.io' },
                    { label: 'Workspace', value: 'Quick Voice Analysis (/quick-analysis)' },
                    { label: 'Models', value: 'AASIST (ASVspoof2019 LA) & ECAPA-TDNN' },
                  ].map((item) => (
                    <div
                      key={item.label}
                      className="p-4 rounded-xl bg-white/[0.05] border border-white/10 flex items-start gap-3"
                    >
                      <Shield className="h-5 w-5 text-brand-300 flex-shrink-0 mt-0.5" />
                      <div>
                        <h4 className="font-semibold text-white text-sm">{item.label}</h4>
                        <p className="text-white/75 text-sm">{item.value}</p>
                      </div>
                    </div>
                  ))}
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    setContactSent(true);
                    setContactEmail('');
                    setContactMsg('');
                  }}
                  className="space-y-4"
                >
                  {contactSent && (
                    <div className="p-3 rounded-xl bg-brand-500/20 border border-brand-400/40 text-white text-xs flex items-center gap-2">
                      <CheckCircle2 className="h-4 w-4 text-brand-300 flex-shrink-0" />
                      <span>
                        Message preview recorded locally. For direct academic inquiries, email
                        support@voiceguard.io.
                      </span>
                    </div>
                  )}
                  <input
                    type="email"
                    value={contactEmail}
                    onChange={(e) => setContactEmail(e.target.value)}
                    placeholder="your@email.com"
                    className="input-field"
                    required
                  />
                  <textarea
                    value={contactMsg}
                    onChange={(e) => setContactMsg(e.target.value)}
                    placeholder="Your message..."
                    rows={4}
                    className="input-field resize-none"
                    required
                  />
                  <button type="submit" className="btn-primary w-full">
                    Send Message <ArrowRight className="h-4 w-4" />
                  </button>
                </form>
              </div>
            </div>
          </div>
        </section>
      </main>
      <GuestAuthModal
        isOpen={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        intendedPath={intendedPath}
      />
    </div>
  );
}
