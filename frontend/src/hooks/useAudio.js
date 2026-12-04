/**
 * VOICEGUARD — useAudio hook & Audio-Reactive Visualizer Engine
 *
 * Provides rock-solid audio playback control and an audio-reactive analyser
 * using the Web Audio API. Safely manages MediaElementSourceNode singleton
 * connections to prevent browser InvalidStateError exceptions and drives
 * real-time waveform and frequency spectrogram visualizers.
 */

import { useState, useEffect, useRef, useCallback } from 'react';
import { publishActiveAnalyser, clearActiveAnalyser } from '../utils/audioReactiveBus';

// Cache mapping an HTMLAudioElement -> { audioCtx, source, analyser }
// MediaElementSourceNode can only be created once per element.
const elementAudioMap = new WeakMap();

export const getOrCreateAudioPipeline = (audioEl) => {
  if (!audioEl) return null;
  if (elementAudioMap.has(audioEl)) {
    const pipeline = elementAudioMap.get(audioEl);
    if (pipeline.audioCtx.state === 'suspended') {
      pipeline.audioCtx.resume().catch(() => {});
    }
    return pipeline;
  }

  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) return null;

  try {
    const audioCtx = new AudioContextClass();
    const source = audioCtx.createMediaElementSource(audioEl);
    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.82;
    source.connect(analyser);
    analyser.connect(audioCtx.destination);

    const pipeline = { audioCtx, source, analyser };
    elementAudioMap.set(audioEl, pipeline);
    return pipeline;
  } catch (err) {
    console.warn('Web Audio pipeline initialization info:', err);
    return null;
  }
};

/**
 * Main audio controller hook with built-in reactive visualizer streaming
 */
