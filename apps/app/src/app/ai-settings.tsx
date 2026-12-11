import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import * as Speech from "expo-speech";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Body, Button, Card, Checkbox, Chip, ErrorView, Field, H2, Input, Loading, Row, Screen } from "../components/ui";
import { useApi } from "../lib/auth";
import { frenchVoices, loadVoice, saveVoice } from "../lib/voice";

/** Assistant settings: automatic mode, privacy, monthly budget and usage, voice. */
export default function AiSettingsScreen() {
  const { t } = useTranslation();
  const api = useApi();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["ai-settings"], queryFn: api.aiSettings });
  const [budget, setBudget] = useState("");
  const [voices, setVoices] = useState<{ id: string; name: string }[]>([]);
  const [voice, setVoice] = useState<string | null>(null);

  useEffect(() => {
    frenchVoices().then(setVoices);
    loadVoice().then((v) => setVoice(v ?? null));
  }, []);
  useEffect(() => {
    if (q.data) setBudget(String(q.data.monthlyBudgetCents / 100));
  }, [q.data]);

  const save = useMutation({
    mutationFn: api.updateAiSettings,
    onSuccess: () => qc.invalidateQueries({ queryKey: ["ai-settings"] }),
  });

  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorView error={q.error} onRetry={q.refetch} />;
  const s = q.data;
  const dollars = (cents: number) => (cents / 100).toFixed(2).replace(".", ",");

  return (
    <Screen testID="ai-settings">
      <Card>
        <H2>{t("aiSettings.provider")}</H2>
        <Body testID="ai-provider">{s.provider === "fake" ? t("aiSettings.providerFake") : t("aiSettings.providerAnthropic")}</Body>
      </Card>
      <Card>
        <Checkbox testID="ai-auto-mode" label={t("aiSettings.autoMode")} checked={s.autoMode} onChange={(v) => save.mutate({ autoMode: v })} />
        <Body muted>{t("aiSettings.autoModeHelp")}</Body>
        <Checkbox label={t("aiSettings.privateNotes")} checked={s.sharePrivateNotes} onChange={(v) => save.mutate({ sharePrivateNotes: v })} />
        <Body muted>{t("aiSettings.privateNotesHelp")}</Body>
      </Card>
      <Card>
        <Field label={t("aiSettings.budget")}>
          <Row>
            <Input value={budget} onChangeText={setBudget} keyboardType="decimal-pad" style={{ flex: 1 }} />
            <Button
              title="OK"
              variant="secondary"
              onPress={() => save.mutate({ monthlyBudgetCents: Math.max(0, Math.round(Number(budget.replace(",", ".")) * 100) || 0) })}
            />
          </Row>
        </Field>
        <Body muted testID="ai-usage">
          {t("aiSettings.usage", { cost: dollars(s.usage.costCents), budget: dollars(s.monthlyBudgetCents), requests: s.usage.requests })}
        </Body>
      </Card>
      <Card>
        <H2>{t("aiSettings.voice")}</H2>
        <Row style={{ flexWrap: "wrap" }}>
          <Chip label={t("aiSettings.voiceDefault")} selected={!voice} onPress={() => { setVoice(null); saveVoice(null); }} />
          {voices.map((v) => (
            <Chip key={v.id} label={v.name} selected={voice === v.id} onPress={() => { setVoice(v.id); saveVoice(v.id); }} />
          ))}
        </Row>
        <Button
          title={t("aiSettings.voiceTest")}
          variant="secondary"
          onPress={() => Speech.speak(t("aiSettings.voiceSample"), { language: "fr-FR", voice: voice ?? undefined })}
        />
      </Card>
      {save.error ? <ErrorView error={save.error} /> : null}
      <Button title={t("aiSettings.journal")} variant="ghost" onPress={() => router.push("/ai-journal")} />
    </Screen>
  );
}
