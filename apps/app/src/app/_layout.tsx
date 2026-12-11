import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { I18nextProvider, useTranslation } from "react-i18next";
import { useColorScheme } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { Loading } from "../components/ui";
import { AuthProvider, useAuth } from "../lib/auth";
import { i18n } from "../lib/i18n";
import { useColors } from "../lib/theme";

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 30_000, retry: 1 } },
});

function RootNavigator() {
  const { ready, signedIn, api } = useAuth();
  const { t } = useTranslation();
  const c = useColors();
  const me = useQuery({ queryKey: ["me"], queryFn: api.me, enabled: ready && signedIn });
  if (!ready || (signedIn && me.isLoading)) return <Loading />;
  const hasCoach = Boolean(me.data?.coaches.length);
  const screenOptions = {
    headerStyle: { backgroundColor: c.surface },
    headerTintColor: c.text,
    contentStyle: { backgroundColor: c.bg },
  };
  return (
    <Stack screenOptions={screenOptions}>
      <Stack.Protected guard={!signedIn}>
        <Stack.Screen name="login" options={{ headerShown: false }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && !hasCoach}>
        <Stack.Screen name="onboarding" options={{ title: t("onboarding.title") }} />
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
      </Stack.Protected>
    </Stack>
  );
}

export default function RootLayout() {
  const scheme = useColorScheme();
  return (
    <SafeAreaProvider>
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <ThemeProvider value={scheme === "light" ? DefaultTheme : DarkTheme}>
              <StatusBar style={scheme === "light" ? "dark" : "light"} />
              <RootNavigator />
            </ThemeProvider>
          </AuthProvider>
        </QueryClientProvider>
      </I18nextProvider>
    </SafeAreaProvider>
  );
}
