import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';

/**
 * WelcomeScreen — full-screen cinematic intro.
 *
 * ALWAYS black regardless of theme (per spec). Tapping anywhere slides it up
 * and reveals the homepage. The background is a replaceable image asset at
 * /public/backgrounds/welcome-bg.jpg (or .png). Drop your own image there.
 */
export default function WelcomeScreen({ onComplete }) {
  const [leaving, setLeaving] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    // Lock scroll while welcome is visible
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = '';
    };
  }, []);

  const handleContinue = () => {
    if (leaving) return;
    setLeaving(true);
    // Let the exit animation finish, then reveal /home
    window.setTimeout(() => {
      navigate('/home');
      onComplete?.();
    }, 900);
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      handleContinue();
    }
  };

  return (
    <AnimatePresence>
      {!leaving && (
        <motion.div
          key="welcome"
          initial={{ y: 0 }}
          exit={{ y: '-100vh', transition: { duration: 0.9, ease: [0.22, 1, 0.36, 1] } }}
          onClick={handleContinue}
          onKeyDown={handleKeyDown}
          role="button"
          tabIndex={0}
          aria-label="Tap or click anywhere to continue to VoiceGuard"
          className="fixed inset-0 z-[100] flex items-center justify-center overflow-hidden bg-black cursor-pointer"
          style={{ backgroundColor: '#000' }}
        >
          {/* Black-and-white glossy abstract texture — REPLACE THIS IMAGE */}
          <div
            className="absolute inset-0 bg-cover bg-center opacity-30"
            style={{
              backgroundImage:
                'url(/backgrounds/welcome-bg.jpg), linear-gradient(135deg, #000 0%, #111 50%, #000 100%)',
            }}
          />
          {/* Vignette + subtle emerald ambient */}
          <div className="absolute inset-0 bg-gradient-to-t from-black via-black/40 to-black/80" />
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(16,185,129,0.08),transparent_65%)]" />

          {/* Center text */}
          <motion.div
            initial={{ opacity: 0, y: 30, filter: 'blur(12px)' }}
            animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
            transition={{ delay: 0.4, duration: 1.4, ease: [0.22, 1, 0.36, 1] }}
            className="relative z-10 px-8 text-center"
          >
            <motion.h1
              initial={{ scale: 0.92 }}
              animate={{ scale: 1 }}
              transition={{ delay: 0.7, duration: 1.2, ease: 'easeOut' }}
              className="font-logo text-white text-4xl sm:text-6xl md:text-7xl lg:text-8xl font-black tracking-[0.2em]"
              style={{
                textShadow: '0 0 40px rgba(16,185,129,0.4), 0 0 80px rgba(16,185,129,0.2)',
                WebkitTextStroke: '1px rgba(255,255,255,0.1)',
              }}
            >
              WELCOME
            </motion.h1>

            <motion.p
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 1.0, duration: 1.2 }}
              className="mt-4 font-display text-white/70 text-lg sm:text-2xl md:text-3xl font-medium tracking-[0.35em]"
            >
              TO VOICEGUARD
            </motion.p>

            {/* Subtle loading shimmer line */}
            <motion.div
              initial={{ width: 0 }}
              animate={{ width: '60%' }}
              transition={{ delay: 1.2, duration: 1.5, ease: 'easeInOut' }}
              className="mx-auto mt-10 h-0.5 bg-gradient-to-r from-transparent via-brand-500 to-transparent"
            />
          </motion.div>

          {/* Bottom hint — tiny, not distracting */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 2.0, duration: 0.8 }}
            className="absolute bottom-10 text-center"
          >
            <p className="text-white/40 text-sm tracking-widest uppercase">
              Click anywhere to continue
            </p>
            <motion.div
              animate={{ y: [0, 6, 0] }}
              transition={{ repeat: Infinity, duration: 2 }}
              className="mt-2 mx-auto h-8 w-0.5 bg-white/20"
            />
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}