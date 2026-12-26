import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type {
  AuthResponse,
  ChangePasswordRequest,
  LoginRequest,
  RegisterRequest,
  UpdateMeRequest,
  UserOut,
} from '@/api';
import { apiClient, configureApiAuth, runSingleFlightRefresh } from './apiClient';

const SESSION_HINT_KEY = 'house-has-session';

interface AuthContextValue {
  user: UserOut | null;
  accessToken: string | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  login: (payload: LoginRequest) => Promise<UserOut>;
  register: (payload: RegisterRequest) => Promise<UserOut>;
  logout: () => Promise<void>;
  updateProfile: (payload: UpdateMeRequest) => Promise<UserOut>;
  changePassword: (payload: ChangePasswordRequest) => Promise<void>;
  refreshSession: () => Promise<string | null>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function setSessionHint(active: boolean): void {
  try {
    if (active) {
      window.localStorage.setItem(SESSION_HINT_KEY, '1');
    } else {
      window.localStorage.removeItem(SESSION_HINT_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

function hasSessionHint(): boolean {
  try {
    return window.localStorage.getItem(SESSION_HINT_KEY) === '1';
  } catch {
    return false;
  }
}

export function AuthProvider({
  children,
  initialUser = null,
  skipBootstrap = false,
}: {
  children: ReactNode;
  initialUser?: UserOut | null;
  skipBootstrap?: boolean;
}) {
  const [user, setUser] = useState<UserOut | null>(initialUser);
  const [accessToken, setAccessToken] = useState<string | null>(
    initialUser ? 'test-access-token' : null
  );
  const [isLoading, setIsLoading] = useState<boolean>(!skipBootstrap && !initialUser);

  const tokenRef = useRef<string | null>(accessToken);
  tokenRef.current = accessToken;

  const clearSession = useCallback(() => {
    tokenRef.current = null;
    setAccessToken(null);
    setUser(null);
    setSessionHint(false);
  }, []);

  const applyAuth = useCallback((res: AuthResponse): UserOut => {
    tokenRef.current = res.access_token;
    setAccessToken(res.access_token);
    setUser(res.user);
    setSessionHint(true);
    return res.user;
  }, []);

  const performRefresh = useCallback(async (): Promise<string | null> => {
    try {
      const res = await apiClient.post<AuthResponse>('/auth/refresh', undefined, {
        skipAuth: true,
      });
      if (!res?.access_token) {
        clearSession();
        return null;
      }
      tokenRef.current = res.access_token;
      setAccessToken(res.access_token);
      if (res.user) {
        setUser(res.user);
      } else {
        const me = await apiClient.get<UserOut>('/me');
        setUser(me);
      }
      setSessionHint(true);
      return res.access_token;
    } catch {
      clearSession();
      return null;
    }
  }, [clearSession]);

  const refreshSession = useCallback(async (): Promise<string | null> => {
    return runSingleFlightRefresh(performRefresh);
  }, [performRefresh]);

  useEffect(() => {
    configureApiAuth({
      getAccessToken: () => tokenRef.current,
      onRefresh: performRefresh,
      onUnauthorized: clearSession,
    });
  }, [performRefresh, clearSession]);

  useEffect(() => {
    if (skipBootstrap || initialUser) {
      setIsLoading(false);
      return;
    }
    let mounted = true;
    const bootstrap = async () => {
      if (!hasSessionHint()) {
        // Still attempt cookie refresh only if hint was set; avoids spurious 401 on fresh visit.
        if (mounted) setIsLoading(false);
        return;
      }
      if (!tokenRef.current) {
        await runSingleFlightRefresh(performRefresh);
      }
      if (mounted) setIsLoading(false);
    };
    void bootstrap();
    return () => {
      mounted = false;
    };
  }, [skipBootstrap, initialUser, performRefresh]);

  const login = useCallback(
    async (payload: LoginRequest): Promise<UserOut> => {
      const res = await apiClient.post<AuthResponse>('/auth/login', payload, {
        skipAuth: true,
      });
      return applyAuth(res);
    },
    [applyAuth]
  );

  const register = useCallback(
    async (payload: RegisterRequest): Promise<UserOut> => {
      const res = await apiClient.post<AuthResponse>('/auth/register', payload, {
        skipAuth: true,
      });
      return applyAuth(res);
    },
    [applyAuth]
  );

  const logout = useCallback(async (): Promise<void> => {
    try {
      await apiClient.post<void>('/auth/logout');
    } catch {
      // Clear local session even if server logout fails
    } finally {
      clearSession();
    }
  }, [clearSession]);

  const updateProfile = useCallback(async (payload: UpdateMeRequest): Promise<UserOut> => {
    const updated = await apiClient.patch<UserOut>('/me', payload);
    setUser(updated);
    return updated;
  }, []);

  const changePassword = useCallback(async (payload: ChangePasswordRequest): Promise<void> => {
    await apiClient.post<void>('/auth/change-password', payload);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      accessToken,
      isLoading,
      isAuthenticated: Boolean(user && accessToken),
      login,
      register,
      logout,
      updateProfile,
      changePassword,
      refreshSession,
    }),
    [
      user,
      accessToken,
      isLoading,
      login,
      register,
      logout,
      updateProfile,
      changePassword,
      refreshSession,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
}
