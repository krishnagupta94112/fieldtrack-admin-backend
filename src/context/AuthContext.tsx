import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { ApiError, apiRequest, setApiToken, setUnauthorizedHandler } from '../api/client';
import type { CompanyDoc, Role, UserConfig, UserType } from '../../server/types';

const SESSION_ACTIVE_HINT_KEY = 'ft_session_active';

function markSessionActiveHint(active: boolean): void {
  try {
    if (active) {
      localStorage.setItem(SESSION_ACTIVE_HINT_KEY, '1');
    } else {
      localStorage.removeItem(SESSION_ACTIVE_HINT_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

function hasSessionActiveHint(): boolean {
  try {
    return localStorage.getItem(SESSION_ACTIVE_HINT_KEY) === '1';
  } catch {
    return false;
  }
}

export interface SafeUser {
  _id: string;
  companyId: string;
  name: string;
  firstName?: string;
  lastName?: string;
  email: string;
  phone: string;
  countryCode?: string;
  role: Role;
  userType?: UserType;
  reportingTo: string | null;
  branchId: string | null;
  workLocationId?: string | null;
  workLocationType?: 'branch' | 'location' | null;
  departmentId: string | null;
  employeeCode: string;
  jobTitle: string;
  joiningDate: string;
  employmentType: 'full-time' | 'part-time' | 'contract' | 'field-agent';
  status: 'active' | 'inactive' | 'suspended';
  deviceId: string | null;
  pendingDeviceId: string | null;
  deviceSetupStatus: 'pending' | 'active' | 'reset-requested';
  hasDevicePin: boolean;
  config: UserConfig;
  branchName?: string | null;
  workLocationName?: string | null;
  departmentName?: string | null;
  reportingToName?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

interface AuthResponse {
  token: string;
  user: SafeUser;
  company: CompanyDoc;
  permissions: Record<string, string[]>;
}

interface AuthContextValue {
  user: SafeUser | null;
  company: CompanyDoc | null;
  permissions: Record<string, string[]>;
  unreadNotifications: number;
  isAuthenticated: boolean;
  authLoading: boolean;
  sessionExpiredMessage: string | null;
  clearSessionExpiredMessage: () => void;
  handleSessionExpired: (message?: string) => void;
  login: (identifier: string, password: string) => Promise<void>;
  registerCompany: (payload: {
    companyName: string;
    timezone: string;
    adminName: string;
    email: string;
    phone: string;
    password: string;
  }) => Promise<void>;
  logout: () => Promise<void>;
  refreshMe: () => Promise<void>;
  setUnreadNotifications: React.Dispatch<React.SetStateAction<number>>;
  can: (resource: string, action: string) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<SafeUser | null>(null);
  const [company, setCompany] = useState<CompanyDoc | null>(null);
  const [permissions, setPermissions] = useState<Record<string, string[]>>({});
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [authLoading, setAuthLoading] = useState(true);
  const [sessionExpiredMessage, setSessionExpiredMessage] = useState<string | null>(null);

  const initialAutostartRef = useRef(
    typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).get('autostart') === '1'
  );
  const isAuthenticatedRef = useRef(false);
  isAuthenticatedRef.current = Boolean(user);

  const clearSessionExpiredMessage = useCallback(() => {
    setSessionExpiredMessage(null);
  }, []);

  const clearClientState = useCallback(() => {
    setApiToken(null);
    setUser(null);
    setCompany(null);
    setPermissions({});
    setUnreadNotifications(0);
  }, []);

  const handleSessionExpired = useCallback(
    (message = 'Session expired. Please sign in again.') => {
      markSessionActiveHint(false);
      clearClientState();
      setSessionExpiredMessage(message);
    },
    [clearClientState]
  );

  const refreshMe = useCallback(async () => {
    const res = await apiRequest<{
      user: SafeUser;
      company: CompanyDoc;
      permissions: Record<string, string[]>;
      unreadNotifications: number;
    }>('/api/auth/me');
    setUser(res.user);
    setCompany(res.company);
    setPermissions(res.permissions);
    setUnreadNotifications(res.unreadNotifications);
    markSessionActiveHint(true);
  }, []);

  const login = useCallback(async (identifier: string, password: string) => {
    setSessionExpiredMessage(null);
    const res = await apiRequest<AuthResponse>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier, email: identifier, password }),
    });
    setApiToken(res.token);
    setUser(res.user);
    setCompany(res.company);
    setPermissions(res.permissions);
    markSessionActiveHint(true);
    try {
      const notifs = await apiRequest<{ unreadCount: number }>('/api/notifications');
      setUnreadNotifications(notifs.unreadCount);
    } catch {
      setUnreadNotifications(0);
    }
  }, []);

  const registerCompany = useCallback(
    async (payload: {
      companyName: string;
      timezone: string;
      adminName: string;
      email: string;
      phone: string;
      password: string;
    }) => {
      setSessionExpiredMessage(null);
      const res = await apiRequest<AuthResponse>('/api/auth/register-company', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setApiToken(res.token);
      setUser(res.user);
      setCompany(res.company);
      setPermissions(res.permissions);
      setUnreadNotifications(0);
      markSessionActiveHint(true);
    },
    []
  );

  const logout = useCallback(async () => {
    markSessionActiveHint(false);
    setSessionExpiredMessage(null);
    clearClientState();
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'X-Requested-With': 'FieldTrack' },
      });
    } catch {
      // ignore network failure on logout
    }
  }, [clearClientState]);

  const can = useCallback(
    (resource: string, action: string) => {
      return Boolean(permissions[resource]?.includes(action));
    },
    [permissions]
  );

  // Wire global 401 handler for mid-session token expiry
  useEffect(() => {
    setUnauthorizedHandler(() => {
      if (isAuthenticatedRef.current || hasSessionActiveHint()) {
        handleSessionExpired('Session expired. Please sign in again.');
      }
    });
    return () => setUnauthorizedHandler(null);
  }, [handleSessionExpired]);

  // Restore existing HttpOnly cookie session on initial load BEFORE routing
  useEffect(() => {
    let cancelled = false;

    const bootstrapSession = async () => {
      try {
        await refreshMe();
      } catch (err) {
        if (cancelled) return;
        const hadPriorSession = hasSessionActiveHint();
        if (initialAutostartRef.current) {
          initialAutostartRef.current = false;
          try {
            await login('admin@fieldtrack.demo', 'FieldTrack@2026');
            return;
          } catch {
            // fall through to unauthenticated state
          }
        }
        if (hadPriorSession && err instanceof ApiError && err.status === 401) {
          markSessionActiveHint(false);
          setSessionExpiredMessage('Session expired. Please sign in again.');
        } else {
          markSessionActiveHint(false);
        }
      } finally {
        if (!cancelled) {
          setAuthLoading(false);
        }
      }
    };

    void bootstrapSession();
    return () => {
      cancelled = true;
    };
  }, [refreshMe, login]);

  // Sync explicit logout across open tabs
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== SESSION_ACTIVE_HINT_KEY) return;
      if (e.newValue === null && isAuthenticatedRef.current) {
        clearClientState();
      } else if (e.newValue === '1' && !isAuthenticatedRef.current) {
        refreshMe().catch(() => {});
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [clearClientState, refreshMe]);

  return (
    <AuthContext.Provider
      value={{
        user,
        company,
        permissions,
        unreadNotifications,
        isAuthenticated: Boolean(user),
        authLoading,
        sessionExpiredMessage,
        clearSessionExpiredMessage,
        handleSessionExpired,
        login,
        registerCompany,
        logout,
        refreshMe,
        setUnreadNotifications,
        can,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
