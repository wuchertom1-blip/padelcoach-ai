import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams } from "expo-router";
import { DateTime } from "luxon";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Linking, Platform } from "react-native";
import { Badge, Body, Button, Card, ErrorView, H2, Loading, Row, Screen } from "../components/ui";
import { useApi } from "../lib/auth";

/**
 * Subscription. Purchases happen on the web only: the iOS and Android apps show the status without
 * any price, button or link to buy (App Store 3.1.1 / Google Play payments rules). See docs/stores.md.
 */
export default function BillingScreen() {
  const { t } = useTranslation();
  const api = useApi();
  const qc = useQueryClient();
  const params = useLocalSearchParams<{ done?: string }>();
  const q = useQuery({ queryKey: ["billing"], queryFn: api.billing });
  const web = Platform.OS === "web";
  const go = (url: string) => (web ? window.location.assign(url) : Linking.openURL(url));
  const checkout = useMutation({ mutationFn: api.billingCheckout, onSuccess: (r) => go(r.url) });
  const portal = useMutation({ mutationFn: api.billingPortal, onSuccess: (r) => go(r.url) });
  useEffect(() => {
    if (params.done) qc.invalidateQueries({ queryKey: ["billing"] });
  }, [params.done, qc]);

  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorView error={q.error} onRetry={q.refetch} />;
  const b = q.data;
  const date = (iso: string | null) => (iso ? DateTime.fromISO(iso).setLocale("fr").toFormat("d LLLL yyyy") : "");
  const tone = b.access === "read_only" ? "danger" : b.status === "active" ? "success" : "warning";
  return (
    <Screen testID="billing-screen">
      <Card>
        <Row style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
          <H2>{t("billing.title")}</H2>
          <Badge label={t(`billing.status.${b.status}`, { defaultValue: b.status })} tone={tone} />
        </Row>
        {b.status === "trialing" && b.access === "full" ? <Body testID="billing-trial">{t("billing.trialLeft", { count: b.trialDaysLeft, date: date(b.trialEndsAt) })}</Body> : null}
        {b.status === "active" && b.currentPeriodEnd ? (
          <Body>{b.cancelAtPeriodEnd ? t("billing.endsOn", { date: date(b.currentPeriodEnd) }) : t("billing.renewsOn", { date: date(b.currentPeriodEnd) })}</Body>
        ) : null}
        {b.status === "past_due" ? <Body>{t("billing.pastDue")}</Body> : null}
        {b.access === "read_only" ? <Body testID="billing-read-only">{t("billing.readOnly")}</Body> : null}
      </Card>
      {web ? (
        <Card>
          <H2>{t("billing.plan")}</H2>
          <Body>{b.priceLabel}</Body>
          <Body muted>{t("billing.planIncludes")}</Body>
          {b.hasSubscription ? (
            <Button testID="billing-portal" title={t("billing.manage")} variant="secondary" onPress={() => portal.mutate()} loading={portal.isPending} />
          ) : (
            <Button testID="billing-subscribe" title={t("billing.subscribe")} onPress={() => checkout.mutate()} loading={checkout.isPending} />
          )}
          <Body muted>{t("billing.secure")}</Body>
        </Card>
      ) : null}
      {checkout.error || portal.error ? <ErrorView error={checkout.error ?? portal.error} /> : null}
    </Screen>
  );
}
