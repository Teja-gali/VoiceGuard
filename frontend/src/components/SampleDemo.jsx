import { useEffect, useRef, useState } from 'react';
import { Play, Pause, X } from 'lucide-react';
import samples from './sampleSignals.json';
import './SampleDemo.css';

// The sample plots are derived from the bundled WAVs. No model scores are simulated.
function Wave({ clip, progress = 0 }) {
  return (
    <svg viewBox="0 0 330 80" preserveAspectRatio="none" aria-hidden="true">
      {samples[clip].peaks.map((peak, i) => {
        const height = Math.max(2, peak * .76);
        return <rect key={i} x={i * 3} y={40 - height / 2} width="2" height={height}
          rx="1" fill="currentColor" opacity={i < progress * 110 ? 1 : .54} />;
      })}
    </svg>
  );
}

function Spectrum({ clip }) {
  // 72 time bins by 16 frequency bands, ordered high to low.
  const levels = Array(8).fill('');
  Array.from(samples[clip].heat).forEach((level, i) => {
    if (level !== '0') levels[level] += 'M' + i % 72 + ' ' + Math.floor(i / 72) + 'h1v1h-1z';
  });
  return <svg viewBox="0 0 72 16" preserveAspectRatio="none" aria-hidden="true">
    {levels.map((d, i) => d && <path key={i} d={d} fill="currentColor" opacity={i / 7} />)}
  </svg>;
}

export function ToolPreview({ path }) {
  const dashboard = path === '/dashboard';
  const report = path === '/reports';
  const pair = path === '/audio-comparison';
  return (
    <div className="vg-tool-preview" aria-hidden="true">
      <div className="vg-signal-label">
        <span>{dashboard ? 'Weekly activity' : report ? 'Spectrogram' : pair ? 'Two waveforms' : 'Waveform'}</span>
        <span>{dashboard ? 'Example' : 'Sample'}</span>
      </div>
      <div className="vg-signal-chart">
        {dashboard ? <div className="vg-week">
          {[22,52,38,82,61,96,47].map((height, i) => <i key={i} style={{height: height + '%'}} />)}
        </div> : report ? <Spectrum clip="h" /> : <Wave clip="h" />}
        {pair && <Wave clip="s" />}
      </div>
    </div>
  );
}

export default function SampleDemo({ onAnalyze }) {
  const dialog = useRef(null);
  const players = useRef([]);
  const [order, setOrder] = useState(null);
  const [playing, setPlaying] = useState(null);
  const [progress, setProgress] = useState([0, 0]);
  const [answer, setAnswer] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!order) return;
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, [order]);

  function open() {
    setAnswer(false);
    setError(false);
    setProgress([0, 0]);
    setPlaying(null);
    setOrder(Math.random() < .5 ? ['s','h'] : ['h','s']);
  }

  function close() {
    players.current.forEach(player => player?.pause());
    dialog.current?.close();
    setOrder(null);
  }

  async function toggle(i) {
    const player = players.current[i];
    if (!player.paused) return player.pause();
    players.current[1-i]?.pause();
    setError(false);
    try {
      await player.play();
    } catch (err) {
      if (err.name !== 'AbortError') setError(true);
    }
  }

  return (
    <>
      <button type="button" className="vg-try-demo" aria-haspopup="dialog" onClick={open}>
        <Play size={15} fill="currentColor" /> Try a sample demo
      </button>
      {order && (
        <dialog className="vg-sample" ref={dialog} aria-labelledby="vg-demo-heading"
          onCancel={e => { e.preventDefault(); close(); }}>
          <div className="vg-signal-label">
            <span>Listening demo</span>
            <button type="button" onClick={close} aria-label="Close demo"><X size={20} /></button>
          </div>
          <h2 id="vg-demo-heading">Which voice is synthetic?</h2>
          <p>Two voices count from one to four. Listen to both, then reveal how each was made.</p>
          {order.map((clip, i) => {
            const label = 'Voice ' + (i ? 'B' : 'A');
            return <div className="vg-clip" key={clip}>
              <audio src={'/samples/' + clip + '.wav'} preload="metadata"
                ref={el => { players.current[i] = el; }}
                onPlay={() => setPlaying(i)}
                onPause={() => setPlaying(active => active === i ? null : active)}
                onTimeUpdate={({currentTarget: el}) => {
                  const fraction = el.currentTime / el.duration || 0;
                  setProgress(prev => prev.map((p, n) => i === n ? fraction : p));
                }} />
              <button type="button" onClick={() => toggle(i)}
                aria-label={(playing === i ? 'Pause ' : 'Play ') + label}>
                {playing === i ? <Pause size={20} /> : <Play size={20} />}
                {label}
                <Wave clip={clip} progress={progress[i]} />
              </button>
              {answer && <div className="vg-demo-answer">
                <span>{clip === 'h' ? 'Human · recorded digits' : 'Synthetic · Flite speech synthesis'}</span>
                <Spectrum clip={clip} />
              </div>}
            </div>;
          })}
          {error && <p role="alert">Audio could not play. Try again.</p>}
          <div aria-live="polite">
            {answer && <p>Voice {order[0] === 's' ? 'A' : 'B'} is synthetic. The spectrograms show sound frequencies over time. The labels come from the source recordings, not a live AI scan.</p>}
          </div>
          <button type="button" className="btn-primary w-full justify-center mt-3"
            onClick={() => { if (!answer) setAnswer(true); else { close(); onAnalyze(); } }}>
            {answer ? 'Sign in to analyze your voice' : 'Reveal answer'}
          </button>
          <details>
            <summary>Sample credits</summary>
            Human digits 1–4 by Jackson, take 0, from the <a href="https://github.com/Jakobovski/free-spoken-digit-dataset/tree/26eb9aaf76e81b692f806f9140c2d2777410d7a1" target="_blank" rel="noreferrer">Free Spoken Digit Dataset</a>.
            Trimmed, normalized and joined under <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noreferrer">CC BY-SA 4.0</a>. Synthetic digits generated with CMU Flite (RMS).
          </details>
        </dialog>
      )}
    </>
  );
}
