import type { AiActionCard, AiCard } from "@padelcoach/api-client";
import { formatEuros } from "@padelcoach/core";
import { router } from "expo-router";
import { DateTime } from "luxon";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Image, Linking, Platform, Pressable, Share, Text, View } from "react-native";
import { useApi } from "../../lib/auth";
import { DEFAULT_ZONE } from "../../lib/dates";
import { font, radius, space, useColors, withAlpha } from "../../lib/theme";
import { ColumnChart, RatingDots } from "../charts";
import { Badge, Body, Button, Row } from "../ui";

const when = (iso: string) => DateTime.fromISO(iso, { zone: DEFAULT_ZONE }).setLocale("fr").toFormat("ccc d LLL · HH'h'mm");

function Frame({ children, testID, tone }: { children: React.ReactNode; testID?: string; tone?: string }) {
  const c = useColors();
  return (
    <View
      testID={testID}
      style={{
        backgroundColor: c.surface,
        borderColor: tone ?? c.border,
        borderWidth: 1,
        borderRadius: radius.md,
        padding: space.md,
        gap: space.sm,
      }}
    >
      {children}
    </View>
  );
}

function Title({ children }: { children: React.ReactNode }) {
  const c = useColors();
  return <Text style={{ color: c.text, fontSize: font.md, fontWeight: "700" }}>{children}</Text>;
}

export function ActionCardView({
  card,
  onValidate,
  onEdit,
  onCancel,
  onUndo,
  busy,
}: {
  card: AiActionCard;
  onValidate: () => void;
  onEdit: () => void;
  onCancel: () => void;
  onUndo: () => void;
  busy: boolean;
}) {
  const { t } = useTranslation();
  const c = useColors();
  const [expanded, setExpanded] = useState(false);
  const tone = { proposed: "warning", executed: "success", cancelled: "muted", failed: "danger", undone: "muted" } as const;
  return (
    <Frame testID="ai-action-card" tone={card.status === "proposed" ? withAlpha(c.warning, 0.6) : undefined}>
      <Row style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
        <View style={{ flex: 1 }}>
          <Title>{card.summary}</Title>
        </View>
        <Badge label={t(`chat.action.${card.status}`)} tone={tone[card.status]} />
      </Row>
      {(expanded ? card.details : card.details.slice(0, 6)).map((d) => (
        <View key={`${d.label}-${d.value}`} style={{ flexDirection: "row", gap: space.sm }}>
          <Text style={{ color: c.textMuted, fontSize: font.sm, width: 110 }}>{d.label}</Text>
          <Text style={{ color: c.text, fontSize: font.sm, flex: 1 }}>{d.value}</Text>
        </View>
      ))}
      {card.details.length > 6 && !expanded ? (
        <Pressable onPress={() => setExpanded(true)}>
          <Text style={{ color: c.primary, fontSize: font.sm }}>{t("chat.action.more", { count: card.details.length - 6 })}</Text>
        </Pressable>
      ) : null}
      {card.sensitive && card.status === "proposed" ? <Body muted>⚠️ {t("chat.action.sensitive")}</Body> : null}
      {card.error ? <Text style={{ color: c.danger, fontSize: font.sm }}>{card.error}</Text> : null}
      {card.status === "proposed" ? (
        <Row style={{ flexWrap: "wrap" }}>
          <Button testID="ai-action-validate" title={t("chat.action.validate")} onPress={onValidate} loading={busy} />
          <Button testID="ai-action-edit" title={t("chat.action.edit")} variant="secondary" onPress={onEdit} disabled={busy} />
          <Button testID="ai-action-cancel" title={t("chat.action.cancel")} variant="ghost" onPress={onCancel} disabled={busy} />
        </Row>
      ) : null}
      {card.status === "executed" && card.undoable ? (
        <Row>
          <Button testID="ai-action-undo" title={t("chat.action.undo")} variant="secondary" onPress={onUndo} loading={busy} />
        </Row>
      ) : null}
    </Frame>
  );
}

function AgendaCard({ card }: { card: Extract<AiCard, { type: "agenda" }> }) {
  const { t } = useTranslation();
  const c = useColors();
  return (
    <Frame testID="ai-agenda-card">
      <Title>{card.title}</Title>
      {card.items.length === 0 ? <Body muted>{t("chat.agendaEmpty")}</Body> : null}
      {card.items.map((i) => (
        <Pressable
          key={i.id}
          disabled={i.id.startsWith("slot-")}
          onPress={() => router.push(`/lesson/${i.id}` as never)}
          style={{ flexDirection: "row", gap: space.sm, alignItems: "center", minHeight: 40 }}
        >
          <View style={{ width: 4, alignSelf: "stretch", borderRadius: 2, backgroundColor: i.color ?? c.primary }} />
          <View style={{ flex: 1 }}>
            <Text style={{ color: c.text, fontSize: font.sm, fontWeight: "600" }}>
              {when(i.startsAt)} · {i.title}
            </Text>
            <Text style={{ color: c.textMuted, fontSize: font.sm }}>{i.subtitle}</Text>
          </View>
        </Pressable>
      ))}
    </Frame>
  );
}