export const useAudio = (initialSrc = null) => {
  const [isPlaying, setIsPlaying] = useState(false);
  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [volume, setVolume] = useState(1);
  const [spectrum, setSpectrum] = useState(() => new Uint8Array(64));
  const [waveform, setWaveform] = useState(() => new Uint8Array(64).fill(128));
  const [pitchEstimate, setPitchEstimate] = useState(0);

  const audioRef = useRef(null);
  const rafRef = useRef(null);
  const cleanupListenersRef = useRef(null);

  // Setup reactive animation frame loop
  const startVisualizerLoop = useCallback(() => {
    if (!audioRef.current) return;
    const pipeline = getOrCreateAudioPipeline(audioRef.current);
    if (!pipeline) return;

    if (pipeline.audioCtx.state === 'suspended') {
      pipeline.audioCtx.resume().catch(() => {});
    }

    const { analyser } = pipeline;
    publishActiveAnalyser(analyser, audioRef.current);
    const binCount = analyser.frequencyBinCount;
    const freqData = new Uint8Array(binCount);
    const timeData = new Uint8Array(binCount);

    const tick = () => {
      if (!audioRef.current || audioRef.current.paused) {
        // Decay to idle
        setSpectrum((prev) => {
          const decayed = new Uint8Array(prev.length);
          let hasEnergy = false;
          for (let i = 0; i < prev.length; i++) {
            decayed[i] = Math.floor(prev[i] * 0.85);
            if (decayed[i] > 1) hasEnergy = true;
          }
          if (!hasEnergy) return new Uint8Array(64);
          rafRef.current = requestAnimationFrame(tick);
          return decayed;
        });

        setWaveform((prev) => {
          const decayed = new Uint8Array(prev.length);
          for (let i = 0; i < prev.length; i++) {
            const dev = prev[i] - 128;
            decayed[i] = 128 + Math.round(dev * 0.85);
          }
          return decayed;
        });
        return;
      }

      analyser.getByteFrequencyData(freqData);
      analyser.getByteTimeDomainData(timeData);

      const bands = 64;
      const step = binCount / bands;
      const spectrumBands = new Uint8Array(bands);
      const waveBands = new Uint8Array(bands);

      for (let i = 0; i < bands; i++) {
        let sum = 0;
        let waveSum = 0;
        for (let j = 0; j < step; j++) {
          const idx = Math.floor(i * step + j);
          if (idx < binCount) {
            sum += freqData[idx];
            waveSum += timeData[idx];
          }
        }
        spectrumBands[i] = Math.round(sum / step);
        waveBands[i] = Math.round(waveSum / step);
      }

      setSpectrum(spectrumBands);
      setWaveform(waveBands);

      // Dominant frequency estimate
      let maxIdx = 0;
      let maxVal = 0;
      for (let i = 0; i < binCount; i++) {
        if (freqData[i] > maxVal) {
          maxVal = freqData[i];
          maxIdx = i;
        }
      }
      const fftSize = analyser.fftSize || binCount * 2;
      const freq = (maxIdx * (pipeline.audioCtx.sampleRate || 44100)) / fftSize;
      setPitchEstimate(freq);

      rafRef.current = requestAnimationFrame(tick);
    };

    cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(tick);
  }, []);

  const stopVisualizerLoop = useCallback(() => {
    cancelAnimationFrame(rafRef.current);
    clearActiveAnalyser(audioRef.current);
    // Smoothly decay to flat line
    setSpectrum(new Uint8Array(64));
    setWaveform(new Uint8Array(64).fill(128));
    setPitchEstimate(0);
  }, []);

  // Bind element event listeners
  const bindAudioEvents = useCallback((el) => {
    if (!el) return;
    const onLoadedMetadata = () => setDuration(el.duration || 0);
    const onTimeUpdate = () => setCurrentTime(el.currentTime || 0);
    const onPlay = () => {
      setIsPlaying(true);
      startVisualizerLoop();
    };
    const onPause = () => {
      setIsPlaying(false);
      clearActiveAnalyser(el);
    };
    const onEnded = () => {
      setIsPlaying(false);
      setCurrentTime(0);
      clearActiveAnalyser(el);
      stopVisualizerLoop();
    };
    const onVolumeChange = () => setVolume(el.volume);

    el.addEventListener('loadedmetadata', onLoadedMetadata);
    el.addEventListener('timeupdate', onTimeUpdate);
    el.addEventListener('play', onPlay);
    el.addEventListener('pause', onPause);
    el.addEventListener('ended', onEnded);
    el.addEventListener('volumechange', onVolumeChange);

    return () => {
      el.removeEventListener('loadedmetadata', onLoadedMetadata);
      el.removeEventListener('timeupdate', onTimeUpdate);
      el.removeEventListener('play', onPlay);
      el.removeEventListener('pause', onPause);
      el.removeEventListener('ended', onEnded);
      el.removeEventListener('volumechange', onVolumeChange);
    };
  }, [startVisualizerLoop, stopVisualizerLoop]);

  // Handle initialSrc or src updates
  useEffect(() => {
    if (!initialSrc) return;
    if (!audioRef.current) {
      audioRef.current = new Audio(initialSrc);
    } else {
      audioRef.current.src = initialSrc;
    }
    const cleanup = bindAudioEvents(audioRef.current);
    return () => {
      cleanup?.();
      stopVisualizerLoop();
      if (audioRef.current) {
        audioRef.current.pause();
      }
    };
  }, [initialSrc, bindAudioEvents, stopVisualizerLoop]);

  const play = useCallback(() => {
    if (!audioRef.current) return;
    const pipeline = getOrCreateAudioPipeline(audioRef.current);
    if (pipeline && pipeline.audioCtx.state === 'suspended') {
      pipeline.audioCtx.resume().catch(() => {});
    }
    audioRef.current.play().then(() => {
      setIsPlaying(true);
      startVisualizerLoop();
    }).catch(() => {});
  }, [startVisualizerLoop]);

  const pause = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      setIsPlaying(false);
    }
  }, []);

  const seek = useCallback((time) => {
    if (audioRef.current) {
      audioRef.current.currentTime = time;
      setCurrentTime(time);
    }
  }, []);

  const setVol = useCallback((v) => {
    if (audioRef.current) {
      audioRef.current.volume = v;
      setVolume(v);
    }
  }, []);

  const setAudioElement = useCallback((el) => {
    if (!el || audioRef.current === el) return;
    if (cleanupListenersRef.current) {
      cleanupListenersRef.current();
      cleanupListenersRef.current = null;
    }
    if (audioRef.current) {
      audioRef.current.pause();
      clearActiveAnalyser(audioRef.current);
    }
    audioRef.current = el;
    cleanupListenersRef.current = bindAudioEvents(el);
  }, [bindAudioEvents]);

  return {
    isPlaying,
    duration,
    currentTime,
    volume,
    play,
    pause,
    seek,
    setVolume: setVol,
    setAudioElement,
    audioRef,
    spectrum,
    waveform,
    pitchEstimate,
  };
};

