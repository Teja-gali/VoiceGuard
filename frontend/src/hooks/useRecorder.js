import { useState, useRef, useCallback, useEffect } from 'react';
import { getPreferredRecorderOptions } from '../services/detectionApi';

/**
 * Reusable browser microphone recorder producing a real WebM/Opus File and elapsed duration.
 */
export function useMicrophoneRecorder({ onRecorded, onError }) {
  const [isRecording, setIsRecording] = useState(false);
  const mediaRecorderRef = useRef(null);
  const streamRef = useRef(null);
  const chunksRef = useRef([]);
  const startedAtRef = useRef(0);

  const stopTracks = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // Ignore stop errors during unmount
        }
      }
      stopTracks();
    };
  }, [stopTracks]);

  const startRecording = useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      onError?.('Microphone recording is not supported in this browser.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const options = getPreferredRecorderOptions();
      const recorder = new MediaRecorder(stream, options);
      chunksRef.current = [];
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          chunksRef.current.push(event.data);
        }
      };

      recorder.onerror = () => {
        stopTracks();
        setIsRecording(false);
        onError?.('Recording error occurred. Please check microphone permissions.');
      };

      recorder.onstop = () => {
        const mimeType = recorder.mimeType || options.mimeType || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type: mimeType });
        const ext = mimeType.includes('mp4')
          ? 'm4a'
          : mimeType.includes('ogg')
          ? 'ogg'
          : 'webm';
        const fileName = `recording_${Date.now()}.${ext}`;
        const recordedFile = new File([blob], fileName, { type: mimeType });
        const elapsedMs = Math.max(0, Date.now() - startedAtRef.current);

        stopTracks();
        setIsRecording(false);
        onRecorded?.(recordedFile, elapsedMs);
      };

      startedAtRef.current = Date.now();
      recorder.start();
      setIsRecording(true);
    } catch {
      stopTracks();
      setIsRecording(false);
      onError?.('Microphone access denied or unavailable. Please check permissions.');
    }
  }, [onError, onRecorded, stopTracks]);

  const stopRecording = useCallback(() => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    } else {
      stopTracks();
      setIsRecording(false);
    }
  }, [stopTracks]);

  return { isRecording, startRecording, stopRecording };
}
