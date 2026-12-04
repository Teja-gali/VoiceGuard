import { useEffect, useState, useRef, useCallback } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ChevronRight,
  Fingerprint,
  Layers,
  RotateCcw,
  Shield,
} from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from 'recharts';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import {
  decodeAudioFile,
  extractSpeakerEmbedding,
  calculateWaveformData,
  computeSpectrogram,
} from '../../utils/audioAnalysis';
import { validateAudioFile } from '../../services/detectionApi';
import {
  SPEAKER_MIN_DURATION_SEC,
  verifySpeakersWithEcapa,
} from '../../services/speakerApi';
import { saveAnalysisToHistory } from '../../services/historyApi';
import {
  buildAudioQualityPdfRows,
  downloadVoiceGuardPdf,
  renderSpectrogramSnapshotDataUrl,
  renderWaveformSnapshotDataUrl,
} from '../../utils/pdfReport';
import { buildWhyThisResult } from '../../utils/resultExplanation';
import { formatFileSize } from '../../utils';
import SpeakerAudioSlot from '../../components/SpeakerAudioSlot';
import SpeakerResultCard from '../../components/SpeakerResultCard';
import { resolveDisplayUsername } from '../HomePage';

function buildBandComparison(embA, embB) {
  if (!embA || !embB) return [];
  const norm = (vec) => Math.sqrt(vec.reduce((sum, v) => sum + v * v, 0)) || 1;
  const nA = norm(embA);
  const nB = norm(embB);
  return embA.map((v, i) => ({
    band: `B${i + 1}`,
    speakerA: Number((v / nA).toFixed(3)),
    speakerB: Number(((embB[i] || 0) / nB).toFixed(3)),
  }));
}

