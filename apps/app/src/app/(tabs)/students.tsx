import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { DateTime } from "luxon";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Body, Button, Card, Empty, ErrorView, Input, Loading, Row, Screen } from "../../components/ui";
import { useApi } from "../../lib/auth";

const norm = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

export default function StudentsScreen() {
  const { t } = useTranslation();
  const api = useApi();
  const q = useQuery({ queryKey: ["students"], queryFn: api.listStudents });
  const [search, setSearch] = useState("");
  if (q.isLoading) return <Loading />;
  const list = (q.data ?? []).filter((s) => !search || norm(`${s.firstName} ${s.lastName} ${s.phone ?? ""}`).includes(norm(search)));
  return (
    <Screen testID="students-screen">
      {q.error ? <ErrorView error={q.error} onRetry={q.refetch} /> : null}
      <Row style={{ flexWrap: "nowrap" }}>
        <Input testID="student-search" value={search} onChangeText={setSearch} placeholder={t("students.search")} style={{ flex: 1 }} />
        <Button testID="add-student" title="+" onPress={() => router.push("/students/edit/new" as never)} />
      </Row>
      {q.data?.length === 0 ? <Empty text={t("students.empty")} /> : null}
      {list.map((s) => (
        <Card key={s.id} testID={`student-${s.firstName} ${s.lastName}`} onPress={() => router.push(`/students/${s.id}` as never)}>
          <Body style={{ fontWeight: "700" }}>
            {s.firstName} {s.lastName}
          </Body>
          <Row>
            {s.level !== null ? <Body muted>{t("students.level", { level: s.level.toFixed(1) })} ·</Body> : null}
            <Body muted>{t("students.lessons", { count: s.lessonCount })}</Body>
            {s.nextLessonAt ? (
              <Body muted>· {t("students.nextLesson", { date: DateTime.fromISO(s.nextLessonAt).setLocale("fr").toFormat("ccc d LLL HH:mm") })}</Body>
            ) : s.lastLessonAt ? (
              <Body muted>· {t("students.lastLesson", { date: DateTime.fromISO(s.lastLessonAt).setLocale("fr").toRelative() })}</Body>
            ) : null}
          </Row>
        </Card>
      ))}
    </Screen>
  );
}
