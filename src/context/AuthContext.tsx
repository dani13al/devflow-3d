import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { apiFetch, setAuthToken } from '../lib/api';
import type { LevelInfo, User } from '../types';

interface AuthContextValue {
  user: User | null;
  levelInfo: LevelInfo | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (payload: {
    name: string;
    email: string;
    password: string;
    role: string;
    seedStarter: boolean;
    language?: 'en' | 'fa';
    calendar_system?: 'gregorian' | 'jalali';
  }) => Promise<void>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
  updateLocalUser: (user: User, levelInfo?: LevelInfo | null) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [levelInfo, setLevelInfo] = useState<LevelInfo | null>(null);
  const [loading, setLoading] = useState(true);

  const refreshUser = useCallback(async () => {
    try {
      const data = await apiFetch<{ user: User; levelInfo: LevelInfo }>('/api/auth/me');
      setUser(data.user);
      setLevelInfo(data.levelInfo);
    } catch {
      setUser(null);
      setLevelInfo(null);
      setAuthToken(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshUser();
  }, [refreshUser]);

  // Sync theme (dark/light/system) onto <html>; lang/dir is managed by I18nProvider
  useEffect(() => {
    const html = document.documentElement;
    const prefTheme = user?.theme || 'dark';
    const applyTheme = () => {
      const isDark =
        prefTheme === 'dark' ||
        (prefTheme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
      html.classList.toggle('dark', isDark);
    };
    applyTheme();
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    if (prefTheme === 'system') {
      mq.addEventListener('change', applyTheme);
    }
    return () => mq.removeEventListener('change', applyTheme);
  }, [user?.theme]);

  const login = useCallback(async (email: string, password: string) => {
    const data = await apiFetch<{ token: string; user: User; levelInfo: LevelInfo }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    setAuthToken(data.token);
    setUser(data.user);
    setLevelInfo(data.levelInfo);
  }, []);

  const register = useCallback(
    async (payload: {
      name: string;
      email: string;
      password: string;
      role: string;
      seedStarter: boolean;
      language?: 'en' | 'fa';
      calendar_system?: 'gregorian' | 'jalali';
    }) => {
      const data = await apiFetch<{ token: string; user: User; levelInfo: LevelInfo }>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setAuthToken(data.token);
      setUser(data.user);
      setLevelInfo(data.levelInfo);
    },
    [],
  );

  const logout = useCallback(async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Clear local state regardless
    }
    setAuthToken(null);
    setUser(null);
    setLevelInfo(null);
  }, []);

  const updateLocalUser = useCallback((nextUser: User, nextLevel?: LevelInfo | null) => {
    setUser(nextUser);
    if (nextLevel) setLevelInfo(nextLevel);
  }, []);

  return (
    <AuthContext.Provider value={{ user, levelInfo, loading, login, register, logout, refreshUser, updateLocalUser }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
