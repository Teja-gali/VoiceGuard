import { useState, useRef, useEffect, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Activity,
  AlertTriangle,
  Fingerprint,
  Info,
  Layers,
  Shield,
  Waves,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import {
  analyzeAudioWithAasist,
  validateAudioFile,
} from '../services/detectionApi';
import {
  SPEAKER_MIN_DURATION_SEC,
  verifySpeakersWithEcapa,
} from '../services/speakerApi';
import { analyzeCombinedVoices } from '../services/combinedApi';
import { saveAnalysisToHistory } from '../services/historyApi';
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
  downloadVoiceGuardPdf,
  renderSpectrogramSnapshotDataUrl,
  renderWaveformSnapshotDataUrl,
} from '../utils/pdfReport';
import { formatDuration, formatFileSize } from '../utils';
import SpeakerAudioSlot from '../components/SpeakerAudioSlot';
import DetectionResultCard from '../components/DetectionResultCard';
import SpeakerResultCard from '../components/SpeakerResultCard';
import CombinedResultCard from '../components/CombinedResultCard';
import { resolveDisplayUsername } from './HomePage';

function extractFormatFromFile(file) {
  const name = (file?.name || '').toLowerCase();
  const ext = name.includes('.') ? name.split('.').pop() : '';
  if (ext) return ext.toUpperCase();
  if (file?.type) return file.type.split('/')[1]?.split(';')[0]?.toUpperCase() || 'AUDIO';
  return 'AUDIO';
}

