/**
 * VoiceGuard Speaker Verification API Client (ECAPA-TDNN).
 *
 * Sends two real audio recordings to POST /api/speaker/verify via multipart/form-data
 * using fields `file1` (Reference audio) and `file2` (Comparison audio).
 */

import {
  DetectionApiError,
  postMultipartAudio,
  validateAudioFile,
} from './detectionApi';

export const SPEAKER_MIN_DURATION_SEC = 0.5;
export const SPEAKER_RECOMMENDED_RANGE = '3–10 seconds';

function resolveUploadName(file, fallbackPrefix) {
  if (file?.name) return file.name;
  const isWav = file?.type && file.type.includes('wav');
  return `${fallbackPrefix}_${Date.now()}.${isWav ? 'wav' : 'webm'}`;
}

/**
 * Send reference (`file1`) and comparison (`file2`) audio to POST /api/speaker/verify.
 */
export async function verifySpeakersWithEcapa(
  file1,
  file2,
  { duration1Ms = null, duration2Ms = null, signal = null, accessToken = null } = {}
) {
  const err1 = validateAudioFile(file1, duration1Ms, { minDurationSec: SPEAKER_MIN_DURATION_SEC });
  if (err1) {
    throw new DetectionApiError(`Reference audio: ${err1}`, {
      status: 400,
      code: 'CLIENT_VALIDATION',
    });
  }

  const err2 = validateAudioFile(file2, duration2Ms, { minDurationSec: SPEAKER_MIN_DURATION_SEC });
  if (err2) {
    throw new DetectionApiError(`Comparison audio: ${err2}`, {
      status: 400,
      code: 'CLIENT_VALIDATION',
    });
  }

  const formData = new FormData();
  formData.append('file1', file1, resolveUploadName(file1, 'reference'));
  formData.append('file2', file2, resolveUploadName(file2, 'comparison'));

  const payload = await postMultipartAudio('/api/speaker/verify', formData, {
    signal,
    accessToken,
  });

  if (
    !payload ||
    (payload.result !== 'same_speaker' && payload.result !== 'different_speaker') ||
    typeof payload.cosine_similarity !== 'number' ||
    !Number.isFinite(payload.cosine_similarity) ||
    typeof payload.threshold !== 'number' ||
    !Number.isFinite(payload.threshold)
  ) {
    throw new DetectionApiError('Unexpected response format returned by speaker verification backend.', {
      code: 'INVALID_RESPONSE',
    });
  }

  return payload;
}
