import { formatEuros } from "@padelcoach/core";
import type { StudentFileDto } from "@padelcoach/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Stack, router, useLocalSearchParams } from "expo-router";
import { DateTime } from "luxon";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Linking, View, useWindowDimensions } from "react-native";
import { ColumnChart, Radar, RatingDots, Sparkline } from "../../components/charts";
import { Badge, Body, Button, Card, Checkbox, Chip, ErrorView, Field, H1, H2, Input, Loading, Row, Screen, Segmented } from "../../components/ui";
import { useApi } from "../../lib/auth";
import { font, space, useColors } from "../../lib/theme";

type Tab = "follow" | "history" | "stats";

export default function StudentFile() {
  const { t } = useTranslation();
  const api = useApi();
  const { id } = useLocalSearchParams<{ id: string }>();
  const file = useQuery({ queryKey: ["student", id], queryFn: () => api.student(id) });
  const [tab, setTab] = useState<Tab>("follow");
  const { width } = useWindowDimensions();

  if (file.isLoading) return <Loading />;
  if (!file.data) return <Screen>{file.error ? <ErrorView error={file.error} onRetry={file.refetch} /> : null}</Screen>;
  const d = file.data;
  const s = d.student;
  const phone = s.phone?.replace(/[^\d+]/g, "");
  const details = [
    s.level !== null ? t("students.level", { level: s.level.toFixed(1) }) : null,
    s.dominantHand ? t(s.dominantHand === "right" ? "students.handRight" : "students.handLeft") : null,
    s.side ? t(`students.side${s.side === "drive" ? "Drive" : s.side === "backhand" ? "Backhand" : "Both"}`) : null,
  ].filter(Boolean);

  return (
    <Screen testID="student-file">
      <Stack.Screen
        options={{
          title: `${s.firstName} ${s.lastName}`.trim(),
          headerRight: () => <Button title={t("common.edit")} variant="ghost" onPress={() => router.push(`/students/edit/${s.id}` as never)} />,
        }}
      />
      <View style={{ gap: space.xs }}>
        <H1>
          {s.firstName} {s.lastName}
        </H1>
        {details.length ? <Body muted>{details.join(" · ")}</Body> : null}
        {s.goals ? <Body>🎯 {s.goals}</Body> : null}
      </View>
      <Row>
        {phone ? <Button title={t("students.call")} variant="secondary" onPress={() => Linking.openURL(`tel:${phone}`)} /> : null}
        {phone && s.whatsappConsentAt ? (
          <Button title={t("students.whatsapp")} variant="secondary" onPress={() => Linking.openURL(`https://wa.me/${phone.replace("+", "")}`)} />
        ) : null}
        {s.email ? <Button title={t("students.mail")} variant="secondary" onPress={() => Linking.openURL(`mailto:${s.email}`)} /> : null}
      </Row>
      <Segmented<Tab>
        testID="student-tabs"
        value={tab}
        onChange={setTab}
        options={[
          { value: "follow", label: t("students.tabs.follow") },
          { value: "history", label: t("students.tabs.history") },
          { value: "stats", label: t("students.tabs.stats") },
        ]}
      />
      {tab === "follow" ? <Follow d={d} wide={width >= 900} /> : null}
      {tab === "history" ? <History d={d} /> : null}
      {tab === "stats" ? <Stats d={d} /> : null}
    </Screen>
  );
}

