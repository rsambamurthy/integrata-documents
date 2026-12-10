/** The signed-in person and workspace, for every screen. */
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { Spinner } from '@integrata/ui';
import { api, ApiError } from './api';

export interface Me {
  user: { id: string; name: string; email: string; twoStep: boolean; integrata: boolean };
  workspace: { id: string; name: string; slug: string; plan: string; trialEndsOn: string | null; requireTwoStep: boolean };
  workspaces: { id: string; name: string }[];
  permissions: string[];
  features: Record<string, boolean>;
  roles: string[];
}

const Ctx = createContext<{ me: Me | null; loading: boolean; refresh: () => Promise<Me | null>; setMe: (m: Me | null) => void }>(null!);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const refresh = useCallback(async () => {
    try { const m = await api.get<Me>('/api/auth/me'); setMe(m); return m; } catch (e) { if (e instanceof ApiError && e.status === 401) setMe(null); return null; } finally { setLoading(false); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  return <Ctx.Provider value={{ me, loading, refresh, setMe }}>{children}</Ctx.Provider>;
}

export const useSession = () => useContext(Ctx);
export function useMe() { return useContext(Ctx).me!; }
export const useCan = () => { const me = useContext(Ctx).me; return (p: string) => !!me?.permissions.includes(p); };

/** Screens behind sign-in: send people to the sign-in page (and back afterwards). */
export function RequireMe({ children }: { children: ReactNode }) {
  const { me, loading } = useSession();
  const where = useLocation();
  if (loading) return <div className="center-page"><Spinner /></div>;
  if (!me) return <Navigate to={`/sign-in?next=${encodeURIComponent(where.pathname + where.search)}`} replace />;
  return <>{children}</>;
}
