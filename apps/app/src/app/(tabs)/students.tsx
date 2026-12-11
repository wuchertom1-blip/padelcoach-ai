import { useQuery } from "@tanstack/react-query";
import { DateTime } from "luxon";
import { useTranslation } from "react-i18next";
import { Body, Card, Empty, ErrorView, Loading, Row, Screen } from "../../components/ui";
import { useApi } from "../../lib/auth";

export default function StudentsScreen() {
  const { t } = useTranslation();
  const api = useApi();
  const q = useQuery({ queryKey: ["students"], queryFn: api.listStudents });
  if (q.isLoading) return <Loading />;
  return (
    <Screen testID="students-screen">
      {q.error ? <ErrorView error={q.error} onRetry={q.refetch} /> : null}
      <Body muted>{t("students.phase3")}</Body>
      {q.data?.length === 0 ? <Empty text={t("students.empty")} /> : null}
      {q.data?.map((s) => (
        <Card key={s.id}>
          <Body style={{ fontWeight: "700" }}>
            {s.firstName} {s.lastName}
          </Body>
          <Row>
            {s.level !== null ? <Body muted>{t("students.level", { level: s.level.toFixed(1) })}</Body> : null}
            <Body muted>· {t("students.lessons", { count: s.lessonCount })}</Body>
            {s.lastLessonAt ? (
              <Body muted>· {t("students.lastLesson", { date: DateTime.fromISO(s.lastLessonAt).setLocale("fr").toRelative() })}</Body>
            ) : null}
          </Row>
        </Card>
      ))}
    </Screen>
  );
}
