import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { apiRequest, setApiToken } from '../api/client';
import type { CompanyDoc, Role, UserConfig } from '../../server/types';

export interface SafeUser {
  _id: string;
  companyId: string;
  name: string;
  email: string;
  phone: string;
  role: Role;
  reportingTo: string | null;
  branchId: string | null;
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
  departmentName?: string | null;
  reportingToName?: string | null;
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
  login: (email: string, password: string) => Promise<void>;
  registerCompany: (payload: {
    companyName: string;
    timezone: string;
    adminName: string;
    email: string;
    phone: string;
    password: string;
  }) => Promise<void>;
  logout: () => void;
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
  const initialAutostartRef = useRef(
    typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).get('autostart') === '1'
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
  }, []);

  const login = useCallback(
    async (email: string, password: string) => {
      const res = await apiRequest<AuthResponse>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      setApiToken(res.token);
      setUser(res.user);
      setCompany(res.company);
      setPermissions(res.permissions);
      // Load unread notification count immediately
      try {
        const notifs = await apiRequest<{ unreadCount: number }>('/api/notifications');
        setUnreadNotifications(notifs.unreadCount);
      } catch {
        setUnreadNotifications(0);
      }
    },
    []
  );

  const registerCompany = useCallback(
    async (payload: {
      companyName: string;
      timezone: string;
      adminName: string;
      email: string;
      phone: string;
      password: string;
    }) => {
      const res = await apiRequest<AuthResponse>('/api/auth/register-company', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setApiToken(res.token);
      setUser(res.user);
      setCompany(res.company);
      setPermissions(res.permissions);
      setUnreadNotifications(0);
    },
    []
  );

  const logout = useCallback(() => {
    setApiToken(null);
    setUser(null);
    setCompany(null);
    setPermissions({});
    setUnreadNotifications(0);
  }, []);

  const can = useCallback(
    (resource: string, action: string) => {
      return Boolean(permissions[resource]?.includes(action));
    },
    [permissions]
  );

  // Support ?autostart=1 for automated testing convenience (logs into demo Super Admin)
  useEffect(() => {
    if (initialAutostartRef.current && !user) {
      initialAutostartRef.current = false;
      login('admin@fieldtrack.demo', 'FieldTrack@2026').catch(() => {});
    }
  }, [login, user]);

  return (
    <AuthContext.Provider
      value={{
        user,
        company,
        permissions,
        unreadNotifications,
        isAuthenticated: Boolean(user),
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
