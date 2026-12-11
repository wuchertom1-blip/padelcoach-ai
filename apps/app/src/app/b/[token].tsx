import { formatEuros } from "@padelcoach/core";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Stack, router, useLocalSearchParams } from "expo-router";
import { DateTime } from "luxon";
import { useTranslation } from "react-i18next";
import { confirm } from "../../components/confirm";
import { RatingDots } from "../../components/charts";
import { Badge, Body, Button, Card, ErrorView, H1, H2, Loading, Row, Screen } from "../../components/ui";
import { openExternal, publicApi } from "../../lib/public";

/** Manage link from the confirmation email: /b/<signed token>. No account needed. */
export default function ManageBooking() {
  const { t } = useTranslation();
  const { token, paid, paying } = useLocalSearchParams<{ token: string; paid?: string; paying?: string }>();
  const waitingForPayment = paid === "1" || paying === "1";
  const booking = useQuery({
    queryKey: ["managed-booking", token],
    queryFn: () => publicApi.managedBooking(token),
    // The payment webhook can arrive a few seconds after the redirect.
    refetchInterval: (q) => (waitingForPayment && q.state.data?.status === "pending_payment" ? 2000 : false),
  });
  const cancel = useMutation({ mutationFn: () => publicApi.cancelManagedBooking(token), onSuccess: () => booking.refetch() });
  const pay = useMutation({
    mutationFn: async () => {
      const { checkoutUrl } = await publicApi.payManagedBooking(token);
      await openExternal(checkoutUrl);
    },
  });

  if (booking.isLoading) return <Loading />;
  const b = booking.data;
  if (!b) {
    return (
      <Screen>
        <Stack.Screen options={{ title: t("manage.title") }} />
        <Body muted>{t("manage.invalid")}</Body>
      </Screen>
    );
  }
  const zone = b.coach.timezone;
  const start = DateTime.fromISO(b.lesson.startsAt).setZone(zone).setLocale("fr");
  const end = DateTime.fromISO(b.lesson.endsAt).setZone(zone);
  const price = formatEuros(b.priceCents);
  const tone = b.status === "booked" || b.status === "attended" ? "success" : b.status === "pending_payment" ? "warning" : "danger";

  return (
    <Screen testID="manage-booking">
      <Stack.Screen options={{ title: t("manage.title") }} />
      <H1>{t("manage.hello", { name: b.student.firstName })}</H1>
      <Card>
        <Badge label={t(`manage.status.${b.status}`)} tone={tone} />
        <H2>{b.lesson.sessionName}</H2>
        <Body style={{ textTransform: "capitalize" }}>
          {start.toFormat("cccc d LLLL")} · {start.toFormat("HH:mm")} – {end.toFormat("HH:mm")}
        </Body>
        <Body muted>
          {b.lesson.centerName}
          {b.lesson.centerAddress ? `, ${b.lesson.centerAddress}` : ""} · {b.coach.name}
        </Body>
        {b.lesson.status === "cancelled" && b.status === "cancelled" ? <Body>{t("manage.lessonCancelled")}</Body> : null}
      </Card>

      <Card testID="payment-card">
        {b.paymentStatus === "paid" ? (
          <Body testID="paid-status">✓ {paid === "1" ? t("manage.paidThanks") : t("manage.paid")} ({price})</Body>
        ) : b.paymentStatus === "refunded" ? (
          <Body>{t("manage.refunded")} ({price})</Body>
        ) : b.status === "pending_payment" ? (
          <>
            {waitingForPayment ? <Body muted>{t("manage.paymentProcessing")}</Body> : null}
            {b.holdExpiresAt ? (
              <Body muted>{t("manage.holdUntil", { time: DateTime.fromISO(b.holdExpiresAt).setZone(zone).toFormat("HH:mm") })}</Body>
            ) : null}
            <Button testID="pay-now" title={t("manage.pay", { price })} onPress={() => pay.mutate()} loading={pay.isPending} />
            {pay.error ? <ErrorView error={pay.error} /> : null}
          </>
        ) : b.debtPayableOnline ? (
          <>
            <Body>{t("manage.debt", { price })}</Body>
            <Button testID="pay-now" title={t("manage.pay", { price })} onPress={() => pay.mutate()} loading={pay.isPending} />
            {pay.error ? <ErrorView error={pay.error} /> : null}
          </>
        ) : b.status !== "cancelled" || b.lateCancel ? (
          <Body>{t("manage.payOnSite", { price })}</Body>
        ) : null}
      </Card>

      {b.coachNote ? (
        <Card testID="coach-note">
          <H2>{t("manage.coachNote")}</H2>
          {b.coachNote.comment ? <Body>{b.coachNote.comment}</Body> : null}
          {b.coachNote.ratings.map((r) => (
            <Row key={r.category} style={{ justifyContent: "space-between" }}>
              <Body muted>{r.category}</Body>
              <RatingDots value={r.rating} />
            </Row>
          ))}
          {b.coachNote.tipUrl ? <Button title={t("manage.tip")} variant="secondary" onPress={() => openExternal(b.coachNote!.tipUrl!, false)} /> : null}
        </Card>
      ) : null}

      {b.status === "booked" || b.status === "pending_payment" ? (
        <Button title={t("manage.addToCalendar")} variant="secondary" onPress={() => openExternal(publicApi.icsUrl(token), false)} />
      ) : null}

      {b.cancellation.possible ? (
        <Card>
          <Body muted>
            {b.cancellation.free
              ? t("manage.cancelFree", { deadline: DateTime.fromISO(b.cancellation.deadline).setZone(zone).setLocale("fr").toFormat("d LLLL 'à' HH'h'mm") })
              : t("manage.cancelLate")}
          </Body>
          {cancel.error ? <ErrorView error={cancel.error} /> : null}
          <Button
            testID="cancel-booking"
            title={t("manage.cancel")}
            variant="danger"
            loading={cancel.isPending}
            onPress={async () => {
              if (await confirm(b.cancellation.free ? t("manage.cancelConfirmFree") : t("manage.cancelConfirmLate"))) cancel.mutate();
            }}
          />
        </Card>
      ) : null}
      {cancel.data ? <Body testID="cancel-result">{cancel.data.refunded ? t("manage.cancelledRefund") : t("manage.cancelled")}</Body> : null}

      <Button title={t("manage.bookAnother")} variant="ghost" onPress={() => router.push(`/c/${b.coach.slug}` as never)} />
    </Screen>
  );
}
