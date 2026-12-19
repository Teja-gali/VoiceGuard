/**
 * VoiceGuard Backend Detection API Client.
 *
 * Sends real uploaded or recorded audio files to POST /api/detection/analyze
 * via multipart/form-data (`file` field) with verified Supabase Bearer auth
 * and maps backend/network errors cleanly.
 */

import { supabase } from '../lib/supabaseClient';
import {
  GUEST_TOKEN_HEADER,
  getStoredGuestToken,
  storeGuestToken,
} from './guestTrialApi';

export const PRODUCTION_DEFAULT_API_URL = 'https://voice-guard-jade.vercel.app';
export const BACKEND_MAX_UPLOAD_BYTES = 15 * 1024 * 1024; // Dedicated FastAPI limit (15 MiB)
export const VERCEL_MAX_REQUEST_BYTES = 4_500_000; // Vercel Serverless Function hard body limit (4.5 MB)
export const VERCEL_SAFE_PAYLOAD_BYTES = 4_350_000; // Safe audio budget leaving multipart overhead under 4.5 MB
export const MAX_UPLOAD_BYTES = BACKEND_MAX_UPLOAD_BYTES;
export const MIN_DURATION_SEC = 0.1;
export const MAX_DURATION_SEC = 120;
const REQUEST_TIMEOUT_MS = 85000;

export const SUPPORTED_AUDIO_EXTENSIONS = ['wav', 'webm', 'mp3', 'ogg', 'oga', 'opus', 'm4a', 'aac', 'flac'];
export const SUPPORTED_AUDIO_ACCEPT =
  '.wav,.webm,.mp3,.ogg,.oga,.opus,.m4a,.aac,.flac,audio/wav,audio/x-wav,audio/webm,audio/mpeg,audio/mp3,audio/ogg,audio/mp4,audio/aac,audio/flac';

export function isHostedProductionOrigin() {
  if (typeof window !== 'undefined' && window.location?.hostname) {
    const host = window.location.hostname.toLowerCase();
    return host !== 'localhost' && host !== '127.0.0.1' && host !== '[::1]';
  }
  return Boolean(import.meta.env.PROD);
}

export function getConfiguredApiUrl() {
  const raw = (import.meta.env.VITE_API_BASE_URL || '').trim();
  if (raw) {
    return raw.replace(/\/+$/, '');
  }
  return isHostedProductionOrigin() ? PRODUCTION_DEFAULT_API_URL : 'http://127.0.0.1:8000';
}

export function getApiBaseUrl() {
  // Route development API calls through the same-origin Vite /api proxy
  // so VITE_API_BASE_URL never bypasses the proxy or triggers browser CORS.
  if (import.meta.env.DEV) {
    return '';
  }
  return getConfiguredApiUrl();
}

export function isVercelBackendTarget() {
  return getConfiguredApiUrl().toLowerCase().includes('.vercel.app');
}

export function getUploadLimitInfo() {
  const isVercel = isVercelBackendTarget();
  const maxPayloadBytes = isVercel ? VERCEL_SAFE_PAYLOAD_BYTES : BACKEND_MAX_UPLOAD_BYTES;
  return {
    isVercel,
    maxSingleBytes: maxPayloadBytes,
    maxCombinedBytes: maxPayloadBytes,
    limitLabel: isVercel ? '4.5 MB' : '15 MB',
  };
}

