import { useState, useEffect, useCallback } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Upload,
  Mic,
  Play,
  Square,
  FileAudio,
  Shield,
  AlertTriangle,
} from 'lucide-react';
import { audioService } from '../services';
import {
  SUPPORTED_AUDIO_ACCEPT,
  analyzeAudioWithAasist,
  downloadDetectionReport,
  validateAudioFile,
} from '../services/detectionApi';
import { formatDuration, formatFileSize } from '../utils';
import { useAudio } from '../hooks/useAudio';
import { useMicrophoneRecorder } from '../hooks/useRecorder';
import DetectionResultCard from '../components/DetectionResultCard';

export default function EasyModePage() {
  const navigate = useNavigate();
  const audio = useAudio(null);
  const [selectedFile, setSelectedFile] = useState(null);
  const [audioUrl, setAudioUrl] = useState(null);
  const [fileName, setFileName] = useState('');
  const [fileSize, setFileSize] = useState(0);
  const [durationMs, setDurationMs] = useState(null);
  const [dragActive, setDragActive] = useState(false);
  const [analysis, setAnalysis] = useState(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisError, setAnalysisError] = useState('');

  useEffect(() => {
    return () => {
      if (audioUrl) audioService.revokeUrl(audioUrl);
    };
  }, [audioUrl]);

  const applyAudioSelection = useCallback(
    (file, knownDurationMs = null) => {
      const validationMsg = validateAudioFile(file, knownDurationMs);
      if (validationMsg) {
        setAnalysisError(validationMsg);
        return;
      }

      if (audio.isPlaying) audio.pause();
      if (audioUrl) audioService.revokeUrl(audioUrl);

      setSelectedFile(file);
      setAudioUrl(URL.createObjectURL(file));
      setFileName(file.name);
      setFileSize(file.size);
      setDurationMs(Number.isFinite(knownDurationMs) ? knownDurationMs : null);
      setAnalysis(null);
      setAnalysisError('');
    },
    [audio, audioUrl]
  );

  const handleUpload = (e) => {
    const file = e.target.files?.[0];
    if (file) applyAudioSelection(file);
    e.target.value = '';
  };

  const { isRecording, startRecording, stopRecording } = useMicrophoneRecorder({
    onRecorded: (recordedFile, elapsedMs) => {
      applyAudioSelection(recordedFile, elapsedMs);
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

  const handleReset = () => {
    if (audio.isPlaying) audio.pause();
    if (audioUrl) audioService.revokeUrl(audioUrl);
    setSelectedFile(null);
    setAudioUrl(null);
    setFileName('');
    setFileSize(0);
    setDurationMs(null);
    setAnalysis(null);
    setAnalysisError('');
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

      <main className="page-shell py-12">
        {/* Page title */}
        <div className="mb-10">
          <div className="eyebrow mb-4">Easy Mode</div>
          <h1 className="font-display text-4xl sm:text-5xl font-bold text-white mb-3">
            Voice Deepfake Detection
          </h1>
          <p className="text-white/60 text-lg max-w-2xl">
            Upload an audio file or record directly via microphone to run server-side AASIST
            deepfake detection and inspect raw model scores.
          </p>
        </div>

        <div className="grid lg:grid-cols-2 gap-8">
          {/* Left: input */}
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
                  if (file) applyAudioSelection(file);
                }}
                onClick={() => document.getElementById('easy-audio-input')?.click()}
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
                  id="easy-audio-input"
                  type="file"
                  accept={SUPPORTED_AUDIO_ACCEPT}
                  className="hidden"
                  onChange={handleUpload}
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

            {/* Audio player */}
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.1 }}
              className="glass-card p-6"
            >
              <h2 className="text-lg font-bold text-white mb-4">Audio Player</h2>

              {audioUrl ? (
                <div className="space-y-4">
                  <div className="p-4 rounded-xl bg-white/[0.04] border border-white/10">
                    <audio
                      src={audioUrl}
                      ref={audio.setAudioElement}
                      className="w-full audio-hidden"
                      onLoadedMetadata={(e) => {
                        const dur = e.currentTarget.duration;
                        if (Number.isFinite(dur) && dur > 0) {
                          setDurationMs(dur * 1000);
                        }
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
                </div>
              ) : (
                <div className="p-8 text-center rounded-xl bg-white/[0.02] border border-dashed border-white/10">
                  <p className="text-white/40 text-sm">No audio selected yet.</p>
                </div>
              )}
            </motion.div>
          </div>

          {/* Right: analysis */}
          <div className="space-y-6">
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.2 }}
              className="glass-card p-6"
            >
              <h2 className="text-lg font-bold text-white mb-4">Analysis</h2>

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
                    <Shield className="h-5 w-5" /> Analyze Voice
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

              {/* Loading animation */}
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

            <AnimatePresence>
              {analysis && !analyzing && (
                <DetectionResultCard
                  analysis={analysis}
                  onDownloadReport={() => downloadDetectionReport(analysis)}
                  onReset={handleReset}
                />
              )}
            </AnimatePresence>
          </div>
        </div>
      </main>
    </div>
  );
}
