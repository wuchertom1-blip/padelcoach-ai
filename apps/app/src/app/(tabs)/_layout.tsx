import Ionicons from "@expo/vector-icons/Ionicons";
import { Tabs } from "expo-router/js-tabs";
import { useTranslation } from "react-i18next";
import { useWindowDimensions } from "react-native";
import { useColors } from "../../lib/theme";

/** Phone: 3 tabs + menu at the bottom. Wide screens (PC, tablet): the same sections in a sidebar. */
export default function TabsLayout() {
  const { t } = useTranslation();
  const c = useColors();
  const { width } = useWindowDimensions();
  const wide = width >= 900;
  const icon =
    (name: keyof typeof Ionicons.glyphMap) =>
    ({ color, size }: { color: unknown; size: number }) => <Ionicons name={name} color={String(color)} size={size} />;
  return (
    <Tabs
      screenOptions={{
        tabBarPosition: wide ? "left" : "bottom",
        tabBarVariant: wide ? "material" : "uikit",
        tabBarLabelPosition: wide ? "beside-icon" : "below-icon",
        tabBarActiveTintColor: c.primary,
        tabBarInactiveTintColor: c.textMuted,
        tabBarStyle: { backgroundColor: c.surface, borderColor: c.border, ...(wide ? { width: 220, paddingTop: 16 } : { height: 64, paddingBottom: 8 }) },
        headerStyle: { backgroundColor: c.surface },
        headerTintColor: c.text,
        sceneStyle: { backgroundColor: c.bg },
      }}
    >
      <Tabs.Screen name="index" options={{ title: t("tabs.agenda"), tabBarIcon: icon("calendar"), tabBarButtonTestID: "tab-agenda" }} />
      <Tabs.Screen name="students" options={{ title: t("tabs.students"), tabBarIcon: icon("people"), tabBarButtonTestID: "tab-students" }} />
      <Tabs.Screen name="chat" options={{ title: t("tabs.chat"), tabBarIcon: icon("chatbubbles"), tabBarButtonTestID: "tab-chat" }} />
      <Tabs.Screen name="more" options={{ title: t("tabs.more"), tabBarIcon: icon("menu"), tabBarButtonTestID: "tab-more" }} />
    </Tabs>
  );
}
