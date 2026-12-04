import { useEffect, useRef, useState } from 'react';
import { useTheme } from '../context/ThemeContext';
import { getOrCreateAudioPipeline } from '../hooks/useAudio';
import {
  clearActiveAnalyser,
  publishActiveAnalyser,
  subscribeActiveAnalyser,
} from '../utils/audioReactiveBus';

/**
 * AudioWaveBackground — animated ambient & audio-reactive background waves for BOTH
 * dark mode and light mode.
 *
 * - Guest Dark / Guest Light: Emerald green flowing waves & soft green ambient lighting.
 * - Auth Dark / Auth Light: Orange flowing waves (#F97316 / #FF7518 / #FB923C / #EA580C).
 * - Light mode: Tuned softer-yet-clearly-visible translucent strokes over #DCFCE7 / #FFE1C2.
 * - Idle state: Continuous slow organic ambient wave motion.
 * - Audio playback state: Subscribes to Web Audio AnalyserNode from any active
 *   <audio> playback in the app and smoothly decays back to idle on pause/end.
 * - Reduced motion: Draws a static calm wave composition without continuous rAF loop.
 */
export default function AudioWaveBackground({ audioAnalyser = null }) {
  const { isDark, isAuthenticatedTheme, backgroundAnimations, reducedMotion } = useTheme();
  const canvasRef = useRef(null);
  const rafRef = useRef(null);
  const [osReducedMotion, setOsReducedMotion] = useState(false);
  const [isVisible, setIsVisible] = useState(true);
  const [busAnalyser, setBusAnalyser] = useState(null);

  const activeAnalyser = audioAnalyser || busAnalyser;
  const staticFallback = Boolean(osReducedMotion || reducedMotion || !backgroundAnimations);

  // Monitor reduced-motion preference & page visibility
  useEffect(() => {
    const computeFallback = () => {
      const reduced =
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      setOsReducedMotion(reduced);
      setIsVisible(!document.hidden);
    };

    computeFallback();
    const mediaQuery =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;

    const onVisibilityChange = () => setIsVisible(!document.hidden);
    const onMediaChange = () => computeFallback();

    document.addEventListener('visibilitychange', onVisibilityChange);
    mediaQuery?.addEventListener?.('change', onMediaChange);

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      mediaQuery?.removeEventListener?.('change', onMediaChange);
    };
  }, []);

  // Bridge global audio reactive bus + capture-phase DOM <audio> listeners
  useEffect(() => {
    const unsubscribe = subscribeActiveAnalyser((nextAnalyser) => {
      setBusAnalyser(nextAnalyser || null);
    });

    const handleGlobalPlay = (event) => {
      const target = event?.target;
      if (!(target instanceof HTMLMediaElement)) return;
      const pipeline = getOrCreateAudioPipeline(target);
      if (pipeline?.analyser) {
        publishActiveAnalyser(pipeline.analyser, target);
      }
    };

    const handleGlobalStop = (event) => {
      const target = event?.target;
      if (!(target instanceof HTMLMediaElement)) return;
      clearActiveAnalyser(target);
    };

    document.addEventListener('play', handleGlobalPlay, true);
    document.addEventListener('pause', handleGlobalStop, true);
    document.addEventListener('ended', handleGlobalStop, true);

    return () => {
      unsubscribe();
      document.removeEventListener('play', handleGlobalPlay, true);
      document.removeEventListener('pause', handleGlobalStop, true);
      document.removeEventListener('ended', handleGlobalStop, true);
    };
  }, []);

  // Theme-aware wave palette selection across all 4 theme combinations
  useEffect(() => {
    if (!isVisible) {
      cancelAnimationFrame(rafRef.current);
      return undefined;
    }

    const canvas = canvasRef.current;
    if (!canvas) return undefined;

    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;

    // Cap DPR at 1.5 to remain fast and lightweight on Ryzen 5 laptops & mobile
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    let viewportW = window.innerWidth;
    let viewportH = window.innerHeight;

    const resize = () => {
      viewportW = window.innerWidth;
      viewportH = window.innerHeight;
      canvas.width = Math.max(1, Math.floor(viewportW * dpr));
      canvas.height = Math.max(1, Math.floor(viewportH * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    let layers;
    if (isAuthenticatedTheme && isDark) {
      // Authenticated Dark: Luminous orange waves on near-black #170D07
      layers = [
        { yRatio: 0.22, amp: 24, freq: 0.0031, speed: 0.72, width: 2.8, stroke: 'rgba(251, 146, 60, 0.36)', fill: 'rgba(249, 115, 22, 0.055)' },
        { yRatio: 0.39, amp: 32, freq: 0.0024, speed: -0.58, width: 3.4, stroke: 'rgba(249, 115, 22, 0.44)', fill: 'rgba(255, 117, 24, 0.065)' },
        { yRatio: 0.57, amp: 28, freq: 0.0037, speed: 0.94, width: 3.0, stroke: 'rgba(255, 117, 24, 0.34)', fill: 'rgba(234, 88, 12, 0.045)' },
        { yRatio: 0.74, amp: 36, freq: 0.0021, speed: -0.64, width: 3.6, stroke: 'rgba(234, 88, 12, 0.30)', fill: 'rgba(249, 115, 22, 0.040)' },
        { yRatio: 0.87, amp: 22, freq: 0.0042, speed: 0.82, width: 2.2, stroke: 'rgba(253, 186, 116, 0.26)', fill: null },
      ];
    } else if (isAuthenticatedTheme && !isDark) {
      // Authenticated Light: Softer yet crisp warm orange/amber waves over peach #FFE1C2
      layers = [
        { yRatio: 0.16, amp: 22, freq: 0.0032, speed: 0.70, width: 2.8, stroke: 'rgba(234, 88, 12, 0.36)', fill: 'rgba(249, 115, 22, 0.065)' },
        { yRatio: 0.36, amp: 30, freq: 0.0025, speed: -0.55, width: 3.4, stroke: 'rgba(249, 115, 22, 0.44)', fill: 'rgba(255, 117, 24, 0.075)' },
        { yRatio: 0.55, amp: 26, freq: 0.0036, speed: 0.90, width: 3.0, stroke: 'rgba(194, 65, 12, 0.32)', fill: 'rgba(234, 88, 12, 0.055)' },
        { yRatio: 0.75, amp: 34, freq: 0.0022, speed: -0.62, width: 3.5, stroke: 'rgba(255, 117, 24, 0.38)', fill: 'rgba(251, 146, 60, 0.055)' },
        { yRatio: 0.90, amp: 20, freq: 0.0040, speed: 0.80, width: 2.4, stroke: 'rgba(234, 88, 12, 0.30)', fill: null },
      ];
    } else if (!isAuthenticatedTheme && isDark) {
      // Guest Dark: Emerald green waves on dark canvas
      layers = [
        { yRatio: 0.22, amp: 24, freq: 0.0031, speed: 0.72, width: 2.8, stroke: 'rgba(52, 211, 153, 0.34)', fill: 'rgba(16, 185, 129, 0.055)' },
        { yRatio: 0.39, amp: 32, freq: 0.0024, speed: -0.58, width: 3.4, stroke: 'rgba(16, 185, 129, 0.42)', fill: 'rgba(16, 185, 129, 0.065)' },
        { yRatio: 0.57, amp: 28, freq: 0.0037, speed: 0.94, width: 3.0, stroke: 'rgba(110, 231, 183, 0.32)', fill: 'rgba(5, 150, 105, 0.045)' },
        { yRatio: 0.74, amp: 36, freq: 0.0021, speed: -0.64, width: 3.6, stroke: 'rgba(5, 150, 105, 0.28)', fill: 'rgba(16, 185, 129, 0.040)' },
        { yRatio: 0.87, amp: 22, freq: 0.0042, speed: 0.82, width: 2.2, stroke: 'rgba(167, 243, 208, 0.24)', fill: null },
      ];
    } else {
      // Guest Light: Softer yet crisp emerald waves over pastel light-green canvas
      layers = [
        { yRatio: 0.16, amp: 22, freq: 0.0032, speed: 0.70, width: 2.8, stroke: 'rgba(5, 150, 105, 0.36)', fill: 'rgba(16, 185, 129, 0.065)' },
        { yRatio: 0.36, amp: 30, freq: 0.0025, speed: -0.55, width: 3.4, stroke: 'rgba(16, 185, 129, 0.42)', fill: 'rgba(52, 211, 153, 0.070)' },
        { yRatio: 0.55, amp: 26, freq: 0.0036, speed: 0.90, width: 3.0, stroke: 'rgba(4, 120, 87, 0.30)', fill: 'rgba(5, 150, 105, 0.050)' },
        { yRatio: 0.75, amp: 34, freq: 0.0022, speed: -0.62, width: 3.5, stroke: 'rgba(16, 185, 129, 0.36)', fill: 'rgba(52, 211, 153, 0.055)' },
        { yRatio: 0.90, amp: 20, freq: 0.0040, speed: 0.80, width: 2.4, stroke: 'rgba(5, 150, 105, 0.28)', fill: null },
      ];
    }

    const binCount = activeAnalyser ? activeAnalyser.frequencyBinCount : 0;
    const freqData = binCount ? new Uint8Array(binCount) : null;

    let phase = 0;
    let smoothedEnergy = 0;

    const drawWaves = () => {
      const w = viewportW;
      const h = viewportH;
      ctx.clearRect(0, 0, w, h);

      let targetEnergy = 0;
      if (activeAnalyser && freqData) {
        activeAnalyser.getByteFrequencyData(freqData);
        let sum = 0;
        const limit = Math.min(binCount, 96);
        for (let i = 0; i < limit; i += 1) {
          sum += freqData[i];
        }
        targetEnergy = sum / (limit * 255);
      }

      // Smoothly ease into live speech amplitude and decay gently back to idle
      const smoothingFactor = targetEnergy > smoothedEnergy ? 0.28 : 0.08;
      smoothedEnergy += (targetEnergy - smoothedEnergy) * smoothingFactor;

      const stepX = 16;
      layers.forEach((layer, idx) => {
        const baseY = h * layer.yRatio;
        const effectiveAmp = layer.amp * (1 + smoothedEnergy * 2.4);
        const speedOffset = phase * layer.speed;

        ctx.beginPath();
        for (let x = 0; x <= w + stepX; x += stepX) {
          let binBoost = 0;
          if (freqData && smoothedEnergy > 0.005) {
            const normX = Math.min(0.99, Math.max(0, x / Math.max(1, w)));
            const binIdx = Math.floor(normX * Math.min(binCount - 1, 72));
            binBoost = ((freqData[binIdx] || 0) / 255) * 34 * (idx % 2 === 0 ? 1 : -0.75);
          }

          const harmonic1 = Math.sin(x * layer.freq + speedOffset + idx * 0.9) * effectiveAmp;
          const harmonic2 =
            Math.cos(x * layer.freq * 0.58 - speedOffset * 0.65 + idx * 1.4) *
            (effectiveAmp * 0.45);
          const y = baseY + harmonic1 + harmonic2 + binBoost;

          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }

        ctx.strokeStyle = layer.stroke;
        ctx.lineWidth = layer.width;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.stroke();

        if (layer.fill) {
          ctx.lineTo(w + stepX, h);
          ctx.lineTo(0, h);
          ctx.closePath();
          ctx.fillStyle = layer.fill;
          ctx.fill();
        }
      });
    };

    if (!backgroundAnimations) {
      ctx.clearRect(0, 0, viewportW, viewportH);
      return () => {
        window.removeEventListener('resize', resize);
      };
    }

    if (staticFallback) {
      drawWaves();
      return () => {
        window.removeEventListener('resize', resize);
      };
    }

    const tick = () => {
      drawWaves();
      phase += 0.014 + smoothedEnergy * 0.032;
      rafRef.current = window.requestAnimationFrame(tick);
    };

    rafRef.current = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafRef.current);
      window.removeEventListener('resize', resize);
    };
  }, [isDark, isAuthenticatedTheme, staticFallback, backgroundAnimations, isVisible, activeAnalyser]);

  const glowColor = isAuthenticatedTheme
    ? isDark
      ? 'radial-gradient(ellipse at 22% 18%, rgba(249, 115, 22, 0.24), transparent 58%), radial-gradient(ellipse at 82% 78%, rgba(255, 117, 24, 0.18), transparent 54%)'
      : 'radial-gradient(ellipse at 20% 16%, rgba(249, 115, 22, 0.18), transparent 56%), radial-gradient(ellipse at 82% 80%, rgba(251, 146, 60, 0.16), transparent 54%)'
    : isDark
    ? 'radial-gradient(ellipse at 22% 18%, rgba(16, 185, 129, 0.22), transparent 58%), radial-gradient(ellipse at 82% 78%, rgba(52, 211, 153, 0.16), transparent 54%)'
    : 'radial-gradient(ellipse at 20% 16%, rgba(16, 185, 129, 0.16), transparent 56%), radial-gradient(ellipse at 82% 80%, rgba(52, 211, 153, 0.15), transparent 54%)';

  return (
    <div
      aria-hidden="true"
      data-testid="audio-wave-background"
      data-wave-theme={isAuthenticatedTheme ? 'orange' : 'green'}
      data-wave-surface={isDark ? 'dark' : 'light'}
      data-audio-reactive={activeAnalyser ? 'active' : 'idle'}
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden"
    >
      <div className="absolute inset-0" style={{ backgroundImage: glowColor }} />
      <canvas
        ref={canvasRef}
        data-testid="audio-wave-canvas"
        className={`h-full w-full ${
          isDark ? 'opacity-95 blur-[3px]' : 'opacity-90 blur-[2px]'
        }`}
      />
    </div>
  );
}
