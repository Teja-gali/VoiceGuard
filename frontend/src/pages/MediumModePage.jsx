import { useState, useRef, useEffect, useCallback } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Upload,
  Mic,
  Play,
  Square,
  FileAudio,
  Shield,
  Brain,
  AlertTriangle,
  CheckCircle2,
  BarChart3,
  Waves,
  Fingerprint,
  Layers,
} from 'lucide-react';
import { audioService } from '../services';
import {
  SUPPORTED_AUDIO_ACCEPT,
  analyzeAudioWithAasist,
  downloadDetectionReport,
  validateAudioFile,
} from '../services/detectionApi';
import {
  SPEAKER_MIN_DURATION_SEC,
  downloadSpeakerReport,
  verifySpeakersWithEcapa,
} from '../services/speakerApi';
import {
  analyzeCombinedVoices,
  downloadCombinedReport,
} from '../services/combinedApi';
import { formatDuration, formatFileSize } from '../utils';
import { useAudio, useAudioAnalyzer } from '../hooks/useAudio';
import { useMicrophoneRecorder } from '../hooks/useRecorder';
import DetectionResultCard from '../components/DetectionResultCard';
import SpeakerAudioSlot from '../components/SpeakerAudioSlot';
import SpeakerResultCard from '../components/SpeakerResultCard';
import CombinedResultCard from '../components/CombinedResultCard';

const WaveformVisualizer = ({ waveform, className = '' }) => {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !waveform) return;
    const ctx = canvas.getContext('2d');
    const dpr = window.devicePixelRatio || 1;
    const width = canvas.clientWidth || 300;
    const height = canvas.clientHeight || 120;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);

    const centerY = height / 2;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, centerY);
    ctx.lineTo(width, centerY);
    ctx.stroke();

    const len = waveform.length || 64;
    const barWidth = width / len;

    const gradient = ctx.createLinearGradient(0, 0, 0, height);
    gradient.addColorStop(0, '#34d399');
    gradient.addColorStop(0.5, '#10b981');
    gradient.addColorStop(1, '#059669');
    ctx.fillStyle = gradient;

    waveform.forEach((val, i) => {
      const dev = Math.abs((val || 128) - 128) / 128;
      const barHeight = Math.max(2, dev * height * 1.8);
      const x = i * barWidth;
      const y = centerY - barHeight / 2;
      ctx.fillRect(x, y, Math.max(1.5, barWidth * 0.75), barHeight);
    });
  }, [waveform]);

  return <canvas ref={canvasRef} className={className} style={{ width: '100%', height: '100%' }} />;
};

const SpectrogramVisualizer = ({ spectrum, className = '' }) => {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !spectrum) return;
    const ctx = canvas.getContext('2d');
    const dpr = window.devicePixelRatio || 1;
    const width = canvas.clientWidth || 300;
    const height = canvas.clientHeight || 120;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);

    const len = spectrum.length || 64;
    const barWidth = width / len;

    const gradient = ctx.createLinearGradient(0, height, 0, 0);
    gradient.addColorStop(0, '#047857');
    gradient.addColorStop(0.4, '#10b981');
    gradient.addColorStop(0.8, '#34d399');
    gradient.addColorStop(1, '#67e8f9');

    ctx.fillStyle = gradient;
    spectrum.forEach((val, i) => {
      const norm = (val || 0) / 255;
      const barHeight = Math.max(2, norm * height * 0.95);
      const x = i * barWidth;
      const y = height - barHeight;
      ctx.fillRect(x, y, Math.max(1.5, barWidth * 0.75), barHeight);
    });
  }, [spectrum]);

  return <canvas ref={canvasRef} className={className} style={{ width: '100%', height: '100%' }} />;
};