function Follow({ d, wide }: { d: StudentFileDto; wide: boolean }) {
  const { t } = useTranslation();
  const catName = (id: string) => d.categories.find((c) => c.id === id)?.name ?? "?";
  return (
    <View style={{ gap: space.lg, flexDirection: wide ? "row" : "column", alignItems: "flex-start" }}>
      <View style={{ gap: space.lg, flex: 1, width: "100%" }}>
        <Progress d={d} />
        <Card>
          <H2>{t("students.notes.title")}</H2>
          {d.notes.length === 0 ? <Body muted>{t("students.notes.empty")}</Body> : null}
          {d.notes.slice(0, 8).map((n) => (
            <Card key={n.id} testID="student-note" onPress={() => router.push(`/report/${n.lessonId}/${d.student.id}` as never)}>
              <Row style={{ justifyContent: "space-between" }}>
                <Body style={{ fontWeight: "600" }}>
                  {DateTime.fromISO(n.startsAt!).setLocale("fr").toFormat("d LLL")} · {n.sessionName}
                </Body>
                <Badge label={n.visibility === "shared" ? t("students.notes.shared") : t("students.notes.private")} tone={n.visibility === "shared" ? "success" : "muted"} />
              </Row>
              {n.comment ? <Body>{n.comment}</Body> : null}
              <Row>
                {n.ratings.map((r) => (
                  <Row key={r.categoryId} style={{ gap: space.xs }}>
                    <Body muted>{catName(r.categoryId)}</Body>
                    <RatingDots value={r.rating} />
                  </Row>
                ))}
              </Row>
            </Card>
          ))}
        </Card>
      </View>
      <View style={{ gap: space.lg, flex: 1, width: "100%" }}>
        <Goals d={d} />
        <Plan d={d} />
      </View>
    </View>
  );
}

function Progress({ d }: { d: StudentFileDto }) {
  const { t } = useTranslation();
  const catName = (id: string) => d.categories.find((c) => c.id === id)?.name ?? "?";
  const axes = d.progress.slice(0, 8).map((p) => ({ label: catName(p.categoryId), current: p.current, start: p.start }));
  return (
    <Card testID="progress-card">
      <H2>{t("students.progress.title")}</H2>
      {d.progress.length === 0 ? <Body muted>{t("students.progress.empty")}</Body> : null}
      {axes.length >= 3 ? (
        <Radar axes={axes} labels={{ current: t("students.progress.radarCurrent"), start: t("students.progress.radarStart") }} testID="radar" />
      ) : null}
      {d.progress.map((p) => (
        <Row key={p.categoryId} style={{ justifyContent: "space-between", flexWrap: "nowrap" }}>
          <View style={{ flex: 1 }}>
            <Body style={{ fontWeight: "600" }}>{catName(p.categoryId)}</Body>
            <Body muted>
              {t("students.progress.ratings", { count: p.count })} · {t("students.progress.from", { value: p.start.toFixed(1) })}
            </Body>
          </View>
          <Sparkline values={p.timeline.map((x) => x.average)} />
          <Body style={{ fontWeight: "700", width: 40, textAlign: "right" }}>{p.current.toFixed(1)}</Body>
        </Row>
      ))}
    </Card>
  );
}

function Goals({ d }: { d: StudentFileDto }) {
  const { t } = useTranslation();
  const api = useApi();
  const qc = useQueryClient();
  const c = useColors();
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const refresh = () => qc.invalidateQueries({ queryKey: ["student", d.student.id] });
  const add = useMutation({
    mutationFn: () => api.createGoal(d.student.id, { title: title.trim(), dueDate: /^\d{4}-\d{2}-\d{2}$/.test(due) ? due : null }),
    onSuccess: async () => {
      setTitle("");
      setDue("");
      await refresh();
    },
  });
  const toggle = useMutation({ mutationFn: (g: { id: string; achieved: boolean }) => api.updateGoal(g.id, { achieved: g.achieved }), onSuccess: refresh });
  const today = DateTime.now().toISODate()!;
  return (
    <Card testID="goals-card">
      <H2>{t("students.goal.title")}</H2>
      {d.goals.length === 0 ? <Body muted>{t("students.goal.empty")}</Body> : null}
      {d.goals.map((g) => (
        <View key={g.id}>
          <Checkbox label={g.title} checked={Boolean(g.achievedAt)} onChange={(v) => toggle.mutate({ id: g.id, achieved: v })} />
          {g.dueDate && !g.achievedAt ? (
            <Body muted style={{ marginLeft: 36, color: g.dueDate < today ? c.danger : c.textMuted, fontSize: font.sm }}>
              {t("students.goal.dueOn", { date: DateTime.fromISO(g.dueDate).setLocale("fr").toFormat("d LLL yyyy") })}
              {g.dueDate < today ? ` · ${t("students.goal.overdue")}` : ""}
            </Body>
          ) : null}
        </View>
      ))}
      <Input testID="goal-title" value={title} onChangeText={setTitle} placeholder={t("students.goal.placeholder")} />
      <Field label={t("students.goal.due")}>
        <Input value={due} onChangeText={setDue} placeholder="2027-06-30" style={{ width: 160 }} />
      </Field>
      {add.error ? <ErrorView error={add.error} /> : null}
      <Button testID="add-goal" title={t("students.goal.add")} variant="secondary" disabled={!title.trim()} onPress={() => add.mutate()} loading={add.isPending} />
    </Card>
  );
}

