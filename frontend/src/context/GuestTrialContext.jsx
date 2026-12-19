import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from './AuthContext';
import {
  fetchGuestQuota,
  formatGuestTrialLabel,
  storeGuestToken,
} from '../services/guestTrialApi';

const GuestTrialContext = createContext(null);

export function GuestTrialProvider({ children }) {
  const { isAuthenticated, accessToken, loading: authLoading } = useAuth();
  const [quota, setQuota] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const abortRef = useRef(null);

  const refreshQuota = useCallback(async () => {
    if (isAuthenticated) {
      setQuota({ authenticated: true, bypass: true, limit: 2, used: 0, remaining: null, exhausted: false });
      setLoading(false);
      setError('');
      return null;
    }

    if (abortRef.current) abortRef.current.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setError('');
    try {
      const data = await fetchGuestQuota({ signal: controller.signal, accessToken: null });
      if (!controller.signal.aborted) {
        setQuota(data);
        setLoading(false);
      }
      return data;
    } catch (err) {
      if (err?.name === 'AbortError' || controller.signal.aborted) return null;
      setError(err?.message || 'Unable to check free trial status.');
      setLoading(false);
      return null;
    }
  }, [isAuthenticated]);

  useEffect(() => {
    if (authLoading) return undefined;
    refreshQuota();
    return () => {
      if (abortRef.current) abortRef.current.abort();
    };
  }, [authLoading, isAuthenticated, accessToken, refreshQuota]);

  const applyQuotaPayload = useCallback((payload) => {
    if (!payload || typeof payload !== 'object') return;
    if (payload.guest_token) storeGuestToken(payload.guest_token);
    if (
      typeof payload.remaining === 'number' &&
      typeof payload.used === 'number' &&
      typeof payload.limit === 'number'
    ) {
      setQuota({
        authenticated: false,
        bypass: false,
        limit: payload.limit,
        used: payload.used,
        remaining: Math.max(0, payload.remaining),
        exhausted: Boolean(payload.exhausted || payload.remaining <= 0),
        guest_token: payload.guest_token || null,
      });
      setError('');
      setLoading(false);
    }
  }, []);

  const value = useMemo(
    () => ({
      quota,
      loading,
      error,
      isGuest: !isAuthenticated,
      refreshQuota,
      applyQuotaPayload,
      formatLabel: isAuthenticated ? '' : formatGuestTrialLabel(quota, { loading, error }),
    }),
    [quota, loading, error, isAuthenticated, refreshQuota, applyQuotaPayload]
  );

  return <GuestTrialContext.Provider value={value}>{children}</GuestTrialContext.Provider>;
}

export function useGuestTrial() {
  const ctx = useContext(GuestTrialContext);
  if (!ctx) {
    throw new Error('useGuestTrial must be used within a GuestTrialProvider');
  }
  return ctx;
}
