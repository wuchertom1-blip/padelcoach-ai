import type { AutomationDto } from "@padelcoach/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { confirm } from "../components/confirm";
import { Badge, Body, Button, Card, Checkbox, Chip, Empty, ErrorView, Field, H2, Input, Loading, Row, Screen } from "../components/ui";
import { WEEKDAYS } from "../components/whatsapp/BroadcastsTab";
import { useApi } from "../lib/auth";

/** Automations: ready-made templates, the coach's rules (trigger → condition → action), runs to approve and journal. */
export default function AutomationsScreen() {
  const { t } = useTranslation();
  const api = useApi();
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ["automations"], queryFn: api.automations });
  const templates = useQuery({ queryKey: ["automation-templates"], queryFn: api.automationTemplates });
  const runs = useQuery({ queryKey: ["automation-runs"], queryFn: api.automationRuns });
  const refresh = () => {
    for (const k of ["automations", "automation-runs"]) qc.invalidateQueries({ queryKey: [k] });
  };
  const add = useMutation({ mutationFn: (templateKey: string) => api.createAutomation({ templateKey }), onSuccess: refresh });
  const runNow = useMutation({ mutationFn: api.runAutomationsNow, onSuccess: refresh });
  const approve = useMutation({ mutationFn: (id: string) => api.approveAutomationRun(id), onSuccess: refresh });
  const cancel = useMutation({ mutationFn: (id: string) => api.cancelAutomationRun(id), onSuccess: refresh });

  const [review, setReview] = useState("");
  const saveReview = useMutation({ mutationFn: () => api.setReviewUrl(review.trim() || null) });

  if (list.isLoading) return <Loading />;
  if (list.error) return <ErrorView error={list.error} onRetry={list.refetch} />;
  const mine = list.data ?? [];
  const used = new Set(mine.map((a) => a.templateKey));
  const proposed = (runs.data ?? []).filter((r) => r.status === "proposed");
  const journal = (runs.data ?? []).filter((r) => r.status !== "proposed").slice(0, 20);
  const err = add.error ?? approve.error ?? cancel.error ?? runNow.error ?? saveReview.error;

  return (
    <Screen testID="automations-screen">
      <Card>
        <H2>{t("automations.title")}</H2>
        <Body muted>{t("automations.intro")}</Body>
        <Body muted>{t("automations.chatHint")}</Body>
      </Card>

      {proposed.length ? (
        <Card testID="automation-proposed">
          <H2>{t("automations.toValidate", { count: proposed.length })}</H2>
          {proposed.map((r) => (
            <Card key={r.id} testID="automation-run-proposed">
              <Badge label={r.automationName} />
              {r.studentName ? <Body style={{ fontWeight: "700" }}>{r.studentName}</Body> : null}
              <Body>{r.preview}</Body>
              <Row>
                <Button testID="automation-run-approve" title={t("automations.send")} onPress={() => approve.mutate(r.id)} loading={approve.isPending && approve.variables === r.id} />
                <Button title={t("common.cancel")} variant="ghost" onPress={() => cancel.mutate(r.id)} />
              </Row>
            </Card>
          ))}
        </Card>
      ) : null}

      <Card>
        <H2>{t("automations.mine")}</H2>
        {mine.length === 0 ? <Empty text={t("automations.empty")} /> : null}
        {mine.map((a) => (
          <AutomationItem key={a.id} a={a} placeholders={templates.data?.placeholders ?? []} onChange={refresh} />
        ))}
        <Button title={t("automations.runNow")} variant="ghost" onPress={() => runNow.mutate()} loading={runNow.isPending} />
      </Card>

      <Card>
        <H2>{t("automations.templates")}</H2>
        {templates.data?.automations.map((tpl) => (
          <Card key={tpl.templateKey} testID={`automation-template-${tpl.templateKey}`}>
            <Body style={{ fontWeight: "700" }}>{tpl.name}</Body>
            <Body muted>{tpl.triggerLabel}</Body>
            <Body muted>{tpl.description}</Body>
            {used.has(tpl.templateKey) ? (
              <Badge label={t("automations.added")} tone="success" />
            ) : (
              <Button testID="automation-add" title={t("automations.add")} variant="secondary" onPress={() => add.mutate(tpl.templateKey)} loading={add.isPending && add.variables === tpl.templateKey} />
            )}
          </Card>
        ))}
        <Field label={t("automations.reviewUrl")} help={t("automations.reviewUrlHelp")}>
          <Input value={review} onChangeText={setReview} placeholder="https://g.page/r/…/review" inputMode="url" autoCapitalize="none" />
        </Field>
        <Button title={t("common.save")} variant="secondary" onPress={() => saveReview.mutate()} loading={saveReview.isPending} disabled={!review.trim()} />
      </Card>

      <Card>
        <H2>{t("automations.journal")}</H2>
        {journal.length === 0 ? <Body muted>{t("automations.journalEmpty")}</Body> : null}
        {journal.map((r) => (
          <Row key={r.id} style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
            <Body muted>
              {r.automationName}
              {r.studentName ? ` · ${r.studentName}` : ""}
              {r.channel ? ` · ${t(`automations.channel.${r.channel}`, { defaultValue: r.channel })}` : ""}
            </Body>
            <Badge label={t(`automations.status.${r.status}`)} tone={r.status === "done" ? "success" : r.status === "failed" ? "danger" : "muted"} />
          </Row>
        ))}
      </Card>
      {err ? <ErrorView error={err} /> : null}
    </Screen>
  );
}

