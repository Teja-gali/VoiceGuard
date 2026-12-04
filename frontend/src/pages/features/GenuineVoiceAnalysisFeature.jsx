import { useState, useRef, useEffect, useCallback } from 'react';
import { motion } from 'framer-motion';
import { Link } from 'react-router-dom';
import {
  Brain,
  Upload,
  Mic,
  Square,
  Play,
  Pause,
  RotateCcw,
  Activity,
  HeartPulse,
  ChevronRight,
  AlertTriangle,
  Layers,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import {
  decodeAudioFile,
  analyzeGenuineBiomarkers,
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

export default function GenuineVoiceAnalysisFeature() {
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
  const [biomarkers, setBiomarkers] = useState(null);
  const [acoustics, setAcoustics] = useState(null);
  const [waveformImgUrl, setWaveformImgUrl] = useState(null);
  const [spectrogramImgUrl, setSpectrogramImgUrl] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [savingHistory, setSavingHistory] = useState(false);
  const [savedHistoryStatus, setSavedHistoryStatus] = useState('');
  const [isPlaying, setIsPlaying] = useState(false);
  const [scanMode, setScanMode] = useState('first_window');

  const audioRef = useRef(null);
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

  useEffect(() => {
    return () => {
      if (abortRef.current) abortRef.current.abort();
      if (audioRef.current) audioRef.current.pause();
    };
  }, []);

  useEffect(() => {
    return () => {
      if (audioSource) URL.revokeObjectURL(audioSource);
    };
  }, [audioSource]);

  const runRealAnalysis = useCallback(
    async (file, knownDurationMs = null) => {
      const validationErr = validateAudioFile(file, knownDurationMs);
      if (validationErr) {
        setErrorMsg(validationErr);
        return;
      }

      if (abortRef.current) abortRef.current.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const reqId = ++requestIdRef.current;
      setSelectedFile(file);
      setFileName(file.name);
      setDurationMs(Number.isFinite(knownDurationMs) ? knownDurationMs : null);
      setErrorMsg('');
      setAasistResult(null);
      setAnalyzedAt(null);
      setBiomarkers(null);
      setAcoustics(null);
      setWaveformImgUrl(null);
      setSpectrogramImgUrl(null);
      setAudioBuffer(null);
      setSavedHistoryStatus('');
      setAudioSource(URL.createObjectURL(file));

      setIsAnalyzing(true);
      try {
        const [backendRes, decoded] = await Promise.all([
          analyzeAudioWithAasist(file, {
            durationMs: knownDurationMs,
            signal: controller.signal,
            analysisMode: scanMode,
          }),
          decodeAudioFile(file).catch(() => null),
        ]);
        if (requestIdRef.current !== reqId) return;

        setAasistResult(backendRes);
        setAnalyzedAt(new Date().toISOString());

        if (decoded) {
          setAudioBuffer(decoded);
          setBiomarkers(analyzeGenuineBiomarkers(decoded));
          setAcoustics(measureDecodedAcousticStats(decoded));
          const wave = calculateWaveformData(decoded, 100);
          const spec = computeSpectrogram(decoded, 512, 96);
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
        if (err?.name === 'AbortError' || requestIdRef.current !== reqId) return;
        setErrorMsg(err?.message || 'Genuine voice backend analysis failed.');
      } finally {
        if (requestIdRef.current === reqId) {
          setIsAnalyzing(false);
        }
      }
    },
    [isAuthenticatedTheme, scanMode]
  );

  const { isRecording, startRecording, stopRecording } = useMicrophoneRecorder({
    onRecorded: (recordedFile, elapsedMs) => runRealAnalysis(recordedFile, elapsedMs),
    onError: (msg) => setErrorMsg(msg),
  });

  const handleFileUpload = async (e) => {
    const file = e.target.files?.[0];
    if (file) await runRealAnalysis(file, null);
    e.target.value = '';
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
    const acousticRows = [];
    if (biomarkers) {
      acousticRows.push(['Vocal Jitter (DSP)', String(biomarkers.jitter.value)]);
      acousticRows.push(['Vocal Shimmer (DSP)', String(biomarkers.shimmer.value)]);
      acousticRows.push(['Harmonics-to-Noise Ratio', String(biomarkers.hnr.value)]);
    }
    if (acoustics) {
      acousticRows.push(['RMS Energy', String(acoustics.rms_energy)]);
      acousticRows.push([
        'Estimated Pitch (F0)',
        acoustics.estimated_f0_hz !== null ? `~${acoustics.estimated_f0_hz} Hz` : 'Inconclusive',
      ]);
    }

    await downloadVoiceGuardPdf(
      {
        type: 'detection',
        analyzedAt,
        audioRows: [
          {
            role: 'Speech Sample',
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
          ['AASIST Authenticity Prediction', `${String(aasistResult.result).toUpperCase()} (model prediction)`],
          ['Rule-Based Risk', risk.label],
          ['Raw Bonafide Logit', aasistResult.raw_score.toFixed(4)],
          ['Raw Spoof Logit', aasistResult.spoof_logit.toFixed(4)],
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
      setErrorMsg(err?.message || 'Unable to save record right now.');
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
          <span className="text-white font-semibold">Genuine Voice Analysis</span>
        </div>

        <div className="light-band-glass p-6 sm:p-8 mb-8">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div>
              <div className="eyebrow mb-2">Feature 02 · AASIST Authenticity + Vocal Biomarkers</div>
              <h1 className="text-3xl sm:text-4xl font-display font-bold text-white flex items-center gap-3">
                <Brain className="h-9 w-9 text-brand-300" />
                Genuine Voice Analysis
              </h1>
              <p className="mt-2 text-white/85 max-w-2xl text-sm sm:text-base">
                Uses the real backend AASIST model for authenticity prediction and reports
                jitter, shimmer, harmonics-to-noise ratio (HNR), and formant resonances as separate
                measured signal properties.
              </p>
            </div>

            <Link to="/quick-analysis" className="btn-secondary text-sm self-start md:self-auto">
              <Layers className="h-4 w-4" /> Quick Voice Analysis
            </Link>
          </div>
        </div>

        <div className="mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl glass-card px-4 py-3 text-xs">
          <div className="text-white/80">
            <strong className="text-white">AASIST Scan Mode:</strong> Baseline (~4.04s) minimizes out-of-domain false alarms; switch to Full Recording to inspect splices past 4.04s.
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

        <div className="grid md:grid-cols-2 gap-6 mb-8">
          <div className="glass-card p-6 flex flex-col justify-between">
            <div>
              <div className="flex items-center gap-2 text-white font-semibold mb-2">
                <Upload className="h-5 w-5 text-brand-300" />
                Upload Speech Sample
              </div>
              <p className="text-xs text-white/75 mb-4">
                Upload clear conversational speech (WAV, WebM, MP3, OGG, M4A, FLAC up to 15 MB).
              </p>
            </div>
            <label className="btn-secondary text-center cursor-pointer py-2.5 text-sm">
              Choose File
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
                Live Vocal Capture
              </div>
              <p className="text-xs text-white/75 mb-4">
                Record directly via your microphone for AASIST prediction and biomarker extraction.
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
                <Mic className="h-4 w-4" /> Record Voice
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
                  {audioBuffer ? `${audioBuffer.duration.toFixed(2)}s duration · ${audioBuffer.sampleRate} Hz` : ''}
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
              className="btn-secondary text-xs py-2 px-4"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Re-Analyze
            </button>
          </div>
        )}

        {errorMsg && (
          <div
            role="alert"
            className="mb-6 p-4 rounded-xl bg-red-500/20 border border-red-400/40 text-red-100 text-sm flex items-start gap-2.5"
          >
            <AlertTriangle className="h-5 w-5 flex-shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        {isAnalyzing && (
          <div className="glass-card p-12 text-center space-y-3">
            <div className="h-10 w-10 border-4 border-brand-400 border-t-transparent rounded-full animate-spin mx-auto mb-4" />
            <h3 className="text-lg font-semibold text-white">Running AASIST &amp; Biomarker Inspection...</h3>
            <p className="text-sm text-white/75 mt-1">
              Analyzing speech authenticity on FastAPI backend and extracting measured signal stats...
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

            {biomarkers && (
              <>
                <div className="glass-card p-5">
                  <div className="text-xs font-bold uppercase tracking-wider text-brand-300 mb-1 flex items-center gap-2">
                    <HeartPulse className="h-4 w-4" />
                    Supplementary Measured Acoustic Biomarkers (Non-Neural Browser DSP)
                  </div>
                  <p className="text-xs text-white/80">
                    The measurements below summarize physical waveform perturbations separately from
                    AASIST neural anti-spoofing logits.
                  </p>
                </div>

                <div className="grid sm:grid-cols-3 gap-6">
                  {[
                    { title: 'Vocal Jitter (Pitch)', item: biomarkers.jitter, okText: 'Normal', badText: 'Elevated' },
                    { title: 'Amplitude Shimmer', item: biomarkers.shimmer, okText: 'Normal', badText: 'Irregular' },
                    { title: 'Harmonics-to-Noise', item: biomarkers.hnr, okText: 'Optimal', badText: 'Atypical' },
                  ].map(({ title, item, okText, badText }) => (
                    <div key={title} className="glass-card p-6">
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-xs font-bold uppercase tracking-wider text-white/70">
                          {title}
                        </span>
                        <span
                          className={`text-xs font-semibold px-2.5 py-0.5 rounded-full ${
                            item.isOptimal
                              ? 'bg-brand-500/25 text-white'
                              : 'bg-amber-500/25 text-amber-200'
                          }`}
                        >
                          {item.isOptimal ? okText : badText}
                        </span>
                      </div>
                      <div className="text-3xl font-bold text-white mb-2">{item.value}</div>
                      <p className="text-xs text-white/75 mb-2">{item.status}</p>
                      <div className="text-[11px] text-white/60 border-t border-white/15 pt-2">
                        Reference: {item.naturalRange}
                      </div>
                    </div>
                  ))}
                </div>

                <div className="glass-card p-6">
                  <h3 className="text-lg font-bold text-white mb-4 flex items-center gap-2">
                    <Activity className="h-5 w-5 text-brand-300" />
                    Measured Acoustic Formant Resonances
                  </h3>
                  <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    {biomarkers.formants.map((f, i) => (
                      <div key={i} className="p-4 rounded-xl border border-white/15 bg-black/25">
                        <div className="text-xs text-brand-300 font-semibold mb-1">{f.name}</div>
                        <div className="text-2xl font-bold text-white mb-1">{f.value}</div>
                        <div className="text-xs text-white/70">{f.description}</div>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}
          </motion.div>
        )}

        {!audioSource && !isAnalyzing && (
          <div className="glass-card p-10 text-center border-dashed">
            <Brain className="h-12 w-12 text-brand-300 mx-auto mb-4" />
            <h3 className="text-lg font-bold text-white">No Speech Sample Loaded</h3>
            <p className="text-sm text-white/75 mt-1 max-w-md mx-auto">
              Upload an audio clip or record your voice above for real AASIST authenticity analysis
              and acoustic biomarker measurements.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
