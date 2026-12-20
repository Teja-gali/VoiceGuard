import { useState, useEffect } from 'react';
import {
  AlertTriangle,
  BookmarkCheck,
  Check,
  Download,
  Share2,
  Edit2,
  Loader2,
  Lock,
  RefreshCw,
  RotateCcw,
  X,
} from 'lucide-react';
import ResultFeedbackCard from './ResultFeedbackCard';

/**
 * Shared result footer bar for Quick Voice Analysis & Audio Comparison cards:
 * - Truthful auto-save status & Retry fallback
 * - Inline analysis renaming (PATCH /api/history/{id})
 * - Download Report, Re-analyze Audio, Analyze Another Audio
 * - Private Result Feedback widget
 */
export default function AnalysisResultActionsBar({
  savedRecord = null,
  onRenameAnalysis = null,
  onDownloadReport = null,
  onReanalyze = null,
  reanalyzeLabel = 'Re-analyze Audio',
  onReset = null,
  resetLabel = 'Analyze Another Audio',
  onSaveToHistory = null,
  savingHistory = false,
  savedHistoryStatus = '',
  autoSaveStatus = '', // '' | 'saving' | 'saved' | 'error' | 'paused'
  autoSaveMessage = '',
  onRetrySave = null,
  reportSavedNotice = '',
  isAuthenticated = false,
  onRequireAuth = null,
  accessToken = null,
  feedbackType = 'authenticity',
  modelVersion = null,
}) {
  const [renaming, setRenaming] = useState(false);
  const [draftTitle, setDraftTitle] = useState('');
  const [renameBusy, setRenameBusy] = useState(false);
  const [renameErr, setRenameErr] = useState('');

  useEffect(() => {
    setDraftTitle(savedRecord?.title || '');
    setRenaming(false);
    setRenameErr('');
  }, [savedRecord?.id, savedRecord?.title]);

  const handleConfirmRename = async () => {
    const clean = draftTitle.trim();
    if (!clean || !savedRecord?.id || !onRenameAnalysis) return;
    setRenameBusy(true);
    setRenameErr('');
    try {
      await onRenameAnalysis(savedRecord.id, clean);
      setRenaming(false);
    } catch (err) {
      setRenameErr(err?.message || 'Unable to rename analysis.');
    } finally {
      setRenameBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Compact Auto-Save Status Strip */}
      {(autoSaveStatus || savedHistoryStatus) && (
        <div
          data-testid="auto-save-status-banner"
          className={`p-3 rounded-xl border text-xs flex flex-wrap items-center justify-between gap-2 ${
            autoSaveStatus === 'error'
              ? 'bg-amber-500/15 border-amber-400/40 text-amber-100'
              : autoSaveStatus === 'paused'
              ? 'bg-white/[0.06] border-white/15 text-white/80'
              : 'bg-brand-500/15 border-brand-400/35 text-white'
          }`}
        >
          <div className="flex items-center gap-2">
            {autoSaveStatus === 'saving' ? (
              <Loader2 className="h-4 w-4 text-brand-300 animate-spin flex-shrink-0" />
            ) : autoSaveStatus === 'error' ? (
              <AlertTriangle className="h-4 w-4 text-amber-300 flex-shrink-0" />
            ) : (
              <BookmarkCheck className="h-4 w-4 text-brand-300 flex-shrink-0" />
            )}
            <span>
              {autoSaveMessage ||
                savedHistoryStatus ||
                (autoSaveStatus === 'saving'
                  ? 'Saving analysis...'
                  : autoSaveStatus === 'saved'
                  ? 'Saved to History'
                  : '')}
            </span>
          </div>
          {autoSaveStatus === 'error' && onRetrySave && (
            <button
              type="button"
              onClick={onRetrySave}
              disabled={savingHistory}
              data-testid="retry-autosave-btn"
              className="px-3 py-1 rounded-lg bg-amber-500/25 hover:bg-amber-500/35 border border-amber-400/45 text-white font-semibold flex items-center gap-1"
            >
              <RefreshCw className="h-3 w-3" /> Retry
            </button>
          )}
          {autoSaveStatus === 'paused' && onSaveToHistory && (
            <button
              type="button"
              onClick={onSaveToHistory}
              disabled={savingHistory}
              className="px-3 py-1 rounded-lg bg-brand-500/25 hover:bg-brand-500/35 border border-brand-400/45 text-white font-semibold"
            >
              {savingHistory ? 'Saving...' : 'Save Manually'}
            </button>
          )}
        </div>
      )}

      {/* Report auto-save confirmation */}
      {reportSavedNotice && (
        <div
          data-testid="report-autosave-notice"
          className="p-2.5 rounded-xl bg-brand-500/15 border border-brand-400/35 text-xs text-white flex items-center gap-2"
        >
          <BookmarkCheck className="h-4 w-4 text-brand-300 flex-shrink-0" />
          <span>{reportSavedNotice}</span>
        </div>
      )}

      {/* Inline Rename Saved Analysis */}
      {isAuthenticated && savedRecord?.id && onRenameAnalysis && (
        <div className="p-3 rounded-xl bg-black/25 border border-white/10">
          {!renaming ? (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="text-white/80 truncate">
                Analysis Title:{' '}
                <strong className="text-white">{savedRecord.title || 'Saved Analysis'}</strong>
              </div>
              <button
                type="button"
                onClick={() => setRenaming(true)}
                data-testid="rename-analysis-btn"
                className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center gap-1 font-medium"
              >
                <Edit2 className="h-3 w-3" /> Rename Analysis
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={draftTitle}
                  onChange={(e) => setDraftTitle(e.target.value)}
                  maxLength={180}
                  data-testid="rename-analysis-input"
                  className="input-field py-2 text-xs flex-1 min-w-[180px]"
                  placeholder="Enter new analysis title..."
                />
                <button
                  type="button"
                  onClick={handleConfirmRename}
                  disabled={renameBusy || !draftTitle.trim()}
                  data-testid="rename-analysis-save-btn"
                  className="px-3 py-2 rounded-xl bg-brand-500 hover:bg-brand-600 text-white text-xs font-semibold flex items-center gap-1"
                >
                  <Check className="h-3.5 w-3.5" /> Save
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRenaming(false);
                    setDraftTitle(savedRecord.title || '');
                    setRenameErr('');
                  }}
                  className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs flex items-center gap-1"
                >
                  <X className="h-3.5 w-3.5" /> Cancel
                </button>
              </div>
              {renameErr && <div className="text-xs text-red-300">{renameErr}</div>}
            </div>
          )}
        </div>
      )}

      {/* Primary Action Buttons */}
      <div className="flex flex-col sm:flex-row flex-wrap gap-3">
        {onDownloadReport && (
          isAuthenticated ? (
            <button
              type="button"
              onClick={onDownloadReport}
              data-testid="download-report-btn"
              className="flex-1 btn-primary py-3"
            >
              <Download className="h-4 w-4" /> Download PDF
            </button>
          ) : (
            <button
              type="button"
              onClick={() => (onRequireAuth ? onRequireAuth() : onDownloadReport())}
              data-testid="signin-download-report-btn"
              className="flex-1 btn-primary py-3"
            >
              <Lock className="h-4 w-4" /> Sign in to download PDF
            </button>
          )
        )}
        {isAuthenticated && onDownloadReport && (
          <button type="button" className="flex-1 btn-secondary py-3"
            onClick={() => onDownloadReport('share')}>
            <Share2 className="h-4 w-4" /> Share PDF
          </button>
        )}
        {onReanalyze && (
          <button
            type="button"
            onClick={onReanalyze}
            data-testid="reanalyze-audio-btn"
            className="flex-1 btn-secondary py-3"
          >
            <RefreshCw className="h-4 w-4" /> {reanalyzeLabel}
          </button>
        )}
        {onReset && (
          <button
            type="button"
            onClick={onReset}
            data-testid="analyze-another-btn"
            className="flex-1 btn-secondary py-3"
          >
            <RotateCcw className="h-4 w-4" /> {resetLabel}
          </button>
        )}
      </div>

      {/* Private Feedback Section (Section 19) */}
      {isAuthenticated && savedRecord?.id && accessToken && (
        <ResultFeedbackCard
          analysisId={savedRecord.id}
          accessToken={accessToken}
          feedbackType={feedbackType}
          modelVersion={modelVersion}
        />
      )}
    </div>
  );
}
