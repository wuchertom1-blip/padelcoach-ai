import Ionicons from "@expo/vector-icons/Ionicons";
import { router, usePathname } from "expo-router";
import { Tabs } from "expo-router/js-tabs";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, View, useWindowDimensions } from "react-native";
import { ChatPanel } from "../../components/chat/ChatPanel";
import { headingFont, radius, touch, useColors } from "../../lib/theme";

/** Phone: 3 tabs + menu at the bottom. Wide screens (PC, tablet): the same sections in a sidebar. */
export default function TabsLayout() {
  const { t } = useTranslation();
  const c = useColors();
  const { width } = useWindowDimensions();
  const wide = width >= 900;
  // Large screens keep the assistant open beside the agenda or the students.
  const sidePanel = width >= 1200;
  const [panelOpen, setPanelOpen] = useState(true);
  const pathname = usePathname();
  const onChat = pathname.startsWith("/chat");
  const icon =
    (name: keyof typeof Ionicons.glyphMap) =>
    ({ color, size }: { color: unknown; size: number }) => <Ionicons name={name} color={String(color)} size={size} />;
  const tabs = (
    <Tabs
      screenOptions={{
        tabBarPosition: wide ? "left" : "bottom",
        tabBarVariant: wide ? "material" : "uikit",
        tabBarLabelPosition: wide ? "beside-icon" : "below-icon",
        tabBarActiveTintColor: c.navActive,
        tabBarInactiveTintColor: c.navMuted,
        tabBarActiveBackgroundColor: wide ? "rgba(255,255,255,0.06)" : undefined,
        tabBarLabelStyle: { fontWeight: "600" },
        tabBarStyle: { backgroundColor: c.nav, borderColor: c.nav, ...(wide ? { width: 220, paddingTop: 16 } : { height: 64, paddingBottom: 8 }) },
        headerStyle: { backgroundColor: c.surface },
        headerTintColor: c.text,
        headerTitleStyle: { fontFamily: headingFont },
        sceneStyle: { backgroundColor: c.bg },
      }}
    >
      <Tabs.Screen name="index" options={{ title: t("tabs.agenda"), tabBarIcon: icon("calendar"), tabBarButtonTestID: "tab-agenda" }} />
      <Tabs.Screen name="students" options={{ title: t("tabs.students"), tabBarIcon: icon("people"), tabBarButtonTestID: "tab-students" }} />
      <Tabs.Screen name="chat" options={{ title: t("tabs.chat"), tabBarIcon: icon("chatbubbles"), tabBarButtonTestID: "tab-chat" }} />
      <Tabs.Screen name="more" options={{ title: t("tabs.more"), tabBarIcon: icon("menu"), tabBarButtonTestID: "tab-more" }} />
    </Tabs>
  );
  return (
    <View style={{ flex: 1, flexDirection: "row", backgroundColor: c.bg }}>
      <View style={{ flex: 1 }}>{tabs}</View>
      {sidePanel && panelOpen && !onChat ? (
        <View testID="chat-side-panel" style={{ width: 400, borderLeftWidth: 1, borderColor: c.border }}>
          <ChatPanel compact onClose={() => setPanelOpen(false)} />
        </View>
      ) : null}
      {!onChat && !(sidePanel && panelOpen) ? (
        <Pressable
          testID="chat-fab"
          accessibilityRole="button"
          accessibilityLabel={t("chat.open")}
          onPress={() => (sidePanel ? setPanelOpen(true) : router.push("/chat"))}
          style={{
            position: "absolute",
            // Left side: the agenda's own buttons sit bottom right.
            left: wide ? 240 : 20,
            bottom: wide ? 24 : 84,
            width: touch + 8,
            height: touch + 8,
            borderRadius: radius.pill,
            backgroundColor: c.primary,
            alignItems: "center",
            justifyContent: "center",
            shadowColor: "#000",
            shadowOpacity: 0.3,
            shadowRadius: 8,
            elevation: 6,
          }}
        >
          <Ionicons name="tennisball" size={24} color={c.primaryText} />
        </Pressable>
      ) : null}
    </View>
  );
}
