import { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Mic, Play, RefreshCw, Square, Trash2, Upload } from 'lucide-react';
import { WaveformVisualizer } from './AudioVisualizer';
import { useAudio, useAudioAnalyzer } from '../hooks/useAudio';
import { useMicrophoneRecorder } from '../hooks/useRecorder';
import { SUPPORTED_AUDIO_ACCEPT } from '../services/detectionApi';
import { formatDuration, formatFileSize } from '../utils';

/**
 * Compute a 64-bin uint8 (128-centered) envelope for static waveform preview.
 */
async function computeWaveformPreview(file) {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx || !file) return null;
  let ctx = null;
  try {
    const arrayBuffer = await file.arrayBuffer();
    ctx = new AudioCtx();
    const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
    const channel = audioBuffer.getChannelData(0);
    const bins = 64;
    const step = Math.max(1, Math.floor(channel.length / bins));
    const preview = new Uint8Array(bins);
    for (let i = 0; i < bins; i++) {
      let peak = 0;
      const start = i * step;
      const end = Math.min(channel.length, start + step);
      for (let j = start; j < end; j++) {
        const abs = Math.abs(channel[j]);
        if (abs > peak) peak = abs;
      }
      const sign = i % 2 === 0 ? 1 : -1;
      preview[i] = Math.max(0, Math.min(255, Math.round(128 + sign * peak * 124)));
    }
    return { preview, durationMs: audioBuffer.duration * 1000 };
  } catch {
    return null;
  } finally {
    if (ctx && typeof ctx.close === 'function') {
      ctx.close().catch(() => {});
    }
  }
}

/**
 * Reusable upload/record/playback/waveform slot for Voice Comparison (Reference & Comparison).
 */
