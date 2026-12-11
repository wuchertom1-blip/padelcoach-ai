import { useTranslation } from "react-i18next";
import { OnboardingCard } from "../components/saas/OnboardingCard";
import { Body, Card, H2, Screen } from "../components/ui";

/** First screen after sign-up: the guided setup. */
export default function GettingStarted() {
  const { t } = useTranslation();
  return (
    <Screen testID="getting-started">
      <Card>
        <H2>{t("gettingStarted.welcome")}</H2>
        <Body muted>{t("gettingStarted.intro")}</Body>
      </Card>
      <OnboardingCard always />
    </Screen>
  );
}
