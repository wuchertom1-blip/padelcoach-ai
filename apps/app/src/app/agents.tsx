import type { CustomAgentDto } from "@padelcoach/api-client";
import type { CustomAgentInput } from "@padelcoach/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { confirm } from "../components/confirm";
import { Badge, Body, Button, Card, Checkbox, Chip, Empty, ErrorView, Field, H2, Input, Loading, Row, Screen, Segmented } from "../components/ui";
import { useApi } from "../lib/auth";

type Audience = "app" | "students";
const blank: CustomAgentInput = { name: "", templateKey: null, address: "tu", emojis: true, instructions: "", tools: [], channels: ["app"], enabled: true };

/** The coach's own agents: from a template or from scratch (name, tone, instructions, tools, channels). */
export default function AgentsScreen() {
  const { t } = useTranslation();
  const api = useApi();
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ["custom-agents"], queryFn: api.customAgents });
  const templates = useQuery({ queryKey: ["agent-templates"], queryFn: api.agentTemplates });
  const refresh = () => qc.invalidateQueries({ queryKey: ["custom-agents"] });
  const [editing, setEditing] = useState<(CustomAgentInput & { id?: string }) | null>(null);

  if (list.isLoading || templates.isLoading) return <Loading />;
  if (list.error) return <ErrorView error={list.error} onRetry={list.refetch} />;
  if (editing) return <AgentForm initial={editing} tools={templates.data!.tools} onDone={() => { setEditing(null); refresh(); }} />;

  return (
    <Screen testID="agents-screen">
      <Card>
        <H2>{t("agents.title")}</H2>
        <Body muted>{t("agents.intro")}</Body>
      </Card>
      <Card>
        <H2>{t("agents.mine")}</H2>
        {list.data?.length === 0 ? <Empty text={t("agents.empty")} /> : null}
        {list.data?.map((a) => <AgentRow key={a.id} a={a} onEdit={() => setEditing({ ...a })} />)}
        <Button testID="agent-new" title={t("agents.new")} variant="secondary" onPress={() => setEditing({ ...blank })} />
      </Card>
      <Card>
        <H2>{t("agents.templates")}</H2>
        {templates.data?.agents.map((tpl) => (
          <Card key={tpl.templateKey} testID={`agent-template-${tpl.templateKey}`}>
            <Row style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
              <Body style={{ fontWeight: "700" }}>{tpl.name}</Body>
              <Badge label={tpl.channels.map((c) => t(`agents.channel.${c}`)).join(", ")} />
            </Row>
            <Body muted>{tpl.description}</Body>
            <Button testID="agent-use-template" title={t("agents.useTemplate")} variant="secondary" onPress={() => setEditing({ ...tpl })} />
          </Card>
        ))}
      </Card>
    </Screen>
  );
}

function AgentRow({ a, onEdit }: { a: CustomAgentDto; onEdit: () => void }) {
  const { t } = useTranslation();
  return (
    <Card testID="agent-item" onPress={onEdit}>
      <Row style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
        <Body style={{ fontWeight: "700" }}>{a.name}</Body>
        <Row>
          <Badge label={a.channels.map((c) => t(`agents.channel.${c}`)).join(", ")} />
          <Badge label={a.enabled ? t("agents.active") : t("agents.paused")} tone={a.enabled ? "success" : "muted"} />
        </Row>
      </Row>
      <Body muted>{t("agents.toolCount", { count: a.tools.length })}</Body>
    </Card>
  );
}

function AgentForm({ initial, tools, onDone }: { initial: CustomAgentInput & { id?: string }; tools: { app: string[]; student: string[] }; onDone: () => void }) {
  const { t } = useTranslation();
  const api = useApi();
  const [f, setF] = useState(initial);
  const audience: Audience = f.channels.includes("app") ? "app" : "students";
  const available = audience === "app" ? tools.app : tools.student;
  const save = useMutation({
    mutationFn: () => {
      const input = { ...f, tools: f.tools.filter((x) => available.includes(x)) };
      const { id, ...rest } = input as typeof input & { id?: string; createdAt?: string; updatedAt?: string };
      delete (rest as Record<string, unknown>).createdAt;
      delete (rest as Record<string, unknown>).updatedAt;
      delete (rest as Record<string, unknown>).description;
      delete (rest as Record<string, unknown>).coachId;
      return id ? api.updateCustomAgent(id, rest) : api.createCustomAgent(rest);
    },
    onSuccess: onDone,
  });
  const remove = useMutation({ mutationFn: () => api.deleteCustomAgent(f.id!), onSuccess: onDone });
  const toggleTool = (name: string) => setF({ ...f, tools: f.tools.includes(name) ? f.tools.filter((x) => x !== name) : [...f.tools, name] });

  return (
    <Screen testID="agent-form">
      <Field label={t("agents.name")}>
        <Input testID="agent-name" value={f.name} onChangeText={(v) => setF({ ...f, name: v })} placeholder={t("agents.namePlaceholder")} />
      </Field>
      <Field label={t("agents.audience")} help={t(`agents.audienceHelp.${audience}`)}>
        <Segmented
          testID="agent-audience"
          value={audience}
          onChange={(v) => setF({ ...f, channels: v === "app" ? ["app"] : ["whatsapp"], tools: [] })}
          options={[{ value: "app", label: t("agents.audiences.app") }, { value: "students", label: t("agents.audiences.students") }]}
        />
      </Field>
      {audience === "students" ? (
        <Row style={{ flexWrap: "wrap" }}>
          {(["whatsapp", "instagram_dm"] as const).map((ch) => (
            <Chip
              key={ch}
              label={t(`agents.channel.${ch}`)}
              selected={f.channels.includes(ch)}
              onPress={() => {
                const next = f.channels.includes(ch) ? f.channels.filter((x) => x !== ch) : [...f.channels, ch];
                if (next.length) setF({ ...f, channels: next });
              }}
            />
          ))}
        </Row>
      ) : null}
      <Field label={t("agents.tone")}>
        <Segmented value={f.address} onChange={(v) => setF({ ...f, address: v })} options={[{ value: "tu", label: t("agents.tu") }, { value: "vous", label: t("agents.vous") }]} />
        <Checkbox label={t("agents.emojis")} checked={f.emojis} onChange={(v) => setF({ ...f, emojis: v })} />
      </Field>
      <Field label={t("agents.instructions")} help={t("agents.instructionsHelp")}>
        <Input testID="agent-instructions" multiline value={f.instructions} onChangeText={(v) => setF({ ...f, instructions: v })} style={{ minHeight: 120 }} />
      </Field>
      <Field label={t("agents.tools")}>
        {available.map((name) => (
          <Checkbox key={name} testID={`agent-tool-${name}`} label={t(`agents.toolNames.${name}`, { defaultValue: name })} checked={f.tools.includes(name)} onChange={() => toggleTool(name)} />
        ))}
      </Field>
      <Checkbox label={t("agents.enabled")} checked={f.enabled} onChange={(v) => setF({ ...f, enabled: v })} />
      {save.error ? <ErrorView error={save.error} /> : null}
      <Button testID="agent-save" title={t("common.save")} onPress={() => save.mutate()} loading={save.isPending} disabled={!f.name.trim()} />
      <Row>
        <Button title={t("common.cancel")} variant="ghost" onPress={onDone} />
        {f.id ? (
          <Button
            title={t("common.delete")}
            variant="danger"
            onPress={async () => {
              if (await confirm(t("agents.deleteConfirm"))) remove.mutate();
            }}
          />
        ) : null}
      </Row>
    </Screen>
  );
}
