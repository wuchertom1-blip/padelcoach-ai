import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { DateTime } from "luxon";
import { useTranslation } from "react-i18next";
import { Linking } from "react-native";
import { useApi } from "../../lib/auth";
import { Badge, Body, Button, Card, H2, Row } from "../ui";

/** Courts to book for upcoming lessons: open Playtomic on the club, then mark the court as booked. */
export function CourtTasks({ zone }: { zone: string }) {
  const { t } = useTranslation();
  const api = useApi();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["court-tasks"], queryFn: api.courtTasks });
  const booked = useMutation({
    mutationFn: (id: string) => api.setCourt(id, { status: "booked" }),
    onSuccess: () => Promise.all(["court-tasks", "dashboard", "agenda"].map((k) => qc.invalidateQueries({ queryKey: [k] }))),
  });
  const items = q.data ?? [];
  return (
    <Card testID="court-tasks">
      <H2>{t("dashboard.courts")}</H2>
      {items.length === 0 ? <Body muted>{t("dashboard.courtsEmpty")}</Body> : null}
      {items.map((l) => (
        <Card key={l.id} testID="court-task">
          <Row style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
            <Body>
              {DateTime.fromISO(l.startsAt).setZone(zone).setLocale("fr").toFormat("ccc d LLL · HH:mm")} · {l.centerName}
            </Body>
            <Badge label={t(`courts.status.${l.courtStatus}`)} tone={l.courtStatus === "requested" ? "muted" : "warning"} />
          </Row>
          <Row style={{ flexWrap: "wrap" }}>
            {l.courtMode === "playtomic_assist" || l.courtMode === "api" ? (
              <Button title={t("courts.openPlaytomic")} variant="secondary" onPress={() => Linking.openURL(l.playtomicUrl)} />
            ) : null}
            <Button testID="court-booked" title={t("courts.markBooked")} variant="secondary" onPress={() => booked.mutate(l.id)} loading={booked.isPending && booked.variables === l.id} />
            <Button title={t("courts.openLesson")} variant="ghost" onPress={() => router.push(`/lesson/${l.id}` as never)} />
          </Row>
        </Card>
      ))}
    </Card>
  );
}
