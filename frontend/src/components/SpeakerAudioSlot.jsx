import { useEffect, useState, useCallback } from 'react';
import { motion } from 'framer-motion';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Mic,
  Pause,
  Play,
  RefreshCw,
  Shield,
  Trash2,
  Upload,
} from 'lucide-react';
import { WaveformVisualizer } from './AudioVisualizer';
import GoldenMicStage from './GoldenMicStage';
import MicrophoneRecorderModal from './MicrophoneRecorderModal';
import { useAudio, useAudioAnalyzer } from '../hooks/useAudio';
import { SUPPORTED_AUDIO_ACCEPT, getUploadLimitInfo } from '../services/detectionApi';
import { formatDuration, formatFileSize } from '../utils';

/**
 * Decode an audio File once to compute both a 64-bin waveform envelope and
 * client-side recording quality metrics (RMS, peak clipping, active speech, sample rate).
 */
async function inspectClientAudioPreview(file) {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx || !file) return null;
  let ctx = null;
  try {
    const arrayBuffer = await file.arrayBuffer();
    ctx = new AudioCtx();
    const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
    const channel = audioBuffer.getChannelData(0);
    const len = channel.length;
    const bins = 64;
    const step = Math.max(1, Math.floor(len / bins));
    const preview = new Uint8Array(bins);

    for (let i = 0; i < bins; i++) {
      let peak = 0;
      const start = i * step;
      const end = Math.min(len, start + step);
      for (let j = start; j < end; j++) {
        const abs = Math.abs(channel[j]);
        if (abs > peak) peak = abs;
      }
      const sign = i % 2 === 0 ? 1 : -1;
      preview[i] = Math.max(0, Math.min(255, Math.round(128 + sign * peak * 124)));
    }

    let sumSq = 0;
    let absPeak = 0;
    let clipped = 0;
    let activeSamples = 0;
    for (let i = 0; i < len; i++) {
      const s = channel[i];
      const abs = Math.abs(s);
      if (abs > absPeak) absPeak = abs;
      if (abs >= 0.985) clipped += 1;
      if (abs >= 0.015) activeSamples += 1;
      sumSq += s * s;
    }

    const rms = len ? Math.sqrt(sumSq / len) : 0;
    const clipRatio = len ? clipped / len : 0;
    const activeRatio = len ? activeSamples / len : 0;
    const durationSec = audioBuffer.duration || len / Math.max(1, audioBuffer.sampleRate);

    let level = 'good';
    let label = 'Good Recording Quality';
    let hint = 'Clear vocal signal level with healthy headroom.';
    if (rms < 0.004 || absPeak < 0.01) {
      level = 'poor';
      label = 'Silent / Extremely Quiet';
      hint = 'No clear speech amplitude detected. Re-record closer to the microphone.';
    } else if (clipRatio > 0.015 || absPeak >= 0.995) {
      level = 'fair';
      label = 'Clipping Warning';
      hint = 'Peak distortion detected. Lower mic gain or speak slightly further away.';
    } else if (durationSec < 1.5) {
      level = 'fair';
      label = 'Short Duration';
      hint = 'Recording is under 1.5s; 3–10 seconds gives stronger vocal coverage.';
    } else if (rms < 0.015 || activeRatio < 0.15) {
      level = 'fair';
      label = 'Low Energy / Sparse Speech';
      hint = 'Low vocal volume or long pauses detected. Speak clearly for best accuracy.';
    }

    return {
      preview,
      durationMs: durationSec * 1000,
      sampleRate: audioBuffer.sampleRate,
      quality: { level, label, hint, rms, absPeak, durationSec },
    };
  } catch {
    return null;
  } finally {
    if (ctx && typeof ctx.close === 'function') {
      ctx.close().catch(() => {});
    }
  }
}

function resolveFileFormat(file) {
  const name = (file?.name || '').toLowerCase();
  if (name.includes('.')) return name.split('.').pop().toUpperCase();
  if (file?.type) return file.type.split('/')[1]?.split(';')[0]?.toUpperCase() || 'AUDIO';
  return 'AUDIO';
}