function AutomationItem({ a, placeholders, onChange }: { a: AutomationDto; placeholders: string[]; onChange: () => void }) {
  const { t } = useTranslation();
  const api = useApi();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(a.action.type === "weekly_recap" ? "" : a.action.text);
  const [weekly, setWeekly] = useState(a.trigger.type === "weekly" ? { weekday: a.trigger.weekday, time: a.trigger.time } : null);
  const [approval, setApproval] = useState(a.requireApproval);
  useEffect(() => setApproval(a.requireApproval), [a.requireApproval]);
  const toggle = useMutation({ mutationFn: (enabled: boolean) => api.updateAutomation(a.id, { enabled }), onSuccess: onChange });
  const save = useMutation({
    mutationFn: () =>
      api.updateAutomation(a.id, {
        requireApproval: approval,
        ...(a.action.type !== "weekly_recap" ? { action: { ...a.action, text } } : {}),
        ...(weekly ? { trigger: { type: "weekly", ...weekly } } : {}),
      }),
    onSuccess: () => {
      setOpen(false);
      onChange();
    },
  });
  const remove = useMutation({ mutationFn: () => api.deleteAutomation(a.id), onSuccess: onChange });
  return (
    <Card testID="automation-item">
      <Row style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
        <Body style={{ fontWeight: "700" }}>{a.name}</Body>
        <Checkbox testID="automation-enabled" label={t("automations.enabled")} checked={a.enabled} onChange={(v) => toggle.mutate(v)} />
      </Row>
      <Body muted>
        {a.triggerLabel}
        {a.conditions.length ? ` · ${t("automations.conditions", { count: a.conditions.length })}` : ""}
        {a.requireApproval ? ` · ${t("automations.withApproval")}` : ""}
      </Body>
      {a.action.type !== "weekly_recap" ? <Body>« {a.action.text} »</Body> : null}
      {open ? (
        <>
          {a.action.type !== "weekly_recap" ? (
            <Field label={t("automations.message")} help={t("automations.placeholders", { list: placeholders.map((p) => `{${p}}`).join(" ") })}>
              <Input multiline value={text} onChangeText={setText} style={{ minHeight: 100 }} />
            </Field>
          ) : null}
          {weekly ? (
            <>
              <Row style={{ flexWrap: "wrap" }}>
                {WEEKDAYS.map((w) => <Chip key={w.value} label={w.label} selected={weekly.weekday === w.value} onPress={() => setWeekly({ ...weekly, weekday: w.value })} />)}
              </Row>
              <Input value={weekly.time} onChangeText={(v) => setWeekly({ ...weekly, time: v })} placeholder="19:00" />
            </>
          ) : null}
          <Checkbox label={t("automations.requireApproval")} checked={approval} onChange={setApproval} />
          <Row>
            <Button title={t("common.save")} onPress={() => save.mutate()} loading={save.isPending} />
            <Button
              title={t("common.delete")}
              variant="danger"
              onPress={async () => {
                if (await confirm(t("automations.deleteConfirm"))) remove.mutate();
              }}
            />
          </Row>
          {save.error ? <ErrorView error={save.error} /> : null}
        </>
      ) : (
        <Button title={t("common.edit", { defaultValue: "Modifier" })} variant="ghost" onPress={() => setOpen(true)} />
      )}
    </Card>
  );
}
