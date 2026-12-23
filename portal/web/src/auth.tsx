import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { api, getToken, setOnSessionExpired, setToken, type LoginResult, type UserPublic } from './api';
import { clearLeaveGuard } from './leave-guard';

interface AuthState {
  user: UserPublic | null;
  loading: boolean;
  /** A sessão venceu com o portal aberto: o login explica por que apareceu. */
  expired: boolean;
  /** Conclui o login (depois do 2FA) com o token de acesso. */
  complete: (res: LoginResult) => void;
  logout: () => void;
}

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<UserPublic | null>(null);
  const [loading, setLoading] = useState(true);
  const [expired, setExpired] = useState(false);
  const logged = useRef(false);
  logged.current = user !== null;

  useEffect(() => {
    // senha errada no login também é 401: só vale como sessão vencida para quem já tinha entrado
    setOnSessionExpired(() => {
      if (!logged.current) return;
      clearLeaveGuard();
      setExpired(true);
      setUser(null);
    });
    return () => setOnSessionExpired(null);
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      if (!getToken()) {
        setLoading(false);
        return;
      }
      try {
        const me = await api.me();
        if (alive) setUser(me);
      } catch {
        setToken(null);
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const value = useMemo<AuthState>(
    () => ({
      user,
      loading,
      expired,
      complete(res) {
        setToken(res.accessToken);
        setExpired(false);
        setUser(res.user);
      },
      logout() {
        setToken(null);
        setExpired(false);
        setUser(null);
      },
    }),
    [user, loading, expired],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth fora do AuthProvider');
  return v;
}
