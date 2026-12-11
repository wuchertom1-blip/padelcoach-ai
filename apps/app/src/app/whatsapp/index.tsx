import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge, Body, Button, Card, Checkbox, ErrorView, Field, H2, Input, Loading, Row, Screen, Segmented } from "../../components/ui";
import { BroadcastsTab } from "../../components/whatsapp/BroadcastsTab";
import { ConversationsTab } from "../../components/whatsapp/ConversationsTab";
import { SettingsTab } from "../../components/whatsapp/SettingsTab";
import { StyleTab } from "../../components/whatsapp/StyleTab";
import { useApi } from "../../lib/auth";
import { embeddedSignup } from "../../lib/meta-signup";

type Tab = "conversations" | "broadcasts" | "style" | "settings";

/** WhatsApp: number connection, the student agent's conversations, groups and announcements, style, settings. */
export default function WhatsAppScreen() {
  const { t } = useTranslation();
  const api = useApi();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["whatsapp"], queryFn: api.whatsapp });
  const [tab, setTab] = useState<Tab>("conversations");
  const refresh = () => qc.invalidateQueries({ queryKey: ["whatsapp"] });
  const auto = useMutation({ mutationFn: () => api.updateWhatsAppSettings({ replyMode: "auto" }), onSuccess: refresh });

  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorView error={q.error} onRetry={q.refetch} />;
  const s = q.data;
  if (!s.connected) return <Connect status={s} onDone={refresh} />;

  const rate = s.learning.validationRate;
  return (
    <Screen testID="whatsapp-screen">
      <Card>
        <Row style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
          <H2>{s.displayPhone}</H2>
          <Row>
            {s.sandbox ? <Badge label={t("whatsapp.sandbox")} tone="warning" /> : null}
            <Badge label={s.settings.replyMode === "auto" ? t("whatsapp.modeAuto") : t("whatsapp.modeDraft")} tone={s.settings.replyMode === "auto" ? "success" : "muted"} />
            {s.escalated ? <Badge label={t("whatsapp.escalatedCount", { count: s.escalated })} tone="danger" /> : null}
          </Row>
        </Row>
        {s.settings.replyMode === "draft" ? (
          <Body muted testID="wa-learning">
            {rate === null ? t("whatsapp.learningEmpty") : t("whatsapp.learning", { rate: Math.round(rate * 100), count: s.learning.decided })}
          </Body>
        ) : null}
        {s.learning.suggestAuto ? (
          <Card style={{ marginTop: 8 }}>
            <Body>{t("whatsapp.suggestAuto", { threshold: Math.round(s.settings.autoThreshold * 100) })}</Body>
            <Button title={t("whatsapp.switchAuto")} onPress={() => auto.mutate()} loading={auto.isPending} />
          </Card>
        ) : null}
      </Card>
      <Segmented
        testID="wa-tabs"
        value={tab}
        onChange={setTab}
        options={[
          { value: "conversations", label: t("whatsapp.tabs.conversations") },
          { value: "broadcasts", label: t("whatsapp.tabs.broadcasts") },
          { value: "style", label: t("whatsapp.tabs.style") },
          { value: "settings", label: t("whatsapp.tabs.settings") },
        ]}
      />
      {tab === "conversations" ? <ConversationsTab sandbox={s.sandbox} /> : null}
      {tab === "broadcasts" ? <BroadcastsTab /> : null}
      {tab === "style" ? <StyleTab /> : null}
      {tab === "settings" ? <SettingsTab status={s} onChange={refresh} /> : null}
    </Screen>
  );
}

function Connect({ status, onDone }: { status: { sandbox: boolean; embeddedSignup: { appId: string; configId: string; version: string } | null }; onDone: () => void }) {
  const { t } = useTranslation();
  const api = useApi();
  const [advanced, setAdvanced] = useState(false);
  const [token, setToken] = useState({ accessToken: "", phoneNumberId: "", wabaId: "", displayPhone: "" });
  const connect = useMutation({ mutationFn: api.connectWhatsApp, onSuccess: onDone });
  const signup = useMutation({
    mutationFn: async () => {
      const r = await embeddedSignup(status.embeddedSignup!);
      return api.connectWhatsApp({ mode: "embedded", ...r, coexistence: true });
    },
    onSuccess: onDone,
  });
  return (
    <Screen testID="whatsapp-connect">
      <Card>
        <H2>{t("whatsapp.connectTitle")}</H2>
        <Body>{t("whatsapp.connectIntro")}</Body>
        <Body muted>{t("whatsapp.coexistenceHelp")}</Body>
        {status.embeddedSignup ? <Button title={t("whatsapp.connectMeta")} onPress={() => signup.mutate()} loading={signup.isPending} /> : null}
        {status.sandbox ? (
          <Button testID="wa-connect-sandbox" title={t("whatsapp.connectSandbox")} variant={status.embeddedSignup ? "secondary" : "primary"} onPress={() => connect.mutate({ mode: "sandbox" })} loading={connect.isPending} />
        ) : null}
        {status.sandbox ? <Body muted>{t("whatsapp.sandboxHelp")}</Body> : null}
      </Card>
      <Checkbox label={t("whatsapp.advanced")} checked={advanced} onChange={setAdvanced} />
      {advanced ? (
        <Card>
          <Body muted>{t("whatsapp.advancedHelp")}</Body>
          <Field label={t("whatsapp.phoneNumberId")}>
            <Input value={token.phoneNumberId} onChangeText={(v) => setToken({ ...token, phoneNumberId: v.trim() })} />
          </Field>
          <Field label={t("whatsapp.wabaId")}>
            <Input value={token.wabaId} onChangeText={(v) => setToken({ ...token, wabaId: v.trim() })} />
          </Field>
          <Field label={t("whatsapp.displayPhone")}>
            <Input value={token.displayPhone} onChangeText={(v) => setToken({ ...token, displayPhone: v })} />
          </Field>
          <Field label={t("whatsapp.accessToken")}>
            <Input value={token.accessToken} onChangeText={(v) => setToken({ ...token, accessToken: v.trim() })} secureTextEntry />
          </Field>
          <Button
            title={t("whatsapp.connect")}
            onPress={() => connect.mutate({ mode: "token", ...token, wabaId: token.wabaId || null })}
            loading={connect.isPending}
            disabled={!token.accessToken || !token.phoneNumberId}
          />
        </Card>
      ) : null}
      {connect.error || signup.error ? <ErrorView error={connect.error ?? signup.error} /> : null}
    </Screen>
  );
}
