import {
  DetectionApiError,
  SUPPORTED_AUDIO_ACCEPT,
  postMultipartAudio,
  validateAudioFile,
} from './detectionApi';
import { SPEAKER_MIN_DURATION_SEC } from './speakerApi';

export { DetectionApiError, SUPPORTED_AUDIO_ACCEPT, SPEAKER_MIN_DURATION_SEC };

function resolveUploadName(file, fallbackPrefix) {
  if (file?.name) return file.name;
  const isWav = file?.type && file.type.includes('wav');
  return `${fallbackPrefix}_${Date.now()}.${isWav ? 'wav' : 'webm'}`;
}

/**
 * Run combined AASIST deepfake detection (reference + suspected) and ECAPA-TDNN
 * speaker verification via POST /api/analysis/combined.
 */
export async function analyzeCombinedVoices(
  file1,
  file2,
  {
    duration1Ms = null,
    duration2Ms = null,
    signal,
    accessToken = null,
    analysisMode = 'first_window',
  } = {}
) {
  if (!file1 || !file2) {
    throw new DetectionApiError(
      'Please provide both a reference voice recording and a suspected voice recording.'
    );
  }

  const err1 = validateAudioFile(file1, duration1Ms, { minDurationSec: SPEAKER_MIN_DURATION_SEC });
  if (err1) {
    throw new DetectionApiError(`Reference audio: ${err1}`, {
      status: 400,
      code: 'CLIENT_VALIDATION',
    });
  }
  const err2 = validateAudioFile(file2, duration2Ms, { minDurationSec: SPEAKER_MIN_DURATION_SEC });
  if (err2) {
    throw new DetectionApiError(`Suspected audio: ${err2}`, {
      status: 400,
      code: 'CLIENT_VALIDATION',
    });
  }

  const formData = new FormData();
  formData.append('file1', file1, resolveUploadName(file1, 'reference'));
  formData.append('file2', file2, resolveUploadName(file2, 'suspected'));

  const query =
    analysisMode === 'full_recording' ? '?analysis_mode=full_recording' : '';
  const payload = await postMultipartAudio(`/api/analysis/combined${query}`, formData, {
    signal,
    accessToken,
  });

  if (
    !payload ||
    !payload.assessment_code ||
    !payload.combined_assessment ||
    !payload.suspected_authenticity ||
    !payload.speaker_verification
  ) {
    throw new DetectionApiError('Unexpected response format returned by combined analysis backend.', {
      code: 'INVALID_RESPONSE',
    });
  }

  return payload;
}
