import { takeClip } from '../../utils/clipTransfer';
import { useState, useRef, useEffect, useCallback } from 'react';
import { motion } from 'framer-motion';
import { Link, useLocation } from 'react-router-dom';
import {
  AudioLines,
  Play,
  Pause,
  ArrowRight,
  Layers,
  ArrowRightLeft,
  Fingerprint,
  Shield,
  Download,
  Share2,
  AlertTriangle,
  Waves,
  Info,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useGuestTrial } from '../../context/GuestTrialContext';
import { useTheme } from '../../context/ThemeContext';
import { useAutoSaveWorkspace } from '../../hooks/useAutoSaveWorkspace';
import {
  decodeAudioFile,
  calculateWaveformData,
  computeSpectrogram,
  compareAudioTracks,
} from '../../utils/audioAnalysis';
import {
  getUploadLimitInfo,
  validateAudioFile,
  validateCombinedAudioPayload,
} from '../../services/detectionApi';
import { SPEAKER_MIN_DURATION_SEC, verifySpeakersWithEcapa } from '../../services/speakerApi';
import { analyzeCombinedVoices } from '../../services/combinedApi';
import {
  buildAudioQualityPdfRows,
  buildCompactVisualizationSnapshot,
  downloadVoiceGuardPdf,
  renderSpectrogramSnapshotDataUrl,
  renderWaveformSnapshotDataUrl,
} from '../../utils/pdfReport';
import { buildWhyThisResult, measureDecodedAcousticStats } from '../../utils/resultExplanation';
import { formatFileSize } from '../../utils';
import SpeakerAudioSlot from '../../components/SpeakerAudioSlot';
import AnalysisProgressPanel from '../../components/AnalysisProgressPanel';
import SpeakerResultCard from '../../components/SpeakerResultCard';
import CombinedResultCard from '../../components/CombinedResultCard';
import ListeningRoomHeader from '../../components/ListeningRoomHeader';
import ListeningErrorState from '../../components/ListeningErrorState';
import GuestAuthModal from '../../components/GuestAuthModal';
import { resolveDisplayUsername } from '../HomePage';

