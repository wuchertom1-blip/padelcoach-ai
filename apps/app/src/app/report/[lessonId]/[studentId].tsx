import type { RatingDto } from "@padelcoach/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { router, useLocalSearchParams } from "expo-router";
import { DateTime } from "luxon";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, Text, View } from "react-native";
import { confirm } from "../../../components/confirm";
import { Body, Button, Card, ErrorView, Field, H2, Input, Loading, Row, Screen, Segmented } from "../../../components/ui";
import { useApi } from "../../../lib/auth";
import { font, radius, space, useColors, withAlpha } from "../../../lib/theme";

/** Lesson report for one student: ratings 1–5 per category, comment, private or shared. */
export default function LessonReport() {
  const { t } = useTranslation();
  const api = useApi();
  const qc = useQueryClient();
  const c = useColors();
  const { lessonId, studentId } = useLocalSearchParams<{ lessonId: string; studentId: string }>();
  const lesson = useQuery({ queryKey: ["lesson", lessonId], queryFn: () => api.lesson(lessonId) });
  const cats = useQuery({ queryKey: ["skill-categories"], queryFn: api.listCategories });
  const [ratings, setRatings] = useState<Record<string, number>>({});
  const [comment, setComment] = useState("");
  const [tip, setTip] = useState("");
  const [visibility, setVisibility] = useState<"private" | "shared">("private");
  const [loaded, setLoaded] = useState(false);

  const existing = lesson.data?.reports.find((n) => n.studentId === studentId);
  useEffect(() => {
    if (lesson.data && !loaded) {
      if (existing) {
        setRatings(Object.fromEntries(existing.ratings.map((r) => [r.categoryId, r.rating])));
        setComment(existing.comment);
        setTip(existing.tipUrl ?? "");
        setVisibility(existing.visibility);
      }
      setLoaded(true);
    }
  }, [lesson.data, existing, loaded]);

  const refresh = () => Promise.all(["lesson", "student", "students"].map((k) => qc.invalidateQueries({ queryKey: [k] })));
  const save = useMutation({
    mutationFn: () =>
      api.saveNote(lessonId, studentId, {
        comment,
        visibility,
        tipUrl: tip.trim() || null,
        ratings: Object.entries(ratings).map(([categoryId, rating]): RatingDto => ({ categoryId, rating })),
      }),
    onSuccess: async () => {
      await refresh();
      router.back();
    },
  });
  const remove = useMutation({
    mutationFn: () => api.deleteNote(lessonId, studentId),
    onSuccess: async () => {
      await refresh();
      router.back();
    },
  });

  if (lesson.isLoading || cats.isLoading) return <Loading />;
  const l = lesson.data;
  const b = l?.bookings.find((x) => x.studentId === studentId);
  if (!l || !b) return <Screen>{lesson.error ? <ErrorView error={lesson.error} /> : <Body muted>—</Body>}</Screen>;

  return (
    <Screen testID="report-screen">
      <H2>{t("report.title")}</H2>
      <Body muted>
        {t("report.for", {
          name: `${b.firstName} ${b.lastName}`.trim(),
          session: l.sessionName,
          date: DateTime.fromISO(l.startsAt).setLocale("fr").toFormat("d LLLL"),
        })}
      </Body>
      <Card>
        <Body style={{ fontWeight: "700" }}>{t("report.ratings")}</Body>
        <Body muted style={{ fontSize: font.sm }}>
          {t("report.ratingsHelp")}
        </Body>
        {cats.data?.map((cat) => (
          <View key={cat.id} style={{ gap: space.xs }}>
            <Body style={{ fontWeight: ratings[cat.id] ? "700" : "400" }}>{cat.name}</Body>
            <Row style={{ gap: space.xs, flexWrap: "nowrap" }}>
              {[1, 2, 3, 4, 5].map((n) => {
                const selected = ratings[cat.id] === n;
                return (
                  <Pressable
                    key={n}
                    testID={`rate-${cat.name}-${n}`}
                    accessibilityRole="button"
                    accessibilityLabel={`${cat.name} ${n} sur 5`}
                    accessibilityState={{ selected }}
                    aria-selected={selected}
                    onPress={() => {
                      const next = { ...ratings };
                      if (selected) delete next[cat.id];
                      else next[cat.id] = n;
                      setRatings(next);
                    }}
                    style={{
                      flex: 1,
                      maxWidth: 56,
                      minHeight: 44,
                      borderRadius: radius.md,
                      alignItems: "center",
                      justifyContent: "center",
                      borderWidth: 1.5,
                      borderColor: selected ? c.primary : c.border,
                      backgroundColor: selected ? withAlpha(c.primary, 0.2) : "transparent",
                    }}
                  >
                    <Text style={{ color: c.text, fontWeight: selected ? "800" : "500", fontSize: font.md }}>{n}</Text>
                  </Pressable>
                );
              })}
            </Row>
          </View>
        ))}
      </Card>
      <Field label={t("report.comment")}>
        <Input
          testID="report-comment"
          value={comment}
          onChangeText={setComment}
          placeholder={t("report.commentPlaceholder")}
          multiline
          style={{ minHeight: 110, paddingTop: space.sm, textAlignVertical: "top" }}
        />
      </Field>
      <Body muted style={{ fontSize: font.sm }}>
        🎙️ {t("report.voiceLater")}
      </Body>
      <Field label={t("report.tip")}>
        <Input value={tip} onChangeText={setTip} placeholder="https://…" autoCapitalize="none" inputMode="url" />
      </Field>
      <Field label={t("report.visibility")} help={visibility === "shared" ? t("report.sharedHelp") : undefined}>
        <Segmented
          testID="report-visibility"
          value={visibility}
          onChange={setVisibility}
          options={[
            { value: "private", label: t("report.private") },
            { value: "shared", label: t("report.shared") },
          ]}
        />
      </Field>
      {save.error || remove.error ? <ErrorView error={save.error ?? remove.error} /> : null}
      <Button testID="save-report" title={t("report.save")} onPress={() => save.mutate()} loading={save.isPending} />
      {existing ? (
        <Button
          title={t("report.delete")}
          variant="ghost"
          onPress={async () => {
            if (await confirm(t("report.delete"))) remove.mutate();
          }}
        />
      ) : null}
    </Screen>
  );
}
