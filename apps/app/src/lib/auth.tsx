import AsyncStorage from "@react-native-async-storage/async-storage";
import { type ApiClient, createApiClient } from "@padelcoach/api-client";
import type { Session } from "@supabase/supabase-js";
import { useQueryClient } from "@tanstack/react-query";
import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from "react";
import { config } from "./config";
import { supabase } from "./supabase";

const DEMO_KEY = "padelcoach.demoUser";

interface AuthState {
  ready: boolean;
  signedIn: boolean;
  session: Session | null;
  demoUserId: string | null;
  api: ApiClient;
  signInWithEmail: (email: string, redirectTo?: string) => Promise<void>;
  signInWithPhone: (phone: string) => Promise<void>;
  verifyPhone: (phone: string, token: string) => Promise<void>;
  signInDemo: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [demoUserId, setDemoUserId] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const queryClient = useQueryClient();

  useEffect(() => {
    let unsub: (() => void) | undefined;
    (async () => {
      if (config.authMode === "dev") setDemoUserId(await AsyncStorage.getItem(DEMO_KEY));
      if (supabase) {
        const { data } = await supabase.auth.getSession();
        setSession(data.session);
        const { data: sub } = supabase.auth.onAuthStateChange((_event, s) => setSession(s));
        unsub = () => sub.subscription.unsubscribe();
      }
      setReady(true);
    })();
    return () => unsub?.();
  }, []);

  const api = useMemo(
    () =>
      createApiClient({
        baseUrl: config.apiUrl,
        getToken: async () => (supabase ? ((await supabase.auth.getSession()).data.session?.access_token ?? null) : null),
        devUserId: demoUserId,
      }),
    [demoUserId],
  );

  const value: AuthState = {
    ready,
    signedIn: Boolean(session || demoUserId),
    session,
    demoUserId,
    api,
    async signInWithEmail(email, redirectTo) {
      if (!supabase) throw new Error("Supabase n'est pas configuré (EXPO_PUBLIC_SUPABASE_URL)");
      const { error } = await supabase.auth.signInWithOtp({ email, options: { emailRedirectTo: redirectTo } });
      if (error) throw error;
    },
    async signInWithPhone(phone) {
      if (!supabase) throw new Error("Supabase n'est pas configuré (EXPO_PUBLIC_SUPABASE_URL)");
      const { error } = await supabase.auth.signInWithOtp({ phone });
      if (error) throw error;
    },
    async verifyPhone(phone, token) {
      if (!supabase) throw new Error("Supabase n'est pas configuré");
      const { error } = await supabase.auth.verifyOtp({ phone, token, type: "sms" });
      if (error) throw error;
    },
    async signInDemo() {
      await AsyncStorage.setItem(DEMO_KEY, config.demoUserId);
      setDemoUserId(config.demoUserId);
    },
    async signOut() {
      // Nothing from this account stays on the device (offline cache included).
      queryClient.clear();
      await AsyncStorage.removeItem("padelcoach.cache");
      await AsyncStorage.removeItem(DEMO_KEY);
      setDemoUserId(null);
      if (supabase) await supabase.auth.signOut();
    },
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth outside AuthProvider");
  return ctx;
}

export function useApi(): ApiClient {
  return useAuth().api;
}
