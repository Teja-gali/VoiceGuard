import { useState, useRef, useEffect, useCallback } from 'react';
import { motion } from 'framer-motion';
import { Link } from 'react-router-dom';
import {
  BarChart3,
  Upload,
  Mic,
  Square,
  Play,
  Pause,
  RotateCcw,
  ChevronRight,
  AlertTriangle,
  Layers,
  Trash2,
} from 'lucide-react';
import {
  decodeAudioFile,
  audioBufferToWavBlob,
} from '../../utils/audioAnalysis';
import { SUPPORTED_AUDIO_ACCEPT, validateAudioFile } from '../../services/detectionApi';
import { useMicrophoneRecorder } from '../../hooks/useRecorder';
import { useTheme } from '../../context/ThemeContext';

export default function WaveformVisualizationFeature() {
  const { isAuthenticatedTheme } = useTheme();
  const [audioSource, setAudioSource] = useState(null);
  const [audioBuffer, setAudioBuffer] = useState(null);
  const [fileName, setFileName] = useState('');
  const [zoomLevel, setZoomLevel] = useState(1);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [peakStats, setPeakStats] = useState({ peak: 0, rms: 0, clipping: false });
  const [errorMessage, setErrorMessage] = useState('');

  const canvasRef = useRef(null);
  const audioRef = useRef(null);
  const animFrameRef = useRef(null);

  useEffect(() => {
    return () => {
      cancelAnimationFrame(animFrameRef.current);
      if (audioRef.current) audioRef.current.pause();
    };
  }, []);

  useEffect(() => {
    return () => {
      if (audioSource) URL.revokeObjectURL(audioSource);
    };
  }, [audioSource]);

  const handleBufferLoad = useCallback((buffer, name) => {
    setErrorMessage('');
    setAudioBuffer(buffer);
    setFileName(name);
    const wavBlob = audioBufferToWavBlob(buffer);
    const url = URL.createObjectURL(wavBlob);
    setAudioSource(url);
    setCurrentTime(0);
    setIsPlaying(false);

    const rawData = buffer.getChannelData(0);
    let maxPeak = 0;
    let sumSquares = 0;
    for (let i = 0; i < rawData.length; i += 1) {
      const val = Math.abs(rawData[i]);
      if (val > maxPeak) maxPeak = val;
      sumSquares += val * val;
    }
    const rms = rawData.length > 0 ? Math.sqrt(sumSquares / rawData.length) : 0;
    setPeakStats({
      peak: Number(maxPeak.toFixed(3)),
      rms: Number(rms.toFixed(3)),
      clipping: maxPeak >= 0.98,
    });
  }, []);

  const loadSelectedFile = useCallback(
    async (file, knownDurationMs = null) => {
      if (!file) return;
      const err = validateAudioFile(file, knownDurationMs, { minDurationSec: 0.1 });
      if (err) {
        setErrorMessage(err);
        return;
      }
      if (audioRef.current) {
        audioRef.current.pause();
        setIsPlaying(false);
      }
      setErrorMessage('');
      try {
        const buffer = await decodeAudioFile(file);
        handleBufferLoad(buffer, file.name);
      } catch (err2) {
        setErrorMessage(`Could not decode audio file: ${err2?.message || 'Unsupported or corrupted audio stream.'}`);
      }
    },
    [handleBufferLoad],
  );

  const handleClearAudio = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
    }
    setIsPlaying(false);
    setCurrentTime(0);
    setAudioBuffer(null);
    setAudioSource(null);
    setFileName('');
    setPeakStats({ peak: 0, rms: 0, clipping: false });
    setErrorMessage('');
  }, []);

  const { isRecording, startRecording, stopRecording } = useMicrophoneRecorder({
    onRecorded: async (recordedFile, elapsedMs) => {
      await loadSelectedFile(recordedFile, elapsedMs);
    },
    onError: (msg) => setErrorMessage(msg),
  });

  const handleFileUpload = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await loadSelectedFile(file);
  };

  const drawWaveform = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || !audioBuffer) return;

    const ctx = canvas.getContext('2d');
    const width = canvas.width;
    const height = canvas.height;
    const centerY = height / 2;

    ctx.clearRect(0, 0, width, height);

    ctx.fillStyle = isAuthenticatedTheme ? '#170d07' : '#06130e';
    ctx.fillRect(0, 0, width, height);

    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, centerY);
    ctx.lineTo(width, centerY);
    ctx.stroke();

    const rawData = audioBuffer.getChannelData(0);
    const totalSamples = rawData.length;
    const visibleSamples = Math.max(1, Math.floor(totalSamples / zoomLevel));
    const visibleDuration = (audioBuffer.duration || 1) / zoomLevel;
    const step = Math.max(1, Math.floor(visibleSamples / width));
    const progressRatio = Math.max(0, Math.min(1, currentTime / visibleDuration));
    const progressX = progressRatio * width;

    const activeBarColor = isAuthenticatedTheme ? '#f97316' : '#10b981';
    const inactiveBarColor = isAuthenticatedTheme ? '#7c2d12' : '#1e3a30';
    const playheadColor = isAuthenticatedTheme ? '#fb923c' : '#34d399';

    for (let x = 0; x < width; x += 2) {
      const startIdx = Math.floor((x / width) * visibleSamples);
      let min = 1.0;
      let max = -1.0;

      for (let j = 0; j < step; j += 1) {
        const val = rawData[startIdx + j] || 0;
        if (val < min) min = val;
        if (val > max) max = val;
      }

      const yMin = centerY + min * (height / 2) * 0.9;
      const yMax = centerY + max * (height / 2) * 0.9;

      ctx.fillStyle = x <= progressX ? activeBarColor : inactiveBarColor;
      ctx.fillRect(x, yMin, 1.5, Math.max(2, yMax - yMin));
    }

    ctx.strokeStyle = playheadColor;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(progressX, 0);
    ctx.lineTo(progressX, height);
    ctx.stroke();
  }, [audioBuffer, zoomLevel, currentTime, isAuthenticatedTheme]);

  useEffect(() => {
    drawWaveform();
  }, [drawWaveform]);

  const handleTimeUpdate = () => {
    if (audioRef.current) {
      setCurrentTime(audioRef.current.currentTime);
    }
  };

  const handleCanvasClick = (e) => {
    const canvas = canvasRef.current;
    if (!canvas || !audioBuffer || !audioRef.current) return;

    const rect = canvas.getBoundingClientRect();
    const clickX = e.clientX - rect.left;
    const ratio = Math.max(0, Math.min(1, clickX / rect.width));
    const visibleDuration = (audioBuffer.duration || 0) / zoomLevel;
    const newTime = Math.min(audioBuffer.duration || 0, ratio * visibleDuration);

    try {
      audioRef.current.currentTime = newTime;
    } catch {
      // Ignore seek error prior to media metadata readiness
    }
    setCurrentTime(newTime);
  };

  const togglePlayback = () => {
    if (!audioRef.current) return;
    if (isPlaying) {
      audioRef.current.pause();
      setIsPlaying(false);
    } else {
      audioRef.current.play().then(() => setIsPlaying(true)).catch(() => setIsPlaying(false));
    }
  };

  return (
    <div className="vg-page-bg text-white pt-24 pb-20">
      <div className="page-shell relative z-10 max-w-6xl mx-auto">
        <motion.div
          initial={{ opacity: 0, y: 15 }}
          animate={{ opacity: 1, y: 0 }}
          className="light-band-glass p-6 sm:p-8 mb-8"
        >
          <div className="flex flex-wrap items-center gap-2 text-xs text-white/75 mb-3">
            <Link to="/features" className="hover:text-white transition">Features</Link>
            <ChevronRight className="h-3 w-3" />
            <span className="text-brand-300 font-semibold">Waveform Visualization</span>
          </div>

          <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
            <div>
              <div className="eyebrow mb-3">Feature 05 · Time-Domain Inspection</div>
              <h1 className="text-3xl sm:text-5xl font-display font-black tracking-tight text-white">
                Interactive Waveform <span className="text-gradient">Engine</span>
              </h1>
              <p className="mt-3 text-white/85 max-w-2xl text-sm sm:text-base">
                Render decoded browser audio amplitude over time with click-to-scrub playback,
                1x–8x horizontal zoom, and measured peak/RMS headroom checks.
              </p>
            </div>

            <div className="flex flex-wrap gap-3">
              <label className="btn-primary cursor-pointer text-sm">
                <Upload className="h-4 w-4" />
                Upload Audio
                <input
                  type="file"
                  accept={SUPPORTED_AUDIO_ACCEPT}
                  onChange={handleFileUpload}
                  className="hidden"
                />
              </label>

              <button
                type="button"
                onClick={isRecording ? stopRecording : startRecording}
                className={isRecording ? 'btn-danger text-sm' : 'btn-secondary text-sm'}
              >
                {isRecording ? <Square className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                {isRecording ? 'Stop Recording' : 'Record Voice'}
              </button>

              <Link to="/quick-analysis" className="btn-secondary text-sm">
                <Layers className="h-4 w-4" />
                Full AI Analysis
              </Link>
            </div>
          </div>
        </motion.div>

        {errorMessage && (
          <div
            role="alert"
            className="glass-card p-4 mb-6 border-red-400/40 bg-red-950/70 flex items-center gap-3 text-sm text-red-200"
          >
            <AlertTriangle className="h-5 w-5 text-red-400 flex-shrink-0" />
            <span>{errorMessage}</span>
          </div>
        )}

        {audioBuffer ? (
          <div className="space-y-6">
            <div className="glass-card p-5 sm:p-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-4">
                <div className="min-w-0">
                  <h2 className="font-bold text-white truncate">{fileName}</h2>
                  <div className="text-xs text-white/75">
                    {currentTime.toFixed(2)}s / {audioBuffer.duration.toFixed(2)}s · {audioBuffer.sampleRate} Hz ·{' '}
                    {audioBuffer.numberOfChannels === 1 ? 'Mono' : 'Stereo'}
                    {zoomLevel > 1 ? ` · View 0.00s–${(audioBuffer.duration / zoomLevel).toFixed(2)}s` : ''}
                  </div>
                </div>

                <div className="flex items-center flex-wrap gap-2">
                  <span className="text-xs text-white/75 mr-1">Zoom:</span>
                  {[1, 2, 4, 8].map((z) => (
                    <button
                      key={z}
                      type="button"
                      onClick={() => setZoomLevel(z)}
                      className={`min-h-[36px] px-3 py-1 rounded-lg text-xs font-semibold transition ${
                        zoomLevel === z
                          ? 'bg-brand-500 text-white'
                          : 'bg-white/10 text-white/85 hover:bg-white/20'
                      }`}
                    >
                      {z}x
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={handleClearAudio}
                    aria-label="Remove audio"
                    className="min-h-[36px] px-3 py-1 rounded-lg text-xs font-semibold bg-red-500/15 hover:bg-red-500/25 border border-red-400/30 text-red-200 flex items-center gap-1 transition"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Remove
                  </button>
                </div>
              </div>

              <div className="relative rounded-xl overflow-hidden border border-white/15 cursor-crosshair">
                <canvas
                  ref={canvasRef}
                  width={900}
                  height={220}
                  onClick={handleCanvasClick}
                  className="w-full h-56 block"
                />
              </div>
              <p className="text-xs text-white/70 mt-2 text-center">
                Click anywhere on the waveform canvas to scrub playback.
              </p>

              <div className="flex flex-wrap items-center justify-between gap-3 mt-6 pt-4 border-t border-white/15">
                <button
                  type="button"
                  onClick={togglePlayback}
                  className="btn-primary py-2.5 px-6 text-sm"
                >
                  {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                  {isPlaying ? 'Pause' : 'Play Audio'}
                </button>

                <audio
                  ref={audioRef}
                  src={audioSource}
                  preload="auto"
                  onTimeUpdate={handleTimeUpdate}
                  onEnded={() => setIsPlaying(false)}
                  className="hidden"
                />

                <button
                  type="button"
                  onClick={() => {
                    if (audioRef.current) audioRef.current.currentTime = 0;
                    setCurrentTime(0);
                  }}
                  className="btn-ghost text-xs"
                >
                  <RotateCcw className="h-3.5 w-3.5" /> Reset to 0:00
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div className="glass-card p-4 text-center">
                <div className="text-xs text-white/70 mb-1">True Peak Amplitude</div>
                <div className="text-xl font-bold text-white">{peakStats.peak} FS</div>
              </div>
              <div className="glass-card p-4 text-center">
                <div className="text-xs text-white/70 mb-1">RMS Power Level</div>
                <div className="text-xl font-bold text-white">{peakStats.rms} FS</div>
              </div>
              <div className="glass-card p-4 text-center">
                <div className="text-xs text-white/70 mb-1">Clipping Status</div>
                <div className={`text-xl font-bold ${peakStats.clipping ? 'text-red-300' : 'text-brand-300'}`}>
                  {peakStats.clipping ? 'Clipping Risk' : 'Clean Headroom'}
                </div>
              </div>
              <div className="glass-card p-4 text-center">
                <div className="text-xs text-white/70 mb-1">Total Audio Samples</div>
                <div className="text-xl font-bold text-white">{(audioBuffer.length / 1000).toFixed(1)}k</div>
              </div>
            </div>
          </div>
        ) : (
          <div className="glass-card p-10 sm:p-12 text-center border-dashed">
            <BarChart3 className="h-12 w-12 text-brand-300 mx-auto mb-4" />
            <h2 className="text-lg font-bold text-white">Upload or Record Audio to Inspect Waveform</h2>
            <p className="text-sm text-white/75 mt-2 max-w-md mx-auto">
              Select a WAV, MP3, OGG, WebM, M4A, or FLAC recording, or record directly via microphone
              to render real decoded waveform samples.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
