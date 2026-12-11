import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Body, Button, ErrorView, Field, Input, Screen } from "../components/ui";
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
    onSuccess: () => qc.invalidateQueries({ queryKey: ["me"] }),
  });
  return (
    <Screen testID="onboarding-screen">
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
