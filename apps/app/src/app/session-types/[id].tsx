import { parseEuros } from "@padelcoach/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { confirm } from "../../components/confirm";
import { Body, Button, ErrorView, Field, Input, Loading, Row, Screen } from "../../components/ui";
import { useApi } from "../../lib/auth";

export default function SessionTypeForm() {
  const { t } = useTranslation();
  const api = useApi();
  const qc = useQueryClient();
  const { id } = useLocalSearchParams<{ id: string }>();
  const isNew = id === "new";
  const types = useQuery({ queryKey: ["session-types"], queryFn: api.listSessionTypes });
  const centers = useQuery({ queryKey: ["centers"], queryFn: api.listCenters });

  const [name, setName] = useState("");
  const [duration, setDuration] = useState("60");
  const [min, setMin] = useState("1");
  const [max, setMax] = useState("1");
  const [level, setLevel] = useState("");
  const [description, setDescription] = useState("");
  const [prices, setPrices] = useState<Record<string, string>>({});

  useEffect(() => {
    const s = types.data?.find((x) => x.id === id);
    if (!s) return;
    setName(s.name);
    setDuration(String(s.durationMinutes));
    setMin(String(s.minStudents));
    setMax(String(s.maxStudents));
    setLevel(s.level ?? "");
    setDescription(s.description);
    setPrices(Object.fromEntries(s.prices.map((p) => [p.centerId, String(p.priceCents / 100).replace(".", ",")])));
  }, [types.data, id]);

  const done = async () => {
    await Promise.all(["session-types", "agenda"].map((k) => qc.invalidateQueries({ queryKey: [k] })));
    router.back();
  };
  const save = useMutation({
    mutationFn: () => {
      const priceList = Object.entries(prices)
        .filter(([, v]) => v.trim() !== "")
        .map(([centerId, v]) => {
          const cents = parseEuros(v);
          if (cents === null) throw new Error(`Prix invalide : ${v}`);
          return { centerId, priceCents: cents };
        });
      const input = {
        name: name.trim(),
        durationMinutes: Number(duration),
        minStudents: Number(min),
        maxStudents: Number(max),
        level: level.trim() || null,
        description,
        prices: priceList,
      };
      if (!input.name) throw new Error("Le nom est obligatoire");
      return isNew ? api.createSessionType(input) : api.updateSessionType(id, input);
    },
    onSuccess: done,
  });
  const archive = useMutation({ mutationFn: () => api.archiveSessionType(id), onSuccess: done });

  if (types.isLoading || centers.isLoading) return <Loading />;
  const digits = (set: (v: string) => void) => (v: string) => set(v.replace(/\D/g, ""));
  return (
    <Screen testID="session-type-form">
      <Field label={t("sessionTypes.name")}>
        <Input testID="session-name" value={name} onChangeText={setName} placeholder={t("sessionTypes.namePlaceholder")} />
      </Field>
      <Row>
        <Field label={t("sessionTypes.duration")}>
          <Input testID="session-duration" value={duration} onChangeText={digits(setDuration)} inputMode="numeric" style={{ width: 100 }} />
        </Field>
        <Field label={t("sessionTypes.students")}>
          <Row>
            <Input value={min} onChangeText={digits(setMin)} inputMode="numeric" style={{ width: 64 }} />
            <Body muted>–</Body>
            <Input value={max} onChangeText={digits(setMax)} inputMode="numeric" style={{ width: 64 }} />
          </Row>
        </Field>
      </Row>
      <Field label={t("sessionTypes.level")}>
        <Input value={level} onChangeText={setLevel} placeholder="2 à 4" />
      </Field>
      <Field label={t("sessionTypes.description")}>
        <Input value={description} onChangeText={setDescription} multiline style={{ minHeight: 80, paddingTop: 12 }} />
      </Field>
      <Field label={t("sessionTypes.prices")} help={t("sessionTypes.priceHelp")}>
        {centers.data?.map((c) => (
          <Row key={c.id}>
            <Body style={{ flex: 1 }}>{c.name}</Body>
            <Input
              testID={`price-${c.name}`}
              value={prices[c.id] ?? ""}
              onChangeText={(v) => setPrices((p) => ({ ...p, [c.id]: v }))}
              placeholder="45"
              inputMode="decimal"
              style={{ width: 100 }}
            />
            <Body muted>€</Body>
          </Row>
        ))}
      </Field>
      {save.error ? <ErrorView error={save.error} /> : null}
      <Button testID="save-session-type" title={t("common.save")} onPress={() => save.mutate()} loading={save.isPending} />
      {!isNew ? (
        <Button
          title={t("sessionTypes.archive")}
          variant="danger"
          onPress={async () => {
            if (await confirm(`${t("sessionTypes.archive")} ?`)) archive.mutate();
          }}
        />
      ) : null}
    </Screen>
  );
}
