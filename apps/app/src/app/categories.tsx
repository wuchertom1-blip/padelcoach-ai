import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { confirm } from "../components/confirm";
import { Body, Button, Card, ErrorView, Input, Loading, Row, Screen } from "../components/ui";
import { useApi } from "../lib/auth";

/** The skill categories the coach rates after each lesson. */
export default function CategoriesScreen() {
  const { t } = useTranslation();
  const api = useApi();
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ["skill-categories"], queryFn: api.listCategories });
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const run = useMutation({
    mutationFn: (fn: () => Promise<unknown>) => fn(),
    onSuccess: () => Promise.all(["skill-categories", "student"].map((k) => qc.invalidateQueries({ queryKey: [k] }))),
  });
  if (list.isLoading) return <Loading />;
  const cats = list.data ?? [];
  const move = (i: number) => {
    const ids = cats.map((c) => c.id);
    [ids[i - 1], ids[i]] = [ids[i]!, ids[i - 1]!];
    run.mutate(() => api.reorderCategories(ids));
  };
  return (
    <Screen testID="categories-screen">
      <Body muted>{t("categories.help")}</Body>
      <Row style={{ flexWrap: "nowrap" }}>
        <Input testID="category-name" value={name} onChangeText={setName} placeholder={t("categories.placeholder")} style={{ flex: 1 }} maxLength={40} />
        <Button
          testID="category-add"
          title={t("categories.add")}
          disabled={!name.trim()}
          onPress={() => run.mutate(() => api.createCategory(name.trim()).then(() => setName("")))}
        />
      </Row>
      {run.error ? <ErrorView error={run.error} /> : null}
      {cats.map((c, i) => (
        <Card key={c.id} testID={`category-${c.name}`}>
          {editing?.id === c.id ? (
            <Row style={{ flexWrap: "nowrap" }}>
              <Input value={editing.name} onChangeText={(v) => setEditing({ id: c.id, name: v })} style={{ flex: 1 }} maxLength={40} />
              <Button title={t("common.save")} onPress={() => run.mutate(() => api.renameCategory(c.id, editing.name.trim()).then(() => setEditing(null)))} />
            </Row>
          ) : (
            <Row style={{ justifyContent: "space-between" }}>
              <Body style={{ fontWeight: "600" }}>{c.name}</Body>
              <Row>
                {i > 0 ? <Button title="↑" variant="ghost" onPress={() => move(i)} /> : null}
                <Button title={t("common.edit")} variant="ghost" onPress={() => setEditing({ id: c.id, name: c.name })} />
                <Button
                  title={t("categories.archive")}
                  variant="ghost"
                  onPress={async () => {
                    if (await confirm(`${t("categories.archive")} « ${c.name} » ?`)) run.mutate(() => api.archiveCategory(c.id));
                  }}
                />
              </Row>
            </Row>
          )}
        </Card>
      ))}
    </Screen>
  );
}
