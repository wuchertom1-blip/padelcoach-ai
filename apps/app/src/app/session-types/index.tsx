import { formatEuros } from "@padelcoach/core";
import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { useTranslation } from "react-i18next";
import { Body, Button, Card, Empty, ErrorView, Loading, Screen } from "../../components/ui";
import { useApi } from "../../lib/auth";

export default function SessionTypesScreen() {
  const { t } = useTranslation();
  const api = useApi();
  const q = useQuery({ queryKey: ["session-types"], queryFn: api.listSessionTypes });
  const centers = useQuery({ queryKey: ["centers"], queryFn: api.listCenters });
  if (q.isLoading) return <Loading />;
  const centerName = (id: string) => centers.data?.find((c) => c.id === id)?.name ?? "";
  return (
    <Screen testID="session-types-screen">
      <Button testID="new-session-type" title={t("sessionTypes.new")} onPress={() => router.push({ pathname: "/session-types/[id]", params: { id: "new" } })} />
      {q.error ? <ErrorView error={q.error} onRetry={q.refetch} /> : null}
      {q.data?.length === 0 ? <Empty text={t("sessionTypes.empty")} /> : null}
      {q.data?.map((s) => (
        <Card key={s.id} onPress={() => router.push({ pathname: "/session-types/[id]", params: { id: s.id } })}>
          <Body style={{ fontWeight: "700" }}>{s.name}</Body>
          <Body muted>
            {s.durationMinutes} min · {s.minStudents === s.maxStudents ? s.maxStudents : `${s.minStudents}–${s.maxStudents}`} élève(s)
          </Body>
          <Body muted>{s.prices.map((p) => `${centerName(p.centerId)} ${formatEuros(p.priceCents)}`).join(" · ")}</Body>
        </Card>
      ))}
    </Screen>
  );
}
