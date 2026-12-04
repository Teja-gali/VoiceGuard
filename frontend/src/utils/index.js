/**
 * VOICEGUARD — Utility functions
 *
 * These helpers are intentionally frontend/demo-only so they can be
 * replaced with real backend calls later without touching the UI.
 */

/** Format milliseconds into mm:ss. */
export const formatDuration = (ms) => {
  if (!Number.isFinite(ms) || ms < 0) return '0:00';
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
};

/** Format bytes into human readable size. */
export const formatFileSize = (bytes) => {
  const numeric = Number(bytes);
  if (!Number.isFinite(numeric) || numeric <= 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log(numeric) / Math.log(k)), sizes.length - 1);
  return parseFloat((numeric / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
};

/** Format a timestamp to a readable date string. */
export const formatDate = (iso) => {
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
};

export const formatDateTime = (iso) => {
  const d = new Date(iso);
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

/** Capitalize first letter. */
export const capitalize = (str) => {
  if (!str) return '';
  return str.charAt(0).toUpperCase() + str.slice(1);
};

/** Generate a short unique ID. */
export const makeId = (prefix = 'vg') => {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
};

/** Clamp a number between min and max. */
export const clamp = (num, min, max) => Math.min(Math.max(num, min), max);

/** Round to given decimals. */
export const round = (num, decimals = 1) => Math.round(num * Math.pow(10, decimals)) / Math.pow(10, decimals);

/** Delay helper for demo/simulation purposes. */
export const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Deep clone via structured clone (falls back to JSON). */
export const clone = (value) => {
  try {
    return structuredClone(value);
  } catch (_) {
    return JSON.parse(JSON.stringify(value));
  }
};
