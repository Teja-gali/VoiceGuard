import { useEffect, useRef, useState } from 'react';
import { Play, Pause, RotateCcw, RotateCw, Volume2 } from 'lucide-react';
import './ClipPlayer.css';

const valid = n => Number.isFinite(n) && n > 0;
export const clock = (seconds, total = seconds) => {
  if (total > 0 && total < 0.98) return '00:00.' + Math.min(9,Math.floor(seconds*10));
  // Compensate for fractional codec padding near a second boundary.
  const n = Math.floor(seconds + 0.02);
  return [Math.floor(n / 60), n % 60].map(x => String(x).padStart(2, '0')).join(':');
};

// MediaRecorder WebM often has no duration or seek index. Use a local
// seekable PCM preview for these files, keeping the original for inference.
export function makePreview(buffer) {
  const channels = Math.min(2, buffer.numberOfChannels);
  const bytes = buffer.length * channels * 2;
  const data = new DataView(new ArrayBuffer(44 + bytes));
  const tag = (off, text) => [...text].forEach((c,i) => data.setUint8(off+i,c.charCodeAt(0)));
  tag(0,'RIFF'); data.setUint32(4,36+bytes,true); tag(8,'WAVEfmt ');
  data.setUint32(16,16,true); data.setUint16(20,1,true);
  data.setUint16(22,channels,true); data.setUint32(24,buffer.sampleRate,true);
  data.setUint32(28,buffer.sampleRate*channels*2,true);
  data.setUint16(32,channels*2,true); data.setUint16(34,16,true);
  tag(36,'data'); data.setUint32(40,bytes,true);
  for (let c=0;c<channels;c++) {
    const samples=buffer.getChannelData(c);
    for (let i=0;i<samples.length;i++)
      data.setInt16(44+2*(i*channels+c),Math.round(Math.max(-1,Math.min(1,samples[i]))*32767),true);
  }
  return new Blob([data.buffer],{type:'audio/wav'});
}

