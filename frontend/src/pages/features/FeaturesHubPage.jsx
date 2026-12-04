import { useState } from 'react';
import { motion } from 'framer-motion';
import { useNavigate } from 'react-router-dom';
import {
  Shield,
  Brain,
  Fingerprint,
  AudioLines,
  BarChart3,
  Waves,
  ArrowRight,
  CheckCircle2,
  Layers,
  Lock,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import GuestAuthModal from '../../components/GuestAuthModal';

const FEATURE_LIST = [
  {
    id: 'ai-voice-detection',
    path: '/features/ai-voice-detection',
    icon: Shield,
    title: 'AI Voice Detection',
    tag: 'Feature 01 · AASIST Anti-Spoofing',
    description: 'Identify synthetic voice patterns in real-time using pretrained AASIST.',
    detailedSpecs: [
      'Official ASVspoof2019-LA AASIST model via FastAPI backend',
      'Raw bonafide & spoof logits + rule-based risk classification',
      'Discloses ~4.04s / 64,600-sample analysis window explicitly',
      'Real waveform & spectrogram snapshot inside A4 PDF report',
    ],
  },
  {
    id: 'genuine-voice-analysis',
    path: '/features/genuine-voice-analysis',
    icon: Brain,
    title: 'Genuine Voice Analysis',
    tag: 'Feature 02 · AASIST + Biomarkers',
    description: 'Authenticate speech with AASIST alongside acoustic vocal tract metrics.',
    detailedSpecs: [
      'Backend AASIST authenticity prediction + "Why this result?"',
      'Measured vocal jitter % and amplitude shimmer % (non-neural)',
      'Harmonics-to-Noise Ratio (HNR) & vocal tract formants',
      'Printable A4 PDF export & opt-in Supabase history save',
    ],
  },
  {
    id: 'speaker-verification',
    path: '/features/speaker-verification',
    icon: Fingerprint,
    title: 'Speaker Verification',
    tag: 'Feature 03 · ECAPA-TDNN',
    description: 'Compare and verify unique vocal identities across two speech samples.',
    detailedSpecs: [
      'SpeechBrain pretrained ECAPA-TDNN 192-D embeddings',
      'Raw cosine similarity against documented 0.25 threshold',
      'Supports file upload and browser microphone recording',
      'Supplementary 16-band energy profile & PDF export',
    ],
  },
  {
    id: 'audio-comparison',
    path: '/features/audio-comparison',
    icon: AudioLines,
    title: 'Audio Comparison',
    tag: 'Feature 04 · Dual Analysis',
    description: 'Side-by-side waveforms, signal metrics, and ECAPA / Combined neural verification.',
    detailedSpecs: [
      'Dual-track waveforms with synchronized playback',
      'Real duration delta, peak differential & spectral measurements',
      'Direct ECAPA speaker verification & AASIST + ECAPA combined triggers',
      'Downloadable A4 PDF comparison report',
    ],
  },
  {
    id: 'waveform-visualization',
    path: '/features/waveform-visualization',
    icon: BarChart3,
    title: 'Waveform Visualization',
    tag: 'Feature 05 · Time-Domain',
    description: 'Interactive time-domain audio representation for uploaded or recorded audio.',
    detailedSpecs: [
      'Interactive Canvas 2D waveform rendering',
      'Click-to-scrub timeline with multi-level zoom (1x–8x)',
      'Microphone recording & multi-format decoding support',
      'Measured True Peak, RMS power & clipping indicator',
    ],
  },
  {
    id: 'spectrogram-analysis',
    path: '/features/spectrogram-analysis',
    icon: Waves,
    title: 'Spectrogram Analysis',
    tag: 'Feature 06 · Frequency-Domain',
    description: 'Frequency-domain STFT visualization for deep spectral inspection.',
    detailedSpecs: [
      '2D Time-vs-Frequency Short-Time Fourier Transform (STFT)',
      'Inspect harmonic structure across Viridis, Inferno & Adaptive palettes',
      'Interactive cursor frequency/time coordinate readout',
      '8 kHz frequency reference line overlay',
    ],
  },
];

export default function FeaturesHubPage() {
  const navigate = useNavigate();
  const { isAuthenticated } = useAuth();
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [intendedPath, setIntendedPath] = useState('/quick-analysis');

  const handleOpenRestricted = (targetPath) => {
    if (isAuthenticated) {
      navigate(targetPath);
      return;
    }
    setIntendedPath(targetPath);
    setAuthModalOpen(true);
  };

  return (
    <div className="vg-page-bg text-white pt-24 pb-20">
      <div className="page-shell relative z-10 max-w-7xl mx-auto">
        <div className="light-band-glass p-6 sm:p-10 text-center max-w-4xl mx-auto mb-12">
          <div className="eyebrow mb-4 inline-flex items-center gap-2">
            <span className="h-2 w-2 rounded-full bg-brand-400" />
            Complete VoiceGuard Feature Suite
          </div>
          <h1 className="text-3xl sm:text-5xl font-display font-black tracking-tight text-white mb-4">
            VoiceGuard <span className="text-gradient">Active Features</span>
          </h1>
          <p className="text-sm sm:text-lg text-white/85 mb-6 max-w-2xl mx-auto">
            Every capability connects to genuine pretrained neural inference (AASIST / ECAPA-TDNN)
            or live Web Audio signal inspection.
          </p>
          <button
            type="button"
            onClick={() => handleOpenRestricted('/quick-analysis')}
            className="btn-primary inline-flex text-sm"
          >
            {!isAuthenticated && <Lock className="h-4 w-4" />}
            {isAuthenticated && <Layers className="h-4 w-4" />}
            Open Unified Quick Voice Analysis
          </button>
          {!isAuthenticated && (
            <p className="mt-3 text-xs text-white/75">
              Sign in or create a free account to upload audio, record speech, or run AI analysis.
            </p>
          )}
        </div>

        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-6">
          {FEATURE_LIST.map((feat, idx) => {
            const Icon = feat.icon;
            return (
              <motion.div
                key={feat.id}
                initial={{ opacity: 0, y: 18 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: idx * 0.05 }}
                className="glass-card p-6 flex flex-col justify-between hover:shadow-glow active:scale-[0.99] transition"
              >
                <div>
                  <div className="flex items-start justify-between gap-2 mb-4">
                    <div className="h-12 w-12 rounded-xl bg-brand-500/20 border border-brand-400/40 flex items-center justify-center text-brand-300 flex-shrink-0">
                      <Icon className="h-6 w-6" />
                    </div>
                    <span className="text-[10px] font-bold uppercase tracking-wider px-2.5 py-1 rounded-full border border-brand-400/40 bg-brand-500/20 text-white">
                      {feat.tag}
                    </span>
                  </div>

                  <h2 className="text-xl font-bold text-white mb-2">{feat.title}</h2>
                  <p className="text-sm text-white/80 mb-5 leading-relaxed">{feat.description}</p>

                  <ul className="space-y-2 mb-6 border-t border-white/15 pt-4">
                    {feat.detailedSpecs.map((spec, sIdx) => (
                      <li key={sIdx} className="text-xs text-white/75 flex items-start gap-2">
                        <CheckCircle2 className="h-3.5 w-3.5 text-brand-300 flex-shrink-0 mt-0.5" />
                        <span>{spec}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <button
                  type="button"
                  onClick={() => handleOpenRestricted(feat.path)}
                  className="btn-primary w-full py-2.5 text-sm"
                >
                  {isAuthenticated ? `Open ${feat.title}` : `Unlock ${feat.title}`}
                  <ArrowRight className="h-4 w-4" />
                </button>
              </motion.div>
            );
          })}
        </div>
      </div>

      <GuestAuthModal
        isOpen={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        intendedPath={intendedPath}
      />
    </div>
  );
}
