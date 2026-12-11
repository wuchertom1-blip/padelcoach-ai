import Ionicons from "@expo/vector-icons/Ionicons";
import { router } from "expo-router";
import { useTranslation } from "react-i18next";
import { OnboardingCard } from "../../components/saas/OnboardingCard";
import { Body, Button, Card, Row, Screen } from "../../components/ui";
import { useAuth } from "../../lib/auth";
import { useColors } from "../../lib/theme";

export default function MoreScreen() {
  const { t } = useTranslation();
  const { signOut } = useAuth();
  const c = useColors();
  const items = [
    { label: t("menu.dashboard"), icon: "stats-chart" as const, href: "/dashboard", testID: "menu-dashboard" },
    { label: t("menu.centers"), icon: "business" as const, href: "/centers", testID: "menu-centers" },
    { label: t("menu.sessionTypes"), icon: "tennisball" as const, href: "/session-types", testID: "menu-session-types" },
    { label: t("menu.availability"), icon: "time" as const, href: "/availability", testID: "menu-availability" },
    { label: t("menu.categories"), icon: "list" as const, href: "/categories", testID: "menu-categories" },
    { label: t("menu.payments"), icon: "card" as const, href: "/payments", testID: "menu-payments" },
    { label: t("menu.whatsapp"), icon: "logo-whatsapp" as const, href: "/whatsapp", testID: "menu-whatsapp" },
    { label: t("menu.instagram"), icon: "logo-instagram" as const, href: "/instagram", testID: "menu-instagram" },
    { label: t("menu.automations"), icon: "flash-outline" as const, href: "/automations", testID: "menu-automations" },
    { label: t("menu.agents"), icon: "people-circle-outline" as const, href: "/agents", testID: "menu-agents" },
    { label: t("menu.ai"), icon: "tennisball" as const, href: "/ai-settings", testID: "menu-ai" },
    { label: t("menu.journal"), icon: "document-text" as const, href: "/ai-journal", testID: "menu-ai-journal" },
    { label: t("menu.billing"), icon: "diamond-outline" as const, href: "/billing", testID: "menu-billing" },
    { label: t("menu.settings"), icon: "settings" as const, href: "/settings", testID: "menu-settings" },
  ];
  return (
    <Screen testID="more-screen">
      <OnboardingCard />
      {items.map((i) => (
        <Card key={i.href} testID={i.testID} onPress={() => router.push(i.href as never)}>
          <Row>
            <Ionicons name={i.icon} size={22} color={c.primary} />
            <Body style={{ fontWeight: "600" }}>{i.label}</Body>
          </Row>
        </Card>
      ))}
      <Button title={t("auth.logout")} variant="ghost" onPress={signOut} />
    </Screen>
  );
}
