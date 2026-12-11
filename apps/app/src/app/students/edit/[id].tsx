import type { StudentInputDto } from "@padelcoach/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Stack, router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { confirm } from "../../../components/confirm";
import { Body, Button, ErrorView, Field, Input, Loading, Row, Screen, Segmented } from "../../../components/ui";
import { useApi } from "../../../lib/auth";
import { space } from "../../../lib/theme";

type Hand = "right" | "left" | "";
type Side = "drive" | "backhand" | "both" | "";

/** Create (id = "new") or edit a student. */
export default function EditStudent() {
  const { t } = useTranslation();
  const api = useApi();
  const qc = useQueryClient();
  const { id } = useLocalSearchParams<{ id: string }>();
  const isNew = id === "new";
  const file = useQuery({ queryKey: ["student", id], queryFn: () => api.student(id), enabled: !isNew });
  const [f, setF] = useState({ firstName: "", lastName: "", email: "", phone: "", level: "", hand: "" as Hand, side: "" as Side, goals: "", privateNotes: "" });

  useEffect(() => {
    const s = file.data?.student;
    if (s) {
      setF({
        firstName: s.firstName,
        lastName: s.lastName,
        email: s.email ?? "",
        phone: s.phone ?? "",
        level: s.level === null ? "" : String(s.level),
        hand: s.dominantHand ?? "",
        side: s.side ?? "",
        goals: s.goals,
        privateNotes: s.privateNotes,
      });
    }
  }, [file.data]);

  const level = f.level.trim() === "" ? null : Math.round(Number(f.level.replace(",", ".")) * 2) / 2;
  const input: StudentInputDto = {
    firstName: f.firstName.trim(),
    lastName: f.lastName.trim(),
    email: f.email.trim() || null,
    phone: f.phone.trim() || null,
    level: level !== null && Number.isFinite(level) ? level : null,
    dominantHand: f.hand || null,
    side: f.side || null,
    goals: f.goals,
    privateNotes: f.privateNotes,
  };
  const refresh = () => Promise.all(["students", "student", "dashboard"].map((k) => qc.invalidateQueries({ queryKey: [k] })));
  const save = useMutation({
    mutationFn: async () => (isNew ? api.createStudent(input) : api.updateStudent(id, input)),
    onSuccess: async (res) => {
      await refresh();
      if (isNew) router.replace(`/students/${res.id}` as never);
      else router.back();
    },
  });
  const archive = useMutation({
    mutationFn: () => api.updateStudent(id, { archived: true }),
    onSuccess: async () => {
      await refresh();
      router.replace("/students" as never);
    },
  });

  if (!isNew && file.isLoading) return <Loading />;
  const locked = Boolean(file.data?.student.hasAccount);
  return (
    <Screen testID="student-form">
      <Stack.Screen options={{ title: isNew ? t("students.newTitle") : t("students.edit") }} />
      {locked ? <Body muted>{t("students.hasAccount")}</Body> : null}
      <Row style={{ alignItems: "flex-start" }}>
        <View style={{ flex: 1, minWidth: 140 }}>
          <Field label={t("students.firstName")}>
            <Input testID="student-first" value={f.firstName} editable={!locked} onChangeText={(v) => setF({ ...f, firstName: v })} />
          </Field>
        </View>
        <View style={{ flex: 1, minWidth: 140 }}>
          <Field label={t("students.lastName")}>
            <Input testID="student-last" value={f.lastName} editable={!locked} onChangeText={(v) => setF({ ...f, lastName: v })} />
          </Field>
        </View>
      </Row>
      <Field label={t("students.phone")}>
        <Input value={f.phone} editable={!locked} onChangeText={(v) => setF({ ...f, phone: v })} inputMode="tel" />
      </Field>
      <Field label={t("students.email")}>
        <Input value={f.email} editable={!locked} onChangeText={(v) => setF({ ...f, email: v })} inputMode="email" autoCapitalize="none" />
      </Field>
      <Field label={t("students.levelLabel")}>
        <Input testID="student-level" value={f.level} onChangeText={(v) => setF({ ...f, level: v.replace(/[^0-9.,]/g, "") })} inputMode="decimal" style={{ width: 100 }} />
      </Field>
      <Field label={t("students.hand")}>
        <Segmented<Hand>
          value={f.hand}
          onChange={(v) => setF({ ...f, hand: v })}
          options={[
            { value: "", label: "—" },
            { value: "right", label: t("students.handRight") },
            { value: "left", label: t("students.handLeft") },
          ]}
        />
      </Field>
      <Field label={t("students.side")}>
        <Segmented<Side>
          value={f.side}
          onChange={(v) => setF({ ...f, side: v })}
          options={[
            { value: "", label: "—" },
            { value: "drive", label: t("students.sideDrive") },
            { value: "backhand", label: t("students.sideBackhand") },
            { value: "both", label: t("students.sideBoth") },
          ]}
        />
      </Field>
      <Field label={t("students.goals")}>
        <Input value={f.goals} onChangeText={(v) => setF({ ...f, goals: v })} multiline style={{ minHeight: 72, paddingTop: space.sm }} />
      </Field>
      <Field label={t("students.privateNotes")}>
        <Input value={f.privateNotes} onChangeText={(v) => setF({ ...f, privateNotes: v })} multiline style={{ minHeight: 72, paddingTop: space.sm }} />
      </Field>
      {save.error ? <ErrorView error={save.error} /> : null}
      <Button testID="save-student" title={t("common.save")} onPress={() => save.mutate()} loading={save.isPending} disabled={!f.firstName.trim()} />
      {!isNew ? (
        <Button
          title={t("students.archive")}
          variant="ghost"
          onPress={async () => {
            if (await confirm(t("students.archiveConfirm", { name: f.firstName }))) archive.mutate();
          }}
        />
      ) : null}
    </Screen>
  );
}