export default function SpeakerAudioSlot({
  inputId,
  title,
  badgeText,
  accentClass = 'bg-brand-500/20 text-brand-400',
  icon: Icon,
  slotState,
  onSelectFile,
  onRemove,
  onDurationResolved,
  onRecordingStarted,
  onError,
  uploadPrompt,
  roleLabel,
}) {
  const audio = useAudio(null);
  const analyzer = useAudioAnalyzer(audio);
  const [staticWaveform, setStaticWaveform] = useState(() => new Uint8Array(64).fill(128));
  const [dragActive, setDragActive] = useState(false);

  const { isRecording, startRecording, stopRecording } = useMicrophoneRecorder({
    onRecorded: (recordedFile, elapsedMs) => {
      onSelectFile(recordedFile, elapsedMs);
    },
    onError: (msg) => onError?.(msg),
  });

  useEffect(() => {
    let cancelled = false;
    if (!slotState?.file) {
      setStaticWaveform(new Uint8Array(64).fill(128));
      return undefined;
    }
    computeWaveformPreview(slotState.file).then((res) => {
      if (cancelled || !res) return;
      setStaticWaveform(res.preview);
      if (Number.isFinite(res.durationMs) && res.durationMs > 0) {
        onDurationResolved?.(res.durationMs);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [slotState?.file, onDurationResolved]);

  const handleToggleRecord = () => {
    if (isRecording) {
      stopRecording();
    } else {
      if (audio.isPlaying) audio.pause();
      onRecordingStarted?.();
      startRecording();
    }
  };

  const handleRemove = () => {
    if (audio.isPlaying) audio.pause();
    onRemove?.();
  };

  const activeWaveform = audio.isPlaying ? analyzer.waveform : staticWaveform;

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      className="glass-card p-6"
    >
      <div className="flex items-center justify-between gap-2 mb-4">
        <div className="flex items-center gap-2">
          <div className={`h-8 w-8 rounded-xl flex items-center justify-center ${accentClass}`}>
            {Icon && <Icon className="h-4 w-4" />}
          </div>
          <h2 className="text-lg font-bold text-white">{title}</h2>
        </div>
        {badgeText && (
          <span className="text-xs px-2.5 py-1 rounded-full bg-white/[0.06] text-white/60 border border-white/10">
            {badgeText}
          </span>
        )}
      </div>

      {/* Dropzone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragActive(false);
          const file = e.dataTransfer.files?.[0];
          if (file) onSelectFile(file);
        }}
        onClick={() => document.getElementById(inputId)?.click()}
        className={`border-2 border-dashed rounded-2xl p-5 text-center cursor-pointer transition-all duration-300 ${
          dragActive
            ? 'border-brand-400 bg-brand-500/10'
            : slotState?.url
            ? 'border-brand-400/50 hover:bg-white/[0.03]'
            : 'border-white/20 hover:border-brand-500/50 hover:bg-white/[0.03]'
        }`}
      >
        <Upload className="h-7 w-7 text-brand-400 mx-auto mb-2" />
        <p className="text-white font-medium text-sm mb-1">{uploadPrompt}</p>
        <p className="text-white/40 text-xs">
          WAV, WebM, MP3, OGG, M4A, FLAC &middot; Max 15MB (0.5s&ndash;120s)
        </p>
        <input
          id={inputId}
          type="file"
          accept={SUPPORTED_AUDIO_ACCEPT}
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onSelectFile(file);
            e.target.value = '';
          }}
        />
      </div>

      {/* Microphone recorder */}
      <div className="mt-4">
        <button
          type="button"
          onClick={handleToggleRecord}
          className={`w-full py-2.5 rounded-xl text-sm font-medium transition-all duration-300 flex items-center justify-center gap-2 ${
            isRecording
              ? 'bg-red-600 hover:bg-red-500 text-white'
              : 'bg-white/10 hover:bg-white/20 text-white border border-white/20'
          }`}
        >
          <Mic className="h-4 w-4" />
          {isRecording ? 'Stop Recording' : `Record ${roleLabel}`}
        </button>

        <AnimatePresence>
          {isRecording && (
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0 }}
              className="mt-2 p-2.5 rounded-xl bg-red-500/10 border border-red-500/30 text-red-300 text-xs flex items-center gap-2"
            >
              <span className="h-2 w-2 rounded-full bg-red-500 animate-pulse" />
              Recording... Speak clearly for 3&ndash;10s, then click Stop Recording.
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Audio player, waveform, replace & remove */}
      {slotState?.url && (
        <div className="mt-4 p-4 rounded-xl bg-white/[0.04] border border-white/10 space-y-3">
          <audio
            src={slotState.url}
            ref={audio.setAudioElement}
            className="hidden"
            onLoadedMetadata={(e) => {
              const dur = e.currentTarget.duration;
              if (Number.isFinite(dur) && dur > 0) {
                onDurationResolved?.(dur * 1000);
              }
            }}
          />

          <div className="flex flex-wrap items-center gap-3">
            <motion.button
              type="button"
              whileTap={{ scale: 0.92 }}
              onClick={() => (audio.isPlaying ? audio.pause() : audio.play())}
              aria-label={audio.isPlaying ? `Pause ${roleLabel}` : `Play ${roleLabel}`}
              className="h-11 w-11 rounded-full bg-brand-600 hover:bg-brand-500 flex items-center justify-center text-white shadow-lg shadow-brand-500/30 transition flex-shrink-0"
            >
              {audio.isPlaying ? <Square className="h-4 w-4" /> : <Play className="h-4 w-4" />}
            </motion.button>
            <div className="flex-1 min-w-[140px]">
              <div className="text-sm text-white font-medium truncate">{slotState.name}</div>
              <div className="text-xs text-white/60">
                {slotState.durationMs ? formatDuration(slotState.durationMs) : '0:00'}
                {slotState.size ? ` · ${formatFileSize(slotState.size)}` : ''}
              </div>
            </div>
            <div className="flex items-center gap-2 flex-shrink-0 ml-auto">
              <button
                type="button"
                onClick={() => document.getElementById(inputId)?.click()}
                title={`Replace ${roleLabel}`}
                aria-label={`Replace ${roleLabel}`}
                className="min-h-[38px] px-3 py-1.5 rounded-lg text-xs bg-white/10 hover:bg-white/20 text-white flex items-center gap-1 transition"
              >
                <RefreshCw className="h-3.5 w-3.5" /> Replace
              </button>
              <button
                type="button"
                onClick={handleRemove}
                title={`Remove ${roleLabel}`}
                aria-label={`Remove ${roleLabel}`}
                className="min-h-[38px] px-3 py-1.5 rounded-lg text-xs bg-red-500/15 hover:bg-red-500/25 text-red-200 flex items-center gap-1 transition"
              >
                <Trash2 className="h-3.5 w-3.5" /> Remove
              </button>
            </div>
          </div>

          <div className="h-16 rounded-lg bg-black/40 border border-white/5 px-2 py-1 overflow-hidden">
            <WaveformVisualizer waveform={activeWaveform} className="h-full" />
          </div>
        </div>
      )}
    </motion.div>
  );
}
