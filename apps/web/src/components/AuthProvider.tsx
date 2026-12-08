'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { ApiClientError, getMe, logout as apiLogout } from '@/lib/api-client';
import type { AuthUser } from '@/types/lms';

export interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  error: string | null;
  refreshSession: () => Promise<AuthUser | null>;
  setSessionUser: (user: AuthUser | null) => void;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const fetchCurrentUser = useCallback(async (): Promise<AuthUser | null> => {
    try {
      const profile = await getMe();
      setUser(profile);
      setError(null);
      return profile;
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        setUser(null);
        setError(null);
        return null;
      }
      setError(err instanceof Error ? err.message : 'Unable to verify current session');
      setUser(null);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  const refreshSession = useCallback(async (): Promise<AuthUser | null> => {
    setLoading(true);
    setError(null);
    return fetchCurrentUser();
  }, [fetchCurrentUser]);

  useEffect(() => {
    let active = true;
    getMe()
      .then((profile) => {
        if (!active) return;
        setUser(profile);
        setError(null);
      })
      .catch((err) => {
        if (!active) return;
        if (err instanceof ApiClientError && err.status === 401) {
          setUser(null);
          setError(null);
        } else {
          setError(err instanceof Error ? err.message : 'Unable to verify current session');
          setUser(null);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const setSessionUser = useCallback((nextUser: AuthUser | null) => {
    setUser(nextUser);
    setError(null);
    setLoading(false);
  }, []);

  const signOut = useCallback(async () => {
    // Clear local session state immediately so user-specific UI disappears without stale data.
    setUser(null);
    setError(null);
    try {
      await apiLogout();
    } catch {
      // Even if cookie clearing fails offline, local UI session stays cleared.
    }
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        error,
        refreshSession,
        setSessionUser,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside an AuthProvider');
  }
  return ctx;
}
