/**
 * Guest free-trial API client.
 *
 * Security notes:
 * - Authoritative remaining credits ALWAYS come from GET /api/guest/quota or
 *   analysis responses backed by PostgreSQL (`public.guest_trials`).
 * - localStorage caches ONLY the opaque server-signed anonymous token string
 *   as a fallback header when cross-site cookies are blocked (e.g. Safari ITP).
 *   Editing or clearing localStorage never alters the DB-backed counter; cookie
 *   or server-side IP caps still enforce trial limits.
 */

import { getApiBaseUrl } from './detectionApi';

export const GUEST_TOKEN_HEADER = 'X-VoiceGuard-Guest-Token';
export const GUEST_REMAINING_HEADER = 'X-Guest-Quota-Remaining';
const GUEST_TOKEN_STORAGE_KEY = 'vg_guest_trial_token_v1';

export function getStoredGuestToken() {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(GUEST_TOKEN_STORAGE_KEY);
    return raw && raw.includes('.') ? raw.trim() : null;
  } catch {
    return null;
  }
}

export function storeGuestToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(GUEST_TOKEN_STORAGE_KEY, token.trim());
    }
  } catch {
    // Ignore storage quota/privacy mode failures; HttpOnly cookie remains primary.
  }
}

export async function fetchGuestQuota({ signal = null, accessToken = null } = {}) {
  const headers = {};
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  } else {
    const cachedToken = getStoredGuestToken();
    if (cachedToken) {
      headers[GUEST_TOKEN_HEADER] = cachedToken;
    }
  }

  const res = await fetch(`${getApiBaseUrl()}/api/guest/quota`, {
    method: 'GET',
    headers,
    credentials: 'include',
    signal,
  });

  const headerToken = res.headers.get(GUEST_TOKEN_HEADER);
  if (headerToken) storeGuestToken(headerToken);

  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const errBody = await res.json();
      if (errBody?.detail) detail = errBody.detail;
    } catch {
      // Ignore parse error
    }
    const err = new Error(detail);
    err.status = res.status;
    throw err;
  }

  const data = await res.json();
  if (data?.guest_token) storeGuestToken(data.guest_token);
  return data;
}

export function formatGuestTrialLabel(quota, { loading = false, error = '' } = {}) {
  if (loading && !quota) return 'Checking free trial...';
  if (error && !quota) return 'Free trial status unavailable';
  if (!quota || quota.bypass) return '';
  const remaining = Math.max(0, Number(quota.remaining ?? 0));
  if (quota.exhausted || remaining === 0) {
    return '0 free analyses remaining · Sign in to continue';
  }
  if (remaining === 1) {
    return '1 free analysis remaining';
  }
  return `${remaining} free analyses remaining`;
}