export default function AudioComparisonFeature() {
  const location = useLocation();
  const { user, profile, session, accessToken, isAuthenticated } = useAuth();
  const {
    quota: guestQuota,
    formatLabel: guestTrialLabel,
    applyQuotaPayload,
    refreshQuota,
  } = useGuestTrial();
  const { isAuthenticatedTheme } = useTheme();
  const workspace = useAutoSaveWorkspace(accessToken, isAuthenticated);
  const [authModalState, setAuthModalState] = useState({ open: false, reason: null });

  const openGuestAuthModal = useCallback((reason = 'exhausted') => {
    setAuthModalState({ open: true, reason });
  }, []);

  const [trackA, setTrackA] = useState(null);
  const [trackB, setTrackB] = useState(null);
  const [waveA, setWaveA] = useState(null);
  const [waveB, setWaveB] = useState(null);
  const [specA, setSpecA] = useState(null);
  const [specB, setSpecB] = useState(null);
  const [acousticsA, setAcousticsA] = useState(null);
  const [acousticsB, setAcousticsB] = useState(null);
  const [comparison, setComparison] = useState(null);

  const [scanMode, setScanMode] = useState('first_window');
  const [neuralMode, setNeuralMode] = useState(null); // 'speaker_verification' | 'combined'
  const [neuralResult, setNeuralResult] = useState(null);
  const [analyzedAt, setAnalyzedAt] = useState(null);
  const [runningNeural, setRunningNeural] = useState(false);
  const [progressStage, setProgressStage] = useState('validating');
  const [progressText, setProgressText] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [parentAnalysisId, setParentAnalysisId] = useState(
    location.state?.reanalyzeRecord?.id || null
  );
  const [reanalyzeNotice] = useState(
    location.state?.reanalyzeRecord
      ? `Re-analyzing comparison "${location.state.reanalyzeRecord.title || 'Saved Comparison'}": upload or record both audio tracks to create a new linked run.`
      : ''
  );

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

  const selection = useRef({ A: 0, B: 0 });
  const transferred = useRef(null);
  useEffect(() => () => {
    selection.current.A++;
    selection.current.B++;
  }, []);

  const handleSelectTrack = async (slot, file, durationMs = null) => {
    const err = validateAudioFile(file, durationMs, { minDurationSec: 0.1 });
    if (err) {
      setErrorMsg(err);
      return;
    }
    cancelInFlight();
    stopSyncPlayback();
    workspace.resetSaveState();
    setErrorMsg('');
    setNeuralResult(null);
    setNeuralMode(null);
    setAnalyzedAt(null);

    const version = ++selection.current[slot];
    let buffer = null;
    let wave = null;
    let spec = null;
    let ac = null;
    try {
      buffer = await decodeAudioFile(file);
      wave = calculateWaveformData(buffer, 120);
      spec = computeSpectrogram(buffer, 512, 80);
      ac = measureDecodedAcousticStats(buffer);
    } catch {
      buffer = null;
    }

    if (version !== selection.current[slot]) return;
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
      if (transferred.current !== file) transferred.current = null;
      setTrackA(nextSlot);
      setWaveA(wave);
      setSpecA(spec);
      setAcousticsA(ac);

    } else {
      setTrackB(nextSlot);
      setWaveB(wave);
      setSpecB(spec);
      setAcousticsB(ac);

    }
  };

  useEffect(() => {
    setComparison(trackA?.buffer && trackB?.buffer
      ? compareAudioTracks(trackA.buffer, trackB.buffer) : null);
  }, [trackA?.buffer, trackB?.buffer]);

  const clipKey = location.state?.clipKey;
  useEffect(() => {
    // Defer consumption until React finishes its StrictMode effect replay.
    let active = true;
    if (clipKey) queueMicrotask(() => {
      if (!active) return;
      const file = takeClip(clipKey, user?.id);
      if (file) {
        transferred.current = file;
        void handleSelectTrack('A', file);
      }
    });
    return () => { active = false; };
  }, [clipKey, user?.id]);

  const solo = (other) => {
    other.current?.pause();
    setIsPlayingSync(false);
  };
  const syncFinished = () => {
    if (audioRefA.current?.paused && audioRefB.current?.paused) setIsPlayingSync(false);
  };
  const toggleSyncPlay = () => {
    if (!audioRefA.current || !audioRefB.current) return;
    if (isPlayingSync) {
      audioRefA.current.pause();
      audioRefB.current.pause();
      setIsPlayingSync(false);
    } else {
      audioRefA.current.playbackRate = audioRefB.current.playbackRate = 1;
      audioRefA.current.currentTime = 0;
      audioRefB.current.currentTime = 0;
      Promise.all([audioRefA.current.play(), audioRefB.current.play()])
        .then(() => setIsPlayingSync(true))
        .catch(() => { stopSyncPlayback(); setErrorMsg("Could not play both clips together."); });
    }
  };

  const runBackendVerification = async (mode, { isReanalyze = false } = {}) => {
    if (!isAuthenticated && guestQuota?.exhausted) {
      openGuestAuthModal('exhausted');
      return;
    }
    if (!trackA?.file || !trackB?.file) {
      setErrorMsg('Please load both Audio 1 (Reference) and Audio 2 (Comparison) first.');
      return;
    }
    const combinedCheck = validateCombinedAudioPayload(trackA.file, trackB.file, {
      duration1Ms: trackA.durationMs,
      duration2Ms: trackB.durationMs,
      minDurationSec: SPEAKER_MIN_DURATION_SEC,
    });
    if (combinedCheck) {
      setErrorMsg(combinedCheck);
      return;
    }

    if (abortRef.current) abortRef.current.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const reqId = ++requestIdRef.current;

    const priorId = isReanalyze ? workspace.savedRecord?.id || parentAnalysisId : parentAnalysisId;
    workspace.resetSaveState();
    setRunningNeural(true);
    setProgressStage('validating');
    setProgressText('Validating both audio files and minimum duration requirements...');
    setErrorMsg('');
    setNeuralMode(mode);
    setNeuralResult(null);

    try {
      setProgressStage('preparing');
      setProgressText('Preparing dual-track upload & authorization...');

      setProgressStage('inference');
      setProgressText(
        mode === 'combined'
          ? 'Checking quality & running AASIST authenticity + ECAPA identity comparison...'
          : 'Checking quality & running ECAPA-TDNN speaker identity comparison...'
      );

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
              analysisMode: scanMode,
            });
      if (requestIdRef.current !== reqId) return;

      setProgressStage('processing');
      setProgressText('Processing dual-track similarity, authenticity, and combined risk...');
      setNeuralResult(res);
      setAnalyzedAt(new Date().toISOString());

      if (!isAuthenticated) {
        if (res?.guest_quota) {
          applyQuotaPayload(res.guest_quota);
        } else {
          refreshQuota();
        }
      }

      // Automatic History Saving (Stage 4)
      if (isAuthenticated && res?.receipt_token) {
        setProgressStage('saving');
        setProgressText('Saving verified comparison to History...');
        const visSnap = buildCompactVisualizationSnapshot({
          audio1Wave: waveA?.waveform,
          audio1Spec: specA,
          audio2Wave: waveB?.waveform,
          audio2Spec: specB,
          primaryAcoustics: acousticsB || acousticsA,
        });
        const defaultTitle = `${trackB.name} vs ${trackA.name}`.slice(0, 180);
        const saved = await workspace.persistHistory({
          receiptToken: res.receipt_token,
          measuredAcoustics: acousticsB || acousticsA,
          title: defaultTitle,
          parentAnalysisId: priorId || null,
          visualizationSnapshot: visSnap,
        });
        if (saved?.id && isReanalyze) {
          setParentAnalysisId(saved.id);
        }
      }
    } catch (err) {
      if (err?.name === 'AbortError' || requestIdRef.current !== reqId) return;
      if (!isAuthenticated) {
        if (err?.code === 'GUEST_QUOTA_EXHAUSTED') {
          refreshQuota();
          openGuestAuthModal('exhausted');
        } else if (
          err?.code === 'GUEST_CONCURRENCY_LIMIT' ||
          err?.code === 'GUEST_IP_RATE_LIMIT'
        ) {
          refreshQuota();
        }
      }
      setErrorMsg(err?.message || 'Backend audio comparison failed.');
    } finally {
      if (requestIdRef.current === reqId) setRunningNeural(false);
    }
  };

  const buildComparisonReportConfig = () => {
    const wave1Url = renderWaveformSnapshotDataUrl(waveA?.waveform, {
      isAuthenticated: isAuthenticatedTheme,
      durationSec: acousticsA?.duration_sec,
    });
    const spec1Url = renderSpectrogramSnapshotDataUrl(specA, {
      isAuthenticated: isAuthenticatedTheme,
    });
    const wave2Url = renderWaveformSnapshotDataUrl(waveB?.waveform, {
      isAuthenticated: isAuthenticatedTheme,
      durationSec: acousticsB?.duration_sec,
    });
    const spec2Url = renderSpectrogramSnapshotDataUrl(specB, {
      isAuthenticated: isAuthenticatedTheme,
    });

    const visSnap = buildCompactVisualizationSnapshot({
      audio1Wave: waveA?.waveform,
      audio1Spec: specA,
      audio2Wave: waveB?.waveform,
      audio2Spec: specB,
      primaryAcoustics: acousticsB || acousticsA,
    });

    const acousticRows = [];
    if (comparison) {
      acousticRows.push(['Duration Delta', `${comparison.durationDiff}s`]);
      acousticRows.push(['Peak Amplitude Diff', `${comparison.peakDiff} dBFS`]);
      acousticRows.push([
        '16-Band DSP Spectral Cosine (Non-Biometric)',
        String((1 - (comparison.verification.distance ?? 1)).toFixed(3)),
      ]);
    }
    if (acousticsA) {
      acousticRows.push([
        'Audio 1 Pitch / RMS / ZCR',
        `${acousticsA.estimated_f0_hz ? `~${acousticsA.estimated_f0_hz} Hz` : 'F0 N/A'} · RMS ${acousticsA.rms_energy} · ZCR ${acousticsA.zero_crossing_rate_hz} Hz`,
      ]);
    }
    if (acousticsB) {
      acousticRows.push([
        'Audio 2 Pitch / RMS / ZCR',
        `${acousticsB.estimated_f0_hz ? `~${acousticsB.estimated_f0_hz} Hz` : 'F0 N/A'} · RMS ${acousticsB.rms_energy} · ZCR ${acousticsB.zero_crossing_rate_hz} Hz`,
      ]);
    }

    let resultRows = [['Signal Comparison', 'Dual-track acoustic comparison computed cleanly']];
    let whyBullets = [
      'Signal metrics measure duration delta, pitch/frequency characteristics, RMS amplitude, and spectral distribution across Audio 1 and Audio 2.',
    ];
    let technicalRows = [['Signal Method', 'Web Audio API dual-channel comparative metrics']];
    let qualityRows = [];

    if (neuralResult && neuralMode === 'speaker_verification') {
      resultRows = [
        ['Identity Match Prediction', neuralResult.result === 'same_speaker' ? 'Same Speaker' : 'Different Speaker'],
        ['Reliability Status', `${neuralResult.reliability_status || 'reliable'}${neuralResult.is_inconclusive ? ' (caution)' : ''}`],
        ['Raw Cosine Similarity', neuralResult.cosine_similarity.toFixed(4)],
        ['Decision Threshold', neuralResult.threshold.toFixed(2)],
        ['Important Notice', 'Speaker similarity does not confirm human speech; synthetic clones can match speaker identity.'],
      ];
      whyBullets = buildWhyThisResult({ mode: 'speaker_verification', speaker: neuralResult });
      qualityRows = [
        ...buildAudioQualityPdfRows(neuralResult.audio1_quality, 'Audio 1'),
        ...buildAudioQualityPdfRows(neuralResult.audio2_quality, 'Audio 2'),
      ];
      technicalRows = [
        ['ECAPA Model', `${neuralResult.model?.name} (${neuralResult.model?.version})`],
        ['Pipeline Version', neuralResult.model?.pipeline_version || 'phase12-v1'],
        ['Limitations', neuralResult.limitations],
      ];
    } else if (neuralResult && neuralMode === 'combined') {
      resultRows = [
        ['Combined Rule Assessment', `${neuralResult.combined_assessment} (${neuralResult.risk_level})`],
        ['Reliability Status', `${neuralResult.reliability_status || 'reliable'}${neuralResult.is_inconclusive ? ' (inconclusive)' : ''}`],
        ['Audio 1 (Reference) Authenticity', `${neuralResult.reference_authenticity?.result} (bonafide ${neuralResult.reference_authenticity?.raw_score?.toFixed?.(4)})`],
        ['Audio 2 (Comparison) Authenticity', `${neuralResult.suspected_authenticity?.result} (bonafide ${neuralResult.suspected_authenticity?.raw_score?.toFixed?.(4)})`],
        ['Identity Cosine Similarity', `${neuralResult.speaker_verification?.cosine_similarity?.toFixed?.(4)} vs threshold ${neuralResult.speaker_verification?.threshold?.toFixed?.(2)}`],
        ['Identity Prediction', neuralResult.speaker_verification?.result === 'same_speaker' ? 'Same Speaker' : 'Different Speaker'],
      ];
      whyBullets = buildWhyThisResult({ mode: 'combined', combined: neuralResult });
      qualityRows = [
        ...buildAudioQualityPdfRows(neuralResult.audio1_quality, 'Audio 1'),
        ...buildAudioQualityPdfRows(neuralResult.audio2_quality, 'Audio 2'),
      ];
      technicalRows = [
        ['Models', `${neuralResult.models?.aasist?.name} + ${neuralResult.models?.ecapa?.name}`],
        ['Pipeline Version', neuralResult.models?.pipeline_version || 'phase12-v1'],
        ['Limitations', neuralResult.limitations],
      ];
    }

    return {
      type: neuralMode === 'combined' ? 'combined' : 'comparison',
      analysisCategory: neuralMode === 'combined' ? 'combined_analysis' : 'audio_comparison',
      reportTitle:
        workspace.savedRecord?.title ||
        (neuralMode === 'combined' ? 'Combined Audio Comparison Report' : 'Audio Comparison Report'),
      analyzedAt: analyzedAt || new Date().toISOString(),
      audioRows: [
        trackA && {
          role: 'Audio 1 (Reference)',
          filename: trackA.name,
          format: trackA.name.split('.').pop(),
          duration: trackA.durationMs ? `${(trackA.durationMs / 1000).toFixed(2)}s` : 'N/A',
          sampleRate: acousticsA?.sample_rate_hz ? `${acousticsA.sample_rate_hz} Hz -> 16000 Hz` : '16000 Hz',
          channels: 'Mono',
          analyzedWindow: neuralMode === 'combined' ? 'AASIST + ECAPA' : 'Full duration (ECAPA)',
          fileSize: formatFileSize(trackA.size),
        },
        trackB && {
          role: 'Audio 2 (Comparison)',
          filename: trackB.name,
          format: trackB.name.split('.').pop(),
          duration: trackB.durationMs ? `${(trackB.durationMs / 1000).toFixed(2)}s` : 'N/A',
          sampleRate: acousticsB?.sample_rate_hz ? `${acousticsB.sample_rate_hz} Hz -> 16000 Hz` : '16000 Hz',
          channels: 'Mono',
          analyzedWindow: neuralMode === 'combined' ? 'AASIST + ECAPA' : 'Full duration (ECAPA)',
          fileSize: formatFileSize(trackB.size),
        },
      ].filter(Boolean),
      resultRows,
      whyBullets,
      acousticRows,
      qualityRows,
      primaryVisualLabel: `Audio 1 (${trackA?.name || 'Reference'})`,
      secondaryVisualLabel: `Audio 2 (${trackB?.name || 'Comparison'})`,
      waveformImageDataUrl: wave1Url,
      spectrogramImageDataUrl: spec1Url,
      secondaryWaveformImageDataUrl: wave2Url,
      secondarySpectrogramImageDataUrl: spec2Url,
      visualization_snapshot: visSnap,
      technicalRows,
    };
  };

  const handleDownloadComparisonPdf = async (mode = 'download') => {
    if (!isAuthenticated) {
      openGuestAuthModal('pdf');
      return;
    }
    const config = buildComparisonReportConfig();
    const { reportId, action } = await downloadVoiceGuardPdf(config, {
      isAuthenticated,
      userName: isAuthenticated ? resolveDisplayUsername(user, profile, session) : 'Guest',
      mode: mode === 'share' ? 'share' : 'download',
    });
    if (action !== 'download') return;

    if (isAuthenticated && neuralResult) {
      await workspace.autoSavePdfReport({
        analysisId: workspace.savedRecord?.id || null,
        reportCode: reportId,
        title: workspace.savedRecord?.title || `${trackB?.name || 'Audio 2'} vs ${trackA?.name || 'Audio 1'}`,
        analysisCategory: neuralMode === 'combined' ? 'combined_analysis' : 'audio_comparison',
        analysisResult: String(
          (neuralMode === 'combined' ? neuralResult.assessment_code : neuralResult.result) || 'comparison'
        ),
        snapshotPayload: {
          ...config,
          waveformImageDataUrl: undefined,
          spectrogramImageDataUrl: undefined,
          secondaryWaveformImageDataUrl: undefined,
          secondarySpectrogramImageDataUrl: undefined,
        },
      });
    }
  };

  const resetAll = useCallback(() => {
    cancelInFlight();
    stopSyncPlayback();
    workspace.resetSaveState();
    selection.current.A++; transferred.current = null; setTrackA(null);
    selection.current.B++; setTrackB(null);
    setWaveA(null);
    setWaveB(null);
    setSpecA(null);
    setSpecB(null);
    setAcousticsA(null);
    setAcousticsB(null);
    setComparison(null);
    setNeuralResult(null);
    setNeuralMode(null);
    setAnalyzedAt(null);
    setParentAnalysisId(null);
    setErrorMsg('');
  }, [cancelInFlight, stopSyncPlayback, workspace]);

  const waveImgA = waveA ? renderWaveformSnapshotDataUrl(waveA.waveform, { isAuthenticated: isAuthenticatedTheme, durationSec: acousticsA?.duration_sec }) : null;
  const specImgA = specA ? renderSpectrogramSnapshotDataUrl(specA, { isAuthenticated: isAuthenticatedTheme }) : null;
  const waveImgB = waveB ? renderWaveformSnapshotDataUrl(waveB.waveform, { isAuthenticated: isAuthenticatedTheme, durationSec: acousticsB?.duration_sec }) : null;
  const specImgB = specB ? renderSpectrogramSnapshotDataUrl(specB, { isAuthenticated: isAuthenticatedTheme }) : null;

  const isBackendError = Boolean(
    errorMsg &&
      /unavailable|failed to fetch|network|timeout|timed out|500|502|503|504|backend/i.test(errorMsg)
  );

  return (
    <div className="vg-page-bg pt-20 pb-20">
      <div className="page-shell relative z-10 max-w-[1160px] mx-auto space-y-6">
        <ListeningRoomHeader
          lead="Audio"
          accent="comparison"
          actions={
            <Link to="/quick-analysis" className="btn-secondary text-xs sm:text-sm py-2 px-4 min-h-[40px]">
              Quick Analysis <ArrowRight className="h-4 w-4" />
            </Link>
          }
        />

        {!isAuthenticated && (
          <div
            data-testid="guest-trial-banner"
            className="rounded-xl border border-[var(--vg-line)] bg-[var(--vg-subtle-bg)] px-4 py-2.5 text-xs sm:text-sm text-[var(--vg-fg)] flex flex-wrap items-center justify-between gap-2"
          >
            <div className="flex items-center gap-2 font-semibold">
              <span
                className="h-2 w-2 rounded-full flex-shrink-0"
                style={{ backgroundColor: 'var(--vg-ink-accent)' }}
                aria-hidden="true"
              />
              <span>{guestTrialLabel || 'Checking free trial...'}</span>
              <span className="font-normal text-[var(--vg-sub)]">
                · One comparison counts as 1 analysis
              </span>
            </div>
            <button
              type="button"
              onClick={() => openGuestAuthModal(guestQuota?.exhausted ? 'exhausted' : 'save')}
              className="text-xs font-semibold text-[var(--vg-ink-accent)] underline underline-offset-4"
            >
              Sign in to save history &amp; download PDF
            </button>
          </div>
        )}

        {errorMsg && !(trackA && trackB) &&
          (isBackendError ? (
            <ListeningErrorState compact title="Comparison request failed" message={errorMsg} />
          ) : (
            <div
              role="alert"
              className="p-3.5 rounded-xl bg-red-500/15 border border-red-400/40 text-red-100 text-xs sm:text-sm flex items-start gap-2"
            >
              <AlertTriangle className="h-4 w-4 flex-shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          ))}

        {reanalyzeNotice && (
          <div className="glass-card p-4 mb-6 border border-brand-400/40 text-xs sm:text-sm text-white flex items-start gap-2.5">
            <Info className="h-4 w-4 text-brand-300 flex-shrink-0 mt-0.5" />
            <span>{reanalyzeNotice}</span>
          </div>
        )}

        {trackA && trackA.file === transferred.current && !trackB && (
          <p role="status" className="mb-4 text-sm text-[var(--vg-fg)]">
            Your clip is in Audio 1. Record or upload Audio 2 to compare.
          </p>
        )}
        <div data-vg-reveal="" className="grid lg:grid-cols-2 gap-6 mb-6">
          <SpeakerAudioSlot
            inputId="ac-track-a"
            title="Audio 1 (Reference Recording)"
            badgeText="Audio 1"
            accentClass="bg-brand-500/20 text-brand-300"
            icon={AudioLines}
            slotState={trackA}
            playerRef={audioRefA}
            onSolo={() => solo(audioRefB)}
            onFinish={syncFinished}
            onSelectFile={(f, ms) => handleSelectTrack('A', f, ms)}
            onRemove={() => {
              cancelInFlight();
              stopSyncPlayback();
              workspace.resetSaveState();
              selection.current.A++; transferred.current = null; setTrackA(null);
              setWaveA(null);
              setSpecA(null);
              setAcousticsA(null);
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
            uploadPrompt="Upload or Record Audio 1"
            roleLabel="Audio 1"
            recordButtonLabel="Record Audio"
          />

          <SpeakerAudioSlot
            inputId="ac-track-b"
            title="Audio 2 (Comparison Recording)"
            badgeText="Audio 2"
            accentClass="bg-amber-500/20 text-amber-300"
            icon={Shield}
            slotState={trackB}
            playerRef={audioRefB}
            onSolo={() => solo(audioRefA)}
            onFinish={syncFinished}
            onSelectFile={(f, ms) => handleSelectTrack('B', f, ms)}
            onRemove={() => {
              cancelInFlight();
              stopSyncPlayback();
              workspace.resetSaveState();
              selection.current.B++; setTrackB(null);
              setWaveB(null);
              setSpecB(null);
              setAcousticsB(null);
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
            uploadPrompt="Upload or Record Audio 2"
            roleLabel="Audio 2"
            recordButtonLabel="Record Audio"
          />
        </div>

        {/* Dual Waveform + Spectrogram + Pitch/Frequency Visual Comparison */}
        {(waveImgA || waveImgB) && (
          <div className="glass-card p-6 mb-6 space-y-5" data-testid="dual-visual-comparison">
            <h2 className="text-base sm:text-lg font-bold text-white flex items-center gap-2">
              <Waves className="h-5 w-5 text-brand-300" />
              Waveform &amp; Spectrogram Comparison
            </h2>

            <div className="grid lg:grid-cols-2 gap-5">
              <div className="space-y-3">
                <div className="text-xs font-semibold text-brand-300 uppercase tracking-wider">
                  Audio 1: {trackA?.name || 'Not loaded'}
                </div>
                {waveImgA && (
                  <img src={waveImgA} alt="Audio 1 waveform" className="w-full h-28 rounded-xl border border-white/10 object-fill" />
                )}
                {specImgA && (
                  <img src={specImgA} alt="Audio 1 spectrogram" className="w-full h-32 rounded-xl border border-white/10 object-fill" />
                )}
                {acousticsA && (
                  <div className="text-xs text-white/75 flex flex-wrap gap-3">
                    <span>F0 Pitch: <strong>{acousticsA.estimated_f0_hz ? `~${acousticsA.estimated_f0_hz} Hz` : 'N/A'}</strong></span>
                    <span>RMS: <strong>{acousticsA.rms_energy}</strong></span>
                    <span>ZCR: <strong>{acousticsA.zero_crossing_rate_hz} Hz</strong></span>
                  </div>
                )}
              </div>

              <div className="space-y-3">
                <div className="text-xs font-semibold text-amber-300 uppercase tracking-wider">
                  Audio 2: {trackB?.name || 'Not loaded'}
                </div>
                {waveImgB && (
                  <img src={waveImgB} alt="Audio 2 waveform" className="w-full h-28 rounded-xl border border-white/10 object-fill" />
                )}
                {specImgB && (
                  <img src={specImgB} alt="Audio 2 spectrogram" className="w-full h-32 rounded-xl border border-white/10 object-fill" />
                )}
                {acousticsB && (
                  <div className="text-xs text-white/75 flex flex-wrap gap-3">
                    <span>F0 Pitch: <strong>{acousticsB.estimated_f0_hz ? `~${acousticsB.estimated_f0_hz} Hz` : 'N/A'}</strong></span>
                    <span>RMS: <strong>{acousticsB.rms_energy}</strong></span>
                    <span>ZCR: <strong>{acousticsB.zero_crossing_rate_hz} Hz</strong></span>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {trackA && trackB && (
          <div className="glass-card p-5 mb-6 space-y-4">


            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={toggleSyncPlay}
                  className="btn-secondary py-2.5 px-4 text-xs"
                >
                  {isPlayingSync ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                  {isPlayingSync ? 'Pause Sync Playback' : 'Play Both in Sync'}
                </button>
            <div className="inline-flex rounded-lg border border-[var(--vg-line)] bg-[var(--vg-subtle-bg)] p-1 text-xs">
                  <button
                    type="button"
                    onClick={() => setScanMode('first_window')}
                    className={`px-2.5 py-1 rounded-md font-semibold ${
                      scanMode === 'first_window' ? 'bg-[var(--vg-a)] text-[#111111]' : 'text-[var(--vg-sub)]'
                    }`}
                  >
                    Quick Scan
                  </button>
                  <button
                    type="button"
                    onClick={() => setScanMode('full_recording')}
                    className={`px-2.5 py-1 rounded-md font-semibold ${
                      scanMode === 'full_recording' ? 'bg-[var(--vg-a)] text-[#111111]' : 'text-[var(--vg-sub)]'
                    }`}
                  >
                    Full Scan
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => runBackendVerification('speaker_verification')}
                  disabled={runningNeural}
                  data-testid="compare-identity-btn"
                  className="btn-secondary py-2.5 px-4 text-xs"
                >
                  <Fingerprint className="h-4 w-4" />
                  Identity Match Only (ECAPA)
                </button>
                <button
                  type="button"
                  onClick={() => runBackendVerification('combined')}
                  disabled={runningNeural}
                  data-testid="compare-combined-btn"
                  className="btn-primary py-2.5 px-4 text-xs"
                >
                  <Layers className="h-4 w-4" />
                  Run Combined Audio Comparison
                </button>
              </div>
            </div>

            {(() => {
              const limitInfo = getUploadLimitInfo();
              const combinedBytes = (trackA.size || 0) + (trackB.size || 0);
              const exceedsCombined = combinedBytes > limitInfo.maxCombinedBytes;
              return (
                <div
                  className={`rounded-xl border px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2 ${
                    exceedsCombined
                      ? 'bg-red-500/15 border-red-400/40 text-red-100'
                      : 'bg-black/25 border-white/10 text-white/75'
                  }`}
                >
                  <span>
                    Combined upload size: <strong>{formatFileSize(combinedBytes)}</strong> /{' '}
                    {limitInfo.limitLabel} request limit · Beta Full Scan may flag long genuine speech as spoof.
                  </span>
                  {exceedsCombined && (
                    <span className="font-medium">
                      Trim clips or use MP3/WebM/OGG so Audio 1 + Audio 2 stay under {limitInfo.limitLabel}.
                    </span>
                  )}
                </div>
              );
            })()}

            {runningNeural && (
              <AnalysisProgressPanel
                activeStage={progressStage}
                statusText={progressText}
                onCancel={cancelInFlight}
              />
            )}

            {errorMsg &&
              (isBackendError ? (
                <ListeningErrorState
                  compact
                  title="Comparison request failed"
                  message={errorMsg}
                  onRetry={() => runBackendVerification(neuralMode || 'combined')}
                  retrying={runningNeural}
                />
              ) : (
                <div
                  role="alert"
                  className="p-3 rounded-xl bg-red-500/15 border border-red-400/40 text-red-100 text-xs flex items-start gap-2"
                >
                  <AlertTriangle className="h-4 w-4 flex-shrink-0 mt-0.5" />
                  <span>{errorMsg}</span>
                </div>
              ))}
          </div>
        )}

        {comparison && (
          <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="space-y-4">
            <div className="border-y border-[var(--vg-line-soft)] py-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="font-display text-lg font-bold text-[var(--vg-fg)] flex items-center gap-2">
                  <ArrowRightLeft className="h-5 w-5 text-brand-300" />
                  Acoustic delta summary
                </h3>
                {!neuralResult && isAuthenticated && (
                  <button type="button" onClick={() => handleDownloadComparisonPdf('share')}
                    className="btn-secondary py-2 px-4 min-h-[38px] text-xs">
                    <Share2 className="h-4 w-4" /> Share PDF
                  </button>
                )}
                {!neuralResult && (
                  <button
                    type="button"
                    onClick={handleDownloadComparisonPdf}
                    className="btn-secondary py-2 px-4 min-h-[38px] text-xs"
                  >
                    <Download className="h-4 w-4" />{' '}
                    {isAuthenticated ? 'Download Signal PDF' : 'Sign in to download PDF'}
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 sm:divide-x divide-y sm:divide-y-0 divide-[var(--vg-line-soft)]">
                <div className="py-3 sm:pr-5">
                  <div className="text-xs text-[var(--vg-muted)] mb-1">Duration delta</div>
                  <div className="font-display text-2xl font-bold text-[var(--vg-fg)] tabular-nums">
                    {comparison.durationDiff}s
                  </div>
                </div>
                <div className="py-3 sm:px-5">
                  <div className="text-xs text-[var(--vg-muted)] mb-1">Peak amplitude diff</div>
                  <div className="font-display text-2xl font-bold text-[var(--vg-fg)] tabular-nums">
                    {comparison.peakDiff} dBFS
                  </div>
                </div>
                <div className="py-3 sm:px-5">
                  <div className="text-xs text-[var(--vg-muted)] mb-1">Pitch (F0) delta</div>
                  <div className="font-display text-2xl font-bold text-[var(--vg-fg)] tabular-nums">
                    {acousticsA?.estimated_f0_hz && acousticsB?.estimated_f0_hz
                      ? `${Math.abs(acousticsA.estimated_f0_hz - acousticsB.estimated_f0_hz).toFixed(1)} Hz`
                      : 'N/A'}
                  </div>
                </div>
                <div className="py-3 sm:pl-5">
                  <div className="text-xs text-[var(--vg-muted)] mb-1">DSP spectral cosine</div>
                  <div className="font-display text-2xl font-bold text-brand-300 tabular-nums">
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
            onSaveToHistory={workspace.manualSave}
            savingHistory={workspace.savingHistory}
            savedRecord={workspace.savedRecord}
            onRenameAnalysis={workspace.renameSavedAnalysis}
            onReanalyze={() => runBackendVerification('speaker_verification', { isReanalyze: true })}
            autoSaveStatus={workspace.autoSaveStatus}
            autoSaveMessage={workspace.autoSaveMessage}
            onRetrySave={workspace.retrySave}
            reportSavedNotice={workspace.reportSavedNotice}
            accessToken={accessToken}
            isAuthenticated={isAuthenticated}
            onRequireAuth={() => openGuestAuthModal('pdf')}
            onReset={resetAll}
          />
        )}

        {neuralResult && neuralMode === 'combined' && (
          <CombinedResultCard
            analysis={neuralResult}
            acoustics={acousticsB || acousticsA}
            analyzedAt={analyzedAt}
            onDownloadReport={handleDownloadComparisonPdf}
            onSaveToHistory={workspace.manualSave}
            savingHistory={workspace.savingHistory}
            savedRecord={workspace.savedRecord}
            onRenameAnalysis={workspace.renameSavedAnalysis}
            onReanalyze={() => runBackendVerification('combined', { isReanalyze: true })}
            autoSaveStatus={workspace.autoSaveStatus}
            autoSaveMessage={workspace.autoSaveMessage}
            onRetrySave={workspace.retrySave}
            reportSavedNotice={workspace.reportSavedNotice}
            accessToken={accessToken}
            isAuthenticated={isAuthenticated}
            onRequireAuth={() => openGuestAuthModal('pdf')}
            onReset={resetAll}
          />
        )}
      </div>

      <GuestAuthModal
        isOpen={authModalState.open}
        onClose={() => setAuthModalState({ open: false, reason: null })}
        intendedPath="/audio-comparison"
        heading={
          authModalState.reason === 'exhausted'
            ? "You've used your 2 free guest analyses"
            : authModalState.reason === 'pdf'
            ? 'Sign in to download PDF reports'
            : 'Save your comparisons with a free account'
        }
        description={
          authModalState.reason === 'exhausted'
            ? 'Create a free account or sign in to continue comparing voices, save your history, and download detailed PDF reports.'
            : authModalState.reason === 'pdf'
            ? 'Create a free account or sign in to export A4 PDF reports, save comparison history, and access your dashboard.'
            : 'Guest comparisons are not saved. Create a free account or sign in to keep history, rename scans, and download PDF reports.'
        }
      />
    </div>
  );
}