/**
 * Secondary hook for connecting external audio elements directly
 */
export const useAudioAnalyzer = (audioElementOrRef) => {
  const isUseAudioObj = Boolean(audioElementOrRef && 'spectrum' in audioElementOrRef && 'waveform' in audioElementOrRef);

  const [internalSpectrum, setInternalSpectrum] = useState(() => new Uint8Array(64));
  const [internalWaveform, setInternalWaveform] = useState(() => new Uint8Array(64).fill(128));
  const [internalPitch, setInternalPitch] = useState(0);

  useEffect(() => {
    if (isUseAudioObj) return;

    const audioEl = audioElementOrRef?.current || audioElementOrRef;
    if (!audioEl || !(audioEl instanceof HTMLMediaElement)) return;

    let animId = null;

    const onPlay = () => {
      const pipeline = getOrCreateAudioPipeline(audioEl);
      if (!pipeline) return;

      const { analyser, audioCtx } = pipeline;
      if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});

      const binCount = analyser.frequencyBinCount;
      const freqData = new Uint8Array(binCount);
      const timeData = new Uint8Array(binCount);

      const loop = () => {
        if (audioEl.paused || audioEl.ended) {
          setInternalSpectrum(new Uint8Array(64));
          setInternalWaveform(new Uint8Array(64).fill(128));
          return;
        }

        analyser.getByteFrequencyData(freqData);
        analyser.getByteTimeDomainData(timeData);

        const bands = 64;
        const step = binCount / bands;
        const spec = new Uint8Array(bands);
        const wave = new Uint8Array(bands);

        for (let i = 0; i < bands; i++) {
          let sum = 0;
          let waveSum = 0;
          for (let j = 0; j < step; j++) {
            const idx = Math.floor(i * step + j);
            if (idx < binCount) {
              sum += freqData[idx];
              waveSum += timeData[idx];
            }
          }
          spec[i] = Math.round(sum / step);
          wave[i] = Math.round(waveSum / step);
        }

        setInternalSpectrum(spec);
        setInternalWaveform(wave);
        animId = requestAnimationFrame(loop);
      };

      cancelAnimationFrame(animId);
      animId = requestAnimationFrame(loop);
    };

    const onPause = () => {
      cancelAnimationFrame(animId);
      setInternalSpectrum(new Uint8Array(64));
      setInternalWaveform(new Uint8Array(64).fill(128));
    };

    audioEl.addEventListener('play', onPlay);
    audioEl.addEventListener('pause', onPause);
    audioEl.addEventListener('ended', onPause);

    if (!audioEl.paused) onPlay();

    return () => {
      cancelAnimationFrame(animId);
      audioEl.removeEventListener('play', onPlay);
      audioEl.removeEventListener('pause', onPause);
      audioEl.removeEventListener('ended', onPause);
    };
  }, [audioElementOrRef, isUseAudioObj]);

  if (isUseAudioObj) {
    return {
      spectrum: audioElementOrRef.spectrum,
      waveform: audioElementOrRef.waveform,
      pitchEstimate: audioElementOrRef.pitchEstimate || 0,
    };
  }

  return { spectrum: internalSpectrum, waveform: internalWaveform, pitchEstimate: internalPitch };
};