export default function SpeakerVerificationFeature() {
  const { user, profile, session, accessToken, isAuthenticated } = useAuth();
  const { isAuthenticatedTheme } = useTheme();

  const [speakerA, setSpeakerA] = useState(null);
  const [speakerB, setSpeakerB] = useState(null);
  const [embA, setEmbA] = useState(null);
  const [embB, setEmbB] = useState(null);
  const [waveformImgUrl, setWaveformImgUrl] = useState(null);
  const [spectrogramImgUrl, setSpectrogramImgUrl] = useState(null);
  const [verificationResult, setVerificationResult] = useState(null);
  const [analyzedAt, setAnalyzedAt] = useState(null);
  const [bandComparison, setBandComparison] = useState([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [savingHistory, setSavingHistory] = useState(false);
  const [savedHistoryStatus, setSavedHistoryStatus] = useState('');

  const abortRef = useRef(null);
  const requestIdRef = useRef(0);

  const cancelInFlight = useCallback(() => {
    requestIdRef.current += 1;
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setIsProcessing(false);
  }, []);

  useEffect(() => {
    return () => {
      if (abortRef.current) abortRef.current.abort();
    };
  }, []);

  useEffect(() => {
    const url = speakerA?.url;
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [speakerA?.url]);

  useEffect(() => {
    const url = speakerB?.url;
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [speakerB?.url]);

  const handleSelectSlot = async (slot, file, durationMs = null) => {
    const validationErr = validateAudioFile(file, durationMs, {
      minDurationSec: SPEAKER_MIN_DURATION_SEC,
    });
    if (validationErr) {
      setErrorMsg(validationErr);
      return;
    }

    cancelInFlight();
    setErrorMsg('');
    setVerificationResult(null);
    setAnalyzedAt(null);
    setSavedHistoryStatus('');

    const slotObj = {
      file,
      url: URL.createObjectURL(file),
      name: file.name,
      size: file.size,
      durationMs: Number.isFinite(durationMs) ? durationMs : null,
    };

    if (slot === 'A') setSpeakerA(slotObj);
    else setSpeakerB(slotObj);

    try {
      const buffer = await decodeAudioFile(file);
      const melVec = extractSpeakerEmbedding(buffer);
      const nextA = slot === 'A' ? melVec : embA;
      const nextB = slot === 'B' ? melVec : embB;
      if (slot === 'A') setEmbA(melVec);
      else {
        setEmbB(melVec);
        const wave = calculateWaveformData(buffer, 100);
        const spec = computeSpectrogram(buffer, 512, 96);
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
      if (nextA && nextB) setBandComparison(buildBandComparison(nextA, nextB));
    } catch {
      // Ignore client-side decode failures; backend handles MP3/OGG/FLAC/WebM via PyAV
    }
  };

  const handleVerify = async () => {
    if (!speakerA?.file || !speakerB?.file) {
      setErrorMsg('Please upload or record both Reference and Comparison voices.');
      return;
    }
    if (abortRef.current) abortRef.current.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const reqId = ++requestIdRef.current;

    setIsProcessing(true);
    setErrorMsg('');
    setVerificationResult(null);
    setSavedHistoryStatus('');
    try {
      const res = await verifySpeakersWithEcapa(speakerA.file, speakerB.file, {
        duration1Ms: speakerA.durationMs,
        duration2Ms: speakerB.durationMs,
        signal: controller.signal,
      });
      if (requestIdRef.current !== reqId) return;
      setVerificationResult(res);
      setAnalyzedAt(new Date().toISOString());
    } catch (err) {
      if (err?.name === 'AbortError' || requestIdRef.current !== reqId) return;
      setErrorMsg(err?.message || 'Speaker verification failed. Please try again.');
    } finally {
      if (requestIdRef.current === reqId) setIsProcessing(false);
    }
  };

  const handleReset = () => {
    cancelInFlight();
    setSpeakerA(null);
    setSpeakerB(null);
    setEmbA(null);
    setEmbB(null);
    setWaveformImgUrl(null);
    setSpectrogramImgUrl(null);
    setVerificationResult(null);
    setAnalyzedAt(null);
    setBandComparison([]);
    setErrorMsg('');
    setSavedHistoryStatus('');
  };

  const handleDownloadPdf = async () => {
    if (!verificationResult) return;
    const m1 = verificationResult.audio1_metadata || {};
    const m2 = verificationResult.audio2_metadata || {};
    await downloadVoiceGuardPdf(
      {
        type: 'speaker_verification',
        analyzedAt,
        audioRows: [
          {
            role: 'Reference (file1)',
            filename: speakerA?.name || m1.filename,
            format: m1.source_format,
            duration: `${m1.duration_sec?.toFixed?.(2)}s`,
            sampleRate: `${m1.original_sample_rate} -> ${m1.processed_sample_rate} Hz`,
            channels: `${m1.original_channels} -> Mono`,
            analyzedWindow: 'Full recording (ECAPA)',
            fileSize: speakerA?.size ? formatFileSize(speakerA.size) : 'N/A',
          },
          {
            role: 'Comparison (file2)',
            filename: speakerB?.name || m2.filename,
            format: m2.source_format,
            duration: `${m2.duration_sec?.toFixed?.(2)}s`,
            sampleRate: `${m2.original_sample_rate} -> ${m2.processed_sample_rate} Hz`,
            channels: `${m2.original_channels} -> Mono`,
            analyzedWindow: 'Full recording (ECAPA)',
            fileSize: speakerB?.size ? formatFileSize(speakerB.size) : 'N/A',
          },
        ],
        resultRows: [
          [
            'ECAPA-TDNN Prediction',
            verificationResult.result === 'same_speaker' ? 'Same Speaker' : 'Different Speaker',
          ],
          [
            'Reliability Status',
            `${verificationResult.reliability_status || 'reliable'}${verificationResult.is_inconclusive ? ' (inconclusive/caution)' : ''}`,
          ],
          ['Raw Cosine Similarity', verificationResult.cosine_similarity.toFixed(4)],
          ['Decision Threshold', verificationResult.threshold.toFixed(2)],
          ['Embedding Dimension', `${verificationResult.embedding_dimension || 192}-D`],
          ['CPU Processing Time', `${Math.round(verificationResult.processing_time_ms)} ms`],
        ],
        whyBullets: buildWhyThisResult({
          mode: 'speaker_verification',
          speaker: verificationResult,
        }),
        qualityRows: [
          ...buildAudioQualityPdfRows(verificationResult.audio1_quality, 'Reference'),
          ...buildAudioQualityPdfRows(verificationResult.audio2_quality, 'Comparison'),
        ],
        waveformImageDataUrl: waveformImgUrl,
        spectrogramImageDataUrl: spectrogramImgUrl,
        technicalRows: [
          ['ECAPA Model', `${verificationResult.model?.name} (${verificationResult.model?.version})`],
          ['Pipeline Version', verificationResult.model?.pipeline_version || 'phase12-v1'],
          ['Limitations', verificationResult.limitations],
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
    if (!isAuthenticated || !accessToken || !verificationResult?.receipt_token) return;
    setSavingHistory(true);
    try {
      const saved = await saveAnalysisToHistory(accessToken, {
        receiptToken: verificationResult.receipt_token,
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
          <span className="text-white font-semibold">Speaker Verification</span>
        </div>

        <div className="light-band-glass p-6 sm:p-8 mb-8">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div>
              <div className="eyebrow mb-2">Feature 03 · ECAPA-TDNN Speaker Verification</div>
              <h1 className="text-3xl sm:text-4xl font-display font-bold text-white flex items-center gap-3">
                <Fingerprint className="h-9 w-9 text-brand-300" />
                Speaker Verification
              </h1>
              <p className="mt-2 text-white/85 max-w-2xl text-sm sm:text-base">
                Compare two speech recordings using the backend SpeechBrain ECAPA-TDNN model (192-D
                speaker embeddings and cosine similarity). Recommend 3&ndash;10 seconds of clear
                speech.
              </p>
            </div>

            <Link to="/quick-analysis" className="btn-secondary text-sm self-start md:self-auto">
              <Layers className="h-4 w-4" /> Quick Voice Analysis
            </Link>
          </div>
        </div>

        <div className="grid lg:grid-cols-2 gap-6 mb-8">
          <SpeakerAudioSlot
            inputId="sv-voice-a"
            title="Voice Profile 1 (Reference)"
            badgeText="file1"
            accentClass="bg-brand-500/20 text-brand-300"
            icon={Fingerprint}
            slotState={speakerA}
            onSelectFile={(f, ms) => handleSelectSlot('A', f, ms)}
            onRemove={() => {
              cancelInFlight();
              setSpeakerA(null);
              setEmbA(null);
              setVerificationResult(null);
              setAnalyzedAt(null);
              setBandComparison([]);
            }}
            onDurationResolved={(ms) =>
              setSpeakerA((prev) => (prev ? { ...prev, durationMs: ms } : prev))
            }
            onRecordingStarted={() => setErrorMsg('')}
            onError={(msg) => setErrorMsg(msg)}
            uploadPrompt="Upload Reference Audio"
            roleLabel="Reference"
          />

          <SpeakerAudioSlot
            inputId="sv-voice-b"
            title="Voice Profile 2 (Comparison)"
            badgeText="file2"
            accentClass="bg-amber-500/20 text-amber-300"
            icon={Shield}
            slotState={speakerB}
            onSelectFile={(f, ms) => handleSelectSlot('B', f, ms)}
            onRemove={() => {
              cancelInFlight();
              setSpeakerB(null);
              setEmbB(null);
              setWaveformImgUrl(null);
              setSpectrogramImgUrl(null);
              setVerificationResult(null);
              setAnalyzedAt(null);
              setBandComparison([]);
            }}
            onDurationResolved={(ms) =>
              setSpeakerB((prev) => (prev ? { ...prev, durationMs: ms } : prev))
            }
            onRecordingStarted={() => setErrorMsg('')}
            onError={(msg) => setErrorMsg(msg)}
            uploadPrompt="Upload Comparison Audio"
            roleLabel="Comparison"
          />
        </div>

        <div className="glass-card p-6 mb-8">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <div className="text-sm font-bold text-white">ECAPA-TDNN Cosine Verification</div>
              <div className="text-xs text-white/75">
                Submits both recordings to POST /api/speaker/verify using threshold 0.25.
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={handleVerify}
                disabled={isProcessing || !speakerA?.file || !speakerB?.file}
                className="btn-primary py-3 px-6 text-sm"
              >
                {isProcessing ? 'Comparing Voices...' : 'Compare Voices'}
              </button>
              {isProcessing && (
                <button
                  type="button"
                  onClick={cancelInFlight}
                  className="btn-secondary py-3 px-4 text-xs"
                >
                  Cancel
                </button>
              )}
              {(speakerA || speakerB) && (
                <button type="button" onClick={handleReset} className="btn-secondary py-3 px-4 text-xs">
                  <RotateCcw className="h-3.5 w-3.5" /> Reset
                </button>
              )}
            </div>
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="mt-4 p-3 rounded-xl bg-red-500/20 border border-red-400/40 text-red-100 text-xs flex items-start gap-2"
            >
              <AlertTriangle className="h-4 w-4 flex-shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}
        </div>

        {verificationResult && (
          <div className="space-y-6">
            <SpeakerResultCard
              verification={verificationResult}
              analyzedAt={analyzedAt}
              onDownloadReport={handleDownloadPdf}
              onSaveToHistory={isAuthenticated ? handleSaveToHistory : null}
              savingHistory={savingHistory}
              savedHistoryStatus={savedHistoryStatus}
              isAuthenticated={isAuthenticated}
              onReset={handleReset}
            />

            {bandComparison.length > 0 && (
              <div className="glass-card p-6">
                <h3 className="text-base font-bold text-white mb-2">
                  Supplementary 16-Band Acoustic Energy Profile
                </h3>
                <p className="text-xs text-white/75 mb-6">
                  Client-side spectral energy distribution for inspection (identity prediction comes
                  exclusively from backend ECAPA-TDNN embeddings).
                </p>

                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={bandComparison} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                      <XAxis dataKey="band" stroke="#cbd5e1" fontSize={11} tickLine={false} />
                      <YAxis stroke="#cbd5e1" fontSize={11} tickLine={false} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#111827',
                          border: '1px solid rgba(255,255,255,0.2)',
                          borderRadius: '0.75rem',
                          color: '#ffffff',
                          fontSize: '12px',
                        }}
                      />
                      <Legend />
                      <Bar
                        dataKey="speakerA"
                        name="Voice 1 (Reference)"
                        fill={isAuthenticatedTheme ? '#F97316' : '#10B981'}
                        radius={[4, 4, 0, 0]}
                      />
                      <Bar
                        dataKey="speakerB"
                        name="Voice 2 (Comparison)"
                        fill="#38bdf8"
                        radius={[4, 4, 0, 0]}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
