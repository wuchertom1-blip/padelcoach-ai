import type { WaMessageDto } from "@padelcoach/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { useApi } from "../../lib/auth";
import { Badge, Body, Button, Card, Checkbox, Chip, Empty, ErrorView, Field, H2, Input, Loading, Row } from "../ui";
import { Bubble } from "./Bubble";

export function ConversationsTab({ sandbox }: { sandbox: boolean }) {
  const { t } = useTranslation();
  const api = useApi();
  const q = useQuery({ queryKey: ["wa-conversations"], queryFn: api.waConversations, refetchInterval: 15_000 });
  return (
    <>
      {sandbox ? <Simulator /> : null}
      {q.isLoading ? <Loading /> : null}
      {q.error ? <ErrorView error={q.error} onRetry={q.refetch} /> : null}
      {q.data && q.data.length === 0 ? <Empty text={t("whatsapp.noConversation")} /> : null}
      {q.data?.map((c) => (
        <Card key={c.id} testID={`wa-conv-${c.waId}`} onPress={() => router.push(`/whatsapp/${c.id}` as never)}>
          <Row style={{ justifyContent: "space-between" }}>
            <Body style={{ fontWeight: "700" }}>{c.name}</Body>
            <Row>
              {c.escalated ? <Badge label={t("whatsapp.escalated")} tone="danger" /> : null}
              {c.drafts ? <Badge label={t("whatsapp.drafts", { count: c.drafts })} tone="warning" /> : null}
              {c.unread ? <Badge label={String(c.unread)} tone="success" /> : null}
            </Row>
          </Row>
          <Body muted>{c.lastText.slice(0, 120) || "…"}</Body>
        </Card>
      ))}
    </>
  );
}

const EXAMPLES = ["Salut ! Il te reste quoi demain ?", "J'ai cours quand ?", "Je dois annuler mon cours", "Il y a un parking ?", "Je voudrais un tarif spécial"];

/** Sandbox: write as a student (or as the coach, from his own number) and see what the assistant does. */
function Simulator() {
  const { t } = useTranslation();
  const api = useApi();
  const qc = useQueryClient();
  const [from, setFrom] = useState("+33612345678");
  const [name, setName] = useState("Léa");
  const [text, setText] = useState("");
  const [voice, setVoice] = useState(false);
  const [messages, setMessages] = useState<WaMessageDto[]>([]);
  const send = useMutation({
    mutationFn: (input: { text: string; replyId?: string }) => api.waSandbox({ from, name, voice, ...input, replyTitle: input.text }),
    onSuccess: (r) => {
      setMessages(r.messages);
      setText("");
      qc.invalidateQueries({ queryKey: ["wa-conversations"] });
      qc.invalidateQueries({ queryKey: ["whatsapp"] });
    },
  });
  return (
    <Card testID="wa-simulator">
      <H2>{t("whatsapp.simulator")}</H2>
      <Body muted>{t("whatsapp.simulatorHelp")}</Body>
      <Row>
        <View style={{ flex: 1 }}>
          <Field label={t("whatsapp.simPhone")}>
            <Input value={from} onChangeText={setFrom} keyboardType="phone-pad" />
          </Field>
        </View>
        <View style={{ flex: 1 }}>
          <Field label={t("whatsapp.simName")}>
            <Input value={name} onChangeText={setName} />
          </Field>
        </View>
      </Row>
      <Row style={{ flexWrap: "wrap" }}>
        {EXAMPLES.map((e) => (
          <Chip key={e} label={e} onPress={() => setText(e)} />
        ))}
      </Row>
      <Input testID="wa-sim-text" value={text} onChangeText={setText} placeholder={t("whatsapp.simPlaceholder")} />
      <Checkbox label={t("whatsapp.simVoice")} checked={voice} onChange={setVoice} />
      <Button testID="wa-sim-send" title={t("whatsapp.simSend")} onPress={() => send.mutate({ text })} disabled={!text.trim()} loading={send.isPending} />
      {send.error ? <ErrorView error={send.error} /> : null}
      <View testID="wa-sim-thread" style={{ gap: 6 }}>
        {messages.map((m) => (
          <Bubble key={m.id} m={m} onPick={(row) => send.mutate({ text: row.title, replyId: row.id })} />
        ))}
      </View>
    </Card>
  );
}
