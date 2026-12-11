/** Public runtime config (EXPO_PUBLIC_* are inlined at build time; never put secrets here). */
export const config = {
  apiUrl: process.env.EXPO_PUBLIC_API_URL ?? "http://localhost:8787",
  supabaseUrl: process.env.EXPO_PUBLIC_SUPABASE_URL ?? "",
  /** Supabase publishable (anon) key: safe to ship in the app, RLS protects the data. */
  supabaseAnonKey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? "",
  /** "dev" shows the demo login and talks to an API running with AUTH_MODE=dev. */
  authMode: (process.env.EXPO_PUBLIC_AUTH_MODE ?? "supabase") as "supabase" | "dev",
  demoUserId: "00000000-0000-4000-8000-00000000c0ac",
};
