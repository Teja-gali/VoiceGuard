import { AlertTriangle, RefreshCw } from 'lucide-react';
import { getApiBaseUrl, getConfiguredApiUrl } from '../services/detectionApi';

/**
 * Clean Listening Room error state distinguishing real fetch/backend errors
 * from empty lists or loading spinners. Never shows fake zero KPIs on error.
 */
export default function ListeningErrorState({
  title = 'Unable to load data',
  message = 'A network or backend error occurred.',
  onRetry = null,
  retrying = false,
  compact = false,
}) {
  const rawBase = getApiBaseUrl();
  const apiBase = rawBase || `${getConfiguredApiUrl()} (via /api dev proxy)`;
  const isBackendOffline =
    String(message || '').toLowerCase().includes('unavailable') ||
    String(message || '').toLowerCase().includes('failed to fetch') ||
    String(message || '').toLowerCase().includes('network');
  const isLocalTarget = Boolean(rawBase) && (rawBase.includes('127.0.0.1') || rawBase.includes('localhost'));

  return (
    <div
      role="alert"
      data-testid="listening-error-state"
      className={`rounded-2xl border border-red-400/35 bg-red-500/[0.08] ${
        compact ? 'p-4' : 'p-6 sm:p-8'
      }`}
    >
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
        <div className="flex items-start gap-3 min-w-0">
          <AlertTriangle className="h-5 w-5 text-red-400 flex-shrink-0 mt-0.5" />
          <div className="min-w-0 space-y-1">
            <h2 className="font-display text-base sm:text-lg font-bold text-[var(--vg-fg)]">
              {title}
            </h2>
            <p className="text-sm text-[var(--vg-sub)] break-words">
              {message}
            </p>
            {isBackendOffline && (
              <p className="text-xs text-[var(--vg-muted)] pt-1 break-all">
                Configured API: <code className="font-mono">{apiBase}</code>
                {isLocalTarget
                  ? ' — start the FastAPI server on port 8000 (or point VITE_API_BASE_URL to your deployed backend) and retry.'
                  : ' — verify your internet connection or try again shortly.'}
              </p>
            )}
          </div>
        </div>

        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            disabled={retrying}
            data-testid="error-retry-btn"
            className="btn-secondary text-sm px-4 py-2 min-h-[40px] flex-shrink-0 self-start"
          >
            <RefreshCw className={`h-4 w-4 ${retrying ? 'animate-spin' : ''}`} />
            {retrying ? 'Retrying...' : 'Retry'}
          </button>
        )}
      </div>
    </div>
  );
}
