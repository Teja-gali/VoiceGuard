import { stageClip } from '../utils/clipTransfer';
import { clock as playbackClock } from '../components/ClipPlayer';
import { useState, useRef, useEffect, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useLocation, useNavigate, Link } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BarChart3,
  ChevronDown,
  Fingerprint,
  Info,
  Layers,
  Mic,
  Plus,
  Shield,
  Upload,
  Waves,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useGuestTrial } from '../context/GuestTrialContext';
import { useTheme } from '../context/ThemeContext';
import { useAutoSaveWorkspace } from '../hooks/useAutoSaveWorkspace';
import {
  analyzeAudioWithAasist,
  getUploadLimitInfo,
  SUPPORTED_AUDIO_ACCEPT,
  validateAudioFile,
  validateCombinedAudioPayload,
} from '../services/detectionApi';
import {
  SPEAKER_MIN_DURATION_SEC,
  verifySpeakersWithEcapa,
} from '../services/speakerApi';
import { analyzeCombinedVoices } from '../services/combinedApi';
import {
  calculateWaveformData,
  computeSpectrogram,
  decodeAudioFile,
} from '../utils/audioAnalysis';
import {
  measureDecodedAcousticStats,
  buildWhyThisResult,
  computeRuleBasedDetectionRisk,
} from '../utils/resultExplanation';
import {
  buildAudioQualityPdfRows,
  buildCompactVisualizationSnapshot,
  downloadVoiceGuardPdf,
  renderSpectrogramSnapshotDataUrl,
  renderWaveformSnapshotDataUrl,
} from '../utils/pdfReport';
import { formatFileSize } from '../utils';
import SpeakerAudioSlot from '../components/SpeakerAudioSlot';
import AnalysisProgressPanel from '../components/AnalysisProgressPanel';
import DetectionResultCard from '../components/DetectionResultCard';
import SpeakerResultCard from '../components/SpeakerResultCard';
import CombinedResultCard from '../components/CombinedResultCard';
import GoldenMicStage from '../components/GoldenMicStage';
import ListeningRoomHeader from '../components/ListeningRoomHeader';
import ListeningErrorState from '../components/ListeningErrorState';
import MicrophoneRecorderModal from '../components/MicrophoneRecorderModal';
import GuestAuthModal from '../components/GuestAuthModal';
import { resolveDisplayUsername } from './HomePage';

function extractFormatFromFile(file) {
  const name = (file?.name || '').toLowerCase();
  const ext = name.includes('.') ? name.split('.').pop() : '';
  if (ext) return ext.toUpperCase();
  if (file?.type) return file.type.split('/')[1]?.split(';')[0]?.toUpperCase() || 'AUDIO';
  return 'AUDIO';
}

