import { useState, useRef, useEffect, useCallback } from 'react';
import { motion } from 'framer-motion';
import { Link } from 'react-router-dom';
import {
  Waves,
  Upload,
  Mic,
  Square,
  Play,
  Pause,
  ChevronRight,
  AlertTriangle,
  Layers,
  Trash2,
} from 'lucide-react';
import {
  decodeAudioFile,
  computeSpectrogram,
  audioBufferToWavBlob,
} from '../../utils/audioAnalysis';
import { SUPPORTED_AUDIO_ACCEPT, validateAudioFile } from '../../services/detectionApi';
import { useMicrophoneRecorder } from '../../hooks/useRecorder';
import { useTheme } from '../../context/ThemeContext';

export default function SpectrogramAnalysisFeature() {
  const { isAuthenticatedTheme } = useTheme();
  const [audioSource, setAudioSource] = useState(null);
  const [audioBuffer, setAudioBuffer] = useState(null);
  const [fileName, setFileName] = useState('');
  const [spectrogramData, setSpectrogramData] = useState(null);
  const [colorMap, setColorMap] = useState('viridis');
  const [showVocoderLine, setShowVocoderLine] = useState(true);
  const [hoverInfo, setHoverInfo] = useState(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [errorMessage, setErrorMessage] = useState('');

  const canvasRef = useRef(null);
  const audioRef = useRef(null);

  useEffect(() => {
    return () => {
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

    const spec = computeSpectrogram(buffer, 512, 120);
    setSpectrogramData(spec);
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
    setSpectrogramData(null);
    setAudioBuffer(null);
    setAudioSource(null);
    setFileName('');
    setHoverInfo(null);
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

  const getColor = useCallback(
    (value, map) => {
      const v = value / 255;
      if (map === 'viridis') {
        const r = Math.floor(v < 0.5 ? v * 2 * 68 : 68 + (v - 0.5) * 2 * (253 - 68));
        const g = Math.floor(v < 0.5 ? v * 2 * 180 : 180 + (v - 0.5) * 2 * (231 - 180));
        const b = Math.floor(v < 0.5 ? 120 + v * 2 * (150 - 120) : 150 - (v - 0.5) * 2 * 113);
        return `rgb(${r},${g},${b})`;
      }
      if (map === 'inferno') {
        const r = Math.floor(Math.min(255, v * 320));
        const g = Math.floor(Math.max(0, (v - 0.3) * 350));
        const b = Math.floor(v < 0.3 ? v * 3 * 180 : Math.max(0, 180 - (v - 0.3) * 250));
        return `rgb(${r},${g},${b})`;
      }
      if (isAuthenticatedTheme) {
        const r = Math.floor(Math.min(255, 25 + v * 230));
        const g = Math.floor(Math.min(255, 8 + v * 135));
        const b = Math.floor(Math.min(255, v > 0.75 ? (v - 0.75) * 3.5 * 190 : 8));
        return `rgb(${r},${g},${b})`;
      }
      const r = Math.floor(v > 0.7 ? (v - 0.7) * 3.3 * 200 : 5);
      const g = Math.floor(Math.min(255, v * 280));
      const b = Math.floor(v < 0.5 ? v * 2 * 140 : 140 + (v - 0.5) * 2 * 115);
      return `rgb(${r},${g},${b})`;
    },
    [isAuthenticatedTheme],
  );

  const drawSpectrogram = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || !spectrogramData || !audioBuffer) return;

    const slices = Array.isArray(spectrogramData)
      ? spectrogramData
      : Array.isArray(spectrogramData?.slices)
      ? spectrogramData.slices
      : [];
    const ctx = canvas.getContext('2d');
    const width = canvas.width;
    const height = canvas.height;
    const numTimeSlices = slices.length;
    const numFreqBins = spectrogramData?.bands || slices[0]?.length || 64;

    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = '#05080d';
    ctx.fillRect(0, 0, width, height);

    if (numTimeSlices > 0 && numFreqBins > 0) {
      const cellWidth = width / numTimeSlices;
      const cellHeight = height / numFreqBins;

      for (let x = 0; x < numTimeSlices; x += 1) {
        const slice = slices[x];
        if (!slice) continue;
        for (let y = 0; y < numFreqBins; y += 1) {
          const val = slice[y] || 0;
          const posY = height - (y + 1) * cellHeight;
          ctx.fillStyle = getColor(val, colorMap);
          ctx.fillRect(x * cellWidth, posY, Math.ceil(cellWidth), Math.ceil(cellHeight));
        }
      }
    }

    if (showVocoderLine) {
      const nyquist = audioBuffer.sampleRate / 2;
      const ratio = 8000 / nyquist;
      const lineY = height - ratio * height;

      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(0, lineY);
      ctx.lineTo(width, lineY);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = '#fca5a5';
      ctx.font = '11px monospace';
      ctx.fillText('8 kHz Reference Line', 10, Math.max(14, lineY - 6));
    }

    const progressX = (currentTime / (audioBuffer.duration || 1)) * width;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(progressX, 0);
    ctx.lineTo(progressX, height);
    ctx.stroke();
  }, [spectrogramData, audioBuffer, colorMap, showVocoderLine, currentTime, getColor]);

  useEffect(() => {
    drawSpectrogram();
  }, [drawSpectrogram]);

  const handleCanvasMouseMove = (e) => {
    const canvas = canvasRef.current;
    if (!canvas || !audioBuffer || !spectrogramData) return;

    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    const timeRatio = Math.max(0, Math.min(1, x / rect.width));
    const freqRatio = Math.max(0, Math.min(1, 1 - y / rect.height));

    const time = (timeRatio * audioBuffer.duration).toFixed(2);
    const maxFreq = audioBuffer.sampleRate / 2;
    const freq = Math.round(freqRatio * maxFreq);

    setHoverInfo({ time, freq });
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

  const nyquistKhz = audioBuffer ? Math.round(audioBuffer.sampleRate / 2000) : 22;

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
            <span className="text-brand-300 font-semibold">Spectrogram Analysis</span>
          </div>

          <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
            <div>
              <div className="eyebrow mb-3">Feature 06 · STFT Frequency-Domain</div>
              <h1 className="text-3xl sm:text-5xl font-display font-black tracking-tight text-white">
                Spectral Heatmap <span className="text-gradient">Diagnostics</span>
              </h1>
              <p className="mt-3 text-white/85 max-w-2xl text-sm sm:text-base">
                Compute an interactive 2D Short-Time Fourier Transform (STFT) frequency heatmap with
                cursor frequency/time readout and selectable palettes.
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

        {spectrogramData ? (
          <div className="space-y-6">
            <div className="glass-card p-5 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
                <div className="min-w-0">
                  <h2 className="font-bold text-white truncate">{fileName}</h2>
                  <div className="text-xs text-white/75">
                    Frequency range: 0 Hz to {audioBuffer ? Math.round(audioBuffer.sampleRate / 2) : 22050} Hz
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex items-center gap-1 bg-black/30 p-1 rounded-xl border border-white/15">
                    {['viridis', 'inferno', 'cyber'].map((map) => (
                      <button
                        key={map}
                        type="button"
                        onClick={() => setColorMap(map)}
                        className={`min-h-[34px] px-3 py-1 text-xs font-semibold rounded-lg capitalize transition ${
                          colorMap === map
                            ? 'bg-brand-500 text-white'
                            : 'text-white/80 hover:text-white'
                        }`}
                      >
                        {map}
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowVocoderLine(!showVocoderLine)}
                    className={`min-h-[36px] px-3 py-1 text-xs font-semibold rounded-lg border transition ${
                      showVocoderLine
                        ? 'border-red-400/60 bg-red-500/20 text-white'
                        : 'border-white/20 text-white/80'
                    }`}
                  >
                    8 kHz Line
                  </button>

                  <button
                    type="button"
                    onClick={handleClearAudio}
                    aria-label="Remove audio"
                    className="min-h-[36px] px-3 py-1 text-xs font-semibold rounded-lg bg-red-500/15 hover:bg-red-500/25 border border-red-400/30 text-red-200 flex items-center gap-1 transition"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Remove
                  </button>
                </div>
              </div>

              <div className="flex gap-2">
                <div className="flex flex-col justify-between text-[10px] text-white/70 font-mono py-1 w-12 text-right flex-shrink-0">
                  <span>{nyquistKhz} kHz</span>
                  <span>{Math.round(nyquistKhz * 0.75)} kHz</span>
                  <span>{Math.round(nyquistKhz * 0.5)} kHz</span>
                  <span>{Math.round(nyquistKhz * 0.25)} kHz</span>
                  <span>0 Hz</span>
                </div>

                <div className="relative flex-1 rounded-xl overflow-hidden border border-white/15">
                  <canvas
                    ref={canvasRef}
                    width={900}
                    height={260}
                    onMouseMove={handleCanvasMouseMove}
                    onMouseLeave={() => setHoverInfo(null)}
                    className="w-full h-64 block bg-black"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between text-xs text-white/75 mt-2 px-14">
                <span>0.00s</span>
                {hoverInfo && (
                  <span className="font-mono text-white font-semibold bg-black/60 border border-brand-400/40 px-3 py-1 rounded-lg">
                    T: {hoverInfo.time}s · F: {hoverInfo.freq} Hz
                  </span>
                )}
                <span>{audioBuffer ? `${audioBuffer.duration.toFixed(2)}s` : ''}</span>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 mt-6 pt-4 border-t border-white/15">
                <button
                  type="button"
                  onClick={togglePlayback}
                  className="btn-primary py-2.5 px-6 text-sm"
                >
                  {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                  {isPlaying ? 'Pause' : 'Play & Track Spectrum'}
                </button>

                <audio
                  ref={audioRef}
                  src={audioSource}
                  preload="auto"
                  onTimeUpdate={() => audioRef.current && setCurrentTime(audioRef.current.currentTime)}
                  onEnded={() => setIsPlaying(false)}
                  className="hidden"
                />

                <div className="text-xs text-white/70">
                  Hover over the spectrogram canvas to read time and frequency coordinates.
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="glass-card p-10 sm:p-12 text-center border-dashed">
            <Waves className="h-12 w-12 text-brand-300 mx-auto mb-4" />
            <h2 className="text-lg font-bold text-white">Upload or Record Audio to Generate Spectrogram</h2>
            <p className="text-sm text-white/75 mt-2 max-w-md mx-auto">
              Select a WAV, MP3, OGG, WebM, M4A, or FLAC recording, or record directly via microphone
              to compute its STFT spectral frequency heatmap.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
