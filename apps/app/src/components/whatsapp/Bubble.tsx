import type { WaMessageDto } from "@padelcoach/api-client";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";
import { useColors } from "../../lib/theme";
import { Badge, Chip, Row } from "../ui";

type RowItem = { id: string; title: string; description?: string };

/** One WhatsApp message: student on the left, assistant / coach on the right. */
export function Bubble({ m, onPick }: { m: WaMessageDto; onPick?: (row: RowItem) => void }) {
  const { t } = useTranslation();
  const c = useColors();
  const mine = m.direction === "out";
  const rows = m.payload?.rows ?? [];
  return (
    <View
      testID={`wa-msg-${m.status}`}
      style={{
        alignSelf: mine ? "flex-end" : "flex-start",
        maxWidth: "88%",
        backgroundColor: mine ? (m.status === "draft" ? c.surfaceAlt : c.primary) : c.surfaceAlt,
        borderRadius: 12,
        padding: 10,
        gap: 6,
        borderWidth: m.status === "draft" ? 1 : 0,
        borderStyle: "dashed",
        borderColor: c.warning,
        opacity: m.status === "rejected" ? 0.5 : 1,
      }}
    >
      <Row style={{ flexWrap: "wrap" }}>
        {m.viaVoice ? <Ionicons name="mic" size={14} color={mine ? c.primaryText : c.textMuted} /> : null}
        {m.author === "coach" ? <Badge label={t("whatsapp.byCoach")} /> : null}
        {m.status === "draft" ? <Badge label={t("whatsapp.draft")} tone="warning" /> : null}
        {m.status === "edited" ? <Badge label={t("whatsapp.edited")} /> : null}
        {m.status === "rejected" ? <Badge label={t("whatsapp.rejected")} /> : null}
        {m.status === "failed" ? <Badge label={t("whatsapp.failed")} tone="danger" /> : null}
        {m.kind === "template" ? <Badge label={t("whatsapp.template")} /> : null}
      </Row>
      {m.text ? <Text style={{ color: mine && m.status !== "draft" ? c.primaryText : c.text, fontSize: 15 }}>{m.text}</Text> : null}
      {rows.length ? (
        <Row style={{ flexWrap: "wrap" }}>
          {rows.map((r) => (
            <Chip key={r.id} testID="wa-slot" label={`${r.title}${r.description ? ` · ${r.description}` : ""}`} onPress={onPick && m.status !== "draft" ? () => onPick(r) : undefined} />
          ))}
        </Row>
      ) : null}
    </View>
  );
}
