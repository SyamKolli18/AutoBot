import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api, ApiError, getEnv, queryClient, setCsrf, setEnv, type Env } from "./api";
import { setZone } from "./utils";

export type Me = { email: string; display_name: string; timezone: string; two_factor_enabled: boolean; recovery_codes_left: number };
type Phase = "loading" | "setup" | "login" | "mfa" | "ready" | "offline";
type Value = { phase: Phase; me: Me | null; env: Env; reload: () => Promise<void>; switchEnv: (e: Env) => void; error: string | null };

const Context = createContext<Value>(null as unknown as Value);
export const useSession = () => useContext(Context);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [phase, setPhase] = useState<Phase>("loading");
  const [me, setMe] = useState<Me | null>(null);
  const [env, set] = useState<Env>(getEnv());
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      const data = await api("/auth/me");
      setCsrf(data.csrf_token);
      if (data.mfa_pending) return setPhase("mfa");
      setZone(data.timezone);
      setMe(data);
      setPhase("ready");
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        try {
          setPhase((await api("/auth/status")).setup_required ? "setup" : "login");
          return;
        } catch (inner) { e = inner; }
      }
      setError((e as Error).message);
      setPhase("offline");
    }
  }, []);

  useEffect(() => {
    void reload();
    const out = () => { queryClient.clear(); setMe(null); setPhase((p) => (p === "ready" ? "login" : p)); };
    window.addEventListener("vf-signed-out", out);
    return () => window.removeEventListener("vf-signed-out", out);
  }, [reload]);

  const switchEnv = useCallback((e: Env) => { setEnv(e); queryClient.clear(); set(e); }, []);
  return <Context.Provider value={{ phase, me, env, reload, switchEnv, error }}>{children}</Context.Provider>;
}
