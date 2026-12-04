import { useState, useRef, useEffect, useCallback } from 'react';
import { motion } from 'framer-motion';
import { Link } from 'react-router-dom';
import {
  AudioLines,
  Play,
  Pause,
  ChevronRight,
  Layers,
  ArrowRightLeft,
  Fingerprint,
  Shield,
  Download,
  AlertTriangle,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import {
  decodeAudioFile,
  calculateWaveformData,
  compareAudioTracks,
} from '../../utils/audioAnalysis';
import { validateAudioFile } from '../../services/detectionApi';
import { SPEAKER_MIN_DURATION_SEC, verifySpeakersWithEcapa } from '../../services/speakerApi';
import { analyzeCombinedVoices } from '../../services/combinedApi';
import { saveAnalysisToHistory } from '../../services/historyApi';
import {
  buildAudioQualityPdfRows,
  downloadVoiceGuardPdf,
  renderWaveformSnapshotDataUrl,
} from '../../utils/pdfReport';
import { buildWhyThisResult } from '../../utils/resultExplanation';
import { formatFileSize } from '../../utils';
import SpeakerAudioSlot from '../../components/SpeakerAudioSlot';
import SpeakerResultCard from '../../components/SpeakerResultCard';
import CombinedResultCard from '../../components/CombinedResultCard';
import { resolveDisplayUsername } from '../HomePage';

export default function AudioComparisonFeature() {
  const { user, profile, session, accessToken, isAuthenticated } = useAuth();
  const { isAuthenticatedTheme } = useTheme();

  const [trackA, setTrackA] = useState(null);
  const [trackB, setTrackB] = useState(null);
  const [waveA, setWaveA] = useState(null);
  const [waveB, setWaveB] = useState(null);
  const [comparison, setComparison] = useState(null);

  const [neuralMode, setNeuralMode] = useState(null); // 'speaker_verification' | 'combined'
  const [neuralResult, setNeuralResult] = useState(null);
  const [analyzedAt, setAnalyzedAt] = useState(null);
  const [runningNeural, setRunningNeural] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [savingHistory, setSavingHistory] = useState(false);
  const [savedHistoryStatus, setSavedHistoryStatus] = useState('');

  const [isPlayingSync, setIsPlayingSync] = useState(false);
  const audioRefA = useRef(null);
  const audioRefB = useRef(null);
  const abortRef = useRef(null);
  const requestIdRef = useRef(0);

  const stopSyncPlayback = useCallback(() => {
    if (audioRefA.current) audioRefA.current.pause();
    if (audioRefB.current) audioRefB.current.pause();
    setIsPlayingSync(false);
  }, []);

  const cancelInFlight = useCallback(() => {
    requestIdRef.current += 1;
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setRunningNeural(false);
  }, []);

  useEffect(() => {
    return () => {
      if (abortRef.current) abortRef.current.abort();
      if (audioRefA.current) audioRefA.current.pause();
      if (audioRefB.current) audioRefB.current.pause();
    };
  }, []);

  useEffect(() => {
    const u = trackA?.url;
    return () => {
      if (u) URL.revokeObjectURL(u);
    };
  }, [trackA?.url]);

  useEffect(() => {
    const u = trackB?.url;
    return () => {
      if (u) URL.revokeObjectURL(u);
    };
  }, [trackB?.url]);

  const handleSelectTrack = async (slot, file, durationMs = null) => {
    const err = validateAudioFile(file, durationMs, { minDurationSec: 0.1 });
    if (err) {
      setErrorMsg(err);
      return;
    }
    cancelInFlight();
    stopSyncPlayback();
    setErrorMsg('');
    setNeuralResult(null);
    setNeuralMode(null);
    setAnalyzedAt(null);
    setSavedHistoryStatus('');

    let buffer = null;
    let wave = null;
    try {
      buffer = await decodeAudioFile(file);
      wave = calculateWaveformData(buffer, 100);
    } catch {
      buffer = null;
    }

    const nextSlot = {
      file,
      url: URL.createObjectURL(file),
      name: file.name,
      size: file.size,
      durationMs: Number.isFinite(durationMs)
        ? durationMs
        : buffer
        ? buffer.duration * 1000
        : null,
      buffer,
    };

    if (slot === 'A') {
      setTrackA(nextSlot);
      setWaveA(wave);
      if (buffer && trackB?.buffer) setComparison(compareAudioTracks(buffer, trackB.buffer));
      else setComparison(null);
    } else {
      setTrackB(nextSlot);
      setWaveB(wave);
      if (trackA?.buffer && buffer) setComparison(compareAudioTracks(trackA.buffer, buffer));
      else setComparison(null);
    }
  };

  const toggleSyncPlay = () => {
    if (!audioRefA.current || !audioRefB.current) return;
    if (isPlayingSync) {
      audioRefA.current.pause();
      audioRefB.current.pause();
      setIsPlayingSync(false);
    } else {
      audioRefA.current.currentTime = 0;
      audioRefB.current.currentTime = 0;
      Promise.all([audioRefA.current.play(), audioRefB.current.play()])
        .then(() => setIsPlayingSync(true))
        .catch(() => {});
    }
  };

  const runBackendVerification = async (mode) => {
    if (!trackA?.file || !trackB?.file) {
      setErrorMsg('Please load both Audio Track A and Audio Track B first.');
      return;
    }
    const check1 = validateAudioFile(trackA.file, trackA.durationMs, {
      minDurationSec: SPEAKER_MIN_DURATION_SEC,
    });
    const check2 = validateAudioFile(trackB.file, trackB.durationMs, {
      minDurationSec: SPEAKER_MIN_DURATION_SEC,
    });
    if (check1 || check2) {
      setErrorMsg(check1 || check2);
      return;
    }

    if (abortRef.current) abortRef.current.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const reqId = ++requestIdRef.current;

    setRunningNeural(true);
    setErrorMsg('');
    setNeuralMode(mode);
    setNeuralResult(null);
    setSavedHistoryStatus('');

    try {
      const res =
        mode === 'speaker_verification'
          ? await verifySpeakersWithEcapa(trackA.file, trackB.file, {
              duration1Ms: trackA.durationMs,
              duration2Ms: trackB.durationMs,
              signal: controller.signal,
            })
          : await analyzeCombinedVoices(trackA.file, trackB.file, {
              duration1Ms: trackA.durationMs,
              duration2Ms: trackB.durationMs,
              signal: controller.signal,
            });
      if (requestIdRef.current !== reqId) return;
      setNeuralResult(res);
      setAnalyzedAt(new Date().toISOString());
    } catch (err) {
      if (err?.name === 'AbortError' || requestIdRef.current !== reqId) return;
      setErrorMsg(err?.message || 'Backend neural comparison failed.');
    } finally {
      if (requestIdRef.current === reqId) setRunningNeural(false);
    }
  };

  const handleDownloadComparisonPdf = async () => {
    const waveSnapshot = renderWaveformSnapshotDataUrl(
      (waveB || waveA)?.waveform,
      { isAuthenticated: isAuthenticatedTheme }
    );

    const acousticRows = comparison
      ? [
          ['Duration Delta', `${comparison.durationDiff}s`],
          ['Peak Amplitude Diff', `${comparison.peakDiff} dBFS`],
          [
            '16-Band DSP Spectral Cosine (Non-Biometric)',
            String((1 - (comparison.verification.distance ?? 1)).toFixed(3)),
          ],
        ]
      : [];

    let resultRows = [['Signal Comparison', 'Dual-track acoustic comparison computed cleanly']];
    let whyBullets = [
      'Signal metrics measure duration delta, RMS amplitude difference, and spectral distribution across Track A and Track B.',
    ];
    let technicalRows = [['Signal Method', 'Web Audio API dual-channel comparative metrics']];

    let qualityRows = [];
    if (neuralResult && neuralMode === 'speaker_verification') {
      resultRows = [
        ['ECAPA Prediction', neuralResult.result === 'same_speaker' ? 'Same Speaker' : 'Different Speaker'],
        ['Reliability Status', `${neuralResult.reliability_status || 'reliable'}${neuralResult.is_inconclusive ? ' (caution)' : ''}`],
        ['Cosine Similarity', neuralResult.cosine_similarity.toFixed(4)],
        ['Decision Threshold', neuralResult.threshold.toFixed(2)],
      ];
      whyBullets = buildWhyThisResult({ mode: 'speaker_verification', speaker: neuralResult });
      qualityRows = [
        ...buildAudioQualityPdfRows(neuralResult.audio1_quality, 'Track A'),
        ...buildAudioQualityPdfRows(neuralResult.audio2_quality, 'Track B'),
      ];
      technicalRows = [
        ['ECAPA Model', `${neuralResult.model?.name} (${neuralResult.model?.version})`],
        ['Pipeline Version', neuralResult.model?.pipeline_version || 'phase12-v1'],
      ];
    } else if (neuralResult && neuralMode === 'combined') {
      resultRows = [
        ['Combined Rule Assessment', `${neuralResult.combined_assessment} (${neuralResult.risk_level})`],
        ['Reliability Status', `${neuralResult.reliability_status || 'reliable'}${neuralResult.is_inconclusive ? ' (inconclusive)' : ''}`],
        ['Reference AASIST', `${neuralResult.reference_authenticity?.result} (${neuralResult.reference_authenticity?.raw_score?.toFixed?.(4)})`],
        ['Suspected AASIST', `${neuralResult.suspected_authenticity?.result} (${neuralResult.suspected_authenticity?.raw_score?.toFixed?.(4)})`],
        ['ECAPA Cosine', `${neuralResult.speaker_verification?.cosine_similarity?.toFixed?.(4)} vs ${neuralResult.speaker_verification?.threshold?.toFixed?.(2)}`],
      ];
      whyBullets = buildWhyThisResult({ mode: 'combined', combined: neuralResult });
      qualityRows = [
        ...buildAudioQualityPdfRows(neuralResult.audio1_quality, 'Track A'),
        ...buildAudioQualityPdfRows(neuralResult.audio2_quality, 'Track B'),
      ];
      technicalRows = [
        ['Models', `${neuralResult.models?.aasist?.name} + ${neuralResult.models?.ecapa?.name}`],
        ['Pipeline Version', neuralResult.models?.pipeline_version || 'phase12-v1'],
        ['Limitations', neuralResult.limitations],
      ];
    }

    await downloadVoiceGuardPdf(
      {
        type: neuralMode || 'comparison',
        analyzedAt: analyzedAt || new Date().toISOString(),
        audioRows: [
          trackA && {
            role: 'Track A (Reference)',
            filename: trackA.name,
            format: trackA.name.split('.').pop(),
            duration: trackA.durationMs ? `${(trackA.durationMs / 1000).toFixed(2)}s` : 'N/A',
            fileSize: formatFileSize(trackA.size),
          },
          trackB && {
            role: 'Track B (Comparison)',
            filename: trackB.name,
            format: trackB.name.split('.').pop(),
            duration: trackB.durationMs ? `${(trackB.durationMs / 1000).toFixed(2)}s` : 'N/A',
            fileSize: formatFileSize(trackB.size),
          },
        ].filter(Boolean),
        resultRows,
        whyBullets,
        acousticRows,
        qualityRows,
        waveformImageDataUrl: waveSnapshot,
        technicalRows,
      },
      {
        isAuthenticated,
        userName: isAuthenticated ? resolveDisplayUsername(user, profile, session) : 'Guest',
        shareOnMobile: true,
      }
    );
  };

  const handleSaveToHistory = async () => {
    if (!isAuthenticated || !accessToken || !neuralResult?.receipt_token) return;
    setSavingHistory(true);
    try {
      const saved = await saveAnalysisToHistory(accessToken, {
        receiptToken: neuralResult.receipt_token,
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
          <span className="text-white font-semibold">Audio Comparison</span>
        </div>

        <div className="light-band-glass p-6 sm:p-8 mb-8">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div>
              <div className="eyebrow mb-2">Feature 04 · Dual Comparison &amp; Neural Match</div>
              <h1 className="text-3xl sm:text-4xl font-display font-bold text-white flex items-center gap-3">
                <AudioLines className="h-9 w-9 text-brand-300" />
                Side-by-Side Audio Comparison
              </h1>
              <p className="mt-2 text-white/85 max-w-2xl text-sm sm:text-base">
                Compare dual waveforms, synchronized playback, signal differentials, and optionally
                run real backend ECAPA speaker verification or Combined AASIST + ECAPA analysis.
              </p>
            </div>

            <Link to="/quick-analysis" className="btn-secondary text-sm self-start md:self-auto">
              <Layers className="h-4 w-4" /> Quick Voice Analysis
            </Link>
          </div>
        </div>

        <div className="grid lg:grid-cols-2 gap-6 mb-6">
          <SpeakerAudioSlot
            inputId="ac-track-a"
            title="Track A (Reference Audio)"
            badgeText="Channel A"
            accentClass="bg-brand-500/20 text-brand-300"
            icon={AudioLines}
            slotState={trackA}
            onSelectFile={(f, ms) => handleSelectTrack('A', f, ms)}
            onRemove={() => {
              cancelInFlight();
              stopSyncPlayback();
              setTrackA(null);
              setWaveA(null);
              setComparison(null);
              setNeuralResult(null);
              setNeuralMode(null);
              setAnalyzedAt(null);
            }}
            onDurationResolved={(ms) =>
              setTrackA((prev) => (prev ? { ...prev, durationMs: ms } : prev))
            }
            onRecordingStarted={() => setErrorMsg('')}
            onError={(msg) => setErrorMsg(msg)}
            uploadPrompt="Upload or Record Track A"
            roleLabel="Track A"
          />

          <SpeakerAudioSlot
            inputId="ac-track-b"
            title="Track B (Comparison Audio)"
            badgeText="Channel B"
            accentClass="bg-amber-500/20 text-amber-300"
            icon={Shield}
            slotState={trackB}
            onSelectFile={(f, ms) => handleSelectTrack('B', f, ms)}
            onRemove={() => {
              cancelInFlight();
              stopSyncPlayback();
              setTrackB(null);
              setWaveB(null);
              setComparison(null);
              setNeuralResult(null);
              setNeuralMode(null);
              setAnalyzedAt(null);
            }}
            onDurationResolved={(ms) =>
              setTrackB((prev) => (prev ? { ...prev, durationMs: ms } : prev))
            }
            onRecordingStarted={() => setErrorMsg('')}
            onError={(msg) => setErrorMsg(msg)}
            uploadPrompt="Upload or Record Track B"
            roleLabel="Track B"
          />
        </div>

        {trackA && trackB && (
          <div className="glass-card p-5 mb-6 space-y-4">
            <audio
              ref={audioRefA}
              src={trackA.url}
              onEnded={() => setIsPlayingSync(false)}
              className="hidden"
            />
            <audio
              ref={audioRefB}
              src={trackB.url}
              onEnded={() => setIsPlayingSync(false)}
              className="hidden"
            />

            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={toggleSyncPlay}
                className="btn-secondary py-2.5 px-4 text-xs"
              >
                {isPlayingSync ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                {isPlayingSync ? 'Pause Synchronized Playback' : 'Play Both Tracks in Sync'}
              </button>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => runBackendVerification('speaker_verification')}
                  disabled={runningNeural}
                  className="btn-secondary py-2.5 px-4 text-xs"
                >
                  <Fingerprint className="h-4 w-4" />
                  {runningNeural && neuralMode === 'speaker_verification'
                    ? 'Verifying...'
                    : 'Run ECAPA Speaker Verification'}
                </button>
                <button
                  type="button"
                  onClick={() => runBackendVerification('combined')}
                  disabled={runningNeural}
                  className="btn-primary py-2.5 px-4 text-xs"
                >
                  <Layers className="h-4 w-4" />
                  {runningNeural && neuralMode === 'combined'
                    ? 'Analyzing...'
                    : 'Run Combined Analysis'}
                </button>
                {runningNeural && (
                  <button
                    type="button"
                    onClick={cancelInFlight}
                    className="btn-secondary py-2.5 px-3 text-xs"
                  >
                    Cancel
                  </button>
                )}
              </div>
            </div>

            {errorMsg && (
              <div
                role="alert"
                className="p-3 rounded-xl bg-red-500/20 border border-red-400/40 text-red-100 text-xs flex items-start gap-2"
              >
                <AlertTriangle className="h-4 w-4 flex-shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
            )}
          </div>
        )}

        {comparison && (
          <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="space-y-6 mb-8">
            <div className="glass-card p-6">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <h3 className="text-lg font-bold text-white flex items-center gap-2">
                  <ArrowRightLeft className="h-5 w-5 text-brand-300" />
                  Measured Comparative Signal Metrics
                </h3>
                {!neuralResult && (
                  <button
                    type="button"
                    onClick={handleDownloadComparisonPdf}
                    className="btn-secondary py-2 px-4 text-xs"
                  >
                    <Download className="h-4 w-4" /> Download PDF Report
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="p-4 rounded-xl border border-white/15 bg-black/25 text-center">
                  <div className="text-xs text-white/65 mb-1">Duration Delta</div>
                  <div className="text-xl font-bold text-white">{comparison.durationDiff}s</div>
                </div>
                <div className="p-4 rounded-xl border border-white/15 bg-black/25 text-center">
                  <div className="text-xs text-white/65 mb-1">Peak Amplitude Diff</div>
                  <div className="text-xl font-bold text-white">{comparison.peakDiff} dBFS</div>
                </div>
                <div className="p-4 rounded-xl border border-white/15 bg-black/25 text-center">
                  <div className="text-xs text-white/65 mb-1">16-Band DSP Cosine (Non-Biometric)</div>
                  <div className="text-xl font-bold text-brand-300">
                    {(1 - (comparison.verification.distance ?? 1)).toFixed(3)}
                  </div>
                </div>
              </div>
            </div>
          </motion.div>
        )}

        {neuralResult && neuralMode === 'speaker_verification' && (
          <SpeakerResultCard
            verification={neuralResult}
            analyzedAt={analyzedAt}
            onDownloadReport={handleDownloadComparisonPdf}
            onSaveToHistory={isAuthenticated ? handleSaveToHistory : null}
            savingHistory={savingHistory}
            savedHistoryStatus={savedHistoryStatus}
            isAuthenticated={isAuthenticated}
          />
        )}

        {neuralResult && neuralMode === 'combined' && (
          <CombinedResultCard
            analysis={neuralResult}
            analyzedAt={analyzedAt}
            onDownloadReport={handleDownloadComparisonPdf}
            onSaveToHistory={isAuthenticated ? handleSaveToHistory : null}
            savingHistory={savingHistory}
            savedHistoryStatus={savedHistoryStatus}
            isAuthenticated={isAuthenticated}
          />
        )}
      </div>
    </div>
  );
}
