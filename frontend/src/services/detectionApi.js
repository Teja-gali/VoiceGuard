/**
 * VoiceGuard Backend Detection API Client.
 *
 * Sends real uploaded or recorded audio files to POST /api/detection/analyze
 * via multipart/form-data (`file` field) with verified Supabase Bearer auth
 * and maps backend/network errors cleanly.
 */

import { supabase } from '../lib/supabaseClient';

export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024; // Matches backend MAX_AUDIO_UPLOAD_BYTES (15 MiB)
export const MIN_DURATION_SEC = 0.1;
export const MAX_DURATION_SEC = 120;
const REQUEST_TIMEOUT_MS = 75000;

export const SUPPORTED_AUDIO_EXTENSIONS = ['wav', 'webm', 'mp3', 'ogg', 'oga', 'opus', 'm4a', 'aac', 'flac'];
export const SUPPORTED_AUDIO_ACCEPT =
  '.wav,.webm,.mp3,.ogg,.oga,.opus,.m4a,.aac,.flac,audio/wav,audio/x-wav,audio/webm,audio/mpeg,audio/mp3,audio/ogg,audio/mp4,audio/aac,audio/flac';

export function getApiBaseUrl() {
  const raw = import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8000';
  return String(raw).replace(/\/+$/, '');
}

export class DetectionApiError extends Error {
  constructor(message, { status = null, code = 'DETECTION_ERROR', detail = null } = {}) {
    super(message);
    this.name = 'DetectionApiError';
    this.status = status;
    this.code = code;
    this.detail = detail;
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
  if (file.size > MAX_UPLOAD_BYTES) {
    return 'File is larger than 15 MB. Please select an audio file up to 15 MB.';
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
    return 'Uploaded file exceeds the 15 MB maximum limit. Please use a smaller audio file.';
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
 * Shared multipart/form-data upload helper with Bearer JWT auth, 401 refresh retry,
 * timeout handling, and FastAPI error mapping.
 */
export async function postMultipartAudio(
  endpointPath,
  formData,
  { signal = null, accessToken = null } = {}
) {
  let token = await resolveSupabaseAccessToken(accessToken);
  if (!token) {
    throw new DetectionApiError(
      'Authentication required. Please sign in or create an account to run voice analysis.',
      { status: 401, code: 'AUTH_REQUIRED' }
    );
  }

  const baseUrl = getApiBaseUrl();
  const normalizedPath = endpointPath.startsWith('/') ? endpointPath : `/${endpointPath}`;
  const endpoint = `${baseUrl}${normalizedPath}`;

  const timeoutController = new AbortController();
  const timeoutId = setTimeout(() => timeoutController.abort(), REQUEST_TIMEOUT_MS);

  const combinedSignal =
    signal && typeof AbortSignal !== 'undefined' && typeof AbortSignal.any === 'function'
      ? AbortSignal.any([signal, timeoutController.signal])
      : timeoutController.signal;

  const sendAttempt = (bearerToken) =>
    fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${bearerToken}`,
      },
      body: formData,
      signal: combinedSignal,
    });

  try {
    let response = await sendAttempt(token);

    if (response.status === 401 && !accessToken) {
      const refreshedToken = await refreshSupabaseAccessToken();
      if (refreshedToken) {
        response = await sendAttempt(refreshedToken);
      }
    }

    let payload = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }

    if (!response.ok) {
      const detail = payload?.detail ?? null;
      throw new DetectionApiError(mapHttpErrorMessage(response.status, detail), {
        status: response.status,
        code: `HTTP_${response.status}`,
        detail,
      });
    }

    return payload;
  } catch (err) {
    if (err instanceof DetectionApiError) {
      throw err;
    }
    if (err?.name === 'AbortError') {
      throw new DetectionApiError(
        'Analysis request timed out or was cancelled. CPU inference may take longer on large files.',
        { code: 'TIMEOUT' }
      );
    }
    throw new DetectionApiError(
      `Backend unavailable at ${baseUrl}. Start the FastAPI server and try again.`,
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
