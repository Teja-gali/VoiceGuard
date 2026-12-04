import { useState, useEffect, useCallback, useRef } from 'react';
import { renameHistoryRecord, saveAnalysisToHistory } from '../services/historyApi';
import { getPreferences, saveReportSnapshot } from '../services/workspaceApi';

/**
 * Shared Stage 4/5 hook managing automatic history saving (with dedup + Retry),
 * inline analysis renaming, re-analysis lineage, and automatic PDF snapshot saving.
 */
export function useAutoSaveWorkspace(accessToken, isAuthenticated) {
  const [preferences, setPreferences] = useState({
    auto_save_analyses: true,
    auto_save_reports: true,
  });
  const [savedRecord, setSavedRecord] = useState(null);
  const [savingHistory, setSavingHistory] = useState(false);
  const [autoSaveStatus, setAutoSaveStatus] = useState(''); // '' | 'saving' | 'saved' | 'error' | 'paused'
  const [autoSaveMessage, setAutoSaveMessage] = useState('');
  const [reportSavedNotice, setReportSavedNotice] = useState('');

  const lastPayloadRef = useRef(null);
  const savedReceiptRef = useRef('');

  useEffect(() => {
    let active = true;
    if (!isAuthenticated || !accessToken) return undefined;
    getPreferences(accessToken)
      .then((prefs) => {
        if (active && prefs) {
          setPreferences({
            auto_save_analyses: prefs.auto_save_analyses !== false,
            auto_save_reports: prefs.auto_save_reports !== false,
          });
        }
      })
      .catch(() => {
        // Default ON if preferences temporarily unreachable
      });
    return () => {
      active = false;
    };
  }, [accessToken, isAuthenticated]);

  const resetSaveState = useCallback(() => {
    lastPayloadRef.current = null;
    savedReceiptRef.current = '';
    setSavedRecord(null);
    setSavingHistory(false);
    setAutoSaveStatus('');
    setAutoSaveMessage('');
    setReportSavedNotice('');
  }, []);

  const persistHistory = useCallback(
    async (payload, { forceManual = false } = {}) => {
      if (!isAuthenticated || !accessToken || !payload?.receiptToken) return null;
      lastPayloadRef.current = payload;

      if (!forceManual && !preferences.auto_save_analyses) {
        setAutoSaveStatus('paused');
        setAutoSaveMessage('Auto-save is paused in Profile & Settings.');
        return null;
      }

      if (savedReceiptRef.current === payload.receiptToken && savedRecord) {
        setAutoSaveStatus('saved');
        setAutoSaveMessage('Saved to History');
        return savedRecord;
      }

      setSavingHistory(true);
      setAutoSaveStatus('saving');
      setAutoSaveMessage('Saving analysis...');

      try {
        const res = await saveAnalysisToHistory(accessToken, payload);
        savedReceiptRef.current = payload.receiptToken;
        setSavedRecord(res?.item || null);
        setAutoSaveStatus('saved');
        setAutoSaveMessage(
          res?.created ? 'Saved to History' : 'Already saved to History (duplicate prevented)'
        );
        return res?.item || null;
      } catch (err) {
        setAutoSaveStatus('error');
        setAutoSaveMessage(
          err?.message
            ? `Unable to save — ${err.message}`
            : 'Unable to save analysis right now.'
        );
        return null;
      } finally {
        setSavingHistory(false);
      }
    },
    [accessToken, isAuthenticated, preferences.auto_save_analyses, savedRecord]
  );

  const retrySave = useCallback(() => {
    if (!lastPayloadRef.current) return Promise.resolve(null);
    return persistHistory(lastPayloadRef.current, { forceManual: true });
  }, [persistHistory]);

  const manualSave = useCallback(() => {
    if (!lastPayloadRef.current) return Promise.resolve(null);
    return persistHistory(lastPayloadRef.current, { forceManual: true });
  }, [persistHistory]);

  const renameSavedAnalysis = useCallback(
    async (recordId, nextTitle) => {
      if (!accessToken || !recordId) return null;
      const updated = await renameHistoryRecord(accessToken, recordId, nextTitle);
      setSavedRecord(updated);
      return updated;
    },
    [accessToken]
  );

  const autoSavePdfReport = useCallback(
    async ({ analysisId, reportCode, title, analysisCategory, analysisResult, snapshotPayload }) => {
      if (!isAuthenticated || !accessToken || !preferences.auto_save_reports) return null;
      try {
        const saved = await saveReportSnapshot(accessToken, {
          analysisId: analysisId || savedRecord?.id || null,
          reportCode,
          title,
          analysisCategory,
          analysisResult,
          snapshotPayload,
        });
        setReportSavedNotice(`Saved PDF snapshot to My Reports (v${saved?.version || 1}).`);
        return saved;
      } catch {
        setReportSavedNotice('PDF downloaded (could not sync report snapshot to cloud right now).');
        return null;
      }
    },
    [accessToken, isAuthenticated, preferences.auto_save_reports, savedRecord?.id]
  );

  return {
    preferences,
    savedRecord,
    savingHistory,
    autoSaveStatus,
    autoSaveMessage,
    reportSavedNotice,
    resetSaveState,
    persistHistory,
    retrySave,
    manualSave,
    renameSavedAnalysis,
    autoSavePdfReport,
  };
}
