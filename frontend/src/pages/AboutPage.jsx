import { motion } from 'framer-motion';
import {
  Shield,
  Brain,
  Fingerprint,
  Waves,
  BarChart3,
  Lock,
  Globe,
  Award,
  Zap,
  Target,
  Sparkles,
  Database,
} from 'lucide-react';

export default function AboutPage() {
  const features = [
    {
      icon: Shield,
      title: 'AASIST Deepfake Detection',
      desc: 'Official ASVspoof2019-LA AASIST neural graph network inspecting speech within the ~4.04s / 64,600-sample analysis window.',
    },
    {
      icon: Fingerprint,
      title: 'ECAPA-TDNN Speaker Verification',
      desc: 'SpeechBrain 192-dimensional embeddings computing cosine similarity against a documented 0.25 decision threshold.',
    },
    {
      icon: Brain,
      title: 'Combined Trust Workflow',
      desc: 'Unified evaluation verifying whether both reference and suspected speech are authentic before concluding identity match.',
    },
    {
      icon: Waves,
      title: 'Waveform & STFT Visualization',
      desc: 'Interactive Web Audio time-domain waveform and 2D STFT spectrogram canvases with zoom and frequency inspection.',
    },
    {
      icon: BarChart3,
      title: 'Printable A4 PDF Reports',
      desc: 'Download structured PDF reports with raw logits, acoustic metrics, honest disclosures, and embedded visual snapshots.',
    },
    {
      icon: Lock,
      title: 'Opt-In Privacy Controls',
      desc: 'Guests run inference without account storage. Authenticated users save verified metadata only on opt-in; raw audio is never kept.',
    },
  ];

  const techStack = [
    { icon: Zap, title: 'React + Vite', desc: 'Responsive SPA with real-time Web Audio & MediaRecorder capture.' },
    { icon: Globe, title: 'Tailwind CSS', desc: 'Dynamic guest green and authenticated orange glassmorphism themes.' },
    { icon: Shield, title: 'FastAPI + PyTorch', desc: 'CPU-optimized backend serving AASIST and SpeechBrain ECAPA-TDNN.' },
    { icon: Database, title: 'Supabase PostgreSQL', desc: 'Authenticated profiles, RLS enforcement, and HMAC-verified history.' },
    { icon: Target, title: 'Web Audio + STFT', desc: 'Client-side waveform, RMS/peak, ZCR, F0, and spectrogram inspection.' },
    { icon: Award, title: 'jsPDF Reporting', desc: 'Automated A4 PDF report generation with cross-platform download.' },
  ];

  return (
    <div className="vg-page-bg text-white pt-24 pb-20">
      <div className="page-shell relative z-10 max-w-6xl mx-auto">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="light-band-glass p-6 sm:p-10 text-center max-w-3xl mx-auto mb-12"
        >
          <div className="eyebrow mb-4 inline-block">About VoiceGuard</div>
          <h1 className="font-display text-4xl sm:text-5xl lg:text-6xl font-black tracking-tight text-white mb-4">
            Building Trust in <span className="text-gradient">Every Voice</span>
          </h1>
          <p className="text-base sm:text-lg text-white/85 leading-relaxed">
            VoiceGuard is a final-year CSE project for AI-based voice deepfake detection
            and speaker verification — built with transparency around raw neural scores,
            input windows, and privacy.
          </p>
        </motion.div>

        <section className="grid lg:grid-cols-2 gap-8 items-start mb-16">
          <div className="glass-card p-6 sm:p-8">
            <div className="eyebrow mb-3">Our Mission</div>
            <h2 className="font-display text-2xl sm:text-3xl font-bold text-white mb-4">
              Why VoiceGuard Exists
            </h2>
            <p className="text-white/80 text-base leading-relaxed mb-4">
              Modern speech synthesis can clone voices from short audio clips, raising serious
              concerns around impersonation, fraud, and media integrity.
            </p>
            <p className="text-white/75 text-sm sm:text-base leading-relaxed mb-6">
              VoiceGuard pairs AASIST anti-spoofing with ECAPA-TDNN speaker verification in an
              accessible workspace while reporting raw uncalibrated scores, rule-based risk tiers,
              and honest technical limitations rather than inflated certainty claims.
            </p>
            <div className="flex flex-wrap gap-2">
              <span className="px-3.5 py-1.5 rounded-xl bg-brand-500/20 border border-brand-400/40 text-white text-xs font-medium">
                AI Audio Security
              </span>
              <span className="px-3.5 py-1.5 rounded-xl bg-brand-500/20 border border-brand-400/40 text-white text-xs font-medium">
                Privacy by Default
              </span>
              <span className="px-3.5 py-1.5 rounded-xl bg-brand-500/20 border border-brand-400/40 text-white text-xs font-medium">
                Honest Explainability
              </span>
            </div>
          </div>

          <div className="glass-card p-6 sm:p-8 space-y-5">
            {features.slice(0, 3).map((item) => (
              <div key={item.title} className="flex items-start gap-4">
                <div className="h-11 w-11 rounded-xl bg-brand-500/20 border border-brand-400/40 text-brand-300 flex items-center justify-center flex-shrink-0">
                  <item.icon className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="font-bold text-white mb-1">{item.title}</h3>
                  <p className="text-white/75 text-sm">{item.desc}</p>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="mb-16">
          <div className="light-band-glass p-5 sm:p-6 text-center max-w-xl mx-auto mb-8">
            <div className="eyebrow mb-2 inline-block">Technology Stack</div>
            <h2 className="font-display text-2xl sm:text-3xl font-bold text-white">
              Implemented Architecture
            </h2>
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {techStack.map((tech) => (
              <div key={tech.title} className="glass-card p-6">
                <div className="h-11 w-11 rounded-xl bg-brand-500/20 border border-brand-400/40 text-brand-300 flex items-center justify-center mb-4">
                  <tech.icon className="h-5 w-5" />
                </div>
                <h3 className="font-bold text-white mb-1.5">{tech.title}</h3>
                <p className="text-white/75 text-sm">{tech.desc}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="grid md:grid-cols-3 gap-6">
          <div className="glass-card p-6 sm:p-7">
            <h3 className="font-bold text-white mb-4 flex items-center gap-2">
              <Award className="h-5 w-5 text-brand-300" />
              Academic Scope
            </h3>
            <ul className="space-y-2.5 text-white/80 text-sm">
              <li>• Final Year B.Tech CSE Capstone</li>
              <li>• Voice Deepfake &amp; Biometric Security</li>
              <li>• Uncalibrated Research Decision Support</li>
            </ul>
          </div>

          <div className="glass-card p-6 sm:p-7">
            <h3 className="font-bold text-white mb-4 flex items-center gap-2">
              <Target className="h-5 w-5 text-brand-300" />
              Implemented Capabilities
            </h3>
            <ul className="space-y-2.5 text-white/80 text-sm">
              <li>• Unified Quick Voice Analysis</li>
              <li>• Combined AASIST + ECAPA Evaluation</li>
              <li>• Interactive Waveforms &amp; Spectrograms</li>
              <li>• A4 PDF Report Downloads</li>
            </ul>
          </div>

          <div className="glass-card p-6 sm:p-7">
            <h3 className="font-bold text-white mb-4 flex items-center gap-2">
              <Sparkles className="h-5 w-5 text-brand-300" />
              Known Beta Constraints
            </h3>
            <ul className="space-y-2.5 text-white/80 text-sm">
              <li>• Quick Scan baseline is ~4.04s (ASVspoof2019 LA); multi-window Full Scan can over-flag long genuine speech prior to fine-tuning</li>
              <li>• Serverless CPU inference on Vercel (10–20s cold start; 4.5 MB max payload/request)</li>
              <li>• Raw audio is never saved to the database</li>
            </ul>
          </div>
        </section>
      </div>
    </div>
  );
}
