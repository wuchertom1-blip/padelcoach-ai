import Ionicons from "@expo/vector-icons/Ionicons";
import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { DateTime } from "luxon";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, ScrollView, Text, View } from "react-native";
import { ErrorView, Loading, Segmented, Chip, Body } from "../../components/ui";
import { MonthGrid, WeekGrid } from "../../components/WeekGrid";
import { useApi } from "../../lib/auth";
import { DEFAULT_ZONE, type View as AgendaView, rangeFor, shift, title, toHHMM } from "../../lib/dates";
import { font, radius, space, touch, useColors } from "../../lib/theme";

export default function AgendaScreen() {
  const { t } = useTranslation();
  const api = useApi();
  const c = useColors();
  const me = useQuery({ queryKey: ["me"], queryFn: api.me });
  const zone = me.data?.coaches[0]?.timezone ?? DEFAULT_ZONE;
  const [view, setView] = useState<AgendaView>("week");
  const [anchor, setAnchor] = useState<DateTime>(() => DateTime.now().setZone(zone));
  const [centerFilter, setCenterFilter] = useState<string | null>(null);
  const { start, end, days } = useMemo(() => rangeFor(view, anchor), [view, anchor]);

  const agenda = useQuery({
    queryKey: ["agenda", start.toISO(), end.toISO()],
    queryFn: () => api.agenda(start.toUTC().toISO()!, end.toUTC().toISO()!),
  });

  const openCreate = (day: DateTime, a: number, b: number) => {
    router.push({ pathname: "/availability/new", params: { date: day.toISODate()!, start: toHHMM(a), end: toHHMM(b), centerId: centerFilter ?? "" } });
  };

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }} testID="agenda-screen">
      <View style={{ padding: space.md, gap: space.sm, backgroundColor: c.surface, borderBottomWidth: 1, borderColor: c.border }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
          <NavButton icon="chevron-back" label="Précédent" onPress={() => setAnchor(shift(view, anchor, -1))} />
          <Pressable onPress={() => setAnchor(DateTime.now().setZone(zone))} style={{ flex: 1 }} accessibilityRole="button">
            <Text testID="agenda-title" style={{ color: c.text, fontSize: font.lg, fontWeight: "700", textAlign: "center", textTransform: "capitalize" }}>
              {title(view, anchor)}
            </Text>
            <Text style={{ color: c.textMuted, fontSize: 12, textAlign: "center" }}>{t("agenda.today")}</Text>
          </Pressable>
          <NavButton icon="chevron-forward" label="Suivant" onPress={() => setAnchor(shift(view, anchor, 1))} />
        </View>
        <Segmented
          testID="agenda-view"
          value={view}
          onChange={setView}
          options={[
            { value: "day", label: t("agenda.day") },
            { value: "week", label: t("agenda.week") },
            { value: "month", label: t("agenda.month") },
          ]}
        />
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
          <Chip label={t("agenda.allCenters")} selected={centerFilter === null} onPress={() => setCenterFilter(null)} />
          {agenda.data?.centers.map((center) => (
            <Chip key={center.id} label={center.name} color={center.color} selected={centerFilter === center.id} onPress={() => setCenterFilter(center.id)} />
          ))}
        </ScrollView>
      </View>

      {agenda.isLoading ? <Loading /> : null}
      {agenda.error ? (
        <View style={{ padding: space.lg }}>
          <ErrorView error={agenda.error} onRetry={agenda.refetch} />
        </View>
      ) : null}
      {agenda.data && agenda.data.centers.length === 0 ? (
        <View style={{ padding: space.lg }}>
          <Body muted>{t("agenda.noCenter")}</Body>
        </View>
      ) : null}
      {agenda.data && view !== "month" ? (
        <WeekGrid
          days={days}
          zone={zone}
          agenda={agenda.data}
          centerFilter={centerFilter}
          onCreateRange={openCreate}
          onPressLesson={(id) => router.push({ pathname: "/lesson/[id]", params: { id } })}
        />
      ) : null}
      {agenda.data && view === "month" ? (
        <MonthGrid
          days={days}
          anchor={anchor}
          zone={zone}
          agenda={agenda.data}
          centerFilter={centerFilter}
          onPressDay={(d) => {
            setAnchor(d);
            setView("day");
          }}
        />
      ) : null}

      <View pointerEvents="box-none" style={{ position: "absolute", right: space.lg, bottom: space.lg, alignItems: "flex-end", gap: space.sm }}>
        <Text style={{ color: c.textMuted, fontSize: 11, backgroundColor: c.surface, paddingHorizontal: 6, borderRadius: 4 }}>{t("agenda.dragHint")}</Text>
        <Pressable
          testID="add-availability"
          accessibilityRole="button"
          accessibilityLabel={t("agenda.addAvailability")}
          onPress={() => router.push({ pathname: "/availability/new", params: { date: anchor.toISODate()!, centerId: centerFilter ?? "" } })}
          style={({ pressed }) => ({ width: 60, height: 60, borderRadius: 30, backgroundColor: c.primary, alignItems: "center", justifyContent: "center", opacity: pressed ? 0.8 : 1, elevation: 4 })}
        >
          <Ionicons name="add" size={32} color={c.primaryText} />
        </Pressable>
      </View>
    </View>
  );
}

function NavButton({ icon, label, onPress }: { icon: "chevron-back" | "chevron-forward"; label: string; onPress: () => void }) {
  const c = useColors();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={{ width: touch, height: touch, borderRadius: radius.md, alignItems: "center", justifyContent: "center", backgroundColor: c.surfaceAlt }}>
      <Ionicons name={icon} size={22} color={c.text} />
    </Pressable>
  );
}