/**
 * Reusable upload/record/preview/quality/playback/re-record slot used across
 * Quick Voice Analysis and Audio Comparison.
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
  roleLabel = 'Voice Sample',
  onAnalyze = null,
  analyzeLabel = 'Analyze Voice',
  analyzing = false,
  recordButtonLabel = null,
}) {
  const audio = useAudio(null);
  const analyzer = useAudioAnalyzer(audio);
  const [staticWaveform, setStaticWaveform] = useState(() => new Uint8Array(64).fill(128));
  const [previewMeta, setPreviewMeta] = useState(null);
  const [dragActive, setDragActive] = useState(false);
  const [recorderOpen, setRecorderOpen] = useState(false);
  const [maxDurationNotice, setMaxDurationNotice] = useState(false);

  useEffect(() => {
    let cancelled = false;
    if (!slotState?.file) {
      setStaticWaveform(new Uint8Array(64).fill(128));
      setPreviewMeta(null);
      setMaxDurationNotice(false);
      return undefined;
    }
    inspectClientAudioPreview(slotState.file).then((res) => {
      if (cancelled || !res) return;
      setStaticWaveform(res.preview);
      setPreviewMeta(res);
      if (Number.isFinite(res.durationMs) && res.durationMs > 0) {
        onDurationResolved?.(res.durationMs);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [slotState?.file, onDurationResolved]);

  const handleOpenRecorder = useCallback(() => {
    if (audio.isPlaying) audio.pause();
    setMaxDurationNotice(false);
    onRecordingStarted?.();
    setRecorderOpen(true);
  }, [audio, onRecordingStarted]);

  const handleModalRecorded = useCallback(
    (recordedFile, elapsedMs, meta = {}) => {
      setMaxDurationNotice(Boolean(meta?.reachedMaxDuration));
      onSelectFile(recordedFile, elapsedMs);
    },
    [onSelectFile]
  );

  const handleRemove = useCallback(() => {
    if (audio.isPlaying) audio.pause();
    setMaxDurationNotice(false);
    onRemove?.();
  }, [audio, onRemove]);

  const activeWaveform = audio.isPlaying ? analyzer.waveform : staticWaveform;
  const totalSec =
    audio.duration > 0
      ? audio.duration
      : slotState?.durationMs
      ? slotState.durationMs / 1000
      : 0;
  const currentSec = Math.min(totalSec || 0, Math.max(0, audio.currentTime || 0));
  const formatBadge = slotState?.file ? resolveFileFormat(slotState.file) : null;
  const uploadLimit = getUploadLimitInfo();

  return (
    <>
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
            <span className="text-xs px-2.5 py-1 rounded-full bg-white/[0.06] text-white/75 border border-white/15">
              {badgeText}
            </span>
          )}
        </div>

        {/* Golden Wave Microphone Stage (compact, borderless aesthetic) + Equal Record/Upload Actions */}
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
            if (file) {
              setMaxDurationNotice(false);
              onSelectFile(file);
            }
          }}
          className={`transition-all duration-200 ${
            dragActive ? 'rounded-2xl ring-2 ring-dashed ring-[var(--vg-ink-accent)] bg-[var(--vg-subtle-bg)]' : ''
          }`}
        >
          {!slotState?.url && (
            <div className="-mx-2 sm:-mx-4 mb-3">
              <GoldenMicStage
                variant="compact"
                onClick={handleOpenRecorder}
                ariaLabel={`Record ${roleLabel}`}
                dragActive={dragActive}
                testId={`${inputId}-mic-stage`}
                buttonTestId={`${inputId}-mic-circle-btn`}
              />
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={handleOpenRecorder}
              data-testid={`${inputId}-record-btn`}
              className="btn-primary w-full min-h-[48px] text-[15px]"
            >
              <Mic className="h-4 w-4" />
              <span>{recordButtonLabel || 'Record audio'}</span>
            </button>

            <button
              type="button"
              onClick={() => document.getElementById(inputId)?.click()}
              data-testid={`${inputId}-upload-btn`}
              style={{ borderColor: 'var(--vg-ink-accent)' }}
              className="btn-secondary w-full min-h-[48px] text-[15px]"
            >
              <Upload className="h-4 w-4" />
              <span>Upload audio</span>
            </button>
          </div>

          <p className="mt-3 text-center text-xs text-[var(--vg-sub)]">
            {uploadPrompt || 'or drop an audio file here'} &middot; WAV, WebM, MP3, OGG, M4A, FLAC &middot; Max {uploadLimit.limitLabel} (0.5s&ndash;120s)
          </p>

          <input
            id={inputId}
            type="file"
            accept={SUPPORTED_AUDIO_ACCEPT}
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) {
                setMaxDurationNotice(false);
                onSelectFile(file);
              }
              e.target.value = '';
            }}
          />
        </div>

        {/* Completed Audio / Recording Preview, Seek Bar, Quality & Re-record */}
        {slotState?.url && (
          <div className="mt-4 p-4 rounded-xl bg-white/[0.04] border border-white/10 space-y-3">
            <audio
              src={slotState.url}
              preload="auto"
              ref={audio.setAudioElement}
              className="hidden"
              onLoadedMetadata={(e) => {
                const dur = e.currentTarget.duration;
                if (Number.isFinite(dur) && dur > 0) {
                  onDurationResolved?.(dur * 1000);
                }
              }}
            />

            {maxDurationNotice && (
              <div className="p-2.5 rounded-lg bg-amber-500/15 border border-amber-400/35 text-xs text-amber-200 flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 flex-shrink-0" />
                <span>Maximum recording duration (02:00) reached. Recording finalized for preview.</span>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <motion.button
                type="button"
                whileTap={{ scale: 0.92 }}
                onClick={() => (audio.isPlaying ? audio.pause() : audio.play())}
                aria-label={audio.isPlaying ? `Pause ${roleLabel}` : `Play ${roleLabel}`}
                data-testid={`${inputId}-play-btn`}
                style={{ backgroundColor: 'var(--vg-a)', color: '#111111' }}
                className="h-11 w-11 rounded-full hover:brightness-95 flex items-center justify-center transition flex-shrink-0"
              >
                {audio.isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
              </motion.button>

              <div className="flex-1 min-w-[140px]">
                <div className="text-sm text-white font-medium truncate">{slotState.name}</div>
                <div className="text-xs text-white/65 flex flex-wrap gap-x-2">
                  <span>{formatBadge}</span>
                  <span>&middot;</span>
                  <span>
                    {formatDuration(currentSec * 1000)} /{' '}
                    {slotState.durationMs ? formatDuration(slotState.durationMs) : formatDuration(totalSec * 1000)}
                  </span>
                  {slotState.size ? (
                    <>
                      <span>&middot;</span>
                      <span>{formatFileSize(slotState.size)}</span>
                    </>
                  ) : null}
                  {previewMeta?.sampleRate ? (
                    <>
                      <span>&middot;</span>
                      <span>{previewMeta.sampleRate} Hz</span>
                    </>
                  ) : null}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 flex-shrink-0 ml-auto">
                <button
                  type="button"
                  onClick={handleOpenRecorder}
                  title={`Re-record ${roleLabel}`}
                  aria-label={`Re-record ${roleLabel}`}
                  data-testid={`${inputId}-rerecord-btn`}
                  className="min-h-[38px] px-3 py-1.5 rounded-lg text-xs bg-brand-500/20 hover:bg-brand-500/30 border border-brand-400/35 text-white flex items-center gap-1 transition"
                >
                  <Mic className="h-3.5 w-3.5" /> Re-record
                </button>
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

            {/* Interactive Seek Bar */}
            <div className="flex items-center gap-3 px-1">
              <span className="text-[11px] font-mono text-white/65 tabular-nums w-10">
                {formatDuration(currentSec * 1000)}
              </span>
              <input
                type="range"
                min={0}
                max={Math.max(0.1, totalSec || 0.1)}
                step={0.05}
                value={currentSec}
                onChange={(e) => audio.seek(parseFloat(e.target.value) || 0)}
                aria-label={`Seek ${roleLabel}`}
                className="flex-1 h-1.5 rounded-lg accent-brand-500 cursor-pointer bg-white/15"
              />
              <span className="text-[11px] font-mono text-white/65 tabular-nums w-10 text-right">
                {formatDuration(totalSec * 1000)}
              </span>
            </div>

            {/* Waveform Preview */}
            <div className="h-16 rounded-lg bg-black/40 border border-white/5 px-2 py-1 overflow-hidden">
              <WaveformVisualizer waveform={activeWaveform} className="h-full" />
            </div>

            {/* Client-Side Audio Quality Indicator */}
            {previewMeta?.quality && (
              <div
                data-testid={`${inputId}-quality-indicator`}
                className={`p-2.5 rounded-lg border text-xs flex items-start gap-2 ${
                  previewMeta.quality.level === 'poor'
                    ? 'bg-red-500/15 border-red-400/35 text-red-200'
                    : previewMeta.quality.level === 'fair'
                    ? 'bg-amber-500/15 border-amber-400/35 text-amber-200'
                    : 'bg-brand-500/15 border-brand-400/30 text-white'
                }`}
              >
                {previewMeta.quality.level === 'good' ? (
                  <CheckCircle2 className="h-4 w-4 text-brand-300 flex-shrink-0 mt-0.5" />
                ) : previewMeta.quality.level === 'poor' ? (
                  <AlertTriangle className="h-4 w-4 text-red-300 flex-shrink-0 mt-0.5" />
                ) : (
                  <Activity className="h-4 w-4 text-amber-300 flex-shrink-0 mt-0.5" />
                )}
                <div>
                  <span className="font-semibold">{previewMeta.quality.label}: </span>
                  <span className="text-white/80">{previewMeta.quality.hint}</span>
                </div>
              </div>
            )}

            {/* Explicit Analyze Trigger (never auto-runs without user action) */}
            {onAnalyze && (
              <button
                type="button"
                onClick={onAnalyze}
                disabled={analyzing}
                className="btn-primary w-full py-2.5 text-sm"
              >
                <Shield className="h-4 w-4" />
                {analyzing ? 'Analyzing Voice...' : analyzeLabel}
              </button>
            )}
          </div>
        )}
      </motion.div>

      <MicrophoneRecorderModal
        isOpen={recorderOpen}
        onClose={() => setRecorderOpen(false)}
        onRecorded={handleModalRecorded}
        roleLabel={roleLabel}
      />
    </>
  );
}