export default function MediumModePage() {
  const navigate = useNavigate();
  const [tab, setTab] = useState('analyze'); // 'analyze' | 'compare'
  const [selectedFile, setSelectedFile] = useState(null);
  const [audioUrl, setAudioUrl] = useState(null);
  const [fileName, setFileName] = useState('');
  const [fileSize, setFileSize] = useState(0);
  const [fileType, setFileType] = useState('');
  const [durationMs, setDurationMs] = useState(null);
  const [dragActive, setDragActive] = useState(false);
  const [analysis, setAnalysis] = useState(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisError, setAnalysisError] = useState('');

  // Comparison state (ECAPA-TDNN Speaker Verification)
  const [refSlot, setRefSlot] = useState(null); // { file, url, name, size, durationMs }
  const [testSlot, setTestSlot] = useState(null);
  const [comparison, setComparison] = useState(null);
  const [comparing, setComparing] = useState(false);
  const [compareError, setCompareError] = useState('');

  // Combined AASIST + ECAPA-TDNN state
  const [combinedRefSlot, setCombinedRefSlot] = useState(null);
  const [combinedSuspSlot, setCombinedSuspSlot] = useState(null);
  const [combinedResult, setCombinedResult] = useState(null);
  const [combining, setCombining] = useState(false);
  const [combinedError, setCombinedError] = useState('');
  const combinedAbortRef = useRef(null);
  const combinedRequestIdRef = useRef(0);

  // Shared audio hook for main player with live audio reactivity
  const audio = useAudio(null);
  const analyzer = useAudioAnalyzer(audio);

  useEffect(() => {
    return () => {
      if (audioUrl) audioService.revokeUrl(audioUrl);
    };
  }, [audioUrl]);

  useEffect(() => {
    const url = refSlot?.url;
    return () => {
      if (url) audioService.revokeUrl(url);
    };
  }, [refSlot?.url]);

  useEffect(() => {
    const url = testSlot?.url;
    return () => {
      if (url) audioService.revokeUrl(url);
    };
  }, [testSlot?.url]);

  useEffect(() => {
    const url = combinedRefSlot?.url;
    return () => {
      if (url) audioService.revokeUrl(url);
    };
  }, [combinedRefSlot?.url]);

  useEffect(() => {
    const url = combinedSuspSlot?.url;
    return () => {
      if (url) audioService.revokeUrl(url);
    };
  }, [combinedSuspSlot?.url]);

  useEffect(() => {
    return () => {
      if (combinedAbortRef.current) {
        combinedAbortRef.current.abort();
        combinedAbortRef.current = null;
      }
    };
  }, []);

  const cancelInFlightCombined = useCallback(() => {
    combinedRequestIdRef.current += 1;
    if (combinedAbortRef.current) {
      combinedAbortRef.current.abort();
      combinedAbortRef.current = null;
    }
    setCombining(false);
  }, []);

  const handleFile = useCallback(
    (file, target, knownDurationMs = null) => {
      const minDur = target === 'main' ? 0.1 : SPEAKER_MIN_DURATION_SEC;
      const validationMsg = validateAudioFile(file, knownDurationMs, { minDurationSec: minDur });
      if (validationMsg) {
        if (target === 'main') setAnalysisError(validationMsg);
        else if (target === 'combinedRef' || target === 'combinedSusp') setCombinedError(validationMsg);
        else setCompareError(validationMsg);
        return;
      }

      const url = URL.createObjectURL(file);
      if (target === 'main') {
        if (audio.isPlaying) audio.pause();
        if (audioUrl) audioService.revokeUrl(audioUrl);
        setSelectedFile(file);
        setAudioUrl(url);
        setFileName(file.name);
        setFileSize(file.size);
        setFileType(file.type || '');
        setDurationMs(Number.isFinite(knownDurationMs) ? knownDurationMs : null);
        setAnalysis(null);
        setAnalysisError('');
      } else if (target === 'ref') {
        setRefSlot({
          file,
          url,
          name: file.name,
          size: file.size,
          durationMs: Number.isFinite(knownDurationMs) ? knownDurationMs : null,
        });
        setComparison(null);
        setCompareError('');
      } else if (target === 'test') {
        setTestSlot({
          file,
          url,
          name: file.name,
          size: file.size,
          durationMs: Number.isFinite(knownDurationMs) ? knownDurationMs : null,
        });
        setComparison(null);
        setCompareError('');
      } else if (target === 'combinedRef') {
        cancelInFlightCombined();
        setCombinedRefSlot({
          file,
          url,
          name: file.name,
          size: file.size,
          durationMs: Number.isFinite(knownDurationMs) ? knownDurationMs : null,
        });
        setCombinedResult(null);
        setCombinedError('');
      } else if (target === 'combinedSusp') {
        cancelInFlightCombined();
        setCombinedSuspSlot({
          file,
          url,
          name: file.name,
          size: file.size,
          durationMs: Number.isFinite(knownDurationMs) ? knownDurationMs : null,
        });
        setCombinedResult(null);
        setCombinedError('');
      }
    },
    [audio, audioUrl, cancelInFlightCombined]
  );

  const handleResolveRefDuration = useCallback((ms) => {
    setRefSlot((prev) => (prev ? { ...prev, durationMs: ms } : prev));
  }, []);

  const handleResolveTestDuration = useCallback((ms) => {
    setTestSlot((prev) => (prev ? { ...prev, durationMs: ms } : prev));
  }, []);

  const handleResolveCombinedRefDuration = useCallback((ms) => {
    setCombinedRefSlot((prev) => (prev ? { ...prev, durationMs: ms } : prev));
  }, []);

  const handleResolveCombinedSuspDuration = useCallback((ms) => {
    setCombinedSuspSlot((prev) => (prev ? { ...prev, durationMs: ms } : prev));
  }, []);

  const handleRemoveRef = useCallback(() => {
    setRefSlot(null);
    setComparison(null);
    setCompareError('');
  }, []);

  const handleRemoveTest = useCallback(() => {
    setTestSlot(null);
    setComparison(null);
    setCompareError('');
  }, []);

  const handleResetCompare = useCallback(() => {
    setRefSlot(null);
    setTestSlot(null);
    setComparison(null);
    setCompareError('');
  }, []);

  const handleRemoveCombinedRef = useCallback(() => {
    cancelInFlightCombined();
    setCombinedRefSlot(null);
    setCombinedResult(null);
    setCombinedError('');
  }, [cancelInFlightCombined]);

  const handleRemoveCombinedSusp = useCallback(() => {
    cancelInFlightCombined();
    setCombinedSuspSlot(null);
    setCombinedResult(null);
    setCombinedError('');
  }, [cancelInFlightCombined]);

  const handleResetCombined = useCallback(() => {
    cancelInFlightCombined();
    setCombinedRefSlot(null);
    setCombinedSuspSlot(null);
    setCombinedResult(null);
    setCombinedError('');
  }, [cancelInFlightCombined]);

  const { isRecording, startRecording, stopRecording } = useMicrophoneRecorder({
    onRecorded: (recordedFile, elapsedMs) => {
      handleFile(recordedFile, 'main', elapsedMs);
    },
    onError: (msg) => {
      setAnalysisError(msg);
    },
  });

  const handleAnalyze = async () => {
    if (!selectedFile) {
      setAnalysisError('Please upload or record an audio file first.');
      return;
    }
    setAnalyzing(true);
    setAnalysisError('');
    setAnalysis(null);
    try {
      const result = await analyzeAudioWithAasist(selectedFile, { durationMs });
      setAnalysis(result);
      if (result?.audio_metadata?.duration_sec && !Number.isFinite(durationMs)) {
        setDurationMs(result.audio_metadata.duration_sec * 1000);
      }
    } catch (err) {
      setAnalysisError(err?.message || 'Audio analysis failed. Please try again.');
    } finally {
      setAnalyzing(false);
    }
  };

  const handleResetAnalysis = () => {
    if (audio.isPlaying) audio.pause();
    if (audioUrl) audioService.revokeUrl(audioUrl);
    setSelectedFile(null);
    setAudioUrl(null);
    setFileName('');
    setFileSize(0);
    setFileType('');
    setDurationMs(null);
    setAnalysis(null);
    setAnalysisError('');
  };

  const handleCompare = async () => {
    if (!refSlot?.file || !testSlot?.file) {
      setCompareError('Please upload or record both Reference and Comparison audio samples.');
      return;
    }
    setComparing(true);
    setCompareError('');
    setComparison(null);
    try {
      const result = await verifySpeakersWithEcapa(refSlot.file, testSlot.file, {
        duration1Ms: refSlot.durationMs,
        duration2Ms: testSlot.durationMs,
      });
      setComparison(result);
      if (result?.audio1_metadata?.duration_sec && !Number.isFinite(refSlot.durationMs)) {
        handleResolveRefDuration(result.audio1_metadata.duration_sec * 1000);
      }
      if (result?.audio2_metadata?.duration_sec && !Number.isFinite(testSlot.durationMs)) {
        handleResolveTestDuration(result.audio2_metadata.duration_sec * 1000);
      }
    } catch (err) {
      setCompareError(err?.message || 'Speaker verification failed. Please try again.');
    } finally {
      setComparing(false);
    }
  };

  const handleCombinedAnalyze = async () => {
    if (!combinedRefSlot?.file || !combinedSuspSlot?.file) {
      setCombinedError('Please upload or record both Reference and Suspected voice recordings.');
      return;
    }

    if (combinedAbortRef.current) {
      combinedAbortRef.current.abort();
    }
    const controller = new AbortController();
    combinedAbortRef.current = controller;
    const requestId = ++combinedRequestIdRef.current;

    setCombining(true);
    setCombinedError('');
    setCombinedResult(null);

    try {
      const result = await analyzeCombinedVoices(
        combinedRefSlot.file,
        combinedSuspSlot.file,
        {
          duration1Ms: combinedRefSlot.durationMs,
          duration2Ms: combinedSuspSlot.durationMs,
          signal: controller.signal,
        }
      );

      if (combinedRequestIdRef.current !== requestId) {
        return;
      }

      setCombinedResult(result);
      if (
        result?.audio1_metadata?.total_duration_sec &&
        !Number.isFinite(combinedRefSlot.durationMs)
      ) {
        handleResolveCombinedRefDuration(result.audio1_metadata.total_duration_sec * 1000);
      }
      if (
        result?.audio2_metadata?.total_duration_sec &&
        !Number.isFinite(combinedSuspSlot.durationMs)
      ) {
        handleResolveCombinedSuspDuration(result.audio2_metadata.total_duration_sec * 1000);
      }
    } catch (err) {
      if (err?.name === 'AbortError' || combinedRequestIdRef.current !== requestId) {
        return;
      }
      setCombinedError(
        err?.message || 'Combined authenticity and speaker analysis failed. Please try again.'
      );
    } finally {
      if (combinedRequestIdRef.current === requestId) {
        combinedAbortRef.current = null;
        setCombining(false);
      }
    }
  };

  return (
    <div className="min-h-screen bg-black text-white">
      {/* Header */}
      <header className="sticky top-0 z-50 border-b border-white/10 bg-black/80 backdrop-blur-xl">
        <div className="page-shell h-16 flex items-center justify-between">
          <Link to="/home" className="flex items-center gap-3">
            <img src="/icons/vg-mark.svg" alt="" className="h-8 w-8" />
            <span className="font-logo text-xl font-bold tracking-wider text-white">
              VOICEGUARD
            </span>
          </Link>
          <div className="hidden md:flex items-center gap-4">
            <Link to="/home" className="text-sm text-white/70 hover:text-white transition">Home</Link>
            <Link to="/home#features" className="text-sm text-white/70 hover:text-white transition">Features</Link>
            <Link to="/about" className="text-sm text-white/70 hover:text-white transition">About</Link>
          </div>
          <button
            onClick={() => navigate('/home')}
            className="px-4 py-2 rounded-xl text-sm font-medium border border-white/15 hover:bg-white/[0.06] transition"
          >
            Back to Home
          </button>
        </div>
      </header>

      <main className="page-shell py-8">
        {/* Page title */}
        <div className="mb-8">
          <div className="eyebrow mb-4">Medium Mode</div>
          <h1 className="font-display text-4xl sm:text-5xl font-bold text-white mb-3">
            Advanced Audio Analysis
          </h1>
          <p className="text-white/60 text-lg max-w-2xl">
            Deep analysis with voice comparison, speaker verification, detailed waveform and
            spectrogram visualizations, and risk assessment.
          </p>
        </div>

        {/* Tabs */}
        <div className="mb-6 flex gap-2 bg-white/[0.03] rounded-xl p-1">
          <button
            onClick={() => setTab('analyze')}
            className={`px-4 py-2 rounded-lg text-sm font-medium transition ${
              tab === 'analyze'
                ? 'bg-brand-600 text-white shadow-lg shadow-brand-500/30'
                : 'text-white/60 hover:text-white'
            }`}
          >
            <Brain className="h-4 w-4 inline mr-2" /> Deep Analysis
          </button>
          <button
            onClick={() => setTab('compare')}
            className={`px-4 py-2 rounded-lg text-sm font-medium transition ${
              tab === 'compare'
                ? 'bg-brand-600 text-white shadow-lg shadow-brand-500/30'
                : 'text-white/60 hover:text-white'
            }`}
          >
            <Fingerprint className="h-4 w-4 inline mr-2" /> Voice Comparison
          </button>
          <button
            onClick={() => setTab('combined')}
            className={`px-4 py-2 rounded-lg text-sm font-medium transition ${
              tab === 'combined'
                ? 'bg-brand-600 text-white shadow-lg shadow-brand-500/30'
                : 'text-white/60 hover:text-white'
            }`}
          >
            <Layers className="h-4 w-4 inline mr-2" /> Combined Analysis
          </button>
        </div>

        <AnimatePresence mode="wait">
          {/* Deep Analysis Tab */}
          {tab === 'analyze' && (
            <motion.div
              key="analyze"
              initial={{ opacity: 0, x: -20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 20 }}
              transition={{ duration: 0.3 }}
              className="grid lg:grid-cols-2 gap-6"
            >
              {/* Left: Input & Player */}
              <div className="space-y-6">
                <motion.div
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="glass-card p-6"
                >
                  <h2 className="text-lg font-bold text-white mb-4 flex items-center gap-2">
                    <FileAudio className="h-5 w-5 text-brand-400" />
                    Upload Audio
                  </h2>

                  <div
                    onDragOver={(e) => { e.preventDefault(); setDragActive(true); }}
                    onDragLeave={() => setDragActive(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragActive(false);
                      const file = e.dataTransfer.files?.[0];
                      if (file) handleFile(file, 'main');
                    }}
                    onClick={() => document.getElementById('medium-audio-input')?.click()}
                    className={`border-2 border-dashed rounded-2xl p-8 text-center cursor-pointer transition-all duration-300 ${
                      dragActive
                        ? 'border-brand-400 bg-brand-500/10'
                        : 'border-white/20 hover:border-brand-500/50 hover:bg-white/[0.03]'
                    }`}
                  >
                    <Upload className="h-10 w-10 text-brand-400 mx-auto mb-3" />
                    <p className="text-white font-medium">Drag &amp; drop your audio here</p>
                    <p className="text-white/40 text-sm mt-1">or click to browse</p>
                    <p className="text-white/30 text-xs mt-2">
                      Supported: WAV, WebM, MP3, OGG, M4A, FLAC &middot; Max: 15MB (0.1s&ndash;120s)
                    </p>
                    <input
                      id="medium-audio-input"
                      type="file"
                      accept={SUPPORTED_AUDIO_ACCEPT}
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) handleFile(file, 'main');
                        e.target.value = '';
                      }}
                    />
                  </div>

                  <div className="mt-6">
                    <button
                      onClick={isRecording ? stopRecording : startRecording}
                      className={`w-full py-3 rounded-xl font-medium transition-all duration-300 flex items-center justify-center gap-2 ${
                        isRecording
                          ? 'bg-red-600 hover:bg-red-500 text-white'
                          : 'bg-white/10 hover:bg-white/20 text-white border border-white/20'
                      }`}
                    >
                      <Mic className="h-5 w-5" />
                      {isRecording ? 'Stop Recording' : 'Record via Microphone'}
                    </button>

                    <AnimatePresence>
                      {isRecording && (
                        <motion.div
                          initial={{ opacity: 0, scale: 0.95 }}
                          animate={{ opacity: 1, scale: 1 }}
                          className="mt-3 p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-red-300 text-sm flex items-center gap-2"
                        >
                          <span className="h-2 w-2 rounded-full bg-red-500 animate-pulse" />
                          Recording... Click &quot;Stop Recording&quot; when done.
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                </motion.div>

                {/* Audio Player & Info */}
                <motion.div
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.1 }}
                  className="glass-card p-6"
                >
                  <h2 className="text-lg font-bold text-white mb-4">Audio Player &amp; Info</h2>

                  {audioUrl ? (
                    <div className="space-y-4">
                      <div className="p-4 rounded-xl bg-white/[0.04] border border-white/10">
                        <audio
                          src={audioUrl}
                          ref={audio.setAudioElement}
                          className="w-full audio-hidden"
                          onLoadedMetadata={(e) => {
                            const dur = e.currentTarget.duration;
                            if (Number.isFinite(dur) && dur > 0) setDurationMs(dur * 1000);
                          }}
                        />
                        <div className="flex items-center gap-4 mt-4">
                          <motion.button
                            whileTap={{ scale: 0.9 }}
                            onClick={() => (audio.isPlaying ? audio.pause() : audio.play())}
                            aria-label={audio.isPlaying ? 'Pause audio' : 'Play audio'}
                            className="h-12 w-12 rounded-full bg-brand-600 hover:bg-brand-500 flex items-center justify-center text-white shadow-lg shadow-brand-500/30 transition"
                          >
                            {audio.isPlaying ? <Square className="h-5 w-5" /> : <Play className="h-5 w-5" />}
                          </motion.button>
                          <div className="flex-1 min-w-0">
                            <div className="text-sm text-white font-medium truncate">{fileName}</div>
                            <div className="text-xs text-white/40">
                              {durationMs ? formatDuration(durationMs) : '0:00'}
                              {fileSize ? ` · ${formatFileSize(fileSize)}` : ''}
                            </div>
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <div className="p-3 rounded-xl bg-white/[0.03] border border-white/10">
                          <div className="text-xs text-white/40">Format</div>
                          <div className="text-sm text-white font-medium">
                            {(fileType.split('/')[1]?.split(';')[0] || fileName.split('.').pop() || 'N/A').toUpperCase()}
                          </div>
                        </div>
                        <div className="p-3 rounded-xl bg-white/[0.03] border border-white/10">
                          <div className="text-xs text-white/40">Size</div>
                          <div className="text-sm text-white font-medium">{formatFileSize(fileSize)}</div>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="p-8 text-center rounded-xl bg-white/[0.02] border border-dashed border-white/10">
                      <p className="text-white/40 text-sm">No audio selected yet.</p>
                    </div>
                  )}
                </motion.div>
              </div>

              {/* Right: Analysis & Visualizations */}
              <div className="space-y-6">
                <motion.div
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.2 }}
                  className="glass-card p-6"
                >
                  <h2 className="text-lg font-bold text-white mb-4 flex items-center gap-2">
                    <Shield className="h-5 w-5 text-brand-400" />
                    Deep Analysis
                  </h2>

                  <button
                    onClick={handleAnalyze}
                    disabled={analyzing || !selectedFile}
                    className="w-full btn-primary py-4 text-base"
                  >
                    {analyzing ? (
                      <span className="flex items-center justify-center gap-2">
                        <svg className="animate-spin h-5 w-5" viewBox="0 0 24 24">
                          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
                          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                        </svg>
                        Analyzing Voice...
                      </span>
                    ) : (
                      <>
                        <Brain className="h-5 w-5" /> Run Deep Analysis
                      </>
                    )}
                  </button>

                  {analysisError && (
                    <div
                      role="alert"
                      className="mt-4 p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-red-300 text-sm flex items-start gap-2"
                    >
                      <AlertTriangle className="h-4 w-4 flex-shrink-0 mt-0.5" />
                      <span>{analysisError}</span>
                    </div>
                  )}

                  <AnimatePresence>
                    {analyzing && (
                      <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        className="mt-6"
                      >
                        <div className="flex flex-col items-center justify-center py-10">
                          <div className="relative">
                            <div className="absolute inset-0 rounded-full bg-brand-500/20 blur-xl animate-pulse" />
                            <div className="relative h-16 w-16 rounded-full border-4 border-white/10 border-t-brand-400 animate-spin" />
                          </div>
                          <p className="mt-4 text-white/60 text-sm">Running AASIST CPU inference...</p>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </motion.div>

                {/* Visualizations - only show when audio is playing */}
                <AnimatePresence>
                  {audio.isPlaying && audioUrl && (
                    <motion.div
                      key="viz"
                      initial={{ opacity: 0, y: 20 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0 }}
                      className="glass-card p-6"
                    >
                      <div className="flex items-center justify-between mb-4">
                        <h2 className="text-lg font-bold text-white flex items-center gap-2">
                          <Waves className="h-5 w-5 text-brand-400" />
                          Real-Time Visualizations
                        </h2>
                        <span className="px-2 py-1 text-xs rounded-full bg-brand-500/20 text-brand-400 font-medium">
                          AUDIO-REACTIVE
                        </span>
                      </div>
                      <div className="grid md:grid-cols-2 gap-4">
                        <div className="h-40">
                          <h4 className="text-xs text-white/50 mb-2">Waveform (Time Domain)</h4>
                          <WaveformVisualizer waveform={analyzer.waveform} className="h-full" />
                        </div>
                        <div className="h-40">
                          <h4 className="text-xs text-white/50 mb-2">Spectrogram (Frequency Domain)</h4>
                          <SpectrogramVisualizer spectrum={analyzer.spectrum} className="h-full" />
                        </div>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>

                <AnimatePresence>
                  {analysis && !analyzing && (
                    <DetectionResultCard
                      analysis={analysis}
                      onDownloadReport={() => downloadDetectionReport(analysis)}
                      onReset={handleResetAnalysis}
                    />
                  )}
                </AnimatePresence>
              </div>
            </motion.div>
          )}

          {/* Voice Comparison Tab */}
          {tab === 'compare' && (
            <motion.div
              key="compare"
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -20 }}
              transition={{ duration: 0.3 }}
              className="space-y-6"
            >
              {/* Speech Quality Guidance */}
              <div className="p-4 rounded-xl bg-brand-500/10 border border-brand-500/25 text-xs text-brand-200 flex items-start gap-2.5">
                <Fingerprint className="h-4 w-4 text-brand-400 flex-shrink-0 mt-0.5" />
                <span>
                  <strong className="text-white">Recommendation:</strong> Provide at least{' '}
                  <strong>3&ndash;10 seconds of clear speech</strong> for each recording with minimal
                  background noise for more reliable ECAPA-TDNN speaker verification (minimum 0.5s).
                </span>
              </div>

              {/* Reference & Comparison inputs side by side */}
              <div className="grid lg:grid-cols-2 gap-6">
                <SpeakerAudioSlot
                  inputId="ref-audio-input"
                  title="Reference Audio"
                  badgeText="file1"
                  accentClass="bg-brand-500/20 text-brand-400"
                  icon={Fingerprint}
                  slotState={refSlot}
                  onSelectFile={(file, elapsedMs) => handleFile(file, 'ref', elapsedMs)}
                  onRemove={handleRemoveRef}
                  onDurationResolved={handleResolveRefDuration}
                  onRecordingStarted={() => setCompareError('')}
                  onError={(msg) => setCompareError(msg)}
                  uploadPrompt="Upload Reference Audio"
                  roleLabel="Reference"
                />

                <SpeakerAudioSlot
                  inputId="test-audio-input"
                  title="Comparison Audio"
                  badgeText="file2"
                  accentClass="bg-amber-500/20 text-amber-400"
                  icon={Shield}
                  slotState={testSlot}
                  onSelectFile={(file, elapsedMs) => handleFile(file, 'test', elapsedMs)}
                  onRemove={handleRemoveTest}
                  onDurationResolved={handleResolveTestDuration}
                  onRecordingStarted={() => setCompareError('')}
                  onError={(msg) => setCompareError(msg)}
                  uploadPrompt="Upload Comparison Audio"
                  roleLabel="Comparison"
                />
              </div>

              {/* Compare button & status */}
              <div className="glass-card p-6">
                <h2 className="text-lg font-bold text-white mb-4 flex items-center gap-2">
                  <BarChart3 className="h-5 w-5 text-brand-400" />
                  Speaker Verification &amp; Comparison (ECAPA-TDNN)
                </h2>

                <button
                  onClick={handleCompare}
                  disabled={comparing || !refSlot?.file || !testSlot?.file}
                  className="w-full btn-primary py-4 text-base"
                >
                  {comparing ? (
                    <span className="flex items-center justify-center gap-2">
                      <svg className="animate-spin h-5 w-5" viewBox="0 0 24 24">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                      </svg>
                      Comparing Voices...
                    </span>
                  ) : (
                    <>
                      <Fingerprint className="h-5 w-5" /> Compare Voices
                    </>
                  )}
                </button>

                {compareError && (
                  <div
                    role="alert"
                    className="mt-4 p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-red-300 text-sm flex items-start gap-2"
                  >
                    <AlertTriangle className="h-4 w-4 flex-shrink-0 mt-0.5" />
                    <span>{compareError}</span>
                  </div>
                )}

                <AnimatePresence>
                  {comparing && (
                    <motion.div
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      className="mt-6"
                    >
                      <div className="flex flex-col items-center justify-center py-8">
                        <div className="relative">
                          <div className="absolute inset-0 rounded-full bg-brand-500/20 blur-xl animate-pulse" />
                          <div className="relative h-14 w-14 rounded-full border-4 border-white/10 border-t-brand-400 animate-spin" />
                        </div>
                        <p className="mt-4 text-white/60 text-sm">
                          Extracting 192-D ECAPA-TDNN embeddings on CPU...
                        </p>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              <AnimatePresence>
                {comparison && !comparing && (
                  <SpeakerResultCard
                    verification={comparison}
                    onDownloadReport={() => downloadSpeakerReport(comparison)}
                    onReset={handleResetCompare}
                  />
                )}
              </AnimatePresence>
            </motion.div>
          )}

          {/* Combined AASIST + ECAPA-TDNN Analysis Tab */}
          {tab === 'combined' && (
            <motion.div
              key="combined"
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -20 }}
              transition={{ duration: 0.3 }}
              className="space-y-6"
            >
              {/* Guidance Banner */}
              <div className="p-4 rounded-xl bg-brand-500/10 border border-brand-500/25 text-xs text-brand-200 flex items-start gap-2.5">
                <Layers className="h-4 w-4 text-brand-400 flex-shrink-0 mt-0.5" />
                <span>
                  <strong className="text-white">Recommendation:</strong> Supply 3&ndash;10 seconds
                  of clear speech per recording (minimum 0.5s). ECAPA-TDNN compares full-duration
                  waveforms, while AASIST evaluates up to 64,600 samples (~4.04s) per recording on
                  CPU.
                </span>
              </div>

              {/* Dual Audio Inputs */}
              <div className="grid lg:grid-cols-2 gap-6">
                <SpeakerAudioSlot
                  inputId="combined-ref-audio-input"
                  title="Reference Voice"
                  badgeText="file1"
                  accentClass="bg-brand-500/20 text-brand-400"
                  icon={Fingerprint}
                  slotState={combinedRefSlot}
                  onSelectFile={(file, elapsedMs) => handleFile(file, 'combinedRef', elapsedMs)}
                  onRemove={handleRemoveCombinedRef}
                  onDurationResolved={handleResolveCombinedRefDuration}
                  onRecordingStarted={() => {
                    cancelInFlightCombined();
                    setCombinedError('');
                  }}
                  onError={(msg) => setCombinedError(msg)}
                  uploadPrompt="Upload Reference Voice"
                  roleLabel="Reference"
                />

                <SpeakerAudioSlot
                  inputId="combined-susp-audio-input"
                  title="Suspected Voice"
                  badgeText="file2"
                  accentClass="bg-amber-500/20 text-amber-400"
                  icon={Shield}
                  slotState={combinedSuspSlot}
                  onSelectFile={(file, elapsedMs) => handleFile(file, 'combinedSusp', elapsedMs)}
                  onRemove={handleRemoveCombinedSusp}
                  onDurationResolved={handleResolveCombinedSuspDuration}
                  onRecordingStarted={() => {
                    cancelInFlightCombined();
                    setCombinedError('');
                  }}
                  onError={(msg) => setCombinedError(msg)}
                  uploadPrompt="Upload Suspected Voice"
                  roleLabel="Suspected"
                />
              </div>

              {/* Analyze Both Action */}
              <div className="glass-card p-6">
                <h2 className="text-lg font-bold text-white mb-4 flex items-center gap-2">
                  <Layers className="h-5 w-5 text-brand-400" />
                  Combined Authenticity &amp; Speaker Verification (AASIST + ECAPA-TDNN)
                </h2>

                <button
                  onClick={handleCombinedAnalyze}
                  disabled={combining || !combinedRefSlot?.file || !combinedSuspSlot?.file}
                  className="w-full btn-primary py-4 text-base"
                >
                  {combining ? (
                    <span className="flex items-center justify-center gap-2">
                      <svg className="animate-spin h-5 w-5" viewBox="0 0 24 24">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                      </svg>
                      Analyzing Both Voices...
                    </span>
                  ) : (
                    <>
                      <Layers className="h-5 w-5" /> Analyze Both Voices
                    </>
                  )}
                </button>

                {combinedError && (
                  <div
                    role="alert"
                    className="mt-4 p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-red-300 text-sm flex items-start gap-2"
                  >
                    <AlertTriangle className="h-4 w-4 flex-shrink-0 mt-0.5" />
                    <span>{combinedError}</span>
                  </div>
                )}

                <AnimatePresence>
                  {combining && (
                    <motion.div
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      className="mt-6"
                    >
                      <div className="flex flex-col items-center justify-center py-8">
                        <div className="relative">
                          <div className="absolute inset-0 rounded-full bg-brand-500/20 blur-xl animate-pulse" />
                          <div className="relative h-14 w-14 rounded-full border-4 border-white/10 border-t-brand-400 animate-spin" />
                        </div>
                        <p className="mt-4 text-white/60 text-sm text-center">
                          Running AASIST deepfake detection on both recordings and ECAPA-TDNN speaker verification on CPU...
                        </p>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              <AnimatePresence>
                {combinedResult && !combining && (
                  <CombinedResultCard
                    analysis={combinedResult}
                    onDownloadReport={() => downloadCombinedReport(combinedResult)}
                    onReset={handleResetCombined}
                  />
                )}
              </AnimatePresence>
            </motion.div>
          )}
        </AnimatePresence>
      </main>
    </div>
  );
}