import { formatEuros } from "@padelcoach/core";
import type { LessonBookingDto } from "@padelcoach/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { router, useLocalSearchParams } from "expo-router";
import { DateTime } from "luxon";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Pressable } from "react-native";
import { confirm } from "../../components/confirm";
import { Badge, Body, Button, Card, Chip, ErrorView, Field, H2, Input, Loading, Row, Screen } from "../../components/ui";
import { useApi } from "../../lib/auth";
import { copy } from "../../lib/public";

export default function LessonDetail() {
  const { t } = useTranslation();
  const api = useApi();
  const qc = useQueryClient();
  const { id } = useLocalSearchParams<{ id: string }>();
  const lesson = useQuery({ queryKey: ["lesson", id], queryFn: () => api.lesson(id) });
  const students = useQuery({ queryKey: ["students"], queryFn: api.listStudents });
  const [reason, setReason] = useState("");
  const [adding, setAdding] = useState(false);
  const [payingId, setPayingId] = useState<string | null>(null);

  const refresh = () => Promise.all(["agenda", "lessons", "lesson", "payments-due", "payments-month", "students"].map((k) => qc.invalidateQueries({ queryKey: [k] })));
  const run = useMutation({ mutationFn: (fn: () => Promise<unknown>) => fn(), onSuccess: refresh });

  if (lesson.isLoading) return <Loading />;
  const l = lesson.data;
  if (!l) return <Screen>{lesson.error ? <ErrorView error={lesson.error} /> : <Body muted>Cours introuvable.</Body>}</Screen>;

  const start = DateTime.fromISO(l.startsAt).setLocale("fr");
  const active = l.bookings.filter((b) => b.status !== "cancelled");
  const open = l.status !== "cancelled" && l.status !== "completed";
  const enrolled = new Set(active.map((b) => b.studentId));

  const paymentLabel = (b: LessonBookingDto) =>
    b.paymentStatus === "paid" && b.paidWith
      ? `${t("agenda.lesson.payment.paid")} (${t(`agenda.lesson.paidWith.${b.paidWith}`)})`
      : t(`agenda.lesson.payment.${b.paymentStatus}`);

  return (
    <Screen testID="lesson-detail">
      <H2>{l.sessionName}</H2>
      <Body style={{ textTransform: "capitalize" }}>
        {start.toFormat("cccc d LLLL · HH:mm")} – {DateTime.fromISO(l.endsAt).toFormat("HH:mm")}
      </Body>
      <Body muted>
        {l.centerName} · {t(`agenda.lesson.status.${l.status}`)} · {t("agenda.lesson.court")} : {t(`agenda.lesson.courtStatus.${l.courtStatus}`)}
      </Body>
      {l.cancelReason ? <Body muted>{l.cancelReason}</Body> : null}

      <Card>
        <Row style={{ justifyContent: "space-between" }}>
          <Body style={{ fontWeight: "700" }}>{t("agenda.lesson.students")}</Body>
          {l.maxStudents > 1 ? <Body muted>{t("agenda.lesson.seats", { booked: active.length, max: l.maxStudents })}</Body> : null}
        </Row>
        {l.maxStudents > 1 && l.minStudents > 1 ? <Body muted>{t("agenda.lesson.minStudents", { min: l.minStudents })}</Body> : null}
        {l.bookings.length === 0 ? <Body muted>{t("agenda.lesson.noStudents")}</Body> : null}
        {l.bookings.map((b) => (
          <Card key={b.id} testID="lesson-booking" style={{ opacity: b.status === "cancelled" && !b.lateCancel ? 0.6 : 1 }}>
            <Row style={{ justifyContent: "space-between" }}>
              <Pressable accessibilityRole="link" onPress={() => router.push(`/students/${b.studentId}` as never)}>
                <Body style={{ fontWeight: "700", textDecorationLine: "underline" }}>
                  {b.firstName} {b.lastName}
                </Body>
              </Pressable>
              <Body>{formatEuros(b.priceCents)}</Body>
            </Row>
            <Row>
              <Badge
                label={t(`agenda.lesson.bookingStatus.${b.status}`)}
                tone={b.status === "attended" || b.status === "booked" ? "success" : b.status === "pending_payment" ? "warning" : "muted"}
              />
              <Badge label={paymentLabel(b)} tone={b.paymentStatus === "paid" ? "success" : b.paymentStatus === "pending" ? "warning" : "muted"} />
              {b.lateCancel ? <Badge label={t("agenda.lesson.lateCancel")} tone="danger" /> : null}
            </Row>
            {b.phone ? <Body muted>{b.phone}</Body> : null}
            <Row>
              {b.status !== "cancelled" && b.status !== "pending_payment" && b.paymentStatus === "pending" ? (
                <Button testID="mark-paid" title={t("agenda.lesson.markPaid")} onPress={() => setPayingId(payingId === b.id ? null : b.id)} />
              ) : null}
              {b.status === "cancelled" && b.lateCancel && b.paymentStatus === "pending" ? (
                <Button title={t("agenda.lesson.markPaid")} onPress={() => setPayingId(payingId === b.id ? null : b.id)} />
              ) : null}
              {b.paymentStatus === "paid" && b.paidWith && !["stripe", "fake"].includes(b.paidWith) ? (
                <Button title={t("agenda.lesson.markUnpaid")} variant="ghost" onPress={() => run.mutate(() => api.markUnpaid(b.id))} />
              ) : null}
              {b.status === "booked" || b.status === "attended" || b.status === "no_show" ? (
                <>
                  <Chip label={t("agenda.lesson.attended")} selected={b.status === "attended"} onPress={() => run.mutate(() => api.setAttendance(b.id, b.status === "attended" ? "booked" : "attended"))} />
                  <Chip label={t("agenda.lesson.noShow")} selected={b.status === "no_show"} onPress={() => run.mutate(() => api.setAttendance(b.id, b.status === "no_show" ? "booked" : "no_show"))} />
                </>
              ) : null}
            </Row>
            {payingId === b.id ? (
              <Field label={t("agenda.lesson.markPaidHow")}>
                <Row>
                  {(
                    [
                      ["cash", t("agenda.lesson.cash")],
                      ["card_on_site", t("agenda.lesson.card")],
                      ["transfer", t("agenda.lesson.transfer")],
                    ] as const
                  ).map(([m, label]) => (
                    <Button key={m} testID={`paid-${m}`} title={label} variant="secondary" onPress={() => run.mutate(() => api.markPaid(b.id, m).then(() => setPayingId(null)))} />
                  ))}
                </Row>
              </Field>
            ) : null}
            {b.status !== "cancelled" && b.status !== "pending_payment" ? (
              <Button
                testID="write-report"
                title={l.reports.some((n) => n.studentId === b.studentId) ? t("report.edit") : t("report.write")}
                variant="secondary"
                onPress={() => router.push(`/report/${l.id}/${b.studentId}` as never)}
              />
            ) : null}
            {b.status !== "cancelled" ? (
              <Row>
                <Button
                  title={t("agenda.lesson.copyLink")}
                  variant="ghost"
                  onPress={() => run.mutate(async () => copy((await api.bookingLink(b.id)).url))}
                />
                {open ? (
                  <Button
                    title={t("agenda.lesson.removeStudent")}
                    variant="ghost"
                    onPress={async () => {
                      if (await confirm(t("agenda.lesson.removeConfirm", { name: b.firstName }))) run.mutate(() => api.cancelBookingAsCoach(b.id));
                    }}
                  />
                ) : null}
              </Row>
            ) : null}
          </Card>
        ))}
        {open && active.length < l.maxStudents ? (
          adding ? (
            <Field label={t("agenda.lesson.pickStudent")}>
              <Row>
                {(students.data ?? [])
                  .filter((s) => !enrolled.has(s.id))
                  .map((s) => (
                    <Chip
                      key={s.id}
                      label={`${s.firstName} ${s.lastName}`}
                      onPress={() => run.mutate(() => api.addStudentToLesson(l.id, s.id).then(() => setAdding(false)))}
                    />
                  ))}
              </Row>
            </Field>
          ) : (
            <Button testID="add-student" title={t("agenda.lesson.addStudent")} variant="secondary" onPress={() => setAdding(true)} />
          )
        ) : null}
      </Card>

      {run.error ? <ErrorView error={run.error} /> : null}
      {open && l.courtStatus !== "booked" ? (
        <Button title={t("agenda.lesson.markCourtBooked")} variant="secondary" onPress={() => run.mutate(() => api.updateLesson(l.id, { courtStatus: "booked" }))} />
      ) : null}
      {open ? (
        <Card>
          {active.length ? (
            <Field label={t("agenda.lesson.cancelReason")}>
              <Input value={reason} onChangeText={setReason} maxLength={200} />
            </Field>
          ) : null}
          <Button
            testID="cancel-lesson"
            title={t("agenda.lesson.cancel")}
            variant="danger"
            onPress={async () => {
              if (await confirm(active.length ? t("agenda.lesson.cancelConfirmStudents") : t("agenda.lesson.cancelConfirm"))) {
                await run.mutateAsync(() => api.cancelLesson(l.id, reason.trim() || undefined));
                router.back();
              }
            }}
          />
        </Card>
      ) : null}
    </Screen>
  );
}
