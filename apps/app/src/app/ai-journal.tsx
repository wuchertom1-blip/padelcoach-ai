import type { AiJournalEntry } from "@padelcoach/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { DateTime } from "luxon";
import { useTranslation } from "react-i18next";
import { Badge, Body, Button, Card, Empty, ErrorView, Loading, Row, Screen } from "../components/ui";
import { useApi } from "../lib/auth";
import { DEFAULT_ZONE } from "../lib/dates";

/** Audit journal of the assistant: every proposal and action, who validated it, undo when possible. */
export default function AiJournalScreen() {
  const { t } = useTranslation();
  const api = useApi();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["ai-journal"], queryFn: api.aiJournal });
  const undo = useMutation({
    mutationFn: (id: string) => api.undoAiAction(id),
    onSuccess: () => qc.invalidateQueries(),
  });
  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorView error={q.error} onRetry={q.refetch} />;
  const tone = { proposed: "warning", executed: "success", cancelled: "muted", failed: "danger", undone: "muted" } as const;
  return (
    <Screen testID="ai-journal">
      <Body muted>{t("journal.help")}</Body>
      {q.data.length === 0 ? <Empty text={t("journal.empty")} /> : null}
      {q.data.map((a: AiJournalEntry) => (
        <Card key={a.actionId} testID="journal-entry">
          <Row style={{ justifyContent: "space-between" }}>
            <Body muted>
              {DateTime.fromISO(a.createdAt, { zone: DEFAULT_ZONE }).setLocale("fr").toFormat("d LLL HH'h'mm")} · {t(`chat.agents.${a.agent}`)}
            </Body>
            <Badge label={t(`chat.action.${a.status}`)} tone={tone[a.status]} />
          </Row>
          <Body style={{ fontWeight: "600" }}>{a.summary}</Body>
          {a.autoExecuted ? <Body muted>{t("journal.auto")}</Body> : a.decidedByName ? <Body muted>{t("journal.by", { name: a.decidedByName })}</Body> : null}
          {a.error ? <Body muted>{a.error}</Body> : null}
          {a.undoable ? (
            <Button title={t("chat.action.undo")} variant="secondary" onPress={() => undo.mutate(a.actionId)} loading={undo.isPending && undo.variables === a.actionId} />
          ) : null}
        </Card>
      ))}
      {undo.error ? <ErrorView error={undo.error} /> : null}
    </Screen>
  );
}