function Plan({ d }: { d: StudentFileDto }) {
  const { t } = useTranslation();
  const api = useApi();
  const qc = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [sessions, setSessions] = useState<{ title: string; categoryIds: string[] }[]>([{ title: "", categoryIds: [] }]);
  const [newSession, setNewSession] = useState("");
  const refresh = () => qc.invalidateQueries({ queryKey: ["student", d.student.id] });
  const active = d.categories.filter((c) => !c.archivedAt);
  const catName = (id: string) => d.categories.find((c) => c.id === id)?.name ?? "?";
  const create = useMutation({
    mutationFn: () => api.createPlan(d.student.id, { title: name.trim(), sessions: sessions.filter((s) => s.title.trim()) }),
    onSuccess: async () => {
      setCreating(false);
      setName("");
      setSessions([{ title: "", categoryIds: [] }]);
      await refresh();
    },
  });
  const run = useMutation({ mutationFn: (fn: () => Promise<unknown>) => fn(), onSuccess: refresh });
  const plan = d.plans[0];
  return (
    <Card testID="plan-card">
      <H2>{t("students.plan.title")}</H2>
      {plan ? (
        <>
          <Body style={{ fontWeight: "700" }}>{plan.title}</Body>
          {plan.sessions.map((s) => (
            <View key={s.id}>
              <Checkbox label={s.title} checked={Boolean(s.doneAt)} onChange={(v) => run.mutate(() => api.updatePlannedSession(s.id, { done: v }))} />
              {s.categoryIds.length ? <Body muted style={{ marginLeft: 36, fontSize: font.sm }}>{s.categoryIds.map(catName).join(" · ")}</Body> : null}
            </View>
          ))}
          <Row style={{ flexWrap: "nowrap" }}>
            <Input
              value={newSession}
              onChangeText={setNewSession}
              placeholder={t("students.plan.sessionPlaceholder", { n: plan.sessions.length + 1 })}
              style={{ flex: 1 }}
            />
            <Button
              title="+"
              variant="secondary"
              disabled={!newSession.trim()}
              onPress={() => run.mutate(() => api.addPlannedSession(plan.id, { title: newSession.trim(), categoryIds: [] }).then(() => setNewSession("")))}
            />
          </Row>
          <Checkbox label={t("students.plan.shared")} checked={plan.shared} onChange={(v) => run.mutate(() => api.updatePlan(plan.id, { shared: v }))} />
          <Button title={t("students.plan.archive")} variant="ghost" onPress={() => run.mutate(() => api.updatePlan(plan.id, { archived: true }))} />
        </>
      ) : creating ? (
        <>
          <Field label={t("students.plan.name")}>
            <Input testID="plan-name" value={name} onChangeText={setName} placeholder={t("students.plan.namePlaceholder")} />
          </Field>
          {sessions.map((s, i) => (
            <View key={i} style={{ gap: space.xs }}>
              <Input
                testID={`plan-session-${i}`}
                value={s.title}
                onChangeText={(v) => setSessions(sessions.map((x, j) => (j === i ? { ...x, title: v } : x)))}
                placeholder={t("students.plan.sessionPlaceholder", { n: i + 1 })}
              />
              <Row>
                {active.map((c) => (
                  <Chip
                    key={c.id}
                    label={c.name}
                    selected={s.categoryIds.includes(c.id)}
                    onPress={() =>
                      setSessions(
                        sessions.map((x, j) =>
                          j === i ? { ...x, categoryIds: x.categoryIds.includes(c.id) ? x.categoryIds.filter((y) => y !== c.id) : [...x.categoryIds, c.id] } : x,
                        ),
                      )
                    }
                  />
                ))}
              </Row>
            </View>
          ))}
          <Button title={t("students.plan.addSession")} variant="ghost" onPress={() => setSessions([...sessions, { title: "", categoryIds: [] }])} />
          {create.error ? <ErrorView error={create.error} /> : null}
          <Button testID="save-plan" title={t("common.save")} disabled={!name.trim()} onPress={() => create.mutate()} loading={create.isPending} />
        </>
      ) : (
        <>
          <Body muted>{t("students.plan.empty")}</Body>
          <Button testID="create-plan" title={t("students.plan.create")} variant="secondary" onPress={() => setCreating(true)} />
        </>
      )}
      {run.error ? <ErrorView error={run.error} /> : null}
    </Card>
  );
}

