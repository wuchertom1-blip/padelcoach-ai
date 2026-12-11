import { useTranslation } from "react-i18next";
import { Body, Card, H2, Screen } from "../../components/ui";

/** Placeholder until Phase 4 (orchestrator + agents, confirmation cards, voice). */
export default function ChatScreen() {
  const { t } = useTranslation();
  const examples = t("chat.examples", { returnObjects: true }) as string[];
  return (
    <Screen testID="chat-screen">
      <H2>{t("chat.title")}</H2>
      <Body muted>{t("chat.phase4")}</Body>
      {examples.map((e) => (
        <Card key={e}>
          <Body>« {e} »</Body>
        </Card>
      ))}
    </Screen>
  );
}
