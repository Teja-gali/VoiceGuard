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

async function _authorizedFetch(path, { accessToken = null, method = 'GET', body = null } = {}) {
  const token = await resolveSupabaseAccessToken(accessToken);
  if (!token) {
    throw new DetectionApiError('Sign in is required to access analysis history.', {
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
    throw new DetectionApiError(`Backend unavailable at ${baseUrl}.`, {
      status: 0,
      detail: err?.message,
    });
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
  { receiptToken, measuredAcoustics = null }
) {
  if (!receiptToken) {
    throw new DetectionApiError(
      'Missing server verification receipt. Only backend-verified results can be saved.'
    );
  }

  return _authorizedFetch('/api/history', {
    accessToken,
    method: 'POST',
    body: {
      receipt_token: receiptToken,
      measured_acoustics: measuredAcoustics || null,
    },
  });
}

export async function listAnalysisHistory(
  accessToken,
  { analysisType = '', analysisResult = '', limit = 20, offset = 0 } = {}
) {
  const params = new URLSearchParams({
    limit: String(limit),
    offset: String(offset),
  });
  if (analysisType) params.set('analysis_type', analysisType);
  if (analysisResult) params.set('analysis_result', analysisResult);

  return _authorizedFetch(`/api/history?${params.toString()}`, {
    accessToken,
    method: 'GET',
  });
}

export async function getHistoryDashboard(accessToken, { limit = 5 } = {}) {
  const params = new URLSearchParams({ limit: String(limit) });
  return _authorizedFetch(`/api/history/dashboard?${params.toString()}`, {
    accessToken,
    method: 'GET',
  });
}

export async function getHistoryRecordById(accessToken, recordId) {
  return _authorizedFetch(`/api/history/${encodeURIComponent(recordId)}`, {
    accessToken,
    method: 'GET',
  });
}

export async function deleteHistoryRecord(accessToken, recordId) {
  return _authorizedFetch(`/api/history/${encodeURIComponent(recordId)}`, {
    accessToken,
    method: 'DELETE',
  });
}
