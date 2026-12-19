import { useEffect, useRef } from 'react';
import { useTheme } from '../context/ThemeContext';

/**
 * ListeningRoomHeader — editorial page heading matching dashboard.png,
 * analysis_history.png, and reports.png.
 *
 * - Subtle animated multi-strand sound wave drifting behind the right side
 *   of the heading (honors prefers-reduced-motion, hidden tab pause, cleanup).
 * - Space Grotesk bold lead word + italicized Georgia serif accent word.
 * - Compact right-hand action slot with zero bloated description boxes.
 */
export default function ListeningRoomHeader({
  lead,
  accent,
  eyebrow = null,
  actions = null,
  compact = false,
}) {
  const { isDark, isAuthenticatedTheme, reducedMotion, backgroundAnimations } = useTheme();
  const hostRef = useRef(null);
  const canvasRef = useRef(null);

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

    let rafId = null;
    let lastTs = -100;
    let isVisible = true;

    const shouldAnimate = () =>
      Boolean(
        backgroundAnimations &&
          !reducedMotion &&
          !(motionQuery && motionQuery.matches) &&
          !document.hidden &&
          isVisible
      );

    const draw = (t) => {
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

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const domAuth = document.documentElement.classList.contains('auth-theme');
      const domDark = document.documentElement.classList.contains('dark');
      const rgb = domAuth
        ? domDark
          ? '255, 178, 49'
          : '151, 70, 0'
        : domDark
        ? '133, 247, 190'
        : '5, 102, 68';

      const startX = w * 0.28;
      const span = Math.max(120, w - startX);
      const midY = h * 0.46;
      const amp = Math.min(h * 0.36, 44);
      const phase = t * 0.0009;
      const steps = Math.max(60, Math.ceil(span / 6));

      const grad = ctx.createLinearGradient(startX, 0, w, 0);
      grad.addColorStop(0, `rgba(${rgb}, 0)`);
      grad.addColorStop(0.28, `rgba(${rgb}, ${domDark ? 0.16 : 0.11})`);
      grad.addColorStop(0.68, `rgba(${rgb}, ${domDark ? 0.45 : 0.28})`);
      grad.addColorStop(0.92, `rgba(${rgb}, ${domDark ? 0.26 : 0.16})`);
      grad.addColorStop(1, `rgba(${rgb}, 0)`);
      ctx.strokeStyle = grad;

      for (let j = -7; j <= 7; j += 1) {
        const k = j / 7;
        ctx.beginPath();
        for (let i = 0; i <= steps; i += 1) {
          const u = i / steps;
          const x = startX + u * span;
          const env = Math.sin(u * Math.PI) * (0.65 + 0.35 * Math.sin(u * 4 + phase * 0.6));
          const offset =
            amp *
            env *
            (Math.sin(u * 7.5 + phase + k * 0.72) * 0.78 +
              Math.cos(u * 13.0 - phase * 1.15 - k * 0.5) * 0.26 +
              k * 0.18);
          const py = midY + offset;
          if (i === 0) ctx.moveTo(x, py);
          else ctx.lineTo(x, py);
        }
        ctx.globalAlpha = j === 0 ? (domDark ? 0.85 : 0.55) : domDark ? 0.3 : 0.2;
        ctx.lineWidth = j === 0 ? 1.5 : 0.75;
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    };

    const stopLoop = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    const loop = (ts) => {
      if (!shouldAnimate()) {
        stopLoop();
        return;
      }
      if (ts - lastTs > 36) {
        draw(ts);
        lastTs = ts;
      }
      rafId = window.requestAnimationFrame(loop);
    };

    const sync = () => {
      stopLoop();
      draw(shouldAnimate() ? performance.now() : 0);
      if (shouldAnimate()) {
        rafId = window.requestAnimationFrame(loop);
      }
    };

    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => draw(shouldAnimate() ? performance.now() : 0)) : null;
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
        ? new MutationObserver(() => draw(shouldAnimate() ? performance.now() : 0))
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
  }, [isDark, isAuthenticatedTheme, reducedMotion, backgroundAnimations]);

  return (
    <div
      ref={hostRef}
      className={`relative overflow-hidden border-b border-[var(--vg-line)] ${
        compact ? 'pt-6 pb-5' : 'pt-8 pb-6 sm:pt-10 sm:pb-7'
      }`}
    >
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 h-full w-full"
      />
      <div className="relative z-10 flex flex-col sm:flex-row sm:items-end justify-between gap-4 min-w-0">
        <div className="min-w-0">
          {eyebrow && (
            <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[var(--vg-muted)] mb-1.5">
              {eyebrow}
            </div>
          )}
          <h1
            className="font-display font-bold tracking-[-0.045em] leading-[1.02] text-[var(--vg-fg)] truncate min-w-0"
            style={{ fontSize: 'clamp(30px, 4.2vw, 56px)' }}
          >
            {lead}
            {accent ? (
              <>
                {' '}
                <em className="vg-accent-serif font-normal italic" style={{ fontStyle: 'italic' }}>
                  {accent}
                </em>
              </>
            ) : null}
          </h1>
        </div>
        {actions && (
          <div className="flex flex-wrap items-center gap-2.5 flex-shrink-0">
            {actions}
          </div>
        )}
      </div>
    </div>
  );
}
