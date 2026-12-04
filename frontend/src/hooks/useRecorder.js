import { useState, useRef, useCallback, useEffect } from 'react';
import { getPreferredRecorderOptions } from '../services/detectionApi';

export const MAX_RECORDING_DURATION_SEC = 120; // Matches backend MAX_DURATION_SEC

function classifyMicError(err) {
  const name = err?.name || '';
  const msg = (err?.message || '').toLowerCase();
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || msg.includes('denied') || msg.includes('permission')) {
    return {
      state: 'denied',
      message: 'Microphone permission denied.',
      detail: 'Microphone access was denied. Allow microphone access in your browser site settings and try again.',
    };
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'NotReadableError') {
    return {
      state: 'unavailable',
      message: 'Microphone unavailable.',
      detail: 'No usable microphone device was found or it is currently busy in another application.',
    };
  }
  return {
    state: 'unavailable',
    message: 'Microphone unavailable.',
    detail: 'Unable to start microphone recording. Check browser permissions and device availability.',
  };
}

/**
 * Reusable browser microphone recorder producing a real audio File, drift-free
 * elapsed timing, live Web Audio API AnalyserNode, and accurate permission state.
 */
export function useMicrophoneRecorder({
  onRecorded,
  onCancelled,
  onError,
  maxDurationSec = MAX_RECORDING_DURATION_SEC,
} = {}) {
  const [isRecording, setIsRecording] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [reachedMaxDuration, setReachedMaxDuration] = useState(false);
  const [analyserNode, setAnalyserNode] = useState(null);
  const [permissionState, setPermissionState] = useState('prompt'); // 'prompt' | 'granted' | 'denied' | 'unavailable'
  const [permissionMessage, setPermissionMessage] = useState('Microphone permission required.');

  const mediaRecorderRef = useRef(null);
  const streamRef = useRef(null);
  const audioCtxRef = useRef(null);
  const sourceRef = useRef(null);
  const timerRef = useRef(null);
  const chunksRef = useRef([]);
  const startedPerfRef = useRef(0);
  const discardRef = useRef(false);
  const maxReachedRef = useRef(false);

  const cleanupAudioPipeline = useCallback(() => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (sourceRef.current) {
      try {
        sourceRef.current.disconnect();
      } catch {
        // Ignore disconnect errors
      }
      sourceRef.current = null;
    }
    if (audioCtxRef.current) {
      const ctx = audioCtxRef.current;
      audioCtxRef.current = null;
      if (ctx.state !== 'closed' && typeof ctx.close === 'function') {
        ctx.close().catch(() => {});
      }
    }
    setAnalyserNode(null);
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors
        }
      });
      streamRef.current = null;
    }
  }, []);

  // Query real browser permission state when supported (without falsifying grant)
  const refreshPermissionState = useCallback(async () => {
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      setPermissionState('unavailable');
      setPermissionMessage('Microphone unavailable.');
      return 'unavailable';
    }

    if (navigator.permissions?.query) {
      try {
        const status = await navigator.permissions.query({ name: 'microphone' });
        if (status.state === 'granted') {
          setPermissionState('granted');
          setPermissionMessage('Microphone permission granted.');
          return 'granted';
        }
        if (status.state === 'denied') {
          setPermissionState('denied');
          setPermissionMessage('Microphone permission denied.');
          return 'denied';
        }
        setPermissionState('prompt');
        setPermissionMessage('Microphone permission required.');
        return 'prompt';
      } catch {
        // Firefox/Safari may reject query('microphone'); leave as prompt until getUserMedia resolves
      }
    }
    setPermissionState('prompt');
    setPermissionMessage('Microphone permission required.');
    return 'prompt';
  }, []);

  useEffect(() => {
    return () => {
      discardRef.current = true;
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // Ignore stop errors during unmount
        }
      }
      cleanupAudioPipeline();
    };
  }, [cleanupAudioPipeline]);

  const stopRecording = useCallback(() => {
    discardRef.current = false;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        cleanupAudioPipeline();
        setIsRecording(false);
      }
    } else {
      cleanupAudioPipeline();
      setIsRecording(false);
    }
  }, [cleanupAudioPipeline]);

  const cancelRecording = useCallback(() => {
    discardRef.current = true;
    chunksRef.current = [];
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        cleanupAudioPipeline();
        setIsRecording(false);
        setElapsedMs(0);
        onCancelled?.();
      }
    } else {
      cleanupAudioPipeline();
      setIsRecording(false);
      setElapsedMs(0);
      onCancelled?.();
    }
  }, [cleanupAudioPipeline, onCancelled]);

  const startRecording = useCallback(async () => {
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      setPermissionState('unavailable');
      setPermissionMessage('Microphone unavailable.');
      onError?.('Microphone recording is not supported in this browser.');
      return false;
    }

    cleanupAudioPipeline();
    discardRef.current = false;
    maxReachedRef.current = false;
    setReachedMaxDuration(false);
    setElapsedMs(0);
    setIsStarting(true);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      setPermissionState('granted');
      setPermissionMessage('Microphone permission granted.');

      // Connect read-only Web Audio API AnalyserNode for live ring/waveform reactivity
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        try {
          const ctx = new AudioCtx();
          if (ctx.state === 'suspended') {
            await ctx.resume().catch(() => {});
          }
          const source = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 256;
          analyser.smoothingTimeConstant = 0.72;
          source.connect(analyser);
          audioCtxRef.current = ctx;
          sourceRef.current = source;
          setAnalyserNode(analyser);
        } catch {
          setAnalyserNode(null);
        }
      }

      const options = getPreferredRecorderOptions();
      const recorder = options?.mimeType
        ? new MediaRecorder(stream, options)
        : new MediaRecorder(stream);
      chunksRef.current = [];
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0 && !discardRef.current) {
          chunksRef.current.push(event.data);
        }
      };

      recorder.onerror = () => {
        cleanupAudioPipeline();
        setIsRecording(false);
        setIsStarting(false);
        onError?.('Recording error occurred. Please check microphone permissions.');
      };

      recorder.onstop = () => {
        const wasDiscarded = discardRef.current;
        const wasMaxLimit = maxReachedRef.current;
        const totalElapsed = Math.max(0, performance.now() - startedPerfRef.current);

        if (wasDiscarded) {
          chunksRef.current = [];
          cleanupAudioPipeline();
          setIsRecording(false);
          setElapsedMs(0);
          onCancelled?.();
          return;
        }

        const mimeType = recorder.mimeType || options?.mimeType || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type: mimeType });
        chunksRef.current = [];
        const ext = mimeType.includes('mp4')
          ? 'm4a'
          : mimeType.includes('ogg')
          ? 'ogg'
          : mimeType.includes('wav')
          ? 'wav'
          : 'webm';
        const fileName = `recording_${Date.now()}.${ext}`;
        const recordedFile = new File([blob], fileName, { type: mimeType });
        const boundedDurationMs = Math.min(totalElapsed, maxDurationSec * 1000);

        cleanupAudioPipeline();
        setIsRecording(false);
        setElapsedMs(boundedDurationMs);
        onRecorded?.(recordedFile, boundedDurationMs, {
          reachedMaxDuration: wasMaxLimit,
        });
      };

      startedPerfRef.current = performance.now();
      recorder.start(200);
      setIsRecording(true);
      setIsStarting(false);

      const maxMs = Math.max(1, maxDurationSec) * 1000;
      timerRef.current = window.setInterval(() => {
        const nowElapsed = Math.max(0, performance.now() - startedPerfRef.current);
        if (nowElapsed >= maxMs) {
          maxReachedRef.current = true;
          setReachedMaxDuration(true);
          setElapsedMs(maxMs);
          if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
            try {
              mediaRecorderRef.current.stop();
            } catch {
              cleanupAudioPipeline();
              setIsRecording(false);
            }
          }
        } else {
          setElapsedMs(nowElapsed);
        }
      }, 100);

      return true;
    } catch (err) {
      cleanupAudioPipeline();
      setIsRecording(false);
      setIsStarting(false);
      const classified = classifyMicError(err);
      setPermissionState(classified.state);
      setPermissionMessage(classified.message);
      onError?.(classified.detail);
      return false;
    }
  }, [cleanupAudioPipeline, maxDurationSec, onCancelled, onError, onRecorded]);

  return {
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
  };
}