function History({ d }: { d: StudentFileDto }) {
  const { t } = useTranslation();
  if (d.history.length === 0) return <Body muted>{t("students.history.empty")}</Body>;
  const now = new Date().toISOString();
  return (
    <View style={{ gap: space.sm }}>
      {d.history.map((h) => {
        const past = h.startsAt <= now;
        return (
          <Card key={h.bookingId} testID="history-row" onPress={() => router.push(`/lesson/${h.lessonId}` as never)}>
            <Row style={{ justifyContent: "space-between" }}>
              <Body style={{ fontWeight: "600", textTransform: "capitalize" }}>
                {DateTime.fromISO(h.startsAt).setLocale("fr").toFormat("ccc d LLL yyyy · HH:mm")}
              </Body>
              <Body muted>{formatEuros(h.priceCents)}</Body>
            </Row>
            <Body muted>
              {h.sessionName} · {h.centerName}
            </Body>
            <Row>
              <Badge
                label={t(`agenda.lesson.bookingStatus.${h.status}`)}
                tone={h.status === "attended" ? "success" : h.status === "no_show" || (h.status === "cancelled" && h.lateCancel) ? "danger" : "muted"}
              />
              <Badge label={t(`agenda.lesson.payment.${h.paymentStatus}`)} tone={h.paymentStatus === "paid" ? "success" : h.paymentStatus === "pending" ? "warning" : "muted"} />
              {past && h.status !== "cancelled" ? (
                <Button
                  testID="history-report"
                  title={h.noteId ? t("report.edit") : t("report.write")}
                  variant={h.noteId ? "ghost" : "secondary"}
                  onPress={() => router.push(`/report/${h.lessonId}/${d.student.id}` as never)}
                />
              ) : null}
            </Row>
          </Card>
        );
      })}
    </View>
  );
}

function Tile({ label, value, testID }: { label: string; value: string; testID?: string }) {
  const c = useColors();
  return (
    <Card style={{ flexGrow: 1, flexBasis: 140, gap: 2 }} testID={testID}>
      <Body muted style={{ fontSize: font.sm }}>
        {label}
      </Body>
      <Body style={{ fontSize: font.xl, fontWeight: "700", color: c.text }}>{value}</Body>
    </Card>
  );
}

function Stats({ d }: { d: StudentFileDto }) {
  const { t } = useTranslation();
  const s = d.stats;
  return (
    <View style={{ gap: space.lg }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}>
        <Tile testID="stat-lessons" label={t("students.stats.lessons")} value={String(s.lessonsDone)} />
        <Tile label={t("students.stats.perMonth")} value={s.lessonsPerMonth.toLocaleString("fr-FR")} />
        <Tile label={t("students.stats.seniority")} value={t("students.stats.seniorityValue", { count: s.seniorityDays })} />
        <Tile label={t("students.stats.upcoming")} value={String(s.upcoming)} />
        <Tile label={t("students.stats.paid")} value={formatEuros(s.paidCents)} />
        <Tile label={t("students.stats.due")} value={formatEuros(s.dueCents)} />
        <Tile label={t("students.stats.cancelRate")} value={`${Math.round(s.cancellationRate * 100)} %`} />
      </View>
      <Card>
        <H2>{t("students.stats.monthly")}</H2>
        <ColumnChart
          testID="monthly-chart"
          data={s.perMonth.map((m) => {
            const dt = DateTime.fromFormat(m.month, "yyyy-MM").setLocale("fr");
            return { label: dt.toFormat("LLL").replace(".", ""), detail: dt.toFormat("LLLL yyyy"), value: m.count };
          })}
          unit={(v) => t("students.stats.monthlyUnit", { count: v })}
        />
      </Card>
    </View>
  );
}
