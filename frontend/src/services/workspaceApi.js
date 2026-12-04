import { authorizedBackendFetch } from './historyApi';

// --- Reports API ---
export async function listReports(
  accessToken,
  { tab = 'all', search = '', dateFrom = '', dateTo = '', limit = 50, offset = 0 } = {}
) {
  const params = new URLSearchParams({
    tab,
    limit: String(limit),
    offset: String(offset),
  });
  if (search) params.set('search', search);
  if (dateFrom) params.set('date_from', dateFrom);
  if (dateTo) params.set('date_to', dateTo);

  return authorizedBackendFetch(`/api/reports?${params.toString()}`, {
    accessToken,
    method: 'GET',
  });
}

export async function saveReportSnapshot(
  accessToken,
  { analysisId = null, reportCode, title, analysisCategory, analysisResult, snapshotPayload }
) {
  return authorizedBackendFetch('/api/reports', {
    accessToken,
    method: 'POST',
    body: {
      analysis_id: analysisId || null,
      report_code: reportCode,
      title,
      analysis_category: analysisCategory,
      analysis_result: analysisResult,
      snapshot_payload: snapshotPayload || {},
    },
  });
}

export async function recordReportDownload(accessToken, reportId) {
  return authorizedBackendFetch(`/api/reports/${encodeURIComponent(reportId)}/download`, {
    accessToken,
    method: 'POST',
  });
}

export async function updateReport(
  accessToken,
  reportId,
  { title = null, isFavorite = null, snapshotPayload = null }
) {
  const body = {};
  if (title !== null && title !== undefined) body.title = title;
  if (typeof isFavorite === 'boolean') body.is_favorite = isFavorite;
  if (snapshotPayload !== null && snapshotPayload !== undefined) {
    body.snapshot_payload = snapshotPayload;
  }
  return authorizedBackendFetch(`/api/reports/${encodeURIComponent(reportId)}`, {
    accessToken,
    method: 'PATCH',
    body,
  });
}

export async function deleteReport(accessToken, reportId) {
  return authorizedBackendFetch(`/api/reports/${encodeURIComponent(reportId)}`, {
    accessToken,
    method: 'DELETE',
  });
}

export async function deleteAllReports(accessToken) {
  return authorizedBackendFetch('/api/reports', {
    accessToken,
    method: 'DELETE',
  });
}

// --- Feedback API ---
export async function getAnalysisFeedback(accessToken, analysisId) {
  return authorizedBackendFetch(`/api/feedback/${encodeURIComponent(analysisId)}`, {
    accessToken,
    method: 'GET',
  });
}

export async function upsertAnalysisFeedback(
  accessToken,
  analysisId,
  { feedbackChoice, expectedLabel = null, comment = null, modelVersion = null }
) {
  return authorizedBackendFetch(`/api/feedback/${encodeURIComponent(analysisId)}`, {
    accessToken,
    method: 'PUT',
    body: {
      feedback_choice: feedbackChoice,
      expected_label: feedbackChoice === 'incorrect' ? expectedLabel || null : null,
      comment: comment || null,
      model_version: modelVersion || null,
    },
  });
}

export async function deleteAnalysisFeedback(accessToken, analysisId) {
  return authorizedBackendFetch(`/api/feedback/${encodeURIComponent(analysisId)}`, {
    accessToken,
    method: 'DELETE',
  });
}

// --- Preferences API ---
export async function getPreferences(accessToken) {
  return authorizedBackendFetch('/api/preferences', {
    accessToken,
    method: 'GET',
  });
}

export async function updatePreferences(accessToken, updates) {
  return authorizedBackendFetch('/api/preferences', {
    accessToken,
    method: 'PATCH',
    body: updates,
  });
}

// --- Dashboard API ---
export async function getWorkspaceDashboard(
  accessToken,
  { rangePreset = 'all', dateFrom = '', dateTo = '' } = {}
) {
  const params = new URLSearchParams({ range_preset: rangePreset });
  if (dateFrom) params.set('date_from', dateFrom);
  if (dateTo) params.set('date_to', dateTo);
  return authorizedBackendFetch(`/api/dashboard?${params.toString()}`, {
    accessToken,
    method: 'GET',
  });
}

// --- Account Deletion API ---
export async function deleteMyAccount(accessToken, { password = null, confirmationPhrase }) {
  return authorizedBackendFetch('/api/account/delete', {
    accessToken,
    method: 'POST',
    body: {
      ...(password ? { password } : {}),
      confirmation_phrase: confirmationPhrase,
    },
  });
}
