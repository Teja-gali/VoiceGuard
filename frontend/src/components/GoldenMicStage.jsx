import { useEffect, useRef, useState } from 'react';
import { Mic } from 'lucide-react';
import { useTheme } from '../context/ThemeContext';

/**
 * Reusable golden-wave microphone stage matching
 * design-reference/VoiceGuard microphone with golden soundwaves.png.
 *
 * Variants:
 * - "hero"      : full-width idle stage on Quick Voice Analysis (clickable mic + drag/drop)
 * - "recording" : fullscreen active recording stage driven by real Web Audio AnalyserNode
 * - "compact"   : smaller embedded stage inside Audio Comparison / optional reference slots
 *
 * Never creates a duplicate MediaStream or AudioContext — consumes an optional
 * externally managed `analyserNode` from `useMicrophoneRecorder`.
 */
export default function GoldenMicStage({
  variant = 'hero',
  analyserNode = null,
  isRecording = false,
  onClick = null,
  ariaLabel = 'Start voice recording',
  disabled = false,
  forceDark = false,
  timerSlot = null,
  dragActive = false,
  onDragOver = null,
  onDragLeave = null,
  onDrop = null,
  testId = 'golden-mic-stage',
  buttonTestId = 'golden-mic-center-btn',
}) {
  const { isDark, isAuthenticatedTheme, reducedMotion } = useTheme();
  const hostRef = useRef(null);
  const canvasRef = useRef(null);
  const rafRef = useRef(null);
  const [circleDiameter, setCircleDiameter] = useState(() =>
    variant === 'compact' ? 84 : 168
  );

  // Compute responsive circle diameter strictly synced with canvas geometry
  const computeRadius = (w, h) => {
    if (variant === 'compact') {
      return Math.min(Math.max(Math.min(w, h) * 0.28, 36), 46);
    }
    if (variant === 'recording') {
      return Math.min(Math.max(Math.min(w * 0.17, h * 0.27), 56), 92);
    }
    return Math.min(Math.max(Math.min(w * 0.15, h * 0.27), 58), 94);
  };

  useEffect(() => {
    const host = hostRef.current;
    const canvas = canvasRef.current;
    if (!host || !canvas) return undefined;

    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;

    const motionQuery =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;

    const binCount = analyserNode ? analyserNode.frequencyBinCount : 128;
    const timeData = new Uint8Array(binCount);
    const freqData = new Uint8Array(binCount);

    let isVisible = true;
    let smoothedRms = 0;
    let phase = 0;
    let lastTs = 0;

    const shouldAnimate = () =>
      Boolean(
        !reducedMotion &&
          !(motionQuery && motionQuery.matches) &&
          !document.hidden &&
          isVisible
      );

    const drawFrame = (ts) => {
      const box = host.getBoundingClientRect();
      const w = box.width;
      const h = box.height;
      if (w <= 0 || h <= 0) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const tw = Math.round(w * dpr);
      const th = Math.round(h * dpr);
      if (canvas.width !== tw || canvas.height !== th) {
        canvas.width = tw;
        canvas.height = th;
      }

      const R = computeRadius(w, h);
      const nextDiam = Math.round(R * 2);
      setCircleDiameter((prev) => (Math.abs(prev - nextDiam) > 1 ? nextDiam : prev));

      const domDark = forceDark || document.documentElement.classList.contains('dark');
      const domAuth = document.documentElement.classList.contains('auth-theme') || isAuthenticatedTheme;

      // Palette tokens strictly honoring dark/light & guest-mint/auth-amber rules
      const palette = domAuth
        ? domDark
          ? {
              coreRgb: '255, 198, 92',
              midRgb: '245, 158, 11',
              deepRgb: '185, 98, 12',
              glowRgba: 'rgba(255, 178, 49, ',
              hotAlpha: 0.9,
            }
          : {
              coreRgb: '180, 92, 8',
              midRgb: '151, 70, 0',
              deepRgb: '112, 48, 0',
              glowRgba: 'rgba(180, 92, 8, ',
              hotAlpha: 0.65,
            }
        : domDark
        ? {
            coreRgb: '167, 255, 212',
            midRgb: '133, 247, 190',
            deepRgb: '16, 185, 129',
            glowRgba: 'rgba(133, 247, 190, ',
            hotAlpha: 0.85,
          }
        : {
            coreRgb: '5, 122, 85',
            midRgb: '5, 102, 68',
            deepRgb: '4, 68, 46',
            glowRgba: 'rgba(5, 102, 68, ',
            hotAlpha: 0.62,
          };

      // Real microphone amplitude & spectrum when recording
      let rms = 0;
      if (analyserNode && isRecording) {
        analyserNode.getByteTimeDomainData(timeData);
        analyserNode.getByteFrequencyData(freqData);
        let sq = 0;
        for (let i = 0; i < timeData.length; i += 1) {
          const c = (timeData[i] - 128) / 128;
          sq += c * c;
        }
        rms = Math.sqrt(sq / Math.max(1, timeData.length));
      } else {
        timeData.fill(128);
        freqData.fill(0);
      }

      const alphaSmooth = rms > smoothedRms ? 0.34 : 0.14;
      smoothedRms += (rms - smoothedRms) * alphaSmooth;
      const dt = lastTs ? Math.min(0.05, (ts - lastTs) / 1000) : 0.016;
      lastTs = ts;

      if (shouldAnimate()) {
        phase += dt * (isRecording ? 1.55 + smoothedRms * 5.2 : 0.72);
      }

      const energy = isRecording ? Math.min(1.65, smoothedRms * 6.0) : 0;
      const avgBins =
        isRecording && analyserNode
          ? freqData.slice(0, 48).reduce((a, b) => a + b, 0) / (48 * 255)
          : 0;
      const cx = w / 2;
      const cy = h / 2;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      // Additive glow looks extraordinary on charcoal; source-over keeps warm ivory crisp
      ctx.globalCompositeOperation = domDark ? 'lighter' : 'source-over';

      // 1. Soft ambient radial halo around central mic
      const haloR = R * (1.85 + energy * 0.25);
      const halo = ctx.createRadialGradient(cx, cy, R * 0.45, cx, cy, haloR);
      halo.addColorStop(0, `${palette.glowRgba}${domDark ? 0.14 + energy * 0.12 : 0.09 + energy * 0.06})`);
      halo.addColorStop(0.58, `${palette.glowRgba}${domDark ? 0.08 + energy * 0.08 : 0.045 + energy * 0.03})`);
      halo.addColorStop(1, `${palette.glowRgba}0)`);
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(cx, cy, haloR, 0, Math.PI * 2);
      ctx.fill();

      // 2. Continuous horizontal ribbon soundwaves extending from BOTH sides toward edges
      const isCompact = variant === 'compact';
      const ribbonStrands = isCompact ? 8 : 16;
      const attachOffset = R * 1.18;
      const wingSpanLeft = Math.max(0, cx - attachOffset);
      const wingSpanRight = Math.max(0, w - (cx + attachOffset));
      const maxWingAmp = Math.min(h * (isCompact ? 0.34 : 0.38), isCompact ? 48 : 128);
      const ampBoost = 1 + energy * 0.55 + avgBins * 0.45;
      const segs = isCompact ? 34 : 76;

      const drawWing = (side) => {
        const wingSpan = side < 0 ? wingSpanLeft : wingSpanRight;
        if (wingSpan < 8) return;

        // Horizontal fade gradient keeping outer edges silky and pinch-knot luminous
        const startX = side < 0 ? 0 : cx + attachOffset;
        const endX = side < 0 ? cx - attachOffset : w;
        const grad = ctx.createLinearGradient(startX, 0, endX, 0);
        if (side < 0) {
          grad.addColorStop(0, `rgba(${palette.deepRgb}, ${domDark ? 0.12 : 0.08})`);
          grad.addColorStop(0.35, `rgba(${palette.midRgb}, ${domDark ? 0.48 : 0.3})`);
          grad.addColorStop(0.76, `rgba(${palette.coreRgb}, ${domDark ? 0.85 : 0.56})`);
          grad.addColorStop(1, `rgba(${palette.coreRgb}, ${domDark ? 0.96 : 0.72})`);
        } else {
          grad.addColorStop(0, `rgba(${palette.coreRgb}, ${domDark ? 0.96 : 0.72})`);
          grad.addColorStop(0.24, `rgba(${palette.coreRgb}, ${domDark ? 0.85 : 0.56})`);
          grad.addColorStop(0.65, `rgba(${palette.midRgb}, ${domDark ? 0.48 : 0.3})`);
          grad.addColorStop(1, `rgba(${palette.deepRgb}, ${domDark ? 0.12 : 0.08})`);
        }
        ctx.strokeStyle = grad;

        for (let s = 0; s < ribbonStrands; s += 1) {
          const k = (s / Math.max(1, ribbonStrands - 1)) * 2 - 1; // -1..1
          const binBase = Math.floor((s / ribbonStrands) * Math.min(binCount - 1, 56));
          const strandEnergy =
            isRecording && analyserNode ? (freqData[binBase] || 0) / 255 : 0;

          ctx.beginPath();
          for (let i = 0; i <= segs; i += 1) {
            // u = 0 at screen edge, u = 1 at the luminous pinch knot near the ring
            const u = i / segs;
            const x =
              side < 0
                ? u * wingSpan
                : cx + attachOffset + (1 - u) * wingSpan;

            // Pinch smoothly near ring (u -> 1) and swell across the middle-to-edge span
            const distFromKnot = 1 - u;
            const env =
              Math.pow(Math.sin(Math.min(1, distFromKnot * 1.12) * Math.PI * 0.5), 1.35) *
              (0.45 + 0.55 * Math.sin(u * Math.PI * 0.85 + 0.25));

            const w1 = Math.sin(distFromKnot * 6.8 + phase * 1.05 * side + k * 1.15);
            const w2 = Math.cos(distFromKnot * 12.2 - phase * 0.8 + k * 0.55) * 0.32;
            const sampleIdx = Math.min(
              timeData.length - 1,
              Math.floor(distFromKnot * (timeData.length - 1))
            );
            const micWave =
              isRecording && analyserNode
                ? ((timeData[sampleIdx] - 128) / 128) * 34 * (0.4 + strandEnergy)
                : 0;

            const y =
              cy +
              ((w1 + w2) * maxWingAmp * 0.55 * ampBoost + k * maxWingAmp * 0.28 + micWave) *
                env;

            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }

          const isCore = s === Math.floor(ribbonStrands / 2) || s === 0 || s === ribbonStrands - 1;
          ctx.globalAlpha = Math.min(
            1,
            (isCore ? (domDark ? 0.52 : 0.42) : domDark ? 0.2 : 0.16) + energy * 0.12
          );
          ctx.lineWidth = isCore ? 1.25 : 0.7;
          ctx.stroke();
        }

        // Luminous pinch-knot flare kissing the orbital ring
        const knotX = side < 0 ? cx - R * 1.19 : cx + R * 1.19;
        const knotR = Math.max(12, R * (0.34 + energy * 0.12));
        const knot = ctx.createRadialGradient(knotX, cy, 0, knotX, cy, knotR);
        knot.addColorStop(0, `rgba(${palette.coreRgb}, ${domDark ? 0.58 + energy * 0.24 : 0.3 + energy * 0.14})`);
        knot.addColorStop(0.5, `rgba(${palette.midRgb}, ${domDark ? 0.2 : 0.11})`);
        knot.addColorStop(1, `rgba(${palette.midRgb}, 0)`);
        ctx.globalAlpha = 1;
        ctx.fillStyle = knot;
        ctx.beginPath();
        ctx.arc(knotX, cy, knotR, 0, Math.PI * 2);
        ctx.fill();
      };

      drawWing(-1);
      drawWing(1);

      // 3. Multiple fine, flowing golden orbital wave rings around the glossy circle
      const ringStrands = isCompact ? 11 : 22;
      const ringSteps = isCompact ? 76 : 120;
      const baseRingR = R * 1.24;

      for (let sIdx = 0; sIdx < ringStrands; sIdx += 1) {
        const frac = sIdx / Math.max(1, ringStrands - 1);
        const rotOffset = frac * Math.PI * 2;
        const thickness = isCompact ? 0.75 : sIdx % 5 === 0 ? 1.3 : 0.75;
        ctx.beginPath();

        for (let i = 0; i <= ringSteps; i += 1) {
          const theta = (i / ringSteps) * Math.PI * 2;
          const bIdx = Math.floor(((i % ringSteps) / ringSteps) * Math.min(binCount - 1, 64));
          const binVal = isRecording && analyserNode ? (freqData[bIdx] || 0) / 255 : 0;

          const swell =
            Math.sin(theta * 2 + phase * 0.9 + rotOffset * 0.65) * (R * 0.085 + energy * 9) +
            Math.cos(theta * 3 - phase * 0.7 + sIdx * 0.42) * (R * 0.068 + binVal * 15) +
            Math.sin(theta * 5 + phase * 1.15 - sIdx * 0.21) * (R * 0.025 + binVal * 7);

          const rad =
            baseRingR +
            (frac - 0.5) * R * 0.2 +
            swell * (0.65 + 0.35 * Math.sin(theta + sIdx * 0.25));

          const px = cx + rad * Math.cos(theta);
          const py = cy + rad * Math.sin(theta);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();

        const alphaBase =
          domDark
            ? 0.14 + Math.sin(frac * Math.PI) * 0.32 + energy * 0.12
            : 0.12 + Math.sin(frac * Math.PI) * 0.24 + energy * 0.1;
        ctx.strokeStyle =
          sIdx % 4 === 0
            ? `rgba(${palette.coreRgb}, ${Math.min(palette.hotAlpha, alphaBase * 1.2)})`
            : `rgba(${palette.midRgb}, ${Math.min(0.65, alphaBase)})`;
        ctx.lineWidth = thickness;
        ctx.globalAlpha = 1;
        ctx.stroke();
      }

      // Reset composite mode
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
    };

    const stopLoop = () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };

    const loop = (ts) => {
      if (!shouldAnimate()) {
        drawFrame(ts);
        stopLoop();
        return;
      }
      drawFrame(ts);
      rafRef.current = window.requestAnimationFrame(loop);
    };

    const sync = () => {
      stopLoop();
      drawFrame(performance.now());
      if (shouldAnimate()) {
        rafRef.current = window.requestAnimationFrame(loop);
      }
    };

    const ro =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => drawFrame(performance.now()))
        : null;
    ro?.observe(host);

    const io =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver((entries) => {
            isVisible = Boolean(entries[0]?.isIntersecting);
            sync();
          })
        : null;
    io?.observe(host);

    const mo =
      typeof MutationObserver !== 'undefined'
        ? new MutationObserver(() => drawFrame(performance.now()))
        : null;
    mo?.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'data-theme', 'data-auth-theme'],
    });

    document.addEventListener('visibilitychange', sync);
    motionQuery?.addEventListener?.('change', sync);
    sync();

    return () => {
      stopLoop();
      ro?.disconnect();
      io?.disconnect();
      mo?.disconnect();
      document.removeEventListener('visibilitychange', sync);
      motionQuery?.removeEventListener?.('change', sync);
    };
  }, [variant, analyserNode, isRecording, isDark, isAuthenticatedTheme, reducedMotion, forceDark]);

  const heightClass =
    variant === 'compact'
      ? 'h-[156px] sm:h-[170px]'
      : variant === 'recording'
      ? 'h-[280px] sm:h-[340px] md:h-[370px]'
      : 'h-[250px] sm:h-[320px] md:h-[350px]';
  const iconSize = variant === 'compact' ? 'h-8 w-8' : 'h-12 w-12 sm:h-14 sm:w-14';

  const circleContent = (
    <div className="relative flex flex-col items-center justify-center">
      {/* Subtle glossy upper crescent sheen */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-[10%] left-[18%] right-[18%] h-[28%] rounded-full opacity-35 blur-[2px]"
        style={{
          background: 'linear-gradient(180deg, rgba(255,255,255,0.45) 0%, rgba(255,255,255,0) 100%)',
        }}
      />
      <Mic className={iconSize} strokeWidth={1.65} />
      {timerSlot}
    </div>
  );

  return (
    <div
      ref={hostRef}
      data-testid={testId}
      onDragOver={onDragOver || undefined}
      onDragLeave={onDragLeave || undefined}
      onDrop={onDrop || undefined}
      className={`relative w-full ${heightClass} flex items-center justify-center select-none overflow-hidden transition-transform duration-200 ${
        dragActive ? 'scale-[1.015]' : ''
      } ${forceDark ? 'vg-dark-force' : ''}`}
    >
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 w-full h-full"
      />

      {dragActive && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-2 rounded-3xl border-2 border-dashed"
          style={{ borderColor: 'var(--vg-ink-accent)' }}
        />
      )}

      {onClick ? (
        <button
          type="button"
          onClick={onClick}
          disabled={disabled}
          aria-label={ariaLabel}
          data-testid={buttonTestId}
          style={{
            width: `${circleDiameter}px`,
            height: `${circleDiameter}px`,
          }}
          className="vg-mic-circle relative z-10 rounded-full flex items-center justify-center cursor-pointer transition-transform duration-200 hover:scale-[1.04] active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--vg-ink-accent)] focus-visible:ring-offset-4 focus-visible:ring-offset-[var(--vg-bg)] disabled:cursor-not-allowed disabled:opacity-60"
        >
          {circleContent}
        </button>
      ) : (
        <div
          data-testid={buttonTestId}
          style={{
            width: `${circleDiameter}px`,
            height: `${circleDiameter}px`,
          }}
          className="vg-mic-circle relative z-10 rounded-full flex items-center justify-center"
        >
          {circleContent}
        </div>
      )}
    </div>
  );
}
