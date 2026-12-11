import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useApi } from "../../lib/auth";
import { pickChatExport } from "../../lib/files";
import { Body, Button, Card, Checkbox, Chip, ErrorView, Field, H2, Input, Loading, Row, Segmented } from "../ui";

/** The coach's style learnt from his WhatsApp history, in plain French, editable. Import of chat exports. */
export function StyleTab() {
  const { t } = useTranslation();
  const api = useApi();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["wa-style"], queryFn: api.waStyle });
  const [notes, setNotes] = useState("");
  const [consent, setConsent] = useState(false);
  const [file, setFile] = useState<{ name: string; text?: string; zipBase64?: string } | null>(null);
  const [authors, setAuthors] = useState<{ name: string; count: number }[] | null>(null);
  const [result, setResult] = useState<string | null>(null);
  useEffect(() => {
    if (q.data) setNotes(q.data.profile.notes);
  }, [q.data]);
  const refresh = () => qc.invalidateQueries({ queryKey: ["wa-style"] });
  const save = useMutation({ mutationFn: api.updateWaStyle, onSuccess: refresh });
  const imp = useMutation({
    mutationFn: (coachName?: string) => api.waImportHistory({ ...file!, coachName, consent: true }),
    onSuccess: (r) => {
      if ("needsCoachName" in r) {
        setAuthors(r.authors);
        return;
      }
      setAuthors(null);
      setFile(null);
      setResult(t("whatsapp.importDone", { messages: r.messages, pairs: r.pairs }));
      refresh();
    },
  });
  const pick = async () => {
    const f = await pickChatExport();
    if (f) {
      setFile(f);
      setAuthors(null);
      setResult(null);
    }
  };

  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorView error={q.error} onRetry={q.refetch} />;
  const s = q.data;
  return (
    <>
      <Card testID="wa-style">
        <H2>{t("whatsapp.styleTitle")}</H2>
        {!s.learnt ? <Body muted>{t("whatsapp.styleEmpty")}</Body> : null}
        {s.description.map((l) => (
          <Body key={l}>• {l}</Body>
        ))}
        <Body muted>{t("whatsapp.styleExamples", { count: s.examples, live: s.liveExamples })}</Body>
        <Field label={t("whatsapp.address")}>
          <Segmented
            value={s.profile.address}
            onChange={(v) => save.mutate({ address: v })}
            options={[
              { value: "tu", label: t("whatsapp.tu") },
              { value: "vous", label: t("whatsapp.vous") },
            ]}
          />
        </Field>
        <Field label={t("whatsapp.emojis")}>
          <Row style={{ flexWrap: "wrap" }}>
            {["🎾", "💪", "👍", "🔥", "😉", "🙏"].map((e) => {
              const on = s.profile.emojis.includes(e);
              return <Chip key={e} label={e} selected={on} onPress={() => save.mutate({ emojis: on ? s.profile.emojis.filter((x) => x !== e) : [...s.profile.emojis, e] })} />;
            })}
          </Row>
        </Field>
        <Field label={t("whatsapp.rulesForAgent")} help={t("whatsapp.rulesForAgentHelp")}>
          <Input multiline value={notes} onChangeText={setNotes} style={{ minHeight: 80 }} />
        </Field>
        <Button title={t("common.save")} variant="secondary" onPress={() => save.mutate({ notes })} loading={save.isPending} />
      </Card>

      <Card>
        <H2>{t("whatsapp.importTitle")}</H2>
        <Body muted>{t("whatsapp.importHelp")}</Body>
        <Body muted>{t("whatsapp.importSteps")}</Body>
        <Button title={file ? file.name : t("whatsapp.pickFile")} variant="secondary" onPress={pick} />
        <Checkbox label={t("whatsapp.importConsent")} checked={consent} onChange={setConsent} />
        <Body muted>{t("whatsapp.importPrivacy")}</Body>
        {authors ? (
          <>
            <Body>{t("whatsapp.whoAreYou")}</Body>
            <Row style={{ flexWrap: "wrap" }}>
              {authors.map((a) => (
                <Chip key={a.name} label={`${a.name} (${a.count})`} onPress={() => imp.mutate(a.name)} />
              ))}
            </Row>
          </>
        ) : (
          <Button title={t("whatsapp.analyse")} onPress={() => imp.mutate(undefined)} disabled={!file || !consent} loading={imp.isPending} />
        )}
        {result ? <Body testID="wa-import-result">{result}</Body> : null}
        {imp.error ? <ErrorView error={imp.error} /> : null}
        {s.imports.map((i) => (
          <Body key={i.createdAt} muted>
            {t(`whatsapp.importSource.${i.source}`)} · {t("whatsapp.importDone", { messages: i.messages, pairs: i.pairs })}
          </Body>
        ))}
      </Card>
    </>
  );
}
