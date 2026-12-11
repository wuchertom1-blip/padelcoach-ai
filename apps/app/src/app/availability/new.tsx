import { expandAvailability, type IsoWeekday } from "@padelcoach/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { router, useLocalSearchParams } from "expo-router";
import { DateTime } from "luxon";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Body, Button, Chip, ErrorView, Field, Input, Loading, Row, Screen, Segmented } from "../../components/ui";
import { useApi } from "../../lib/auth";
import { DEFAULT_ZONE } from "../../lib/dates";

type Repeat = "once" | "weekly" | "biweekly";
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export default function NewAvailability() {
  const { t } = useTranslation();
  const api = useApi();
  const qc = useQueryClient();
  const params = useLocalSearchParams<{ date?: string; start?: string; end?: string; centerId?: string }>();
  const centers = useQuery({ queryKey: ["centers"], queryFn: api.listCenters });
  const sessionTypes = useQuery({ queryKey: ["session-types"], queryFn: api.listSessionTypes });

  const date = params.date && DATE.test(params.date) ? DateTime.fromISO(params.date) : DateTime.now();
  const [centerId, setCenterId] = useState<string | null>(params.centerId || null);
  const [weekdays, setWeekdays] = useState<IsoWeekday[]>([date.weekday as IsoWeekday]);
  const [start, setStart] = useState(params.start && TIME.test(params.start) ? params.start : "18:00");
  const [end, setEnd] = useState(params.end && TIME.test(params.end) ? params.end : "21:00");
  const [repeat, setRepeat] = useState<Repeat>("weekly");
  const [until, setUntil] = useState(date.plus({ months: 3 }).toISODate()!);
  const [noEnd, setNoEnd] = useState(false);
  const [onlySessions, setOnlySessions] = useState<string[] | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const center = centers.data?.find((c) => c.id === (centerId ?? centers.data?.[0]?.id));
  const zone = center?.timezone ?? DEFAULT_ZONE;

  // Live preview of how many windows this creates (same engine as the server).
  const preview = useMemo(() => {
    if (!center || !TIME.test(start) || !TIME.test(end) || end <= start) return 0;
    if (repeat === "once") return 1;
    const last = noEnd ? date.plus({ months: 3 }) : DateTime.fromISO(until);
    if (!last.isValid) return 0;
    const map = expandAvailability({
      rules: [
        { id: "preview", centerId: center.id, weekdays, startTime: start, endTime: end, validFrom: date.toISODate()!, validUntil: last.toISODate()!, intervalWeeks: repeat === "biweekly" ? 2 : 1, sessionTypeIds: null },
      ],
      exceptions: [],
      centers: [{ id: center.id, timezone: zone }],
      from: date.startOf("day").toUTC().toISO()!,
      to: last.plus({ days: 1 }).toUTC().toISO()!,
    });
    return map.get(center.id)?.length ?? 0;
  }, [center, start, end, repeat, until, noEnd, weekdays, date, zone]);

  const save = useMutation({
    mutationFn: async () => {
      if (!center) throw new Error(t("agenda.noCenter"));
      if (!TIME.test(start) || !TIME.test(end) || end <= start) throw new Error("Horaires invalides (HH:mm, fin après début)");
      if (repeat === "once") {
        const day = date.setZone(zone, { keepLocalTime: true });
        const [sh, sm] = start.split(":").map(Number);
        const [eh, em] = end.split(":").map(Number);
        return api.createException({
          kind: "extra",
          centerId: center.id,
          startsAt: day.set({ hour: sh, minute: sm, second: 0, millisecond: 0 }).toISO()!,
          endsAt: day.set({ hour: eh, minute: em, second: 0, millisecond: 0 }).toISO()!,
        });
      }
      if (weekdays.length === 0) throw new Error("Choisis au moins un jour");
      if (!noEnd && !DATE.test(until)) throw new Error("Date de fin invalide (AAAA-MM-JJ)");
      return api.createRule({
        centerId: center.id,
        weekdays,
        startTime: start,
        endTime: end,
        validFrom: date.toISODate()!,
        validUntil: noEnd ? null : until,
        intervalWeeks: repeat === "biweekly" ? 2 : 1,
        sessionTypeIds: onlySessions,
      });
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["agenda"] });
      await qc.invalidateQueries({ queryKey: ["rules"] });
      router.back();
    },
    onError: (e) => setFormError(e instanceof Error ? e.message : String(e)),
  });

  if (centers.isLoading || sessionTypes.isLoading) return <Loading />;
  const weekdayLabels = t("availability.weekdaysShort", { returnObjects: true }) as string[];
  const toggleDay = (d: IsoWeekday) => setWeekdays((w) => (w.includes(d) ? w.filter((x) => x !== d) : [...w, d].sort() as IsoWeekday[]));

  return (
    <Screen testID="availability-form">
      {centers.error ? <ErrorView error={centers.error} /> : null}
      <Field label={t("availability.center")}>
        <Row>
          {centers.data?.map((c) => (
            <Chip key={c.id} testID={`center-${c.name}`} label={c.name} color={c.color} selected={c.id === center?.id} onPress={() => setCenterId(c.id)} />
          ))}
        </Row>
      </Field>

      <Field label={t("availability.repeat")}>
        <Segmented
          value={repeat}
          onChange={setRepeat}
          options={[
            { value: "once", label: t("availability.once") },
            { value: "weekly", label: t("availability.weekly") },
            { value: "biweekly", label: t("availability.biweekly") },
          ]}
        />
      </Field>

      {repeat !== "once" ? (
        <Field label={t("availability.days")}>
          <Row>
            {([1, 2, 3, 4, 5, 6, 7] as IsoWeekday[]).map((d) => (
              <Chip key={d} testID={`weekday-${d}`} label={weekdayLabels[d - 1] ?? String(d)} selected={weekdays.includes(d)} onPress={() => toggleDay(d)} />
            ))}
          </Row>
        </Field>
      ) : (
        <Body muted>{date.setLocale("fr").toFormat("cccc d LLLL")}</Body>
      )}

      <Row style={{ alignItems: "flex-start" }}>
        <Field label={t("availability.from")}>
          <Input testID="start-time" value={start} onChangeText={setStart} placeholder="18:00" maxLength={5} style={{ width: 110 }} inputMode="numeric" />
        </Field>
        <Field label={t("availability.to")}>
          <Input testID="end-time" value={end} onChangeText={setEnd} placeholder="21:00" maxLength={5} style={{ width: 110 }} inputMode="numeric" />
        </Field>
        {repeat !== "once" ? (
          <Field label={t("availability.until")}>
            <Row>
              {!noEnd ? <Input testID="until-date" value={until} onChangeText={setUntil} placeholder="2027-03-31" maxLength={10} style={{ width: 140 }} /> : null}
              <Chip label={t("availability.noEnd")} selected={noEnd} onPress={() => setNoEnd(!noEnd)} />
            </Row>
          </Field>
        ) : null}
      </Row>

      {repeat !== "once" && sessionTypes.data?.length ? (
        <Field label={t("availability.sessionTypes")}>
          <Row>
            <Chip label={t("availability.allSessionTypes")} selected={onlySessions === null} onPress={() => setOnlySessions(null)} />
            {sessionTypes.data.map((s) => (
              <Chip
                key={s.id}
                label={s.name}
                selected={onlySessions?.includes(s.id) ?? false}
                onPress={() => setOnlySessions((cur) => (cur?.includes(s.id) ? cur.filter((x) => x !== s.id) || null : [...(cur ?? []), s.id]))}
              />
            ))}
          </Row>
        </Field>
      ) : null}

      <Body testID="availability-preview" style={{ fontWeight: "700" }}>
        → {t("availability.preview", { count: preview })}
      </Body>
      {formError ? <ErrorView error={new Error(formError)} /> : null}
      <Row>
        <Button title={t("common.cancel")} variant="secondary" onPress={() => router.back()} />
        <Button testID="save-availability" title={t("common.save")} onPress={() => { setFormError(null); save.mutate(); }} loading={save.isPending} />
      </Row>
    </Screen>
  );
}
