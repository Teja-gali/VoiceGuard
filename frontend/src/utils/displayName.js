/**
 * Safe greeting & display-name utilities for VoiceGuard.
 *
 * Guarantees:
 * - Never displays an email address in greetings, navbars, or headers.
 * - Uses first word on narrow phone viewports and full name on desktop when space permits.
 * - Preserves Unicode / Telugu grapheme clusters cleanly.
 * - Falls back gracefully to "Welcome back" when no real display name is set.
 */

const GENERIC_PLACEHOLDERS = new Set(['user', 'voiceguard user', 'account', 'guest']);

export function sanitizeDisplayName(raw) {
  if (typeof raw !== 'string') return '';
  const cleaned = raw.trim().replace(/\s+/g, ' ');
  if (!cleaned) return '';
  if (cleaned.includes('@')) return '';
  if (GENERIC_PLACEHOLDERS.has(cleaned.toLowerCase())) return '';
  return cleaned;
}

export function extractFirstWord(name) {
  const clean = sanitizeDisplayName(name);
  if (!clean) return '';
  return clean.split(' ')[0] || clean;
}

export function resolveGreetingNames(user, profile, session) {
  const meta = session?.user?.user_metadata || {};
  const candidates = [
    profile?.full_name,
    meta.full_name,
    meta.name,
    user?.full_name,
    user?.name,
  ];

  let fullName = '';
  for (const candidate of candidates) {
    const clean = sanitizeDisplayName(candidate);
    if (clean) {
      fullName = clean;
      break;
    }
  }

  const hasRealName = Boolean(fullName);
  const firstWord = hasRealName ? extractFirstWord(fullName) : '';

  return {
    fullName,
    firstWord,
    hasRealName,
    desktopGreeting: hasRealName ? `Welcome, ${fullName}` : 'Welcome back',
    mobileGreeting: hasRealName ? `Welcome, ${firstWord}` : 'Welcome back',
    navbarLabel: hasRealName ? firstWord : 'Account',
  };
}

/**
 * Display name helper for authenticated pages / PDF reports.
 * Never returns an email address; falls back to "VoiceGuard User".
 */
export function resolveDisplayUsername(user, profile, session) {
  const { fullName } = resolveGreetingNames(user, profile, session);
  return fullName || 'VoiceGuard User';
}
