import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { resolveGreetingNames } from '../utils/displayName';
import BrandMark from './BrandMark';
import './WelcomeIntro.css';

export function introName(name) {
  const words = name.trim().split(/\s+/);
  return words[1] || words[0] || '';
}

export function introDuration({ replay, login, home, reload, seen, last, now }) {
  if (replay) return 5000;
  if (login) return 3000;
  if (!home || reload || seen || (last && now >= last && now - last < 1800000)) return 0;
  return last ? 3000 : 5000;
}

const entry = new URL(window.location.href);
const home = ['/', '/home', '/home/'].includes(entry.pathname);
const replay = home && entry.search === '?intro=1' && !entry.hash;
const callback = home && (entry.searchParams.has('code') || entry.hash.includes('access_token='));
const storageKey = 'voiceguard.welcome.v3';

function entryDuration(login) {
  let seen = false, last = 0;
  try {
    seen = Boolean(sessionStorage.getItem(storageKey));
    last = Number(localStorage.getItem(storageKey)) || 0;
  } catch { /* Restricted storage falls back to this page lifetime. */ }
  return introDuration({
    replay: !login && replay, login, home: home && !entry.hash && !entry.search,
    reload: performance.getEntriesByType('navigation')[0]?.type === 'reload',
    seen, last, now: Date.now(),
  });
}

function remember() {
  if (replay) return;
  try {
    sessionStorage.setItem(storageKey, '1');
    localStorage.setItem(storageKey, String(Date.now()));
  } catch { /* Never block navigation on storage. */ }
}

export default function WelcomeIntro() {
  const { loading, session, user, profile, isAuthenticated } = useAuth();
  const location = useLocation();
  const previous = useRef(undefined);
  const [visit, setVisit] = useState(null);
  useLayoutEffect(() => {
    if (loading) return;
    const id = session?.user?.id || null;
    const first = previous.current === undefined;
    const login = Boolean(id && (first ? callback : !previous.current && location.pathname !== '/reset-password'));
    if (first || login) {
      const duration = entryDuration(login);
      if (duration) setVisit({ duration, id, login });
    }
    previous.current = id;
  }, [loading, session?.user?.id, location.pathname]);

  const { fullName } = resolveGreetingNames(user, profile, session);
  if (!visit || visit.id !== (session?.user?.id || null)) return null;
  if (visit.login && ['/login', '/register', '/reset-password', '/forgot-password'].includes(location.pathname)) return null;
  if (!visit.login && !['/', '/home', '/home/'].includes(location.pathname)) return null;
  return <IntroDialog duration={visit.duration} signedIn={isAuthenticated}
    name={introName(fullName)} dismiss={() => setVisit(null)} />;
}

function IntroDialog({ duration, signedIn, name, dismiss }) {
  const ref = useRef(null);
  const audio = useRef(null);
  const [sound, setSound] = useState('Play chime');
  const [leaving, setLeaving] = useState(false);
  const finish = useRef();
  finish.current = () => { remember(); dismiss(); };

  useLayoutEffect(() => {
    const dialog = ref.current;
    const notify = () => window.dispatchEvent(new Event('vg:intro'));
    dialog.showModal();
    document.documentElement.classList.add('vg-welcoming');
    notify();
    return () => {
      dialog.close();
      document.documentElement.classList.remove('vg-welcoming');
      notify();
    };
  }, []);

  useEffect(() => {
    let timer, end;
    function start() {
      clearTimeout(timer);
      if (document.hidden) return;
      timer = setTimeout(() => {
        if (matchMedia('(prefers-reduced-motion: reduce)').matches) return finish.current();
        setLeaving(true);
        end = setTimeout(() => finish.current(), 380);
      }, duration);
    }
    start();
    document.addEventListener('visibilitychange', start);
    return () => {
      document.removeEventListener('visibilitychange', start);
      clearTimeout(timer);
      clearTimeout(end);
      audio.current?.close().catch(() => {});
    };
  }, [duration]);

  async function chime(event) {
    event.stopPropagation();
    if (audio.current) return;
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      audio.current = ctx;
      await ctx.resume();
      if (!ref.current || ctx.state !== 'running') return;
      setSound('Playing…');
      [440, 659.25, 880].forEach((hz, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        const t = ctx.currentTime + i * .105;
        osc.frequency.value = hz;
        gain.gain.setValueAtTime(0, t);
        gain.gain.linearRampToValueAtTime(.043, t + .025);
        gain.gain.exponentialRampToValueAtTime(.0001, t + .66);
        osc.connect(gain).connect(ctx.destination);
        if (i === 2) osc.onended = () => {
          if (ref.current) setSound('Play chime');
          audio.current = null;
          if (ctx.state !== 'closed') ctx.close().catch(() => {});
        };
        osc.start(t);
        osc.stop(t + .68);
      });
    } catch {
      setSound('Sound unavailable');
      audio.current?.close().catch(() => {});
      audio.current = null;
    }
  }

  return (
    <dialog ref={ref} className="vg-welcome" data-member={signedIn} data-leaving={leaving}
      aria-labelledby="vg-welcome-title" onClick={() => finish.current()}
      onCancel={event => { event.preventDefault(); finish.current(); }}>
      <div className="vg-welcome-art" aria-hidden="true">
        <svg viewBox="0 0 1000 300" preserveAspectRatio="none">
          {[1, -1].map(side => (
            <g key={side}>
              {Array.from({ length: 16 }, (_, i) => {
                const y = 150 + side * (115 - i * 6);
                return <path key={i} opacity={.58 - i * .03}
                  d={`M-10 150 Q85 ${y} 156 150 T320 150 M1010 150 Q915 ${300-y} 844 150 T680 150`} />;
              })}
            </g>
          ))}
        </svg>
        <div id="vg-welcome-title">
          <BrandMark className="vg-intro-mark" />
          <small>{signedIn ? 'Welcome back' : 'Welcome to'}</small>
          <strong className={signedIn && name ? 'vg-intro-name' : ''} dir="auto">
            {signedIn && name ? name : 'VoiceGuard'}
          </strong>
        </div>
      </div>
      <div className="vg-intro-controls">
        <button type="button">Tap anywhere to skip →</button>
        <button type="button" onClick={chime}>♫ {sound}</button>
      </div>
    </dialog>
  );
}