function _formatMb(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export class DetectionApiError extends Error {
  constructor(
    message,
    { status = null, code = 'DETECTION_ERROR', detail = null, remaining = null } = {}
  ) {
    super(message);
    this.name = 'DetectionApiError';
    this.status = status;
    this.code = code;
    this.detail = detail;
    this.remaining = remaining;
  }
}

export function isSupportedAudioFile(file) {
  if (!file) return false;
  const name = (file.name || '').toLowerCase();
  const type = (file.type || '').toLowerCase().split(';')[0].trim();

  const hasValidExt = SUPPORTED_AUDIO_EXTENSIONS.some((ext) => name.endsWith(`.${ext}`));
  const validMimes = new Set([
    'audio/wav',
    'audio/x-wav',
    'audio/wave',
    'audio/vnd.wave',
    'audio/webm',
    'video/webm',
    'audio/ogg',
    'audio/opus',
    'audio/mpeg',
    'audio/mp3',
    'audio/mp4',
    'audio/m4a',
    'audio/x-m4a',
    'audio/aac',
    'audio/flac',
    'audio/x-flac',
  ]);
  const hasValidMime = validMimes.has(type);

  // If browser omits MIME or uses generic octet-stream, rely on extension; otherwise allow valid MIME or extension.
  if (!type || type === 'application/octet-stream') {
    return hasValidExt;
  }
  return hasValidExt || hasValidMime;
}

/**
 * Client-side pre-flight validation matching backend size, format, and duration bounds.
 */
export function validateAudioFile(file, durationMs = null, { minDurationSec = MIN_DURATION_SEC } = {}) {
  if (!file || !(file instanceof Blob)) {
    return 'Please upload or record an audio file first.';
  }
  if (file.size <= 0) {
    return 'The selected audio file is empty (0 bytes).';
  }
  const { isVercel, maxSingleBytes, limitLabel } = getUploadLimitInfo();
  if (file.size > maxSingleBytes) {
    return isVercel
      ? `File (${_formatMb(file.size)}) exceeds the ${limitLabel} Vercel request limit. Trim the recording or convert WAV to compressed MP3, WebM, OGG, or M4A.`
      : `File is larger than ${limitLabel}. Please select an audio file up to ${limitLabel}.`;
  }
  if (file.name && !isSupportedAudioFile(file)) {
    return 'Unsupported audio format. Please upload WAV, WebM/Opus, MP3, OGG, M4A, or FLAC.';
  }
  if (Number.isFinite(durationMs) && durationMs !== null) {
    const durationSec = durationMs / 1000;
    if (durationSec < minDurationSec) {
      return `Audio is too short (${durationSec.toFixed(2)}s). Minimum duration is ${minDurationSec}s.`;
    }
    if (durationSec > MAX_DURATION_SEC) {
      return `Audio is longer than ${MAX_DURATION_SEC} seconds (${durationSec.toFixed(1)}s). Maximum allowed duration is ${MAX_DURATION_SEC}s.`;
    }
  }
  return null;
}

/**
 * Validate two-audio uploads (speaker verification & combined analysis) including
 * combined multipart request size against Vercel's 4.5 MB serverless limit.
 */
export function validateCombinedAudioPayload(
  file1,
  file2,
  { duration1Ms = null, duration2Ms = null, minDurationSec = 0.5 } = {}
) {
  const err1 = validateAudioFile(file1, duration1Ms, { minDurationSec });
  if (err1) return `Audio 1 (Reference): ${err1}`;

  const err2 = validateAudioFile(file2, duration2Ms, { minDurationSec });
  if (err2) return `Audio 2 (Comparison): ${err2}`;

  const { isVercel, maxCombinedBytes, limitLabel } = getUploadLimitInfo();
  const totalBytes = (file1?.size || 0) + (file2?.size || 0);
  if (totalBytes > maxCombinedBytes) {
    return isVercel
      ? `Combined upload size (${_formatMb(totalBytes)} across both recordings) exceeds Vercel's ${limitLabel} total request limit. Use compressed MP3/WebM/OGG files or shorter clips so both recordings together stay under ${limitLabel}.`
      : `Combined upload size (${_formatMb(totalBytes)}) exceeds the ${limitLabel} limit.`;
  }
  return null;
}

function mapHttpErrorMessage(status, detail) {
  const cleanDetail = typeof detail === 'string' && detail.trim() ? detail.trim() : null;

  if (status === 401) {
    return cleanDetail || 'Authentication required or session expired. Please sign in to continue.';
  }
  if (status === 403) {
    return cleanDetail || 'You do not have permission to perform this action.';
  }
  if (status === 400) {
    return cleanDetail || 'Invalid or unsupported audio file. Please check the audio format and duration (0.1s–120s).';
  }
  if (status === 413) {
    const { isVercel, limitLabel } = getUploadLimitInfo();
    return isVercel
      ? `Uploaded request exceeds Vercel's ${limitLabel} payload limit. For two-audio comparisons, both files combined must stay under ${limitLabel} (use shorter clips or compressed MP3/WebM/OGG).`
      : 'Uploaded file exceeds the 15 MB maximum limit. Please use a smaller audio file.';
  }
  if (status === 422) {
    return cleanDetail || 'Malformed request parameters or missing audio file.';
  }
  if (status === 503) {
    return cleanDetail || 'AASIST detection model is currently unavailable on the backend server.';
  }
  if (status >= 500) {
    return cleanDetail || 'Server inference error while analyzing audio. Please check backend logs.';
  }
  return cleanDetail || `Request failed with HTTP ${status}.`;
}

export async function resolveSupabaseAccessToken(explicitToken = null) {
  if (explicitToken) return explicitToken;
  if (!supabase) return null;
  try {
    const { data } = await supabase.auth.getSession();
    return data?.session?.access_token || null;
  } catch {
    return null;
  }
}

export async function refreshSupabaseAccessToken() {
  if (!supabase) return null;
  try {
    const { data, error } = await supabase.auth.refreshSession();
    if (error) return null;
    return data?.session?.access_token || null;
  } catch {
    return null;
  }
}

/**
 * Pick the best browser-supported MediaRecorder MIME type (WebM/Opus, MP4/AAC Safari, OGG/Opus).
 */
export function getPreferredRecorderOptions() {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return {};
  }
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4;codecs=mp4a.40.2',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ];
  for (const mimeType of candidates) {
    if (MediaRecorder.isTypeSupported(mimeType)) {
      return { mimeType };
    }
  }
  return {};
}