export default function QuickAnalysisPage() {
  const { user, profile, session, accessToken, isAuthenticated } = useAuth();
  const { isAuthenticatedTheme } = useTheme();

  const [targetSlot, setTargetSlot] = useState(null);
  const [refSlot, setRefSlot] = useState(null);
  const [showRefOptional, setShowRefOptional] = useState(false);

  const [targetAcoustics, setTargetAcoustics] = useState(null);
  const [waveformImgUrl, setWaveformImgUrl] = useState(null);
  const [spectrogramImgUrl, setSpectrogramImgUrl] = useState(null);

  const [activeMode, setActiveMode] = useState(null); // 'detection' | 'speaker_verification' | 'combined'
  const [scanMode, setScanMode] = useState('first_window'); // 'first_window' | 'full_recording'
  const [resultData, setResultData] = useState(null);
  const [analyzedAt, setAnalyzedAt] = useState(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const [savingHistory, setSavingHistory] = useState(false);
  const [savedHistoryStatus, setSavedHistoryStatus] = useState('');
  const [historySaveError, setHistorySaveError] = useState('');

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

  // Clear sensitive client analysis state when logging out or switching accounts
  useEffect(() => {
    const nextUserId = user?.id || null;
    if (previousUserIdRef.current !== nextUserId) {
      previousUserIdRef.current = nextUserId;
      cancelInFlight();
      setTargetSlot(null);
      setRefSlot(null);
      setShowRefOptional(false);
      setResultData(null);
      setActiveMode(null);
      setAnalyzedAt(null);
      setErrorMsg('');
      setSavedHistoryStatus('');
      setHistorySaveError('');
    }
  }, [user?.id, cancelInFlight]);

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

  // Compute genuine client-side acoustic visuals & measurements when target audio changes
  useEffect(() => {
    let cancelled = false;
    if (!targetSlot?.file) {
      setTargetAcoustics(null);
      setWaveformImgUrl(null);
      setSpectrogramImgUrl(null);
      return undefined;
    }

    decodeAudioFile(targetSlot.file)
      .then((buffer) => {
        if (cancelled) return;
        const stats = measureDecodedAcousticStats(buffer);
        const wave = calculateWaveformData(buffer, 100);
        const spec = computeSpectrogram(buffer, 512, 96);
        setTargetAcoustics(stats);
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
      })
      .catch(() => {
        if (!cancelled) {
          setTargetAcoustics(null);
          setWaveformImgUrl(null);
          setSpectrogramImgUrl(null);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [targetSlot?.file, isAuthenticatedTheme]);

  const handleSelectTarget = useCallback(
    (file, knownDurationMs = null) => {
      const validationMsg = validateAudioFile(file, knownDurationMs, { minDurationSec: 0.1 });
      if (validationMsg) {
        setErrorMsg(validationMsg);
        return;
      }
      cancelInFlight();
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
      setSavedHistoryStatus('');
      setHistorySaveError('');
    },
    [cancelInFlight]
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
      setSavedHistoryStatus('');
      setHistorySaveError('');
    },
    [cancelInFlight]
  );

  const handleRemoveTarget = useCallback(() => {
    cancelInFlight();
    setTargetSlot(null);
    setResultData(null);
    setActiveMode(null);
    setAnalyzedAt(null);
    setErrorMsg('');
    setSavedHistoryStatus('');
    setHistorySaveError('');
  }, [cancelInFlight]);

  const handleRemoveRef = useCallback(() => {
    cancelInFlight();
    setRefSlot(null);
    setResultData(null);
    setActiveMode(null);
    setAnalyzedAt(null);
    setErrorMsg('');
    setSavedHistoryStatus('');
    setHistorySaveError('');
  }, [cancelInFlight]);

  const handleResetAll = useCallback(() => {
    cancelInFlight();
    setTargetSlot(null);
    setRefSlot(null);
    setResultData(null);
    setActiveMode(null);
    setAnalyzedAt(null);
    setErrorMsg('');
    setSavedHistoryStatus('');
    setHistorySaveError('');
  }, [cancelInFlight]);

  const executeAnalysis = async (requestedMode) => {
    if (!targetSlot?.file) {
      setErrorMsg('Please upload or record a target voice sample first.');
      return;
    }
    if (
      (requestedMode === 'speaker_verification' || requestedMode === 'combined') &&
      !refSlot?.file
    ) {
      setErrorMsg('A reference voice recording is required for speaker verification or combined analysis.');
      return;
    }

    if (abortRef.current) abortRef.current.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const reqId = ++requestIdRef.current;

    setAnalyzing(true);
    setErrorMsg('');
    setResultData(null);
    setActiveMode(requestedMode);
    setSavedHistoryStatus('');
    setHistorySaveError('');

    try {
      let responsePayload;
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
      setResultData(responsePayload);
      setAnalyzedAt(new Date().toISOString());

      const targetMeta =
        requestedMode === 'detection'
          ? responsePayload?.audio_metadata
          : responsePayload?.audio2_metadata;
      const targetDur = targetMeta?.duration_sec ?? targetMeta?.total_duration_sec;
      if (targetDur && !Number.isFinite(targetSlot.durationMs)) {
        setTargetSlot((prev) => (prev ? { ...prev, durationMs: targetDur * 1000 } : prev));
      }
    } catch (err) {
      if (err?.name === 'AbortError' || requestIdRef.current !== reqId) return;
      setErrorMsg(err?.message || 'Audio analysis failed. Please try again.');
    } finally {
      if (requestIdRef.current === reqId) {
        abortRef.current = null;
        setAnalyzing(false);
      }
    }
  };

  const handleSaveToHistory = async () => {
    if (!isAuthenticated || !accessToken || !resultData?.receipt_token) return;
    setSavingHistory(true);
    setHistorySaveError('');
    setSavedHistoryStatus('');
    try {
      const saved = await saveAnalysisToHistory(accessToken, {
        receiptToken: resultData.receipt_token,
        measuredAcoustics: targetAcoustics,
      });
      setSavedHistoryStatus(
        saved?.created
          ? 'Saved to your Supabase analysis history.'
          : 'Already saved in your Supabase history (duplicate prevented).'
      );
    } catch (err) {
      setHistorySaveError(
        err?.message ||
          'Unable to save to Supabase right now. You can still view and download the PDF report.'
      );
    } finally {
      setSavingHistory(false);
    }
  };

  const handleDownloadPdf = async () => {
    if (!resultData || !activeMode) return;
    const userDisplayName = isAuthenticated
      ? resolveDisplayUsername(user, profile, session)
      : 'Guest';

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

    let reportConfig;
    if (activeMode === 'detection') {
      const meta = resultData.audio_metadata || {};
      const risk = computeRuleBasedDetectionRisk(resultData);
      const covPct = Math.round((resultData.coverage_ratio ?? 1) * 100);
      reportConfig = {
        type: 'detection',
        analyzedAt,
        audioRows: [
          {
            role: 'Target',
            filename: targetSlot?.name || meta.filename,
            format: meta.source_format,
            duration: `${meta.duration_sec?.toFixed?.(2) ?? 'N/A'}s`,
            sampleRate: `${meta.original_sample_rate} -> ${meta.processed_sample_rate} Hz`,
            channels: `${meta.original_channels} -> Mono`,
            analyzedWindow:
              resultData.analysis_mode === 'full_recording' && (resultData.window_count || 1) > 1
                ? `${resultData.analyzed_duration_sec?.toFixed?.(2)}s (${covPct}% · ${resultData.window_count} win)`
                : meta.was_trimmed
                ? `First ~4.04s (${covPct}% coverage)`
                : meta.was_padded
                ? 'Padded to 64,600 (100%)'
                : '64,600 samples (100%)',
            fileSize: targetSlot?.size ? formatFileSize(targetSlot.size) : 'N/A',
          },
        ],
        resultRows: [
          ['AASIST Prediction', `${String(resultData.result).toUpperCase()} (uncalibrated model output)`],
          ['Rule-Based Risk', risk.label],
          ['Raw Bonafide Logit', resultData.raw_score.toFixed(4)],
          ['Raw Spoof Logit', resultData.spoof_logit.toFixed(4)],
          ['Logit Margin', resultData.logit_margin.toFixed(4)],
          ['CPU Processing Time', `${Math.round(resultData.processing_time_ms)} ms`],
        ],
        whyBullets: buildWhyThisResult({
          mode: 'detection',
          detection: resultData,
          acoustics: targetAcoustics,
        }),
        acousticRows,
        qualityRows: buildAudioQualityPdfRows(resultData.audio_quality),
        waveformImageDataUrl: waveformImgUrl,
        spectrogramImageDataUrl: spectrogramImgUrl,
        technicalRows: [
          ['AASIST Model', `${resultData.model?.name} (${resultData.model?.version})`],
          ['Pipeline Version', `${resultData.model?.pipeline_version || 'phase12-v1'} (${resultData.analysis_mode || 'first_window'})`],
          ['Device', String(resultData.model?.device || 'cpu').toUpperCase()],
          ['Window Coverage', `${resultData.analyzed_duration_sec?.toFixed?.(2) ?? '4.04'}s analyzed (${covPct}%, ${resultData.window_count || 1} window${(resultData.window_count || 1) > 1 ? 's' : ''})`],
          ['Limitations', resultData.limitations],
        ],
      };
    } else if (activeMode === 'speaker_verification') {
      const m1 = resultData.audio1_metadata || {};
      const m2 = resultData.audio2_metadata || {};
      reportConfig = {
        type: 'speaker_verification',
        analyzedAt,
        audioRows: [
          {
            role: 'Reference (file1)',
            filename: refSlot?.name || m1.filename,
            format: m1.source_format,
            duration: `${m1.duration_sec?.toFixed?.(2)}s`,
            sampleRate: `${m1.original_sample_rate} -> ${m1.processed_sample_rate} Hz`,
            channels: `${m1.original_channels} -> Mono`,
            analyzedWindow: 'Full duration (ECAPA)',
            fileSize: refSlot?.size ? formatFileSize(refSlot.size) : 'N/A',
          },
          {
            role: 'Suspected / Test (file2)',
            filename: targetSlot?.name || m2.filename,
            format: m2.source_format,
            duration: `${m2.duration_sec?.toFixed?.(2)}s`,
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
          ...buildAudioQualityPdfRows(resultData.audio1_quality, 'Reference'),
          ...buildAudioQualityPdfRows(resultData.audio2_quality, 'Comparison'),
        ],
        waveformImageDataUrl: waveformImgUrl,
        spectrogramImageDataUrl: spectrogramImgUrl,
        technicalRows: [
          ['ECAPA Model', `${resultData.model?.name} (${resultData.model?.version})`],
          ['Pipeline Version', resultData.model?.pipeline_version || 'phase12-v1'],
          ['Limitations', resultData.limitations],
        ],
      };
    } else {
      const m1 = resultData.audio1_metadata || {};
      const m2 = resultData.audio2_metadata || {};
      reportConfig = {
        type: 'combined',
        analyzedAt,
        audioRows: [
          {
            role: 'Reference (file1)',
            filename: refSlot?.name || m1.filename,
            format: m1.source_format,
            duration: `${m1.total_duration_sec}s`,
            sampleRate: `${m1.original_sample_rate} -> ${m1.processed_sample_rate} Hz`,
            channels: `${m1.original_channels} -> Mono`,
            analyzedWindow: `${m1.aasist_analyzed_duration_sec}s (${Math.round((m1.coverage_ratio ?? 1) * 100)}% · ${m1.window_count || 1} win)`,
            fileSize: refSlot?.size ? formatFileSize(refSlot.size) : 'N/A',
          },
          {
            role: 'Suspected (file2)',
            filename: targetSlot?.name || m2.filename,
            format: m2.source_format,
            duration: `${m2.total_duration_sec}s`,
            sampleRate: `${m2.original_sample_rate} -> ${m2.processed_sample_rate} Hz`,
            channels: `${m2.original_channels} -> Mono`,
            analyzedWindow: `${m2.aasist_analyzed_duration_sec}s (${Math.round((m2.coverage_ratio ?? 1) * 100)}% · ${m2.window_count || 1} win)`,
            fileSize: targetSlot?.size ? formatFileSize(targetSlot.size) : 'N/A',
          },
        ],
        resultRows: [
          ['Combined Rule-Based Assessment', `${resultData.combined_assessment} (${resultData.risk_level})`],
          ['Reliability Status', `${resultData.reliability_status || 'reliable'}${resultData.is_inconclusive ? ' (inconclusive)' : ''}`],
          ['Reference Reliability', resultData.reference_reliable ? 'Reliable (Genuine)' : 'UNTRUSTED (Spoof Flagged)'],
          ['Reference AASIST Prediction', `${resultData.reference_authenticity?.result} (bonafide ${resultData.reference_authenticity?.raw_score?.toFixed?.(4)})`],
          ['Suspected AASIST Prediction', `${resultData.suspected_authenticity?.result} (bonafide ${resultData.suspected_authenticity?.raw_score?.toFixed?.(4)})`],
          ['ECAPA Speaker Prediction', `${resultData.speaker_verification?.result} (cosine ${resultData.speaker_verification?.cosine_similarity?.toFixed?.(4)}, threshold ${resultData.speaker_verification?.threshold?.toFixed?.(2)})`],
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
          ...buildAudioQualityPdfRows(resultData.audio1_quality, 'Reference'),
          ...buildAudioQualityPdfRows(resultData.audio2_quality, 'Suspected'),
        ],
        waveformImageDataUrl: waveformImgUrl,
        spectrogramImageDataUrl: spectrogramImgUrl,
        technicalRows: [
          ['AASIST Model', `${resultData.models?.aasist?.name} (${resultData.models?.aasist?.version})`],
          ['ECAPA Model', `${resultData.models?.ecapa?.name} (${resultData.models?.ecapa?.version})`],
          ['Pipeline Version', resultData.models?.pipeline_version || 'phase12-v1'],
          ['Limitations', resultData.limitations],
        ],
      };
    }

    await downloadVoiceGuardPdf(reportConfig, {
      isAuthenticated,
      userName: userDisplayName,
      shareOnMobile: true,
    });
  };

  return (
    <div className="vg-page-bg text-white pt-24 pb-20">
      <div className="page-shell relative z-10 space-y-6">
        {/* Header */}
        <div className="light-band-glass p-6 sm:p-8">
          <div className="eyebrow mb-3">Unified AI Audio Analysis</div>
          <h1 className="font-display text-3xl sm:text-5xl font-bold text-white mb-3">
            Quick Voice Analysis
          </h1>
          <p className="text-white/85 text-sm sm:text-base max-w-3xl leading-relaxed">
            Upload, drag-and-drop, or record audio for real pretrained AASIST deepfake detection.
            Add an optional second reference recording to unlock ECAPA-TDNN speaker verification and
            combined analysis, inspect visualizations, and export a printable A4 PDF report.
          </p>
        </div>

        {/* Audio Inputs Grid */}
        <div className="grid lg:grid-cols-2 gap-6 items-start">
          {/* Primary Target Voice */}
          <div className="space-y-3">
            <SpeakerAudioSlot
              inputId="quick-target-audio-input"
              title="Target Voice Sample"
              badgeText="file (required)"
              accentClass="bg-brand-500/25 text-brand-300"
              icon={Shield}
              slotState={targetSlot}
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
              uploadPrompt="Upload or Drop Target Audio"
              roleLabel="Target"
            />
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
                      ? formatDuration(targetSlot.durationMs)
                      : 'Resolving...'}
                  </strong>
                </span>
              </div>
            )}
          </div>

          {/* Optional Reference Voice */}
          <div className="space-y-3">
            {!showRefOptional && !refSlot ? (
              <div className="glass-card p-6 flex flex-col justify-between h-full">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <span className="eyebrow">Optional Step</span>
                    <span className="text-xs text-white/65">Speaker Match &amp; Combined</span>
                  </div>
                  <h2 className="text-lg font-bold text-white mb-2 flex items-center gap-2">
                    <Fingerprint className="h-5 w-5 text-brand-300" />
                    Add Optional Reference Voice
                  </h2>
                  <p className="text-xs sm:text-sm text-white/80 leading-relaxed mb-4">
                    Need to verify whether the target voice matches a known speaker or detect
                    possible voice cloning? Attach a clean 3&ndash;10 second reference recording
                    from the trusted speaker.
                  </p>
                  <div className="rounded-xl bg-black/25 border border-white/10 p-3 text-xs text-white/75 flex items-start gap-2 mb-5">
                    <Info className="h-4 w-4 text-brand-300 flex-shrink-0 mt-0.5" />
                    <span>
                      Without a reference recording, VoiceGuard runs deepfake detection only and
                      never invents a speaker verification score.
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowRefOptional(true)}
                  className="btn-secondary w-full py-3"
                >
                  <Fingerprint className="h-4 w-4" /> Attach Reference Voice
                </button>
              </div>
            ) : (
              <>
                <SpeakerAudioSlot
                  inputId="quick-ref-audio-input"
                  title="Optional Reference Voice"
                  badgeText="file1 (optional)"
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
                  uploadPrompt="Upload Reference Voice (3-10s clear speech)"
                  roleLabel="Reference"
                />
                {refSlot && (
                  <div className="glass-card px-4 py-3 text-xs text-white/85 flex flex-wrap gap-4 justify-between">
                    <span>
                      Format: <strong>{extractFormatFromFile(refSlot.file)}</strong>
                    </span>
                    <span>
                      Size: <strong>{formatFileSize(refSlot.size)}</strong>
                    </span>
                    <span>
                      Duration:{' '}
                      <strong>
                        {Number.isFinite(refSlot.durationMs)
                          ? formatDuration(refSlot.durationMs)
                          : 'Resolving...'}
                      </strong>
                    </span>
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        {/* Client-side Real Signal Inspection Preview */}
        {(waveformImgUrl || spectrogramImgUrl || targetAcoustics) && (
          <div className="glass-card p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base sm:text-lg font-bold text-white flex items-center gap-2">
                <Waves className="h-5 w-5 text-brand-300" />
                Signal Visualizations &amp; Measured Acoustic Properties
              </h2>
              <span className="text-xs px-2.5 py-1 rounded-full bg-white/[0.08] border border-white/15 text-white/80">
                Measured in Browser (Separate from Neural Models)
              </span>
            </div>

            <div className="grid md:grid-cols-2 gap-4">
              {waveformImgUrl && (
                <div className="rounded-xl bg-black/35 border border-white/10 p-3">
                  <div className="text-xs font-semibold text-white/80 mb-2">
                    Time-Domain Waveform
                  </div>
                  <img
                    src={waveformImgUrl}
                    alt="Measured audio waveform"
                    className="w-full h-32 object-fill rounded-lg"
                  />
                </div>
              )}
              {spectrogramImgUrl && (
                <div className="rounded-xl bg-black/35 border border-white/10 p-3">
                  <div className="text-xs font-semibold text-white/80 mb-2">
                    Frequency-Domain 2D STFT Spectrogram
                  </div>
                  <img
                    src={spectrogramImgUrl}
                    alt="Measured audio spectrogram"
                    className="w-full h-32 object-fill rounded-lg"
                  />
                </div>
              )}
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

        {/* Action Panel */}
        <div className="glass-card p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <h2 className="text-lg font-bold text-white flex items-center gap-2">
              <Activity className="h-5 w-5 text-brand-300" />
              Run Backend AI Analysis
            </h2>
            <span className="text-xs text-white/70">
              {refSlot?.file
                ? 'Reference & Target loaded — Combined, ECAPA, or AASIST ready'
                : scanMode === 'full_recording'
                ? 'Full Recording Scan — checks sequential windows beyond ~4.04s'
                : 'Validated Baseline — AASIST scores first ~4.04s window'}
            </span>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl bg-black/25 border border-white/10 p-3 text-xs">
            <div>
              <span className="font-semibold text-white">AASIST Window Mode:</span>{' '}
              <span className="text-white/70">
                First-window (~4.04s) is recommended default; enable Full Recording Scan to check for splices after 4.04s.
              </span>
            </div>
            <div className="inline-flex rounded-lg bg-black/40 border border-white/10 p-1 self-start sm:self-auto flex-shrink-0">
              <button
                type="button"
                onClick={() => setScanMode('first_window')}
                className={`px-3 py-1.5 rounded-md font-semibold transition ${
                  scanMode === 'first_window'
                    ? 'bg-brand-500 text-white'
                    : 'text-white/70 hover:text-white'
                }`}
              >
                Baseline (~4.04s)
              </button>
              <button
                type="button"
                onClick={() => setScanMode('full_recording')}
                className={`px-3 py-1.5 rounded-md font-semibold transition ${
                  scanMode === 'full_recording'
                    ? 'bg-brand-500 text-white'
                    : 'text-white/70 hover:text-white'
                }`}
              >
                Full Recording
              </button>
            </div>
          </div>

          {!refSlot?.file ? (
            <button
              type="button"
              onClick={() => executeAnalysis('detection')}
              disabled={analyzing || !targetSlot?.file}
              className="w-full btn-primary py-4 text-base"
            >
              {analyzing ? 'Running AASIST Deepfake Detection...' : 'Analyze Voice'}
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
                  ? 'Verifying Speaker...'
                  : 'Verify Speaker (ECAPA)'}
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
                  : 'Detect AI Only (AASIST)'}
              </button>
            </div>
          )}

          {errorMsg && (
            <div
              role="alert"
              className="p-3.5 rounded-xl bg-red-500/20 border border-red-400/40 text-red-100 text-sm flex items-start gap-2"
            >
              <AlertTriangle className="h-4 w-4 flex-shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {historySaveError && (
            <div
              role="alert"
              className="p-3.5 rounded-xl bg-amber-500/20 border border-amber-400/40 text-amber-100 text-sm flex items-start gap-2"
            >
              <AlertTriangle className="h-4 w-4 flex-shrink-0 mt-0.5" />
              <span>{historySaveError}</span>
            </div>
          )}

          <AnimatePresence>
            {analyzing && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="py-8 flex flex-col items-center justify-center gap-3"
              >
                <div className="relative">
                  <div className="absolute inset-0 rounded-full bg-brand-500/25 blur-xl animate-pulse" />
                  <div className="relative h-14 w-14 rounded-full border-4 border-white/15 border-t-brand-400 animate-spin" />
                </div>
                <p className="mt-2 text-sm text-white/80 text-center">
                  Running CPU inference on FastAPI backend...
                </p>
                <button
                  type="button"
                  onClick={cancelInFlight}
                  className="btn-secondary text-xs py-2 px-4"
                >
                  Cancel Analysis
                </button>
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
              onSaveToHistory={isAuthenticated ? handleSaveToHistory : null}
              savingHistory={savingHistory}
              savedHistoryStatus={savedHistoryStatus}
              isAuthenticated={isAuthenticated}
              onReset={handleResetAll}
            />
          )}

          {resultData && !analyzing && activeMode === 'speaker_verification' && (
            <SpeakerResultCard
              verification={resultData}
              analyzedAt={analyzedAt}
              onDownloadReport={handleDownloadPdf}
              onSaveToHistory={isAuthenticated ? handleSaveToHistory : null}
              savingHistory={savingHistory}
              savedHistoryStatus={savedHistoryStatus}
              isAuthenticated={isAuthenticated}
              onReset={handleResetAll}
            />
          )}

          {resultData && !analyzing && activeMode === 'combined' && (
            <CombinedResultCard
              analysis={resultData}
              acoustics={targetAcoustics}
              analyzedAt={analyzedAt}
              onDownloadReport={handleDownloadPdf}
              onSaveToHistory={isAuthenticated ? handleSaveToHistory : null}
              savingHistory={savingHistory}
              savedHistoryStatus={savedHistoryStatus}
              isAuthenticated={isAuthenticated}
              onReset={handleResetAll}
            />
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
