import type { BroadcastDto } from "@padelcoach/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Info } from "luxon";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Image, Share } from "react-native";
import { useApi } from "../../lib/auth";
import { copy } from "../../lib/public";
import { Badge, Body, Button, Card, Checkbox, Chip, Empty, ErrorView, Field, H2, Input, Row } from "../ui";

export const WEEKDAYS = Info.weekdays("long", { locale: "fr" }).map((d, i) => ({ value: i + 1, label: d.charAt(0).toUpperCase() + d.slice(1) }));

/** WhatsApp groups, recurring announcement rules and the announcements waiting for approval. */
export function BroadcastsTab() {
  const { t } = useTranslation();
  const api = useApi();
  const qc = useQueryClient();
  const groups = useQuery({ queryKey: ["wa-groups"], queryFn: api.waGroups });
  const centers = useQuery({ queryKey: ["centers"], queryFn: api.listCenters });
  const rules = useQuery({ queryKey: ["broadcast-rules"], queryFn: api.broadcastRules });
  const list = useQuery({ queryKey: ["broadcasts"], queryFn: api.broadcasts });
  const refresh = () => {
    for (const k of ["wa-groups", "broadcast-rules", "broadcasts"]) qc.invalidateQueries({ queryKey: [k] });
  };

  const [subject, setSubject] = useState("");
  const [centerId, setCenterId] = useState<string | null>(null);
  const createGroup = useMutation({ mutationFn: () => api.createWaGroup({ subject, centerId }), onSuccess: () => { setSubject(""); refresh(); } });

  const [post, setPost] = useState<{ groupId: string; text: string; pin: boolean } | null>(null);
  const postGroup = useMutation({ mutationFn: () => api.postToWaGroup(post!.groupId, { text: post!.text, pin: post!.pin }), onSuccess: () => { setPost(null); refresh(); } });
  const preview = useMutation({ mutationFn: () => api.previewBroadcast({ horizonDays: 7 }), onSuccess: (r) => post && setPost({ ...post, text: r.text ?? t("whatsapp.noSlots") }) });

  const [rule, setRule] = useState({ waGroupId: "", weekday: 7, time: "18:00", followupWeekday: 3 as number | null, requireApproval: true });
  const createRule = useMutation({ mutationFn: () => api.createBroadcastRule({ ...rule, channel: "whatsapp_group" }), onSuccess: refresh });
  const toggleRule = useMutation({ mutationFn: (r: { id: string; enabled: boolean }) => api.updateBroadcastRule(r.id, { enabled: r.enabled }), onSuccess: refresh });
  const deleteRule = useMutation({ mutationFn: api.deleteBroadcastRule, onSuccess: refresh });

  const err = createGroup.error ?? postGroup.error ?? createRule.error;
  const groupName = (id: string | null) => groups.data?.find((g) => g.id === id || g.groupId === id)?.subject ?? id ?? "";
  const wd = (n: number | null) => WEEKDAYS.find((w) => w.value === n)?.label ?? "";

  return (
    <>
      <BroadcastQueue items={list.data ?? []} onChange={refresh} groupName={groupName} />

      <Card>
        <H2>{t("whatsapp.groups")}</H2>
        <Body muted>{t("whatsapp.groupsHelp")}</Body>
        {groups.data?.length === 0 ? <Empty text={t("whatsapp.noGroup")} /> : null}
        {groups.data?.map((g) => (
          <Card key={g.id} testID="wa-group">
            <Body style={{ fontWeight: "700" }}>{g.subject}</Body>
            {g.inviteLink ? <Body muted testID="wa-invite">{g.inviteLink}</Body> : <Body muted>{t("whatsapp.inviteSoon")}</Body>}
            <Row style={{ flexWrap: "wrap" }}>
              {g.inviteLink ? <Button title={t("common.copy")} variant="secondary" onPress={() => copy(g.inviteLink!)} /> : null}
              {g.inviteLink ? <Button title={t("whatsapp.share")} variant="secondary" onPress={() => Share.share({ message: t("whatsapp.inviteMessage", { link: g.inviteLink }) })} /> : null}
              <Button title={t("whatsapp.post")} variant="secondary" onPress={() => setPost({ groupId: g.id, text: "", pin: false })} />
            </Row>
            {post?.groupId === g.id ? (
              <>
                <Input multiline value={post.text} onChangeText={(v) => setPost({ ...post, text: v })} style={{ minHeight: 120 }} />
                <Row style={{ flexWrap: "wrap" }}>
                  <Button title={t("whatsapp.fillSlots")} variant="ghost" onPress={() => preview.mutate()} loading={preview.isPending} />
                  <Checkbox label={t("whatsapp.pin")} checked={post.pin} onChange={(v) => setPost({ ...post, pin: v })} />
                </Row>
                <Button title={t("whatsapp.send")} onPress={() => postGroup.mutate()} disabled={!post.text.trim()} loading={postGroup.isPending} />
              </>
            ) : null}
          </Card>
        ))}
        <Field label={t("whatsapp.groupSubject")}>
          <Input testID="wa-group-subject" value={subject} onChangeText={setSubject} placeholder={t("whatsapp.groupSubjectPlaceholder")} />
        </Field>
        <Row style={{ flexWrap: "wrap" }}>
          <Chip label={t("whatsapp.allCenters")} selected={!centerId} onPress={() => setCenterId(null)} />
          {centers.data?.map((c) => <Chip key={c.id} label={c.name} selected={centerId === c.id} onPress={() => setCenterId(c.id)} />)}
        </Row>
        <Button testID="wa-group-create" title={t("whatsapp.createGroup")} onPress={() => createGroup.mutate()} disabled={!subject.trim()} loading={createGroup.isPending} />
      </Card>

      <Card>
        <H2>{t("whatsapp.rules")}</H2>
        <Body muted>{t("whatsapp.rulesHelp")}</Body>
        {rules.data?.map((r) => (
          <Card key={r.id}>
            <Body>
              {t("whatsapp.ruleLine", { day: wd(r.weekday), time: r.time, group: groupName(r.waGroupId) })}
              {r.followupWeekday ? ` ${t("whatsapp.ruleFollowup", { day: wd(r.followupWeekday) })}` : ""}
            </Body>
            <Row style={{ flexWrap: "wrap" }}>
              <Badge label={r.requireApproval ? t("whatsapp.withApproval") : t("whatsapp.automatic")} />
              <Checkbox label={t("whatsapp.enabled")} checked={r.enabled} onChange={(v) => toggleRule.mutate({ id: r.id, enabled: v })} />
              <Button title={t("common.delete")} variant="ghost" onPress={() => deleteRule.mutate(r.id)} />
            </Row>
          </Card>
        ))}
        {groups.data?.length ? (
          <>
            <Field label={t("whatsapp.ruleGroup")}>
              <Row style={{ flexWrap: "wrap" }}>
                {groups.data.map((g) => <Chip key={g.id} label={g.subject} selected={rule.waGroupId === g.id} onPress={() => setRule({ ...rule, waGroupId: g.id })} />)}
              </Row>
            </Field>
            <Field label={t("whatsapp.ruleDay")}>
              <Row style={{ flexWrap: "wrap" }}>
                {WEEKDAYS.map((w) => <Chip key={w.value} label={w.label} selected={rule.weekday === w.value} onPress={() => setRule({ ...rule, weekday: w.value })} />)}
              </Row>
            </Field>
            <Field label={t("whatsapp.ruleTime")}>
              <Input value={rule.time} onChangeText={(v) => setRule({ ...rule, time: v })} placeholder="18:00" />
            </Field>
            <Field label={t("whatsapp.ruleFollowupDay")}>
              <Row style={{ flexWrap: "wrap" }}>
                <Chip label={t("whatsapp.none")} selected={!rule.followupWeekday} onPress={() => setRule({ ...rule, followupWeekday: null })} />
                {WEEKDAYS.map((w) => <Chip key={w.value} label={w.label} selected={rule.followupWeekday === w.value} onPress={() => setRule({ ...rule, followupWeekday: w.value })} />)}
              </Row>
            </Field>
            <Checkbox label={t("whatsapp.requireApproval")} checked={rule.requireApproval} onChange={(v) => setRule({ ...rule, requireApproval: v })} />
            <Button title={t("whatsapp.addRule")} onPress={() => createRule.mutate()} disabled={!rule.waGroupId || !/^\d{2}:\d{2}$/.test(rule.time)} loading={createRule.isPending} />
          </>
        ) : (
          <Body muted>{t("whatsapp.createGroupFirst")}</Body>
        )}
      </Card>
      {err ? <ErrorView error={err} /> : null}
    </>
  );
}

