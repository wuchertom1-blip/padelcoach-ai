import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { DateTime } from "luxon";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { confirm } from "../../components/confirm";
import { Body, Button, Card, Chip, Empty, ErrorView, Field, H2, Input, Loading, Row, Screen } from "../../components/ui";
import { useApi } from "../../lib/auth";
import { DEFAULT_ZONE } from "../../lib/dates";

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export default function AvailabilityList() {
  const { t } = useTranslation();
  const api = useApi();
  const qc = useQueryClient();
  const rules = useQuery({ queryKey: ["rules"], queryFn: api.listRules });
  const exceptions = useQuery({ queryKey: ["exceptions"], queryFn: api.listExceptions });
  const centers = useQuery({ queryKey: ["centers"], queryFn: api.listCenters });
  const centerById = new Map(centers.data?.map((c) => [c.id, c]));
  const days = t("availability.weekdaysLong", { returnObjects: true }) as string[];

  const refresh = async () => {
    await Promise.all(["rules", "exceptions", "agenda"].map((k) => qc.invalidateQueries({ queryKey: [k] })));
  };
  const delRule = useMutation({ mutationFn: api.deleteRule, onSuccess: refresh });
  const delEx = useMutation({ mutationFn: api.deleteException, onSuccess: refresh });

  const [from, setFrom] = useState(DateTime.now().plus({ weeks: 1 }).toISODate()!);
  const [to, setTo] = useState(DateTime.now().plus({ weeks: 2 }).toISODate()!);
  const [reason, setReason] = useState("");
  const [absenceCenter, setAbsenceCenter] = useState<string | null>(null);
  const addAbsence = useMutation({
    mutationFn: () => {
      if (!DATE.test(from) || !DATE.test(to) || to < from) throw new Error("Dates invalides (AAAA-MM-JJ)");
      const zone = (absenceCenter && centerById.get(absenceCenter)?.timezone) || DEFAULT_ZONE;
      return api.createException({
        kind: "closed",
        centerId: absenceCenter,
        startsAt: DateTime.fromISO(from, { zone }).startOf("day").toISO()!,
        endsAt: DateTime.fromISO(to, { zone }).plus({ days: 1 }).startOf("day").toISO()!,
        reason,
      });
    },
    onSuccess: async () => {
      setReason("");
      await refresh();
    },
  });

  if (rules.isLoading || exceptions.isLoading) return <Loading />;
  return (
    <Screen testID="availability-list">
      <Row style={{ justifyContent: "space-between" }}>
        <H2>{t("availability.rules")}</H2>
        <Button title={t("common.add")} onPress={() => router.push("/availability/new")} />
      </Row>
      {rules.error ? <ErrorView error={rules.error} onRetry={rules.refetch} /> : null}
      {rules.data?.length === 0 ? <Empty text={t("availability.noRules")} /> : null}
      {rules.data?.map((r) => {
        const center = centerById.get(r.centerId);
        return (
          <Card key={r.id}>
            <Row>
              <Body style={{ fontWeight: "700", color: center?.color }}>{center?.name ?? "?"}</Body>
              <Body>
                {r.weekdays.map((d) => days[d - 1]).join(", ")} · {r.startTime} – {r.endTime}
              </Body>
            </Row>
            <Body muted>
              {r.intervalWeeks === 1 ? t("availability.everyWeek") : t("availability.everyNWeeks", { n: r.intervalWeeks })}
              {r.validUntil ? ` · ${t("availability.untilDate", { date: DateTime.fromISO(r.validUntil).setLocale("fr").toFormat("d LLL yyyy") })}` : ""}
            </Body>
            <Button
              title={t("common.delete")}
              variant="danger"
              onPress={async () => {
                if (await confirm(`${t("common.delete")} ?`)) delRule.mutate(r.id);
              }}
            />
          </Card>
        );
      })}

      <H2>{t("availability.exceptions")}</H2>
      {exceptions.data?.map((e) => (
        <Card key={e.id}>
          <Body style={{ fontWeight: "700" }}>
            {e.kind === "closed" ? "⛔" : "➕"} {e.reason || (e.kind === "closed" ? "Absence" : "Dispo ponctuelle")}
          </Body>
          <Body muted>
            {DateTime.fromISO(e.startsAt).setLocale("fr").toFormat("d LLL HH:mm")} → {DateTime.fromISO(e.endsAt).setLocale("fr").toFormat("d LLL HH:mm")} ·{" "}
            {e.centerId ? centerById.get(e.centerId)?.name : t("availability.allCenters")}
          </Body>
          <Button title={t("common.delete")} variant="danger" onPress={() => delEx.mutate(e.id)} />
        </Card>
      ))}
      <Card>
        <Body style={{ fontWeight: "700" }}>{t("availability.addAbsence")}</Body>
        <Row>
          <Field label={t("availability.from")}>
            <Input value={from} onChangeText={setFrom} style={{ width: 140 }} maxLength={10} />
          </Field>
          <Field label={t("availability.to")}>
            <Input value={to} onChangeText={setTo} style={{ width: 140 }} maxLength={10} />
          </Field>
        </Row>
        <Row>
          <Chip label={t("availability.allCenters")} selected={absenceCenter === null} onPress={() => setAbsenceCenter(null)} />
          {centers.data?.map((c) => (
            <Chip key={c.id} label={c.name} color={c.color} selected={absenceCenter === c.id} onPress={() => setAbsenceCenter(c.id)} />
          ))}
        </Row>
        <Input value={reason} onChangeText={setReason} placeholder={t("availability.absenceReason")} />
        {addAbsence.error ? <ErrorView error={addAbsence.error} /> : null}
        <Button title={t("common.add")} onPress={() => addAbsence.mutate()} loading={addAbsence.isPending} />
      </Card>
    </Screen>
  );
}
