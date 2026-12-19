import { useEffect, useRef } from 'react';
import { ArrowUpRight, Lock, Waves } from 'lucide-react';
import { useTheme } from '../context/ThemeContext';
import { resolveGreetingNames } from '../utils/displayName';

/**
 * FaceOfSoundHero — VoiceGuard hero matching desktop-reference.png,
 * mobile-reference.png, and GEMINI.md V2 + V3 overrides:
 *
 * - V2: #ribbon canvas is a direct sibling outside the masked face container.
 *       Anchored at lips (0.101 * w, 0.576 * h), flowing continuously behind
 *       copy to viewport left edge with reduced opacity under text. No seam.
 * - V3: face.png on dark (#090a0b) with mix-blend-mode: screen;
 *       graphite.png on warm ivory light (#fcf8f1) with mix-blend-mode: multiply.
 *       No invert() filter anywhere.
 * - Honors prefers-reduced-motion, ThemeContext.reducedMotion, IntersectionObserver
 *   offscreen pause, document.hidden pause, and full unmount cleanup.
 */
export default function FaceOfSoundHero({
  user = null,
  profile = null,
  session = null,
  isAuthenticated = false,
  onAnalyzeClick,
  onCompareClick,
}) {
  const { isDark, isAuthenticatedTheme, reducedMotion, backgroundAnimations } = useTheme();
  const heroRef = useRef(null);
  const artRef = useRef(null);
  const ribbonRef = useRef(null);
  const imgDarkRef = useRef(null);
  const imgLightRef = useRef(null);

  const greeting = isAuthenticated ? resolveGreetingNames(user, profile, session) : null;

  useEffect(() => {
    const hero = heroRef.current;
    const art = artRef.current;
    const canvas = ribbonRef.current;
    if (!hero || !art || !canvas) return undefined;

    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;

    const motionQuery =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;

    let rafId = null;
    let isIntersecting = true;
    let lastDrawTs = -100;

    const shouldAnimate = () =>
      Boolean(
        backgroundAnimations &&
          !document.documentElement.classList.contains('vg-welcoming') &&
          !reducedMotion &&
          !(motionQuery && motionQuery.matches) &&
          !document.hidden &&
          isIntersecting
      );

    const draw = (t) => {
      if (!hero.clientWidth || !art.clientHeight) return;
      const box = hero.getBoundingClientRect();
      const face = art.getBoundingClientRect();
      const w = box.width;
      const h = box.height;
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);

      const x = face.left - box.left + face.width * 0.101;
      const y = face.top - box.top + face.height * 0.576;
      if (x <= 8 || face.height <= 0) return;

      const targetW = Math.round(w * dpr);
      const targetH = Math.round(h * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const isMobile = w <= 850;
      const domAuth = document.documentElement.classList.contains('auth-theme');
      const domDark = document.documentElement.classList.contains('dark');
      const inkRgb = domAuth
        ? domDark
          ? '255, 178, 49'
          : '151, 70, 0'
        : domDark
        ? '119, 255, 196'
        : '0, 110, 82';

      // Continuous horizontal ribbon gradient fading smoothly under copy (zero vertical seam)
      const grad = ctx.createLinearGradient(0, 0, x, 0);
      if (isMobile) {
        grad.addColorStop(0, `rgba(${inkRgb}, 0.0)`);
        grad.addColorStop(0.28, `rgba(${inkRgb}, 0.10)`);
        grad.addColorStop(0.68, `rgba(${inkRgb}, 0.28)`);
        grad.addColorStop(0.9, `rgba(${inkRgb}, 0.80)`);
        grad.addColorStop(1, `rgba(${inkRgb}, 1)`);
      } else {
        grad.addColorStop(0, `rgba(${inkRgb}, 0.18)`);
        grad.addColorStop(0.22, `rgba(${inkRgb}, 0.12)`);
        grad.addColorStop(0.48, `rgba(${inkRgb}, 0.16)`);
        grad.addColorStop(0.72, `rgba(${inkRgb}, 0.34)`);
        grad.addColorStop(0.9, `rgba(${inkRgb}, 0.86)`);
        grad.addColorStop(1, `rgba(${inkRgb}, 1)`);
      }
      ctx.strokeStyle = grad;

      const phase = t * 0.0012;
      const amp = Math.min(h * (isMobile ? 0.065 : 0.155), x * 0.17);
      const steps = Math.max(40, Math.ceil(x / 4));

      for (let j = -11; j <= 11; j += 1) {
        const k = j / 11;
        ctx.beginPath();
        for (let i = 0; i <= steps; i += 1) {
          const u = i / steps;
          const r = 1 - u;
          const envelope = Math.min(1, r * 5) * (0.7 + 0.3 * Math.sin(7 * u + phase));
          const offset =
            amp *
            envelope *
            (Math.sin(13 * u + phase + k * 0.86) +
              0.37 * Math.sin(22 * u + phase * 1.5 - k * 0.8) +
              k * 0.25);
          const py = y + offset - amp * 0.32 * Math.sin(r * Math.PI);
          if (i === 0) ctx.moveTo(u * x, py);
          else ctx.lineTo(u * x, py);
        }
        ctx.globalAlpha = j === 0 ? 0.95 : isMobile ? 0.26 : 0.32;
        ctx.lineWidth = j === 0 ? 1.75 : 0.85;
        ctx.stroke();
      }

      // Subtle glowing node riding near the lips (inspired by desktop-reference.png)
      if (!isMobile) {
        const nodeU = 0.86;
        const r = 1 - nodeU;
        const env = Math.min(1, r * 5) * (0.7 + 0.3 * Math.sin(7 * nodeU + phase));
        const ny =
          y +
          amp * env * (Math.sin(13 * nodeU + phase) + 0.37 * Math.sin(22 * nodeU + phase * 1.5)) -
          amp * 0.32 * Math.sin(r * Math.PI);
        const nx = nodeU * x;

        const halo = ctx.createRadialGradient(nx, ny, 0, nx, ny, 18);
        halo.addColorStop(0, `rgba(${inkRgb}, ${domDark ? 0.95 : 0.65})`);
        halo.addColorStop(0.35, `rgba(${inkRgb}, ${domDark ? 0.42 : 0.25})`);
        halo.addColorStop(1, `rgba(${inkRgb}, 0)`);
        ctx.globalAlpha = 1;
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(nx, ny, 18, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = domDark ? '#fbf8f1' : `rgb(${inkRgb})`;
        ctx.beginPath();
        ctx.arc(nx, ny, 3.2, 0, Math.PI * 2);
        ctx.fill();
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
      if (ts - lastDrawTs > 32) {
        draw(ts);
        lastDrawTs = ts;
      }
      rafId = window.requestAnimationFrame(loop);
    };

    const syncPlayback = () => {
      stopLoop();
      draw(shouldAnimate() ? performance.now() : 0);
      if (shouldAnimate()) {
        rafId = window.requestAnimationFrame(loop);
      }
    };

    const handlePointerMove = (e) => {
      if (e.pointerType !== 'mouse' || window.innerWidth <= 850) return;
      if (!shouldAnimate()) {
        art.style.transform = 'translateY(-50%)';
        return;
      }
      const shift = (e.clientX / Math.max(1, window.innerWidth) - 0.5) * 16;
      art.style.transform = `translate(${shift.toFixed(1)}px, -50%)`;
    };

    const handlePointerLeave = () => {
      art.style.transform = window.innerWidth <= 850 ? '' : 'translateY(-50%)';
    };

    const resizeObserver =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => draw(shouldAnimate() ? performance.now() : 0)) : null;
    resizeObserver?.observe(hero);

    const intersectionObserver =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(
            (entries) => {
              isIntersecting = Boolean(entries[0]?.isIntersecting);
              syncPlayback();
            },
            { threshold: 0.02 }
          )
        : null;
    intersectionObserver?.observe(hero);

    const onVisibilityChange = () => syncPlayback();
    const onMotionChange = () => syncPlayback();
    const onImgLoad = () => draw(shouldAnimate() ? performance.now() : 0);
    const mutationObserver =
      typeof MutationObserver !== 'undefined'
        ? new MutationObserver(() => draw(shouldAnimate() ? performance.now() : 0))
        : null;
    mutationObserver?.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'data-theme', 'data-auth-theme'],
    });

    window.addEventListener('vg:intro', syncPlayback);
    document.addEventListener('visibilitychange', onVisibilityChange);
    motionQuery?.addEventListener?.('change', onMotionChange);
    hero.addEventListener('pointermove', handlePointerMove, { passive: true });
    hero.addEventListener('pointerleave', handlePointerLeave, { passive: true });
    imgDarkRef.current?.addEventListener('load', onImgLoad);
    imgLightRef.current?.addEventListener('load', onImgLoad);

    syncPlayback();

    return () => {
      stopLoop();
      resizeObserver?.disconnect();
      intersectionObserver?.disconnect();
      mutationObserver?.disconnect();
      window.removeEventListener('vg:intro', syncPlayback);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      motionQuery?.removeEventListener?.('change', onMotionChange);
      hero.removeEventListener('pointermove', handlePointerMove);
      hero.removeEventListener('pointerleave', handlePointerLeave);
      imgDarkRef.current?.removeEventListener('load', onImgLoad);
      imgLightRef.current?.removeEventListener('load', onImgLoad);
    };
  }, [isDark, isAuthenticatedTheme, reducedMotion, backgroundAnimations]);

  return (
    <section ref={heroRef} className="vg-hero border-b border-[var(--vg-line)]" data-testid="face-of-sound-hero">
      {/* Subtle glossy atmospheric sheen masked into hero */}
      <div className="vg-hero-gloss" aria-hidden="true" />

      {/* V3 Override: Dark uses face.png (screen); Light uses graphite.png (multiply). No invert. */}
      <div ref={artRef} className="vg-face-art" aria-hidden="true">
        <img
          ref={imgDarkRef}
          src="/images/face.png"
          alt=""
          className="vg-art-dark"
          decoding="async"
        />
        <img
          ref={imgLightRef}
          src="/images/graphite.png"
          alt=""
          className="vg-art-graphite"
          decoding="async"
        />
      </div>

      {/* V2 Override: #ribbon is a direct sibling OUTSIDE the masked face container */}
      <canvas ref={ribbonRef} id="ribbon" className="vg-hero-ribbon" aria-hidden="true" />

      {/* Header copy block (order 1 on mobile, row 1 col 1 on desktop) */}
      <div className="vg-hero-header">
        {greeting && (
          <div
            data-testid="personalized-welcome-heading"
            className="mb-3 min-w-0 max-w-full"
          >
            <p className="sm:hidden text-sm font-medium text-[var(--vg-sub)] truncate min-w-0">
              {greeting.mobileGreeting}
            </p>
            <p className="hidden sm:block text-sm md:text-base font-medium text-[var(--vg-sub)] truncate min-w-0">
              {greeting.desktopGreeting}
            </p>
          </div>
        )}

        <h1 className="vg-hero-title">
          Does this voice
          <br />
          sound <em className="vg-accent-serif">real?</em>
        </h1>

        <p className="vg-hero-sub">
          Check a recording for signs of AI generation or compare two voices.
        </p>
      </div>

      {/* CTA block (order 3 on mobile beneath face art, row 2 col 1 on desktop) */}
      <div className="vg-hero-actions">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-6">
          <button
            type="button"
            onClick={onAnalyzeClick}
            data-testid="hero-analyze-btn"
            className="btn-primary text-[15px] sm:text-base px-6 py-3.5 sm:py-4 rounded-[10px] w-full sm:w-auto justify-center whitespace-nowrap"
          >
            <span>Analyze a voice</span>
            <ArrowUpRight className="h-4 w-4 flex-shrink-0" strokeWidth={2.5} />
          </button>

          <button
            type="button"
            onClick={onCompareClick}
            data-testid="hero-compare-btn"
            className="inline-flex items-center justify-center sm:justify-start gap-2.5 py-2.5 text-[15px] sm:text-base font-medium text-[var(--vg-fg)] hover:opacity-80 transition w-full sm:w-auto whitespace-nowrap"
          >
            <Waves className="h-5 w-5 text-[var(--vg-ink-accent)] flex-shrink-0" />
            <span className="underline underline-offset-[6px] decoration-[var(--vg-line)]">
              Compare voices
            </span>
          </button>
        </div>

        <small className="vg-hero-note mt-3.5 flex items-center justify-center sm:justify-start gap-1.5 text-[13px] text-[var(--vg-sub)]">
          {isAuthenticated ? (
            <span>Signed in · Live AASIST &amp; ECAPA-TDNN inference.</span>
          ) : (
            <>
              <Lock className="h-3.5 w-3.5 flex-shrink-0" />
              <span>Sign in to analyze your audio.</span>
            </>
          )}
        </small>
      </div>
    </section>
  );
}