export default function QuickAnalysisPage() {
  const location = useLocation();
  const navigate = useNavigate();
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

  const [targetSlot, setTargetSlot] = useState(null);
  const [refSlot, setRefSlot] = useState(null);
  const [showRefOptional, setShowRefOptional] = useState(false);

  const [targetBuffer, setTargetBuffer] = useState(null);
  const [targetWave, setTargetWave] = useState(null);
  const [targetSpec, setTargetSpec] = useState(null);
  const [targetAcoustics, setTargetAcoustics] = useState(null);
  const [waveformImgUrl, setWaveformImgUrl] = useState(null);
  const [spectrogramImgUrl, setSpectrogramImgUrl] = useState(null);

  const [zoomLevel, setZoomLevel] = useState(1);
  const [specPalette, setSpecPalette] = useState('viridis'); // 'viridis' | 'adaptive'
  const [cursorReadout, setCursorReadout] = useState(null);
  const [seekPreviewSec, setSeekPreviewSec] = useState(0);
  const [dspDetailsOpen, setDspDetailsOpen] = useState(false);
  const [heroRecorderOpen, setHeroRecorderOpen] = useState(false);
  const [heroDragActive, setHeroDragActive] = useState(false);

  const [activeMode, setActiveMode] = useState(null); // 'detection' | 'speaker_verification' | 'combined'
  const [scanMode, setScanMode] = useState('first_window'); // 'first_window' | 'full_recording'
  const [resultData, setResultData] = useState(null);
  const [analyzedAt, setAnalyzedAt] = useState(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [progressStage, setProgressStage] = useState('validating');
  const [progressText, setProgressText] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [parentAnalysisId, setParentAnalysisId] = useState(
    location.state?.reanalyzeRecord?.id || null
  );
  const [reanalyzeNotice] = useState(
    location.state?.reanalyzeRecord
      ? `Re-analyzing history item "${location.state.reanalyzeRecord.title || 'Saved Analysis'}": upload or record the audio clip to run a fresh scan linked to this record.`
      : ''
  );

  const playerRef = useRef(null);
  function seekTarget(seconds) {
    const media = playerRef.current;
    if (!media || !Number.isFinite(seconds)) return;
    media.currentTime = Math.max(0,seconds);
    setSeekPreviewSec(media.currentTime);
  }
  const waveCanvasRef = useRef(null);
  const specCanvasRef = useRef(null);
  const abortRef = useRef(null);
  const requestIdRef = useRef(0);
  const previousUserIdRef = useRef(user?.id || null);

  const cancelInFlight = useCallback(() => {
    requestIdRef.current += 1;
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setAnalyzing(false);
  }, []);

  // Clear state cleanly on logout or account switch
  useEffect(() => {
    const nextUserId = user?.id || null;
    if (previousUserIdRef.current !== nextUserId) {
      previousUserIdRef.current = nextUserId;
      cancelInFlight();
      workspace.resetSaveState();
      setTargetSlot(null);
      setRefSlot(null);
      setShowRefOptional(false);
      setTargetBuffer(null);
      setTargetWave(null);
      setTargetSpec(null);
      setResultData(null);
      setActiveMode(null);
      setAnalyzedAt(null);
      setErrorMsg('');
    }
  }, [user?.id, cancelInFlight, workspace]);

  useEffect(() => {
    const url = targetSlot?.url;
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [targetSlot?.url]);

  useEffect(() => {
    const url = refSlot?.url;
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [refSlot?.url]);

  useEffect(() => {
    return () => {
      if (abortRef.current) abortRef.current.abort();
    };
  }, []);

  // Decode target audio once for interactive waveform, Radix-2 STFT spectrogram, acoustics & PDF snapshots
  useEffect(() => {
    let cancelled = false;
    if (!targetSlot?.file) {
      setTargetBuffer(null);
      setTargetWave(null);
      setTargetSpec(null);
      setTargetAcoustics(null);
      setWaveformImgUrl(null);
      setSpectrogramImgUrl(null);
      setCursorReadout(null);
      setZoomLevel(1);
      setSeekPreviewSec(0);
      return undefined;
    }

    decodeAudioFile(targetSlot.file)
      .then((buffer) => {
        if (cancelled) return;
        const stats = measureDecodedAcousticStats(buffer);
        const wave = calculateWaveformData(buffer, 140);
        const spec = computeSpectrogram(buffer, 512, 96);
        setTargetBuffer(buffer);
        setTargetWave(wave);
        setTargetSpec(spec);
        setTargetAcoustics(stats);
        setWaveformImgUrl(
          renderWaveformSnapshotDataUrl(wave?.waveform, {
            isAuthenticated: isAuthenticatedTheme,
            durationSec: buffer.duration,
          })
        );
        setSpectrogramImgUrl(
          renderSpectrogramSnapshotDataUrl(spec, {
            isAuthenticated: isAuthenticatedTheme,
          })
        );
      })
      .catch(() => {
        if (!cancelled) {
          setTargetBuffer(null);
          setTargetWave(null);
          setTargetSpec(null);
          setTargetAcoustics(null);
          setWaveformImgUrl(null);
          setSpectrogramImgUrl(null);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [targetSlot?.file, isAuthenticatedTheme]);

  // Draw zoomed interactive waveform canvas
  useEffect(() => {
    const canvas = waveCanvasRef.current;
    if (!canvas || !targetBuffer) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = canvas.clientWidth || 600;
    const h = canvas.clientHeight || 130;
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.fillStyle = '#090d14';
    ctx.fillRect(0, 0, w, h);

    const midY = h / 2;
    ctx.strokeStyle = 'rgba(255,255,255,0.14)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, midY);
    ctx.lineTo(w, midY);
    ctx.stroke();

    const data = targetBuffer.getChannelData(0);
    const visibleSamples = Math.max(1, Math.floor(data.length / zoomLevel));
    const bars = Math.min(180, Math.floor(w / 3));
    const block = Math.max(1, Math.floor(visibleSamples / bars));
    const barW = w / bars;

    ctx.fillStyle = isAuthenticatedTheme ? '#ffb231' : '#85f7be';
    for (let i = 0; i < bars; i++) {
      let peak = 0;
      const start = i * block;
      const end = Math.min(visibleSamples, start + block);
      for (let j = start; j < end; j++) {
        const v = Math.abs(data[j]);
        if (v > peak) peak = v;
      }
      const barH = Math.max(2, peak * (h - 14));
      ctx.fillRect(i * barW, midY - barH / 2, Math.max(1.5, barW * 0.72), barH);
    }

    const visibleDuration = targetBuffer.duration / zoomLevel;
    const cursorPct = Math.max(0, Math.min(1, seekPreviewSec / Math.max(0.01, visibleDuration)));
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(cursorPct * w, 0);
    ctx.lineTo(cursorPct * w, h);
    ctx.stroke();
  }, [targetBuffer, zoomLevel, seekPreviewSec, isAuthenticatedTheme, dspDetailsOpen]);

  // Draw interactive 2D STFT spectrogram canvas with 8 kHz reference guide
  useEffect(() => {
    const canvas = specCanvasRef.current;
    if (!canvas || !targetSpec?.slices?.length) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = canvas.clientWidth || 600;
    const h = canvas.clientHeight || 150;
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.fillStyle = '#090d14';
    ctx.fillRect(0, 0, w, h);

    const { slices, bands, maxFreq = 8000 } = targetSpec;
    const colW = w / slices.length;
    const rowH = h / bands;

    for (let x = 0; x < slices.length; x++) {
      const sl = slices[x];
      for (let y = 0; y < bands; y++) {
        const v = (sl[y] || 0) / 255;
        let r;
        let g;
        let b;
        if (specPalette === 'adaptive' && isAuthenticatedTheme) {
          r = Math.floor(Math.min(255, 25 + v * 230));
          g = Math.floor(Math.max(0, v * 165 - 12));
          b = Math.floor(Math.max(0, 40 - v * 25));
        } else {
          // Crisp Viridis-style ramp
          r = Math.floor(v < 0.5 ? 24 + v * 60 : 54 + (v - 0.5) * 400);
          g = Math.floor(Math.min(255, 18 + v * 225));
          b = Math.floor(v < 0.6 ? 80 + v * 160 : Math.max(40, 175 - (v - 0.6) * 260));
        }
        ctx.fillStyle = `rgb(${r},${g},${b})`;
        ctx.fillRect(x * colW, h - (y + 1) * rowH, Math.ceil(colW) + 0.5, Math.ceil(rowH) + 0.5);
      }
    }

    if (maxFreq >= 8000) {
      const y8k = h - (8000 / Math.max(1, maxFreq)) * h;
      ctx.strokeStyle = 'rgba(248, 113, 113, 0.75)';
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(0, y8k);
      ctx.lineTo(w, y8k);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }, [targetSpec, specPalette, isAuthenticatedTheme, dspDetailsOpen]);

  const handleSelectTarget = useCallback(
    (file, knownDurationMs = null) => {
      const validationMsg = validateAudioFile(file, knownDurationMs, { minDurationSec: 0.1 });
      if (validationMsg) {
        setErrorMsg(validationMsg);
        return;
      }
      cancelInFlight();
      workspace.resetSaveState();
      setSeekPreviewSec(0);
      setTargetSlot({
        file,
        url: URL.createObjectURL(file),
        name: file.name,
        size: file.size,
        durationMs: Number.isFinite(knownDurationMs) ? knownDurationMs : null,
      });
      setResultData(null);
      setActiveMode(null);
      setAnalyzedAt(null);
      setErrorMsg('');
    },
    [cancelInFlight, workspace]
  );

  const handleSelectReference = useCallback(
    (file, knownDurationMs = null) => {
      const validationMsg = validateAudioFile(file, knownDurationMs, {
        minDurationSec: SPEAKER_MIN_DURATION_SEC,
      });
      if (validationMsg) {
        setErrorMsg(validationMsg);
        return;
      }
      cancelInFlight();
      workspace.resetSaveState();
      setRefSlot({
        file,
        url: URL.createObjectURL(file),
        name: file.name,
        size: file.size,
        durationMs: Number.isFinite(knownDurationMs) ? knownDurationMs : null,
      });
      setResultData(null);
      setActiveMode(null);
      setAnalyzedAt(null);
      setErrorMsg('');
    },
    [cancelInFlight, workspace]
  );

  const handleRemoveTarget = useCallback(() => {
    cancelInFlight();
    workspace.resetSaveState();
    setTargetSlot(null);
    setResultData(null);
    setActiveMode(null);
    setAnalyzedAt(null);
    setErrorMsg('');
  }, [cancelInFlight, workspace]);

  const handleRemoveRef = useCallback(() => {
    cancelInFlight();
    workspace.resetSaveState();
    setRefSlot(null);
    setResultData(null);
    setActiveMode(null);
    setAnalyzedAt(null);
    setErrorMsg('');
  }, [cancelInFlight, workspace]);

  const handleResetAll = useCallback(() => {
    cancelInFlight();
    workspace.resetSaveState();
    setTargetSlot(null);
    setRefSlot(null);
    setResultData(null);
    setActiveMode(null);
    setAnalyzedAt(null);
    setParentAnalysisId(null);
    setErrorMsg('');
  }, [cancelInFlight, workspace]);

  const executeAnalysis = async (requestedMode, { isReanalyze = false } = {}) => {
    if (!isAuthenticated && guestQuota?.exhausted) {
      openGuestAuthModal('exhausted');
      return;
    }
    if (!targetSlot?.file) {
      setErrorMsg('Please upload or record a voice sample first.');
      return;
    }
    if (
      (requestedMode === 'speaker_verification' || requestedMode === 'combined') &&
      !refSlot?.file
    ) {
      setErrorMsg('A reference voice recording is required for two-audio comparison.');
      return;
    }

    if (requestedMode === 'speaker_verification' || requestedMode === 'combined') {
      const combinedErr = validateCombinedAudioPayload(refSlot.file, targetSlot.file, {
        duration1Ms: refSlot.durationMs,
        duration2Ms: targetSlot.durationMs,
        minDurationSec: SPEAKER_MIN_DURATION_SEC,
      });
      if (combinedErr) {
        setErrorMsg(combinedErr);
        return;
      }
    } else {
      const singleErr = validateAudioFile(targetSlot.file, targetSlot.durationMs, {
        minDurationSec: 0.1,
      });
      if (singleErr) {
        setErrorMsg(singleErr);
        return;
      }
    }

    if (abortRef.current) abortRef.current.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const reqId = ++requestIdRef.current;

    const priorId = isReanalyze ? workspace.savedRecord?.id || parentAnalysisId : parentAnalysisId;
    workspace.resetSaveState();
    setAnalyzing(true);
    setProgressStage('validating');
    setProgressText('Validating file format, duration boundaries, and size limits...');
    setErrorMsg('');
    setResultData(null);
    setActiveMode(requestedMode);

    try {
      setProgressStage('preparing');
      setProgressText('Preparing audio upload and verified authorization...');

      let responsePayload;
      setProgressStage('inference');
      setProgressText(
        requestedMode === 'detection'
          ? 'Checking audio quality & running AASIST neural inference...'
          : 'Checking signal quality & running AASIST + ECAPA neural pipeline...'
      );

      if (requestedMode === 'detection') {
        responsePayload = await analyzeAudioWithAasist(targetSlot.file, {
          durationMs: targetSlot.durationMs,
          signal: controller.signal,
          analysisMode: scanMode,
        });
      } else if (requestedMode === 'speaker_verification') {
        responsePayload = await verifySpeakersWithEcapa(refSlot.file, targetSlot.file, {
          duration1Ms: refSlot.durationMs,
          duration2Ms: targetSlot.durationMs,
          signal: controller.signal,
        });
      } else {
        responsePayload = await analyzeCombinedVoices(refSlot.file, targetSlot.file, {
          duration1Ms: refSlot.durationMs,
          duration2Ms: targetSlot.durationMs,
          signal: controller.signal,
          analysisMode: scanMode,
        });
      }

      if (requestIdRef.current !== reqId) return;

      setProgressStage('processing');
      setProgressText('Processing model predictions, explanations, and window metrics...');

      const stamp = new Date().toISOString();
      setResultData(responsePayload);
      setAnalyzedAt(stamp);

      if (!isAuthenticated) {
        if (responsePayload?.guest_quota) {
          applyQuotaPayload(responsePayload.guest_quota);
        } else {
          refreshQuota();
        }
      }

      const targetMeta =
        requestedMode === 'detection'
          ? responsePayload?.audio_metadata
          : responsePayload?.audio2_metadata;
      const targetDur = targetMeta?.duration_sec ?? targetMeta?.total_duration_sec;
      if (targetDur && !Number.isFinite(targetSlot.durationMs)) {
        setTargetSlot((prev) => (prev ? { ...prev, durationMs: targetDur * 1000 } : prev));
      }

      // Stage 4: Automatic history persistence (respects Settings toggle, never blocks result)
      if (isAuthenticated && responsePayload?.receipt_token) {
        setProgressStage('saving');
        setProgressText('Saving verified analysis to History...');
        const visSnap = buildCompactVisualizationSnapshot({
          primaryWave: targetWave?.waveform,
          primarySpec: targetSpec,
          primaryAcoustics: targetAcoustics,
        });
        const saved = await workspace.persistHistory({
          receiptToken: responsePayload.receipt_token,
          measuredAcoustics: targetAcoustics,
          title: targetSlot.name,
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
      setErrorMsg(err?.message || 'Audio analysis failed. Please try again.');
    } finally {
      if (requestIdRef.current === reqId) {
        abortRef.current = null;
        setAnalyzing(false);
      }
    }
  };

  const buildReportConfig = () => {
    const acousticRows = targetAcoustics
      ? [
          ['RMS Signal Energy', String(targetAcoustics.rms_energy)],
          ['Peak Amplitude', String(targetAcoustics.peak_amplitude)],
          ['Zero-Crossing Rate', `${targetAcoustics.zero_crossing_rate_hz} Hz`],
          [
            'Estimated Pitch (F0)',
            targetAcoustics.estimated_f0_hz !== null
              ? `~${targetAcoustics.estimated_f0_hz} Hz`
              : 'Unavailable / Inconclusive',
          ],
        ]
      : [['Measured Acoustics', 'Unavailable for this container or too short']];

    const visSnap = buildCompactVisualizationSnapshot({
      primaryWave: targetWave?.waveform,
      primarySpec: targetSpec,
      primaryAcoustics: targetAcoustics,
    });

    if (activeMode === 'detection') {
      const meta = resultData.audio_metadata || {};
      const risk = computeRuleBasedDetectionRisk(resultData);
      const covPct = Math.round((resultData.coverage_ratio ?? 1) * 100);
      const windowRows = Array.isArray(resultData.window_scores)
        ? resultData.window_scores.map((w) => [
            `W${(w.window_index ?? 0) + 1}`,
            `${Number(w.start_sec || 0).toFixed(2)}s - ${Number(w.end_sec || 0).toFixed(2)}s`,
            String(w.result || '').toUpperCase(),
            Number(w.raw_score || 0).toFixed(3),
            Number(w.spoof_logit || 0).toFixed(3),
            Number(w.logit_margin || 0).toFixed(3),
          ])
        : [];
      return {
        type: 'detection',
        analysisCategory: 'quick_analysis',
        reportTitle: workspace.savedRecord?.title || 'Quick Voice Analysis Report',
        analyzedAt,
        audioRows: [
          {
            role: 'Target',
            filename: targetSlot?.name || meta.filename,
            format: meta.source_format,
            duration: `${Number(meta.duration_sec ?? 0).toFixed(2)}s`,
            sampleRate: `${meta.original_sample_rate} -> ${meta.processed_sample_rate} Hz`,
            channels: `${meta.original_channels} -> Mono`,
            analyzedWindow:
              resultData.analysis_mode === 'full_recording' && (resultData.window_count || 1) > 1
                ? `${Number(resultData.analyzed_duration_sec ?? 0).toFixed(2)}s (${covPct}% · ${resultData.window_count} win)`
                : meta.was_trimmed
                ? `First ~4.04s (${covPct}% coverage)`
                : meta.was_padded
                ? 'Padded to 64,600 (100%)'
                : '64,600 samples (100%)',
            fileSize: targetSlot?.size ? formatFileSize(targetSlot.size) : 'N/A',
          },
        ],
        resultRows: [
          ['Analysis Title', workspace.savedRecord?.title || targetSlot?.name || 'Quick Voice Analysis'],
          ['AASIST Prediction', `${String(resultData.result).toUpperCase()} (uncalibrated model output)`],
          ['Rule-Based Risk', risk.label],
          ['Raw Bonafide Logit', resultData.raw_score.toFixed(4)],
          ['Raw Spoof Logit', resultData.spoof_logit.toFixed(4)],
          ['Logit Margin', resultData.logit_margin.toFixed(4)],
          ['CPU Processing Time', `${Math.round(resultData.processing_time_ms)} ms`],
        ],
        windowRows,
        whyBullets: buildWhyThisResult({
          mode: 'detection',
          detection: resultData,
          acoustics: targetAcoustics,
        }),
        acousticRows,
        qualityRows: buildAudioQualityPdfRows(resultData.audio_quality),
        waveformImageDataUrl: waveformImgUrl,
        spectrogramImageDataUrl: spectrogramImgUrl,
        visualization_snapshot: visSnap,
        technicalRows: [
          ['AASIST Model', `${resultData.model?.name} (${resultData.model?.version})`],
          ['Pipeline Version', `${resultData.model?.pipeline_version || 'phase12-v1'} (${resultData.analysis_mode || 'first_window'})`],
          ['Device', String(resultData.model?.device || 'cpu').toUpperCase()],
          ['Window Coverage', `${Number(resultData.analyzed_duration_sec ?? 4.04).toFixed(2)}s analyzed (${covPct}%, ${resultData.window_count || 1} window${(resultData.window_count || 1) > 1 ? 's' : ''})`],
          ['Limitations', resultData.limitations],
        ],
      };
    }

    if (activeMode === 'speaker_verification') {
      const m1 = resultData.audio1_metadata || {};
      const m2 = resultData.audio2_metadata || {};
      return {
        type: 'comparison',
        analysisCategory: 'audio_comparison',
        reportTitle: workspace.savedRecord?.title || 'Audio Comparison Report',
        analyzedAt,
        audioRows: [
          {
            role: 'Audio 1 (Reference)',
            filename: refSlot?.name || m1.filename,
            format: m1.source_format,
            duration: `${Number(m1.duration_sec ?? 0).toFixed(2)}s`,
            sampleRate: `${m1.original_sample_rate} -> ${m1.processed_sample_rate} Hz`,
            channels: `${m1.original_channels} -> Mono`,
            analyzedWindow: 'Full duration (ECAPA)',
            fileSize: refSlot?.size ? formatFileSize(refSlot.size) : 'N/A',
          },
          {
            role: 'Audio 2 (Comparison)',
            filename: targetSlot?.name || m2.filename,
            format: m2.source_format,
            duration: `${Number(m2.duration_sec ?? 0).toFixed(2)}s`,
            sampleRate: `${m2.original_sample_rate} -> ${m2.processed_sample_rate} Hz`,
            channels: `${m2.original_channels} -> Mono`,
            analyzedWindow: 'Full duration (ECAPA)',
            fileSize: targetSlot?.size ? formatFileSize(targetSlot.size) : 'N/A',
          },
        ],
        resultRows: [
          ['ECAPA-TDNN Prediction', resultData.result === 'same_speaker' ? 'Same Speaker' : 'Different Speaker'],
          ['Reliability Status', `${resultData.reliability_status || 'reliable'}${resultData.is_inconclusive ? ' (inconclusive/caution)' : ''}`],
          ['Raw Cosine Similarity', resultData.cosine_similarity.toFixed(4)],
          ['Decision Threshold', resultData.threshold.toFixed(2)],
          ['Embedding Dimension', `${resultData.embedding_dimension || 192}-D (not stored)`],
          ['CPU Processing Time', `${Math.round(resultData.processing_time_ms)} ms`],
        ],
        whyBullets: buildWhyThisResult({
          mode: 'speaker_verification',
          speaker: resultData,
          acoustics: targetAcoustics,
        }),
        acousticRows,
        qualityRows: [
          ...buildAudioQualityPdfRows(resultData.audio1_quality, 'Audio 1'),
          ...buildAudioQualityPdfRows(resultData.audio2_quality, 'Audio 2'),
        ],
        waveformImageDataUrl: waveformImgUrl,
        spectrogramImageDataUrl: spectrogramImgUrl,
        visualization_snapshot: visSnap,
        technicalRows: [
          ['ECAPA Model', `${resultData.model?.name} (${resultData.model?.version})`],
          ['Pipeline Version', resultData.model?.pipeline_version || 'phase12-v1'],
          ['Limitations', resultData.limitations],
        ],
      };
    }

    const m1 = resultData.audio1_metadata || {};
    const m2 = resultData.audio2_metadata || {};
    return {
      type: 'combined',
      analysisCategory: 'combined_analysis',
      reportTitle: workspace.savedRecord?.title || 'Combined Audio Comparison Report',
      analyzedAt,
      audioRows: [
        {
          role: 'Audio 1 (Reference)',
          filename: refSlot?.name || m1.filename,
          format: m1.source_format,
          duration: `${Number(m1.total_duration_sec ?? 0).toFixed(2)}s`,
          sampleRate: `${m1.original_sample_rate} -> ${m1.processed_sample_rate} Hz`,
          channels: `${m1.original_channels} -> Mono`,
          analyzedWindow: `${Number(m1.aasist_analyzed_duration_sec ?? 0).toFixed(2)}s (${Math.round((m1.coverage_ratio ?? 1) * 100)}% · ${m1.window_count || 1} win)`,
          fileSize: refSlot?.size ? formatFileSize(refSlot.size) : 'N/A',
        },
        {
          role: 'Audio 2 (Comparison)',
          filename: targetSlot?.name || m2.filename,
          format: m2.source_format,
          duration: `${Number(m2.total_duration_sec ?? 0).toFixed(2)}s`,
          sampleRate: `${m2.original_sample_rate} -> ${m2.processed_sample_rate} Hz`,
          channels: `${m2.original_channels} -> Mono`,
          analyzedWindow: `${Number(m2.aasist_analyzed_duration_sec ?? 0).toFixed(2)}s (${Math.round((m2.coverage_ratio ?? 1) * 100)}% · ${m2.window_count || 1} win)`,
          fileSize: targetSlot?.size ? formatFileSize(targetSlot.size) : 'N/A',
        },
      ],
      resultRows: [
        ['Combined Rule-Based Assessment', `${resultData.combined_assessment} (${resultData.risk_level})`],
        ['Reliability Status', `${resultData.reliability_status || 'reliable'}${resultData.is_inconclusive ? ' (inconclusive)' : ''}`],
        ['Reference Reliability', resultData.reference_reliable ? 'Reliable (Genuine)' : 'UNTRUSTED (Spoof Flagged)'],
        ['Audio 1 AASIST Prediction', `${resultData.reference_authenticity?.result} (bonafide ${resultData.reference_authenticity?.raw_score?.toFixed?.(4)})`],
        ['Audio 2 AASIST Prediction', `${resultData.suspected_authenticity?.result} (bonafide ${resultData.suspected_authenticity?.raw_score?.toFixed?.(4)})`],
        ['ECAPA Identity Match', `${resultData.speaker_verification?.result} (cosine ${resultData.speaker_verification?.cosine_similarity?.toFixed?.(4)}, threshold ${resultData.speaker_verification?.threshold?.toFixed?.(2)})`],
        ['Identity Conclusion Trusted', resultData.identity_conclusion_trusted ? 'Yes' : 'Withheld'],
        ['Total CPU Time', `${resultData.processing_times_ms?.total_ms?.toFixed?.(1)} ms`],
      ],
      whyBullets: buildWhyThisResult({
        mode: 'combined',
        combined: resultData,
        acoustics: targetAcoustics,
      }),
      acousticRows,
      qualityRows: [
        ...buildAudioQualityPdfRows(resultData.audio1_quality, 'Audio 1'),
        ...buildAudioQualityPdfRows(resultData.audio2_quality, 'Audio 2'),
      ],
      waveformImageDataUrl: waveformImgUrl,
      spectrogramImageDataUrl: spectrogramImgUrl,
      visualization_snapshot: visSnap,
      technicalRows: [
        ['AASIST Model', `${resultData.models?.aasist?.name} (${resultData.models?.aasist?.version})`],
        ['ECAPA Model', `${resultData.models?.ecapa?.name} (${resultData.models?.ecapa?.version})`],
        ['Pipeline Version', resultData.models?.pipeline_version || 'phase12-v1'],
        ['Limitations', resultData.limitations],
      ],
    };
  };

  const handleDownloadPdf = async (mode = 'download') => {
    if (!isAuthenticated) {
      openGuestAuthModal('pdf');
      return;
    }
    if (!resultData || !activeMode) return;
    const userDisplayName = isAuthenticated
      ? resolveDisplayUsername(user, profile, session)
      : 'Guest';
    const reportConfig = buildReportConfig();
    const { reportId, action } = await downloadVoiceGuardPdf(reportConfig, {
      isAuthenticated,
      userName: userDisplayName,
      mode: mode === 'share' ? 'share' : 'download',
    });
    if (action !== 'download') return;

    const cat =
      activeMode === 'detection'
        ? 'quick_analysis'
        : activeMode === 'speaker_verification'
        ? 'audio_comparison'
        : 'combined_analysis';
    const resLabel =
      activeMode === 'combined' ? resultData.assessment_code : resultData.result;

    await workspace.autoSavePdfReport({
      analysisId: workspace.savedRecord?.id || null,
      reportCode: reportId,
      title: workspace.savedRecord?.title || targetSlot?.name || 'Quick Voice Analysis Report',
      analysisCategory: cat,
      analysisResult: String(resLabel || 'completed'),
      snapshotPayload: {
        ...reportConfig,
        waveformImageDataUrl: undefined,
        spectrogramImageDataUrl: undefined,
      },
    });
  };

  const isBackendError = Boolean(
    errorMsg &&
      /unavailable|failed to fetch|network|timeout|timed out|500|502|503|504|backend/i.test(errorMsg)
  );
  const showHeroStage = !targetSlot?.file && !showRefOptional && !refSlot;
  const uploadLimitInfo = getUploadLimitInfo();

  return (
    <div className="vg-page-bg pt-20 pb-16 min-h-screen flex flex-col">
      {showHeroStage ? (
        /* Full-width golden-wave hero matching VoiceGuard microphone with golden soundwaves.png */
        <div
          className="flex-1 flex flex-col justify-between w-full relative z-10"
          data-testid="quick-analysis-hero-stage"
          onDragOver={(e) => {
            e.preventDefault();
            setHeroDragActive(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget)) setHeroDragActive(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            setHeroDragActive(false);
            const file = e.dataTransfer.files?.[0];
            if (file) handleSelectTarget(file);
          }}
        >
          <div className="pt-6 sm:pt-10 px-4 text-center space-y-2.5 max-w-2xl mx-auto">
            <h1
              className="font-display font-bold tracking-[-0.045em] leading-[1.04] text-[var(--vg-fg)]"
              style={{ fontSize: 'clamp(36px, 5vw, 62px)' }}
            >
              Check a{' '}
              <em className="vg-accent-serif font-normal italic" style={{ fontStyle: 'italic' }}>
                voice
              </em>
            </h1>
            <p className="text-sm sm:text-base text-[var(--vg-sub)] leading-relaxed">
              Record a clip or upload audio to check for signs of AI generation.
            </p>
            {!isAuthenticated && (
              <div
                data-testid="guest-trial-banner"
                className="mt-2 inline-flex flex-wrap items-center justify-center gap-2 rounded-full border border-[var(--vg-line)] bg-[var(--vg-subtle-bg)] px-3.5 py-1.5 text-xs font-semibold text-[var(--vg-fg)]"
              >
                <span
                  className="h-1.5 w-1.5 rounded-full flex-shrink-0"
                  style={{ backgroundColor: 'var(--vg-ink-accent)' }}
                  aria-hidden="true"
                />
                <span>{guestTrialLabel || 'Checking free trial...'}</span>
                <button
                  type="button"
                  onClick={() => openGuestAuthModal('save')}
                  className="text-[var(--vg-ink-accent)] underline underline-offset-2 ml-1"
                >
                  Sign in for saved history &amp; PDF
                </button>
              </div>
            )}
            {reanalyzeNotice && (
              <div className="mt-3 inline-flex items-start gap-2 rounded-xl border border-[var(--vg-line)] bg-[var(--vg-subtle-bg)] px-3.5 py-2 text-xs text-[var(--vg-fg)] text-left max-w-xl">
                <Info className="h-4 w-4 text-[var(--vg-ink-accent)] flex-shrink-0 mt-0.5" />
                <span>{reanalyzeNotice}</span>
              </div>
            )}
          </div>

          {/* Edge-to-edge Golden Wave Microphone */}
          <div className="w-full my-2 sm:my-4">
            <GoldenMicStage
              variant="hero"
              dragActive={heroDragActive}
              onClick={() => {
                cancelInFlight();
                setErrorMsg('');
                setHeroRecorderOpen(true);
              }}
              ariaLabel="Start voice recording"
              testId="hero-golden-mic-stage"
              buttonTestId="hero-mic-circle-btn"
            />
          </div>

          {/* Equal-Visibility Actions + Drag/Drop Hint */}
          <div className="px-4 flex flex-col items-center gap-3.5 w-full max-w-xl mx-auto pb-8">
            <div className="w-full grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <button
                type="button"
                onClick={() => {
                  cancelInFlight();
                  setErrorMsg('');
                  setHeroRecorderOpen(true);
                }}
                data-testid="quick-hero-record-btn"
                className="btn-primary w-full min-h-[52px] text-[15px]"
              >
                <Mic className="h-4 w-4" />
                <span>Record audio</span>
              </button>
              <button
                type="button"
                onClick={() => document.getElementById('quick-hero-upload-input')?.click()}
                data-testid="quick-hero-upload-btn"
                style={{ borderColor: 'var(--vg-ink-accent)' }}
                className="btn-secondary w-full min-h-[52px] text-[15px]"
              >
                <Upload className="h-4 w-4" />
                <span>Upload audio</span>
              </button>
            </div>

            <input
              id="quick-hero-upload-input"
              type="file"
              accept={SUPPORTED_AUDIO_ACCEPT}
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleSelectTarget(file);
                e.target.value = '';
              }}
            />

            <p className="text-xs sm:text-sm text-[var(--vg-sub)] text-center">
              or drop an audio file here
              <span className="block text-[11px] text-[var(--vg-muted)] mt-1">
                WAV, WebM, MP3, OGG, M4A, FLAC &middot; Max {uploadLimitInfo.limitLabel} (0.5s&ndash;120s)
              </span>
            </p>

            {errorMsg && (
              <div
                role="alert"
                className="w-full p-3 rounded-xl bg-red-500/15 border border-red-400/40 text-xs sm:text-sm text-[var(--vg-fg)] flex items-start gap-2"
              >
                <AlertTriangle className="h-4 w-4 text-red-400 flex-shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
            )}
          </div>

          {/* Subtle bottom hairline bar matching reference image */}
          <div className="w-full border-t border-[var(--vg-line-soft)] mt-auto">
            <div className="page-shell max-w-[1280px] mx-auto py-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-4">
                <button
                  type="button"
                  onClick={() => setShowRefOptional(true)}
                  data-testid="quick-add-reference-btn"
                  className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-[var(--vg-fg)] hover:text-[var(--vg-ink-accent)] transition"
                >
                  <Plus className="h-4 w-4" />
                  Add reference voice
                </button>
                <Link
                  to="/audio-comparison"
                  className="inline-flex items-center gap-1 text-xs sm:text-sm text-[var(--vg-sub)] hover:text-[var(--vg-fg)] transition"
                >
                  Compare two voices <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>

              <div className="inline-flex rounded-full border border-[var(--vg-line)] bg-[var(--vg-subtle-bg)] p-1 text-xs">
                <button
                  type="button"
                  onClick={() => setScanMode('first_window')}
                  data-testid="scan-mode-quick-btn"
                  className={`px-3.5 py-1.5 rounded-full font-semibold transition ${
                    scanMode === 'first_window'
                      ? 'bg-[var(--vg-a)] text-[#111111]'
                      : 'text-[var(--vg-sub)] hover:text-[var(--vg-fg)]'
                  }`}
                >
                  Quick Scan
                </button>
                <button
                  type="button"
                  onClick={() => setScanMode('full_recording')}
                  data-testid="scan-mode-full-btn"
                  className={`px-3.5 py-1.5 rounded-full font-semibold transition ${
                    scanMode === 'full_recording'
                      ? 'bg-[var(--vg-a)] text-[#111111]'
                      : 'text-[var(--vg-sub)] hover:text-[var(--vg-fg)]'
                  }`}
                >
                  Full Recording
                </button>
              </div>
            </div>
          </div>

        </div>
      ) : (
      <div className="page-shell relative z-10 max-w-[1040px] mx-auto space-y-6 w-full">
        <ListeningRoomHeader
          lead="Quick voice"
          accent="analysis"
          actions={
            <Link
              to="/audio-comparison"
              className="btn-secondary text-xs sm:text-sm py-2 px-4 min-h-[40px]"
            >
              Compare two voices <ArrowRight className="h-4 w-4" />
            </Link>
          }
        />

        {reanalyzeNotice && (
          <div className="glass-card p-4 border border-brand-400/40 text-xs sm:text-sm text-white flex items-start gap-2.5">
            <Info className="h-4 w-4 text-brand-300 flex-shrink-0 mt-0.5" />
            <span>{reanalyzeNotice}</span>
          </div>
        )}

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
                · Shared across Quick Analysis &amp; Audio Comparison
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

        {/* Audio Inputs Grid */}
        <div data-vg-reveal="" className="grid lg:grid-cols-2 gap-6 items-start">
          {/* Primary Target Voice */}
          <div className="space-y-3">
            <SpeakerAudioSlot
              inputId="quick-target-audio-input"
              title="Voice Recording Input"
              badgeText="Required Audio"
              accentClass="bg-brand-500/25 text-brand-300"
              icon={Shield}
              slotState={targetSlot}
              playerRef={playerRef}
              onPosition={setSeekPreviewSec}
              onSelectFile={handleSelectTarget}
              onRemove={handleRemoveTarget}
              onDurationResolved={(ms) =>
                setTargetSlot((prev) => (prev ? { ...prev, durationMs: ms } : prev))
              }
              onRecordingStarted={() => {
                cancelInFlight();
                setErrorMsg('');
              }}
              onError={(msg) => setErrorMsg(msg)}
              uploadPrompt="Upload or Drop Audio File"
              roleLabel="Voice Sample"
              recordButtonLabel="Record Audio"
            />
            {targetSlot?.file && (
              <button type="button" disabled={analyzing} className="btn-secondary w-full py-3 gap-2"
                onClick={() => navigate('/audio-comparison', {
                  state: { clipKey: stageClip(targetSlot.file, user?.id) }
                })}>
                Compare this voice to another <ArrowRight className="h-4 w-4" />
              </button>
            )}
            {targetSlot && (
              <div className="glass-card px-4 py-3 text-xs text-white/85 flex flex-wrap gap-4 justify-between">
                <span>
                  Format: <strong>{extractFormatFromFile(targetSlot.file)}</strong>
                </span>
                <span>
                  Size: <strong>{formatFileSize(targetSlot.size)}</strong>
                </span>
                <span>
                  Duration:{' '}
                  <strong>
                    {Number.isFinite(targetSlot.durationMs)
                      ? playbackClock(targetSlot.durationMs/1000)
                      : 'Resolving...'}
                  </strong>
                </span>
                {targetAcoustics?.sample_rate_hz && (
                  <span>
                    Sample Rate: <strong>{targetAcoustics.sample_rate_hz} Hz</strong>
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Optional Reference Voice */}
          <div className="space-y-3">
            {!showRefOptional && !refSlot ? (
              <div className="rounded-2xl border border-dashed border-[var(--vg-line)] p-6 flex flex-col justify-between h-full gap-4">
                <div>
                  <h2 className="font-display text-lg font-bold text-[var(--vg-fg)] mb-1.5 flex items-center gap-2">
                    <Fingerprint className="h-5 w-5 text-brand-300" />
                    Optional reference voice
                  </h2>
                  <p className="text-xs sm:text-sm text-[var(--vg-sub)] leading-relaxed">
                    Attach a known reference recording to compare speaker identity alongside deepfake detection.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowRefOptional(true)}
                  className="btn-secondary w-full py-2.5 text-sm"
                >
                  <Fingerprint className="h-4 w-4" /> Attach reference
                </button>
              </div>
            ) : (
              <>
                <SpeakerAudioSlot
                  inputId="quick-ref-audio-input"
                  title="Optional Reference Recording"
                  badgeText="Optional"
                  accentClass="bg-amber-500/20 text-amber-300"
                  icon={Fingerprint}
                  slotState={refSlot}
                  onSelectFile={handleSelectReference}
                  onRemove={() => {
                    handleRemoveRef();
                    setShowRefOptional(false);
                  }}
                  onDurationResolved={(ms) =>
                    setRefSlot((prev) => (prev ? { ...prev, durationMs: ms } : prev))
                  }
                  onRecordingStarted={() => {
                    cancelInFlight();
                    setErrorMsg('');
                  }}
                  onError={(msg) => setErrorMsg(msg)}
                  uploadPrompt="Upload Reference Voice (3–10s clear speech)"
                  roleLabel="Reference"
                  recordButtonLabel="Record Audio"
                />
              </>
            )}
          </div>
        </div>

        {/* Integrated Interactive Waveform, STFT Spectrogram, Pitch & Frequency Inspector (accessible View details) */}
        {targetBuffer && (
          <div className="glass-card p-5 sm:p-6 space-y-4" data-testid="integrated-dsp-panel">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setDspDetailsOpen((open) => !open)}
                aria-expanded={dspDetailsOpen}
                aria-controls="quick-dsp-details-panel"
                data-testid="quick-dsp-view-details-btn"
                className="inline-flex items-center gap-2 text-base font-bold text-[var(--vg-fg)] hover:opacity-80 transition"
              >
                <Waves className="h-5 w-5 text-[var(--vg-ink-accent)]" />
                <span>{dspDetailsOpen ? 'Hide signal details' : 'View details (waveform & spectrogram)'}</span>
                <ChevronDown
                  className={`h-4 w-4 transition-transform duration-200 ${dspDetailsOpen ? 'rotate-180' : ''}`}
                />
              </button>
              <span className="text-xs px-2.5 py-1 rounded-full bg-white/[0.08] border border-white/15 text-white/80">
                Measured signal properties
              </span>
            </div>

            {dspDetailsOpen && (
              <div id="quick-dsp-details-panel" className="space-y-5">
            <div className="grid lg:grid-cols-2 gap-5">
              {/* Interactive Zoomed Waveform */}
              <div className="rounded-xl bg-black/35 border border-white/10 p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-white flex items-center gap-1.5">
                    <BarChart3 className="h-4 w-4 text-brand-300" />
                    Interactive Waveform ({zoomLevel}x · View 0.00s–
                    {(targetBuffer.duration / zoomLevel).toFixed(2)}s)
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setZoomLevel((z) => Math.max(1, z / 2))}
                      disabled={zoomLevel <= 1}
                      aria-label="Zoom out waveform"
                      className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-40"
                    >
                      <ZoomOut className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setZoomLevel((z) => Math.min(8, z * 2))}
                      disabled={zoomLevel >= 8}
                      aria-label="Zoom in waveform"
                      className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-40"
                    >
                      <ZoomIn className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                <canvas
                  ref={waveCanvasRef}
                  data-testid="quick-waveform-canvas"
                  onClick={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
                    seekTarget(ratio * (targetBuffer.duration / zoomLevel));
                  }}
                  className="w-full h-32 rounded-lg cursor-crosshair"
                />
              </div>

              {/* Interactive STFT Spectrogram */}
              <div className="rounded-xl bg-black/35 border border-white/10 p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-white flex items-center gap-1.5">
                    <Waves className="h-4 w-4 text-brand-300" />
                    2D STFT Spectrogram (Red guide = 8 kHz)
                  </span>
                  <div className="flex items-center gap-1">
                    {['viridis', 'adaptive'].map((pal) => (
                      <button
                        key={pal}
                        type="button"
                        onClick={() => setSpecPalette(pal)}
                        className={`px-2 py-1 rounded-md capitalize font-medium transition ${
                          specPalette === pal
                            ? 'bg-brand-500 text-white'
                            : 'bg-white/10 text-white/70 hover:text-white'
                        }`}
                      >
                        {pal}
                      </button>
                    ))}
                  </div>
                </div>
                <canvas
                  ref={specCanvasRef}
                  data-testid="quick-spectrogram-canvas"
                  onMouseMove={(e) => {
                    if (!targetSpec) return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    const xRatio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
                    const yRatio = 1 - Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)));
                    setCursorReadout({
                      timeSec: (xRatio * (targetSpec.durationSec || targetBuffer.duration)).toFixed(2),
                      freqHz: Math.round(yRatio * (targetSpec.maxFreq || 8000)),
                    });
                  }}
                  onMouseLeave={() => setCursorReadout(null)}
                  className="w-full h-32 rounded-lg cursor-crosshair"
                />
                {cursorReadout && (
                  <div className="text-[11px] font-mono text-white/75">
                    Cursor: {cursorReadout.timeSec}s · {cursorReadout.freqHz} Hz
                  </div>
                )}
              </div>
            </div>

            {targetAcoustics && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center text-xs">
                <div className="p-3 rounded-xl bg-black/25 border border-white/10">
                  <div className="text-white/60 mb-1">RMS Energy</div>
                  <div className="text-base font-bold text-white">
                    {targetAcoustics.rms_energy}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-black/25 border border-white/10">
                  <div className="text-white/60 mb-1">Peak Amplitude</div>
                  <div className="text-base font-bold text-white">
                    {targetAcoustics.peak_amplitude}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-black/25 border border-white/10">
                  <div className="text-white/60 mb-1">Zero-Crossing Rate</div>
                  <div className="text-base font-bold text-white">
                    {targetAcoustics.zero_crossing_rate_hz} Hz
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-black/25 border border-white/10">
                  <div className="text-white/60 mb-1">Est. Pitch (F0)</div>
                  <div className="text-base font-bold text-white">
                    {targetAcoustics.estimated_f0_hz !== null
                      ? `~${targetAcoustics.estimated_f0_hz} Hz`
                      : 'Inconclusive'}
                  </div>
                </div>
              </div>
            )}
              </div>
            )}
          </div>
        )}

        {/* Action Panel */}
        <div className="border-y border-[var(--vg-line-soft)] py-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-lg font-bold text-[var(--vg-fg)] flex items-center gap-2">
                <Activity className="h-5 w-5 text-brand-300" />
                Run analysis
              </h2>
              <p className="text-xs text-[var(--vg-muted)] mt-0.5">
                {refSlot?.file
                  ? 'Target and reference ready for combined or single scan.'
                  : scanMode === 'full_recording'
                  ? 'Full Scan evaluates sequential ~4.04s windows (Beta — may flag longer genuine speech).'
                  : 'Quick Scan scores the baseline ~4.04s window.'}
              </p>
            </div>
            <div className="inline-flex rounded-lg border border-[var(--vg-line)] bg-[var(--vg-subtle-bg)] p-1 self-start sm:self-auto flex-shrink-0 text-xs">
              <button
                type="button"
                onClick={() => setScanMode('first_window')}
                data-testid="scan-mode-quick-btn"
                className={`px-3 py-1.5 rounded-md font-semibold transition ${
                  scanMode === 'first_window'
                    ? 'bg-[var(--vg-a)] text-[#111111]'
                    : 'text-[var(--vg-sub)] hover:text-[var(--vg-fg)]'
                }`}
              >
                Quick Scan
              </button>
              <button
                type="button"
                onClick={() => setScanMode('full_recording')}
                data-testid="scan-mode-full-btn"
                className={`px-3 py-1.5 rounded-md font-semibold transition ${
                  scanMode === 'full_recording'
                    ? 'bg-[var(--vg-a)] text-[#111111]'
                    : 'text-[var(--vg-sub)] hover:text-[var(--vg-fg)]'
                }`}
              >
                Full Recording
              </button>
            </div>
          </div>

          {refSlot?.file && targetSlot?.file && (() => {
            const limitInfo = getUploadLimitInfo();
            const combinedBytes = (refSlot.size || 0) + (targetSlot.size || 0);
            const exceedsCombined = combinedBytes > limitInfo.maxCombinedBytes;
            return (
              <div
                className={`rounded-xl border px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2 ${
                  exceedsCombined
                    ? 'bg-red-500/15 border-red-400/40 text-red-100'
                    : 'bg-black/20 border-white/10 text-white/75'
                }`}
              >
                <span>
                  Combined two-audio upload: <strong>{formatFileSize(combinedBytes)}</strong> /{' '}
                  {limitInfo.limitLabel} request limit
                </span>
                {exceedsCombined && (
                  <span className="font-medium">
                    Exceeds {limitInfo.limitLabel} Vercel limit — compress or trim clips before combined analysis.
                  </span>
                )}
              </div>
            );
          })()}

          {!refSlot?.file ? (
            <button
              type="button"
              onClick={() => executeAnalysis('detection')}
              disabled={analyzing || !targetSlot?.file}
              data-testid="analyze-voice-btn"
              className="w-full btn-primary py-4 text-base"
            >
              {analyzing ? 'Running Voice Analysis...' : 'Analyze Voice'}
            </button>
          ) : (
            <div className="grid sm:grid-cols-3 gap-3">
              <button
                type="button"
                onClick={() => executeAnalysis('combined')}
                disabled={analyzing || !targetSlot?.file || !refSlot?.file}
                className="btn-primary py-4 text-sm"
              >
                <Layers className="h-4 w-4" />
                {analyzing && activeMode === 'combined'
                  ? 'Analyzing Both...'
                  : 'Run Combined Analysis'}
              </button>
              <button
                type="button"
                onClick={() => executeAnalysis('speaker_verification')}
                disabled={analyzing || !targetSlot?.file || !refSlot?.file}
                className="btn-secondary py-4 text-sm"
              >
                <Fingerprint className="h-4 w-4" />
                {analyzing && activeMode === 'speaker_verification'
                  ? 'Comparing Identity...'
                  : 'Identity Match Only'}
              </button>
              <button
                type="button"
                onClick={() => executeAnalysis('detection')}
                disabled={analyzing || !targetSlot?.file}
                className="btn-secondary py-4 text-sm"
              >
                <Shield className="h-4 w-4" />
                {analyzing && activeMode === 'detection'
                  ? 'Detecting Spoof...'
                  : 'Single Voice Scan'}
              </button>
            </div>
          )}

          {errorMsg &&
            (isBackendError ? (
              <ListeningErrorState
                compact
                title="Analysis request failed"
                message={errorMsg}
                onRetry={
                  targetSlot?.file
                    ? () =>
                        executeAnalysis(
                          activeMode || (refSlot?.file ? 'combined' : 'detection')
                        )
                    : null
                }
                retrying={analyzing}
              />
            ) : (
              <div
                role="alert"
                className="p-3.5 rounded-xl bg-red-500/15 border border-red-400/40 text-red-100 text-sm flex items-start gap-2"
              >
                <AlertTriangle className="h-4 w-4 flex-shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
            ))}

          <AnimatePresence>
            {analyzing && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
              >
                <AnalysisProgressPanel
                  activeStage={progressStage}
                  statusText={progressText}
                  onCancel={cancelInFlight}
                />
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Result Cards */}
        <AnimatePresence>
          {resultData && !analyzing && activeMode === 'detection' && (
            <DetectionResultCard
              analysis={resultData}
              acoustics={targetAcoustics}
              analyzedAt={analyzedAt}
              onDownloadReport={handleDownloadPdf}
              onSaveToHistory={workspace.manualSave}
              savingHistory={workspace.savingHistory}
              savedRecord={workspace.savedRecord}
              onRenameAnalysis={workspace.renameSavedAnalysis}
              onReanalyze={() => executeAnalysis('detection', { isReanalyze: true })}
              autoSaveStatus={workspace.autoSaveStatus}
              autoSaveMessage={workspace.autoSaveMessage}
              onRetrySave={workspace.retrySave}
              reportSavedNotice={workspace.reportSavedNotice}
              accessToken={accessToken}
              playbackTimeSec={seekPreviewSec}
              onSeekAudioSec={seekTarget}
              isAuthenticated={isAuthenticated}
              onRequireAuth={() => openGuestAuthModal('pdf')}
              onReset={handleResetAll}
            />
          )}

          {resultData && !analyzing && activeMode === 'speaker_verification' && (
            <SpeakerResultCard
              verification={resultData}
              analyzedAt={analyzedAt}
              onDownloadReport={handleDownloadPdf}
              onSaveToHistory={workspace.manualSave}
              savingHistory={workspace.savingHistory}
              savedRecord={workspace.savedRecord}
              onRenameAnalysis={workspace.renameSavedAnalysis}
              onReanalyze={() => executeAnalysis('speaker_verification', { isReanalyze: true })}
              autoSaveStatus={workspace.autoSaveStatus}
              autoSaveMessage={workspace.autoSaveMessage}
              onRetrySave={workspace.retrySave}
              reportSavedNotice={workspace.reportSavedNotice}
              accessToken={accessToken}
              isAuthenticated={isAuthenticated}
              onRequireAuth={() => openGuestAuthModal('pdf')}
              onReset={handleResetAll}
            />
          )}

          {resultData && !analyzing && activeMode === 'combined' && (
            <CombinedResultCard
              analysis={resultData}
              acoustics={targetAcoustics}
              analyzedAt={analyzedAt}
              onDownloadReport={handleDownloadPdf}
              onSaveToHistory={workspace.manualSave}
              savingHistory={workspace.savingHistory}
              savedRecord={workspace.savedRecord}
              onRenameAnalysis={workspace.renameSavedAnalysis}
              onReanalyze={() => executeAnalysis('combined', { isReanalyze: true })}
              autoSaveStatus={workspace.autoSaveStatus}
              autoSaveMessage={workspace.autoSaveMessage}
              onRetrySave={workspace.retrySave}
              reportSavedNotice={workspace.reportSavedNotice}
              accessToken={accessToken}
              isAuthenticated={isAuthenticated}
              onRequireAuth={() => openGuestAuthModal('pdf')}
              onReset={handleResetAll}
            />
          )}
        </AnimatePresence>
      </div>
      )}

      <MicrophoneRecorderModal
        isOpen={heroRecorderOpen}
        onClose={() => setHeroRecorderOpen(false)}
        onRecorded={(file, elapsedMs) => handleSelectTarget(file, elapsedMs)}
        roleLabel="Quick Voice Analysis"
      />

      <GuestAuthModal
        isOpen={authModalState.open}
        onClose={() => setAuthModalState({ open: false, reason: null })}
        intendedPath="/quick-analysis"
        heading={
          authModalState.reason === 'exhausted'
            ? "You've used your 2 free guest analyses"
            : authModalState.reason === 'pdf'
            ? 'Sign in to download PDF reports'
            : 'Save your analyses with a free account'
        }
        description={
          authModalState.reason === 'exhausted'
            ? 'Create a free account or sign in to continue analyzing voices, save your history, and download detailed PDF reports.'
            : authModalState.reason === 'pdf'
            ? 'Create a free account or sign in to export A4 PDF reports, save analysis history, and access your dashboard.'
            : 'Guest results are not saved. Create a free account or sign in to keep history, rename scans, and download PDF reports.'
        }
      />
    </div>
  );
}
