import { useEffect, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { Square, X, AlertTriangle, RefreshCw } from 'lucide-react';
import { useMicrophoneRecorder, MAX_RECORDING_DURATION_SEC } from '../hooks/useRecorder';
import BrandMark from './BrandMark';
import GoldenMicStage from './GoldenMicStage';

function formatTimerMMSS(elapsedMs) {
  const totalSec = Math.max(0, Math.floor((elapsedMs || 0) / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * Fullscreen recording portal overlay reusing the golden-wave GoldenMicStage.
 *
 * Rendered via `createPortal(..., document.body)` at `z-[9999]` so it escapes
 * every page stacking context and cleanly blurs & dims the entire website
 * including the fixed Navbar.
 */
export default function MicrophoneRecorderModal({
  isOpen,
  onClose,
  onRecorded,
  roleLabel = 'Voice Recording',
  maxDurationSec = MAX_RECORDING_DURATION_SEC,
}) {
  const [errorBanner, setErrorBanner] = useState('');
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [liveQualityHint, setLiveQualityHint] = useState('Listening for speech input...');
  const [liveInputLevel, setLiveInputLevel] = useState(0);

  const handleRecordingDone = useCallback(
    (file, durationMs, meta = {}) => {
      setConfirmDiscard(false);
      onRecorded?.(file, durationMs, meta);
      onClose?.();
    },
    [onRecorded, onClose]
  );

  const handleRecordingCancelled = useCallback(() => {
    setConfirmDiscard(false);
    onClose?.();
  }, [onClose]);

  const {
    isRecording,
    isStarting,
    elapsedMs,
    reachedMaxDuration,
    analyserNode,
    permissionState,
    permissionMessage,
    refreshPermissionState,
    startRecording,
    stopRecording,
    cancelRecording,
  } = useMicrophoneRecorder({
    onRecorded: handleRecordingDone,
    onCancelled: handleRecordingCancelled,
    onError: (msg) => setErrorBanner(msg || 'Microphone error.'),
    maxDurationSec,
  });

  // Start recording cleanly once per modal open; lock page scroll while open
  useEffect(() => {
    if (!isOpen) return undefined;
    setErrorBanner('');
    setConfirmDiscard(false);
    setLiveQualityHint('Listening for speech input...');
    setLiveInputLevel(0);

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    let cancelled = false;
    (async () => {
      await refreshPermissionState();
      if (!cancelled) {
        await startRecording();
      }
    })();

    return () => {
      cancelled = true;
      document.body.style.overflow = prevOverflow;
    };
    // Trigger once per open/close transition
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  // Real-time level % and quality feedback sampled smoothly from the shared AnalyserNode
  useEffect(() => {
    if (!isOpen || !isRecording || !analyserNode) {
      if (!isRecording && isStarting) {
        setLiveQualityHint('Requesting microphone access...');
      } else if (!isRecording) {
        setLiveInputLevel(0);
      }
      return undefined;
    }

    const buf = new Uint8Array(analyserNode.frequencyBinCount);
    const id = window.setInterval(() => {
      analyserNode.getByteTimeDomainData(buf);
      let sq = 0;
      let peak = 0;
      for (let i = 0; i < buf.length; i += 1) {
        const c = (buf[i] - 128) / 128;
        const a = Math.abs(c);
        if (a > peak) peak = a;
        sq += c * c;
      }
      const rms = Math.sqrt(sq / Math.max(1, buf.length));
      setLiveInputLevel(Math.min(100, Math.round(rms * 320)));
      if (peak >= 0.97) {
        setLiveQualityHint('High input — slight clipping possible.');
      } else if (rms < 0.005) {
        setLiveQualityHint('Quiet signal — speak closer to the mic.');
      } else {
        setLiveQualityHint('Clear input detected.');
      }
    }, 180);

    return () => window.clearInterval(id);
  }, [isOpen, isRecording, isStarting, analyserNode]);

  const requestCloseOrCancel = useCallback(() => {
    if (isRecording && elapsedMs > 1000) {
      setConfirmDiscard(true);
      return;
    }
    cancelRecording();
  }, [isRecording, elapsedMs, cancelRecording]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (confirmDiscard) {
          setConfirmDiscard(false);
        } else {
          requestCloseOrCancel();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, confirmDiscard, requestCloseOrCancel]);

  const timerText = formatTimerMMSS(elapsedMs);
  const maxText = formatTimerMMSS(maxDurationSec * 1000);
  const statusLabel = reachedMaxDuration
    ? 'Maximum duration reached'
    : errorBanner
    ? 'Recording unavailable'
    : isRecording
    ? 'Recording in progress'
    : 'Preparing microphone...';

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.22 }}
          role="dialog"
          aria-modal="true"
          aria-label={`VoiceGuard Microphone Recorder - ${roleLabel}`}
          data-testid="microphone-recorder-overlay"
          className="vg-rec-overlay-bg fixed inset-0 z-[9999] flex flex-col justify-between backdrop-blur-2xl overflow-y-auto"
        >
          {/* Full-width Top Header */}
          <div className="w-full px-5 sm:px-8 py-5 flex items-center justify-between flex-shrink-0">
            <div className="flex items-center gap-2.5">
              <BrandMark className="h-7 w-7" />
              <span className="font-logo text-sm font-bold tracking-[0.14em] text-[var(--vg-fg)]">
                VOICEGUARD
              </span>
              {roleLabel && (
                <span className="hidden sm:inline-block text-xs text-[var(--vg-muted)] border-l border-[var(--vg-line)] pl-2.5">
                  {roleLabel}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={requestCloseOrCancel}
              data-testid="mic-modal-close-btn"
              aria-label="Close recording overlay"
              className="h-10 w-10 rounded-full border border-[var(--vg-line-soft)] text-[var(--vg-sub)] hover:text-[var(--vg-fg)] hover:bg-[var(--vg-subtle-bg)] flex items-center justify-center transition"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          {/* Centered Full-Bleed Recording Stage */}
          <div className="w-full flex flex-col items-center justify-center flex-1 py-4 gap-3 sm:gap-4">
            {/* Recording Status Pill */}
            <div
              data-testid="mic-recording-status"
              className="inline-flex items-center gap-2.5 text-sm sm:text-base font-medium text-[var(--vg-fg)] px-4"
            >
              <span
                className={`h-2.5 w-2.5 rounded-full flex-shrink-0 ${
                  errorBanner
                    ? 'bg-red-500'
                    : isRecording
                    ? 'bg-red-500 animate-pulse'
                    : 'bg-[var(--vg-ink-accent)]'
                }`}
              />
              <span>{statusLabel}</span>
            </div>

            {/* Edge-to-edge Golden Wave Microphone Visualization */}
            <GoldenMicStage
              variant="recording"
              analyserNode={analyserNode}
              isRecording={isRecording}
              testId="mic-recording-stage"
              buttonTestId="mic-center-button"
            />

            {/* Large MM:SS Timer directly below the microphone */}
            <div
              data-testid="mic-recording-timer"
              className="font-display text-5xl sm:text-6xl font-bold tracking-tight text-[var(--vg-fg)] tabular-nums leading-none -mt-1"
            >
              {timerText}
            </div>

            {/* Live Quality & Level Hint */}
            <div className="px-4 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs text-[var(--vg-sub)] text-center">
              <span>{liveQualityHint}</span>
              <span className="font-mono text-[var(--vg-ink-accent)]">
                {liveInputLevel}% · max {maxText}
              </span>
            </div>

            {/* Error Banner */}
            {errorBanner && (
              <div
                role="alert"
                data-testid="mic-error-banner"
                className="w-[calc(100%-2rem)] max-w-md mt-1 p-3.5 rounded-xl bg-red-500/15 border border-red-400/40 text-xs sm:text-sm text-[var(--vg-fg)] flex flex-wrap items-start justify-between gap-3"
              >
                <div className="flex items-start gap-2 flex-1 min-w-0">
                  <AlertTriangle className="h-4 w-4 text-red-400 flex-shrink-0 mt-0.5" />
                  <span className="break-words">{errorBanner}</span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setErrorBanner('');
                    startRecording();
                  }}
                  className="btn-secondary py-1.5 px-3 min-h-[34px] text-xs"
                >
                  <RefreshCw className="h-3.5 w-3.5" /> Retry
                </button>
              </div>
            )}

            {/* Discard Guard */}
            {confirmDiscard && (
              <div
                role="alertdialog"
                aria-label="Confirm discard recording"
                className="w-[calc(100%-2rem)] max-w-md mt-1 p-3.5 rounded-xl border border-amber-400/45 bg-amber-500/15 text-xs sm:text-sm text-[var(--vg-fg)] flex flex-wrap items-center justify-between gap-3"
              >
                <span>Discard your {timerText} recording?</span>
                <div className="flex items-center gap-2 ml-auto">
                  <button
                    type="button"
                    onClick={() => setConfirmDiscard(false)}
                    className="btn-secondary py-1.5 px-3 min-h-[34px] text-xs"
                  >
                    Keep
                  </button>
                  <button
                    type="button"
                    onClick={cancelRecording}
                    data-testid="mic-confirm-discard-btn"
                    className="py-1.5 px-3 min-h-[34px] rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold"
                  >
                    Discard
                  </button>
                </div>
              </div>
            )}

            {/* Action Buttons: Prominent Stop Recording + Cancel */}
            <div className="w-[calc(100%-2rem)] max-w-md mt-3 flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-3">
              <button
                type="button"
                onClick={stopRecording}
                disabled={!isRecording}
                data-testid="mic-stop-btn"
                className="btn-primary flex-1 min-h-[50px] text-[15px]"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                <span>Stop Recording</span>
              </button>
              <button
                type="button"
                onClick={requestCloseOrCancel}
                data-testid="mic-cancel-btn"
                className="btn-secondary sm:min-w-[130px] min-h-[50px] text-[15px]"
              >
                <X className="h-4 w-4" />
                <span>Cancel</span>
              </button>
            </div>
          </div>

          {/* Accurate Bottom Microphone Permission Status */}
          <div className="w-full px-5 pb-6 pt-3 text-center flex-shrink-0">
            <p
              data-testid="mic-permission-status"
              data-permission-state={permissionState}
              className="text-xs text-[var(--vg-muted)]"
            >
              {permissionMessage}
            </p>
          </div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}
