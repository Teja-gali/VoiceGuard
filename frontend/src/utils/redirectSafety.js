const PENDING_REDIRECT_KEY = 'voiceguard-post-auth-redirect';

/**
 * Validate internal navigation destination to prevent open-redirect vulnerabilities.
 * Accepts only same-origin relative paths beginning with a single '/'.
 */
export function sanitizeRedirectPath(rawPath, fallback = '/home') {
  if (typeof rawPath !== 'string') return fallback;
  const trimmed = rawPath.trim();
  if (!trimmed.startsWith('/')) return fallback;
  if (trimmed.startsWith('//') || trimmed.startsWith('/\\')) return fallback;
  if (/^\/[^/]*:/i.test(trimmed) || trimmed.includes('\\')) return fallback;
  if (trimmed === '/' || trimmed === '/login' || trimmed === '/register') return fallback;
  return trimmed;
}

export function savePendingAuthRedirect(rawPath) {
  const safe = sanitizeRedirectPath(rawPath, '');
  if (!safe) return;
  try {
    sessionStorage.setItem(PENDING_REDIRECT_KEY, safe);
  } catch {
    // Ignore storage access errors
  }
}

export function consumePendingAuthRedirect(fallback = '/home') {
  try {
    const stored = sessionStorage.getItem(PENDING_REDIRECT_KEY);
    sessionStorage.removeItem(PENDING_REDIRECT_KEY);
    return sanitizeRedirectPath(stored, fallback);
  } catch {
    return fallback;
  }
}

export function clearPendingAuthRedirect() {
  try {
    sessionStorage.removeItem(PENDING_REDIRECT_KEY);
  } catch {
    // Ignore
  }
}
