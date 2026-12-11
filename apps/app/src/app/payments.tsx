import { formatEuros } from "@padelcoach/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { router, useLocalSearchParams } from "expo-router";
import { DateTime } from "luxon";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge, Body, Button, Card, Empty, ErrorView, H2, Loading, Row, Screen } from "../components/ui";
import { useApi } from "../lib/auth";
import { bookingLinkFor, copy, openExternal } from "../lib/public";

export default function PaymentsScreen() {
  const { t } = useTranslation();
  const api = useApi();
  const qc = useQueryClient();
  const params = useLocalSearchParams<{ stripe?: string }>();
  const me = useQuery({ queryKey: ["me"], queryFn: api.me });
  const stripe = useQuery({ queryKey: ["stripe"], queryFn: api.stripeStatus });
  const due = useQuery({ queryKey: ["payments-due"], queryFn: api.paymentsDue });
  const month = useQuery({ queryKey: ["payments-month"], queryFn: () => api.paymentsMonth() });
  const [copied, setCopied] = useState(false);
  const slug = me.data?.coaches[0]?.slug ?? "";

  const onboard = useMutation({
    mutationFn: async () => {
      const { url } = await api.stripeOnboarding();
      await openExternal(url);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ["stripe"] }),
  });
  const markPaid = useMutation({
    mutationFn: ({ id, method }: { id: string; method: "cash" | "card_on_site" | "transfer" }) => api.markPaid(id, method),
    onSuccess: () => Promise.all(["payments-due", "payments-month", "lesson"].map((k) => qc.invalidateQueries({ queryKey: [k] }))),
  });

  if (stripe.isLoading || me.isLoading) return <Loading />;
  const s = stripe.data;
  const totalDue = (due.data ?? []).reduce((sum, d) => sum + d.priceCents, 0);

  return (
    <Screen testID="payments-screen">
      <Card>
        <H2>{t("settings.bookingLink")}</H2>
        <Body muted>{t("settings.bookingLinkHelp")}</Body>
        <Body testID="booking-link" style={{ fontWeight: "600" }}>
          {bookingLinkFor(slug)}
        </Body>
        <Row>
          <Button
            title={copied ? t("settings.copied") : t("settings.copy")}
            variant="secondary"
            onPress={async () => {
              await copy(bookingLinkFor(slug));
              setCopied(true);
            }}
          />
          <Button title={t("settings.open")} variant="ghost" onPress={() => router.push(`/c/${slug}` as never)} />
        </Row>
      </Card>

      <Card testID="stripe-card">
        <H2>{t("payments.online")}</H2>
        <Body muted>{t("payments.onlineHelp")}</Body>
        {s?.provider === "fake" ? <Badge label={t("payments.sandbox")} tone="warning" /> : null}
        {s?.chargesEnabled ? (
          <Body testID="stripe-active">✓ {t("payments.active")}</Body>
        ) : (
          <>
            {s?.connected ? <Body muted>{t("payments.pendingVerification")}</Body> : null}
            <Button
              testID="stripe-connect"
              title={s?.connected ? t("payments.continue") : t("payments.connect")}
              onPress={() => onboard.mutate()}
              loading={onboard.isPending}
            />
          </>
        )}
        {s && s.platformFeeBp > 0 ? <Body muted>{t("payments.fee", { pct: s.platformFeeBp / 100 })}</Body> : null}
        {params.stripe === "return" && !s?.chargesEnabled ? <Body muted>{t("payments.pendingVerification")}</Body> : null}
        {onboard.error ? <ErrorView error={onboard.error} /> : null}
      </Card>

      <Card testID="due-card">
        <H2>{t("payments.due")}</H2>
        {due.error ? <ErrorView error={due.error} /> : null}
        {due.data?.length === 0 ? <Body muted>{t("payments.dueEmpty")}</Body> : null}
        {due.data?.length ? <Body>{t("payments.dueTotal", { amount: formatEuros(totalDue) })}</Body> : null}
        {due.data?.map((d) => (
          <Card key={d.bookingId} testID="due-row" onPress={() => router.push(`/lesson/${d.lessonId}` as never)}>
            <Row style={{ justifyContent: "space-between" }}>
              <Body style={{ fontWeight: "700" }}>
                {d.firstName} {d.lastName}
              </Body>
              <Body>{formatEuros(d.priceCents)}</Body>
            </Row>
            <Body muted>
              {DateTime.fromISO(d.startsAt).setLocale("fr").toFormat("ccc d LLL · HH:mm")} · {d.sessionName} · {d.centerName}
              {d.lateCancel ? ` · ${t("agenda.lesson.lateCancel")}` : ""}
            </Body>
            <Row>
              <Button title={t("agenda.lesson.cash")} variant="secondary" onPress={() => markPaid.mutate({ id: d.bookingId, method: "cash" })} />
              <Button title={t("agenda.lesson.card")} variant="secondary" onPress={() => markPaid.mutate({ id: d.bookingId, method: "card_on_site" })} />
              <Button title={t("agenda.lesson.transfer")} variant="secondary" onPress={() => markPaid.mutate({ id: d.bookingId, method: "transfer" })} />
            </Row>
          </Card>
        ))}
        {markPaid.error ? <ErrorView error={markPaid.error} /> : null}
      </Card>

      <Card>
        <H2>
          {t("payments.month")} : {formatEuros(month.data?.totalCents ?? 0)}
        </H2>
        {month.data?.payments.length === 0 ? <Empty text={t("payments.monthEmpty")} /> : null}
        {month.data?.payments.map((p) => (
          <Row key={p.id} style={{ justifyContent: "space-between" }}>
            <Body>
              {p.firstName} {p.lastName} · {t(`payments.provider.${p.provider}`)}
              {p.status === "refunded" ? ` · ${t("payments.refunded")}` : ""}
            </Body>
            <Body muted>{formatEuros(p.amountCents)}</Body>
          </Row>
        ))}
      </Card>
    </Screen>
  );
}