export default function ClipPlayer({ mediaRef, slot, meta, label, id, onPosition, onSolo, onFinish, reportDuration }) {
  const [duration,setDuration] = useState(0);
  const [position,setPosition] = useState(0);
  const [playing,setPlaying] = useState(false);
  const [ended,setEnded] = useState(false);
  const [error,setError] = useState(false);
  const [speed,setSpeed] = useState(1);
  const [volume,setVolume] = useState(1);
  const progress = useRef(null);
  const seconds = (meta?.durationMs || slot.durationMs)/1000;
  const total = duration || (valid(seconds) ? seconds : 0);
  const current = ended ? total : Math.min(position,total);
  const ratio = total ? current/total : 0;
  const path = meta?.path || '';

  useEffect(() => {
    const el = mediaRef.current;
    const blob = meta?.pcm;
    const url = blob ? URL.createObjectURL(blob) : slot.url;
    if (blob && !el.error && (el.currentTime || !el.paused)) {
      URL.revokeObjectURL(url);
      return;
    }
    el.src = url;
    el.playbackRate = speed;
    return () => {
      if (blob) URL.revokeObjectURL(url);
    };
  }, [mediaRef, slot.url, meta?.pcm]);

  useEffect(() => {
    const el = mediaRef.current;
    return () => { el.pause(); el.removeAttribute('src'); el.load(); };
  }, [mediaRef]);

  useEffect(() => {
    if (!playing || !total) return;
    const el = mediaRef.current;
    let frame;
    function tick() {
      if (el.paused || el.ended) return;
      progress.current?.style.setProperty('--played', Math.min(100,100*el.currentTime/total)+'%');
      frame = requestAnimationFrame(tick);
    }
    tick();
    return () => cancelAnimationFrame(frame);
  }, [playing,total,mediaRef]);

  function update(el) {
    const t = el.ended && total ? total : el.currentTime;
    setEnded(el.ended);
    setPosition(t);
    onPosition?.(t);
    if (total) progress.current?.style.setProperty('--played', Math.min(100,100*t/total)+'%');
  }
  function seek(seconds) {
    if (!total) return;
    const el = mediaRef.current;
    el.currentTime = Math.max(0,Math.min(total,seconds));
    update(el);
  }
  function metadata(e) {
    const el=e.currentTarget;
    if (valid(el.duration)) {
      setDuration(el.duration);
      if (!meta && !slot.durationMs) reportDuration.current?.(el.duration*1000);
    }
  }
  async function toggle() {
    const el=mediaRef.current;
    if (!el.paused) { el.pause(); onSolo?.(); return; }
    onSolo?.();
    document.querySelectorAll('audio[data-vg-preview]').forEach(other => {
      if (other!==el) other.pause();
    });
    if (el.ended || (total && el.currentTime>=total)) seek(0);
    try { await el.play(); }
    catch (e) { if (e.name!=='AbortError') setError(true); }
  }
  const action = playing ? 'Pause' : ended ? 'Replay' : 'Play';
  const Symbol = playing ? Pause : ended ? RotateCcw : Play;
  return <div className="vg-player">
    <audio data-vg-preview ref={mediaRef} preload="metadata"
      onLoadedMetadata={metadata} onDurationChange={metadata}
      onTimeUpdate={e=>update(e.currentTarget)} onSeeked={e=>update(e.currentTarget)}
      onPlay={()=>{setPlaying(true);setError(false);setEnded(false)}}
      onPause={e=>{setPlaying(false);update(e.currentTarget)}}
      onEnded={e=>{setPlaying(false);update(e.currentTarget);onFinish?.()}}
      onError={()=>{setPlaying(false);setError(true);onFinish?.()}}
      onCanPlay={()=>setError(false)}
      onRateChange={e=>setSpeed(e.currentTarget.playbackRate)}
      onVolumeChange={e=>setVolume(e.currentTarget.volume)} />
    <div className="vg-timeline" ref={progress} style={{'--played':ratio*100+'%'}}>
      <div className="vg-peaks" aria-hidden="true">
        <svg viewBox="0 0 512 80" preserveAspectRatio="none"><path d={path}/></svg>
        <svg viewBox="0 0 512 80" preserveAspectRatio="none"><path d={path}/></svg>
      </div>
      <div className="vg-rail"><i /></div>
      <input type="range" min="0" max={total || 1} value={current} step="any" disabled={!total}
        aria-label={'Seek '+label} aria-valuetext={clock(current,total)+' of '+clock(total)}
        onChange={e=>seek(e.target.valueAsNumber)}
        onKeyDown={e=>{
          if (['ArrowRight','ArrowLeft'].includes(e.key)) {
            e.preventDefault(); seek(current+(e.key==='ArrowRight'?1:-1));
          }
        }}/>
    </div>
    <div className="vg-clock"><span>{clock(current,total)}</span><span>{total ? clock(total) : '--:--'}</span></div>
    <div className="vg-transport">
      <div>
        <button type="button" disabled={!total} aria-label={'Back 5 seconds '+label} onClick={()=>seek(mediaRef.current.currentTime-5)}><RotateCcw size={15}/>5s</button>
        <button type="button" className="vg-play" aria-label={action+' '+label} data-testid={id+'-play-btn'} onClick={toggle}><Symbol size={16}/>{action}</button>
        <button type="button" disabled={!total} aria-label={'Forward 5 seconds '+label} onClick={()=>seek(mediaRef.current.currentTime+5)}>5s<RotateCw size={15}/></button>
      </div>
      <div>
        <select aria-label={'Playback speed '+label} value={speed} onChange={e=>{mediaRef.current.playbackRate=Number(e.target.value)}}>
          {[0.5,1,1.5,2].map(rate=><option key={rate} value={rate}>{rate}×</option>)}
        </select>
        <Volume2 size={16}/>
        <input type="range" aria-label={'Volume '+label} value={volume} min="0" max="1" step=".01"
          onChange={e=>{mediaRef.current.volume=e.target.valueAsNumber}}/>
      </div>
    </div>
    {error && <p role="alert">This browser couldn’t play the clip. Try a WAV or MP3 file.</p>}
  </div>;
}
