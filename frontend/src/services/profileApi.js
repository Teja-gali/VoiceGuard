import {
  DetectionApiError,
  getApiBaseUrl,
  refreshSupabaseAccessToken,
} from './detectionApi';

async function _parseJsonSafe(response) {
  try {
    return await response.json();
  } catch (_) {
    return null;
  }
}

function _buildHeaders(accessToken, extra = {}) {
  return {
    Authorization: `Bearer ${accessToken}`,
    ...extra,
  };
}

async function _fetchProfileWithRefresh(url, accessToken, optionsBuilder) {
  const baseUrl = getApiBaseUrl();
  let response;
  try {
    response = await fetch(url, optionsBuilder(accessToken));
    if (response.status === 401) {
      const refreshed = await refreshSupabaseAccessToken();
      if (refreshed) {
        response = await fetch(url, optionsBuilder(refreshed));
      }
    }
  } catch (err) {
    throw new DetectionApiError(
      `Backend unavailable while reaching ${baseUrl}. Check that the FastAPI server is running.`,
      { status: 0, detail: err?.message }
    );
  }
  return response;
}

/**
 * Fetch the authenticated user's profile from FastAPI (`GET /api/profiles/me`).
 */
export async function fetchMyProfile(accessToken) {
  if (!accessToken) {
    throw new DetectionApiError('Authentication token is required.');
  }

  const baseUrl = getApiBaseUrl();
  const response = await _fetchProfileWithRefresh(
    `${baseUrl}/api/profiles/me`,
    accessToken,
    (tok) => ({
      method: 'GET',
      headers: _buildHeaders(tok),
    })
  );

  const payload = await _parseJsonSafe(response);
  if (!response.ok) {
    throw new DetectionApiError(
      payload?.detail || `Failed to load profile (HTTP ${response.status}).`,
      { status: response.status, detail: payload }
    );
  }
  return payload;
}

/**
 * Update the authenticated user's profile (`PATCH /api/profiles/me`).
 */
export async function updateMyProfile(accessToken, { full_name, avatar_url }) {
  if (!accessToken) {
    throw new DetectionApiError('Authentication token is required.');
  }

  const baseUrl = getApiBaseUrl();
  const response = await _fetchProfileWithRefresh(
    `${baseUrl}/api/profiles/me`,
    accessToken,
    (tok) => ({
      method: 'PATCH',
      headers: _buildHeaders(tok, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        full_name: full_name ?? null,
        avatar_url: avatar_url ?? null,
      }),
    })
  );

  const payload = await _parseJsonSafe(response);
  if (!response.ok) {
    throw new DetectionApiError(
      payload?.detail || `Failed to update profile (HTTP ${response.status}).`,
      { status: response.status, detail: payload }
    );
  }
  return payload;
}
