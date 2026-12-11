import type { SlotsVisualDto } from "@padelcoach/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Image, Linking, Platform } from "react-native";
import { Badge, Body, Button, Card, Checkbox, Chip, ColorPicker, ErrorView, Field, H2, Input, Loading, Row, Screen, Segmented } from "../components/ui";
import { BroadcastQueue, WEEKDAYS } from "../components/whatsapp/BroadcastsTab";
import { useApi } from "../lib/auth";

type Format = "story" | "post";

/** Instagram: account, free-slots visual in the coach's colours, story / post publishing, recurring rules. */
export default function InstagramScreen() {
  const { t } = useTranslation();
  const api = useApi();
  const qc = useQueryClient();
  const params = useLocalSearchParams<{ error?: string }>();
  const q = useQuery({ queryKey: ["instagram"], queryFn: api.instagram });
  const rules = useQuery({ queryKey: ["broadcast-rules"], queryFn: api.broadcastRules });
  const list = useQuery({ queryKey: ["broadcasts"], queryFn: api.broadcasts });
  const refresh = () => {
    for (const k of ["instagram", "broadcast-rules", "broadcasts"]) qc.invalidateQueries({ queryKey: [k] });
  };

  const connect = useMutation({
    mutationFn: api.connectInstagram,
    onSuccess: (r) => {
      if (r.url) {
        if (Platform.OS === "web") window.location.assign(r.url);
        else Linking.openURL(r.url);
      } else refresh();
    },
  });
  const disconnect = useMutation({ mutationFn: api.disconnectInstagram, onSuccess: refresh });

  const [format, setFormat] = useState<Format>("story");
  const [visual, setVisual] = useState<SlotsVisualDto | null>(null);
  const [caption, setCaption] = useState("");
  const generate = useMutation({ mutationFn: () => api.slotsVisual({ format, horizonDays: 7 }), onSuccess: (v) => { setVisual(v); setCaption(v.caption); } });
  const draft = useMutation({
    mutationFn: (publishNow: boolean) => api.instagramDraft({ format, horizonDays: 7, mediaId: visual?.id ?? null, caption, publishNow }),
    onSuccess: () => { setVisual(null); refresh(); },
  });

  const [brand, setBrand] = useState<{ color: string; caption: string } | null>(null);
  useEffect(() => {
    if (q.data && !brand) setBrand({ color: q.data.brandColor, caption: q.data.caption });
  }, [q.data, brand]);
  const saveBrand = useMutation({ mutationFn: () => api.instagramSettings({ brandColor: brand!.color, caption: brand!.caption }), onSuccess: refresh });

  const [rule, setRule] = useState({ channel: "instagram_story" as "instagram_story" | "instagram_post", weekday: 7, time: "18:00", requireApproval: true });
  const createRule = useMutation({ mutationFn: () => api.createBroadcastRule({ ...rule, waGroupId: null }), onSuccess: refresh });
  const deleteRule = useMutation({ mutationFn: api.deleteBroadcastRule, onSuccess: refresh });

  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorView error={q.error} onRetry={q.refetch} />;
  const s = q.data;
  const igRules = (rules.data ?? []).filter((r) => r.channel !== "whatsapp_group");
  const igItems = (list.data ?? []).filter((b) => b.channel.startsWith("instagram"));
  const wd = (n: number) => WEEKDAYS.find((w) => w.value === n)?.label ?? "";
  const err = connect.error ?? generate.error ?? draft.error ?? createRule.error ?? saveBrand.error;

  return (
    <Screen testID="instagram-screen">
      <Card>
        <Row style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
          <H2>{s.connected ? `@${s.username}` : t("instagram.connectTitle")}</H2>
          {s.sandbox ? <Badge label={t("whatsapp.sandbox")} tone="warning" /> : null}
        </Row>
        {s.connected ? (
          <>
            <Body muted>{t("instagram.connectedTo", { page: s.pageName })}</Body>
            <Button title={t("instagram.disconnect")} variant="ghost" onPress={() => disconnect.mutate()} />
          </>
        ) : (
          <>
            <Body>{t("instagram.connectIntro")}</Body>
            {params.error ? <Body muted>{t(`instagram.error.${params.error}`, { defaultValue: t("instagram.error.denied") })}</Body> : null}
            <Button testID="ig-connect" title={t("instagram.connect")} onPress={() => connect.mutate()} loading={connect.isPending} />
          </>
        )}
      </Card>

      <Card>
        <H2>{t("instagram.visualTitle")}</H2>
        <Body muted>{t("instagram.visualHelp")}</Body>
        <Segmented testID="ig-format" value={format} onChange={(v) => { setFormat(v); setVisual(null); }} options={[{ value: "story", label: t("instagram.story") }, { value: "post", label: t("instagram.post") }]} />
        <Button testID="ig-generate" title={t("instagram.generate")} variant="secondary" onPress={() => generate.mutate()} loading={generate.isPending} />
        {visual ? (
          <>
            <Image
              testID="ig-preview"
              source={{ uri: visual.url }}
              accessibilityLabel={t("instagram.previewAlt", { count: visual.count })}
              style={{ width: format === "story" ? 216 : 288, height: format === "story" ? 384 : 360, borderRadius: 12, alignSelf: "center" }}
            />
            {format === "post" ? (
              <Field label={t("instagram.caption")}>
                <Input multiline value={caption} onChangeText={setCaption} style={{ minHeight: 120 }} />
              </Field>
            ) : null}
            {s.connected ? (
              <Row style={{ flexWrap: "wrap" }}>
                <Button testID="ig-publish" title={t("instagram.publishNow")} onPress={() => draft.mutate(true)} loading={draft.isPending} />
                <Button testID="ig-queue" title={t("instagram.toQueue")} variant="secondary" onPress={() => draft.mutate(false)} />
              </Row>
            ) : (
              <Body muted>{t("instagram.connectFirst")}</Body>
            )}
          </>
        ) : null}
      </Card>

      {s.connected ? <BroadcastQueue items={igItems} onChange={refresh} groupName={() => ""} /> : null}

      {s.connected ? (
        <Card>
          <H2>{t("instagram.rules")}</H2>
          <Body muted>{t("instagram.rulesHelp")}</Body>
          {igRules.map((r) => (
            <Row key={r.id} style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
              <Body>{t("instagram.ruleLine", { kind: t(`whatsapp.channel.${r.channel}`), day: wd(r.weekday), time: r.time })}</Body>
              <Row>
                <Badge label={r.requireApproval ? t("whatsapp.withApproval") : t("whatsapp.automatic")} />
                <Button title={t("common.delete")} variant="ghost" onPress={() => deleteRule.mutate(r.id)} />
              </Row>
            </Row>
          ))}
          <Segmented
            value={rule.channel}
            onChange={(v) => setRule({ ...rule, channel: v })}
            options={[{ value: "instagram_story", label: t("instagram.story") }, { value: "instagram_post", label: t("instagram.post") }]}
          />
          <Row style={{ flexWrap: "wrap" }}>
            {WEEKDAYS.map((w) => <Chip key={w.value} label={w.label} selected={rule.weekday === w.value} onPress={() => setRule({ ...rule, weekday: w.value })} />)}
          </Row>
          <Field label={t("whatsapp.ruleTime")}>
            <Input value={rule.time} onChangeText={(v) => setRule({ ...rule, time: v })} placeholder="18:00" />
          </Field>
          <Checkbox label={t("whatsapp.requireApproval")} checked={rule.requireApproval} onChange={(v) => setRule({ ...rule, requireApproval: v })} />
          <Button title={t("whatsapp.addRule")} onPress={() => createRule.mutate()} disabled={!/^\d{2}:\d{2}$/.test(rule.time)} loading={createRule.isPending} />
        </Card>
      ) : null}

      {brand ? (
        <Card>
          <H2>{t("instagram.brand")}</H2>
          <Field label={t("instagram.brandColor")}>
            <ColorPicker value={brand.color} onChange={(v) => setBrand({ ...brand, color: v })} />
          </Field>
          <Field label={t("instagram.defaultCaption")} help={t("instagram.defaultCaptionHelp")}>
            <Input value={brand.caption} onChangeText={(v) => setBrand({ ...brand, caption: v })} placeholder="#padel #lyon" />
          </Field>
          <Button title={t("common.save")} variant="secondary" onPress={() => saveBrand.mutate()} loading={saveBrand.isPending} />
        </Card>
      ) : null}
      {err ? <ErrorView error={err} /> : null}
    </Screen>
  );
}
