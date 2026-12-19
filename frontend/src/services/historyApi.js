import {
  getApiBaseUrl,
  DetectionApiError,
  resolveSupabaseAccessToken,
  refreshSupabaseAccessToken,
} from './detectionApi';

async function _parseJson(response) {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

export async function authorizedBackendFetch(
  path,
  { accessToken = null, method = 'GET', body = null, responseType = 'json' } = {}
) {
  const token = await resolveSupabaseAccessToken(accessToken);
  if (!token) {
    throw new DetectionApiError('Sign in is required for this operation.', {
      status: 401,
      code: 'AUTH_REQUIRED',
    });
  }

  const baseUrl = getApiBaseUrl();
  const buildOpts = (tok) => ({
    method,
    headers: {
      Authorization: `Bearer ${tok}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

  let response;
  try {
    response = await fetch(`${baseUrl}${path}`, buildOpts(token));
    if (response.status === 401) {
      const refreshed = await refreshSupabaseAccessToken();
      if (refreshed) {
        response = await fetch(`${baseUrl}${path}`, buildOpts(refreshed));
      }
    }
  } catch (err) {
    throw new DetectionApiError(`Backend unavailable at ${baseUrl || '/api (Vite dev proxy)'}.`, {
      status: 0,
      detail: err?.message,
    });
  }

  if (responseType === 'blob') {
    if (!response.ok) {
      const errJson = await _parseJson(response);
      throw new DetectionApiError(
        errJson?.detail || `Export failed (HTTP ${response.status}).`,
        { status: response.status, detail: errJson }
      );
    }
    return response;
  }

  const payload = await _parseJson(response);
  if (!response.ok) {
    throw new DetectionApiError(
      payload?.detail || `Request failed (HTTP ${response.status}).`,
      { status: response.status, detail: payload }
    );
  }
  return payload;
}

export async function saveAnalysisToHistory(
  accessToken,
  {
    receiptToken,
    measuredAcoustics = null,
    title = null,
    parentAnalysisId = null,
    visualizationSnapshot = null,
  }
) {
  if (!receiptToken) {
    throw new DetectionApiError(
      'Missing server verification receipt. Only backend-verified results can be saved.'
    );
  }

  return authorizedBackendFetch('/api/history', {
    accessToken,
    method: 'POST',
    body: {
      receipt_token: receiptToken,
      measured_acoustics: measuredAcoustics || null,
      ...(title ? { title } : {}),
      ...(parentAnalysisId ? { parent_analysis_id: parentAnalysisId } : {}),
      ...(visualizationSnapshot ? { visualization_snapshot: visualizationSnapshot } : {}),
    },
  });
}

export async function listAnalysisHistory(
  accessToken,
  {
    analysisType = '',
    analysisCategory = '',
    analysisResult = '',
    search = '',
    dateFrom = '',
    dateTo = '',
    sort = 'newest',
    limit = 20,
    offset = 0,
  } = {}
) {
  const params = new URLSearchParams({
    limit: String(limit),
    offset: String(offset),
    sort,
  });
  if (analysisType) params.set('analysis_type', analysisType);
  if (analysisCategory && analysisCategory !== 'all') {
    params.set('analysis_category', analysisCategory);
  }
  if (analysisResult) params.set('analysis_result', analysisResult);
  if (search) params.set('search', search);
  if (dateFrom) params.set('date_from', dateFrom);
  if (dateTo) params.set('date_to', dateTo);

  return authorizedBackendFetch(`/api/history?${params.toString()}`, {
    accessToken,
    method: 'GET',
  });
}

export async function getHistoryDashboard(accessToken, { limit = 5 } = {}) {
  const params = new URLSearchParams({ limit: String(limit) });
  return authorizedBackendFetch(`/api/history/dashboard?${params.toString()}`, {
    accessToken,
    method: 'GET',
  });
}

export async function getHistoryRecordById(accessToken, recordId) {
  return authorizedBackendFetch(`/api/history/${encodeURIComponent(recordId)}`, {
    accessToken,
    method: 'GET',
  });
}

export async function renameHistoryRecord(accessToken, recordId, title) {
  return authorizedBackendFetch(`/api/history/${encodeURIComponent(recordId)}`, {
    accessToken,
    method: 'PATCH',
    body: { title: String(title || '').trim() },
  });
}

export async function deleteHistoryRecord(accessToken, recordId) {
  return authorizedBackendFetch(`/api/history/${encodeURIComponent(recordId)}`, {
    accessToken,
    method: 'DELETE',
  });
}

export async function deleteAllAnalysisHistory(accessToken) {
  return authorizedBackendFetch('/api/history', {
    accessToken,
    method: 'DELETE',
  });
}

export async function exportHistoryCsv(
  accessToken,
  { analysisCategory = 'all', dateFrom = '', dateTo = '' } = {}
) {
  const params = new URLSearchParams();
  if (analysisCategory && analysisCategory !== 'all') {
    params.set('analysis_category', analysisCategory);
  }
  if (dateFrom) params.set('date_from', dateFrom);
  if (dateTo) params.set('date_to', dateTo);

  const qs = params.toString();
  const resp = await authorizedBackendFetch(`/api/history/export/csv${qs ? `?${qs}` : ''}`, {
    accessToken,
    method: 'GET',
    responseType: 'blob',
  });
  const blob = await resp.blob();
  const stamp = new Date().toISOString().slice(0, 10);
  return {
    blob,
    filename: `VoiceGuard_History_${stamp}.csv`,
  };
}
