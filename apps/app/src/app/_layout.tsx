import AsyncStorage from "@react-native-async-storage/async-storage";
import { createAsyncStoragePersister } from "@tanstack/query-async-storage-persister";
import { QueryClient, useQuery } from "@tanstack/react-query";
import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { I18nextProvider, useTranslation } from "react-i18next";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { Loading } from "../components/ui";
import { AuthProvider, useAuth } from "../lib/auth";
import { i18n } from "../lib/i18n";
import { Fraunces_600SemiBold } from "@expo-google-fonts/fraunces/600SemiBold";
import { useFonts } from "expo-font";
import { headingFont, loadThemePreference, useColors, useScheme } from "../lib/theme";

void loadThemePreference();

const DAY = 24 * 3_600_000;
const queryClient = new QueryClient({
  // offlineFirst: show what is on the device, then refresh when the network answers.
  defaultOptions: { queries: { staleTime: 30_000, retry: 1, gcTime: DAY, networkMode: "offlineFirst" } },
});

/**
 * Offline reading of the agenda and student files: the coach's own data is kept on the device for 24 h
 * (cleared at sign-out). Public pages and payment states are never stored.
 */
const OFFLINE_KEYS = new Set(["me", "agenda", "lessons", "lesson", "students", "student", "dashboard", "centers", "session-types", "skill-categories", "my-bookings", "my-progress"]);
const persister = createAsyncStoragePersister({ storage: AsyncStorage, key: "padelcoach.cache" });

function RootNavigator() {
  const { ready, signedIn, api } = useAuth();
  const { t } = useTranslation();
  const c = useColors();
  const me = useQuery({ queryKey: ["me"], queryFn: api.me, enabled: ready && signedIn });
  // Title font; if it fails to load, titles fall back to the system font.
  const [fontsLoaded, fontError] = useFonts({ [headingFont]: Fraunces_600SemiBold });
  if (!ready || (signedIn && me.isLoading) || (!fontsLoaded && !fontError)) return <Loading />;
  const hasCoach = Boolean(me.data?.coaches.length);
  const screenOptions = {
    headerStyle: { backgroundColor: c.surface },
    headerTintColor: c.text,
    headerTitleStyle: { fontFamily: headingFont },
    contentStyle: { backgroundColor: c.bg },
  };
  return (
    <Stack screenOptions={screenOptions}>
      <Stack.Protected guard={!signedIn}>
        <Stack.Screen name="login" options={{ headerShown: false }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && !hasCoach}>
        <Stack.Screen name="onboarding" options={{ title: t("onboarding.title") }} />
        <Stack.Screen name="student/index" options={{ title: t("student.title") }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && hasCoach}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="availability/new" options={{ presentation: "modal", title: t("availability.title") }} />
        <Stack.Screen name="availability/index" options={{ title: t("menu.availability") }} />
        <Stack.Screen name="lesson/[id]" options={{ presentation: "modal", title: t("agenda.lesson.title") }} />
        <Stack.Screen name="centers/index" options={{ title: t("centers.title") }} />
        <Stack.Screen name="centers/[id]" options={{ title: t("centers.title") }} />
        <Stack.Screen name="session-types/index" options={{ title: t("sessionTypes.title") }} />
        <Stack.Screen name="session-types/[id]" options={{ title: t("sessionTypes.title") }} />
        <Stack.Screen name="settings" options={{ title: t("settings.title") }} />
        <Stack.Screen name="payments" options={{ title: t("payments.title") }} />
        <Stack.Screen name="dashboard" options={{ title: t("dashboard.title") }} />
        <Stack.Screen name="categories" options={{ title: t("categories.title") }} />
        <Stack.Screen name="ai-settings" options={{ title: t("aiSettings.title") }} />
        <Stack.Screen name="ai-journal" options={{ title: t("journal.title") }} />
        <Stack.Screen name="whatsapp/index" options={{ title: t("whatsapp.title") }} />
        <Stack.Screen name="whatsapp/[id]" options={{ title: t("whatsapp.title") }} />
        <Stack.Screen name="instagram" options={{ title: t("instagram.title") }} />
        <Stack.Screen name="automations" options={{ title: t("automations.title") }} />
        <Stack.Screen name="agents" options={{ title: t("agents.title") }} />
        <Stack.Screen name="billing" options={{ title: t("billing.title") }} />
        <Stack.Screen name="getting-started" options={{ title: t("gettingStarted.title") }} />
        <Stack.Screen name="students/[id]" options={{ title: t("students.title") }} />
        <Stack.Screen name="students/edit/[id]" options={{ presentation: "modal", title: t("students.edit") }} />
        <Stack.Screen name="report/[lessonId]/[studentId]" options={{ presentation: "modal", title: t("report.title") }} />
      </Stack.Protected>
      {/* Public pages: reachable with or without an account (booking link, manage link). */}
      <Stack.Screen name="c/[slug]" options={{ title: t("booking.title") }} />
      <Stack.Screen name="b/[token]" options={{ title: t("manage.title") }} />
    </Stack>
  );
}

export default function RootLayout() {
  const scheme = useScheme();
  const colors = useColors();
  const base = scheme === "light" ? DefaultTheme : DarkTheme;
  const navTheme = {
    ...base,
    colors: { ...base.colors, background: colors.bg, card: colors.surface, text: colors.text, border: colors.border, primary: colors.primary },
  };
  return (
    <SafeAreaProvider>
      <I18nextProvider i18n={i18n}>
        <PersistQueryClientProvider
          client={queryClient}
          persistOptions={{
            persister,
            maxAge: DAY,
            buster: "phase3",
            dehydrateOptions: { shouldDehydrateQuery: (q) => q.state.status === "success" && OFFLINE_KEYS.has(String(q.queryKey[0])) },
          }}
        >
          <AuthProvider>
            <ThemeProvider value={navTheme}>
              <StatusBar style={scheme === "light" ? "dark" : "light"} />
              <RootNavigator />
            </ThemeProvider>
          </AuthProvider>
        </PersistQueryClientProvider>
      </I18nextProvider>
    </SafeAreaProvider>
  );
}
