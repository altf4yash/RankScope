import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useInRouterContext, useLocation } from 'react-router-dom';
import { api } from '@/lib/api';
import { accessAllows, LEVEL_NAMES, moduleForPath, moduleLabel } from '@/lib/modules';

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
      /** The person's modules × level × sites (lib/modules.js); null in the proxy modes, where everything is allowed. */
      access: state?.mode === 'app' ? (state?.actor?.access ?? { admin: false, modules: {}, sites: [] }) : null,
      /**
       * May the signed-in person do what `level` needs in `module`? No module: in any module ('admin' is the
       * workspace's, super admins only). In the proxy modes everything is allowed, as before.
       */
      can: (level, module = null) => (state?.mode === 'app' ? accessAllows(state?.actor?.access ?? { modules: {} }, module, level) : true),
      signOut: async () => {
        await api.logout().catch(() => null);
        await refresh();
      },
    }),
    [state, refresh],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext) ?? { state: null, actor: null, appMode: false, access: null, can: () => true, refresh: () => {}, signOut: () => {} };

/** The module of the screen a control is on, when it is inside the router (every screen is). */
function useScreenModule() {
  const inRouter = useInRouterContext();
  // The hook order never changes: inRouter is fixed for a component's life
  // eslint-disable-next-line react-hooks/rules-of-hooks
  return inRouter ? moduleForPath(useLocation().pathname) : null;
}

/**
 * Why the signed-in person cannot do something that needs `level` ("write" | "approve" | "manage" | "admin")
 * in `module` (by default the module of the screen it is on), or null when they can (always null in the
 * proxy modes, which have no roles). `<Button needs="write">` uses it; so can any control that saves.
 */
export function useBlockedReason(level, module) {
  const { appMode, can } = useAuth();
  const screen = useScreenModule();
  const where = module === undefined ? screen : module;
  if (!level || !appMode || can(level, where)) return null;
  if (level === 'admin') return 'Only a super admin can do this.';
  return `This needs ${LEVEL_NAMES[level] ?? level} access to ${where ? moduleLabel(where) : 'a module'}. Ask a super admin if you need it.`;
}

/** Whether the signed-in person can do what `level` needs (in the screen's module, unless one is given). */
export const useCan = (level, module) => useBlockedReason(level, module) === null;
