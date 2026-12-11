import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { useApi } from "../../lib/auth";
import { copy } from "../../lib/public";
import { radius, useColors } from "../../lib/theme";
import { Badge, Body, Button, Card, H2, Row } from "../ui";

/** "Bien démarrer": what is left to set up, from the coach's real data. Hidden once done or dismissed. */
export function OnboardingCard({ always = false }: { always?: boolean }) {
  const { t } = useTranslation();
  const api = useApi();
  const qc = useQueryClient();
  const c = useColors();
  const q = useQuery({ queryKey: ["onboarding"], queryFn: api.onboarding });
  const dismiss = useMutation({ mutationFn: api.dismissOnboarding, onSuccess: () => qc.invalidateQueries({ queryKey: ["onboarding"] }) });
  const o = q.data;
  if (!o || (!always && (o.done || o.dismissed))) return null;
  return (
    <Card testID="onboarding-card">
      <H2>{o.done ? t("gettingStarted.doneTitle") : t("gettingStarted.title")}</H2>
      <View style={{ height: 8, borderRadius: radius.sm, backgroundColor: c.border, overflow: "hidden" }}>
        <View style={{ width: `${Math.round(o.progress * 100)}%`, height: 8, backgroundColor: c.primary }} />
      </View>
      {o.steps.map((s) => (
        <Row key={s.key} style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
          <Body muted={s.done} style={s.done ? { textDecorationLine: "line-through" } : undefined}>
            {s.done ? "✓ " : "○ "}
            {t(`gettingStarted.steps.${s.key}`)}
            {s.optional ? ` (${t("gettingStarted.optional")})` : ""}
          </Body>
          {!s.done ? (
            s.key === "shareLink" ? (
              <Button testID="onboarding-copy-link" title={t("gettingStarted.copyLink")} variant="ghost" onPress={() => copy(o.bookingUrl)} />
            ) : (
              <Button testID={`onboarding-go-${s.key}`} title={t("gettingStarted.go")} variant="ghost" onPress={() => router.push(s.href as never)} />
            )
          ) : (
            <Badge label={t("gettingStarted.ok")} tone="success" />
          )}
        </Row>
      ))}
      {!always ? <Button title={t("gettingStarted.dismiss")} variant="ghost" onPress={() => dismiss.mutate()} /> : null}
    </Card>
  );
}
