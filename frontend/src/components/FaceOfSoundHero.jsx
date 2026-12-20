import { useEffect, useRef } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { useTheme } from '../context/ThemeContext';
import { resolveGreetingNames } from '../utils/displayName';

/**
 * Custom dual-waveform icon depicting two distinct voice waveforms facing each other.
 */
function FacingWaveformsIcon({ className = '' }) {
  return (
    <svg
      viewBox="0 0 28 20"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      {/* Left voice waveform (facing right) */}
      <rect x="1.5" y="7.5" width="2" height="5" rx="1" fill="currentColor" opacity="0.6" />
      <rect x="4.75" y="4" width="2" height="12" rx="1" fill="currentColor" opacity="0.85" />
      <rect x="8" y="2" width="2" height="16" rx="1" fill="currentColor" />
      <rect x="11.25" y="6" width="1.9" height="8" rx="0.95" fill="currentColor" opacity="0.9" />
      {/* Subtle mirror divider */}
      <line x1="14" y1="3" x2="14" y2="17" stroke="currentColor" strokeWidth="1" strokeDasharray="2 2" opacity="0.38" />
      {/* Right voice waveform (distinct rhythm, facing left) */}
      <rect x="15.05" y="5" width="1.9" height="10" rx="0.95" fill="currentColor" opacity="0.9" />
      <rect x="18.15" y="3" width="2" height="14" rx="1" fill="currentColor" />
      <rect x="21.4" y="6.5" width="2" height="7" rx="1" fill="currentColor" opacity="0.82" />
      <rect x="24.65" y="8" width="2" height="4" rx="1" fill="currentColor" opacity="0.58" />
    </svg>
  );
}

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
  guestTrialLabel = '',
  guestTrialExhausted = false,
  onAnalyzeClick,
  onCompareClick,
  onSignInClick,
}) {
  const { isDark, isAuthenticatedTheme, reducedMotion, backgroundAnimations } = useTheme();
  const heroRef = useRef(null);
  const artRef = useRef(null);
  const ribbonRef = useRef(null);
  const faceRef = useRef(null);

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

    const desktopMotion = window.matchMedia('(min-width: 960px) and (hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)');
    const parallax = () => {
      art.style.translate = desktopMotion.matches && shouldAnimate()
        ? '0 ' + Math.min(20, Math.max(0, window.scrollY * 0.035)) + 'px' : '';
    };
    const bindMotion = () => {
      window.removeEventListener('scroll', parallax);
      if (desktopMotion.matches && !reducedMotion && backgroundAnimations)
        window.addEventListener('scroll', parallax, {passive:true});
      parallax();
    };
    desktopMotion.addEventListener?.('change',bindMotion);
    bindMotion();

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
    const image = faceRef.current;
    image?.addEventListener('load', onImgLoad);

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
      desktopMotion.removeEventListener?.('change',bindMotion);
      window.removeEventListener('scroll',parallax);
      art.style.translate = '';
      image?.removeEventListener('load', onImgLoad);
    };
  }, [isDark, isAuthenticatedTheme, reducedMotion, backgroundAnimations]);

  return (
    <section data-vg-reveal="" ref={heroRef} className="vg-hero border-b border-[var(--vg-line)]" data-testid="face-of-sound-hero">
      {/* Subtle glossy atmospheric sheen masked into hero */}
      <div className="vg-hero-gloss" aria-hidden="true" />

      {/* V3 Override: Dark uses the face artwork (screen); Light uses the graphite artwork (multiply). No invert. */}
      <div ref={artRef} className="vg-face-art" aria-hidden="true">
        <img
          ref={faceRef}
          width={1448}
          height={1086}
          loading="eager"
          fetchpriority="high"
          decoding="async"
          alt=""
          src={isDark ? '/assets/face-v1.webp' : '/assets/graphite-v1.webp'}
          onError={({ currentTarget }) => {
            if (currentTarget.src.endsWith('.webp')) {
              currentTarget.src = isDark ? '/images/face.png' : '/images/graphite.png';
            }
          }}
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
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4">
          <button
            type="button"
            onClick={onAnalyzeClick}
            data-testid="hero-analyze-btn"
            className="btn-primary min-h-[52px] text-[15px] sm:text-base px-6 py-3.5 sm:py-4 rounded-[10px] w-full sm:w-auto justify-center whitespace-nowrap"
          >
            <span>Analyze a voice</span>
            <ArrowUpRight className="h-4 w-4 flex-shrink-0" strokeWidth={2.5} />
          </button>

          <button
            type="button"
            onClick={onCompareClick}
            data-testid="hero-compare-btn"
            className="vg-compare-btn min-h-[52px] text-[15px] sm:text-base px-6 py-3.5 sm:py-4 rounded-[10px] w-full sm:w-auto justify-center whitespace-nowrap"
          >
            <FacingWaveformsIcon className="vg-compare-icon h-5 w-7 flex-shrink-0" />
            <span>Compare voices</span>
          </button>
        </div>

        {isAuthenticated ? (
          <small className="vg-hero-note mt-3.5 block text-[13px] text-[var(--vg-sub)]">
            Signed in · AASIST &amp; ECAPA-TDNN
          </small>
        ) : (
          <div className="vg-hero-note mt-3.5 flex flex-wrap items-center justify-center sm:justify-start gap-x-3 gap-y-1.5">
            {guestTrialExhausted && onSignInClick ? (
              <button
                type="button"
                onClick={onSignInClick}
                data-testid="hero-guest-trial-status"
                className="inline-flex items-center gap-2 rounded-full border border-[var(--vg-ink-accent)] px-3 py-1 text-[12.5px] font-semibold text-[var(--vg-ink-accent)] hover:bg-[var(--vg-subtle-bg)] transition"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-[var(--vg-ink-accent)]" aria-hidden="true" />
                {guestTrialLabel}
              </button>
            ) : (
              <span
                data-testid="hero-guest-trial-status"
                className="inline-flex items-center gap-2 rounded-full border border-[var(--vg-line)] bg-[var(--vg-subtle-bg)] px-3 py-1 text-[12.5px] font-semibold text-[var(--vg-fg)]"
              >
                <span
                  className="h-1.5 w-1.5 rounded-full flex-shrink-0"
                  style={{ backgroundColor: 'var(--vg-ink-accent)' }}
                  aria-hidden="true"
                />
                {guestTrialLabel || 'Checking free trial...'}
              </span>
            )}
            <span className="text-[12.5px] text-[var(--vg-sub)]">
              No sign-in needed · Results aren&apos;t saved
            </span>
          </div>
        )}
      </div>
    </section>
  );
}