/** Announcements generated by the rules: validate (and edit) or cancel. Also used for Instagram (phase 6). */
export function BroadcastQueue({ items, onChange, groupName }: { items: BroadcastDto[]; onChange: () => void; groupName: (id: string) => string }) {
  const { t } = useTranslation();
  const api = useApi();
  const [edits, setEdits] = useState<Record<string, string>>({});
  const send = useMutation({ mutationFn: (b: BroadcastDto) => api.sendBroadcast(b.id, edits[b.id]), onSuccess: onChange });
  const cancel = useMutation({ mutationFn: (id: string) => api.cancelBroadcast(id), onSuccess: onChange });
  const proposed = items.filter((b) => b.status === "proposed");
  const recent = items.filter((b) => b.status !== "proposed").slice(0, 5);
  return (
    <Card testID="broadcast-queue">
      <H2>{t("whatsapp.toValidate")}</H2>
      {proposed.length === 0 ? <Body muted>{t("whatsapp.nothingToValidate")}</Body> : null}
      {proposed.map((b) => (
        <Card key={b.id} testID="broadcast-proposed">
          <Badge label={t(`whatsapp.channel.${b.channel}`, { defaultValue: b.channel })} />
          {b.channel === "whatsapp_group" ? <Body muted>{groupName(b.target)}</Body> : null}
          {b.mediaUrl ? <Image source={{ uri: b.mediaUrl }} style={{ width: 160, height: b.channel === "instagram_story" ? 284 : 200, borderRadius: 10 }} /> : null}
          <Input multiline value={edits[b.id] ?? b.text} onChangeText={(v) => setEdits({ ...edits, [b.id]: v })} style={{ minHeight: 140 }} />
          <Row>
            <Button testID="broadcast-send" title={t("whatsapp.publish")} onPress={() => send.mutate(b)} loading={send.isPending} />
            <Button title={t("common.cancel")} variant="ghost" onPress={() => cancel.mutate(b.id)} />
          </Row>
        </Card>
      ))}
      {recent.length ? <Body muted>{t("whatsapp.recent")}</Body> : null}
      {recent.map((b) => (
        <Row key={b.id} style={{ justifyContent: "space-between" }}>
          <Body muted>{b.text.split("\n")[0]?.slice(0, 60)}</Body>
          <Badge label={t(`whatsapp.status.${b.status}`)} tone={b.status === "sent" ? "success" : b.status === "failed" ? "danger" : "muted"} />
        </Row>
      ))}
      {send.error ? <ErrorView error={send.error} /> : null}
    </Card>
  );
}
