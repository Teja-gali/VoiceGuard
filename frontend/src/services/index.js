/**
 * VOICEGUARD — Audio Helper Service
 *
 * Client-side Web Audio / URL helpers for previewing uploaded files.
 * All AI inference and history persistence run through dedicated FastAPI services
 * (`detectionApi.js`, `speakerApi.js`, `combinedApi.js`, `historyApi.js`).
 */

import { formatFileSize } from '../utils';

export const audioService = {
  /** Wrap an uploaded File in a local object URL + formatted size metadata. */
  loadFile: async (file) => ({
    file,
    url: URL.createObjectURL(file),
    name: file.name,
    size: file.size,
    sizeFormatted: formatFileSize(file.size),
    durationMs: null,
    durationFormatted: '0:00',
  }),

  /** Revoke a local object URL when no longer needed. */
  revokeUrl: (url) => {
    if (url) URL.revokeObjectURL(url);
  },

  /** Estimate duration in milliseconds using a hidden HTMLAudioElement. */
  estimateDuration: async (url) => {
    return new Promise((resolve) => {
      const audio = new Audio(url);
      audio.onloadedmetadata = () => resolve(audio.duration * 1000);
      audio.onerror = () => resolve(null);
    });
  },
};