function StudentCard({ card }: { card: Extract<AiCard, { type: "student" }> }) {
  const { t } = useTranslation();
  const c = useColors();
  return (
    <Frame testID="ai-student-card">
      <Row style={{ justifyContent: "space-between" }}>
        <Title>{card.name}</Title>
        {card.level !== null ? <Badge label={t("chat.student.level", { level: card.level })} /> : null}
      </Row>
      <Body muted>
        {t("chat.student.lessons", { count: card.lessonCount })}
        {card.lastLessonAt ? ` · ${t("chat.student.last", { date: when(card.lastLessonAt) })}` : ""}
      </Body>
      {card.topCategories.map((cat) => (
        <Row key={cat.name} style={{ justifyContent: "space-between" }}>
          <Text style={{ color: c.text, fontSize: font.sm }}>{cat.name}</Text>
          <RatingDots value={cat.average} />
        </Row>
      ))}
      {card.recentWork.map((w) => (
        <Text key={w.date + w.worked} style={{ color: c.textMuted, fontSize: font.sm }} numberOfLines={2}>
          {DateTime.fromISO(w.date).setLocale("fr").toFormat("d LLL")} — {w.worked}
        </Text>
      ))}
      <Button title={t("chat.student.open")} variant="secondary" onPress={() => router.push(`/students/${card.studentId}` as never)} />
    </Frame>
  );
}

function ChartCard({ card }: { card: Extract<AiCard, { type: "chart" }> }) {
  return (
    <Frame testID="ai-chart-card">
      <Title>{card.title}</Title>
      <ColumnChart data={card.points} height={120} unit={(v) => `${v} ${card.unit}`} />
    </Frame>
  );
}

function PaymentsCard({ card }: { card: Extract<AiCard, { type: "payments" }> }) {
  const { t } = useTranslation();
  const c = useColors();
  return (
    <Frame testID="ai-payments-card">
      <Title>{card.items.length ? t("chat.payments.total", { total: formatEuros(card.totalCents) }) : t("chat.payments.empty")}</Title>
      {card.items.slice(0, 12).map((i) => (
        <Row key={i.bookingId} style={{ justifyContent: "space-between" }}>
          <View style={{ flex: 1 }}>
            <Text style={{ color: c.text, fontSize: font.sm, fontWeight: "600" }}>{i.studentName}</Text>
            <Text style={{ color: c.textMuted, fontSize: font.sm }}>
              {i.sessionName} · {when(i.startsAt)}
            </Text>
          </View>
          <Text style={{ color: c.text, fontSize: font.md, fontVariant: ["tabular-nums"] }}>{formatEuros(i.amountCents)}</Text>
        </Row>
      ))}
    </Frame>
  );
}

function ExportCard({ card }: { card: Extract<AiCard, { type: "export" }> }) {
  const { t } = useTranslation();
  const api = useApi();
  const [busy, setBusy] = useState(false);
  const day = (d: string) => DateTime.fromISO(d).setLocale("fr").toFormat("d LLL yyyy");
  const download = async () => {
    setBusy(true);
    try {
      const csv = await api.accountingCsv(card.from, card.to);
      if (Platform.OS === "web") {
        const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
        const a = document.createElement("a");
        a.href = url;
        a.download = `paiements-${card.from}-${card.to}.csv`;
        a.click();
        URL.revokeObjectURL(url);
      } else {
        await Share.share({ title: `paiements-${card.from}-${card.to}.csv`, message: csv });
      }
    } finally {
      setBusy(false);
    }
  };
  return (
    <Frame testID="ai-export-card">
      <Title>{t("chat.export.title", { from: day(card.from), to: day(card.to) })}</Title>
      <Body muted>{t("chat.export.summary", { rows: card.rows, total: formatEuros(card.totalCents) })}</Body>
      <Button testID="ai-export-download" title={t("chat.export.download")} variant="secondary" onPress={download} loading={busy} />
    </Frame>
  );
}

function ImageCard({ card }: { card: Extract<AiCard, { type: "image" }> }) {
  const { t } = useTranslation();
  const story = card.format === "story";
  return (
    <Frame testID="ai-image-card">
      <Title>{t("chat.image.title", { format: story ? "story" : "post" })}</Title>
      <Body muted>{t("chat.image.count", { count: card.count })}</Body>
      <Pressable onPress={() => Linking.openURL(card.url)} accessibilityRole="link" accessibilityLabel={t("chat.image.open")}>
        <Image source={{ uri: card.url }} style={{ width: story ? 180 : 240, height: story ? 320 : 300, borderRadius: radius.md }} />
      </Pressable>
    </Frame>
  );
}

export function InfoCard({ card }: { card: Exclude<AiCard, { type: "action" }> }) {
  switch (card.type) {
    case "agenda":
      return <AgendaCard card={card} />;
    case "student":
      return <StudentCard card={card} />;
    case "chart":
      return <ChartCard card={card} />;
    case "payments":
      return <PaymentsCard card={card} />;
    case "export":
      return <ExportCard card={card} />;
    case "image":
      return <ImageCard card={card} />;
  }
}
