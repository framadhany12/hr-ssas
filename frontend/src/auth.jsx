import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, setUnauthorizedHandler, tokenStore } from './api.js';

const Ctx = createContext(null);
export const useAuth = () => useContext(Ctx);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(false);

  const logout = useCallback(() => { tokenStore.clear(); setUser(null); }, []);
  useEffect(() => { setUnauthorizedHandler(logout); }, [logout]);

  useEffect(() => {
    if (!tokenStore.get()) { setReady(true); return; }
    api('/auth/me').then(setUser).catch(() => tokenStore.clear()).finally(() => setReady(true));
  }, []);

  const login = useCallback(async (email, password) => {
    const { token } = await api('/auth/login', { method: 'POST', body: { email, password } });
    tokenStore.set(token);
    setUser(await api('/auth/me'));
  }, []);

  const value = useMemo(() => ({
    user, ready, login, logout,
    can: (p) => !!user?.permissions.includes(p),
    canAny: (...p) => p.some((x) => user?.permissions.includes(x)),
  }), [user, ready, login, logout]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
