import { useState } from 'react';
import { motion } from 'framer-motion';
import {
  Mail,
  MapPin,
  Phone,
  Github,
  Twitter,
  Linkedin,
  Send,
  Shield,
  CheckCircle2,
} from 'lucide-react';

export default function ContactPage() {
  const [formData, setFormData] = useState({
    name: '',
    email: '',
    subject: '',
    message: '',
  });
  const [status, setStatus] = useState('idle');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setStatus('submitting');
    await new Promise((r) => setTimeout(r, 800));
    setStatus('success');
    setFormData({ name: '', email: '', subject: '', message: '' });
  };

  const handleChange = (e) => {
    setFormData({ ...formData, [e.target.name]: e.target.value });
  };

  const contactInfo = [
    { icon: Mail, label: 'Email', value: 'support@voiceguard.io', href: 'mailto:support@voiceguard.io' },
    { icon: Phone, label: 'Project Desk', value: '+1 (555) 123-VGAI', href: 'tel:+15551238424' },
    { icon: MapPin, label: 'Lab', value: 'Final Year CSE AI Security Project', href: '#' },
  ];

  return (
    <div className="vg-page-bg text-white pt-24 pb-20">
      <div className="page-shell relative z-10 max-w-6xl mx-auto">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="light-band-glass p-6 sm:p-10 text-center max-w-3xl mx-auto mb-12"
        >
          <div className="eyebrow mb-4 inline-block">Get in Touch</div>
          <h1 className="font-display text-4xl sm:text-5xl lg:text-6xl font-black tracking-tight text-white mb-4">
            Let&apos;s Talk About <span className="text-gradient">Voice Security</span>
          </h1>
          <p className="text-base sm:text-lg text-white/85 leading-relaxed">
            Questions about VoiceGuard, model outputs, or verification reports? Reach out below.
          </p>
        </motion.div>

        <div className="grid lg:grid-cols-3 gap-8">
          <div className="lg:col-span-1 space-y-6">
            <div className="glass-card p-6">
              <h2 className="text-xl font-bold text-white mb-5">Contact Information</h2>
              <div className="space-y-4">
                {contactInfo.map((item) => (
                  <a
                    key={item.label}
                    href={item.href}
                    className="flex items-start gap-4 p-4 rounded-xl bg-white/[0.04] border border-white/15 hover:border-brand-400/60 transition group"
                  >
                    <div className="h-10 w-10 rounded-lg bg-brand-500/20 border border-brand-400/40 text-brand-300 flex items-center justify-center flex-shrink-0 group-hover:scale-105 transition">
                      <item.icon className="h-5 w-5" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="font-semibold text-white">{item.label}</h3>
                      <p className="text-white/75 text-sm break-words">{item.value}</p>
                    </div>
                  </a>
                ))}
              </div>
            </div>

            <div className="glass-card p-6">
              <h2 className="text-xl font-bold text-white mb-4">Channels</h2>
              <div className="flex gap-3">
                {[
                  { icon: Github, href: 'https://github.com', label: 'GitHub' },
                  { icon: Twitter, href: 'https://twitter.com', label: 'Twitter' },
                  { icon: Linkedin, href: 'https://linkedin.com', label: 'LinkedIn' },
                ].map((social) => (
                  <a
                    key={social.label}
                    href={social.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={social.label}
                    className="h-11 w-11 rounded-xl bg-white/[0.04] border border-white/15 flex items-center justify-center text-white/80 hover:border-brand-400 hover:text-brand-300 transition"
                  >
                    <social.icon className="h-5 w-5" />
                  </a>
                ))}
              </div>
            </div>

            <div className="glass-card p-6">
              <div className="p-4 rounded-xl bg-brand-500/15 border border-brand-400/35 text-white">
                <h3 className="font-bold flex items-center gap-2 mb-2 text-sm">
                  <Shield className="h-4 w-4 text-brand-300" />
                  Privacy Notice
                </h3>
                <p className="text-xs text-white/80 leading-relaxed">
                  Uploaded audio samples are processed transiently for verification and never retained on the server.
                </p>
              </div>
            </div>
          </div>

          <div className="lg:col-span-2">
            <form onSubmit={handleSubmit} className="glass-card p-6 sm:p-8">
              <h2 className="text-xl font-bold text-white mb-6">Send a Message</h2>

              {status === 'success' && (
                <div className="mb-6 p-4 rounded-xl bg-brand-500/20 border border-brand-400/40 text-white flex items-center gap-3">
                  <CheckCircle2 className="h-5 w-5 text-brand-300 flex-shrink-0" />
                  <div>
                    <p className="font-medium text-sm">Message recorded.</p>
                    <p className="text-xs text-white/80">Thank you for contacting VoiceGuard.</p>
                  </div>
                </div>
              )}

              <div className="grid sm:grid-cols-2 gap-5 mb-5">
                <div>
                  <label htmlFor="contact-name" className="block text-sm font-medium text-white/90 mb-2">
                    Full Name
                  </label>
                  <input
                    id="contact-name"
                    name="name"
                    type="text"
                    value={formData.name}
                    onChange={handleChange}
                    required
                    disabled={status === 'submitting'}
                    className="input-field"
                    placeholder="Your name"
                  />
                </div>
                <div>
                  <label htmlFor="contact-email" className="block text-sm font-medium text-white/90 mb-2">
                    Email Address
                  </label>
                  <input
                    id="contact-email"
                    name="email"
                    type="email"
                    value={formData.email}
                    onChange={handleChange}
                    required
                    disabled={status === 'submitting'}
                    className="input-field"
                    placeholder="you@example.com"
                  />
                </div>
              </div>

              <div className="mb-5">
                <label htmlFor="contact-subject" className="block text-sm font-medium text-white/90 mb-2">
                  Subject <span className="text-white/60">(optional)</span>
                </label>
                <select
                  id="contact-subject"
                  name="subject"
                  value={formData.subject}
                  onChange={handleChange}
                  disabled={status === 'submitting'}
                  className="input-field"
                >
                  <option value="">Select a topic</option>
                  <option value="general">General Inquiry</option>
                  <option value="support">Technical Support</option>
                  <option value="research">Academic Collaboration</option>
                  <option value="other">Other</option>
                </select>
              </div>

              <div className="mb-6">
                <label htmlFor="contact-message" className="block text-sm font-medium text-white/90 mb-2">
                  Message
                </label>
                <textarea
                  id="contact-message"
                  name="message"
                  rows={5}
                  value={formData.message}
                  onChange={handleChange}
                  required
                  disabled={status === 'submitting'}
                  className="input-field resize-none"
                  placeholder="Tell us how we can help..."
                />
              </div>

              <button
                type="submit"
                disabled={status === 'submitting'}
                className="btn-primary w-full py-3.5 text-base"
              >
                <Send className="h-4 w-4" />
                {status === 'submitting' ? 'Sending...' : 'Send Message'}
              </button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
