import { formatEuros } from "@padelcoach/core";
import type { RevenueDto } from "@padelcoach/api-client";
import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { DateTime } from "luxon";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Linking, View } from "react-native";
import { Meter } from "../components/charts";
import { Badge, Body, Button, Card, ErrorView, H2, Loading, Row, Screen, Segmented } from "../components/ui";
import { useApi } from "../lib/auth";
import { copy } from "../lib/public";
import { font, space, useColors } from "../lib/theme";

function Money({ label, cents, testID, strong }: { label: string; cents: number; testID?: string; strong?: boolean }) {
  const c = useColors();
  return (
    <View style={{ flexGrow: 1, flexBasis: 100, gap: 2 }} testID={testID}>
      <Body muted style={{ fontSize: font.sm }}>
        {label}
      </Body>
      <Body style={{ fontSize: strong ? font.xxl : font.xl, fontWeight: "700", color: c.text }}>{formatEuros(cents)}</Body>
    </View>
  );
}

export default function DashboardScreen() {
  const { t } = useTranslation();
  const api = useApi();
  const c = useColors();
  const q = useQuery({ queryKey: ["dashboard"], queryFn: api.dashboard });
  const [period, setPeriod] = useState<"week" | "month">("week");
  const [copied, setCopied] = useState<string | null>(null);
  if (q.isLoading) return <Loading />;
  if (!q.data) return <Screen>{q.error ? <ErrorView error={q.error} onRetry={q.refetch} /> : null}</Screen>;
  const d = q.data;
  const rev: RevenueDto = d[period];
  const centerOf = (id: string | null) => d.centers.find((x) => x.id === id);
  const hours = (m: number) => Math.round(m / 6) / 10;

  return (
    <Screen testID="dashboard-screen">
      <Card testID="revenue-card">
        <Segmented
          value={period}
          onChange={setPeriod}
          options={[
            { value: "week", label: t("dashboard.week") },
            { value: "month", label: t("dashboard.month") },
          ]}
        />
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.lg }}>
          <Money label={t("dashboard.collected")} cents={rev.collectedCents} strong testID="revenue-collected" />
          <Money label={t("dashboard.due")} cents={rev.dueCents} />
          <Money label={t("dashboard.upcoming")} cents={rev.upcomingCents} />
        </View>
        {rev.centers.length ? <Body style={{ fontWeight: "600" }}>{t("dashboard.byCenter")}</Body> : null}
        {rev.centers.map((r) => {
          const center = centerOf(r.centerId);
          return (
            <Row key={r.centerId ?? "other"} style={{ justifyContent: "space-between", flexWrap: "nowrap" }}>
              <Row style={{ flexWrap: "nowrap", flex: 1 }}>
                <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: center?.color ?? c.textMuted }} />
                <Body>{center?.name ?? t("dashboard.other")}</Body>
              </Row>
              <Body>
                {formatEuros(r.collectedCents)}
                {r.dueCents ? <Body muted> · {t("dashboard.due").toLowerCase()} {formatEuros(r.dueCents)}</Body> : null}
              </Body>
            </Row>
          );
        })}
      </Card>

      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.lg }}>
        <Card style={{ flexGrow: 2, flexBasis: 260 }} testID="fill-card">
          <Body muted style={{ fontSize: font.sm }}>
            {t("dashboard.fillRate")}
          </Body>
          <Body style={{ fontSize: font.xxl, fontWeight: "700" }}>{Math.round(d.fillRate.rate * 100)} %</Body>
          <Meter value={d.fillRate.rate} />
          <Body muted style={{ fontSize: font.sm }}>
            {t("dashboard.fillRateValue", {
              pct: Math.round(d.fillRate.rate * 100),
              booked: hours(d.fillRate.bookedMinutes),
              available: hours(d.fillRate.availableMinutes),
            })}
          </Body>
        </Card>
        <Card style={{ flexGrow: 1, flexBasis: 160 }} testID="active-card">
          <Body muted style={{ fontSize: font.sm }}>
            {t("dashboard.activeStudents")}
          </Body>
          <Body style={{ fontSize: font.xxl, fontWeight: "700" }}>{d.activeStudents}</Body>
        </Card>
      </View>

      <Card testID="today-card">
        <H2>{t("dashboard.today")}</H2>
        {d.today.length === 0 ? <Body muted>{t("dashboard.todayEmpty")}</Body> : null}
        {d.today.map((l) => (
          <Card key={l.id} onPress={() => router.push(`/lesson/${l.id}` as never)}>
            <Row style={{ justifyContent: "space-between" }}>
              <Row>
                <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: l.centerColor }} />
                <Body style={{ fontWeight: "700" }}>
                  {DateTime.fromISO(l.startsAt).setZone(d.timezone).toFormat("HH:mm")} · {l.sessionName}
                </Body>
              </Row>
              {l.courtStatus === "to_book" ? <Badge label={t("agenda.lesson.courtStatus.to_book")} tone="warning" /> : null}
            </Row>
            <Body muted>
              {l.centerName} · {l.students.map((s) => `${s.firstName}${s.paymentStatus === "paid" ? " ✓" : ""}`).join(", ") || "—"}
            </Body>
          </Card>
        ))}
      </Card>

      <Card testID="inactive-card">
        <H2>{t("dashboard.inactive")}</H2>
        <Body muted>{t("dashboard.inactiveHelp")}</Body>
        {d.inactiveStudents.length === 0 ? <Body muted>{t("dashboard.inactiveEmpty")}</Body> : null}
        {d.inactiveStudents.map((s) => {
          const phone = s.phone?.replace(/[^\d]/g, "");
          return (
            <Card key={s.id} testID="inactive-student">
              <Body style={{ fontWeight: "700" }} >
                {s.firstName} {s.lastName}
              </Body>
              <Body muted>{t("dashboard.daysSince", { count: s.daysSince })}</Body>
              <Body style={{ fontStyle: "italic" }}>« {s.suggestion} »</Body>
              <Row>
                {phone && s.whatsappConsent ? (
                  <Button
                    title={t("dashboard.sendWhatsapp")}
                    variant="secondary"
                    onPress={() => Linking.openURL(`https://wa.me/${phone}?text=${encodeURIComponent(s.suggestion)}`)}
                  />
                ) : null}
                <Button
                  title={copied === s.id ? t("dashboard.copied") : t("dashboard.copyMessage")}
                  variant="ghost"
                  onPress={async () => {
                    await copy(s.suggestion);
                    setCopied(s.id);
                  }}
                />
                <Button title={t("students.tabs.follow")} variant="ghost" onPress={() => router.push(`/students/${s.id}` as never)} />
              </Row>
            </Card>
          );
        })}
      </Card>

      <Card>
        <H2>{t("dashboard.courts")}</H2>
        {d.courtsToBook.length === 0 ? <Body muted>{t("dashboard.courtsEmpty")}</Body> : null}
        {d.courtsToBook.map((l) => (
          <Card key={l.id} onPress={() => router.push(`/lesson/${l.id}` as never)}>
            <Body>
              {DateTime.fromISO(l.startsAt).setZone(d.timezone).setLocale("fr").toFormat("ccc d LLL · HH:mm")} · {l.centerName}
            </Body>
          </Card>
        ))}
      </Card>
    </Screen>
  );
}
