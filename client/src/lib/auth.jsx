import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';

/**
 * Who is signed in, for every screen. With IDENTITY_MODE=app the server decides from the session
 * cookie; in the proxy modes it reports whoever the proxy named. Any request answered "Sign in first"
 * (the session ended, or was ended by an admin) sends the app back to the sign-in screen.
 */

const AuthContext = createContext(null);

export const SIGNED_OUT_EVENT = 'rankscope:signed-out';

export function AuthProvider({ children }) {
  const [state, setState] = useState(null);

  const refresh = useCallback(async () => {
    try {
      setState(await api.authState());
    } catch (err) {
      setState({ error: err.message });
    }
  }, []);

  useEffect(() => {
    refresh();
    const onSignedOut = () => refresh();
    window.addEventListener(SIGNED_OUT_EVENT, onSignedOut);
    return () => window.removeEventListener(SIGNED_OUT_EVENT, onSignedOut);
  }, [refresh]);

  const value = useMemo(
    () => ({
      state,
      refresh,
      actor: state?.actor ?? null,
      appMode: state?.mode === 'app',
      /** What the signed-in person may do; in the proxy modes everything is allowed, as before. */
      can: (level) => (state?.mode === 'app' ? Boolean(state?.actor?.abilities?.[level]) : true),
      signOut: async () => {
        await api.logout().catch(() => null);
        await refresh();
      },
    }),
    [state, refresh],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext) ?? { state: null, actor: null, appMode: false, can: () => true, refresh: () => {}, signOut: () => {} };

/** The words the server uses for each level (services/auth/policy.js LEVEL_LABEL). */
const LEVEL_LABEL = { read: 'read', write: 'make changes', approve: 'approve and publish', admin: 'manage the workspace' };

/**
 * Why the signed-in person cannot do something that needs `level` ("write" | "approve" | "admin"), or
 * null when they can (always null in the proxy modes, which have no roles). `<Button needs="write">`
 * uses it; so can any other control that saves (a switch, a select).
 */
export function useBlockedReason(level) {
  const { appMode, actor, can } = useAuth();
  if (!level || !appMode || can(level)) return null;
  return `Your role (${actor?.role ?? 'none'}) cannot ${LEVEL_LABEL[level] ?? level}. Ask an admin if you need to.`;
}

/** Whether the signed-in person can do what `level` needs. */
export const useCan = (level) => useBlockedReason(level) === null;
