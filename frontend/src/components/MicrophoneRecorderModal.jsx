import { useEffect, useRef, useState, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Mic, Square, X, AlertTriangle, RefreshCw } from 'lucide-react';
import { useMicrophoneRecorder, MAX_RECORDING_DURATION_SEC } from '../hooks/useRecorder';

function formatTimerMMSS(elapsedMs) {
  const totalSec = Math.max(0, Math.floor((elapsedMs || 0) / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * Exact immersive microphone recording overlay (Section 6).
 *
 * - Blurred dark overlay + near-black #090909 centered card
 * - Top left VOICEGUARD branding + top right X button
 * - "Recording in progress" status with #FB923C indicator
 * - Center #B94D10 circle + white Mic + radial orange glow + 4 irregular #FB923C rings
 * - Large white MM:SS timer directly under microphone
 * - Live orange horizontal waveform driven strictly by Web Audio AnalyserNode
 * - Side-by-side Cancel (border/transparent) & Stop Recording (orange/square)
 * - Accurate bottom microphone permission message & Escape discard guard
 */
export default function MicrophoneRecorderModal({
  isOpen,
  onClose,
  onRecorded,
  roleLabel = 'Voice Recording',
  maxDurationSec = MAX_RECORDING_DURATION_SEC,
}) {
  const ringsCanvasRef = useRef(null);
  const waveCanvasRef = useRef(null);
  const rafRef = useRef(null);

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

  // Start capturing immediately on modal open cleanly without claiming false permissions
  useEffect(() => {
    if (!isOpen) return undefined;
    setErrorBanner('');
    setConfirmDiscard(false);
    setLiveQualityHint('Listening for speech input...');
    setLiveInputLevel(0);

    let cancelled = false;
    (async () => {
      await refreshPermissionState();
      if (!cancelled) {
        await startRecording();
      }
    })();

    return () => {
      cancelled = true;
    };
    // Only trigger when modal transitions open/closed
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  // Safe Escape key handling with confirmation when recording > 1 second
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

  // Real Web Audio AnalyserNode rAF render loop for BOTH 4 irregular rings AND horizontal waveform
  useEffect(() => {
    if (!isOpen) {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      return undefined;
    }

    const binCount = analyserNode ? analyserNode.frequencyBinCount : 128;
    const timeData = new Uint8Array(binCount);
    const freqData = new Uint8Array(binCount);
    let smoothedRms = 0;
    let phase = 0;
    let lastQualityTick = 0;

    const renderFrame = (ts) => {
      let rms = 0;
      let peak = 0;

      if (analyserNode && isRecording) {
        analyserNode.getByteTimeDomainData(timeData);
        analyserNode.getByteFrequencyData(freqData);
        let sq = 0;
        for (let i = 0; i < timeData.length; i += 1) {
          const centered = (timeData[i] - 128) / 128;
          const abs = Math.abs(centered);
          if (abs > peak) peak = abs;
          sq += centered * centered;
        }
        rms = Math.sqrt(sq / Math.max(1, timeData.length));
      } else {
        timeData.fill(128);
        freqData.fill(0);
      }

      const alpha = rms > smoothedRms ? 0.35 : 0.14;
      smoothedRms += (rms - smoothedRms) * alpha;
      phase += 0.025 + smoothedRms * 0.08;

      if (ts - lastQualityTick > 220) {
        lastQualityTick = ts;
        const pct = Math.min(100, Math.round(smoothedRms * 320));
        setLiveInputLevel(pct);
        if (!isRecording) {
          setLiveQualityHint(isStarting ? 'Requesting microphone access...' : 'Recorder idle.');
        } else if (peak >= 0.97) {
          setLiveQualityHint('Audio level high — slight clipping possible, move mic slightly back.');
        } else if (smoothedRms < 0.005) {
          setLiveQualityHint('Low / silent signal — speak closer to the microphone.');
        } else {
          setLiveQualityHint('Clear microphone input level detected.');
        }
      }

      // 1. Draw 4 irregular concentric wave rings (#FB923C) around center mic
      const ringCanvas = ringsCanvasRef.current;
      if (ringCanvas) {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const cssW = ringCanvas.clientWidth || 240;
        const cssH = ringCanvas.clientHeight || 240;
        if (ringCanvas.width !== Math.floor(cssW * dpr) || ringCanvas.height !== Math.floor(cssH * dpr)) {
          ringCanvas.width = Math.floor(cssW * dpr);
          ringCanvas.height = Math.floor(cssH * dpr);
        }
        const ctx = ringCanvas.getContext('2d');
        if (ctx) {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.clearRect(0, 0, cssW, cssH);

          const cx = cssW / 2;
          const cy = cssH / 2;
          const energyScale = Math.min(1.6, smoothedRms * 4.8);
          const ringRadii = [54, 70, 86, 102];
          const ringAlphas = [0.78, 0.58, 0.40, 0.25];
          const ringWidths = [2.2, 1.8, 1.5, 1.2];

          ringRadii.forEach((baseR, rIdx) => {
            const steps = 72;
            ctx.beginPath();
            for (let s = 0; s <= steps; s += 1) {
              const theta = (s / steps) * Math.PI * 2;
              const binIdx = Math.floor(((s % steps) / steps) * Math.min(binCount - 1, 64));
              const freqBoost = analyserNode && isRecording ? (freqData[binIdx] || 0) / 255 : 0;
              // Deterministic multi-harmonic organic irregularity + live AnalyserNode response (no random)
              const idleDeform =
                Math.sin(theta * (3 + rIdx) + phase * (1 + rIdx * 0.25) + rIdx) * 1.8 +
                Math.cos(theta * (2 + rIdx) - phase * 0.8 + rIdx * 1.3) * 1.4;
              const voiceDeform =
                (Math.sin(theta * (4 + rIdx) + phase * 1.4) * 5.5 + freqBoost * 10.5) *
                (0.25 + energyScale);
              const radius = baseR + energyScale * (8 + rIdx * 4.5) + idleDeform + voiceDeform;
              const px = cx + Math.cos(theta) * radius;
              const py = cy + Math.sin(theta) * radius;
              if (s === 0) ctx.moveTo(px, py);
              else ctx.lineTo(px, py);
            }
            ctx.closePath();
            ctx.strokeStyle = `rgba(251, 146, 60, ${Math.min(0.95, ringAlphas[rIdx] + energyScale * 0.14)})`;
            ctx.lineWidth = ringWidths[rIdx];
            ctx.stroke();
          });
        }
      }

      // 2. Draw horizontal orange waveform below timer
      const waveCanvas = waveCanvasRef.current;
      if (waveCanvas) {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const cssW = waveCanvas.clientWidth || 360;
        const cssH = waveCanvas.clientHeight || 56;
        if (waveCanvas.width !== Math.floor(cssW * dpr) || waveCanvas.height !== Math.floor(cssH * dpr)) {
          waveCanvas.width = Math.floor(cssW * dpr);
          waveCanvas.height = Math.floor(cssH * dpr);
        }
        const ctx = waveCanvas.getContext('2d');
        if (ctx) {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.clearRect(0, 0, cssW, cssH);

          const midY = cssH / 2;
          // Baseline
          ctx.strokeStyle = 'rgba(251, 146, 60, 0.22)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(0, midY);
          ctx.lineTo(cssW, midY);
          ctx.stroke();

          // Live AnalyserNode waveform bars in #FB923C -> #F97316
          const bars = 48;
          const stepW = cssW / bars;
          const stepSample = Math.max(1, Math.floor(timeData.length / bars));

          for (let b = 0; b < bars; b += 1) {
            const sample = (timeData[b * stepSample] - 128) / 128;
            const amp = Math.abs(sample);
            const idleRipple = Math.abs(Math.sin(phase * 0.9 + b * 0.35)) * 0.08;
            const barH = Math.max(3, Math.min(1, amp * 1.9 + idleRipple) * (cssH - 10));
            const x = b * stepW + stepW * 0.18;
            const y = midY - barH / 2;
            ctx.fillStyle = amp > 0.12 ? '#FB923C' : 'rgba(251, 146, 60, 0.65)';
            ctx.fillRect(x, y, Math.max(2, stepW * 0.62), barH);
          }
        }
      }

      rafRef.current = window.requestAnimationFrame(renderFrame);
    };

    rafRef.current = window.requestAnimationFrame(renderFrame);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [isOpen, analyserNode, isRecording, isStarting]);

  const timerText = formatTimerMMSS(elapsedMs);
  const maxText = formatTimerMMSS(maxDurationSec * 1000);
  const statusLabel = reachedMaxDuration
    ? 'Maximum recording limit reached'
    : errorBanner
    ? 'Recording unavailable'
    : isRecording
    ? 'Recording in progress'
    : 'Preparing microphone...';

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          role="dialog"
          aria-modal="true"
          aria-label={`VoiceGuard Microphone Recorder - ${roleLabel}`}
          data-testid="microphone-recorder-overlay"
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 backdrop-blur-md p-4"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 12 }}
            transition={{ duration: 0.2 }}
            style={{ backgroundColor: '#090909' }}
            className="w-full max-w-md sm:max-w-lg rounded-3xl border border-white/10 shadow-[0_24px_80px_rgba(0,0,0,0.85)] p-5 sm:p-7 flex flex-col items-center text-white relative"
          >
            {/* Top Header Row: VOICEGUARD (left) + Close Icon (right) */}
            <div className="w-full flex items-center justify-between mb-3">
              <span className="font-logo text-sm sm:text-base font-bold tracking-[0.18em] text-white">
                VOICEGUARD
              </span>
              <button
                type="button"
                onClick={requestCloseOrCancel}
                data-testid="mic-modal-close-btn"
                aria-label="Close recording overlay"
                className="h-9 w-9 rounded-full border border-white/15 text-white/80 hover:text-white hover:bg-white/[0.08] flex items-center justify-center transition"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Status Indicator Row */}
            <div
              data-testid="mic-recording-status"
              className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/[0.04] border border-white/10 text-xs text-white/85 mb-4"
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  errorBanner
                    ? 'bg-red-500'
                    : isRecording
                    ? 'bg-[#FB923C] animate-pulse'
                    : 'bg-[#FB923C]/60'
                }`}
              />
              <span>{statusLabel}</span>
            </div>

            {/* Central Microphone with soft radial glow + 4 surrounding AnalyserNode circular wave rings */}
            <div className="relative flex items-center justify-center w-56 h-56 sm:w-60 sm:h-60 my-1">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-4 rounded-full blur-2xl"
                style={{
                  background:
                    'radial-gradient(circle, rgba(249, 115, 22, 0.34) 0%, rgba(185, 77, 16, 0.14) 55%, transparent 78%)',
                }}
              />
              <canvas
                ref={ringsCanvasRef}
                data-testid="mic-circular-waves-canvas"
                className="absolute inset-0 w-full h-full pointer-events-none"
              />
              <div
                data-testid="mic-center-button"
                style={{ backgroundColor: '#B94D10' }}
                className="relative z-10 h-20 w-20 rounded-full flex items-center justify-center shadow-[0_0_28px_rgba(251,146,60,0.45)] border border-[#FB923C]/60"
              >
                <Mic className="h-9 w-9 text-white" />
              </div>
            </div>

            {/* Large White Timer (00:00) directly below microphone */}
            <div
              data-testid="mic-recording-timer"
              className="font-mono text-4xl sm:text-5xl font-bold tracking-wider text-white tabular-nums mt-1"
            >
              {timerText}
            </div>
            <div className="text-[11px] text-white/45 mt-1 mb-3">
              Max duration: {maxText}
            </div>

            {/* Live Horizontal Orange Audio Waveform */}
            <div className="w-full h-14 rounded-xl bg-black/70 border border-white/10 px-3 py-1 mb-3 overflow-hidden">
              <canvas
                ref={waveCanvasRef}
                data-testid="mic-horizontal-wave-canvas"
                className="w-full h-full"
              />
            </div>

            {/* Lightweight Live Signal Quality Readout */}
            <div className="w-full flex items-center justify-between text-[11px] text-white/60 px-1 mb-5 gap-2">
              <span className="truncate">{liveQualityHint}</span>
              <span className="font-mono text-[#FB923C] flex-shrink-0">Level {liveInputLevel}%</span>
            </div>

            {/* Error or Permission Retry Notice */}
            {errorBanner && (
              <div
                role="alert"
                data-testid="mic-error-banner"
                className="w-full mb-4 p-3 rounded-xl bg-red-500/15 border border-red-500/35 text-xs text-red-200 flex items-start justify-between gap-2"
              >
                <div className="flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 flex-shrink-0 mt-0.5" />
                  <span>{errorBanner}</span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setErrorBanner('');
                    startRecording();
                  }}
                  className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-white text-[11px] font-medium flex items-center gap-1 flex-shrink-0"
                >
                  <RefreshCw className="h-3 w-3" /> Retry
                </button>
              </div>
            )}

            {/* Accidental Discard Inline Confirmation */}
            {confirmDiscard && (
              <div
                role="alertdialog"
                aria-label="Confirm discard recording"
                className="w-full mb-4 p-3 rounded-xl bg-amber-500/15 border border-amber-400/35 text-xs text-white flex flex-wrap items-center justify-between gap-2"
              >
                <span>Discard your current {timerText} recording?</span>
                <div className="flex items-center gap-2 ml-auto">
                  <button
                    type="button"
                    onClick={() => setConfirmDiscard(false)}
                    className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white font-medium"
                  >
                    Keep Recording
                  </button>
                  <button
                    type="button"
                    onClick={cancelRecording}
                    data-testid="mic-confirm-discard-btn"
                    className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white font-semibold"
                  >
                    Discard
                  </button>
                </div>
              </div>
            )}

            {/* Side-by-side Controls: Cancel + Stop Recording */}
            <div className="w-full grid grid-cols-2 gap-3 mb-4">
              <button
                type="button"
                onClick={requestCloseOrCancel}
                data-testid="mic-cancel-btn"
                className="min-h-[46px] rounded-xl bg-transparent hover:bg-white/[0.08] border border-white/25 text-white text-sm font-semibold flex items-center justify-center gap-2 transition"
              >
                <X className="h-4 w-4 text-white" />
                <span>Cancel</span>
              </button>

              <button
                type="button"
                onClick={stopRecording}
                disabled={!isRecording}
                data-testid="mic-stop-btn"
                className="min-h-[46px] rounded-xl bg-[#F97316] hover:bg-[#EA580C] disabled:opacity-45 disabled:cursor-not-allowed text-white text-sm font-semibold flex items-center justify-center gap-2 shadow-[0_6px_22px_rgba(249,115,22,0.35)] transition"
              >
                <Square className="h-3.5 w-3.5 fill-white text-white" />
                <span>Stop Recording</span>
              </button>
            </div>

            {/* Bottom Accurate Microphone Permission Status */}
            <div
              data-testid="mic-permission-status"
              data-permission-state={permissionState}
              className="text-xs text-white/55 text-center"
            >
              {permissionMessage}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
