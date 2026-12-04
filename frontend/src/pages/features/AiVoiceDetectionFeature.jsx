import { useState, useRef, useEffect, useCallback } from 'react';
import { motion } from 'framer-motion';
import { Link } from 'react-router-dom';
import {
  Shield,
  Upload,
  Mic,
  Square,
  Play,
  Pause,
  AlertTriangle,
  CheckCircle2,
  RotateCcw,
  Activity,
  Zap,
  Radio,
  ChevronRight,
  Layers,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import {
  decodeAudioFile,
  analyzeAiVoice,
  calculateWaveformData,
  computeSpectrogram,
} from '../../utils/audioAnalysis';
import {
  SUPPORTED_AUDIO_ACCEPT,
  analyzeAudioWithAasist,
  validateAudioFile,
} from '../../services/detectionApi';
import { saveAnalysisToHistory } from '../../services/historyApi';
import { useMicrophoneRecorder } from '../../hooks/useRecorder';
import {
  buildAudioQualityPdfRows,
  downloadVoiceGuardPdf,
  renderSpectrogramSnapshotDataUrl,
  renderWaveformSnapshotDataUrl,
} from '../../utils/pdfReport';
import {
  buildWhyThisResult,
  computeRuleBasedDetectionRisk,
  measureDecodedAcousticStats,
} from '../../utils/resultExplanation';
import { formatFileSize } from '../../utils';
import DetectionResultCard from '../../components/DetectionResultCard';
import { resolveDisplayUsername } from '../HomePage';

export default function AiVoiceDetectionFeature() {
  const { user, profile, session, accessToken, isAuthenticated } = useAuth();
  const { isAuthenticatedTheme } = useTheme();

  const [audioSource, setAudioSource] = useState(null);
  const [selectedFile, setSelectedFile] = useState(null);
  const [audioBuffer, setAudioBuffer] = useState(null);
  const [fileName, setFileName] = useState('');
  const [durationMs, setDurationMs] = useState(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [aasistResult, setAasistResult] = useState(null);
  const [analyzedAt, setAnalyzedAt] = useState(null);
  const [dspMetrics, setDspMetrics] = useState(null);
  const [acoustics, setAcoustics] = useState(null);
  const [waveformImgUrl, setWaveformImgUrl] = useState(null);
  const [spectrogramImgUrl, setSpectrogramImgUrl] = useState(null);
  const [analysisError, setAnalysisError] = useState('');
  const [savingHistory, setSavingHistory] = useState(false);
  const [savedHistoryStatus, setSavedHistoryStatus] = useState('');
  const [isPlaying, setIsPlaying] = useState(false);
  const [scanMode, setScanMode] = useState('first_window');
  const [isLiveMicMode, setIsLiveMicMode] = useState(false);
  const [liveMeter, setLiveMeter] = useState(0);

  const audioRef = useRef(null);
  const liveStreamRef = useRef(null);
  const liveAnalyserRef = useRef(null);
  const liveAnimRef = useRef(null);
  const requestIdRef = useRef(0);
  const abortRef = useRef(null);

  const cancelInFlight = useCallback(() => {
    requestIdRef.current += 1;
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setIsAnalyzing(false);
  }, []);

  const stopLiveMic = useCallback(() => {
    if (liveAnimRef.current) cancelAnimationFrame(liveAnimRef.current);
    if (liveStreamRef.current) {
      liveStreamRef.current.getTracks().forEach((t) => t.stop());
      liveStreamRef.current = null;
    }
    if (liveAnalyserRef.current) {
      try {
        liveAnalyserRef.current.source.disconnect();
        liveAnalyserRef.current.ctx.close();
      } catch {
        // Ignore cleanup errors
      }
      liveAnalyserRef.current = null;
    }
    setIsLiveMicMode(false);
    setLiveMeter(0);
  }, []);

  useEffect(() => {
    return () => {
      stopLiveMic();
      if (abortRef.current) abortRef.current.abort();
      if (audioRef.current) audioRef.current.pause();
    };
  }, [stopLiveMic]);

  useEffect(() => {
    return () => {
      if (audioSource) URL.revokeObjectURL(audioSource);
    };
  }, [audioSource]);

  const runRealAnalysis = useCallback(
    async (file, knownDurationMs = null) => {
      const validationMsg = validateAudioFile(file, knownDurationMs);
      if (validationMsg) {
        setAnalysisError(validationMsg);
        return;
      }

      if (abortRef.current) abortRef.current.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const requestId = ++requestIdRef.current;
      setSelectedFile(file);
      setFileName(file.name);
      setDurationMs(Number.isFinite(knownDurationMs) ? knownDurationMs : null);
      setAnalysisError('');
      setAasistResult(null);
      setAnalyzedAt(null);
      setDspMetrics(null);
      setAcoustics(null);
      setWaveformImgUrl(null);
      setSpectrogramImgUrl(null);
      setAudioBuffer(null);
      setSavedHistoryStatus('');

      const objectUrl = URL.createObjectURL(file);
      setAudioSource(objectUrl);

      setIsAnalyzing(true);
      try {
        const [backendResult, decodedBuffer] = await Promise.all([
          analyzeAudioWithAasist(file, {
            durationMs: knownDurationMs,
            signal: controller.signal,
            analysisMode: scanMode,
          }),
          decodeAudioFile(file).catch(() => null),
        ]);
        if (requestIdRef.current !== requestId) return;

        setAasistResult(backendResult);
        setAnalyzedAt(new Date().toISOString());

        if (decodedBuffer) {
          setAudioBuffer(decodedBuffer);
          setDspMetrics(analyzeAiVoice(decodedBuffer));
          setAcoustics(measureDecodedAcousticStats(decodedBuffer));
          const wave = calculateWaveformData(decodedBuffer, 100);
          const spec = computeSpectrogram(decodedBuffer, 512, 96);
          setWaveformImgUrl(
            renderWaveformSnapshotDataUrl(wave?.waveform, {
              isAuthenticated: isAuthenticatedTheme,
            })
          );
          setSpectrogramImgUrl(
            renderSpectrogramSnapshotDataUrl(spec, {
              isAuthenticated: isAuthenticatedTheme,
            })
          );
        }
      } catch (err) {
        if (err?.name === 'AbortError' || requestIdRef.current !== requestId) return;
        setAnalysisError(err?.message || 'AASIST backend analysis failed.');
      } finally {
        if (requestIdRef.current === requestId) {
          setIsAnalyzing(false);
        }
      }
    },
    [isAuthenticatedTheme, scanMode]
  );

  const { isRecording, startRecording, stopRecording } = useMicrophoneRecorder({
    onRecorded: (recordedFile, elapsedMs) => runRealAnalysis(recordedFile, elapsedMs),
    onError: (msg) => setAnalysisError(msg),
  });

  const handleFileUpload = async (e) => {
    const file = e.target.files?.[0];
    if (file) await runRealAnalysis(file, null);
    e.target.value = '';
  };

  const startLiveMic = async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setAnalysisError('Live microphone access is not supported in this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      liveStreamRef.current = stream;
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      const ctx = new AudioCtx();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      source.connect(analyser);
      liveAnalyserRef.current = { ctx, analyser, source };
      setIsLiveMicMode(true);

      const bufferLen = analyser.frequencyBinCount;
      const data = new Uint8Array(bufferLen);
      const updateLive = () => {
        analyser.getByteFrequencyData(data);
        let sum = 0;
        for (let i = 0; i < bufferLen; i++) sum += data[i];
        setLiveMeter(Math.min(100, Math.round(((sum / bufferLen) / 128) * 100)));
        liveAnimRef.current = requestAnimationFrame(updateLive);
      };
      liveAnimRef.current = requestAnimationFrame(updateLive);
    } catch (err) {
      setAnalysisError('Microphone access error: ' + err.message);
    }
  };

  const togglePlayback = () => {
    if (!audioRef.current) return;
    if (isPlaying) {
      audioRef.current.pause();
      setIsPlaying(false);
    } else {
      audioRef.current.play().then(() => setIsPlaying(true)).catch(() => {});
    }
  };

  const handleDownloadPdf = async () => {
    if (!aasistResult) return;
    const meta = aasistResult.audio_metadata || {};
    const risk = computeRuleBasedDetectionRisk(aasistResult);
    const acousticRows = acoustics
      ? [
          ['RMS Signal Energy', String(acoustics.rms_energy)],
          ['Peak Amplitude', String(acoustics.peak_amplitude)],
          ['Zero-Crossing Rate', `${acoustics.zero_crossing_rate_hz} Hz`],
          [
            'Estimated Pitch (F0)',
            acoustics.estimated_f0_hz !== null
              ? `~${acoustics.estimated_f0_hz} Hz`
              : 'Unavailable / Inconclusive',
          ],
        ]
      : [];

    await downloadVoiceGuardPdf(
      {
        type: 'detection',
        analyzedAt,
        audioRows: [
          {
            role: 'Target',
            filename: fileName || meta.filename,
            format: meta.source_format,
            duration: `${meta.duration_sec?.toFixed?.(2) ?? 'N/A'}s`,
            sampleRate: `${meta.original_sample_rate} -> ${meta.processed_sample_rate} Hz`,
            channels: `${meta.original_channels} -> Mono`,
            analyzedWindow:
              aasistResult.analysis_mode === 'full_recording' && (aasistResult.window_count || 1) > 1
                ? `${aasistResult.analyzed_duration_sec?.toFixed?.(2)}s (${Math.round((aasistResult.coverage_ratio ?? 1) * 100)}% · ${aasistResult.window_count} win)`
                : meta.was_trimmed
                ? `First ~4.04s (${Math.round((aasistResult.coverage_ratio ?? 1) * 100)}%)`
                : meta.was_padded
                ? 'Padded to 64,600 (100%)'
                : '64,600 samples (100%)',
            fileSize: selectedFile?.size ? formatFileSize(selectedFile.size) : 'N/A',
          },
        ],
        resultRows: [
          ['AASIST Prediction', `${String(aasistResult.result).toUpperCase()} (model prediction)`],
          ['Rule-Based Risk', risk.label],
          ['Raw Bonafide Logit', aasistResult.raw_score.toFixed(4)],
          ['Raw Spoof Logit', aasistResult.spoof_logit.toFixed(4)],
          ['Logit Margin', aasistResult.logit_margin.toFixed(4)],
          ['CPU Processing Time', `${Math.round(aasistResult.processing_time_ms)} ms`],
        ],
        whyBullets: buildWhyThisResult({
          mode: 'detection',
          detection: aasistResult,
          acoustics,
        }),
        acousticRows,
        qualityRows: buildAudioQualityPdfRows(aasistResult.audio_quality),
        waveformImageDataUrl: waveformImgUrl,
        spectrogramImageDataUrl: spectrogramImgUrl,
        technicalRows: [
          ['AASIST Model', `${aasistResult.model?.name} (${aasistResult.model?.version})`],
          ['Pipeline Version', `${aasistResult.model?.pipeline_version || 'phase12-v1'} (${aasistResult.analysis_mode || 'first_window'})`],
          ['Limitations', aasistResult.limitations],
        ],
      },
      {
        isAuthenticated,
        userName: isAuthenticated ? resolveDisplayUsername(user, profile, session) : 'Guest',
        shareOnMobile: true,
      }
    );
  };

  const handleSaveToHistory = async () => {
    if (!isAuthenticated || !accessToken || !aasistResult?.receipt_token) return;
    setSavingHistory(true);
    try {
      const saved = await saveAnalysisToHistory(accessToken, {
        receiptToken: aasistResult.receipt_token,
        measuredAcoustics: acoustics,
      });
      setSavedHistoryStatus(
        saved?.created ? 'Saved to Supabase history.' : 'Already saved in history.'
      );
    } catch (err) {
      setAnalysisError(err?.message || 'Unable to save record right now.');
    } finally {
      setSavingHistory(false);
    }
  };

  return (
    <div className="vg-page-bg text-white pt-24 pb-16">
      <div className="page-shell relative z-10 max-w-6xl mx-auto">
        <div className="flex flex-wrap items-center gap-2 text-sm text-white/75 mb-6">
          <Link to="/home" className="hover:text-white transition">Home</Link>
          <ChevronRight className="h-4 w-4" />
          <Link to="/features" className="hover:text-white transition">Features</Link>
          <ChevronRight className="h-4 w-4" />
          <span className="text-white font-semibold">AI Voice Detection</span>
        </div>

        <div className="light-band-glass p-6 sm:p-8 mb-8">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div>
              <div className="eyebrow mb-2">Feature 01 · AASIST Anti-Spoofing</div>
              <h1 className="text-3xl sm:text-4xl font-display font-bold text-white flex items-center gap-3">
                <Shield className="h-9 w-9 text-brand-300" />
                AI Voice Deepfake Detection
              </h1>
              <p className="mt-2 text-white/85 max-w-2xl text-sm sm:text-base">
                Evaluates speech using the pretrained AASIST neural model via FastAPI and displays
                supplementary browser acoustic measurements with PDF report export.
              </p>
            </div>

            <Link to="/quick-analysis" className="btn-secondary text-sm self-start md:self-auto">
              <Layers className="h-4 w-4" /> Quick Voice Analysis
            </Link>
          </div>
        </div>

        <div className="mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl glass-card px-4 py-3 text-xs">
          <div className="text-white/80">
            <strong className="text-white">AASIST Scan Mode:</strong> Baseline (~4.04s) preserves lowest false-positive rate; use Full Recording to inspect splices past 4.04s.
          </div>
          <div className="inline-flex rounded-lg bg-black/40 border border-white/10 p-1 self-start sm:self-auto flex-shrink-0">
            <button
              type="button"
              onClick={() => setScanMode('first_window')}
              className={`px-3 py-1 rounded-md font-semibold transition ${
                scanMode === 'first_window' ? 'bg-brand-500 text-white' : 'text-white/70 hover:text-white'
              }`}
            >
              Baseline (~4.04s)
            </button>
            <button
              type="button"
              onClick={() => setScanMode('full_recording')}
              className={`px-3 py-1 rounded-md font-semibold transition ${
                scanMode === 'full_recording' ? 'bg-brand-500 text-white' : 'text-white/70 hover:text-white'
              }`}
            >
              Full Recording
            </button>
          </div>
        </div>

        <div className="grid md:grid-cols-3 gap-6 mb-8">
          <div className="glass-card p-6 flex flex-col justify-between">
            <div>
              <div className="flex items-center gap-2 text-white font-semibold mb-2">
                <Upload className="h-5 w-5 text-brand-300" />
                Upload Audio File
              </div>
              <p className="text-xs text-white/75 mb-4">
                Supports WAV, WebM, MP3, OGG, M4A, and FLAC up to 15 MB.
              </p>
            </div>
            <label className="btn-secondary text-center cursor-pointer py-2.5 text-sm">
              Select Audio
              <input
                type="file"
                accept={SUPPORTED_AUDIO_ACCEPT}
                onChange={handleFileUpload}
                className="hidden"
              />
            </label>
          </div>

          <div className="glass-card p-6 flex flex-col justify-between">
            <div>
              <div className="flex items-center gap-2 text-white font-semibold mb-2">
                <Mic className="h-5 w-5 text-brand-300" />
                Record Speech
              </div>
              <p className="text-xs text-white/75 mb-4">
                Capture speech via microphone (WebM/Opus or Safari MP4/AAC).
              </p>
            </div>
            {isRecording ? (
              <button
                type="button"
                onClick={stopRecording}
                className="btn bg-red-600 hover:bg-red-700 text-white py-2.5 text-sm animate-pulse"
              >
                <Square className="h-4 w-4 fill-white" /> Stop Recording
              </button>
            ) : (
              <button type="button" onClick={startRecording} className="btn-primary py-2.5 text-sm">
                <Mic className="h-4 w-4" /> Start Recording
              </button>
            )}
          </div>

          <div className="glass-card p-6 flex flex-col justify-between">
            <div>
              <div className="flex items-center gap-2 text-white font-semibold mb-2">
                <Radio className={`h-5 w-5 ${isLiveMicMode ? 'text-red-400 animate-pulse' : 'text-brand-300'}`} />
                Live Mic Level Monitor
              </div>
              <p className="text-xs text-white/75 mb-2">
                Check microphone input energy before recording.
              </p>
              {isLiveMicMode && (
                <div className="h-2 w-full bg-white/15 rounded-full overflow-hidden mb-3">
                  <div
                    className="h-full bg-brand-400 transition-all duration-75"
                    style={{ width: `${liveMeter}%` }}
                  />
                </div>
              )}
            </div>
            {isLiveMicMode ? (
              <button type="button" onClick={stopLiveMic} className="btn-secondary py-2.5 text-sm">
                <Square className="h-4 w-4" /> Stop Live Monitor
              </button>
            ) : (
              <button type="button" onClick={startLiveMic} className="btn-secondary py-2.5 text-sm">
                <Radio className="h-4 w-4" /> Open Live Monitor
              </button>
            )}
          </div>
        </div>

        {audioSource && (
          <div className="glass-card p-4 mb-8 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={togglePlayback}
                aria-label={isPlaying ? 'Pause audio' : 'Play audio'}
                className="h-11 w-11 rounded-full bg-brand-500 hover:bg-brand-600 text-white flex items-center justify-center transition flex-shrink-0"
              >
                {isPlaying ? <Pause className="h-5 w-5" /> : <Play className="h-5 w-5 ml-0.5" />}
              </button>
              <div className="min-w-0">
                <div className="text-sm font-semibold text-white truncate">{fileName}</div>
                <div className="text-xs text-white/70">
                  {audioBuffer ? `${audioBuffer.duration.toFixed(2)}s · ${audioBuffer.sampleRate} Hz` : ''}
                </div>
              </div>
              <audio
                ref={audioRef}
                src={audioSource}
                onEnded={() => setIsPlaying(false)}
                className="hidden"
              />
            </div>
            <button
              type="button"
              onClick={() => selectedFile && runRealAnalysis(selectedFile, durationMs)}
              disabled={!selectedFile || isAnalyzing}
              className="btn-secondary py-2 px-4 text-xs"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Re-Analyze
            </button>
          </div>
        )}

        {analysisError && (
          <div
            role="alert"
            className="mb-6 p-4 rounded-xl bg-red-500/20 border border-red-400/40 text-red-100 text-sm flex items-start gap-2.5"
          >
            <AlertTriangle className="h-5 w-5 flex-shrink-0 mt-0.5" />
            <span>{analysisError}</span>
          </div>
        )}

        {isAnalyzing && (
          <div className="glass-card p-12 text-center space-y-3">
            <div className="h-10 w-10 border-4 border-brand-400 border-t-transparent rounded-full animate-spin mx-auto mb-4" />
            <h3 className="text-lg font-semibold text-white">Running Pretrained AASIST Inference...</h3>
            <p className="text-sm text-white/75 mt-1">
              Preprocessing to 16 kHz mono and scoring audio on CPU...
            </p>
            <button
              type="button"
              onClick={cancelInFlight}
              className="btn-secondary text-xs py-2 px-4 inline-flex"
            >
              Cancel Analysis
            </button>
          </div>
        )}

        {!isAnalyzing && aasistResult && (
          <motion.div initial={{ opacity: 0, y: 15 }} animate={{ opacity: 1, y: 0 }} className="space-y-6">
            <DetectionResultCard
              analysis={aasistResult}
              acoustics={acoustics}
              analyzedAt={analyzedAt}
              onDownloadReport={handleDownloadPdf}
              onSaveToHistory={isAuthenticated ? handleSaveToHistory : null}
              savingHistory={savingHistory}
              savedHistoryStatus={savedHistoryStatus}
              isAuthenticated={isAuthenticated}
            />

            {dspMetrics && (
              <div className="glass-card p-6 space-y-5">
                <div className="text-xs text-white/80">
                  <strong>Supplementary Client-Side Acoustic Metrics (Non-AASIST DSP Heuristics):</strong>{' '}
                  Measured in the browser for reference; neural verdict above comes solely from AASIST.
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                  <div className="p-4 rounded-xl bg-black/25 border border-white/10 text-center">
                    <div className="text-xs text-white/65 mb-1">Spectral Rolloff</div>
                    <div className="text-lg font-bold text-white">{dspMetrics.metrics.spectralRolloff}</div>
                  </div>
                  <div className="p-4 rounded-xl bg-black/25 border border-white/10 text-center">
                    <div className="text-xs text-white/65 mb-1">&gt;8kHz Energy</div>
                    <div className="text-lg font-bold text-white">{dspMetrics.metrics.highFreqEnergyRatio}</div>
                  </div>
                  <div className="p-4 rounded-xl bg-black/25 border border-white/10 text-center">
                    <div className="text-xs text-white/65 mb-1">Pitch Variance (ZCR)</div>
                    <div className="text-lg font-bold text-white">{dspMetrics.metrics.pitchMicroVariance}</div>
                  </div>
                  <div className="p-4 rounded-xl bg-black/25 border border-white/10 text-center">
                    <div className="text-xs text-white/65 mb-1">Phase Coherence</div>
                    <div className="text-lg font-bold text-white">{dspMetrics.metrics.phaseCoherence}</div>
                  </div>
                </div>

                <div className="space-y-2.5">
                  <h3 className="text-sm font-bold text-white flex items-center gap-2">
                    <Activity className="h-4 w-4 text-brand-300" />
                    Browser Signal Observations
                  </h3>
                  {dspMetrics.anomalies.map((anomaly) => (
                    <div
                      key={anomaly.id}
                      className="p-3.5 rounded-xl border border-white/10 flex items-start gap-3 bg-black/25"
                    >
                      {anomaly.severity === 'high' ? (
                        <AlertTriangle className="h-4 w-4 text-red-300 flex-shrink-0 mt-0.5" />
                      ) : anomaly.severity === 'medium' ? (
                        <Zap className="h-4 w-4 text-amber-300 flex-shrink-0 mt-0.5" />
                      ) : (
                        <CheckCircle2 className="h-4 w-4 text-brand-300 flex-shrink-0 mt-0.5" />
                      )}
                      <div>
                        <div className="font-semibold text-xs text-white">{anomaly.title}</div>
                        <div className="text-xs text-white/75 mt-0.5">{anomaly.description}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </motion.div>
        )}

        {!audioSource && !isAnalyzing && (
          <div className="glass-card p-10 text-center border-dashed">
            <Shield className="h-12 w-12 text-brand-300 mx-auto mb-4" />
            <h3 className="text-lg font-bold text-white">No Audio Loaded</h3>
            <p className="text-sm text-white/75 mt-1 max-w-md mx-auto mb-6">
              Upload a voice recording or record from your microphone above to run real pretrained
              AASIST anti-spoofing analysis.
            </p>
            <Link to="/quick-analysis" className="btn-primary text-sm">
              Open Unified Quick Voice Analysis
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}
