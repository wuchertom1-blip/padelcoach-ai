import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { router, useLocalSearchParams } from "expo-router";
import { DateTime } from "luxon";
import { useTranslation } from "react-i18next";
import { confirm } from "../../components/confirm";
import { Body, Button, Card, ErrorView, H2, Loading, Row, Screen } from "../../components/ui";
import { useApi } from "../../lib/auth";

export default function LessonDetail() {
  const { t } = useTranslation();
  const api = useApi();
  const qc = useQueryClient();
  const { id } = useLocalSearchParams<{ id: string }>();
  // The agenda cache already holds the lesson; fetch its week for bookings.
  const cached = qc
    .getQueriesData<{ lessons: { id: string; startsAt: string }[] }>({ queryKey: ["agenda"] })
    .flatMap(([, d]) => d?.lessons ?? [])
    .find((l) => l.id === id);
  const day = cached ? DateTime.fromISO(cached.startsAt) : DateTime.now();
  const lessons = useQuery({
    queryKey: ["lessons", day.toISODate()],
    queryFn: () => api.listLessons(day.startOf("day").toUTC().toISO()!, day.endOf("day").toUTC().toISO()!),
  });
  const centers = useQuery({ queryKey: ["centers"], queryFn: api.listCenters });
  const types = useQuery({ queryKey: ["session-types"], queryFn: api.listSessionTypes });
  const lesson = lessons.data?.find((l) => l.id === id);

  const refresh = () => Promise.all(["agenda", "lessons"].map((k) => qc.invalidateQueries({ queryKey: [k] })));
  const update = useMutation({
    mutationFn: (patch: Parameters<typeof api.updateLesson>[1]) => api.updateLesson(id, patch),
    onSuccess: refresh,
  });

  if (lessons.isLoading) return <Loading />;
  if (!lesson) return <Screen>{lessons.error ? <ErrorView error={lessons.error} /> : <Body muted>Cours introuvable.</Body>}</Screen>;
  const center = centers.data?.find((c) => c.id === lesson.centerId);
  const type = types.data?.find((s) => s.id === lesson.sessionTypeId);
  const start = DateTime.fromISO(lesson.startsAt).setLocale("fr");
  return (
    <Screen testID="lesson-detail">
      <H2>{type?.name ?? t("agenda.lesson.title")}</H2>
      <Body>
        {start.toFormat("cccc d LLLL · HH:mm")} – {DateTime.fromISO(lesson.endsAt).toFormat("HH:mm")}
      </Body>
      <Body muted>
        {center?.name} · {t(`agenda.lesson.status.${lesson.status}`)} · {t("agenda.lesson.court")} : {t(`agenda.lesson.courtStatus.${lesson.courtStatus}`)}
      </Body>
      <Card>
        <Body style={{ fontWeight: "700" }}>{t("agenda.lesson.students")}</Body>
        {lesson.bookings?.length ? (
          lesson.bookings.map((b) => (
            <Row key={b.studentId}>
              <Body>
                {b.firstName} {b.lastName}
              </Body>
              <Body muted>· {b.paymentStatus === "paid" ? "payé ✓" : "à encaisser"}</Body>
            </Row>
          ))
        ) : (
          <Body muted>{t("agenda.lesson.noStudents")}</Body>
        )}
      </Card>
      {update.error ? <ErrorView error={update.error} /> : null}
      {lesson.status !== "cancelled" && lesson.courtStatus !== "booked" ? (
        <Button title={t("agenda.lesson.markCourtBooked")} variant="secondary" onPress={() => update.mutate({ courtStatus: "booked" })} loading={update.isPending} />
      ) : null}
      {lesson.status !== "cancelled" && lesson.status !== "completed" ? (
        <Button
          testID="cancel-lesson"
          title={t("agenda.lesson.cancel")}
          variant="danger"
          onPress={async () => {
            if (await confirm(t("agenda.lesson.cancelConfirm"))) {
              await update.mutateAsync({ status: "cancelled" });
              router.back();
            }
          }}
        />
      ) : null}
    </Screen>
  );
}
