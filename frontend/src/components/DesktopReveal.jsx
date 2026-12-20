import { useEffect, useState, useRef } from 'react';
import { useTheme } from '../context/ThemeContext';

const desktop = '(min-width: 960px) and (hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)';
function useDesktopMotion() {
  const { reducedMotion, backgroundAnimations } = useTheme();
  const [matches,setMatches] = useState(false);
  useEffect(() => {
    const query = window.matchMedia(desktop);
    const change = () => setMatches(query.matches);
    change();
    query.addEventListener?.('change',change);
    return () => query.removeEventListener?.('change',change);
  },[]);
  return matches && !reducedMotion && backgroundAnimations && typeof IntersectionObserver !== 'undefined';
}

export function CountUp({ value }) {
  const enabled = useDesktopMotion();
  const ref = useRef(null);
  const [shown,setShown] = useState(value);
  useEffect(() => {
    setShown(value);
    if (!enabled || !Number.isFinite(value) || value <= 0) return;
    let frame;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      const start = performance.now();
      const tick = now => {
        const p = Math.min(1,Math.max(0,(now-start)/480));
        setShown(Math.round(value*(1-(1-p)**3)));
        if (p<1) frame=requestAnimationFrame(tick);
      };
      frame=requestAnimationFrame(tick);
    });
    observer.observe(ref.current);
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  },[enabled,value]);
  return <span ref={ref} className="tabular-nums"><span aria-hidden="true">{shown}</span><span className="sr-only">{value}</span></span>;
}

export default function DesktopReveal({ page }) {
  const enabled = useDesktopMotion();
  useEffect(() => {
    if (!enabled || !Element.prototype.animate) return;
    const selector = '[data-vg-reveal], .vg-peaks';
    const observed = new WeakSet();
    const animations = new Set();
    const observer = new IntersectionObserver(entries => {
      let order = 0;
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const el = entry.target;
        observer.unobserve(el);
        const wave = el.matches('.vg-peaks');
        const animation = el.animate(wave
          ? [{clipPath:'inset(0 100% 0 0)'},{clipPath:'inset(0)'}]
          : [{opacity:0.15, translate:'0 14px'},{opacity:1, translate:'0 0'}],
          {duration:450, delay:Math.min(order++,3)*45, fill:'backwards', easing:'cubic-bezier(.2,.7,.2,1)'});
        animations.add(animation);
        animation.onfinish = () => animations.delete(animation);
      }
    });
    const watch = el => {
      if (observed.has(el)) return;
      observed.add(el);
      observer.observe(el);
    };
    const scan = node => {
      if (node.nodeType !== 1) return;
      if (node.matches(selector)) watch(node);
      node.querySelectorAll(selector).forEach(watch);
    };
    scan(document.body);
    const added = new MutationObserver(records => {
      for (const record of records) record.addedNodes.forEach(scan);
    });
    added.observe(document.body,{childList:true,subtree:true});
    return () => {
      observer.disconnect();
      added.disconnect();
      animations.forEach(anim => anim.cancel());
    };
  },[enabled,page]);
  return null;
}