/**
 * Shared multipart/form-data upload helper supporting both authenticated Bearer JWT
 * (with 401 refresh retry) and anonymous guest free-trial calls (HttpOnly cookie +
 * signed header fallback), timeout handling, and FastAPI error mapping.
 */
export async function postMultipartAudio(
  endpointPath,
  formData,
  { signal = null, accessToken = null } = {}
) {
  let token = await resolveSupabaseAccessToken(accessToken);

  const baseUrl = getApiBaseUrl();
  const normalizedPath = endpointPath.startsWith('/') ? endpointPath : `/${endpointPath}`;
  const endpoint = `${baseUrl}${normalizedPath}`;

  const timeoutController = new AbortController();
  const timeoutId = setTimeout(() => timeoutController.abort(), REQUEST_TIMEOUT_MS);

  const combinedSignal =
    signal && typeof AbortSignal !== 'undefined' && typeof AbortSignal.any === 'function'
      ? AbortSignal.any([signal, timeoutController.signal])
      : timeoutController.signal;

  const sendAttempt = (bearerToken) => {
    const headers = {};
    if (bearerToken) {
      headers.Authorization = `Bearer ${bearerToken}`;
    } else {
      const guestToken = getStoredGuestToken();
      if (guestToken) {
        headers[GUEST_TOKEN_HEADER] = guestToken;
      }
    }
    return fetch(endpoint, {
      method: 'POST',
      headers,
      credentials: 'include',
      body: formData,
      signal: combinedSignal,
    });
  };

  try {
    let response = await sendAttempt(token);

    if (response.status === 401 && token && !accessToken) {
      const refreshedToken = await refreshSupabaseAccessToken();
      if (refreshedToken) {
        response = await sendAttempt(refreshedToken);
      }
    }

    const headerGuestToken = response.headers.get(GUEST_TOKEN_HEADER);
    if (headerGuestToken) {
      storeGuestToken(headerGuestToken);
    }

    let payload = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }

    if (payload?.guest_token) {
      storeGuestToken(payload.guest_token);
    }
    if (payload?.guest_quota?.guest_token) {
      storeGuestToken(payload.guest_quota.guest_token);
    }

    if (!response.ok) {
      const detail = payload?.detail ?? null;
      const serverCode = typeof payload?.code === 'string' ? payload.code : `HTTP_${response.status}`;
      const remaining = typeof payload?.remaining === 'number' ? payload.remaining : null;
      throw new DetectionApiError(mapHttpErrorMessage(response.status, detail), {
        status: response.status,
        code: serverCode,
        detail,
        remaining,
      });
    }

    return payload;
  } catch (err) {
    if (err instanceof DetectionApiError) {
      throw err;
    }
    if (err?.name === 'AbortError') {
      throw new DetectionApiError(
        'Analysis request timed out or was cancelled. First serverless cold-start requests can take 10–20s before CPU inference completes.',
        { code: 'TIMEOUT' }
      );
    }
    throw new DetectionApiError(
      `Backend unavailable at ${baseUrl || '/api (Vite dev proxy)'}. Try again shortly.`,
      { code: 'BACKEND_UNAVAILABLE' }
    );
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Send audio File/Blob to POST /api/detection/analyze using multipart/form-data (`file`).
 */
export async function analyzeAudioWithAasist(
  file,
  { durationMs = null, signal = null, accessToken = null, analysisMode = 'first_window' } = {}
) {
  const validationError = validateAudioFile(file, durationMs);
  if (validationError) {
    throw new DetectionApiError(validationError, { status: 400, code: 'CLIENT_VALIDATION' });
  }

  const uploadName =
    file.name ||
    (file.type && file.type.includes('wav')
      ? `recording_${Date.now()}.wav`
      : `recording_${Date.now()}.webm`);

  const formData = new FormData();
  formData.append('file', file, uploadName);

  const query =
    analysisMode === 'full_recording' ? '?analysis_mode=full_recording' : '';
  const payload = await postMultipartAudio(`/api/detection/analyze${query}`, formData, {
    signal,
    accessToken,
  });

  if (
    !payload ||
    (payload.result !== 'genuine' && payload.result !== 'spoof') ||
    typeof payload.raw_score !== 'number' ||
    !Number.isFinite(payload.raw_score)
  ) {
    throw new DetectionApiError('Unexpected response format returned by detection backend.', {
      code: 'INVALID_RESPONSE',
    });
  }

  return payload;
}
