import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Stack, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { Badge, Body, Button, Card, ErrorView, Input, Loading, Row, Screen } from "../../components/ui";
import { Bubble } from "../../components/whatsapp/Bubble";
import { useApi } from "../../lib/auth";

/** One WhatsApp conversation: drafts to validate or correct (learning mode), the coach's own replies. */
export default function WaConversationScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t } = useTranslation();
  const api = useApi();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["wa-conversation", id], queryFn: () => api.waConversation(id!), refetchInterval: 10_000 });
  const [text, setText] = useState("");
  const [edit, setEdit] = useState<Record<string, string>>({});
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["wa-conversation", id] });
    qc.invalidateQueries({ queryKey: ["wa-conversations"] });
    qc.invalidateQueries({ queryKey: ["whatsapp"] });
  };
  const approve = useMutation({ mutationFn: (m: { id: string; text?: string }) => api.waApprove(m.id, m.text), onSuccess: refresh });
  const reject = useMutation({ mutationFn: api.waReject, onSuccess: refresh });
  const send = useMutation({ mutationFn: () => api.waSend(id!, text), onSuccess: () => { setText(""); refresh(); } });
  const resolve = useMutation({ mutationFn: () => api.waResolve(id!), onSuccess: refresh });

  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorView error={q.error} onRetry={q.refetch} />;
  const c = q.data;
  const err = approve.error ?? reject.error ?? send.error;
  return (
    <Screen testID="wa-conversation">
      <Stack.Screen options={{ title: c.name }} />
      {c.escalated ? (
        <Card>
          <Badge label={t("whatsapp.escalated")} tone="danger" />
          <Body>{t("whatsapp.escalatedHelp", { reason: c.escalated.reason })}</Body>
          <Button title={t("whatsapp.resolve")} variant="secondary" onPress={() => resolve.mutate()} />
        </Card>
      ) : null}
      <View style={{ gap: 8 }}>
        {c.messages.map((m) => (
          <View key={m.id} style={{ gap: 6 }}>
            <Bubble m={m} />
            {m.status === "draft" ? (
              <Card testID="wa-draft">
                <Input multiline value={edit[m.id] ?? m.text} onChangeText={(v) => setEdit({ ...edit, [m.id]: v })} style={{ minHeight: 70 }} />
                <Row style={{ flexWrap: "wrap" }}>
                  <Button testID="wa-approve" title={edit[m.id] !== undefined && edit[m.id] !== m.text ? t("whatsapp.sendCorrected") : t("whatsapp.approve")} onPress={() => approve.mutate({ id: m.id, text: edit[m.id] })} loading={approve.isPending} />
                  <Button title={t("whatsapp.reject")} variant="ghost" onPress={() => reject.mutate(m.id)} />
                </Row>
              </Card>
            ) : null}
          </View>
        ))}
      </View>
      {c.windowOpen ? (
        <Row>
          <Input testID="wa-reply" value={text} onChangeText={setText} placeholder={t("whatsapp.replyPlaceholder")} style={{ flex: 1 }} />
          <Button title={t("whatsapp.send")} onPress={() => send.mutate()} disabled={!text.trim()} loading={send.isPending} />
        </Row>
      ) : (
        <Body muted>{t("whatsapp.windowClosed")}</Body>
      )}
      {err ? <ErrorView error={err} /> : null}
    </Screen>
  );
}
