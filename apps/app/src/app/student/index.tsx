import { formatEuros } from "@padelcoach/core";
import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { DateTime } from "luxon";
import { useTranslation } from "react-i18next";
import { Badge, Body, Button, Card, Empty, ErrorView, H2, Loading, Row, Screen } from "../../components/ui";
import { useApi, useAuth } from "../../lib/auth";

/** Student (or parent) space: every booking made with the account's email, across coaches. */
export default function StudentSpace() {
  const { t } = useTranslation();
  const api = useApi();
  const { signOut } = useAuth();
  const list = useQuery({ queryKey: ["my-bookings"], queryFn: api.myBookings });
  if (list.isLoading) return <Loading />;
  const now = new Date().toISOString();
  const rows = list.data ?? [];
  const upcoming = rows.filter((b) => (b.lesson?.startsAt ?? "") >= now && b.status !== "cancelled");
  const past = rows.filter((b) => !upcoming.includes(b)).reverse();
  const item = (b: (typeof rows)[number]) => {
    const start = b.lesson ? DateTime.fromISO(b.lesson.startsAt).setLocale("fr") : null;
    return (
      <Card key={b.id} testID="student-booking" onPress={() => router.push(`/b/${encodeURIComponent(b.manageToken)}` as never)}>
        <Row style={{ justifyContent: "space-between" }}>
          <Body style={{ fontWeight: "700" }}>{b.lesson?.sessionName}</Body>
          <Badge
            label={t(`manage.status.${b.status}`)}
            tone={b.status === "booked" || b.status === "attended" ? "success" : b.status === "pending_payment" ? "warning" : "muted"}
          />
        </Row>
        <Body style={{ textTransform: "capitalize" }}>{start?.toFormat("cccc d LLLL · HH:mm")}</Body>
        <Body muted>
          {b.lesson?.centerName} · {b.lesson?.coachName} · {formatEuros(b.priceCents)}
        </Body>
      </Card>
    );
  };
  return (
    <Screen testID="student-space">
      {list.error ? <ErrorView error={list.error} onRetry={() => list.refetch()} /> : null}
      <H2>{t("student.upcoming")}</H2>
      {upcoming.length ? upcoming.map(item) : <Empty text={t("student.empty")} />}
      {upcoming.length === 0 ? <Body muted>{t("student.emptyHelp")}</Body> : null}
      {past.length ? <H2>{t("student.past")}</H2> : null}
      {past.map(item)}
      <Button title={t("auth.logout")} variant="ghost" onPress={signOut} />
    </Screen>
  );
}
