import type { CenterInput } from "@padelcoach/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { confirm } from "../../components/confirm";
import { Button, ColorPicker, ErrorView, Field, Input, Loading, Row, Screen, Segmented } from "../../components/ui";
import { useApi } from "../../lib/auth";
import { CENTER_COLORS } from "../../lib/theme";

type Form = Omit<CenterInput, "courtCount" | "courtAlertHours"> & { courtCount: string; courtAlertHours: string };

const empty: Form = {
  name: "",
  address: "",
  courtCount: "1",
  color: CENTER_COLORS[0]!,
  timezone: "Europe/Paris",
  bookingPlatform: "none",
  contactEmail: null,
  contactPhone: null,
  contactWhatsapp: null,
  paymentRule: "on_site",
  courtMode: "playtomic_assist",
  playtomicUrl: null,
  courtAlertHours: "24",
};

export default function CenterForm() {
  const { t } = useTranslation();
  const api = useApi();
  const qc = useQueryClient();
  const { id } = useLocalSearchParams<{ id: string }>();
  const isNew = id === "new";
  const centers = useQuery({ queryKey: ["centers"], queryFn: api.listCenters });
  const [form, setForm] = useState<Form>(empty);

  useEffect(() => {
    const c = centers.data?.find((x) => x.id === id);
    if (c) setForm({ ...c, courtCount: String(c.courtCount), courtAlertHours: String(c.courtAlertHours ?? 24) });
    else if (isNew && centers.data) setForm({ ...empty, color: CENTER_COLORS[centers.data.length % CENTER_COLORS.length]! });
  }, [centers.data, id, isNew]);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));
  const done = async () => {
    await Promise.all(["centers", "agenda"].map((k) => qc.invalidateQueries({ queryKey: [k] })));
    router.back();
  };

  const save = useMutation({
    mutationFn: () => {
      if (!form.name.trim()) throw new Error("Le nom est obligatoire");
      const courts = Number(form.courtCount);
      if (!Number.isInteger(courts) || courts < 1) throw new Error("Nombre de terrains invalide");
      const nullIfEmpty = (v: string | null) => (v && v.trim() ? v.trim() : null);
      const alertHours = Number(form.courtAlertHours);
      if (!Number.isInteger(alertHours) || alertHours < 1 || alertHours > 168) throw new Error("Délai d'alerte invalide (1 à 168 h)");
      const { courtCount: _c, courtAlertHours: _a, ...rest } = form;
      const input = {
        ...rest,
        name: form.name.trim(),
        courtCount: courts,
        contactEmail: nullIfEmpty(form.contactEmail),
        contactPhone: nullIfEmpty(form.contactPhone),
        contactWhatsapp: nullIfEmpty(form.contactWhatsapp),
        playtomicUrl: nullIfEmpty(form.playtomicUrl),
        courtAlertHours: alertHours,
      };
      if (isNew) return api.createCenter(input);
      const { courtCount: _ignored, ...patch } = input; // courts are managed per court from Phase 6
      return api.updateCenter(id, patch);
    },
    onSuccess: done,
  });
  const archive = useMutation({ mutationFn: () => api.archiveCenter(id), onSuccess: done });

  if (centers.isLoading) return <Loading />;
  return (
    <Screen testID="center-form">
      <Field label={t("centers.name")}>
        <Input testID="center-name" value={form.name} onChangeText={(v) => set("name", v)} placeholder="Padel Club Lyon" />
      </Field>
      <Field label={t("centers.address")}>
        <Input value={form.address} onChangeText={(v) => set("address", v)} />
      </Field>
      <Row>
        <Field label={t("centers.courts")}>
          <Input testID="center-courts" value={form.courtCount} onChangeText={(v) => set("courtCount", v.replace(/\D/g, ""))} inputMode="numeric" style={{ width: 90 }} editable={isNew} />
        </Field>
      </Row>
      <Field label={t("centers.color")}>
        <ColorPicker value={form.color} onChange={(v) => set("color", v)} />
      </Field>
      <Field label={t("centers.payment")}>
        <Segmented
          testID="center-payment"
          value={form.paymentRule}
          onChange={(v) => set("paymentRule", v)}
          options={(["in_app", "on_site", "student_choice"] as const).map((v) => ({ value: v, label: t(`centers.paymentRule.${v}`) }))}
        />
      </Field>
      <Field label={t("centers.platform")}>
        <Segmented
          value={form.bookingPlatform}
          onChange={(v) => set("bookingPlatform", v)}
          options={(["playtomic", "other", "none"] as const).map((v) => ({ value: v, label: t(`centers.bookingPlatform.${v}`) }))}
        />
      </Field>
      <Field label={t("centers.courtMode")} help={t(`centers.courtModeHelp.${form.courtMode}`)}>
        <Segmented
          testID="center-court-mode"
          value={form.courtMode}
          onChange={(v) => set("courtMode", v)}
          options={(["club_provided", "notify_club", "playtomic_assist"] as const).map((v) => ({ value: v, label: t(`centers.courtModes.${v}`) }))}
        />
      </Field>
      {form.courtMode === "playtomic_assist" ? (
        <Field label={t("centers.playtomicUrl")}>
          <Input value={form.playtomicUrl ?? ""} onChangeText={(v) => set("playtomicUrl", v)} placeholder="https://playtomic.io/…" inputMode="url" autoCapitalize="none" />
        </Field>
      ) : null}
      {form.courtMode !== "club_provided" ? (
        <Field label={t("centers.courtAlertHours")}>
          <Input value={form.courtAlertHours} onChangeText={(v) => set("courtAlertHours", v.replace(/\D/g, ""))} inputMode="numeric" style={{ width: 90 }} />
        </Field>
      ) : null}
      <Field label={t("centers.contact")} help={form.courtMode === "notify_club" ? t("centers.contactNotifyHelp") : undefined}>
        <Input value={form.contactEmail ?? ""} onChangeText={(v) => set("contactEmail", v)} placeholder={t("centers.contactEmail")} inputMode="email" autoCapitalize="none" />
        <Input value={form.contactPhone ?? ""} onChangeText={(v) => set("contactPhone", v)} placeholder={t("centers.contactPhone")} inputMode="tel" />
        <Input value={form.contactWhatsapp ?? ""} onChangeText={(v) => set("contactWhatsapp", v)} placeholder={t("centers.contactWhatsapp")} inputMode="tel" />
      </Field>
      {save.error ? <ErrorView error={save.error} /> : null}
      <Button testID="save-center" title={t("common.save")} onPress={() => save.mutate()} loading={save.isPending} />
      {!isNew ? (
        <Button
          title={t("centers.archive")}
          variant="danger"
          onPress={async () => {
            if (await confirm(t("centers.archiveConfirm"))) archive.mutate();
          }}
        />
      ) : null}
    </Screen>
  );
}
