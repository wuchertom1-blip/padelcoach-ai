import { useMutation, useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Body, Button, Card, ErrorView, Field, H2, Input, Screen } from "../components/ui";
import { useApi, useAuth } from "../lib/auth";

const slugify = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);

export default function Onboarding() {
  const { t } = useTranslation();
  const api = useApi();
  const { signOut } = useAuth();
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const create = useMutation({
    mutationFn: () => api.createCoach({ displayName: name.trim(), slug: slug || slugify(name) }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["me"] });
      router.replace("/getting-started" as never);
    },
  });
  return (
    <Screen testID="onboarding-screen">
      <Card testID="role-student" onPress={() => router.push("/student" as never)}>
        <H2>{t("role.student")}</H2>
        <Body muted>{t("role.studentHelp")}</Body>
      </Card>
      <H2>{t("role.coach")}</H2>
      <Body muted>{t("role.coachHelp")}</Body>
      <Field label={t("onboarding.displayName")}>
        <Input value={name} onChangeText={setName} placeholder={t("onboarding.displayNamePlaceholder")} />
      </Field>
      <Field label={t("onboarding.slug")} help={t("onboarding.slugHelp", { slug: slug || slugify(name) || "coach-max" })}>
        <Input value={slug} onChangeText={(v) => setSlug(slugify(v))} autoCapitalize="none" placeholder={slugify(name) || "coach-max"} />
      </Field>
      {create.error ? <ErrorView error={create.error} /> : null}
      <Button title={t("onboarding.submit")} onPress={() => create.mutate()} loading={create.isPending} disabled={!name.trim()} />
      <Body muted> </Body>
      <Button title={t("auth.logout")} variant="ghost" onPress={signOut} />
    </Screen>
  );
}
