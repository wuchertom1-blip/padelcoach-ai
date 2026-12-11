import type { WhatsAppStatusDto } from "@padelcoach/api-client";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useApi } from "../../lib/auth";
import { Body, Button, Card, Checkbox, ErrorView, Field, H2, Input, Row, Segmented } from "../ui";

export function SettingsTab({ status, onChange }: { status: WhatsAppStatusDto; onChange: () => void }) {
  const { t } = useTranslation();
  const api = useApi();
  const s = status.settings;
  const [owner, setOwner] = useState(s.ownerPhone ? `+${s.ownerPhone}` : "");
  const [retention, setRetention] = useState(String(s.historyRetentionDays));
  const [voiceId, setVoiceId] = useState(s.voiceId ?? "");
  useEffect(() => setOwner(s.ownerPhone ? `+${s.ownerPhone}` : ""), [s.ownerPhone]);
  const save = useMutation({ mutationFn: api.updateWhatsAppSettings, onSuccess: onChange });
  const disconnect = useMutation({ mutationFn: api.disconnectWhatsApp, onSuccess: onChange });
  const templates = useQuery({ queryKey: ["wa-templates"], queryFn: api.waTemplates });
  return (
    <>
      <Card>
        <H2>{t("whatsapp.replyMode")}</H2>
        <Segmented
          testID="wa-reply-mode"
          value={s.replyMode}
          onChange={(v) => save.mutate({ replyMode: v })}
          options={[
            { value: "draft", label: t("whatsapp.modeDraft") },
            { value: "auto", label: t("whatsapp.modeAuto") },
          ]}
        />
        <Body muted>{s.replyMode === "draft" ? t("whatsapp.modeDraftHelp") : t("whatsapp.modeAutoHelp")}</Body>
      </Card>
      <Card>
        <H2>{t("whatsapp.voice")}</H2>
        <Segmented
          value={s.voiceReply}
          onChange={(v) => save.mutate({ voiceReply: v })}
          options={[
            { value: "never", label: t("whatsapp.voiceNever") },
            { value: "when_voice", label: t("whatsapp.voiceWhen") },
            { value: "always", label: t("whatsapp.voiceAlways") },
          ]}
        />
        <Field label={t("whatsapp.voiceId")} help={t("whatsapp.voiceIdHelp")}>
          <Row>
            <Input value={voiceId} onChangeText={setVoiceId} style={{ flex: 1 }} />
            <Button title="OK" variant="secondary" onPress={() => save.mutate({ voiceId: voiceId.trim() || null })} />
          </Row>
        </Field>
        <Checkbox label={t("whatsapp.voiceClone")} checked={s.voiceCloneConsent} onChange={(v) => save.mutate({ voiceCloneConsent: v })} />
        <Body muted>{t("whatsapp.voiceCloneHelp")}</Body>
      </Card>
      <Card>
        <H2>{t("whatsapp.ownerPhone")}</H2>
        <Body muted>{t("whatsapp.ownerPhoneHelp")}</Body>
        <Row>
          <Input testID="wa-owner-phone" value={owner} onChangeText={setOwner} keyboardType="phone-pad" style={{ flex: 1 }} />
          <Button title="OK" variant="secondary" onPress={() => save.mutate({ ownerPhone: owner.trim() || null })} />
        </Row>
      </Card>
      <Card>
        <H2>{t("whatsapp.privacy")}</H2>
        <Field label={t("whatsapp.retention")} help={t("whatsapp.retentionHelp")}>
          <Row>
            <Input value={retention} onChangeText={setRetention} keyboardType="number-pad" style={{ flex: 1 }} />
            <Button title="OK" variant="secondary" onPress={() => save.mutate({ historyRetentionDays: Math.max(0, Math.min(90, Number(retention) || 0)) })} />
          </Row>
        </Field>
      </Card>
      <Card>
        <H2>{t("whatsapp.templates")}</H2>
        <Body muted>{t("whatsapp.templatesHelp")}</Body>
        {templates.data?.map((tp) => (
          <Body key={tp.name}>
            <Body style={{ fontWeight: "700" }}>{tp.name}</Body> · {tp.body}
          </Body>
        ))}
      </Card>
      {save.error ? <ErrorView error={save.error} /> : null}
      <Button title={t("whatsapp.disconnect")} variant="danger" onPress={() => disconnect.mutate()} loading={disconnect.isPending} />
    </>
  );
}
