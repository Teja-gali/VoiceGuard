import { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react';
import { supabase, isSupabaseConfigured } from '../lib/supabaseClient';
import { fetchMyProfile, updateMyProfile } from '../services/profileApi';
import { clearPendingAuthRedirect } from '../utils/redirectSafety';

const AuthContext = createContext({
  user: null,
  profile: null,
  session: null,
  accessToken: null,
  isAuthenticated: false,
  loading: true,
  authEvent: null,
  profileSyncError: '',
  isSupabaseConfigured: false,
  login: async () => {},
  register: async () => {},
  loginWithGoogle: async () => {},
  requestPasswordResetOtp: async () => {},
  verifyPasswordResetOtp: async () => {},
  updatePassword: async () => {},
  updateProfile: async () => {},
  refreshProfile: async () => {},
  logout: async () => {},
});

function _formatAuthError(error, fallbackMessage) {
  const msg = error?.message || fallbackMessage || 'Authentication request failed.';
  const lower = msg.toLowerCase();
  if (lower.includes('email not confirmed')) {
    return 'This account is unconfirmed in Supabase. Disable "Confirm email" under Authentication -> Sign In / Providers -> Email in Supabase Dashboard so accounts sign in immediately.';
  }
  if (lower.includes('invalid login credentials')) {
    return 'Invalid email or password.';
  }
  if (lower.includes('user already registered') || lower.includes('already been registered')) {
    return 'An account with this email already exists. Please sign in or reset your password.';
  }
  if (lower.includes('otp') || (lower.includes('token') && (lower.includes('expired') || lower.includes('invalid')))) {
    return 'Invalid or expired OTP code. Please check the code from your email or request a new OTP.';
  }
  if (lower.includes('provider is not enabled') || lower.includes('unsupported provider')) {
    return 'Google sign-in is not yet enabled in the Supabase dashboard for this project.';
  }
  if (lower.includes('rate limit') || lower.includes('too many requests')) {
    return 'Email delivery rate limit reached in Supabase Auth. Wait a few minutes before requesting another OTP or sign-up email.';
  }
  if (lower.includes('failed to fetch') || lower.includes('network')) {
    return 'Unable to reach Supabase authentication service. Check your internet connection and try again.';
  }
  return msg;
}

function _buildDisplayUser(sessionUser, profile) {
  if (!sessionUser) return null;
  const meta = sessionUser.user_metadata || {};
  const appMeta = sessionUser.app_metadata || {};
  const email = sessionUser.email || '';
  const fullName =
    profile?.full_name ||
    meta.full_name ||
    meta.name ||
    (email ? email.split('@')[0] : 'VoiceGuard User');

  return {
    id: sessionUser.id,
    email,
    name: fullName,
    full_name: profile?.full_name ?? meta.full_name ?? meta.name ?? '',
    avatar_url: profile?.avatar_url ?? meta.avatar_url ?? meta.picture ?? '',
    created_at: profile?.created_at || sessionUser.created_at,
    updated_at: profile?.updated_at || sessionUser.updated_at || sessionUser.created_at,
    email_confirmed_at: sessionUser.email_confirmed_at || null,
    provider: profile?.provider || appMeta.provider || 'email',
  };
}

export const AuthProvider = ({ children }) => {
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [authEvent, setAuthEvent] = useState(null);
  const [profileSyncError, setProfileSyncError] = useState('');

  // Clear legacy Phase 1 mock localStorage key if left over
  useEffect(() => {
    try {
      localStorage.removeItem('voiceguard-user');
    } catch (_) {
      // Ignore storage restrictions
    }
  }, []);

  const syncProfileFromBackend = useCallback(async (nextSession) => {
    if (!nextSession?.access_token) {
      setProfile(null);
      setProfileSyncError('');
      return null;
    }
    try {
      const serverProfile = await fetchMyProfile(nextSession.access_token);
      setProfile(serverProfile);
      setProfileSyncError('');
      return serverProfile;
    } catch (err) {
      setProfileSyncError(err?.message || 'Unable to sync profile from backend.');
      return null;
    }
  }, []);

  useEffect(() => {
    let active = true;

    if (!isSupabaseConfigured || !supabase) {
      setLoading(false);
      return () => {
        active = false;
      };
    }

    supabase.auth
      .getSession()
      .then(async ({ data, error }) => {
        if (!active) return;
        if (error) {
          setSession(null);
          setProfile(null);
          setLoading(false);
          return;
        }
        const initialSession = data?.session || null;
        setSession(initialSession);
        if (initialSession?.access_token) {
          await syncProfileFromBackend(initialSession);
        }
        if (active) setLoading(false);
      })
      .catch(() => {
        if (active) setLoading(false);
      });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!active) return;
      setAuthEvent(event);
      setSession(nextSession || null);
      if (nextSession?.access_token) {
        syncProfileFromBackend(nextSession);
      } else {
        setProfile(null);
        setProfileSyncError('');
      }
      setLoading(false);
    });

    return () => {
      active = false;
      subscription?.unsubscribe();
    };
  }, [syncProfileFromBackend]);

  const _requireSupabase = () => {
    if (!isSupabaseConfigured || !supabase) {
      throw new Error(
        'Supabase authentication is not configured. Check VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY.'
      );
    }
  };

  const login = useCallback(async (email, password) => {
    _requireSupabase();
    const { data, error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    if (error) {
      const formatted = new Error(_formatAuthError(error, 'Sign in failed.'));
      formatted.code = error.code;
      formatted.rawMessage = error.message;
      throw formatted;
    }
    return data;
  }, []);

  const register = useCallback(
    async (fullName, email, password) => {
      _requireSupabase();
      const cleanName = fullName.trim();
      const { data, error } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: {
          data: { full_name: cleanName },
        },
      });
      if (error) {
        throw new Error(_formatAuthError(error, 'Registration failed.'));
      }
      if (data?.session) {
        setSession(data.session);
        await syncProfileFromBackend(data.session);
      }
      return {
        user: data?.user || null,
        session: data?.session || null,
      };
    },
    [syncProfileFromBackend]
  );

  const loginWithGoogle = useCallback(async () => {
    _requireSupabase();
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: `${window.location.origin}/home`,
      },
    });
    if (error) {
      throw new Error(_formatAuthError(error, 'Google sign-in failed.'));
    }
    return data;
  }, []);

  const requestPasswordResetOtp = useCallback(async (email) => {
    _requireSupabase();
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: `${window.location.origin}/reset-password`,
    });
    if (error) {
      throw new Error(_formatAuthError(error, 'Unable to send password reset OTP.'));
    }
    return true;
  }, []);

  const verifyPasswordResetOtp = useCallback(
    async (email, otpCode) => {
      _requireSupabase();
      const cleanCode = String(otpCode || '').replace(/\s+/g, '').trim();
      if (!cleanCode) {
        throw new Error('Please enter the verification OTP code sent to your email.');
      }
      const { data, error } = await supabase.auth.verifyOtp({
        email: email.trim(),
        token: cleanCode,
        type: 'recovery',
      });
      if (error) {
        throw new Error(_formatAuthError(error, 'Invalid or expired OTP code.'));
      }
      if (data?.session) {
        setSession(data.session);
        await syncProfileFromBackend(data.session);
      }
      return data;
    },
    [syncProfileFromBackend]
  );

  const updatePassword = useCallback(async (newPassword) => {
    _requireSupabase();
    const { data, error } = await supabase.auth.updateUser({
      password: newPassword,
    });
    if (error) {
      throw new Error(_formatAuthError(error, 'Failed to update password.'));
    }
    return data;
  }, []);

  const updateProfile = useCallback(
    async ({ full_name, avatar_url }) => {
      _requireSupabase();
      if (!session?.access_token) {
        throw new Error('You must be signed in to update your profile.');
      }

      const updated = await updateMyProfile(session.access_token, {
        full_name,
        avatar_url,
      });
      setProfile(updated);
      setProfileSyncError('');

      // Sync non-sensitive display metadata with Supabase Auth user metadata
      await supabase.auth
        .updateUser({
          data: {
            full_name: updated.full_name || '',
            avatar_url: updated.avatar_url || '',
          },
        })
        .catch(() => {});

      return updated;
    },
    [session?.access_token]
  );

  const refreshProfile = useCallback(async () => {
    return syncProfileFromBackend(session);
  }, [session, syncProfileFromBackend]);

  const logout = useCallback(async () => {
    clearPendingAuthRedirect();
    try {
      localStorage.removeItem('voiceguard-user');
    } catch {
      // Ignore storage errors
    }
    if (!supabase) {
      setSession(null);
      setProfile(null);
      return;
    }
    try {
      const { error } = await supabase.auth.signOut();
      if (error) {
        await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
      }
    } catch {
      await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
    } finally {
      setSession(null);
      setProfile(null);
      setProfileSyncError('');
    }
  }, []);

  const user = useMemo(
    () => _buildDisplayUser(session?.user || null, profile),
    [session?.user, profile]
  );

  const value = useMemo(
    () => ({
      user,
      profile,
      session,
      accessToken: session?.access_token || null,
      isAuthenticated: Boolean(session?.user),
      loading,
      authEvent,
      profileSyncError,
      isSupabaseConfigured,
      login,
      register,
      loginWithGoogle,
      requestPasswordResetOtp,
      verifyPasswordResetOtp,
      updatePassword,
      updateProfile,
      refreshProfile,
      logout,
    }),
    [
      user,
      profile,
      session,
      loading,
      authEvent,
      profileSyncError,
      login,
      register,
      loginWithGoogle,
      requestPasswordResetOtp,
      verifyPasswordResetOtp,
      updatePassword,
      updateProfile,
      refreshProfile,
      logout,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = () => useContext(AuthContext);

export default AuthContext;
