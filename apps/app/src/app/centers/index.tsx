import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { Body, Button, Card, Empty, ErrorView, H2, Input, Loading, Row, Screen } from "../../components/ui";
import { useApi } from "../../lib/auth";

export default function CentersScreen() {
  const { t } = useTranslation();
  const api = useApi();
  const qc = useQueryClient();
  const centers = useQuery({ queryKey: ["centers"], queryFn: api.listCenters });
  const travel = useQuery({ queryKey: ["travel"], queryFn: api.listTravelTimes });
  const [minutes, setMinutes] = useState<Record<string, string>>({});

  const pairs: [string, string][] = [];
  const list = centers.data ?? [];
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) pairs.push([list[i]!.id, list[j]!.id]);
  const key = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

  useEffect(() => {
    if (travel.data) setMinutes(Object.fromEntries(travel.data.map((x) => [key(x.centerAId, x.centerBId), String(x.minutes)])));
  }, [travel.data]);

  const saveTravel = useMutation({
    mutationFn: () =>
      api.setTravelTimes(
        Object.entries(minutes)
          .filter(([, v]) => /^\d+$/.test(v))
          .map(([k, v]) => {
            const [a, b] = k.split("|") as [string, string];
            return { centerAId: a, centerBId: b, minutes: Number(v) };
          }),
      ),
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: ["travel"] }), qc.invalidateQueries({ queryKey: ["agenda"] })]),
  });

  if (centers.isLoading) return <Loading />;
  const name = (id: string) => list.find((c) => c.id === id)?.name ?? "";
  return (
    <Screen testID="centers-screen">
      <Button testID="new-center" title={t("centers.new")} onPress={() => router.push({ pathname: "/centers/[id]", params: { id: "new" } })} />
      {centers.error ? <ErrorView error={centers.error} onRetry={centers.refetch} /> : null}
      {list.length === 0 ? <Empty text={t("centers.empty")} /> : null}
      {list.map((c) => (
        <Card key={c.id} testID={`center-card-${c.name}`} onPress={() => router.push({ pathname: "/centers/[id]", params: { id: c.id } })}>
          <Row>
            <View style={{ width: 14, height: 14, borderRadius: 7, backgroundColor: c.color }} />
            <Body style={{ fontWeight: "700" }}>{c.name}</Body>
          </Row>
          <Body muted>
            {c.courtCount} terrain(s) · {t(`centers.paymentRule.${c.paymentRule}`)} · {t(`centers.bookingPlatform.${c.bookingPlatform}`)}
          </Body>
          {c.address ? <Body muted>{c.address}</Body> : null}
        </Card>
      ))}
      {pairs.length > 0 ? (
        <Card>
          <H2>{t("centers.travel")}</H2>
          <Body muted>{t("centers.travelHelp")}</Body>
          {pairs.map(([a, b]) => (
            <Row key={key(a, b)}>
              <Body style={{ flex: 1 }}>
                {name(a)} ↔ {name(b)}
              </Body>
              <Input
                value={minutes[key(a, b)] ?? ""}
                placeholder="30"
                inputMode="numeric"
                onChangeText={(v) => setMinutes((m) => ({ ...m, [key(a, b)]: v.replace(/\D/g, "") }))}
                style={{ width: 80 }}
              />
              <Body muted>min</Body>
            </Row>
          ))}
          <Button title={t("common.save")} onPress={() => saveTravel.mutate()} loading={saveTravel.isPending} />
        </Card>
      ) : null}
    </Screen>
  );
}
