import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as WebBrowser from "expo-web-browser";
import { useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Platform } from "react-native";
import { Body, Button, Card, Checkbox, ErrorView, Field, H2, Input, Loading, Row, Screen, Segmented } from "../components/ui";
import { useApi } from "../lib/auth";
import { type ThemePreference, setThemePreference, useThemePreference } from "../lib/theme";

export default function SettingsScreen() {
  const { t } = useTranslation();
  const api = useApi();
  const qc = useQueryClient();
  const params = useLocalSearchParams<{ google?: string }>();
  const me = useQuery({ queryKey: ["me"], queryFn: api.me });
  const theme = useThemePreference();
  const google = useQuery({ queryKey: ["google"], queryFn: api.googleStatus });
  const logs = useQuery({ queryKey: ["audit"], queryFn: api.auditLogs });
  const coach = me.data?.coaches[0];
  const [travel, setTravel] = useState("");
  const [notice, setNotice] = useState("");
  const [cancelHours, setCancelHours] = useState("24");
  const [horizon, setHorizon] = useState("30");
  const [hold, setHold] = useState("30");
  const [reminders, setReminders] = useState(true);

  useEffect(() => {
    if (coach) {
      setTravel(String(coach.defaultTravelMinutes));
      setNotice(String(coach.minNoticeMinutes));
      setCancelHours(String(coach.cancelFreeHours ?? 24));
      setHorizon(String(coach.bookingHorizonDays ?? 30));
      setHold(String(coach.bookingHoldMinutes ?? 30));
      setReminders(coach.remindersEnabled ?? true);
    }
  }, [coach]);

  const saveCoach = useMutation({
    mutationFn: () =>
      api.updateCoach({
        defaultTravelMinutes: Number(travel),
        minNoticeMinutes: Number(notice),
        cancelFreeHours: Number(cancelHours),
        bookingHorizonDays: Number(horizon),
        bookingHoldMinutes: Math.max(30, Number(hold)),
        remindersEnabled: reminders,
      }),
    onSuccess: () => Promise.all(["me", "agenda"].map((k) => qc.invalidateQueries({ queryKey: [k] }))),
  });
  const connect = useMutation({
    mutationFn: async () => {
      const { url } = await api.googleConnect();
      if (Platform.OS === "web") globalThis.location.assign(url);
      else await WebBrowser.openAuthSessionAsync(url);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ["google"] }),
  });
  const sync = useMutation({ mutationFn: api.googleSync, onSuccess: () => qc.invalidateQueries({ queryKey: ["agenda"] }) });
  const disconnect = useMutation({
    mutationFn: api.googleDisconnect,
    onSuccess: () => Promise.all(["google", "agenda"].map((k) => qc.invalidateQueries({ queryKey: [k] }))),
  });

  if (me.isLoading) return <Loading />;
  return (
    <Screen testID="settings-screen">
      <Card>
        <H2>{t("settings.appearance")}</H2>
        <Segmented<ThemePreference>
          testID="theme-choice"
          value={theme}
          onChange={setThemePreference}
          options={[
            { value: "auto", label: t("settings.themeAuto") },
            { value: "light", label: t("settings.themeLight") },
            { value: "dark", label: t("settings.themeDark") },
          ]}
        />
      </Card>
      <Card>
        <H2>{t("settings.google")}</H2>
        <Body muted>{t("settings.googleHelp")}</Body>
        {params.google === "connected" ? <Body>✓ {t("settings.googleConnected")}</Body> : null}
        {google.data?.connected ? (
          <>
            <Body>✓ {t("settings.googleConnected")}</Body>
            {sync.data ? <Body muted>{t("settings.googleSynced", { upserted: sync.data.upserted })}</Body> : null}
            <Row>
              <Button title={t("settings.googleSync")} variant="secondary" onPress={() => sync.mutate()} loading={sync.isPending} />
              <Button title={t("settings.googleDisconnect")} variant="danger" onPress={() => disconnect.mutate()} />
            </Row>
          </>
        ) : (
          <Button testID="google-connect" title={t("settings.googleConnect")} onPress={() => connect.mutate()} loading={connect.isPending} />
        )}
        {connect.error || sync.error ? <ErrorView error={connect.error ?? sync.error} /> : null}
      </Card>

      <Card>
        <H2>{t("settings.coach")}</H2>
        <Body muted>
          {coach?.displayName} · padelcoach.app/{coach?.slug}
        </Body>
        <Field label={t("settings.travelDefault")}>
          <Input value={travel} onChangeText={(v) => setTravel(v.replace(/\D/g, ""))} inputMode="numeric" style={{ width: 100 }} />
        </Field>
        <Field label={t("settings.minNotice")}>
          <Input value={notice} onChangeText={(v) => setNotice(v.replace(/\D/g, ""))} inputMode="numeric" style={{ width: 100 }} />
        </Field>
        <H2>{t("settings.booking")}</H2>
        <Field label={t("settings.cancelFreeHours")} help={t("settings.cancelFreeHoursHelp")}>
          <Input testID="cancel-hours" value={cancelHours} onChangeText={(v) => setCancelHours(v.replace(/\D/g, ""))} inputMode="numeric" style={{ width: 100 }} />
        </Field>
        <Field label={t("settings.horizonDays")}>
          <Input value={horizon} onChangeText={(v) => setHorizon(v.replace(/\D/g, ""))} inputMode="numeric" style={{ width: 100 }} />
        </Field>
        <Field label={t("settings.holdMinutes")}>
          <Input value={hold} onChangeText={(v) => setHold(v.replace(/\D/g, ""))} inputMode="numeric" style={{ width: 100 }} />
        </Field>
        <Checkbox label={t("settings.reminders")} checked={reminders} onChange={setReminders} />
        {saveCoach.error ? <ErrorView error={saveCoach.error} /> : null}
        <Button title={t("common.save")} onPress={() => saveCoach.mutate()} loading={saveCoach.isPending} />
      </Card>

      <Card>
        <H2>{t("settings.audit")}</H2>
        {logs.data?.slice(0, 15).map((l) => (
          <Body key={l.id} muted>
            {new Date(l.createdAt).toLocaleString("fr-FR")} · {l.action} {l.entity}
          </Body>
        ))}
      </Card>
    </Screen>
  );
}

