import { formatEuros } from "@padelcoach/core";
import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { DateTime } from "luxon";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import type { StudentProgressDto } from "@padelcoach/api-client";
import { Radar, RatingDots } from "../../components/charts";
import { Badge, Body, Button, Card, Checkbox, Empty, ErrorView, H2, Loading, Row, Screen } from "../../components/ui";
import { openExternal } from "../../lib/public";
import { useApi, useAuth } from "../../lib/auth";

/** Student (or parent) space: every booking made with the account's email, across coaches. */
export default function StudentSpace() {
  const { t } = useTranslation();
  const api = useApi();
  const { signOut } = useAuth();
  const list = useQuery({ queryKey: ["my-bookings"], queryFn: api.myBookings });
  const progress = useQuery({ queryKey: ["my-progress"], queryFn: api.myProgress, enabled: list.isSuccess });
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
      {progress.data?.map((p) => <CoachProgress key={p.coach.slug} p={p} />)}
      {past.length ? <H2>{t("student.past")}</H2> : null}
      {past.map(item)}
      <Button title={t("auth.logout")} variant="ghost" onPress={signOut} />
    </Screen>
  );
}

/** What one coach shared: radar, goals, plan, lesson feedback. Read-only. */
function CoachProgress({ p }: { p: StudentProgressDto }) {
  const { t } = useTranslation();
  const name = (id: string) => p.categories.find((c) => c.id === id)?.name ?? "?";
  const axes = p.progress.slice(0, 8).map((x) => ({ label: name(x.categoryId), current: x.current, start: x.start }));
  const empty = !p.notes.length && !p.goals.length && !p.plans.length;
  return (
    <Card testID="my-progress">
      <H2>{t("student.progress")} · {p.coach.displayName}</H2>
      {empty ? <Body muted>{t("student.noProgress")}</Body> : null}
      {axes.length >= 3 ? <Radar axes={axes} labels={{ current: t("students.progress.radarCurrent"), start: t("students.progress.radarStart") }} /> : null}
      {axes.length > 0 && axes.length < 3
        ? axes.map((a) => (
            <Row key={a.label} style={{ justifyContent: "space-between" }}>
              <Body>{a.label}</Body>
              <RatingDots value={a.current} />
            </Row>
          ))
        : null}
      {p.goals.length ? <Body style={{ fontWeight: "700" }}>{t("student.goals")}</Body> : null}
      {p.goals.map((g) => (
        <Checkbox key={g.id} label={g.title} checked={Boolean(g.achievedAt)} onChange={() => {}} />
      ))}
      {p.plans.map((plan) => (
        <View key={plan.id} style={{ gap: 4 }}>
          <Body style={{ fontWeight: "700" }}>
            {t("student.plan")} : {plan.title}
          </Body>
          {plan.sessions.map((s) => (
            <Body key={s.id} muted={Boolean(s.doneAt)}>
              {s.doneAt ? "✓" : "○"} {s.title}
            </Body>
          ))}
        </View>
      ))}
      {p.notes.length ? <Body style={{ fontWeight: "700" }}>{t("student.coachNotes", { coach: p.coach.displayName })}</Body> : null}
      {p.notes.map((n) => (
        <Card key={n.id} testID="shared-note">
          <Body muted>
            {DateTime.fromISO(n.startsAt!).setLocale("fr").toFormat("d LLLL")} · {n.sessionName}
          </Body>
          {n.comment ? <Body>{n.comment}</Body> : null}
          {n.tipUrl ? <Button title={t("student.tip")} variant="ghost" onPress={() => openExternal(n.tipUrl!, false)} /> : null}
        </Card>
      ))}
    </Card>
  );
}
